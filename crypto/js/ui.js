// Small DOM helpers shared by the views: toasts, dialogs, file download/upload, icons,
// coin avatars and the coin picker.

import { esc } from './format.js';

export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];

const svg = (body, extra = '') => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${body}</svg>`;
export const ICONS = {
  market: svg('<path d="M3 17l5-6 4 3 6-8 3 3"/><path d="M3 21h18"/>'),
  portfolio: svg('<path d="M12 3a9 9 0 1 0 9 9h-9z"/><path d="M15 3.5A9 9 0 0 1 20.5 9H15z"/>'),
  dca: svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/><path d="M8 15l2.5 2.5L16 13"/>'),
  alerts: svg('<path d="M6 9a6 6 0 1 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9z"/><path d="M10 20a2 2 0 0 0 4 0"/>'),
  settings: svg('<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>'),
  refresh: svg('<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/>'),
  star: svg('<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>', 'class="ico-star"'),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  more: svg('<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>'),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>')
};

export function toast(msg, kind = 'info', ms = 3200) {
  const box = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  el.textContent = msg;
  box.append(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, ms);
}

export function openDialog(dlg, html) {
  dlg.innerHTML = html;
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
}
export function closeDialog(dlg) {
  if (dlg.open) dlg.close();
}

// A yes/no question in its own dialog. Resolves true when confirmed.
export function confirmDialog(message, { ok = '确定', danger = false } = {}) {
  const dlg = $('#confirm');
  dlg.innerHTML = `<form method="dialog" class="confirm-body">
    <p>${esc(message)}</p>
    <div class="actions"><button value="no" class="btn">取消</button><button value="yes" class="btn ${danger ? 'danger' : 'primary'}">${esc(ok)}</button></div>
  </form>`;
  dlg.showModal();
  return new Promise(resolve => {
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'yes'), { once: true });
  });
}

export function download(name, text, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type: type + ';charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function pickFile(accept) {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = accept; input.hidden = true;
    input.addEventListener('change', async () => {
      const f = input.files[0];
      input.remove();
      resolve(f ? await f.text() : null);
    });
    document.body.append(input);
    input.click();
  });
}

// Round coin logo with the first letter underneath, which shows if the image cannot load.
export function avatar(m, size = 28) {
  const letter = esc((m?.symbol || m?.name || '?').slice(0, 1).toUpperCase());
  const img = m?.image || m?.thumb || '';
  return `<span class="avatar" style="width:${size}px;height:${size}px" aria-hidden="true">${letter}${img ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</span>`;
}
// Images that fail to load (offline) are removed, uncovering the letter.
document.addEventListener('error', e => {
  if (e.target instanceof HTMLImageElement && e.target.closest('.avatar')) e.target.remove();
}, true);

// Coin picker: type to filter the coins already known, or search CoinGecko for others.
//   known(): [{ id, symbol, name, image, market_cap_rank }]
//   search(q): Promise<same shape>
//   onPick(coin)
export function coinPicker(box, { value, known, search, onPick, placeholder = '搜索币种，如 BTC、以太坊' }) {
  let chosen = value || null;
  let remote = [];
  box.classList.add('picker');
  // Called when market data arrives: fill in the quick picks if nothing is typed or chosen yet.
  box._refresh = () => {
    const input = box.querySelector('input');
    if (!chosen && input && !input.value) list('');
  };
  draw();

  function draw() {
    if (chosen) {
      box.innerHTML = `<button type="button" class="picker-chosen" aria-label="币种：${esc(chosen.name)}，点击更换">${avatar(chosen, 24)}<b>${esc(chosen.symbol.toUpperCase())}</b><span>${esc(chosen.name)}</span><small>更换</small></button>`;
      box.querySelector('button').onclick = () => { chosen = null; draw(); box.querySelector('input').focus(); };
      return;
    }
    box.innerHTML = `<input type="search" class="input" placeholder="${esc(placeholder)}" aria-label="搜索币种" autocomplete="off" enterkeyhint="search"><div class="picker-list" role="listbox"></div>`;
    const input = box.querySelector('input');
    input.addEventListener('input', () => { remote = []; list(input.value); });
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const first = box.querySelector('.picker-item');
        if (first) first.click(); else box.querySelector('.picker-remote:not(:disabled)')?.click();
      }
    });
    list('');
  }

  function list(q) {
    const el = box.querySelector('.picker-list');
    const t = q.trim().toLowerCase();
    const pick = c => { chosen = c; draw(); onPick(c); };
    if (!t) {
      // Nothing typed yet: a row of quick picks (the caller lists the likeliest coins first).
      const top = known().slice(0, 8);
      el.className = 'picker-list picker-chips';
      el.innerHTML = top.map(c => `<button type="button" class="picker-chip" data-id="${esc(c.id)}" aria-label="${esc(c.name)}">${avatar(c, 24)}${esc(c.symbol.toUpperCase())}</button>`).join('');
      el.querySelectorAll('.picker-chip').forEach(b => { b.onclick = () => pick(top.find(c => c.id === b.dataset.id)); });
      return;
    }
    el.className = 'picker-list';
    const seen = new Set();
    const score = c => (c.symbol.toLowerCase() === t ? 0 : c.symbol.toLowerCase().startsWith(t) ? 1 : c.name.toLowerCase().startsWith(t) ? 2 : 3);
    const local = known()
      .filter(c => c.symbol.toLowerCase().includes(t) || c.name.toLowerCase().includes(t) || c.id.includes(t))
      .sort((a, b) => score(a) - score(b) || (a.market_cap_rank ?? 1e9) - (b.market_cap_rank ?? 1e9));
    const items = [...remote, ...local].filter(c => !seen.has(c.id) && seen.add(c.id)).slice(0, 12);
    el.innerHTML = items.map(c => `<button type="button" class="picker-item" role="option" data-id="${esc(c.id)}">${avatar(c, 22)}<b>${esc(c.symbol.toUpperCase())}</b><span>${esc(c.name)}</span></button>`).join('')
      + `<button type="button" class="picker-remote">${'在 CoinGecko 上搜索“' + esc(q.trim()) + '”'}</button>`;
    el.querySelectorAll('.picker-item').forEach(b => { b.onclick = () => pick(items.find(c => c.id === b.dataset.id)); });
    const rb = el.querySelector('.picker-remote');
    rb.onclick = async () => {
      rb.disabled = true; rb.textContent = '搜索中…';
      try {
        remote = await search(q.trim());
        if (!remote.length) { rb.textContent = '没有找到'; return; }
      } catch (e) {
        rb.textContent = '搜索失败：' + e.message; return;
      }
      if (box.querySelector('input')?.value === q) list(q);
    };
  }

  return { get value() { return chosen; }, set(c) { chosen = c; draw(); } };
}
