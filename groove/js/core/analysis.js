// Signal analysis used by the visualizer, the tuner readout and the audio tests:
// FFT, dominant frequency, onset detection, levels.

/** In-place iterative radix-2 FFT. re/im length must be a power of two. */
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}

/** Magnitude spectrum (Hann-windowed) of the first `size` samples starting at `offset`. */
export function spectrum(samples, size = 8192, offset = 0) {
  const re = new Float64Array(size), im = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
    re[i] = (samples[offset + i] || 0) * w;
  }
  fft(re, im);
  const mag = new Float64Array(size / 2);
  for (let i = 0; i < size / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
  return mag;
}

/** Strongest frequency between minHz and maxHz, refined by parabolic interpolation. */
export function peakFrequency(samples, sampleRate, { size = 16384, offset = 0, minHz = 30, maxHz = 8000 } = {}) {
  while (size > samples.length - offset && size > 256) size >>= 1;
  const mag = spectrum(samples, size, offset);
  const lo = Math.max(1, Math.floor((minHz * size) / sampleRate));
  const hi = Math.min(mag.length - 2, Math.ceil((maxHz * size) / sampleRate));
  let best = lo;
  for (let i = lo; i <= hi; i++) if (mag[i] > mag[best]) best = i;
  const a = Math.log(mag[best - 1] + 1e-12), b = Math.log(mag[best] + 1e-12), c = Math.log(mag[best + 1] + 1e-12);
  const d = a - 2 * b + c;
  const shift = d !== 0 ? (0.5 * (a - c)) / d : 0;
  return ((best + shift) * sampleRate) / size;
}

/**
 * Fundamental frequency by the YIN method (cumulative mean normalized difference), which,
 * unlike the spectral peak, isn't fooled when an upper harmonic is the loudest partial.
 * Returns 0 when nothing periodic is found.
 */
export function detectPitch(samples, sampleRate, { offset = 0, size = 4096, minHz = 40, maxHz = 2000, threshold = 0.12 } = {}) {
  const maxLag = Math.min(Math.floor(sampleRate / minHz), Math.floor(size / 2));
  const minLag = Math.max(2, Math.floor(sampleRate / maxHz));
  const w = size - maxLag;
  const d = new Float64Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = 0; i < w; i++) {
      const diff = (samples[offset + i] || 0) - (samples[offset + i + lag] || 0);
      s += diff * diff;
    }
    d[lag] = s;
  }
  // Cumulative mean normalization.
  const cmnd = new Float64Array(maxLag + 1);
  cmnd[0] = 1;
  let run = 0;
  for (let lag = 1; lag <= maxLag; lag++) {
    run += d[lag];
    cmnd[lag] = run > 0 ? (d[lag] * lag) / run : 1;
  }
  let lag = -1;
  for (let t = minLag; t <= maxLag; t++) {
    if (cmnd[t] < threshold) {
      while (t + 1 <= maxLag && cmnd[t + 1] < cmnd[t]) t++;
      lag = t;
      break;
    }
  }
  if (lag < 0) {
    let best = minLag;
    for (let t = minLag; t <= maxLag; t++) if (cmnd[t] < cmnd[best]) best = t;
    if (cmnd[best] > 0.4) return 0;
    lag = best;
  }
  const a = cmnd[lag - 1] ?? cmnd[lag], b = cmnd[lag], c = cmnd[lag + 1] ?? cmnd[lag];
  const den = a - 2 * b + c;
  const shift = den !== 0 ? (0.5 * (a - c)) / den : 0;
  return sampleRate / (lag + shift);
}

export function rms(samples, from = 0, to = samples.length) {
  let s = 0;
  for (let i = from; i < to; i++) s += samples[i] * samples[i];
  return Math.sqrt(s / Math.max(1, to - from));
}

export function peak(samples) {
  let p = 0;
  for (let i = 0; i < samples.length; i++) p = Math.max(p, Math.abs(samples[i]));
  return p;
}

/**
 * Onset times (seconds): frames where short-term energy jumps well above the recent
 * average. Good for percussive material; `minGap` suppresses double triggers.
 */
export function detectOnsets(samples, sampleRate, { hop = 128, ratio = 4, floor = 1e-4, minGap = 0.05, history = 12 } = {}) {
  const frames = Math.floor(samples.length / hop);
  const e = new Float64Array(frames);
  for (let f = 0; f < frames; f++) {
    let s = 0;
    for (let i = f * hop, end = i + hop; i < end; i++) s += samples[i] * samples[i];
    e[f] = s / hop;
  }
  const out = [];
  let last = -Infinity;
  for (let f = 1; f < frames; f++) {
    let avg = 0, n = 0;
    for (let k = Math.max(0, f - history); k < f; k++) { avg += e[k]; n++; }
    avg /= n;
    const t = (f * hop) / sampleRate;
    if (e[f] > floor && e[f] > ratio * avg + floor && t - last >= minGap) {
      // Refine to the first sample in the frame that rises above a fraction of the frame peak.
      let pk = 0;
      for (let i = f * hop; i < (f + 1) * hop; i++) pk = Math.max(pk, Math.abs(samples[i]));
      let at = f * hop;
      for (let i = (f - 1) * hop; i < (f + 1) * hop; i++) if (Math.abs(samples[i]) > pk * 0.3) { at = i; break; }
      out.push(at / sampleRate);
      last = t;
    }
  }
  return out;
}

/** Mix a list of channels down to mono. */
export function mono(channels) {
  if (channels.length === 1) return channels[0];
  const out = new Float32Array(channels[0].length);
  for (const ch of channels) for (let i = 0; i < out.length; i++) out[i] += ch[i] / channels.length;
  return out;
}
