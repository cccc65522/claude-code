import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { trackErrors, open, start, point, iccs, clickMove, plies, movetext, waitPlies, expectNoProblems } from './helpers.js';

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'mouse & keyboard tests');
});

test('play a move by clicking and the engine answers', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await start(page, { mode: 'ai', humanSide: 0, levelId: 'novice' });
  await expect(page.locator('.piece')).toHaveCount(32);
  // select the cannon: legal targets appear
  const p = await point(page, ...iccs('h2'));
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('.marks .target')).toHaveCount(12);
  await page.mouse.click(p.x, p.y); // clicking it again deselects
  await expect(page.locator('.marks .target')).toHaveCount(0);
  await clickMove(page, 'h2', 'e2');
  await waitPlies(page, 2);
  expect((await movetext(page)).startsWith('1. 炮二平五 ')).toBe(true);
  await expect(page.locator('#moves .mv')).toHaveCount(2);
  await expect(page.locator('.marks .last')).toHaveCount(2);
  await expect(page.locator('.status.turn')).toHaveText('轮到你');
  expectNoProblems(problems);
});

test('drag and drop, typed notation, and illegal moves are explained', async ({ page }) => {
  await open(page);
  await start(page, { mode: 'pvp' });
  const a = await point(page, ...iccs('b0'));
  const b = await point(page, ...iccs('c2'));
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
  expect(await movetext(page)).toBe('1. 马八进七');
  await page.locator('#move-text').fill('马8进7');
  await page.locator('#move-text').press('Enter');
  await page.locator('#move-text').fill('h2-e2');
  await page.locator('#move-text').press('Enter');
  expect(await movetext(page)).toBe('1. 马八进七 马8进7\n2. 炮二平五');
  await page.locator('#move-text').fill('车1进9');
  await page.locator('#move-text').press('Enter');
  await expect(page.locator('#toast')).toContainText('不是合法着法');
  // Moving the black king sideways would face the red king on an open file? Not here — try a pinned-style case:
  await page.evaluate(() => window.__xq.startGame({ mode: 'pvp', fen: '4k4/9/9/9/4N4/9/9/9/9/4K4 w - - 0 1' }));
  await clickMove(page, 'e5', 'c6');
  await expect(page.locator('#toast')).toContainText('将帅照面');
  expect(await plies(page)).toBe(0);
});

test('undo takes back your move and the engine reply; hint draws an arrow', async ({ page }) => {
  await open(page);
  await start(page, { mode: 'ai', humanSide: 0, levelId: 'novice' });
  await clickMove(page, 'b0', 'c2');
  await waitPlies(page, 2);
  await page.click('[data-cmd=undo]');
  expect(await plies(page)).toBe(0);
  await expect(page.locator('.piece')).toHaveCount(32);
  await page.click('[data-cmd=hint]');
  await expect(page.locator('.marks .hint')).toHaveCount(1, { timeout: 10000 });
  await expect(page.locator('#toast')).toContainText('建议');
  await expect(page.locator('#analysis-body')).not.toBeEmpty();
});

test('playing Black: the engine opens and the board is flipped', async ({ page }) => {
  await open(page);
  await start(page, { mode: 'ai', humanSide: 1, levelId: 'easy' });
  await waitPlies(page, 1);
  expect(await page.evaluate(() => window.__xq.board.flipped)).toBe(true);
  await expect(page.locator('#player-bottom')).toContainText('你（黑方）');
  // a black horse move from Black's perspective
  await clickMove(page, 'h9', 'g7');
  await waitPlies(page, 3);
  expect((await movetext(page)).split('\n')[0]).toMatch(/马8进7$/);
  await page.click('[data-cmd=flip]');
  expect(await page.evaluate(() => window.__xq.board.flipped)).toBe(false);
});

