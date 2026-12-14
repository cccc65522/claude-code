import { test, expect } from '@playwright/test';
import { trackErrors, expectNoProblems, open, setView, tool, drag, click, path, bodyCount, jointCount, lastBody, fastForward, toPage } from './helpers.js';
import { buildWorld } from '../../js/engine/scene.js';
import { demo, DEMOS } from '../../js/engine/demos.js';
import { allLevels } from '../../js/engine/levels.js';
import { levelScene, LevelRun, canonical } from '../../js/engine/level-run.js';

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'mouse tests');
});

const VIEW = { x: 0, y: 4, scale: 50 };

test('first visit opens the wrecking-ball demo, and it plays', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page, 'fresh');
  expect(await bodyCount(page)).toBeGreaterThan(90);
  await expect(page.locator('#play')).toHaveAccessibleName('播放');
  const before = await page.evaluate(() => window.__zw.app.world.fingerprint());
  await page.locator('#play').click();
  await expect(page.locator('#play')).toHaveAccessibleName('暂停');
  await page.waitForTimeout(500);
  await page.locator('#play').click();
  const after = await page.evaluate(() => window.__zw.app.world.fingerprint());
  expect(after).not.toBe(before);
  // reset puts every body back where it started
  await page.locator('[data-cmd="reset"]').click();
  expect(await page.evaluate(() => window.__zw.app.world.fingerprint())).toBe(before);
  expectNoProblems(problems);
});

test('box tool: drag a box, it falls and comes to rest on the floor', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await setView(page, VIEW);
  await tool(page, 'box');
  await drag(page, [[-1, 6], [1, 4.8]]);
  expect(await bodyCount(page)).toBe(2);
  let b = await lastBody(page);
  expect(b.shape).toBe('box');
  expect(b.y).toBeCloseTo(5.4, 1);
  await fastForward(page, 180);
  b = await lastBody(page);
  expect(b.y).toBeCloseTo(0.6, 1);
  expect(b.awake).toBe(false);
  expectNoProblems(problems);
});

test('pen: a closed loop becomes a solid shape, an open stroke a line; materials and fixed apply', async ({ page }) => {
  await open(page);
  await setView(page, VIEW);
  await tool(page, 'draw');
  await page.locator('#matbar [data-mat="rubber"]').click();
  const loop = [];
  for (let i = 0; i <= 40; i++) loop.push([-3 + 1.2 * Math.cos(i / 40 * 2 * Math.PI), 5 + Math.sin(i / 40 * 2 * Math.PI) * (i % 4 < 2 ? 1.2 : 0.7)]);
  await drag(page, loop, 2);
  let b = await lastBody(page);
  expect(b.shape).toBe('poly');
  expect(b.mat).toBe('rubber');
  await page.locator('#matbar .fixed-toggle').click();
  await drag(page, path([[1, 3], [3, 4], [5, 3]]), 2);
  b = await lastBody(page);
  expect(b.shape).toBe('line');
  expect(b.fixed).toBe(true);
  expect(await bodyCount(page)).toBe(3);
});

test('circle tool: tap for a ball, drag for a size', async ({ page }) => {
  await open(page);
  await setView(page, VIEW);
  await tool(page, 'circle');
  await click(page, 0, 5);
  expect(await page.evaluate(() => window.__zw.app.world.bodies.at(-1).shapeSpec.r)).toBe(0.5);
  await drag(page, [[3, 5], [4.2, 5]]);
  expect(await page.evaluate(() => window.__zw.app.world.bodies.at(-1).shapeSpec.r)).toBeCloseTo(1.2, 1);
});

test('pin a plank to the background: it swings around the pin', async ({ page }) => {
  await open(page);
  await setView(page, VIEW);
  await tool(page, 'box');
  await drag(page, [[-2, 5.15], [2, 4.85]]);
  await tool(page, 'pin');
  await click(page, -1.8, 5);
  expect(await jointCount(page)).toBe(1);
  await fastForward(page, 60);
  const b = await lastBody(page);
  expect(Math.abs(b.angle)).toBeGreaterThan(0.5); // swung down
  const anchor = await page.evaluate(() => window.__zw.app.world.joints[0].worldAnchorB());
  expect(anchor.x).toBeCloseTo(-1.8, 1);
  expect(anchor.y).toBeCloseTo(5, 1);
});

