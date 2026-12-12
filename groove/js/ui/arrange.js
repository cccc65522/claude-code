// Arrangement view: track headers, bar ruler with loop band, clip lanes, playhead.

import { h, pressable, cssPx, toast } from './dom.js';
import { STEPS_PER_BAR, MAX_BARS, findPattern, songEndBar, placeClip, removeClipAt, clipAt, audibleTrackIds } from '../core/song.js';

export function visibleBars(song) {
  const need = Math.max(song.bars, songEndBar(song) + 2, song.loop.end + 1, 16);
  return Math.min(MAX_BARS, Math.ceil(need / 4) * 4);
}

/** Draw a thumbnail of a pattern into a clip's canvas. */
export function drawClipPreview(canvas, pattern, color) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, hgt = canvas.clientHeight;
  if (!w || !hgt) return;
  canvas.width = w * dpr;
  canvas.height = hgt * dpr;
  const g = canvas.getContext('2d');
  g.scale(dpr, dpr);
  g.fillStyle = color;
  const steps = pattern.bars * STEPS_PER_BAR;
  const sw = w / steps;
  if (pattern.rows) {
    const ids = Object.keys(pattern.rows);
    const rh = hgt / ids.length;
    ids.forEach((id, r) => pattern.rows[id].forEach((v, s) => {
      if (v > 0) { g.globalAlpha = 0.4 + 0.6 * v; g.fillRect(s * sw + 0.5, r * rh + 0.5, Math.max(1, sw - 1), Math.max(1, rh - 1)); }
    }));
  } else if (pattern.notes.length) {
    let lo = Infinity, hi = -Infinity;
    for (const n of pattern.notes) { lo = Math.min(lo, n.pitch); hi = Math.max(hi, n.pitch); }
    const span = Math.max(12, hi - lo + 1);
    const mid = (lo + hi) / 2;
    const rh = Math.max(1.5, hgt / span);
    for (const n of pattern.notes) {
      g.globalAlpha = 0.5 + 0.5 * n.vel;
      const y = hgt / 2 - (n.pitch - mid) * (hgt / span) - rh / 2;
      g.fillRect(n.step * sw, y, Math.max(1.5, n.len * sw - 1), rh);
    }
  }
}

export class ArrangeView {
  constructor(app, el) {
    this.app = app;
    this.el = el;
    this.playhead = null;
  }