test('review mode steps through the game and returns', async ({ page }) => {
  await open(page);
  await start(page, { mode: 'pvp' });
  for (const [a, b] of [['h2', 'e2'], ['h9', 'g7'], ['h0', 'g2'], ['i9', 'h9']]) await clickMove(page, a, b);
  await page.locator('#moves .mv').first().click();
  await expect(page.locator('#review')).toBeVisible();
  await expect(page.locator('#review-label')).toHaveText('第 1 / 4 手');
  await page.click('[data-cmd=review-next]');
  await expect(page.locator('#review-label')).toHaveText('第 2 / 4 手');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#review-label')).toHaveText('开局');
  await expect(page.locator('.marks .last')).toHaveCount(0);
  await page.click('[data-cmd=review-exit]');
  await expect(page.locator('#controls')).toBeVisible();
  expect(await plies(page)).toBe(4);
});

test('a puzzle: solve it, see success, progress is remembered', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await page.click('[data-cmd=puzzles]');
  await page.locator('.puzzle-item').first().click();
  await expect(page.locator('.title')).toContainText('双车错');
  await clickMove(page, 'i4', 'i9'); // 车一进五
  await expect(page.getByRole('dialog', { name: '成功！' })).toBeVisible();
  await page.getByRole('button', { name: '下一题' }).click();
  await expect(page.locator('.title')).toContainText('马后炮');
  await page.reload();
  await page.waitForFunction(() => window.__xq);
  await page.click('[data-cmd=puzzles]');
  await expect(page.locator('.puzzle-item').first().locator('.done')).toHaveText('✓');
  expectNoProblems(problems);
});

test('a failed puzzle offers the solution, which the engine demonstrates', async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.__xq.startPuzzle('p3'));
  // two quiet moves instead of the mate
  await clickMove(page, 'e2', 'e1');
  await waitPlies(page, 2);
  await clickMove(page, 'e1', 'e2');
  await expect(page.getByRole('dialog', { name: '再试一次？' })).toBeVisible({ timeout: 10000 });
  await page.getByRole('button', { name: '看答案' }).click();
  await page.waitForFunction(() => window.__xq.app.game.result, null, { timeout: 20000 });
  expect(await page.evaluate(() => window.__xq.app.game.result.winner)).toBe(0);
  await expect(page.locator('#toast')).toContainText('答案演示完毕');
});

test('checkmating the engine ends the game with a dialog', async ({ page }) => {
  await open(page);
  await start(page, { mode: 'ai', humanSide: 0, levelId: 'medium', fen: '4k4/R8/9/9/9/8R/9/9/9/3K5 w - - 0 1' });
  await clickMove(page, 'i4', 'i9');
  await expect(page.getByRole('dialog', { name: '你赢了！' })).toBeVisible();
  await expect(page.locator('.title')).toContainText('红方胜（绝杀）');
  await page.getByRole('button', { name: '复盘' }).click();
  await expect(page.locator('#review')).toBeVisible();
});

test('the game survives a reload, and the new-game dialog works', async ({ page }) => {
  await open(page);
  await start(page, { mode: 'pvp' });
  await clickMove(page, 'h2', 'e2');
  await page.reload();
  await page.waitForFunction(() => window.__xq);
  expect(await movetext(page)).toBe('1. 炮二平五');
  await page.click('[data-cmd=new]');
  const dlg = page.getByRole('dialog', { name: '新局' });
  await dlg.getByText('电脑', { exact: true }).click();
  await dlg.getByText('黑方', { exact: true }).click();
  await dlg.getByText('入门', { exact: true }).click();
  await expect(page.locator('#level-note')).toContainText('两步');
  await dlg.getByRole('button', { name: '开始' }).click();
  await waitPlies(page, 1);
  await expect(page.locator('#player-top')).toContainText('电脑 · 入门');
});

