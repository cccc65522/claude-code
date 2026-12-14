// Gravity sources: planets and black holes.
//
// A planet (a circle tagged 'planet') pulls everything towards its centre with an acceleration gm/r², on top of
// the world's own gravity (gm is what astronomers call the standard gravitational parameter: the pull at its
// surface is gm/R²). Dynamic planets pull each other, and whatever a planet pulls pulls it back, so momentum is
// conserved: two planets can circle each other, a planet wobbles as its moon goes round, and a box resting on a
// floating planet doesn't push it away.
//
// A black hole (a circle tagged 'hole') pulls harder close in: gm/(r − R)², where R is its horizon (Paczyński and
// Wiita's stand-in for Einstein's gravity, which gets the essentials right: there is no stable orbit closer than
// three horizon radii, so things that get that close spiral in, and the water in a disk round it has an inner
// edge). Nothing touches it: its body is a sensor, and a dynamic body (or a drop of water) that crosses the
// circle, its horizon, is gone; a free black hole then moves on as if the two had stuck together. Light bends
// around it: optics.js follows a beam near a black hole along the light path of a real (Schwarzschild) black
// hole whose horizon is the circle, so beams curve, loop round and fall in. See lightStep below.
//
// The force on a body acts at its centre of mass. Inside a planet the pull falls off linearly to zero, so it stays
// finite; a black hole's stops growing just outside the horizon. Only arithmetic and
// Math.sqrt are used, over bodies in id order, so gravity is deterministic like the rest of the engine.

import { DYNAMIC } from './world.js';
import { nearestPoint } from './magnet.js';

export const GRAVITY = {
  surface: 10, // m/s²: a planet's pull at its surface (the 中 setting)
  levels: [5, 10, 20], // 轻 / 中 / 重
  holeGm: 120, // a black hole's gm per metre of horizon radius
  wake: 0.3, // m/s²: a moving source wakes a sleeping body it pulls harder than this
  float: 0.02, // m/s²: a body pulled harder than this, touching nothing, keeps drifting (doesn't fall asleep)
  swallow: 0.6, // a body is swallowed when its centre is inside the horizon, or part of it this far in (fraction of R)
  drop: 1, // water is swallowed inside this fraction of the horizon
  lens: 12, // light bends within this many horizon radii (fading out smoothly towards the edge)
  edge: 0.2 // a black hole's pull stops growing this far (fraction of R) outside the horizon
};

export const isPlanet = b => b.tag === 'planet' && b.gm > 0;
export const isHole = b => b.tag === 'hole' && b.gm > 0;
export const isSource = b => (b.tag === 'planet' || b.tag === 'hole') && b.gm > 0;

// The radius of a source: a planet's surface, a black hole's horizon.
export const radiusOf = b => (b.shapeSpec && b.shapeSpec.r) || b.extent;

// gm for a planet of radius r with the given surface gravity, or for a black hole with horizon r.
export const planetGm = (r, g = GRAVITY.surface) => Math.round(g * r * r * 1e4) / 1e4;
export const holeGm = r => Math.round(GRAVITY.holeGm * r * 1e4) / 1e4;

// k such that the pull of S on a point at offset (dx, dy) from it (towards S) is (dx, dy)·k.
function pullFactor(S, dx, dy) {
  const r2 = dx * dx + dy * dy, R = radiusOf(S);
  if (S.tag === 'hole') {
    // gm/(r − R)², capped just outside the horizon, and falling to zero at the centre
    const r = Math.sqrt(r2), lim = R * (1 + GRAVITY.edge);
    if (r >= lim) return S.gm / ((r - R) * (r - R) * r);
    const e = R * GRAVITY.edge;
    return S.gm / (e * e * lim);
  }
  if (r2 >= R * R) return S.gm / (r2 * Math.sqrt(r2));
  return S.gm / (R * R * R);
}

// Speed for a circular orbit of radius r round S (anticlockwise or not).
export function orbitSpeed(S, r) {
  const R = radiusOf(S);
  return S.tag === 'hole' ? Math.sqrt(S.gm * r) / (r - R) : Math.sqrt(S.gm / r);
}

const live = b => b.type === DYNAMIC && b.awake;
const touching = b => {
  if (b.joints.length) return true;
  for (const c of b.contacts) if (c.touching) return true;
  return false;
};

