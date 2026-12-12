import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SceneBuilder } from '../../js/engine/build.js';
import { buildWorld, saveScene } from '../../js/engine/scene.js';
import { blast, BLAST } from '../../js/engine/blast.js';
import { blastOf, THERMAL, HEAT } from '../../js/engine/heat.js';
import { demo } from '../../js/engine/demos.js';
import { level } from '../../js/engine/levels.js';
import { runLevel } from '../../js/engine/level-run.js';
import { Recorder } from '../../js/engine/recorder.js';
import { run } from './helpers.js';

const ground = b => b.box(0, -0.5, 60, 1, { m: 'stone', fixed: true });
const tnt = (b, x, y = 0.3, s = 0.6) => b.box(x, y, s, s, { m: 'tnt' });
const blasts = w => (w.heat ? w.heat.events.filter(e => e.kind === 'blast') : []);

test('lit TNT goes off after its fuse: it is gone, wood is thrown far, stone a little, and wood close by catches fire', () => {
  const b = new SceneBuilder();
  ground(b);
  tnt(b, 0);
  b.box(1.5, 0.5, 1, 1); // wood
  b.box(-1.5, 0.5, 1, 1, { m: 'stone' });
  b.box(-8, 0.5, 1, 1); // out of reach
  const w = buildWorld(b.scene());
  const [, T, wood, stone, far] = w.bodies;
  assert.ok(w.heat.ignite(T));
  assert.ok(T.burning && Math.abs(T.fuel - THERMAL.tnt.burn[0]) < 1e-12, 'the fuse is lit');
  let at = -1;
  run(w, 1.5, i => { if (blasts(w).length && at < 0) at = i; });
  assert.ok(Math.abs((at + 1) / 60 - THERMAL.tnt.burn[0]) <= 1 / 60 + 1e-9, `went off at ${((at + 1) / 60).toFixed(3)} s`);
  assert.ok(!T.world, 'the TNT is used up');
  assert.ok(wood.x > 3, `wood thrown to ${wood.x.toFixed(2)}`);
  assert.ok(stone.x < -1.6 && stone.x > -3, `stone shoved to ${stone.x.toFixed(2)}`);
  assert.ok(wood.burning, 'the wood next to it caught fire');
  assert.ok(Math.abs(far.x + 8) < 1e-3 && far.heat === 0, 'out of reach: untouched');
});

test('the push falls off with distance, lighter things fly faster, and nothing goes faster than the cap', () => {
  const kick = (x, mat = 'wood', size = 0.5) => {
    const b = new SceneBuilder();
    b.box(x, 0, size, size, { m: mat });
    const w = buildWorld({ ...b.scene(), g: [0, 0] });
    blast(w, 0, 0, 4, 10);
    return Math.hypot(w.bodies[0].vx, w.bodies[0].vy);
  };
  assert.ok(kick(1) > kick(2) && kick(2) > kick(3) && kick(3) > 0);
  assert.equal(kick(4.3), 0, 'beyond the radius');
  assert.ok(kick(1.5, 'wood') > 3 * kick(1.5, 'stone'));
  assert.ok(kick(0.4, 'wood', 0.1) <= BLAST.maxSpeed + 1e-9, 'a splinter right at the blast is capped');
  // straight away from the blast (no upward bias), so it slides along the floor instead of jamming
  const b = new SceneBuilder();
  b.box(2, 0, 0.5, 0.5);
  const w = buildWorld({ ...b.scene(), g: [0, 0] });
  blast(w, 0, 0, 4, 10);
  assert.ok(w.bodies[0].vx > 0 && Math.abs(w.bodies[0].vy) < 1e-9);
});

