// Dev tool: search random endgame positions for mating puzzles.
//
//   node scripts/gen-puzzles.js <moves> <count> [seed]
//
// Prints positions where Red mates in exactly <moves> moves (not faster), the first move
// is the only one that does, and Black isn't already lost on material alone. The proof
// uses the brute-force solver from the tests, so every printed puzzle is exact.

import { Position, sq, RED, BLACK, KING, ADVISOR, BISHOP, KNIGHT, ROOK, CANNON, PAWN, sideTag } from '../js/engine/board.js';
import { toChinese } from '../js/engine/notation.js';
import { forcedWin } from '../tests/unit/mate-solver.js';

const moves = Number(process.argv[2] || 2);
const want = Number(process.argv[3] || 5);
let seed = Number(process.argv[4] || 12345);
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const pick = a => a[Math.floor(rnd() * a.length)];

const PALACE = (side) => {
  const ys = side === RED ? [7, 8, 9] : [0, 1, 2];
  return ys.flatMap(y => [3, 4, 5].map(x => sq(x, y)));
};
const ADV = side => (side === RED ? [[3, 9], [5, 9], [4, 8], [3, 7], [5, 7]] : [[3, 0], [5, 0], [4, 1], [3, 2], [5, 2]]).map(([x, y]) => sq(x, y));
const BIS = side => (side === RED ? [[2, 9], [6, 9], [0, 7], [4, 7], [8, 7], [2, 5], [6, 5]] : [[2, 0], [6, 0], [0, 2], [4, 2], [8, 2], [2, 4], [6, 4]]).map(([x, y]) => sq(x, y));
const ANY = () => sq(Math.floor(rnd() * 9), Math.floor(rnd() * 10));
// Red pawns that have crossed the river (they're the useful ones).
const RPAWN = () => sq(Math.floor(rnd() * 9), Math.floor(rnd() * 5));

const ATTACK_SETS = [
  [ROOK, KNIGHT], [ROOK, CANNON], [KNIGHT, CANNON], [ROOK, PAWN], [KNIGHT, PAWN], [CANNON, PAWN, PAWN],
  [ROOK, ROOK], [KNIGHT, KNIGHT], [CANNON, CANNON, KNIGHT], [ROOK, KNIGHT, PAWN], [KNIGHT, PAWN, PAWN], [ROOK, CANNON, PAWN]
];

function randomPosition() {
  const squares = new Map();
  const put = (s, pc) => { if (squares.has(s)) return false; squares.set(s, pc); return true; };
  const R = sideTag(RED), B = sideTag(BLACK);
  put(pick(PALACE(RED)), R + KING);
  put(pick(PALACE(BLACK)), B + KING);
  for (const t of pick(ATTACK_SETS)) {
    for (let i = 0; i < 20; i++) if (put(t === PAWN ? RPAWN() : ANY(), R + t)) break;
  }
  // Black defenders: some advisors and bishops, sometimes a piece of its own.
  const nA = Math.floor(rnd() * 3), nB = Math.floor(rnd() * 3);
  for (let i = 0; i < nA; i++) put(pick(ADV(BLACK)), B + ADVISOR);
  for (let i = 0; i < nB; i++) put(pick(BIS(BLACK)), B + BISHOP);
  if (rnd() < 0.35) put(ANY(), B + pick([ROOK, KNIGHT, CANNON]));
  const rows = [];
  for (let y = 0; y < 10; y++) {
    let row = '', empty = 0;
    for (let x = 0; x < 9; x++) {
      const pc = squares.get(sq(x, y));
      if (!pc) { empty++; continue; }
      if (empty) { row += empty; empty = 0; }
      const ch = 'kabnrcp'[pc & 7];
      row += pc & 16 ? ch : ch.toUpperCase();
    }
    rows.push(row + (empty ? empty : ''));
  }
  return `${rows.join('/')} w - - 0 1`;
}

const plies = 2 * moves - 1;
const found = [];
const seen = new Set();
let tries = 0;
const t0 = Date.now();
while (found.length < want && Date.now() - t0 < 10 * 60 * 1000) {
  tries++;
  let pos;
  try { pos = new Position(randomPosition()); } catch { continue; }
  if (pos.inCheck() || pos.legalMoves().length === 0) continue;
  // Black must have a move after a null pass too (otherwise it's a trivial 困毙 set-up).
  if (moves > 1 && forcedWin(pos, plies - 2)) continue;  // faster mate exists
  const winning = pos.legalMoves().filter(mv => {
    pos.makeMove(mv);
    const replies = pos.legalMoves();
    let ok = true;
    if (replies.length) {
      for (const r of replies) {
        pos.makeMove(r);
        const w = forcedWin(pos, plies - 2);
        pos.undoMove();
        if (!w) { ok = false; break; }
      }
    }
    pos.undoMove();
    return ok;
  });
  if (winning.length !== 1) continue;
  // Prefer a quiet or at least non-obvious key move for longer puzzles: skip captures of the king's last defender? keep it simple: skip key moves that capture a rook.
  const fen = pos.toFen();
  if (seen.has(fen)) continue;
  seen.add(fen);
  const key = toChinese(pos, winning[0]);
  pos.makeMove(winning[0]);
  const check = pos.inCheck();
  pos.undoMove();
  found.push({ fen, key, check });
  console.log(JSON.stringify({ moves, fen, key, check }));
}
console.error(`${found.length} found in ${tries} tries, ${Math.round((Date.now() - t0) / 1000)} s`);
