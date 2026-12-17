// Share links: a whole game in the URL fragment, so it never reaches a server.
//
//   #f=<FEN, spaces as _>&m=h2e2h9g7...&r=resign-1
//
// `f` is left out for the normal start position, `m` holds the moves as ICCS coordinates
// run together (four characters each), and `r` keeps results that the moves alone can't
// show: a resignation, a timeout (with the side that lost it) or an agreed draw.

import { START_FEN } from './board.js';
import { Game } from './game.js';
import { fromIccs } from './notation.js';

const END_CODES = { 认输: 'resign', 超时: 'timeout', 议和: 'draw' };

export function shareHash(game) {
  const parts = [];
  if (game.startFen !== new Game().startFen) parts.push(`f=${game.startFen.replace(/ /g, '_')}`);
  if (game.records.length) parts.push(`m=${game.records.map(r => r.iccs).join('')}`);
  const res = game.result;
  const code = res && END_CODES[res.reason];
  if (code === 'draw') parts.push('r=draw');
  else if (code) {
    // The side that resigned or ran out of time; for a timeout draw that's whoever was to move.
    const loser = res.winner === null ? game.side : res.winner ^ 1;
    parts.push(`r=${code}-${loser}`);
  }
  return parts.length ? `#${parts.join('&')}` : '';
}

// Returns null when the fragment isn't a shared game, otherwise { game } or { game, error }
// where `game` holds whatever could be read before the error.
export function parseShareHash(hash) {
  const params = new URLSearchParams(String(hash || '').replace(/^#/, ''));
  if (!params.has('m') && !params.has('f')) return null;
  const fen = (params.get('f') || START_FEN).replace(/_/g, ' ');
  let game;
  try {
    game = new Game(fen);
  } catch (e) {
    return { game: new Game(), error: `链接里的局面有误：${e.message}` };
  }
  const moves = (params.get('m') || '').replace(/[^a-i0-9]/gi, '');
  if (moves.length % 4) return { game, error: '链接里的着法不完整' };
  for (let i = 0; i < moves.length; i += 4) {
    const t = moves.slice(i, i + 4);
    const mv = fromIccs(t);
    if (game.result) return { game, error: `第 ${i / 4 + 1} 手之前对局已经结束` };
    if (mv === null || !game.legalMoves().includes(mv)) return { game, error: `链接里第 ${i / 4 + 1} 手“${t}”不是合法着法` };
    game.play(mv);
  }
  const m = /^(resign|timeout)-([01])$|^(draw)$/.exec(params.get('r') || '');
  if (m && !game.result) {
    if (m[3]) game.agreeDraw();
    else if (m[1] === 'resign') game.resign(Number(m[2]));
    else game.timeout(Number(m[2]));
  }
  return { game };
}
