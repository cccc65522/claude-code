import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as F from '../../js/format.js';

test('prices get as many decimals as they need', () => {
  assert.equal(F.fmtPrice(678901.234, 'cny'), '¥678,901.23');
  assert.equal(F.fmtPrice(1.5, 'usd'), '$1.50');
  assert.equal(F.fmtPrice(0.123456, 'usd'), '$0.1235');
  assert.equal(F.fmtPrice(0.00001234567, 'usd'), '$0.00001235');
  assert.equal(F.fmtPrice(-2, 'eur'), '-€2.00');
  assert.equal(F.fmtPrice(0, 'cny'), '¥0.00');
  assert.equal(F.fmtPrice(NaN, 'cny'), '—');
  assert.equal(F.fmtPrice(undefined, 'cny'), '—');
});

test('money, signed money and compact amounts', () => {
  assert.equal(F.fmtMoney(1234.5, 'cny'), '¥1,234.50');
  assert.equal(F.fmtMoney(0.05, 'usd'), '$0.05');
  assert.equal(F.fmtSignedMoney(12, 'cny'), '+¥12.00');
  assert.equal(F.fmtSignedMoney(-12, 'cny'), '-¥12.00');
  assert.equal(F.fmtSignedMoney(0, 'cny'), '¥0.00');
  assert.equal(F.fmtCompact(1.5e12, 'usd'), '$1.50万亿');
  assert.equal(F.fmtCompact(2.345e9, 'cny'), '¥23.45亿');
  assert.equal(F.fmtCompact(56789, 'cny'), '¥5.68万');
  assert.equal(F.fmtCompact(999, 'cny'), '¥999.00');
  assert.equal(F.fmtCompact(19_700_000, ''), '1,970.00万');
});

test('percentages and quantities', () => {
  assert.equal(F.fmtPct(1.234), '+1.23%');
  assert.equal(F.fmtPct(-0.5), '-0.50%');
  assert.equal(F.fmtPct(0), '0.00%');
  assert.equal(F.fmtPct(55.55, { sign: false, digits: 1 }), '55.6%');
  assert.equal(F.fmtPct(null), '—');
  assert.equal(F.fmtQty(0.12345678), '0.12345678');
  assert.equal(F.fmtQty(1.5), '1.5');
  assert.equal(F.fmtQty(12345.123456), '12,345.1235');
  assert.equal(F.fmtQty(0), '0');
});

test('parseNum accepts what people type', () => {
  assert.equal(F.parseNum('1,234.5'), 1234.5);
  assert.equal(F.parseNum(' ０.５ '), 0.5);
  assert.equal(F.parseNum('12%'), 12);
  assert.equal(F.parseNum('.5'), 0.5);
  assert.equal(F.parseNum('1e-8'), 1e-8);
  assert.ok(Number.isNaN(F.parseNum('')));
  assert.ok(Number.isNaN(F.parseNum('abc')));
  assert.ok(Number.isNaN(F.parseNum('1.2.3')));
});

test('dates round-trip through datetime-local inputs', () => {
  const t = new Date(2025, 2, 9, 7, 5).getTime();
  assert.equal(F.toLocalInput(t), '2025-03-09T07:05');
  assert.equal(F.fromLocalInput('2025-03-09T07:05'), t);
  assert.equal(F.fromLocalInput('2025-03-09 07:05'), t);
  assert.equal(F.fromLocalInput('2025-03-09'), new Date(2025, 2, 9).getTime());
  assert.ok(Number.isNaN(F.fromLocalInput('9/3/2025')));
  assert.equal(F.fmtDateTime(t), '2025-03-09 07:05');
});

test('fmtAge and esc', () => {
  const now = 10_000_000;
  assert.equal(F.fmtAge(now - 5000, now), '刚刚');
  assert.equal(F.fmtAge(now - 125_000, now), '2 分钟前');
  assert.equal(F.fmtAge(now - 7_300_000, now), '2 小时前');
  assert.equal(F.esc('<b a="1">&\'</b>'), '&lt;b a=&quot;1&quot;&gt;&amp;&#39;&lt;/b&gt;');
});
