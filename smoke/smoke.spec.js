// Safari smoke test: each app opens in WebKit at iPhone size, shows its main screen, answers a tap,
// fits the screen width, and logs no errors. The apps' own test suites run in Chromium; this catches
// what only Safari's engine (JavaScriptCore, WebKit layout) gets wrong.
import { test, expect } from '@playwright/test';

// 币衡 asks CoinGecko for market data; the smoke test answers with a tiny fixed reply instead, so it
// never depends on an outside API (or its rate limits).
async function fakeCoinGecko(page) {
  const coin = {
    id: 'bitcoin', symbol: 'btc', name: 'Bitcoin', image: '', current_price: 432000, market_cap: 8.6e12, market_cap_rank: 1,
    total_volume: 2e11, price_change_percentage_24h: 2.5, price_change_percentage_24h_in_currency: 2.5,
    price_change_percentage_7d_in_currency: 3, sparkline_in_7d: { price: [420000, 425000, 431000, 432000] }
  };
  await page.route('https://api.coingecko.com/**', route => {
    const path = new URL(route.request().url()).pathname;
    const body = path.endsWith('/coins/markets') ? [coin] : path.endsWith('/global') ? { data: {} } : {};
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  });
}

const APPS = [
  {
    name: '复习本', path: '',
    async check(page) {
      await page.getByRole('button', { name: '载入示例题库' }).tap();
      await expect(page.getByRole('heading', { name: '今日复习' })).toBeVisible();
    }
  },
  {
    name: '格算', path: 'sheet/',
    async check(page) {
      await expect(page.locator('[data-addr="A1"]')).toBeVisible();
      await expect(page.locator('.bottombar')).toBeInViewport();
    }
  },
  {
    name: '弈', path: 'xiangqi/',
    async check(page) {
      await expect(page.locator('.piece')).toHaveCount(32);
      await expect(page.locator('#board')).toBeInViewport();
    }
  },
  {
    name: '方块小镇', path: 'voxel-world/',
    async check(page) {
      await page.getByRole('button', { name: '开始', exact: true }).tap();
      await expect(page.locator('body')).toContainText(/X [\d.-]+\s+Y [\d.-]+\s+Z [\d.-]+/);
    }
  },
  {
    name: '造物', path: 'physics/',
    async check(page) {
      await expect(page.locator('#stage')).toBeVisible();
      await page.locator('#play').tap();
      await page.waitForTimeout(500);
    }
  },
  {
    name: '律动', path: 'groove/',
    async check(page) {
      await expect(page.locator('.clip').first()).toBeVisible();
      await page.locator('.bottom-nav [data-view="edit"]').tap();
      const cell = page.locator('.cell[data-row="clap"][data-step="2"]');
      await cell.tap();
      await expect(cell).toHaveAttribute('aria-pressed', 'true');
      await page.locator('#play').tap();
      await expect(page.locator('body')).toHaveClass(/playing/);
      await page.locator('#play').tap();
      await expect(page.locator('body')).not.toHaveClass(/playing/);
    }
  },
  {
    name: '币衡', path: 'crypto/',
    setup: fakeCoinGecko,
    // The stub is a page.route, and Playwright advises blocking service workers when routing
    // requests: on the live (https) site, 币衡's worker would take control of the page mid-test.
    use: { serviceWorkers: 'block' },
    async check(page) {
      await expect(page.locator('.coin-row').first()).toContainText('¥432,000.00');
      await page.locator('#tabs [data-view="portfolio"]').tap();
      await expect(page.getByText('还没有交易记录')).toBeVisible();
      await expect(page.locator('#tabs')).toBeInViewport();
    }
  },
  {
    name: '门道', path: 'logic-lab/',
    async check(page) {
      await expect(page.getByTestId('canvas')).toBeVisible();
      await expect(page.locator('.canvas [data-part]')).toHaveCount(7);
    }
  }
];

for (const app of APPS) {
  // An unnamed group, so an app's own `use` options apply to its test alone.
  test.describe(() => {
    if (app.use) test.use(app.use);
    test(`${app.name} starts in Safari's engine`, async ({ page }) => {
      const problems = [];
      page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
      page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
      await app.setup?.(page);
      await page.goto(app.path);
      await app.check(page);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, 'no sideways scrolling').toBeLessThanOrEqual(0);
      expect(problems, 'no errors in the page').toEqual([]);
    });
  });
}
