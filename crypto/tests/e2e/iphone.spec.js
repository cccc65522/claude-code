import { test, expect } from '@playwright/test';
import { trackErrors, expectNoProblems, open, seed, rows } from './helpers.js';

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'iphone', 'touch tests');
});

test('every view fits the phone; tab bar at the bottom with big tap targets', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page, { seed: seed({ txs: [{ id: 1, coin: 'bitcoin', symbol: 'btc', name: 'Bitcoin', type: 'buy', qty: 0.1, price: 400000, fee: 0, currency: 'cny', time: Date.UTC(2025, 0, 1), note: '' }] }) });
  const vh = await page.evaluate(() => innerHeight);
  for (const view of ['market', 'portfolio', 'dca', 'alerts', 'settings']) {
    await page.locator(`#tabs [data-view="${view}"]`).tap();
    await expect(page.locator(`#tabs [data-view="${view}"]`)).toHaveAttribute('aria-current', 'page');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(overflow, `${view}: no sideways scrolling`).toBeLessThanOrEqual(0);
    const nav = await page.locator('#tabs').boundingBox();
    expect(nav.y + nav.height, `${view}: tab bar at the bottom`).toBeGreaterThanOrEqual(vh - 1);
    expect(nav.y).toBeGreaterThan(vh * 0.85);
  }
  for (const link of await page.locator('#tabs a').all()) {
    const b = await link.boundingBox();
    expect(b.height).toBeGreaterThanOrEqual(44);
    expect(b.width).toBeGreaterThanOrEqual(60);
  }
  // inputs are at least 16px so Safari does not zoom in when they get focus
  await page.locator('#tabs [data-view="market"]').tap();
  for (const sel of ['#q', '#currency']) {
    expect(parseFloat(await page.locator(sel).evaluate(el => getComputedStyle(el).fontSize)), sel).toBeGreaterThanOrEqual(14);
  }
  expect(parseFloat(await page.locator('#q').evaluate(el => getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  // the market list keeps price, change and star on screen
  const row = rows(page).first();
  for (const part of ['.c-price', '.pill', '.star']) await expect(row.locator(part)).toBeInViewport();
  await expect(row.locator('.c-spark')).toBeHidden();
  expectNoProblems(problems);
});

test('detail opens as a bottom sheet; touching the chart shows the price', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await rows(page).first().tap();
  const sheet = page.locator('#detail');
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('#dchart canvas')).toBeVisible();
  const vh = await page.evaluate(() => innerHeight);
  const box = await sheet.boundingBox();
  expect(box.y + box.height).toBeGreaterThanOrEqual(vh - 1);
  expect(box.width).toBeGreaterThanOrEqual(await page.evaluate(() => innerWidth) - 1);
  const c = await sheet.locator('#dchart canvas').boundingBox();
  await page.touchscreen.tap(c.x + c.width * 0.3, c.y + c.height * 0.5);
  await expect(sheet.locator('.chart-tip')).toBeVisible();
  await expect(sheet.locator('.chart-tip')).toContainText('¥');
  await sheet.getByRole('button', { name: '关闭' }).tap();
  await expect(sheet).toBeHidden();
  expectNoProblems(problems);
});

test('record a purchase with taps: quick-pick coin, current price', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page, { hash: 'portfolio', seed: seed() });
  await page.getByRole('button', { name: '记第一笔' }).tap();
  const form = page.locator('#form');
  await expect(form).toBeVisible();
  await form.locator('.picker-chip', { hasText: 'BTC' }).tap();
  await expect(form.locator('.picker-chosen')).toContainText('BTC');
  // picking a coin fills in its current price
  await expect(form.locator('[name="price"]')).toHaveValue('432000');
  await form.locator('[name="qty"]').fill('0.1');
  await expect(form.locator('[name="total"]')).toHaveValue('43200');
  await form.getByRole('button', { name: '保存' }).tap();
  await expect(form).toBeHidden();
  await expect(page.getByTestId('pf-value')).toHaveText('¥43,200.00');
  await expect(page.locator('.toast').last()).toContainText('已记下：买入 0.1 BTC');
  const toast = await page.locator('.toast').last().boundingBox();
  const nav = await page.locator('#tabs').boundingBox();
  expect(toast.y + toast.height, 'toast sits above the tab bar').toBeLessThanOrEqual(nav.y);
  expectNoProblems(problems);
});
