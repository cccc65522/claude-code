// Number and time formatting for prices, money, quantities and percentages.
// Every formatter returns '—' for a value that is not a finite number, so a missing price
// or exchange rate shows as a dash instead of NaN.

export const CURRENCIES = {
  cny: { symbol: '¥', name: '人民币' },
  usd: { symbol: '$', name: '美元' },
  hkd: { symbol: 'HK$', name: '港币' },
  eur: { symbol: '€', name: '欧元' },
  jpy: { symbol: 'JP¥', name: '日元' }
};

const DASH = '—';
const nf = new Map();
function numberFormat(min, max) {
  const key = min + ':' + max;
  if (!nf.has(key)) nf.set(key, new Intl.NumberFormat('zh-CN', { minimumFractionDigits: min, maximumFractionDigits: max }));
  return nf.get(key);
}

export const ok = v => typeof v === 'number' && Number.isFinite(v);

// Decimals a price needs: cents above 1, then enough to show four significant digits.
export function priceDigits(v) {
  const a = Math.abs(v);
  if (!a || a >= 1) return 2;
  if (a >= 0.01) return 4;
  return Math.min(12, Math.ceil(-Math.log10(a)) + 3);
}

export function fmtNum(v, digits = 2, minDigits = digits) {
  if (!ok(v)) return DASH;
  return numberFormat(Math.min(minDigits, digits), digits).format(v);
}

function withSymbol(v, cur, body) {
  const sym = CURRENCIES[cur]?.symbol ?? '';
  return (v < 0 ? '-' : '') + sym + body;
}

export function fmtPrice(v, cur) {
  if (!ok(v)) return DASH;
  return withSymbol(v, cur, fmtNum(Math.abs(v), priceDigits(v)));
}

// Totals: cents, but small amounts keep their significant digits.
export function fmtMoney(v, cur) {
  if (!ok(v)) return DASH;
  const a = Math.abs(v);
  const d = a > 0 && a < 1 ? priceDigits(a) : 2;
  return withSymbol(v, cur, fmtNum(a, d, 2));
}

export function fmtSignedMoney(v, cur) {
  if (!ok(v)) return DASH;
  return (v > 0 ? '+' : '') + fmtMoney(v, cur);
}

// Large amounts in 万 / 亿 / 万亿, the units Chinese readers use.
export function fmtCompact(v, cur) {
  if (!ok(v)) return DASH;
  const a = Math.abs(v);
  const units = [[1e12, '万亿'], [1e8, '亿'], [1e4, '万']];
  for (const [n, u] of units) {
    if (a >= n) return withSymbol(v, cur, fmtNum(a / n, 2) + u);
  }
  return fmtMoney(v, cur);
}

export function fmtPct(v, { sign = true, digits = 2 } = {}) {
  if (!ok(v)) return DASH;
  const s = sign && v > 0 ? '+' : '';
  return s + fmtNum(v, digits) + '%';
}

// Coin quantities: up to 8 decimals with trailing zeros dropped.
export function fmtQty(v) {
  if (!ok(v)) return DASH;
  const a = Math.abs(v);
  const d = a >= 1000 ? 4 : a >= 1 ? 6 : 8;
  return fmtNum(v, Math.max(d, a > 0 && a < 1e-8 ? 12 : 0), 0);
}

const pad = n => String(n).padStart(2, '0');
export function fmtDate(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function fmtDateTime(ts) {
  const d = new Date(ts);
  return `${fmtDate(ts)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
// Within the current year the year is left out: "03-09 07:05".
export function fmtShortDateTime(ts, now = Date.now()) {
  const full = fmtDateTime(ts);
  return new Date(ts).getFullYear() === new Date(now).getFullYear() ? full.slice(5) : full;
}
export function fmtClock(ts) {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// "3 分钟前" style age of a timestamp.
export function fmtAge(ts, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return '刚刚';
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  return `${Math.floor(s / 86400)} 天前`;
}

// Value for <input type="datetime-local"> in local time, and back.
export function toLocalInput(ts) {
  const d = new Date(ts);
  return `${fmtDate(ts)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function fromLocalInput(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(String(s).trim());
  if (!m) return NaN;
  return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).getTime();
}

// Parse a number the user typed: accepts commas, full-width digits and a trailing %.
export function parseNum(s) {
  if (typeof s === 'number') return s;
  const t = String(s ?? '')
    .replace(/[０-９．]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[,，\s%]/g, '');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return NaN;
  return Number(t);
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