test('motor tool spins a wheel; the inspector changes its speed and direction', async ({ page }) => {
  await open(page);
  await setView(page, VIEW);
  await tool(page, 'circle');
  await drag(page, [[0, 5], [0.8, 5]]);
  await tool(page, 'motor');
  await click(page, 0, 5);
  await fastForward(page, 60);
  const w = await page.evaluate(() => window.__zw.app.world.bodies.at(-1).w);
  expect(w).toBeCloseTo(-6, 1);
  await page.locator('#play').click(); // pause
  await tool(page, 'hand');
  await click(page, 0, 5); // selects the motor glyph at the wheel centre
  await expect(page.locator('#inspector h3')).toContainText('马达');
  await page.locator('#inspector button', { hasText: '改成逆时针' }).click();
  expect(await page.evaluate(() => window.__zw.app.world.joints[0].motorSpeed)).toBeCloseTo(6, 5);
});

test('spring and rope tools; the eraser cuts a rope', async ({ page }) => {
  await open(page);
  await setView(page, VIEW);
  await tool(page, 'box');
  await drag(page, [[-3.5, 3.5], [-2.5, 2.5]]);
  await drag(page, [[2.5, 3.5], [3.5, 2.5]]);
  await tool(page, 'spring');
  await drag(page, [[-3, 6.5], [-3, 3]]);
  expect(await page.evaluate(() => window.__zw.app.world.joints.at(-1).kind)).toBe('spring');
  await tool(page, 'rope');
  await drag(page, [[3, 7], [3, 3]]);
  const links = await page.evaluate(() => window.__zw.app.world.bodies.filter(b => b.tag === 'link').length);
  expect(links).toBeGreaterThan(8);
  expect(await page.evaluate(() => window.__zw.app.world.joints.some(j => j.kind === 'rope'))).toBe(true);
  await fastForward(page, 120);
  // both boxes hang
  const ys = await page.evaluate(() => window.__zw.app.world.bodies.slice(1, 3).map(b => b.y));
  expect(ys[0]).toBeGreaterThan(1.5);
  expect(ys[1]).toBeGreaterThan(1.5);
  await page.locator('#play').click();
  await tool(page, 'eraser');
  const mid = await page.evaluate(() => { const l = window.__zw.app.world.bodies.filter(b => b.tag === 'link')[5]; return [l.x, l.y]; });
  await click(page, ...mid);
  expect(await page.evaluate(() => window.__zw.app.world.joints.some(j => j.kind === 'rope'))).toBe(false);
  await fastForward(page, 120);
  const y = await page.evaluate(() => window.__zw.app.world.bodies[2].y);
  expect(y).toBeLessThan(0.6); // the cut box fell to the floor
});

test('undo and redo, also with the keyboard', async ({ page }) => {
  await open(page);
  await setView(page, VIEW);
  await tool(page, 'circle');
  await click(page, 0, 5);
  await click(page, 2, 5);
  expect(await bodyCount(page)).toBe(3);
  await page.locator('[data-cmd="undo"]:visible').click();
  expect(await bodyCount(page)).toBe(2);
  await page.keyboard.press('Control+z');
  expect(await bodyCount(page)).toBe(1);
  await page.keyboard.press('Control+Shift+z');
  expect(await bodyCount(page)).toBe(2);
  await page.locator('[data-cmd="redo"]:visible').click();
  expect(await bodyCount(page)).toBe(3);
});

test('drag a body while the simulation runs, move one while paused', async ({ page }) => {
  await open(page);
  await setView(page, VIEW);
  await tool(page, 'box');
  await click(page, 0, 0.5);
  await tool(page, 'hand');
  await drag(page, [[0, 0.5], [3, 0.6]]); // paused: moves it
  let b = await lastBody(page);
  expect(b.x).toBeCloseTo(3, 1);
  await page.keyboard.press('Space');
  await page.waitForTimeout(100);
  const p0 = await toPage(page, 3, 0.5), p1 = await toPage(page, 3, 4);
  await page.mouse.move(p0.x, p0.y);
  await page.mouse.down();
  await page.mouse.move(p1.x, p1.y, { steps: 5 });
  await page.waitForTimeout(600);
  b = await lastBody(page);
  expect(b.y).toBeGreaterThan(2.5); // lifted by the mouse spring
  await page.mouse.up();
  await page.keyboard.press('Space');
});

