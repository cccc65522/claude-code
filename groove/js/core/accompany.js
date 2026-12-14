// 一键编曲: given chords on the song timeline (from harmony.js) and the melody, write drums, bass
// and chord parts in one of a few styles.
//
// Every style is data: drum patterns as text (main groove, a fill at the end of each 4-bar
// phrase, an ending hit), a bass rhythm whose notes are chord functions (root, fifth, octave,
// a chromatic approach into the next chord), and chord parts (block hits, a broken-chord pattern,
// a sustained pad, or held chords for the arpeggiator). Chord parts are voiced close to the
// previous chord (smallest total movement) and kept under the melody where they can be.
// The result is cut into patterns with the same repeat finder the MIDI import uses.

import { makeTrack, makePattern, addNote, STEPS_PER_BAR, MAX_BARS, TRACK_COLORS, DRUM_IDS, findPattern, defaultKit } from './song.js';
import { presetPatch } from './patches.js';
import { bestSegmentation, segment } from './midi.js';
import { withQuality } from './harmony.js';

export const ACC_PREFIX = '伴奏·';
const VEL = { '.': 0, o: 0.45, x: 0.8, X: 1 };

export const STYLES = {
  pop: {
    name: '流行', desc: '钢琴 3-3-2 节奏型、弦乐铺底、八分贝斯，标准的流行鼓。', swing: 0,
    drums: {
      main: { kick: 'X.......X.x.....', snare: '....X.......X...', hatClosed: 'x.x.x.x.x.x.x.x.' },
      fill: { kick: 'X.......X.......', snare: '....X.......xxXX', tom: '........x.x.....', hatClosed: 'x.x.x.x.x.x.....' },
      end: { kick: 'X...............', hatOpen: 'X...............' }
    },
    bass: { preset: 'bass', volume: 0.72, notes: [[0, 3, 'R'], [3, 3, 'R', 0.65], [6, 2, '5', 0.7], [8, 3, 'R'], [11, 3, 'R', 0.65], [14, 2, 'A', 0.7]] },
    parts: [
      { name: '钢琴', preset: 'epiano', kind: 'block', range: [55, 74], volume: 0.5, reverb: 0.25,
        hits: [[0, 3, 0.72], [3, 3, 0.55], [6, 2, 0.6], [8, 3, 0.68], [11, 3, 0.55], [14, 2, 0.6]] },
      { name: '铺底', preset: 'strings', kind: 'pad', range: [48, 67], volume: 0.3, reverb: 0.4 }
    ]
  },
  folk: {
    name: '民谣', desc: '拨弦分解和弦（像吉他指弹）、根音-五音贝斯、轻轻的边击。', swing: 0,
    drums: {
      main: { kick: 'x.......x.......', rim: '....x.......x...', hatClosed: 'o.o.o.o.o.o.o.o.' },
      fill: { kick: 'x.......x.......', rim: '....x.....x.x.x.', hatClosed: 'o.o.o.o.o.o.....', tom: '............x.x.' },
      end: { kick: 'x...............', hatOpen: 'x...............' }
    },
    bass: { preset: 'bass', volume: 0.6, notes: [[0, 8, 'R'], [8, 6, '5', 0.7], [14, 2, 'A', 0.6]] },
    parts: [
      { name: '吉他', preset: 'pluck', kind: 'broken', range: [52, 71], volume: 0.62, reverb: 0.3, delay: 0.12,
        every: 2, len: 4, seq: [0, 2, 1, 3, 0, 2, 1, 3], vels: [0.8, 0.55, 0.6, 0.55] }
    ]
  },
  lofi: {
    name: 'Lo-fi', desc: '七和弦电钢、慵懒的鼓、摇摆 18%。', swing: 0.18, sevenths: true,
    drums: {
      main: { kick: 'X......x..x.....', snare: '....x.......x...', hatClosed: 'x.o.x.o.x.o.x.ox', rim: '...........o....' },
      fill: { kick: 'X......x..x.....', snare: '....x.......x.ox', hatClosed: 'x.o.x.o.x.o.....', hatOpen: '..............x.', tom: '..........x.x...' },
      end: { kick: 'X...............', hatOpen: 'x...............' }
    },
    bass: { preset: 'bass', volume: 0.75, notes: [[0, 6, 'R'], [6, 2, 'R', 0.6], [10, 3, '5'], [14, 2, 'A', 0.7]] },
    parts: [
      { name: '电钢', preset: 'epiano', kind: 'block', range: [53, 72], volume: 0.55, reverb: 0.3, delay: 0.1,
        hits: [[0, 7, 0.7], [10, 5, 0.5]] }
    ]
  },
  edm: {
    name: '电子', desc: '四踩底鼓、反拍贝斯、十六分琶音（用琶音器）、合成器铺底。', swing: 0,
    drums: {
      main: { kick: 'X...X...X...X...', clap: '....x.......x...', hatClosed: 'x...x...x...x...', hatOpen: '..x...x...x...x.' },
      fill: { kick: 'X...X...X...X...', clap: '....x...........', snare: '........x.x.xxXX', hatOpen: '..x...x.........' },
      end: { kick: 'X...............', hatOpen: 'X...............' }
    },
    bass: { preset: 'bass', volume: 0.75, notes: [[2, 2, 'R'], [6, 2, 'R'], [10, 2, 'R'], [14, 2, '8', 0.7]] },
    parts: [
      { name: '琶音', preset: 'chip', kind: 'arpeggiator', range: [57, 72], volume: 0.4, reverb: 0.2, delay: 0.25,
        arp: { on: true, mode: 'up', rate: '16', octaves: 2, gate: 0.5 } },
      { name: '铺底', preset: 'pad', kind: 'pad', range: [48, 67], volume: 0.35, reverb: 0.45 }
    ]
  },
  ballad: {
    name: '抒情', desc: '钢琴分解和弦、弦乐、全音符贝斯，鼓很轻（半拍感）。', swing: 0,
    drums: {
      main: { kick: 'x.........x.....', rim: '........x.......', hatClosed: 'o...o...o...o...' },
      fill: { kick: 'x.........x.....', rim: '........x.......', tom: '..........x.x.xx' },
      end: { kick: 'x...............', hatOpen: 'x...............' }
    },
    bass: { preset: 'bass', volume: 0.62, notes: [[0, 16, 'R']] },
    parts: [
      { name: '钢琴', preset: 'epiano', kind: 'broken', range: [55, 74], volume: 0.5, reverb: 0.35,
        every: 2, len: 3, seq: [0, 1, 2, 3, 4, 3, 2, 1], vels: [0.75, 0.5, 0.55, 0.5] },
      { name: '弦乐', preset: 'strings', kind: 'pad', range: [48, 67], volume: 0.32, reverb: 0.5 }
    ]
  }
};