test('perpetual chase is ruled a loss in the game', async ({ page }) => {
  await open(page);
  await start(page, { mode: 'pvp', fen: '4k4/9/n8/9/9/9/2R6/9/9/3K5 w - - 0 1' });
  const cycle = ['车七平九', '马1进3', '车九平七', '马3退1'];
  for (const t of [...cycle, ...cycle]) {
    await page.locator('#move-text').fill(t);
    await page.locator('#move-text').press('Enter');
  }
  await expect(page.getByRole('dialog', { name: '黑方胜（红方长捉判负）' })).toBeVisible();
  await page.getByRole('button', { name: '复盘' }).click();
  await page.click('[data-cmd=menu]');
  await page.getByRole('menuitem', { name: '规则与帮助' }).click();
  await expect(page.getByRole('dialog', { name: '规则与帮助' })).toContainText('长捉');
});

test('whole-game analysis marks a blunder, suggests the better move, and the graph navigates', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await page.evaluate(() => window.__xq.startGame({ mode: 'pvp', fen: '3ak4/4a4/9/p8/9/4n4/P1R6/9/9/4K4 w - - 0 1' }));
  // Red pushes a pawn and leaves the rook to the horse; Black takes it.
  for (const t of ['兵九进一', '马5进3']) {
    await page.locator('#move-text').fill(t);
    await page.locator('#move-text').press('Enter');
  }
  expect(await plies(page)).toBe(2);
  await page.click('[data-cmd=menu]');
  await page.getByRole('menuitem', { name: '全盘分析' }).click();
  await expect(page.locator('#report .progress')).toBeVisible();
  await expect(page.locator('#report .sum')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#moves .mv[data-grade=blunder]')).toHaveCount(1);
  await expect(page.locator('#moves .mv').first()).toHaveAttribute('data-grade', 'blunder');
  await expect(page.locator('#report .sum')).toContainText('漏着 1');
  // Look at the first move: the verdict names a better move.
  await page.locator('#moves .mv').first().click();
  await expect(page.locator('#report .verdict')).toContainText('漏着');
  await expect(page.locator('#report .verdict')).toContainText('更好的是');
  // Clicking the left edge of the graph goes back to the start position.
  const g = await page.locator('#graph').boundingBox();
  await page.mouse.click(g.x + 2, g.y + g.height / 2);
  await expect(page.locator('#review-label')).toHaveText('开局');
  // The analysis survives a reload, and is dropped once the game changes.
  await page.reload();
  await page.waitForFunction(() => window.__xq);
  await expect(page.locator('#moves .mv[data-grade=blunder]')).toHaveCount(1);
  await page.click('[data-cmd=undo]');
  await expect(page.locator('#report')).toBeHidden();
  await expect(page.locator('#moves .mv[data-grade]')).toHaveCount(0);
  expectNoProblems(problems);
});

test('import a pasted record, then analyse it', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await start(page, { mode: 'ai', humanSide: 0, levelId: 'novice' });
  await page.click('[data-cmd=menu]');
  await page.getByRole('menuitem', { name: '导入棋谱…' }).click();
  await page.locator('#record-in').fill('1. 炮二平五 马8进7\n2. 马二进三 车9平8\n3. 车一平二');
  await page.getByRole('button', { name: '导入' }).click();
  expect(await movetext(page)).toBe('1. 炮二平五 马8进7\n2. 马二进三 车9平8\n3. 车一平二');
  await expect(page.locator('#toast')).toContainText('已导入 5 手');
  // Imported games are two-player: the computer does not jump in.
  expect(await page.evaluate(() => window.__xq.app.mode)).toBe('pvp');
  // A record with a bad move offers to keep what was read.
  await page.click('[data-cmd=menu]');
  await page.getByRole('menuitem', { name: '导入棋谱…' }).click();
  await page.locator('#record-in').fill('炮二平五 马8进7 车一进九');
  await page.getByRole('button', { name: '导入' }).click();
  await expect(page.locator('.modal')).toContainText('第 3 手“车一进九”不是合法着法');
  await page.locator('.modal').getByRole('button', { name: '导入' }).click();
  expect(await plies(page)).toBe(2);
  await page.click('[data-cmd=menu]');
  await page.getByRole('menuitem', { name: '全盘分析' }).click();
  await expect(page.locator('#report .sum')).toBeVisible({ timeout: 15000 });
  expectNoProblems(problems);
});

