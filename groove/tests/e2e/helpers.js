import { expect } from '@playwright/test';

export function trackErrors(page) {
  const problems = [];
  page.on('pageerror', e => problems.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  return problems;
}

export function expectNoProblems(problems) {
  expect(problems, problems.join('\n')).toEqual([]);
}

/** Fresh app with the default demo loaded. */
export async function open(page) {
  await page.goto('/');
  await page.waitForFunction(() => window.__groove);
  await expect(page.locator('.clip').first()).toBeVisible();
}

export const song = page => page.evaluate(() => JSON.parse(JSON.stringify(window.__groove.app.song)));
export const selected = page => page.evaluate(() => {
  const { app } = window.__groove;
  const t = app.track();
  return { track: t?.name, kind: t?.kind, pattern: t?.patterns.find(p => p.id === app.sel.pattern) };
});

/** Page coordinates of the centre of piano-roll cell (step, pitch). */
export function rollPoint(page, step, pitch) {
  return page.evaluate(([step, pitch]) => {
    const roll = window.__groove.app.views.edit.editor;
    const r = roll.cv.getBoundingClientRect();
    return { x: r.left + (step + 0.5) * roll.SW, y: r.top + (96 - pitch + 0.5) * roll.RH };
  }, [step, pitch]);
}

/** Scroll the piano roll so a pitch row and step are on screen. */
export async function revealRoll(page, step, pitch) {
  await page.waitForFunction(() => window.__groove.app.views.edit.editor?.sized);
  await page.evaluate(([step, pitch]) => {
    const roll = window.__groove.app.views.edit.editor;
    roll.el.scrollTop = (96 - pitch) * roll.RH - roll.el.clientHeight / 2;
    roll.el.scrollLeft = Math.max(0, step * roll.SW - 40);
  }, [step, pitch]);
}

/**
 * Render a tiny song offline inside the page and analyse it there.
 * `build` runs in the page with the song modules and returns a song.
 */
export function renderAndAnalyse(page, build, analyse) {
  return page.evaluate(async ([build, analyse]) => {
    const song = await import('./js/core/song.js');
    const patches = await import('./js/core/patches.js');
    const analysis = await import('./js/core/analysis.js');
    const { renderSong } = await import('./js/audio/render.js');
    const s = new Function('m', `return (${build})(m)`)({ ...song, ...patches });
    const { buffer, lead } = await renderSong(s, { tail: 0.4 });
    const x = buffer.getChannelData(0);
    return new Function('m', `return (${analyse})(m)`)({ ...analysis, x, sr: buffer.sampleRate, lead, duration: buffer.duration });
  }, [build.toString(), analyse.toString()]);
}
