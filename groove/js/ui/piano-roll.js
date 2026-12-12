// Piano roll for melodic patterns, drawn on a canvas.
// Mouse: click empty = add (drag to set length), drag note = move, drag right edge = resize,
//        click note = delete.
// Touch: tap empty = add, tap note = delete, long-press a note then drag = move/resize;
//        a plain swipe scrolls.

import { h } from './dom.js';
import { STEPS_PER_BAR, PITCH_MIN, PITCH_MAX, noteAt, addNote, moveNote, resizeNote, removeNote } from '../core/song.js';
import { noteName, isBlackKey, inScale, snapToScale, chordInScale } from '../core/theory.js';
import { arpeggiate } from '../core/arp.js';

const KEYS_W = 52;
const ROWS = PITCH_MAX - PITCH_MIN + 1;

export class PianoRoll {
  constructor(app, track, pattern) {
    this.app = app;
    this.track = track;
    this.pattern = pattern;
    this.touch = matchMedia('(pointer: coarse)').matches;
    this.RH = this.touch ? 20 : 16;
    this.SW = this.touch ? 26 : 24;
    this.now = -1;
    this.drag = null;
    this.el = h('div.roll-wrap');
    this.keys = h('canvas.roll-keys', { 'aria-hidden': 'true' });
    this.cv = h('canvas.roll-canvas', { role: 'img', 'aria-label': `${pattern.name} 钢琴卷帘` });
    this.el.append(h('div.roll-inner', this.keys, this.cv));
    this.bind();
    this.el.addEventListener('scroll', () => { if (this.scrolled) app.rollScroll.set(pattern.id, [this.el.scrollLeft, this.el.scrollTop]); }, { passive: true });
    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(this.el);
  }

  get steps() { return this.pattern.bars * STEPS_PER_BAR; }

  layout(first = false) {
    const avail = this.el.clientWidth - KEYS_W - 2;
    if (avail <= 0) return;
    const sw = Math.max(this.touch ? 26 : 24, Math.floor(avail / this.steps));
    const changed = sw !== this.SW || !this.sized;
    this.sized = true;
    this.SW = sw;
    if (changed) this.size();
    if (first || !this.scrolled) {
      this.scrolled = true;
      const saved = this.app.rollScroll.get(this.pattern.id);
      if (saved) { [this.el.scrollLeft, this.el.scrollTop] = saved; return; }
      const notes = this.pattern.notes;
      const mid = notes.length ? notes.reduce((s, n) => s + n.pitch, 0) / notes.length : 60;
      this.el.scrollTop = Math.max(0, (PITCH_MAX - mid) * this.RH - this.el.clientHeight / 2);
    }
  }

  size() {
    const dpr = window.devicePixelRatio || 1;
    const w = this.steps * this.SW, hgt = ROWS * this.RH;
    for (const [c, cw] of [[this.cv, w], [this.keys, KEYS_W]]) {
      c.width = cw * dpr;
      c.height = hgt * dpr;
      c.style.width = `${cw}px`;
      c.style.height = `${hgt}px`;
    }
    this.drawKeys();
    this.draw();
  }

  drawKeys() {
    const g = this.keys.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.font = '10px system-ui, sans-serif';
    g.textBaseline = 'middle';
    for (let p = PITCH_MAX; p >= PITCH_MIN; p--) {
      const y = (PITCH_MAX - p) * this.RH;
      const black = isBlackKey(p);
      g.fillStyle = black ? '#26252e' : '#d9d6e2';
      g.fillRect(0, y, KEYS_W, this.RH);
      g.fillStyle = '#0006';
      g.fillRect(0, y + this.RH - 1, KEYS_W, 1);
      if (p % 12 === 0) {
        g.fillStyle = '#4a4658';
        g.fillText(noteName(p), 6, y + this.RH / 2);
      }
    }
  }