/** Chords with sevenths, the way a jazzy style voices them. */
function seventh(c) {
  if (c.q === 'maj') return withQuality(c, c.fn === 'D' ? 'dom7' : 'maj7');
  if (c.q === 'min') return withQuality(c, 'min7');
  if (c.q === 'dim') return withQuality(c, 'm7b5');
  return c;
}

/**
 * The melody of a track on the song timeline, and the bars it covers.
 * A pattern that is not in the arrangement yet is read on its own and given a place to go:
 * bar 1 if the track is free there, otherwise just after the end of the song (`songEnd`),
 * so placing it never overwrites clips that are already there.
 */
export function melodyOf(track, patternId, songEnd = 0) {
  const inArrangement = !patternId || track.clips.some(c => c.pattern === patternId);
  if (inArrangement) {
    const notes = [];
    let lo = Infinity, hi = -Infinity;
    for (const clip of track.clips) {
      const p = findPattern(track, clip.pattern);
      if (!p) continue;
      lo = Math.min(lo, clip.bar);
      hi = Math.max(hi, clip.bar + p.bars);
      for (const n of p.notes) notes.push({ step: clip.bar * STEPS_PER_BAR + n.step, len: n.len, pitch: n.pitch, vel: n.vel });
    }
    if (notes.length) return { notes: notes.sort((a, b) => a.step - b.step), fromBar: lo, bars: hi - lo, placed: true };
  }
  const p = findPattern(track, patternId) || track.patterns[0];
  if (!p) return { notes: [], fromBar: 0, bars: 1, placed: false };
  const busy = bar => track.clips.some(c => {
    const q = findPattern(track, c.pattern);
    return c.bar < bar + p.bars && bar < c.bar + (q ? q.bars : 1);
  });
  const fromBar = !busy(0) || songEnd + p.bars > MAX_BARS ? 0 : songEnd;
  const notes = p.notes.map(n => ({ ...n, step: n.step + fromBar * STEPS_PER_BAR })).sort((a, b) => a.step - b.step);
  return { notes, fromBar, bars: p.bars, placed: false, patternId: p.id };
}

