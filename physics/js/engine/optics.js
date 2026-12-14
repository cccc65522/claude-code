// Light: beams from laser bodies, traced against the outlines of the bodies in the world.
//
// Metal is a mirror. Glass, ice and jelly are transparent: at each surface the beam refracts by Snell's law,
// part of it reflects (Schlick's approximation of the Fresnel equations), and past the critical angle it is
// totally reflected. A white laser is traced as seven wavelengths; the refractive index depends on the
// wavelength (a Cauchy-style term, made a few times stronger than real glass so the rainbow is easy to see),
// so a prism fans white light out into a spectrum. Everything else absorbs the light.
//
// A beam that goes into the front of a linked portal comes out of the other one (portal.js). Near a black hole
// a beam bends (gravity.js): it is followed in small steps along its curved path, which is drawn as a polyline.
//
// Only arithmetic and Math.sqrt are used, so tracing is deterministic like the rest of the engine; levels can
// ask whether the beam reaches a sensor.

import { PORTAL } from './portal.js';
import { lensesOf, lensEntry, lightStep } from './gravity.js';

export const OPTICS = { maxDepth: 28, maxSegments: 700, maxBend: 1500, far: 120, minIntensity: 0.06, eps: 1e-6 };

// refractive index at 550 nm
const INDEX = { glass: 1.5, ice: 1.31, jelly: 1.36 };
const DISPERSION = 0.06; // how much the index changes across the spectrum (about three times real glass, for show)
const MIRROR = { metal: 0.92 };

// wavelength (nm) and colour
export const SPECTRUM = [[410, '#9a5cff'], [450, '#3f7bff'], [490, '#22c8ff'], [530, '#2fdc6f'], [575, '#f4e238'], [610, '#ff982c'], [660, '#ff3434']];
const RED = [[640, '#ff3b30']];

export function refractiveIndex(mat, lambda) {
  const n0 = INDEX[mat];
  if (!n0) return 0;
  const k = 550 / lambda;
  return n0 + DISPERSION * (k * k - 1);
}

export const isLaser = b => b.tag === 'laser';

// Nearest crossing of the ray p + t·d (t > tmin) with a closed outline given as points (world space).
function polyHit(pts, px, py, dx, dy, tmin, hit) {
  let best = Infinity, bnx = 0, bny = 0;
  const n = pts.length;
  // orientation, so the edge normals point outward
  let area = 0;
  for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; area += a.x * b.y - b.x * a.y; }
  const sign = area >= 0 ? 1 : -1;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const ex = b.x - a.x, ey = b.y - a.y;
    const den = dx * ey - dy * ex;
    if (den === 0) continue;
    const ax = a.x - px, ay = a.y - py;
    const t = (ax * ey - ay * ex) / den;
    const u = (ax * dy - ay * dx) / den;
    if (t > tmin && t < best && u >= 0 && u <= 1) {
      const l = Math.sqrt(ex * ex + ey * ey);
      best = t; bnx = sign * ey / l; bny = -sign * ex / l;
    }
  }
  if (best === Infinity) return false;
  hit.t = best; hit.nx = bnx; hit.ny = bny;
  return true;
}

function circleHit(cx, cy, r, px, py, dx, dy, tmin, hit) {
  const ox = px - cx, oy = py - cy;
  const b = ox * dx + oy * dy, c = ox * ox + oy * oy - r * r;
  const disc = b * b - c;
  if (disc < 0) return false;
  const s = Math.sqrt(disc);
  let t = -b - s;
  if (t <= tmin) t = -b + s;
  if (t <= tmin) return false;
  const x = px + dx * t, y = py + dy * t;
  hit.t = t; hit.nx = (x - cx) / r; hit.ny = (y - cy) / r;
  return true;
}

// World-space outline of a rigid body (box, polygon), or null when it is a circle or a drawn line.
function outline(b) {
  const s = b.shapeSpec, pts = [];
  if (s.t === 'box') {
    for (const [x, y] of [[-s.w / 2, -s.h / 2], [s.w / 2, -s.h / 2], [s.w / 2, s.h / 2], [-s.w / 2, s.h / 2]]) pts.push(b.toWorld(x, y));
  } else if (s.t === 'poly') {
    for (let i = 0; i + 1 < s.pts.length; i += 2) pts.push(b.toWorld(s.pts[i], s.pts[i + 1]));
  } else return null;
  return pts;
}

const tmpHit = { t: 0, nx: 0, ny: 0 };

