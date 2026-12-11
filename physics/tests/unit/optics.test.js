import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SceneBuilder } from '../../js/engine/build.js';
import { buildWorld } from '../../js/engine/scene.js';
import { traceLasers, beamThrough, refractiveIndex } from '../../js/engine/optics.js';

const laser = (b, x, y, a = 0, beam = 'red') => b.add({ shape: { t: 'box', w: 0.6, h: 0.24 }, x, y, a, m: 'metal', tag: 'laser', beam, fixed: true });
const dir = s => { const l = Math.hypot(s.x1 - s.x0, s.y1 - s.y0); return [(s.x1 - s.x0) / l, (s.y1 - s.y0) / l]; };
const near = (a, b, tol = 1e-9) => Math.abs(a - b) < tol;

test('a metal mirror at 45° turns the beam by a right angle', () => {
  const b = new SceneBuilder();
  laser(b, 0, 0);
  b.box(4, 0, 2, 0.1, { m: 'metal', fixed: true, a: Math.PI / 4 });
  const tr = traceLasers(buildWorld(b.scene()));
  assert.ok(tr.segments.length >= 2);
  const [dx, dy] = dir(tr.segments[1]);
  // the mirror's angle is stored rounded to 0.0001 rad, so the turn is a right angle to about that
  assert.ok(near(dx, 0, 1e-4) && near(dy, 1, 1e-4), `reflected toward (${dx}, ${dy})`);
  assert.ok(near(tr.segments[0].x1, 4 - 0.05 * Math.SQRT2, 1e-3));
});

test('Snell’s law at a glass surface, and a slab gives back a parallel beam', () => {
  const b = new SceneBuilder();
  const a = 30 * Math.PI / 180;
  laser(b, -3 * Math.cos(a), 3 - 3 * Math.sin(a) + 0.0, a);
  b.box(0, 2.5, 6, 1, { m: 'glass', fixed: true });
  const w = buildWorld(b.scene());
  const tr = traceLasers(w);
  // the beam comes up at about 30° from the horizontal (the laser's stored angle), so about 60° from the normal
  const la = w.bodies[0].angle;
  const s1 = tr.segments.find(t => Math.abs(t.y0 - 2) < 1e-6 && t.y1 > t.y0 && t.y1 <= 3 + 1e-9);
  const [dx1, dy1] = dir(s1);
  const n = refractiveIndex('glass', 640);
  const sinr = Math.cos(la) / n;
  assert.ok(near(dx1, sinr, 1e-9), `inside the glass: sin = ${dx1}, expected ${sinr}`);
  // the transmitted beam that leaves through the top face goes on parallel to the incoming one
  const out = tr.segments.find(s => s.y0 > 2.99 && s.y1 > s.y0 && s.i > 0.5);
  const [dx2, dy2] = dir(out);
  assert.ok(near(dx2, Math.cos(la), 1e-9) && near(dy2, Math.sin(la), 1e-9), 'leaves parallel to how it came in');
  // part of the light reflects off the first surface (Fresnel)
  assert.ok(tr.segments.some(s => s.y0 < 2.01 && s.y1 < s.y0 && s.i > 0.02 && s.i < 0.3), 'a weak reflection');
});

test('total internal reflection inside a right-angle prism', () => {
  const b = new SceneBuilder();
  laser(b, -3, 0.5);
  // light enters the left (vertical) face, meets the hypotenuse at 45° (past the critical angle), goes up
  b.poly([[0, 0], [2, 2], [0, 2]], { m: 'glass', fixed: true });
  const w = buildWorld(b.scene());
  const tr = traceLasers(w);
  const inside = tr.segments.filter(s => s.x0 >= -1e-9 && s.x0 <= 2 && s.i > 0.5);
  assert.ok(inside.length >= 2);
  const [dx, dy] = dir(inside[1]);
  assert.ok(near(dx, 0, 1e-9) && near(dy, 1, 1e-9), `totally reflected upward (${dx.toFixed(3)}, ${dy.toFixed(3)})`);
  assert.ok(inside[1].i > 0.9, 'with almost no loss');
});

test('a prism fans white light out: violet bends more than red', () => {
  const b = new SceneBuilder();
  laser(b, -4, 1, 0.12, 'white');
  b.poly([[-1, 0], [1, 0], [0, 1.8]], { m: 'glass', fixed: true });
  const tr = traceLasers(buildWorld(b.scene()));
  const exits = {};
  for (const s of tr.segments) {
    if (s.i < 0.5 || s.x0 < 0) continue;
    if (Math.abs(s.x1 - s.x0) > 50 || Math.abs(s.y1 - s.y0) > 50) exits[s.lambda] = dir(s);
  }
  const red = exits[660], violet = exits[410];
  assert.ok(red && violet, 'both colours come out');
  const ang = ([x, y]) => Math.atan2(y, x);
  assert.ok(ang(violet) < ang(red) - 0.02, `violet ${ang(violet).toFixed(3)} vs red ${ang(red).toFixed(3)}`);
  assert.equal(Object.keys(exits).length, 7, 'the whole spectrum');
});

test('wood absorbs light, sensors see beams, and tracing is deterministic', () => {
  const b = new SceneBuilder();
  laser(b, 0, 0);
  b.box(3, 0, 0.3, 2, { m: 'wood', fixed: true });
  const w = buildWorld(b.scene());
  const tr = traceLasers(w);
  assert.equal(tr.segments.length, 1);
  assert.equal(tr.spots.length, 1);
  assert.ok(beamThrough(tr, { x: 2, y: 0, w: 0.5, h: 0.5 }));
  assert.ok(!beamThrough(tr, { x: 5, y: 0, w: 0.5, h: 0.5 }), 'nothing gets past the wood');
  assert.ok(!beamThrough(tr, { x: 2, y: 2, w: 0.5, h: 0.5 }));
  assert.deepEqual(traceLasers(w), tr);
});
