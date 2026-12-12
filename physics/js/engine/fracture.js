// Glass that shatters. When something hits a glass body hard enough, the body is replaced by shards: each convex
// piece of it is cut into Voronoi cells around seeds scattered around the point of impact (more, smaller cells
// near it), each cell becomes a new glass body moving with the old one, and whatever hit it keeps most of its
// speed, so it smashes through instead of bouncing off.
//
// Seeds come from a seeded random generator and the angles from the engine's own cosSin, so breaking is as
// deterministic as the rest of the simulation.

import { cosSin, rng } from './math.js';
import { addBody } from './scene.js';
import { material } from './materials.js';

export const GLASS = {
  strength: 1.0, // N·s: impulse (effective mass × impact speed) that breaks glass
  minArea: 0.03, // m²: shards smaller than this don't break again
  minSeeds: 5,
  maxSeeds: 12,
  seedsPerM2: 14,
  keep: 0.7, // fraction of its speed the striker keeps
  maxBreaksPerStep: 3,
  maxBodies: 1200
};

const tmp = { c: 1, s: 0 };

// Clip a convex polygon (array of {x, y}) to the half plane nx·x + ny·y <= d.
function clipHalf(poly, nx, ny, d) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const da = nx * a.x + ny * a.y - d, db = nx * b.x + ny * b.y - d;
    if (da <= 0) out.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const t = da / (da - db);
      out.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
    }
  }
  return out;
}

function area(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

function centroid(poly) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const k = p.x * q.y - q.x * p.y;
    a += k; cx += (p.x + q.x) * k; cy += (p.y + q.y) * k;
  }
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

// The body's convex pieces in body-local coordinates (circles become 12-gons; the round joints of a drawn line
// are skipped, since they overlap the line's boxes).
function localPieces(b) {
  const pieces = [];
  for (const f of b.fixtures) {
    const s = f.shape;
    if (s.type === 'poly') {
      const pts = [];
      for (let i = 0; i < s.n; i++) pts.push({ x: s.vx[i], y: s.vy[i] });
      pieces.push(pts);
    } else if (b.shapeSpec.t === 'circle') {
      const pts = [];
      for (let k = 0; k < 12; k++) {
        cosSin(k * Math.PI / 6, tmp);
        pts.push({ x: s.x + s.r * tmp.c, y: s.y + s.r * tmp.s });
      }
      pieces.push(pts);
    }
  }
  return pieces;
}

// Voronoi cells of the seeds, clipped to each piece. Returns convex polygons in body-local coordinates.
export function shatterPieces(pieces, seeds) {
  const cells = [];
  for (const piece of pieces) {
    for (let i = 0; i < seeds.length; i++) {
      let cell = piece;
      const si = seeds[i];
      for (let j = 0; j < seeds.length && cell.length >= 3; j++) {
        if (j === i) continue;
        const sj = seeds[j];
        // points closer to si than to sj: (sj − si)·x <= (|sj|² − |si|²) / 2
        const nx = sj.x - si.x, ny = sj.y - si.y;
        cell = clipHalf(cell, nx, ny, (sj.x * sj.x + sj.y * sj.y - si.x * si.x - si.y * si.y) / 2);
      }
      if (cell.length >= 3 && area(cell) > 1e-3) cells.push(cell);
    }
  }
  return cells;
}

// Seeds: one at the impact point, half of the rest close around it, the others anywhere in the body's
// bounds. Shards come out small near the impact and larger further away, like real cracks.
function seedsFor(q, pieces, random) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, a = 0;
  for (const p of pieces) {
    a += Math.abs(area(p));
    for (const v of p) {
      if (v.x < minX) minX = v.x; if (v.x > maxX) maxX = v.x;
      if (v.y < minY) minY = v.y; if (v.y > maxY) maxY = v.y;
    }
  }
  const n = Math.max(GLASS.minSeeds, Math.min(GLASS.maxSeeds, Math.round(a * GLASS.seedsPerM2)));
  const near = Math.min(maxX - minX, maxY - minY, 0.6) * 0.8 + 0.1;
  const clampX = x => Math.max(minX, Math.min(maxX, x)), clampY = y => Math.max(minY, Math.min(maxY, y));
  const seeds = [{ x: clampX(q.x), y: clampY(q.y) }];
  for (let k = 1; k < n; k++) {
    if (k % 2) {
      cosSin(random() * 2 * Math.PI, tmp);
      const r = near * (0.3 + 0.7 * random());
      seeds.push({ x: clampX(q.x + r * tmp.c), y: clampY(q.y + r * tmp.s) });
    } else {
      seeds.push({ x: minX + (maxX - minX) * random(), y: minY + (maxY - minY) * random() });
    }
  }
  return seeds;
}

