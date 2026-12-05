import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SceneBuilder } from '../../js/engine/build.js';
import { buildWorld, saveScene } from '../../js/engine/scene.js';
import { shatterPieces, GLASS } from '../../js/engine/fracture.js';
import { isConvex, signedArea } from '../../js/engine/geometry.js';
import { run } from './helpers.js';

const areaOf = b => b.fixtures.reduce((a, f) => a + (f.shape.type === 'poly' ? f.shape.area : Math.PI * f.shape.r * f.shape.r), 0);

// A glass pane on two posts with a ball dropped on it.
function pane({ drop = 4, ball = 'wood', fixed = false, shape = null } = {}) {
  const b = new SceneBuilder();
  b.box(0, -0.5, 20, 1, { m: 'stone', fixed: true });
  b.box(-1.2, 0.25, 0.3, 0.5, { m: 'stone', fixed: true });
  b.box(1.2, 0.25, 0.3, 0.5, { m: 'stone', fixed: true });
  if (shape) b.add({ shape, x: 0, y: 1.2, a: 0, m: 'glass', fixed });
  else b.box(0, 0.6, 3, 0.2, { m: 'glass', fixed });
  b.ball(0.2, 0.7 + 0.3 + drop, 0.3, { m: ball });
  return buildWorld(b.scene());
}

const glassBodies = w => w.bodies.filter(b => b.mat === 'glass');

test('Voronoi cells of a convex piece tile it exactly', () => {
  const square = [{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }];
  const seeds = [{ x: 0, y: 0 }, { x: 0.7, y: 0.2 }, { x: -0.5, y: 0.6 }, { x: 0.1, y: -0.8 }, { x: -0.9, y: -0.4 }, { x: 3, y: 3 }];
  const cells = shatterPieces([square], seeds);
  assert.equal(cells.length, 5); // the seed outside the square owns nothing inside it
  let total = 0;
  for (const c of cells) {
    assert.ok(isConvex(c, 1e-9));
    total += signedArea(c);
  }
  assert.ok(Math.abs(total - 4) < 1e-9, `cells cover ${total}`);
});

test('a light, slow ball does not break glass; a fast one smashes through', () => {
  const soft = pane({ drop: 0.8 });
  run(soft, 3);
  assert.equal(glassBodies(soft).length, 1);
  const hard = pane({ drop: 4 });
  const before = areaOf(glassBodies(hard)[0]);
  let shattered = 0;
  run(hard, 3, () => { shattered += hard.shatters.length; });
  assert.equal(shattered, 1);
  const shards = glassBodies(hard);
  assert.ok(shards.length >= 5, `${shards.length} shards`);
  const after = shards.reduce((a, b) => a + areaOf(b), 0);
  assert.ok(Math.abs(after - before) < 0.01 * before, `glass area ${before} → ${after}`);
  for (const s of shards) assert.equal(s.tag, 'shard');
  const ball = hard.bodies.find(b => b.shapeSpec.t === 'circle');
  assert.ok(ball.y < 0.6, `the ball went through the pane (y = ${ball.y.toFixed(2)})`);
});

test('a fixed pane breaks into falling shards', () => {
  const w = pane({ drop: 3, ball: 'metal', fixed: true });
  run(w, 3);
  const shards = glassBodies(w);
  assert.ok(shards.length >= 5);
  assert.ok(shards.every(s => !s.isStatic));
  assert.ok(shards.some(s => s.y < 0.3), 'some shards fell to the floor');
});

test('concave and round glass break into pieces that add up to the shape', () => {
  for (const shape of [
    { t: 'poly', pts: [-1, -0.5, 1, -0.5, 1, 0.5, 0.6, 0.5, 0.6, -0.1, -1, -0.1] },
    { t: 'circle', r: 0.6 }
  ]) {
    const w = pane({ drop: 2, ball: 'metal', shape });
    const glass = glassBodies(w)[0];
    const before = shape.t === 'circle' ? Math.PI * 0.36 : areaOf(glass);
    let shattered = 0;
    run(w, 2, () => { shattered += w.shatters.length; });
    assert.ok(shattered >= 1, `${shape.t} did not break`);
    const after = glassBodies(w).reduce((a, b) => a + areaOf(b), 0);
    // a circle is cut as a 12-gon
    const tol = shape.t === 'circle' ? 0.06 : 0.01;
    assert.ok(Math.abs(after - before) < tol * before, `${shape.t}: area ${before.toFixed(3)} → ${after.toFixed(3)}`);
  }
});

test('breaking is deterministic, saved shards load back, and tiny shards stop breaking', () => {
  const a = pane({ drop: 4, ball: 'metal' }), b = pane({ drop: 4, ball: 'metal' });
  run(a, 4);
  run(b, 4);
  assert.equal(a.fingerprint(), b.fingerprint());
  const saved = saveScene(a);
  assert.ok(saved.bodies.filter(s => s.m === 'glass').length >= 5);
  const c = buildWorld(saved), d = buildWorld(JSON.parse(JSON.stringify(saved)));
  run(c, 2);
  run(d, 2);
  assert.equal(c.fingerprint(), d.fingerprint());
  // hammering the shards with balls only breaks the big ones, a few times
  const w = pane({ drop: 4, ball: 'metal' });
  const bld = new SceneBuilder();
  for (let i = 0; i < 12; i++) bld.ball(-1 + (i % 6) * 0.4, 6 + Math.floor(i / 6), 0.2, { m: 'metal' });
  run(w, 1);
  const more = buildWorld({ ...saveScene(w), bodies: [...saveScene(w).bodies, ...bld.scene().bodies] });
  run(more, 5);
  for (const s of glassBodies(more)) assert.ok(areaOf(s) > 1e-3);
  assert.ok(more.bodies.length < 120, `${more.bodies.length} bodies`);
  assert.ok(GLASS.minArea > 0);
});
