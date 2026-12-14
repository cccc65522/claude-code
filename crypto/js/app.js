// 币衡: crypto market, portfolio ledger, DCA backtest and price alerts.
// State lives here; each view has shell() (drawn when the view opens) and update() (redrawn
// when market data refreshes), so a refresh never wipes what the user is typing.

import { createApi, DEFAULT_BASE } from './api.js';
import { load, save, defaults, exportJSON, importJSON } from './store.js';
import { computeHoldings, valuate, validateTx, TYPES, sortTxs } from './ledger.js';
import { backtest } from './dca.js';
import { checkAlerts, describeAlert, KINDS } from './alerts.js';
import { toCSV, importCSV } from './csv.js';
import { lineChart, sparkline, donut } from './chart.js';
import * as F from './format.js';
import { $, $$, toast, openDialog, closeDialog, confirmDialog, ICONS, avatar, download, pickFile, coinPicker } from './ui.js';

const { esc } = F;
const VIEWS = { market: '行情', portfolio: '持仓', dca: '定投', alerts: '提醒', settings: '设置' };

let data = load();
const api = createApi({ key: data.settings.apiKey });
api.setBase(data.settings.apiBase);

const S = {
  view: 'market',
  markets: [], byId: new Map(), extra: {}, marketsAt: 0, stale: false, error: null, loading: false,
  global: null, rates: null,
  tab: 'all', sort: 'rank', query: '', remote: null,
  detail: null,     // { id, days, chart }
  dca: { coin: null, amount: 500, every: 'week', days: 365, fee: 0.1, result: null, running: false },
  generation: 0
};

// ---------- helpers ----------

const cur = () => data.settings.currency;
const price = v => F.fmtPrice(v, cur());
const money = v => F.fmtMoney(v, cur());
const signed = v => F.fmtSignedMoney(v, cur());
const dir = v => (!Number.isFinite(v) || v === 0 ? 'flat' : v > 0 ? 'up' : 'down');
const change24 = m => m?.price_change_percentage_24h_in_currency ?? m?.price_change_percentage_24h;
const supply = v => F.fmtCompact(v, '').replace(/\.00(?=万|亿)/, '');

function persist() {
  if (!save(data)) toast('浏览器存储空间不足，刚才的修改没能保存', 'error');
}
const newId = () => data.nextId++;

function market(id) {
  return S.byId.get(id) || S.extra[id] || null;
}
function meta(id) {
  const m = market(id);
  if (m) return { id, symbol: m.symbol, name: m.name, image: m.image, market_cap_rank: m.market_cap_rank };
  const c = data.coins[id];
  return c ? { id, ...c } : { id, symbol: id, name: id, image: '' };
}
function remember(c) {
  if (!c?.id) return;
  data.coins[c.id] = { symbol: c.symbol, name: c.name, image: c.image || c.large || c.thumb || '' };
}
function knownCoins() {
  const out = new Map();
  const add = (id, m) => { if (m && !out.has(id)) out.set(id, { id, symbol: m.symbol, name: m.name, image: m.image, market_cap_rank: m.market_cap_rank }); };
  // Coins the user holds or watches come first: they are the likeliest picks.
  for (const id of [...new Set([...sortTxs(data.txs).reverse().map(t => t.coin), ...data.watch])]) add(id, market(id) || data.coins[id]);
  for (const m of S.markets) add(m.id, m);
  for (const m of Object.values(S.extra)) add(m.id, m);
  for (const [id, c] of Object.entries(data.coins)) add(id, c);
  return [...out.values()];
}
async function searchCoins(q) {
  const r = await api.search(q);
  return (r.data.coins || []).map(c => ({ id: c.id, symbol: (c.symbol || '').toLowerCase(), name: c.name, image: c.large || c.thumb, market_cap_rank: c.market_cap_rank }));
}
function quotes() {
  const q = {};
  for (const m of [...S.markets, ...Object.values(S.extra)]) q[m.id] = { price: m.current_price, change24h: change24(m) };
  return q;
}
// Converts one unit of currency c into the display currency, using CoinGecko's BTC-based rates.
function rate(c) {
  c = (c || cur()).toLowerCase();
  if (c === cur()) return 1;
  const r = S.rates;
  return r?.[c]?.value && r?.[cur()]?.value ? r[cur()].value / r[c].value : NaN;
}
const needsRates = () => data.txs.some(t => t.currency !== cur()) || data.alerts.some(a => a.currency !== cur() && !a.done);

function portfolio() {
  const holdings = computeHoldings(data.txs, { method: data.settings.method, rate });
  return valuate(holdings, quotes());
}

// ---------- data refresh ----------

function setMarkets(list, at, stale) {
  S.markets = Array.isArray(list) ? list : [];
  S.byId = new Map(S.markets.map(m => [m.id, m]));
  S.marketsAt = at;
  S.stale = stale;
}

// Show whatever is cached for this currency straight away, before the network answers.
function loadCached() {
  const c = api.cached('/coins/markets', marketParams());
  setMarkets(c?.data || [], c?.at || 0, true);
  const ids = extraIds();
  const e = ids.length ? api.cached('/coins/markets', marketParams(ids)) : null;
  S.extra = Object.fromEntries((e?.data || []).map(m => [m.id, m]));
  S.global = api.cached('/global', {})?.data?.data || null;
  S.rates = api.cached('/exchange_rates', {})?.data?.rates || null;
}
function marketParams(ids) {
  return {
    vs_currency: cur(), ids: ids?.join(','), order: 'market_cap_desc', per_page: ids ? 250 : 100,
    page: 1, sparkline: 'true', price_change_percentage: '1h,24h,7d'
  };
}
function extraIds() {
  const want = new Set([...data.watch, ...data.txs.map(t => t.coin), ...data.alerts.map(a => a.coin)]);
  if (S.detail) want.add(S.detail.id);
  return [...want].filter(id => !S.byId.has(id)).sort();
}

async function refresh({ force = false } = {}) {
  const gen = ++S.generation;
  const maxAge = force ? 0 : 50000;
  S.loading = true;
  drawStatus();
  try {
    const r = await api.markets(cur(), {}, { maxAge });
    if (gen !== S.generation) return;
    setMarkets(r.data, r.at, r.stale);
    S.error = r.error || null;
  } catch (e) {
    if (gen !== S.generation) return;
    S.error = e;
  }
  const ids = extraIds();
  if (ids.length) {
    try {
      const r = await api.markets(cur(), { ids, perPage: 250 }, { maxAge });
      if (gen !== S.generation) return;
      S.extra = Object.fromEntries(r.data.map(m => [m.id, m]));
    } catch { /* keep what we had */ }
  }
  if (needsRates()) {
    try { S.rates = (await api.rates()).data.rates; } catch { /* conversions show as — */ }
  }
  if (S.view === 'market') {
    try { S.global = (await api.global()).data.data; } catch { /* the bar just stays hidden */ }
  }
  if (gen !== S.generation) return;
  S.loading = false;
  runAlerts();
  drawStatus();
  update();
}

let timer = null;
function schedule() {
  clearInterval(timer);
  const s = Number(data.settings.refresh);
  if (s > 0) timer = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, s * 1000);
}
document.addEventListener('visibilitychange', () => {
  const s = Number(data.settings.refresh) || 60;
  if (document.visibilityState === 'visible' && Date.now() - S.marketsAt > s * 1000) refresh();
});