test('timed game: clocks run, the increment is added, and a flag fall ends the game', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  // Choose the time control in the new-game dialog.
  await page.click('[data-cmd=new]');
  await page.locator('.modal [name=mode][value=pvp]').check();
  await page.locator('.modal [name=time][value="3+2"]').check();
  await page.getByRole('button', { name: '开始' }).click();
  const red = page.locator('.player .clock[data-side="0"]');
  const black = page.locator('.player .clock[data-side="1"]');
  await expect(red).toBeVisible();
  await expect(black).toHaveText('3:00');
  await expect(red).toHaveClass(/running/);
  await page.locator('#move-text').fill('炮二平五');
  await page.locator('#move-text').press('Enter');
  await expect(black).toHaveClass(/running/);
  await expect(red).not.toHaveClass(/running/);
  await expect(red).toHaveText('3:02'); // three minutes, minus a moment, plus 2 s
  // Black is nearly out of time.
  await page.evaluate(() => { const c = window.__xq.app.clock; c.remaining[1] = 600; c.since = performance.now(); });
  await expect(page.locator('.modal')).toContainText('红方胜（黑方超时）', { timeout: 5000 });
  await expect(black).toHaveText('0:00.0');
  // The result and the stopped clocks survive a reload.
  await page.reload();
  await page.waitForFunction(() => window.__xq);
  expect(await page.evaluate(() => window.__xq.app.game.result.reason)).toBe('超时');
  expectNoProblems(problems);
});

test('finished games are kept in the history and open for review', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await start(page, { mode: 'pvp' });
  for (const t of ['炮二平五', '马8进7']) {
    await page.locator('#move-text').fill(t);
    await page.locator('#move-text').press('Enter');
  }
  await page.click('[data-cmd=resign]');
  await page.locator('.modal').getByRole('button', { name: '认输' }).click();
  await page.getByRole('button', { name: '再来一局' }).click();
  expect(await plies(page)).toBe(0);
  await page.click('[data-cmd=menu]');
  await page.getByRole('menuitem', { name: '历史对局' }).click();
  const items = page.locator('.history-item');
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText('黑方胜（红方认输）');
  await expect(items.first()).toContainText('2 手');
  await items.first().click();
  await expect(page.locator('#review-label')).toHaveText('开局');
  expect(await movetext(page)).toBe('1. 炮二平五 马8进7');
  // The list survives a reload; deleting removes the entry.
  await page.reload();
  await page.waitForFunction(() => window.__xq);
  await page.click('[data-cmd=menu]');
  await page.getByRole('menuitem', { name: '历史对局' }).click();
  await expect(page.locator('.history-item')).toHaveCount(1);
  await page.locator('.history-del').first().click();
  await expect(page.locator('.history-item')).toHaveCount(0);
  await expect(page.locator('.modal')).toContainText('还没有下完的对局');
  expectNoProblems(problems);
});

