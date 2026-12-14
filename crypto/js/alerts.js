// Price alerts, checked every time quotes refresh while the app is open.
// An alert is { id, coin, symbol, kind, value, currency, created, done }:
//   above  price at or above value (value in the alert's currency)
//   below  price at or below value
//   up     24-hour change at or above +value percent
//   down   24-hour change at or below -value percent
// An alert fires once and is then marked done; the user can switch it back on.

import { fmtPrice } from './format.js';

export const KINDS = {
  above: '价格涨到',
  below: '价格跌到',
  up: '24 小时涨幅超过',
  down: '24 小时跌幅超过'
};

// quotes: { [coin]: { price, change24h } } in currency `cur`;
// rate(c) converts one unit of currency c into `cur`.
export function checkAlerts(alerts, quotes, rate = () => 1) {
  const fired = [];
  for (const a of alerts) {
    if (a.done) continue;
    const q = quotes[a.coin];
    if (!q) continue;
    let hit = false;
    if (a.kind === 'above' || a.kind === 'below') {
      const target = a.value * rate(a.currency);
      if (!Number.isFinite(target) || !Number.isFinite(q.price)) continue;
      hit = a.kind === 'above' ? q.price >= target : q.price <= target;
    } else if (Number.isFinite(q.change24h)) {
      hit = a.kind === 'up' ? q.change24h >= a.value : q.change24h <= -a.value;
    }
    if (hit) fired.push({ alert: a, price: q.price, change24h: q.change24h });
  }
  return fired;
}

export function describeAlert(a) {
  const sym = (a.symbol || '').toUpperCase();
  if (a.kind === 'above') return `${sym} 涨到 ${fmtPrice(a.value, a.currency)} 以上`;
  if (a.kind === 'below') return `${sym} 跌到 ${fmtPrice(a.value, a.currency)} 以下`;
  if (a.kind === 'up') return `${sym} 24 小时涨幅超过 ${a.value}%`;
  return `${sym} 24 小时跌幅超过 ${a.value}%`;
}
