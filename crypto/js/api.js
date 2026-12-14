// CoinGecko client. The free public API needs no account but allows only a few requests a
// minute, so requests go out one at a time with a gap between them, identical requests share
// one fetch, and every answer is cached in localStorage. When the network fails or the API
// says "too many requests", the last cached answer is returned marked stale, so the app keeps
// working offline with the data it saw last.

export const DEFAULT_BASE = 'https://api.coingecko.com/api/v3';
const PREFIX = 'biheng:cache:';
const MAX_ENTRIES = 80;

export class ApiError extends Error {
  constructor(kind, message, status) {
    super(message);
    this.kind = kind;       // 'network' | 'rate' | 'http' | 'timeout'
    this.status = status;
  }
}

export function createApi({
  fetch: fetchFn = (...a) => globalThis.fetch(...a),
  storage = globalThis.localStorage,
  now = () => Date.now(),
  base = DEFAULT_BASE,
  key = '',
  gap = 1200,
  timeout = 15000,
  wait = ms => new Promise(r => setTimeout(r, ms))
} = {}) {
  const memory = new Map();
  const inflight = new Map();
  let queue = Promise.resolve();
  let lastSent = -Infinity;
  let blockedUntil = 0;

  const api = {
    get base() { return base; },
    setBase(b) { base = (b || DEFAULT_BASE).replace(/\/+$/, ''); },
    setKey(k) { key = (k || '').trim(); },
    url(path, params = {}) {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, v);
      // The demo key goes in the query string: a custom header would need a CORS preflight.
      if (key) q.set('x_cg_demo_api_key', key);
      const qs = q.toString();
      return base + path + (qs ? '?' + qs : '');
    },
    // Returns { data, at, stale, error? }. Throws only when there is nothing cached to fall back on.
    // pick(data) keeps only what the app uses, so less goes into the cache.
    async get(path, params, { maxAge = 60000, pick } = {}) {
      const url = api.url(path, params);
      const ck = cacheKey(path, params);
      const cached = read(ck);
      if (cached && now() - cached.at < maxAge) return { data: cached.data, at: cached.at, stale: false };
      try {
        const raw = await send(url);
        const data = pick ? pick(raw) : raw;
        write(ck, data);
        return { data, at: now(), stale: false };
      } catch (error) {
        if (cached) return { data: cached.data, at: cached.at, stale: true, error };
        throw error;
      }
    },
    cached(path, params) {
      return read(cacheKey(path, params));
    },
    clearCache() {
      memory.clear();
      for (const k of keys()) storage?.removeItem(k);
    },

    markets(vs, { ids, page = 1, perPage = 100 } = {}, opts) {
      return api.get('/coins/markets', {
        vs_currency: vs, ids: ids?.join(','), order: 'market_cap_desc',
        per_page: perPage, page, sparkline: 'true', price_change_percentage: '1h,24h,7d'
      }, opts);
    },
    chart(id, vs, days, opts) {
      return api.get(`/coins/${encodeURIComponent(id)}/market_chart`, { vs_currency: vs, days }, { ...opts, pick: d => ({ prices: Array.isArray(d?.prices) ? d.prices : [] }) });
    },
    search(query) {
      return api.get('/search', { query }, { maxAge: 3600000 });
    },
    global() {
      return api.get('/global', {}, { maxAge: 300000 });
    },
    rates() {
      return api.get('/exchange_rates', {}, { maxAge: 3600000 });
    }
  };

  // The cache key leaves out the API key and base, so changing them keeps the cached data.
  function cacheKey(path, params = {}) {
    const q = Object.entries(params).filter(([, v]) => v !== undefined && v !== '').sort().map(([k, v]) => `${k}=${v}`).join('&');
    return PREFIX + path + '?' + q;
  }
  function keys() {
    const out = [];
    if (!storage) return out;
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k?.startsWith(PREFIX)) out.push(k);
    }
    return out;
  }
  function read(ck) {
    if (memory.has(ck)) return memory.get(ck);
    try {
      const raw = storage?.getItem(ck);
      if (!raw) return null;
      const v = JSON.parse(raw);
      memory.set(ck, v);
      return v;
    } catch { return null; }
  }
  function write(ck, data) {
    const entry = { at: now(), data };
    memory.set(ck, entry);
    if (!storage) return;
    const raw = JSON.stringify(entry);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        storage.setItem(ck, raw);
        prune(MAX_ENTRIES);
        return;
      } catch {
        // Storage full: drop the oldest half of the cache and try again.
        prune(Math.floor(keys().length / 2));
      }
    }
  }
  function prune(limit) {
    const all = keys();
    if (all.length <= limit) return;
    const aged = all.map(k => {
      try { return [k, JSON.parse(storage.getItem(k)).at || 0]; } catch { return [k, 0]; }
    }).sort((a, b) => a[1] - b[1]);
    for (const [k] of aged.slice(0, all.length - limit)) { storage.removeItem(k); memory.delete(k); }
  }

  function send(url) {
    if (inflight.has(url)) return inflight.get(url);
    const p = (queue = queue.catch(() => {}).then(async () => {
      if (now() < blockedUntil) throw new ApiError('rate', '请求太频繁，行情服务让我们稍等一会儿');
      const delay = lastSent + gap - now();
      if (delay > 0) await wait(delay);
      lastSent = now();
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), timeout) : null;
      let res;
      try {
        res = await fetchFn(url, { signal: ctrl?.signal, headers: { accept: 'application/json' } });
      } catch (e) {
        if (e?.name === 'AbortError') throw new ApiError('timeout', '行情服务没有响应');
        throw new ApiError('network', '连不上行情服务');
      } finally {
        if (timer) clearTimeout(timer);
      }
      if (res.status === 429) {
        const after = Number(res.headers?.get?.('retry-after'));
        blockedUntil = now() + (after > 0 ? after * 1000 : 60000);
        throw new ApiError('rate', '请求太频繁，行情服务让我们稍等一会儿', 429);
      }
      if (!res.ok) throw new ApiError('http', `行情服务出错（${res.status}）`, res.status);
      return res.json();
    }));
    inflight.set(url, p);
    p.finally(() => inflight.delete(url)).catch(() => {});
    return p;
  }

  return api;
}
