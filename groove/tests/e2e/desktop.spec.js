import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { trackErrors, expectNoProblems, open, song, selected, rollPoint, revealRoll, renderAndAnalyse } from './helpers.js';
import { decodeWav } from '../../js/core/wav.js';
import { rms } from '../../js/core/analysis.js';

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'mouse and keyboard tests');
});

test('opens with the demo song laid out in the arrangement', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await expect(page.locator('.thead')).toHaveCount(5);
  await expect(page.locator('.thead').first()).toContainText('鼓组');
  await expect(page.locator('.lane').first().locator('.clip')).toHaveCount(8);
  await expect(page.locator('#bpm')).toHaveValue('84');
  await expect(page.locator('.dgrid .cell')).toHaveCount(8 * 16); // drums selected first
  expectNoProblems(problems);
});

test('drum steps toggle, accent with shift, and undo/redo', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  const cell = page.locator('.cell[data-row="clap"][data-step="2"]');
  await expect(cell).toHaveAttribute('aria-pressed', 'false');
  await cell.click();
  await expect(cell).toHaveAttribute('aria-pressed', 'true');
  expect((await selected(page)).pattern.rows.clap[2]).toBe(0.8);
  await page.keyboard.down('Shift');
  await cell.click();
  await page.keyboard.up('Shift');
  await expect(cell).toHaveClass(/acc/);
  expect((await selected(page)).pattern.rows.clap[2]).toBe(1);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(page.locator('.cell[data-row="clap"][data-step="2"]')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Control+Shift+z');
  await expect(page.locator('.cell[data-row="clap"][data-step="2"]')).toHaveAttribute('aria-pressed', 'true');
  // Drag across cells paints them all.
  const a = await page.locator('.cell[data-row="cowbell"][data-step="0"]').boundingBox();
  const b = await page.locator('.cell[data-row="cowbell"][data-step="5"]').boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
  await page.mouse.up();
  expect((await selected(page)).pattern.rows.cowbell.slice(0, 6)).toEqual([0.8, 0.8, 0.8, 0.8, 0.8, 0.8]);
  expectNoProblems(problems);
});

test('piano roll: click adds, drag sets length, drag moves, click deletes', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await page.locator('.thead', { hasText: '电钢' }).click();
  await page.getByRole('button', { name: '新建', exact: true }).click();
  await expect(page.locator('.roll-canvas')).toBeVisible();
  expect((await selected(page)).pattern.notes).toEqual([]);
  await revealRoll(page, 0, 60);

  // Click-drag from step 0 to step 5 on C4 -> a 6-step note.
  let p0 = await rollPoint(page, 0, 60), p1 = await rollPoint(page, 5, 60);
  await page.mouse.move(p0.x, p0.y);
  await page.mouse.down();
  await page.mouse.move(p1.x, p1.y, { steps: 6 });
  await page.mouse.up();
  let notes = (await selected(page)).pattern.notes;
  expect(notes).toEqual([{ step: 0, len: 6, pitch: 60, vel: 0.8 }]);

  // Drag the note body up a fifth and later in the bar.
  p0 = await rollPoint(page, 1, 60);
  p1 = await rollPoint(page, 5, 67);
  await page.mouse.move(p0.x, p0.y);
  await page.mouse.down();
  await page.mouse.move(p1.x, p1.y, { steps: 6 });
  await page.mouse.up();
  notes = (await selected(page)).pattern.notes;
  expect(notes).toEqual([{ step: 4, len: 6, pitch: 67, vel: 0.8 }]);

  // A plain click on it deletes it.
  p0 = await rollPoint(page, 6, 67);
  await page.mouse.click(p0.x, p0.y);
  expect((await selected(page)).pattern.notes).toEqual([]);
  expectNoProblems(problems);
});

test('scale snapping keeps new notes in key', async ({ page }) => {
  await open(page);
  await page.locator('.thead', { hasText: '电钢' }).click();
  await page.getByRole('button', { name: '新建', exact: true }).click();
  await page.getByRole('button', { name: '音阶吸附' }).click();
  await revealRoll(page, 2, 61);
  const p = await rollPoint(page, 2, 61); // C#4 is not in A minor -> C4
  await page.mouse.click(p.x, p.y);
  expect((await selected(page)).pattern.notes.map(n => n.pitch)).toEqual([60]);
});

test('arrangement: click places the current pattern, double-click removes a clip', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  const lane = page.locator('.lane').nth(3); // 拨弦: one clip at bar 5
  await expect(lane.locator('.clip')).toHaveCount(1);
  const box = await lane.boundingBox();
  const bw = await page.evaluate(() => window.__groove.app.views.arrange.BW);
  await page.mouse.click(box.x + bw * 0.5, box.y + box.height / 2); // bar 1
  await expect(lane.locator('.clip')).toHaveCount(2);
  expect((await song(page)).tracks[3].clips.map(c => c.bar)).toEqual([0, 4]);
  await lane.locator('.clip').first().dblclick();
  await expect(lane.locator('.clip')).toHaveCount(1);
  expectNoProblems(problems);
});

