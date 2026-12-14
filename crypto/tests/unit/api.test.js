import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApi, ApiError } from '../../js/api.js';

function memoryStorage() {
  const m = new Map();
  return {
    get length() { return m.size; },
    key: i => [...m.keys()][i] ?? null,
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
    map: m
  };
}
const json = (body, status = 200, headers = {}) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: k => headers[k.toLowerCase()] ?? null },
  json: async () => body
});

function setup(responder) {
  let clock = 1_000_000;
  const calls = [];
  const storage = memoryStorage();
  const api = createApi({
    fetch: async url => { calls.push(url); return responder(url, calls.length); },
    storage,
    now: () => clock,
    wait: async ms => { clock += ms; },
    gap: 1000
  });
  return { api, calls, storage, tick: ms => { clock += ms; }, get clock() { return clock; } };
}

test('builds CoinGecko URLs, with the demo key in the query string', () => {
  const { api } = setup(() => json([]));
  assert.equal(api.url('/coins/markets', { vs_currency: 'cny', ids: undefined }), 'https://api.coingecko.com/api/v3/coins/markets?vs_currency=cny');
  api.setKey(' CG-abc ');
  api.setBase('https://proxy.example/api/v3/');
  assert.equal(api.url('/search', { query: 'pepe' }), 'https://proxy.example/api/v3/search?query=pepe&x_cg_demo_api_key=CG-abc');
  api.setBase('');
  assert.equal(api.base, 'https://api.coingecko.com/api/v3');
});

test('answers from cache while fresh, refetches when old', async () => {
  const t = setup((url, n) => json({ n }));
  const a = await t.api.get('/global', {}, { maxAge: 60000 });
  const b = await t.api.get('/global', {}, { maxAge: 60000 });
  assert.equal(t.calls.length, 1);
  assert.deepEqual(b.data, { n: 1 });
  assert.equal(a.stale, false);
  t.tick(61000);
  const c = await t.api.get('/global', {}, { maxAge: 60000 });
  assert.deepEqual(c.data, { n: 2 });
  assert.ok(t.storage.map.has('biheng:cache:/global?'));
});

test('identical requests in flight share one fetch; requests are spaced out', async () => {
  const t = setup(url => json({ url }));
  const start = t.clock;
  const [a, b, c] = await Promise.all([
    t.api.get('/search', { query: 'a' }),
    t.api.get('/search', { query: 'a' }),
    t.api.get('/search', { query: 'b' })
  ]);
  assert.equal(t.calls.length, 2);
  assert.deepEqual(a.data, b.data);
  assert.notDeepEqual(a.data, c.data);
  assert.ok(t.clock - start >= 1000, 'second request waited for the gap');
});

test('when the network fails, the last cached answer comes back marked stale', async () => {
  let down = false;
  const t = setup(() => { if (down) throw new TypeError('Failed to fetch'); return json({ ok: 1 }); });
  await t.api.get('/global', {}, { maxAge: 1000 });
  down = true;
  t.tick(5000);
  const r = await t.api.get('/global', {}, { maxAge: 1000 });
  assert.equal(r.stale, true);
  assert.deepEqual(r.data, { ok: 1 });
  assert.equal(r.error.kind, 'network');
  // nothing cached: the error is thrown
  await assert.rejects(t.api.get('/exchange_rates', {}), e => e instanceof ApiError && e.kind === 'network');
});

test('429 blocks further requests until Retry-After has passed', async () => {
  const t = setup((url, n) => (n === 1 ? json({}, 429, { 'retry-after': '30' }) : json({ fine: true })));
  await assert.rejects(t.api.get('/global', {}), e => e.kind === 'rate');
  t.tick(10000);
  await assert.rejects(t.api.get('/global', {}), e => e.kind === 'rate');
  assert.equal(t.calls.length, 1, 'no request while blocked');
  t.tick(25000);
  const r = await t.api.get('/global', {});
  assert.deepEqual(r.data, { fine: true });
  // other HTTP errors carry their status
  const u = setup(() => json({}, 500));
  await assert.rejects(u.api.get('/global', {}), e => e.kind === 'http' && e.status === 500);
});

test('the cache survives a reload and is pruned when storage is full', async () => {
  const t = setup(() => json({ v: 1 }));
  await t.api.get('/coins/markets', { vs_currency: 'cny', page: 1 });
  const again = createApi({ storage: t.storage, fetch: () => { throw new Error('no network'); }, now: () => t.clock });
  assert.deepEqual(again.cached('/coins/markets', { page: 1, vs_currency: 'cny' }).data, { v: 1 });

  const storage = memoryStorage();
  let writes = 0;
  const real = storage.setItem;
  storage.setItem = (k, v) => { if (++writes % 5 === 0) throw new Error('QuotaExceededError'); real(k, v); };
  const p = createApi({ storage, fetch: async () => json({ x: 1 }), wait: async () => {}, gap: 0 });
  for (let i = 0; i < 12; i++) await p.get('/search', { query: 'q' + i });
  assert.ok(storage.map.size > 0 && storage.map.size <= 12);
  p.clearCache();
  assert.equal(storage.map.size, 0);
});