test('rewind: scrubbing back restores an earlier moment', async ({ page }) => {
  await open(page);
  await setView(page, VIEW);
  await tool(page, 'circle');
  await click(page, 0, 8);
  // step by hand (not in real time) and remember where the ball was at one moment
  const mid = await page.evaluate(() => {
    const { app } = window.__zw;
    app.play();
    app.running = false;
    let mid = null;
    for (let i = 1; i <= 100; i++) {
      app.stepOnce();
      if (i === 41) { const b = app.world.bodies.at(-1); mid = { t: app.world.time, y: b.y }; } // frames are kept every other step
    }
    app.updateChrome();
    return mid;
  });
  await expect(page.locator('#timeline')).toBeVisible();
  const idx = await page.evaluate(t => window.__zw.app.recorder.times.findIndex(x => Math.abs(x - t) < 1e-9), mid.t);
  expect(idx).toBeGreaterThan(0);
  await page.locator('#scrub').evaluate((el, i) => { el.value = String(i); el.dispatchEvent(new Event('input', { bubbles: true })); }, idx);
  const back = await lastBody(page);
  expect(back.y).toBeCloseTo(mid.y, 4);
  await expect(page.locator('#scrub-time')).toContainText('秒');
  // playing on from the past drops the future
  await page.locator('#play').click();
  await page.locator('#play').click();
  expect(await page.evaluate(() => window.__zw.app.recorder.length)).toBeLessThan(idx + 40);
});

test('share link opens the same scene in a new page', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page);
  await setView(page, VIEW);
  await tool(page, 'box');
  await drag(page, [[-1, 3], [1, 2]]);
  await tool(page, 'circle');
  await click(page, 3, 4);
  await page.locator('[data-cmd="menu"]').click();
  await page.getByRole('menuitem', { name: '分享链接' }).click();
  const url = await page.locator('.share-link').textContent();
  expect(url).toContain('#s=');
  const want = await page.evaluate(() => JSON.stringify(window.__zw.app.world.bodies.map(b => [b.shapeSpec.t, Math.round(b.x * 100), Math.round(b.y * 100)])));
  const other = await context.newPage();
  await other.goto(url);
  await other.waitForFunction(() => window.__zw && window.__zw.app.world.bodies.length === 3);
  const got = await other.evaluate(() => JSON.stringify(window.__zw.app.world.bodies.map(b => [b.shapeSpec.t, Math.round(b.x * 100), Math.round(b.y * 100)])));
  expect(got).toBe(want);
});

test('the canvas is saved and comes back after a reload', async ({ page }) => {
  await open(page);
  await setView(page, VIEW);
  await tool(page, 'box');
  await drag(page, [[-1, 3], [1, 2]]);
  await page.evaluate(() => window.__zw.app.saveNow());
  await page.goto('/');
  await page.waitForFunction(() => window.__zw && window.__zw.app.world);
  expect(await bodyCount(page)).toBe(2);
});

test('every demo loads from the scenes dialog and runs', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await page.locator('[data-cmd="scenes"]').click();
  await expect(page.locator('.card')).toHaveCount(DEMOS.length);
  await page.locator('.card', { hasText: '高尔顿板' }).click();
  expect(await bodyCount(page)).toBeGreaterThan(300);
  await fastForward(page, 120);
  expectNoProblems(problems);
});

test('the browser simulates bit-for-bit like Node', async ({ page }) => {
  await open(page);
  const scene = demo('mixer').build();
  const nodeWorld = buildWorld(scene);
  for (let i = 0; i < 240; i++) nodeWorld.step(1 / 60);
  const browser = await page.evaluate(async scene => {
    const { buildWorld } = await import('/js/engine/scene.js');
    const w = buildWorld(scene);
    for (let i = 0; i < 240; i++) w.step(1 / 60);
    return w.fingerprint();
  }, scene);
  expect(browser).toBe(nodeWorld.fingerprint());
});

test('level 1: draw a bridge with the mouse and win', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page, 'fresh&level=bridge');
  await expect(page.locator('#level-hud')).toBeVisible();
  await expect(page.locator('#hud-name')).toContainText('搭桥');
  // drawing in the hatched area is refused
  await tool(page, 'box');
  await drag(page, [[-8, 7], [-7, 6]]);
  await expect(page.locator('#toast')).toContainText('斜线');
  expect(await bodyCount(page)).toBe(3);
  await tool(page, 'draw');
  await drag(page, path([[-2.6, 2.3], [2.2, 2.3]], 10), 2);
  expect(await bodyCount(page)).toBe(4);
  await expect(page.locator('#hud-usage')).toContainText('形状 1/2');
  await page.locator('#play').click(); // 开始
  await expect(page.getByRole('dialog', { name: '过关：搭桥' })).toBeVisible({ timeout: 15000 });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('zaowu:progress')).bridge.done)).toBe(true);
  expectNoProblems(problems);
});

