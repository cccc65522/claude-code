// Portals: pairs of linked openings. Whatever goes into the front of one comes out of the front of the other,
// turned so that "into this portal" becomes "out of that one", with its speed kept.
//
// A portal is a thin fixed body tagged 'portal' whose fixtures are sensors (nothing collides with it). Its
// opening runs along the body's local x axis (width w) and it faces its local +y. Portals with the same pair
// number (b.pid) are linked; a pair needs exactly two ends, extra ones stay idle. A portal can stand in the air
// or sit on a fixed surface (its host: the fixed shapes just behind its middle); there it cuts a hole: contacts
// between the host and a body that fits through the opening are dropped where they are in line with the opening,
// so the body sinks into the surface and, once its centre crosses the opening, comes out of the other end. Bodies tied to anything by joints, and jelly, don't pass.
//
// The map from one end to the other is a rotation by θ = a₂ − a₁ + π (a: the portals' angles) and a shift:
// position p ↦ c₂ + R(p − c₁), velocity v ↦ Rv, angle a ↦ a + θ. θ is plain arithmetic on the stored angles and
// R comes from the engine's own cosSin, so passing through a portal is deterministic like everything else.
//
// Water drops pass the same way, and lasers are traced through (optics.js).

import { cosSin } from './math.js';

const DYNAMIC = 2; // world.js's constant (not imported: world.js calls into this module)
const TAU = 2 * Math.PI;

export const PORTAL = {
  width: 1.4, // default opening
  thick: 0.16, // the body's thickness (only for picking it)
  margin: 0.06,
  sink: 0.04, // a body this far past the opening is on its way through and keeps passing even if it turns
  laserSlack: 0.02 // a fixed surface this close behind an opening doesn't block a beam going into it
};

// Pair colours: both ends of a pair glow the same.
export const PORTAL_COLORS = ['#9b5cff', '#14c2b0', '#ff9f1a', '#ff4f9a', '#4c8dff', '#a6d82b'];
export const portalColor = pid => PORTAL_COLORS[((pid || 1) - 1) % PORTAL_COLORS.length];

export const isPortal = b => b.tag === 'portal';

// Can this body go through a portal at all?
export function passable(b) {
  return b.type === DYNAMIC && !b.joints.length && !b.soft && b.tag !== 'portal';
}

export class Portals {
  constructor(world) {
    this.world = world;
    this.dirty = true;
    this.ends = []; // every portal: {body, other (linked end or null), x, y, tx, ty, nx, ny, hw, a, theta, rc, rs}
    this.active = []; // the linked ones
    this.events = []; // {kind:'warp', body|null, x, y, x2, y2, pid} for sound and sparkles
    this.time = -1;
  }

  // Which portals are linked (after portals were added, removed or re-paired).
  relink() {
    this.dirty = false;
    const byPair = new Map();
    this.ends = [];
    for (const b of this.world.bodies) {
      if (!isPortal(b)) continue;
      const e = { body: b, other: null, x: 0, y: 0, tx: 1, ty: 0, nx: 0, ny: 1, hw: 0, a: 0, theta: 0, rc: 1, rs: 0, hosts: [] };
      this.ends.push(e);
      const list = byPair.get(b.pid) || [];
      list.push(e);
      byPair.set(b.pid, list);
    }
    for (const list of byPair.values()) {
      if (list.length < 2) continue;
      list[0].other = list[1];
      list[1].other = list[0];
    }
    this.active = this.ends.filter(e => e.other);
  }

  // Each end's frame from its body (portals can be moved while editing) and the rotation to its partner.
  update() {
    if (this.dirty) this.relink();
    for (const e of this.ends) {
      const b = e.body;
      e.x = b.x; e.y = b.y;
      e.tx = b.c; e.ty = b.s;
      e.nx = -b.s; e.ny = b.c;
      e.hw = b.shapeSpec.w / 2;
      e.a = b.angle;
      // the fixed shapes the portal sits on: those containing a point just behind its middle
      e.hosts.length = 0;
      const hx = e.x - e.nx * 0.03, hy = e.y - e.ny * 0.03;
      this.world.queryBox(hx - 0.01, hy - 0.01, hx + 0.01, hy + 0.01, f => {
        if (f.body.type !== DYNAMIC && !f.sensor && f.contains(hx, hy) && !e.hosts.includes(f)) e.hosts.push(f);
      });
    }
    for (const e of this.active) {
      let theta = e.other.a - e.a + Math.PI;
      theta -= TAU * Math.round(theta / TAU);
      e.theta = theta;
      const r = cosSin(theta, {});
      e.rc = r.c; e.rs = r.s;
    }
  }