test('ruler: click moves the start point, drag sets the loop', async ({ page }) => {
  await open(page);
  const ruler = page.locator('.ruler');
  const box = await ruler.boundingBox();
  const bw = await page.evaluate(() => window.__groove.app.views.arrange.BW);
  await page.mouse.move(box.x + bw * 1.5, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + bw * 3.5, box.y + 10, { steps: 5 });
  await page.mouse.up();
  expect((await song(page)).loop).toEqual({ on: true, start: 1, end: 4 });
  await page.mouse.click(box.x + bw * 2.5, box.y + 10);
  await expect(page.locator('#position')).toHaveText('3.1.1');
  await page.locator('#loop').click();
  expect((await song(page)).loop.on).toBe(false);
});

test('play advances the playhead; stop returns to the start point', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await page.locator('#play').click();
  await expect(page.locator('body')).toHaveClass(/playing/);
  await expect(page.locator('#position')).not.toHaveText('1.1.1', { timeout: 5000 });
  const state = await page.evaluate(() => ({ s: window.__groove.app.ctx.state, v: window.__groove.app.engine.voices.size }));
  expect(state.s).toBe('running');
  expect(state.v).toBeGreaterThan(0);
  await page.keyboard.press('Space');
  await expect(page.locator('body')).not.toHaveClass(/playing/);
  await expect(page.locator('#position')).toHaveText('1.1.1');
  expectNoProblems(problems);
});

test('tempo, title and edits survive a reload (autosave)', async ({ page }) => {
  await open(page);
  await page.locator('#bpm').fill('128');
  await page.locator('#bpm').press('Enter');
  await page.locator('#menu-btn').click();
  await page.locator('#title').fill('我的歌');
  await page.locator('#title').press('Enter');
  await page.locator('.cell[data-row="tom"][data-step="3"]').click();
  await page.waitForTimeout(500);
  await page.reload();
  await page.waitForFunction(() => window.__groove);
  await expect(page.locator('#bpm')).toHaveValue('128');
  await expect(page).toHaveTitle(/我的歌/);
  await expect(page.locator('.cell[data-row="tom"][data-step="3"]')).toHaveAttribute('aria-pressed', 'true');
});

test('sound panel: presets and parameters edit the selected instrument', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await page.locator('.thead', { hasText: '贝斯' }).click();
  await page.locator('.panel-tabs [data-tab="sound"]').click();
  await page.getByLabel('预设音色').selectOption('guzheng');
  expect((await song(page)).tracks[1].instrument.type).toBe('pluck');
  await expect(page.getByText('拨弦模型（Karplus-Strong）')).toBeVisible();
  await page.getByLabel('预设音色').selectOption('lead');
  const cutoff = page.getByLabel('截止频率');
  await cutoff.fill('0.2');
  const c = (await song(page)).tracks[1].instrument.filter.cutoff;
  expect(c).toBeGreaterThan(100);
  expect(c).toBeLessThan(150);
  await page.getByLabel('预设音色').selectOption('bass');
  await page.keyboard.press('Control+z');
  expect((await song(page)).tracks[1].instrument.osc1.wave).toBe('square'); // back to the edited lead
  expectNoProblems(problems);
});

test('mixer: mute and solo change who is heard', async ({ page }) => {
  await open(page);
  await page.locator('.panel-tabs [data-tab="mix"]').click();
  await expect(page.locator('.strip')).toHaveCount(6); // 5 tracks + master
  await page.getByRole('button', { name: '独奏 贝斯' }).last().click();
  const gains = await page.evaluate(async () => {
    await new Promise(r => setTimeout(r, 100));
    const { app } = window.__groove;
    const ids = app.song.tracks.map(t => t.id);
    return { solo: app.song.tracks[1].solo, muted: [...document.querySelectorAll('.thead.muted')].length, ids };
  });
  expect(gains.solo).toBe(true);
  expect(gains.muted).toBe(4);
});

test('recording: keys played during playback land in the pattern', async ({ page }) => {
  await open(page);
  await page.locator('.thead', { hasText: '电钢' }).click();
  await page.getByRole('button', { name: '新建', exact: true }).click();
  await page.locator('#record').click();
  await page.locator('#play').click();
  await page.waitForTimeout(400);
  await page.keyboard.down('a'); // C4
  await page.waitForTimeout(450);
  await page.keyboard.up('a');
  await page.keyboard.down('g'); // G4
  await page.waitForTimeout(200);
  await page.keyboard.up('g');
  await page.locator('#play').click();
  const notes = (await selected(page)).pattern.notes;
  expect(notes.map(n => n.pitch).sort()).toEqual([60, 67]);
  expect(notes.find(n => n.pitch === 60).len).toBeGreaterThanOrEqual(1);
});

test('add and delete tracks', async ({ page }) => {
  await open(page);
  await page.locator('#add-synth').click();
  await expect(page.locator('.thead')).toHaveCount(6);
  expect((await selected(page)).kind).toBe('synth');
  await page.locator('#add-drums').click();
  await expect(page.locator('.thead')).toHaveCount(7);
  await page.locator('.panel-tabs [data-tab="sound"]').click();
  await page.getByRole('button', { name: '删除音轨' }).click();
  await expect(page.locator('.thead')).toHaveCount(6);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.thead')).toHaveCount(7);
});