// Things light can hit: rigid bodies (except jelly particles) and jelly skins. Each knows how to intersect a ray.
function targets(world) {
  const list = [];
  for (const b of world.bodies) {
    if (!b.fixtures.length || b.tag === 'jelly' || b.tag === 'portal' || b.tag === 'hole') continue;
    list.push({ body: b, mat: b.mat, cx: b.cx, cy: b.cy, r: b.extent + 0.01, kind: 'rigid' });
  }
  for (const sb of world.softBodies) {
    const pts = sb.outlinePoints();
    if (pts.length < 3) continue;
    const r = sb.particles[0].fixtures[0].shape.r;
    let cx = 0, cy = 0;
    for (const p of pts) { cx += p.x; cy += p.y; }
    cx /= pts.length; cy /= pts.length;
    // push the skin out by the particle radius, as it is drawn
    const skin = pts.map((p, i) => {
      const a = pts[(i + pts.length - 1) % pts.length], c = pts[(i + 1) % pts.length];
      let nx = c.y - a.y, ny = -(c.x - a.x);
      const l = Math.sqrt(nx * nx + ny * ny) || 1;
      return { x: p.x + nx / l * r, y: p.y + ny / l * r };
    });
    let ext = 0;
    for (const p of skin) ext = Math.max(ext, Math.sqrt((p.x - cx) * (p.x - cx) + (p.y - cy) * (p.y - cy)));
    list.push({ body: sb.particles[0], mat: sb.particles[0].mat, cx, cy, r: ext + 0.01, kind: 'soft', skin });
  }
  return list;
}

// Nearest surface along the ray before maxT; fills hit {t, nx, ny, target}. skip: a body to ignore (the laser).
function nearest(list, px, py, dx, dy, skip, hit, maxT = Infinity) {
  let best = maxT, found = null, bnx = 0, bny = 0;
  for (const tg of list) {
    if (tg.body === skip) continue;
    // bounding circle: is it near the ray at all, and not behind it?
    const ox = tg.cx - px, oy = tg.cy - py;
    const along = ox * dx + oy * dy;
    if (along < -tg.r || along - tg.r > best) continue;
    const perp = ox * dy - oy * dx;
    if (perp > tg.r || perp < -tg.r) continue;
    let ok = false;
    if (tg.kind === 'soft') ok = polyHit(tg.skin, px, py, dx, dy, OPTICS.eps, tmpHit);
    else {
      const b = tg.body, s = b.shapeSpec;
      if (s.t === 'circle') ok = circleHit(b.x, b.y, s.r, px, py, dx, dy, OPTICS.eps, tmpHit);
      else if (s.t === 'line') {
        // a drawn line: test its convex pieces (lines don't refract, see below)
        for (const f of b.fixtures) {
          let h = false;
          if (f.shape.type === 'circle') h = circleHit(f.wx, f.wy, f.shape.r, px, py, dx, dy, OPTICS.eps, tmpHit);
          else {
            const pts = [];
            for (let i = 0; i < f.shape.n; i++) pts.push({ x: f.wv[2 * i], y: f.wv[2 * i + 1] });
            h = polyHit(pts, px, py, dx, dy, OPTICS.eps, tmpHit);
          }
          if (h && tmpHit.t < best) { best = tmpHit.t; bnx = tmpHit.nx; bny = tmpHit.ny; found = tg; }
        }
        continue;
      } else ok = polyHit(outline(b), px, py, dx, dy, OPTICS.eps, tmpHit);
    }
    if (ok && tmpHit.t < best) { best = tmpHit.t; bnx = tmpHit.nx; bny = tmpHit.ny; found = tg; }
  }
  if (!found) return false;
  hit.t = best; hit.nx = bnx; hit.ny = bny; hit.target = found;
  return true;
}

// The nearest linked portal whose front the ray enters before `best`.
function portalHit(ends, px, py, dx, dy, best, hit) {
  let found = null;
  for (const e of ends) {
    const den = dx * e.nx + dy * e.ny;
    if (den >= 0) continue; // parallel, or coming at its back
    const t = ((e.x - px) * e.nx + (e.y - py) * e.ny) / den;
    if (t <= OPTICS.eps || t >= best) continue;
    const u = (px + dx * t - e.x) * e.tx + (py + dy * t - e.y) * e.ty;
    if (u <= -e.hw || u >= e.hw) continue;
    best = t; found = e;
  }
  if (!found) return false;
  hit.t = best; hit.end = found;
  return true;
}

