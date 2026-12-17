import { test, expect } from '@playwright/test';
import { trackErrors, open, start, point, iccs, clickMove, movetext, waitPlies, mateInOne, expectNoProblems } from './helpers.js';

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'iphone', 'touch tests');
});

test('fits the phone: no sideways scroll, board and controls visible', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  const { doc, win } = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: innerWidth }));
  expect(doc).toBeLessThanOrEqual(win);
  await expect(page.locator('#board')).toBeInViewport();
  await expect(page.locator('#controls')).toBeInViewport();
  const box = await page.locator('#board').boundingBox();
  expect(box.width).toBeGreaterThan(330);
  // pieces are big enough to tap (Apple suggests ~44pt)
  const piece = await page.locator('.piece').first().boundingBox();
  expect(piece.width).toBeGreaterThanOrEqual(34);
  expectNoProblems(problems);
});

test('tap-tap to move, the engine replies', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await start(page, { mode: 'ai', humanSide: 0, levelId: 'novice' });
  await clickMove(page, 'h2', 'e2', { touch: true });
  await waitPlies(page, 2);
  expect((await movetext(page)).startsWith('1. 炮二平五')).toBe(true);
  expectNoProblems(problems);
});

test('solve a two-move puzzle with taps', async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.__xq.startPuzzle('p3'));
  // 车七平四, then whatever Black defends with, the mate that follows.
  await clickMove(page, 'c5', 'f5', { touch: true });
  await waitPlies(page, 2);
  const [a, b] = await mateInOne(page);
  await clickMove(page, a, b, { touch: true });
  await expect(page.getByRole('dialog', { name: '成功！' })).toBeVisible();
});

test('a lesson with taps fits the phone', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await page.click('[data-cmd=puzzles]');
  await page.locator('.modal [data-lesson=cannon]').tap();
  await expect(page.locator('#lesson')).toBeVisible();
  const { doc, win } = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: innerWidth }));
  expect(doc).toBeLessThanOrEqual(win);
  await clickMove(page, 'a0', 'a6', { touch: true });
  await expect(page.locator('#lesson-msg')).toHaveText('还剩 1 个，已走 1 步');
  await clickMove(page, 'a6', 'e6', { touch: true });
  await expect(page.locator('.modal')).toContainText('用了 2 步');
  expectNoProblems(problems);
});

test('on a phone the share link and the picture go to the share sheet', async ({ page }) => {
  const problems = trackErrors(page);
  await page.addInitScript(() => {
    window.__shared = [];
    navigator.share = async data => { window.__shared.push({ url: data.url, files: (data.files || []).map(f => f.name) }); };
    navigator.canShare = () => true;
  });
  await open(page);
  await start(page, { mode: 'pvp' });
  await clickMove(page, 'h2', 'e2', { touch: true });
  await page.locator('[data-cmd=menu]').tap();
  await page.getByRole('menuitem', { name: '分享链接' }).tap();
  await page.locator('[data-cmd=menu]').tap();
  await page.getByRole('menuitem', { name: '保存局面图片' }).tap();
  await page.waitForFunction(() => window.__shared.length === 2);
  const shared = await page.evaluate(() => window.__shared);
  expect(shared[0].url).toMatch(/#m=h2e2$/);
  expect(shared[1].files[0]).toMatch(/^xiangqi-.*\.png$/);
  expectNoProblems(problems);
});
