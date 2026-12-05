// Jelly: soft bodies by shape matching (Müller et al., "Meshless Deformations Based on Shape Matching", 2005).
//
// A soft body is a ring of small round particles along its outline plus a few inside, each an ordinary body, so
// contacts, water, joints and dragging all just work. Every step the particles are pulled toward the rest shape
// placed where it fits the particles best: the best-fit rotation comes from the 2×2 matrix Σ (xᵢ − c) qᵢᵀ, and in
// 2D its rotation part is just the normalised vector (a₀₀ + a₁₁, a₁₀ − a₀₁), so no trigonometry is needed and the
// result stays deterministic. A little damping pulls the particles toward moving as one rigid body.

import { addBody } from './scene.js';
import { cosSin } from './math.js';

export const SOFT = {
  spacing: 0.16, // distance between outline particles
  radius: 0.1, // particle radius (neighbours overlap, so the skin has no gaps)
  stiffness: 0.22, // fraction of the way back to the rest shape per step
  damping: 0.1, // fraction of the way toward rigid motion per step
  drag: 0.6, // linear damping of the particles: jelly loses energy as it wobbles and rolls
  calmSpeed: 0.08, // m/s: average particle speed below which the jelly counts as resting
  calmTime: 1, // s of rest before the whole jelly falls asleep
  maxParticles: 96
};

const tmp = { c: 1, s: 0 };

export class SoftBody {
  constructor(world, particles, rest, outline) {
    this.world = world;
    this.id = ++world.softSeq;
    this.particles = particles;
    this.q = rest; // rest offsets from the centre, [x0, y0, x1, y1, …]
    this.outline = outline; // the first `outline` particles go round the edge, counter-clockwise
    this.calm = 0;
    for (const p of particles) p.soft = this;
  }

  // Pull the particles toward the best-fitting placement of the rest shape.
  apply(dt) {
    const P = this.particles, n = P.length, q = this.q;
    if (n < 3) return;
    let awake = false;
    for (const p of P) if (p.awake) { awake = true; break; }
    if (!awake) return;
    let cx = 0, cy = 0, vx = 0, vy = 0, speed = 0;
    for (const p of P) { cx += p.cx; cy += p.cy; vx += p.vx; vy += p.vy; speed += Math.sqrt(p.vx * p.vx + p.vy * p.vy); }
    cx /= n; cy /= n; vx /= n; vy /= n;
    // the springs inside a jelly never quite settle against the ground: once it has been calm for a while,
    // put the whole jelly to sleep at once
    this.calm = speed / n < SOFT.calmSpeed ? this.calm + dt : 0;
    if (this.calm >= SOFT.calmTime) {
      for (const p of P) { p.awake = false; p.vx = p.vy = p.w = 0; p.px = p.x; p.py = p.y; p.pa = p.angle; }
      this.calm = 0;
      return;
    }
    let a00 = 0, a01 = 0, a10 = 0, a11 = 0, L = 0, I = 0;
    for (let i = 0; i < n; i++) {
      const p = P[i], px = p.cx - cx, py = p.cy - cy, qx = q[2 * i], qy = q[2 * i + 1];
      a00 += px * qx; a01 += px * qy; a10 += py * qx; a11 += py * qy;
      L += px * (p.vy - vy) - py * (p.vx - vx);
      I += px * px + py * py;
    }
    let c = a00 + a11, s = a10 - a01;
    const l = Math.sqrt(c * c + s * s);
    if (l > 1e-12) { c /= l; s /= l; } else { c = 1; s = 0; }
    const w = I > 0 ? L / I : 0;
    const k = SOFT.stiffness / dt, d = SOFT.damping;
    for (let i = 0; i < n; i++) {
      const p = P[i], qx = q[2 * i], qy = q[2 * i + 1];
      const gx = cx + c * qx - s * qy, gy = cy + s * qx + c * qy;
      const rvx = vx - w * (p.cy - cy), rvy = vy + w * (p.cx - cx);
      p.vx += k * (gx - p.cx) + d * (rvx - p.vx);
      p.vy += k * (gy - p.cy) + d * (rvy - p.vy);
      if (!p.awake) { p.awake = true; p.sleepTime = 0; }
    }
  }

  // A particle was destroyed: forget it and re-centre the rest shape on the particles that are left.
  remove(b) {
    const i = this.particles.indexOf(b);
    if (i < 0) return;
    this.particles.splice(i, 1);
    const q = Array.from(this.q);
    q.splice(2 * i, 2);
    if (i < this.outline) this.outline--;
    let mx = 0, my = 0;
    const n = q.length / 2;
    for (let k = 0; k < n; k++) { mx += q[2 * k]; my += q[2 * k + 1]; }
    for (let k = 0; k < n && n; k++) { q[2 * k] -= mx / n; q[2 * k + 1] -= my / n; }
    this.q = Float64Array.from(q);
    b.soft = null;
    if (this.particles.length < 3) {
      for (const p of this.particles) p.soft = null;
      this.particles = [];
      const k = this.world.softBodies.indexOf(this);
      if (k >= 0) this.world.softBodies.splice(k, 1);
    }
  }

