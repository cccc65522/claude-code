import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { trackErrors, expectNoProblems, open, song, selected, rollPoint, revealRoll, renderAndAnalyse } from './helpers.js';
import { decodeWav } from '../../js/core/wav.js';
import { rms } from '../../js/core/analysis.js';
import { parseMidi, songToMidi } from '../../js/core/midi.js';
import { collectEvents } from '../../js/core/schedule.js';
import { songEndBar, audibleTrackIds } from '../../js/core/song.js';
import { makeDemo } from '../../js/core/demos.js';
import { freqToMidi, noteName } from '../../js/core/theory.js';
import { encodeWav } from '../../js/core/wav.js';
import { sing } from '../fixtures/sing.js';

/** Every audible event of a song as comparable strings. */
function signature(s) {
  const aud = audibleTrackIds(s);
  const names = new Map(s.tracks.map(t => [t.id, t.name]));
  return collectEvents(s, 0, songEndBar(s) * 16).filter(e => aud.has(e.track))
    .map(e => `${names.get(e.track)}|${e.step}|${e.type === 'drum' ? e.row : `${e.pitch}/${e.len}`}|${Math.round(e.vel * 100)}`).sort();
}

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

test('recording: a bar of count-in clicks, then keys played land in the pattern', async ({ page }) => {
  await open(page);
  await page.locator('.thead', { hasText: '电钢' }).click();
  await page.getByRole('button', { name: '新建', exact: true }).click();
  await page.locator('#record').click();
  await page.locator('#play').click();
  const lead = await page.evaluate(() => {
    const { app } = window.__groove;
    return { wait: app.transport.anchor.t0 - app.ctx.currentTime, bar: 16 * app.transport.anchor.sd, clicks: app.engine.clicks };
  });
  expect(lead.clicks).toBe(4); // one bar of quarter-note clicks
  expect(Math.abs(lead.wait - lead.bar)).toBeLessThan(0.1);
  // A key pressed during the count-in is heard but not written.
  await page.keyboard.press('d');
  await page.waitForFunction(() => { const { app } = window.__groove; return app.ctx.currentTime > app.transport.anchor.t0 + 0.4; });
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

// ---------------------------------------------------------------- MIDI files, share links, arpeggiator, chord brush

test('MIDI: export writes a Standard MIDI File that imports back note for note (and undo brings back what was there)', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  const before = await song(page);
  await page.locator('#menu-btn').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: '导出 MIDI 文件' }).click()]);
  const bytes = fs.readFileSync(await download.path());
  const midi = parseMidi(new Uint8Array(bytes));
  expect(midi.format).toBe(1);
  expect(midi.tracks).toHaveLength(1 + before.tracks.length);

  await page.locator('#menu-btn').click();
  await page.getByRole('menuitem', { name: '霓虹 · 合成器浪潮' }).click();
  await expect(page.locator('#bpm')).toHaveValue('112');
  await page.locator('#midi-input').setInputFiles({ name: 'night.mid', mimeType: 'audio/midi', buffer: bytes });
  await expect(page.locator('#toast')).toContainText('已导入「夜行」：5 条音轨');
  const after = await song(page);
  expect(after.bpm).toBe(84);
  expect(after.swing).toBe(before.swing);
  expect(signature(after)).toEqual(signature(before));
  await expect(page.locator('.thead')).toHaveCount(5);

  await page.locator('#undo').click();
  await expect(page.locator('#bpm')).toHaveValue('112');
  expectNoProblems(problems);
});