export function isGlass(b) {
  return material(b.mat).breakable === true;
}

function bodyArea(b) {
  let a = 0;
  for (const f of b.fixtures) a += f.shape.type === 'poly' ? f.shape.area : Math.PI * f.shape.r * f.shape.r;
  return a;
}

// Called by the world after each solve. Breaks the glass bodies that were hit hard enough this step.
export function breakGlass(world) {
  world.shatters.length = 0;
  if (!world.impacts.length || world.bodies.length > GLASS.maxBodies) return;
  const hits = new Map(); // body → strongest hit
  for (const e of world.impacts) {
    for (const [f, other, pre] of [[e.a, e.b, e.preB], [e.b, e.a, e.preA]]) {
      const b = f.body;
      if (!b.world || !isGlass(b) || bodyArea(b) < GLASS.minArea) continue;
      const J = e.nm * e.speed;
      if (J < GLASS.strength) continue;
      const prev = hits.get(b);
      if (!prev || J > prev.J) hits.set(b, { J, x: e.x, y: e.y, other: other.body, pre });
    }
  }
  if (!hits.size) return;
  // strongest hits first; ties in creation order, so the result doesn't depend on Map order
  const order = [...hits.entries()].sort((p, q) => q[1].J - p[1].J || p[0].id - q[0].id).slice(0, GLASS.maxBreaksPerStep);
  for (const [b, hit] of order) shatter(world, b, hit);
}

// Break a glass body from outside (a blast), as if hit at (x, y) with impulse J. Returns whether it broke.
export function shatterBody(world, b, x, y, J) {
  if (!b.world || !isGlass(b) || bodyArea(b) < GLASS.minArea || world.bodies.length > GLASS.maxBodies || J < GLASS.strength) return false;
  const n = world.bodies.length;
  shatter(world, b, { J, x, y, other: null, pre: null });
  return world.bodies.length !== n;
}

function shatter(world, b, hit) {
  const q = b.toLocal(hit.x, hit.y);
  const random = rng((b.id * 2654435761 + world.stepCount * 40503) >>> 0);
  const pieces = localPieces(b);
  const cells = shatterPieces(pieces, seedsFor(q, pieces, random));
  if (cells.length < 2) return;
  const r4 = v => Math.round(v * 1e4) / 1e4;
  const created = [];
  for (const cell of cells) {
    const c = centroid(cell);
    const w = b.toWorld(c.x, c.y);
    // velocity of that point of the old body, plus a small push away from the impact
    const rx = w.x - b.cx, ry = w.y - b.cy;
    let ox = w.x - hit.x, oy = w.y - hit.y;
    const ol = Math.sqrt(ox * ox + oy * oy) || 1;
    ox /= ol; oy /= ol;
    const spec = {
      shape: { t: 'poly', pts: cell.flatMap(p => [r4(p.x - c.x), r4(p.y - c.y)]) },
      x: w.x, y: w.y, a: b.angle,
      v: [b.vx - b.w * ry + ox * 0.8, b.vy + b.w * rx + oy * 0.8], w: b.w,
      m: b.mat, tag: 'shard'
    };
    if (b.locked) spec.lock = true;
    if (b.color) spec.col = b.color;
    created.push(addBody(world, spec));
  }
  world.destroyBody(b);
  // the striker smashes through, keeping most of its speed
  const o = hit.other;
  if (o && o.world && o.type === 2 && hit.pre) {
    world.wake(o);
    o.vx = hit.pre.vx * GLASS.keep;
    o.vy = hit.pre.vy * GLASS.keep;
    o.w = hit.pre.w * GLASS.keep;
  }
  world.shatters.push({ x: hit.x, y: hit.y, n: created.length, size: b.extent });
}
