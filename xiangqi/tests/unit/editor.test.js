import { test } from 'node:test';
import assert from 'node:assert/strict';
import { START_FEN, RED, BLACK, KING, ROOK, PAWN, ADVISOR, sq } from '../../js/engine/board.js';
import { squaresFromFen, emptySquares, placePiece, movePiece, setupFen, checkSetup, pieceCode, countOf } from '../../js/engine/editor.js';

const RK = pieceCode(RED, KING), BK = pieceCode(BLACK, KING), RR = pieceCode(RED, ROOK);

test('the start position round-trips through the editor', () => {
  const s = squaresFromFen(START_FEN);
  assert.equal(setupFen(s, RED), START_FEN);
  assert.equal(checkSetup(s, RED).error, undefined);
  assert.match(setupFen(s, BLACK), / b /);
});

test('placing, replacing, removing and moving pieces', () => {
  let s = emptySquares();
  s = placePiece(s, sq(4, 9), RK);
  s = placePiece(s, sq(4, 0), BK);
  s = placePiece(s, sq(0, 5), RR);
  assert.equal(countOf(s, RR), 1);
  s = placePiece(s, sq(0, 5), 0);
  assert.equal(countOf(s, RR), 0);
  // Only two rooks per side.
  s = placePiece(s, sq(0, 5), RR);
  s = placePiece(s, sq(1, 5), RR);
  assert.equal(placePiece(s, sq(2, 5), RR), null);
  // A second king moves the first one instead.
  s = placePiece(s, sq(3, 9), RK);
  assert.equal(countOf(s, RK), 1);
  assert.equal(s[sq(3, 9)], RK);
  s = movePiece(s, sq(0, 5), sq(0, 4));
  assert.equal(s[sq(0, 4)], RR);
  assert.equal(s[sq(0, 5)], 0);
  // Off the board is refused.
  assert.equal(placePiece(s, 0, RR), null);
});

test('setups are checked against the rules', () => {
  let s = emptySquares();
  assert.match(checkSetup(s, RED).error, /将帅/);
  s = placePiece(s, sq(4, 9), RK);
  s = placePiece(s, sq(3, 0), BK);
  assert.equal(checkSetup(s, RED).error, undefined, 'kings on different files');
  // A red pawn can't stand on its own back ranks; an advisor must be on a palace diagonal point.
  assert.match(checkSetup(placePiece(s, sq(4, 8), pieceCode(RED, PAWN)), RED).error, /兵卒/);
  assert.match(checkSetup(placePiece(s, sq(4, 8), pieceCode(RED, ADVISOR)) && placePiece(s, sq(3, 8), pieceCode(RED, ADVISOR)), RED).error, /士/);
  // A red rook giving check is fine with Black to move, not with Red to move.
  // (Red king off file 4 so the black king can step aside.)
  const chk = placePiece(placePiece(s, sq(5, 9), RK), sq(3, 5), RR);
  assert.equal(checkSetup(chk, BLACK).error, undefined);
  assert.match(checkSetup(chk, RED).error, /被将军/);
  // Checkmate already on the board: rook on the back rank, another covering rank 1,
  // and the flying-general rule closes file 4.
  let mate = placePiece(s, sq(0, 0), RR);
  mate = placePiece(mate, sq(0, 1), RR);
  assert.match(checkSetup(mate, BLACK).error, /被将死/);
});
