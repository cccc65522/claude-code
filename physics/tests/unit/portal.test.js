import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SceneBuilder } from '../../js/engine/build.js';
import { buildWorld, saveScene } from '../../js/engine/scene.js';
import { surfaceNear, PORTAL } from '../../js/engine/portal.js';
import { traceLasers } from '../../js/engine/optics.js';
import { demo } from '../../js/engine/demos.js';
import { level } from '../../js/engine/levels.js';
import { runLevel } from '../../js/engine/level-run.js';
import { run, close } from './helpers.js';

const S = { m: 'stone', fixed: true };
// a floor (top at y = 0) and a wall on the right (left face at x = 6) with a portal in each: down into the
// floor, out of the wall heading left
function floorAndWall(opt = {}) {
  const b = new SceneBuilder();
  b.box(0, -0.5, 40, 1, S);
  b.box(6.5, 4, 1, 8, S);
  b.portal(0, 0.01, 0, 1, opt.w ?? 1.4);
  if (!opt.unlinked) b.portal(5.99, 2, Math.PI / 2, 1);
  return b;
}

test('a ball dropped into a floor portal comes out of the wall portal sideways, as fast as it went in', () => {
  const b = floorAndWall();
  b.ball(0.2, 4, 0.3, { m: 'stone' });
  const w = buildWorld(b.scene());
  const ball = w.bodies[4];
  let warp = null, before = null;
  run(w, 2, () => {
    if (!warp && w.portals.events.length) warp = { ...w.portals.events[0], vx: ball.vx, vy: ball.vy, x: ball.cx, y: ball.cy, a: ball.angle };
    if (!warp) before = { vx: ball.vx, vy: ball.vy, a: ball.angle };
  });
  assert.ok(warp, 'went through');
  // in: straight down at √(2·g·h) m/s (its centre fell 3.99 m to the opening); out: straight left, same speed
  assert.ok(close(warp.speed, Math.sqrt(2 * 10 * 3.99), 0.15), `speed ${warp.speed}`);
  assert.ok(close(Math.hypot(warp.vx, warp.vy), Math.hypot(before.vx, before.vy), 0.2), 'speed kept');
  assert.ok(warp.vx < -8 && Math.abs(warp.vy) < 0.5, `heading left: ${warp.vx.toFixed(2)}, ${warp.vy.toFixed(2)}`);
  // 0.2 m right of the floor portal's middle comes out 0.2 m below the wall portal's (turned by −90°... mirrored)
  assert.ok(close(warp.y, 1.8, 0.02) && warp.x < 6 && warp.x > 5.5, `came out at ${warp.x.toFixed(3)}, ${warp.y.toFixed(3)}`);
  // turned with it: entering −y, leaving −x is a quarter turn
  assert.ok(close(Math.abs(warp.a - before.a), Math.PI / 2, 0.05), `turned by ${(warp.a - before.a).toFixed(3)}`);
  // and it flew off across the room
  assert.ok(ball.cx < 1 && ball.cy < 0.5, `landed at ${ball.cx.toFixed(2)}, ${ball.cy.toFixed(2)}`);
});

test('only what fits goes through; an unlinked portal and things tied to others stay shut', () => {
  // wider than the opening: rests on the floor across it
  let b = floorAndWall();
  b.box(0, 0.3, 2, 0.6);
  let w = buildWorld(b.scene());
  run(w, 2);
  assert.ok(close(w.bodies[4].cy, 0.3, 0.02), `wide plank rests: ${w.bodies[4].cy.toFixed(3)}`);
  // narrower: drops through
  b = floorAndWall();
  b.box(0, 0.3, 1, 0.6);
  w = buildWorld(b.scene());
  run(w, 2);
  assert.ok(w.bodies[4].cx > 2, `narrow box went through: ${w.bodies[4].cx.toFixed(2)}`);
  // an unlinked portal is just floor
  b = floorAndWall({ unlinked: true });
  b.ball(0, 2, 0.3);
  w = buildWorld(b.scene());
  run(w, 2);
  assert.ok(close(w.bodies[3].cy, 0.3, 0.02), `ball rests on an unlinked portal: ${w.bodies[3].cy.toFixed(3)}`);
  // two balls welded together don't pass
  b = floorAndWall();
  const p = b.ball(-0.2, 2, 0.25), q = b.ball(0.2, 2, 0.25);
  b.weld(p, q, 0, 2);
  w = buildWorld(b.scene());
  run(w, 2);
  assert.ok(w.bodies[4].cy > 0.2 && w.bodies[5].cy > 0.2, 'welded pair stays on the floor');
});

