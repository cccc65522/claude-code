import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toCSV, parseCSV, importCSV } from '../../js/csv.js';
import { checkAlerts, describeAlert } from '../../js/alerts.js';
import { normalize, load, save, exportJSON, importJSON, defaults } from '../../js/store.js';

const T = new Date(2025, 5, 1, 10, 30).getTime();

test('CSV: export and import round-trip, including commas, quotes and formulas in notes', () => {
  const txs = [
    { id: 1, coin: 'bitcoin', symbol: 'btc', name: 'Bitcoin', type: 'buy', qty: 0.5, price: 400000, fee: 20, currency: 'cny', time: T, note: '第一笔, "试试"' },
    { id: 2, coin: 'ethereum', symbol: 'eth', name: 'Ethereum', type: 'sell', qty: 2, price: 3000.5, fee: 0, currency: 'usd', time: T + 60000, note: '=1+1' },
    { id: 3, coin: 'solana', symbol: 'sol', name: 'Solana', type: 'in', qty: 1.25, price: 0, fee: 0, currency: 'cny', time: T + 120000, note: '' }
  ];
  const csv = toCSV(txs);
  assert.ok(csv.startsWith('﻿时间,类型,币种ID'));
  assert.ok(csv.includes("'=1+1"), 'formula is defused for spreadsheets');
  const { txs: back, errors } = importCSV(csv);
  assert.deepEqual(errors, []);
  assert.deepEqual(back.map(({ coin, symbol, name, type, qty, price, fee, currency, time, note }) => ({ coin, symbol, name, type, qty, price, fee, currency, time, note })),
    txs.map(({ id, ...rest }) => rest));
});

test('CSV: parser handles CRLF, quoted newlines and blank lines', () => {
  assert.deepEqual(parseCSV('a,b\r\n"x\ny","q""q"\r\n\r\n1,2'), [['a', 'b'], ['x\ny', 'q"q'], ['1', '2']]);
});

test('CSV: import reports bad rows by line and accepts English type names', () => {
  const text = '币种ID,数量,单价,类型,时间\nbitcoin,1,100,buy,2025-01-02 03:04\nbitcoin,abc,100,买入,2025-01-02\nbitcoin,1,,卖出,2025-01-02\n';
  const { txs, errors } = importCSV(text, { defaultCurrency: 'usd' });
  assert.equal(txs.length, 1);
  assert.equal(txs[0].currency, 'usd');
  assert.equal(txs[0].type, 'buy');
  assert.equal(txs[0].symbol, 'bitcoin');
  assert.equal(errors.length, 2);
  assert.match(errors[0], /^第 3 行：数量要大于 0/);
  assert.match(errors[1], /^第 4 行：.*买入和卖出要填单价/);
  assert.match(importCSV('foo,bar\n1,2').errors[0], /表头/);
});

test('alerts fire on price crossings and 24-hour moves, once', () => {
  const alerts = [
    { id: 1, coin: 'bitcoin', symbol: 'btc', kind: 'above', value: 100, currency: 'cny' },
    { id: 2, coin: 'bitcoin', symbol: 'btc', kind: 'below', value: 50, currency: 'cny' },
    { id: 3, coin: 'ethereum', symbol: 'eth', kind: 'down', value: 5, currency: 'cny' },
    { id: 4, coin: 'ethereum', symbol: 'eth', kind: 'up', value: 5, currency: 'cny' },
    { id: 5, coin: 'bitcoin', symbol: 'btc', kind: 'above', value: 10, currency: 'cny', done: 123 },
    { id: 6, coin: 'nope', symbol: 'n', kind: 'above', value: 1, currency: 'cny' }
  ];
  const fired = checkAlerts(alerts, { bitcoin: { price: 100, change24h: 1 }, ethereum: { price: 9, change24h: -6 } });
  assert.deepEqual(fired.map(f => f.alert.id), [1, 3]);
  assert.equal(fired[0].price, 100);
});

test('alerts in another currency are converted before comparing', () => {
  const a = [{ id: 1, coin: 'bitcoin', symbol: 'btc', kind: 'above', value: 10, currency: 'usd' }];
  assert.equal(checkAlerts(a, { bitcoin: { price: 69 } }, c => (c === 'usd' ? 7 : 1)).length, 0);
  assert.equal(checkAlerts(a, { bitcoin: { price: 70 } }, c => (c === 'usd' ? 7 : 1)).length, 1);
  assert.equal(checkAlerts(a, { bitcoin: { price: 70 } }, () => NaN).length, 0);
});

test('describeAlert reads naturally', () => {
  assert.equal(describeAlert({ symbol: 'btc', kind: 'above', value: 500000, currency: 'cny' }), 'BTC 涨到 ¥500,000.00 以上');
  assert.equal(describeAlert({ symbol: 'eth', kind: 'down', value: 8 }), 'ETH 24 小时跌幅超过 8%');
});

test('store: normalize fills defaults, drops junk and keeps ids unique', () => {
  const d = normalize({ settings: { currency: 'usd' }, txs: [{ id: 7, coin: 'x', qty: 1 }, null, { coin: 'y' }], alerts: [{ id: 9, coin: 'z' }], nextId: 2 });
  assert.equal(d.settings.currency, 'usd');
  assert.equal(d.settings.method, 'avg');
  assert.equal(d.txs.length, 1);
  assert.equal(d.nextId, 10);
  assert.deepEqual(normalize('garbage'), defaults());
});

test('store: save/load through storage, export/import JSON', () => {
  const mem = new Map();
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const d = defaults();
  d.watch = ['solana'];
  assert.equal(save(d, storage), true);
  assert.deepEqual(load(storage).watch, ['solana']);
  const back = importJSON(exportJSON(d));
  assert.deepEqual(back.watch, ['solana']);
  assert.throws(() => importJSON('{"hello":1}'), /不是币衡/);
  const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } };
  assert.equal(save(d, full), false);
});
