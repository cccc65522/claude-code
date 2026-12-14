// Charts: a canvas line chart with a touch/mouse crosshair, SVG sparklines and a donut.

const css = (el, name) => getComputedStyle(el).getPropertyValue(name).trim();

// series: [{ points: [[x, y], ...], color, fill, label, step }]
// The crosshair snaps to the first series' points and shows every series' value at that x.
export function lineChart(box, { series, fmtY, fmtX, yFloor }) {
  box.innerHTML = '<canvas></canvas><div class="chart-tip" hidden></div>';
  box.classList.add('chart');
  const canvas = box.querySelector('canvas');
  const tip = box.querySelector('.chart-tip');
  const ctx = canvas.getContext('2d');
  const main = series[0]?.points || [];
  let hover = -1, w = 0, h = 0;

  const all = series.flatMap(s => s.points);
  if (!all.length) {
    box.innerHTML = '<div class="chart-empty">没有数据</div>';
    return { destroy() {} };
  }
  const xmin = Math.min(...all.map(p => p[0])), xmax = Math.max(...all.map(p => p[0]));
  let ymin = Math.min(...all.map(p => p[1])), ymax = Math.max(...all.map(p => p[1]));
  if (yFloor !== undefined) ymin = Math.min(ymin, yFloor);
  if (ymax === ymin) { ymax += Math.abs(ymax) * 0.01 || 1; ymin -= Math.abs(ymin) * 0.01 || 1; }
  const padY = (ymax - ymin) * 0.08;
  const y0 = ymin - padY, y1 = ymax + padY;
  const PAD = { l: 4, r: 4, t: 18, b: 18 };

  const X = x => PAD.l + ((x - xmin) / (xmax - xmin || 1)) * (w - PAD.l - PAD.r);
  const Y = y => PAD.t + (1 - (y - y0) / (y1 - y0)) * (h - PAD.t - PAD.b);

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    w = box.clientWidth; h = box.clientHeight;
    if (!w || !h) return;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const muted = css(box, '--muted') || '#888';
    const line = css(box, '--line') || '#ddd';
    ctx.font = '11px system-ui, -apple-system, sans-serif';

    // Three gridlines; their values are drawn after the lines (below) so they stay readable.
    const grid = [0, 1, 2].map(i => ymin + ((ymax - ymin) * i) / 2);
    ctx.strokeStyle = line; ctx.fillStyle = muted; ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    for (const v of grid) {
      const y = Math.round(Y(v)) + 0.5;
      ctx.beginPath(); ctx.moveTo(PAD.l, y); ctx.lineTo(w - PAD.r, y); ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.textAlign = 'left'; ctx.fillText(fmtX(xmin), PAD.l, h - 4);
    ctx.textAlign = 'right'; ctx.fillText(fmtX(xmax), w - PAD.r, h - 4);

    for (const s of series) {
      const color = s.color.startsWith('--') ? css(box, s.color) : s.color;
      if (!s.points.length) continue;
      ctx.beginPath();
      s.points.forEach(([x, y], i) => {
        if (i === 0) ctx.moveTo(X(x), Y(y));
        else if (s.step) { ctx.lineTo(X(x), Y(s.points[i - 1][1])); ctx.lineTo(X(x), Y(y)); }
        else ctx.lineTo(X(x), Y(y));
      });
      ctx.strokeStyle = color; ctx.lineWidth = s.width || 1.75; ctx.lineJoin = 'round';
      if (s.dash) ctx.setLineDash(s.dash);
      ctx.stroke();
      ctx.setLineDash([]);
      if (s.fill) {
        ctx.lineTo(X(s.points.at(-1)[0]), h - PAD.b);
        ctx.lineTo(X(s.points[0][0]), h - PAD.b);
        ctx.closePath();
        const g = ctx.createLinearGradient(0, PAD.t, 0, h - PAD.b);
        g.addColorStop(0, color + '40'); g.addColorStop(1, color + '00');
        ctx.fillStyle = g; ctx.fill();
      }
    }

    const card = css(box, '--card') || '#ffffff';
    ctx.textBaseline = 'bottom'; ctx.textAlign = 'left';
    for (const v of grid) {
      const y = Math.round(Y(v)) + 0.5;
      const label = fmtY(v);
      const tw = ctx.measureText(label).width;
      ctx.globalAlpha = 0.8; ctx.fillStyle = card;
      ctx.fillRect(PAD.l, y - 16, tw + 6, 14);
      ctx.globalAlpha = 1; ctx.fillStyle = muted;
      ctx.fillText(label, PAD.l + 3, y - 3);
    }
    ctx.textBaseline = 'alphabetic';

    if (hover >= 0 && main[hover]) {
      const [hx] = main[hover];
      const x = Math.round(X(hx)) + 0.5;
      ctx.strokeStyle = muted; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, PAD.t); ctx.lineTo(x, h - PAD.b); ctx.stroke();
      const rows = [];
      for (const s of series) {
        const p = nearest(s.points, hx);
        if (!p) continue;
        const color = s.color.startsWith('--') ? css(box, s.color) : s.color;
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(X(p[0]), Y(p[1]), 3.5, 0, Math.PI * 2); ctx.fill();
        rows.push(`<div><i style="background:${color}"></i>${s.label ? s.label + ' ' : ''}<b>${fmtY(p[1])}</b></div>`);
      }
      tip.innerHTML = `<div class="chart-tip-time">${fmtX(hx, true)}</div>` + rows.join('');
      tip.hidden = false;
      const tw = tip.offsetWidth;
      tip.style.left = Math.max(0, Math.min(w - tw, x - tw / 2)) + 'px';
    } else tip.hidden = true;
  }

  function nearest(points, x) {
    let lo = 0, hi = points.length - 1;
    if (hi < 0) return null;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (points[mid][0] < x) lo = mid + 1; else hi = mid;
    }
    if (lo > 0 && Math.abs(points[lo - 1][0] - x) <= Math.abs(points[lo][0] - x)) lo--;
    return points[lo];
  }

  function pick(e) {
    const r = canvas.getBoundingClientRect();
    const x = xmin + ((e.clientX - r.left - PAD.l) / (w - PAD.l - PAD.r)) * (xmax - xmin);
    const p = nearest(main, x);
    hover = p ? main.indexOf(p) : -1;
    draw();
  }
  const leave = () => { hover = -1; draw(); };
  canvas.addEventListener('pointermove', pick);
  canvas.addEventListener('pointerdown', pick);
  // A finger lifting off also "leaves"; keep the reading on screen until the next touch.
  canvas.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') leave(); });
  canvas.addEventListener('pointercancel', leave);
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => draw()) : null;
  ro?.observe(box);
  draw();

  return {
    destroy() { ro?.disconnect(); },
    hoverAt(i) { hover = i; draw(); return tip.textContent; }
  };
}