test('MIDI: dropping a .mid file on the page imports it; a broken file says why', async ({ page }) => {
  await open(page);
  const bytes = Array.from(songToMidi(makeDemo('landscape')));
  await page.evaluate(bytes => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(bytes)], 'shanshui.mid', { type: 'audio/midi' }));
    window.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, cancelable: true }));
    window.__droppingShown = document.body.classList.contains('dropping');
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, cancelable: true }));
  }, bytes);
  expect(await page.evaluate(() => window.__droppingShown)).toBe(true);
  await expect(page.locator('#bpm')).toHaveValue('72');
  await expect(page.locator('body')).not.toHaveClass(/dropping/);
  expect((await song(page)).tracks.map(t => t.name)).toEqual(['古筝', '拨弦', '钟琴', '鼓组', '弦乐']);

  await page.locator('#midi-input').setInputFiles({ name: 'bad.mid', mimeType: 'audio/midi', buffer: Buffer.from('MThd not really') });
  await expect(page.locator('#toast')).toContainText('无法导入');
  await expect(page.locator('#bpm')).toHaveValue('72');
});

test('share link: copy it, open it in a fresh browser, get the same song', async ({ page, browser }) => {
  const problems = trackErrors(page);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page);
  await page.evaluate(() => window.__groove.app.change(s => {
    s.title = '分享测试';
    s.bpm = 97;
    const t = s.tracks.find(x => x.name === '电钢');
    t.arp.on = true;
    t.arp.rate = '16t';
  }));
  const before = await song(page);
  await page.locator('#menu-btn').click();
  await page.getByRole('menuitem', { name: '分享链接…' }).click();
  await expect(page.locator('#share')).toBeVisible();
  const url = await page.locator('#share-url').inputValue();
  expect(url).toMatch(/\/#s=z[A-Za-z0-9_-]+$/);
  expect(url.length).toBeLessThan(2500);
  await page.locator('#share-copy').click();
  await expect(page.locator('#toast')).toHaveText('链接已复制');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);
  await page.getByRole('button', { name: '关闭' }).click();
  await expect(page.locator('#share')).toBeHidden();

  const other = await browser.newContext();
  const friend = await other.newPage();
  const friendProblems = trackErrors(friend);
  await friend.goto(url);
  await friend.waitForFunction(() => window.__groove?.app.song.title === '分享测试');
  const got = await song(friend);
  expect(got.bpm).toBe(97);
  expect(signature(got)).toEqual(signature(before));
  expect(got.tracks.find(t => t.name === '电钢').arp).toEqual(before.tracks.find(t => t.name === '电钢').arp);
  expect(await friend.evaluate(() => location.hash)).toBe('');
  await expect(friend.locator('#toast')).toContainText('已打开分享的「分享测试」');
  // Their own song is one undo away.
  await friend.locator('#undo').click();
  await expect(friend.locator('#bpm')).toHaveValue('84');
  // A link cut short by a chat app explains itself.
  await friend.goto(url.slice(0, url.length - 200));
  await expect(friend.locator('#toast')).toContainText('链接');
  expectNoProblems(friendProblems);
  await other.close();
  expectNoProblems(problems);
});

test('arpeggiator: turned on in the sound panel, a held chord plays one rising note per 8th', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await page.locator('.thead', { hasText: '电钢' }).click();
  await page.getByRole('tab', { name: '音色' }).click();
  await page.getByRole('button', { name: '打开琶音器' }).click();
  const card = page.locator('.card.arp');
  await card.getByLabel('速度').selectOption('8');
  await card.getByLabel('音域').selectOption('2');
  await expect(card.getByRole('button', { name: '关闭琶音器' })).toHaveText('已开启');
  const arp = (await song(page)).tracks.find(t => t.name === '电钢').arp;
  expect(arp).toMatchObject({ on: true, rate: '8', octaves: 2 });
  await page.getByRole('tab', { name: '编辑' }).click();
  await expect(page.locator('.roll-canvas')).toBeVisible();

  const res = await renderAndAnalyse(page,
    `m => { const s = m.createSong({ bpm: 120 }); const t = m.makeTrack('synth', { instrument: m.presetPatch('chip'), reverb: 0 });
            t.arp = { on: true, mode: 'up', rate: '8', octaves: 1, gate: 0.8 };
            for (const p of [57, 60, 64]) m.addNote(t.patterns[0], { step: 0, len: 16, pitch: p });
            m.placeClip(t, 0, t.patterns[0].id); s.tracks.push(t); return s; }`,
    m => {
      const on = m.detectOnsets(m.x, m.sr);
      return { on, hz: on.map(t => m.detectPitch(m.x, m.sr, { offset: Math.round((t + 0.03) * m.sr), size: 2048 })) };
    });
  expect(res.on).toHaveLength(8);
  res.on.slice(1).forEach((t, i) => expect(Math.abs(t - res.on[i] - 0.25)).toBeLessThan(0.006));
  expect(res.hz.map(f => Math.round(freqToMidi(f)))).toEqual([57, 60, 64, 57, 60, 64, 57, 60]);
  expectNoProblems(problems);
});