/** All close-position voicings of a chord inside [lo, hi]. */
export function voicings(tones, lo, hi) {
  const out = [];
  for (let inv = 0; inv < tones.length; inv++) {
    for (let start = lo; start < lo + 12; start++) {
      if (((start % 12) + 12) % 12 !== tones[inv]) continue;
      const v = [start];
      for (let k = 1; k < tones.length; k++) {
        const pc = tones[(inv + k) % tones.length];
        let p = v[v.length - 1] + 1;
        while (((p % 12) + 12) % 12 !== pc) p++;
        v.push(p);
      }
      if (v[v.length - 1] <= hi) out.push(v);
    }
  }
  return out;
}

/** The voicing that moves least from the last one and stays under the melody. */
export function voiceLead(tones, prev, { lo, hi, under = null }) {
  const options = voicings(tones, lo, hi);
  if (!options.length) return tones.map(pc => lo + ((pc - lo) % 12 + 12) % 12).sort((a, b) => a - b);
  let best = null, bestCost = Infinity;
  for (const v of options) {
    let cost;
    if (prev) {
      // Each voice to the nearest voice of the previous chord.
      cost = v.reduce((s, p) => s + Math.min(...prev.map(q => Math.abs(p - q))), 0);
    } else {
      cost = Math.abs(v.reduce((a, b) => a + b, 0) / v.length - (lo + hi) / 2);
    }
    if (under != null && v[v.length - 1] >= under) cost += 12 + 4 * (v[v.length - 1] - under); // clashing with the tune is worst
    for (let k = 1; k < v.length; k++) if (v[k] - v[k - 1] === 1) cost += 2; // no semitone rubs inside the chord
    if (cost < bestCost) { bestCost = cost; best = v; }
  }
  return best;
}

/**
 * @param {object} o
 * @param {Array} o.chords   chord spans {step, len, root, tones, fn, q, ...} covering the range
 * @param {Array} o.melody   melody notes on the song timeline
 * @param {number} o.fromBar
 * @param {number} o.bars
 * @param {string} o.style   key of STYLES
 * @param {boolean} [o.ending] finish the last bar with a held chord
 * @returns {{parts: Array<{name, kind, preset, drums, items, volume, reverb, delay, arp}>, swing: number}}
 *   items are on the song timeline: drums {step, row, vel}; notes {step, len, pitch, vel}
 */
