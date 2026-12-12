import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  songToMidi, parseMidi, midiToSong, importMidi, estimateSwing, quantizeStep, keySignature,
  presetForProgram, PRESET_PROGRAMS, DRUM_NOTES, GM_DRUMS, decodeText
} from '../../js/core/midi.js';
import { estimateKey } from '../../js/core/theory.js';
import { makeDemo, DEMOS } from '../../js/core/demos.js';
import { collectEvents } from '../../js/core/schedule.js';
import { createSong, makeTrack, makePattern, addNote, placeClip, songEndBar, audibleTrackIds } from '../../js/core/song.js';
import { PRESETS, presetPatch, presetKeyOf } from '../../js/core/patches.js';

// ------------------------------------------------------------------ helpers: build files by hand

const EOT = [0, 0xff, 0x2f, 0];

const ascii = s => Array.from(s, c => c.charCodeAt(0));
const u32 = n => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
function vlq(n) {
  assert.ok(Number.isInteger(n) && n >= 0, `bad delta ${n}`);
  const out = [n & 0x7f];
  while ((n >>>= 7)) out.unshift((n & 0x7f) | 0x80);
  return out;
}
/** [[tick, ...bytes]] in any order -> track data with delta times and an end-of-track. */
function events(list) {
  const data = [];
  let last = 0;
  for (const [tick, ...bytes] of [...list].sort((a, b) => a[0] - b[0])) {
    data.push(...vlq(tick - last), ...bytes);
    last = tick;
  }
  return [...data, ...EOT];
}
function smf(format, ppq, tracks) {
  const chunks = tracks.map(data => [...ascii('MTrk'), ...u32(data.length), ...data]);
  return Uint8Array.from([...ascii('MThd'), ...u32(6), 0, format, 0, tracks.length, ppq >> 8, ppq & 255, ...chunks.flat()]);
}

/** Every audible event of a song, as comparable strings (track name, step, pitch/row, length, velocity). */
function signature(song) {
  const aud = audibleTrackIds(song);
  const names = new Map(song.tracks.map(t => [t.id, t.name]));
  return collectEvents(song, 0, songEndBar(song) * 16)
    .filter(e => aud.has(e.track))
    .map(e => `${names.get(e.track)}|${e.step}|${e.type === 'drum' ? e.row : `${e.pitch}/${e.len}`}|${Math.round(e.vel * 100)}`)
    .sort();
}

// ------------------------------------------------------------------ parsing

test('parses running status, note-on with velocity 0, tempo, programs and a format-0 file with several channels', () => {
  const ppq = 96;
  const track = [
    0, 0xff, 0x51, 3, ...u32(500000).slice(1), // 120 BPM
    0, 0xff, 0x03, 4, ...ascii('Demo'),
    0, 0xc0, 33, // ch1 program: fingered bass
    0, 0xc1, 0, // ch2 program: piano
    0, 0x90, 40, 100, // ch1 E2 on
    0, 41, 90, // running status: F2 on
    0, 0x91, 72, 80, // ch2 C5 on
    ...vlq(ppq), 0x80, 40, 0, // E2 off after a beat
    0, 0x90, 41, 0, // running status off by velocity 0
    ...vlq(ppq), 0x81, 72, 0,
    0, 0x99, 36, 127, // drums: kick
    ...vlq(ppq / 4), 0x89, 36, 0,
    ...EOT
  ];
  const midi = parseMidi(smf(0, ppq, [track]));
  assert.equal(midi.format, 0);
  assert.equal(midi.ppq, 96);
  const on = midi.tracks[0].filter(e => e.kind === 'on');
  assert.deepEqual(on.map(e => [e.ch, e.note, e.vel]), [[0, 40, 100], [0, 41, 90], [1, 72, 80], [9, 36, 127]]);
  assert.equal(midi.tracks[0].filter(e => e.kind === 'off').length, 4);

  const { song, stats } = midiToSong(midi, { title: 'file' });
  assert.equal(song.bpm, 120);
  assert.equal(stats.notes, 4);
  assert.equal(song.tracks.length, 3, 'one voice per channel');
  const [bass, piano, drums] = song.tracks;
  assert.equal(presetKeyOf(bass.instrument), 'bass');
  assert.equal(presetKeyOf(piano.instrument), 'epiano');
  assert.equal(drums.kind, 'drums');
  assert.ok(bass.name.startsWith('Demo'), bass.name);
  const bassNotes = bass.patterns[0].notes.map(n => [n.step, n.len, n.pitch]);
  assert.deepEqual(bassNotes, [[0, 4, 40], [0, 4, 41]]);
  assert.deepEqual(piano.patterns[0].notes.map(n => [n.step, n.len, n.pitch]), [[0, 8, 72]]);
  assert.equal(drums.patterns[0].rows.kick[8], 1);
});

