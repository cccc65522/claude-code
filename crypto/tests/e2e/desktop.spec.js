import { test, expect } from '@playwright/test';
import { trackErrors, expectNoProblems, open, seed, tx, stored, downloadText, chooseFile, confirm, pickCoin, rows, firstSymbol } from './helpers.js';
import { chartPrices } from './mock.js';
import { backtest } from '../../js/dca.js';
import { fmtMoney, fmtPct } from '../../js/format.js';

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'mouse and keyboard tests');
});

const DAY = 86400000;
const OFFLINE = [/Failed to load resource/, /ERR_INTERNET_DISCONNECTED/, /status of 429/];

test('market: top coins with prices, 24h change and market totals; sorting', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await expect(rows(page)).toHaveCount(20);
  const btc = rows(page).first();
  await expect(btc).toContainText('BTC');
  await expect(btc.locator('.c-price')).toHaveText('¥432,000.00');
  await expect(btc.locator('.pill')).toHaveText('+2.50%');
  await expect(btc.locator('.pill')).toHaveClass(/up/);
  await expect(rows(page).nth(1).locator('.pill')).toHaveClass(/down/);
  await expect(btc.locator('.spark')).toBeVisible();
  await expect(page.locator('.global')).toContainText('¥17.28万亿');
  await expect(page.locator('.global')).toContainText('55.4%');

  await page.locator('#sort').selectOption('gain');
  expect(await firstSymbol(page)).toBe('DOGE');
  await page.locator('#sort').selectOption('loss');
  expect(await firstSymbol(page)).toBe('LINK');
  await page.locator('#sort').selectOption('rank');
  expect(await firstSymbol(page)).toBe('BTC');
  expectNoProblems(problems);
});

test('search filters the list, finds coins outside it, and the watchlist persists', async ({ page }) => {
  const problems = trackErrors(page);
  const api = await open(page);
  await page.locator('#q').fill('sol');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Solana');

  await page.locator('#q').fill('pepe');
  await expect(rows(page)).toHaveCount(0);
  await page.getByRole('button', { name: '在 CoinGecko 上搜索' }).click();
  const found = page.locator('[data-region="remote"] .coin-row', { hasText: 'PEPE' });
  await expect(found).toBeVisible();
  await found.getByRole('button', { name: '加自选 PEPE' }).click();
  await expect(page.locator('.toast').last()).toHaveText('已加入自选');
  expect(api.requests.some(r => r.startsWith('/search?query=pepe'))).toBe(true);

  await page.locator('#q').fill('');
  await page.getByRole('tab', { name: /自选/ }).click();
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).nth(2)).toContainText('PEPE');
  await expect(rows(page).nth(2).locator('.c-price')).toHaveText('¥0.00007272');

  await page.reload();
  await page.getByRole('tab', { name: /自选/ }).click();
  await expect(rows(page)).toHaveCount(3);
  await rows(page).nth(1).getByRole('button', { name: '取消自选 ETH' }).click();
  await expect(rows(page)).toHaveCount(2);
  expect((await stored(page)).watch).toEqual(['bitcoin', 'pepe']);
  expectNoProblems(problems);
});

