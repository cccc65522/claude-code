import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeHoldings, valuate, validateTx, sortTxs } from '../../js/ledger.js';

let id = 0;
const tx = (type, qty, price, extra = {}) => ({
  id: ++id, coin: 'bitcoin', symbol: 'btc', name: 'Bitcoin', type, qty, price,
  fee: 0, currency: 'cny', time: 1_700_000_000_000 + id * 1000, note: '', ...extra
});
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≈ ${b}`);

test('average cost: buys average, a sale realizes against the average', () => {
  const txs = [tx('buy', 1, 100), tx('buy', 1, 200), tx('sell', 1, 300)];
  const [h] = computeHoldings(txs, { method: 'avg' });
  close(h.qty, 1);
  close(h.avgCost, 150);
  close(h.cost, 150);
  close(h.realized, 150);   // sold at 300, average cost 150
  close(h.invested, 300);
  close(h.proceeds, 300);
});

test('FIFO: the oldest coins are sold first', () => {
  const txs = [tx('buy', 1, 100), tx('buy', 1, 200), tx('sell', 1, 300)];
  const [h] = computeHoldings(txs, { method: 'fifo' });
  close(h.realized, 200);   // the coin bought at 100
  close(h.cost, 200);       // the one left cost 200
  close(h.avgCost, 200);
  // a partial sale takes from the oldest lot, then the next
  const [p] = computeHoldings([tx('buy', 2, 10), tx('buy', 2, 20), tx('sell', 3, 30)], { method: 'fifo' });
  close(p.realized, 3 * 30 - (2 * 10 + 1 * 20));
  close(p.cost, 20);
});

test('fees: buy fees add to cost, sell fees come out of proceeds', () => {
  const [h] = computeHoldings([tx('buy', 2, 100, { fee: 4 }), tx('sell', 1, 150, { fee: 3 })]);
  close(h.invested, 204);
  close(h.avgCost, 102);    // the remaining coin still carries half the buy fee
  close(h.realized, (150 - 3) - 102);
  close(h.fees, 7);
});

test('transfers: in adds coins at its own cost, out removes cost without profit', () => {
  const [h] = computeHoldings([tx('buy', 1, 100), tx('in', 1, 0), tx('out', 1, 0, { fee: 2 })]);
  close(h.qty, 1);
  close(h.cost, 50);        // average of 100 and 0, one coin left
  close(h.realized, -2);    // only the network fee
  close(h.invested, 100);   // an airdrop is not money put in
});

test('selling everything leaves zero, not floating-point dust', () => {
  const txs = [tx('buy', 0.1, 10), tx('buy', 0.2, 20), tx('sell', 0.3, 30)];
  for (const method of ['avg', 'fifo']) {
    const [h] = computeHoldings(txs, { method });
    assert.equal(h.qty, 0);
    assert.equal(h.cost, 0);
    close(h.realized, 0.3 * 30 - (0.1 * 10 + 0.2 * 20));
  }
});

test('overselling is clamped to what was held and reported', () => {
  const [h] = computeHoldings([tx('buy', 1, 100), tx('sell', 3, 200)]);
  assert.equal(h.qty, 0);
  assert.equal(h.issues.length, 1);
  assert.equal(h.issues[0].kind, 'oversell');
  close(h.issues[0].short, 2);
  close(h.realized, 200 - 100);   // only the coin that existed counts
});

test('transactions are applied in time order whatever order they were entered', () => {
  const late = tx('sell', 1, 300);
  const early = tx('buy', 1, 100, { time: late.time - 5000 });
  const [h] = computeHoldings([late, early]);
  assert.equal(h.issues.length, 0);
  close(h.realized, 200);
  // equal times keep the order they were entered in
  const a = tx('buy', 1, 1, { time: 5 }), b = tx('sell', 1, 2, { time: 5 });
  assert.deepEqual(sortTxs([a, b]).map(t => t.id), [a.id, b.id]);
});

test('currency conversion uses the rate for each transaction', () => {
  const rate = c => ({ cny: 1, usd: 7 })[c];
  const [h] = computeHoldings([tx('buy', 1, 100, { currency: 'usd' }), tx('buy', 1, 700)], { rate });
  close(h.cost, 1400);
  // an unknown rate makes the amounts unknown rather than wrong
  const [u] = computeHoldings([tx('buy', 1, 100, { currency: 'eur' })], { rate });
  assert.ok(Number.isNaN(u.cost));
});

test('several coins are kept apart', () => {
  const hs = computeHoldings([tx('buy', 1, 100), tx('buy', 10, 5, { coin: 'ethereum', symbol: 'eth', name: 'Ethereum' })]);
  assert.equal(hs.length, 2);
  assert.deepEqual(hs.map(h => h.coin).sort(), ['bitcoin', 'ethereum']);
});

test('valuate: value, profit, shares and the day change', () => {
  const hs = computeHoldings([
    tx('buy', 2, 100), tx('sell', 1, 150),
    tx('buy', 10, 10, { coin: 'ethereum', symbol: 'eth', name: 'Ethereum' }),
    tx('buy', 5, 1, { coin: 'gone', symbol: 'gone', name: 'Gone' }), tx('sell', 5, 2, { coin: 'gone', symbol: 'gone', name: 'Gone' })
  ]);
  const { rows, totals } = valuate(hs, {
    bitcoin: { price: 200, change24h: 25 },   // was 160 yesterday
    ethereum: { price: 5, change24h: 0 }
  });
  close(totals.value, 200 + 50);
  close(totals.cost, 100 + 100);
  close(totals.unrealized, 50);
  close(totals.unrealizedPct, 25);
  close(totals.realized, 50 + 5);
  close(totals.dayChange, 40);              // 200 now vs 160 yesterday on one BTC
  close(totals.dayChangePct, 40 / 210 * 100);
  assert.deepEqual(rows.map(r => r.coin), ['bitcoin', 'ethereum', 'gone']);   // open by value, then closed
  close(rows[0].share, 80);
  close(rows[1].pnlPct, -50);
  assert.deepEqual(totals.missingPrice, []);
});

test('valuate: a coin without a price is left out of the totals and listed', () => {
  const hs = computeHoldings([tx('buy', 1, 100), tx('buy', 1, 50, { coin: 'x', symbol: 'x', name: 'X' })]);
  const { totals } = valuate(hs, { bitcoin: { price: 120 } });
  close(totals.value, 120);
  close(totals.unrealized, 20);
  close(totals.cost, 150);
  assert.deepEqual(totals.missingPrice, ['x']);
});

test('validateTx explains what is wrong', () => {
  assert.deepEqual(validateTx(tx('buy', 1, 100)), []);
  assert.deepEqual(validateTx(tx('in', 1, 0)), []);
  assert.ok(validateTx(tx('buy', 0, 100)).includes('数量要大于 0'));
  assert.ok(validateTx(tx('sell', 1, 0)).includes('买入和卖出要填单价'));
  assert.ok(validateTx(tx('buy', 1, 1, { fee: -1 })).includes('手续费不能是负数'));
  assert.ok(validateTx(tx('buy', 1, 1, { coin: '' })).includes('请选择币种'));
  assert.ok(validateTx(tx('buy', 1, 1, { time: NaN })).includes('时间不对'));
  assert.ok(validateTx(tx('swap', 1, 1)).includes('类型不对'));
});

test('average cost and FIFO split profit differently but agree on the total (no transfers out)', () => {
  const txs = [tx('buy', 1.5, 100, { fee: 1 }), tx('buy', 2, 140), tx('sell', 1, 160, { fee: 2 }), tx('buy', 0.5, 90), tx('sell', 2.2, 150), tx('in', 0.3, 0)];
  const quotes = { bitcoin: { price: 170 } };
  const [avg] = valuate(computeHoldings(txs, { method: 'avg' }), quotes).rows;
  const [fifo] = valuate(computeHoldings(txs, { method: 'fifo' }), quotes).rows;
  assert.notEqual(avg.realized.toFixed(6), fifo.realized.toFixed(6));
  close(avg.qty, fifo.qty);
  close(avg.realized + avg.pnl, fifo.realized + fifo.pnl);
});
