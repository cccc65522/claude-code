// Standard MIDI Files: writing a song out, reading one in.
//
// Export writes a format-1 file: a conductor track (tempo, 4/4, key signature, title) and one
// track per audible 律动 track, with General MIDI programs chosen from the preset, so the parts
// open with sensible sounds in GarageBand, Logic, FL Studio or MuseScore. Notes come from the
// same event list the player uses, so swing and arpeggios export exactly as they sound.
//
// Import reads format 0 and 1 files (running status, any PPQ), splits the notes into voices
// (one per track and channel), quantizes them to 16ths — undoing swing first — and then cuts
// each voice into 1-, 2- or 4-bar patterns, reusing a pattern wherever the music repeats.

import {
  STEPS_PER_BAR, MAX_BARS, PITCH_MIN, PITCH_MAX, TRACK_COLORS,
  createSong, makeTrack, makePattern, addNote, songEndBar, audibleTrackIds, normalizeSong
} from './song.js';
import { collectEvents, swingOffset } from './schedule.js';
import { PRESETS, presetPatch, presetKeyOf } from './patches.js';
import { estimateKey } from './theory.js';

export const PPQ = 480;
const TPS = PPQ / 4; // ticks per 16th
const DRUM_CHANNEL = 9;

/** 律动 drum -> General MIDI percussion key. */
export const DRUM_NOTES = { kick: 36, rim: 37, snare: 38, clap: 39, hatClosed: 42, tom: 45, hatOpen: 46, cowbell: 56 };

/** General MIDI percussion key -> the closest 律动 drum. */
export const GM_DRUMS = {
  35: 'kick', 36: 'kick',
  37: 'rim', 31: 'rim', 33: 'rim', 75: 'rim', 76: 'rim', 77: 'rim',
  38: 'snare', 40: 'snare',
  39: 'clap',
  42: 'hatClosed', 44: 'hatClosed', 51: 'hatClosed', 54: 'hatClosed', 59: 'hatClosed', 69: 'hatClosed', 70: 'hatClosed', 80: 'hatClosed', 82: 'hatClosed',
  46: 'hatOpen', 49: 'hatOpen', 52: 'hatOpen', 55: 'hatOpen', 57: 'hatOpen', 81: 'hatOpen',
  41: 'tom', 43: 'tom', 45: 'tom', 47: 'tom', 48: 'tom', 50: 'tom', 60: 'tom', 61: 'tom', 62: 'tom', 63: 'tom', 64: 'tom', 65: 'tom', 66: 'tom',
  56: 'cowbell', 34: 'cowbell', 53: 'cowbell', 67: 'cowbell', 68: 'cowbell'
};

/** Preset -> General MIDI program (0-based). */
export const PRESET_PROGRAMS = { bass: 38, pad: 89, lead: 81, epiano: 4, bell: 9, strings: 48, chip: 80, pluck: 25, guzheng: 107 };

/** General MIDI program (0-based) -> the closest preset. */
export function presetForProgram(p) {
  if (p <= 7) return 'epiano'; // pianos
  if (p <= 15) return 'bell'; // chromatic percussion
  if (p <= 23) return 'pad'; // organs
  if (p <= 31) return 'pluck'; // guitars
  if (p <= 39) return 'bass';
  if (p === 45 || p === 46) return 'pluck'; // pizzicato, harp
  if (p <= 55) return 'strings'; // strings, ensembles, choirs
  if (p === 80) return 'chip'; // square lead
  if (p <= 87) return 'lead'; // brass, reeds, pipes, synth leads
  if (p <= 103) return 'pad'; // synth pads and effects
  if (p === 107) return 'guzheng'; // koto
  if (p === 108) return 'bell'; // kalimba
  if (p <= 111) return 'pluck'; // sitar, banjo, shamisen...
  if (p <= 119) return 'bell';
  return 'lead';
}

function programFor(track) {
  const k = presetKeyOf(track.instrument);
  if (k) return PRESET_PROGRAMS[k];
  if (track.instrument.type === 'pluck') return PRESET_PROGRAMS.pluck;
  return track.instrument.osc1?.octave < 0 ? PRESET_PROGRAMS.bass : PRESET_PROGRAMS.lead;
}

