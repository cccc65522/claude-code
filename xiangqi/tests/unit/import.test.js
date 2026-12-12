import { test } from 'node:test';
import assert from 'node:assert/strict';
import { START_FEN } from '../../js/engine/board.js';
import { Game, parseMovetext } from '../../js/engine/game.js';
import { toIccs } from '../../js/engine/notation.js';
import { PUZZLES } from '../../js/engine/puzzles.js';

function seeded(seed) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

// What 复制棋谱 produces: optional FEN header, movetext, optional result line.
function record(g) {
  const head = g.startFen === new Game().startFen ? '' : `[FEN "${g.startFen}"]\n`;
  return `${head}${g.movetext()}${g.result ? `\n${g.result.text}` : ''}`;
}

test('a copied record reads back to the same moves, from the start and from set positions', () => {
  const rnd = seeded(7);
  const starts = [START_FEN, ...PUZZLES.map(p => p.fen)];
  let checked = 0;
  for (let n = 0; n < 40; n++) {
    const g = new Game(starts[n % starts.length]);
    for (let i = 0; i < 80 && !g.result; i++) {
      const ms = g.legalMoves();
      g.play(ms[Math.floor(rnd() * ms.length)]);
    }
    const r = parseMovetext(record(g));
    assert.equal(r.error, undefined, record(g));
    assert.equal(r.game.startFen, g.startFen);
    assert.deepEqual(r.game.records.map(x => x.iccs), g.records.map(x => x.iccs));
    checked += g.records.length;
  }
  assert.ok(checked > 1000);
});

test('loose formats: numbers, full-width digits, traditional characters, no spaces, coordinates', () => {
  const want = ['h2e2', 'h9g7', 'h0g2', 'i9h9'];
  for (const text of [
    '1. 炮二平五 马8进7\n2. 马二进三 车9平8',
    '1.炮二平五 马８進７ 2、傌二进三 車９平８',
    '炮二平五马8进7马二进三车9平8',
    '炮二平五，马8进7；马二进三 {好棋} 车9平8 红方胜',
    'h2e2 h9g7 h0-g2 i9h9'
  ]) {
    const r = parseMovetext(text);
    assert.equal(r.error, undefined, text);
    assert.deepEqual(r.game.records.map(x => x.iccs), want, text);
  }
});

test('errors name the move that failed and keep the moves before it', () => {
  let r = parseMovetext('1. 炮二平五 马8进7 2. 车一进九');
  assert.match(r.error, /第 3 手“车一进九”/);
  assert.equal(r.game.records.length, 2);
  r = parseMovetext('');
  assert.match(r.error, /没有读到着法/);
  r = parseMovetext('[FEN "not a fen"] 1. 炮二平五');
  assert.match(r.error, /局面有误/);
  // Moves after a finished game are reported, not silently dropped.
  const pz = PUZZLES.find(p => p.moves === 1);
  const g = new Game(pz.fen);
  const mate = g.legalMoves().find(mv => { g.pos.makeMove(mv); const m = g.pos.legalMoves().length === 0; g.pos.undoMove(); return m; });
  g.play(mate);
  r = parseMovetext(`[FEN "${pz.fen}"] ${g.records[0].notation} 将5平4`);
  assert.match(r.error, /对局已经结束/);
  assert.ok(r.game.result);
  assert.equal(toIccs(r.game.records[0].mv), g.records[0].iccs);
});