test('a portal in the air: things going into its front pass, things coming at its back go by', () => {
  const b = new SceneBuilder();
  b.portal(0, 0, -Math.PI / 2, 1); // facing +x
  b.portal(10, 5, -Math.PI / 2, 1); // facing +x too: in at the first, out heading −x… mirrored: out of the front, heading +x
  b.ball(2, -0.4, 0.2, { v: [-6, 0] }); // coming at the first one's front
  b.ball(-2, 0.4, 0.2, { v: [6, 0] }); // coming at its back (and missing the other ball)
  const w = buildWorld({ ...b.scene(), g: [0, 0] });
  const [, , front, back] = w.bodies;
  run(w, 1);
  // turned half round: 0.4 m below the middle of one comes out 0.4 m above the middle of the other
  assert.ok(front.cx > 10 && close(front.cy, 5.4, 0.01) && front.vx > 5.9, `front one out of the far portal: ${front.cx.toFixed(2)}, ${front.cy.toFixed(2)}`);
  assert.ok(back.cx > 3 && close(back.cy, 0.4, 1e-9), `back one went straight past: ${back.cx.toFixed(2)}`);
});

test('water poured into a floor portal pours out of the other one, every drop', () => {
  const b = floorAndWall();
  b.water(-0.5, 0.2, 0.5, 1.5);
  const w = buildWorld(b.scene());
  const n = w.fluid.n;
  run(w, 2);
  let out = 0;
  for (let i = 0; i < w.fluid.n; i++) if (w.fluid.x[i] < -0.8 || w.fluid.x[i] > 0.8 || w.fluid.y[i] > 1.6) out++;
  assert.equal(w.fluid.n, n, 'no drops lost');
  assert.ok(out > n * 0.5, `${out} of ${n} drops came out of the wall`);
  for (let i = 0; i < w.fluid.n; i++) assert.ok(w.fluid.y[i] > -0.1, 'none went into the floor');
});

test('a laser shines through a portal; the back of a portal and the wall beside it block it', () => {
  const laser = (x, y, a) => ({ shape: { t: 'box', w: 0.6, h: 0.26 }, x, y, a, m: 'metal', tag: 'laser', beam: 'red', fixed: true });
  // straight down into the floor portal, 0.3 m right of its middle
  let b = floorAndWall();
  b.add(laser(0.3, 3, -Math.PI / 2));
  let tr = traceLasers(buildWorld(b.scene()));
  assert.equal(tr.segments.length, 2);
  const [s0, s1] = tr.segments;
  assert.ok(close(s0.y1, 0.01, 1e-6), 'into the floor portal');
  // (the saved angle of the wall portal is rounded to 1e-4 rad, so the exit is a hair off 1.7)
  assert.ok(close(s1.x0, 5.99, 1e-3) && close(s1.y0, 1.7, 1e-4) && s1.x1 < -50 && close(s1.y1, 1.7, 1e-3), `out of the wall heading left at y = ${s1.y0}`);
  // down onto the floor beside the opening: absorbed
  b = floorAndWall();
  b.add(laser(1.5, 3, -Math.PI / 2));
  tr = traceLasers(buildWorld(b.scene()));
  assert.equal(tr.segments.length, 1);
  assert.equal(tr.spots.length, 1);
  // a portal in the air, lit from behind: the beam goes straight through it
  b = new SceneBuilder();
  b.portal(0, 0, 0, 1);
  b.portal(5, 5, 0, 1);
  b.add(laser(0, -3, Math.PI / 2));
  tr = traceLasers(buildWorld(b.scene()));
  assert.equal(tr.segments.length, 1, 'not teleported from behind');
  // two portals facing each other: the beam loops but the trace stops
  b = new SceneBuilder();
  b.portal(0, 0, -Math.PI / 2, 1);
  b.portal(4, 0, Math.PI / 2, 1);
  b.add(laser(2, 0, Math.PI));
  tr = traceLasers(buildWorld(b.scene()));
  assert.ok(tr.segments.length > 5 && tr.segments.length < 100, `${tr.segments.length} segments`);
});

