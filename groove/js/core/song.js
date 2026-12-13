// Song model and pure edit operations. Everything here is plain JSON so it can be
// saved to localStorage, exported as a file, snapshotted for undo, and tested in Node.
//
// Time grid: 4/4, 16 steps (16th notes) per bar. Patterns are 1-4 bars long and are
// placed on a track's timeline as clips; a clip is as long as its pattern.

import { normalizePatch, presetPatch } from './patches.js';
import { defaultArp, normalizeArp } from './arp.js';

export const STEPS_PER_BAR = 16;
export const MAX_BARS = 64;
export const MAX_PATTERN_BARS = 4;
export const PITCH_MIN = 24; // C1
export const PITCH_MAX = 96; // C7

export const DRUM_ROWS = [
  { id: 'kick', name: '底鼓' },
  { id: 'snare', name: '军鼓' },
  { id: 'clap', name: '拍手' },
  { id: 'hatClosed', name: '闭镲' },
  { id: 'hatOpen', name: '开镲' },
  { id: 'tom', name: '嗵鼓' },
  { id: 'rim', name: '边击' },
  { id: 'cowbell', name: '牛铃' }
];
export const DRUM_IDS = DRUM_ROWS.map(r => r.id);

export const TRACK_COLORS = ['#ff7a59', '#4cc9f0', '#b388ff', '#7bd389', '#ffd166', '#f78fb3', '#5eead4', '#a3a3ff'];

export const ACCENT = 1;
export const NORMAL = 0.8;

