import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SceneBuilder } from '../../js/engine/build.js';
import { buildWorld, saveScene } from '../../js/engine/scene.js';
import { GRAVITY, planetGm, holeGm, orbitSpeed, lensesOf, lightStep, lensEntry } from '../../js/engine/gravity.js';
import { traceLasers, beamThrough } from '../../js/engine/optics.js';
import { demo } from '../../js/engine/demos.js';
import { run, close } from './helpers.js';

const FIXED = { m: 'stone', fixed: true };
const space = b => buildWorld(b.scene({ g: [0, 0] }));
const ofTag = (w, tag) => w.bodies.filter(b => b.tag === tag);

test('gm: a planet pulls g at its surface, a black hole 120 per metre of horizon', () => {
  assert.equal(planetGm(2), 40);
  assert.equal(planetGm(1, 5), 5);
  assert.equal(holeGm(0.5), 60);
  const b = new SceneBuilder();
  b.planet(0, 0, 2, 10, FIXED);
  const w = space(b);
  const g = { x: 0, y: 0 };
  w.gravitation.pullAt(3, 0, g);
  assert.ok(close(g.x, -40 / 9, 1e-9) && g.y === 0, `pull at 3 m: ${g.x}`);
  w.gravitation.pullAt(0, 1, g); // inside it falls off linearly
  assert.ok(close(g.y, -5, 1e-9), `pull 1 m inside: ${g.y}`);
});

test('a moon on a circular orbit stays on it: radius, energy and angular momentum hold for three turns', () => {
  const b = new SceneBuilder();
  b.planet(0, 0, 1, 10, FIXED); // gm 10
  const v = Math.sqrt(10 / 5);
  b.ball(5, 0, 0.1, { m: 'stone', v: [0, v] });
  const w = space(b);
  const moon = w.bodies[1];
  const L0 = 5 * v, E0 = v * v / 2 - 10 / 5;
  let rMin = Infinity, rMax = 0;
  const turns = Math.round(3 * 2 * Math.PI * 5 / v * 60);
  for (let i = 0; i < turns; i++) {
    w.step(1 / 60);
    const r = Math.hypot(moon.cx, moon.cy);
    rMin = Math.min(rMin, r); rMax = Math.max(rMax, r);
  }
  assert.ok(moon.awake, 'drifting in a field, it never falls asleep');
  assert.ok(rMin > 4.95 && rMax < 5.05, `radius ${rMin.toFixed(3)}..${rMax.toFixed(3)}`);
  const L = moon.cx * moon.vy - moon.cy * moon.vx, E = (moon.vx ** 2 + moon.vy ** 2) / 2 - 10 / Math.hypot(moon.cx, moon.cy);
  assert.ok(close(L, L0, 1e-3), `angular momentum ${L} vs ${L0}`);
  assert.ok(close(E, E0, 2e-3), `energy ${E} vs ${E0}`);
});

test('two free planets circle each other: momentum stays zero and the centre of mass stays put', () => {
  const b = new SceneBuilder();
  // gm 2.5 each, 4 m apart: a circular orbit is ±0.56 m/s, so ±0.5 is a bound, slightly eccentric pair
  b.planet(-2, 0, 0.5, 10, { v: [0, -0.5] });
  b.planet(2, 0, 0.5, 10, { v: [0, 0.5] });
  const w = space(b);
  const [A, B] = w.bodies;
  const com = () => [(A.mass * A.cx + B.mass * B.cx) / (A.mass + B.mass), (A.mass * A.cy + B.mass * B.cy) / (A.mass + B.mass)];
  run(w, 10);
  const p = [A.mass * A.vx + B.mass * B.vx, A.mass * A.vy + B.mass * B.vy];
  assert.ok(Math.abs(p[0]) < 1e-9 && Math.abs(p[1]) < 1e-9, `momentum ${p}`);
  const c = com();
  assert.ok(Math.abs(c[0]) < 1e-9 && Math.abs(c[1]) < 1e-9, `centre of mass ${c}`);
  const d = Math.hypot(A.cx - B.cx, A.cy - B.cy);
  assert.ok(d > 1 && d < 8, `still a pair: ${d.toFixed(2)} m apart`);
});

