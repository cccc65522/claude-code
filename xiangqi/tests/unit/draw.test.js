import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, drawOfferAllowed, engineAcceptsDraw, DRAW_MIN_PLIES, DRAW_RETRY_PLIES } from '../../js/engine/game.js';

test('draw offers: not in the opening, not right after a refusal, accepted when not better', () => {
  assert.equal(drawOfferAllowed(4).ok, false);
  assert.match(drawOfferAllowed(4).reason, /15 回合/);
  assert.equal(drawOfferAllowed(DRAW_MIN_PLIES).ok, true);
  assert.equal(drawOfferAllowed(40, 36).ok, false);
  assert.match(drawOfferAllowed(40, 36).reason, /再走 3 回合/);
  assert.equal(drawOfferAllowed(36 + DRAW_RETRY_PLIES, 36).ok, true);
  assert.equal(engineAcceptsDraw(0), true);
  assert.equal(engineAcceptsDraw(-300), true);
  assert.equal(engineAcceptsDraw(120), false);
  // An agreed draw is a result that survives saving.
  const g = new Game();
  g.agreeDraw();
  assert.equal(Game.fromJSON(JSON.parse(JSON.stringify(g.toJSON()))).result.text, '和棋（双方议和）');
});
