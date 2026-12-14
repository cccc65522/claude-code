// Magnets. A bar magnet (a body tagged 'magnet') has two poles near its ends: north (+) at the end its local x
// axis points to, south (−) at the other. Poles push and pull each other like charges (like poles repel,
// opposite poles attract, strength falling off with the square of the distance), and both kinds of pole pull
// on metal, which becomes magnetised near a pole. Every force acts at a pole or at the nearest point of the
// metal, so magnets also turn: a compass needle swings round to line up with the field, two magnets twist
// until opposite poles meet.
//
// Forces fade out smoothly to zero at MAGNET.range, so far-away bodies cost nothing. Only arithmetic and
// Math.sqrt are used, over bodies in a fixed order, so magnetism is deterministic like the rest of the engine.

import { DYNAMIC } from './world.js';

export const MAGNET = {
  k: 15, // pole–pole strength (N·m² for poles of strength 1)
  induced: 6, // pole–metal strength
  eps: 0.12, // m: softening, so forces stay finite when poles touch
  range: 5, // m: no force beyond this
  pole: 0.38, // poles sit this fraction of the magnet's length from its centre
  maxMetal: 4, // kg: more metal than this doesn't pull harder (a fridge door is not a magnet's equal)
  wake: 0.15, // a sleeping body wakes when pulled with more than this fraction of its weight
  restless: 0.2 // rad/s²: a body the magnets still turn faster than this doesn't fall asleep (a compass settles)
};

export const isMagnet = b => b.tag === 'magnet' && b.mag > 0;
// metal that magnets pull: plain metal (not the magnets themselves, not lasers)
export const isIron = b => b.mat === 'metal' && b.tag !== 'magnet' && b.tag !== 'laser';

// World positions and strengths of a magnet's poles: [xN, yN, xS, yS].
export function polesOf(b, out = [0, 0, 0, 0]) {
  const L = (b.shapeSpec.w || 1) * MAGNET.pole;
  out[0] = b.x + b.c * L; out[1] = b.y + b.s * L;
  out[2] = b.x - b.c * L; out[3] = b.y - b.s * L;
  return out;
}

// Smooth fade to zero at the range: (1 − r²/R²)².
function fade(r2) {
  const R2 = MAGNET.range * MAGNET.range;
  if (r2 >= R2) return 0;
  const t = 1 - r2 / R2;
  return t * t;
}

// The point of a body nearest to (x, y) and its distance (0 when inside). Fills out {x, y, d}.
export function nearestPoint(b, x, y, out) {
  let best = Infinity, bx = 0, by = 0;
  for (const f of b.fixtures) {
    const s = f.shape;
    if (s.type === 'circle') {
      const dx = x - f.wx, dy = y - f.wy, l = Math.sqrt(dx * dx + dy * dy);
      const d = l - s.r;
      if (d <= 0) { out.x = x; out.y = y; out.d = 0; return out; }
      if (d < best) { best = d; bx = f.wx + dx / l * s.r; by = f.wy + dy / l * s.r; }
      continue;
    }
    // polygon: inside if behind every edge; otherwise the nearest point on its edges
    let inside = true;
    for (let i = 0; i < s.n; i++) {
      if ((x - f.wv[2 * i]) * f.wn[2 * i] + (y - f.wv[2 * i + 1]) * f.wn[2 * i + 1] > 0) { inside = false; break; }
    }
    if (inside) { out.x = x; out.y = y; out.d = 0; return out; }
    for (let i = 0; i < s.n; i++) {
      const j = (i + 1) % s.n;
      const ax = f.wv[2 * i], ay = f.wv[2 * i + 1], ex = f.wv[2 * j] - ax, ey = f.wv[2 * j + 1] - ay;
      const len2 = ex * ex + ey * ey;
      let t = len2 > 0 ? ((x - ax) * ex + (y - ay) * ey) / len2 : 0;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      const px = ax + ex * t, py = ay + ey * t;
      const d = Math.sqrt((x - px) * (x - px) + (y - py) * (y - py));
      if (d < best) { best = d; bx = px; by = py; }
    }
  }
  out.x = bx; out.y = by; out.d = best;
  return out;
}

// How much metal a body has for a magnet to pull on (kg, capped); fixed metal counts by its area.
function metalOf(b) {
  if (b.metal === undefined) {
    let area = 0;
    for (const f of b.fixtures) area += f.shape.type === 'circle' ? Math.PI * f.shape.r * f.shape.r : f.shape.area;
    b.metal = Math.min(MAGNET.maxMetal, area * 4);
  }
  return b.metal;
}

const live = b => b.type === DYNAMIC && b.awake;
const FIELD_POLES = [0, 0, 0, 0]; // scratch for Magnetism.field (called thousands of times a frame for field lines)

let touched = [];
function push(b, fx, fy, px, py) {
  if (!live(b)) return;
  const t = (px - b.cx) * fy - (py - b.cy) * fx;
  b.fx += fx; b.fy += fy;
  b.torque += t;
  if (b.magTorque === undefined || b.magStamp !== touched) { b.magStamp = touched; b.magTorque = 0; touched.push(b); }
  b.magTorque += t;
}