test('a box resting on a floating planet doesn’t push it away; at rest, both fall asleep', () => {
  const b = new SceneBuilder();
  b.planet(0, 0, 1.5, 10);
  b.box(0, 1.8, 0.6, 0.6, { m: 'wood' });
  const w = space(b);
  const [P, B] = w.bodies;
  const m = P.mass + B.mass, c0 = [(P.mass * P.cx + B.mass * B.cx) / m, (P.mass * P.cy + B.mass * B.cy) / m];
  run(w, 6);
  const c = [(P.mass * P.cx + B.mass * B.cx) / m, (P.mass * P.cy + B.mass * B.cy) / m];
  assert.ok(Math.hypot(c[0] - c0[0], c[1] - c0[1]) < 1e-3, `centre of mass moved ${c} from ${c0}`);
  assert.ok(close(Math.hypot(B.cx - P.cx, B.cy - P.cy), 1.8, 0.03), 'the box sits on the surface');
  assert.ok(!B.awake && !P.awake, 'asleep');
});

test('far from a planet a body keeps drifting in (pulled harder than GRAVITY.float, touching nothing)', () => {
  const b = new SceneBuilder();
  b.planet(0, 0, 1, 10, FIXED);
  b.ball(15, 0, 0.2, { m: 'wood' }); // pulled 10/225 = 0.044 m/s²
  const w = space(b);
  const ball = w.bodies[1];
  assert.ok(10 / 225 > GRAVITY.float);
  run(w, 10);
  assert.ok(ball.awake, 'still awake');
  assert.ok(ball.cx < 14, `drifted in to ${ball.cx.toFixed(2)}`);
});

test('water in weightlessness falls sideways onto a planet, runs round it both ways and clings to it', () => {
  const b = new SceneBuilder();
  b.planet(0, 0, 2, 10, FIXED);
  b.water(3.5, -0.5, 4.3, 0.5);
  const w = space(b);
  const n0 = w.fluid.n;
  run(w, 5);
  const fl = w.fluid;
  assert.equal(fl.n, n0);
  let off = 0, back = 0;
  const sectors = new Set();
  for (let i = 0; i < fl.n; i++) {
    const r = Math.hypot(fl.x[i], fl.y[i]);
    if (r < 1.95 || r > 2.8) off++;
    if (fl.x[i] < 0) back++;
    sectors.add(Math.floor((Math.atan2(fl.y[i], fl.x[i]) + Math.PI) / (Math.PI / 4)));
  }
  assert.equal(off, 0, 'every drop lies on the surface');
  assert.ok(sectors.size >= 5, `spread over ${sectors.size} of 8 sectors`);
  assert.ok(back > n0 / 2, `${back} of ${n0} drops ran round to the far side`);
});

test('a black hole swallows a ball and water that fall in, and says so', () => {
  const b = new SceneBuilder();
  b.hole(0, 2, 0.4, FIXED);
  b.ball(0.3, 5, 0.25, { m: 'rubber' });
  b.water(-0.6, 3.5, 0.6, 4);
  const w = buildWorld(b.scene());
  const n0 = w.fluid.n;
  const events = [];
  run(w, 3, () => { events.push(...w.gravitation.events); });
  const swallow = events.filter(e => e.kind === 'swallow');
  assert.equal(swallow.length, 1);
  assert.equal(swallow[0].body.shapeSpec.t, 'circle');
  assert.ok(swallow[0].speed > 3, `fell in at ${swallow[0].speed.toFixed(2)} m/s`);
  assert.equal(w.bodies.length, 1, 'only the hole is left');
  const drops = events.filter(e => e.kind === 'drops').reduce((s, e) => s + e.n, 0);
  assert.ok(drops > n0 * 0.8 && drops + w.fluid.n === n0, `${drops} of ${n0} drops swallowed`);
});

