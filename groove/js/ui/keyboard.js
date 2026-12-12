// Live playing: on-screen piano (multi-touch, glissando) or drum pads, the computer keyboard,
// and Web MIDI. While recording and playing, notes are quantized into the selected pattern.

import { h, $, toast } from './dom.js';
import { DRUM_ROWS, STEPS_PER_BAR, addNote, clipAt, patternSteps, setStep, ACCENT } from '../core/song.js';
import { isBlackKey, noteName } from '../core/theory.js';

// Computer keys -> semitone offset from the base octave (a piano-like layout on the home row).
const GM_DRUMS = { 35: 'kick', 36: 'kick', 37: 'rim', 38: 'snare', 40: 'snare', 39: 'clap', 42: 'hatClosed', 44: 'hatClosed', 46: 'hatOpen', 41: 'tom', 43: 'tom', 45: 'tom', 47: 'tom', 48: 'tom', 50: 'tom', 56: 'cowbell' };
const KEYMAP = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15, ';': 16 };

export class Keyboard {
  constructor(app) {
    this.app = app;
    this.base = 60;
    this.el = $('#keyboard');
    this.pointers = new Map(); // pointerId -> pitch
    this.down = new Map(); // `${source}:${pitch}` -> record info
    this.bindComputer();
    $('#oct-down').onclick = () => this.shift(-12);
    $('#oct-up').onclick = () => this.shift(12);
    new ResizeObserver(() => this.render()).observe(this.el);
  }

  shift(n) {
    this.base = Math.max(24, Math.min(84, this.base + n));
    $('#oct').value = noteName(this.base);
    this.render();
  }

  render() {
    const track = this.app.track();
    $('#oct').value = noteName(this.base);
    $('#keys-target').textContent = track ? `弹奏：${track.name}` : '';
    this.el.textContent = '';
    this.el.className = track?.kind === 'drums' ? 'pads' : 'keyboard';
    if (!track) return;
    if (track.kind === 'drums') {
      DRUM_ROWS.forEach((row, i) => {
        const pad = h('button.pad', { dataset: { pitch: this.base + i } }, row.name);
        this.el.append(pad);
      });
    } else {
      const width = this.el.clientWidth || 360;
      const whites = Math.max(7, Math.min(29, Math.floor(width / 40)));
      const ww = width / whites;
      let p = this.base, wi = 0;
      while (wi < whites) {
        if (!isBlackKey(p)) {
          this.el.append(h('div.wkey', { dataset: { pitch: p } }, p % 12 === 0 ? noteName(p) : ''));
          wi++;
        } else {
          this.el.append(h('div.bkey', { dataset: { pitch: p }, style: { left: `${wi * ww - ww * 0.32}px`, width: `${ww * 0.64}px` } }));
        }
        p++;
      }
    }
    this.bindPointers();
  }

  keyEl(pitch) {
    return this.el.querySelector(`[data-pitch="${pitch}"]`);
  }

  bindPointers() {
    if (this.bound) return;
    this.bound = true;
    const pitchAt = (x, y) => {
      const el = document.elementFromPoint(x, y);
      return el && this.el.contains(el) && el.dataset.pitch ? Number(el.dataset.pitch) : null;
    };
    const velAt = (el, y) => {
      if (!el) return 0.8;
      const r = el.getBoundingClientRect();
      return Math.max(0.3, Math.min(1, 0.35 + 0.65 * ((y - r.top) / r.height)));
    };
    this.el.addEventListener('pointerdown', e => {
      const p = pitchAt(e.clientX, e.clientY);
      if (p == null) return;
      e.preventDefault();
      this.el.setPointerCapture?.(e.pointerId);
      this.pointers.set(e.pointerId, p);
      this.press('ptr' + e.pointerId, p, velAt(this.keyEl(p), e.clientY));
    });
    this.el.addEventListener('pointermove', e => {
      if (!this.pointers.has(e.pointerId)) return;
      const p = pitchAt(e.clientX, e.clientY);
      const old = this.pointers.get(e.pointerId);
      if (p == null || p === old || this.app.track()?.kind === 'drums') return;
      this.release('ptr' + e.pointerId, old);
      this.pointers.set(e.pointerId, p);
      this.press('ptr' + e.pointerId, p, velAt(this.keyEl(p), e.clientY));
    });
    const up = e => {
      if (!this.pointers.has(e.pointerId)) return;
      this.release('ptr' + e.pointerId, this.pointers.get(e.pointerId));
      this.pointers.delete(e.pointerId);
    };
    this.el.addEventListener('pointerup', up);
    this.el.addEventListener('pointercancel', up);
    this.el.addEventListener('contextmenu', e => e.preventDefault());
  }

