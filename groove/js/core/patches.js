// Instrument patches. A synth track's `instrument` is one of these objects.
//
// type 'synth' — two oscillators (osc2 can frequency-modulate osc1 for bell/e-piano tones),
//   noise, a resonant filter with its own envelope, an amp envelope and an LFO.
// type 'pluck' — a Karplus-Strong plucked string, computed sample by sample in an AudioWorklet.

export const WAVES = ['sine', 'triangle', 'sawtooth', 'square'];
export const WAVE_NAMES = { sine: '正弦', triangle: '三角', sawtooth: '锯齿', square: '方波' };
export const FILTER_TYPES = { lowpass: '低通', highpass: '高通', bandpass: '带通' };
export const LFO_TARGETS = { pitch: '音高（颤音）', filter: '滤波（哇音）', amp: '音量（震音）' };

const synth = over => deepMerge({
  type: 'synth',
  osc1: { wave: 'sawtooth', octave: 0, detune: 0, level: 0.6 },
  osc2: { wave: 'square', octave: 0, detune: 7, level: 0.3 },
  fm: { amount: 0, decay: 0.5 },
  noise: 0,
  filter: { type: 'lowpass', cutoff: 2400, q: 1, envAmount: 1200 },
  ampEnv: { a: 0.005, d: 0.25, s: 0.6, r: 0.25 },
  filterEnv: { a: 0.005, d: 0.3, s: 0.3, r: 0.3 },
  lfo: { wave: 'sine', rate: 5, depth: 0, target: 'pitch' },
  gain: 0.7
}, over);

const pluck = over => ({ type: 'pluck', decay: 0.5, brightness: 0.5, body: 0.3, gain: 0.8, ...over });

export const PRESETS = {
  bass: { name: '贝斯', patch: synth({
    osc1: { wave: 'sawtooth', octave: -1, level: 0.55 }, osc2: { wave: 'square', octave: -1, detune: -6, level: 0.35 },
    filter: { cutoff: 380, q: 5, envAmount: 1600 }, ampEnv: { a: 0.003, d: 0.25, s: 0.7, r: 0.08 },
    filterEnv: { a: 0.002, d: 0.18, s: 0.15, r: 0.1 }, gain: 0.55 }) },
  pad: { name: '和弦垫', patch: synth({
    osc1: { wave: 'sawtooth', detune: -9, level: 0.4 }, osc2: { wave: 'sawtooth', detune: 9, level: 0.4 },
    filter: { cutoff: 1400, q: 1.5, envAmount: 600 }, ampEnv: { a: 0.6, d: 0.8, s: 0.8, r: 1.4 },
    filterEnv: { a: 0.8, d: 1.2, s: 0.5, r: 1.2 }, lfo: { wave: 'sine', rate: 0.3, depth: 0.35, target: 'filter' }, gain: 0.45 }) },
  lead: { name: '主音', patch: synth({
    osc1: { wave: 'square', level: 0.45 }, osc2: { wave: 'sawtooth', octave: 1, detune: 4, level: 0.2 },
    filter: { cutoff: 2600, q: 3, envAmount: 1800 }, ampEnv: { a: 0.01, d: 0.2, s: 0.75, r: 0.2 },
    lfo: { wave: 'sine', rate: 5.5, depth: 0.25, target: 'pitch' }, gain: 0.5 }) },
  epiano: { name: '电钢', patch: synth({
    osc1: { wave: 'sine', level: 0.7 }, osc2: { wave: 'sine', octave: 1, detune: 0, level: 0.0 },
    fm: { amount: 1.6, decay: 0.35 }, filter: { cutoff: 5200, q: 0.5, envAmount: 0 },
    ampEnv: { a: 0.002, d: 1.4, s: 0.25, r: 0.45 }, lfo: { wave: 'sine', rate: 4.5, depth: 0.15, target: 'amp' }, gain: 0.6 }) },
  bell: { name: '钟琴', patch: synth({
    osc1: { wave: 'sine', octave: 1, level: 0.6 }, osc2: { wave: 'sine', octave: 2, detune: 386, level: 0 },
    fm: { amount: 3.2, decay: 1.2 }, filter: { cutoff: 9000, q: 0.5, envAmount: 0 },
    ampEnv: { a: 0.001, d: 2.2, s: 0, r: 1.5 }, gain: 0.45 }) },
  strings: { name: '弦乐', patch: synth({
    osc1: { wave: 'sawtooth', detune: -6, level: 0.4 }, osc2: { wave: 'sawtooth', octave: 0, detune: 6, level: 0.4 },
    filter: { cutoff: 3000, q: 0.7, envAmount: 400 }, ampEnv: { a: 0.25, d: 0.4, s: 0.85, r: 0.6 },
    lfo: { wave: 'sine', rate: 5, depth: 0.12, target: 'pitch' }, gain: 0.4 }) },
  chip: { name: '芯片方波', patch: synth({
    osc1: { wave: 'square', level: 0.5 }, osc2: { wave: 'square', octave: 1, detune: 0, level: 0 },
    filter: { cutoff: 18000, q: 0.1, envAmount: 0 }, ampEnv: { a: 0.001, d: 0.1, s: 0.55, r: 0.05 }, gain: 0.5 }) },
  pluck: { name: '拨弦', patch: pluck({ decay: 0.45, brightness: 0.55, body: 0.35 }) },
  guzheng: { name: '古筝', patch: pluck({ decay: 0.8, brightness: 0.8, body: 0.15, gain: 0.85 }) }
};