test('a free black hole moves on with what it swallows, as if the two stuck together', () => {
  const b = new SceneBuilder();
  b.hole(0, 0, 0.5);
  b.ball(4, 0, 0.2, { m: 'stone', v: [-3, 0.4] });
  const w = space(b);
  const [H, ball] = w.bodies;
  const p0 = [H.mass * H.vx + ball.mass * ball.vx, H.mass * H.vy + ball.mass * ball.vy];
  run(w, 4);
  assert.ok(!ball.world, 'swallowed');
  // the pulls are equal and opposite until then, so the pair's momentum is what it started with
  const m = H.mass + ball.mass;
  assert.ok(close(m * H.vx, p0[0], 1e-9) && close(m * H.vy, p0[1], 1e-9), `momentum ${m * H.vx}, ${m * H.vy} vs ${p0}`);
});

test('no stable orbit closer than three horizons: just inside it a slightly slow orbit plunges, outside it holds', () => {
  const orbit = (r) => {
    const b = new SceneBuilder();
    b.hole(0, 0, 0.5, FIXED);
    b.ball(r, 0, 0.05, { m: 'stone' });
    const w = space(b);
    const ball = w.bodies[1];
    ball.vy = orbitSpeed(w.bodies[0], r) * 0.98;
    let rMin = r;
    run(w, 20, () => { if (!ball.world) return false; rMin = Math.min(rMin, Math.hypot(ball.cx, ball.cy)); });
    return { gone: !ball.world, rMin };
  };
  const inner = orbit(1.35), outer = orbit(2.5);
  assert.ok(inner.gone, 'at 2.7 horizons: falls in');
  assert.ok(!outer.gone && outer.rMin > 2, `at 5 horizons: stays out (closest ${outer.rMin.toFixed(2)} m)`);
});

test('light: rays aimed close are captured, ones further out bend towards the hole and go on', () => {
  const lenses = [{ x: 0, y: 0, r: 0.5, L: 0.5 * GRAVITY.lens }];
  const shoot = bImpact => {
    const t = lensEntry(lenses, -20, bImpact, 1, 0);
    const s = { x: -20 + t, y: bImpact, vx: 1, vy: 0 };
    for (let n = 0; n < 20000; n++) {
      const fate = lightStep(lenses, s);
      if (fate) return { fate, angle: Math.atan2(s.vy, s.vx) * 180 / Math.PI };
    }
    return { fate: 'stuck' };
  };
  assert.equal(lensEntry(lenses, 0, 3, 1, 0), 0, 'inside the reach: enters at once');
  assert.equal(lensEntry(lenses, -20, 7, 1, 0), Infinity, 'passing outside the reach: never enters');
  assert.equal(shoot(1).fate, 'in');
  assert.equal(shoot(1.2).fate, 'in');
  const far = shoot(2), farther = shoot(3);
  assert.equal(far.fate, 'out');
  assert.ok(far.angle < -20 && far.angle > -45, `b = 4 R deflects ${far.angle.toFixed(1)}°`);
  assert.ok(farther.angle < -5 && farther.angle > far.angle, `b = 6 R deflects less: ${farther.angle.toFixed(1)}°`);
});