// Trace every laser in the world. Returns {segments: [{x0, y0, x1, y1, color, i}], spots: [{x, y, color, i}],
// hits: [{body, e, through}]}: where light was absorbed (e: its share of the laser's power; a white laser's
// power is split over its colours), or went into a transparent body (through), for heating.
export function traceLasers(world) {
  const out = { segments: [], spots: [], hits: [] };
  const lasers = world.bodies.filter(isLaser);
  if (!lasers.length) return out;
  const list = targets(world);
  const hit = { t: 0, nx: 0, ny: 0, target: null };
  const portals = world.portals;
  if (portals) portals.update();
  const ends = portals ? portals.active : [];
  const ph = { t: 0, end: null }, mp = {}, md = {};
  const lenses = lensesOf(world), ray = { x: 0, y: 0, vx: 0, vy: 0 };
  let stack = null, budget = null;
  // Follow a beam from (x, y) along (dx, dy) through the black holes' pull, as a polyline, until it falls in,
  // leaves their reach (then it goes on straight), or is about to meet a surface or a portal (then it goes on
  // straight from the last point, and the ordinary tracing finds what it meets).
  const bent = (x, y, dx, dy, I, depth, skip, color, lambda) => {
    ray.x = x; ray.y = y; ray.vx = dx; ray.vy = dy;
    const pts = [x, y];
    let fate = null;
    for (let n = 0; n < OPTICS.maxBend; n++) {
      const x0 = ray.x, y0 = ray.y;
      fate = lightStep(lenses, ray);
      if (fate === 'in') break;
      let cx = ray.x - x0, cy = ray.y - y0;
      const len = Math.sqrt(cx * cx + cy * cy);
      cx /= len; cy /= len;
      const any = nearest(list, x0, y0, cx, cy, skip, hit, len);
      const lim = any ? hit.t + (hit.target.body.type === 2 ? 0 : PORTAL.laserSlack) : len;
      if (any || (ends.length && portalHit(ends, x0, y0, cx, cy, lim, ph))) {
        stack.push([x0, y0, cx, cy, I, null, depth + 1, skip, true]);
        fate = 'hit';
        break;
      }
      pts.push(ray.x, ray.y);
      skip = null;
      if (fate === 'out') break;
    }
    const k = pts.length;
    if (k >= 4) {
      out.segments.push({ x0: pts[0], y0: pts[1], x1: pts[k - 2], y1: pts[k - 1], pts, color, i: I, lambda });
      budget.n++;
    }
    if (fate === 'out' && depth < OPTICS.maxDepth) {
      const v = Math.sqrt(ray.vx * ray.vx + ray.vy * ray.vy);
      stack.push([ray.x, ray.y, ray.vx / v, ray.vy / v, I, null, depth + 1, null, false]);
    }
  };
  for (const L of lasers) {
    const sp = L.shapeSpec, half = (sp.w || 0.6) / 2;
    const o = L.toWorld(half + 0.02, 0);
    const dx = L.c, dy = L.s;
    const colours = L.beam === 'white' ? SPECTRUM : RED;
    const power = 1 / colours.length;
    budget = { n: 0 };
    for (const [lambda, color] of colours) {
      const intensity = 1;
      // a stack of rays still to trace: [x, y, dx, dy, intensity, inside target, depth, skip, straight (no
      // bending before its first surface: the last stretch of a bent beam, which was found to end on one)]
      stack = [[o.x, o.y, dx, dy, intensity, null, 0, L, false]];
      while (stack.length && budget.n < OPTICS.maxSegments) {
        const [px, py, rx, ry, I, inside, depth, skip, straight] = stack.pop();
        const any = nearest(list, px, py, rx, ry, skip, hit);
        // a portal in front of the first surface (or on it: the surface a portal sits on doesn't block it)
        const limit = !any ? Infinity : hit.t + (hit.target.body.type === 2 ? 0 : PORTAL.laserSlack);
        const port = ends.length && !inside && portalHit(ends, px, py, rx, ry, limit, ph);
        // a black hole's pull before that: follow the bent path
        if (lenses.length && !inside && !straight) {
          const tl = lensEntry(lenses, px, py, rx, ry);
          if (tl < (port ? ph.t : any ? hit.t : Infinity)) {
            if (tl > 0) {
              out.segments.push({ x0: px, y0: py, x1: px + rx * tl, y1: py + ry * tl, color, i: I, lambda });
              budget.n++;
            }
            bent(px + rx * tl, py + ry * tl, rx, ry, I, depth, skip, color, lambda);
            continue;
          }
        }
        if (port) {
          const e = ph.end, hx = px + rx * ph.t, hy = py + ry * ph.t;
          out.segments.push({ x0: px, y0: py, x1: hx, y1: hy, color, i: I, lambda });
          budget.n++;
          if (depth >= OPTICS.maxDepth) continue;
          portals.mapPoint(e, hx, hy, mp);
          portals.mapDir(e, rx, ry, md);
          const o = e.other;
          stack.push([mp.x + o.nx * 1e-4, mp.y + o.ny * 1e-4, md.x, md.y, I, null, depth + 1, null]);
          continue;
        }
        if (!any) {
          out.segments.push({ x0: px, y0: py, x1: px + rx * OPTICS.far, y1: py + ry * OPTICS.far, color, i: I, lambda });
          budget.n++;
          continue;
        }
        const hx = px + rx * hit.t, hy = py + ry * hit.t;
        out.segments.push({ x0: px, y0: py, x1: hx, y1: hy, color, i: I, lambda });
        budget.n++;
        if (depth >= OPTICS.maxDepth) continue;
        const tg = hit.target;
        // normal facing against the incoming ray
        let nx = hit.nx, ny = hit.ny;
        let cosi = -(rx * nx + ry * ny);
        if (cosi < 0) { nx = -nx; ny = -ny; cosi = -cosi; }
        const rflx = rx + 2 * cosi * nx, rfly = ry + 2 * cosi * ny;
        const mirror = MIRROR[tg.mat];
        if (mirror) {
          if (I * mirror > OPTICS.minIntensity) stack.push([hx, hy, rflx, rfly, I * mirror, inside, depth + 1, null]);
          continue;
        }
        const n2mat = tg.body.shapeSpec.t === 'line' && tg.kind === 'rigid' ? 0 : refractiveIndex(tg.mat, lambda);
        if (!n2mat) {
          out.spots.push({ x: hx, y: hy, color, i: I });
          out.hits.push({ body: tg.body, e: I * power, through: false });
          continue;
        }
        const exiting = inside === tg;
        if (!exiting) out.hits.push({ body: tg.body, e: I * power, through: true });
        const n1 = exiting ? n2mat : inside ? refractiveIndex(inside.mat, lambda) : 1;
        const n2 = exiting ? 1 : n2mat;
        const eta = n1 / n2;
        const k = 1 - eta * eta * (1 - cosi * cosi);
        if (k < 0) {
          // total internal reflection
          if (I > OPTICS.minIntensity) stack.push([hx, hy, rflx, rfly, I * 0.98, inside, depth + 1, null]);
          continue;
        }
        const r0 = ((n1 - n2) / (n1 + n2)) * ((n1 - n2) / (n1 + n2));
        const m = 1 - cosi, m2 = m * m;
        const R = r0 + (1 - r0) * m2 * m2 * m;
        const tx = eta * rx + (eta * cosi - Math.sqrt(k)) * nx, ty = eta * ry + (eta * cosi - Math.sqrt(k)) * ny;
        if (I * (1 - R) > OPTICS.minIntensity) stack.push([hx, hy, tx, ty, I * (1 - R), exiting ? null : tg, depth + 1, null]);
        if (I * R > OPTICS.minIntensity) stack.push([hx, hy, rflx, rfly, I * R, inside, depth + 1, null]);
      }
    }
  }
  return out;
}

// Does any part of the light (bright enough) pass through the rectangle {x, y, w, h}?
export function beamThrough(trace, r, minI = 0.2) {
  const x0 = r.x - r.w / 2, x1 = r.x + r.w / 2, y0 = r.y - r.h / 2, y1 = r.y + r.h / 2;
  // Liang–Barsky clip of a segment against the rectangle
  const crosses = (ax, ay, bx, by) => {
    let t0 = 0, t1 = 1;
    const dx = bx - ax, dy = by - ay;
    for (const [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]]) {
      if (p === 0) { if (q < 0) return false; continue; }
      const t = q / p;
      if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
    }
    return t0 <= t1;
  };
  for (const s of trace.segments) {
    if (s.i < minI) continue;
    if (s.pts) {
      for (let k = 0; k + 3 < s.pts.length; k += 2) if (crosses(s.pts[k], s.pts[k + 1], s.pts[k + 2], s.pts[k + 3])) return true;
    } else if (crosses(s.x0, s.y0, s.x1, s.y1)) return true;
  }
  return false;
}