let idCounter = 0;
export function newId(prefix) {
  idCounter = (idCounter + 1) % 1e6;
  return `${prefix}${Date.now().toString(36)}${idCounter.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, def, lo, hi) => (Number.isFinite(Number(v)) ? clamp(Number(v), lo, hi) : def);

/** Per-track insert effects: drive 0..1, three-band EQ in dB. */
export function defaultFx() {
  return { drive: 0, low: 0, mid: 0, high: 0 };
}

export function normalizeFx(raw) {
  return {
    drive: num(raw?.drive, 0, 0, 1),
    low: num(raw?.low, 0, -15, 15),
    mid: num(raw?.mid, 0, -15, 15),
    high: num(raw?.high, 0, -15, 15)
  };
}

export function defaultKit() {
  const kit = {};
  for (const id of DRUM_IDS) kit[id] = { tune: 0, decay: 1, level: 1 };
  return kit;
}

export function makePattern(kind, bars = 1, name = '片段 1') {
  const steps = bars * STEPS_PER_BAR;
  const p = { id: newId('p'), name, bars };
  if (kind === 'drums') {
    p.rows = {};
    for (const id of DRUM_IDS) p.rows[id] = new Array(steps).fill(0);
  } else {
    p.notes = [];
  }
  return p;
}

export function makeTrack(kind, opts = {}) {
  const pattern = makePattern(kind, opts.patternBars || 1);
  return {
    id: newId('t'),
    name: opts.name || (kind === 'drums' ? '鼓组' : '合成器'),
    kind,
    color: opts.color || TRACK_COLORS[0],
    instrument: opts.instrument || (kind === 'drums' ? { type: 'drums', kit: defaultKit() } : presetPatch('epiano')),
    volume: opts.volume ?? 0.8,
    pan: opts.pan ?? 0,
    mute: false,
    solo: false,
    sends: { reverb: opts.reverb ?? 0.15, delay: opts.delay ?? 0 },
    fx: opts.fx || defaultFx(),
    patterns: [pattern],
    clips: opts.clips || [],
    ...(kind === 'synth' ? { arp: opts.arp || defaultArp() } : {})
  };
}

export function createSong(opts = {}) {
  return {
    version: 1,
    title: opts.title || '未命名',
    bpm: opts.bpm || 110,
    swing: opts.swing || 0,
    key: { root: opts.root ?? 0, scale: opts.scale || 'minor' },
    bars: opts.bars || 8,
    loop: { on: true, start: 0, end: opts.bars || 8 },
    tracks: [],
    master: { volume: 0.8, reverb: { size: 2.4 }, delay: { beats: 0.75, feedback: 0.35 } }
  };
}

export function patternSteps(pattern) {
  return pattern.bars * STEPS_PER_BAR;
}

export function findPattern(track, patternId) {
  return track.patterns.find(p => p.id === patternId) || null;
}

// ---------------------------------------------------------------- drum steps

/** Tap on a drum step: off -> normal, on -> off. */
export function toggleStep(pattern, row, step) {
  const r = pattern.rows[row];
  if (!r || step < 0 || step >= r.length) return 0;
  r[step] = r[step] > 0 ? 0 : NORMAL;
  return r[step];
}

/** Long-press / shift-click: normal <-> accent; an empty step becomes an accent. */
export function toggleAccent(pattern, row, step) {
  const r = pattern.rows[row];
  if (!r || step < 0 || step >= r.length) return 0;
  r[step] = r[step] >= ACCENT ? NORMAL : ACCENT;
  return r[step];
}

export function setStep(pattern, row, step, vel) {
  const r = pattern.rows[row];
  if (!r || step < 0 || step >= r.length) return;
  r[step] = clamp(vel, 0, 1);
}

export function clearPattern(pattern) {
  if (pattern.rows) for (const id in pattern.rows) pattern.rows[id].fill(0);
  if (pattern.notes) pattern.notes.length = 0;
}

// ---------------------------------------------------------------- notes

const overlaps = (a0, a1, b0, b1) => a0 < b1 && b0 < a1;

/** Index of the note covering (step, pitch), or -1. Later notes win (they are drawn on top). */
export function noteAt(pattern, step, pitch) {
  for (let i = pattern.notes.length - 1; i >= 0; i--) {
    const n = pattern.notes[i];
    if (n.pitch === pitch && step >= n.step && step < n.step + n.len) return i;
  }
  return -1;
}

function sortNotes(pattern) {
  pattern.notes.sort((a, b) => a.step - b.step || a.pitch - b.pitch);
}

/**
 * Add a note, clamped to the pattern. Same-pitch notes it overlaps are trimmed
 * (if they start earlier) or removed, so a pitch never sounds twice at once.
 * Returns the stored note object.
 */
export function addNote(pattern, { step, len = 1, pitch, vel = NORMAL }) {
  const total = patternSteps(pattern);
  step = clamp(Math.round(step), 0, total - 1);
  len = clamp(Math.round(len), 1, total - step);
  pitch = clamp(Math.round(pitch), PITCH_MIN, PITCH_MAX);
  const note = { step, len, pitch, vel: clamp(vel, 0.05, 1) };
  carve(pattern, note, null);
  pattern.notes.push(note);
  sortNotes(pattern);
  return note;
}

function carve(pattern, note, except) {
  pattern.notes = pattern.notes.filter(n => {
    if (n === except || n.pitch !== note.pitch || !overlaps(n.step, n.step + n.len, note.step, note.step + note.len)) return true;
    if (n.step < note.step) { n.len = note.step - n.step; return true; }
    return false;
  });
}

export function removeNote(pattern, index) {
  if (index < 0 || index >= pattern.notes.length) return null;
  return pattern.notes.splice(index, 1)[0];
}

/** Move a note to an absolute step/pitch (clamped); returns the note. */
export function moveNote(pattern, note, step, pitch) {
  const total = patternSteps(pattern);
  note.step = clamp(Math.round(step), 0, total - note.len);
  note.pitch = clamp(Math.round(pitch), PITCH_MIN, PITCH_MAX);
  carve(pattern, note, note);
  sortNotes(pattern);
  return note;
}

export function resizeNote(pattern, note, len) {
  const total = patternSteps(pattern);
  note.len = clamp(Math.round(len), 1, total - note.step);
  carve(pattern, note, note);
  sortNotes(pattern);
  return note;
}

export function transposePattern(pattern, semitones) {
  if (!pattern.notes) return;
  for (const n of pattern.notes) n.pitch = clamp(n.pitch + semitones, PITCH_MIN, PITCH_MAX);
  // Notes squashed against the range limits may now collide: keep the first of each.
  const seen = new Set();
  pattern.notes = pattern.notes.filter(n => {
    const k = `${n.step}:${n.pitch}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  sortNotes(pattern);
}

// ---------------------------------------------------------------- pattern length

/** Change length in bars; shrinking drops notes/steps past the end, growing pads with silence. */
export function setPatternBars(pattern, bars) {
  bars = clamp(Math.round(bars), 1, MAX_PATTERN_BARS);
  const steps = bars * STEPS_PER_BAR;
  if (pattern.rows) {
    for (const id in pattern.rows) {
      const r = pattern.rows[id];
      pattern.rows[id] = r.length >= steps ? r.slice(0, steps) : r.concat(new Array(steps - r.length).fill(0));
    }
  }
  if (pattern.notes) {
    pattern.notes = pattern.notes.filter(n => n.step < steps);
    for (const n of pattern.notes) n.len = Math.min(n.len, steps - n.step);
  }
  pattern.bars = bars;
  return pattern;
}

