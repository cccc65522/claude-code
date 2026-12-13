// Position setup (摆棋): a plain 256-square array the editor changes freely, checked
// against the rules only when asked.

import { Position, START_FEN, RED, BLACK, KING, ADVISOR, BISHOP, KNIGHT, ROOK, CANNON, PAWN, sideTag, sideOf, typeOf, IN_BOARD } from './board.js';

// Pieces offered in the palette, per side, and how many of each a side may have.
export const PALETTE_TYPES = [KING, ADVISOR, BISHOP, KNIGHT, ROOK, CANNON, PAWN];
export const MAX_COUNT = [1, 2, 2, 2, 2, 2, 5];

export const pieceCode = (side, type) => sideTag(side) + type;

export function squaresFromFen(fen = START_FEN) {
  return Array.from(new Position(fen).squares);
}

export function emptySquares() {
  return new Array(256).fill(0);
}

// How many of `pc` are on the board.
export function countOf(squares, pc) {
  let n = 0;
  for (let s = 0; s < 256; s++) if (squares[s] === pc) n++;
  return n;
}

// Put `pc` on `s` (0 clears it). Returns a new array, or null when the side already has
// the maximum number of that piece. A king is moved rather than refused.
export function placePiece(squares, s, pc) {
  if (!IN_BOARD[s]) return null;
  const out = squares.slice();
  if (pc && out[s] !== pc && countOf(out, pc) >= MAX_COUNT[typeOf(pc)]) {
    if (typeOf(pc) !== KING) return null;
    for (let i = 0; i < 256; i++) if (out[i] === pc) out[i] = 0;
  }
  out[s] = pc;
  return out;
}

export function movePiece(squares, from, to) {
  if (!IN_BOARD[to] || !squares[from]) return null;
  const out = squares.slice();
  out[to] = out[from];
  out[from] = 0;
  return out;
}

// FEN for the setup, without checking it.
export function setupFen(squares, side) {
  const p = new Position(START_FEN);
  p.clear();
  for (let s = 0; s < 256; s++) if (squares[s]) p.addPiece(s, squares[s]);
  if (side === BLACK) p.changeSide();
  return p.toFen();
}

// { fen } when the position can be played from, otherwise { fen, error }.
export function checkSetup(squares, side) {
  const fen = setupFen(squares, side);
  let pos;
  try {
    pos = new Position(fen);
  } catch (e) {
    return { fen, error: e.message };
  }
  if (pos.legalMoves().length === 0) {
    return { fen, error: `${side === RED ? '红方' : '黑方'}已经${pos.inCheck() ? '被将死' : '无子可动'}，这个局面没法下` };
  }
  return { fen };
}

export { RED, BLACK, sideOf, typeOf };
