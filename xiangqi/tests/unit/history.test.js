import { test } from 'node:test';
import assert from 'node:assert/strict';
import { START_FEN } from '../../js/engine/board.js';
import { Game } from '../../js/engine/game.js';
import { toIccs } from '../../js/engine/notation.js';
import { addToHistory, updateHistory, removeFromHistory, sanitizeHistory, historyKey, HISTORY_MAX } from '../../js/engine/history.js';

const entry = (moves, extra = {}) => ({ key: historyKey(START_FEN, moves), startFen: START_FEN, moves, date: 0, ...extra });

test('newest first, one entry per game, capped', () => {
  let h = [];
  h = addToHistory(h, entry(['h2e2']));
  h = addToHistory(h, entry(['b2e2']));
  h = addToHistory(h, entry(['h2e2'], { opening: 'again' }));
  assert.deepEqual(h.map(e => e.moves[0]), ['h2e2', 'b2e2']);
  assert.equal(h[0].opening, 'again');
  for (let i = 0; i < HISTORY_MAX + 10; i++) h = addToHistory(h, entry(['h2e2', `x${i}`]));
  assert.equal(h.length, HISTORY_MAX);
  assert.equal(h[0].moves[1], `x${HISTORY_MAX + 9}`);
});

test('update, remove and defensive reading', () => {
  let h = [entry(['h2e2']), entry(['b2e2'])];
  h = updateHistory(h, h[1].key, { analysis: { ok: 1 } });
  assert.deepEqual(h[1].analysis, { ok: 1 });
  assert.equal(h[0].analysis, undefined);
  h = removeFromHistory(h, h[0].key);
  assert.equal(h.length, 1);
  assert.deepEqual(sanitizeHistory(null), []);
  assert.deepEqual(sanitizeHistory([null, { key: 1 }, ...h]), h);
});

test('a stored game replays with its result', () => {
  const g = new Game();
  for (const m of ['h2e2', 'h9g7']) g.play(g.legalMoves().find(x => toIccs(x) === m));
  g.resign(0);
  const e = entry(g.records.map(r => r.iccs), { result: g.result });
  const back = Game.fromJSON({ startFen: e.startFen, moves: e.moves, result: e.result });
  assert.deepEqual(back.records.map(r => r.iccs), ['h2e2', 'h9g7']);
  assert.equal(back.result.reason, '认输');
});
