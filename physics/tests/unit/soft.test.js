import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SceneBuilder } from '../../js/engine/build.js';
import { buildWorld, saveScene, addBody } from '../../js/engine/scene.js';
import { resample, outlineOf } from '../../js/engine/soft.js';
import { run } from './helpers.js';

function jellyWorld(shape = { t: 'box', w: 1.6, h: 1.2 }, y = 3) {
  const b = new SceneBuilder();
  b.box(0, -0.5, 30, 1, { m: 'stone', fixed: true });
  b.add({ shape, x: 0, y, a: 0, m: 'jelly' });
  return buildWorld(b.scene());
}

const outlineArea = sb => {
  const o = sb.outlinePoints();
  let a = 0;
  for (let i = 0; i < o.length; i++) { const p = o[i], q = o[(i + 1) % o.length]; a += p.x * q.y - q.x * p.y; }
  return a / 2;
};
const height = sb => { const ys = sb.particles.map(p => p.y); return Math.max(...ys) - Math.min(...ys); };

test('outlines are resampled evenly', () => {
  const pts = resample(outlineOf({ t: 'box', w: 2, h: 1 }), 0.25);
  assert.equal(pts.length, 24);
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    assert.ok(d <= 0.25 + 1e-9 && d > 0.17, `gap ${d}`);
  }
});

test('a jelly box falls, squashes, springs back to its shape and goes to sleep', () => {
  const w = jellyWorld();
  const sb = w.softBodies[0];
  assert.ok(sb.particles.length > 30 && sb.outline < sb.particles.length, 'outline plus inner particles');
  const rest = outlineArea(sb), restH = height(sb);
  let minA = rest;
  run(w, 2, () => { minA = Math.min(minA, outlineArea(sb)); });
  assert.ok(minA < rest * 0.9, `it squashed (${(minA / rest * 100).toFixed(0)}% of its area)`);
  run(w, 4);
  assert.ok(Math.abs(outlineArea(sb) - rest) < 0.12 * rest, `area ${outlineArea(sb).toFixed(2)} vs ${rest.toFixed(2)}`);
  assert.ok(height(sb) > restH * 0.85, 'stands back up');
  assert.ok(Math.min(...sb.particles.map(p => p.y)) > 0.05, 'rests on the floor');
  run(w, 6);
  assert.ok(sb.particles.every(p => !p.awake), 'sleeps as one piece');
});

test('a heavy weight squashes jelly; it recovers when the weight is taken away; hits wake it', () => {
  const w = jellyWorld({ t: 'box', w: 1.6, h: 1.2 }, 0.8);
  const sb = w.softBodies[0];
  run(w, 3);
  const top = Math.max(...sb.particles.map(p => p.y));
  const rest = height(sb);
  const weight = addBody(w, { shape: { t: 'box', w: 1.4, h: 0.6 }, x: 0, y: top + 0.5, a: 0, m: 'metal' });
  run(w, 2);
  const bottom = weight.y - 0.3;
  assert.ok(bottom < top + 0.1 - 0.05, `the weight sank into the jelly (${bottom.toFixed(2)} vs top ${top.toFixed(2)})`);
  assert.ok(bottom > 0.6, 'but is held up by it');
  w.destroyBody(weight);
  run(w, 3);
  assert.ok(height(sb) > rest * 0.9, 'springs back');
  run(w, 8);
  assert.ok(sb.particles.every(p => !p.awake));
  addBody(w, { shape: { t: 'circle', r: 0.3 }, x: 0.2, y: 3, a: 0, m: 'stone' });
  run(w, 1);
  assert.ok(sb.particles.every(p => p.awake), 'a falling stone wakes the whole jelly');
});

test('pulling one particle stretches the jelly, letting go pulls it back', () => {
  const w = jellyWorld({ t: 'circle', r: 0.6 }, 0.6);
  const sb = w.softBodies[0];
  run(w, 2);
  const centre = () => ({ x: sb.particles.reduce((s, q) => s + q.x, 0) / sb.particles.length, y: sb.particles.reduce((s, q) => s + q.y, 0) / sb.particles.length });
  const p = sb.particles[0];
  const c0 = centre();
  const dx = p.x - c0.x, dy = p.y - c0.y, l = Math.hypot(dx, dy);
  const mouse = w.createJoint({ type: 'mouse', bodyB: p, localB: { x: 0, y: 0 }, target: { x: p.x + dx / l * 2, y: p.y + dy / l * 2 }, maxForce: 1000 * p.mass });
  let most = 0;
  run(w, 1, () => { const c = centre(); most = Math.max(most, Math.hypot(p.x - c.x, p.y - c.y)); });
  assert.ok(most > 0.6 + 0.4, `the pulled particle stands out from the rest (${most.toFixed(2)} m from the centre)`);
  w.destroyJoint(mouse);
  run(w, 2);
  const c2 = centre();
  const far = Math.max(...sb.particles.slice(0, sb.outline).map(q => Math.hypot(q.x - c2.x, q.y - c2.y)));
  assert.ok(far < 0.7, `back to round (farthest outline particle ${far.toFixed(2)} m from the centre)`);
});

test('jelly is deterministic and survives save → load, joints to its particles included', () => {
  const make = () => {
    const w = jellyWorld();
    const sb = w.softBodies[0];
    w.createJoint({ type: 'distance', bodyB: sb.particles[3], localA: { x: sb.particles[3].x, y: 5 }, localB: { x: 0, y: 0 }, length: 2, minLength: 0, maxLength: 100, hertz: 1, dampingRatio: 0.1 }).kind = 'spring';
    return w;
  };
  const a = make(), b = make();
  run(a, 2);
  run(b, 2);
  assert.equal(a.fingerprint(), b.fingerprint());
  const saved = saveScene(a);
  assert.equal(saved.soft.length, 1);
  assert.equal(saved.soft[0].p.length, a.softBodies[0].particles.length);
  const c = buildWorld(saved), d = buildWorld(JSON.parse(JSON.stringify(saved)));
  assert.equal(c.softBodies.length, 1);
  assert.equal(c.joints.length, 1);
  assert.equal(saveScene(c).soft[0].o, saved.soft[0].o);
  run(c, 2);
  run(d, 2);
  assert.equal(c.fingerprint(), d.fingerprint());
});

test('losing particles: the jelly adapts, and dissolves when too few are left', () => {
  const w = jellyWorld();
  const sb = w.softBodies[0];
  const n = sb.particles.length;
  w.destroyBody(sb.particles[5]);
  assert.equal(sb.particles.length, n - 1);
  assert.equal(sb.q.length, 2 * (n - 1));
  run(w, 1);
  for (const p of sb.particles.slice()) w.destroyBody(p);
  assert.equal(w.softBodies.length, 0);
  assert.equal(w.bodies.length, 1);
});