export function accompany({ chords, melody, fromBar, bars, style = 'pop', ending = true }) {
  const S = STYLES[style] || STYLES.pop;
  const from = fromBar * STEPS_PER_BAR, to = (fromBar + bars) * STEPS_PER_BAR;
  const spans = chords.map(c => (S.sevenths ? { ...seventh(c), step: c.step, len: c.len } : c)).sort((a, b) => a.step - b.step);
  const chordAt = step => spans.find(c => step >= c.step && step < c.step + c.len) || spans[spans.length - 1];
  const nextChange = step => { const c = chordAt(step); return c.step + c.len; };
  const lastBar = fromBar + bars - 1;
  const endFrom = ending && bars > 1 ? lastBar * STEPS_PER_BAR : Infinity;

  // ---- drums
  const drums = [];
  for (let b = fromBar; b <= lastBar; b++) {
    const i = b - fromBar;
    const which = b * STEPS_PER_BAR >= endFrom ? 'end' : i % 4 === 3 ? 'fill' : 'main';
    const rows = S.drums[which];
    for (const row of DRUM_IDS) {
      const text = rows[row];
      if (!text) continue;
      for (let s = 0; s < STEPS_PER_BAR; s++) {
        const v = VEL[text[s]] || 0;
        if (v) drums.push({ step: b * STEPS_PER_BAR + s, row, vel: v });
      }
    }
  }

  // ---- bass
  const bass = [];
  let lastBass = 40;
  const bassNote = (c, fnc, nextRoot) => {
    const near = pc => {
      let best = null;
      for (let p = 33; p <= 52; p++) if (((p % 12) + 12) % 12 === pc && (best == null || Math.abs(p - lastBass) < Math.abs(best - lastBass))) best = p;
      return best;
    };
    const root = near(c.root);
    if (fnc === 'R') return root;
    if (fnc === '8') return root + 12 <= 55 ? root + 12 : root;
    if (fnc === '5') return root + 7 <= 52 ? root + 7 : root - 5;
    if (fnc === 'A') {
      if (nextRoot == null || nextRoot === c.root) return root + 7 <= 52 ? root + 7 : root - 5;
      const target = near(nextRoot);
      return target - 1 >= 33 ? target - 1 : target + 1; // a half step below the next root
    }
    return root;
  };
  const addBass = (step, len, fnc, vel) => {
    const c = chordAt(step), change = nextChange(step);
    len = Math.min(len, change - step, to - step);
    if (len <= 0) return;
    // An approach note only leads somewhere when the chord changes right after it.
    const nextRoot = fnc === 'A' && step + len === change && change < to ? chordAt(change).root : null;
    const pitch = bassNote(c, fnc, nextRoot);
    if (fnc === 'R') lastBass = pitch; // the register follows the roots
    bass.push({ step, len, pitch, vel });
  };

  // ---- chord parts
  const parts = S.parts.map(p => ({ ...p, items: [], voice: null, voicing: new Map() }));
  const voicingFor = (part, c) => {
    if (!part.voicing.has(c.step)) {
      const under = melody.filter(n => n.step < c.step + c.len && n.step + n.len > c.step).reduce((m, n) => Math.min(m, n.pitch), Infinity);
      // Under a low melody the whole part moves down (not below A2, where chords turn to mud).
      let [lo, hi] = part.range;
      if (Number.isFinite(under) && under - 1 < hi) { hi = Math.max(lo - 10, under - 1, 57); lo = Math.max(45, Math.min(lo, hi - 14)); }
      const v = voiceLead(c.tones, part.voice, { lo, hi, under: Number.isFinite(under) ? under : null });
      part.voice = v;
      part.voicing.set(c.step, v);
    }
    return part.voicing.get(c.step);
  };
  const hold = (part, c, step, len, vel) => {
    for (const p of voicingFor(part, c)) part.items.push({ step, len, pitch: p, vel });
  };

  for (let b = fromBar; b <= lastBar; b++) {
    const bar0 = b * STEPS_PER_BAR;
    if (bar0 >= endFrom) {
      // Ending: each chord of the last bar struck once and held.
      for (const c of spans.filter(c => c.step + c.len > bar0 && c.step < to)) {
        const s = Math.max(bar0, c.step), len = Math.min(to, c.step + c.len) - s;
        bass.push({ step: s, len, pitch: bassNote(c, 'R'), vel: 0.85 });
        for (const part of parts) hold(part, c, s, len, 0.7);
      }
      continue;
    }
    // A chord change inside the bar that no rhythm note lands on (or just after) still gets struck,
    // held until the next rhythm note.
    const changes = spans.filter(c => c.step > bar0 && c.step < bar0 + STEPS_PER_BAR).map(c => c.step - bar0);
    const extra = (rhythm, s) => {
      if (rhythm.some(r => r >= s && r <= s + 3)) return null;
      const next = rhythm.filter(r => r > s).sort((a, b) => a - b)[0] ?? STEPS_PER_BAR;
      return next - s;
    };
    let prevStep = -1;
    for (const [s, len, fnc, vel = 0.85] of S.bass.notes) {
      // The first note after a chord change says the new root (or its octave).
      const fresh = changes.some(c => c > prevStep && c <= s);
      addBass(bar0 + s, len, fresh && fnc !== '8' ? 'R' : fnc, vel);
      prevStep = s;
    }
    for (const s of changes) {
      const len = extra(S.bass.notes.map(n => n[0]), s);
      if (len) addBass(bar0 + s, len, 'R', 0.8);
    }

    for (const part of parts) {
      if (part.kind === 'pad' || part.kind === 'arpeggiator') {
        for (const c of spans.filter(c => c.step + c.len > bar0 && c.step < bar0 + STEPS_PER_BAR)) {
          const s = Math.max(bar0, c.step), e = Math.min(bar0 + STEPS_PER_BAR, c.step + c.len, endFrom);
          if (e > s) hold(part, c, s, e - s, part.kind === 'pad' ? 0.6 : 0.75);
        }
      } else if (part.kind === 'block') {
        const hits = [...part.hits];
        for (const s of changes) {
          const len = extra(part.hits.map(h => h[0]), s);
          if (len) hits.push([s, len, 0.65]);
        }
        for (const [s, len, vel] of hits) {
          const step = bar0 + s, c = chordAt(step);
          const l = Math.min(len, nextChange(step) - step);
          if (l > 0) hold(part, c, step, l, vel);
        }
      } else if (part.kind === 'broken') {
        for (let i = 0; i * part.every < STEPS_PER_BAR; i++) {
          const step = bar0 + i * part.every, c = chordAt(step);
          const v = voicingFor(part, c);
          let low = v[0] - 1; // the root just under the voicing, as a thumb would play it
          while (((low % 12) + 12) % 12 !== c.root) low--;
          if (low < 40) low += 12;
          if (low === v[0]) low = v[0] - 5; // already in the chord: the thumb takes the fifth below
          const pool = [low, ...v];
          const pitch = pool[part.seq[i % part.seq.length] % pool.length];
          const l = Math.min(part.len, nextChange(step) - step, to - step);
          if (l > 0) part.items.push({ step, len: l, pitch, vel: part.vels[i % part.vels.length] });
        }
      }
    }
  }

  return {
    swing: S.swing,
    parts: [
      { name: '鼓', kind: 'drums', drums: true, items: drums, volume: 0.8, reverb: 0.12 },
      { name: '贝斯', kind: 'synth', preset: S.bass.preset, items: bass, volume: S.bass.volume, reverb: 0 },
      ...parts.map(p => ({ name: p.name, kind: 'synth', preset: p.preset, items: p.items, volume: p.volume, reverb: p.reverb ?? 0.2, delay: p.delay ?? 0, arp: p.arp }))
    ]
  };
}