export class Gravitation {
  constructor(world) {
    this.world = world;
    this.dirty = true; // a source was added, moved or changed: wake what it pulls
    this.list = []; // this step's sources
    this.events = []; // what black holes swallowed this step: {kind: 'swallow', body, hole, x, y} / {kind: 'drops', hole, n}
  }

  sources() {
    const out = [];
    for (const b of this.world.bodies) if (isSource(b)) out.push(b);
    return out;
  }

  // The acceleration due to the sources (not the world's gravity) at (x, y), leaving out `skip`. Fills out {x, y}.
  pullAt(x, y, out, skip = null, list = this.sources()) {
    let ax = 0, ay = 0;
    for (const S of list) {
      if (S === skip) continue;
      const dx = S.cx - x, dy = S.cy - y, k = pullFactor(S, dx, dy);
      ax += dx * k; ay += dy * k;
    }
    out.x = ax; out.y = ay;
    return out;
  }

  // All gravity at a body: the world's and the sources'. Fills out {x, y}.
  gravityAt(b, out) {
    this.pullAt(b.cx, b.cy, out, b);
    const g = this.world.gravity, s = b.gravityScale;
    out.x = (out.x + g.x) * s; out.y = (out.y + g.y) * s;
    return out;
  }

  // Before the solver runs: find the sources, and wake (or keep awake) what they pull. The pulls themselves are
  // applied in every substep (kick), from the positions at that moment: each substep is then a symplectic Euler
  // step, which keeps orbits from slowly spiralling out (angular momentum is conserved exactly).
  apply() {
    const world = this.world, bodies = world.bodies;
    const src = this.list = this.sources();
    this.events.length = 0;
    if (!src.length) { this.dirty = false; return; }
    const dirty = this.dirty;
    this.dirty = false;
    const acc = { x: 0, y: 0 };

    // sources pulled by sources
    for (const A of src) {
      if (A.type !== DYNAMIC || A.awake) continue;
      let moving = dirty;
      for (const B of src) if (B !== A && live(B)) moving = true;
      if (!moving) continue;
      this.pullAt(A.cx, A.cy, acc, A, src);
      this.wakeIf(A, Math.sqrt(acc.x * acc.x + acc.y * acc.y), dirty);
    }

    let anyLive = dirty;
    for (const S of src) if (live(S)) anyLive = true;
    for (const B of bodies) {
      if (B.type !== DYNAMIC || B.gm || !B.fixtures.length) continue;
      if (!B.awake && !anyLive) continue;
      let ax = 0, ay = 0;
      for (const S of src) {
        if (!B.awake && !live(S) && !dirty) continue;
        const dx = S.cx - B.cx, dy = S.cy - B.cy, k = pullFactor(S, dx, dy);
        ax += dx * k; ay += dy * k;
        // a sleeping planet pulled back hard enough by something moving wakes up
        if (B.awake && S.type === DYNAMIC && !S.awake) this.wakeIf(S, k * Math.sqrt(dx * dx + dy * dy) * B.mass / S.mass, dirty);
      }
      const a = Math.sqrt(ax * ax + ay * ay) * Math.abs(B.gravityScale);
      this.wakeIf(B, a, dirty);
      // drifting in a field with nothing to rest on: not at rest, however slowly it moves
      if (B.awake && a > GRAVITY.float && !touching(B)) B.sleepTime = 0;
    }
    for (const S of src) {
      if (!live(S) || touching(S)) continue;
      this.pullAt(S.cx, S.cy, acc, S, src);
      if (acc.x * acc.x + acc.y * acc.y > GRAVITY.float * GRAVITY.float) S.sleepTime = 0;
    }
  }

