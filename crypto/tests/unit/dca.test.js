import { test } from 'node:test';
import assert from 'node:assert/strict';
import { schedule, priceAt, backtest } from '../../js/dca.js';

const DAY = 86400000;
const T0 = new Date(2025, 0, 1, 8, 0).getTime();   // local time, like the app
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≈ ${b}`);
// One price a day: day i costs f(i).
const daily = (n, f) => Array.from({ length: n }, (_, i) => [T0 + i * DAY, f(i)]);

test('schedule: days and weeks step evenly, both ends included', () => {
  assert.equal(schedule(T0, T0 + 6 * DAY, 'day').length, 7);
  assert.deepEqual(schedule(T0, T0 + 14 * DAY, 'week'), [T0, T0 + 7 * DAY, T0 + 14 * DAY]);
  assert.deepEqual(schedule(T0, T0 - 1, 'day'), []);
});

test('schedule: months keep the day of month and clamp to short months', () => {
  const jan31 = new Date(2025, 0, 31, 9).getTime();
  const out = schedule(jan31, new Date(2025, 4, 1).getTime(), 'month').map(t => new Date(t));
  assert.deepEqual(out.map(d => [d.getMonth() + 1, d.getDate()]), [[1, 31], [2, 28], [3, 31], [4, 30]]);
  assert.ok(out.every(d => d.getHours() === 9));
  const leap = schedule(new Date(2024, 0, 30).getTime(), new Date(2024, 2, 1).getTime(), 'month').map(t => new Date(t).getDate());
  assert.deepEqual(leap, [30, 29]);
});

test('priceAt: the first price at or after the time, if it is close enough', () => {
  const p = daily(5, i => 10 + i);
  assert.deepEqual(priceAt(p, T0), p[0]);
  assert.deepEqual(priceAt(p, T0 + 1), p[1]);
  assert.equal(priceAt(p, T0 + 10 * DAY), null);
  const gap = [[T0, 1], [T0 + 5 * DAY, 2]];
  assert.equal(priceAt(gap, T0 + DAY), null);   // a missing day is skipped, not filled with a later price
});

test('flat price: what you put in is what you have, less fees', () => {
  const r = backtest({ prices: daily(30, () => 100), amount: 100, every: 'day', start: T0, end: T0 + 29 * DAY, feePct: 1 });
  assert.equal(r.buys.length, 30);
  close(r.invested, 3000);
  close(r.qty, 30 * 0.99);
  close(r.value, 2970);
  close(r.roi, -1);
  close(r.lump.value, 2970);
  close(r.worstPct, -1);
});

test('DCA buys more when cheap: average cost below the average price', () => {
  // price alternates 50, 150, 50, 150 ... and ends at 100
  const prices = daily(8, i => (i === 7 ? 100 : i % 2 ? 150 : 50));
  const r = backtest({ prices, amount: 300, every: 'day', start: T0, end: T0 + 6 * DAY });
  assert.equal(r.buys.length, 7);
  close(r.qty, 4 * 6 + 3 * 2);
  close(r.avgCost, 2100 / 30);           // 70, well under the 100 average price
  close(r.finalPrice, 50);               // the last price inside the period, not after it
  assert.equal(r.finalTime, T0 + 6 * DAY);
});

test('rising market: lump sum beats DCA; the curve tracks invested and value', () => {
  const prices = daily(61, i => 100 + i);
  const r = backtest({ prices, amount: 70, every: 'week', start: T0, end: T0 + 60 * DAY });
  assert.equal(r.buys.length, 9);         // days 0, 7, ..., 56
  close(r.invested, 630);
  assert.ok(r.lump.value > r.value);
  assert.ok(r.profit > 0);
  assert.equal(r.series.length, 61);
  const last = r.series.at(-1);
  close(last.value, r.value);
  close(last.invested, 630);
  close(last.lump, r.lump.value);
  // invested steps up only on buy days
  assert.equal(r.series[6].invested, 70);
  assert.equal(r.series[7].invested, 140);
  assert.equal(r.worstTime, null);        // never under water
});

test('falling market: the worst point is reported', () => {
  const prices = daily(10, i => 100 - i * 5);
  const r = backtest({ prices, amount: 10, every: 'day', start: T0, end: T0 + 9 * DAY });
  assert.ok(r.worstPct < 0);
  assert.equal(r.worstTime, T0 + 9 * DAY);
  assert.ok(r.roi < 0);
});

test('nothing to work with gives null', () => {
  assert.equal(backtest({ prices: [], amount: 1, start: T0, end: T0 + DAY }), null);
  assert.equal(backtest({ prices: daily(3, () => 1), amount: 0, start: T0, end: T0 + DAY }), null);
  assert.equal(backtest({ prices: daily(3, () => 1), amount: 1, start: T0 + 10 * DAY, end: T0 + 20 * DAY }), null);
});
