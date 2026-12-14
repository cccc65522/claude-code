// Beginner lessons (入门): how each piece moves. Red alone moves; the black pieces stand
// still and the goal is to capture all of them except the king. A move that would put
// the black king in check isn't allowed in a lesson (black never gets a turn to answer).

import { Position, RED, KING, sideOf, typeOf, dst } from './board.js';

export const LESSONS = [
  {
    id: 'rook', piece: '车', name: '车走直线',
    text: '车横着、竖着都能走，格数不限，但不能越过别的棋子。用车吃掉全部三个卒。',
    fen: '5k3/9/9/p5p2/9/9/9/R8/6p2/3K5 w'
  },
  {
    id: 'knight', piece: '马', name: '马走日字',
    text: '马先直走一格，再斜走一格，像个“日”字。直走那一格有子挡住（叫“蹩马腿”），这个方向就走不了：现在帅就挡住了马往右的路。',
    fen: '5k3/9/9/9/6p2/4p4/9/3p5/9/2NK5 w'
  },
  {
    id: 'cannon', piece: '炮', name: '炮隔子打',
    text: '炮不吃子时和车一样走；吃子时必须正好隔着一个棋子（叫“炮架”，哪方的都行）跳过去吃。',
    fen: '5k3/9/9/p1P1p4/9/9/P8/9/9/C2K5 w'
  },
  {
    id: 'pawn', piece: '兵', name: '兵过河',
    text: '兵每次走一格。没过河只能往前；过了河还可以左右走，但永远不能后退。',
    fen: '5k3/9/9/9/2p6/4p4/4P4/9/9/3K5 w'
  },
  {
    id: 'bishop', piece: '相', name: '相走田字',
    text: '相斜着走两格，像“田”字的对角，不能过河。田字中间有子（叫“塞象眼”）就走不过去。',
    fen: '5k3/9/9/9/9/6p2/9/4p3p/9/2B1K4 w'
  },
  {
    id: 'advisor', piece: '仕', name: '仕守九宫',
    text: '仕只能在九宫（画着斜线的米字格）里斜走一格。',
    fen: '3k5/9/9/9/9/9/9/5p3/4p4/3A1K3 w'
  },
  {
    id: 'king', piece: '帅', name: '帅不出宫',
    text: '帅只能在九宫里直走一格。还有一条：将和帅不能在同一条竖线上直接面对面（中间没有子），所以帅不能走到将所在的那一路。',
    fen: '3k5/9/9/9/9/9/9/5c3/4c4/5K3 w'
  }
];

// The red pieces' moves in a lesson position (red is always to move).
export function lessonMoves(pos) {
  return pos.legalMoves().filter(mv => !givesCheck(pos, mv));
}

function givesCheck(pos, mv) {
  pos.makeMove(mv);
  const check = pos.inCheck(); // black, now to move, is attacked
  pos.undoMove();
  return check;
}

// Why a move can't be played in the lesson, or '' when it can.
export function lessonRefusal(pos, mv) {
  if (pos.legalMoves().includes(mv) && givesCheck(pos, mv)) return '这一步会将军；入门练习里先不将军，换一步试试';
  return '';
}

// Play a move; returns the next position (red to move again) or null if not allowed.
export function lessonPlay(pos, mv) {
  if (!lessonMoves(pos).includes(mv)) return null;
  const next = new Position(pos.toFen());
  next.makeMove(mv);
  const parts = next.toFen().split(' ');
  parts[1] = 'w';
  return new Position(parts.join(' '));
}

// How many black pieces (other than the king) are still on the board.
export function targetsLeft(pos) {
  let n = 0;
  for (let s = 0; s < 256; s++) {
    const pc = pos.squares[s];
    if (pc && sideOf(pc) !== RED && typeOf(pc) !== KING) n++;
  }
  return n;
}

// Fewest moves that clear the board, by breadth-first search (lesson boards are tiny).
// Returns Infinity when it can't be done within `limit` moves.
export function minSteps(fen, limit = 12) {
  const key = p => p.toFen().split(' ')[0];
  let frontier = [new Position(fen)];
  const seen = new Set([key(frontier[0])]);
  for (let depth = 0; depth <= limit; depth++) {
    const next = [];
    for (const pos of frontier) {
      if (targetsLeft(pos) === 0) return depth;
      for (const mv of lessonMoves(pos)) {
        const p = lessonPlay(pos, mv);
        const k = key(p);
        if (seen.has(k)) continue;
        seen.add(k);
        next.push(p);
      }
    }
    frontier = next;
  }
  return Infinity;
}

export { dst };