  // One substep of the sources' pull on the awake bodies (velocities only; called by World.solve).
  kick(bodies, h) {
    const src = this.list;
    if (!src || !src.length) return;
    for (const B of bodies) {
      if (B.gm) continue;
      const gs = B.gravityScale;
      let ax = 0, ay = 0;
      for (const S of src) {
        const dx = S.cx - B.cx, dy = S.cy - B.cy, k = pullFactor(S, dx, dy);
        ax += dx * k; ay += dy * k;
        if (live(S)) {
          const q = h * k * gs * B.mass * S.invMass; // pulled back
          S.vx -= dx * q; S.vy -= dy * q;
        }
      }
      B.vx += h * ax * gs; B.vy += h * ay * gs;
    }
    // source ↔ source: equal and opposite (the average of what each feels from the other's gm, so two sources
    // whose gm is in proportion to their mass feel exactly gm/r² each), or one-way from a fixed source
    for (let i = 0; i < src.length; i++) {
      const A = src[i];
      for (let j = i + 1; j < src.length; j++) {
        const B = src[j];
        const la = live(A), lb = live(B);
        if (!la && !lb) continue;
        const dx = B.cx - A.cx, dy = B.cy - A.cy;
        const kA = pullFactor(B, dx, dy), kB = pullFactor(A, dx, dy); // A towards B, B towards A
        const dynA = A.type === DYNAMIC, dynB = B.type === DYNAMIC;
        if (dynA && dynB) {
          const F = 0.5 * (A.mass * kA * A.gravityScale + B.mass * kB * B.gravityScale) * h;
          if (la) { A.vx += dx * F * A.invMass; A.vy += dy * F * A.invMass; }
          if (lb) { B.vx -= dx * F * B.invMass; B.vy -= dy * F * B.invMass; }
        } else if (la) {
          const q = h * kA * A.gravityScale;
          A.vx += dx * q; A.vy += dy * q;
        } else if (lb) {
          const q = h * kB * B.gravityScale;
          B.vx -= dx * q; B.vy -= dy * q;
        }
      }
    }
  }

  // Wake a sleeping body pulled with acceleration a: by a moving source when it pulls harder than GRAVITY.wake,
  // or by any source when one was just added or changed (then even a faint pull counts: in empty space it is
  // all there is).
  wakeIf(b, a, dirty) {
    if (b.type !== DYNAMIC || b.awake) return;
    if (a > (dirty ? GRAVITY.float : GRAVITY.wake)) this.world.wake(b);
  }

  // Water feels the sources too (called every fluid substep with its length; the pull back on a dynamic source
  // is handed to it as a force for the next step, like the water's pressure).
  pullWater(fl, hs, dt) {
    const src = this.sources();
    if (!src.length) return;
    const { x, y, vx, vy } = fl, n = fl.n;
    const share = fl.mass * hs / dt;
    for (const S of src) {
      const sx = S.cx, sy = S.cy;
      let fx = 0, fy = 0;
      for (let i = 0; i < n; i++) {
        const dx = sx - x[i], dy = sy - y[i], k = pullFactor(S, dx, dy);
        vx[i] += hs * dx * k; vy[i] += hs * dy * k;
        fx += dx * k; fy += dy * k;
      }
      if (S.type === DYNAMIC && n) {
        if (!S.awake && (fx * fx + fy * fy) * share * share > (GRAVITY.wake * S.mass) * (GRAVITY.wake * S.mass)) this.world.wake(S);
        if (S.awake) { S.fx -= fx * share; S.fy -= fy * share; }
      }
    }
  }

  // Black holes swallow what crosses the horizon: dynamic bodies, once part of them is GRAVITY.swallow of the way
  // in, and water. A dynamic black hole moves on with the velocity the two would share if they stuck together
  // (its own mass stays what its size says, so a saved scene reloads the same).
  swallow() {
    const world = this.world, fl = world.fluid;
    const holes = [];
    for (const b of world.bodies) if (isHole(b)) holes.push(b);
    if (!holes.length) return;
    const near = { x: 0, y: 0, d: 0 };
    for (const H of holes) {
      if (!H.world) continue; // swallowed by another one this step
      const R = radiusOf(H), deep = R * GRAVITY.swallow;
      const found = new Set();
      world.queryBox(H.cx - R, H.cy - R, H.cx + R, H.cy + R, f => {
        const b = f.body;
        if (b !== H && b.type === DYNAMIC && b.tag !== 'hole') found.add(b);
      });
      for (const b of [...found].sort((p, q) => p.id - q.id)) {
        if (!b.world) continue;
        const dx = b.cx - H.cx, dy = b.cy - H.cy;
        if (dx * dx + dy * dy > R * R) {
          nearestPoint(b, H.cx, H.cy, near);
          if (near.d > R - deep) continue;
        }
        if (H.type === DYNAMIC) {
          const m = H.mass + b.mass;
          H.vx = (H.mass * H.vx + b.mass * b.vx) / m;
          H.vy = (H.mass * H.vy + b.mass * b.vy) / m;
          world.wake(H);
        }
        this.events.push({ kind: 'swallow', body: b, hole: H, x: b.x, y: b.y, a: b.angle, speed: Math.sqrt(b.vx * b.vx + b.vy * b.vy) });
        world.destroyBody(b);
      }
      if (fl.n) {
        const r = R * GRAVITY.drop, r2 = r * r;
        let n = 0;
        for (let i = fl.n - 1; i >= 0; i--) {
          const dx = fl.x[i] - H.cx, dy = fl.y[i] - H.cy;
          if (dx * dx + dy * dy < r2) { fl.remove(i); n++; }
        }
        if (n) this.events.push({ kind: 'drops', hole: H, n });
      }
    }
  }
}

