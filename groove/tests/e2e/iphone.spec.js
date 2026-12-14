import { test, expect } from '@playwright/test';
import { trackErrors, expectNoProblems, open, song, selected, rollPoint, revealRoll } from './helpers.js';

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'iphone', 'touch tests');
});

const noSideScroll = page => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

/** A touch that stays down for `ms` (Playwright's tap is instant). */
async function longPress(page, locator, ms = 650) {
  const box = await locator.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.evaluate(async ([x, y, ms]) => {
    const el = document.elementFromPoint(x, y);
    const opts = { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y };
    el.dispatchEvent(new PointerEvent('pointerdown', opts));
    await new Promise(r => setTimeout(r, ms));
    el.dispatchEvent(new PointerEvent('pointerup', opts));
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  }, [x, y, ms]);
}

test('fits the phone: bottom navigation, compact top bar, nothing scrolls sideways', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  expect(await noSideScroll(page)).toBeLessThanOrEqual(0);
  await expect(page.locator('.bottom-nav')).toBeInViewport();
  await expect(page.locator('#play')).toBeInViewport();
  const bar = await page.locator('.topbar').boundingBox();
  expect(bar.height).toBeLessThan(130);
  for (const view of ['edit', 'sound', 'mix', 'arrange']) {
    await page.locator(`.bottom-nav [data-view="${view}"]`).tap();
    expect(await noSideScroll(page), view).toBeLessThanOrEqual(0);
  }
  expectNoProblems(problems);
});

test('the drum grid stands upright on a phone and taps toggle steps', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await page.locator('.bottom-nav [data-view="edit"]').tap();
  const grid = await page.locator('.dgrid').boundingBox();
  const vw = await page.evaluate(() => innerWidth);
  expect(grid.width).toBeLessThanOrEqual(vw);
  // drums across: the 8 labels sit in one row
  const kick = await page.locator('.drow-label', { hasText: '底鼓' }).boundingBox();
  const bell = await page.locator('.drow-label', { hasText: '牛铃' }).boundingBox();
  expect(Math.abs(kick.y - bell.y)).toBeLessThan(2);
  const cell = page.locator('.cell[data-row="clap"][data-step="6"]');
  const box = await cell.boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(34);
  await cell.tap();
  await expect(cell).toHaveAttribute('aria-pressed', 'true');
  await longPress(page, cell);
  await expect(cell).toHaveClass(/acc/);
  expect((await selected(page)).pattern.rows.clap[6]).toBe(1);
  expectNoProblems(problems);
});

test('piano roll on touch: tap adds a note, tap again removes it', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await page.locator('.thead .tname', { hasText: '电钢' }).tap();
  await page.locator('.bottom-nav [data-view="edit"]').tap();
  await page.getByRole('button', { name: '新建', exact: true }).tap();
  await revealRoll(page, 3, 64);
  const p = await rollPoint(page, 3, 64);
  await page.touchscreen.tap(p.x, p.y);
  expect((await selected(page)).pattern.notes).toEqual([{ step: 3, len: 2, pitch: 64, vel: 0.8 }]);
  await page.touchscreen.tap(p.x, p.y);
  expect((await selected(page)).pattern.notes).toEqual([]);
  expectNoProblems(problems);
});

test('arrangement on touch: tap places a clip, long-press removes it', async ({ page }) => {
  await open(page);
  const lane = page.locator('.lane').nth(3);
  await expect(lane.locator('.clip')).toHaveCount(1);
  const box = await lane.boundingBox();
  const bw = await page.evaluate(() => window.__groove.app.views.arrange.BW);
  await page.touchscreen.tap(box.x + bw * 0.5, box.y + box.height / 2);
  await expect(lane.locator('.clip')).toHaveCount(2);
  await longPress(page, lane.locator('.clip').first());
  await expect(lane.locator('.clip')).toHaveCount(1);
  expect((await song(page)).tracks[3].clips.map(c => c.bar)).toEqual([4]);
});

test('on-screen keys play the selected instrument; drums get pads', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await page.locator('#keys-toggle').tap();
  await expect(page.locator('#keys')).toBeVisible();
  await expect(page.locator('.pad')).toHaveCount(8); // drums are selected
  await page.locator('.pad', { hasText: '军鼓' }).tap();
  await page.locator('.thead .tname', { hasText: '拨弦' }).tap();
  await expect(page.locator('.wkey').first()).toBeVisible();
  await page.locator('.wkey').nth(2).tap();
  const st = await page.evaluate(() => ({ s: window.__groove.app.ctx?.state, v: window.__groove.app.engine?.voices.size }));
  expect(st.s).toBe('running');
  expect(st.v).toBeGreaterThan(0);
  expect(await noSideScroll(page)).toBeLessThanOrEqual(0);
  expectNoProblems(problems);
});

