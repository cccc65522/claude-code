// Heat and fire. Every body has a heat level; what heat does depends on the material:
//
//   wood, rope   catch fire past an ignition level, burn for a while (longer for bigger pieces) and are gone;
//   balloon      pops;
//   tnt          lights a short fuse and then explodes (blast.js): the blast throws things, shatters glass, lights
//                wood and sets off other TNT nearby a moment later, so charges go off one after another;
//   ice          melts: it shrinks and turns into real water particles (about as much water as there was ice);
//   the rest     doesn't care (stone, metal, glass, rubber, jelly).
//
// Heat comes from fire (to whatever touches a burning body, is joined to it, or is in the flames above it),
// from lasers (where a beam is absorbed; ice takes some of the beam that passes through it) and from the fire
// tool. Things that aren't burning cool down. Water that touches something hot boils off as steam and takes
// heat with it, so pouring water puts a fire out; wet wood doesn't catch fire. Only moving (non-fixed) bodies
// react: fixed things are scenery.
//
// Like the rest of the engine this is plain arithmetic on the bodies in a fixed order, so it is deterministic.

import { DYNAMIC } from './world.js';
import { traceLasers } from './optics.js';
import { shapesFor } from './scene.js';
import { material } from './materials.js';
import { WATER } from './fluid.js';
import { blast } from './blast.js';

// ignite: heat level at which it catches fire; burn: [a, b] → burns for a + b·√area seconds
export const THERMAL = {
  wood: { ignite: 1, burn: [2.5, 5] },
  rope: { ignite: 0.45, burn: [0.9, 0] },
  balloon: { pop: 0.35 },
  tnt: { ignite: 0.6, burn: [0.7, 0], blast: true }, // its "burning" is the fuse
  ice: { melt: true }
};

export const HEAT = {
  flame: 3, // heat level of a burning body
  regrow: 1, // per second: a fire recovers from a few drops of water
  touch: 0.7, // per second, to things touching a fire
  rise: 0.6, // per second, to things in the flames above a fire (or right beside it)
  riseHeight: 0.7, // m
  side: 0.15, // m
  joint: 1.5, // per second, along joints (a rope burns from link to link)
  cool: 0.35, // fraction of its heat a body loses per second
  laser: 1.6, // per second from a full-strength beam
  iceAbsorb: 0.4, // fraction of a beam's heat that ice keeps when the beam passes into it
  torch: 4, // per second from the fire tool
  hot: 0.05, // above this, water touching the body cools it
  steam: 0.3, // heat one drop of water takes away when it boils off (a steady drip puts a fire out slowly, pouring at once)
  boil: 0.5, // drops only boil off things hotter than this (or burning)
  maxBoil: 8, // drops boiled off one body per step
  melt: 0.25, // m² of ice melted per unit of heat
  shrinkStep: 0.08, // ice shrinks in steps of this fraction of its area (at least minStep)
  minStep: 0.012, // m²
  minIce: 0.02, // m²: smaller ice melts away completely
  blast: 1.6, // heat a blast gives at its centre (less further out): wood close to it catches fire
  iceShock: 0.3, // ice takes this fraction of it
  chain: 0.05, // s: TNT reached by a blast goes off this long after it at the least…
  chainSpread: 0.2 // …plus this much more at the edge of the blast
};

// How big a bang a piece of TNT makes: radius R (m) and strength P (see blast.js), growing with its size.
export function blastOf(b) {
  const s = Math.min(1.5, Math.sqrt(specArea(b.shapeSpec)));
  return { R: 2 + 3 * s, P: 6 + 6 * s };
}

export const reacts = b => b.type === DYNAMIC && !!THERMAL[b.mat] && b.tag !== 'laser';
export const flammable = b => reacts(b) && !!THERMAL[b.mat].ignite;

// Area of a shape spec (m²).
export function specArea(s) {
  switch (s.t) {
    case 'circle': return Math.PI * s.r * s.r;
    case 'box': return s.w * s.h;
    case 'poly': {
      let a = 0;
      const p = s.pts, n = p.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        a += p[2 * i] * p[2 * j + 1] - p[2 * j] * p[2 * i + 1];
      }
      return Math.abs(a) / 2;
    }
    case 'line': {
      let l = 0;
      for (let i = 2; i + 1 < s.pts.length; i += 2) {
        const dx = s.pts[i] - s.pts[i - 2], dy = s.pts[i + 1] - s.pts[i - 1];
        l += Math.sqrt(dx * dx + dy * dy);
      }
      return l * s.w;
    }
    default: return 0;
  }
}