test('a failed level run goes back to the editing state', async ({ page }) => {
  await open(page, 'fresh&level=bridge');
  await page.locator('#play').click();
  await expect(page.locator('#toast')).toContainText('没成功', { timeout: 10000 });
  await expect(page.locator('#play')).toHaveAccessibleName('开始', { timeout: 5000 });
  expect(await page.evaluate(() => window.__zw.app.world.bodies.find(b => b.tag === 'ball').y)).toBeGreaterThan(5);
});

test('in the browser, every level’s answer wins exactly as in Node', async ({ page }) => {
  await open(page);
  for (const lvl of allLevels()) {
    const nodeRun = new LevelRun(lvl, canonical(levelScene(lvl, lvl.solution())));
    const r = nodeRun.run();
    const got = await page.evaluate(async id => {
      const { app } = window.__zw;
      app.enterLevel(id);
      const { level } = app;
      const { levelScene } = await import('/js/engine/level-run.js');
      const { buildWorld } = await import('/js/engine/scene.js');
      app.setWorld(buildWorld(levelScene(level, level.solution())));
      app.levelStart();
      app.running = false; // step by hand, not in real time
      let result = null;
      while (!result) result = app.levelRun.step();
      const steps = app.levelRun.steps, fp = app.world.fingerprint();
      app.levelStop();
      return { result, steps, fp };
    }, lvl.id);
    expect(got.result, lvl.name).toBe('won');
    expect(got.steps, lvl.name).toBe(Math.round(r.time * 60));
    expect(got.fp, lvl.name).toBe(r.world.fingerprint());
  }
});

test('level answer button and level select', async ({ page }) => {
  await open(page, 'fresh&level=nails');
  await page.locator('[data-cmd="level-hint"]').click();
  await page.getByRole('button', { name: '看答案' }).last().click();
  await expect(page.locator('#hud-usage')).toContainText('形状 1/1');
  await expect(page.locator('#hud-usage')).toContainText('钉子 2/2');
  await page.locator('#play').click();
  await expect(page.getByRole('dialog', { name: '过关：钉住' })).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: '下一关' }).click();
  await expect(page.locator('#hud-name')).toContainText('造车');
  await page.locator('[data-cmd="levels"]').click();
  await expect(page.locator('.card .badge')).toHaveCount(1);
  await page.locator('[data-close]').click();
  await page.locator('[data-cmd="level-exit"]').click();
  await expect(page.locator('#level-hud')).toBeHidden();
});

test('water: pour into a cup while paused, it settles when played; erase and undo', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await setView(page, VIEW);
  await tool(page, 'draw');
  await page.locator('#matbar .fixed-toggle').click();
  await drag(page, path([[-2, 4.5], [-2, 1], [2, 1], [2, 4.5]], 8), 2);
  await tool(page, 'water');
  await drag(page, path([[-1.4, 3], [1.4, 3], [1.4, 3.6], [-1.4, 3.6]], 12), 2);
  const n = await page.evaluate(() => window.__zw.app.world.fluid.n);
  expect(n).toBeGreaterThan(40);
  await expect(page.locator('#toolbar [data-tool="water"]')).toHaveAttribute('aria-pressed', 'true');
  await fastForward(page, 150);
  const inCup = await page.evaluate(() => {
    const f = window.__zw.app.world.fluid;
    let inside = 0;
    for (let i = 0; i < f.n; i++) if (f.x[i] > -2 && f.x[i] < 2 && f.y[i] > 1 && f.y[i] < 2.6) inside++;
    return inside / f.n;
  });
  expect(inCup).toBeGreaterThan(0.95);
  await page.locator('#play').click();
  await tool(page, 'eraser');
  await click(page, 0, 1.3);
  const after = await page.evaluate(() => window.__zw.app.world.fluid.n);
  expect(after).toBeLessThan(n);
  await page.keyboard.press('Control+z');
  expect(await page.evaluate(() => window.__zw.app.world.fluid.n)).toBe(n);
  expectNoProblems(problems);
});

