import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transcribe, pitchTrack, livePitch, decimate, decimationFor } from '../../js/core/transcribe.js';
import { sing } from '../fixtures/sing.js';

const SR = 44100;
const sd = 0.125; // a 16th at 120 bpm
const fmt = notes => notes.map(n => `${n.step}:${n.len}:${n.pitch}`).join(' ');
const run = (x, o = {}) => fmt(transcribe(x, SR, { stepSec: sd, totalSteps: 64, ...o }).notes);
// [midi, step, len] -> a sung note slightly late and released a bit early, as people do
const voice = (mel, { late = 0.01, d = 0.04, shift = 0, amp } = {}) =>
  mel.map(([midi, s, l]) => ({ midi: midi + shift, start: s * sd + late, dur: l * sd - d, amp }));
const MEL = [[57, 0, 4], [60, 4, 2], [62, 6, 2], [64, 8, 4], [62, 12, 4]];
const MEL_OUT = '0:4:57 4:2:60 6:2:62 8:4:64 12:4:62';

test('decimation keeps the pitch range and works at common rates', () => {
  assert.equal(decimationFor(44100), 4);
  assert.equal(decimationFor(48000), 4);
  assert.equal(decimationFor(16000), 1);
  const x = new Float32Array(4410);
  for (let i = 0; i < x.length; i++) x[i] = Math.sin(2 * Math.PI * 440 * i / SR);
  const y = decimate(x, 4);
  assert.equal(y.length, Math.floor(x.length / 4));
  // still a 440 Hz sine: about 25 samples per period at 11025 Hz
  let crossings = 0;
  for (let i = 101; i < y.length - 100; i++) if (y[i - 1] < 0 && y[i] >= 0) crossings++;
  assert.ok(Math.abs(crossings / ((y.length - 201) / 11025) - 440) < 15);
});

test('pitch track follows a steady tone within a few cents', () => {
  const x = sing([{ midi: 69, start: 0.05, dur: 0.6 }], { vib: 0, scoop: 0, noise: 0 });
  const frames = pitchTrack(x, SR).filter(f => f.midi != null && f.t > 0.15 && f.t < 0.55);
  assert.ok(frames.length > 30);
  for (const f of frames) assert.ok(Math.abs(f.midi - 69) < 0.05, `frame at ${f.t}: ${f.midi}`);
});

test('live pitch reads the latest few hundredths of a second', () => {
  const x = sing([{ midi: 64, start: 0, dur: 0.3 }], { vib: 0, scoop: 0, noise: 0, tail: 0 });
  const lp = livePitch(x.subarray(x.length - 0.08 * SR - 0.05 * SR, x.length - 0.05 * SR), SR);
  assert.ok(lp && Math.abs(lp.midi - 64) < 0.1);
  assert.equal(livePitch(new Float32Array(4000), SR), null);
});

test('a sung melody becomes the right notes on the grid', () => {
  assert.equal(run(sing(voice(MEL))), MEL_OUT);
});

test('legato singing still splits at each pitch change', () => {
  const legato = MEL.map(([midi, s, l]) => ({ midi, start: s * sd, dur: l * sd + 0.001 }));
  assert.equal(run(sing(legato)), MEL_OUT);
});

test('a weak fundamental does not throw the octave', () => {
  assert.equal(run(sing(voice(MEL), { harm: [0.3, 1, 0.7, 0.5, 0.3] })), MEL_OUT);
});

test('quiet singing over hiss', () => {
  assert.equal(run(sing(voice(MEL, { amp: 0.06 }), { noise: 0.01 })), MEL_OUT);
});

test('hiss alone gives no notes', () => {
  const x = new Float32Array(SR * 3);
  let s = 7;
  for (let i = 0; i < x.length; i++) { s = (s * 16807) % 2147483647; x[i] = (s / 2147483647 * 2 - 1) * 0.05; }
  assert.equal(run(x), '');
  assert.equal(run(new Float32Array(SR)), '');
});

