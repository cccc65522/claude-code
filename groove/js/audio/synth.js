// Subtractive synth voice: osc1 + osc2 (or osc2 frequency-modulating osc1) + noise
// -> resonant filter (with envelope and LFO) -> amp envelope -> destination.

import { midiToFreq } from '../core/theory.js';

/** Value of an ADSR envelope `t` seconds after note-on, before release. */
export function envAt(env, peak, t) {
  if (t <= 0) return 0;
  if (t < env.a) return (peak * t) / env.a;
  return peak * env.s + peak * (1 - env.s) * Math.exp(-(t - env.a) / (env.d / 3));
}

/** Schedule attack/decay/sustain on `param`, going from `base` to base + peak. */
function attack(param, env, base, peak, t) {
  param.cancelScheduledValues(t);
  param.setValueAtTime(base, t);
  param.linearRampToValueAtTime(base + peak, t + env.a);
  param.setTargetAtTime(base + peak * env.s, t + env.a, Math.max(0.001, env.d / 3));
}

/** Release from wherever the envelope is at `rt`; returns when it is effectively silent. */
function release(param, env, base, peak, t0, rt) {
  const v = envAt(env, peak, rt - t0);
  param.cancelScheduledValues(rt);
  param.setValueAtTime(base + v, rt);
  param.setTargetAtTime(base, rt, Math.max(0.002, env.r / 4));
  return rt + env.r * 1.6 + 0.02;
}

/**
 * Start a voice at `time`. Returns { release(time), cancel(time), end } — `end` is the
 * audio time after which the voice is silent (Infinity until released).
 */
export function startSynthVoice(ctx, dest, patch, { pitch, vel = 0.8, time, noiseBuffer }) {
  const f = midiToFreq(pitch);
  const nodes = [];
  const sources = [];
  const mix = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  const amp = ctx.createGain();
  const peak = patch.gain * (0.25 + 0.75 * vel) * 0.9;
  filter.type = patch.filter.type;
  filter.Q.value = patch.filter.q;
  mix.connect(filter).connect(amp);
  amp.gain.value = 0;
  nodes.push(mix, filter, amp);

  let out = amp;
  // LFO
  const lfoDepth = patch.lfo.depth;
  let lfo = null, lfoGain = null;
  if (lfoDepth > 0) {
    lfo = ctx.createOscillator();
    lfo.type = patch.lfo.wave;
    lfo.frequency.value = patch.lfo.rate;
    lfoGain = ctx.createGain();
    lfo.connect(lfoGain);
    sources.push(lfo);
    nodes.push(lfoGain);
    if (patch.lfo.target === 'amp') {
      const trem = ctx.createGain();
      trem.gain.value = 1 - lfoDepth / 2;
      lfoGain.gain.value = lfoDepth / 2;
      lfoGain.connect(trem.gain);
      amp.connect(trem);
      nodes.push(trem);
      out = trem;
    } else if (patch.lfo.target === 'filter') {
      lfoGain.gain.value = lfoDepth * 2400; // cents
      lfoGain.connect(filter.detune);
    }
  }
  out.connect(dest);

  const fmOn = patch.fm.amount > 0;
  const oscs = [];
  for (const [key, o] of [['osc1', patch.osc1], ['osc2', patch.osc2]]) {
    const isMod = key === 'osc2' && fmOn;
    if (!isMod && o.level <= 0) continue;
    const osc = ctx.createOscillator();
    osc.type = o.wave;
    osc.frequency.value = f * 2 ** o.octave;
    osc.detune.value = o.detune;
    if (lfo && patch.lfo.target === 'pitch') lfoGain.gain.value = lfoDepth * 100, lfoGain.connect(osc.detune);
    sources.push(osc);
    oscs.push({ key, osc });
    if (isMod) continue;
    const g = ctx.createGain();
    g.gain.value = o.level;
    osc.connect(g).connect(mix);
    nodes.push(g);
  }
  if (fmOn) {
    const carrier = oscs.find(o => o.key === 'osc1');
    const mod = oscs.find(o => o.key === 'osc2');
    if (carrier && mod) {
      const depth = ctx.createGain();
      const fc = f * 2 ** patch.osc1.octave;
      const top = patch.fm.amount * fc * (0.4 + 0.6 * vel);
      depth.gain.setValueAtTime(top, time);
      depth.gain.setTargetAtTime(top * 0.08, time, patch.fm.decay / 3);
      mod.osc.connect(depth).connect(carrier.osc.frequency);
      if (patch.osc2.level > 0) {
        const g = ctx.createGain();
        g.gain.value = patch.osc2.level;
        mod.osc.connect(g).connect(mix);
        nodes.push(g);
      }
      nodes.push(depth);
    }
  }
  if (patch.noise > 0 && noiseBuffer) {
    const n = ctx.createBufferSource();
    n.buffer = noiseBuffer;
    n.loop = true;
    const g = ctx.createGain();
    g.gain.value = patch.noise * 0.5;
    n.connect(g).connect(mix);
    sources.push(n);
    nodes.push(g);
  }

  // Envelopes. Filter cutoff is set in Hz; the envelope swing scales with velocity.
  const cutoff = Math.min(patch.filter.cutoff, ctx.sampleRate * 0.45);
  const envAmt = patch.filter.envAmount * (0.5 + 0.5 * vel);
  const maxHz = ctx.sampleRate * 0.45;
  const fPeak = Math.max(20, Math.min(maxHz, cutoff + envAmt)) - cutoff;
  attack(filter.frequency, patch.filterEnv, cutoff, fPeak, time);
  attack(amp.gain, patch.ampEnv, 0, peak, time);
  for (const s of sources) s.start(time);

  const voice = {
    end: Infinity,
    released: false,
    release(rt) {
      if (voice.released) return voice.end;
      voice.released = true;
      rt = Math.max(rt, time);
      const endA = release(amp.gain, patch.ampEnv, 0, peak, time, rt);
      release(filter.frequency, patch.filterEnv, cutoff, fPeak, time, rt);
      voice.end = endA;
      for (const s of sources) s.stop(endA);
      sources[0]?.addEventListener?.('ended', () => { for (const n of nodes) n.disconnect(); });
      return endA;
    },
    /** Hard stop (transport stop): quick fade so it doesn't click. */
    cancel(ct) {
      ct = Math.max(ct, ctx.currentTime);
      amp.gain.cancelScheduledValues(ct);
      amp.gain.setValueAtTime(ct < time ? 0 : envAt(patch.ampEnv, peak, ct - time), ct);
      amp.gain.linearRampToValueAtTime(0, ct + 0.03);
      voice.released = true;
      voice.end = ct + 0.05;
      for (const s of sources) { try { s.stop(voice.end); } catch { /* already stopped */ } }
    }
  };
  return voice;
}
