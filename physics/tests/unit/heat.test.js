import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SceneBuilder } from '../../js/engine/build.js';
import { buildWorld, saveScene } from '../../js/engine/scene.js';
import { fuelOf, specArea, HEAT } from '../../js/engine/heat.js';
import { material } from '../../js/engine/materials.js';
import { Recorder } from '../../js/engine/recorder.js';
import { allLevels } from '../../js/engine/levels.js';
import { runLevel } from '../../js/engine/level-run.js';
import { run } from './helpers.js';

const laser = (b, x, y, a = 0) => b.add({ shape: { t: 'box', w: 0.6, h: 0.24 }, x, y, a, m: 'metal', tag: 'laser', beam: 'red', fixed: true });
const ground = b => b.box(0, -0.5, 40, 1, { m: 'stone', fixed: true });

test('lit wood burns for a while and is gone; the fire spreads to wood it touches, not to stone', () => {
  const b = new SceneBuilder();
  ground(b);
  b.box(0, 0.5, 1, 1);
  b.box(1, 0.5, 1, 1); // touching wood
  b.box(-1, 0.5, 1, 1, { m: 'stone' }); // touching stone
  b.box(6, 0.5, 1, 1); // far away
  const w = buildWorld(b.scene());
  const [, lit, next, stone, far] = w.bodies;
  assert.ok(w.heat.ignite(lit));
  assert.equal(lit.fuel, fuelOf(lit));
  run(w, 3);
  assert.ok(lit.burning && next.burning, 'the neighbour caught fire');
  assert.ok(!stone.burning && stone.heat === 0, 'stone does not burn or warm');
  assert.ok(!far.burning && far.heat === 0);
  const burnt = run(w, 12, () => !lit.world ? false : undefined);
  assert.ok(!lit.world, 'burnt away');
  // it burnt for its fuel (± a step), counted from when it was lit
  assert.ok(Math.abs(3 + (burnt + 1) / 60 - fuelOf({ mat: 'wood', shapeSpec: { t: 'box', w: 1, h: 1 } })) < 0.05);
  assert.ok(stone.world && far.world);
});

test('bigger pieces burn longer; fixed wood is scenery and does not burn', () => {
  const small = { mat: 'wood', shapeSpec: { t: 'box', w: 0.5, h: 0.5 } }, big = { mat: 'wood', shapeSpec: { t: 'box', w: 2, h: 2 } };
  assert.ok(fuelOf(big) > fuelOf(small) + 3);
  const b = new SceneBuilder();
  ground(b);
  b.box(0, 0.5, 1, 1, { fixed: true });
  const w = buildWorld(b.scene());
  assert.equal(w.heat.ignite(w.bodies[1]), false);
  run(w, 1);
  assert.ok(!w.bodies[1].burning);
});

test('fire climbs a rope link by link until the weight it holds drops', () => {
  const b = new SceneBuilder();
  ground(b);
  const weight = b.box(0, 3, 0.6, 0.6, { m: 'stone' });
  b.rope(-1, 0, 7, weight, 0, 3.3);
  const w = buildWorld(b.scene());
  run(w, 1);
  const stone = w.bodies[1];
  const y0 = stone.y;
  assert.ok(w.joints.some(j => j.kind === 'rope'), 'a rope has an end-to-end length limit');
  w.heat.ignite(w.bodies.filter(x => x.tag === 'link')[5]);
  const steps = run(w, 5, () => (stone.y < 1 ? false : undefined));
  assert.ok(stone.y < 1, `the weight fell (y ${stone.y.toFixed(2)})`);
  assert.ok(steps / 60 < 3, `the rope held ${(steps / 60).toFixed(1)} s`);
  assert.ok(stone.y < y0);
  assert.ok(!w.joints.some(j => j.kind === 'rope'), 'the length limit burnt with the rope');
});

test('pouring water on a fire puts it out, and some of the water boils off', () => {
  const b = new SceneBuilder();
  ground(b);
  b.box(0, 0.5, 1, 1);
  b.water(-0.5, 2, 0.5, 3);
  const w = buildWorld(b.scene());
  const wood = w.bodies[1], n0 = w.fluid.n;
  w.heat.ignite(wood);
  let steam = 0;
  run(w, 2, () => { steam += w.heat.events.filter(e => e.kind === 'steam').length; });
  assert.ok(!wood.burning, 'the fire is out');
  assert.ok(wood.world && wood.fuel > fuelOf(wood) - 2, 'most of the wood is left');
  assert.ok(w.fluid.n < n0 && w.fluid.n > n0 / 2, `${n0 - w.fluid.n} of ${n0} drops boiled off`);
  assert.ok(steam > 0);
  // wet wood doesn't catch fire from a laser
  run(w, 2);
  assert.ok(!wood.burning);
});

test('a few stray drops do not put out a fire', () => {
  const b = new SceneBuilder();
  ground(b);
  b.box(0, 0.5, 1, 1);
  const w = buildWorld(b.scene());
  const wood = w.bodies[1];
  w.heat.ignite(wood);
  run(w, 0.5);
  for (let k = 0; k < 3; k++) w.fluid.add(-0.2 + 0.2 * k, 1.3);
  run(w, 1);
  assert.ok(wood.burning);
  assert.equal(w.fluid.n, 0, 'the drops boiled off');
});