  // Start of a step.
  begin() {
    this.update();
    this.events.length = 0;
  }

  // Map a point / direction through end e to its partner.
  mapPoint(e, x, y, out = {}) {
    const o = e.other, rx = x - e.x, ry = y - e.y;
    out.x = o.x + e.rc * rx - e.rs * ry;
    out.y = o.y + e.rs * rx + e.rc * ry;
    return out;
  }

  mapDir(e, x, y, out = {}) {
    out.x = e.rc * x - e.rs * y;
    out.y = e.rs * x + e.rc * y;
    return out;
  }

  // Is body b going through the opening of end e: it fits through it, or it is already partly past it?
  through(b, e) {
    const ext = b.extent;
    const cx = b.cx - e.x, cy = b.cy - e.y;
    const uc = cx * e.tx + cy * e.ty, sc = cx * e.nx + cy * e.ny;
    if (uc < -e.hw - ext || uc > e.hw + ext || sc > ext + 2 || sc < -ext - PORTAL.margin) return false;
    let umin = Infinity, umax = -Infinity, smin = Infinity;
    for (const f of b.fixtures) {
      const sh = f.shape;
      if (sh.type === 'circle') {
        const u = (f.wx - e.x) * e.tx + (f.wy - e.y) * e.ty, s = (f.wx - e.x) * e.nx + (f.wy - e.y) * e.ny;
        if (u - sh.r < umin) umin = u - sh.r;
        if (u + sh.r > umax) umax = u + sh.r;
        if (s - sh.r < smin) smin = s - sh.r;
      } else {
        const wv = f.wv;
        for (let i = 0; i < sh.n; i++) {
          const px = wv[2 * i] - e.x, py = wv[2 * i + 1] - e.y;
          const u = px * e.tx + py * e.ty, s = px * e.nx + py * e.ny;
          if (u < umin) umin = u;
          if (u > umax) umax = u;
          if (s < smin) smin = s;
        }
      }
    }
    if (umin >= -e.hw && umax <= e.hw) return true; // fits
    return smin < -PORTAL.sink && uc > -e.hw && uc < e.hw; // on its way through
  }

  // Narrow phase hook: drop the contact points between a body going through an opening and the surface the
  // portal sits on, where they are in line with the opening. m is the fresh manifold.
  filter(fA, fB, m) {
    if (!m.count) return;
    const A = fA.body, B = fB.body;
    let mover, wall;
    if (A.type === DYNAMIC && B.type !== DYNAMIC) { mover = A; wall = fB; } else if (B.type === DYNAMIC && A.type !== DYNAMIC) { mover = B; wall = fA; } else return;
    if (!passable(mover)) return;
    const depth = 2 * mover.extent + PORTAL.margin;
    for (const e of this.active) {
      if (!e.hosts.includes(wall) || !this.through(mover, e)) continue;
      let k = 0;
      for (let i = 0; i < m.count; i++) {
        const p = m.p[i];
        const rx = p.x - e.x, ry = p.y - e.y;
        const u = rx * e.tx + ry * e.ty, s = rx * e.nx + ry * e.ny;
        if (u > -e.hw && u < e.hw && s > -depth) continue; // at the hole: no contact
        if (k !== i) { const q = m.p[k]; q.x = p.x; q.y = p.y; q.sep = p.sep; q.id = p.id; }
        k++;
      }
      m.count = k;
      if (!k) return;
    }
  }

  // After the solver moved the bodies: whatever crossed an opening from the front comes out of its partner.
  // bodies: the awake dynamic bodies of this step, in id order (c0x, c0y: their centre at the start).
  afterSolve(bodies) {
    if (!this.active.length) return;
    for (const b of bodies) {
      if (!passable(b)) continue;
      for (const e of this.active) {
        const s0 = (b.c0x - e.x) * e.nx + (b.c0y - e.y) * e.ny;
        if (s0 <= 0) continue;
        const s1 = (b.cx - e.x) * e.nx + (b.cy - e.y) * e.ny;
        if (s1 > 0) continue;
        const f = s0 / (s0 - s1);
        const ix = b.c0x + (b.cx - b.c0x) * f - e.x, iy = b.c0y + (b.cy - b.c0y) * f - e.y;
        const u = ix * e.tx + iy * e.ty;
        if (u <= -e.hw || u >= e.hw) continue;
        this.warp(b, e);
        break;
      }
    }
  }

