// Whole-game analysis: search every position of a finished (or unfinished) game and
// judge each move by how much it gave away compared with the engine's best move.
//
//   evals[i]  = score of the position before ply i, from red's point of view
//               (evals[n] is the final position).
//   loss      = how much worse the move left the mover than the best move would have,
//               in centipawns from the mover's point of view.
//
// Mate scores are squashed onto a finite scale first, so "mate in 3 → mate in 5" is a
// small loss but "mate in 3 → +2.0" is a big one.

import { Position, RED } from './board.js';
import { MATE, WIN } from './search.js';

export const CAP = 2000; // a forced mate counts as 20 pawns

// Grades, mildest first. `min` is the smallest loss (centipawns) that earns the grade.
export const GRADES = [
  { id: 'inaccuracy', name: '欠佳', mark: '?!', min: 60 },
  { id: 'mistake', name: '失误', mark: '?', min: 150 },
  { id: 'blunder', name: '漏着', mark: '??', min: 300 }
];

// Map a search score onto [-CAP, CAP]; faster mates score slightly higher.
export function squash(score) {
  if (score > WIN) return CAP - Math.min(100, MATE - score);
  if (score < -WIN) return -CAP + Math.min(100, MATE + score);
  return Math.max(-CAP + 200, Math.min(CAP - 200, score));
}

export function gradeOf(loss) {
  let g = null;
  for (const x of GRADES) if (loss >= x.min) g = x;
  return g;
}

// Classify one move. `before` and `after` are red-POV squashed scores.
export function judgeMove(before, after, mover) {
  const sign = mover === RED ? 1 : -1;
  const best = before * sign;
  const got = after * sign;
  const loss = Math.max(0, best - got);
  // Already hopelessly lost or comfortably winning either way: small swings don't matter.
  let grade = gradeOf(loss);
  if (grade && best < -900 && got < -900) grade = null;
  if (grade && best > 900 && got > 900 && grade.id !== 'blunder') grade = null;
  return { loss, grade };
}

// Accuracy 0–100 for one side from its losses: 100 when nothing was lost.
export function accuracy(losses) {
  if (!losses.length) return 100;
  const avg = losses.reduce((a, b) => a + Math.min(b, 1000), 0) / losses.length;
  return Math.max(0, Math.round(100 * Math.exp(-avg / 250)));
}

// Score of a position from red's point of view, or null if it must be searched.
function terminalScore(pos) {
  if (pos.legalMoves().length === 0) return pos.side === RED ? -CAP : CAP;
  return null;
}

// Analyse a game.  `search(pos)` must return { mv, score, depth } with `score` from the
// side to move's point of view (Searcher#search fits).  `onPly(i, partial)` reports
// progress after each position.  Returns { evals, best, moves, summary }.
export function analyzeGame(startFen, moveList, search, { onPly } = {}) {
  const pos = new Position(startFen);
  const n = moveList.length;
  const evals = new Array(n + 1).fill(null);
  const bestMoves = new Array(n + 1).fill(0);
  const depths = new Array(n + 1).fill(0);
  for (let i = 0; i <= n; i++) {
    const t = terminalScore(pos);
    if (t !== null) evals[i] = t;
    else {
      const r = search(pos);
      evals[i] = squash(pos.side === RED ? r.score : -r.score);
      bestMoves[i] = r.mv || 0;
      depths[i] = r.depth || 0;
    }
    onPly?.(i, { evals: evals.slice(0, i + 1), best: bestMoves.slice(0, i + 1) });
    if (i < n && !pos.makeMove(moveList[i])) throw new Error(`illegal move at ply ${i + 1}`);
  }
  return summarize(startFen, moveList, evals, bestMoves, depths);
}

export function summarize(startFen, moveList, evals, bestMoves, depths = []) {
  const first = new Position(startFen).side;
  const moves = moveList.map((mv, i) => {
    const mover = (first + i) & 1;
    const { loss, grade } = judgeMove(evals[i], evals[i + 1], mover);
    // A move that is the engine's own choice is never graded, whatever a deeper look says.
    const same = bestMoves[i] === mv;
    return { mover, loss: same ? 0 : loss, grade: same ? null : grade, best: same ? 0 : bestMoves[i] };
  });
  const summary = [RED, RED ^ 1].map(side => {
    const mine = moves.filter(m => m.mover === side);
    const count = id => mine.filter(m => m.grade?.id === id).length;
    return {
      side, moves: mine.length, accuracy: accuracy(mine.map(m => m.loss)),
      inaccuracy: count('inaccuracy'), mistake: count('mistake'), blunder: count('blunder')
    };
  });
  return { evals, best: bestMoves, depths, moves, summary };
}
