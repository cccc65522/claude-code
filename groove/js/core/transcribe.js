// Hum (or sing, whistle, play) a melody -> notes.
//
// 1. Pitch track: the recording is low-passed and decimated to ~11 kHz (a voice's fundamental
//    is far below that), then every 10 ms a YIN pitch estimate and a level are taken.
// 2. Notes: frames that are loud enough and periodic are "voiced"; a 5-frame median removes
//    single-frame octave slips. A note ends at a silence, when the pitch moves away for more
//    than 40 ms (so vibrato and scoops don't split notes), or at a short dip in loudness (the
//    same pitch sung twice). Its pitch is the median of its middle part,
//    skipping the slide into the note.
// 3. Grid: start and end are rounded to 16ths at the song tempo, the pitch optionally snapped
//    into the key, and the line kept monophonic.

import { detectPitch, rms } from './analysis.js';
import { freqToMidi, snapToScale } from './theory.js';
import { PITCH_MIN, PITCH_MAX } from './song.js';

/** Windowed-sinc low-pass, then keep every `factor`-th sample. */
export function decimate(x, factor) {
  if (factor <= 1) return Float32Array.from(x);
  const taps = 8 * factor + 1, half = (taps - 1) / 2, fc = 0.45 / factor;
  const k = new Float32Array(taps);
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const n = i - half;
    const sinc = n === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * n) / (Math.PI * n);
    k[i] = sinc * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (taps - 1)));
    sum += k[i];
  }
  for (let i = 0; i < taps; i++) k[i] /= sum;
  const out = new Float32Array(Math.floor(x.length / factor));
  for (let o = 0; o < out.length; o++) {
    const c = o * factor - half;
    let acc = 0;
    for (let j = 0; j < taps; j++) {
      const idx = c + j;
      if (idx >= 0 && idx < x.length) acc += x[idx] * k[j];
    }
    out[o] = acc;
  }
  return out;
}

/** Decimation factor that brings a sample rate down to about 11 kHz. */
export const decimationFor = sampleRate => Math.max(1, Math.floor(sampleRate / 11025));

/**
 * Pitch and level every `hop` seconds.
 * @returns {Array<{t:number, level:number, midi:number|null}>} t = centre of the analysis window
 */
export function pitchTrack(samples, sampleRate, { hop = 0.01, minHz = 65, maxHz = 1600 } = {}) {
  const factor = decimationFor(sampleRate);
  const x = decimate(samples, factor);
  const sr = sampleRate / factor;
  const step = Math.max(1, Math.round(sr * hop));
  const size = 2 ** Math.ceil(Math.log2((2.5 * sr) / minHz));
  const near = Math.round(sr * 0.012); // ±12 ms around the centre, for quick changes in level
  const frames = [];
  for (let start = 0; start + size <= x.length; start += step) {
    const level = rms(x, start, start + size);
    const mid = start + size / 2;
    const f = level > 1e-4 ? detectPitch(x, sr, { offset: start, size, minHz, maxHz, threshold: 0.15 }) : 0;
    frames.push({ t: mid / sr, level, short: rms(x, mid - near, mid + near), midi: f >= minHz && f <= maxHz ? freqToMidi(f) : null });
  }
  return frames;
}

/** Pitch of the last `seconds` of a live buffer, for the tuner (null when nothing clear). */
export function livePitch(samples, sampleRate, seconds = 0.06) {
  const n = Math.min(samples.length, Math.round(sampleRate * seconds));
  if (n < 256) return null;
  const factor = decimationFor(sampleRate);
  const x = decimate(samples.subarray(samples.length - n), factor);
  const sr = sampleRate / factor;
  const level = rms(x);
  if (level < 0.004) return null;
  const f = detectPitch(x, sr, { size: x.length, minHz: 65, maxHz: 1600, threshold: 0.15 });
  return f >= 65 && f <= 1600 ? { midi: freqToMidi(f), level } : null;
}

const median = a => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s[s.length >> 1];
};

/** Mean of the values within a semitone of their median: averages vibrato out, ignores strays. */
function centreOf(a) {
  const mid = median(a);
  let sum = 0, n = 0;
  for (const v of a) if (Math.abs(v - mid) <= 1) { sum += v; n++; }
  return sum / n;
}

/**
 * Group frames into notes.
 * @returns {Array<{start, end, midi, level}>} seconds; midi is fractional (cents preserved)
 */