/** Double the length and copy the content into the new half (up to 4 bars). */
export function doublePattern(pattern) {
  const old = pattern.bars;
  if (old * 2 > MAX_PATTERN_BARS) return false;
  const oldSteps = old * STEPS_PER_BAR;
  setPatternBars(pattern, old * 2);
  if (pattern.rows) for (const id in pattern.rows) {
    const r = pattern.rows[id];
    for (let i = 0; i < oldSteps; i++) r[i + oldSteps] = r[i];
  }
  if (pattern.notes) {
    pattern.notes = pattern.notes.concat(pattern.notes.map(n => ({ ...n, step: n.step + oldSteps })));
    sortNotes(pattern);
  }
  return true;
}

export function duplicatePattern(track, patternId) {
  const src = findPattern(track, patternId);
  if (!src) return null;
  const copy = JSON.parse(JSON.stringify(src));
  copy.id = newId('p');
  copy.name = nextPatternName(track);
  track.patterns.push(copy);
  return copy;
}

export function addPattern(track, bars = 1) {
  const p = makePattern(track.kind, bars, nextPatternName(track));
  track.patterns.push(p);
  return p;
}

export function nextPatternName(track) {
  let n = track.patterns.length + 1;
  const names = new Set(track.patterns.map(p => p.name));
  while (names.has(`片段 ${n}`)) n++;
  return `片段 ${n}`;
}

/** Delete a pattern and every clip that uses it. A track keeps at least one pattern. */
export function deletePattern(track, patternId) {
  if (track.patterns.length <= 1) return false;
  const before = track.patterns.length;
  track.patterns = track.patterns.filter(p => p.id !== patternId);
  track.clips = track.clips.filter(c => c.pattern !== patternId);
  return track.patterns.length < before;
}

// ---------------------------------------------------------------- arrangement

export function clipBars(track, clip) {
  const p = findPattern(track, clip.pattern);
  return p ? p.bars : 1;
}

/** The clip covering `bar`, with its pattern and the bar offset inside it. */
export function clipAt(track, bar) {
  for (const clip of track.clips) {
    const len = clipBars(track, clip);
    if (bar >= clip.bar && bar < clip.bar + len) {
      return { clip, pattern: findPattern(track, clip.pattern), offset: bar - clip.bar };
    }
  }
  return null;
}

/** Place a clip; any clips it would overlap are removed. Returns the clip or null. */
export function placeClip(track, bar, patternId, maxBars = MAX_BARS) {
  const p = findPattern(track, patternId);
  if (!p || bar < 0 || bar + p.bars > maxBars) return null;
  bar = Math.floor(bar);
  track.clips = track.clips.filter(c => !overlaps(c.bar, c.bar + clipBars(track, c), bar, bar + p.bars));
  const clip = { bar, pattern: patternId };
  track.clips.push(clip);
  track.clips.sort((a, b) => a.bar - b.bar);
  return clip;
}

export function removeClipAt(track, bar) {
  const hit = clipAt(track, bar);
  if (!hit) return null;
  track.clips = track.clips.filter(c => c !== hit.clip);
  return hit.clip;
}

/** After a pattern grows, later clips it now overlaps are dropped so clips never overlap. */
export function resolveClipOverlaps(track) {
  const kept = [];
  for (const c of [...track.clips].sort((a, b) => a.bar - b.bar)) {
    const prev = kept[kept.length - 1];
    if (prev && c.bar < prev.bar + clipBars(track, prev)) continue;
    kept.push(c);
  }
  track.clips = kept;
}

/** Bar where the last clip ends (at least 1). */
export function songEndBar(song) {
  let end = 1;
  for (const t of song.tracks) for (const c of t.clips) end = Math.max(end, c.bar + clipBars(t, c));
  return end;
}

export function moveTrack(song, trackId, delta) {
  const i = song.tracks.findIndex(t => t.id === trackId);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= song.tracks.length) return false;
  const [t] = song.tracks.splice(i, 1);
  song.tracks.splice(j, 0, t);
  return true;
}

/** Tracks that should be heard: soloed ones if any are soloed, else all unmuted ones. */
export function audibleTrackIds(song) {
  const solo = song.tracks.filter(t => t.solo);
  const list = solo.length ? solo : song.tracks.filter(t => !t.mute);
  return new Set(list.map(t => t.id));
}

// ---------------------------------------------------------------- validation

/**
 * Repair a song loaded from storage or an imported file: fills defaults, clamps
 * numbers, drops broken clips/notes. Throws only if it isn't a song at all.
 */