test('set up a position, get told what is wrong, then play from it', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await start(page, { mode: 'pvp' });
  await page.click('[data-cmd=menu]');
  await page.getByRole('menuitem', { name: '摆棋…' }).click();
  await expect(page.locator('#editor')).toBeVisible();
  await expect(page.locator('#controls')).toBeHidden();
  await expect(page.locator('#editor-msg')).toContainText('局面合法');
  // Clearing keeps only the kings, which now face each other on an open file.
  await page.click('[data-cmd=edit-clear]');
  await expect(page.locator('.piece')).toHaveCount(2);
  await expect(page.locator('#editor-msg')).toHaveClass(/bad/);
  // Drag the black king aside, then put a red rook down with the palette.
  // (The editor sits under the board, so bring the board back into view first.)
  await page.evaluate(() => scrollTo(0, 0));
  const a = await point(page, ...iccs('e9'));
  const b = await point(page, ...iccs('d9'));
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.up();
  await page.locator('.pal.red').nth(4).click(); // 车
  await page.evaluate(() => scrollTo(0, 0));
  const r = await point(page, ...iccs('a4'));
  await page.mouse.click(r.x, r.y);
  await expect(page.locator('.piece')).toHaveCount(3);
  await expect(page.locator('#editor-msg')).toContainText('局面合法，红方先走');
  // Tapping the same piece again takes it off.
  await page.mouse.click(r.x, r.y);
  await expect(page.locator('.piece')).toHaveCount(2);
  await page.mouse.click(r.x, r.y);
  await page.locator('[data-cmd=edit-side][data-side="1"]').click();
  await expect(page.locator('#editor-msg')).toContainText('黑方先走');
  await page.click('[data-cmd=edit-done]');
  await expect(page.locator('.modal h2')).toHaveText('用这个局面开始');
  await page.locator('.modal [name=mode][value=pvp]').check();
  await page.getByRole('button', { name: '开始' }).click();
  await expect(page.locator('#editor')).toBeHidden();
  const fen = await page.evaluate(() => window.__xq.app.game.startFen);
  expect(fen).toBe('3k5/9/9/9/9/R8/9/9/9/4K4 b - - 0 1');
  expectNoProblems(problems);
});

test('draw offers: too early is refused, later the other player can accept', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await start(page, { mode: 'ai', humanSide: 0, levelId: 'novice' });
  await page.click('[data-cmd=draw]');
  await expect(page.locator('#toast')).toContainText('前 15 回合不能求和');
  await start(page, { mode: 'pvp' });
  // Play 15 moves each without ending the game (seeded random legal moves).
  await page.evaluate(() => {
    const { app, board } = window.__xq;
    let seed = 3;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    while (app.game.records.length < 30) {
      const ms = app.game.legalMoves();
      const quiet = ms.filter(m => !app.game.pos.squares[m >> 8]);
      app.game.play((quiet.length ? quiet : ms)[Math.floor(rnd() * (quiet.length || ms.length))]);
      if (app.game.result) throw new Error('game ended early');
    }
    board.setPosition(app.game.pos, { animate: false });
  });
  await page.click('[data-cmd=draw]');
  await expect(page.locator('.modal h2')).toHaveText('红方提议和棋');
  await page.getByRole('button', { name: '同意', exact: true }).click();
  await expect(page.locator('.modal')).toContainText('和棋（双方议和）');
  await page.getByRole('button', { name: '再来一局' }).click();
  await page.click('[data-cmd=menu]');
  await page.getByRole('menuitem', { name: '历史对局' }).click();
  await expect(page.locator('.history-item').first()).toContainText('双方议和');
  expectNoProblems(problems);
});