test('sound and mixer views are usable at phone width', async ({ page }) => {
  await open(page);
  await page.locator('.bottom-nav [data-view="sound"]').tap();
  await expect(page.getByRole('button', { name: '删除音轨' })).toBeVisible();
  await page.locator('.thead', { hasText: '贝斯' }).first().evaluate(el => el.click());
  await expect(page.getByLabel('预设音色')).toBeVisible();
  await page.locator('.bottom-nav [data-view="mix"]').tap();
  await expect(page.locator('.strip')).toHaveCount(6);
  const strip = await page.locator('.strip').first().boundingBox();
  const vw = await page.evaluate(() => innerWidth);
  expect(strip.x + strip.width).toBeLessThanOrEqual(vw);
});

test('share dialog and arpeggiator fit the phone; the chord brush works by tap', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await page.locator('#menu-btn').tap();
  await page.getByRole('menuitem', { name: '分享链接…' }).tap();
  const dialog = page.locator('#share');
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  const vw = await page.evaluate(() => innerWidth);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vw);
  await expect(page.locator('#share-copy')).toBeInViewport();
  await page.getByRole('button', { name: '关闭' }).tap();

  await page.locator('.thead .tname', { hasText: '电钢' }).tap();
  await page.locator('.bottom-nav [data-view="sound"]').tap();
  const card = page.locator('.card.arp');
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: '打开琶音器' }).tap();
  await expect(card.getByRole('button', { name: '关闭琶音器' })).toBeVisible();
  expect(await noSideScroll(page)).toBeLessThanOrEqual(0);

  await page.locator('.bottom-nav [data-view="edit"]').tap();
  await page.getByRole('button', { name: '新建', exact: true }).tap();
  await page.getByLabel('画笔').selectOption('triad');
  await revealRoll(page, 1, 57);
  const p = await rollPoint(page, 1, 57); // A in A minor -> A C E
  await page.touchscreen.tap(p.x, p.y);
  expect((await selected(page)).pattern.notes.map(n => n.pitch)).toEqual([57, 60, 64]);
  expect(await noSideScroll(page)).toBeLessThanOrEqual(0);
  expectNoProblems(problems);
});

test('metronome, effects and the hum dialog fit the phone', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await expect(page.getByRole('button', { name: '节拍器' })).toBeInViewport();
  await page.getByRole('button', { name: '节拍器' }).tap();
  await expect(page.getByRole('button', { name: '节拍器' })).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.thead .tname', { hasText: '电钢' }).tap();
  await page.locator('.bottom-nav [data-view="sound"]').tap();
  const fx = page.locator('.card.fx');
  await fx.scrollIntoViewIfNeeded();
  await fx.getByLabel('低音').fill('6');
  expect((await song(page)).tracks.find(t => t.name === '电钢').fx.low).toBe(6);
  const box = await fx.boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
  await page.locator('.bottom-nav [data-view="edit"]').tap();
  await page.getByRole('button', { name: '哼唱' }).tap();
  const dlg = page.locator('dialog#hum');
  for (const name of ['开始', '用音频文件…', '关闭']) await expect(dlg.getByRole('button', { name })).toBeInViewport();
  await dlg.getByRole('button', { name: '关闭' }).tap();
  await expect(dlg).toBeHidden();
  expect(await noSideScroll(page)).toBeLessThanOrEqual(0);
  expectNoProblems(problems);
});

test('the compose dialog fits the phone and writes the accompaniment', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await page.locator('.thead .tname', { hasText: '拨弦' }).tap();
  await page.locator('#menu-btn').tap();
  await page.getByRole('menuitem', { name: '一键编曲（自动伴奏）…' }).tap();
  const dlg = page.locator('dialog#compose');
  await expect(dlg).toBeVisible();
  await dlg.getByLabel('和弦变化').selectOption('half');
  const width = await page.evaluate(() => innerWidth);
  for (const sel of await dlg.locator('.chord-chart select').all()) {
    const box = await sel.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.width).toBeGreaterThanOrEqual(90);
  }
  const go = dlg.getByRole('button', { name: '生成伴奏并播放' });
  await go.scrollIntoViewIfNeeded();
  await expect(go).toBeInViewport();
  await go.tap();
  await expect(dlg).toBeHidden();
  expect((await song(page)).tracks.filter(t => t.name.startsWith('伴奏·')).length).toBeGreaterThanOrEqual(3);
  await page.locator('#play').tap();
  expect(await noSideScroll(page)).toBeLessThanOrEqual(0);
  expectNoProblems(problems);
});