function drawStatus() {
  const el = $('#status');
  let text = '', cls = '';
  if (S.loading) text = S.markets.length ? '更新中…' : '正在获取行情…';
  else if (!S.markets.length && S.error) { text = '无法获取行情'; cls = 'bad'; }
  else if (S.stale || S.error) {
    text = `${S.error?.kind === 'rate' ? '请求太频繁' : '离线'} · ${F.fmtAge(S.marketsAt)}的数据`;
    cls = 'warn';
  } else if (S.marketsAt) text = `更新于 ${F.fmtClock(S.marketsAt)}`;
  el.textContent = text;
  el.className = 'status ' + cls;
  $('#refresh').classList.toggle('spin', S.loading);
  el.title = S.error?.message || '';
}

// ---------- alerts ----------

function runAlerts() {
  const fired = checkAlerts(data.alerts, quotes(), rate);
  if (!fired.length) return;
  for (const f of fired) {
    f.alert.done = Date.now();
    f.alert.firedPrice = f.price;
    f.alert.firedCurrency = cur();
    const msg = `${describeAlert(f.alert)}：现价 ${price(f.price)}（24 小时 ${F.fmtPct(f.change24h)}）`;
    toast('🔔 ' + msg, 'alert', 8000);
    notify('币衡价格提醒', msg);
  }
  persist();
}
async function notify(title, body) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(title, { body, icon: 'icons/icon-192.png', tag: 'biheng-' + Date.now() });
    else new Notification(title, { body });
  } catch { /* in-app toast already shown */ }
}

// ---------- routing ----------

function go(view) {
  if (!VIEWS[view]) view = 'market';
  S.view = view;
  if (location.hash !== '#' + view) history.replaceState(null, '', '#' + view);
  $$('#tabs [data-view]').forEach(b => b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false'));
  document.title = `${VIEWS[view]} · 币衡`;
  const v = $('#view');
  v.dataset.view = view;
  v.innerHTML = views[view].shell();
  views[view].mount?.();
  update();
  if (view === 'market' && !S.global) api.global().then(r => { S.global = r.data.data; update(); }).catch(() => {});
}
function update() {
  views[S.view].update?.();
  if (S.detail && $('#detail').open) drawDetailQuote();
  $$('.picker').forEach(p => p._refresh?.());
}

// ---------- 行情 ----------

const SORTS = {
  rank: ['市值排名', (a, b) => (a.market_cap_rank ?? 1e9) - (b.market_cap_rank ?? 1e9)],
  gain: ['24h 涨幅', (a, b) => (change24(b) ?? -1e9) - (change24(a) ?? -1e9)],
  loss: ['24h 跌幅', (a, b) => (change24(a) ?? 1e9) - (change24(b) ?? 1e9)],
  volume: ['成交额', (a, b) => (b.total_volume ?? 0) - (a.total_volume ?? 0)],
  price: ['价格', (a, b) => (b.current_price ?? 0) - (a.current_price ?? 0)]
};

function marketRows() {
  const q = S.query.trim().toLowerCase();
  let list = S.tab === 'watch' ? data.watch.map(market).filter(Boolean) : S.markets;
  if (q) {
    const pool = S.tab === 'watch' ? list : [...new Map([...S.markets, ...Object.values(S.extra)].map(m => [m.id, m])).values()];
    list = pool.filter(m => m.symbol.toLowerCase().includes(q) || m.name.toLowerCase().includes(q) || m.id.includes(q));
  }
  return [...list].sort(SORTS[S.sort][1]);
}

function coinRow(m) {
  const ch = change24(m);
  const ch7 = m.price_change_percentage_7d_in_currency;
  const on = data.watch.includes(m.id);
  return `<div class="row coin-row" data-act="detail" data-id="${esc(m.id)}" role="button" tabindex="0" aria-label="${esc(m.name)} 详情">
    <span class="c-rank">${m.market_cap_rank ?? '—'}</span>
    <span class="c-name">${avatar(m)}<span class="nm"><b>${esc(m.symbol.toUpperCase())}</b><small>${esc(m.name)}</small></span></span>
    <span class="c-price num">${price(m.current_price)}</span>
    <span class="c-ch"><span class="pill ${dir(ch)}">${F.fmtPct(ch)}</span></span>
    <span class="c-7d num desk ${dir(ch7)}">${F.fmtPct(ch7)}</span>
    <span class="c-cap num desk">${F.fmtCompact(m.market_cap, cur())}</span>
    <span class="c-spark desk">${sparkline(m.sparkline_in_7d?.price, { up: (ch7 ?? 0) >= 0 })}</span>
    <button class="star${on ? ' on' : ''}" data-act="watch" data-id="${esc(m.id)}" aria-pressed="${on}" aria-label="${on ? '取消自选' : '加自选'} ${esc(m.symbol.toUpperCase())}">${ICONS.star}</button>
  </div>`;
}

const views = {};

views.market = {
  shell: () => `
    <section class="global" data-region="global"></section>
    <div class="toolbar">
      <div class="seg" role="tablist" aria-label="列表">
        <button role="tab" data-act="tab" data-tab="all" aria-selected="${S.tab === 'all'}">全部</button>
        <button role="tab" data-act="tab" data-tab="watch" aria-selected="${S.tab === 'watch'}">自选<span class="count" data-region="watchcount">${data.watch.length}</span></button>
      </div>
      <label class="search">${ICONS.search}<input id="q" type="search" placeholder="搜索名称或代码" aria-label="搜索币种" value="${esc(S.query)}" enterkeyhint="search" autocomplete="off"></label>
      <select id="sort" class="input select" aria-label="排序">${Object.entries(SORTS).map(([k, [l]]) => `<option value="${k}"${k === S.sort ? ' selected' : ''}>${l}</option>`).join('')}</select>
    </div>
    <div class="list-head row desk-grid" aria-hidden="true"><span class="c-rank">#</span><span class="c-name">名称</span><span class="c-price num">价格</span><span class="c-ch">24h</span><span class="c-7d num desk">7d</span><span class="c-cap num desk">市值</span><span class="c-spark desk">7 天走势</span><span class="star-sp"></span></div>
    <div class="list" data-region="list"></div>
    <div data-region="remote"></div>`,
  mount() {
    const q = $('#q');
    q.addEventListener('input', () => { S.query = q.value; S.remote = null; views.market.update(); });
    q.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); q.blur(); remoteSearch(); } });
    $('#sort').addEventListener('change', e => { S.sort = e.target.value; views.market.update(); });
  },
  update() {
    const g = S.global;
    const gEl = $('[data-region="global"]');
    if (gEl) {
      gEl.hidden = !g;
      if (g) {
        gEl.innerHTML = `
          <div><small>总市值</small><b>${F.fmtCompact(g.total_market_cap?.[cur()], cur())}</b><span class="${dir(g.market_cap_change_percentage_24h_usd)}">${F.fmtPct(g.market_cap_change_percentage_24h_usd)}</span></div>
          <div><small>24h 成交额</small><b>${F.fmtCompact(g.total_volume?.[cur()], cur())}</b></div>
          <div><small>BTC 占比</small><b>${F.fmtPct(g.market_cap_percentage?.btc, { sign: false, digits: 1 })}</b></div>
          <div class="desk"><small>ETH 占比</small><b>${F.fmtPct(g.market_cap_percentage?.eth, { sign: false, digits: 1 })}</b></div>`;
      }
    }
    const wc = $('[data-region="watchcount"]');
    if (wc) wc.textContent = data.watch.length;
    const list = $('[data-region="list"]');
    if (!list) return;
    const rows = marketRows();
    if (rows.length) list.innerHTML = rows.map(coinRow).join('');
    else if (S.query) list.innerHTML = `<div class="empty"><p>列表里没有“${esc(S.query)}”。</p><button class="btn" data-act="remote-search">在 CoinGecko 上搜索</button></div>`;
    else if (S.tab === 'watch') list.innerHTML = `<div class="empty"><p>${data.watch.length ? '自选币种的行情还没加载到。' : '还没有自选。点行情列表右边的星标，把关心的币种加进来。'}</p></div>`;
    else if (S.loading) list.innerHTML = '<div class="empty"><p>正在获取行情…</p></div>';
    else list.innerHTML = `<div class="empty"><p>暂时连不上行情服务（CoinGecko）${S.error ? '：' + esc(S.error.message) : ''}。</p>
      <p class="muted">持仓记录、定投回测的历史数据和设置不受影响。国内网络可能需要在“设置”里填写一个代理地址。</p>
      <button class="btn primary" data-act="refresh">重试</button></div>`;
    drawRemote();
  }
};

