// Everything the user owns (settings, watchlist, transactions, alerts) lives in one
// localStorage entry. Market data is cached separately by api.js and can be thrown away.

const KEY = 'biheng:data';
const VERSION = 1;

export function defaults() {
  return {
    version: VERSION,
    settings: {
      currency: 'cny',
      colors: 'red-up',    // 'red-up' (红涨绿跌) or 'green-up' (绿涨红跌)
      method: 'avg',       // cost basis: 'avg' or 'fifo'
      apiKey: '',
      apiBase: '',
      refresh: 60          // seconds between automatic refreshes, 0 = off
    },
    watch: ['bitcoin', 'ethereum'],
    coins: {},             // id -> { symbol, name, image }, for coins outside the loaded top list
    txs: [],
    alerts: [],
    nextId: 1
  };
}

export function normalize(raw) {
  const d = defaults();
  if (!raw || typeof raw !== 'object') return d;
  const out = { ...d, ...raw, settings: { ...d.settings, ...(raw.settings || {}) } };
  out.watch = Array.isArray(raw.watch) ? raw.watch.filter(x => typeof x === 'string') : d.watch;
  out.coins = raw.coins && typeof raw.coins === 'object' ? raw.coins : {};
  out.txs = Array.isArray(raw.txs) ? raw.txs.filter(t => t && t.coin && Number.isFinite(t.qty)) : [];
  out.alerts = Array.isArray(raw.alerts) ? raw.alerts.filter(a => a && a.coin) : [];
  const maxId = Math.max(0, ...out.txs.map(t => t.id || 0), ...out.alerts.map(a => a.id || 0));
  out.nextId = Math.max(Number(raw.nextId) || 1, maxId + 1);
  out.version = VERSION;
  return out;
}

export function load(storage = globalThis.localStorage) {
  try {
    return normalize(JSON.parse(storage.getItem(KEY)));
  } catch {
    return defaults();
  }
}

export function save(data, storage = globalThis.localStorage) {
  try {
    storage.setItem(KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function exportJSON(data) {
  return JSON.stringify({ app: '币衡', exported: new Date().toISOString(), ...data }, null, 2);
}

export function importJSON(text) {
  const raw = JSON.parse(text);
  if (!raw || (raw.app !== '币衡' && !Array.isArray(raw.txs))) throw new Error('这不是币衡导出的数据文件');
  const { app, exported, ...rest } = raw;
  return normalize(rest);
}