test('portals keep a falling ball falling forever, no faster than the speed limit', () => {
  const b = new SceneBuilder();
  b.box(0, -0.5, 10, 1, S);
  b.box(0, 6.5, 10, 1, S);
  b.portal(0, 0.01, 0, 1);
  b.portal(0, 5.99, Math.PI, 1);
  b.ball(0, 3, 0.3);
  const w = buildWorld(b.scene());
  const ball = w.bodies[4];
  let warps = 0;
  run(w, 8, () => { warps += w.portals.events.length; assert.ok(ball.cy > -0.3 && ball.cy < 6.3, `inside: ${ball.cy}`); });
  assert.ok(warps > 20, `${warps} times round`);
  assert.ok(Math.hypot(ball.vx, ball.vy) <= 100 + 1e-9);
});

test('tapping near a wall finds its surface and which way it faces', () => {
  const b = floorAndWall();
  const w = buildWorld(b.scene());
  const s = surfaceNear(w, 5.6, 3, 0.8);
  assert.ok(close(s.x, 6, 1e-9) && close(s.y, 3, 1e-9) && close(s.nx, -1, 1e-9) && close(s.ny, 0, 1e-9), JSON.stringify(s));
  assert.ok(close(s.edge, 8, 1e-9));
  assert.equal(surfaceNear(w, 3, 3, 0.8), null, 'nothing near the middle of the room');
  assert.ok(close(surfaceNear(w, -3, 0.4, 0.8).ny, 1, 1e-9), 'the floor faces up');
  assert.ok(PORTAL.width > 1, 'the default opening fits a 1 m box');
});

test('portals are saved with their pair, and a save in mid-flight replays the same', () => {
  const sc = demo('portals').build();
  const w1 = buildWorld(sc);
  run(w1, 1.1); // the stone ball has just come out of the pillar
  const mid = JSON.parse(JSON.stringify(saveScene(w1)));
  const pids = mid.bodies.filter(b => b.tag === 'portal').map(b => b.pid);
  assert.deepEqual(pids, [1, 1, 2, 2, 3, 3]);
  const w2 = buildWorld(mid);
  const again = buildWorld(JSON.parse(JSON.stringify(mid)));
  run(w2, 1.5);
  run(again, 1.5);
  assert.equal(w2.fingerprint(), again.fingerprint(), 'loading the same save gives the same run');
  // and from the start, twice
  const a = buildWorld(demo('portals').build()), c = buildWorld(demo('portals').build());
  run(a, 3);
  run(c, 3);
  assert.equal(a.fingerprint(), c.fingerprint());
});

test('the portal demo: water loops in its tube, the ball flies out and knocks the tower over', () => {
  const w = buildWorld(demo('portals').build());
  const n = w.fluid.n;
  const tower = w.bodies.filter(b => b.mat === 'wood' && b.shapeSpec.t === 'box');
  run(w, 6);
  assert.equal(w.fluid.n, n);
  for (let i = 0; i < w.fluid.n; i++) assert.ok(w.fluid.x[i] > -9.9 && w.fluid.x[i] < -8.1, 'water stays in the tube');
  assert.ok(tower.filter(t => t.cy < 0.5).length >= 3, 'the tower came down');
  const tr = traceLasers(w);
  assert.ok(new Set(tr.segments.map(s => s.color)).size >= 7, 'a rainbow out of the prism');
});

test('level 穿墙: a portal on the ground or in the wrong place loses', () => {
  const l = level('portal');
  const portal = (x, y, a) => ({ bodies: [{ shape: { t: 'box', w: 1.4, h: 0.16 }, x, y, a, m: 'stone', tag: 'portal', pid: 1, fixed: true }], joints: [] });
  assert.equal(runLevel(l, portal(-3.5, 0.01, 0)).result, 'lost', 'on the ground: the ball just bounces up and down');
  assert.equal(runLevel(l, portal(-4.69, 4, -Math.PI / 2)).result, 'lost', 'on the shaft wall: falls short');
});
