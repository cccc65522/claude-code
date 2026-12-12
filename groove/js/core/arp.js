// Arpeggiator: turns the notes held in a pattern into a stream of single notes.
//
// It works on the pattern, before scheduling, so what you hear while playing, the exported
// WAV and the exported MIDI all agree. The notes held at any moment form the chord; while
// anything is held, a note is played every `rate`. A new chord after a gap restarts the
// pattern right where the chord starts (so a chord on any step sounds immediately); a chord
// change without a gap keeps the running order going, like a hardware arpeggiator.

export const ARP_MODES = { up: '上行', down: '下行', updown: '上下往返', played: '按弹奏顺序', random: '随机' };

/** Rates in 16th steps: 1/32, 1/16 triplet, 1/16, 1/8 triplet, 1/8, 1/4. */
export const ARP_RATES = {
  '32': { name: '1/32', steps: 0.5 },
  '16t': { name: '1/16 三连', steps: 2 / 3 },
  '16': { name: '1/16', steps: 1 },
  '8t': { name: '1/8 三连', steps: 4 / 3 },
  '8': { name: '1/8', steps: 2 },
  '4': { name: '1/4', steps: 4 }
};

export const ARP_MAX_PITCH = 108;
const EPS = 1e-6;

export function defaultArp() {
  return { on: false, mode: 'up', rate: '16', octaves: 1, gate: 0.8 };
}

export function normalizeArp(raw) {
  const d = defaultArp();
  if (!raw || typeof raw !== 'object') return d;
  const oct = Math.round(Number(raw.octaves));
  const gate = Number(raw.gate);
  return {
    on: raw.on === true,
    mode: ARP_MODES[raw.mode] ? raw.mode : d.mode,
    rate: ARP_RATES[raw.rate] ? String(raw.rate) : d.rate,
    octaves: oct >= 1 && oct <= 3 ? oct : d.octaves,
    gate: Number.isFinite(gate) ? Math.min(1, Math.max(0.1, gate)) : d.gate
  };
}

/** Spans where at least one note is held; touching notes join into one span. */
function heldSpans(notes) {
  const sorted = [...notes].sort((a, b) => a.step - b.step);
  const spans = [];
  for (const n of sorted) {
    const last = spans[spans.length - 1];
    if (last && n.step <= last.end + EPS) last.end = Math.max(last.end, n.step + n.len);
    else spans.push({ start: n.step, end: n.step + n.len });
  }
  return spans;
}

/** The note order for a chord. */
export function arpSequence(held, mode, octaves = 1) {
  const base = mode === 'played'
    ? [...held].sort((a, b) => a.step - b.step || a.pitch - b.pitch)
    : [...held].sort((a, b) => a.pitch - b.pitch);
  const seen = new Set();
  const tones = base.filter(n => !seen.has(n.pitch) && seen.add(n.pitch));
  const up = [];
  for (let o = 0; o < octaves; o++) for (const n of tones) if (n.pitch + 12 * o <= ARP_MAX_PITCH) up.push({ pitch: n.pitch + 12 * o, vel: n.vel });
  if (mode === 'down') return up.reverse();
  if (mode === 'updown') return up.length > 2 ? up.concat(up.slice(1, -1).reverse()) : up;
  return up;
}

/** Small deterministic hash, so 'random' plays the same notes every time through. */
function hash(a, b) {
  let h = Math.imul(a + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return h >>> 0;
}

/**
 * Arpeggiate a pattern's notes.
 * @param {Array<{step,len,pitch,vel}>} notes
 * @param {number} total pattern length in steps
 * @param {object} arp   normalized settings
 * @returns {Array<{step,len,pitch,vel}>} steps may be fractional (1/32 and triplet rates)
 */
export function arpeggiate(notes, total, arp) {
  const rate = (ARP_RATES[arp.rate] || ARP_RATES['16']).steps;
  const out = [];
  for (const span of heldSpans(notes)) {
    let idx = 0;
    for (let k = 0; ; k++) {
      const t = span.start + k * rate;
      if (t >= span.end - EPS || t >= total - EPS) break;
      const held = notes.filter(n => n.step <= t + EPS && t + EPS < n.step + n.len);
      if (!held.length) continue;
      const seq = arpSequence(held, arp.mode, arp.octaves);
      if (!seq.length) continue;
      const pick = arp.mode === 'random' ? seq[hash(Math.round(span.start * 6), k) % seq.length] : seq[idx % seq.length];
      idx++;
      out.push({ step: t, len: Math.min(rate * arp.gate, total - t), pitch: pick.pitch, vel: pick.vel });
    }
  }
  return out;
}