test('chord brush: one click writes a chord built from the key, a drag lengthens all of it', async ({ page }) => {
  await open(page);
  await page.locator('.thead', { hasText: '电钢' }).click();
  await page.getByRole('button', { name: '新建', exact: true }).click();
  await page.getByLabel('画笔').selectOption('triad');
  await revealRoll(page, 0, 62);
  const p0 = await rollPoint(page, 0, 62), p1 = await rollPoint(page, 3, 62); // D in A minor -> D F A
  await page.mouse.move(p0.x, p0.y);
  await page.mouse.down();
  await page.mouse.move(p1.x, p1.y, { steps: 4 });
  await page.mouse.up();
  expect((await selected(page)).pattern.notes.map(n => [n.pitch, n.len])).toEqual([[62, 4], [65, 4], [69, 4]]);
  await page.getByLabel('画笔').selectOption('seventh');
  const q = await rollPoint(page, 8, 64); // E -> E G B D
  await page.mouse.click(q.x, q.y);
  expect((await selected(page)).pattern.notes.filter(n => n.step === 8).map(n => n.pitch)).toEqual([64, 67, 71, 74]);
  await page.locator('#undo').click();
  expect((await selected(page)).pattern.notes).toHaveLength(3);
});

// ---------------------------------------------------------------- v3: metronome, effects, hum

test('metronome: the button clicks every beat while playing, and is remembered', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  const metro = page.getByRole('button', { name: '节拍器' });
  await expect(metro).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#play').click();
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => window.__groove.app.engine.clicks || 0)).toBe(0);
  await page.locator('#play').click();
  await metro.click();
  await expect(metro).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#play').click();
  await page.waitForFunction(() => { const { app } = window.__groove; return app.ctx.currentTime > app.transport.anchor.t0 + 1.9; });
  const { clicks, beat, elapsed } = await page.evaluate(() => {
    const { app } = window.__groove;
    return { clicks: app.engine.clicks, beat: 4 * app.transport.anchor.sd, elapsed: app.ctx.currentTime - app.transport.anchor.t0 };
  });
  await page.locator('#play').click();
  // Every beat so far, plus any within the scheduler's lookahead (0.12 s).
  expect(clicks).toBeGreaterThanOrEqual(Math.floor(elapsed / beat) + 1);
  expect(clicks).toBeLessThanOrEqual(Math.floor((elapsed + 0.12) / beat) + 1);
  await page.reload();
  await page.waitForFunction(() => window.__groove);
  await expect(page.getByRole('button', { name: '节拍器' })).toHaveAttribute('aria-pressed', 'true');
  expectNoProblems(problems);
});