test('coin detail: price, chart ranges, crosshair, watch toggle, keyboard', async ({ page }) => {
  const problems = trackErrors(page);
  const api = await open(page);
  await rows(page).first().focus();
  await page.keyboard.press('Enter');
  const dlg = page.locator('#detail');
  await expect(dlg).toBeVisible();
  await expect(dlg.getByRole('heading', { name: 'Bitcoin' })).toBeVisible();
  await expect(dlg.locator('.quote')).toContainText('¥432,000.00');
  await expect(dlg.locator('#dchart canvas')).toBeVisible();
  await expect(dlg.locator('.chart-change')).toContainText('7 天');
  expect(api.requests).toContain('/coins/bitcoin/market_chart?vs_currency=cny&days=7');

  await dlg.getByRole('tab', { name: '30 天' }).click();
  await expect(dlg.getByRole('tab', { name: '30 天' })).toHaveAttribute('aria-selected', 'true');
  await expect(dlg.locator('.chart-change')).toContainText('30 天');
  expect(api.requests).toContain('/coins/bitcoin/market_chart?vs_currency=cny&days=30');

  const box = await dlg.locator('#dchart canvas').boundingBox();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await expect(dlg.locator('.chart-tip')).toBeVisible();
  await expect(dlg.locator('.chart-tip')).toContainText('¥');
  await page.mouse.move(box.x + box.width + 40, box.y - 40);
  await expect(dlg.locator('.chart-tip')).toBeHidden();

  await dlg.getByRole('button', { name: '★ 已自选' }).click();
  await expect(dlg.getByRole('button', { name: '☆ 加自选' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dlg).toBeHidden();
  await expect(rows(page).first().locator('.star')).toHaveAttribute('aria-pressed', 'false');
  expectNoProblems(problems);
});

test('portfolio: buys and a sale give average-cost and FIFO profit; edit and delete', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page, { hash: 'portfolio', seed: seed() });
  await expect(page.getByText('还没有交易记录')).toBeVisible();

  const form = page.locator('#form');
  async function record({ type, query, symbol, qty, price, fee, time }) {
    await page.getByRole('button', { name: /记一笔|记第一笔/ }).first().click();
    await expect(form).toBeVisible();
    if (type) await form.locator('label', { hasText: type }).click();
    await pickCoin(form, query, symbol);
    await form.locator('[name="qty"]').fill(qty);
    await form.locator('[name="price"]').fill(price);
    if (fee) await form.locator('[name="fee"]').fill(fee);
    await form.locator('[name="time"]').fill(time);
    await form.getByRole('button', { name: '保存' }).click();
    await expect(form).toBeHidden();
  }
  await record({ query: 'eth', symbol: 'ETH', qty: '2', price: '20000', time: '2025-03-01T10:00' });
  await expect(page.getByTestId('pf-value')).toHaveText('¥43,200.00');
  await record({ query: 'eth', symbol: 'ETH', qty: '2', price: '24,000', time: '2025-04-01T10:00' });
  // the total field follows quantity × price
  await page.getByRole('button', { name: '记一笔' }).click();
  await form.locator('[name="qty"]').fill('2');
  await form.locator('[name="price"]').fill('25000');
  await expect(form.locator('[name="total"]')).toHaveValue('50000');
  await form.locator('[name="total"]').fill('60000');
  await expect(form.locator('[name="price"]')).toHaveValue('30000');
  await form.getByRole('button', { name: '保存' }).click();
  await expect(form.locator('.error')).toHaveText('请选择币种');
  await form.getByRole('button', { name: '取消' }).click();

  await record({ type: '卖出', query: 'eth', symbol: 'ETH', qty: '2', price: '25000', time: '2025-05-01T10:00' });
  // average cost 22,000: sold 2 at 25,000
  await expect(page.getByTestId('pf-realized')).toHaveText('+¥6,000.00');
  await expect(page.getByTestId('pf-value')).toHaveText('¥43,200.00');
  await expect(page.getByTestId('pf-unrealized')).toHaveText('-¥800.00');

  await page.getByRole('link', { name: '设置' }).click();
  await page.locator('label', { hasText: '先进先出' }).click();
  await expect(page.locator('.toast').last()).toHaveText('已保存');
  await page.getByRole('link', { name: '持仓' }).click();
  // FIFO: the two coins bought at 20,000 were sold
  await expect(page.getByTestId('pf-realized')).toHaveText('+¥10,000.00');
  await expect(page.getByTestId('pf-unrealized')).toHaveText('-¥4,800.00');

  // edit the sale down to one coin
  await page.getByRole('button', { name: 'ETH 持仓明细' }).click();
  const sheet = page.locator('#detail');
  await expect(sheet.locator('.tx-row')).toHaveCount(3);
  await sheet.getByRole('button', { name: '编辑这笔卖出' }).click();
  await expect(form.locator('[name="qty"]')).toHaveValue('2');
  await form.locator('[name="qty"]').fill('1');
  await form.getByRole('button', { name: '保存' }).click();
  await expect(page.getByTestId('pf-realized')).toHaveText('+¥5,000.00');
  await expect(sheet.locator('.tx-row').first()).toContainText('1 ETH');

  await sheet.getByRole('button', { name: '编辑这笔卖出' }).click();
  await form.getByRole('button', { name: '删除' }).click();
  await confirm(page, '删除');
  await expect(page.getByTestId('pf-realized')).toHaveText('¥0.00');
  await expect(sheet.locator('.tx-row')).toHaveCount(2);
  const saved = await stored(page);
  expect(saved.txs.map(t => [t.type, t.qty, t.price])).toEqual([['buy', 2, 20000], ['buy', 2, 24000]]);
  expectNoProblems(problems);
});

