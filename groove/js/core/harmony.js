// Harmonize a melody: pick a chord for every half bar so that the melody's notes are chord tones
// where it matters (long notes, strong beats) and the chords move the way songs usually move.
//
// The search is a Viterbi pass over half-bar slots. A slot's score for a chord is
//   fit(melody notes in the slot) + where-in-the-phrase bonus + how-common-the-chord-is prior,
// and moving between chords scores by harmonic function (tonic -> subdominant -> dominant ->
// tonic), root motion (down a fifth is strongest), secondary dominants resolving, and the cost
// of changing chord in the middle of a bar. Everything is in scale degrees, so it is the same in
// every key.

import { STEPS_PER_BAR } from './song.js';

const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
export const QUALITY = {
  maj: { iv: [0, 4, 7], suffix: '' },
  min: { iv: [0, 3, 7], suffix: 'm' },
  dim: { iv: [0, 3, 6], suffix: 'dim' },
  maj7: { iv: [0, 4, 7, 11], suffix: 'maj7' },
  min7: { iv: [0, 3, 7, 10], suffix: 'm7' },
  dom7: { iv: [0, 4, 7, 10], suffix: '7' },
  m7b5: { iv: [0, 3, 6, 10], suffix: 'm7b5' }
};

// deg: semitones above the key root; fn: T(onic) S(ubdominant) D(ominant); prior: how usual it is;
// to: a secondary dominant's target degree.
const MAJOR = [
  { deg: 0, q: 'maj', roman: 'I', fn: 'T', prior: 0 },
  { deg: 2, q: 'min', roman: 'ii', fn: 'S', prior: -0.1 },
  { deg: 4, q: 'min', roman: 'iii', fn: 'T', prior: -0.35 },
  { deg: 5, q: 'maj', roman: 'IV', fn: 'S', prior: 0 },
  { deg: 7, q: 'maj', roman: 'V', fn: 'D', prior: 0 },
  { deg: 9, q: 'min', roman: 'vi', fn: 'T', prior: -0.05 },
  { deg: 10, q: 'maj', roman: 'bVII', fn: 'S', prior: -0.75 },
  { deg: 5, q: 'min', roman: 'iv', fn: 'S', prior: -0.8 },
  { deg: 4, q: 'maj', roman: 'III', fn: 'D', prior: -0.6, to: 9 },
  { deg: 2, q: 'maj', roman: 'II', fn: 'D', prior: -0.6, to: 7 }
];
const MINOR = [
  { deg: 0, q: 'min', roman: 'i', fn: 'T', prior: 0 },
  { deg: 2, q: 'dim', roman: 'ii°', fn: 'S', prior: -0.9 },
  { deg: 3, q: 'maj', roman: 'III', fn: 'T', prior: -0.15 },
  { deg: 5, q: 'min', roman: 'iv', fn: 'S', prior: 0 },
  { deg: 7, q: 'min', roman: 'v', fn: 'D', prior: -0.4 },
  { deg: 7, q: 'maj', roman: 'V', fn: 'D', prior: -0.05 },
  { deg: 8, q: 'maj', roman: 'VI', fn: 'S', prior: -0.05 },
  { deg: 10, q: 'maj', roman: 'VII', fn: 'D', prior: -0.15 },
  { deg: 5, q: 'maj', roman: 'IV', fn: 'S', prior: -0.7 }
];

const MODE_OF = { major: 'major', pentatonic: 'major', chromatic: 'major', minor: 'minor', harmonicMinor: 'minor', minorPentatonic: 'minor', blues: 'minor', dorian: 'dorian' };
const SCALE_PCS = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10] };

/** The chords considered in a key, with absolute roots and names. */
export function vocabulary(root, scale) {
  const mode = MODE_OF[scale] || 'major';
  let list = mode === 'major' ? MAJOR : MINOR;
  if (mode === 'dorian') list = list.map(c => (c.roman === 'IV' ? { ...c, prior: 0 } : c.roman === 'iv' ? { ...c, prior: -0.4 } : c));
  return list.map((c, i) => makeChord({ ...c, id: i }, root));
}

