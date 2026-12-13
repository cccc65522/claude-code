// Music theory helpers: pitch <-> frequency, note names, scales, chords.
// MIDI note numbers throughout: 60 = C4 (middle C), 69 = A4 = 440 Hz.

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const NAME_INDEX = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function midiToFreq(m) {
  return 440 * 2 ** ((m - 69) / 12);
}

export function freqToMidi(f) {
  return 69 + 12 * Math.log2(f / 440);
}

/** Cents between a frequency and the nearest equal-tempered pitch. */
export function centsOff(f) {
  const m = freqToMidi(f);
  return Math.round((m - Math.round(m)) * 100);
}

export function noteName(m) {
  const pc = ((m % 12) + 12) % 12;
  return NOTE_NAMES[pc] + (Math.floor(m / 12) - 1);
}

export function isBlackKey(m) {
  return [1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);
}

/** 'C4' -> 60, 'A#3' -> 58, 'Bb2' -> 46. Returns null when it cannot parse. */
export function parseNote(text) {
  const m = /^\s*([A-Ga-g])([#b♯♭]?)(-?\d)\s*$/.exec(String(text));
  if (!m) return null;
  let pc = NAME_INDEX[m[1].toUpperCase()];
  if (m[2] === '#' || m[2] === '♯') pc += 1;
  if (m[2] === 'b' || m[2] === '♭') pc -= 1;
  return (Number(m[3]) + 1) * 12 + pc;
}

export const SCALES = {
  major: { name: '大调', steps: [0, 2, 4, 5, 7, 9, 11] },
  minor: { name: '小调', steps: [0, 2, 3, 5, 7, 8, 10] },
  dorian: { name: '多利亚', steps: [0, 2, 3, 5, 7, 9, 10] },
  pentatonic: { name: '宫调（五声）', steps: [0, 2, 4, 7, 9] },
  minorPentatonic: { name: '羽调（五声）', steps: [0, 3, 5, 7, 10] },
  blues: { name: '布鲁斯', steps: [0, 3, 5, 6, 7, 10] },
  harmonicMinor: { name: '和声小调', steps: [0, 2, 3, 5, 7, 8, 11] },
  chromatic: { name: '半音（不限制）', steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }
};

export function inScale(m, root, scale) {
  const steps = (SCALES[scale] || SCALES.chromatic).steps;
  return steps.includes((((m - root) % 12) + 12) % 12);
}

/** Nearest pitch in the scale; ties go down so a dragged note doesn't jump up unexpectedly. */
export function snapToScale(m, root, scale) {
  if (inScale(m, root, scale)) return m;
  for (let d = 1; d < 12; d++) {
    if (inScale(m - d, root, scale)) return m - d;
    if (inScale(m + d, root, scale)) return m + d;
  }
  return m;
}

/** 简谱 degree (1-7, with # for accidentals) of a pitch relative to a major-scale root. */
export function jianpu(m, root) {
  const pc = (((m - root) % 12) + 12) % 12;
  const map = ['1', '#1', '2', '#2', '3', '4', '#4', '5', '#5', '6', '#6', '7'];
  return map[pc];
}

export const CHORDS = {
  maj: { name: '大三', iv: [0, 4, 7] },
  min: { name: '小三', iv: [0, 3, 7] },
  dim: { name: '减三', iv: [0, 3, 6] },
  sus2: { name: '挂二', iv: [0, 2, 7] },
  sus4: { name: '挂四', iv: [0, 5, 7] },
  maj7: { name: '大七', iv: [0, 4, 7, 11] },
  min7: { name: '小七', iv: [0, 3, 7, 10] },
  dom7: { name: '属七', iv: [0, 4, 7, 10] },
  add9: { name: '加九', iv: [0, 4, 7, 14] }
};

export function chordNotes(root, type) {
  return (CHORDS[type] || CHORDS.maj).iv.map(i => root + i);
}

/** Diatonic triad (or seventh) built on a scale degree (0-based) of a 7-note scale. */
export function diatonicChord(root, scale, degree, size = 3) {
  const steps = (SCALES[scale] || SCALES.major).steps;
  if (steps.length !== 7) throw new Error('diatonic chords need a 7-note scale');
  const out = [];
  for (let k = 0; k < size; k++) {
    const idx = degree + 2 * k;
    out.push(root + steps[idx % 7] + 12 * Math.floor(idx / 7));
  }
  return out;
}

export const ROOT_NAMES = NOTE_NAMES.map((n, i) => ({ value: i, name: n }));

// Krumhansl-Kessler key profiles: how strongly each scale degree is felt to belong to a key.
const KK_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KK_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function correlate(a, b) {
  const n = a.length;
  const ma = a.reduce((s, v) => s + v, 0) / n, mb = b.reduce((s, v) => s + v, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

/**
 * Guess the key of some notes ({pitch, len}) with the Krumhansl-Schmuckler method: build a
 * duration-weighted pitch-class histogram and find the major/minor profile it correlates best with.
 */
export function estimateKey(notes) {
  const hist = new Array(12).fill(0);
  for (const n of notes) hist[((n.pitch % 12) + 12) % 12] += n.len || 1;
  if (!hist.some(v => v > 0)) return { root: 0, scale: 'major', score: 0 };
  let best = { root: 0, scale: 'major', score: -Infinity };
  for (let root = 0; root < 12; root++) {
    const rotated = hist.map((_, i) => hist[(i + root) % 12]);
    const maj = correlate(rotated, KK_MAJOR), min = correlate(rotated, KK_MINOR);
    if (maj > best.score) best = { root, scale: 'major', score: maj };
    if (min > best.score) best = { root, scale: 'minor', score: min };
  }
  return best;
}

/** Chord brush shapes for the piano roll. */
export const BRUSHES = { single: '单音', triad: '三和弦', seventh: '七和弦', power: '强力和弦' };

// Five- and six-note scales borrow their chords from the seven-note scale they come from.
const PARENT_SCALE = { pentatonic: 'major', minorPentatonic: 'minor', blues: 'minor' };

/**
 * The chord the brush paints at `pitch`: the pitch is snapped into the scale, then thirds are
 * stacked from the scale (so in C major, D gives D minor and B gives B half-diminished).
 * With no scale (chromatic) it is a major triad / dominant seventh.
 */
export function chordInScale(pitch, root, scale, kind = 'triad') {
  if (kind === 'single' || !BRUSHES[kind]) return [pitch];
  const p = scale === 'chromatic' ? pitch : snapToScale(pitch, root, scale);
  if (kind === 'power') return [p, p + 7, p + 12];
  const size = kind === 'seventh' ? 4 : 3;
  const parent = PARENT_SCALE[scale] || scale;
  const steps = SCALES[parent]?.steps;
  if (!steps || steps.length !== 7) return size === 4 ? chordNotes(p, 'dom7') : chordNotes(p, 'maj');
  const pc = (((p - root) % 12) + 12) % 12;
  return diatonicChord(p - pc, parent, steps.indexOf(pc), size);
}