export function presetPatch(key) {
  return JSON.parse(JSON.stringify((PRESETS[key] || PRESETS.lead).patch));
}

/** Which preset a patch was made from, if it still matches one exactly. */
export function presetKeyOf(patch) {
  const s = JSON.stringify(patch);
  for (const k in PRESETS) if (JSON.stringify(PRESETS[k].patch) === s) return k;
  return null;
}

function deepMerge(base, over) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const k in over || {}) {
    const v = over[k];
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' ? deepMerge(base[k], v) : v;
  }
  return out;
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, def, lo, hi) => (Number.isFinite(Number(v)) ? clamp(Number(v), lo, hi) : def);
const pick = (v, options, def) => (options.includes(v) ? v : def);

/** Repair a patch from storage/import: unknown fields dropped, numbers clamped. */
export function normalizePatch(raw) {
  if (!raw || typeof raw !== 'object') return presetPatch('lead');
  if (typeof raw.preset === 'string' && PRESETS[raw.preset]) return presetPatch(raw.preset); // share links name presets
  if (raw.type === 'pluck') {
    return {
      type: 'pluck',
      decay: num(raw.decay, 0.5, 0, 1),
      brightness: num(raw.brightness, 0.5, 0, 1),
      body: num(raw.body, 0.3, 0, 1),
      gain: num(raw.gain, 0.8, 0, 1.5)
    };
  }
  const d = presetPatch('lead');
  const osc = (o, def) => ({
    wave: pick(o?.wave, WAVES, def.wave),
    octave: num(o?.octave, def.octave, -2, 2) | 0,
    detune: num(o?.detune, def.detune, -1200, 1200),
    level: num(o?.level, def.level, 0, 1)
  });
  const env = (e, def) => ({ a: num(e?.a, def.a, 0.001, 4), d: num(e?.d, def.d, 0.01, 6), s: num(e?.s, def.s, 0, 1), r: num(e?.r, def.r, 0.01, 6) });
  return {
    type: 'synth',
    osc1: osc(raw.osc1, d.osc1),
    osc2: osc(raw.osc2, d.osc2),
    fm: { amount: num(raw.fm?.amount, 0, 0, 8), decay: num(raw.fm?.decay, 0.5, 0.01, 4) },
    noise: num(raw.noise, 0, 0, 1),
    filter: {
      type: pick(raw.filter?.type, Object.keys(FILTER_TYPES), 'lowpass'),
      cutoff: num(raw.filter?.cutoff, d.filter.cutoff, 40, 18000),
      q: num(raw.filter?.q, d.filter.q, 0.1, 20),
      envAmount: num(raw.filter?.envAmount, 0, -8000, 8000)
    },
    ampEnv: env(raw.ampEnv, d.ampEnv),
    filterEnv: env(raw.filterEnv, d.filterEnv),
    lfo: {
      wave: pick(raw.lfo?.wave, WAVES, 'sine'),
      rate: num(raw.lfo?.rate, 5, 0.05, 20),
      depth: num(raw.lfo?.depth, 0, 0, 1),
      target: pick(raw.lfo?.target, Object.keys(LFO_TARGETS), 'pitch')
    },
    gain: num(raw.gain, 0.6, 0, 1.5)
  };
}