test('a blast shatters glass in reach (fixed windows too), not glass far away', () => {
  const b = new SceneBuilder();
  ground(b);
  b.box(2, 1.5, 0.1, 2, { m: 'glass', fixed: true }); // a window
  b.box(-2.5, 0.5, 0.6, 1, { m: 'glass' });
  b.box(12, 0.5, 0.6, 1, { m: 'glass' });
  const w = buildWorld(b.scene());
  const far = w.bodies[3];
  const n = w.bodies.length;
  blast(w, 0, 0.3, 4, 10);
  assert.ok(w.shatters.length === 2, `${w.shatters.length} panes broke`);
  assert.ok(w.bodies.length > n + 4, 'into shards');
  assert.ok(far.world, 'the far pane is whole');
  // the shards fly away from the blast
  const shards = w.bodies.filter(x => x.tag === 'shard' && x.x > 1);
  assert.ok(shards.length && shards.every(s => s.vx > 0));
});

test('a chain reaction: each charge sets off the next, one after another; one out of reach stays put', () => {
  const b = new SceneBuilder();
  ground(b);
  for (let k = 0; k < 5; k++) tnt(b, k * 2.5);
  tnt(b, 4 * 2.5 + 6); // too far from the last one
  const w = buildWorld(b.scene());
  w.heat.ignite(w.bodies[1]);
  const times = [];
  run(w, 4, i => { for (const e of blasts(w)) times.push([(i + 1) / 60, e.x]); });
  assert.equal(times.length, 5);
  for (let k = 1; k < 5; k++) {
    const gap = times[k][0] - times[k - 1][0];
    assert.ok(gap > 0 && gap <= HEAT.chain + HEAT.chainSpread + 2 / 60, `gap ${gap.toFixed(3)} s`);
    assert.ok(times[k][1] > times[k - 1][1], 'left to right');
  }
  const last = w.bodies.find(x => x.mat === 'tnt');
  assert.ok(last && !last.burning, 'the far one never lit');
});

test('bigger charges make bigger bangs', () => {
  const small = blastOf({ shapeSpec: { t: 'box', w: 0.4, h: 0.4 } }), big = blastOf({ shapeSpec: { t: 'box', w: 1, h: 1 } });
  assert.ok(big.R > small.R && big.P > small.P);
  const huge = blastOf({ shapeSpec: { t: 'box', w: 10, h: 10 } });
  assert.ok(huge.R <= 2 + 3 * 1.5 + 1e-9, 'capped');
});

test('a laser lights TNT; a burning rope is a fuse; water puts a lit fuse out', () => {
  // laser
  let b = new SceneBuilder();
  ground(b);
  b.add({ shape: { t: 'box', w: 0.6, h: 0.24 }, x: -4, y: 0.3, a: 0, m: 'metal', tag: 'laser', beam: 'red', fixed: true });
  tnt(b, 0);
  let w = buildWorld(b.scene());
  let at = -1;
  run(w, 3, i => { if (blasts(w).length && at < 0) at = i; });
  assert.ok(at > 0 && at / 60 < 1.6, `the laser set it off at ${(at / 60).toFixed(2)} s`);

  // a rope from a burning log to a charge
  b = new SceneBuilder();
  ground(b);
  b.box(-4, 0.6, 0.6, 1.2, { m: 'stone', fixed: true });
  const log = b.box(-4, 1.4, 0.6, 0.4, { burn: true });
  const T = tnt(b, 0);
  b.rope(log, -3.8, 1.4, T, -0.15, 0.4);
  w = buildWorld(b.scene());
  at = -1;
  run(w, 8, i => { if (blasts(w).length && at < 0) at = i; });
  assert.ok(at > 30, `the fuse burnt down to it and it went off at ${(at / 60).toFixed(2)} s`);

  // a lit charge under a waterfall fizzles out
  b = new SceneBuilder();
  ground(b);
  b.box(-1.2, 1, 0.2, 2, { m: 'stone', fixed: true });
  b.box(1.2, 1, 0.2, 2, { m: 'stone', fixed: true });
  tnt(b, 0);
  const water = [];
  for (let i = 0; i < 14; i++) for (let j = 0; j < 12; j++) water.push(-0.9 + i * 0.13, 0.75 + j * 0.13, 0, 0);
  w = buildWorld({ ...b.scene(), water });
  run(w, 1); // the water settles round it
  const wet = w.bodies[3];
  w.heat.ignite(wet);
  run(w, 2);
  assert.ok(wet.world && !wet.burning, 'it went out instead of going off');
  assert.equal(blasts(w).length, 0);
});