test('glass: the cannonball smashes the window, shards fly, nothing errors', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page, 'fresh&demo=glass');
  const before = await page.evaluate(() => window.__zw.app.world.bodies.filter(b => b.mat === 'glass').length);
  const broke = await page.evaluate(() => {
    const { app } = window.__zw;
    app.play();
    app.running = false;
    let n = 0;
    for (let i = 0; i < 90; i++) { app.stepOnce(); n += app.world.shatters.length; }
    app.invalidate();
    return n;
  });
  expect(broke).toBeGreaterThan(3);
  const after = await page.evaluate(() => window.__zw.app.world.bodies.filter(b => b.mat === 'glass').length);
  expect(after).toBeGreaterThan(before + 20);
  // glass is in the material picker
  await expect(page.locator('#matbar [data-mat="glass"]')).toBeVisible();
  expectNoProblems(problems);
});

test('jelly: draw a soft box, it squashes and stands back up; select and erase it as one piece', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await setView(page, VIEW);
  await tool(page, 'box');
  await page.locator('#matbar [data-mat="jelly"]').click();
  await drag(page, [[-1, 4], [1, 2.6]]);
  const info = await page.evaluate(() => {
    const w = window.__zw.app.world;
    return { soft: w.softBodies.length, particles: w.bodies.filter(b => b.tag === 'jelly').length };
  });
  expect(info.soft).toBe(1);
  expect(info.particles).toBeGreaterThan(20);
  await fastForward(page, 180);
  // pause, then find a spot inside the jelly that is between its particles
  const h = await page.evaluate(() => {
    const { app } = window.__zw;
    app.pause();
    const sb = app.world.softBodies[0];
    const ys = sb.particles.map(p => p.y), xs = sb.particles.map(p => p.x);
    const box = { low: Math.min(...ys), high: Math.max(...ys), left: Math.min(...xs), right: Math.max(...xs) };
    for (let y = box.low + 0.3; y < box.high - 0.3; y += 0.02) {
      for (let x = box.left + 0.3; x < box.right - 0.3; x += 0.02) {
        if (!app.world.bodiesAt(x, y).length) return { ...box, gap: [x, y] };
      }
    }
    return box;
  });
  expect(h.low).toBeGreaterThan(0.05);
  expect(h.high - h.low).toBeGreaterThan(1.1);
  expect(h.gap, 'there is a gap between the particles').toBeTruthy();
  await tool(page, 'hand');
  await click(page, ...h.gap);
  await expect(page.locator('#inspector h3')).toContainText('果冻');
  await tool(page, 'eraser');
  await click(page, ...h.gap);
  expect(await page.evaluate(() => [window.__zw.app.world.softBodies.length, window.__zw.app.world.bodies.length])).toEqual([0, 1]);
  await page.keyboard.press('Control+z');
  expect(await page.evaluate(() => window.__zw.app.world.softBodies.length)).toBe(1);
  expectNoProblems(problems);
});

test('lasers: place one, bounce it off a mirror, switch to white light through a prism', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await setView(page, VIEW);
  await tool(page, 'laser');
  await drag(page, [[-5, 2], [-3, 2]]);
  expect(await page.evaluate(() => window.__zw.app.world.bodies.filter(b => b.tag === 'laser').length)).toBe(1);
  // a fixed metal mirror at 45°
  await tool(page, 'box');
  await page.locator('#matbar [data-mat="metal"]').click();
  await page.locator('#matbar .fixed-toggle').click();
  await drag(page, [[0.6, 2.05], [2.4, 1.95]]);
  await page.evaluate(() => { const b = window.__zw.app.world.bodies.at(-1); b.setTransform(b.x, b.y, Math.PI / 4); });
  const up = await page.evaluate(async () => {
    const { traceLasers } = await import('/js/engine/optics.js');
    const t = traceLasers(window.__zw.app.world);
    return t.segments.some(s => Math.abs(s.x1 - s.x0) < 1e-3 && s.y1 > s.y0 + 5);
  });
  expect(up, 'the mirror sends the beam straight up').toBe(true);
  // switch the laser to white light from the inspector
  await tool(page, 'hand');
  await click(page, -5, 2);
  await expect(page.locator('#inspector h3')).toContainText('激光器');
  await page.locator('#inspector .chip', { hasText: '白光' }).click();
  expect(await page.evaluate(() => window.__zw.app.world.bodies.find(b => b.tag === 'laser').beam)).toBe('white');
  // the prism demo splits white light into all seven colours
  await page.goto('/?fresh&demo=prism');
  await page.waitForFunction(() => window.__zw);
  const colours = await page.evaluate(async () => {
    const { traceLasers } = await import('/js/engine/optics.js');
    return new Set(traceLasers(window.__zw.app.world).segments.map(s => s.color)).size;
  });
  expect(colours).toBeGreaterThanOrEqual(7);
  expectNoProblems(problems);
});

