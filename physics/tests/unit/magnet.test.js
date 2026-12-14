import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SceneBuilder } from '../../js/engine/build.js';
import { buildWorld, saveScene, addBody, setMaterial } from '../../js/engine/scene.js';
import { Magnetism, polesOf, isMagnet, isIron } from '../../js/engine/magnet.js';
import { demo } from '../../js/engine/demos.js';
import { run } from './helpers.js';

const magnet = (b, x, y, a = 0, opt = {}) => b.add({ shape: { t: 'box', w: opt.w ?? 1.2, h: opt.h ?? 0.36 }, x, y, a, m: 'metal', tag: 'magnet', mag: opt.mag ?? 1, ...(opt.fixed ? { fixed: true } : {}) });
const ground = b => b.box(0, -0.5, 40, 1, { m: 'stone', fixed: true });
const TAU = 2 * Math.PI;
const wrap = a => ((a % TAU) + TAU) % TAU; // 0..2π
const angleGap = (a, b) => { const d = wrap(a - b); return Math.min(d, TAU - d); };

test('opposite poles attract, like poles repel', () => {
  // floating in zero gravity, end to end with a 0.6 m gap
  const pair = flip => {
    const b = new SceneBuilder();
    magnet(b, -0.9, 0, 0);
    magnet(b, 0.9, 0, flip ? Math.PI : 0);
    const w = buildWorld({ ...b.scene(), g: [0, 0] });
    run(w, 1.5);
    return w.bodies;
  };
  // N of the left one faces S of the right one: they snap together
  const [a, c] = pair(false);
  assert.ok(c.x - a.x < 1.25, `attracted: ${(c.x - a.x).toFixed(3)} m apart`);
  // N faces N: pushed apart
  const [d, e] = pair(true);
  assert.ok(e.x - d.x > 2.2, `repelled: ${(e.x - d.x).toFixed(3)} m apart`);
  // equal and opposite: the pair's centre stays put
  assert.ok(Math.abs(a.x + c.x) < 1e-6 && Math.abs(d.x + e.x) < 1e-6);
});

test('a magnet pulls metal across the floor and ignores wood, stone and glass', () => {
  const b = new SceneBuilder();
  ground(b);
  magnet(b, 0, 0.18, 0, { fixed: true });
  b.ball(3, 0.25, 0.25, { m: 'metal' });
  b.ball(-3, 0.25, 0.25, { m: 'wood' });
  b.box(0, 2.5, 0.5, 0.5, { m: 'stone' });
  b.box(-2, 0.25, 0.5, 0.5, { m: 'glass' });
  const w = buildWorld(b.scene());
  const [, M, iron, wood, stone, glass] = w.bodies;
  assert.ok(isMagnet(M) && isIron(iron) && !isIron(wood) && !isIron(M));
  run(w, 3);
  assert.ok(iron.x < 0.6 + 0.25 + 0.05, `the metal ball rolled up to the magnet (x ${iron.x.toFixed(3)})`);
  assert.ok(Math.abs(wood.x + 3) < 1e-3, 'wood stays');
  assert.ok(Math.abs(glass.x + 2) < 1e-3, 'glass stays');
  assert.ok(Math.abs(stone.x) < 0.05 && stone.y < 0.65, 'stone just falls (onto the magnet)');
});

test('metal out of range feels nothing', () => {
  const b = new SceneBuilder();
  ground(b);
  magnet(b, 0, 0.18, 0, { fixed: true, mag: 2 });
  b.ball(6.5, 0.25, 0.25, { m: 'metal' });
  const w = buildWorld(b.scene());
  const iron = w.bodies[2];
  run(w, 3);
  assert.ok(Math.abs(iron.x - 6.5) < 1e-9 && !iron.awake, 'did not move and went to sleep');
});

test('a fridge magnet sticks to a metal wall; on a wooden wall it slides down', () => {
  const stick = mat => {
    const b = new SceneBuilder();
    ground(b);
    b.box(1.25, 3, 0.5, 6, { m: mat, fixed: true });
    magnet(b, 0.4, 3, 0, { w: 0.6, h: 0.3 }); // its north end touches the wall
    const w = buildWorld(b.scene());
    run(w, 2);
    return w.bodies[2].y;
  };
  assert.ok(stick('metal') > 2.9, 'held up by the pull (through friction)');
  assert.ok(stick('wood') < 0.5, 'fell to the floor');
});