/** Timeline items -> patterns and clips on a new track (repeats share a pattern). */
export function buildTrack(part, fromBar, color) {
  const drums = !!part.drums;
  const track = makeTrack(drums ? 'drums' : 'synth', {
    name: ACC_PREFIX + part.name, color,
    instrument: drums ? { type: 'drums', kit: defaultKit() } : presetPatch(part.preset),
    volume: part.volume, reverb: part.reverb, delay: part.delay
  });
  if (part.arp) track.arp = { ...track.arp, ...part.arp };
  track.patterns = [];
  const local = part.items.map(it => ({ ...it, step: it.step - fromBar * STEPS_PER_BAR }));
  let seg = bestSegmentation(local, drums);
  if (seg.chunks.some(c => fromBar + c.bar + seg.L > MAX_BARS)) seg = segment(local, 1, drums);
  const byKey = new Map();
  for (const chunk of seg.chunks) {
    let pattern = byKey.get(chunk.key);
    if (!pattern) {
      pattern = makePattern(track.kind, seg.L, `${part.name} ${track.patterns.length + 1}`);
      for (const it of chunk.items) {
        if (drums) pattern.rows[it.row][it.step] = it.vel;
        else addNote(pattern, it);
      }
      byKey.set(chunk.key, pattern);
      track.patterns.push(pattern);
    }
    track.clips.push({ bar: fromBar + chunk.bar, pattern: pattern.id });
  }
  if (!track.patterns.length) track.patterns.push(makePattern(track.kind, 1, part.name));
  return track;
}

/**
 * Put the accompaniment into the song: earlier 伴奏 tracks are replaced, the loop is set to the
 * melody's bars, the style's swing applied; with `soloWith` (the melody track's id) every other
 * track is muted. Returns the new tracks.
 */
export function applyAccompaniment(song, result, { fromBar, bars, maxTracks = 16, soloWith = null }) {
  const keep = song.tracks.filter(t => !t.name.startsWith(ACC_PREFIX));
  if (keep.length + result.parts.length > maxTracks) throw new Error(`音轨太多：伴奏需要 ${result.parts.length} 条，最多 ${maxTracks} 条`);
  const used = new Set(keep.map(t => t.color));
  const colors = [...TRACK_COLORS.filter(c => !used.has(c)), ...TRACK_COLORS];
  const added = result.parts.map((p, i) => buildTrack(p, fromBar, colors[i % colors.length]));
  song.tracks = [...keep, ...added];
  // Only the melody and the new parts: everything else would play other chords over them.
  if (soloWith) for (const t of keep) { t.mute = t.id !== soloWith; t.solo = false; }
  song.swing = result.swing;
  song.loop = { on: true, start: fromBar, end: fromBar + bars };
  return added;
}