// How long a flammable body burns in total.
export function fuelOf(b) {
  const th = THERMAL[b.mat];
  return th && th.burn ? th.burn[0] + th.burn[1] * Math.sqrt(specArea(b.shapeSpec)) : 0;
}

export class Heat {
  constructor(world) {
    this.world = world;
    this.events = []; // this step: {kind: 'ignite'|'out'|'burnt'|'pop'|'steam', x, y, size}
    this.active = false; // is anything warming up, burning or melting?
    this.boiling = new Map(); // water particle → hot body it touched (filled by the fluid during its step)
    this.stamp = 0;
  }

  // Called by the fluid: particle i touched body b, which is hot.
  touch(i, b) {
    if (!this.boiling.has(i)) this.boiling.set(i, b);
  }

  // Heat from outside (the fire tool), applied in the next step.
  kick(b, amount) {
    if (!reacts(b)) return false;
    b.gain += amount;
    if (b.gain > 0) b.hot = true;
    this.active = true;
    return true;
  }

  // Set a flammable body on fire at once.
  ignite(b) {
    if (!flammable(b)) return this.kick(b, HEAT.flame);
    if (b.fuel === null) b.fuel = fuelOf(b);
    if (b.fuel <= 0) return false;
    b.heat = HEAT.flame;
    if (!b.burning) {
      b.burning = true;
      this.event('ignite', b);
    }
    b.hot = true;
    this.active = true;
    this.world.wake(b);
    return true;
  }

  event(kind, b, x, y, r) {
    if (this.events.length > 64) return;
    const bb = b.bounds();
    const e = { kind, x: x ?? (bb.minX + bb.maxX) / 2, y: y ?? (bb.minY + bb.maxY) / 2, size: Math.max(bb.maxX - bb.minX, bb.maxY - bb.minY), mat: b.mat };
    if (r) e.r = r;
    this.events.push(e);
  }

  // The heat of a blast (blast().reached): lights wood and ropes near it, pops balloons, melts a little ice,
  // and sets off other TNT, sooner the closer it was.
  shock(reached) {
    for (const { body: b, t } of reached) {
      if (!b.world || !reacts(b)) continue;
      const th = THERMAL[b.mat];
      if (th.blast) {
        if (!b.burning && !this.ignite(b)) continue;
        b.fuel = Math.min(b.fuel, HEAT.chain + HEAT.chainSpread * (1 - t));
        continue;
      }
      b.gain += HEAT.blast * t * (th.melt ? HEAT.iceShock : 1);
      b.hot = true;
      this.active = true;
    }
  }

  // TNT whose fuse has run out: it's gone, and everything around it feels the blast.
  detonate(b) {
    if (!b.world) return;
    const world = this.world, { R, P } = blastOf(b), x = b.cx, y = b.cy;
    this.event('blast', b, x, y, R);
    world.wakeNeighbours(b);
    world.destroyBody(b);
    this.shock(blast(world, x, y, R, P).reached);
  }

