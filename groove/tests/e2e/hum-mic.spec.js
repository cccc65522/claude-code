// Singing into the microphone, with Chromium's fake capture device playing a WAV file of a held
// note in place of a real mic.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { trackErrors, expectNoProblems, open, selected } from './helpers.js';
import { encodeWav } from '../../js/core/wav.js';
import { noteName } from '../../js/core/theory.js';
import { sing } from '../fixtures/sing.js';

const PITCH = 57; // A3, in the demo's A minor
const wav = path.join(os.tmpdir(), `groove-fake-mic-${process.pid}.wav`);
fs.writeFileSync(wav, Buffer.from(encodeWav([sing([{ midi: PITCH, start: 0, dur: 12 }], { sr: 48000, tail: 0, scoop: 0, vib: 0.15 })], 48000)));

test.use({
  permissions: ['microphone'],
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`]
  }
});

test.beforeEach(({ browserName }, info) => {
  test.skip(info.project.name !== 'desktop' || browserName !== 'chromium', 'fake capture device is a Chromium switch');
});

test('hum: sing along after the count-in; the tuner follows and the take becomes notes', async ({ page }) => {
  test.setTimeout(45_000);
  const problems = trackErrors(page);
  await open(page);
  expect(await page.evaluate(() => window.__groove.app.song.key.root)).toBe(9);
  await page.locator('.thead', { hasText: '电钢' }).click();
  await page.getByRole('button', { name: '新建', exact: true }).click();
  await page.getByRole('button', { name: '哼唱' }).click();
  const dlg = page.locator('dialog#hum');
  await dlg.locator('#hum-start').click();
  await expect(dlg.locator('#hum-start')).toHaveText('提前结束');
  await expect(dlg.locator('#hum-status')).toContainText('预备');
  // The pattern's own track is silent during the take, the song plays.
  const during = await page.evaluate(() => ({ muted: window.__groove.app.track().mute, playing: window.__groove.app.playing }));
  expect(during).toEqual({ muted: true, playing: true });
  await expect(dlg.locator('#hum-pitch')).toHaveText(noteName(PITCH), { timeout: 10_000 });
  await expect(dlg.locator('#hum-status')).toContainText('正在录音');
  // One bar: it finishes by itself.
  await expect(dlg.locator('#hum-status')).toContainText('听出', { timeout: 15_000 });
  await expect(dlg.locator('#hum-start')).toHaveText('开始');
  const after = await page.evaluate(() => ({ muted: window.__groove.app.track().mute, playing: window.__groove.app.playing }));
  expect(after).toEqual({ muted: false, playing: false });
  const notes = (await selected(page)).pattern.notes;
  expect(notes.length).toBeGreaterThan(0);
  for (const n of notes) expect(n.pitch).toBe(PITCH);
  // A held note fills most of the bar.
  expect(notes.reduce((a, n) => a + n.len, 0)).toBeGreaterThanOrEqual(12);
  expect(await page.locator('#hum-trace').evaluate(c => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] > 100 && d[i + 1] < 140) n++;
    return n;
  })).toBeGreaterThan(50); // the orange pitch trace was drawn
  expectNoProblems(problems);
});