  bindComputer() {
    const typing = () => {
      const a = document.activeElement;
      return a && (a.tagName === 'INPUT' && a.type !== 'range' || a.tagName === 'SELECT' || a.tagName === 'TEXTAREA');
    };
    window.addEventListener('keydown', e => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing() || e.repeat) return;
      const k = e.key.toLowerCase();
      if (k === 'z') { this.shift(-12); return; }
      if (k === 'x') { this.shift(12); return; }
      if (!(k in KEYMAP)) return;
      e.preventDefault();
      this.press('key' + k, this.base + KEYMAP[k], 0.8);
    });
    window.addEventListener('keyup', e => {
      const k = e.key.toLowerCase();
      const info = this.down.get('key' + k);
      if (info) this.release('key' + k, info.pitch);
    });
    window.addEventListener('blur', () => { for (const [src, info] of [...this.down]) this.release(src, info.pitch); });
  }

  async connectMidi() {
    if (!navigator.requestMIDIAccess) { toast('这个浏览器不支持 Web MIDI（Safari 目前不支持）'); return; }
    try {
      const access = await navigator.requestMIDIAccess();
      const hook = () => {
        let n = 0;
        for (const input of access.inputs.values()) {
          n++;
          input.onmidimessage = ({ data }) => {
            const [st, note, vel] = data;
            const cmd = st & 0xf0;
            if (cmd === 0x90 && vel > 0) this.press('midi' + note, note, vel / 127);
            else if (cmd === 0x80 || (cmd === 0x90 && vel === 0)) this.release('midi' + note, note);
          };
        }
        return n;
      };
      access.onstatechange = hook;
      const n = hook();
      toast(n ? `已连接 ${n} 个 MIDI 设备` : '没有找到 MIDI 设备，插上后会自动连接');
    } catch {
      toast('没有获得 MIDI 权限');
    }
  }

  /** A key went down (source identifies the finger / key / MIDI note). */
  press(source, pitch, vel) {
    const app = this.app;
    const track = app.track();
    if (!track) return;
    if (this.down.has(source)) this.release(source, this.down.get(source).pitch);
    this.keyEl(pitch)?.classList.add('down');
    const info = { pitch, vel, track: track.id, start: app.recordPosition() };
    this.down.set(source, info);
    if (track.kind === 'drums') {
      const row = this.drumRow(source, pitch);
      app.auditionDrum(track, row, vel);
      if (info.start != null) this.recordDrum(track, row, info.start, vel);
      return;
    }
    app.liveNoteOn(track, pitch, vel);
  }

  /** Pads and computer keys count up from the base note; MIDI uses the General MIDI drum map. */
  drumRow(source, pitch) {
    if (source.startsWith('midi') && GM_DRUMS[pitch]) return GM_DRUMS[pitch];
    return DRUM_ROWS[((pitch - this.base) % 8 + 8) % 8].id;
  }

  release(source, pitch) {
    const app = this.app;
    const info = this.down.get(source);
    this.down.delete(source);
    this.keyEl(pitch)?.classList.remove('down');
    if (!info) return;
    const track = app.song.tracks.find(t => t.id === info.track);
    if (!track || track.kind === 'drums') return;
    app.liveNoteOff(track, pitch);
    if (info.start != null) {
      const end = app.recordPosition();
      if (end != null) this.recordNote(track, info, end);
    }
  }

  /** Where a recorded song step lands inside the selected pattern. */
  target(track, songStep) {
    const pattern = track.patterns.find(p => p.id === this.app.sel.pattern) || track.patterns[0];
    const steps = patternSteps(pattern);
    const bar = Math.floor(songStep / STEPS_PER_BAR);
    const hit = clipAt(track, bar);
    const local = hit && hit.pattern === pattern ? songStep - hit.clip.bar * STEPS_PER_BAR : songStep % steps;
    return { pattern, step: ((Math.round(local) % steps) + steps) % steps, steps };
  }

  recordNote(track, info, end) {
    const { pattern, step } = this.target(track, info.start);
    let len = end - info.start;
    if (len < 0) len += this.app.loopSteps(); // released after the loop wrapped
    addNote(pattern, { step, len: Math.max(1, Math.round(len)), pitch: info.pitch, vel: info.vel });
    this.app.commit();
  }

  recordDrum(track, row, start, vel) {
    const { pattern, step } = this.target(track, start);
    setStep(pattern, row, step, vel > 0.9 ? ACCENT : 0.8);
    this.app.commit();
  }
}
