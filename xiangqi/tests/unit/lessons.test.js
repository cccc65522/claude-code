import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Position, RED, sideOf } from '../../js/engine/board.js';
import { fromIccs, pieceName } from '../../js/engine/notation.js';
import { LESSONS, lessonMoves, lessonPlay, lessonRefusal, targetsLeft, minSteps } from '../../js/engine/lessons.js';

const play = (pos, ...moves) => moves.reduce((p, m) => {
  const next = lessonPlay(p, fromIccs(m));
  assert.ok(next, `${m} should be allowed`);
  return next;
}, pos);

test('every lesson is a legal position, red to move, with something to capture, and can be finished', () => {
  const expected = { rook: 3, knight: 3, cannon: 2, pawn: 4, bishop: 3, advisor: 2, king: 4 };
  assert.deepEqual(LESSONS.map(l => l.id), Object.keys(expected));
  for (const l of LESSONS) {
    const pos = new Position(l.fen);
    assert.equal(pos.side, RED, l.id);
    assert.ok(targetsLeft(pos) > 0, l.id);
    assert.equal(minSteps(l.fen), expected[l.id], `${l.id} shortest solution`);
    // The piece the lesson is about is on the board and can move.
    assert.ok(lessonMoves(pos).some(mv => pieceName(pos.squares[mv & 255]) === l.piece), `${l.id}: ${l.piece} can move`);
  }
});

test('red keeps the move, black never moves, and captures count down', () => {
  const rook = LESSONS.find(l => l.id === 'rook');
  let pos = new Position(rook.fen);
  pos = play(pos, 'a2a6');
  assert.equal(pos.side, RED);
  assert.equal(targetsLeft(pos), 2);
  pos = play(pos, 'a6g6', 'g6g1');
  assert.equal(targetsLeft(pos), 0);
  for (let s = 0; s < 256; s++) if (pos.squares[s] && sideOf(pos.squares[s]) !== RED) assert.equal(pos.squares[s] & 7, 0, 'only the black king is left');
});

test('the lessons enforce the rule they teach', () => {
  const at = id => new Position(LESSONS.find(l => l.id === id).fen);
  // 蹩马腿: the king on d0 blocks the knight going right.
  assert.equal(lessonPlay(at('knight'), fromIccs('c0e1')), null);
  assert.ok(lessonPlay(at('knight'), fromIccs('c0d2')));
  // The cannon needs exactly one screen to capture, and can't jump to an empty square.
  assert.ok(lessonPlay(at('cannon'), fromIccs('a0a6')));
  assert.equal(lessonPlay(at('cannon'), fromIccs('a0a5')), null);
  // An unmoved pawn can't go sideways; a crossed one can; none goes back.
  let p = at('pawn');
  assert.equal(lessonPlay(p, fromIccs('e3d3')), null);
  p = play(p, 'e3e4', 'e4e5');
  assert.ok(lessonPlay(p, fromIccs('e5d5')));
  assert.equal(lessonPlay(p, fromIccs('e5e4')), null);
  // Bishops don't cross the river; advisors stay in the palace.
  p = play(at('bishop'), 'c0e2', 'e2g4');
  assert.equal(lessonPlay(p, fromIccs('g4e6')), null);
  assert.equal(lessonPlay(at('advisor'), fromIccs('d0c1')), null);
  // The kings may not face each other: the black king is on the d file.
  assert.equal(lessonPlay(at('king'), fromIccs('f0e0')) !== null, true);
  assert.equal(lessonPlay(play(at('king'), 'f0e0'), fromIccs('e0d0')), null);
});

test('moves that would check the black king are refused with a reason', () => {
  const pos = new Position('4k4/9/9/9/9/9/9/9/R8/3K5 w');
  const mv = fromIccs('a1e1');
  assert.equal(lessonPlay(pos, mv), null);
  assert.match(lessonRefusal(pos, mv), /将军/);
  assert.equal(lessonRefusal(pos, fromIccs('a1a2')), '');
  assert.ok(lessonMoves(pos).length > 0);
});