test('fire: light wood with the fire tool, it spreads and burns away; water puts a fire out; ice melts', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await setView(page, VIEW);
  await tool(page, 'box');
  await page.locator('#matbar [data-mat="wood"]').click();
  await click(page, -3, 0.5);
  await click(page, -2, 0.5); // touching the first
  await click(page, 3, 0.5);
  await page.locator('#matbar [data-mat="ice"]').click();
  await click(page, 5, 0.5);
  expect(await bodyCount(page)).toBe(5);
  // stone doesn't burn: a hint, and nothing happens
  await tool(page, 'fire');
  await click(page, 0, -0.3);
  await expect(page.locator('.toast')).toContainText('烧不着');
  // a tap lights the wood and starts the clock
  await click(page, -3, 0.5);
  expect(await page.evaluate(() => window.__zw.app.running)).toBe(true);
  expect(await page.evaluate(() => window.__zw.app.world.bodies[1].burning)).toBe(true);
  await page.waitForFunction(() => window.__zw.app.world.bodies[2].burning, null, { timeout: 15000 });
  // water on the other fire puts it out
  await click(page, 3, 0.5);
  expect(await page.evaluate(() => window.__zw.app.world.bodies[3].burning)).toBe(true);
  await tool(page, 'water');
  await drag(page, [[2.6, 3], [3.4, 3], [2.6, 3.2], [3.4, 3.2]], 10);
  await page.waitForFunction(() => !window.__zw.app.world.bodies.find(b => b.x > 2 && b.x < 4 && b.mat === 'wood').burning, null, { timeout: 15000 });
  // holding the torch on ice melts it into water
  await tool(page, 'fire');
  const ice = await toPage(page, 5, 0.5);
  const water0 = await page.evaluate(() => window.__zw.app.world.fluid.n);
  await page.mouse.move(ice.x, ice.y);
  await page.mouse.down();
  await page.waitForFunction(n => window.__zw.app.world.fluid.n > n + 5, water0, { timeout: 15000 });
  await page.mouse.up();
  // the first fire burns the two blocks away
  await page.waitForFunction(() => window.__zw.app.world.bodies.filter(b => b.mat === 'wood').length === 1, null, { timeout: 30000 });
  // reset brings everything back unburnt
  await page.locator('[data-cmd="reset"]').click();
  expect(await page.evaluate(() => window.__zw.app.world.bodies.filter(b => b.mat === 'wood' && !b.burning && b.fuel === null).length)).toBe(3);
  expectNoProblems(problems);
});

test('magnets: drag one out S→N, it pulls metal but not wood; the inspector flips and strengthens it; the magnet gate level', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await setView(page, VIEW);
  await tool(page, 'box');
  await page.locator('#matbar [data-mat="metal"]').click();
  await click(page, 2.2, 0.5);
  await page.locator('#matbar [data-mat="wood"]').click();
  await click(page, -3.2, 0.5);
  await tool(page, 'magnet');
  await drag(page, [[-0.6, 0.2], [0.6, 0.2]]); // south end at the left, north end at the right
  expect(await bodyCount(page)).toBe(4);
  const m = await lastBody(page);
  expect(await page.evaluate(() => window.__zw.app.world.bodies.at(-1).tag)).toBe('magnet');
  expect(m.angle).toBeCloseTo(0, 2);
  await expect(page.locator('.toast')).toContainText('N 极红');
  await page.locator('#play').click();
  // the magnet and the iron block pull together (the lighter magnet slides over to the block)
  await page.waitForFunction(() => { const w = window.__zw.app.world; return w.bodies[1].x - w.bodies[3].x < 1.15; }, null, { timeout: 10000 });
  expect(await page.evaluate(() => window.__zw.app.world.bodies[2].x)).toBeCloseTo(-3.2, 2);
  await page.locator('#play').click();
  // the inspector: strength and a flip
  await tool(page, 'hand');
  const at = await page.evaluate(() => { const b = window.__zw.app.world.bodies.find(b => b.tag === 'magnet'); return [b.x, b.y]; });
  await click(page, at[0], at[1]);
  await expect(page.locator('#inspector h3')).toContainText('磁铁');
  await page.locator('#inspector .chip', { hasText: '强' }).click();
  const a0 = await page.evaluate(() => window.__zw.app.world.bodies.find(b => b.tag === 'magnet').angle);
  await page.locator('#inspector button', { hasText: '翻转' }).click();
  const after = await page.evaluate(() => { const b = window.__zw.app.world.bodies.find(b => b.tag === 'magnet'); return { mag: b.mag, angle: b.angle }; });
  expect(after.mag).toBe(2);
  expect(Math.abs(after.angle - a0 - Math.PI)).toBeLessThan(1e-6);

  // level 磁门: a fixed magnet swings the iron gate open
  await page.goto('/?fresh&level=gate');
  await page.waitForFunction(() => window.__zw && window.__zw.app.levelMode);
  await tool(page, 'magnet');
  await page.locator('#matbar .fixed-toggle').click();
  await drag(page, [[-1.9, 1.9], [-0.7, 1.9]]);
  await expect(page.locator('#hud-usage')).toContainText('形状 1/1');
  await page.locator('#play').click();
  await expect(page.getByRole('dialog', { name: '过关：磁门' })).toBeVisible({ timeout: 15000 });
  expectNoProblems(problems);
});