test('reads RIFF-wrapped MIDI, GB18030 track names and rejects what it cannot read', () => {
  const name = [0xc7, 0xd9, 0xc7, 0xd9]; // 琴琴 in GBK
  const inner = smf(1, 480, [[0, 0xff, 0x03, name.length, ...name, 0, 0x90, 60, 100, ...vlq(480), 0x80, 60, 0, ...EOT]]);
  const le = n => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  const riff = Uint8Array.from([...ascii('RIFF'), ...le(inner.length + 12), ...ascii('RMID'), ...ascii('data'), ...le(inner.length), ...inner]);
  const { song } = importMidi(riff);
  assert.equal(song.tracks[0].name, '琴琴');
  assert.equal(decodeText(new TextEncoder().encode('古筝')), '古筝');

  assert.throws(() => parseMidi(new TextEncoder().encode('{"tracks":[]}')), /不是 MIDI 文件/);
  const smpte = smf(1, 0, [EOT]);
  smpte[12] = 0xe7; smpte[13] = 40;
  assert.throws(() => parseMidi(smpte), /SMPTE/);
  assert.throws(() => importMidi(smf(1, 480, [EOT])), /没有音符/);
});

test('a truncated file still yields the notes before the damage', () => {
  const bytes = smf(1, 480, [[0, 0x90, 60, 100, ...vlq(480), 0x80, 60, 0, 0, 0x90, 64, 100, ...vlq(480), 0x80, 64, 0, ...EOT]]);
  const cut = bytes.slice(0, bytes.length - 9);
  const { song } = importMidi(cut);
  assert.ok(song.tracks[0].patterns[0].notes.length >= 1);
});

// ------------------------------------------------------------------ round trip

test('every demo survives export -> import with identical notes, tempo, swing, key, sounds and pattern structure', () => {
  for (const key of Object.keys(DEMOS)) {
    if (key === 'blank') continue;
    const original = makeDemo(key);
    const { song } = importMidi(songToMidi(original));
    assert.deepEqual(signature(song), signature(original), key);
    assert.equal(song.title, original.title);
    assert.equal(song.bpm, original.bpm);
    assert.equal(song.swing, original.swing);
    assert.equal(song.key.root, original.key.root, key);
    assert.equal(song.tracks.length, original.tracks.length);
    original.tracks.forEach((t, i) => {
      const u = song.tracks[i];
      assert.equal(u.name, t.name);
      assert.equal(u.kind, t.kind);
      if (t.kind === 'synth') assert.equal(presetKeyOf(u.instrument), presetKeyOf(t.instrument), `${key}/${t.name}`);
      assert.ok(Math.abs(u.volume - t.volume) < 0.01);
      assert.equal(u.patterns.length, t.patterns.length, `${key}/${t.name}: repeats become one pattern`);
      assert.equal(u.clips.length, t.clips.length);
    });
  }
});

test('export writes format 1 with tempo, time and key signatures, one track per audible track', () => {
  const song = makeDemo('nightWalk');
  song.tracks[1].mute = true;
  song.tracks[2].pan = -0.5;
  const midi = parseMidi(songToMidi(song));
  assert.equal(midi.format, 1);
  assert.equal(midi.tracks.length, 1 + song.tracks.length - 1);
  const metas = midi.tracks[0].filter(e => e.kind === 'meta');
  const tempo = metas.find(e => e.type === 0x51).data;
  assert.equal((tempo[0] << 16) | (tempo[1] << 8) | tempo[2], Math.round(60e6 / 84));
  assert.deepEqual([...metas.find(e => e.type === 0x58).data], [4, 2, 24, 8]);
  const ks = metas.find(e => e.type === 0x59).data;
  assert.deepEqual([(ks[0] << 24) >> 24, ks[1]], [0, 1], 'A minor: no sharps or flats');
  const drums = midi.tracks[1];
  assert.ok(drums.filter(e => e.kind === 'on').every(e => e.ch === 9), 'drums on channel 10');
  assert.ok(drums.some(e => e.kind === 'on' && e.note === DRUM_NOTES.kick));
  const ep = midi.tracks[2];
  assert.equal(ep.find(e => e.kind === 'program').program, PRESET_PROGRAMS.epiano);
  assert.equal(ep.find(e => e.kind === 'cc' && e.cc === 10).value, Math.round(64 - 0.5 * 63));
  // Swing is played, not just noted: an off-beat 16th starts late.
  const ticks = midi.tracks[1].filter(e => e.kind === 'on').map(e => e.tick % 240);
  assert.ok(ticks.some(t => t === Math.round(120 * 1.18)));
});

