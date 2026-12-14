// Dollar-cost averaging backtest: buy a fixed amount every day, week or month over a past
// period, and compare with putting the same total in at once on the first day.
// prices is [[timestamp ms, price], ...] sorted by time (CoinGecko market_chart's "prices").

const DAY = 86400000;

// The dates to buy on, from start to end inclusive. Months keep the day of month,
// falling back to the month's last day (31 Jan → 28/29 Feb → 31 Mar).
export function schedule(start, end, every) {
  const out = [];
  if (!(end >= start)) return out;
  if (every === 'month') {
    const s = new Date(start);
    const day = s.getDate();
    for (let i = 0; ; i++) {
      const y = s.getFullYear(), m = s.getMonth() + i;
      const last = new Date(y, m + 1, 0).getDate();
      const t = new Date(y, m, Math.min(day, last), s.getHours(), s.getMinutes()).getTime();
      if (t > end) break;
      out.push(t);
    }
    return out;
  }
  const step = every === 'week' ? 7 * DAY : DAY;
  for (let t = start; t <= end; t += step) out.push(t);
  return out;
}

// The first price at or after t, if it is within a day and a half (a missing day is skipped).
export function priceAt(prices, t) {
  let lo = 0, hi = prices.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (prices[mid][0] < t) lo = mid + 1; else hi = mid;
  }
  const p = prices[lo];
  return p && p[0] - t <= 1.5 * DAY ? p : null;
}

export function backtest({ prices, amount, every = 'week', start, end, feePct = 0 }) {
  if (!prices?.length || !(amount > 0)) return null;
  const last = prices.filter(p => p[0] <= end).at(-1);
  if (!last) return null;
  const finalPrice = last[1];
  const feeRate = Math.max(0, feePct) / 100;

  const buys = [];
  let invested = 0, qty = 0;
  for (const t of schedule(start, end, every)) {
    const p = priceAt(prices, t);
    if (!p || p[0] > last[0]) continue;
    const got = (amount * (1 - feeRate)) / p[1];
    invested += amount;
    qty += got;
    buys.push({ time: p[0], price: p[1], qty: got, spent: amount, invested, holding: qty });
  }
  if (!buys.length) return null;

  // Daily curve of money put in and what it was worth.
  const series = [];
  let bi = 0, inv = 0, q = 0, worstPct = 0, worstTime = null;
  for (const [t, price] of prices) {
    if (t < buys[0].time || t > last[0]) continue;
    while (bi < buys.length && buys[bi].time <= t) { inv = buys[bi].invested; q = buys[bi].holding; bi++; }
    const value = q * price;
    series.push({ time: t, invested: inv, value, price });
    const pct = (value / inv - 1) * 100;
    if (pct < worstPct) { worstPct = pct; worstTime = t; }
  }

  const value = qty * finalPrice;
  const lumpQty = (invested * (1 - feeRate)) / buys[0].price;
  const lumpValue = lumpQty * finalPrice;
  for (const p of series) p.lump = lumpQty * p.price;
  return {
    buys, series, invested, qty, value, finalPrice,
    finalTime: last[0],
    avgCost: invested / qty,
    profit: value - invested,
    roi: (value / invested - 1) * 100,
    worstPct, worstTime,
    lump: { qty: lumpQty, value: lumpValue, profit: lumpValue - invested, roi: (lumpValue / invested - 1) * 100, price: buys[0].price }
  };
}