// ---------------------------------------------------------------- audio verification

test('offline render: synth and plucked notes sound at the right pitch', async ({ page }) => {
  await open(page);
  for (const [preset, pitch, hz] of [['lead', 69, 440], ['epiano', 60, 261.63], ['bass', 57, 110], ['pluck', 64, 329.63], ['guzheng', 79, 783.99]]) {
    const f = await renderAndAnalyse(page,
      `m => { const s = m.createSong({ bpm: 120 }); const t = m.makeTrack('synth', { instrument: m.presetPatch('${preset}'), reverb: 0 });
              m.addNote(t.patterns[0], { step: 0, len: 8, pitch: ${pitch} }); m.placeClip(t, 0, t.patterns[0].id); s.tracks.push(t); return s; }`,
      m => m.detectPitch(m.x, m.sr, { offset: Math.round(0.15 * m.sr), size: 8192 }));
    expect(Math.abs(1200 * Math.log2(f / hz)), `${preset}: ${f} Hz`).toBeLessThan(20);
  }
});

test('offline render: 16th hats are 125 ms apart at 120 BPM, swing delays every other one', async ({ page }) => {
  await open(page);
  const build = swing => `m => { const s = m.createSong({ bpm: 120, swing: ${swing} }); const d = m.makeTrack('drums', { reverb: 0 });
    for (let i = 0; i < 16; i++) m.toggleStep(d.patterns[0], 'hatClosed', i); m.placeClip(d, 0, d.patterns[0].id); s.tracks.push(d); return s; }`;
  const straight = await renderAndAnalyse(page, build(0), m => m.detectOnsets(m.x, m.sr));
  expect(straight).toHaveLength(16);
  const gaps = straight.slice(1).map((t, i) => t - straight[i]);
  for (const g of gaps) expect(Math.abs(g - 0.125)).toBeLessThan(0.004);
  const swung = await renderAndAnalyse(page, build(1 / 3), m => m.detectOnsets(m.x, m.sr));
  expect(swung).toHaveLength(16);
  // Pairs become long-short: 2/3 vs 1/3 of an 8th note (triplet shuffle).
  expect(Math.abs(swung[1] - swung[0] - 0.1667)).toBeLessThan(0.005);
  expect(Math.abs(swung[2] - swung[1] - 0.0833)).toBeLessThan(0.005);
});

test('offline render: kick on the beat, snare on 2 and 4, at the right times', async ({ page }) => {
  await open(page);
  const onsets = await renderAndAnalyse(page,
    `m => { const s = m.createSong({ bpm: 100 }); const d = m.makeTrack('drums', { reverb: 0 });
            for (const i of [0, 8]) m.toggleStep(d.patterns[0], 'kick', i); for (const i of [4, 12]) m.toggleStep(d.patterns[0], 'snare', i);
            m.placeClip(d, 0, d.patterns[0].id); s.tracks.push(d); return s; }`,
    m => m.detectOnsets(m.x, m.sr).map(t => t - m.lead));
  const beat = 60 / 100;
  expect(onsets).toHaveLength(4);
  onsets.forEach((t, i) => expect(Math.abs(t - i * beat)).toBeLessThan(0.01));
});

test('exporting the loop downloads a real WAV file', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page);
  await page.evaluate(() => window.__groove.app.change(s => { s.loop = { on: true, start: 0, end: 1 }; }));
  await page.locator('#menu-btn').click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: '导出循环段 WAV' }).click()
  ]);
  // (Headless Chromium reports non-ASCII download names as "download", so the name isn't checked.)
  const bytes = fs.readFileSync(await download.path());
  const wav = decodeWav(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  expect(wav.sampleRate).toBe(44100);
  expect(wav.channels).toHaveLength(2);
  const seconds = wav.channels[0].length / wav.sampleRate;
  const bar = (60 / 84) * 4;
  expect(Math.abs(seconds - (bar + 2.01))).toBeLessThan(0.05); // one bar + 2 s tail
  expect(rms(wav.channels[0])).toBeGreaterThan(0.02);
  expect(wav.channels[0].some((v, i) => v !== wav.channels[1][i])).toBe(true); // real stereo (pan, ping-pong)
});

test('saving and reopening a project file', async ({ page }) => {
  await open(page);
  await page.locator('#menu-btn').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: '保存工程文件' }).click()]);
  const path = await download.path();
  await page.locator('#menu-btn').click();
  await page.getByRole('menuitem', { name: '霓虹 · 合成器浪潮' }).click();
  await expect(page.locator('#bpm')).toHaveValue('112');
  await page.locator('#file-input').setInputFiles({ name: 'song.groove.json', mimeType: 'application/json', buffer: fs.readFileSync(path) });
  await expect(page.locator('#bpm')).toHaveValue('84');
  await expect(page.locator('.thead')).toHaveCount(5);
});