test('the same pitch sung twice with only a dip between is two notes', () => {
  const x = sing([{ midi: 64, start: 0, dur: 1.0 }], { vib: 0.15 });
  for (let i = 0; i < x.length; i++) {
    const d = Math.abs(i / SR - 0.5);
    if (d < 0.04) x[i] *= 0.15 + 0.85 * (d / 0.04);
  }
  assert.equal(run(x), '0:4:64 4:4:64');
});

test('a slow swell and wide vibrato stay one note', () => {
  const swell = sing([{ midi: 62, start: 0.01, dur: 1.96 }], { env: (t, dur) => 0.2 + 0.8 * (t / dur) });
  assert.equal(run(swell), '0:16:62');
  const wobbly = sing([{ midi: 62, start: 0.01, dur: 1.96 }], { vib: 0.6, vibHz: 6 });
  assert.equal(run(wobbly), '0:16:62');
  // tremolo: loudness wobbles 5 times a second without dropping out
  const trem = sing([{ midi: 62, start: 0.01, dur: 1.96 }], { env: t => 0.7 + 0.3 * Math.sin(2 * Math.PI * 5 * t) });
  assert.equal(run(trem), '0:16:62');
});

test('a note held from the first moment of the take to the last', () => {
  const x = sing([{ midi: 57, start: 0, dur: 2.5 }], { tail: 0, scoop: 0 }).subarray(0.25 * SR);
  assert.equal(fmt(transcribe(x, SR, { stepSec: sd, totalSteps: 16 }).notes), '0:16:57');
});

test('octave shift, scale snap and late singing', () => {
  assert.equal(run(sing(voice(MEL, { shift: -12 })), { transpose: 12 }), MEL_OUT);
  // 35 cents sharp rounds the wrong way for some notes; snapping to A minor fixes them
  assert.equal(run(sing(voice(MEL, { shift: 0.35 })), { snap: true, root: 9, scale: 'minor' }), MEL_OUT);
  assert.equal(run(sing(voice(MEL, { late: 0.04 }))), MEL_OUT);
});

test('whistling is in range', () => {
  assert.equal(run(sing(voice(MEL, { shift: 24 }), { harm: [1, 0.05] })), '0:4:81 4:2:84 6:2:86 8:4:88 12:4:86');
});

test('notes past the end are dropped and output is monophonic within the pattern', () => {
  const r = transcribe(sing(voice(MEL)), SR, { stepSec: sd, totalSteps: 8 }).notes;
  assert.equal(fmt(r), '0:4:57 4:2:60 6:2:62');
  for (let i = 1; i < r.length; i++) assert.ok(r[i].step >= r[i - 1].step + r[i - 1].len);
  for (const n of r) assert.ok(n.vel > 0.4 && n.vel <= 1);
});

test('a recording from a file is aligned to its first note', () => {
  const lead = 0.73; // silence before the singing starts
  const x = sing(voice(MEL).map(n => ({ ...n, start: n.start + lead })));
  assert.equal(fmt(transcribe(x, SR, { stepSec: sd, totalSteps: 64, align: 'first' }).notes), MEL_OUT);
});

test('48 kHz input works the same', () => {
  const x = sing(voice(MEL), { sr: 48000 });
  assert.equal(fmt(transcribe(x, 48000, { stepSec: sd, totalSteps: 64 }).notes), MEL_OUT);
});

test('fast 16ths at 140 bpm, detached and legato, with repeated notes', () => {
  const step = 60 / 140 / 4;
  const line = [60, 62, 64, 65, 67, 65, 64, 62, 60, 60, 64, 64, 67, 67, 72, 72];
  const want = line.map((p, i) => `${i}:1:${p}`).join(' ');
  const t = x => fmt(transcribe(x, SR, { stepSec: step, totalSteps: 16 }).notes);
  assert.equal(t(sing(line.map((midi, i) => ({ midi, start: i * step + 0.005, dur: step - 0.02 })))), want);
  assert.equal(t(sing(line.map((midi, i) => ({ midi, start: i * step, dur: step + 0.001 })), { scoop: 0.3 })), want);
});