  draw() {
    const { RH, SW, pattern, track, app } = this;
    const g = this.cv.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const w = this.steps * SW, hgt = ROWS * RH;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const key = app.song.key;
    const snap = app.snap;
    for (let p = PITCH_MAX; p >= PITCH_MIN; p--) {
      const y = (PITCH_MAX - p) * RH;
      let c = isBlackKey(p) ? '#17161e' : '#1e1d27';
      if (snap) c = inScale(p, key.root, key.scale) ? (isBlackKey(p) ? '#1f1e2a' : '#23222e') : '#121117';
      g.fillStyle = c;
      g.fillRect(0, y, w, RH);
      if (snap && ((p - key.root) % 12 + 12) % 12 === 0) { g.fillStyle = 'rgba(255,122,89,.07)'; g.fillRect(0, y, w, RH); }
      g.fillStyle = p % 12 === 0 ? '#34323f' : '#24232d';
      g.fillRect(0, y + RH - 1, w, 1);
    }
    for (let s = 0; s <= this.steps; s++) {
      g.fillStyle = s % 16 === 0 ? '#5a5768' : s % 4 === 0 ? '#36343f' : '#25242e';
      g.fillRect(s * SW - (s % 16 === 0 ? 1 : 0), 0, s % 16 === 0 ? 2 : 1, hgt);
    }
    const arp = track.arp?.on;
    for (const n of pattern.notes) {
      const x = n.step * SW + 1, y = (PITCH_MAX - n.pitch) * RH + 1;
      const nw = n.len * SW - 2, nh = RH - 2;
      g.globalAlpha = (arp ? 0.3 : 0.55) + (arp ? 0.25 : 0.45) * n.vel;
      g.fillStyle = track.color;
      roundRect(g, x, y, nw, nh, 3);
      g.fill();
      g.globalAlpha = 1;
      g.strokeStyle = this.drag?.note === n ? '#fff' : 'rgba(255,255,255,.35)';
      g.lineWidth = this.drag?.note === n ? 2 : 1;
      g.stroke();
      if (nw > 26 && RH >= 16) {
        g.fillStyle = 'rgba(0,0,0,.6)';
        g.font = '10px system-ui, sans-serif';
        g.textBaseline = 'middle';
        g.fillText(noteName(n.pitch), x + 4, y + nh / 2);
      }
    }
    // With the arpeggiator on, the chords are only "held keys": show what actually plays.
    if (arp && pattern.notes.length) {
      g.fillStyle = '#fff';
      g.globalAlpha = 0.9;
      for (const n of arpeggiate(pattern.notes, this.steps, track.arp)) {
        g.fillRect(n.step * SW + 1, (PITCH_MAX - n.pitch) * RH + RH / 2 - 2, Math.max(3, n.len * SW - 2), 4);
      }
      g.globalAlpha = 1;
    }
    if (this.now >= 0) {
      g.fillStyle = '#ff7a59';
      g.fillRect(this.now * SW, 0, 2, hgt);
    }
  }

  setNow(step) {
    if (step === this.now) return;
    this.now = step;
    this.draw();
  }