  render() {
    const { app } = this;
    const song = app.song;
    const bars = visibleBars(song);
    const BW = cssPx('--bar');
    const scroll = [this.el.scrollLeft, this.el.scrollTop];
    this.BW = BW;
    this.el.textContent = '';
    const grid = h('div.agrid', { style: { gridTemplateColumns: `var(--head) ${bars * BW}px` } });

    const corner = h('div.corner',
      h('button.chip', { id: 'add-drums', onclick: () => app.addTrack('drums') }, '＋ 鼓组'),
      h('button.chip', { id: 'add-synth', onclick: () => app.addTrack('synth') }, '＋ 乐器'));
    const ruler = h('div.ruler', { class: song.loop.on ? '' : 'loop-off', 'aria-label': '小节标尺：点击定位，拖动设置循环区' });
    for (let b = 0; b < bars; b++) {
      ruler.append(h('span.bar-no', { style: { left: `${b * BW}px` } }, b + 1), h('i.tick', { style: { left: `${b * BW}px` } }));
    }
    this.band = h('div.loop-band');
    ruler.append(this.band);
    this.placeBand(song.loop.start, song.loop.end);
    this.bindRuler(ruler);
    grid.append(corner, ruler);

    const audible = audibleTrackIds(song);
    for (const track of song.tracks) {
      const sel = track.id === app.sel.track;
      const inst = track.kind === 'drums' ? '鼓机' : app.instrumentName(track);
      const m = h('button.m', { 'aria-pressed': String(track.mute), title: '静音', 'aria-label': `静音 ${track.name}`, onclick: e => { e.stopPropagation(); app.change(() => { track.mute = !track.mute; }); } }, 'M');
      const s = h('button.s', { 'aria-pressed': String(track.solo), title: '独奏', 'aria-label': `独奏 ${track.name}`, onclick: e => { e.stopPropagation(); app.change(() => { track.solo = !track.solo; }); } }, 'S');
      const head = h('div.thead', { class: `${sel ? 'sel' : ''} ${audible.has(track.id) ? '' : 'muted'}`, dataset: { track: track.id }, onclick: () => app.select(track.id) },
        h('span.swatch', { style: { background: track.color } }),
        h('span.tname', track.name, h('span.tinst', inst)),
        h('span.ms', m, s));
      const lane = h('div.lane', { class: sel ? 'sel' : '', dataset: { track: track.id } });
      for (const clip of track.clips) {
        const p = findPattern(track, clip.pattern);
        if (!p) continue;
        const isSel = sel && clip.pattern === app.sel.pattern;
        const el = h('div.clip', {
          class: `${isSel ? 'sel' : ''} ${audible.has(track.id) ? '' : 'muted'}`,
          style: { left: `${clip.bar * BW + 1}px`, width: `${p.bars * BW - 2}px`, '--c': track.color },
          dataset: { bar: clip.bar, pattern: p.id },
          title: `${p.name}（长按或双击删除）`
        }, h('span.cname', p.name), h('canvas'));
        pressable(el, {
          onTap: () => app.select(track.id, p.id),
          onLong: () => app.change(() => removeClipAt(track, clip.bar))
        });
        el.addEventListener('dblclick', () => app.change(() => removeClipAt(track, clip.bar)));
        lane.append(el);
      }
      pressable(lane, {
        onTap: e => {
          if (e.target !== lane) return;
          const bar = Math.floor(e.offsetX / BW);
          this.placeAt(track, bar);
        }
      });
      grid.append(head, lane);
    }
    this.playhead = h('div.playhead');
    this.playhead.style.left = 'var(--head)';
    grid.append(this.playhead);
    this.el.append(grid);
    this.el.scrollLeft = scroll[0];
    this.el.scrollTop = scroll[1];
    for (const c of grid.querySelectorAll('.clip')) {
      const track = song.tracks.find(t => t.id === c.parentElement.dataset.track);
      drawClipPreview(c.querySelector('canvas'), findPattern(track, c.dataset.pattern), track.color);
    }
    this.updatePlayhead(app.displayStep());
  }

  placeAt(track, bar) {
    const { app } = this;
    const pid = app.currentPattern(track);
    const p = findPattern(track, pid);
    if (bar + p.bars > MAX_BARS) { toast('超出最大长度'); return; }
    app.change(() => placeClip(track, bar, pid));
    app.select(track.id, pid);
  }

  placeBand(a, b) {
    this.band.style.left = `${a * this.BW + 2}px`;
    this.band.style.width = `${(b - a) * this.BW - 4}px`;
  }

  bindRuler(ruler) {
    const { app } = this;
    let start = null, dragged = false, cur = null;
    const barAt = e => Math.max(0, Math.min(MAX_BARS - 1, Math.floor((e.clientX - ruler.getBoundingClientRect().left) / this.BW)));
    ruler.addEventListener('pointerdown', e => {
      start = barAt(e); cur = start; dragged = false;
      ruler.setPointerCapture(e.pointerId);
    });
    ruler.addEventListener('pointermove', e => {
      if (start == null) return;
      const b = barAt(e);
      if (b !== start) dragged = true;
      cur = b;
      if (dragged) this.placeBand(Math.min(start, cur), Math.max(start, cur) + 1);
    });
    const end = () => {
      if (start == null) return;
      const a = start;
      start = null;
      if (!dragged) { app.seek(a * STEPS_PER_BAR); return; }
      app.change(song => { song.loop = { on: true, start: Math.min(a, cur), end: Math.max(a, cur) + 1 }; });
    };
    ruler.addEventListener('pointerup', end);
    ruler.addEventListener('pointercancel', () => { start = null; this.render(); });
  }

  updatePlayhead(step) {
    if (!this.playhead) return;
    this.playhead.style.transform = `translateX(${(step / STEPS_PER_BAR) * this.BW}px)`;
  }

  /** Keep the playhead in view while playing. */
  follow(step) {
    const x = (step / STEPS_PER_BAR) * this.BW;
    const head = cssPx('--head');
    const view = this.el.clientWidth - head;
    if (x < this.el.scrollLeft || x > this.el.scrollLeft + view - 20) this.el.scrollLeft = Math.max(0, x - 20);
  }
}

export { clipAt };
