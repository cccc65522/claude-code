// Built-in songs. Written as compact text so they stay readable:
//   drum rows: one char per 16th — '.' rest, 'o' ghost, 'x' normal, 'X' accent
//   notes: [step, length, pitch, velocity?] with steps counted from the pattern start

import { createSong, makeTrack, makePattern, addNote, placeClip, TRACK_COLORS, DRUM_IDS, defaultKit, normalizeSong } from './song.js';
import { presetPatch } from './patches.js';

const VEL = { '.': 0, o: 0.45, x: 0.8, X: 1 };

function drumPattern(name, rows, bars = 1) {
  const p = makePattern('drums', bars, name);
  for (const id of DRUM_IDS) {
    const text = (rows[id] || '').replace(/\s+/g, '');
    for (let i = 0; i < p.rows[id].length; i++) p.rows[id][i] = VEL[text[i % Math.max(1, text.length)]] ?? 0;
    if (!text) p.rows[id].fill(0);
  }
  return p;
}

function notePattern(name, bars, notes) {
  const p = makePattern('synth', bars, name);
  for (const [step, len, pitch, vel = 0.8] of notes) addNote(p, { step, len, pitch, vel });
  return p;
}

function track(kind, name, color, opts, patterns, clips) {
  const t = makeTrack(kind, { name, color, ...opts });
  t.patterns = patterns;
  for (const [bar, idx] of clips) placeClip(t, bar, patterns[idx].id);
  return t;
}

/** Arpeggiate chords: one chord per bar, `seq` indexes into the chord tones, `every` steps apart. */
function arp(chords, seq, every = 2, len = every, vel = 0.7) {
  const out = [];
  chords.forEach((tones, bar) => {
    for (let i = 0; i * every < 16; i++) out.push([bar * 16 + i * every, len, tones[seq[i % seq.length]], i % 2 ? vel * 0.8 : vel]);
  });
  return out;
}

function chordsPattern(name, chords, hits) {
  const notes = [];
  chords.forEach((tones, bar) => {
    for (const [step, len, vel] of hits) for (const p of tones) notes.push([bar * 16 + step, len, p, vel]);
  });
  return notePattern(name, chords.length, notes);
}

function kit(over) {
  const k = defaultKit();
  for (const id in over) Object.assign(k[id], over[id]);
  return { type: 'drums', kit: k };
}

// ------------------------------------------------------------------ 夜行 (lo-fi)

function nightWalk() {
  const song = createSong({ title: '夜行', bpm: 84, swing: 0.18, root: 9, scale: 'minor', bars: 8 });
  const main = drumPattern('律动', {
    kick: 'X......x..x.....', snare: '....x.......x...',
    hatClosed: 'x.o.x.o.x.o.x.ox', rim: '...........o....'
  });
  const fill = drumPattern('加花', {
    kick: 'X......x..x.....', snare: '....x.......x.ox',
    hatClosed: 'x.o.x.o.x.o.....', hatOpen: '..............x.', tom: '..........x.x...'
  });
  const bass = notePattern('根音', 4, [
    [0, 6, 45], [6, 2, 45, 0.6], [10, 3, 52], [14, 2, 43],
    [16, 6, 41], [22, 2, 41, 0.6], [26, 3, 48], [30, 2, 40],
    [32, 6, 48], [38, 2, 48, 0.6], [42, 3, 43], [46, 2, 47],
    [48, 6, 43], [54, 2, 43, 0.6], [58, 3, 50], [62, 2, 47]
  ]);
  const chords = [[57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 60, 64], [55, 59, 62, 64]];
  const keys = chordsPattern('和弦', chords, [[0, 7, 0.7], [10, 5, 0.5]]);
  const melody = notePattern('旋律', 4, [
    [0, 2, 76], [2, 2, 74], [4, 4, 72], [10, 2, 69], [12, 4, 72],
    [16, 2, 72], [18, 2, 74], [20, 4, 76], [26, 2, 79], [28, 4, 76],
    [32, 3, 74], [36, 2, 72], [38, 2, 74], [40, 6, 76], [46, 2, 79],
    [48, 3, 79], [51, 3, 76], [54, 2, 74], [56, 8, 74]
  ]);
  const pad = chordsPattern('铺底', [[57, 60, 64], [57, 60, 65], [55, 60, 64], [55, 59, 62]], [[0, 16, 0.6]]);
  song.tracks = [
    track('drums', '鼓组', TRACK_COLORS[0], { instrument: kit({ kick: { tune: -2, decay: 1.2 }, hatClosed: { level: 0.7 }, snare: { decay: 0.8 } }), volume: 0.85, reverb: 0.12 },
      [main, fill], [[0, 0], [1, 0], [2, 0], [3, 1], [4, 0], [5, 0], [6, 0], [7, 1]]),
    track('synth', '贝斯', TRACK_COLORS[1], { instrument: presetPatch('bass'), volume: 0.75, reverb: 0 }, [bass], [[0, 0], [4, 0]]),
    track('synth', '电钢', TRACK_COLORS[2], { instrument: presetPatch('epiano'), volume: 0.6, reverb: 0.3, delay: 0.1 }, [keys], [[0, 0], [4, 0]]),
    track('synth', '拨弦', TRACK_COLORS[3], { instrument: presetPatch('pluck'), volume: 0.6, reverb: 0.3, delay: 0.25 }, [melody], [[4, 0]]),
    track('synth', '和弦垫', TRACK_COLORS[4], { instrument: presetPatch('pad'), volume: 0.4, reverb: 0.5 }, [pad], [[0, 0], [4, 0]])
  ];
  return song;
}

