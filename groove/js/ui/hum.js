// 哼唱转音符: sing along with the song (after a one-bar count-in) and the take becomes notes in
// the selected pattern. A live tuner shows the note being sung and draws the pitch as you go.
// An audio file can be transcribed the same way.

import { $, toast } from './dom.js';
import { MicCapture } from '../audio/mic.js';
import { transcribe, livePitch } from '../core/transcribe.js';
import { stepDuration } from '../core/schedule.js';
import { findPattern, addNote, patternSteps, setPatternBars, resolveClipOverlaps, STEPS_PER_BAR, MAX_PATTERN_BARS } from '../core/song.js';
import { noteName } from '../core/theory.js';

export class Hum {
  constructor(app) {
    this.app = app;
    this.dlg = $('#hum');
    this.take = null;
    $('#hum-start').onclick = () => (this.take ? this.finish() : this.start());
    $('#hum-file').onclick = () => $('#hum-file-input').click();
    $('#hum-compose').onclick = () => { this.dlg.close(); this.app.select(this.trackId, this.patternId); this.app.compose.open(); };
    $('#hum-file-input').onchange = e => {
      const file = e.target.files[0];
      e.target.value = '';
      if (file) this.fromFile(file);
    };
    this.dlg.addEventListener('close', () => this.cancel());
  }

  open(track, pattern) {
    this.trackId = track.id;
    this.patternId = pattern.id;
    $('#hum-target').textContent = `${track.name} · ${pattern.name}（${pattern.bars} 小节）`;
    this.status('准备好就点「开始」：先响一小节预备拍，然后跟着伴奏唱。');
    $('#hum-compose').hidden = true;
    this.reset();
    this.dlg.showModal();
  }

  target() {
    const track = this.app.song.tracks.find(t => t.id === this.trackId);
    const pattern = track && findPattern(track, this.patternId);
    return track && pattern ? { track, pattern } : null;
  }

  options() {
    const k = this.app.song.key;
    return { snap: $('#hum-snap').checked, transpose: Number($('#hum-oct').value), root: k.root, scale: k.scale };
  }

  status(text) {
    $('#hum-status').textContent = text;
  }

  reset() {
    this.trace = [];
    $('#hum-pitch').textContent = '–';
    $('#hum-cents').textContent = '';
    $('#hum-bar').style.width = '0%';
    $('#hum-start').textContent = '开始';
    this.drawTrace();
  }

  async start() {
    const app = this.app;
    const t = this.target();
    if (!t || this.busy) return;
    this.busy = true;
    this.reset();
    this.status('请允许使用麦克风…');
    const engine = await app.ensureAudio();
    const ctx = app.ctx;
    const mic = new MicCapture(ctx);
    try {
      await mic.start();
    } catch (err) {
      this.busy = false;
      mic.stop();
      this.status(err?.name === 'NotAllowedError' ? '没有麦克风权限。请在浏览器的网站设置里允许使用麦克风，再试一次。' : `用不了麦克风：${err?.message || err}`);
      return;
    }
    if (app.playing) app.stop();
    const { track, pattern } = t;
    const song = app.song;
    const sd = stepDuration(song.bpm);
    const steps = patternSteps(pattern);
    const clip = track.clips.filter(c => c.pattern === pattern.id).sort((a, b) => a.bar - b.bar)[0];
    const from = (clip ? clip.bar : song.loop.start) * STEPS_PER_BAR;
    // The notes being replaced stay silent during the take.
    const wasMuted = track.mute;
    track.mute = true;
    engine.sync(song);
    const bar = STEPS_PER_BAR * sd;
    const t0 = ctx.currentTime + 0.15 + bar;
    for (let k = 0; k < 4; k++) engine.click(t0 - bar + k * 4 * sd, k === 0);
    app.transport.start(from, t0);
    document.body.classList.add('playing');
    this.take = {
      mic, t0, sd, steps, wasMuted, trackId: track.id,
      end: t0 + steps * sd,
      metro: $('#hum-metro').checked,
      // We hear the music late by the output latency, so we sing late by that much too.
      latency: (ctx.outputLatency || 0) + (ctx.baseLatency || 0)
    };
    $('#hum-start').textContent = '提前结束';
    this.busy = false;
    this.tick();
  }

  tick() {
    const take = this.take;
    if (!take) return;
    const now = this.app.ctx.currentTime;
    if (now < take.t0) {
      this.status(`预备… ${4 - Math.floor((now - (take.t0 - 16 * take.sd)) / (4 * take.sd))}`);
    } else {
      const p = Math.min(1, (now - take.t0) / (take.end - take.t0));
      this.status('正在录音，唱吧！');
      $('#hum-bar').style.width = `${(p * 100).toFixed(1)}%`;
    }
    const lp = livePitch(take.mic.tail(0.08), this.app.ctx.sampleRate);
    if (lp) {
      const m = Math.round(lp.midi);
      const cents = Math.round((lp.midi - m) * 100);
      $('#hum-pitch').textContent = noteName(m);
      $('#hum-cents').textContent = `${cents > 0 ? '+' : ''}${cents} 音分`;
      if (now >= take.t0) this.trace.push({ x: (now - take.t0) / (take.end - take.t0), midi: lp.midi });
    } else {
      $('#hum-pitch').textContent = '–';
      $('#hum-cents').textContent = '';
    }
    this.drawTrace();
    if (now >= take.end + 0.3) { this.finish(); return; }
    this.raf = requestAnimationFrame(() => this.tick());
  }