test('the conductor and every track end where the song ends', () => {
  const song = makeDemo('landscape');
  const midi = parseMidi(songToMidi(song));
  const end = songEndBar(song) * 16 * 120;
  for (const t of midi.tracks) assert.equal(t[t.length - 1].tick, end);
});

// ------------------------------------------------------------------ quantizing, swing, segmentation

test('swing: estimated from late off-beats, undone when quantizing', () => {
  const swung = [];
  for (let i = 0; i < 32; i++) swung.push(i + (i % 2 ? 0.33 : 0));
  assert.equal(estimateSwing(swung), 0.33);
  assert.equal(estimateSwing(Array.from({ length: 32 }, (_, i) => i)), 0, 'straight 16ths');
  assert.equal(estimateSwing(Array.from({ length: 32 }, (_, i) => i * 2)), 0, 'only 8ths');
  const jitter = Array.from({ length: 64 }, (_, i) => i + (Math.sin(i * 7.3) * 0.08));
  assert.equal(estimateSwing(jitter), 0, 'human timing is not swing');

  assert.equal(quantizeStep(1.33, 0.33), 1);
  assert.equal(quantizeStep(1.1, 0.33), 1);
  assert.equal(quantizeStep(0.6, 0.33), 0);
  assert.equal(quantizeStep(1.9, 0.33), 2);
  assert.equal(quantizeStep(5.02, 0), 5);
  assert.equal(quantizeStep(4.6, 0), 5);

  // A swung song exported without the marker still comes back on the grid.
  const song = makeDemo('nightWalk');
  const bytes = songToMidi(song);
  const midi = parseMidi(bytes);
  for (const t of midi.tracks) for (const e of t) if (e.kind === 'meta' && e.type === 0x01) e.data = new Uint8Array();
  const back = midiToSong(midi).song;
  assert.ok(Math.abs(back.swing - 0.18) <= 0.02, `estimated ${back.swing}`);
  assert.deepEqual(signature(back), signature(song));
});

test('repeating bars become one pattern; held chords choose patterns long enough not to cut them', () => {
  // 8 bars of drums: A A A F A A A F (F = fill) -> two 1-bar patterns.
  const ppq = 480, s16 = ppq / 4;
  const ev = [];
  for (let bar = 0; bar < 8; bar++) {
    for (let b = 0; b < 4; b++) ev.push([bar * 16 + b * 4, 36]);
    if (bar % 4 === 3) for (let i = 12; i < 16; i++) ev.push([bar * 16 + i, 38]);
  }
  const drumData = events(ev.flatMap(([step, note]) => [[step * s16, 0x99, note, 100], [step * s16 + 30, 0x89, note, 0]]));
  const drums = importMidi(smf(1, ppq, [drumData])).song.tracks[0];
  assert.equal(drums.patterns.length, 2);
  assert.equal(drums.patterns[0].bars, 1);
  assert.equal(drums.clips.length, 8);
  assert.deepEqual(drums.clips.map(c => drums.patterns.findIndex(p => p.id === c.pattern)), [0, 0, 0, 1, 0, 0, 0, 1]);

  // Two-bar chords, four times: cutting at every bar would chop each chord in half.
  const pad = [];
  for (let i = 0; i < 4; i++) {
    const t = i * 32 * s16;
    const root = [57, 53, 48, 55][i];
    for (const n of [root, root + 4, root + 7]) pad.push([t, 0x90, n, 90], [t + 32 * s16 - 1, 0x80, n, 0]);
  }
  const chords = importMidi(smf(1, ppq, [events(pad)])).song.tracks[0];
  assert.ok(chords.patterns.every(p => p.bars >= 2), 'no 1-bar patterns');
  const lens = chords.patterns.flatMap(p => p.notes.map(n => n.len));
  assert.ok(lens.every(l => l === 32), `chords keep their full length: ${lens}`);
});

