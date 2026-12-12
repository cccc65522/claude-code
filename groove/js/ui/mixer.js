// Mixer: one strip per track plus the master section, live meters and a spectrum display.

import { h } from './dom.js';
import { knob } from './sound.js';

const DELAY_TIMES = [[0.25, '1/16'], [0.5, '1/8'], [0.75, '附点 1/8'], [1, '1/4'], [1.5, '附点 1/4'], [2, '1/2']];
const pct = v => `${Math.round(v * 100)}%`;
const panFmt = v => (Math.abs(v) < 0.02 ? '中' : v < 0 ? `左 ${Math.round(-v * 100)}` : `右 ${Math.round(v * 100)}`);

export class MixerView {
  constructor(app, el) {
    this.app = app;
    this.el = el;
    this.meters = new Map();
  }

  render() {
    const { app } = this;
    const scroll = this.el.firstChild?.scrollTop || 0;
    this.el.textContent = '';
    this.meters.clear();
    const song = app.song;
    const wrap = h('div.mixer');
    this.viz = h('canvas.viz', { width: 1200, height: 300, 'aria-label': '频谱' });
    wrap.append(this.viz);
    const sync = () => app.syncMixer();
    for (const t of song.tracks) {
      const meter = h('div.meter', h('i'));
      this.meters.set(t.id, meter.firstChild);
      const strip = h('div.strip', { dataset: { track: t.id } },
        h('div.sname', h('span.dot', { style: { background: t.color, width: '10px', height: '10px', borderRadius: '50%', flex: 'none' } }), h('span', t.name)),
        meter,
        knob(app, '音量', t, 'volume', { min: 0, max: 1, format: pct, onInput: sync }),
        knob(app, '声像', t, 'pan', { min: -1, max: 1, format: panFmt, onInput: sync }),
        knob(app, '混响', t.sends, 'reverb', { min: 0, max: 1, format: pct, onInput: sync }),
        knob(app, '延迟', t.sends, 'delay', { min: 0, max: 1, format: pct, onInput: sync }),
        h('span.ms',
          h('button.m', { 'aria-pressed': String(t.mute), 'aria-label': `静音 ${t.name}`, onclick: () => app.change(() => { t.mute = !t.mute; }) }, 'M'),
          h('button.s', { 'aria-pressed': String(t.solo), 'aria-label': `独奏 ${t.name}`, onclick: () => app.change(() => { t.solo = !t.solo; }) }, 'S')));
      for (const k of strip.querySelectorAll('.knob')) k.classList.add('mk');
      wrap.append(strip);
    }
    const m = song.master;
    const mm = h('div.meter', h('i'));
    this.meters.set(null, mm.firstChild);
    const delaySel = h('label.knob', h('span', '延迟时间'),
      h('select', { 'aria-label': '延迟时间', onchange: e => app.change(() => { m.delay.beats = Number(e.target.value); }) },
        DELAY_TIMES.map(([v, name]) => h('option', { value: v, selected: Math.abs(m.delay.beats - v) < 1e-6 }, name))), h('span'));
    wrap.append(h('div.strip.master',
      h('div.sname', h('span', '总输出')),
      mm,
      knob(app, '总音量', m, 'volume', { min: 0, max: 1, format: pct, onInput: sync }),
      knob(app, '混响空间', m.reverb, 'size', { min: 0.3, max: 6, format: v => `${v.toFixed(1)}s` }),
      delaySel,
      knob(app, '延迟反馈', m.delay, 'feedback', { min: 0, max: 0.9, format: pct, onInput: sync }),
      h('span')));
    this.el.append(wrap);
    wrap.scrollTop = scroll;
  }

  /** Per-frame: meters and spectrum. */
  frame(engine) {
    if (!engine || !this.el.offsetParent) return;
    for (const [id, bar] of this.meters) {
      const lvl = engine.level(id);
      const db = lvl > 0 ? 20 * Math.log10(lvl) : -100;
      bar.style.transform = `scaleX(${Math.max(0, Math.min(1, (db + 48) / 48))})`;
    }
    drawSpectrum(this.viz, engine.analyser);
  }
}

let fbuf = null;
export function drawSpectrum(canvas, analyser) {
  const g = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  if (!fbuf || fbuf.length !== analyser.frequencyBinCount) fbuf = new Uint8Array(analyser.frequencyBinCount);
  analyser.getByteFrequencyData(fbuf);
  g.fillStyle = '#0d0c12';
  g.fillRect(0, 0, W, H);
  const sr = analyser.context.sampleRate;
  const bins = fbuf.length;
  const bars = 96;
  const fMin = 30, fMax = 16000;
  const grad = g.createLinearGradient(0, H, 0, 0);
  grad.addColorStop(0, '#4cc9f0');
  grad.addColorStop(0.6, '#b388ff');
  grad.addColorStop(1, '#ff7a59');
  g.fillStyle = grad;
  for (let i = 0; i < bars; i++) {
    const f0 = fMin * (fMax / fMin) ** (i / bars), f1 = fMin * (fMax / fMin) ** ((i + 1) / bars);
    const b0 = Math.floor((f0 / (sr / 2)) * bins), b1 = Math.max(b0 + 1, Math.floor((f1 / (sr / 2)) * bins));
    let v = 0;
    for (let b = b0; b < b1 && b < bins; b++) v = Math.max(v, fbuf[b]);
    const bh = (v / 255) * (H - 10);
    const bw = W / bars;
    g.fillRect(i * bw + 1, H - bh, bw - 2, bh);
  }
  g.fillStyle = '#6c6979';
  g.font = '20px system-ui, sans-serif';
  for (const f of [100, 1000, 10000]) {
    const x = (Math.log(f / fMin) / Math.log(fMax / fMin)) * W;
    g.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, x + 4, 24);
    g.fillRect(x, 0, 1, H);
  }
}

let tbuf = null;
export function drawScope(canvas, analyser) {
  const g = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  if (!tbuf || tbuf.length !== analyser.fftSize) tbuf = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(tbuf);
  g.clearRect(0, 0, W, H);
  // Trigger on a rising zero crossing so the trace stands still.
  let start = 0;
  for (let i = 1; i < tbuf.length / 2; i++) if (tbuf[i - 1] < 0 && tbuf[i] >= 0) { start = i; break; }
  g.strokeStyle = '#4cc9f0';
  g.lineWidth = 1.5;
  g.beginPath();
  const n = Math.min(tbuf.length - start, 1024);
  for (let i = 0; i < n; i++) {
    const x = (i / n) * W, y = H / 2 - tbuf[start + i] * (H / 2) * 0.95;
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  }
  g.stroke();
}