test('a laser beam past a black hole is traced as a bent polyline, and still counts where it goes', () => {
  const b = new SceneBuilder();
  b.hole(0, 0, 0.5, FIXED);
  b.add({ shape: { t: 'box', w: 0.6, h: 0.26 }, x: -9, y: 3, a: 0, m: 'metal', tag: 'laser', beam: 'red', fixed: true });
  b.add({ shape: { t: 'box', w: 0.6, h: 0.26 }, x: -9, y: 0.4, a: 0, m: 'metal', tag: 'laser', beam: 'red', fixed: true });
  const w = buildWorld(b.scene({ g: [0, 0] }));
  assert.equal(lensesOf(w).length, 1);
  const trace = traceLasers(w);
  const bentSegs = trace.segments.filter(s => s.pts);
  assert.equal(bentSegs.length, 2);
  const [high, low] = bentSegs.sort((p, q) => q.y0 - p.y0);
  // the high beam comes out of the reach heading down and right; the low one ends at the horizon
  const k = high.pts.length;
  assert.ok(high.pts[k - 2] > 0 && high.pts[k - 1] < 3, 'bent down');
  const lastLow = [low.pts[low.pts.length - 2], low.pts[low.pts.length - 1]];
  assert.ok(Math.hypot(...lastLow) < 0.6, `the low beam falls in at ${lastLow.map(v => v.toFixed(2))}`);
  // straight on from where the high beam leaves
  const tail = trace.segments.find(s => !s.pts && s.x0 > 0);
  assert.ok(tail && tail.y1 < tail.y0, 'goes on straight, downwards');
  // beamThrough follows the curve: a box on the bent path is lit, one where the straight beam would go isn't
  const sx = high.pts[Math.floor(k / 4) * 2], sy = high.pts[Math.floor(k / 4) * 2 + 1];
  assert.ok(beamThrough(trace, { x: sx, y: sy, w: 0.1, h: 0.1 }));
  assert.ok(!beamThrough(trace, { x: 5, y: 3, w: 0.3, h: 0.3 }));
});

test('planets and black holes are saved with their pull, and a reloaded scene runs on identically', () => {
  const b = new SceneBuilder();
  b.planet(-3, 0, 1, 20, { v: [0, 0.5] });
  b.hole(3, 0, 0.3, FIXED);
  b.ball(0, 2, 0.2, { m: 'wood', v: [0.8, 0] });
  b.water(-0.5, -1, 0.5, -0.5);
  const a = buildWorld(b.scene({ g: [0, 0] }));
  run(a, 1);
  const saved = saveScene(a);
  assert.deepEqual(saved.bodies.map(s => [s.tag, s.gm]), [['planet', 20], ['hole', 36], [undefined, undefined]]);
  const c = buildWorld(JSON.parse(JSON.stringify(saved)));
  assert.ok(c.gravitation && c.bodies[0].gm === 20 && c.bodies[1].gm === 36);
  assert.deepEqual(saveScene(c), saved);
  const a2 = buildWorld(JSON.parse(JSON.stringify(saved)));
  run(c, 3); run(a2, 3);
  assert.equal(c.fingerprint(), a2.fingerprint());
});

test('demo 太空: the planets keep their orbits and the blue planet keeps its ocean', () => {
  const w = buildWorld(demo('space').build());
  const blue = w.bodies.find(b => b.color === '#4f9de0');
  const sun = w.bodies[0];
  const r0 = Math.hypot(blue.cx - sun.cx, blue.cy - sun.cy), n0 = w.fluid.n;
  let rMin = r0, rMax = r0;
  run(w, 30, () => { const r = Math.hypot(blue.cx - sun.cx, blue.cy - sun.cy); rMin = Math.min(rMin, r); rMax = Math.max(rMax, r); });
  assert.ok(rMin > r0 * 0.9 && rMax < r0 * 1.1, `blue planet ${rMin.toFixed(2)}..${rMax.toFixed(2)} (started at ${r0.toFixed(2)})`);
  assert.equal(w.fluid.n, n0);
  let near = 0;
  for (let i = 0; i < w.fluid.n; i++) if (Math.hypot(w.fluid.x[i] - blue.cx, w.fluid.y[i] - blue.cy) < 1.2) near++;
  assert.ok(near > n0 * 0.9, `${near} of ${n0} drops still round the blue planet`);
});

test('demo 黑洞: the three fallers are swallowed, the orbiting boxes stay, the lasers bend', () => {
  const w = buildWorld(demo('blackhole').build());
  const boxes = () => w.bodies.filter(b => b.shapeSpec.t === 'box' && b.tag !== 'laser' && Math.abs(b.shapeSpec.w - 0.32) < 1e-9).length;
  const n0 = boxes();
  let swallowed = 0;
  run(w, 10, () => { swallowed += w.gravitation.events.filter(e => e.kind === 'swallow').length; });
  assert.equal(swallowed, 3);
  assert.equal(boxes(), n0);
  assert.ok(traceLasers(w).segments.filter(s => s.pts).length === 3);
});