// ------------------------------------------------------------------ bytes

function vlq(n) {
  n = Math.max(0, Math.round(n));
  const out = [n & 0x7f];
  n = Math.floor(n / 128);
  while (n > 0) { out.unshift((n & 0x7f) | 0x80); n = Math.floor(n / 128); }
  return out;
}

const utf8 = s => Array.from(new TextEncoder().encode(s));
const u32 = n => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const ascii = s => Array.from(s, c => c.charCodeAt(0));
const meta = (type, data) => [0xff, type, ...vlq(data.length), ...data];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const b7 = v => clamp(Math.round(v), 0, 127);

/** Encode [{tick, order, bytes}] as an MTrk chunk (events at the same tick keep `order`). */
function trackChunk(events, endTick = 0) {
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const data = [];
  let last = 0;
  for (const e of events) {
    data.push(...vlq(e.tick - last), ...e.bytes);
    last = e.tick;
  }
  data.push(...vlq(Math.max(0, endTick - last)), ...meta(0x2f, []));
  return [...ascii('MTrk'), ...u32(data.length), ...data];
}

/** Key signature (sharps/flats, minor flag) for a key, or null for scales that have none. */
export function keySignature(root, scale) {
  const minorish = ['minor', 'dorian', 'minorPentatonic', 'blues', 'harmonicMinor'].includes(scale);
  if (!minorish && !['major', 'pentatonic'].includes(scale)) return null;
  const major = minorish ? (root + 3) % 12 : root;
  let sf = (major * 7) % 12;
  if (sf > 6) sf -= 12;
  return { sf, minor: minorish };
}

// ------------------------------------------------------------------ export

/**
 * The song as a Standard MIDI File.
 * @param {object} song
 * @param {{from?:number, to?:number}} [o] song steps (default: the whole song)
 * @returns {Uint8Array}
 */
export function songToMidi(song, o = {}) {
  const from = o.from ?? 0;
  const to = o.to ?? songEndBar(song) * STEPS_PER_BAR;
  const tickOf = step => Math.round((step - from + swingOffset(step, song.swing)) * TPS);

  const conductor = [
    { tick: 0, order: 0, bytes: meta(0x03, utf8(song.title || '律动')) },
    { tick: 0, order: 0, bytes: meta(0x51, [...u32(Math.round(60e6 / song.bpm))].slice(1)) },
    { tick: 0, order: 0, bytes: meta(0x58, [4, 2, 24, 8]) }
  ];
  const ks = keySignature(song.key.root, song.key.scale);
  if (ks) conductor.push({ tick: 0, order: 0, bytes: meta(0x59, [ks.sf & 0xff, ks.minor ? 1 : 0]) });
  // Lets a re-import undo the swing exactly instead of estimating it.
  if (song.swing > 0) conductor.push({ tick: 0, order: 0, bytes: meta(0x01, ascii(`groove:swing=${+song.swing.toFixed(4)}`)) });

  const audible = audibleTrackIds(song);
  const events = collectEvents(song, from, to);
  const melodic = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];
  let nextMelodic = 0;
  const endTick = Math.round((to - from) * TPS);
  const chunks = [trackChunk(conductor, endTick)];

  for (const track of song.tracks) {
    if (!audible.has(track.id)) continue;
    const drums = track.kind === 'drums';
    const ch = drums ? DRUM_CHANNEL : melodic[nextMelodic++ % melodic.length];
    const out = [
      { tick: 0, order: 0, bytes: meta(0x03, utf8(track.name)) },
      { tick: 0, order: 1, bytes: [0xb0 | ch, 7, b7(track.volume * 127)] },
      { tick: 0, order: 1, bytes: [0xb0 | ch, 10, b7(64 + track.pan * 63)] },
      { tick: 0, order: 1, bytes: [0xb0 | ch, 91, b7(track.sends.reverb * 127)] }
    ];
    if (!drums) out.push({ tick: 0, order: 1, bytes: [0xc0 | ch, programFor(track)] });

    const notes = [];
    for (const e of events) {
      if (e.track !== track.id) continue;
      const start = tickOf(e.step);
      if (e.type === 'drum') {
        notes.push({ pitch: DRUM_NOTES[e.row], start, end: start + TPS / 2, vel: e.vel });
      } else {
        notes.push({ pitch: clamp(e.pitch, 0, 127), start, end: Math.max(start + 1, tickOf(e.step + e.len)), vel: e.vel });
      }
    }
    // A pitch can't sound twice on one channel: end a note where the next one of the same pitch starts.
    notes.sort((a, b) => a.start - b.start);
    const lastByPitch = new Map();
    for (const n of notes) {
      const prev = lastByPitch.get(n.pitch);
      if (prev && prev.end > n.start) prev.end = Math.max(prev.start + 1, n.start);
      lastByPitch.set(n.pitch, n);
    }
    for (const n of notes) {
      out.push({ tick: n.start, order: 2, bytes: [0x90 | ch, n.pitch, clamp(Math.round(n.vel * 127), 1, 127)] });
      out.push({ tick: n.end, order: 0, bytes: [0x80 | ch, n.pitch, 64] });
    }
    chunks.push(trackChunk(out, endTick));
  }

  const header = [...ascii('MThd'), ...u32(6), 0, 1, (chunks.length >> 8) & 255, chunks.length & 255, (PPQ >> 8) & 255, PPQ & 255];
  return Uint8Array.from([...header, ...chunks.flat()]);
}