test('TNT: light a charge with the fire tool, it blasts a box away and sets off the next charge; the bomb sets off TNT too; level 炸柱', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await setView(page, VIEW);
  await tool(page, 'box');
  await page.locator('#matbar [data-mat="tnt"]').click();
  await expect(page.locator('#toast')).toContainText('炸药');
  await click(page, -4, 0.5);
  await click(page, -1.5, 0.5);
  await page.locator('#matbar [data-mat="wood"]').click();
  await click(page, 1, 0.5);
  expect(await bodyCount(page)).toBe(4);
  await tool(page, 'fire');
  await click(page, -4, 0.5);
  expect(await page.evaluate(() => window.__zw.app.running)).toBe(true);
  // both charges go off (the second one from the first one's blast) and the wooden box is thrown
  await page.waitForFunction(() => !window.__zw.app.world.bodies.some(b => b.mat === 'tnt'), null, { timeout: 10000 });
  await page.waitForFunction(() => window.__zw.app.world.bodies.find(b => b.mat === 'wood').x > 2, null, { timeout: 5000 });
  // the bomb sets off a charge it reaches
  await page.locator('[data-cmd="reset"]').click();
  expect(await page.evaluate(() => window.__zw.app.world.bodies.filter(b => b.mat === 'tnt').length)).toBe(2);
  await tool(page, 'bomb');
  await click(page, -5, 1.5);
  await page.waitForFunction(() => !window.__zw.app.world.bodies.some(b => b.mat === 'tnt'), null, { timeout: 10000 });

  // level 炸柱: a charge in the laser beam next to the pillar
  await page.goto('/?fresh&level=blast');
  await page.waitForFunction(() => window.__zw && window.__zw.app.levelMode);
  await tool(page, 'box');
  await page.locator('#matbar [data-mat="tnt"]').click();
  await drag(page, [[-1.05, 0], [-0.45, 0.6]]);
  await page.locator('#play').click();
  await expect(page.getByRole('dialog', { name: '过关：炸柱' })).toBeVisible({ timeout: 15000 });
  expectNoProblems(problems);
});