test('effects: knobs in the sound panel edit the track; reset puts them back', async ({ page }) => {
  await open(page);
  await page.locator('.thead', { hasText: '贝斯' }).click();
  await page.locator('.panel-tabs [data-tab="sound"]').click();
  const card = page.locator('.card.fx');
  await card.getByLabel('失真').fill('0.6');
  await card.getByLabel('高音').fill('-9');
  await expect(card.locator('output').nth(3)).toHaveText('-9.0dB');
  expect((await song(page)).tracks[1].fx).toEqual({ drive: 0.6, low: 0, mid: 0, high: -9 });
  await card.getByRole('button', { name: '复位' }).click();
  expect((await song(page)).tracks[1].fx).toEqual({ drive: 0, low: 0, mid: 0, high: 0 });
  await page.keyboard.press('Control+z');
  expect((await song(page)).tracks[1].fx.drive).toBe(0.6);
  // Drum tracks have them too.
  await page.locator('.thead', { hasText: '鼓组' }).click();
  await expect(page.locator('.card.fx')).toBeVisible();
});

test('offline render: drive adds overtones, the EQ cuts the band it should', async ({ page }) => {
  await open(page);
  // A pure 220 Hz sine through the drive: the 3rd harmonic appears.
  const sine = fx => `m => { const s = m.createSong({ bpm: 120 }); const p = m.presetPatch('epiano');
    p.fm.amount = 0; p.lfo.depth = 0; p.ampEnv = { a: 0.005, d: 0.1, s: 1, r: 0.05 };
    const t = m.makeTrack('synth', { instrument: p, reverb: 0, delay: 0 }); t.fx = ${JSON.stringify(fx)};
    m.addNote(t.patterns[0], { step: 0, len: 16, pitch: 57 }); m.placeClip(t, 0, t.patterns[0].id); s.tracks.push(t); return s; }`;
  const harmonics = m => {
    const size = 16384, mag = m.spectrum(m.x, size, Math.round(0.3 * m.sr));
    const at = hz => { const i = Math.round(hz * size / m.sr); return Math.max(mag[i - 1], mag[i], mag[i + 1]); };
    return { h1: at(220), h3: at(660), rms: m.rms(m.x, Math.round(0.3 * m.sr), Math.round(1.5 * m.sr)) };
  };
  const clean = await renderAndAnalyse(page, sine({ drive: 0, low: 0, mid: 0, high: 0 }), harmonics);
  const driven = await renderAndAnalyse(page, sine({ drive: 0.8, low: 0, mid: 0, high: 0 }), harmonics);
  const db = (a, b) => 20 * Math.log10(a / b);
  expect(db(clean.h3, clean.h1)).toBeLessThan(-40);
  expect(db(driven.h3, driven.h1)).toBeGreaterThan(-15);
  // ... without a big jump in loudness.
  expect(Math.abs(db(driven.rms, clean.rms))).toBeLessThan(6);

  // A bright square wave: cutting the highs takes 4.5 kHz and up down, the lows stay.
  const square = fx => `m => { const s = m.createSong({ bpm: 120 }); const p = m.presetPatch('chip'); p.ampEnv = { a: 0.005, d: 0.1, s: 1, r: 0.05 };
    const t = m.makeTrack('synth', { instrument: p, reverb: 0, delay: 0 }); t.fx = ${JSON.stringify(fx)};
    m.addNote(t.patterns[0], { step: 0, len: 16, pitch: 45 }); m.placeClip(t, 0, t.patterns[0].id); s.tracks.push(t); return s; }`;
  const bands = m => {
    const size = 16384, mag = m.spectrum(m.x, size, Math.round(0.3 * m.sr));
    const band = (lo, hi) => { let e = 0; for (let i = Math.round(lo * size / m.sr); i < Math.round(hi * size / m.sr); i++) e += mag[i] ** 2; return Math.sqrt(e); };
    return { low: band(80, 150), high: band(6000, 12000) };
  };
  const flat = await renderAndAnalyse(page, square({ drive: 0, low: 0, mid: 0, high: 0 }), bands);
  const dark = await renderAndAnalyse(page, square({ drive: 0, low: 0, mid: 0, high: -15 }), bands);
  const thin = await renderAndAnalyse(page, square({ drive: 0, low: -15, mid: 0, high: 0 }), bands);
  expect(db(dark.high, flat.high)).toBeLessThan(-12);
  expect(Math.abs(db(dark.low, flat.low))).toBeLessThan(1.5);
  expect(db(thin.low, flat.low)).toBeLessThan(-10);
  expect(Math.abs(db(thin.high, flat.high))).toBeLessThan(1.5);
});

