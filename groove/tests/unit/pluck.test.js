import { test } from 'node:test';
import assert from 'node:assert/strict';

import { KarplusString, renderPluck, decaySeconds, mulberry32 } from '../../js/audio/pluck-dsp.js';
import { peakFrequency, rms } from '../../js/core/analysis.js';
import { midiToFreq, freqToMidi } from '../../js/core/theory.js';

const SR = 44100;

test('plucked strings are in tune across the range (within 5 cents)', () => {
  for (const midi of [40, 45, 57, 64, 69, 76, 81, 88, 93]) {
    const f = midiToFreq(midi);
    const x = renderPluck(SR, { freq: f, decay: 0.7, brightness: 0.5 }, 1);
    const got = peakFrequency(x, SR, { size: 32768, minHz: f * 0.7, maxHz: f * 1.4 });
    const cents = (freqToMidi(got) - midi) * 100;
    assert.ok(Math.abs(cents) < 5, `midi ${midi}: ${got.toFixed(2)} Hz is ${cents.toFixed(1)} cents off`);
  }
});

test('decay knob controls ring time; release damps quickly', () => {
  const f = 220;
  const short = renderPluck(SR, { freq: f, decay: 0 }, 2);
  const long = renderPluck(SR, { freq: f, decay: 1 }, 2);
  const at = (x, t) => rms(x, Math.round(t * SR), Math.round((t + 0.05) * SR));
  const start = at(long, 0.02);
  assert.ok(at(short, 1) < start * 0.01, 'short string has died after 1 s');
  assert.ok(at(long, 1) > start * 0.15, 'long string still rings after 1 s');
  assert.ok(decaySeconds(0) < 0.5 && decaySeconds(1) > 7);
  const released = renderPluck(SR, { freq: f, decay: 1 }, 2, 0.3);
  assert.ok(at(released, 0.7) < at(long, 0.7) * 0.01, 'released note is muted');
});

test('brightness changes the spectrum; output is bounded and deterministic', () => {
  const centroid = x => {
    // energy-weighted mean of |first difference| vs signal — a cheap brightness proxy
    let d = 0, s = 0;
    for (let i = 1; i < 4096; i++) { d += (x[i] - x[i - 1]) ** 2; s += x[i] ** 2; }
    return d / s;
  };
  const dark = renderPluck(SR, { freq: 196, brightness: 0.1, seed: 7 }, 0.2);
  const bright = renderPluck(SR, { freq: 196, brightness: 1, seed: 7 }, 0.2);
  assert.ok(centroid(bright) > centroid(dark) * 3);
  for (const x of [dark, bright]) assert.ok(x.every(v => Math.abs(v) <= 1));
  assert.deepEqual(renderPluck(SR, { freq: 330, seed: 3 }, 0.05), renderPluck(SR, { freq: 330, seed: 3 }, 0.05));
  const r = mulberry32(1);
  const vals = Array.from({ length: 1000 }, r);
  assert.ok(vals.every(v => v >= 0 && v < 1));
});

test('a string reports done once it falls silent', () => {
  const s = new KarplusString(SR, { freq: 880, decay: 0 });
  const block = new Float32Array(128);
  let blocks = 0;
  while (s.process(block) && blocks < 10000) blocks++;
  assert.ok(s.done);
  assert.ok(blocks * 128 / SR < 2, `took ${blocks * 128 / SR}s`);
});