  step(dt) {
    const world = this.world, bodies = world.bodies;
    this.events.length = 0;
    let reactive = 0, lasers = 0, warm = 0;
    for (const b of bodies) {
      if (b.tag === 'laser') lasers++;
      else if (reacts(b)) {
        reactive++;
        if (b.burning || b.heat > 0 || b.gain > 0 || b.melt > 0) warm++;
      }
    }
    const beams = lasers > 0 && reactive > 0;
    if (!warm && !beams && !this.boiling.size) {
      this.active = false;
      return;
    }
    let active = false;

    // water on hot things: drops boil off (cooling the body) or, on merely warm things, just cool them
    if (this.boiling.size) {
      const fl = world.fluid, gone = [];
      for (const [i, b] of this.boiling) {
        if (!b.world || i >= fl.n) continue;
        if (b.burning || b.heat > HEAT.boil) {
          if ((b.boiled = (b.boiled || 0) + 1) > HEAT.maxBoil) continue;
          b.heat -= HEAT.steam;
          gone.push(i);
          if (gone.length % 3 === 1) this.event('steam', b, fl.x[i], fl.y[i]);
        } else b.heat = 0;
      }
      this.boiling.clear();
      gone.sort((a, b) => b - a);
      for (const i of gone) fl.remove(i);
      for (const b of bodies) b.boiled = 0;
      if (gone.length) active = true;
    }

    // fire spreads: to what touches it, what is joined to it, and what is in the flames above it
    for (const F of bodies) {
      if (!F.burning) continue;
      const give = (b, rate) => {
        if (b === F || b.heatStamp === this.stamp || !reacts(b)) return;
        b.heatStamp = this.stamp;
        b.gain += rate * dt;
      };
      this.stamp++;
      for (const c of F.contacts) if (c.touching) give(c.bA === F ? c.bB : c.bA, HEAT.touch);
      this.stamp++;
      // through what holds things together (not a rope's end-to-end length limit, a spring or a drag)
      for (const j of F.joints) if (j.kind === 'pin' || j.kind === 'weld' || j.kind === 'rod') give(j.bodyA === F ? j.bodyB : j.bodyA, HEAT.joint);
      this.stamp++;
      const bb = F.bounds();
      world.queryBox(bb.minX - HEAT.side, bb.minY, bb.maxX + HEAT.side, bb.maxY + HEAT.riseHeight, f => give(f.body, HEAT.rise));
    }

    // lasers: heat where the light is absorbed, and a little in ice it passes through
    if (beams) {
      for (const h of traceLasers(world).hits) {
        const b = h.body;
        if (!reacts(b)) continue;
        if (h.through && !THERMAL[b.mat].melt) continue;
        b.gain += HEAT.laser * h.e * (h.through ? HEAT.iceAbsorb : 1) * dt;
      }
    }

    // update every reacting body
    const burnt = [], popped = [], melting = [], blasts = [];
    for (const b of bodies) {
      if (!reacts(b)) continue;
      const th = THERMAL[b.mat], g = b.gain;
      b.gain = 0;
      if (th.melt) {
        b.heat = 0;
        if (g > 0) {
          b.melt += g * HEAT.melt;
          active = true;
          const area = specArea(b.shapeSpec);
          if (b.melt >= Math.max(HEAT.minStep, area * HEAT.shrinkStep) || area - b.melt < HEAT.minIce) melting.push(b);
        }
        b.hot = false;
        continue;
      }
      if (th.pop) {
        b.heat += g - b.heat * HEAT.cool * dt;
        if (b.heat < 1e-4) b.heat = 0;
        if (b.heat >= th.pop) popped.push(b);
        if (b.heat > 0) active = true;
        b.hot = b.heat > HEAT.hot;
        continue;
      }
      if (b.burning) {
        b.heat += HEAT.regrow * dt + g;
        if (b.heat > HEAT.flame) b.heat = HEAT.flame;
        b.fuel -= dt;
        if (b.heat < th.ignite) {
          b.burning = false;
          this.event('out', b);
        } else if (b.fuel <= 0) (th.blast ? blasts : burnt).push(b);
        active = true;
      } else {
        b.heat += g - b.heat * HEAT.cool * dt;
        if (b.heat < 1e-4) b.heat = 0;
        if (b.heat >= th.ignite) {
          if (b.fuel === null) b.fuel = fuelOf(b);
          if (b.fuel > 0) {
            b.burning = true;
            b.heat = Math.max(b.heat, th.ignite + 0.5);
            this.event('ignite', b);
          }
        }
        if (b.heat > 0) active = true;
      }
      b.hot = b.burning || b.heat > HEAT.hot;
    }

    for (const b of melting) this.meltIce(b);
    for (const b of popped) {
      this.event('pop', b);
      world.destroyBody(b);
    }
    for (const b of burnt) {
      this.event('burnt', b);
      // a rope that burns through no longer holds: drop its end-to-end length limit too
      if (b.ropeId) for (const j of world.joints.slice()) if (j.ropeId === b.ropeId && j.kind === 'rope') world.destroyJoint(j);
      world.destroyBody(b);
    }
    for (const b of blasts) this.detonate(b);
    this.active = active || melting.length > 0 || popped.length > 0 || burnt.length > 0 || blasts.length > 0;
  }

  // Ice that has taken enough heat shrinks (about its centre of mass, so joints stay where they were on it) and
  // the melted part becomes water around it.
  meltIce(b) {
    const world = this.world, area = specArea(b.shapeSpec);
    const left = area - b.melt;
    const melted = left < HEAT.minIce ? area : b.melt;
    b.melt = 0;
    b.meltSeq = (b.meltSeq || 0) + 1;
    const fl = world.fluid;
    const drops = melted * material('ice').density / fl.mass + (b.waterDebt || 0);
    let n = Math.floor(drops);
    b.waterDebt = drops - n;
    world.wakeNeighbours(b);
    world.wake(b);
    if (melted === area) {
      this.pour(b, n, true);
      world.destroyBody(b);
      return;
    }
    rescale(world, b, Math.sqrt(left / area));
    if (!b.world) return;
    b.waterDebt += n - this.pour(b, n, false);
  }