test('a share link opens the game for review, even mid-game after asking', async ({ page, context }) => {
  const problems = trackErrors(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page);
  await start(page, { mode: 'pvp' });
  for (const t of ['炮二平五', '马8进7', '马二进三']) {
    await page.locator('#move-text').fill(t);
    await page.locator('#move-text').press('Enter');
  }
  await page.click('[data-cmd=resign]');
  await page.locator('.modal').getByRole('button', { name: '认输' }).click();
  await page.getByRole('button', { name: '再来一局' }).click();
  // Bring the finished game back from the history and copy its link.
  await page.click('[data-cmd=menu]');
  await page.getByRole('menuitem', { name: '历史对局' }).click();
  await page.locator('.history-item').first().click();
  await page.click('[data-cmd=menu]');
  await page.getByRole('menuitem', { name: '复制分享链接' }).click();
  await expect(page.locator('#toast')).toContainText('已复制链接');
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toMatch(/#m=h2e2h9g7h0g2&r=resign-1$/);

  // Someone else opens it: a fresh browser state goes straight to the review.
  await page.evaluate(() => localStorage.clear());
  await page.goto(url);
  await page.waitForFunction(() => window.__xq);
  await expect(page.locator('#review-label')).toHaveText('开局');
  expect(await movetext(page)).toBe('1. 炮二平五 马8进7\n2. 马二进三');
  expect(await page.evaluate(() => window.__xq.app.game.result?.text)).toBe('红方胜（黑方认输）');
  expect(new URL(page.url()).hash).toBe(''); // the fragment is cleared once read

  // Mid-game, a link asks before replacing the unfinished game.
  await page.click('[data-cmd=review-exit]');
  await start(page, { mode: 'pvp' });
  await page.locator('#move-text').fill('兵七进一');
  await page.locator('#move-text').press('Enter');
  await page.evaluate(() => { location.hash = 'm=h2e2'; });
  await expect(page.locator('.modal')).toContainText('替换你现在没下完的这盘');
  await page.getByRole('button', { name: '不打开' }).click();
  expect(await movetext(page)).toBe('1. 兵七进一');
  await page.evaluate(() => { location.hash = 'm=h2e2h9g7h2h9'; });
  await page.locator('.modal').getByRole('button', { name: '打开', exact: true }).click();
  await expect(page.locator('#toast')).toContainText('只打开了前 2 手');
  expect(await movetext(page)).toBe('1. 炮二平五 马8进7');
  expectNoProblems(problems);
});

test('practising a blunder: try moves in its place and get them judged', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await page.evaluate(() => window.__xq.startGame({ mode: 'pvp', fen: '3ak4/4a4/9/p8/9/4n4/P1R6/9/9/4K4 w - - 0 1' }));
  for (const t of ['兵九进一', '马5进3']) {
    await page.locator('#move-text').fill(t);
    await page.locator('#move-text').press('Enter');
  }
  await page.click('[data-cmd=menu]');
  await page.getByRole('menuitem', { name: '全盘分析' }).click();
  await expect(page.locator('#report .sum')).toBeVisible({ timeout: 15000 });
  await page.locator('#report').getByRole('button', { name: '练习失误' }).click();
  // The position before the blunder, with the question.
  await expect(page.locator('#review-label')).toHaveText('开局');
  const trial = page.locator('#report .trial');
  await expect(trial).toContainText('红方走了 兵九进一');
  // The move that was played doesn't count.
  await clickMove(page, 'a3', 'a4');
  await expect(trial).toContainText('就是棋局里走的那一步');
  await trial.getByRole('button', { name: '再试' }).click();
  // Another move that still leaves the rook hanging is judged by the engine.
  await clickMove(page, 'e0', 'e1');
  await expect(trial).toContainText('也不好', { timeout: 10000 });
  await expect(trial).toHaveClass(/bad/);
  expect(await plies(page)).toBe(2); // trying moves never changes the game itself
  await trial.getByRole('button', { name: '再试' }).click();
  // The engine's own choice is recognised straight away.
  const best = await page.evaluate(() => window.__xq.app.analysis.moves[0].best);
  await clickMove(page, best.slice(0, 2), best.slice(2));
  await expect(trial).toContainText('找到了');
  await expect(trial).toHaveClass(/ok/);
  // Stepping on leaves the practice; the answer button shows the engine's move.
  await page.click('[data-cmd=review-next]');
  await expect(page.locator('#report .trial')).toHaveCount(0);
  await page.click('[data-cmd=review-prev]');
  await page.locator('#report .trial').getByRole('button', { name: '看答案' }).click();
  await expect(page.locator('#report .trial')).toContainText('引擎的选择');
  expect(await movetext(page)).toBe('1. 兵九进一 马5进3');
  expectNoProblems(problems);
});

