// Turning the song into timed events.
//
// collectEvents() lists the notes/hits that start on the global 16th steps in [from, to).
// Transport is the "two clocks" scheduler: a coarse timer calls tick() every ~25 ms and it
// schedules, against the precise audio clock, everything that starts within the lookahead.
// Playback runs on an unwrapped linear step counter; loop wrapping maps linear steps to song
// steps in contiguous segments, so every event is scheduled exactly once, even across a loop
// seam or a tempo change.

import { STEPS_PER_BAR, findPattern, songEndBar, DRUM_IDS } from './song.js';
import { arpeggiate } from './arp.js';

export function stepDuration(bpm) {
  return 60 / bpm / 4;
}

/**
 * Swing delays every odd 16th by `swing` of a step (1/3 gives a triplet shuffle). Positions in
 * between (1/32 and triplet arpeggios) are stretched to match, so the order never changes.
 */
export function swingOffset(step, swing) {
  if (!swing) return 0;
  const q = ((step % 2) + 2) % 2;
  return q <= 1 ? q * swing : (2 - q) * swing;
}

/**
 * Events starting on integer song steps s with from <= s < to.
 * Drum event: { track, type: 'drum', row, vel, step }
 * Note event: { track, type: 'note', pitch, vel, step, len }
 */
export function collectEvents(song, from, to) {
  const out = [];
  if (!(to > from)) return out;
  for (const track of song.tracks) {
    for (const clip of track.clips) {
      const pattern = findPattern(track, clip.pattern);
      if (!pattern) continue;
      const base = clip.bar * STEPS_PER_BAR;
      const len = pattern.bars * STEPS_PER_BAR;
      if (base >= to || base + len <= from) continue;
      const lo = Math.max(0, Math.ceil(from - base));
      const hi = Math.min(len, Math.ceil(to - base)); // exclusive
      if (pattern.rows) {
        for (const row of DRUM_IDS) {
          const r = pattern.rows[row];
          if (!r) continue;
          for (let i = lo; i < hi; i++) {
            if (r[i] > 0) out.push({ track: track.id, type: 'drum', row, vel: r[i], step: base + i });
          }
        }
      } else if (pattern.notes) {
        if (track.arp?.on) {
          // Arpeggiated notes can fall between steps: compare positions directly.
          for (const n of arpeggiate(pattern.notes, len, track.arp)) {
            const at = base + n.step;
            if (at >= from && at < to) out.push({ track: track.id, type: 'note', pitch: n.pitch, vel: n.vel, step: at, len: n.len });
          }
        } else {
          for (const n of pattern.notes) {
            if (n.step >= lo && n.step < hi) out.push({ track: track.id, type: 'note', pitch: n.pitch, vel: n.vel, step: base + n.step, len: n.len });
          }
        }
      }
    }
  }
  out.sort((a, b) => a.step - b.step);
  return out;
}

/** Every event of a straight (unlooped) render from song step `from` to `to`, with times in seconds. */
export function timedEvents(song, from, to) {
  const sd = stepDuration(song.bpm);
  return collectEvents(song, from, to).map(e => ({
    ...e,
    time: (e.step - from + swingOffset(e.step, song.swing)) * sd,
    duration: e.len ? e.len * sd : 0
  }));
}

/** Length in seconds of song steps [from, to) at the song tempo. */
export function spanSeconds(song, from, to) {
  return (to - from) * stepDuration(song.bpm);
}

function loopSteps(song, startStep) {
  const l = song.loop;
  if (!l || !l.on) return null;
  const a = l.start * STEPS_PER_BAR, b = l.end * STEPS_PER_BAR;
  if (b <= a || startStep >= b) return null; // started past the loop: play on to the end
  return { a, b };
}