async function remoteSearch() {
  const q = S.query.trim();
  if (!q) return;
  S.remote = { q, loading: true, list: [] };
  drawRemote();
  try {
    S.remote = { q, list: await searchCoins(q) };
  } catch (e) {
    S.remote = { q, error: e.message, list: [] };
  }
  if (S.query.trim() === q) drawRemote();
}
function drawRemote() {
  const el = $('[data-region="remote"]');
  if (!el) return;
  const r = S.remote;
  if (!r || r.q !== S.query.trim()) { el.innerHTML = ''; return; }
  if (r.loading) { el.innerHTML = '<p class="muted pad">正在搜索…</p>'; return; }
  if (r.error) { el.innerHTML = `<p class="muted pad">搜索失败：${esc(r.error)}</p>`; return; }
  const shown = new Set(marketRows().map(m => m.id));
  const list = r.list.filter(c => !shown.has(c.id)).slice(0, 20);
  el.innerHTML = `<h3 class="sub">CoinGecko 搜索结果</h3>` + (list.length ? `<div class="list">${list.map(c => {
    const on = data.watch.includes(c.id);
    return `<div class="row coin-row lite" data-act="detail" data-id="${esc(c.id)}" role="button" tabindex="0">
      <span class="c-rank">${c.market_cap_rank ?? '—'}</span>
      <span class="c-name">${avatar(c)}<span class="nm"><b>${esc(c.symbol.toUpperCase())}</b><small>${esc(c.name)}</small></span></span>
      <span class="grow"></span>
      <button class="star${on ? ' on' : ''}" data-act="watch" data-id="${esc(c.id)}" aria-pressed="${on}" aria-label="${on ? '取消自选' : '加自选'} ${esc(c.symbol.toUpperCase())}">${ICONS.star}</button>
    </div>`;
  }).join('')}</div>` : '<p class="muted pad">没有更多结果。</p>');
  S.remoteCoins = Object.fromEntries(r.list.map(c => [c.id, c]));
}

function toggleWatch(id) {
  const i = data.watch.indexOf(id);
  if (i >= 0) data.watch.splice(i, 1);
  else {
    data.watch.push(id);
    const c = market(id) || S.remoteCoins?.[id];
    if (c && !S.byId.has(id)) remember(c);
    if (!market(id)) refresh();
  }
  persist();
  toast(i >= 0 ? '已取消自选' : '已加入自选');
}

// ---------- 币种详情 ----------

const RANGES = [[1, '24 小时'], [7, '7 天'], [30, '30 天'], [90, '90 天'], [365, '1 年']];

async function openDetail(id) {
  const c = market(id) || S.remoteCoins?.[id] || meta(id);
  S.detail = { id, days: S.detail?.id === id ? S.detail.days : 7 };
  const dlg = $('#detail');
  openDialog(dlg, `
    <header class="sheet-head">
      <div class="title">${avatar(c, 32)}<div><h2>${esc(c.name)}</h2><small>${esc((c.symbol || '').toUpperCase())}${c.market_cap_rank ? ' · 市值第 ' + c.market_cap_rank + ' 名' : ''}</small></div></div>
      <button class="icon-btn" data-act="close" aria-label="关闭">${ICONS.close}</button>
    </header>
    <div class="quote" data-region="dquote"></div>
    <div class="seg ranges" role="tablist" aria-label="时间范围">${RANGES.map(([d, l]) => `<button role="tab" data-act="range" data-days="${d}" aria-selected="${d === S.detail.days}">${l}</button>`).join('')}</div>
    <div class="chart-box" id="dchart"><div class="chart-empty">加载中…</div></div>
    <div class="stats" data-region="dstats"></div>
    <div class="actions wrap">
      <button class="btn" data-act="watch" data-id="${esc(id)}" data-region="dwatch"></button>
      <button class="btn" data-act="tx-new" data-id="${esc(id)}">记一笔</button>
      <button class="btn" data-act="alert-new" data-id="${esc(id)}">设提醒</button>
      <button class="btn" data-act="dca-coin" data-id="${esc(id)}">定投回测</button>
    </div>
    <p class="muted small">数据来自 CoinGecko，仅供参考，不构成投资建议。</p>`);
  drawDetailQuote();
  loadDetailChart();
  if (!market(id)) {
    const vs = cur();
    try {
      const r = await api.markets(vs, { ids: [id] });
      if (r.data[0] && vs === cur()) { S.extra[id] = r.data[0]; if (S.detail?.id === id) drawDetailQuote(); }
    } catch { /* quote stays a dash */ }
  }
}

function drawDetailQuote() {
  const id = S.detail?.id;
  const m = market(id);
  const q = $('[data-region="dquote"]');
  if (!q) return;
  const ch = change24(m);
  q.innerHTML = m ? `<b class="big num">${price(m.current_price)}</b><span class="pill ${dir(ch)}">${F.fmtPct(ch)}</span><small class="muted">24 小时</small>` : '<b class="big">—</b>';
  const on = data.watch.includes(id);
  const w = $('[data-region="dwatch"]');
  if (w) { w.textContent = on ? '★ 已自选' : '☆ 加自选'; w.setAttribute('aria-pressed', on); }
  const st = $('[data-region="dstats"]');
  if (!st || !m) return;
  const c = cur();
  const stat = (k, v) => `<div><small>${k}</small><b>${v}</b></div>`;
  st.innerHTML = [
    stat('市值', F.fmtCompact(m.market_cap, c)),
    stat('完全稀释估值', F.fmtCompact(m.fully_diluted_valuation, c)),
    stat('24h 成交额', F.fmtCompact(m.total_volume, c)),
    stat('24h 最高', price(m.high_24h)),
    stat('24h 最低', price(m.low_24h)),
    stat('流通量', supply(m.circulating_supply) + (m.max_supply ? ` / ${supply(m.max_supply)}` : '')),
    stat('历史最高', `${price(m.ath)} <span class="${dir(m.ath_change_percentage)}">${F.fmtPct(m.ath_change_percentage)}</span>`),
    stat('历史最高日期', m.ath_date ? F.fmtDate(Date.parse(m.ath_date)) : '—')
  ].join('');
}

async function loadDetailChart() {
  const { id, days } = S.detail;
  const box = $('#dchart');
  if (!box) return;
  S.detail.chart?.destroy();
  try {
    const r = await api.chart(id, cur(), days, { maxAge: days <= 1 ? 120000 : 900000 });
    if (S.detail?.id !== id || S.detail.days !== days || !$('#dchart')) return;
    const pts = r.data.prices || [];
    const up = pts.length > 1 && pts.at(-1)[1] >= pts[0][1];
    S.detail.chart = lineChart(box, {
      series: [{ points: pts, color: up ? '--up' : '--down', fill: true }],
      fmtY: v => price(v),
      fmtX: (t, long) => (days <= 1 || long ? F.fmtDateTime(t) : F.fmtDate(t)).slice(days <= 1 && !long ? 11 : 0)
    });
    const ch = pts.length > 1 ? (pts.at(-1)[1] / pts[0][1] - 1) * 100 : NaN;
    box.insertAdjacentHTML('beforeend', `<span class="chart-change ${dir(ch)}">${RANGES.find(r => r[0] === days)[1]} ${F.fmtPct(ch)}${r.stale ? ' · 离线数据' : ''}</span>`);
  } catch (e) {
    if (S.detail?.id === id && $('#dchart')) box.innerHTML = `<div class="chart-empty">图表加载失败：${esc(e.message)}</div>`;
  }
}

