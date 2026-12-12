import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Position, START_FEN, RED, BLACK } from '../../js/engine/board.js';
import { fromChinese } from '../../js/engine/notation.js';
import { Searcher, MATE } from '../../js/engine/search.js';
import { PUZZLES } from '../../js/engine/puzzles.js';
import { analyzeGame, squash, judgeMove, accuracy, CAP } from '../../js/engine/analysis.js';

const searchWith = (timeMs = 250) => {
  const s = new Searcher({ ttBits: 18 });
  return pos => s.search(pos, { timeMs });
};

function movesFrom(fen, ...texts) {
  const p = new Position(fen);
  return texts.map(t => {
    const mv = fromChinese(p, t);
    assert.ok(mv !== null && p.makeMove(mv), `legal: ${t}`);
    return mv;
  });
}

test('mate scores squash onto a finite scale, faster mates higher', () => {
  assert.equal(squash(150), 150);
  assert.equal(squash(-150), -150);
  assert.ok(squash(MATE - 3) > squash(MATE - 7));
  assert.ok(squash(MATE - 7) > CAP - 200);
  assert.ok(squash(-(MATE - 3)) < squash(-(MATE - 7)));
  assert.ok(squash(5000) <= CAP - 200, 'big but non-mate scores stay below every mate');
});

test('moves are graded by how much they give away', () => {
  assert.equal(judgeMove(50, 40, RED).grade, null);
  assert.equal(judgeMove(50, -30, RED).grade.id, 'inaccuracy');
  assert.equal(judgeMove(50, -150, RED).grade.id, 'mistake');
  assert.equal(judgeMove(50, -400, RED).grade.id, 'blunder');
  // Black's point of view is the mirror image.
  assert.equal(judgeMove(-50, 400, BLACK).grade.id, 'blunder');
  assert.equal(judgeMove(-50, -60, BLACK).grade, null);
  // Throwing away a forced mate is a blunder even if still winning on material.
  assert.equal(judgeMove(squash(MATE - 3), 950, RED).grade.id, 'blunder');
  // Nothing left to lose: a lost position getting a bit more lost is not flagged.
  assert.equal(judgeMove(-1200, -1500, RED).grade, null);
  assert.equal(accuracy([]), 100);
  assert.equal(accuracy([0, 0, 0]), 100);
  assert.ok(accuracy([0, 400]) < accuracy([0, 100]));
});

test('analysis flags a hung rook and agrees with the engine\'s own moves', () => {
  // The red rook is attacked by the black horse; pushing a pawn instead leaves it hanging.
  const fen = '3ak4/4a4/9/p8/9/4n4/P1R6/9/9/4K4 w - - 0 1';
  const moves = movesFrom(fen, '兵九进一', '马5进3');
  const a = analyzeGame(fen, moves, searchWith());
  assert.equal(a.evals.length, 3);
  assert.equal(a.moves[0].grade?.id, 'blunder', `loss ${a.moves[0].loss}`);
  assert.ok(a.moves[0].best, 'suggests a better move');
  assert.notEqual(a.moves[0].best, moves[0]);
  assert.equal(a.moves[1].grade, null, 'taking the rook is fine');
  assert.equal(a.summary[0].blunder, 1);
  assert.equal(a.summary[1].blunder, 0);
  assert.ok(a.summary[0].accuracy < a.summary[1].accuracy);
});

test('a checkmate ends the evaluations at the winning side\'s maximum', () => {
  const fen = PUZZLES.find(pz => pz.moves === 1).fen;
  const p = new Position(fen);
  const mate = p.legalMoves().find(mv => { p.makeMove(mv); const m = p.legalMoves().length === 0; p.undoMove(); return m; });
  assert.ok(mate !== undefined);
  const a = analyzeGame(fen, [mate], searchWith());
  assert.equal(a.evals[1], CAP);
  assert.equal(a.moves[0].grade, null);
});

test('analysis of an opening runs through every position', () => {
  const moves = movesFrom(START_FEN, '炮二平五', '马8进7', '马二进三', '车9平8');
  const seen = [];
  const a = analyzeGame(START_FEN, moves, searchWith(120), { onPly: i => seen.push(i) });
  assert.deepEqual(seen, [0, 1, 2, 3, 4]);
  assert.ok(a.evals.every(v => Math.abs(v) < 300), `opening stays balanced: ${a.evals}`);
  assert.ok(a.moves.every(m => m.grade?.id !== 'blunder'));
});