test('portfolio warns about overselling and coins without a price', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page, {
    hash: 'portfolio',
    seed: seed({
      txs: [tx(1, 'bitcoin', 'buy', 1, 400000), tx(2, 'bitcoin', 'sell', 3, 420000, 1), tx(3, 'unlisted-coin', 'buy', 5, 2, 2)],
      coins: { 'unlisted-coin': { symbol: 'unl', name: 'Unlisted', image: '' } }
    })
  });
  await expect(page.locator('.note', { hasText: '卖出或转出的数量比当时持有的多 2' })).toBeVisible();
  await expect(page.locator('.note', { hasText: 'UNL 暂时没有价格' })).toBeVisible();
  await expect(page.getByTestId('pf-realized')).toHaveText('+¥20,000.00');
  await expect(page.getByTestId('pf-value')).toHaveText('¥0.00');
  expectNoProblems(problems);
});

test('CSV: export, wipe, import again (with a bad row reported)', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page, {
    hash: 'portfolio',
    seed: seed({ txs: [tx(1, 'bitcoin', 'buy', 0.5, 380000, 0, { fee: 50, note: '第一笔, 测试' }), tx(2, 'ethereum', 'buy', 4, 23000, 3)] })
  });
  await expect(page.locator('.hold-row')).toHaveCount(2);
  const { name, text } = await downloadText(page, () => page.getByRole('button', { name: '导出' }).click());
  expect(name).toMatch(/^biheng-transactions-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(text.startsWith('﻿时间,类型,币种ID,代码,名称,数量,单价,手续费,货币,备注')).toBe(true);
  expect(text).toContain('买入,bitcoin,BTC,Bitcoin,0.5,380000,50,CNY,"第一笔, 测试"');

  await page.getByRole('link', { name: '设置' }).click();
  await page.getByRole('button', { name: '清空所有数据' }).click();
  await confirm(page, '清空');
  await page.getByRole('link', { name: '持仓' }).click();
  await expect(page.getByText('还没有交易记录')).toBeVisible();

  const withBadRow = text + '2025-01-01 00:00,买入,solana,SOL,Solana,-1,100,0,CNY,\r\n';
  await chooseFile(page, () => page.getByRole('button', { name: '从 CSV 导入' }).click(), 'tx.csv', withBadRow, 'text/csv');
  await expect(page.locator('#confirm')).toContainText('导入 2 条记录？');
  await expect(page.locator('#confirm')).toContainText('另有 1 行有问题会被跳过（第 4 行：数量要大于 0）');
  await confirm(page, '导入');
  await expect(page.locator('.hold-row')).toHaveCount(2);
  const saved = await stored(page);
  expect(saved.txs.map(t => [t.coin, t.qty, t.price, t.fee, t.note])).toEqual([['bitcoin', 0.5, 380000, 50, '第一笔, 测试'], ['ethereum', 4, 23000, 0, '']]);
  expectNoProblems(problems);
});

test('DCA backtest matches the model on the same prices', async ({ page }) => {
  const problems = trackErrors(page);
  const NOW = Date.UTC(2026, 5, 15, 12);
  await open(page, { hash: 'dca', mock: { now: NOW } });
  const prices = chartPrices('bitcoin', 'cny', 365, NOW);
  const end = prices.at(-1)[0];

  await expect(page.locator('#dca-coin .picker-chosen')).toContainText('BTC');
  await page.getByRole('button', { name: '开始回测' }).click();
  let want = backtest({ prices, amount: 500, every: 'week', start: end - 365 * DAY, end, feePct: 0.1 });
  await expect(page.getByTestId('dca-invested')).toHaveText(fmtMoney(want.invested, 'cny'));
  await expect(page.getByTestId('dca-value')).toHaveText(fmtMoney(want.value, 'cny'));
  await expect(page.getByTestId('dca-roi')).toHaveText(fmtPct(want.roi));
  await expect(page.locator('.dca-result')).toContainText(`${want.buys.length} 次买入`);
  await expect(page.locator('#dca-chart canvas')).toBeVisible();

  await page.locator('#dca-form label', { hasText: '每天' }).click();
  await page.locator('#dca-form label', { hasText: '近 3 个月' }).click();
  await page.locator('#dca-form [name="amount"]').fill('100');
  await page.locator('#dca-form [name="fee"]').fill('0');
  await page.getByRole('button', { name: '开始回测' }).click();
  want = backtest({ prices, amount: 100, every: 'day', start: end - 90 * DAY, end, feePct: 0 });
  await expect(page.locator('.dca-result')).toContainText(`${want.buys.length} 次买入`);
  await expect(page.getByTestId('dca-value')).toHaveText(fmtMoney(want.value, 'cny'));

  await page.locator('#dca-form [name="amount"]').fill('0');
  await page.getByRole('button', { name: '开始回测' }).click();
  await expect(page.locator('[data-region="dcaerr"]')).toHaveText('每期金额要大于 0');
  expectNoProblems(problems);
});