test('import cleans up: leading silence trimmed, octaves folded into range, unknown drums dropped, 64-bar limit', () => {
  const ppq = 480, bar = ppq * 4;
  const t = [
    ...vlq(3 * bar), 0x90, 12, 100, ...vlq(ppq), 0x80, 12, 0, // C0, three bars in -> bar 0, folded up to C1
    0, 0x90, 110, 100, ...vlq(ppq), 0x80, 110, 0, // D8 -> folded down
    0, 0x99, 71, 100, ...vlq(10), 0x89, 71, 0, // whistle: no 律动 drum for it
    ...vlq(80 * bar), 0x90, 60, 100, ...vlq(ppq), 0x80, 60, 0, // beyond 64 bars
    ...EOT
  ];
  const { song, stats } = importMidi(smf(1, ppq, [t]));
  const notes = song.tracks[0].patterns.flatMap(p => p.notes);
  assert.deepEqual(notes.map(n => n.pitch).sort((a, b) => a - b), [24, 86]);
  assert.equal(song.tracks[0].clips[0].bar, 0);
  assert.equal(stats.dropped, 2);
  assert.ok(songEndBar(song) <= 64);
});

test('the key comes from the key signature, or is estimated from the notes', () => {
  assert.deepEqual(keySignature(9, 'minor'), { sf: 0, minor: true });
  assert.deepEqual(keySignature(7, 'major'), { sf: 1, minor: false });
  assert.deepEqual(keySignature(5, 'major'), { sf: -1, minor: false });
  assert.deepEqual(keySignature(1, 'major'), { sf: -5, minor: false }); // D♭ rather than C♯
  assert.deepEqual(keySignature(0, 'minor'), { sf: -3, minor: true });
  assert.equal(keySignature(0, 'chromatic'), null);

  const cMajor = [60, 62, 64, 65, 67, 69, 71, 72, 67, 64, 60].map(pitch => ({ pitch, len: 2 }));
  assert.deepEqual(estimateKey(cMajor).root, 0);
  assert.equal(estimateKey(cMajor).scale, 'major');
  const aMinor = [57, 60, 64, 57, 59, 60, 62, 64, 65, 64, 62, 60, 59, 57, 56, 57].map(pitch => ({ pitch, len: pitch === 57 ? 4 : 1 }));
  assert.deepEqual([estimateKey(aMinor).root, estimateKey(aMinor).scale], [9, 'minor']);
});

test('General MIDI mapping covers every preset and the drum kit both ways', () => {
  for (const k of Object.keys(PRESETS)) assert.equal(presetForProgram(PRESET_PROGRAMS[k]), k, k);
  for (const [row, note] of Object.entries(DRUM_NOTES)) assert.equal(GM_DRUMS[note], row);
  assert.equal(presetForProgram(0), 'epiano');
  assert.equal(presetForProgram(33), 'bass');
  assert.equal(presetForProgram(40), 'strings');
  assert.equal(presetForProgram(73), 'lead'); // flute
  assert.equal(presetForProgram(107), 'guzheng');
});

test('a hand-built song with odd lengths exports and imports note for note', () => {
  const song = createSong({ title: 'test', bpm: 133, bars: 4 });
  const t = makeTrack('synth', { name: '主音', instrument: presetPatch('lead') });
  const p = makePattern('synth', 2);
  addNote(p, { step: 0, len: 3, pitch: 60, vel: 1 });
  addNote(p, { step: 3, len: 1, pitch: 60, vel: 0.4 }); // same pitch, touching
  addNote(p, { step: 5, len: 27, pitch: 67, vel: 0.7 }); // crosses the bar line
  t.patterns = [p];
  song.tracks = [t];
  placeClip(t, 1, p.id);
  const { song: back } = importMidi(songToMidi(song));
  assert.equal(back.bpm, 133);
  assert.equal(back.tracks[0].clips[0].bar, 0, 'the empty first bar is trimmed');
  const shifted = signature(song).map(x => x.replace(/\|(\d+)\|/, (_, s) => `|${s - 16}|`));
  assert.deepEqual(signature(back), shifted.sort());
});
