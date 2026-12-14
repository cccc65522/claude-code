// Melodies as text for tests: "C4:4 D4:4 | E4:8" -> [{step, len, pitch}], lengths in 16ths, 'r' = rest.
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function mel(text, start = 0) {
  let step = start;
  const out = [];
  for (const tok of text.trim().split(/\s+/)) {
    if (tok === '|') continue;
    const [n, l] = tok.split(':');
    const len = Number(l);
    if (n !== 'r') {
      const m = /^([A-G])(#|b)?(-?\d)$/.exec(n);
      if (!m) throw new Error(`bad note ${tok}`);
      out.push({ step, len, pitch: 12 * (Number(m[3]) + 1) + PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) });
    }
    step += len;
  }
  return out;
}

export const TWINKLE = mel(`C4:4 C4:4 G4:4 G4:4 | A4:4 A4:4 G4:8 | F4:4 F4:4 E4:4 E4:4 | D4:4 D4:4 C4:8 |
  G4:4 G4:4 F4:4 F4:4 | E4:4 E4:4 D4:8 | G4:4 G4:4 F4:4 F4:4 | E4:4 E4:4 D4:8 |
  C4:4 C4:4 G4:4 G4:4 | A4:4 A4:4 G4:8 | F4:4 F4:4 E4:4 E4:4 | D4:4 D4:4 C4:8`);