function makeChord(c, keyRoot) {
  const r = (keyRoot + c.deg) % 12;
  return { ...c, root: r, name: NAMES[r] + QUALITY[c.q].suffix, tones: QUALITY[c.q].iv.map(i => (r + i) % 12) };
}

/** A chord as a different quality (for sevenths), keeping its place in the key. */
export function withQuality(chord, q) {
  return { ...chord, q, name: NAMES[chord.root] + QUALITY[q].suffix, tones: QUALITY[q].iv.map(i => (chord.root + i) % 12) };
}

export const chordLabel = c => c.name;

// Weight of a note starting on a 16th of the bar: downbeat > beat 3 > beats 2 and 4 > 8ths > 16ths.
const metric = step => {
  const s = ((step % 16) + 16) % 16;
  return s === 0 ? 2 : s === 8 ? 1.6 : s % 4 === 0 ? 1.3 : s % 2 === 0 ? 1 : 0.8;
};

/** Pitch-class weights of the melody inside [a, b). */
export function slotWeights(notes, a, b) {
  const w = new Array(12).fill(0);
  for (const n of notes) {
    const s = Math.max(a, n.step), e = Math.min(b, n.step + n.len);
    if (e <= s) continue;
    // A note held over from before the slot counts, but less than one struck inside it.
    const k = n.step >= a ? metric(n.step) : 0.5;
    w[((n.pitch % 12) + 12) % 12] += (e - s) * k;
  }
  return w;
}

/** How well a chord fits melody weights: positive when the weight is on chord tones. */
export function fitScore(chord, w, keyRoot, scale) {
  const total = w.reduce((x, y) => x + y, 0);
  if (!total) return 0;
  const pcs = SCALE_PCS[MODE_OF[scale] || 'major'];
  const value = [1.1, 1, 0.9, 0.5]; // root, third, fifth, seventh
  let s = 0;
  for (let pc = 0; pc < 12; pc++) {
    if (!w[pc]) continue;
    const i = chord.tones.indexOf(pc);
    if (i >= 0) s += w[pc] * value[i];
    else s += w[pc] * (pcs.includes((pc - keyRoot + 12) % 12) ? -0.35 : -0.6);
  }
  // A single short note says less than a bar full of melody.
  const confidence = Math.min(1, total / 6);
  return 2.2 * confidence * (s / total);
}

const FN = {
  T: { T: 0.1, S: 0.5, D: 0.35 },
  S: { T: 0.25, S: 0.15, D: 0.6 },
  D: { T: 0.7, S: -0.2, D: 0 }
};

/** Score for moving from chord a to chord b (a !== b). */
export function transition(a, b, mode) {
  if (a.id === b.id) return 0.1;
  let s = FN[a.fn][b.fn];
  const motion = (b.deg - a.deg + 12) % 12;
  if (motion === 5) s += 0.35; // down a fifth / up a fourth
  else if (motion === 7) s += 0.1;
  else if (motion === 8 || motion === 9) s += 0.15; // down a third
  else if (motion === 2) s += 0.1;
  if (a.to != null) s += b.deg === a.to ? 0.9 : -1;
  if (a.fn === 'D' && b.deg === 0) s += 0.4; // authentic cadence
  if (mode === 'major') {
    if (a.roman === 'V' && b.roman === 'vi') s += 0.2;
    if (a.roman === 'vi' && b.roman === 'IV') s += 0.2;
    if (a.roman === 'IV' && b.roman === 'V') s += 0.2;
  } else {
    if (a.roman === 'VII' && b.roman === 'III') s += 0.4;
    if (a.roman === 'VI' && b.roman === 'VII') s += 0.3;
  }
  return s;
}

/**
 * @param {Array<{step, len, pitch}>} notes melody on the song timeline (steps)
 * @param {object} o
 * @param {number} o.root     key root (0-11)
 * @param {string} o.scale    key scale
 * @param {number} o.fromBar  first bar to harmonize
 * @param {number} o.bars     how many bars
 * @param {'auto'|'bar'|'half'} [o.rhythm] chord changes: decided by the melody, once a bar, or every half bar
 * @param {Array<number|null>} [o.fixed] per slot: a vocabulary id the user chose (null = free)
 * @returns {{slots: object[], chords: object[], vocab: object[]}}
 *   slots: the chord of each half bar; chords: merged spans {step, len, ...chord}
 */