// ---------- 持仓 ----------

views.portfolio = {
  shell: () => `
    <div class="page-head"><h1>持仓</h1>
      <div class="actions">
        <button class="btn primary" data-act="tx-new">${ICONS.plus}<span>记一笔</span></button>
        <button class="btn" data-act="csv-import">导入</button>
        <button class="btn" data-act="csv-export">导出</button>
      </div></div>
    <div data-region="pf"></div>`,
  update() {
    const el = $('[data-region="pf"]');
    if (!el) return;
    if (!data.txs.length) {
      el.innerHTML = `<div class="empty card"><p><b>还没有交易记录</b></p>
        <p class="muted">把你买入、卖出、转入转出的每一笔记下来，币衡会按现价算出总资产、成本和盈亏。所有记录只存在这台设备的浏览器里。</p>
        <p><button class="btn primary" data-act="tx-new">记第一笔</button> <button class="btn" data-act="csv-import">从 CSV 导入</button></p></div>`;
      return;
    }
    const { rows, totals: t } = portfolio();
    const open = rows.filter(r => r.qty > 0), closed = rows.filter(r => r.qty <= 0);
    const issues = rows.flatMap(r => r.issues.map(i => ({ ...i, symbol: r.symbol })));
    const fxMissing = !Number.isFinite(t.cost) || !Number.isFinite(t.realized);
    const pie = donut(open.filter(r => Number.isFinite(r.value)).map(r => ({ label: r.symbol.toUpperCase(), value: r.value })));
    el.innerHTML = `
      <div class="pf-top">
      <section class="card summary">
        <div class="total"><small>总资产（${F.CURRENCIES[cur()].name}）</small><b class="big num" data-testid="pf-value">${money(t.value)}</b>
          <span class="${dir(t.dayChange)}">今日 ${signed(t.dayChange)} (${F.fmtPct(t.dayChangePct)})</span></div>
        <div class="stats">
          <div><small>持仓成本</small><b class="num">${money(t.cost)}</b></div>
          <div><small>浮动盈亏</small><b class="num ${dir(t.unrealized)}" data-testid="pf-unrealized">${signed(t.unrealized)}</b><span class="${dir(t.unrealized)}">${F.fmtPct(t.unrealizedPct)}</span></div>
          <div><small>已实现盈亏</small><b class="num ${dir(t.realized)}" data-testid="pf-realized">${signed(t.realized)}</b></div>
          <div><small>手续费合计</small><b class="num">${money(t.fees)}</b></div>
        </div>
      </section>
      ${pie.svg ? `<section class="card alloc"><h2>资产分布</h2><div class="alloc-body">${pie.svg}<ul class="legend">${pie.legend.map(s => `<li><i style="background:${s.color}"></i><b>${esc(s.label)}</b><span class="num">${F.fmtPct(s.pct, { sign: false, digits: 1 })}</span></li>`).join('')}</ul></div></section>` : ''}
      </div>
      ${t.missingPrice.length ? `<p class="note warn">${t.missingPrice.map(id => esc(meta(id).symbol.toUpperCase())).join('、')} 暂时没有价格，没有计入总资产。</p>` : ''}
      ${fxMissing ? '<p class="note warn">有用其他货币记的交易，但还没拿到汇率，相关金额暂时显示为“—”。联网后会自动折算。</p>' : ''}
      ${issues.map(i => `<p class="note warn">${esc(i.symbol.toUpperCase())} 卖出或转出的数量比当时持有的多 ${F.fmtQty(i.short)}，多出的部分没有计入。是不是漏记了买入？</p>`).join('')}
      <section class="card"><h2>当前持仓</h2>
        ${open.length ? `<div class="list holdings">${open.map(holdingRow).join('')}</div>` : '<p class="muted">都清仓了。</p>'}
      </section>
      ${closed.length ? `<section class="card"><h2>已清仓</h2><div class="list holdings">${closed.map(r => `
        <div class="row hold-row" data-act="holding" data-id="${esc(r.coin)}" role="button" tabindex="0">
          <span class="c-name">${avatar(meta(r.coin))}<span class="nm"><b>${esc(r.symbol.toUpperCase())}</b><small>${r.txCount} 笔记录</small></span></span>
          <span class="h-val"><small>已实现盈亏</small><b class="num ${dir(r.realized)}">${signed(r.realized)}</b></span>
        </div>`).join('')}</div></section>` : ''}
      <p class="muted small">成本按“${data.settings.method === 'fifo' ? '先进先出' : '平均成本'}”计算（可在设置里切换），买入手续费计入成本，卖出手续费从收入中扣除。</p>`;
  }
};

function holdingRow(r) {
  return `<div class="row hold-row" data-act="holding" data-id="${esc(r.coin)}" role="button" tabindex="0" aria-label="${esc(r.symbol.toUpperCase())} 持仓明细">
    <span class="c-name">${avatar(meta(r.coin))}<span class="nm"><b>${esc(r.symbol.toUpperCase())}</b><small class="num">${F.fmtQty(r.qty)}</small></span></span>
    <span class="h-mid desk"><small>成本价 / 现价</small><span class="num">${price(r.avgCost)} / ${price(r.price)}</span></span>
    <span class="h-val"><b class="num">${money(r.value)}</b><small class="num ${dir(r.pnl)}">${signed(r.pnl)} (${F.fmtPct(r.pnlPct)})</small></span>
  </div>`;
}

function openHolding(id) {
  const m = meta(id);
  const { rows } = portfolio();
  const r = rows.find(x => x.coin === id);
  const txs = sortTxs(data.txs.filter(t => t.coin === id)).reverse();
  if (!txs.length) { closeDialog($('#detail')); return; }
  openDialog($('#detail'), `
    <header class="sheet-head">
      <div class="title">${avatar(m, 32)}<div><h2>${esc(m.name)}</h2><small>${esc(m.symbol.toUpperCase())} · ${txs.length} 笔记录</small></div></div>
      <button class="icon-btn" data-act="close" aria-label="关闭">${ICONS.close}</button>
    </header>
    ${r ? `<div class="stats">
      <div><small>持有数量</small><b class="num">${F.fmtQty(r.qty)}</b></div>
      <div><small>市值</small><b class="num">${money(r.value)}</b></div>
      <div><small>成本价</small><b class="num">${price(r.avgCost)}</b></div>
      <div><small>现价</small><b class="num">${price(r.price)}</b></div>
      <div><small>浮动盈亏</small><b class="num ${dir(r.pnl)}">${signed(r.pnl)}</b></div>
      <div><small>已实现盈亏</small><b class="num ${dir(r.realized)}">${signed(r.realized)}</b></div>
      <div><small>累计买入</small><b class="num">${F.fmtQty(r.bought)}</b></div>
      <div><small>累计卖出</small><b class="num">${F.fmtQty(r.sold)}</b></div>
    </div>` : ''}
    <div class="actions wrap"><button class="btn primary" data-act="tx-new" data-id="${esc(id)}">记一笔</button><button class="btn" data-act="detail" data-id="${esc(id)}">看行情</button></div>
    <h3 class="sub">交易记录</h3>
    <div class="list txs">${txs.map(t => `
      <div class="row tx-row" data-act="tx-edit" data-tx="${t.id}" role="button" tabindex="0" aria-label="编辑这笔${TYPES[t.type]}">
        <span class="tag ${t.type}">${TYPES[t.type]}</span>
        <span class="tx-main"><b class="num">${F.fmtQty(t.qty)} ${esc(m.symbol.toUpperCase())}</b><small>${F.fmtShortDateTime(t.time)}${t.note ? ' · ' + esc(t.note) : ''}</small></span>
        <span class="tx-amt num"><b>${t.price > 0 ? F.fmtPrice(t.price, t.currency) : ''}</b><small>${t.price > 0 ? '合计 ' + F.fmtMoney(t.qty * t.price, t.currency) : ''}${t.fee ? ' · 费 ' + F.fmtMoney(t.fee, t.currency) : ''}</small></span>
      </div>`).join('')}</div>`);
}

