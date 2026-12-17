import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, parseMovetext } from '../../js/engine/game.js';
import { shareHash, parseShareHash } from '../../js/engine/share.js';
import { RED, BLACK } from '../../js/engine/board.js';

const play = (text, fen) => parseMovetext((fen ? `[FEN "${fen}"]\n` : '') + text).game;

test('share link round-trips a game from the start position', () => {
  const g = play('炮二平五 马8进7 马二进三 车9平8 车一平二 马2进3');
  const h = shareHash(g);
  assert.equal(h, '#m=h2e2h9g7h0g2i9h9i0h0b9c7');
  const back = parseShareHash(h);
  assert.equal(back.error, undefined);
  assert.deepEqual(back.game.records.map(r => r.notation), g.records.map(r => r.notation));
  assert.equal(back.game.result, null);
});

test('share link keeps a custom start position and checkmates', () => {
  const fen = '4k4/R8/9/9/9/8R/9/9/9/3K5 w'; // 双车错, mate in one
  const g = new Game('3k5/9/9/9/9/9/9/9/R8/4K4 w');
  const h0 = shareHash(g);
  assert.match(h0, /^#f=3k5\/9\/9\/9\/9\/9\/9\/9\/R8\/4K4_w/);
  assert.ok(!h0.includes(' '));
  assert.equal(parseShareHash(h0).game.startFen, g.startFen);
  const m = new Game(fen);
  m.play(m.legalMoves().find(mv => { const t = new Game(fen); t.play(mv); return t.result; }));
  assert.ok(m.result, 'mate ends the game');
  const back = parseShareHash(shareHash(m)).game;
  assert.equal(back.startFen, m.startFen);
  assert.equal(back.result.text, m.result.text);
});

test('share link carries resignations, timeouts and agreed draws', () => {
  for (const [end, expect] of [
    [g => g.resign(RED), '黑方胜（红方认输）'],
    [g => g.resign(BLACK), '红方胜（黑方认输）'],
    [g => g.timeout(g.side), '黑方胜（红方超时）'],
    [g => g.agreeDraw(), '和棋（双方议和）']
  ]) {
    const g = play('炮二平五 马8进7');
    end(g);
    assert.equal(g.result.text, expect);
    assert.equal(parseShareHash(shareHash(g)).game.result.text, expect);
  }
});

test('an empty game gives no fragment, and other fragments are not games', () => {
  assert.equal(shareHash(new Game()), '');
  assert.equal(parseShareHash(''), null);
  assert.equal(parseShareHash('#top'), null);
  assert.equal(parseShareHash('#x=1'), null);
});

test('bad links say what is wrong and keep the moves read so far', () => {
  let r = parseShareHash('#m=h2e2h9g7h2h9');
  assert.match(r.error, /第 3 手“h2h9”不是合法着法/);
  assert.equal(r.game.records.length, 2);
  r = parseShareHash('#m=h2e2h9g');
  assert.match(r.error, /不完整/);
  r = parseShareHash('#f=bogus');
  assert.match(r.error, /局面有误/);
  assert.equal(r.game.records.length, 0);
  r = parseShareHash('#m=h2e2&r=resign-7');
  assert.equal(r.error, undefined);
  assert.equal(r.game.result, null, 'an unknown result code is ignored');
});
