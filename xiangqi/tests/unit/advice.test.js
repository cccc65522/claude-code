import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelRecord, levelAdvice, addToHistory } from '../../js/engine/history.js';

const IDS = ['novice', 'easy', 'medium', 'hard', 'master'];
let n = 0;
// Newest first, like the stored list. `outcome`: 'w' | 'd' | 'l' for the human (red).
function games(levelId, outcomes, extra = {}) {
  return [...outcomes].map(o => ({
    key: `g${n++}`, mode: 'ai', humanSide: 0, levelId,
    result: { winner: o === 'd' ? null : o === 'w' ? 0 : 1, text: '' }, ...extra
  }));
}

test('level record counts wins, draws and losses per level, games vs the computer only', () => {
  const list = [
    ...games('medium', 'wwdl'),
    ...games('hard', 'l'),
    ...games('medium', 'w', { mode: 'pvp' }),
    { key: 'x', mode: 'ai', humanSide: 0, levelId: 'easy', result: null },
    // Playing black: black winning is the human winning.
    { key: 'b', mode: 'ai', humanSide: 1, levelId: 'easy', result: { winner: 1 } }
  ];
  assert.deepEqual(levelRecord(list), {
    medium: { games: 4, win: 2, draw: 1, loss: 1 },
    hard: { games: 1, win: 0, draw: 0, loss: 1 },
    easy: { games: 1, win: 1, draw: 0, loss: 0 }
  });
  assert.deepEqual(levelRecord([]), {});
});

test('advice needs a few games and a clear trend', () => {
  assert.equal(levelAdvice(games('medium', 'ww'), IDS, 'medium'), null, 'two games are not enough');
  assert.deepEqual(levelAdvice(games('medium', 'www'), IDS, 'medium'), { dir: 'up', to: 'hard', games: 3, score: 3, win: 3, draw: 0, loss: 0 });
  assert.deepEqual(levelAdvice(games('medium', 'wwwwl'), IDS, 'medium'), { dir: 'up', to: 'hard', games: 5, score: 4, win: 4, draw: 0, loss: 1 });
  assert.equal(levelAdvice(games('medium', 'wwwll'), IDS, 'medium'), null);
  assert.deepEqual(levelAdvice(games('medium', 'lll'), IDS, 'medium'), { dir: 'down', to: 'easy', games: 3, score: 0, win: 0, draw: 0, loss: 3 });
  assert.deepEqual(levelAdvice(games('medium', 'lldll'), IDS, 'medium'), { dir: 'down', to: 'easy', games: 5, score: 0.5, win: 0, draw: 1, loss: 4 });
});

test('advice looks only at the latest games at the current level', () => {
  // Five old losses, then three straight wins: the recent five are 3 wins + 2 losses.
  let list = games('medium', 'lllll');
  for (const e of games('medium', 'www')) list = addToHistory(list, e);
  assert.equal(levelAdvice(list, IDS, 'medium'), null);
  for (const e of games('medium', 'ww')) list = addToHistory(list, e);
  assert.equal(levelAdvice(list, IDS, 'medium').dir, 'up');
  // Games at other levels and two-player games don't count.
  const mixed = [...games('hard', 'lll'), ...games('medium', 'ww'), ...games('medium', 'w', { mode: 'pvp' })];
  assert.equal(levelAdvice(mixed, IDS, 'medium'), null);
  assert.equal(levelAdvice(mixed, IDS, 'hard').to, 'medium');
});

test('no advice past either end of the ladder', () => {
  assert.equal(levelAdvice(games('master', 'wwwww'), IDS, 'master'), null);
  assert.equal(levelAdvice(games('novice', 'lllll'), IDS, 'novice'), null);
  assert.equal(levelAdvice(games('novice', 'www'), IDS, 'novice').to, 'easy');
  assert.equal(levelAdvice(games('x', 'www'), IDS, 'x'), null);
});