export class Transport {
  /**
   * @param {object} o
   * @param {() => object} o.getSong   current song (read on every tick, so edits are heard live)
   * @param {() => number} o.now       audio clock in seconds
   * @param {(ev, time, stepDur) => void} o.onEvent
   * @param {() => void} [o.onEnd]     reached the end of an unlooped song
   * @param {(step, time) => void} [o.onBeat] every quarter note (for the metronome)
   */
  constructor({ getSong, now, onEvent, onEnd = () => {}, onBeat = null, lookahead = 0.12 }) {
    Object.assign(this, { getSong, now, onEvent, onEnd, onBeat, lookahead });
    this.playing = false;
    this.anchor = null;
    this.prevAnchor = null;
  }

  /** Start at song step `fromStep`, with the first step at audio time `at` (default: now + 50 ms). */
  start(fromStep = 0, at = this.now() + 0.05) {
    const song = this.getSong();
    this.playing = true;
    this.prevAnchor = null;
    this.anchor = { t0: at, p0: fromStep, sd: stepDuration(song.bpm), loop: loopSteps(song, fromStep), key: this.configKey(song) };
    this.scheduled = 0; // linear steps already handed out, relative to the anchor
    this.endStep = songEndBar(song) * STEPS_PER_BAR;
    this.tick();
  }

  stop() {
    this.playing = false;
  }

  configKey(song) {
    const l = song.loop || {};
    return `${song.bpm}|${l.on}|${l.start}|${l.end}`;
  }

  /** Linear step (relative to anchor) -> song step. */
  map(u, anchor = this.anchor) {
    const pos = anchor.p0 + u;
    const L = anchor.loop;
    if (!L || pos < L.b) return pos;
    return L.a + ((pos - L.b) % (L.b - L.a));
  }

  /** Song position (fractional step) at audio time t. */
  position(t = this.now()) {
    if (!this.anchor) return 0;
    const a = this.prevAnchor && t < this.anchor.t0 ? this.prevAnchor : this.anchor;
    return this.map(Math.max(0, (t - a.t0) / a.sd), a);
  }

  /** Re-anchor at the scheduling frontier so a tempo/loop edit applies from there on. */
  reanchor(song) {
    const a = this.anchor;
    const p = this.map(this.scheduled);
    const t = a.t0 + this.scheduled * a.sd;
    this.prevAnchor = a;
    this.anchor = { t0: t, p0: p, sd: stepDuration(song.bpm), loop: loopSteps(song, p), key: this.configKey(song) };
    this.scheduled = 0;
  }

  tick() {
    if (!this.playing) return;
    const song = this.getSong();
    if (this.configKey(song) !== this.anchor.key) this.reanchor(song);
    this.endStep = songEndBar(song) * STEPS_PER_BAR;
    const a = this.anchor;
    const now = this.now();
    if (!a.loop && this.position(now) >= this.endStep) {
      this.stop();
      this.onEnd();
      return;
    }
    const target = (now + this.lookahead - a.t0) / a.sd;
    if (target <= this.scheduled) return;
    this.scheduleLinear(song, this.scheduled, target);
    this.scheduled = target;
  }

  scheduleLinear(song, u0, u1) {
    const a = this.anchor;
    const L = a.loop;
    let u = u0;
    while (u < u1) {
      const s = this.map(u);
      // Song steps advance with u until the next loop seam.
      let segEnd = u1;
      if (L && a.p0 + u1 > L.b) {
        const seamU = s < L.b ? u + (L.b - s) : u1;
        segEnd = Math.min(u1, seamU);
      }
      const sEnd = s + (segEnd - u);
      const limit = Math.min(sEnd, a.loop ? Infinity : this.endStep);
      for (const ev of collectEvents(song, s, limit)) {
        const evU = u + (ev.step - s);
        const time = a.t0 + (evU + swingOffset(ev.step, song.swing)) * a.sd;
        this.onEvent(ev, time, a.sd);
      }
      if (this.onBeat) {
        for (let b = Math.ceil(s / 4) * 4; b < limit; b += 4) this.onBeat(b, a.t0 + (u + (b - s)) * a.sd);
      }
      if (segEnd === u) break; // safety: no progress possible
      u = segEnd;
    }
  }
}
