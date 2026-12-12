// Tiny DOM helpers.

// h('div.a.b', { attributes, onEvent handlers, style, dataset }, ...children)
export function h(spec, attrs, ...children) {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  for (const k in attrs || {}) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') {
      for (const sk in v) sk.startsWith('--') ? el.style.setProperty(sk, v[sk]) : (el.style[sk] = v[sk]);
    }
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'class') el.className += (el.className ? ' ' : '') + v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);

let toastTimer = 0;
export function toast(msg, ms = 2200) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

/**
 * Tap vs long-press on one element, for mouse and touch alike. A move past `slop` px
 * (a scroll starting) cancels; after a long press the following click is swallowed.
 */
export function pressable(el, { onTap, onLong, delay = 450, slop = 8 }) {
  let timer = 0, sx = 0, sy = 0, id = null, longFired = false;
  const clear = () => { clearTimeout(timer); id = null; };
  el.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    id = e.pointerId; sx = e.clientX; sy = e.clientY; longFired = false;
    clearTimeout(timer);
    if (onLong) timer = setTimeout(() => { longFired = true; id = null; navigator.vibrate?.(15); onLong(e); }, delay);
  });
  el.addEventListener('pointermove', e => {
    if (e.pointerId === id && Math.hypot(e.clientX - sx, e.clientY - sy) > slop) clear();
  });
  el.addEventListener('pointerup', e => {
    if (e.pointerId !== id) return;
    clear();
    onTap?.(e);
  });
  el.addEventListener('pointercancel', clear);
  el.addEventListener('click', e => { if (longFired) { e.preventDefault(); e.stopPropagation(); longFired = false; } }, true);
  el.addEventListener('contextmenu', e => { if (onLong) e.preventDefault(); });
}

export function download(blob, name) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export function cssPx(name, el = document.documentElement) {
  return parseFloat(getComputedStyle(el).getPropertyValue(name)) || 0;
}