test('hum: a recording of singing, opened as a file, becomes the notes of the pattern', async ({ page }, info) => {
  const problems = trackErrors(page);
  await open(page);
  const { bpm, root } = await page.evaluate(() => ({ bpm: window.__groove.app.song.bpm, root: window.__groove.app.song.key.root }));
  const sd = 60 / bpm / 4;
  // root, 3rd-ish, 5th of the key, sung a little late and released early, with silence before.
  const base = 60 + root - (root > 6 ? 12 : 0);
  const mel = [[base, 0, 4], [base + 7, 4, 4], [base + 5, 8, 2], [base + 7, 10, 2], [base, 12, 4]];
  const x = sing(mel.map(([midi, s, l]) => ({ midi, start: 0.6 + s * sd + 0.015, dur: l * sd - 0.05 })));
  const file = info.outputPath('melody.wav');
  fs.writeFileSync(file, Buffer.from(encodeWav([x], 44100)));

  await page.locator('.thead', { hasText: '电钢' }).click();
  await page.getByRole('button', { name: '新建', exact: true }).click();
  await page.getByRole('button', { name: '哼唱' }).click();
  const dlg = page.locator('dialog#hum');
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('#hum-target')).toContainText('电钢');
  await dlg.locator('#hum-file-input').setInputFiles(file);
  await expect(dlg.locator('#hum-status')).toContainText('听出 5 个音');
  const notes = (await selected(page)).pattern.notes.map(n => [n.step, n.len, n.pitch]);
  expect(notes).toEqual(mel.map(([p, s, l]) => [s, l, p]));
  // Straight on to an accompaniment for what was just sung. 电钢 already has clips, so the new
  // pattern goes after the end of the song instead of over them.
  const hummed = (await selected(page)).pattern.id;
  const clipsBefore = (await song(page)).tracks.find(t => t.name === '电钢').clips;
  await dlg.getByRole('button', { name: '给它配伴奏…' }).click();
  await expect(dlg).toBeHidden();
  const compose = page.locator('dialog#compose');
  await expect(compose.locator('#compose-src')).toHaveText('电钢 · 新片段（会放到第 9–12 小节）');
  await compose.getByRole('button', { name: '生成伴奏并播放' }).click();
  await expect(compose).toBeHidden();
  const s = await song(page);
  expect(s.tracks.find(t => t.name === '电钢').clips).toEqual([...clipsBefore, { bar: 8, pattern: hummed }]);
  expect(s.loop).toEqual({ on: true, start: 8, end: 12 });
  expect(s.tracks.filter(t => t.name.startsWith('伴奏·')).length).toBeGreaterThanOrEqual(3);
  await page.locator('#play').click();
  await page.locator('#undo').click();
  expect((await song(page)).tracks.find(t => t.name === '电钢').clips).toEqual(clipsBefore);
  await page.locator('#undo').click();
  expect((await selected(page)).pattern.notes).toEqual([]);
  // Not audio at all: a clear message, nothing written.
  await page.getByRole('button', { name: '哼唱' }).click();
  const junk = info.outputPath('junk.wav');
  fs.writeFileSync(junk, 'definitely not audio');
  await dlg.locator('#hum-file-input').setInputFiles(junk);
  await expect(dlg.locator('#hum-status')).toContainText('无法读取');
  expect((await selected(page)).pattern.notes).toEqual([]);
  expectNoProblems(problems.filter(p => !/decod|EncodingError/i.test(p)));
});

