// Audio graph: per-track channel strips (volume, pan, reverb/delay sends, meter) into a
// master bus with a convolution reverb, a ping-pong delay and a soft clipper.
// Works with a live AudioContext and with an OfflineAudioContext (WAV export, tests).

import { audibleTrackIds, DRUM_ROWS } from '../core/song.js';
import { stepDuration } from '../core/schedule.js';
import { startSynthVoice } from './synth.js';
import { playDrum, choke, makeNoiseBuffer } from './drums.js';
import { startPluckVoice, loadPluckWorklet } from './pluck.js';
import { mulberry32 } from './pluck-dsp.js';

/** Stereo impulse response: decorrelated noise with an exponential tail that darkens over time. */
export function makeImpulse(ctx, seconds, seed = 7) {
  const sr = ctx.sampleRate;
  const len = Math.max(1, Math.floor(seconds * sr));
  const ir = ctx.createBuffer(2, len, sr);
  for (let c = 0; c < 2; c++) {
    const rnd = mulberry32(seed + c * 101);
    const d = ir.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const decay = Math.exp((-6.9 * t) / seconds); // -60 dB at the end
      const a = 0.9 - 0.75 * (i / len); // high frequencies die first
      lp += a * (rnd() * 2 - 1 - lp);
      d[i] = lp * decay * (i < sr * 0.01 ? i / (sr * 0.01) : 1);
    }
  }
  return ir;
}

const volCurve = v => v * v * 1.25;

/** Curve over input [-2, 2] (after a 0.5 pre-gain): linear to 0.7, then a tanh knee up to 1. */
export function softClipCurve(n = 4096) {
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * 2;
    const a = Math.abs(x);
    c[i] = Math.sign(x) * (a < 0.7 ? a : 0.7 + 0.28 * Math.tanh((a - 0.7) / 0.28));
  }
  return c;
}

/**
 * Drive curve: tanh saturation with unity gain at a typical level (0.3), so turning it up adds
 * grit without a jump in loudness: quiet parts come up, peaks are squashed.
 */
export function driveCurve(amount, n = 2048) {
  const k = 0.2 + 25 * amount;
  const ref = 0.3;
  const scale = ref / Math.tanh(k * ref);
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(k * x) * scale;
  }
  return c;
}

export class AudioEngine {
  constructor(ctx) {
    this.ctx = ctx;
    this.channels = new Map();
    this.voices = new Set();
    this.held = new Map(); // live keyboard: `${track}:${pitch}` -> voice
    this.openHats = new Map(); // track -> last open-hat hit (for choke)
    this.useWorklet = false;
    this.reverbSize = 0;
    this.buildMaster();
  }

  async init() {
    this.useWorklet = await loadPluckWorklet(this.ctx);
    return this;
  }

  buildMaster() {
    const ctx = this.ctx;
    this.noise = makeNoiseBuffer(ctx, mulberry32(99));
    this.bus = ctx.createGain();
    this.master = ctx.createGain();
    // Soft clipper instead of a compressor: no lookahead latency, no pumping on transients,
    // transparent below 0.7 and never above full scale.
    this.pre = ctx.createGain();
    this.pre.gain.value = 0.5;
    this.clip = ctx.createWaveShaper();
    this.clip.curve = softClipCurve();
    this.clip.oversample = '2x';
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.75;
    this.bus.connect(this.master).connect(this.pre).connect(this.clip);
    this.clip.connect(this.analyser);
    this.clip.connect(ctx.destination);

    // Reverb return.
    this.reverbIn = ctx.createGain();
    this.reverb = ctx.createConvolver();
    this.reverbOut = ctx.createGain();
    this.reverbOut.gain.value = 0.9;
    const preHp = ctx.createBiquadFilter();
    preHp.type = 'highpass';
    preHp.frequency.value = 220;
    this.reverbIn.connect(preHp).connect(this.reverb).connect(this.reverbOut).connect(this.bus);

    // Ping-pong delay return: L and R taps feed each other through a damping filter.
    this.delayIn = ctx.createGain();
    this.dL = ctx.createDelay(4);
    this.dR = ctx.createDelay(4);
    this.fbL = ctx.createGain();
    this.fbR = ctx.createGain();
    const damp = ctx.createBiquadFilter();
    damp.type = 'lowpass';
    damp.frequency.value = 3200;
    const panL = ctx.createStereoPanner(), panR = ctx.createStereoPanner();
    panL.pan.value = -0.7;
    panR.pan.value = 0.7;
    this.delayOut = ctx.createGain();
    this.delayOut.gain.value = 0.8;
    this.delayIn.connect(damp).connect(this.dL);
    this.dL.connect(this.fbL).connect(this.dR);
    this.dR.connect(this.fbR).connect(this.dL);
    this.dL.connect(panL).connect(this.delayOut);
    this.dR.connect(panR).connect(this.delayOut);
    this.delayOut.connect(this.bus);
  }

