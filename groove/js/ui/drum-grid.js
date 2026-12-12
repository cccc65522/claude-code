// Step sequencer grid for drum patterns.

import { h, pressable } from './dom.js';
import { DRUM_ROWS, STEPS_PER_BAR, toggleStep, toggleAccent } from '../core/song.js';

export class DrumGrid {
  constructor(app, track, pattern) {
    this.app = app;
    this.track = track;
    this.pattern = pattern;
    this.cells = [];
    this.now = -1;
    this.el = h('div.dgrid-wrap');
    this.build();
  }

  build() {
    const { app, track, pattern } = this;
    const steps = pattern.bars * STEPS_PER_BAR;
    const grid = h('div.dgrid', { style: { gridTemplateColumns: `auto repeat(${steps}, auto)`, '--c': track.color, '--rows': steps + 1 }, role: 'grid', 'aria-label': `${pattern.name} 鼓机` });
    grid.append(h('span'));
    for (let s = 0; s < steps; s++) {
      const beat = s % 4 === 0;
      grid.append(h('span.dstep-no', beat ? `${Math.floor(s / 16) + 1}.${(s % 16) / 4 + 1}` : ''));
    }
    this.cells = [];
    let paint = null; // mouse drag-painting: the value being painted
    const up = () => { if (paint != null) { paint = null; app.commit(); } };
    window.addEventListener('pointerup', up);
    this.cleanup = () => window.removeEventListener('pointerup', up);

    for (const row of DRUM_ROWS) {
      const label = h('button.drow-label', { title: `试听${row.name}`, onclick: () => app.auditionDrum(track, row.id) }, row.name);
      grid.append(label);
      for (let s = 0; s < steps; s++) {
        const cell = h('button.cell', {
          class: Math.floor(s / 4) % 2 === 0 ? '' : 'beat',
          dataset: { row: row.id, step: s },
          'aria-label': `${row.name} 第 ${s + 1} 步`
        });
        this.paintCell(cell, pattern.rows[row.id][s]);
        pressable(cell, {
          onTap: e => {
            if (e.pointerType === 'mouse' && paint != null) return; // handled by drag-paint
            const v = e.shiftKey ? toggleAccent(pattern, row.id, s) : toggleStep(pattern, row.id, s);
            this.paintCell(cell, v);
            if (v > 0) app.auditionDrum(track, row.id, v);
            app.commit({ skip: 'edit' });
          },
          onLong: () => {
            const v = toggleAccent(pattern, row.id, s);
            this.paintCell(cell, v);
            app.auditionDrum(track, row.id, v);
            app.commit({ skip: 'edit' });
          }
        });
        // Mouse: press and drag across cells to paint them all the same.
        cell.addEventListener('pointerdown', e => {
          if (e.pointerType !== 'mouse' || e.button !== 0 || e.shiftKey) return;
          paint = pattern.rows[row.id][s] > 0 ? 0 : 0.8;
          pattern.rows[row.id][s] = paint;
          this.paintCell(cell, paint);
          if (paint) app.auditionDrum(track, row.id, paint);
        });
        cell.addEventListener('pointerenter', e => {
          if (paint == null || e.pointerType !== 'mouse' || e.buttons !== 1) return;
          if (pattern.rows[row.id][s] === paint) return;
          pattern.rows[row.id][s] = paint;
          this.paintCell(cell, paint);
        });
        this.cells.push(cell);
        grid.append(cell);
      }
    }
    this.el.append(grid);
    const saved = app.rollScroll.get(pattern.id);
    if (saved) requestAnimationFrame(() => { this.el.scrollLeft = saved[0]; this.el.scrollTop = saved[1]; });
    this.el.addEventListener('scroll', () => app.rollScroll.set(pattern.id, [this.el.scrollLeft, this.el.scrollTop]), { passive: true });
  }

  paintCell(cell, v) {
    cell.classList.toggle('on', v > 0);
    cell.classList.toggle('acc', v >= 1);
    cell.setAttribute('aria-pressed', String(v > 0));
  }

  /** Highlight the step being played (-1 for none). */
  setNow(step) {
    if (step === this.now) return;
    const steps = this.pattern.bars * STEPS_PER_BAR;
    for (let r = 0; r < DRUM_ROWS.length; r++) {
      if (this.now >= 0) this.cells[r * steps + this.now]?.classList.remove('now');
      if (step >= 0) this.cells[r * steps + step]?.classList.add('now');
    }
    this.now = step;
  }

  destroy() {
    this.cleanup?.();
  }
}
