// A fake CoinGecko for the browser tests: page.route answers every api.coingecko.com request
// with made-up but well-formed data, so the tests never touch the network and always see the
// same numbers. Prices are in USD and converted with fixed exchange rates.

export const FX = { usd: 1, cny: 7.2, eur: 0.9, hkd: 7.8, jpy: 150 };

// id, symbol, name, USD price, 24h change %
export const COINS = [
  ['bitcoin', 'btc', 'Bitcoin', 60000, 2.5],
  ['ethereum', 'eth', 'Ethereum', 3000, -1.2],
  ['tether', 'usdt', 'Tether', 1, 0.01],
  ['binancecoin', 'bnb', 'BNB', 600, 0.8],
  ['solana', 'sol', 'Solana', 150, 6.4],
  ['ripple', 'xrp', 'XRP', 0.6, -3.3],
  ['usd-coin', 'usdc', 'USDC', 1, 0],
  ['dogecoin', 'doge', 'Dogecoin', 0.15, 12.1],
  ['cardano', 'ada', 'Cardano', 0.45, -0.4],
  ['tron', 'trx', 'TRON', 0.12, 1.1],
  ['chainlink', 'link', 'Chainlink', 15, -7.9],
  ['avalanche-2', 'avax', 'Avalanche', 30, 3.2],
  ['polkadot', 'dot', 'Polkadot', 6, -2.2],
  ['litecoin', 'ltc', 'Litecoin', 80, 0.5],
  ['shiba-inu', 'shib', 'Shiba Inu', 0.0000201, 4.4],
  ['uniswap', 'uni', 'Uniswap', 8, -4.1],
  ['stellar', 'xlm', 'Stellar', 0.1, 0.9],
  ['monero', 'xmr', 'Monero', 160, 1.7],
  ['cosmos', 'atom', 'Cosmos Hub', 7, -0.8],
  ['near', 'near', 'NEAR Protocol', 5, 2.9]
];
// Found by search and by ids=, but not in the top list.
export const EXTRA = [['pepe', 'pepe', 'Pepe', 0.0000101, -9.5]];

const DAY = 86400000;
const all = () => [...COINS, ...EXTRA];

function marketRow([id, symbol, name, usd, ch], rank, vs, factor = 1) {
  const k = FX[vs] * factor;
  const price = usd * k;
  const supply = 1e9 / Math.sqrt(usd);
  const spark = Array.from({ length: 168 }, (_, i) => price * (1 + 0.04 * Math.sin(i / 12 + rank) - 0.0003 * (167 - i) * Math.sign(ch || 1)));
  return {
    id, symbol, name, image: '',
    current_price: price,
    market_cap: price * supply, market_cap_rank: rank,
    fully_diluted_valuation: price * supply * 1.2,
    total_volume: price * supply * 0.05,
    high_24h: price * 1.03, low_24h: price * 0.96,
    price_change_percentage_24h: ch,
    price_change_percentage_24h_in_currency: ch,
    price_change_percentage_7d_in_currency: ch * 1.5 - 1,
    circulating_supply: supply, max_supply: id === 'bitcoin' ? 21e6 : null,
    ath: price * 1.25, ath_change_percentage: -20, ath_date: '2025-10-06T00:00:00.000Z',
    sparkline_in_7d: { price: spark }
  };
}

// The price path behind market_chart: a gentle wave that ends exactly at the current price.
export function pricePath(usd, vs, n, i) {
  const k = FX[vs];
  const t = (n - 1 - i);   // steps before now
  return usd * k * (1 + 0.15 * Math.sin(t / 9) + t * 0.002 * Math.cos(t / 40));
}

export function chartPrices(id, vs, days, now) {
  const c = all().find(x => x[0] === id);
  if (!c) return null;
  const step = days <= 1 ? 5 * 60000 : days <= 90 ? 3600000 : DAY;
  const n = Math.round((days * DAY) / step) + 1;
  // Daily points sit on midnight UTC like CoinGecko's; the last one is "now".
  const end = step === DAY ? Math.floor(now / DAY) * DAY : now;
  return Array.from({ length: n }, (_, i) => [end - (n - 1 - i) * step, pricePath(c[3], vs, n, i)]);
}

export async function mockApi(page, opts = {}) {
  // Change state.offline / state.rateLimit / state.factor (price multiplier) during a test.
  const state = { requests: [], offline: !!opts.offline, rateLimit: !!opts.rateLimit, now: opts.now, factor: 1 };
  await page.route('https://api.coingecko.com/**', async route => {
    const url = new URL(route.request().url());
    state.requests.push(url.pathname.replace('/api/v3', '') + url.search);
    if (state.offline) return route.abort('internetdisconnected');
    if (state.rateLimit) return route.fulfill({ status: 429, headers: { 'retry-after': '60', 'access-control-allow-origin': '*' }, body: '{}' });
    const p = url.searchParams;
    const path = url.pathname.replace('/api/v3', '');
    const vs = p.get('vs_currency') || 'usd';
    let body;
    if (path === '/coins/markets') {
      const ids = p.get('ids')?.split(',');
      const list = ids ? all().filter(c => ids.includes(c[0])) : COINS.slice(0, Number(p.get('per_page') || 100));
      body = list.map(c => marketRow(c, all().indexOf(c) + 1, vs, state.factor));
    } else if (/^\/coins\/[^/]+\/market_chart$/.test(path)) {
      const prices = chartPrices(decodeURIComponent(path.split('/')[2]), vs, Number(p.get('days')), state.now ?? Date.now());
      if (!prices) return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: '{"error":"coin not found"}' });
      body = { prices, market_caps: [], total_volumes: [] };
    } else if (path === '/search') {
      const q = (p.get('query') || '').toLowerCase();
      body = { coins: all().filter(c => c[0].includes(q) || c[1].includes(q) || c[2].toLowerCase().includes(q)).map(c => ({ id: c[0], symbol: c[1].toUpperCase(), name: c[2], market_cap_rank: all().indexOf(c) + 1, thumb: '', large: '' })) };
    } else if (path === '/global') {
      body = { data: {
        total_market_cap: Object.fromEntries(Object.entries(FX).map(([c, k]) => [c, 2.4e12 * k])),
        total_volume: Object.fromEntries(Object.entries(FX).map(([c, k]) => [c, 9e10 * k])),
        market_cap_percentage: { btc: 55.4, eth: 12.1 },
        market_cap_change_percentage_24h_usd: 1.8
      } };
    } else if (path === '/exchange_rates') {
      body = { rates: { btc: { name: 'Bitcoin', unit: 'BTC', value: 1, type: 'crypto' }, ...Object.fromEntries(Object.entries(FX).map(([c, k]) => [c, { name: c, unit: c, value: 60000 * k, type: 'fiat' }])) } };
    } else {
      return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
    }
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  });
  return state;
}

export const usdPrice = id => all().find(c => c[0] === id)[3];
