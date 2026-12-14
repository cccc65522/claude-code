import { expect } from '@playwright/test';
import fs from 'node:fs';
import { mockApi } from './mock.js';

// Collects page errors and console errors. `allow` lists console messages a test expects,
// such as the browser's own "Failed to load resource" line for a request the mock refused.
export function trackErrors(page, { allow = [] } = {}) {
  const problems = [];
  page.on('pageerror', e => problems.push('pageerror: ' + e.message));
  page.on('console', m => {
    if (m.type() === 'error' && !allow.some(re => re.test(m.text()))) problems.push('console: ' + m.text());
  });
  return problems;
}
export const expectNoProblems = problems => expect(problems, 'errors in the page').toEqual([]);

// Opens the app with the fake CoinGecko. `seed` is stored data put in place before the first
// load only (a reload keeps whatever the app saved since).
export async function open(page, { hash = '', seed, mock = {} } = {}) {
  const api = await mockApi(page, mock);
  if (seed) {
    await page.addInitScript(d => { if (!localStorage.getItem('biheng:data')) localStorage.setItem('biheng:data', d); }, JSON.stringify(seed));
  }
  await page.goto('/' + (hash ? '#' + hash : ''));
  if (!mock.offline) await expect(page.locator('#status')).toContainText('更新于');
  return api;
}

export function seed(extra = {}) {
  return {
    version: 1,
    settings: { currency: 'cny', colors: 'red-up', method: 'avg', apiKey: '', apiBase: '', refresh: 0 },
    watch: ['bitcoin', 'ethereum'], coins: {}, txs: [], alerts: [], nextId: 100,
    ...extra
  };
}

const T = Date.UTC(2025, 2, 1, 2);
export const tx = (id, coin, type, qty, price, days = 0, extra = {}) => ({
  id, coin, symbol: { bitcoin: 'btc', ethereum: 'eth', solana: 'sol' }[coin] || coin, name: coin[0].toUpperCase() + coin.slice(1),
  type, qty, price, fee: 0, currency: 'cny', time: T + days * 86400000, note: '', ...extra
});

export const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('biheng:data')));

export async function downloadText(page, click) {
  const [dl] = await Promise.all([page.waitForEvent('download'), click()]);
  return { name: dl.suggestedFilename(), text: fs.readFileSync(await dl.path(), 'utf8') };
}

export async function chooseFile(page, click, name, text, mimeType) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), click()]);
  await chooser.setFiles({ name, mimeType, buffer: Buffer.from(text, 'utf8') });
}

// Answers the app's own confirm dialog.
export async function confirm(page, label) {
  const dlg = page.locator('#confirm');
  await expect(dlg).toBeVisible();
  await dlg.getByRole('button', { name: label, exact: true }).click();
  await expect(dlg).toBeHidden();
}

// Picks a coin in a coin picker by typing and choosing the first match.
export async function pickCoin(scope, query, symbol) {
  await scope.getByRole('searchbox', { name: '搜索币种' }).fill(query);
  await scope.locator('.picker-item', { hasText: symbol }).first().click();
  await expect(scope.locator('.picker-chosen')).toContainText(symbol);
}

export const rows = page => page.locator('[data-region="list"] .coin-row');
export const firstSymbol = async page => (await rows(page).first().locator('.nm b').textContent()).trim();
