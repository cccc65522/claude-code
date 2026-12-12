import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RED, BLACK } from '../../js/engine/board.js';
import { Game } from '../../js/engine/game.js';
import { Clock, formatClock } from '../../js/engine/clock.js';

test('the clock charges the side to move and adds the increment after each move', () => {
  const c = new Clock({ base: 60000, inc: 2000 });
  c.start(RED, 0);
  assert.equal(c.left(RED, 5000), 55000);
  assert.equal(c.left(BLACK, 5000), 60000, 'the waiting side does not lose time');
  c.press(5000);                       // red moved after 5 s
  assert.equal(c.left(RED, 5000), 57000, '55 s + 2 s increment');
  assert.equal(c.side, BLACK);
  c.press(15000);                      // black took 10 s
  assert.equal(c.left(BLACK, 15000), 52000);
  assert.equal(c.left(RED, 20000), 52000, 'red running again');
});

test('stopping pauses the clock, and it resumes where it left off', () => {
  const c = new Clock({ base: 60000 });
  c.start(RED, 0);
  c.stop(10000);
  assert.equal(c.left(RED, 999999), 50000);
  c.start(RED, 1000000);
  assert.equal(c.left(RED, 1003000), 47000);
  const saved = c.toJSON(1003000);
  const back = new Clock(saved);
  assert.deepEqual(back.remaining, [47000, 60000]);
});

test('running out of time flags the side, with no increment after the flag', () => {
  const c = new Clock({ base: 3000, inc: 1000 });
  c.start(RED, 0);
  assert.equal(c.flagged(2999), null);
  assert.equal(c.flagged(3000), RED);
  assert.equal(c.left(RED, 5000), 0);
  c.press(5000);
  assert.equal(c.remaining[RED], 0, 'a flagged side gets no increment');
});

test('a timeout loses, unless the opponent cannot mate', () => {
  let g = new Game();
  g.timeout(RED);
  assert.equal(g.result.winner, BLACK);
  assert.equal(g.result.text, '黑方胜（红方超时）');
  // Black has only king and advisors: red's flag is a draw.
  g = new Game('3ak4/4a4/9/9/9/9/9/9/4R4/3K5 w - - 0 1');
  g.timeout(RED);
  assert.equal(g.result.winner, null);
  // The result survives saving.
  g = new Game();
  g.timeout(BLACK);
  assert.equal(Game.fromJSON(JSON.parse(JSON.stringify(g.toJSON()))).result.text, '红方胜（黑方超时）');
});

test('clock text', () => {
  assert.equal(formatClock(600000), '10:00');
  assert.equal(formatClock(59001), '1:00');
  assert.equal(formatClock(61000), '1:01');
  assert.equal(formatClock(10000), '0:10');
  assert.equal(formatClock(7340), '0:07.3');
  assert.equal(formatClock(0), '0:00.0');
});