test('a compass needle turns to follow the field round a bar magnet', () => {
  const b = new SceneBuilder();
  magnet(b, 0, 0, 0, { fixed: true }); // N to the right
  const spots = [[2, 0, 0], [0, 2, Math.PI], [-2, 0, 0], [0, -2, Math.PI]]; // where, and which way the field points there
  for (const [x, y] of spots) {
    const n = magnet(b, x, y, 1.2, { w: 0.6, h: 0.1, mag: 0.25 });
    b.pin(-1, n, x, y);
  }
  const w = buildWorld(b.scene()); // pinned at their middles, so gravity doesn't turn them
  run(w, 8);
  const out = { x: 0, y: 0 };
  spots.forEach(([x, y, want], i) => {
    const N = w.bodies[1 + i];
    assert.ok(angleGap(N.angle, want) < 0.05, `needle at (${x}, ${y}) points ${wrap(N.angle).toFixed(3)}, want ${want.toFixed(3)}`);
    // and that is the way Magnetism.field says the field points (from the fixed magnet alone)
    Magnetism.field([w.bodies[0]], x, y, out);
    assert.ok(angleGap(Math.atan2(out.y, out.x), want) < 1e-6);
  });
  // settled: everything asleep
  run(w, 2);
  assert.ok(w.bodies.every(b => !b.awake || b.type !== 2), 'the needles fell asleep once still');
});

test('the poles sit near the ends; flipping a magnet swaps them; strength scales the pull', () => {
  const b = new SceneBuilder();
  magnet(b, 1, 2, 0, { w: 2 });
  const w = buildWorld({ ...b.scene(), g: [0, 0] });
  const M = w.bodies[0];
  assert.deepEqual(polesOf(M).map(v => +v.toFixed(6)), [1.76, 2, 0.24, 2]);
  M.setTransform(M.x, M.y, Math.PI);
  const P = polesOf(M);
  assert.ok(Math.abs(P[0] - 0.24) < 1e-9 && Math.abs(P[2] - 1.76) < 1e-9);

  const pull = mag => {
    const s = new SceneBuilder();
    magnet(s, 0, 0, 0, { fixed: true, mag });
    s.ball(2.5, 0, 0.25, { m: 'metal' });
    const v = buildWorld({ ...s.scene(), g: [0, 0] });
    v.step(1 / 60);
    return v.bodies[1].vx;
  };
  assert.ok(pull(1) < 0 && Math.abs(pull(2) / pull(1) - 2) < 1e-9, 'twice the strength, twice the pull');
});

test('a sleeping pile wakes when a magnet is put down next to it, or turned to face it', () => {
  const b = new SceneBuilder();
  ground(b);
  b.ball(0, 0.25, 0.25, { m: 'metal' });
  const w = buildWorld(b.scene());
  const iron = w.bodies[1];
  run(w, 2);
  assert.ok(!iron.awake);
  const M = addBody(w, { shape: { t: 'box', w: 1.2, h: 0.36 }, x: 1.5, y: 0.2, a: 0, m: 'metal', tag: 'magnet', mag: 1, fixed: true });
  assert.ok(isMagnet(M) && w.magnetism);
  run(w, 1);
  assert.ok(iron.x > 0.2, 'woke and rolled towards the magnet');
  // made of wood it is no longer metal, so it isn't pulled
  setMaterial(w, iron, 'wood');
  assert.ok(!isIron(iron));
});

test('magnets save, load and replay exactly', () => {
  const scene = demo('magnets').build();
  const a = buildWorld(scene);
  const saved = saveScene(a);
  assert.ok(saved.bodies.some(s => s.tag === 'magnet' && s.mag === 0.25), 'strength is saved');
  const b = buildWorld(JSON.parse(JSON.stringify(saved)));
  run(a, 4);
  run(b, 4);
  assert.equal(a.fingerprint(), b.fingerprint());
  // and the crane picked something up
  const lifted = a.bodies.filter(x => isIron(x) && x.shapeSpec.t === 'circle' && x.y > 0.6);
  assert.ok(lifted.length >= 2, `${lifted.length} balls lifted`);
});

test('level 磁门: the magnet has to be fixed, and on the side the gate opens to', async () => {
  const { level } = await import('../../js/engine/levels.js');
  const { runLevel } = await import('../../js/engine/level-run.js');
  const L = level('gate');
  const at = (x, y, fixed = true) => ({ bodies: [{ shape: { t: 'box', w: 1.2, h: 0.36 }, x, y, a: 0, m: 'metal', tag: 'magnet', mag: 1, ...(fixed ? { fixed: true } : {}) }], joints: [] });
  assert.equal(runLevel(L, at(-1.3, 1.9)).result, 'won');
  assert.equal(runLevel(L, at(-1.3, 1.9, false)).result, 'lost', 'a loose magnet falls');
  assert.equal(runLevel(L, at(1.3, 1.9)).result, 'lost', 'the gate cannot open to the right');
  assert.equal(runLevel(L, at(-1, 0.18)).result, 'lost', 'on the floor it blocks the way');
});