test('alerts: fire when already true, fire on a later price, re-arm and delete', async ({ page }) => {
  const problems = trackErrors(page);
  const api = await open(page, { hash: 'alerts', seed: seed() });
  const form = page.locator('#alert-form');
  await form.locator('.picker-chip', { hasText: 'BTC' }).click();
  await form.locator('[name="value"]').fill('400000');
  await form.getByRole('button', { name: '添加提醒' }).click();
  await expect(page.locator('.toast.alert')).toContainText('BTC 涨到 ¥400,000.00 以上：现价 ¥432,000.00');
  await expect(page.locator('section', { hasText: '已触发' }).locator('.alert-row')).toHaveCount(1);

  await form.locator('[name="value"]').fill('450000');
  await form.getByRole('button', { name: '添加提醒' }).click();
  const waiting = page.locator('section', { hasText: '等待中' }).locator('.alert-row');
  await expect(waiting).toHaveCount(1);
  await expect(waiting).toContainText('现价 ¥432,000.00，还差 4.17%');

  api.factor = 1.05;   // BTC now ¥453,600
  await page.evaluate(() => window.__bh.refresh({ force: true }));
  await expect(page.locator('.toast.alert').last()).toContainText('BTC 涨到 ¥450,000.00 以上');
  await expect(page.locator('section', { hasText: '等待中' })).toHaveCount(0);
  await expect(page.locator('section', { hasText: '已触发' }).locator('.alert-row')).toHaveCount(2);

  await form.locator('.picker-chosen').click();
  await form.locator('.picker-chip', { hasText: 'ETH' }).click();
  await form.locator('[name="kind"]').selectOption('down');
  await expect(form.locator('[data-region="alunit"]')).toHaveText('幅度（%）');
  await form.locator('[name="value"]').fill('1');
  await form.getByRole('button', { name: '添加提醒' }).click();
  await expect(page.locator('.toast.alert').last()).toContainText('ETH 24 小时跌幅超过 1%');

  api.factor = 1;
  await page.evaluate(() => window.__bh.refresh({ force: true }));
  await page.getByRole('button', { name: '重新开启' }).nth(1).click();   // the ¥450,000 one: not true any more
  await expect(page.locator('section', { hasText: '等待中' }).locator('.alert-row')).toHaveCount(1);
  for (let n = 3; n > 0; n--) await page.getByRole('button', { name: '删除提醒' }).first().click();
  await expect(page.getByText('还没有提醒。')).toBeVisible();
  expect((await stored(page)).alerts).toEqual([]);
  expectNoProblems(problems);
});

test('settings: currency, up/down colors and refresh persist', async ({ page }) => {
  const problems = trackErrors(page);
  const api = await open(page, { hash: 'settings' });
  await page.locator('select[name="currency"]').selectOption('usd');
  await expect(page.locator('#currency')).toHaveValue('usd');
  await page.getByRole('link', { name: '行情' }).click();
  await expect(rows(page).first().locator('.c-price')).toHaveText('$60,000.00');
  expect(api.requests.some(r => r.includes('vs_currency=usd'))).toBe(true);

  // the header select works too
  await page.locator('#currency').selectOption('eur');
  await expect(rows(page).first().locator('.c-price')).toHaveText('€54,000.00');

  await page.getByRole('link', { name: '设置' }).click();
  await page.locator('label', { hasText: '绿涨红跌' }).click();
  await expect(page.locator('body')).toHaveClass(/green-up/);
  await page.getByRole('link', { name: '行情' }).click();
  await expect(rows(page).first().locator('.pill')).toHaveCSS('background-color', 'rgb(18, 161, 80)');
  await expect(rows(page).nth(1).locator('.pill')).toHaveCSS('background-color', 'rgb(229, 72, 77)');

  await page.reload();
  await expect(page.locator('body')).toHaveClass(/green-up/);
  await expect(rows(page).first().locator('.c-price')).toHaveText('€54,000.00');
  const s = (await stored(page)).settings;
  expect([s.currency, s.colors]).toEqual(['eur', 'green-up']);
  expectNoProblems(problems);
});

test('transactions in another currency are converted with the exchange rate', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page, { hash: 'portfolio', seed: seed({ txs: [tx(1, 'bitcoin', 'buy', 1, 50000, 0, { currency: 'usd' })] }) });
  // $50,000 at 7.2 = ¥360,000 cost; worth ¥432,000 now
  await expect(page.getByTestId('pf-unrealized')).toHaveText('+¥72,000.00');
  await page.locator('#currency').selectOption('usd');
  await expect(page.getByTestId('pf-unrealized')).toHaveText('+$10,000.00');
  expectNoProblems(problems);
});