// ---- light near black holes ----
//
// In a Schwarzschild spacetime a light ray, followed in ordinary flat coordinates around the hole, obeys
//   x'' = −(3/2)·rs·h²·x / |x|⁵,   h = |x × x'|  (conserved),
// which is the light-path equation u'' + u = (3/2)·rs·u² (u = 1/r, as a function of the angle) written in
// Cartesian form. It gives the right bending of light, the photon sphere at 1.5 rs where light circles the hole,
// and capture of every ray aimed closer than 2.6 rs. Here rs is the horizon radius; each black hole's pull is
// faded out smoothly by GRAVITY.lens horizons, so that light far away goes straight. Several black holes add up.

// Lenses for tracing: [{x, y, r (horizon), L (reach)}], in id order.
export function lensesOf(world) {
  const out = [];
  for (const b of world.bodies) {
    if (!isHole(b)) continue;
    const r = radiusOf(b);
    out.push({ x: b.cx, y: b.cy, r, L: r * GRAVITY.lens });
  }
  return out;
}

// The bending acceleration on a ray at (x, y) moving with (vx, vy). Fills out {x, y}.
function bend(lenses, x, y, vx, vy, out) {
  let ax = 0, ay = 0;
  for (const l of lenses) {
    const dx = x - l.x, dy = y - l.y, r2 = dx * dx + dy * dy;
    const L2 = l.L * l.L;
    if (r2 >= L2) continue;
    const h = dx * vy - dy * vx, t = 1 - r2 / L2;
    const k = -1.5 * l.r * h * h * t * t / (r2 * r2 * Math.sqrt(r2));
    ax += dx * k; ay += dy * k;
  }
  out.x = ax; out.y = ay;
  return out;
}

// Where a straight ray from (px, py) along the unit (dx, dy) first enters a lens: its t, or Infinity.
export function lensEntry(lenses, px, py, dx, dy) {
  let best = Infinity;
  for (const l of lenses) {
    const ox = px - l.x, oy = py - l.y;
    const c = ox * ox + oy * oy - l.L * l.L;
    if (c <= 0) return 0;
    const b = ox * dx + oy * dy;
    if (b >= 0) continue;
    const disc = b * b - c;
    if (disc <= 0) continue;
    const t = -b - Math.sqrt(disc);
    if (t < best) best = t;
  }
  return best;
}

const insideAny = (lenses, x, y) => {
  for (const l of lenses) {
    const dx = x - l.x, dy = y - l.y;
    if (dx * dx + dy * dy < l.L * l.L) return true;
  }
  return false;
};

// One step of a bent ray: from state s = {x, y, vx, vy} (|v| needn't be 1) move about `ds` along the path
// (midpoint rule). Returns 'in' when it fell into a hole, 'out' when it left every lens, or null.
const A = { x: 0, y: 0 };
export function lightStep(lenses, s) {
  // step length: small close to a horizon, where the path curves hardest
  let near = Infinity;
  for (const l of lenses) {
    const dx = s.x - l.x, dy = s.y - l.y, d = Math.sqrt(dx * dx + dy * dy);
    if (d < l.r) return 'in';
    const q = (d - l.r) / l.r;
    if (q < near) near = q;
  }
  const v = Math.sqrt(s.vx * s.vx + s.vy * s.vy);
  let scale = Infinity;
  for (const l of lenses) if (l.r < scale) scale = l.r;
  const ds = Math.min(0.3, Math.max(0.004, scale * 0.1 * (0.15 + near)));
  const dl = ds / v;
  bend(lenses, s.x, s.y, s.vx, s.vy, A);
  const mx = s.x + s.vx * dl * 0.5, my = s.y + s.vy * dl * 0.5;
  const mvx = s.vx + A.x * dl * 0.5, mvy = s.vy + A.y * dl * 0.5;
  bend(lenses, mx, my, mvx, mvy, A);
  s.x += mvx * dl; s.y += mvy * dl;
  s.vx += A.x * dl; s.vy += A.y * dl;
  if (!insideAny(lenses, s.x, s.y)) return 'out';
  return null;
}