  warp(b, e) {
    const world = this.world;
    const from = { x: b.cx, y: b.cy };
    const p = this.mapPoint(e, b.cx, b.cy);
    b.cx = p.x; b.cy = p.y;
    const v = this.mapDir(e, b.vx, b.vy);
    b.vx = v.x; b.vy = v.y;
    b.angle += e.theta;
    cosSin(b.angle, b);
    b.x = b.cx - (b.c * b.lcx - b.s * b.lcy);
    b.y = b.cy - (b.s * b.lcx + b.c * b.lcy);
    // the pose at the start of the step too, so drawing in between steps stays on this side
    if (b.px !== undefined) {
      const q = this.mapPoint(e, b.px, b.py);
      b.px = q.x; b.py = q.y; b.pa += e.theta;
    }
    world.wakeNeighbours(b);
    for (const c of b.contacts.slice()) world.destroyContact(c);
    for (const f of b.fixtures) {
      f.sync();
      world.moveProxy(f, 0, 0, true);
    }
    this.events.push({ kind: 'warp', body: b, x: from.x, y: from.y, x2: b.cx, y2: b.cy, pid: e.body.pid, speed: Math.sqrt(b.vx * b.vx + b.vy * b.vy) });
  }

  // Water: is a drop at (x, y) at an opening in the surface f (so f doesn't count there)?
  atHole(f, x, y, depth) {
    for (const e of this.active) {
      if (!e.hosts.includes(f)) continue;
      const rx = x - e.x, ry = y - e.y;
      const u = rx * e.tx + ry * e.ty;
      if (u <= -e.hw || u >= e.hw) continue;
      const s = rx * e.nx + ry * e.ny;
      if (s < depth && s > -depth) return true;
    }
    return false;
  }

  // Water drops that crossed an opening this substep (from px, py to x, y) come out of the partner.
  warpWater(fl) {
    if (!this.active.length) return;
    const { x, y, px, py, vx, vy } = fl;
    const p = {}, q = {};
    let moved = 0;
    for (let i = 0; i < fl.n; i++) {
      for (const e of this.active) {
        const s0 = (px[i] - e.x) * e.nx + (py[i] - e.y) * e.ny;
        if (s0 <= 0) continue;
        const s1 = (x[i] - e.x) * e.nx + (y[i] - e.y) * e.ny;
        if (s1 > 0) continue;
        const f = s0 / (s0 - s1);
        const ix = px[i] + (x[i] - px[i]) * f - e.x, iy = py[i] + (y[i] - py[i]) * f - e.y;
        const u = ix * e.tx + iy * e.ty;
        if (u <= -e.hw || u >= e.hw) continue;
        this.mapPoint(e, x[i], y[i], p);
        this.mapPoint(e, px[i], py[i], q);
        x[i] = p.x; y[i] = p.y; px[i] = q.x; py[i] = q.y;
        this.mapDir(e, vx[i], vy[i], p);
        vx[i] = p.x; vy[i] = p.y;
        moved++;
        break;
      }
    }
    if (moved) this.waterMoved = (this.waterMoved || 0) + moved;
  }
}

// The nearest point on the surface of a fixed thing within maxDist of (x, y), with the outward normal and the
// length of that edge (null on a round surface), or null. Used to open a portal on a wall where it is tapped.
export function surfaceNear(world, x, y, maxDist) {
  let best = null;
  world.queryBox(x - maxDist, y - maxDist, x + maxDist, y + maxDist, f => {
    const b = f.body;
    if (b.type === DYNAMIC || f.sensor || b.tag === 'portal' || b.tag === 'laser') return;
    const sh = f.shape;
    if (sh.type === 'circle') {
      const dx = x - f.wx, dy = y - f.wy, l = Math.sqrt(dx * dx + dy * dy);
      if (l < 1e-9) return;
      const d = Math.abs(l - sh.r);
      if (d <= maxDist && (!best || d < best.d)) best = { x: f.wx + dx / l * sh.r, y: f.wy + dy / l * sh.r, nx: dx / l, ny: dy / l, d, edge: null };
      return;
    }
    const wv = f.wv, wn = f.wn, n = sh.n;
    for (let i = 0; i < n; i++) {
      const ax = wv[2 * i], ay = wv[2 * i + 1], j = (i + 1) % n, bx = wv[2 * j], by = wv[2 * j + 1];
      const ex = bx - ax, ey = by - ay, l2 = ex * ex + ey * ey;
      if (l2 < 1e-12) continue;
      let t = ((x - ax) * ex + (y - ay) * ey) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const qx = ax + ex * t, qy = ay + ey * t;
      const d = Math.sqrt((x - qx) * (x - qx) + (y - qy) * (y - qy));
      if (d <= maxDist && (!best || d < best.d)) best = { x: qx, y: qy, nx: wn[2 * i], ny: wn[2 * i + 1], d, edge: Math.sqrt(l2) };
    }
  });
  return best;
}