// ------------------------------------------------------------------ parsing

export function decodeText(bytes) {
  for (const enc of ['utf-8', 'gb18030']) {
    try { return new TextDecoder(enc, { fatal: true }).decode(bytes); } catch { /* try the next one */ }
  }
  return String.fromCharCode(...bytes);
}

/**
 * Parse a Standard MIDI File.
 * @returns {{format:number, ppq:number, tracks:Array<Array<object>>}} events per track:
 *   {tick, kind:'on', ch, note, vel} | {tick, kind:'off', ch, note} | {tick, kind:'program', ch, program}
 *   | {tick, kind:'cc', ch, cc, value} | {tick, kind:'meta', type, data}
 */
export function parseMidi(input) {
  let d = input instanceof Uint8Array ? input : new Uint8Array(input);
  const tag = p => String.fromCharCode(d[p], d[p + 1], d[p + 2], d[p + 3]);
  const be32 = p => ((d[p] << 24) | (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3]) >>> 0;
  // RIFF MIDI (.rmi) wraps a normal file in a 'data' chunk.
  if (d.length > 12 && tag(0) === 'RIFF' && tag(8) === 'RMID') {
    for (let p = 12; p + 8 <= d.length; p += 8 + be32le(d, p + 4) + (be32le(d, p + 4) & 1)) {
      if (tag(p) === 'data') { d = d.subarray(p + 8, p + 8 + be32le(d, p + 4)); break; }
    }
  }
  if (d.length < 14 || tag(0) !== 'MThd') throw new Error('不是 MIDI 文件');
  const hlen = be32(4);
  const format = (d[8] << 8) | d[9];
  const ntrks = (d[10] << 8) | d[11];
  const division = (d[12] << 8) | d[13];
  if (division & 0x8000) throw new Error('不支持 SMPTE 时间码格式的 MIDI 文件');
  if (!division) throw new Error('MIDI 文件头损坏');
  const tracks = [];
  let p = 8 + hlen;
  while (p + 8 <= d.length && tracks.length < ntrks) {
    const type = tag(p);
    const len = be32(p + 4);
    const start = p + 8, end = Math.min(d.length, start + len);
    if (type === 'MTrk') tracks.push(parseTrack(d, start, end));
    p = end;
  }
  if (!tracks.length) throw new Error('MIDI 文件里没有音轨');
  return { format, ppq: division, tracks };
}

function be32le(d, p) {
  return (d[p] | (d[p + 1] << 8) | (d[p + 2] << 16) | (d[p + 3] << 24)) >>> 0;
}

