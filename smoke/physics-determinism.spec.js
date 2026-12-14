// 造物 promises that a scene simulates bit-for-bit the same in every browser (its engine only uses operations
// whose results the JavaScript spec pins down exactly, and computes its own sines and cosines). Its own tests
// compare Chromium with Node; this runs the same scenes — rigid bodies, water, breaking glass, jelly, laser light,
// fire and melting ice, magnets, explosions, portals, planets and black holes (with light bent round them), and every level's reference answer — in WebKit (Safari's JavaScriptCore) and compares the state fingerprints
// (and the traced light) with Node.
import { test, expect } from '@playwright/test';
import { buildWorld } from '../physics/js/engine/scene.js';
import { demo } from '../physics/js/engine/demos.js';
import { allLevels } from '../physics/js/engine/levels.js';
import { LevelRun, levelScene, canonical } from '../physics/js/engine/level-run.js';
import { traceLasers } from '../physics/js/engine/optics.js';

// demo id, steps
const SCENES = [['mixer', 240], ['ragdolls', 180], ['dam', 120], ['glass', 90], ['jelly', 150], ['prism', 1], ['lightshow', 120], ['fire', 300], ['magnets', 240], ['demolition', 240], ['portals', 240], ['space', 240], ['blackhole', 240]];

function inNode() {
  const scenes = SCENES.map(([id, n]) => {
    const w = buildWorld(demo(id).build());
    for (let i = 0; i < n; i++) w.step(1 / 60);
    return [w.fingerprint(), JSON.stringify(traceLasers(w).segments.map(t => [t.x0, t.y0, t.x1, t.y1, t.i, t.pts || null]))];
  });
  const levels = allLevels().map(l => {
    const r = new LevelRun(l, canonical(levelScene(l, l.solution()))).run();
    return [l.id, r.result, Math.round(r.time * 60), r.world.fingerprint()];
  });
  return { scenes, levels };
}

test('造物 simulates bit-for-bit the same in Safari’s engine as in Node', async ({ page }) => {
  await page.goto('physics/?fresh&blank');
  await page.waitForFunction(() => window.__zw);
  const got = await page.evaluate(async scenes => {
    const at = p => new URL(`js/engine/${p}`, location.href).href;
    const { buildWorld } = await import(at('scene.js'));
    const { demo } = await import(at('demos.js'));
    const { allLevels } = await import(at('levels.js'));
    const { LevelRun, levelScene, canonical } = await import(at('level-run.js'));
    const { traceLasers } = await import(at('optics.js'));
    const fingerprints = scenes.map(([id, n]) => {
      const w = buildWorld(demo(id).build());
      for (let i = 0; i < n; i++) w.step(1 / 60);
      return [w.fingerprint(), JSON.stringify(traceLasers(w).segments.map(t => [t.x0, t.y0, t.x1, t.y1, t.i, t.pts || null]))];
    });
    const levels = allLevels().map(l => {
      const r = new LevelRun(l, canonical(levelScene(l, l.solution()))).run();
      return [l.id, r.result, Math.round(r.time * 60), r.world.fingerprint()];
    });
    return { scenes: fingerprints, levels };
  }, SCENES);
  const want = inNode();
  expect(got.scenes, 'demo scenes').toEqual(want.scenes);
  expect(got.levels, 'level answers').toEqual(want.levels);
  for (const [id, result] of got.levels) expect(result, id).toBe('won');
});