export function harmonize(notes, { root, scale, fromBar, bars, rhythm = 'auto', fixed = [] }) {
  const vocab = vocabulary(root, scale);
  const mode = MODE_OF[scale] === 'major' ? 'major' : 'minor';
  const half = STEPS_PER_BAR / 2;
  const M = bars * 2;
  const N = vocab.length;
  const at = k => (fromBar * 2 + k) * half;

  const local = [];
  for (let k = 0; k < M; k++) {
    const w = slotWeights(notes, at(k), at(k) + half);
    const bar = k >> 1;
    local.push(vocab.map(c => {
      if (fixed[k] != null && fixed[k] !== c.id) return -Infinity;
      let s = fitScore(c, w, root, scale) + c.prior;
      if (k === 0) s += c.deg === 0 && c.fn === 'T' ? 0.8 : c.fn === 'T' ? 0.1 : 0;
      if (k === M - 1) s += c.deg === 0 && c.fn === 'T' ? 1.4 : -0.2;
      else if (k % 2 === 1 && bar % 4 === 3) s += c.deg === 0 && c.fn === 'T' ? 0.3 : c.fn === 'D' ? 0.25 : 0;
      return s;
    }));
  }

  // Every change costs something, more in the middle of a bar, so the melody (or a cadence) has to
  // earn it; holding a chord across a bar line costs a little, so the harmony keeps moving.
  const changeCost = { bar: [0.45, Infinity], half: [0.45, 0.45], auto: [0.45, 1.5] }[rhythm] || [0.45, 1.5];
  const step = (k, i, j) => {
    const midBar = k % 2 === 1;
    if (i === j) return midBar ? 0 : -0.2;
    return transition(vocab[i], vocab[j], mode) - changeCost[midBar ? 1 : 0];
  };

  let score = local[0].slice();
  const back = [];
  for (let k = 1; k < M; k++) {
    const next = new Array(N).fill(-Infinity), from = new Array(N).fill(0);
    for (let j = 0; j < N; j++) {
      if (local[k][j] === -Infinity) continue;
      for (let i = 0; i < N; i++) {
        const v = score[i] + step(k, i, j);
        if (v > next[j]) { next[j] = v; from[j] = i; }
      }
      next[j] += local[k][j];
    }
    back.push(from);
    score = next;
  }
  let j = score.indexOf(Math.max(...score));
  const path = [j];
  for (let k = M - 1; k > 0; k--) { j = back[k - 1][j]; path.unshift(j); }

  const slots = path.map(i => vocab[i]);
  return { slots, chords: mergeSlots(slots, fromBar), vocab };
}

/** Consecutive equal slots -> one chord span. */
export function mergeSlots(slots, fromBar) {
  const half = STEPS_PER_BAR / 2;
  const out = [];
  slots.forEach((c, k) => {
    const step = (fromBar * 2 + k) * half;
    const last = out[out.length - 1];
    if (last && last.id === c.id) last.len += half;
    else out.push({ ...c, step, len: half });
  });
  return out;
}

/**
 * Alternatives for one slot range, best first, scored as if the neighbours stay as they are.
 * Used by the chord chart so a click offers sensible choices.
 */
export function alternatives(notes, slots, k0, k1, { root, scale, fromBar }) {
  const vocab = vocabulary(root, scale);
  const mode = MODE_OF[scale] === 'major' ? 'major' : 'minor';
  const half = STEPS_PER_BAR / 2;
  const w = slotWeights(notes, (fromBar * 2 + k0) * half, (fromBar * 2 + k1) * half);
  const prev = slots[k0 - 1], next = slots[k1];
  return vocab.map(c => {
    let s = fitScore(c, w, root, scale) + c.prior;
    if (prev) s += prev.id === c.id ? 0 : transition(prev, c, mode);
    if (next) s += next.id === c.id ? 0 : transition(c, next, mode);
    return { chord: c, score: s };
  }).sort((a, b) => b.score - a.score);
}