  // Put n drops of water just outside the body's outline, moving with it. Returns how many fit.
  pour(b, n, whole) {
    if (n <= 0) return 0;
    const world = this.world, fl = world.fluid;
    const off = WATER.radius + 0.02;
    // perimeter of every convex piece, walked at even spacing from a phase that changes each time
    const edges = [];
    let total = 0;
    for (const f of b.fixtures) {
      const s = f.shape;
      if (s.type === 'circle') {
        const k = 12;
        for (let i = 0; i < k; i++) {
          // a 12-gon, by rotating (1, 0) with exact steps of 30°
          const c0 = CIRCLE[i], c1 = CIRCLE[(i + 1) % k];
          const ax = f.wx + c0[0] * s.r, ay = f.wy + c0[1] * s.r, bx = f.wx + c1[0] * s.r, by = f.wy + c1[1] * s.r;
          const nx = (c0[0] + c1[0]) / 2, ny = (c0[1] + c1[1]) / 2, l = Math.sqrt(nx * nx + ny * ny);
          const len = Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay));
          edges.push([ax, ay, bx, by, nx / l, ny / l, len]);
          total += len;
        }
      } else {
        for (let i = 0; i < s.n; i++) {
          const j = (i + 1) % s.n;
          const ax = f.wv[2 * i], ay = f.wv[2 * i + 1], bx = f.wv[2 * j], by = f.wv[2 * j + 1];
          const len = Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay));
          edges.push([ax, ay, bx, by, f.wn[2 * i], f.wn[2 * i + 1], len]);
          total += len;
        }
      }
    }
    if (!(total > 0)) return 0;
    const tries = Math.max(3 * n, 8), gap = total / tries;
    const phase = b.meltSeq * 0.618034;
    let d = (phase - Math.floor(phase)) * gap, e = 0, along = 0, placed = 0;
    for (let k = 0; k < tries && placed < n; k++, d += gap) {
      while (e < edges.length && along + edges[e][6] < d) { along += edges[e][6]; e++; }
      if (e >= edges.length) break;
      const [ax, ay, bx, by, nx, ny, len] = edges[e];
      const t = len > 0 ? (d - along) / len : 0;
      const x = ax + (bx - ax) * t + nx * off, y = ay + (by - ay) * t + ny * off;
      // not inside anything (including the rest of the ice, unless it is about to go)
      if (world.bodiesAt(x, y, o => !whole || o !== b).length) continue;
      const rx = x - b.cx, ry = y - b.cy;
      if (!fl.add(x, y, b.vx - b.w * ry + nx * 0.3, b.vy + b.w * rx + ny * 0.3)) break;
      placed++;
    }
    return placed;
  }
}

// (cos, sin) of k·30°, exact to the last bit on every machine
const R3 = Math.sqrt(3) / 2;
const CIRCLE = [[1, 0], [R3, 0.5], [0.5, R3], [0, 1], [-0.5, R3], [-R3, 0.5], [-1, 0], [-R3, -0.5], [-0.5, -R3], [0, -1], [0.5, -R3], [R3, -0.5]];

// Scale a body's shape by s about its centre of mass, keeping its material, motion and joints.
export function rescale(world, b, s) {
  const sp = b.shapeSpec, cx = b.lcx, cy = b.lcy;
  let spec;
  if (sp.t === 'circle') spec = { t: 'circle', r: sp.r * s };
  else if (sp.t === 'box') spec = { t: 'box', w: sp.w * s, h: sp.h * s };
  else {
    const pts = sp.pts.map((v, i) => (i % 2 === 0 ? cx + (v - cx) * s : cy + (v - cy) * s));
    spec = sp.t === 'line' ? { t: 'line', pts, w: sp.w * s } : { t: 'poly', pts };
  }
  const shapes = shapesFor(spec);
  if (!shapes.length) { world.destroyBody(b); return; }
  const f0 = b.fixtures[0];
  const def = { density: f0.density, friction: f0.friction, restitution: f0.restitution, group: f0.group };
  for (const c of b.contacts.slice()) world.destroyContact(c);
  for (const f of b.fixtures) world.removeProxy(f);
  b.fixtures = [];
  b.shapeSpec = spec;
  for (const sh of shapes) b.addFixture(sh, def);
  // joint anchors on the body move in with its surface
  for (const j of b.joints) {
    if (j.bodyA === b) j.localA = { x: cx + (j.localA.x - cx) * s, y: cy + (j.localA.y - cy) * s };
    if (j.bodyB === b) j.localB = { x: cx + (j.localB.x - cx) * s, y: cy + (j.localB.y - cy) * s };
  }
  world.wake(b);
}