  channel(trackId) {
    let ch = this.channels.get(trackId);
    if (ch) return ch;
    const ctx = this.ctx;
    const band = (type, freq, q) => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      if (q) f.Q.value = q;
      f.gain.value = 0;
      return f;
    };
    ch = {
      input: ctx.createGain(),
      drive: ctx.createWaveShaper(), // no curve = passes straight through
      driveAmount: 0,
      low: band('lowshelf', 220),
      mid: band('peaking', 1100, 0.8),
      high: band('highshelf', 4500),
      fader: ctx.createGain(),
      pan: ctx.createStereoPanner(),
      reverb: ctx.createGain(),
      delay: ctx.createGain(),
      meter: ctx.createAnalyser()
    };
    ch.meter.fftSize = 512;
    ch.input.connect(ch.drive).connect(ch.low).connect(ch.mid).connect(ch.high).connect(ch.fader).connect(ch.pan).connect(this.bus);
    ch.pan.connect(ch.reverb).connect(this.reverbIn);
    ch.pan.connect(ch.delay).connect(this.delayIn);
    ch.pan.connect(ch.meter);
    this.channels.set(trackId, ch);
    return ch;
  }

  /** Bring mixer parameters in line with the song (cheap; call after any mixer edit). */
  sync(song, smooth = true, rebuildReverb = true) {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const set = (param, v) => (smooth ? param.setTargetAtTime(v, t, 0.015) : param.setValueAtTime(v, t));
    const audible = audibleTrackIds(song);
    const live = new Set();
    for (const tr of song.tracks) {
      const ch = this.channel(tr.id);
      live.add(tr.id);
      set(ch.fader.gain, audible.has(tr.id) ? volCurve(tr.volume) : 0);
      set(ch.pan.pan, tr.pan);
      set(ch.reverb.gain, tr.sends.reverb);
      set(ch.delay.gain, tr.sends.delay * 0.8);
      const fx = tr.fx || {};
      const drive = fx.drive || 0;
      if (Math.abs(drive - ch.driveAmount) > 1e-4) {
        ch.driveAmount = drive;
        ch.drive.curve = drive > 0 ? driveCurve(drive) : null;
        ch.drive.oversample = drive > 0 ? '4x' : 'none';
      }
      set(ch.low.gain, fx.low || 0);
      set(ch.mid.gain, fx.mid || 0);
      set(ch.high.gain, fx.high || 0);
    }
    for (const [id, ch] of this.channels) {
      if (!live.has(id)) { ch.input.disconnect(); ch.pan.disconnect(); this.channels.delete(id); }
    }
    set(this.master.gain, volCurve(song.master.volume));
    const dt = Math.min(3.9, song.master.delay.beats * stepDuration(song.bpm) * 4);
    set(this.dL.delayTime, dt);
    set(this.dR.delayTime, dt);
    set(this.fbL.gain, song.master.delay.feedback);
    set(this.fbR.gain, song.master.delay.feedback);
    if (rebuildReverb && Math.abs(song.master.reverb.size - this.reverbSize) > 1e-6) {
      this.reverbSize = song.master.reverb.size;
      this.reverb.buffer = makeImpulse(ctx, this.reverbSize);
    }
  }

  prune() {
    const t = this.ctx.currentTime;
    for (const v of this.voices) if (v.end < t) this.voices.delete(v);
  }

  startVoice(track, pitch, vel, time) {
    const dest = this.channel(track.id).input;
    const patch = track.instrument;
    if (patch.type === 'pluck') return startPluckVoice(this.ctx, dest, patch, { pitch, vel, time, useWorklet: this.useWorklet });
    return startSynthVoice(this.ctx, dest, patch, { pitch, vel, time, noiseBuffer: this.noise });
  }

  drum(track, row, vel, time) {
    const hit = playDrum(this.ctx, this.channel(track.id).input, row, { vel, time, params: track.instrument.kit[row], noiseBuffer: this.noise });
    if (row === 'hatClosed') choke(this.openHats.get(track.id), time);
    if (row === 'hatOpen') this.openHats.set(track.id, hit);
    return hit;
  }

  /** Play a scheduled event from the transport or the offline renderer. */
  play(song, ev, time, stepDur) {
    const track = song.tracks.find(t => t.id === ev.track);
    if (!track) return;
    if (ev.type === 'drum') {
      const hit = this.drum(track, ev.row, ev.vel, time);
      this.voices.add({ end: hit.end, cancel: () => {} });
      return;
    }
    const v = this.startVoice(track, ev.pitch, ev.vel, time);
    v.release(time + ev.len * stepDur * 0.98);
    this.voices.add(v);
    if (this.voices.size > 400) this.prune();
  }

  /** Metronome click (straight to the master, never into a track or an export). */
  click(time, accent = false) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = accent ? 1760 : 1320;
    g.gain.setValueAtTime(0, time);
    g.gain.linearRampToValueAtTime(accent ? 0.45 : 0.28, time + 0.001);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.045);
    o.connect(g).connect(this.master);
    o.start(time);
    o.stop(time + 0.05);
    this.voices.add({ end: time + 0.05, cancel: t => { try { o.stop(t); } catch { /* already stopped */ } } });
    this.clicks = (this.clicks || 0) + 1;
  }

  /** Live input (on-screen keys, computer keyboard, MIDI). */
  noteOn(track, pitch, vel = 0.8) {
    const t = this.ctx.currentTime + 0.005;
    if (track.kind === 'drums') {
      const row = DRUM_ROWS[((pitch % DRUM_ROWS.length) + DRUM_ROWS.length) % DRUM_ROWS.length].id;
      this.drum(track, row, vel, t);
      return;
    }
    const key = `${track.id}:${pitch}`;
    this.held.get(key)?.release(t);
    const v = this.startVoice(track, pitch, vel, t);
    this.held.set(key, v);
    this.voices.add(v);
  }

  noteOff(track, pitch) {
    const key = `${track.id}:${pitch}`;
    const v = this.held.get(key);
    if (!v) return;
    v.release(this.ctx.currentTime + 0.005);
    this.held.delete(key);
  }

  /** Silence everything that's playing or scheduled (transport stop). */
  stopAll() {
    const t = this.ctx.currentTime;
    for (const v of this.voices) if (v.end > t) v.cancel(t);
    this.voices.clear();
    this.held.clear();
  }

  /** Peak level 0..1 of a channel (or master when id is null), for meters. */
  level(trackId) {
    const an = trackId ? this.channels.get(trackId)?.meter : this.analyser;
    if (!an) return 0;
    const buf = this.meterBuf && this.meterBuf.length === an.fftSize ? this.meterBuf : (this.meterBuf = new Float32Array(an.fftSize));
    an.getFloatTimeDomainData(buf);
    let p = 0;
    for (let i = 0; i < buf.length; i++) p = Math.max(p, Math.abs(buf[i]));
    return p;
  }
}
