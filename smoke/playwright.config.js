import { defineConfig, devices } from '@playwright/test';

// Serves the site built by scripts/build-site.sh (SITE_DIR, default ../.site) under /claude-code/,
// the path it has on GitHub Pages, and opens it in WebKit with an iPhone 13's screen and touch.
// With SMOKE_URL set (e.g. https://cccc65522.github.io/claude-code/) it tests that site instead.
const PORT = 4180;
const SITE_DIR = process.env.SITE_DIR || '../.site';
const LIVE = process.env.SMOKE_URL;

export default defineConfig({
  testDir: '.',
  timeout: 60_000,
  workers: 2,
  reporter: [['list']],
  use: {
    baseURL: LIVE || `http://127.0.0.1:${PORT}/claude-code/`,
    trace: 'off',
    // CI uploads test-results/ when a test fails: a screenshot plus the page snapshot Playwright
    // writes to error-context.md show what the app was doing.
    screenshot: 'only-on-failure'
  },
  projects: [{ name: 'iphone-webkit', use: { ...devices['iPhone 13'] } }],
  webServer: LIVE ? undefined : {
    command: `python3 -m http.server ${PORT} --bind 127.0.0.1 --directory ${SITE_DIR}`,
    url: `http://127.0.0.1:${PORT}/claude-code/`,
    reuseExistingServer: !process.env.CI
  }
});