test('a laser sets wood alight; on stone it does nothing', () => {
  const b = new SceneBuilder();
  ground(b);
  laser(b, -4, 0.5);
  b.box(2, 0.5, 1, 1);
  laser(b, -4, 2.5);
  b.box(2, 2.5, 1, 1, { m: 'stone' });
  b.box(2, 1.5, 3, 0.2, { m: 'stone', fixed: true });
  const w = buildWorld(b.scene());
  const wood = w.bodies[2], stone = w.bodies[4];
  const steps = run(w, 3, () => (wood.burning ? false : undefined));
  assert.ok(wood.burning, 'lit by the beam');
  assert.ok(steps / 60 > 0.3 && steps / 60 < 1.5, `after ${(steps / 60).toFixed(2)} s`);
  assert.equal(stone.heat, 0);
});

test('ice melts into about as much water as there was ice, shrinking about its centre', () => {
  const b = new SceneBuilder();
  ground(b);
  laser(b, -4, 1.2);
  b.box(2, 1.2, 1, 1, { m: 'ice' });
  b.box(2, 0.6, 2, 0.2, { m: 'stone', fixed: true });
  const w = buildWorld(b.scene());
  const ice = w.bodies[2];
  const a0 = specArea(ice.shapeSpec);
  run(w, 4);
  const a1 = specArea(ice.shapeSpec);
  assert.ok(ice.world && a1 < a0 * 0.8, `ice ${a0} → ${a1} m²`);
  assert.ok(Math.abs(ice.shapeSpec.w - ice.shapeSpec.h) < 1e-9, 'kept its shape');
  // mass: the ice that is gone is now water (plus the part of a drop still owed)
  const water = w.fluid.n * w.fluid.mass, melted = (a0 - a1) * material('ice').density;
  assert.ok(Math.abs(water + ice.waterDebt * w.fluid.mass - melted) < 1e-9, `water ${water}, melted ice ${melted}`);
  assert.ok(ice.mass < a0 * material('ice').density);
});

test('a small piece of ice in a fire melts away completely', () => {
  const b = new SceneBuilder();
  ground(b);
  b.box(0, 0.25, 1.2, 0.5);
  b.box(0, 0.7, 0.3, 0.3, { m: 'ice' });
  const w = buildWorld(b.scene());
  w.heat.ignite(w.bodies[1]);
  run(w, 6);
  assert.ok(!w.bodies.some(x => x.mat === 'ice'), 'the ice is gone');
  assert.ok(w.fluid.n > 0 || w.bodies[1].world, 'into water (some of it may have boiled off)');
});

test('a balloon above a fire pops', () => {
  const b = new SceneBuilder();
  ground(b);
  b.box(0, 0.25, 1, 0.5);
  b.ball(0, 1.2, 0.3, { m: 'balloon' });
  b.box(0, 1.6, 2, 0.1, { m: 'stone', fixed: true });
  const w = buildWorld(b.scene());
  w.heat.ignite(w.bodies[1]);
  let popped = false;
  run(w, 3, () => { if (w.heat.events.some(e => e.kind === 'pop')) popped = true; });
  assert.ok(popped && !w.bodies.some(x => x.mat === 'balloon'));
});

test('a fire is saved with the scene and goes on the same after loading; burning is deterministic', () => {
  const b = new SceneBuilder();
  ground(b);
  b.box(0, 0.5, 1, 1);
  b.box(0.2, 1.5, 0.8, 0.8);
  b.box(2, 1.2, 0.8, 0.8, { m: 'ice' });
  laser(b, -4, 1.2);
  const a = buildWorld(b.scene());
  a.heat.ignite(a.bodies[1]);
  run(a, 1.5);
  const saved = saveScene(a);
  assert.ok(saved.bodies[1].burn && saved.bodies[1].fuel > 0 && saved.bodies[1].heat > 0);
  const c = buildWorld(saved), d = buildWorld(JSON.parse(JSON.stringify(saved)));
  run(c, 3); run(d, 3);
  assert.equal(c.fingerprint(), d.fingerprint());
  assert.ok(c.bodies[1].burning || !c.bodies[1].world);
});

test('rewinding puts the fire back the way it was', () => {
  const b = new SceneBuilder();
  ground(b);
  b.box(0, 0.5, 1, 1);
  const w = buildWorld(b.scene());
  const rec = new Recorder({ every: 1 });
  rec.record(w, true);
  w.heat.ignite(w.bodies[1]);
  for (let i = 0; i < 60; i++) { w.step(1 / 60); rec.record(w); }
  const fuel = w.bodies[1].fuel;
  assert.ok(rec.restore(w, 0));
  assert.ok(!w.bodies[1].burning && w.bodies[1].heat === 0 && w.bodies[1].fuel === null);
  assert.ok(rec.restore(w, 30));
  assert.ok(w.bodies[1].burning && w.bodies[1].fuel > fuel);
});

test('level “引火”: a fuse that doesn’t reach the plank loses, and only after the torch has burnt out', () => {
  const lvl = allLevels().find(l => l.id === 'fuse');
  const torch = lvl.scene.bodies.find(s => s.burn);
  const r = runLevel(lvl, { bodies: [{ shape: { t: 'box', w: 2, h: 0.2 }, x: -3.4, y: 3.81, a: 0, m: 'wood' }], joints: [] });
  assert.equal(r.result, 'lost');
  assert.ok(r.time > fuelOf({ mat: 'wood', shapeSpec: torch.shape }), `lost after ${r.time.toFixed(1)} s`);
  // stone doesn't carry the fire
  const sol = lvl.solution();
  assert.equal(runLevel(lvl, { bodies: sol.bodies.map(s => ({ ...s, m: 'stone' })), joints: [] }).result, 'lost');
  assert.ok(HEAT.flame > 0);
});