// ------------------------------------------------------------------ 霓虹 (synthwave)

function neon() {
  const song = createSong({ title: '霓虹', bpm: 112, swing: 0, root: 4, scale: 'minor', bars: 8 });
  const main = drumPattern('四拍', {
    kick: 'X...x...X...x...', snare: '....X.......X...', clap: '....x.......x...',
    hatClosed: 'x...x...x...x...', hatOpen: '..x...x...x...x.'
  });
  const fill = drumPattern('过门', {
    kick: 'X...x...X...x...', snare: '....X.......XoXX', clap: '....x...........',
    hatClosed: 'x...x...x.......', hatOpen: '..x...x.........', tom: '........x.x.x...'
  });
  const roots = [52, 48, 43, 50];
  const bassNotes = [];
  roots.forEach((r, bar) => { for (let i = 0; i < 8; i++) bassNotes.push([bar * 16 + i * 2, 1, i % 2 ? r + 12 : r, i % 2 ? 0.6 : 0.85]); });
  const bass = notePattern('八分', 4, bassNotes);
  const chordTones = [[64, 67, 71, 76], [60, 64, 67, 72], [67, 71, 74, 79], [62, 66, 69, 74]];
  const arpPat = notePattern('琶音', 4, arp(chordTones, [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 3, 2, 1, 3, 2], 1, 1, 0.65));
  const lead = notePattern('主旋律', 4, [
    [0, 6, 71], [6, 2, 67], [8, 4, 69], [12, 4, 71],
    [16, 6, 72], [22, 2, 71], [24, 8, 67],
    [32, 6, 74], [38, 2, 71], [40, 4, 67], [44, 4, 74],
    [48, 8, 78], [56, 4, 76], [60, 4, 74]
  ]);
  const pad = chordsPattern('和声', [[52, 59, 64, 67], [48, 55, 64, 67], [50, 55, 62, 67], [50, 57, 62, 66]], [[0, 16, 0.55]]);
  song.tracks = [
    track('drums', '鼓组', TRACK_COLORS[0], { instrument: kit({ snare: { decay: 1.4, level: 1.1 }, clap: { level: 0.8 } }), volume: 0.85, reverb: 0.25 },
      [main, fill], [[0, 0], [1, 0], [2, 0], [3, 1], [4, 0], [5, 0], [6, 0], [7, 1]]),
    track('synth', '贝斯', TRACK_COLORS[1], { instrument: presetPatch('bass'), volume: 0.7, reverb: 0 }, [bass], [[0, 0], [4, 0]]),
    track('synth', '琶音', TRACK_COLORS[5], { instrument: presetPatch('chip'), volume: 0.45, reverb: 0.25, delay: 0.3 }, [arpPat], [[0, 0], [4, 0]]),
    track('synth', '主音', TRACK_COLORS[2], { instrument: presetPatch('lead'), volume: 0.55, reverb: 0.35, delay: 0.25 }, [lead], [[4, 0]]),
    track('synth', '弦乐', TRACK_COLORS[4], { instrument: presetPatch('strings'), volume: 0.4, reverb: 0.5 }, [pad], [[0, 0], [4, 0]])
  ];
  return song;
}

