import { test } from 'node:test';
import assert from 'node:assert/strict';

import { midiToFreq, freqToMidi, noteName, parseNote, inScale, snapToScale, chordNotes, diatonicChord, jianpu, centsOff } from '../../js/core/theory.js';
import {
  makePattern, makeTrack, createSong, toggleStep, toggleAccent, addNote, noteAt, moveNote, resizeNote, removeNote,
  transposePattern, setPatternBars, doublePattern, duplicatePattern, deletePattern, placeClip, removeClipAt, clipAt,
  songEndBar, normalizeSong, audibleTrackIds, resolveClipOverlaps, NORMAL, ACCENT, DRUM_IDS
} from '../../js/core/song.js';
import { normalizePatch, presetPatch, PRESETS, presetKeyOf } from '../../js/core/patches.js';
import { encodeWav, decodeWav } from '../../js/core/wav.js';
import { fft, peakFrequency, detectOnsets, rms, detectPitch } from '../../js/core/analysis.js';
import { History } from '../../js/core/history.js';
import { DEMOS, makeDemo } from '../../js/core/demos.js';

const close = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ''} expected ${b} ± ${eps}, got ${a}`);

test('pitch and frequency', () => {
  assert.equal(midiToFreq(69), 440);
  close(midiToFreq(60), 261.6256, 1e-3);
  close(freqToMidi(880), 81, 1e-9);
  assert.equal(noteName(60), 'C4');
  assert.equal(noteName(61), 'C#4');
  assert.equal(noteName(21), 'A0');
  assert.equal(parseNote('C4'), 60);
  assert.equal(parseNote('a#3'), 58);
  assert.equal(parseNote('Bb2'), 46);
  assert.equal(parseNote('H2'), null);
  assert.equal(centsOff(440 * 2 ** (25 / 1200)), 25);
});

test('scales, snapping, chords and 简谱', () => {
  // A minor: A B C D E F G
  assert.ok(inScale(69, 9, 'minor'));
  assert.ok(inScale(72, 9, 'minor'));
  assert.ok(!inScale(73, 9, 'minor'));
  assert.equal(snapToScale(73, 9, 'minor'), 72); // C# -> C (ties go down)
  assert.equal(snapToScale(61, 0, 'major'), 60); // C# in C major: C and D tie -> down
  assert.equal(snapToScale(66, 7, 'pentatonic'), 67); // F# in G 宫 -> G
  assert.equal(snapToScale(61, 0, 'chromatic'), 61);
  assert.deepEqual(chordNotes(60, 'maj7'), [60, 64, 67, 71]);
  assert.deepEqual(diatonicChord(60, 'major', 4), [67, 71, 74]); // V in C = G B D
  assert.deepEqual(diatonicChord(57, 'minor', 6, 4), [67, 71, 74, 77]); // VII7 in A minor = G B D F
  assert.equal(jianpu(67, 60), '5');
  assert.equal(jianpu(70, 60), '#6');
});

test('drum steps toggle and accent', () => {
  const p = makePattern('drums', 1);
  assert.deepEqual(Object.keys(p.rows), DRUM_IDS);
  assert.equal(p.rows.kick.length, 16);
  assert.equal(toggleStep(p, 'kick', 4), NORMAL);
  assert.equal(toggleStep(p, 'kick', 4), 0);
  assert.equal(toggleAccent(p, 'kick', 4), ACCENT);
  assert.equal(toggleAccent(p, 'kick', 4), NORMAL);
  assert.equal(toggleStep(p, 'kick', 99), 0); // out of range is ignored
  assert.equal(p.rows.kick.filter(v => v > 0).length, 1);
});

test('notes: add carves same-pitch overlaps, move/resize clamp', () => {
  const p = makePattern('synth', 1);
  addNote(p, { step: 0, len: 8, pitch: 60 });
  addNote(p, { step: 4, len: 4, pitch: 60 }); // trims the first to 4 steps
  addNote(p, { step: 4, len: 2, pitch: 64 }); // other pitch: untouched
  assert.deepEqual(p.notes.map(n => [n.step, n.len, n.pitch]), [[0, 4, 60], [4, 4, 60], [4, 2, 64]]);
  addNote(p, { step: 4, len: 1, pitch: 60 }); // replaces the note starting at 4
  assert.deepEqual(p.notes.filter(n => n.pitch === 60).map(n => [n.step, n.len]), [[0, 4], [4, 1]]);
  assert.equal(noteAt(p, 2, 60), 0);
  assert.equal(noteAt(p, 5, 60), -1);
  const n = addNote(p, { step: 14, len: 10, pitch: 200 });
  assert.equal(n.len, 2); // clamped to the bar
  assert.equal(n.pitch, 96);
  moveNote(p, n, 20, 50);
  assert.equal(n.step, 14); // 16 - len
  assert.equal(n.pitch, 50);
  resizeNote(p, n, 0);
  assert.equal(n.len, 1);
  const before = p.notes.length;
  removeNote(p, p.notes.indexOf(n));
  assert.equal(p.notes.length, before - 1);
  transposePattern(p, 12);
  assert.ok(p.notes.every(x => x.pitch >= 72));
});

test('moving a note over another of the same pitch removes the covered one', () => {
  const p = makePattern('synth', 1);
  const a = addNote(p, { step: 0, len: 2, pitch: 60 });
  addNote(p, { step: 8, len: 2, pitch: 60 });
  moveNote(p, a, 8, 60);
  assert.equal(p.notes.length, 1);
  assert.equal(p.notes[0], a);
});

test('pattern length: shrink, grow, double', () => {
  const p = makePattern('synth', 2);
  addNote(p, { step: 2, len: 2, pitch: 60 });
  addNote(p, { step: 12, len: 10, pitch: 62 });
  addNote(p, { step: 20, len: 2, pitch: 64 });
  setPatternBars(p, 1);
  assert.deepEqual(p.notes.map(n => [n.step, n.len]), [[2, 2], [12, 4]]);
  assert.ok(doublePattern(p));
  assert.equal(p.bars, 2);
  assert.deepEqual(p.notes.map(n => n.step), [2, 12, 18, 28]);
  const d = makePattern('drums', 1);
  toggleStep(d, 'snare', 4);
  doublePattern(d);
  assert.equal(d.rows.snare.length, 32);
  assert.equal(d.rows.snare[20], NORMAL);
  doublePattern(d);
  assert.equal(doublePattern(d), false); // 4 bars is the maximum
});

test('clips: place replaces overlaps, lookup, removal, song end', () => {
  const t = makeTrack('synth');
  const one = t.patterns[0];
  const four = makePattern('synth', 4, 'long');
  t.patterns.push(four);
  placeClip(t, 0, one.id);
  placeClip(t, 1, one.id);
  placeClip(t, 4, four.id);
  assert.deepEqual(t.clips.map(c => c.bar), [0, 1, 4]);
  const hit = clipAt(t, 6);
  assert.equal(hit.pattern, four);
  assert.equal(hit.offset, 2);
  placeClip(t, 3, four.id); // overlaps the 4-bar clip at 4 -> it is replaced
  assert.deepEqual(t.clips.map(c => c.bar), [0, 1, 3]);
  assert.equal(placeClip(t, 62, four.id), null); // would run past the end
  removeClipAt(t, 5);
  assert.deepEqual(t.clips.map(c => c.bar), [0, 1]);
  const song = createSong();
  song.tracks.push(t);
  assert.equal(songEndBar(song), 2);
});

test('duplicate / delete patterns and overlap repair', () => {
  const t = makeTrack('drums');
  toggleStep(t.patterns[0], 'kick', 0);
  const copy = duplicatePattern(t, t.patterns[0].id);
  assert.notEqual(copy.id, t.patterns[0].id);
  assert.equal(copy.rows.kick[0], NORMAL);
  copy.rows.kick[0] = 0;
  assert.equal(t.patterns[0].rows.kick[0], NORMAL); // deep copy
  placeClip(t, 0, t.patterns[0].id);
  placeClip(t, 1, copy.id);
  setPatternBars(t.patterns[0], 2);
  resolveClipOverlaps(t);
  assert.deepEqual(t.clips.map(c => c.bar), [0]);
  assert.ok(deletePattern(t, t.patterns[0].id));
  assert.equal(t.clips.length, 0);
  assert.equal(deletePattern(t, copy.id), false); // last pattern stays
});

test('mute and solo', () => {
  const song = createSong();
  const a = makeTrack('drums'), b = makeTrack('synth'), c = makeTrack('synth');
  song.tracks.push(a, b, c);
  b.mute = true;
  assert.deepEqual([...audibleTrackIds(song)], [a.id, c.id]);
  c.solo = true;
  assert.deepEqual([...audibleTrackIds(song)], [c.id]);
});

test('normalizeSong repairs bad input', () => {
  assert.throws(() => normalizeSong(null));
  assert.throws(() => normalizeSong({ title: 'x' }));
  const song = normalizeSong({
    bpm: 9999, swing: -1, loop: { on: true, start: 5, end: 2 },
    tracks: [
      { kind: 'drums', patterns: [{ id: 'p1', bars: 1, rows: { kick: [1, 'x', 5] } }], clips: [{ bar: 0, pattern: 'p1' }, { bar: 2, pattern: 'missing' }, { bar: 0.5, pattern: 'p1' }] },
      { kind: 'synth', instrument: { type: 'synth', osc1: { wave: 'evil', level: 9 } }, patterns: [{ id: 'p2', bars: 7, notes: [{ step: 3, len: 2, pitch: 60 }, { step: -1, pitch: 60 }, { pitch: 'x' }] }], clips: [] },
      { kind: 'synth', instrument: { type: 'pluck', decay: 2 }, patterns: [], clips: [] }
    ]
  });
  assert.equal(song.bpm, 240);
  assert.equal(song.swing, 0);
  assert.equal(song.loop.end, 6);
  const [d, s, p] = song.tracks;
  assert.deepEqual(d.patterns[0].rows.kick.slice(0, 4), [1, 0, 1, 0]);
  assert.deepEqual(d.clips, [{ bar: 0, pattern: 'p1' }]);
  assert.equal(s.patterns[0].bars, 4);
  assert.equal(s.patterns[0].notes.length, 1);
  assert.equal(s.instrument.osc1.wave, 'square'); // unknown wave -> default
  assert.equal(s.instrument.osc1.level, 1);
  assert.equal(p.instrument.type, 'pluck');
  assert.equal(p.instrument.decay, 1);
  assert.equal(p.patterns.length, 1); // gets an empty pattern
});

test('patches: presets are already normalized', () => {
  for (const key in PRESETS) {
    const patch = presetPatch(key);
    assert.deepEqual(normalizePatch(patch), patch, key);
    assert.equal(presetKeyOf(patch), key);
  }
  const p = presetPatch('bass');
  p.filter.cutoff = 999;
  assert.equal(presetKeyOf(p), null);
});

test('WAV encode/decode round trip', () => {
  const sr = 8000;
  const l = new Float32Array(100).map((_, i) => Math.sin(i / 5));
  const r = new Float32Array(100).map((_, i) => (i % 2 ? 1.5 : -1.5)); // clipped
  const buf = encodeWav([l, r], sr);
  assert.equal(buf.byteLength, 44 + 100 * 2 * 2);
  const out = decodeWav(buf);
  assert.equal(out.sampleRate, sr);
  assert.equal(out.channels.length, 2);
  for (let i = 0; i < 100; i++) close(out.channels[0][i], l[i], 1 / 16000);
  assert.equal(out.channels[1][0], -1);
  close(out.channels[1][1], 1, 1e-4);
  assert.throws(() => decodeWav(new ArrayBuffer(12)));
});

test('FFT of a pure tone and peak frequency', () => {
  const n = 64;
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = Math.cos((2 * Math.PI * 5 * i) / n);
  fft(re, im);
  close(re[5], n / 2, 1e-9);
  close(re[n - 5], n / 2, 1e-9);
  close(re[4], 0, 1e-9);
  const sr = 44100;
  const tone = new Float32Array(sr).map((_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr) + 0.2 * Math.sin((2 * Math.PI * 880 * i) / sr));
  close(peakFrequency(tone, sr), 440, 0.5);
  const low = new Float32Array(sr).map((_, i) => Math.sin((2 * Math.PI * 55 * i) / sr));
  close(peakFrequency(low, sr), 55, 0.3);
});

test('YIN pitch detection finds the fundamental even when a harmonic is louder', () => {
  const sr = 44100;
  const f0 = 196;
  const x = new Float32Array(8192).map((_, i) => 0.2 * Math.sin((2 * Math.PI * f0 * i) / sr) + 0.6 * Math.sin((2 * Math.PI * 3 * f0 * i) / sr) + 0.3 * Math.sin((2 * Math.PI * 4 * f0 * i) / sr));
  close(peakFrequency(x, sr), 3 * f0, 3); // the spectral peak is the 3rd harmonic
  close(detectPitch(x, sr), f0, 0.5);
  close(detectPitch(new Float32Array(8192).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / sr)), sr), 440, 0.5);
  assert.equal(detectPitch(new Float32Array(8192), sr), 0);
});

test('onset detection finds clicks', () => {
  const sr = 44100;
  const x = new Float32Array(sr * 2);
  const times = [0.1, 0.35, 0.6, 1.234, 1.5];
  for (const t of times) {
    const s = Math.round(t * sr);
    for (let i = 0; i < 2000; i++) x[s + i] = Math.exp(-i / 300) * Math.sin(i * 0.3);
  }
  const got = detectOnsets(x, sr);
  assert.equal(got.length, times.length, `onsets ${got}`);
  got.forEach((t, i) => close(t, times[i], 0.004));
  assert.equal(rms(new Float32Array(10)), 0);
});

test('history undo/redo', () => {
  const h = new History(3);
  h.reset({ v: 0 });
  assert.equal(h.canUndo, false);
  assert.ok(h.commit({ v: 1 }));
  assert.equal(h.commit({ v: 1 }), false); // unchanged
  h.commit({ v: 2 });
  assert.deepEqual(h.undo(), { v: 1 });
  assert.deepEqual(h.redo(), { v: 2 });
  assert.equal(h.redo(), null);
  h.undo();
  h.commit({ v: 9 }); // drops the redo branch
  assert.equal(h.canRedo, false);
  h.commit({ v: 10 });
  h.commit({ v: 11 }); // limit 3 -> oldest dropped
  assert.equal(h.stack.length, 3);
  assert.deepEqual(h.undo(), { v: 10 });
  assert.deepEqual(h.undo(), { v: 9 });
  assert.equal(h.undo(), null);
});

test('demo songs are valid and stable under normalization', () => {
  for (const key in DEMOS) {
    const song = makeDemo(key);
    assert.deepEqual(normalizeSong(JSON.parse(JSON.stringify(song))), song, key);
    assert.ok(song.tracks.length >= 2, key);
    if (key !== 'blank') {
      assert.equal(songEndBar(song), 8, key);
      for (const t of song.tracks) assert.ok(t.clips.length > 0, `${key}/${t.name}`);
    }
  }
});