  /** Stop the music and the mic; put things back as they were. Returns the take, if any. */
  stopTake() {
    const take = this.take;
    if (!take) return null;
    this.take = null;
    cancelAnimationFrame(this.raf);
    const app = this.app;
    app.transport.stop();
    app.engine.stopAll();
    document.body.classList.remove('playing');
    const track = app.song.tracks.find(t => t.id === take.trackId);
    if (track) track.mute = take.wasMuted;
    app.engine.sync(app.song);
    app.stop();
    take.mic.stop();
    $('#hum-start').textContent = '开始';
    $('#hum-pitch').textContent = '–';
    $('#hum-cents').textContent = '';
    return take;
  }

  cancel() {
    if (this.stopTake()) toast('哼唱已取消');
  }

  finish() {
    const take = this.stopTake();
    if (!take) return;
    const sr = this.app.ctx.sampleRate;
    const now = this.app.ctx.currentTime;
    const seconds = Math.min(take.end, now) - take.t0 + 0.3;
    if (seconds < 0.4) { this.status('太短了，再试一次。'); return; }
    const samples = take.mic.slice(take.t0 + take.latency, seconds);
    const { notes } = transcribe(samples, sr, { ...this.options(), stepSec: take.sd, totalSteps: take.steps });
    this.write(notes, '哼唱');
  }

  async fromFile(file) {
    const t = this.target();
    if (!t) return;
    this.status(`正在分析「${file.name}」…`);
    const ctx = (await this.app.ensureAudio(), this.app.ctx);
    let audio;
    try {
      audio = await ctx.decodeAudioData(await file.arrayBuffer());
    } catch {
      this.status('无法读取这个音频文件（支持 WAV、MP3、M4A 等常见格式）。');
      return;
    }
    const x = audio.getChannelData(0);
    if (audio.numberOfChannels > 1) {
      const r = audio.getChannelData(1);
      for (let i = 0; i < x.length; i++) x[i] = (x[i] + r[i]) / 2;
    }
    const sd = stepDuration(this.app.song.bpm);
    const { notes } = transcribe(x, audio.sampleRate, { ...this.options(), stepSec: sd, totalSteps: MAX_PATTERN_BARS * STEPS_PER_BAR, align: 'first' });
    this.write(notes, `「${file.name}」`, true);
  }

  /** Replace the pattern's notes with the transcription (growing the pattern for a long file). */
  write(notes, source, grow = false) {
    const t = this.target();
    if (!t) return;
    if (!notes.length) {
      this.status('没有听到清楚的音高。离麦克风近一点、一个音一个音唱稳，再试一次。');
      return;
    }
    const { track, pattern } = t;
    this.app.change(() => {
      if (grow) {
        const need = Math.ceil(Math.max(...notes.map(n => n.step + n.len)) / STEPS_PER_BAR);
        if (need > pattern.bars) { setPatternBars(pattern, need); resolveClipOverlaps(track); }
      }
      pattern.notes = [];
      for (const n of notes) addNote(pattern, n);
    });
    const names = notes.slice(0, 8).map(n => noteName(n.pitch)).join(' ');
    this.status(`从${source}里听出 ${notes.length} 个音：${names}${notes.length > 8 ? ' …' : ''}`);
    toast(`已把 ${notes.length} 个音符写进「${pattern.name}」（可撤销）`);
    $('#hum-compose').hidden = false;
  }

  drawTrace() {
    const c = $('#hum-trace');
    // Draw at the size it is shown (the box changes with the screen), sharp on retina screens.
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(c.clientWidth * dpr), hh = Math.round(c.clientHeight * dpr);
    if (w && hh && (c.width !== w || c.height !== hh)) { c.width = w; c.height = hh; }
    const g = c.getContext('2d');
    const W = c.width, H = c.height;
    g.clearRect(0, 0, W, H);
    const pts = this.trace || [];
    let lo = 55, hi = 72;
    for (const p of pts) { lo = Math.min(lo, Math.floor(p.midi) - 2); hi = Math.max(hi, Math.ceil(p.midi) + 2); }
    const y = m => H - ((m - lo) / (hi - lo)) * H;
    g.font = `${10 * dpr}px system-ui, sans-serif`;
    for (let m = Math.ceil(lo); m <= hi; m++) {
      const black = [1, 3, 6, 8, 10].includes(m % 12);
      g.fillStyle = m % 12 === 0 ? '#3a3848' : black ? '#1c1b24' : '#25242e';
      g.fillRect(0, y(m), W, 1);
      if (m % 12 === 0) { g.fillStyle = '#6c6979'; g.fillText(noteName(m), 4 * dpr, y(m) - 2 * dpr); }
    }
    g.fillStyle = '#ff7a59';
    const r = 1.5 * dpr;
    for (const p of pts) g.fillRect(p.x * W - r, y(p.midi) - r, 2 * r, 2 * r);
  }
}