// ------------------------------------------------------------------ 山水 (pentatonic)

function landscape() {
  const song = createSong({ title: '山水', bpm: 72, swing: 0, root: 7, scale: 'pentatonic', bars: 8 });
  const melody = notePattern('主调', 4, [
    [0, 2, 74], [2, 2, 76], [4, 4, 79], [8, 2, 76], [10, 2, 74], [12, 4, 71],
    [16, 2, 69], [18, 2, 71], [20, 4, 74], [24, 2, 71], [26, 2, 69], [28, 4, 67],
    [32, 2, 64], [34, 2, 67], [36, 4, 69], [40, 2, 71], [42, 2, 74], [44, 4, 76],
    [48, 2, 79], [50, 2, 76], [52, 2, 74], [54, 2, 71], [56, 8, 67]
  ]);
  const roots = [43, 40, 45, 38];
  const shapes = [[0, 7, 12, 16], [0, 7, 12, 15], [0, 7, 12, 14], [0, 7, 12, 14]];
  const accomp = notePattern('分解和弦', 4, arp(roots.map((r, i) => shapes[i].map(s => r + s)), [0, 1, 2, 3, 2, 1, 2, 1], 2, 2, 0.55));
  const bells = notePattern('钟声', 4, [[0, 8, 67, 0.6], [24, 8, 62, 0.5], [32, 8, 64, 0.6], [56, 8, 67, 0.5]]);
  const drums = drumPattern('轻拍', { kick: 'x.......x.....o.', rim: '....x.......x...', hatClosed: 'o.o.o.o.o.o.o.o.', tom: '..............x.' });
  const drone = notePattern('持续音', 4, [[0, 64, 55, 0.5], [0, 64, 62, 0.45]]);
  song.tracks = [
    track('synth', '古筝', TRACK_COLORS[3], { instrument: presetPatch('guzheng'), volume: 0.9, reverb: 0.4, delay: 0.2 }, [melody], [[0, 0], [4, 0]]),
    track('synth', '拨弦', TRACK_COLORS[1], { instrument: presetPatch('pluck'), volume: 0.65, reverb: 0.35 }, [accomp], [[0, 0], [4, 0]]),
    track('synth', '钟琴', TRACK_COLORS[6], { instrument: presetPatch('bell'), volume: 0.55, reverb: 0.55, delay: 0.15 }, [bells], [[4, 0]]),
    track('drums', '鼓组', TRACK_COLORS[0], { instrument: kit({ kick: { tune: -3, level: 0.8 }, hatClosed: { level: 0.5 }, tom: { tune: -4 } }), volume: 0.6, reverb: 0.2 },
      [drums], [[4, 0], [5, 0], [6, 0], [7, 0]]),
    track('synth', '弦乐', TRACK_COLORS[4], { instrument: presetPatch('strings'), volume: 0.3, reverb: 0.6 }, [drone], [[0, 0], [4, 0]])
  ];
  return song;
}

function blank() {
  const song = createSong({ title: '新工程', bpm: 110, bars: 8, root: 0, scale: 'minor' });
  song.tracks = [
    track('drums', '鼓组', TRACK_COLORS[0], {}, [makePattern('drums', 1, '片段 1')], [[0, 0]]),
    track('synth', '电钢', TRACK_COLORS[2], { instrument: presetPatch('epiano'), reverb: 0.25 }, [makePattern('synth', 1, '片段 1')], [[0, 0]])
  ];
  song.loop = { on: true, start: 0, end: 1 };
  return song;
}

export const DEMOS = {
  nightWalk: { name: '夜行 · Lo-fi', make: nightWalk },
  neon: { name: '霓虹 · 合成器浪潮', make: neon },
  landscape: { name: '山水 · 五声音阶', make: landscape },
  blank: { name: '空白工程', make: blank }
};

export function makeDemo(key) {
  // Round-trip through normalizeSong so demos obey exactly the rules saved songs do.
  return normalizeSong(JSON.parse(JSON.stringify((DEMOS[key] || DEMOS.nightWalk).make())));
}
