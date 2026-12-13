import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Transport, stepDuration } from '../../js/core/schedule.js';
import { createSong, makeTrack, normalizeSong, defaultFx, normalizeFx, placeClip, addNote } from '../../js/core/song.js';
import { packSong, unpackSong, encodeShare, decodeShare } from '../../js/core/share.js';
import { driveCurve } from '../../js/audio/engine.js';

/** Run a transport on a fake clock and collect metronome beats. */
function beats(song, { from = 0, seconds, tick = 0.025, jitter = 0, onTick } = {}) {
  let t = 0, k = 0;
  const out = [];
  const tr = new Transport({ getSong: () => song, now: () => t, onEvent: () => {}, onBeat: (step, time) => out.push({ step, time }) });
  tr.start(from, 0);
  while (t < seconds && tr.playing) {
    t += tick + (k++ % 3 === 0 ? jitter : 0);
    onTick?.(t, song);
    tr.tick();
  }
  return out;
}

test('metronome: one click per quarter note, accents on bar starts, exactly once across loop seams', () => {
  const song = createSong({ bpm: 120, bars: 4 });
  song.loop = { on: true, start: 1, end: 2 }; // loop bar 2 only
  const out = beats(song, { from: 16, seconds: 6.05, jitter: 0.013 });
  // 120 bpm: a beat every 0.5 s; looping one bar gives steps 16, 20, 24, 28, 16, ...
  assert.equal(out.length, 13);
  out.forEach((b, i) => {
    assert.ok(Math.abs(b.time - i * 0.5) < 1e-9, `beat ${i} at ${b.time}`);
    assert.equal(b.step, 16 + (i % 4) * 4);
  });
  assert.equal(out.filter(b => b.step % 16 === 0).length, 4);
});

test('metronome: starting off the beat waits for the next one; stops with an unlooped song', () => {
  const song = createSong({ bpm: 100, bars: 1 });
  song.loop = { on: false, start: 0, end: 1 };
  const t = makeTrack('synth');
  addNote(t.patterns[0], { step: 0, len: 1, pitch: 60 });
  placeClip(t, 0, t.patterns[0].id);
  song.tracks.push(t);
  const sd = stepDuration(100);
  const out = beats(song, { from: 2, seconds: 5 });
  assert.deepEqual(out.map(b => b.step), [4, 8, 12]);
  out.forEach((b, i) => assert.ok(Math.abs(b.time - (2 + 4 * i) * sd) < 1e-9));
});

test('metronome follows a tempo change mid-play', () => {
  const song = createSong({ bpm: 120, bars: 4 });
  song.loop = { on: true, start: 0, end: 4 };
  const out = beats(song, { seconds: 6, onTick: (t, s) => { if (t > 1.6) s.bpm = 60; } });
  const gaps = out.slice(1).map((b, i) => +(b.time - out[i].time).toFixed(6));
  assert.ok(gaps.slice(0, 3).every(g => g === 0.5), gaps.join());
  assert.ok(gaps.slice(-2).every(g => g === 1), gaps.join());
  // Still every beat in order, none doubled or skipped.
  out.forEach((b, i) => assert.equal(b.step, 4 * i));
});

test('track effects: defaults, clamping, old songs get flat effects', () => {
  assert.deepEqual(makeTrack('synth').fx, { drive: 0, low: 0, mid: 0, high: 0 });
  assert.deepEqual(makeTrack('drums').fx, defaultFx());
  assert.deepEqual(normalizeFx({ drive: 3, low: -40, mid: 'x', high: 7.5 }), { drive: 1, low: -15, mid: 0, high: 7.5 });
  assert.deepEqual(normalizeFx(null), defaultFx());
  const old = createSong();
  old.tracks.push(makeTrack('synth'));
  delete old.tracks[0].fx;
  assert.deepEqual(normalizeSong(JSON.parse(JSON.stringify(old))).tracks[0].fx, defaultFx());
});

test('share links carry effects, and leave them out when flat', async () => {
  const song = createSong();
  const a = makeTrack('synth'), b = makeTrack('drums');
  a.fx = { drive: 0.42, low: -6, mid: 2.5, high: 9 };
  song.tracks.push(a, b);
  const packed = packSong(song);
  assert.deepEqual(packed.r[0].f, [0.42, -6, 2.5, 9]);
  assert.equal(packed.r[1].f, undefined);
  const back = unpackSong(JSON.parse(JSON.stringify(packed)));
  assert.deepEqual(back.tracks[0].fx, a.fx);
  assert.deepEqual(back.tracks[1].fx, defaultFx());
  const viaLink = await decodeShare(await encodeShare(song));
  assert.deepEqual(viaLink.tracks[0].fx, a.fx);
});

test('drive curve: a little drive keeps the level, more drive squashes peaks', () => {
  const at = (c, x) => c[Math.round(((x + 1) / 2) * (c.length - 1))];
  const soft = driveCurve(0.02), hot = driveCurve(1);
  // No jump in loudness when the knob leaves zero (zero itself bypasses the shaper).
  for (const x of [0.05, 0.1, 0.3]) assert.ok(Math.abs(at(soft, x) / x - 1) < 0.06, `soft gain at ${x}`);
  for (const c of [soft, hot]) {
    for (let i = 1; i < c.length; i++) assert.ok(c[i] >= c[i - 1], 'monotonic');
    assert.ok(Math.abs(c[0] + c[c.length - 1]) < 1e-6, 'odd symmetry');
    assert.ok(Math.max(...c) <= 1);
  }
  // Hot: unity at the reference level, quiet parts boosted, loud ones flattened.
  assert.ok(Math.abs(at(hot, 0.3) - 0.3) < 0.01);
  assert.ok(at(hot, 0.05) / 0.05 > 4);
  assert.ok(at(hot, 1) - at(hot, 0.3) < 0.01);
});
