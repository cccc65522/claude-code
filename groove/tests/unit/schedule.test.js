import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createSong, makeTrack, makePattern, addNote, placeClip, toggleStep } from '../../js/core/song.js';
import { collectEvents, timedEvents, Transport, stepDuration, swingOffset } from '../../js/core/schedule.js';

const close = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ''} expected ${b} ± ${eps}, got ${a}`);

/** A one-bar song: hats on every 16th, a 2-bar synth pattern placed at bar 1. */
function fixture() {
  const song = createSong({ bpm: 120, bars: 4 });
  const drums = makeTrack('drums');
  for (let i = 0; i < 16; i++) toggleStep(drums.patterns[0], 'hatClosed', i);
  toggleStep(drums.patterns[0], 'kick', 0);
  placeClip(drums, 0, drums.patterns[0].id);
  const synth = makeTrack('synth');
  const p = makePattern('synth', 2);
  synth.patterns = [p];
  addNote(p, { step: 0, len: 4, pitch: 60 });
  addNote(p, { step: 20, len: 2, pitch: 67 });
  placeClip(synth, 1, p.id);
  song.tracks.push(drums, synth);
  song.loop = { on: false, start: 0, end: 4 };
  return { song, drums, synth };
}

test('collectEvents honours the half-open window and clip placement', () => {
  const { song } = fixture();
  const all = collectEvents(song, 0, 64);
  assert.equal(all.filter(e => e.row === 'hatClosed').length, 16);
  assert.equal(all.filter(e => e.row === 'kick').length, 1);
  const notes = all.filter(e => e.type === 'note');
  assert.deepEqual(notes.map(e => [e.step, e.pitch, e.len]), [[16, 60, 4], [36, 67, 2]]);
  assert.equal(collectEvents(song, 3, 3).length, 0);
  assert.deepEqual(collectEvents(song, 2.5, 4).map(e => e.step), [3]); // fractional window edges
  assert.deepEqual(collectEvents(song, 15, 17).map(e => e.step), [15, 16]);
});

test('timedEvents applies tempo and swing', () => {
  const { song } = fixture();
  song.swing = 1 / 3;
  const sd = stepDuration(120);
  close(sd, 0.125, 1e-12);
  const hats = timedEvents(song, 0, 16).filter(e => e.row === 'hatClosed');
  close(hats[0].time, 0, 1e-12);
  close(hats[1].time, sd * (1 + 1 / 3), 1e-12);
  close(hats[2].time, sd * 2, 1e-12);
  assert.equal(swingOffset(3, 0.2), 0.2);
  assert.equal(swingOffset(4, 0.2), 0);
  const note = timedEvents(song, 16, 32).find(e => e.type === 'note');
  close(note.time, 0, 1e-12);
  close(note.duration, 0.5, 1e-12);
});

/** Drive a Transport with a fake clock in uneven ticks; returns [{ev, time}]. */
function run(song, { from = 0, seconds, tick = 0.025, jitter = 0, onTick } = {}) {
  let t = 0;
  const out = [];
  let ended = false;
  const tr = new Transport({ getSong: () => song, now: () => t, onEvent: (ev, time) => out.push({ ev, time }), onEnd: () => { ended = true; } });
  tr.start(from, 0);
  let k = 0;
  while (t < seconds && tr.playing) {
    t += tick + (k++ % 3 === 0 ? jitter : 0);
    onTick?.(t, tr);
    tr.tick();
  }
  return { out, ended, tr };
}

test('transport schedules every event exactly once, in order, across loop seams', () => {
  const { song } = fixture();
  song.loop = { on: true, start: 0, end: 1 }; // loop the drum bar
  const { out } = run(song, { seconds: 6.1, jitter: 0.013 });
  const kicks = out.filter(o => o.ev.row === 'kick').map(o => o.time);
  const hats = out.filter(o => o.ev.row === 'hatClosed').map(o => o.time);
  // A bar at 120 BPM lasts 2 s: kicks at 0, 2, 4, 6.
  assert.deepEqual(kicks.map(k => Math.round(k * 1000)), [0, 2000, 4000, 6000]);
  for (let i = 1; i < hats.length; i++) close(hats[i] - hats[i - 1], 0.125, 1e-9, `hat ${i}`);
  assert.ok(out.every(o => o.ev.type !== 'note'), 'notes outside the loop are never played');
});

test('loop starting mid-song: plays in, wraps to loop start', () => {
  const { song } = fixture();
  song.loop = { on: true, start: 1, end: 2 };
  const { out } = run(song, { seconds: 6.5 });
  const notes = out.filter(o => o.ev.type === 'note' && o.ev.pitch === 60).map(o => Math.round(o.time * 1000));
  // bar 0 (kick bar) plays once, then bar 1 repeats every 2 s from t = 2.
  assert.deepEqual(notes, [2000, 4000, 6000]);
  assert.equal(out.filter(o => o.ev.row === 'kick').length, 1);
});

test('unlooped playback stops at the end of the song', () => {
  const { song } = fixture();
  const { out, ended, tr } = run(song, { seconds: 10 });
  assert.ok(ended);
  assert.equal(tr.playing, false);
  // Song ends after bar 3 (synth clip spans bars 1-2): 6 seconds.
  assert.ok(out.every(o => o.time < 6));
  assert.equal(out.filter(o => o.ev.type === 'note').length, 2);
});

test('starting from a later step skips earlier events', () => {
  const { song } = fixture();
  const { out } = run(song, { from: 8, seconds: 0.9 });
  assert.equal(out[0].ev.step, 8);
  close(out[0].time, 0, 1e-12);
});

test('tempo change mid-play re-anchors without gaps or doubles', () => {
  const { song } = fixture();
  song.loop = { on: true, start: 0, end: 1 };
  let changed = false;
  const { out } = run(song, {
    seconds: 4,
    onTick: t => { if (!changed && t > 1.0) { song.bpm = 60; changed = true; } }
  });
  const hats = out.filter(o => o.ev.row === 'hatClosed');
  // Steps stay consecutive (mod 16) — nothing skipped or repeated.
  for (let i = 1; i < hats.length; i++) assert.equal(hats[i].ev.step, (hats[i - 1].ev.step + 1) % 16, `hat ${i}`);
  const gaps = hats.slice(1).map((h, i) => h.time - hats[i].time);
  assert.ok(gaps.some(g => Math.abs(g - 0.125) < 1e-9));
  assert.ok(gaps.some(g => Math.abs(g - 0.25) < 1e-9));
  assert.ok(gaps.every(g => g > 0.124 && g < 0.251), `gaps ${gaps}`);
});

test('position follows the playhead and wraps with the loop', () => {
  const { song } = fixture();
  song.loop = { on: true, start: 0, end: 1 };
  let t = 0;
  const tr = new Transport({ getSong: () => song, now: () => t, onEvent: () => {} });
  tr.start(0, 0);
  t = 1; tr.tick();
  close(tr.position(), 8, 1e-9);
  t = 2.5; tr.tick();
  close(tr.position(), 4, 1e-9);
});

test('swing is applied by song step parity inside the transport', () => {
  const { song } = fixture();
  song.swing = 0.25;
  song.loop = { on: true, start: 0, end: 1 };
  const { out } = run(song, { seconds: 2 });
  const hats = out.filter(o => o.ev.row === 'hatClosed').map(o => o.time);
  close(hats[1] - hats[0], 0.125 * 1.25, 1e-9);
  close(hats[2] - hats[1], 0.125 * 0.75, 1e-9);
});