function parseTrack(d, p, end) {
  const events = [];
  let tick = 0, status = 0;
  const readVlq = () => {
    let v = 0;
    for (let i = 0; i < 4 && p < end; i++) {
      const b = d[p++];
      v = v * 128 + (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    return v;
  };
  while (p < end) {
    tick += readVlq();
    if (p >= end) break;
    let b = d[p];
    if (b & 0x80) {
      p++;
      if (b < 0xf0) status = b;
    } else {
      if (!status) break; // data byte with no running status: corrupt, stop here
      b = status;
    }
    if (b === 0xff) {
      const type = d[p++];
      const len = readVlq();
      events.push({ tick, kind: 'meta', type, data: d.subarray(p, Math.min(end, p + len)) });
      p += len;
      if (type === 0x2f) break;
      continue;
    }
    if (b === 0xf0 || b === 0xf7) { p += readVlq(); continue; }
    if (b >= 0xf0) { status = 0; continue; } // stray realtime/system byte
    const hi = b & 0xf0, ch = b & 0x0f;
    const n1 = d[p++] & 0x7f;
    const n2 = hi === 0xc0 || hi === 0xd0 ? 0 : d[p++] & 0x7f;
    if (p > end) break;
    if (hi === 0x90 && n2 > 0) events.push({ tick, kind: 'on', ch, note: n1, vel: n2 });
    else if (hi === 0x80 || hi === 0x90) events.push({ tick, kind: 'off', ch, note: n1 });
    else if (hi === 0xc0) events.push({ tick, kind: 'program', ch, program: n1 });
    else if (hi === 0xb0) events.push({ tick, kind: 'cc', ch, cc: n1, value: n2 });
  }
  return events;
}

// ------------------------------------------------------------------ import

/**
 * Estimate swing from onsets measured in 16th steps: in swung music the off-beat 16ths
 * land consistently late within each pair of 16ths. Returns 0 for straight music.
 */
export function estimateSwing(steps) {
  const late = [];
  let total = 0;
  for (const x of steps) {
    const q = ((x % 2) + 2) % 2;
    total++;
    if (q >= 0.85 && q <= 1.7) late.push(q - 1);
  }
  if (late.length < 8 || late.length < total * 0.05) return 0;
  late.sort((a, b) => a - b);
  const s = late[Math.floor(late.length / 2)];
  const near = late.filter(v => Math.abs(v - s) <= 0.1).length;
  if (s < 0.06 || near < late.length * 0.7) return 0;
  return Math.round(clamp(s, 0, 0.6) * 100) / 100;
}

/** Nearest grid step for a position in steps, where odd steps sit `swing` late. */
export function quantizeStep(x, swing = 0) {
  const pair = Math.floor(x / 2) * 2;
  const q = x - pair;
  const odd = 1 + swing;
  if (q < odd / 2) return pair;
  if (q < (odd + 2) / 2) return pair + 1;
  return pair + 2;
}

/**
 * Cut a voice's timeline into patterns of `L` bars, reusing a pattern wherever chunks repeat.
 * @returns {{L, chunks: Array<{bar, key, items}>, distinct: number, cuts: number}}
 */
export function segment(items, L, drums) {
  const span = L * STEPS_PER_BAR;
  const byChunk = new Map();
  let cuts = 0;
  for (const it of items) {
    const c = Math.floor(it.step / span);
    const local = { ...it, step: it.step - c * span };
    if (!drums && local.step + local.len > span) { local.len = span - local.step; cuts++; }
    if (!byChunk.has(c)) byChunk.set(c, []);
    byChunk.get(c).push(local);
  }
  const chunks = [];
  const keys = new Set();
  for (const [c, list] of [...byChunk].sort((a, b) => a[0] - b[0])) {
    list.sort((a, b) => a.step - b.step || (drums ? a.row.localeCompare(b.row) : a.pitch - b.pitch));
    const key = list.map(n => (drums ? `${n.step}${n.row}${n.vel.toFixed(2)}` : `${n.step},${n.len},${n.pitch},${n.vel.toFixed(2)}`)).join(';');
    keys.add(key);
    chunks.push({ bar: c * L, key, items: list });
  }
  return { L, chunks, distinct: keys.size, cuts };
}

/** Choose the pattern length that stores the least music while cutting the fewest held notes. */
export function bestSegmentation(items, drums) {
  let best = null;
  for (const L of [4, 2, 1]) {
    const s = segment(items, L, drums);
    s.cost = s.distinct * L + 4 * s.cuts;
    if (!best || s.cost < best.cost) best = s;
  }
  return best;
}

/**
 * Turn a parsed MIDI file into a song.
 * @returns {{song: object, stats: {notes:number, tracks:number, dropped:number, voices:number}}}
 */
export function midiToSong(midi, { title } = {}) {
  const tps = midi.ppq / 4;
  let uspq = null, keySig = null, swing = null, songTitle = null;
  const voices = new Map();
  const firstProgram = new Map(); // channel -> first program change anywhere in the file
  const voice = (ti, ch) => {
    const k = `${ti}:${ch}`;
    if (!voices.has(k)) voices.set(k, { ti, ch, name: null, program: null, volume: null, pan: null, reverb: null, notes: [] });
    return voices.get(k);
  };

  midi.tracks.forEach((events, ti) => {
    let trackName = null;
    const open = new Map();
    let lastTick = 0;
    for (const e of events) {
      lastTick = Math.max(lastTick, e.tick);
      if (e.kind === 'meta') {
        const dt = e.data;
        if (e.type === 0x51 && uspq == null && dt.length >= 3) uspq = (dt[0] << 16) | (dt[1] << 8) | dt[2];
        else if (e.type === 0x03 && trackName == null) trackName = decodeText(dt).trim();
        else if (e.type === 0x59 && !keySig && dt.length >= 2) keySig = { sf: (dt[0] << 24) >> 24, minor: dt[1] === 1 };
        else if (e.type === 0x01) {
          const m = /groove:swing=([\d.]+)/.exec(decodeText(dt));
          if (m) swing = clamp(Number(m[1]) || 0, 0, 0.6);
        }
        continue;
      }
      const v = voice(ti, e.ch);
      if (e.kind === 'on') {
        const k = `${e.ch}:${e.note}`;
        if (!open.has(k)) open.set(k, []);
        open.get(k).push({ start: e.tick, pitch: e.note, vel: e.vel / 127, v });
      } else if (e.kind === 'off') {
        const n = open.get(`${e.ch}:${e.note}`)?.shift();
        if (n) { n.end = e.tick; n.v.notes.push(n); }
      } else if (e.kind === 'program') {
        if (v.program == null) v.program = e.program;
        if (!firstProgram.has(e.ch)) firstProgram.set(e.ch, e.program);
      } else if (e.kind === 'cc') {
        if (e.cc === 7 && v.volume == null) v.volume = e.value / 127;
        else if (e.cc === 10 && v.pan == null) v.pan = clamp((e.value - 64) / 63, -1, 1);
        else if (e.cc === 91 && v.reverb == null) v.reverb = e.value / 127;
      }
    }
    // A note never released lasts a beat (or to the end of its track).
    for (const list of open.values()) for (const n of list) { n.end = Math.max(n.start + midi.ppq, lastTick); n.v.notes.push(n); }
    const here = [...voices.values()].filter(v => v.ti === ti);
    const withNotes = here.filter(v => v.notes.length);
    for (const v of here) v.name = trackName && withNotes.length > 1 ? `${trackName} ${v.ch + 1}` : trackName;
    if (ti === 0 && trackName && !withNotes.length) songTitle = trackName;
  });

  let list = [...voices.values()].filter(v => v.notes.length);
  const totalNotes = list.reduce((s, v) => s + v.notes.length, 0);
  if (!totalNotes) throw new Error('这个 MIDI 文件里没有音符');
  const voiceCount = list.length;
  if (list.length > 16) {
    const keep = new Set([...list].sort((a, b) => b.notes.length - a.notes.length).slice(0, 16));
    list = list.filter(v => keep.has(v));
  }

  // Positions in 16th steps, swing undone, leading empty bars trimmed.
  const allStarts = list.flatMap(v => v.notes.map(n => n.start / tps));
  if (swing == null) swing = estimateSwing(allStarts);
  const q = ticks => quantizeStep(ticks / tps, swing);
  let firstStep = Infinity;
  for (const v of list) for (const n of v.notes) firstStep = Math.min(firstStep, q(n.start));
  const shift = Math.floor(firstStep / STEPS_PER_BAR) * STEPS_PER_BAR;
  const limit = MAX_BARS * STEPS_PER_BAR;

  let dropped = 0, kept = 0;
  const melodicNotes = [];
  const tracks = [];
  for (const v of list) {
    const drums = v.ch === DRUM_CHANNEL;
    const items = [];
    const hits = new Map();
    for (const n of v.notes) {
      const step = q(n.start) - shift;
      if (step < 0 || step >= limit) { dropped++; continue; }
      if (drums) {
        const row = GM_DRUMS[n.pitch];
        if (!row) { dropped++; continue; }
        const k = `${step}:${row}`;
        const prev = hits.get(k);
        if (prev) { prev.vel = Math.max(prev.vel, Math.round(n.vel * 100) / 100); continue; } // two GM drums, one 律动 drum
        const hit = { step, row, vel: Math.round(n.vel * 100) / 100 };
        hits.set(k, hit);
        items.push(hit);
      } else {
        let pitch = n.pitch;
        while (pitch < PITCH_MIN) pitch += 12;
        while (pitch > PITCH_MAX) pitch -= 12;
        const len = Math.max(1, Math.min(limit - step, q(n.end) - shift - step));
        items.push({ step, len, pitch, vel: Math.max(0.05, Math.round(n.vel * 100) / 100) });
      }
      kept++;
    }
    if (!items.length) continue;
    if (!drums) melodicNotes.push(...items);

    const seg = bestSegmentation(items, drums);
    const program = v.program ?? firstProgram.get(v.ch);
    const avgPitch = drums ? 0 : items.reduce((s, n) => s + n.pitch, 0) / items.length;
    const preset = drums ? null : program != null ? presetForProgram(program) : avgPitch < 48 ? 'bass' : 'epiano';
    const track = makeTrack(drums ? 'drums' : 'synth', {
      name: (v.name || (drums ? '鼓组' : PRESETS[preset].name)).slice(0, 30),
      color: TRACK_COLORS[tracks.length % TRACK_COLORS.length],
      instrument: drums ? undefined : presetPatch(preset),
      volume: v.volume ?? 0.8,
      pan: v.pan ?? 0,
      reverb: v.reverb ?? (drums ? 0.08 : 0.15)
    });
    track.patterns = [];
    const patternFor = new Map();
    for (const chunk of seg.chunks) {
      let pattern = patternFor.get(chunk.key);
      if (!pattern) {
        pattern = makePattern(track.kind, seg.L, `片段 ${track.patterns.length + 1}`);
        for (const it of chunk.items) {
          if (drums) pattern.rows[it.row][it.step] = Math.max(0.05, Math.min(1, it.vel));
          else addNote(pattern, it);
        }
        patternFor.set(chunk.key, pattern);
        track.patterns.push(pattern);
      }
      track.clips.push({ bar: chunk.bar, pattern: pattern.id });
    }
    tracks.push(track);
  }

  const bpm = uspq ? Math.round(clamp(60e6 / uspq, 40, 240)) : 120;
  let key;
  if (keySig) {
    const major = (((keySig.sf * 7) % 12) + 12) % 12;
    key = keySig.minor ? { root: (major + 9) % 12, scale: 'minor' } : { root: major, scale: 'major' };
  } else {
    key = estimateKey(melodicNotes);
  }
  const song = createSong({ title: (songTitle || title || '导入的 MIDI').slice(0, 60), bpm, swing, root: key.root, scale: key.scale });
  song.tracks = tracks;
  const end = songEndBar(song);
  song.bars = Math.max(8, end);
  song.loop = { on: true, start: 0, end };
  return { song: normalizeSong(song), stats: { notes: kept, dropped, tracks: tracks.length, voices: voiceCount } };
}

/** Bytes of a .mid file -> song (throws with a readable message when it can't). */
export function importMidi(bytes, opts) {
  return midiToSong(parseMidi(bytes), opts);
}