export function segmentNotes(frames, { minDur = 0.08, gap = 2, jump = 0.75, hold = 4, dipFrames = 8 } = {}) {
  if (!frames.length) return [];
  const levels = frames.map(f => f.level).sort((a, b) => a - b);
  const floor = levels[Math.floor(levels.length * 0.1)];
  const top = levels[Math.floor(levels.length * 0.97)];
  // Above the background, but never above the singing itself (a take sung from end to end has
  // no quiet frames, so its 10th percentile is the voice).
  const thr = Math.max(0.003, Math.min(floor * 3, top * 0.3), top * 0.1);
  const voiced = frames.map(f => f.level > thr && f.midi != null);
  const smooth = frames.map((f, i) => {
    if (!voiced[i]) return null;
    const w = [];
    for (let k = i - 2; k <= i + 2; k++) if (voiced[k]) w.push(frames[k].midi);
    return median(w);
  });
  const dt = frames.length > 1 ? frames[1].t - frames[0].t : 0.01;
  const loud = i => frames[i].short ?? frames[i].level;

  const notes = [];
  let cur = null;
  const close = endIdx => {
    if (!cur) return;
    const end = frames[endIdx].t + dt / 2;
    const p = cur.pitches;
    // The middle of the note: singers slide into and out of pitches.
    const body = p.length >= 5 ? p.slice(Math.floor(p.length * 0.2), Math.ceil(p.length * 0.85)) : p;
    if (end - cur.start >= minDur) notes.push({ start: cur.start, end, midi: median(body), level: cur.peak });
    cur = null;
  };
  const open = i => {
    cur = { start: frames[i].t - dt / 2, pitches: [smooth[i]], peak: frames[i].level, away: 0, fall: null, dip: null, from: i };
  };
  // End the current note before frame `at` and start a new one there (at its first pitched frame).
  const restart = (i, at) => {
    close(at - 1);
    while (smooth[at] == null) at++; // frame i itself is pitched
    open(at);
    for (let k = at + 1; k <= i; k++) if (smooth[k] != null) cur.pitches.push(smooth[k]);
  };
  const recentMax = i => {
    let m = 0;
    for (let k = Math.max(cur.from, i - 10); k < i; k++) m = Math.max(m, loud(k));
    return m;
  };

  let silent = 0;
  for (let i = 0; i < frames.length; i++) {
    const m = smooth[i];
    if (m == null) {
      silent++;
      if (cur && silent >= gap) close(i - silent);
      continue;
    }
    silent = 0;
    if (!cur) { open(i); continue; }
    // Same pitch sung again: the level drops below half and comes back within 80 ms. A slower
    // wobble (tremolo), swell or fade is not a new note.
    const lvl = loud(i);
    if (!cur.dip) {
      const ref = recentMax(i);
      if (lvl < 0.7 * ref) cur.fall ??= { at: i, ref };
      else cur.fall = null;
      if (cur.fall && i - cur.from > 4 && lvl < 0.5 * cur.fall.ref) cur.dip = { ...cur.fall, low: i };
    }
    if (cur.dip) {
      const d = cur.dip;
      if (lvl < loud(d.low)) d.low = i;
      if (lvl > 0.8 * d.ref) {
        cur.dip = cur.fall = null;
        if (i - d.at <= dipFrames) { restart(i, d.low + 1); continue; }
      } else if (i - d.at > 40) cur.dip = cur.fall = null; // faded out: forget it
    }
    // A new pitch: away from the last quarter second's average (which spans a vibrato cycle)
    // for a few frames in a row.
    const centre = centreOf(cur.pitches.slice(-25));
    if (Math.abs(m - centre) > jump) {
      cur.away++;
      if (cur.away >= hold) restart(i, i - hold + 1);
      continue;
    }
    cur.away = 0;
    cur.pitches.push(m);
    cur.peak = Math.max(cur.peak, frames[i].level);
  }
  close(frames.length - 1 - silent);
  return notes;
}

/**
 * Notes in seconds -> pattern notes on the 16th grid.
 * @param {object} o
 * @param {number} o.stepSec      length of a 16th
 * @param {number} [o.offset]     time (s) of step 0 in the recording
 * @param {number} o.totalSteps   pattern length
 * @param {boolean} [o.snap]      snap pitches into the key
 * @param {number} [o.transpose]  semitones (±12 for an octave)
 */
export function quantizeNotes(notes, { stepSec, offset = 0, totalSteps, snap = false, root = 0, scale = 'major', transpose = 0 }) {
  const top = Math.max(1e-9, ...notes.map(n => n.level));
  const out = [];
  for (const n of notes) {
    let step = Math.round((n.start - offset) / stepSec);
    const end = Math.round((n.end - offset) / stepSec);
    if (end <= 0 || step >= totalSteps) continue;
    step = Math.max(0, step);
    const len = Math.max(1, Math.min(totalSteps - step, end - step));
    let pitch = Math.round(n.midi) + transpose;
    if (snap) pitch = snapToScale(pitch, root, scale);
    while (pitch < PITCH_MIN) pitch += 12;
    while (pitch > PITCH_MAX) pitch -= 12;
    const vel = Math.round(Math.min(1, 0.45 + 0.55 * Math.sqrt(n.level / top)) * 100) / 100;
    out.push({ step, len, pitch, vel });
  }
  // One line: a note that starts where another is still sounding cuts it short; two on one step keep the longer.
  out.sort((a, b) => a.step - b.step || b.len - a.len);
  const mono = [];
  for (const n of out) {
    const prev = mono[mono.length - 1];
    if (prev && prev.step === n.step) continue;
    if (prev && prev.step + prev.len > n.step) prev.len = n.step - prev.step;
    mono.push(n);
  }
  return mono;
}

/**
 * The whole job: samples -> pattern notes.
 * `align: 'first'` puts the first sung note on step 0 (for audio files); otherwise `offset` says
 * where step 0 is in the recording.
 */
export function transcribe(samples, sampleRate, o) {
  const raw = segmentNotes(pitchTrack(samples, sampleRate));
  const offset = o.align === 'first' ? (raw[0]?.start ?? 0) : (o.offset ?? 0);
  return { notes: quantizeNotes(raw, { ...o, offset }), raw };
}