test('portals: open one on the floor and one in the air, a ball dropped in flies out of the other; flip it in the inspector; level 穿墙', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await setView(page, VIEW);
  await tool(page, 'portal');
  // tapped just above the floor: it opens on the floor, facing up
  await click(page, -4, 0.3);
  await expect(page.locator('#toast')).toContainText('传送门');
  let portals = await page.evaluate(() => window.__zw.app.world.bodies.filter(b => b.tag === 'portal').map(b => ({ x: b.x, y: b.y, a: b.angle, pid: b.pid })));
  expect(portals).toHaveLength(1);
  expect(Math.abs(portals[0].y - 0.01)).toBeLessThan(1e-6);
  expect(Math.abs(portals[0].a)).toBeLessThan(1e-6);
  // dragged in the air: faces the way it was dragged (right)
  await drag(page, [[2, 3], [3.5, 3]]);
  await expect(page.locator('#toast')).toContainText('连通');
  portals = await page.evaluate(() => window.__zw.app.world.bodies.filter(b => b.tag === 'portal').map(b => ({ x: b.x, y: b.y, a: b.angle, pid: b.pid })));
  expect(portals).toHaveLength(2);
  expect(portals[1].pid).toBe(portals[0].pid);
  await tool(page, 'circle');
  await click(page, -4, 3);
  await page.locator('#play').click();
  // in through the floor, out of the air portal heading right
  await page.waitForFunction(() => { const b = window.__zw.app.world.bodies.find(b => b.shapeSpec.t === 'circle'); return b.x > 3 && b.vx > 3; }, null, { timeout: 8000 });
  await page.locator('[data-cmd="reset"]').click();
  // select the floor portal and turn it round
  await tool(page, 'hand');
  await click(page, -4, 0.02);
  await expect(page.locator('#inspector h3')).toContainText('传送门');
  await page.locator('#inspector button', { hasText: '翻转朝向' }).click();
  const a = await page.evaluate(() => window.__zw.app.world.bodies.find(b => b.tag === 'portal').angle);
  expect(Math.abs(Math.abs(a) - Math.PI)).toBeLessThan(1e-6);

  // level 穿墙: one portal on the slope
  await page.goto('/?fresh&level=portal');
  await page.waitForFunction(() => window.__zw && window.__zw.app.levelMode);
  await tool(page, 'portal');
  await click(page, -1.5, 1.1);
  await page.locator('#play').click();
  await expect(page.getByRole('dialog', { name: '过关：穿墙' })).toBeVisible({ timeout: 15000 });
  expectNoProblems(problems);
});

test('planets: weightless, a ball falls toward a planet; collapse it into a black hole that swallows the ball; the 黑洞 chip; level 引力弹弓', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await setView(page, VIEW);
  await page.locator('[data-cmd="menu"]').click();
  await page.getByRole('menuitemcheckbox', { name: '失重（太空）' }).click();
  expect(await page.evaluate(() => [window.__zw.app.world.gravity.x, window.__zw.app.world.gravity.y])).toEqual([0, 0]);
  await page.keyboard.press('Escape');
  await tool(page, 'planet');
  await click(page, 0, 4);
  await expect(page.locator('#toast')).toContainText('星球');
  const planet = await lastBody(page);
  expect(planet.tag).toBe('planet');
  await tool(page, 'circle');
  await click(page, 3, 4);
  await page.locator('#play').click();
  // nothing pulls it down any more, but the planet pulls it sideways
  await page.waitForFunction(() => { const b = window.__zw.app.world.bodies.find(b => b.shapeSpec.t === 'circle' && b.tag !== 'planet'); return b.x < 2.4 && Math.abs(b.y - 4) < 0.05; }, null, { timeout: 8000 });
  await page.locator('[data-cmd="reset"]').click();
  // select the planet and collapse it
  await tool(page, 'hand');
  await click(page, 0, 4);
  await expect(page.locator('#inspector h3')).toContainText('星球');
  await page.locator('#inspector button', { hasText: '坍缩成黑洞' }).click();
  await expect(page.locator('#inspector h3')).toContainText('黑洞');
  expect(await page.evaluate(() => window.__zw.app.world.bodies.filter(b => b.tag === 'hole').length)).toBe(1);
  await page.locator('#play').click();
  await page.waitForFunction(() => !window.__zw.app.world.bodies.some(b => b.shapeSpec.t === 'circle' && b.tag !== 'hole'), null, { timeout: 8000 });
  await page.locator('[data-cmd="reset"]').click();
  // the 黑洞 chip in the bar above the canvas makes the next one a black hole
  await tool(page, 'planet');
  await page.locator('#matbar [data-kind="hole"]').click();
  await click(page, -5, 6);
  expect((await lastBody(page)).tag).toBe('hole');
  await expect(page.locator('#toast')).toContainText('黑洞');

  // level 引力弹弓: one planet bends the drifting ball onto the blue planet
  await page.goto('/?fresh&level=slingshot');
  await page.waitForFunction(() => window.__zw && window.__zw.app.levelMode);
  await tool(page, 'planet');
  await click(page, -5.5, 0.4);
  await expect(page.locator('#hud-usage')).toContainText('星球 1/1');
  await page.locator('#play').click();
  const win = page.getByRole('dialog', { name: '过关：引力弹弓' });
  await expect(win).toBeVisible({ timeout: 15000 });
  await expect(win).toContainText('1 颗星球');
  expectNoProblems(problems);
});