test('the bomb sets off TNT too (after a short delay), and the heat of a blast pops balloons', () => {
  const b = new SceneBuilder();
  ground(b);
  tnt(b, 1.5);
  b.ball(-1.5, 2, 0.4, { m: 'balloon' });
  const w = buildWorld(b.scene());
  const [, T, balloon] = w.bodies;
  w.heat.shock(blast(w, 0, 0.5, 4, 10).reached);
  assert.ok(T.burning && T.fuel < 0.3, 'its fuse is cut short');
  run(w, 0.5);
  assert.ok(!T.world, 'it went off');
  assert.ok(!balloon.world, 'the balloon popped');
});

test('a scene with a lit fuse saves, loads and replays exactly; rewinding restores the charge', () => {
  const scene = demo('demolition').build();
  const a = buildWorld(scene);
  run(a, 2.2); // the first charge has just gone off and the next ones are lit
  const saved = JSON.parse(JSON.stringify(saveScene(a)));
  assert.ok(saved.bodies.some(s => s.m === 'tnt' && s.burn), 'a lit charge is saved lit');
  const b = buildWorld(saved), c = buildWorld(saved);
  run(b, 2);
  run(c, 2);
  assert.equal(b.fingerprint(), c.fingerprint());

  // the recording is single precision, so rewinding is close rather than exact: check the fuse is unlit again
  const w = buildWorld(scene), rec = new Recorder({ every: 1 });
  rec.record(w, true);
  const T = w.bodies.find(x => x.mat === 'tnt');
  w.heat.ignite(T);
  for (let i = 0; i < 18; i++) { w.step(1 / 60); rec.record(w); }
  assert.ok(T.burning && T.fuel < 0.5);
  assert.ok(rec.restore(w, 0));
  assert.ok(!T.burning && T.fuel === null && T.heat === 0, 'back to an unlit charge');
});

test('the demolition demo brings the building down within a few seconds of the first bang', () => {
  const w = buildWorld(demo('demolition').build());
  const floors = w.bodies.filter(x => x.shapeSpec.t === 'box' && x.shapeSpec.w === 8.4);
  let first = -1;
  run(w, 8, i => { if (blasts(w).length && first < 0) first = i; });
  assert.ok(first > 0);
  assert.ok(floors.every(f => !f.world || f.y < 2.5), `floors at ${floors.map(f => f.world ? f.y.toFixed(2) : 'burnt').join(', ')}`);
  assert.equal(w.bodies.filter(x => x.mat === 'tnt').length, 0, 'every charge went off');
});

test('level 炸柱: the charge must be TNT, in the beam and close to the pillar', () => {
  const L = level('blast');
  const at = (x, y, mat = 'tnt', s = 0.6) => ({ bodies: [{ shape: { t: 'box', w: s, h: s }, x, y, a: 0, m: mat }], joints: [] });
  assert.equal(runLevel(L, at(-0.75, 0.3)).result, 'won');
  assert.equal(runLevel(L, at(-0.75, 0.3, 'wood')).result, 'lost', 'wood just burns');
  assert.equal(runLevel(L, at(-4.5, 0.3)).result, 'lost', 'too far from the pillar');
  assert.equal(runLevel(L, at(-0.75, 1.5, 'tnt', 0.4)).result === 'won' ? 'won' : 'lost', runLevel(L, at(-0.75, 1.5, 'tnt', 0.4)).result, 'deterministic');
});
