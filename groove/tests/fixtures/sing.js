// A crude synthetic singer for tests: harmonic tone with vibrato, a scoop into each note, a short
// attack/release and background hiss. Deterministic (seeded noise).

import { mulberry32 } from '../../js/audio/pluck-dsp.js';

/**
 * @param {{midi: number, start: number, dur: number, amp?: number}[]} notes  times in seconds
 * @returns {Float32Array}
 */
export function sing(notes, { sr = 44100, harm = [1, 0.6, 0.4, 0.25, 0.15], vib = 0.25, vibHz = 5.5, noise = 0.01, scoop = 1, seed = 3, tail = 0.3, env: shape } = {}) {
  const end = Math.max(...notes.map(n => n.start + n.dur)) + tail;
  const x = new Float32Array(Math.ceil(end * sr));
  const rnd = mulberry32(seed);
  for (let i = 0; i < x.length; i++) x[i] = (rnd() * 2 - 1) * noise;
  for (const n of notes) {
    let ph = 0;
    const i0 = Math.round(n.start * sr), i1 = Math.round((n.start + n.dur) * sr);
    for (let i = i0; i < i1; i++) {
      const t = (i - i0) / sr;
      const glide = t < 0.05 ? -scoop * (1 - t / 0.05) : 0;
      const m = n.midi + glide + vib * Math.sin(2 * Math.PI * vibHz * t);
      ph += 2 * Math.PI * 440 * 2 ** ((m - 69) / 12) / sr;
      let env = Math.min(1, t / 0.03, (n.start + n.dur - i / sr) / 0.04) * (n.amp ?? 0.4);
      if (shape) env *= shape(t, n.dur);
      let s = 0;
      harm.forEach((a, h) => { s += a * Math.sin((h + 1) * ph); });
      x[i] += s * env;
    }
  }
  return x;
}