test('offline: the last data stays usable; rate limits are explained', async ({ page }) => {
  const problems = trackErrors(page, { allow: OFFLINE });
  const api = await open(page);
  await rows(page).first().click();
  await expect(page.locator('#dchart canvas')).toBeVisible();
  await page.keyboard.press('Escape');

  api.offline = true;
  await page.reload();
  await expect(rows(page)).toHaveCount(20);
  await page.locator('#refresh').click();   // the cache is still fresh: ask the network anyway
  await expect(page.locator('#status')).toContainText('离线');
  await rows(page).first().click();
  await expect(page.locator('#dchart canvas')).toBeVisible();   // cached chart
  await page.locator('#detail').getByRole('tab', { name: '1 年' }).click();
  await expect(page.locator('#dchart')).toContainText('图表加载失败：连不上行情服务');
  await page.keyboard.press('Escape');

  api.offline = false;
  api.rateLimit = true;
  await page.locator('#refresh').click();
  await expect(page.locator('#status')).toContainText('请求太频繁');
  await expect(rows(page)).toHaveCount(20);
  expectNoProblems(problems);
});

test('first visit without a connection says what is wrong, and retry works', async ({ page }) => {
  const problems = trackErrors(page, { allow: OFFLINE });
  const api = await open(page, { mock: { offline: true } });
  await expect(page.locator('#status')).toHaveText('无法获取行情');
  await expect(page.getByText('暂时连不上行情服务')).toBeVisible();
  api.offline = false;
  await page.getByRole('button', { name: '重试' }).click();
  await expect(rows(page)).toHaveCount(20);
  await expect(page.locator('#status')).toContainText('更新于');
  expectNoProblems(problems);
});

test('backup: export everything, wipe, restore', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page, {
    hash: 'settings',
    seed: seed({
      txs: [tx(1, 'bitcoin', 'buy', 1, 1), tx(2, 'bitcoin', 'buy', 1, 2, 1), tx(3, 'solana', 'in', 3, 0, 2)],
      alerts: [{ id: 4, coin: 'bitcoin', symbol: 'btc', kind: 'below', value: 1000, currency: 'cny', created: 1, done: null }],
      watch: ['solana']
    })
  });
  const counts = page.locator('[data-region="counts"]');
  await expect(counts).toHaveText('目前有 3 条交易记录、1 个自选、1 个提醒。');
  const { name, text } = await downloadText(page, () => page.getByRole('button', { name: '导出全部数据' }).click());
  expect(name).toMatch(/^biheng-backup-\d{4}-\d{2}-\d{2}\.json$/);
  expect(JSON.parse(text).app).toBe('币衡');

  await page.getByRole('button', { name: '清空所有数据' }).click();
  await confirm(page, '清空');
  await expect(counts).toHaveText('目前有 0 条交易记录、2 个自选、0 个提醒。');

  await chooseFile(page, () => page.getByRole('button', { name: '从备份恢复' }).click(), 'backup.json', text, 'application/json');
  await expect(page.locator('#confirm')).toContainText('备份里有 3 条交易记录、1 个自选、1 个提醒');
  await confirm(page, '恢复');
  await expect(counts).toHaveText('目前有 3 条交易记录、1 个自选、1 个提醒。');

  await chooseFile(page, () => page.getByRole('button', { name: '从备份恢复' }).click(), 'x.json', '{"nope":true}', 'application/json');
  await expect(page.locator('.toast.error')).toContainText('这不是币衡导出的数据文件');
  expectNoProblems(problems);
});

test('API key and address: sent with requests, address must be https', async ({ page }) => {
  const problems = trackErrors(page);
  const api = await open(page, { hash: 'settings' });
  await page.locator('[name="apiKey"]').fill('CG-test-key');
  await page.getByRole('button', { name: '保存并刷新' }).click();
  await expect.poll(() => api.requests.some(r => r.includes('x_cg_demo_api_key=CG-test-key'))).toBe(true);
  await page.locator('[name="apiBase"]').fill('http://insecure.example');
  await page.getByRole('button', { name: '保存并刷新' }).click();
  await expect(page.locator('.toast.error')).toHaveText('接口地址要以 https:// 开头');
  expect((await stored(page)).settings.apiBase).toBe('');
  expectNoProblems(problems);
});