export function normalizeSong(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.tracks)) throw new Error('不是有效的律动工程文件');
  const song = createSong();
  song.title = String(raw.title || '未命名').slice(0, 60);
  song.bpm = num(raw.bpm, 110, 40, 240);
  song.swing = num(raw.swing, 0, 0, 0.6);
  song.key = { root: num(raw.key?.root, 0, 0, 11) | 0, scale: typeof raw.key?.scale === 'string' ? raw.key.scale : 'minor' };
  song.bars = num(raw.bars, 8, 1, MAX_BARS) | 0;
  song.loop = {
    on: raw.loop?.on !== false,
    start: num(raw.loop?.start, 0, 0, MAX_BARS - 1) | 0,
    end: num(raw.loop?.end, song.bars, 1, MAX_BARS) | 0
  };
  if (song.loop.end <= song.loop.start) song.loop.end = Math.min(MAX_BARS, song.loop.start + 1);
  song.master = {
    volume: num(raw.master?.volume, 0.8, 0, 1),
    reverb: { size: num(raw.master?.reverb?.size, 2.4, 0.3, 6) },
    delay: { beats: num(raw.master?.delay?.beats, 0.75, 0.125, 2), feedback: num(raw.master?.delay?.feedback, 0.35, 0, 0.9) }
  };
  song.tracks = raw.tracks.slice(0, 16).map((t, i) => normalizeTrack(t, i));
  return song;
}

function normalizeTrack(t, i) {
  const kind = t.kind === 'drums' ? 'drums' : 'synth';
  const track = makeTrack(kind, { name: String(t.name || '').slice(0, 30) || undefined, color: typeof t.color === 'string' ? t.color : TRACK_COLORS[i % TRACK_COLORS.length] });
  if (typeof t.id === 'string') track.id = t.id;
  track.volume = num(t.volume, 0.8, 0, 1);
  track.pan = num(t.pan, 0, -1, 1);
  track.mute = !!t.mute;
  track.solo = !!t.solo;
  track.sends = { reverb: num(t.sends?.reverb, 0.15, 0, 1), delay: num(t.sends?.delay, 0, 0, 1) };
  track.fx = normalizeFx(t.fx);
  if (kind === 'drums') {
    const kit = defaultKit();
    for (const id of DRUM_IDS) {
      const k = t.instrument?.kit?.[id] || {};
      kit[id] = { tune: num(k.tune, 0, -12, 12), decay: num(k.decay, 1, 0.2, 3), level: num(k.level, 1, 0, 1.5) };
    }
    track.instrument = { type: 'drums', kit };
  } else {
    track.instrument = normalizePatch(t.instrument);
    track.arp = normalizeArp(t.arp);
  }
  const patterns = Array.isArray(t.patterns) ? t.patterns : [];
  track.patterns = patterns.slice(0, 64).map((p, j) => normalizePattern(kind, p, j));
  if (!track.patterns.length) track.patterns = [makePattern(kind, 1)];
  const ids = new Set(track.patterns.map(p => p.id));
  track.clips = (Array.isArray(t.clips) ? t.clips : [])
    .filter(c => c && ids.has(c.pattern) && Number.isInteger(c.bar) && c.bar >= 0 && c.bar < MAX_BARS)
    .map(c => ({ bar: c.bar, pattern: c.pattern }));
  resolveClipOverlaps(track);
  track.clips = track.clips.filter(c => c.bar + clipBars(track, c) <= MAX_BARS);
  return track;
}

function normalizePattern(kind, p, j) {
  const bars = num(p?.bars, 1, 1, MAX_PATTERN_BARS) | 0;
  const pattern = makePattern(kind, bars, String(p?.name || `片段 ${j + 1}`).slice(0, 30));
  if (typeof p?.id === 'string') pattern.id = p.id;
  const steps = bars * STEPS_PER_BAR;
  if (kind === 'drums') {
    for (const id of DRUM_IDS) {
      const src = Array.isArray(p?.rows?.[id]) ? p.rows[id] : [];
      for (let s = 0; s < steps; s++) pattern.rows[id][s] = num(src[s], 0, 0, 1);
    }
  } else {
    for (const n of Array.isArray(p?.notes) ? p.notes : []) {
      if (!n || !Number.isFinite(n.step) || !Number.isFinite(n.pitch)) continue;
      if (n.step < 0 || n.step >= steps) continue;
      addNote(pattern, { step: n.step, len: num(n.len, 1, 1, steps), pitch: n.pitch, vel: num(n.vel, NORMAL, 0.05, 1) });
    }
  }
  return pattern;
}