// ---------- 记一笔 ----------

function openTxForm({ coin, tx } = {}) {
  const editing = !!tx;
  const t = tx || { type: 'buy', qty: '', price: '', fee: '', time: Date.now(), note: '', currency: cur(), coin };
  const c0 = t.coin ? meta(t.coin) : null;
  const tc = t.currency || cur();
  const dlg = $('#form');
  openDialog(dlg, `
    <form class="tx-form" novalidate>
      <header class="sheet-head"><h2>${editing ? '编辑记录' : '记一笔'}</h2><button type="button" class="icon-btn" data-act="close" aria-label="关闭">${ICONS.close}</button></header>
      <div class="seg full" role="radiogroup" aria-label="类型">${Object.entries(TYPES).map(([k, l]) => `<label><input type="radio" name="type" value="${k}"${t.type === k ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div>
      <div class="field"><span class="lbl">币种</span><div id="tx-coin"></div></div>
      <div class="grid2">
        <label class="field"><span class="lbl">数量</span><input class="input num" name="qty" inputmode="decimal" autocomplete="off" value="${t.qty}" placeholder="0"></label>
        <label class="field"><span class="lbl">单价（${F.CURRENCIES[tc]?.symbol || tc.toUpperCase()}）<button type="button" class="link" data-act="use-price">用现价</button></span><input class="input num" name="price" inputmode="decimal" autocomplete="off" value="${t.price}" placeholder="0"></label>
        <label class="field"><span class="lbl">总额</span><input class="input num" name="total" inputmode="decimal" autocomplete="off" value="${t.qty && t.price ? +(t.qty * t.price).toPrecision(12) : ''}" placeholder="数量 × 单价"></label>
        <label class="field"><span class="lbl">手续费</span><input class="input num" name="fee" inputmode="decimal" autocomplete="off" value="${t.fee || ''}" placeholder="0"></label>
      </div>
      <label class="field"><span class="lbl">时间</span><input class="input" type="datetime-local" name="time" value="${F.toLocalInput(t.time)}"></label>
      <label class="field"><span class="lbl">备注</span><input class="input" name="note" maxlength="200" value="${esc(t.note || '')}" placeholder="交易所、钱包、用途……（可不填）"></label>
      <p class="hint muted small" data-region="txhint"></p>
      <p class="error" data-region="txerr" role="alert"></p>
      <div class="actions">
        ${editing ? '<button type="button" class="btn danger" data-act="tx-delete">删除</button><span class="grow"></span>' : ''}
        <button type="button" class="btn" data-act="close">取消</button>
        <button type="submit" class="btn primary">保存</button>
      </div>
    </form>`);
  const form = dlg.querySelector('form');
  let coinSel = c0;
  coinPicker($('#tx-coin'), {
    value: c0, known: knownCoins, search: searchCoins,
    onPick: c => { coinSel = c; if (!form.price.value) usePrice(); hint(); }
  });
  const num = n => F.parseNum(form[n].value);
  const usePrice = () => {
    const m = coinSel && market(coinSel.id);
    if (!m) { toast('这个币种暂时没有现价'); return; }
    form.price.value = +(m.current_price * (tc === cur() ? 1 : 1 / rate(tc))).toPrecision(10);
    syncTotal();
  };
  const syncTotal = () => {
    const q = num('qty'), p = num('price');
    form.total.value = q > 0 && p >= 0 ? +(q * p).toPrecision(12) : '';
  };
  const hint = () => {
    const type = form.type.value;
    const h = { buy: '买入：手续费加进成本。', sell: '卖出：手续费从卖出所得里扣。', in: '转入：从别处转来、空投、质押奖励等。单价是这些币的成本，不知道可以填 0。', out: '转出：转到别处或丢失，相应的成本一起减掉，不算盈亏；手续费（如链上手续费）算作亏损。' }[type];
    let held = '';
    if (coinSel && (type === 'sell' || type === 'out')) {
      const r = computeHoldings(data.txs.filter(x => x.coin === coinSel.id && x.id !== tx?.id), { method: data.settings.method, rate })[0];
      held = ` 当前持有 ${F.fmtQty(r?.qty ?? 0)} ${coinSel.symbol.toUpperCase()}。`;
    }
    $('[data-region="txhint"]').textContent = h + held;
  };
  hint();
  form.qty.addEventListener('input', syncTotal);
  form.price.addEventListener('input', syncTotal);
  form.total.addEventListener('input', () => {
    const q = num('qty'), tot = num('total');
    if (q > 0 && tot >= 0) form.price.value = +(tot / q).toPrecision(12);
  });
  form.addEventListener('change', e => { if (e.target.name === 'type') hint(); });
  dlg.querySelector('[data-act="use-price"]').onclick = usePrice;
  const del = dlg.querySelector('[data-act="tx-delete"]');
  if (del) del.onclick = async () => {
    if (!(await confirmDialog('删除这条记录？', { ok: '删除', danger: true }))) return;
    data.txs = data.txs.filter(x => x.id !== tx.id);
    persist();
    closeDialog(dlg);
    toast('已删除');
    afterTxChange(tx.coin);
  };
  form.addEventListener('submit', e => {
    e.preventDefault();
    const next = {
      id: tx?.id ?? newId(),
      coin: coinSel?.id, symbol: coinSel?.symbol, name: coinSel?.name,
      type: form.type.value,
      qty: num('qty'), price: form.price.value.trim() === '' ? 0 : num('price'),
      fee: form.fee.value.trim() === '' ? 0 : num('fee'),
      currency: tc,
      time: F.fromLocalInput(form.time.value),
      note: form.note.value.trim()
    };
    const errors = validateTx(next);
    if (errors.length) { $('[data-region="txerr"]').textContent = errors.join('；'); return; }
    remember(coinSel);
    if (editing) data.txs = data.txs.map(x => (x.id === tx.id ? next : x));
    else data.txs.push(next);
    persist();
    closeDialog(dlg);
    toast(editing ? '已保存修改' : `已记下：${TYPES[next.type]} ${F.fmtQty(next.qty)} ${next.symbol.toUpperCase()}`);
    afterTxChange(next.coin);
  });
}

function afterTxChange(coin) {
  if (!market(coin)) refresh();
  update();
  if ($('#detail').open && !S.detail) openHolding(coin);
}

async function csvImport() {
  const text = await pickFile('.csv,text/csv');
  if (text == null) return;
  const { txs, errors } = importCSV(text, { defaultCurrency: cur() });
  if (!txs.length) { toast(errors[0] || '文件里没有可以导入的记录', 'error', 6000); return; }
  const msg = `导入 ${txs.length} 条记录？` + (errors.length ? `\n另有 ${errors.length} 行有问题会被跳过（${errors.slice(0, 3).join('；')}${errors.length > 3 ? '……' : ''}）。` : '');
  if (!(await confirmDialog(msg, { ok: '导入' }))) return;
  for (const t of txs) {
    t.id = newId();
    if (!data.coins[t.coin] && !market(t.coin)) data.coins[t.coin] = { symbol: t.symbol, name: t.name, image: '' };
  }
  data.txs.push(...txs);
  persist();
  toast(`已导入 ${txs.length} 条记录`);
  update();
  refresh();
}

// ---------- 定投回测 ----------

views.dca = {
  shell: () => {
    const d = S.dca;
    return `
    <div class="page-head"><h1>定投回测</h1></div>
    <form class="card dca-form" id="dca-form" novalidate>
      <p class="muted small">假如过去每隔一段时间买入固定金额，现在会怎样？和第一天一次性买入同样的钱比一比。</p>
      <div class="field"><span class="lbl">币种</span><div id="dca-coin"></div></div>
      <div class="grid2">
        <label class="field"><span class="lbl">每期金额（${F.CURRENCIES[cur()].symbol}）</span><input class="input num" name="amount" inputmode="decimal" value="${d.amount}"></label>
        <label class="field"><span class="lbl">手续费（%）</span><input class="input num" name="fee" inputmode="decimal" value="${d.fee}"></label>
      </div>
      <div class="field"><span class="lbl">频率</span><div class="seg full" role="radiogroup" aria-label="频率">${[['day', '每天'], ['week', '每周'], ['month', '每月']].map(([k, l]) => `<label><input type="radio" name="every" value="${k}"${d.every === k ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
      <div class="field"><span class="lbl">回测区间</span><div class="seg full" role="radiogroup" aria-label="回测区间">${[[90, '近 3 个月'], [180, '近半年'], [365, '近 1 年']].map(([k, l]) => `<label><input type="radio" name="days" value="${k}"${d.days === k ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
      <p class="error" data-region="dcaerr" role="alert"></p>
      <button class="btn primary wide" type="submit">开始回测</button>
    </form>
    <div data-region="dcares"></div>`;
  },
  mount() {
    const d = S.dca;
    if (!d.coin) d.coin = market('bitcoin') ? meta('bitcoin') : { id: 'bitcoin', symbol: 'btc', name: 'Bitcoin', image: '' };
    coinPicker($('#dca-coin'), { value: d.coin, known: knownCoins, search: searchCoins, onPick: c => { d.coin = c; } });
    $('#dca-form').addEventListener('submit', e => { e.preventDefault(); runDca(); });
    drawDca();
  }
};

async function runDca() {
  const d = S.dca, f = $('#dca-form');
  const err = $('[data-region="dcaerr"]');
  d.amount = F.parseNum(f.amount.value);
  d.fee = f.fee.value.trim() === '' ? 0 : F.parseNum(f.fee.value);
  d.every = f.every.value;
  d.days = Number(f.days.value);
  if (!d.coin) { err.textContent = '请选择币种'; return; }
  if (!(d.amount > 0)) { err.textContent = '每期金额要大于 0'; return; }
  if (!(d.fee >= 0 && d.fee < 100)) { err.textContent = '手续费要在 0 到 100% 之间'; return; }
  err.textContent = '';
  d.running = true; d.result = null;
  drawDca();
  const vs = cur();
  try {
    // One year of daily prices covers every range; ask once and slice.
    const r = await api.chart(d.coin.id, vs, 365, { maxAge: 6 * 3600000 });
    const prices = r.data.prices || [];
    const end = prices.at(-1)?.[0] ?? Date.now();
    const start = end - d.days * 86400000;
    const res = backtest({ prices, amount: d.amount, every: d.every, start, end, feePct: d.fee });
    d.result = res ? { ...res, coin: d.coin, currency: vs, every: d.every, days: d.days, amount: d.amount, stale: r.stale, at: r.at } : { error: '这段时间没有价格数据' };
  } catch (e) {
    d.result = { error: '获取历史价格失败：' + e.message };
  }
  d.running = false;
  drawDca();
}

function drawDca() {
  const el = $('[data-region="dcares"]');
  if (!el) return;
  const d = S.dca, r = d.result;
  if (d.running) { el.innerHTML = '<div class="card"><p class="muted">正在获取历史价格…</p></div>'; return; }
  if (!r) { el.innerHTML = ''; return; }
  if (r.error) { el.innerHTML = `<div class="card"><p class="error">${esc(r.error)}</p></div>`; return; }
  const c = r.currency, m = v => F.fmtMoney(v, c);
  const sym = r.coin.symbol.toUpperCase();
  const every = { day: '每天', week: '每周', month: '每月' }[r.every];
  const better = r.value >= r.lump.value ? '定投' : '一次性买入';
  el.innerHTML = `
    <section class="card dca-result">
      <h2>${esc(sym)} · ${every}定投 ${m(r.amount)} · ${F.fmtDate(r.buys[0].time)} 至 ${F.fmtDate(r.finalTime)}</h2>
      <div class="stats">
        <div><small>投入总额</small><b class="num" data-testid="dca-invested">${m(r.invested)}</b><span>${r.buys.length} 次买入</span></div>
        <div><small>现在价值</small><b class="num" data-testid="dca-value">${m(r.value)}</b><span class="num">${F.fmtQty(r.qty)} ${esc(sym)}</span></div>
        <div><small>收益</small><b class="num ${dir(r.profit)}">${F.fmtSignedMoney(r.profit, c)}</b><span class="${dir(r.roi)}" data-testid="dca-roi">${F.fmtPct(r.roi)}</span></div>
        <div><small>平均成本 / 现价</small><b class="num">${F.fmtPrice(r.avgCost, c)}</b><span class="num">${F.fmtPrice(r.finalPrice, c)}</span></div>
        <div><small>期间最大浮亏</small><b class="num ${dir(r.worstPct)}">${F.fmtPct(r.worstPct)}</b><span>${r.worstTime ? F.fmtDate(r.worstTime) : '没有亏过'}</span></div>
        <div><small>一次性买入</small><b class="num">${m(r.lump.value)}</b><span class="${dir(r.lump.roi)}">${F.fmtPct(r.lump.roi)}</span></div>
      </div>
      <div class="chart-box tall" id="dca-chart"></div>
      <div class="legend-inline"><span><i style="background:var(--accent)"></i>定投市值</span><span><i style="background:var(--muted)"></i>累计投入</span><span><i class="dash"></i>一次性买入市值</span></div>
      <p class="muted small">这段时间里${better}的结果更好。${r.stale ? `（离线：用的是 ${F.fmtAge(r.at)}缓存的价格）` : ''}数据为 CoinGecko 日线价格，没有计算滑点；历史表现不代表未来，这里不构成投资建议。</p>
    </section>`;
  lineChart($('#dca-chart'), {
    series: [
      { points: r.series.map(p => [p.time, p.value]), color: '--accent', label: '定投', fill: true },
      { points: r.series.map(p => [p.time, p.invested]), color: '--muted', label: '投入', step: true },
      { points: r.series.map(p => [p.time, p.lump]), color: '--muted', label: '一次性', dash: [4, 4], width: 1.25 }
    ],
    fmtY: v => F.fmtCompact(v, c),
    fmtX: t => F.fmtDate(t),
    yFloor: 0
  });
}

// ---------- 提醒 ----------

views.alerts = {
  shell: () => `
    <div class="page-head"><h1>价格提醒</h1></div>
    <div data-region="notif"></div>
    <form class="card alert-form" id="alert-form" novalidate>
      <div class="field"><span class="lbl">币种</span><div id="al-coin"></div></div>
      <div class="grid2">
        <label class="field"><span class="lbl">条件</span><select class="input select" name="kind">${Object.entries(KINDS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
        <label class="field"><span class="lbl" data-region="alunit">价格（${F.CURRENCIES[cur()].symbol}）</span><input class="input num" name="value" inputmode="decimal" autocomplete="off"></label>
      </div>
      <p class="hint muted small" data-region="alhint"></p>
      <p class="error" data-region="alerr" role="alert"></p>
      <button class="btn primary wide" type="submit">添加提醒</button>
    </form>
    <div data-region="alist"></div>
    <p class="muted small pad">提醒在币衡打开时检查（随行情自动刷新）。关掉网页后不会提醒；手机上把币衡添加到主屏幕并允许通知，切到后台时能收到系统通知，但 iPhone 可能会暂停后台网页。</p>`,
  mount() {
    const f = $('#alert-form');
    let coin = S.alertCoin ? meta(S.alertCoin) : null;
    S.alertCoin = null;
    const picker = coinPicker($('#al-coin'), { value: coin, known: knownCoins, search: searchCoins, onPick: c => { coin = c; hint(); } });
    const hint = () => {
      const pct = f.kind.value === 'up' || f.kind.value === 'down';
      $('[data-region="alunit"]').textContent = pct ? '幅度（%）' : `价格（${F.CURRENCIES[cur()].symbol}）`;
      const m = coin && market(coin.id);
      $('[data-region="alhint"]').textContent = m ? `${coin.symbol.toUpperCase()} 现价 ${price(m.current_price)}，24 小时 ${F.fmtPct(change24(m))}` : '';
    };
    f.kind.addEventListener('change', hint);
    hint();
    f.addEventListener('submit', e => {
      e.preventDefault();
      const err = $('[data-region="alerr"]');
      const value = F.parseNum(f.value.value);
      if (!coin) { err.textContent = '请选择币种'; return; }
      if (!(value > 0)) { err.textContent = '请填一个大于 0 的数'; return; }
      err.textContent = '';
      remember(coin);
      data.alerts.push({ id: newId(), coin: coin.id, symbol: coin.symbol, name: coin.name, kind: f.kind.value, value, currency: cur(), created: Date.now(), done: null });
      persist();
      f.value.value = '';
      toast('已添加提醒');
      if (!market(coin.id)) refresh(); else { runAlerts(); views.alerts.update(); }
      picker.set(coin);
    });
  },
  update() {
    const n = $('[data-region="notif"]');
    if (n) {
      const p = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
      n.innerHTML = p === 'default' ? '<p class="note">想在切到其他应用时也收到提醒？<button class="btn" data-act="notif">开启系统通知</button></p>'
        : p === 'denied' ? '<p class="note muted">系统通知被关掉了，提醒只会在币衡里弹出。可以在浏览器的网站设置里重新允许。</p>'
        : p === 'unsupported' ? '<p class="note muted">这个浏览器不支持系统通知，提醒会在币衡里弹出。iPhone 上要先“添加到主屏幕”，从主屏幕打开才能开启通知。</p>' : '';
    }
    const el = $('[data-region="alist"]');
    if (!el) return;
    const q = quotes();
    const active = data.alerts.filter(a => !a.done), done = data.alerts.filter(a => a.done);
    const row = a => {
      const qq = q[a.coin];
      let now = '';
      if (qq && (a.kind === 'above' || a.kind === 'below')) {
        const target = a.value * rate(a.currency);
        const dist = (target / qq.price - 1) * 100;
        now = `现价 ${price(qq.price)}${a.done ? '' : `，还差 ${F.fmtPct(Math.abs(dist), { sign: false })}`}`;
      } else if (qq) now = `24 小时 ${F.fmtPct(qq.change24h)}`;
      return `<div class="row alert-row${a.done ? ' done' : ''}">
        ${avatar(meta(a.coin), 26)}
        <span class="grow"><b>${esc(describeAlert(a))}</b><small>${a.done ? `已在 ${F.fmtDateTime(a.done)} 触发${a.firedPrice ? '，当时 ' + F.fmtPrice(a.firedPrice, a.firedCurrency || cur()) : ''}` : now}</small></span>
        ${a.done ? `<button class="btn small" data-act="alert-rearm" data-alert="${a.id}">重新开启</button>` : ''}
        <button class="icon-btn" data-act="alert-del" data-alert="${a.id}" aria-label="删除提醒">${ICONS.close}</button>
      </div>`;
    };
    el.innerHTML = !data.alerts.length ? '<div class="empty"><p class="muted">还没有提醒。</p></div>'
      : (active.length ? `<section class="card"><h2>等待中</h2><div class="list">${active.map(row).join('')}</div></section>` : '')
      + (done.length ? `<section class="card"><h2>已触发</h2><div class="list">${done.map(row).join('')}</div></section>` : '');
  }
};

// ---------- 设置 ----------

views.settings = {
  shell: () => {
    const s = data.settings;
    const opt = (v, l, cv) => `<option value="${v}"${String(cv) === String(v) ? ' selected' : ''}>${l}</option>`;
    return `
    <div class="page-head"><h1>设置</h1></div>
    <section class="card settings">
      <label class="set-row"><span>计价货币</span><select class="input select" name="currency">${Object.entries(F.CURRENCIES).map(([k, c]) => opt(k, `${c.name} ${k.toUpperCase()}`, s.currency)).join('')}</select></label>
      <div class="set-row"><span>涨跌颜色</span><div class="seg" role="radiogroup" aria-label="涨跌颜色">
        <label><input type="radio" name="colors" value="red-up"${s.colors === 'red-up' ? ' checked' : ''}><span><i class="up">红涨</i><i class="down">绿跌</i></span></label>
        <label><input type="radio" name="colors" value="green-up"${s.colors === 'green-up' ? ' checked' : ''}><span>绿涨红跌</span></label></div></div>
      <div class="set-row"><span>成本计算</span><div class="seg" role="radiogroup" aria-label="成本计算">
        <label><input type="radio" name="method" value="avg"${s.method === 'avg' ? ' checked' : ''}><span>平均成本</span></label>
        <label><input type="radio" name="method" value="fifo"${s.method === 'fifo' ? ' checked' : ''}><span>先进先出</span></label></div></div>
      <label class="set-row"><span>自动刷新</span><select class="input select" name="refresh">${[[30, '每 30 秒'], [60, '每分钟'], [300, '每 5 分钟'], [0, '不自动刷新']].map(([v, l]) => opt(v, l, s.refresh)).join('')}</select></label>
    </section>
    <section class="card settings">
      <h2>行情数据</h2>
      <p class="muted small">行情来自 CoinGecko 的免费接口，不用注册就能用，但每分钟请求次数有限。经常提示“请求太频繁”的话，可以去 CoinGecko 官网免费申请一个 Demo API Key 填在这里。</p>
      <label class="field"><span class="lbl">CoinGecko Demo API Key（可不填）</span><input class="input" name="apiKey" value="${esc(s.apiKey)}" autocomplete="off" spellcheck="false" placeholder="CG-xxxxxxxx"></label>
      <label class="field"><span class="lbl">接口地址（可不填）</span><input class="input" name="apiBase" value="${esc(s.apiBase)}" autocomplete="off" spellcheck="false" placeholder="${DEFAULT_BASE}"></label>
      <p class="muted small">国内网络连不上 CoinGecko 时，可以填一个转发到 ${DEFAULT_BASE} 的代理地址。用本项目的 cf-proxy 部署了自己的域名的话，填 <code>https://你的域名/coingecko/api/v3</code>。</p>
      <div class="actions wrap"><button class="btn" data-act="save-api">保存并刷新</button><button class="btn" data-act="clear-cache">清除行情缓存</button></div>
    </section>
    <section class="card settings">
      <h2>数据</h2>
      <p class="muted small">交易记录、自选、提醒和设置都只存在这台设备的浏览器里，不会上传。换设备或清除浏览器数据前请先导出备份。</p>
      <p class="small" data-region="counts"></p>
      <div class="actions wrap">
        <button class="btn" data-act="backup">导出全部数据</button>
        <button class="btn" data-act="restore">从备份恢复</button>
        <button class="btn" data-act="csv-export">导出交易 CSV</button>
        <button class="btn danger" data-act="wipe">清空所有数据</button>
      </div>
    </section>
    <section class="card settings about">
      <h2>关于币衡</h2>
      <p class="muted small">行情、币种信息和历史价格由 <a href="https://www.coingecko.com/" target="_blank" rel="noopener">CoinGecko</a> 提供。币衡只是记账和查看工具，不提供交易，也不构成任何投资建议。加密货币价格波动很大，请量力而行。</p>
    </section>`;
  },
  mount() {
    const v = $('#view');
    v.addEventListener('change', onSettingChange);
  },
  update() {
    const c = $('[data-region="counts"]');
    if (c) c.textContent = `目前有 ${data.txs.length} 条交易记录、${data.watch.length} 个自选、${data.alerts.length} 个提醒。`;
  }
};

function onSettingChange(e) {
  if (S.view !== 'settings') return;
  const { name, value } = e.target;
  const s = data.settings;
  if (name === 'currency') { setCurrency(value); return; }
  if (name === 'colors') { s.colors = value; applyColors(); }
  else if (name === 'method') s.method = value;
  else if (name === 'refresh') { s.refresh = Number(value); schedule(); }
  else return;
  persist();
  toast('已保存');
}

function setCurrency(c) {
  if (!F.CURRENCIES[c] || c === cur()) return;
  data.settings.currency = c;
  persist();
  $('#currency').value = c;
  const sel = $('select[name="currency"]');
  if (sel) sel.value = c;
  loadCached();
  if (S.detail) S.detail = null;
  closeDialog($('#detail'));
  go(S.view);
  drawStatus();
  refresh();
}

function applyColors() {
  document.body.classList.toggle('green-up', data.settings.colors === 'green-up');
}

// ---------- actions ----------

const actions = {
  refresh: () => refresh({ force: true }),
  tab: el => { S.tab = el.dataset.tab; $$('[data-act="tab"]').forEach(b => b.setAttribute('aria-selected', b === el)); views.market.update(); },
  detail: el => openDetail(el.dataset.id),
  watch: el => {
    toggleWatch(el.dataset.id);
    if (S.view === 'market') views.market.update();
    if ($('#detail').open && S.detail) drawDetailQuote();
  },
  'remote-search': () => remoteSearch(),
  close: el => { const d = el.closest('dialog'); closeDialog(d); },
  range: el => {
    S.detail.days = Number(el.dataset.days);
    $$('[data-act="range"]').forEach(b => b.setAttribute('aria-selected', b === el));
    loadDetailChart();
  },
  holding: el => { S.detail = null; openHolding(el.dataset.id); },
  'tx-new': el => openTxForm({ coin: el.dataset.id }),
  'tx-edit': el => openTxForm({ tx: data.txs.find(t => t.id === Number(el.dataset.tx)) }),
  'alert-new': el => { S.alertCoin = el.dataset.id; closeDialog($('#detail')); go('alerts'); $('#alert-form [name="value"]')?.focus(); },
  'dca-coin': el => { S.dca.coin = meta(el.dataset.id); S.dca.result = null; closeDialog($('#detail')); go('dca'); },
  'csv-export': () => {
    if (!data.txs.length) { toast('还没有交易记录'); return; }
    download(`biheng-transactions-${F.fmtDate(Date.now())}.csv`, toCSV(sortTxs(data.txs)), 'text/csv');
  },
  'csv-import': () => csvImport(),
  'alert-del': el => { data.alerts = data.alerts.filter(a => a.id !== Number(el.dataset.alert)); persist(); views.alerts.update(); },
  'alert-rearm': el => {
    const a = data.alerts.find(x => x.id === Number(el.dataset.alert));
    a.done = null; delete a.firedPrice;
    persist();
    toast('提醒已重新开启');
    runAlerts();
    views.alerts.update();
  },
  notif: async () => {
    try { await Notification.requestPermission(); } catch { /* old Safari: callback form */ }
    views.alerts.update();
  },
  'save-api': () => {
    const v = $('#view');
    const key = v.querySelector('[name="apiKey"]').value.trim();
    const base = v.querySelector('[name="apiBase"]').value.trim();
    if (base && !/^https:\/\//.test(base)) { toast('接口地址要以 https:// 开头', 'error'); return; }
    data.settings.apiKey = key;
    data.settings.apiBase = base;
    api.setKey(key);
    api.setBase(base);
    persist();
    toast('已保存，正在刷新');
    refresh({ force: true });
  },
  'clear-cache': () => { api.clearCache(); toast('行情缓存已清除'); refresh({ force: true }); },
  // ASCII file names: some browsers fall back to "download" for others.
  backup: () => download(`biheng-backup-${F.fmtDate(Date.now())}.json`, exportJSON(data), 'application/json'),
  restore: async () => {
    const text = await pickFile('.json,application/json');
    if (text == null) return;
    let next;
    try { next = importJSON(text); } catch (e) { toast('没能读取这个文件：' + e.message, 'error', 6000); return; }
    if (!(await confirmDialog(`用备份替换现在的数据？备份里有 ${next.txs.length} 条交易记录、${next.watch.length} 个自选、${next.alerts.length} 个提醒。现在的数据会被覆盖。`, { ok: '恢复', danger: true }))) return;
    data = next;
    persist();
    afterDataReplaced();
    toast('已从备份恢复');
  },
  wipe: async () => {
    if (!(await confirmDialog('清空所有交易记录、自选、提醒和设置？这一步不能撤销，建议先导出备份。', { ok: '清空', danger: true }))) return;
    data = defaults();
    persist();
    afterDataReplaced();
    toast('已清空');
  }
};

function afterDataReplaced() {
  api.setKey(data.settings.apiKey);
  api.setBase(data.settings.apiBase);
  $('#currency').value = cur();
  applyColors();
  schedule();
  loadCached();
  go(S.view);
  refresh();
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (el && actions[el.dataset.act]) {
    e.preventDefault();
    actions[el.dataset.act](el, e);
    return;
  }
  // Click on the dark backdrop around a dialog closes it.
  if (e.target instanceof HTMLDialogElement && e.target.id !== 'confirm') {
    const r = e.target.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeDialog(e.target);
  }
});
document.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[role="button"][data-act]')) {
    e.preventDefault();
    e.target.click();
  }
});
$('#detail').addEventListener('close', () => { S.detail?.chart?.destroy(); S.detail = null; });

// ---------- start ----------

function start() {
  $('#tabs').innerHTML = Object.entries(VIEWS).map(([k, l]) => `<a href="#${k}" data-view="${k}">${ICONS[k]}<span>${l}</span></a>`).join('');
  $('#refresh').innerHTML = ICONS.refresh;
  $('#currency').innerHTML = Object.entries(F.CURRENCIES).map(([k]) => `<option value="${k}">${k.toUpperCase()}</option>`).join('');
  $('#currency').value = cur();
  $('#currency').addEventListener('change', e => setCurrency(e.target.value));
  window.addEventListener('hashchange', () => go(location.hash.slice(1)));
  applyColors();
  loadCached();
  S.loading = true;   // the first fetch starts right below; don't flash the "can't connect" state
  go(location.hash.slice(1) || 'market');
  drawStatus();
  schedule();
  refresh();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

start();

// For tests and the curious.
window.__bh = { S, get data() { return data; }, api, refresh, portfolio };
