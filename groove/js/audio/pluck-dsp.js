// Karplus-Strong plucked string (with the Jaffe-Smith extensions): a noise burst circulates
// in a delay line one period long; an averaging lowpass in the loop makes high harmonics die
// faster than low ones, which is what makes it sound like a string. A first-order allpass
// supplies the fractional part of the period so every pitch is in tune.
//
// No imports and no Web Audio types: this runs inside the AudioWorklet, on the main thread as
// a fallback (rendered to a buffer), and in Node for the unit tests.

/** Small deterministic PRNG so renders are reproducible. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seconds for the string to fall 60 dB, from the 0..1 "decay" knob. */
export function decaySeconds(decay) {
  return 0.4 * 20 ** decay;
}

export class KarplusString {
  /**
   * @param {number} sampleRate
   * @param {{freq:number, decay?:number, brightness?:number, body?:number, seed?:number, amp?:number}} o
   */
  constructor(sampleRate, { freq, decay = 0.5, brightness = 0.5, body = 0.3, seed = 1, amp = 0.8 }) {
    this.sr = sampleRate;
    this.freq = freq;
    const period = sampleRate / freq;
    // Loop delay = L (buffer) + 0.5 (averaging filter) + d (allpass), d kept in [0.1, 1.1).
    const L = Math.max(2, Math.floor(period - 0.6));
    const d = period - 0.5 - L;
    this.C = (1 - d) / (1 + d);
    this.buf = new Float32Array(L);
    this.idx = 0;
    this.prev = 0;
    this.apX = 0;
    this.apY = 0;
    this.gain = 0.001 ** (1 / (freq * decaySeconds(decay)));
    this.releaseGain = 0.001 ** (1 / (freq * 0.12));
    this.released = false;
    this.done = false;
    this.quiet = 0;
    this.excite(brightness, body, seed, amp);
  }

  excite(brightness, body, seed, amp) {
    const rnd = mulberry32(seed);
    const L = this.buf.length;
    const raw = new Float32Array(L);
    const a = 0.08 + 0.92 * brightness * brightness; // one-pole lowpass on the burst
    let y = 0;
    // Run the filter over the burst twice so it starts in steady state (no click at the seam).
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < L; i++) { y += a * (rnd() * 2 - 1 - y); raw[i] = y; }
    }
    // Plucking at a fraction of the string length removes the harmonics with a node there.
    const pick = Math.max(1, Math.round((0.08 + 0.42 * body) * L));
    let mean = 0;
    for (let i = 0; i < L; i++) { this.buf[i] = raw[i] - raw[(i - pick + L) % L]; mean += this.buf[i]; }
    mean /= L;
    let pk = 1e-9;
    for (let i = 0; i < L; i++) { this.buf[i] -= mean; pk = Math.max(pk, Math.abs(this.buf[i])); }
    const k = amp / pk;
    for (let i = 0; i < L; i++) this.buf[i] *= k;
  }

  release() {
    this.released = true;
  }

  /** Fill out[from..to) and return whether the string is still sounding. */
  process(out, from = 0, to = out.length) {
    const buf = this.buf, L = buf.length, C = this.C;
    const g = this.released ? this.releaseGain : this.gain;
    let { idx, prev, apX, apY } = this;
    let peak = 0;
    for (let i = from; i < to; i++) {
      const x = buf[idx];
      const avg = 0.5 * (x + prev);
      prev = x;
      const ap = C * avg + apX - C * apY;
      apX = avg;
      apY = ap;
      buf[idx] = g * ap;
      idx = idx + 1 === L ? 0 : idx + 1;
      out[i] = x;
      const ax = x < 0 ? -x : x;
      if (ax > peak) peak = ax;
    }
    Object.assign(this, { idx, prev, apX, apY });
    if (peak < 2e-4) { this.quiet += to - from; if (this.quiet > L) this.done = true; } else this.quiet = 0;
    return !this.done;
  }
}

/** Render a whole note to a Float32Array (fallback path and tests). */
export function renderPluck(sampleRate, o, seconds, releaseAt = Infinity) {
  const s = new KarplusString(sampleRate, o);
  const n = Math.ceil(seconds * sampleRate);
  const out = new Float32Array(n);
  const rel = Math.min(n, Math.max(0, Math.round(releaseAt * sampleRate)));
  s.process(out, 0, rel);
  if (rel < n) { s.release(); s.process(out, rel, n); }
  return out;
}
