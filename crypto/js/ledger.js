// The portfolio ledger: turns a list of transactions into holdings, cost basis and profit.
//
// A transaction is { id, coin, symbol, name, type, qty, price, fee, currency, time, note }:
//   buy   bought qty at price per coin, paid fee on top        (adds to cost)
//   sell  sold qty at price per coin, fee taken from proceeds  (realizes profit or loss)
//   in    received qty (transfer in, airdrop, staking reward); price is its cost per coin, 0 is fine
//   out   sent qty away (transfer out, lost); its cost leaves with it, the fee is a realized loss
// price and fee are in the transaction's own currency; rate(currency) converts one unit of it into
// the currency the result is reported in (NaN when the rate is unknown, which then shows as a dash).
//
// Cost basis: 'avg' (moving average cost, what most Chinese exchanges show) or 'fifo' (first in,
// first out: a sale uses up the oldest coins first).

export const TYPES = {
  buy: '买入',
  sell: '卖出',
  in: '转入',
  out: '转出'
};

// Quantities this close to zero after selling everything are rounding error, not dust.
const REL_EPS = 1e-9;

export function sortTxs(txs) {
  return txs
    .map((tx, i) => [tx, i])
    .sort((a, b) => a[0].time - b[0].time || a[1] - b[1])
    .map(([tx]) => tx);
}

export function validateTx(tx) {
  const errors = [];
  if (!tx.coin) errors.push('请选择币种');
  if (!TYPES[tx.type]) errors.push('类型不对');
  if (!(tx.qty > 0) || !Number.isFinite(tx.qty)) errors.push('数量要大于 0');
  if (!(tx.price >= 0) || !Number.isFinite(tx.price)) errors.push('单价不能是负数');
  if (!(tx.fee >= 0) || !Number.isFinite(tx.fee)) errors.push('手续费不能是负数');
  if ((tx.type === 'buy' || tx.type === 'sell') && !(tx.price > 0)) errors.push('买入和卖出要填单价');
  if (!Number.isFinite(tx.time)) errors.push('时间不对');
  return errors;
}

function newHolding(tx) {
  return {
    coin: tx.coin, symbol: tx.symbol, name: tx.name,
    qty: 0, cost: 0, realized: 0, invested: 0, proceeds: 0, fees: 0,
    bought: 0, sold: 0, peak: 0, lots: [], txCount: 0, issues: [], first: tx.time, last: tx.time
  };
}

// Take qty out of the holding and return the cost that leaves with it.
function removeCost(h, qty, method) {
  if (h.qty <= 0) return 0;
  if (method === 'fifo') {
    let left = qty, cost = 0;
    while (left > 0 && h.lots.length) {
      const lot = h.lots[0];
      const take = Math.min(lot.qty, left);
      cost += take * lot.unit;
      lot.qty -= take;
      left -= take;
      if (lot.qty <= lot.orig * REL_EPS) h.lots.shift();
    }
    return cost;
  }
  // Moving average: every coin carries the same cost.
  const cost = h.cost * (qty / h.qty);
  for (const lot of h.lots) lot.qty -= lot.qty * (qty / h.qty);
  return cost;
}

export function computeHoldings(txs, { method = 'avg', rate = () => 1 } = {}) {
  const map = new Map();
  for (const tx of sortTxs(txs)) {
    let h = map.get(tx.coin);
    if (!h) map.set(tx.coin, h = newHolding(tx));
    if (tx.symbol) h.symbol = tx.symbol;
    if (tx.name) h.name = tx.name;
    const r = rate(tx.currency);
    const price = tx.price * r;
    const fee = (tx.fee || 0) * r;
    h.txCount++;
    h.fees += fee;
    h.last = Math.max(h.last, tx.time);
    if (tx.type === 'buy' || tx.type === 'in') {
      const total = tx.qty * price + fee;
      h.lots.push({ qty: tx.qty, orig: tx.qty, unit: total / tx.qty, time: tx.time });
      h.qty += tx.qty;
      h.cost += total;
      if (tx.type === 'buy') { h.invested += total; h.bought += tx.qty; }
      h.peak = Math.max(h.peak, h.qty);
      continue;
    }
    // sell / out
    let q = tx.qty;
    if (q > h.qty * (1 + REL_EPS)) {
      h.issues.push({ tx: tx.id, kind: 'oversell', short: q - h.qty });
      q = h.qty;
    }
    const share = tx.qty > 0 ? q / tx.qty : 0;
    const removed = removeCost(h, q, method);
    h.qty -= q;
    h.cost -= removed;
    if (tx.type === 'sell') {
      const proceeds = (tx.qty * price - fee) * share;
      h.proceeds += proceeds;
      h.realized += proceeds - removed;
      h.sold += q;
    } else {
      h.realized -= fee;
    }
    if (h.qty <= h.peak * REL_EPS) {
      h.qty = 0;
      h.cost = 0;
      h.lots = [];
    }
  }
  for (const h of map.values()) {
    h.lots = h.lots.filter(l => l.qty > l.orig * REL_EPS);
    h.avgCost = h.qty > 0 ? h.cost / h.qty : NaN;
  }
  return [...map.values()];
}

// quotes: { [coin]: { price, change24h } } in the report currency; change24h in percent.
export function valuate(holdings, quotes) {
  const rows = holdings.map(h => {
    const q = quotes[h.coin];
    const price = q?.price ?? NaN;
    const value = h.qty > 0 ? h.qty * price : 0;
    const pnl = value - h.cost;
    const ch = q?.change24h;
    // Value 24 hours ago at the same quantity: value / (1 + change).
    const dayChange = h.qty > 0 && Number.isFinite(ch) ? value - value / (1 + ch / 100) : 0;
    return {
      ...h, price, value, pnl,
      pnlPct: h.cost > 0 ? (pnl / h.cost) * 100 : NaN,
      dayChange,
      totalPnl: pnl + h.realized
    };
  });
  const open = rows.filter(r => r.qty > 0);
  // A coin without a price is left out of value and profit (and listed in missingPrice).
  const priced = open.filter(r => Number.isFinite(r.price));
  const sum = (list, k) => list.reduce((s, r) => s + r[k], 0);
  const value = sum(priced, 'value');
  const pricedCost = sum(priced, 'cost');
  const dayChange = sum(priced, 'dayChange');
  const totals = {
    value,
    cost: sum(open, 'cost'),
    unrealized: value - pricedCost,
    unrealizedPct: pricedCost > 0 ? ((value - pricedCost) / pricedCost) * 100 : NaN,
    realized: sum(rows, 'realized'),
    invested: sum(rows, 'invested'),
    fees: sum(rows, 'fees'),
    dayChange,
    dayChangePct: value - dayChange > 0 ? (dayChange / (value - dayChange)) * 100 : NaN,
    missingPrice: open.filter(r => !Number.isFinite(r.price)).map(r => r.coin)
  };
  for (const r of rows) r.share = value > 0 && Number.isFinite(r.value) ? (r.value / value) * 100 : NaN;
  rows.sort((a, b) => (b.qty > 0) - (a.qty > 0) || (b.value || 0) - (a.value || 0) || a.symbol.localeCompare(b.symbol));
  return { rows, totals };
}