test('compose: chords for the melody, one changed by hand, then drums, bass and chord parts that play; undo takes them away', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  const before = await song(page);
  await page.locator('.thead .tname', { hasText: '拨弦' }).click();
  await page.getByRole('button', { name: '编曲', exact: true }).click();
  const dlg = page.locator('dialog#compose');
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('#compose-src')).toHaveText('拨弦 · 第 5–8 小节');
  await dlg.getByLabel('和弦变化').selectOption('bar');
  await expect(dlg.locator('.chord-chart select')).toHaveCount(4);
  await expect(dlg.locator('#compose-summary')).toContainText('Am');
  // Bar 6 gets its second-best chord; it stays put while the rest are chosen again around it.
  const bar6 = () => dlg.getByLabel('第 6 小节的和弦');
  const choice = await bar6().locator('option').nth(1).getAttribute('value');
  await bar6().selectOption(choice);
  await expect(bar6()).toHaveValue(choice);
  await expect(bar6()).toHaveClass(/fixed/);
  const root = await page.evaluate(id => window.__groove.app.compose.result.vocab[Number(id)].root, choice);
  await dlg.getByLabel('风格').selectOption('lofi');
  await expect(dlg.locator('#compose-desc')).not.toBeEmpty();
  await dlg.getByRole('button', { name: '生成伴奏并播放' }).click();
  await expect(dlg).toBeHidden();

  const s = await song(page);
  const acc = s.tracks.filter(t => t.name.startsWith('伴奏·'));
  expect(acc.map(t => t.name)).toEqual(expect.arrayContaining(['伴奏·鼓', '伴奏·贝斯']));
  expect(acc.length).toBeGreaterThanOrEqual(3);
  await expect(page.locator('.thead')).toHaveCount(before.tracks.length + acc.length);
  // Everything else is muted so the melody and the new parts are heard on their own.
  expect(s.tracks.filter(t => !t.name.startsWith('伴奏·')).map(t => [t.name, t.mute]))
    .toEqual(before.tracks.map(t => [t.name, t.name !== '拨弦']));
  expect(s.loop).toEqual({ on: true, start: 4, end: 8 });
  expect(s.swing).toBe(0.18);
  expect(await page.evaluate(() => window.__groove.app.playing)).toBe(true);
  // The parts cover the melody's bars only, and the bass starts bar 6 on the chord picked by hand.
  const events = collectEvents(s, 0, songEndBar(s) * 16).filter(e => acc.some(t => t.id === e.track));
  expect(events.length).toBeGreaterThan(50);
  expect(events.every(e => e.step >= 64 && e.step < 128)).toBe(true);
  const bass = acc.find(t => t.name === '伴奏·贝斯');
  const first = events.filter(e => e.track === bass.id && e.step >= 80).sort((a, b) => a.step - b.step)[0];
  expect(first.step).toBe(80);
  expect(first.pitch % 12).toBe(root);
  // And it renders cleanly.
  const r = await page.evaluate(async () => {
    const { renderSong } = await import('./js/audio/render.js');
    const { rms } = await import('./js/core/analysis.js');
    const { buffer } = await renderSong(window.__groove.app.song, { from: 64, to: 128, tail: 0.5 });
    const x = buffer.getChannelData(0);
    let bad = 0, peak = 0;
    for (const v of x) { if (!Number.isFinite(v)) bad++; else peak = Math.max(peak, Math.abs(v)); }
    return { bad, peak, rms: rms(x) };
  });
  expect(r.bad).toBe(0);
  expect(r.rms).toBeGreaterThan(0.02);
  expect(r.peak).toBeLessThan(1.2);

  await page.locator('#play').click();
  await page.locator('#undo').click();
  const back = await song(page);
  expect(back.tracks.map(t => [t.name, t.mute])).toEqual(before.tracks.map(t => [t.name, t.mute]));
  expect([back.loop, back.swing]).toEqual([before.loop, before.swing]);
  expectNoProblems(problems);
});