  // Current outline, pushed out by the particle radius, for drawing. alpha interpolates between steps.
  outlinePoints(alpha = 1) {
    const out = [];
    for (let i = 0; i < this.outline; i++) {
      const p = this.particles[i];
      out.push({ x: p.px + (p.x - p.px) * alpha, y: p.py + (p.y - p.py) * alpha });
    }
    return out;
  }
}

// The outline (local, counter-clockwise) of a shape spec, or null for shapes that can't be soft (lines).
export function outlineOf(shape) {
  switch (shape.t) {
    case 'box': return [{ x: -shape.w / 2, y: -shape.h / 2 }, { x: shape.w / 2, y: -shape.h / 2 }, { x: shape.w / 2, y: shape.h / 2 }, { x: -shape.w / 2, y: shape.h / 2 }];
    case 'circle': {
      const n = Math.max(12, Math.min(48, Math.round(2 * Math.PI * shape.r / 0.1)));
      const pts = [];
      for (let k = 0; k < n; k++) { cosSin(2 * Math.PI * k / n, tmp); pts.push({ x: shape.r * tmp.c, y: shape.r * tmp.s }); }
      return pts;
    }
    case 'poly': {
      const pts = [];
      for (let i = 0; i + 1 < shape.pts.length; i += 2) pts.push({ x: shape.pts[i], y: shape.pts[i + 1] });
      let a = 0;
      for (let i = 0; i < pts.length; i++) { const p = pts[i], r = pts[(i + 1) % pts.length]; a += p.x * r.y - r.x * p.y; }
      return a < 0 ? pts.reverse() : pts;
    }
    default: return null;
  }
}

// Points evenly spaced along a closed outline.
export function resample(pts, spacing) {
  let perim = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    perim += Math.sqrt((b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y));
  }
  const n = Math.max(8, Math.min(SOFT.maxParticles, Math.round(perim / spacing)));
  const step = perim / n, out = [];
  let seg = 0, along = 0, segLen = 0;
  const segLength = i => { const a = pts[i], b = pts[(i + 1) % pts.length]; return Math.sqrt((b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y)); };
  segLen = segLength(0);
  for (let k = 0; k < n; k++) {
    const target = k * step;
    while (along + segLen < target && seg < pts.length - 1) { along += segLen; seg++; segLen = segLength(seg); }
    const t = segLen > 0 ? (target - along) / segLen : 0;
    const a = pts[seg], b = pts[(seg + 1) % pts.length];
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return out;
}

function inside(pts, x, y) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

function distToOutline(pts, x, y) {
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    let t = l2 ? ((x - a.x) * dx + (y - a.y) * dy) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = a.x + t * dx - x, ey = a.y + t * dy - y;
    best = Math.min(best, ex * ex + ey * ey);
  }
  return Math.sqrt(best);
}

// Build a soft body from a body spec (shape, position, angle, material, …). Returns the first particle.
export function createSoft(world, spec) {
  const outline = outlineOf(spec.shape);
  if (!outline) return null;
  cosSin(spec.a || 0, tmp);
  const toWorld = p => ({ x: spec.x + tmp.c * p.x - tmp.s * p.y, y: spec.y + tmp.s * p.x + tmp.c * p.y });
  const ring = resample(outline, SOFT.spacing).map(toWorld);
  // a sparse grid inside, kept away from the skin
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of outline) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
  const g = SOFT.spacing * 2.2, inner = [];
  for (let y = minY + g; y < maxY - g * 0.5; y += g) {
    for (let x = minX + g; x < maxX - g * 0.5; x += g) {
      if (inner.length + ring.length >= SOFT.maxParticles) break;
      if (inside(outline, x, y) && distToOutline(outline, x, y) > SOFT.spacing * 1.2) inner.push(toWorld({ x, y }));
    }
  }
  const all = ring.concat(inner);
  const group = -(1000 + world.softSeq + 1);
  const particles = all.map(p => addBody(world, {
    shape: { t: 'circle', r: SOFT.radius }, x: p.x, y: p.y, a: 0, m: spec.m, tag: 'jelly', grp: group,
    v: spec.v, lock: spec.lock, col: spec.col, fixed: false
  }));
  let mx = 0, my = 0;
  for (const p of all) { mx += p.x; my += p.y; }
  mx /= all.length; my /= all.length;
  const rest = new Float64Array(all.length * 2);
  all.forEach((p, i) => { rest[2 * i] = p.x - mx; rest[2 * i + 1] = p.y - my; });
  const sb = new SoftBody(world, particles, rest, ring.length);
  world.softBodies.push(sb);
  return particles[0];
}

// Restore soft bodies from scene JSON: { p: [body indices], q: [rest offsets], o: outline count }.
export function loadSoft(world, specs, bodies) {
  for (const s of specs || []) {
    const particles = s.p.map(i => bodies[i]).filter(Boolean);
    if (particles.length < 3) continue;
    world.softBodies.push(new SoftBody(world, particles, Float64Array.from(s.q), s.o));
  }
}

export function saveSoft(world, index) {
  const r4 = v => Math.round(v * 1e4) / 1e4;
  return world.softBodies.map(sb => ({ p: sb.particles.map(b => index.get(b)), q: Array.from(sb.q, r4), o: sb.outline }));
}