test('after a run of losses the game-over dialog suggests an easier level; history shows the record', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  // Two earlier losses against 初级, and a win against 中级.
  await page.evaluate(() => {
    const fen = window.__xq.app.game.startFen;
    const entry = (i, levelId, winner) => ({ key: `${fen}|old${i}`, date: Date.now() - 1e6 * (i + 1), mode: 'ai', humanSide: 0, levelId, timeId: 'none', startFen: fen, moves: ['h2e2'], result: { winner, reason: '认输', text: winner ? '黑方胜（红方认输）' : '红方胜（黑方认输）' }, opening: '' });
    localStorage.setItem('yi.history.v1', JSON.stringify([entry(0, 'easy', 1), entry(1, 'easy', 1), entry(2, 'medium', 0)]));
  });
  await page.reload();
  await page.waitForFunction(() => window.__xq);
  await start(page, { mode: 'ai', humanSide: 0, levelId: 'easy' });
  await page.locator('#move-text').fill('炮二平五');
  await page.locator('#move-text').press('Enter');
  await waitPlies(page, 2); // games without moves aren't kept
  await page.click('[data-cmd=resign]');
  await page.locator('.modal').getByRole('button', { name: '认输' }).click();
  await expect(page.locator('.modal .advice')).toHaveText('最近 3 盘对初级 3 负，换入门练练也许更合适。');
  await page.getByRole('button', { name: '换入门再来' }).click();
  expect(await page.evaluate(() => window.__xq.app.levelId)).toBe('novice');
  expect(await plies(page)).toBe(0);
  await page.click('[data-cmd=menu]');
  await page.getByRole('menuitem', { name: '历史对局' }).click();
  const stats = page.locator('.modal .stats tr');
  await expect(stats).toHaveCount(2);
  await expect(stats.nth(0)).toContainText('初级');
  await expect(stats.nth(0)).toContainText('3 盘');
  await expect(stats.nth(0)).toContainText('负 3');
  await expect(stats.nth(1)).toContainText('中级');
  await expect(stats.nth(1)).toContainText('胜 1');
  expectNoProblems(problems);
});

test('beginner lessons: capture with the rook, get told what a knight cannot do, then return to the game', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await start(page, { mode: 'pvp' });
  await page.locator('#move-text').fill('炮二平五');
  await page.locator('#move-text').press('Enter');
  await page.click('[data-cmd=puzzles]');
  await page.locator('.modal [data-lesson=rook]').click();
  await expect(page.locator('#lesson')).toBeVisible();
  await expect(page.locator('#controls')).toBeHidden();
  await expect(page.locator('#lesson-text')).toContainText('第 1 课 · 车走直线');
  await expect(page.locator('#lesson-msg')).toHaveText('还剩 3 个，已走 0 步');
  // A rook can't move diagonally.
  await clickMove(page, 'a2', 'b3');
  await expect(page.locator('#toast')).toContainText('车不能这样走');
  await clickMove(page, 'a2', 'a6');
  await expect(page.locator('#lesson-msg')).toHaveText('还剩 2 个，已走 1 步');
  await clickMove(page, 'a6', 'g6');
  await clickMove(page, 'g6', 'g1');
  await expect(page.locator('.modal')).toContainText('用了 3 步，正好是最少的步数');
  await page.getByRole('button', { name: '下一课：马' }).click();
  await expect(page.locator('#lesson-text')).toContainText('马走日字');
  // The king blocks the knight's leg to the right.
  await clickMove(page, 'c0', 'e1');
  await expect(page.locator('#toast')).toContainText('马不能这样走');
  await expect(page.locator('#lesson-msg')).toHaveText('还剩 3 个，已走 0 步');
  await page.click('[data-cmd=lesson-exit]');
  await expect(page.locator('#lesson')).toBeHidden();
  await expect(page.locator('#controls')).toBeVisible();
  expect(await movetext(page)).toBe('1. 炮二平五');
  // The finished lesson is ticked in the list, and remembered.
  await page.reload();
  await page.waitForFunction(() => window.__xq);
  await page.click('[data-cmd=puzzles]');
  await expect(page.locator('.modal [data-lesson=rook]')).toHaveClass(/done/);
  await expect(page.locator('.modal [data-lesson=knight]')).not.toHaveClass(/done/);
  expectNoProblems(problems);
});