export class Magnetism {
  constructor(world) {
    this.world = world;
    this.dirty = true; // a magnet was added or moved: wake what it might pull
    this.poles = [0, 0, 0, 0];
    this.near = { x: 0, y: 0, d: 0 };
  }

  // Wake a sleeping dynamic body if it is pulled with more than a fraction of its weight (as if g were at least
  // 2 m/s², so that in zero gravity a faint tug from a far-off magnet doesn't keep waking everything).
  wakeIf(b, f) {
    if (b.type !== DYNAMIC || b.awake) return;
    const g = this.world.gravity, w = b.mass * Math.max(2, Math.sqrt(g.x * g.x + g.y * g.y));
    if (f > MAGNET.wake * w) this.world.wake(b);
  }

  // Add this step's magnetic forces to the bodies (before the solver runs).
  apply() {
    const world = this.world, bodies = world.bodies;
    const magnets = [];
    for (const b of bodies) if (isMagnet(b)) magnets.push(b);
    if (!magnets.length) return;
    const R = MAGNET.range, eps2 = MAGNET.eps * MAGNET.eps;
    touched = [];

    // the metal each magnet can reach, in body order
    const reach = magnets.map(M => {
      const found = new Set();
      world.queryBox(M.cx - R - M.extent, M.cy - R - M.extent, M.cx + R + M.extent, M.cy + R + M.extent, f => {
        if (isIron(f.body)) found.add(f.body);
      });
      return [...found].sort((a, b) => a.id - b.id);
    });
    if (this.dirty) {
      this.dirty = false;
      for (let i = 0; i < magnets.length; i++) {
        world.wake(magnets[i]);
        for (const b of reach[i]) world.wake(b);
      }
    }

    // magnet ↔ magnet: four pole pairs each
    const P = this.poles, Q = [0, 0, 0, 0];
    for (let i = 0; i < magnets.length; i++) {
      const A = magnets[i];
      for (let j = i + 1; j < magnets.length; j++) {
        const B = magnets[j];
        if (!live(A) && !live(B)) continue;
        const dx = A.cx - B.cx, dy = A.cy - B.cy, lim = R + A.extent + B.extent;
        if (dx * dx + dy * dy > lim * lim) continue;
        polesOf(A, P);
        polesOf(B, Q);
        let total = 0;
        for (let a = 0; a < 2; a++) {
          for (let c = 0; c < 2; c++) {
            const ax = P[2 * a], ay = P[2 * a + 1], bx = Q[2 * c], by = Q[2 * c + 1];
            const qq = (a === c ? 1 : -1) * A.mag * B.mag; // + like poles (repel), − opposite (attract)
            const rx = ax - bx, ry = ay - by, r2 = rx * rx + ry * ry;
            const w = fade(r2);
            if (w === 0) continue;
            const r = Math.sqrt(r2);
            const s = MAGNET.k * qq * w / ((r2 + eps2) * (r > 1e-9 ? r : 1e-9));
            push(A, rx * s, ry * s, ax, ay);
            push(B, -rx * s, -ry * s, bx, by);
            total += Math.abs(s) * r;
          }
        }
        this.wakeIf(A, total);
        this.wakeIf(B, total);
      }
    }

    // magnet → metal: each pole pulls the nearest point of the metal towards itself
    const near = this.near;
    for (let i = 0; i < magnets.length; i++) {
      const M = magnets[i];
      polesOf(M, P);
      for (const B of reach[i]) {
        if (!live(M) && !live(B)) continue;
        const m = metalOf(B) * M.mag;
        let total = 0;
        for (let a = 0; a < 2; a++) {
          const px = P[2 * a], py = P[2 * a + 1];
          nearestPoint(B, px, py, near);
          const rx = px - near.x, ry = py - near.y, r2 = rx * rx + ry * ry;
          const w = fade(r2);
          if (w === 0) continue;
          const r = Math.sqrt(r2);
          if (r < 1e-9) continue; // the pole is inside the metal: no direction to pull in
          const s = MAGNET.induced * m * w / ((r2 + eps2) * r);
          push(B, rx * s, ry * s, near.x, near.y);
          push(M, -rx * s, -ry * s, px, py);
          total += s * r;
        }
        this.wakeIf(B, total);
        this.wakeIf(M, total);
      }
    }

    // still being turned: not at rest yet, even if moving slowly
    for (const b of touched) if (Math.abs(b.magTorque) * b.invI > MAGNET.restless) b.sleepTime = 0;
  }

  // The field direction at (x, y) for drawing field lines: the sum of each pole's (p − pole)/|p − pole|³, signed
  // (out of north poles, into south poles). Fills out {x, y}; returns its length.
  static field(magnets, x, y, out) {
    let fx = 0, fy = 0;
    const P = FIELD_POLES;
    for (const M of magnets) {
      polesOf(M, P);
      for (let a = 0; a < 2; a++) {
        const dx = x - P[2 * a], dy = y - P[2 * a + 1], r2 = dx * dx + dy * dy + 1e-4;
        const k = (a === 0 ? 1 : -1) * M.mag / (r2 * Math.sqrt(r2));
        fx += dx * k; fy += dy * k;
      }
    }
    out.x = fx; out.y = fy;
    return Math.sqrt(fx * fx + fy * fy);
  }
}