  hit(e) {
    const r = this.cv.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const step = Math.max(0, Math.min(this.steps - 1, Math.floor(x / this.SW)));
    const pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, PITCH_MAX - Math.floor(y / this.RH)));
    return { x, y, step, pitch };
  }

  snapPitch(p) {
    const k = this.app.song.key;
    return this.app.snap ? snapToScale(p, k.root, k.scale) : p;
  }

  bind() {
    const cv = this.cv;
    let touchState = null;

    const startDrag = (e, note, at) => {
      const edge = at.x > (note.step + note.len) * this.SW - Math.min(10, (note.len * this.SW) / 3);
      this.drag = { note, mode: edge ? 'resize' : 'move', grab: at.step - note.step, moved: false, pitch: note.pitch, created: false };
      cv.classList.add('dragging');
      this.draw();
    };

    // One note, or a whole chord with the chord brush; returns the notes (root first).
    const create = at => {
      const k = this.app.song.key;
      const brush = this.app.brush || 'single';
      const pitches = brush === 'single'
        ? [this.snapPitch(at.pitch)]
        : chordInScale(at.pitch, k.root, k.scale, brush).filter(p => p <= PITCH_MAX);
      const notes = pitches.map(pitch => addNote(this.pattern, { step: at.step, len: this.app.noteLen, pitch, vel: 0.8 }));
      for (const p of pitches) this.app.audition(this.track, p);
      return notes;
    };

    cv.addEventListener('pointerdown', e => {
      if (e.button > 0) return;
      const at = this.hit(e);
      const idx = noteAt(this.pattern, at.step, at.pitch);
      if (e.pointerType === 'mouse') {
        cv.setPointerCapture(e.pointerId);
        if (idx >= 0) {
          startDrag(e, this.pattern.notes[idx], at);
        } else {
          const chord = create(at);
          const note = chord[0];
          this.drag = { note, chord, mode: 'resize', grab: 0, moved: true, pitch: note.pitch, created: true, from: note.step };
          this.draw();
        }
        return;
      }
      // Touch / pen: decide on release (tap) or after a long press (drag).
      touchState = { id: e.pointerId, x: e.clientX, y: e.clientY, at, idx, timer: 0 };
      if (idx >= 0) {
        touchState.timer = setTimeout(() => {
          if (!touchState) return;
          navigator.vibrate?.(15);
          startDrag(e, this.pattern.notes[idx], at);
          touchState.dragging = true;
        }, 380);
      }
    });

    // While dragging a note with a finger, stop the page from scrolling.
    cv.addEventListener('touchmove', e => { if (this.drag) e.preventDefault(); }, { passive: false });

    cv.addEventListener('pointermove', e => {
      if (touchState && !touchState.dragging && e.pointerId === touchState.id) {
        if (Math.hypot(e.clientX - touchState.x, e.clientY - touchState.y) > 8) { clearTimeout(touchState.timer); touchState = null; }
        return;
      }
      const d = this.drag;
      if (!d) return;
      const at = this.hit(e);
      const n = d.note;
      if (d.mode === 'move') {
        const step = Math.max(0, Math.min(this.steps - n.len, at.step - d.grab));
        const pitch = this.snapPitch(at.pitch);
        if (step !== n.step || pitch !== n.pitch) {
          d.moved = true;
          if (pitch !== n.pitch) this.app.audition(this.track, pitch);
          n.step = step;
          n.pitch = pitch;
          this.draw();
        }
      } else {
        if (d.created && !d.resized && at.step === d.from) return; // a click's jitter isn't a resize
        d.resized = true;
        const len = Math.max(1, Math.min(this.steps - n.step, at.step - n.step + 1));
        if (len !== n.len) {
          d.moved = true;
          for (const c of d.chord || [n]) c.len = len;
          this.draw();
        }
      }
    });

    const finish = e => {
      if (touchState && e.pointerId === touchState.id && !touchState.dragging) {
        clearTimeout(touchState.timer);
        const { at, idx } = touchState;
        touchState = null;
        if (e.type === 'pointercancel') return;
        if (idx >= 0) removeNote(this.pattern, idx);
        else this.app.noteLen = create(at)[0].len;
        this.draw();
        this.app.commit({ skip: 'edit' });
        return;
      }
      touchState = null;
      const d = this.drag;
      if (!d) return;
      this.drag = null;
      cv.classList.remove('dragging');
      if (d.mode === 'move' && !d.moved && e.type !== 'pointercancel') {
        removeNote(this.pattern, this.pattern.notes.indexOf(d.note));
      } else if (d.mode === 'move') {
        moveNote(this.pattern, d.note, d.note.step, d.note.pitch);
      } else {
        for (const c of d.chord || [d.note]) resizeNote(this.pattern, c, c.len);
        this.app.noteLen = d.note.len;
      }
      this.draw();
      this.app.commit({ skip: 'edit' });
    };
    cv.addEventListener('pointerup', finish);
    cv.addEventListener('pointercancel', finish);
    cv.addEventListener('contextmenu', e => e.preventDefault());

    this.keys.addEventListener('pointerdown', e => {
      const r = this.keys.getBoundingClientRect();
      const pitch = PITCH_MAX - Math.floor((e.clientY - r.top) / this.RH);
      this.app.audition(this.track, pitch);
    });
  }

  destroy() {
    this.ro.disconnect();
  }
}

function roundRect(g, x, y, w, hgt, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + hgt, r);
  g.arcTo(x + w, y + hgt, x, y + hgt, r);
  g.arcTo(x, y + hgt, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