test('the board can be played from the keyboard, and each step is read out', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await start(page, { mode: 'pvp' });
  const say = page.locator('#board [aria-live]');
  await page.locator('#board').focus();
  await page.keyboard.press('ArrowRight'); // the cursor starts on e0, the red king's point
  await expect(say).toHaveText('f0：红仕');
  for (const k of ['ArrowRight', 'ArrowRight', 'ArrowUp', 'ArrowUp']) await page.keyboard.press(k);
  await expect(say).toHaveText('h2：红炮');
  await page.keyboard.press('Enter');
  await expect(say).toHaveText('h2：红炮，已选中');
  await expect(page.locator('#board .marks .cursor')).toHaveCount(1);
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
  await expect(say).toHaveText('e2：空，可以走到这里');
  await page.keyboard.press(' ');
  expect(await movetext(page)).toBe('1. 炮二平五');
  // Arrow keys on the board move the cursor, not through the game record.
  expect(await page.evaluate(() => window.__xq.app.reviewIndex)).toBe(null);
  // A mouse click doesn't bring up the cursor.
  await page.locator('h1, .title').first().click();
  await clickMove(page, 'h7', 'g7');
  expect(await movetext(page)).toBe('1. 炮二平五 炮8平7');
  await expect(page.locator('#board .marks .cursor')).toHaveCount(0);
  expectNoProblems(problems);
});

test('file numbers sit under each file, follow a flip, and can be hidden', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await start(page, { mode: 'pvp' });
  // Text of a row read left to right on screen.
  const row = id => page.evaluate(i => [...document.querySelectorAll(`#${i} span`)]
    .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map(s => s.textContent).join(''), id);
  expect(await row('files-bottom')).toBe('九八七六五四三二一');
  expect(await row('files-top')).toBe('123456789');
  // Each number is centred on its file: 五 over the red king's file.
  const king = await point(page, 4, 9);
  const five = await page.locator('#files-bottom span', { hasText: '五' }).boundingBox();
  expect(Math.abs(five.x + five.width / 2 - king.x)).toBeLessThan(2);
  await page.click('[data-cmd=flip]');
  expect(await row('files-bottom')).toBe('987654321');
  expect(await row('files-top')).toBe('一二三四五六七八九');
  await page.click('[data-cmd=menu]');
  await page.getByRole('menuitem', { name: '棋盘路数' }).click();
  await expect(page.locator('#files-top')).toBeHidden();
  await page.reload();
  await page.waitForFunction(() => window.__xq);
  await expect(page.locator('#files-bottom')).toBeHidden();
  expectNoProblems(problems);
});

test('save the position as a picture', async ({ page }) => {
  const problems = trackErrors(page);
  await open(page);
  await start(page, { mode: 'pvp' });
  await page.locator('#move-text').fill('炮二平五');
  await page.locator('#move-text').press('Enter');
  await page.click('[data-cmd=menu]');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: '保存局面图片' }).click()
  ]);
  expect(download.suggestedFilename()).toMatch(/^xiangqi-\d{8}-\d{4}\.png$/);
  const buf = fs.readFileSync(await download.path());
  expect(buf.subarray(1, 4).toString()).toBe('PNG');
  expect([buf.readUInt32BE(16), buf.readUInt32BE(20)]).toEqual([684, 878]);
  // Look inside: a piece on e0 (the red king), wood on an empty point, the cannon now on e2.
  const px = await page.evaluate(async b64 => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const at = (x, y) => [...g.getImageData(54 + x * 72 + 22, 32.4 + 54 + y * 72, 1, 1).data.slice(0, 3)];
    return { king: at(4, 9), empty: at(4, 8), cannon: at(4, 7), oldCannon: at(7, 7) };
  }, buf.toString('base64'));
  const isPiece = ([r, g, b]) => r > 235 && g > 220 && b > 180;
  expect(isPiece(px.king)).toBe(true);
  expect(isPiece(px.cannon)).toBe(true);
  expect(isPiece(px.empty)).toBe(false);
  expect(isPiece(px.oldCannon)).toBe(false);
  await expect(page.locator('#toast')).toContainText('已保存局面图片');
  expectNoProblems(problems);
});