// A small SVG line of the last 7 days, colored by direction.
export function sparkline(values, { width = 96, height = 30, up = true } = {}) {
  const v = (values || []).filter(Number.isFinite);
  if (v.length < 2) return '';
  const step = Math.max(1, Math.floor(v.length / 48));
  const pts = v.filter((_, i) => i % step === 0 || i === v.length - 1);
  const lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo || 1;
  const d = pts.map((y, i) => `${((i / (pts.length - 1)) * width).toFixed(1)},${(2 + (1 - (y - lo) / span) * (height - 4)).toFixed(1)}`).join(' ');
  return `<svg class="spark ${up ? 'up' : 'down'}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true"><polyline points="${d}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
}

export const PALETTE = ['#f7931a', '#627eea', '#26a17b', '#e84142', '#9945ff', '#2a5ada', '#c2a633', '#00aae4', '#e6007a', '#8c8c8c'];

// slices: [{ label, value }] (already sorted); the rest beyond 7 are grouped as 其他.
export function donut(slices, { size = 140, thickness = 22 } = {}) {
  const total = slices.reduce((s, x) => s + x.value, 0);
  if (!(total > 0)) return { svg: '', legend: [] };
  let list = slices.filter(s => s.value > 0);
  if (list.length > 8) {
    const rest = list.slice(7).reduce((s, x) => s + x.value, 0);
    list = [...list.slice(0, 7), { label: '其他', value: rest }];
  }
  const r = (size - thickness) / 2, c = 2 * Math.PI * r;
  let offset = 0;
  const legend = [];
  const arcs = list.map((s, i) => {
    const color = PALETTE[i % PALETTE.length];
    const len = (s.value / total) * c;
    legend.push({ ...s, color, pct: (s.value / total) * 100 });
    const arc = `<circle r="${r}" cx="${size / 2}" cy="${size / 2}" fill="none" stroke="${color}" stroke-width="${thickness}" stroke-dasharray="${len} ${c - len}" stroke-dashoffset="${-offset}"/>`;
    offset += len;
    return arc;
  });
  return {
    svg: `<svg class="donut" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true"><g transform="rotate(-90 ${size / 2} ${size / 2})">${arcs.join('')}</g></svg>`,
    legend
  };
}
