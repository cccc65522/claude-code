// Canvas renderer: grid, bodies (drawn from their outlines, not the convex pieces), joints, tool previews,
// level overlays, little effects, and an optional debug view of the engine's internals.

import { material } from '../engine/materials.js';
import { fuelOf, THERMAL } from '../engine/heat.js';
import { Magnetism, isMagnet, polesOf } from '../engine/magnet.js';
import { passable, portalColor } from '../engine/portal.js';
import { isHole, radiusOf, GRAVITY } from '../engine/gravity.js';

const TAU = Math.PI * 2;

export function readTheme() {
  const cs = getComputedStyle(document.documentElement);
  const v = n => cs.getPropertyValue(n).trim();
  return {
    bg: v('--stage-bg'), grid: v('--grid'), gridMajor: v('--grid-major'), ink: v('--ink'), muted: v('--muted'),
    static: v('--static'), staticEdge: v('--static-edge'), accent: v('--accent'), goal: v('--goal'), water: v('--water'),
    nodraw: v('--nodraw'), joint: v('--joint'), jointFill: v('--joint-fill'), dark: document.documentElement.dataset.theme === 'dark' ||
      (document.documentElement.dataset.theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches)
  };
}

// Darken a #rrggbb colour.
function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.round(((n >> 16) & 255) * k), g = Math.round(((n >> 8) & 255) * k), b = Math.round((n & 255) * k);
  return `rgb(${r},${g},${b})`;
}

// Mix a #rrggbb colour towards charcoal (k = 0…1), for wood that has been burning.
function char(hex, k) {
  if (hex[0] !== '#') return hex;
  const n = parseInt(hex.slice(1), 16), m = (c, to) => Math.round(c + (to - c) * k);
  return `rgb(${m((n >> 16) & 255, 38)},${m((n >> 8) & 255, 26)},${m(n & 255, 20)})`;
}

// How burnt a body looks: 0 untouched … 1 about to fall apart. Warm wood darkens a little before it catches.
function burnt(b) {
  if (b.fuel !== null) {
    const f0 = fuelOf(b);
    return f0 > 0 ? 0.25 + 0.7 * Math.min(1, Math.max(0, 1 - b.fuel / f0)) : 0;
  }
  const th = THERMAL[b.mat];
  return th && th.ignite && b.heat > 0 ? Math.min(0.25, 0.25 * b.heat / th.ignite) : 0;
}

// Flame colours from young (hot) to old, for dark and light backgrounds.
const FLAME_DARK = ['#fff1b8', '#ffc94d', '#ff9a2e', '#ff5f1f', '#c9301a'];
const FLAME_LIGHT = ['#ffd21f', '#ffad14', '#ff7f11', '#f2501a', '#c93418'];

// A soft round blob of a colour (opaque in the middle, fading out), drawn scaled for flames and smoke.
const sprites = new Map();
function blob(color) {
  let c = sprites.get(color);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, color);
  gr.addColorStop(0.45, color);
  gr.addColorStop(1, color + '00');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  sprites.set(color, c);
  return c;
}

// How planets of each material look: the colour of their air and what is on their surface.
const PLANET_LOOK = {
  stone: { air: '#9fd3ff', marks: 'craters' },
  wood: { air: '#ffd9a0', marks: 'bands' },
  rubber: { air: '#ffb0a0', marks: 'bands' },
  ice: { air: '#c8f1ff', marks: 'caps' },
  metal: { air: '#d7e2f0', marks: 'rings' },
  tnt: { air: '#ffb38a', marks: 'craters' }
};

// Where the background grid is drawn, pulled into the dip that a planet or black hole makes (only for show):
// a point at distance r from the centre is drawn δ(r) nearer to it. r − δ(r) still grows with r, so the grid
// never folds over.
function wellsOf(world, alpha) {
  const out = [];
  if (!world.gravitation) return out;
  for (const b of world.bodies) {
    if (!b.gm || (b.tag !== 'planet' && b.tag !== 'hole')) continue;
    const r = radiusOf(b), hole = b.tag === 'hole';
    out.push({
      x: b.px + (b.x - b.px) * alpha, y: b.py + (b.y - b.py) * alpha,
      k: hole ? 1.2 * r * r : 0.3 * r * r, c: hole ? 0.3 * r : 0.2 * r, R: hole ? r * GRAVITY.lens : r * 5
    });
  }
  return out;
}

function polyBounds(pts) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    minX = Math.min(minX, pts[i]); maxX = Math.max(maxX, pts[i]);
    minY = Math.min(minY, pts[i + 1]); maxY = Math.max(maxY, pts[i + 1]);
  }
  return { w: maxX - minX, h: maxY - minY };
}

export class Renderer {
  constructor(canvas, camera) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.camera = camera;
    this.dpr = 1;
    this.theme = null;
    this.effects = [];
    this.flames = []; // flame and smoke particles (only for show: the simulation doesn't see them)
    this.fireT = 0;
    this.debug = false;
    this.edgeCache = new Map();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.canvas.width = Math.max(1, Math.round(r.width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * this.dpr));
    this.camera.resize(r.width, r.height);
  }

  edgeColor(b) {
    if (!b.color) return material(b.mat).edge;
    let c = this.edgeCache.get(b.color);
    if (!c) { c = shade(b.color, 0.62); this.edgeCache.set(b.color, c); }
    return c;
  }

  // Transform the context so drawing happens in a body's local coordinates (interpolated between steps).
  // With this.warp set to a portal end, the body is drawn where the portal pair maps it (its "ghost").
  bodyTransform(b, alpha) {
    const cam = this.camera, ctx = this.ctx;
    let x = b.px + (b.x - b.px) * alpha, y = b.py + (b.y - b.py) * alpha, a = b.pa + (b.angle - b.pa) * alpha;
    if (this.warp) {
      const e = this.warp, o = e.other, rx = x - e.x, ry = y - e.y;
      x = o.x + e.rc * rx - e.rs * ry;
      y = o.y + e.rs * rx + e.rc * ry;
      a += e.theta;
    }
    const s = cam.scale;
    const c = Math.cos(a), sn = Math.sin(a);
    const sx = (x - cam.x) * s + cam.width / 2, sy = cam.height / 2 - (y - cam.y) * s;
    // local (lx, ly) → screen: [c −s; −s −c]·(lx, ly)·scale + (sx, sy), with y flipped
    ctx.setTransform(this.dpr * s * c, -this.dpr * s * sn, -this.dpr * s * sn, -this.dpr * s * c, this.dpr * sx, this.dpr * sy);
  }

  shapePath(spec) {
    const ctx = this.ctx;
    ctx.beginPath();
    switch (spec.t) {
      case 'circle': ctx.arc(0, 0, spec.r, 0, TAU); break;
      case 'box': ctx.rect(-spec.w / 2, -spec.h / 2, spec.w, spec.h); break;
      case 'poly': {
        const p = spec.pts;
        ctx.moveTo(p[0], p[1]);
        for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
        ctx.closePath();
        break;
      }
      case 'line': {
        const p = spec.pts;
        ctx.moveTo(p[0], p[1]);
        for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
        break;
      }
    }
  }

  drawBody(b, alpha, highlight) {
    const ctx = this.ctx, th = this.theme, spec = b.shapeSpec;
    const px = 1 / this.camera.scale; // one screen pixel in local units
    this.bodyTransform(b, alpha);
    const mat = material(b.mat);
    const glass = mat.breakable === true;
    if (b.tag === 'magnet') { this.drawMagnet(b, spec, px, highlight); return; }
    if (b.tag === 'planet' && spec.t === 'circle') { this.drawPlanet(b, spec, px, highlight, alpha); return; }
    // fixed things are drawn in the ground colour, except glass, which should always look like glass
    let fill = b.isStatic && !glass ? th.static : b.color || mat.color;
    let edge = b.isStatic && !glass ? th.staticEdge : this.edgeColor(b);
    const charred = b.isStatic || b.mat === 'tnt' ? 0 : burnt(b);
    if (charred > 0) {
      fill = char(b.color || mat.color, charred);
      edge = b.burning ? '#ff7a2a' : char(mat.edge, charred);
    }
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (b.tag === 'link' && spec.t === 'box' && spec.h <= 0.15) {
      // thin rope links: draw as one continuous cord
      ctx.beginPath();
      ctx.moveTo(-spec.w / 2, 0);
      ctx.lineTo(spec.w / 2, 0);
      ctx.strokeStyle = edge;
      ctx.lineWidth = Math.max(spec.h * 1.15, 2.2 * px);
      ctx.stroke();
      ctx.strokeStyle = fill;
      ctx.lineWidth = Math.max(spec.h * 0.6, 1.2 * px);
      ctx.stroke();
      if (highlight) this.highlightPath(spec, px, b);
      return;
    }
    if (spec.t === 'line') {
      this.shapePath(spec);
      ctx.strokeStyle = edge;
      ctx.lineWidth = spec.w;
      ctx.stroke();
      ctx.strokeStyle = fill;
      ctx.lineWidth = Math.max(spec.w - 3 * px, spec.w * 0.4);
      ctx.stroke();
    } else {
      this.shapePath(spec);
      ctx.fillStyle = fill;
      if (glass) ctx.globalAlpha = 0.55;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = edge;
      ctx.lineWidth = Math.min(1.6 * px, 0.08);
      ctx.stroke();
      if (glass && b.tag !== 'shard') {
        // a couple of reflections
        const bb = spec.t === 'circle' ? { w: spec.r * 2, h: spec.r * 2 } : spec.t === 'box' ? spec : polyBounds(spec.pts);
        const k = Math.min(bb.w, bb.h) * 0.3;
        ctx.save();
        this.shapePath(spec);
        ctx.clip();
        ctx.strokeStyle = '#ffffff';
        ctx.globalAlpha = 0.7;
        ctx.lineWidth = Math.max(2 * px, k * 0.18);
        ctx.beginPath();
        ctx.moveTo(-bb.w * 0.35, bb.h * 0.5); ctx.lineTo(-bb.w * 0.35 + k, -bb.h * 0.5);
        ctx.moveTo(-bb.w * 0.2, bb.h * 0.5); ctx.lineTo(-bb.w * 0.2 + k * 0.6, -bb.h * 0.5);
        ctx.stroke();
        ctx.restore();
      }
      if (spec.t === 'circle') {
        // a mark so rotation is visible
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(spec.r * 0.92, 0);
        ctx.lineWidth = Math.min(1.6 * px, spec.r * 0.15);
        ctx.stroke();
      }
      if (b.mat === 'tnt' && !b.isStatic) this.drawTnt(b, spec, px);
      if (b.mat === 'ice' && !b.isStatic) {
        ctx.globalAlpha = 0.5;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2 * px;
        ctx.beginPath();
        const r = spec.t === 'circle' ? spec.r * 0.55 : Math.min(spec.w || 1, spec.h || 1) * 0.3;
        ctx.moveTo(-r, r * 0.4); ctx.lineTo(-r * 0.3, r);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
    if (b.tag === 'laser') {
      // the lens at the front, in the colour of the beam
      const w = spec.w / 2, r = spec.h * 0.42;
      ctx.beginPath();
      ctx.arc(w - r * 0.4, 0, r, 0, TAU);
      ctx.fillStyle = b.beam === 'white' ? '#ffffff' : '#ff3b30';
      ctx.fill();
      ctx.lineWidth = Math.min(1.6 * px, 0.05);
      ctx.strokeStyle = '#1b1d22';
      ctx.stroke();
    }
    if (b.tag === 'ball') {
      // the level's ball gets a face so it's easy to spot
      ctx.fillStyle = '#ffffff';
      const r = spec.r || 0.3;
      ctx.beginPath();
      ctx.arc(r * 0.32, r * 0.25, r * 0.2, 0, TAU);
      ctx.arc(-r * 0.32, r * 0.25, r * 0.2, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#2a2a30';
      ctx.beginPath();
      ctx.arc(r * 0.36, r * 0.22, r * 0.09, 0, TAU);
      ctx.arc(-r * 0.28, r * 0.22, r * 0.09, 0, TAU);
      ctx.fill();
    }
    if (highlight) this.highlightPath(spec, px, b);
  }

  // TNT: dark bands and a label; with its fuse lit it blinks white, faster and faster.
  drawTnt(b, spec, px) {
    const ctx = this.ctx;
    const bb = spec.t === 'circle' ? { w: spec.r * 2, h: spec.r * 2 } : spec.t === 'box' ? spec : polyBounds(spec.pts);
    ctx.save();
    this.shapePath(spec);
    ctx.clip();
    ctx.fillStyle = 'rgba(40,10,8,0.55)';
    const band = bb.h * 0.11;
    ctx.fillRect(-bb.w, bb.h * 0.28 - band / 2, 2 * bb.w, band);
    ctx.fillRect(-bb.w, -bb.h * 0.28 - band / 2, 2 * bb.w, band);
    if (b.burning) {
      const left = Math.max(0, Math.min(1, (b.fuel ?? 0) / 0.7));
      const blink = Math.sin(performance.now() / 1000 * (8 + 40 * (1 - left)) * Math.PI);
      if (blink > 0) {
        ctx.fillStyle = '#ffffff';
        ctx.globalAlpha = 0.55 * blink;
        this.shapePath(spec);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
    ctx.restore();
    const size = Math.min(bb.w, bb.h);
    if (size / px >= 22) {
      // the label, upright-ish: flipped back because the body transform has y pointing up
      ctx.save();
      ctx.scale(px, -px); // screen pixels, y down again
      ctx.font = `800 ${Math.round(size / px * 0.34)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fff4e6';
      ctx.fillText('TNT', 0, 0);
      ctx.restore();
    }
  }

  // A bar magnet: the north half red, the south half blue (letters are drawn later, upright).
  drawMagnet(b, spec, px, highlight) {
    const ctx = this.ctx, w = spec.w / 2, hh = spec.h / 2;
    ctx.fillStyle = '#3a72d6';
    ctx.fillRect(-w, -hh, w, 2 * hh);
    ctx.fillStyle = '#e5484d';
    ctx.fillRect(0, -hh, w, 2 * hh);
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(-w, hh * 0.25, 2 * w, hh * 0.45);
    this.shapePath(spec);
    ctx.strokeStyle = '#1b1d22';
    ctx.lineWidth = Math.min(1.6 * px, 0.06);
    ctx.stroke();
    if (b.isStatic) {
      // a fixed magnet: a little bolt in the middle
      ctx.beginPath();
      ctx.arc(0, 0, Math.min(hh * 0.35, 0.06), 0, TAU);
      ctx.fillStyle = '#1b1d22';
      ctx.fill();
    }
    if (highlight) this.highlightPath(spec, px, b);
  }

  // N and S on the magnets, upright whatever the magnet's angle.
  drawPoleLetters(world, alpha) {
    const ctx = this.ctx, cam = this.camera;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    for (const b of world.bodies) {
      if (b.tag !== 'magnet') continue;
      const h = b.shapeSpec.h * cam.scale;
      if (h < 9) continue;
      ctx.font = `600 ${Math.round(Math.min(18, h * 0.62))}px system-ui, sans-serif`;
      const x = b.px + (b.x - b.px) * alpha, y = b.py + (b.y - b.py) * alpha, a = b.pa + (b.angle - b.pa) * alpha;
      const L = b.shapeSpec.w * 0.3, c = Math.cos(a), s = Math.sin(a);
      const n = cam.toScreen(x + c * L, y + s * L), so = cam.toScreen(x - c * L, y - s * L);
      ctx.fillText('N', n.x, n.y);
      ctx.fillText('S', so.x, so.y);
    }
  }

  // Field lines: start around each north pole and follow the field until a south pole (or out of view).
  drawField(world, view) {
    // lines follow the field of the real magnets; weak ones (compass needles) feel it but are left out of it
    const magnets = world.bodies.filter(b => isMagnet(b) && b.mag >= 0.5);
    if (!magnets.length || magnets.length > 16) return;
    const ctx = this.ctx, cam = this.camera, dark = this.theme.dark;
    const P = [0, 0, 0, 0], f = { x: 0, y: 0 }, souths = [];
    for (const M of magnets) { polesOf(M, P); souths.push(P[2], P[3]); }
    const pad = 3, step = 0.07;
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = dark ? 'rgba(150,175,255,0.38)' : 'rgba(55,85,170,0.3)';
    ctx.fillStyle = ctx.strokeStyle;
    for (const M of magnets) {
      polesOf(M, P);
      const n = Math.round(12 * Math.min(1.5, M.mag));
      for (let k = 0; k < n; k++) {
        // start just off the north pole (usually still inside the magnet) and draw from where the line comes out
        const a = M.angle + (k + 0.5) / n * TAU;
        let x = P[0] + Math.cos(a) * 0.14, y = P[1] + Math.sin(a) * 0.14;
        let p, arrow = null, drawn = -1;
        ctx.beginPath();
        for (let i = 0; i < 360; i++) {
          if (drawn < 0 && !M.contains(x, y)) {
            drawn = 0;
            p = cam.toScreen(x, y);
            ctx.moveTo(p.x, p.y);
          }
          // midpoint step along the field direction
          let l = Magnetism.field(magnets, x, y, f);
          if (!(l > 1e-9)) break;
          const mx = x + f.x / l * step * 0.5, my = y + f.y / l * step * 0.5;
          l = Magnetism.field(magnets, mx, my, f);
          if (!(l > 1e-9)) break;
          x += f.x / l * step; y += f.y / l * step;
          let home = false;
          for (let s = 0; s < souths.length; s += 2) if ((x - souths[s]) * (x - souths[s]) + (y - souths[s + 1]) * (y - souths[s + 1]) < 0.01) { home = true; break; }
          if (home) break;
          if (drawn < 0) continue; // still inside: a line heading straight for its own south pole never shows
          p = cam.toScreen(x, y);
          ctx.lineTo(p.x, p.y);
          if (++drawn === 12) arrow = { x: p.x, y: p.y, dx: f.x / l, dy: -f.y / l };
          if (x < view.minX - pad || x > view.maxX + pad || y < view.minY - pad || y > view.maxY + pad) break;
        }
        ctx.stroke();
        if (arrow) {
          // a small arrowhead showing the direction (north → south outside the magnet)
          const { x: ax, y: ay, dx, dy } = arrow;
          ctx.beginPath();
          ctx.moveTo(ax + dx * 5, ay + dy * 5);
          ctx.lineTo(ax - dx * 3 - dy * 3.5, ay - dy * 3 + dx * 3.5);
          ctx.lineTo(ax - dx * 3 + dy * 3.5, ay - dy * 3 - dx * 3.5);
          ctx.closePath();
          ctx.fill();
        }
      }
    }
  }

  highlightPath(spec, px, b) {
    const ctx = this.ctx;
    if (b.tag === 'link' && spec.t === 'box') {
      ctx.beginPath();
      ctx.rect(-spec.w / 2, -spec.h / 2, spec.w, spec.h);
    } else this.shapePath(spec);
    ctx.strokeStyle = this.theme.accent;
    ctx.lineWidth = (spec.t === 'line' ? spec.w + 5 * px : 3 * px);
    ctx.globalAlpha = spec.t === 'line' ? 0.45 : 1;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Drawing in world coordinates (metres, y up).
  worldTransform() {
    const cam = this.camera, s = cam.scale, d = this.dpr;
    this.ctx.setTransform(d * s, 0, 0, -d * s, d * (cam.width / 2 - cam.x * s), d * (cam.height / 2 + cam.y * s));
  }

  // Clip to the side a portal faces (what is behind an opening is on its way out of the other end).
  clipFront(e) {
    const ctx = this.ctx, L = 1e4;
    this.worldTransform();
    ctx.beginPath();
    ctx.moveTo(e.x - e.tx * L, e.y - e.ty * L);
    ctx.lineTo(e.x + e.tx * L, e.y + e.ty * L);
    ctx.lineTo(e.x + e.tx * L + e.nx * L, e.y + e.ty * L + e.ny * L);
    ctx.lineTo(e.x - e.tx * L + e.nx * L, e.y - e.ty * L + e.ny * L);
    ctx.closePath();
    ctx.clip();
  }

  // The linked portal a body is partly through (its centre in line with the opening, its outline across it).
  portalOf(b, ends) {
    if (!ends.length || b.type !== 2 || !passable(b)) return null;
    for (const e of ends) {
      const rx = b.cx - e.x, ry = b.cy - e.y;
      const u = rx * e.tx + ry * e.ty;
      if (u <= -e.hw || u >= e.hw) continue;
      const s = rx * e.nx + ry * e.ny;
      if (s >= b.extent || s <= -b.extent) continue;
      return e;
    }
    return null;
  }

  // A body going through a portal: the part in front of this end, and the part already out of the other end.
  drawThrough(b, e, alpha, highlight) {
    const ctx = this.ctx;
    ctx.save();
    this.clipFront(e);
    this.drawBody(b, alpha, highlight);
    ctx.restore();
    ctx.save();
    this.clipFront(e.other);
    this.warp = e;
    try { this.drawBody(b, alpha, false); } finally { this.warp = null; }
    ctx.restore();
  }

  // A portal seen edge-on: a glowing oval on the surface it sits on, brighter on the side it faces. back: the
  // dark inside and the glow (drawn behind moving things); otherwise the rim (drawn over them).
  drawPortal(e, now, back, selected) {
    const ctx = this.ctx, px = 1 / this.camera.scale;
    const linked = !!e.other;
    const color = linked ? portalColor(e.body.pid) : '#8a8f99';
    const hw = e.hw, rv = Math.max(0.12, hw * 0.2);
    this.worldTransform();
    ctx.translate(e.x, e.y);
    ctx.transform(e.tx, e.ty, e.nx, e.ny, 0, 0); // local: x along the opening, y the way it faces
    if (back) {
      if (linked) {
        // light spilling out of the front
        ctx.save();
        ctx.beginPath();
        ctx.rect(-hw * 1.6, 0, hw * 3.2, hw * 1.6);
        ctx.clip();
        ctx.scale(1, 0.55);
        const g = ctx.createRadialGradient(0, 0, hw * 0.2, 0, 0, hw * 1.5);
        g.addColorStop(0, color + '66');
        g.addColorStop(1, color + '00');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, hw * 1.5, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
      ctx.beginPath();
      ctx.ellipse(0, 0, hw, rv, 0, 0, TAU);
      const g2 = ctx.createRadialGradient(0, 0, 0, 0, 0, hw);
      g2.addColorStop(0, this.theme.dark ? '#05030a' : '#1b1426');
      g2.addColorStop(0.7, this.theme.dark ? '#120a22' : '#2c2140');
      g2.addColorStop(1, color);
      ctx.fillStyle = g2;
      ctx.globalAlpha = linked ? 0.92 : 0.5;
      ctx.fill();
      ctx.globalAlpha = 1;
      return;
    }
    ctx.lineWidth = Math.max(3 * px, 0.04);
    ctx.strokeStyle = color;
    ctx.globalAlpha = linked ? 1 : 0.7;
    if (!linked) ctx.setLineDash([0.12, 0.08]);
    ctx.beginPath();
    ctx.ellipse(0, 0, hw, rv, 0, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    if (linked) {
      // a swirl running round the rim
      ctx.lineWidth = Math.max(2 * px, 0.025);
      ctx.strokeStyle = '#ffffff';
      ctx.globalAlpha = 0.75;
      ctx.setLineDash([hw * 0.35, hw * 0.5]);
      ctx.lineDashOffset = -now * 0.0012;
      ctx.beginPath();
      ctx.ellipse(0, 0, hw * 0.86, rv * 0.7, 0, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineDashOffset = 0;
    }
    if (selected) {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = this.theme.accent || '#4f9de0';
      ctx.lineWidth = 2 * px;
      ctx.setLineDash([5 * px, 4 * px]);
      ctx.beginPath();
      ctx.ellipse(0, 0, hw + 6 * px, rv + 6 * px, 0, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.globalAlpha = 1;
  }

  // A planet: its material's colour with surface marks that turn with it, in a thin glowing atmosphere, lit from
  // the top left. Selected, it also shows how far its pull reaches (the circle where it pulls with 1 m/s²).
  drawPlanet(b, spec, px, highlight, alpha) {
    const ctx = this.ctx, mat = material(b.mat), r = spec.r;
    const base = b.color || mat.color, look = PLANET_LOOK[b.mat] || PLANET_LOOK.stone;
    const air = ctx.createRadialGradient(0, 0, r * 0.96, 0, 0, r * 1.3);
    air.addColorStop(0, look.air + (this.theme.dark ? '99' : 'cc'));
    air.addColorStop(1, look.air + '00');
    ctx.fillStyle = air;
    ctx.beginPath(); ctx.arc(0, 0, r * 1.3, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU);
    ctx.fillStyle = base;
    ctx.fill();
    ctx.save();
    ctx.clip();
    // surface marks from a little generator seeded by the body id (only for looks)
    let seed = (b.id * 7919) % 233280;
    const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
    if (look.marks === 'craters') {
      for (let i = 0; i < 8; i++) {
        const a = rnd() * TAU, d = Math.sqrt(rnd()) * r * 0.85, cr = r * (0.07 + rnd() * 0.15);
        const x = Math.cos(a) * d, y = Math.sin(a) * d;
        ctx.beginPath(); ctx.arc(x, y, cr, 0, TAU);
        ctx.fillStyle = shade(base, 0.84); ctx.fill();
        ctx.beginPath(); ctx.arc(x + cr * 0.18, y - cr * 0.18, cr * 0.75, 0, TAU);
        ctx.fillStyle = shade(base, 0.72); ctx.globalAlpha = 0.55; ctx.fill(); ctx.globalAlpha = 1;
      }
    } else if (look.marks === 'bands') {
      for (let i = 0; i < 7; i++) {
        const y = -r + (i + 0.3 + rnd() * 0.4) * (2 * r / 7), hb = r * (0.06 + rnd() * 0.12);
        ctx.fillStyle = i % 2 ? shade(base, 0.8) : '#ffffff';
        ctx.globalAlpha = i % 2 ? 0.7 : 0.22;
        ctx.beginPath();
        ctx.moveTo(-r, y - hb);
        for (let k = 0; k <= 8; k++) ctx.lineTo(-r + k * r / 4, y - hb + Math.sin(k * 1.3 + i) * hb * 0.35);
        ctx.lineTo(r, y + hb);
        for (let k = 8; k >= 0; k--) ctx.lineTo(-r + k * r / 4, y + hb + Math.sin(k * 1.1 + i * 2) * hb * 0.35);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else if (look.marks === 'caps') {
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = 0.85;
      ctx.beginPath(); ctx.ellipse(0, r * 0.95, r * 0.75, r * 0.32, 0, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(r * 0.1, -r * 0.97, r * 0.6, r * 0.25, 0, 0, TAU); ctx.fill();
      ctx.globalAlpha = 0.35;
      for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.arc((rnd() - 0.5) * r, (rnd() - 0.5) * r, r * (0.1 + rnd() * 0.12), 0, TAU); ctx.fill(); }
      ctx.globalAlpha = 1;
    } else {
      ctx.strokeStyle = shade(base, 0.7);
      ctx.lineWidth = Math.max(px, r * 0.03);
      for (let i = 1; i <= 3; i++) { ctx.beginPath(); ctx.arc(0, 0, r * i / 4, 0, TAU); ctx.stroke(); }
      ctx.beginPath(); ctx.moveTo(-r, 0); ctx.lineTo(r, 0); ctx.moveTo(0, -r); ctx.lineTo(0, r); ctx.stroke();
    }
    ctx.restore();
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU);
    ctx.strokeStyle = this.edgeColor(b);
    ctx.lineWidth = Math.min(1.6 * px, 0.08);
    ctx.stroke();
    if (!this.warp) {
      // light and shade that don't turn with it
      const x = b.px + (b.x - b.px) * alpha, y = b.py + (b.y - b.py) * alpha;
      this.worldTransform();
      const g = ctx.createRadialGradient(x - r * 0.4, y + r * 0.4, r * 0.05, x, y, r * 1.02);
      g.addColorStop(0, 'rgba(255,255,255,0.3)');
      g.addColorStop(0.45, 'rgba(255,255,255,0)');
      g.addColorStop(0.8, 'rgba(0,0,0,0.14)');
      g.addColorStop(1, 'rgba(0,0,0,0.42)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
      if (highlight) {
        ctx.strokeStyle = this.theme.accent;
        ctx.lineWidth = 3 * px;
        ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
        const reach = Math.sqrt(b.gm);
        if (reach > r * 1.2) {
          ctx.lineWidth = 1.5 * px;
          ctx.globalAlpha = 0.6;
          ctx.setLineDash([6 * px, 6 * px]);
          ctx.beginPath(); ctx.arc(x, y, reach, 0, TAU); ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
        }
      }
    } else if (highlight) this.highlightPath(spec, px, b);
  }

  // A black hole: the horizon (black: nothing comes back out), a thin bright ring of light just outside it, and
  // hot gas swirling in, faster the closer it is (as orbits are: ω ∝ r^−1.5). Drawn over what moves, so what
  // falls in disappears behind the horizon.
  drawHole(b, alpha, now, selected) {
    const ctx = this.ctx, r = radiusOf(b), px = 1 / this.camera.scale;
    const x = b.px + (b.x - b.px) * alpha, y = b.py + (b.y - b.py) * alpha;
    this.worldTransform();
    const g = ctx.createRadialGradient(x, y, r, x, y, r * 3.2);
    g.addColorStop(0, 'rgba(255,196,110,0.9)');
    g.addColorStop(0.15, 'rgba(255,128,48,0.5)');
    g.addColorStop(0.45, 'rgba(214,64,150,0.14)');
    g.addColorStop(1, 'rgba(110,40,170,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r * 3.2, 0, TAU); ctx.fill();
    ctx.lineCap = 'round';
    for (let i = 0; i < 16; i++) {
      const u = (i * 0.618034) % 1, k = 1.1 + u * 1.5;
      const spin = 2.4 / (k * Math.sqrt(k));
      const a0 = i * 2.39996 + now * 0.0011 * spin, len = 0.5 + ((i * 0.377) % 1) * 1.3;
      ctx.beginPath();
      ctx.arc(x, y, r * k, a0, a0 + len);
      ctx.strokeStyle = i % 3 ? '#ffae42' : '#fff3cf';
      ctx.globalAlpha = 0.2 + 0.6 * (1 - u);
      ctx.lineWidth = Math.max(1.2 * px, r * (0.035 + 0.05 * (1 - u)));
      ctx.stroke();
    }
    ctx.globalAlpha = 0.95;
    ctx.beginPath(); ctx.arc(x, y, r * 1.045, 0, TAU);
    ctx.strokeStyle = '#fff6dc';
    ctx.lineWidth = Math.max(1.6 * px, r * 0.06);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU);
    ctx.fillStyle = '#000000';
    ctx.fill();
    if (selected) {
      ctx.strokeStyle = this.theme.accent;
      ctx.lineWidth = 2 * px;
      ctx.setLineDash([5 * px, 4 * px]);
      ctx.beginPath(); ctx.arc(x, y, r * 1.35 + 4 * px, 0, TAU); ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // Fading paths behind things that move under planets' pull, so orbits show (only for looks).
  updateTrails(world, alpha) {
    const trails = this.trails || (this.trails = new Map());
    const on = world.gravitation && world.gravitation.list.length;
    if (!on) { if (trails.size) trails.clear(); return; }
    const stamp = (this.trailStamp = (this.trailStamp || 0) + 1);
    for (const b of world.bodies) {
      if (b.type !== 2 || b.tag === 'jelly' || b.tag === 'link' || !b.fixtures.length) continue;
      let t = trails.get(b);
      if (!b.awake) { if (t) t.stamp = stamp; continue; }
      const x = b.px + (b.x - b.px) * alpha + (b.cx - b.x), y = b.py + (b.y - b.py) * alpha + (b.cy - b.y);
      if (!t) { if (trails.size >= 80) continue; t = { pts: [], stamp }; trails.set(b, t); }
      t.stamp = stamp;
      const n = t.pts.length;
      if (n) {
        const dx = x - t.pts[n - 2], dy = y - t.pts[n - 1], d2 = dx * dx + dy * dy;
        if (d2 > 9) t.pts.length = 0; // went through a portal
        else if (d2 < 0.0025) continue;
      }
      t.pts.push(x, y);
      if (t.pts.length > 240) t.pts.splice(0, 2);
    }
    for (const [b, t] of trails) if (t.stamp !== stamp || !b.world) trails.delete(b);
  }

  drawTrails() {
    if (!this.trails || !this.trails.size) return;
    const ctx = this.ctx, cam = this.camera;
    this.screenTransform();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2;
    for (const [b, t] of this.trails) {
      const p = t.pts, n = p.length / 2;
      if (n < 3) continue;
      ctx.strokeStyle = b.tag === 'planet' ? (PLANET_LOOK[b.mat] || PLANET_LOOK.stone).air : b.color || material(b.mat).color;
      // in pieces, fading towards the old end
      const parts = 6;
      for (let k = 0; k < parts; k++) {
        const i0 = Math.floor(k * (n - 1) / parts), i1 = Math.floor((k + 1) * (n - 1) / parts);
        if (i1 <= i0) continue;
        ctx.globalAlpha = 0.08 + 0.55 * (k + 1) / parts;
        ctx.beginPath();
        for (let i = i0; i <= i1; i++) {
          const s = cam.toScreen(p[2 * i], p[2 * i + 1]);
          if (i === i0) ctx.moveTo(s.x, s.y); else ctx.lineTo(s.x, s.y);
        }
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  // Something falling into a black hole: stretched along the way in and squeezed across it, spinning, glowing,
  // shrinking to nothing at the centre.
  drawSwallow(e, t) {
    const ctx = this.ctx, b = e.body;
    const ease = t * t, hx = e.hole.x, hy = e.hole.y;
    const x = e.x + (hx - e.x) * ease, y = e.y + (hy - e.y) * ease;
    const dir = Math.atan2(hy - e.y, hx - e.x);
    ctx.save();
    this.worldTransform();
    ctx.translate(x, y);
    ctx.rotate(dir);
    ctx.scale((1 + 2.5 * t) * (1 - t) + 1e-3, (1 - t) * (1 - t) + 1e-3);
    ctx.rotate(e.a + t * 6 - dir);
    this.shapePath(b.shapeSpec);
    ctx.globalAlpha = 1 - t * 0.5;
    const color = t > 0.35 ? '#ffb347' : b.color || material(b.mat).color;
    if (b.shapeSpec.t === 'line') { ctx.strokeStyle = color; ctx.lineWidth = b.shapeSpec.w; ctx.stroke(); } else { ctx.fillStyle = color; ctx.fill(); }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  screenTransform() {
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  // Joint anchor positions in screen space (interpolated with the bodies).
  anchorScreen(j, which, alpha) {
    const b = which === 'a' ? j.bodyA : j.bodyB, l = which === 'a' ? j.localA : j.localB;
    const x = b.px + (b.x - b.px) * alpha, y = b.py + (b.y - b.py) * alpha, a = b.pa + (b.angle - b.pa) * alpha;
    const c = Math.cos(a), s = Math.sin(a);
    return this.camera.toScreen(x + c * l.x - s * l.y, y + s * l.x + c * l.y);
  }

  drawJoint(j, alpha, selected, time) {
    if (j.kind === 'rope') return;
    if (j.rope) {
      // a rope end tied to the background or to something fixed gets a small anchor
      if (j.bodyA.isStatic || j.bodyB.isStatic) {
        const p = this.anchorScreen(j, 'b', alpha);
        this.ctx.fillStyle = this.theme.jointFill;
        this.ctx.strokeStyle = this.theme.joint;
        this.ctx.lineWidth = 1.5;
        this.ctx.beginPath(); this.ctx.arc(p.x, p.y, 3.5, 0, TAU); this.ctx.fill(); this.ctx.stroke();
      }
      return;
    }
    const ctx = this.ctx, th = this.theme;
    if (j.type === 'mouse') {
      const a = this.anchorScreen(j, 'b', alpha), t = this.camera.toScreen(j.target.x, j.target.y);
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = th.accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(t.x, t.y); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = th.accent;
      ctx.beginPath(); ctx.arc(t.x, t.y, 3, 0, TAU); ctx.fill();
      return;
    }
    const a = this.anchorScreen(j, 'a', alpha), b = this.anchorScreen(j, 'b', alpha);
    if (j.kind === 'spring') {
      const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
      const nx = -dy / l, ny = dx / l, coils = 10, amp = Math.max(3, Math.min(8, this.camera.scale * 0.12));
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      const lead = Math.min(10, l * 0.1);
      ctx.lineTo(a.x + dx / l * lead, a.y + dy / l * lead);
      for (let i = 0; i < coils * 2; i++) {
        const t = (lead + (l - 2 * lead) * (i + 0.5) / (coils * 2)) / l, side = i % 2 ? -1 : 1;
        ctx.lineTo(a.x + dx * t + nx * amp * side, a.y + dy * t + ny * amp * side);
      }
      ctx.lineTo(b.x - dx / l * lead, b.y - dy / l * lead);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = selected ? th.accent : th.joint;
      ctx.lineWidth = selected ? 2.5 : 1.6;
      ctx.stroke();
      this.dot(a, 3); this.dot(b, 3);
      return;
    }
    if (j.kind === 'rod') {
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = selected ? th.accent : th.joint;
      ctx.lineWidth = selected ? 2.5 : 1.4;
      ctx.stroke();
      this.dot(a, 2.5);
      return;
    }
    const r = Math.max(4, Math.min(7, this.camera.scale * 0.1));
    if (j.kind === 'weld') {
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(-(j.bodyB.angle));
      ctx.fillStyle = th.jointFill;
      ctx.strokeStyle = selected ? th.accent : th.joint;
      ctx.lineWidth = selected ? 2.5 : 1.5;
      ctx.beginPath(); ctx.rect(-r, -r, 2 * r, 2 * r); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-r * 0.6, -r * 0.6); ctx.lineTo(r * 0.6, r * 0.6); ctx.moveTo(r * 0.6, -r * 0.6); ctx.lineTo(-r * 0.6, r * 0.6); ctx.stroke();
      ctx.restore();
      return;
    }
    // pin / motor
    ctx.fillStyle = th.jointFill;
    ctx.strokeStyle = selected ? th.accent : th.joint;
    ctx.lineWidth = selected ? 2.5 : 1.5;
    ctx.beginPath(); ctx.arc(b.x, b.y, r, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(b.x, b.y, r * 0.35, 0, TAU); ctx.fillStyle = selected ? th.accent : th.joint; ctx.fill();
    if (j.enableMotor) {
      // a spinning arrow, in the direction of the motor (y flips the sense on screen)
      const dir = j.motorSpeed >= 0 ? -1 : 1, R = r + 5;
      const start = (time * Math.min(Math.abs(j.motorSpeed), 8) * dir) % TAU;
      ctx.beginPath();
      ctx.arc(b.x, b.y, R, start, start + dir * 4.2, dir < 0);
      ctx.strokeStyle = selected ? th.accent : '#e07b39';
      ctx.lineWidth = 2;
      ctx.stroke();
      const end = start + dir * 4.2;
      const ex = b.x + Math.cos(end) * R, ey = b.y + Math.sin(end) * R;
      const tx = -Math.sin(end) * dir, ty = Math.cos(end) * dir;
      ctx.beginPath();
      ctx.moveTo(ex + tx * 5, ey + ty * 5);
      ctx.lineTo(ex - ty * 3.5, ey + tx * 3.5);
      ctx.lineTo(ex + ty * 3.5, ey - tx * 3.5);
      ctx.closePath();
      ctx.fillStyle = ctx.strokeStyle;
      ctx.fill();
    }
  }

  // Laser light: a soft wide glow under a thin bright core, brighter where the beam is stronger.
  drawBeams(tr) {
    const ctx = this.ctx, cam = this.camera;
    this.screenTransform();
    ctx.lineCap = 'round';
    // where all the colours of a white beam still run together, draw one white beam
    const key = s => `${s.x0.toFixed(4)},${s.y0.toFixed(4)},${s.x1.toFixed(4)},${s.y1.toFixed(4)}`;
    const count = new Map();
    for (const s of tr.segments) count.set(key(s), (count.get(key(s)) || 0) + 1);
    const segs = [], seen = new Set();
    for (const s of tr.segments) {
      const k = key(s), n = count.get(k);
      if (n >= 5) {
        if (seen.has(k)) continue;
        seen.add(k);
        segs.push({ ...s, color: this.theme.dark ? '#ffffff' : '#fff7e0', white: true });
      } else segs.push(s);
    }
    for (const pass of [0, 1]) {
      for (const s of segs) {
        ctx.beginPath();
        if (s.pts) {
          ctx.lineJoin = 'round';
          for (let k = 0; k < s.pts.length; k += 2) {
            const p = cam.toScreen(s.pts[k], s.pts[k + 1]);
            if (k) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y);
          }
        } else {
          const a = cam.toScreen(s.x0, s.y0), b = cam.toScreen(s.x1, s.y1);
          ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
        }
        if (s.white && !this.theme.dark) {
          // white light on a light page: a warm glow and a dark-edged white core, so it still shows
          if (!pass) { ctx.strokeStyle = '#f0b93e'; ctx.globalAlpha = 0.35 * s.i; ctx.lineWidth = 8; ctx.stroke(); continue; }
          ctx.strokeStyle = '#8a6a26'; ctx.globalAlpha = 0.7; ctx.lineWidth = 3.4; ctx.stroke();
          ctx.strokeStyle = '#ffffff'; ctx.globalAlpha = 1; ctx.lineWidth = 1.8; ctx.stroke();
          continue;
        }
        ctx.strokeStyle = pass ? (this.theme.dark ? '#ffffff' : s.color) : s.color;
        ctx.globalAlpha = pass ? Math.min(1, 0.25 + s.i) : 0.22 * s.i;
        ctx.lineWidth = pass ? 1.6 : 7;
        ctx.stroke();
        if (pass && this.theme.dark) {
          ctx.strokeStyle = s.color;
          ctx.globalAlpha = 0.8 * s.i;
          ctx.lineWidth = 3;
          ctx.stroke();
        }
      }
    }
    for (const p of tr.spots) {
      const c = cam.toScreen(p.x, p.y);
      ctx.globalAlpha = 0.5 * p.i;
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(c.x, c.y, 6, 0, TAU); ctx.fill();
      ctx.globalAlpha = Math.min(1, p.i + 0.2);
      ctx.beginPath(); ctx.arc(c.x, c.y, 2.2, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Jelly: a smooth skin through the outline particles, pushed out by their radius.
  drawSoft(sb, alpha, selected) {
    const pts = sb.outlinePoints(sb.particles[0].awake ? alpha : 1);
    const n = pts.length;
    if (n < 3) return;
    const ctx = this.ctx, cam = this.camera, r = sb.particles[0].fixtures[0].shape.r;
    this.screenTransform();
    const sk = [];
    let cx = 0, cy = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n], p = pts[i];
      let nx = b.y - a.y, ny = -(b.x - a.x);
      const l = Math.hypot(nx, ny) || 1;
      nx /= l; ny /= l;
      sk.push(cam.toScreen(p.x + nx * r, p.y + ny * r));
      cx += p.x; cy += p.y;
    }
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    ctx.beginPath();
    let m = mid(sk[n - 1], sk[0]);
    ctx.moveTo(m.x, m.y);
    for (let i = 0; i < n; i++) {
      m = mid(sk[i], sk[(i + 1) % n]);
      ctx.quadraticCurveTo(sk[i].x, sk[i].y, m.x, m.y);
    }
    ctx.closePath();
    const b0 = sb.particles[0];
    const mat = material(b0.mat);
    ctx.fillStyle = b0.color || mat.color;
    ctx.globalAlpha = 0.82;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = selected ? this.theme.accent : this.edgeColor(b0);
    ctx.lineWidth = selected ? 3 : 1.6;
    ctx.stroke();
    // a glossy highlight up and to the left of the middle
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of sk) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
    const w = maxX - minX, h = maxY - minY;
    ctx.save();
    ctx.clip();
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    ctx.ellipse(minX + w * 0.3, minY + h * 0.25, Math.max(3, w * 0.16), Math.max(2, h * 0.08), -0.5, 0, TAU);
    ctx.fill();
    ctx.restore();
    void cx; void cy;
  }

  // Water: every drop as a disc, all in one path, filled once so overlaps merge into one body of water.
  drawWater(f, view) {
    if (!f || !f.n) return;
    const ctx = this.ctx, cam = this.camera, s = cam.scale;
    const R = Math.max(1.6, 0.85 * 0.13 * s), m = R / s;
    const ox = cam.width / 2 - cam.x * s, oy = cam.height / 2 + cam.y * s;
    ctx.beginPath();
    for (let i = 0; i < f.n; i++) {
      const x = f.x[i], y = f.y[i];
      if (x < view.minX - m || x > view.maxX + m || y < view.minY - m || y > view.maxY + m) continue;
      const sx = x * s + ox, sy = oy - y * s;
      ctx.moveTo(sx + R, sy);
      ctx.arc(sx, sy, R, 0, TAU);
    }
    ctx.fillStyle = this.theme.water;
    ctx.globalAlpha = 0.72;
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  dot(p, r) {
    const ctx = this.ctx;
    ctx.fillStyle = this.theme.joint;
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, TAU); ctx.fill();
  }

  drawGrid(wells = []) {
    const ctx = this.ctx, cam = this.camera, th = this.theme;
    const { minX, minY, maxX, maxY } = cam.bounds();
    let step = 1;
    while (step * cam.scale < 14) step *= 5;
    const major = step * 5;
    ctx.lineWidth = 1;
    const near = [];
    for (const w of wells) if (w.x + w.R > minX && w.x - w.R < maxX && w.y + w.R > minY && w.y - w.R < maxY) near.push(w);
    // a grid line through a dip: a polyline, its points pulled in
    const P = { x: 0, y: 0 };
    const pull = (x, y) => {
      P.x = x; P.y = y;
      for (const w of near) {
        const dx = x - w.x, dy = y - w.y, r = Math.sqrt(dx * dx + dy * dy);
        if (r >= w.R || r < 1e-6) continue;
        const f = 1 - (r * r) / (w.R * w.R), d = w.k / (r + w.c) * f * f;
        P.x -= dx / r * Math.min(d, r); P.y -= dy / r * Math.min(d, r);
      }
      return cam.toScreen(P.x, P.y);
    };
    const bent = (x0, y0, x1, y1) => {
      for (const w of near) {
        // does the line pass through this dip?
        const vx = x1 - x0, vy = y1 - y0, l2 = vx * vx + vy * vy;
        const t = Math.max(0, Math.min(1, ((w.x - x0) * vx + (w.y - y0) * vy) / l2));
        const qx = x0 + vx * t - w.x, qy = y0 + vy * t - w.y;
        if (qx * qx + qy * qy < w.R * w.R) return true;
      }
      return false;
    };
    const line = (x0, y0, x1, y1) => {
      if (!near.length || !bent(x0, y0, x1, y1)) {
        const a = cam.toScreen(x0, y0), b = cam.toScreen(x1, y1);
        if (x0 === x1) { const sx = Math.round(a.x) + 0.5; ctx.moveTo(sx, 0); ctx.lineTo(sx, cam.height); } else { const sy = Math.round(a.y) + 0.5; ctx.moveTo(0, sy); ctx.lineTo(cam.width, sy); }
        return;
      }
      const n = Math.max(8, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * cam.scale / 5));
      for (let i = 0; i <= n; i++) {
        const t = i / n, p = pull(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
        if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y);
      }
    };
    for (const [s, color] of [[step, th.grid], [major, th.gridMajor]]) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      for (let x = Math.ceil(minX / s) * s; x <= maxX; x += s) line(x, minY, x, maxY);
      for (let y = Math.ceil(minY / s) * s; y <= maxY; y += s) line(minX, y, maxX, y);
      ctx.stroke();
    }
  }

  // Rectangle in world coordinates → screen rect.
  rect(r) {
    const a = this.camera.toScreen(r.x - r.w / 2, r.y + r.h / 2);
    return { x: a.x, y: a.y, w: r.w * this.camera.scale, h: r.h * this.camera.scale };
  }

  drawLevel(level, time) {
    const ctx = this.ctx, th = this.theme;
    for (const z of level.noDraw || []) {
      const r = this.rect(z);
      ctx.save();
      ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
      ctx.fillStyle = th.nodraw;
      ctx.globalAlpha = 0.12;
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.globalAlpha = 0.35;
      ctx.strokeStyle = th.nodraw;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let d = -r.h; d < r.w; d += 10) { ctx.moveTo(r.x + d, r.y + r.h); ctx.lineTo(r.x + d + r.h, r.y); }
      ctx.stroke();
      ctx.restore();
    }
    const g = level.goal;
    if (g) {
      const r = this.rect(g);
      const pulse = 0.5 + 0.5 * Math.sin(time * 3);
      ctx.fillStyle = th.goal;
      ctx.globalAlpha = 0.1 + 0.08 * pulse;
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.globalAlpha = 0.9;
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = th.goal;
      ctx.lineWidth = 2;
      ctx.strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
      ctx.setLineDash([]);
      this.star(r.x + r.w / 2, r.y + r.h / 2, Math.min(r.w, r.h) * 0.22, th.goal);
      ctx.globalAlpha = 1;
    }
  }

  // Before a level starts: an arrow on a ball that is already moving (in space it drifts from the start).
  drawLaunch(world, time) {
    const ctx = this.ctx, cam = this.camera;
    for (const b of world.bodies) {
      const v = Math.hypot(b.vx, b.vy);
      if (b.tag !== 'ball' || v < 0.05) continue;
      const ux = b.vx / v, uy = b.vy / v, r = radiusOf(b);
      const len = Math.max(0.7, Math.min(2.4, v * 0.55));
      const a = cam.toScreen(b.x + ux * (r + 0.12), b.y + uy * (r + 0.12)), e = cam.toScreen(b.x + ux * (r + 0.12 + len), b.y + uy * (r + 0.12 + len));
      const dx = e.x - a.x, dy = e.y - a.y, n = Math.hypot(dx, dy) || 1, hx = dx / n, hy = dy / n;
      const head = Math.max(7, Math.min(14, cam.scale * 0.28));
      ctx.save();
      ctx.strokeStyle = ctx.fillStyle = this.theme.accent;
      ctx.globalAlpha = 0.65 + 0.25 * Math.sin(time * 4);
      ctx.lineWidth = Math.max(2, Math.min(4, cam.scale * 0.06));
      ctx.lineCap = 'round';
      ctx.setLineDash([7, 6]);
      ctx.lineDashOffset = -time * 24;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(e.x - hx * head * 0.8, e.y - hy * head * 0.8); ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(e.x, e.y);
      ctx.lineTo(e.x - hx * head - hy * head * 0.55, e.y - hy * head + hx * head * 0.55);
      ctx.lineTo(e.x - hx * head + hy * head * 0.55, e.y - hy * head - hx * head * 0.55);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  }

  star(cx, cy, R, color) {
    const ctx = this.ctx;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? R * 0.45 : R, a = -Math.PI / 2 + i * Math.PI / 5;
      ctx.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a));
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  // Tool previews, in world coordinates.
  drawPreview(pv) {
    if (!pv) return;
    const ctx = this.ctx, cam = this.camera, th = this.theme;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const col = pv.color || th.ink;
    if (pv.stroke && pv.stroke.length) {
      ctx.beginPath();
      for (let i = 0; i < pv.stroke.length; i++) {
        const p = cam.toScreen(pv.stroke[i].x, pv.stroke[i].y);
        if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y);
      }
      ctx.strokeStyle = col;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = Math.max(3, (pv.width || 0.2) * cam.scale);
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (pv.closing) {
        const p = cam.toScreen(pv.stroke[0].x, pv.stroke[0].y);
        ctx.beginPath(); ctx.arc(p.x, p.y, 10, 0, TAU);
        ctx.strokeStyle = th.accent; ctx.lineWidth = 2; ctx.stroke();
      }
    }
    if (pv.box) {
      const { x0, y0, x1, y1 } = pv.box;
      const a = cam.toScreen(Math.min(x0, x1), Math.max(y0, y1));
      ctx.fillStyle = col; ctx.globalAlpha = 0.5;
      ctx.fillRect(a.x, a.y, Math.abs(x1 - x0) * cam.scale, Math.abs(y1 - y0) * cam.scale);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = th.ink; ctx.lineWidth = 1.5;
      ctx.strokeRect(a.x, a.y, Math.abs(x1 - x0) * cam.scale, Math.abs(y1 - y0) * cam.scale);
      this.label(`${Math.abs(x1 - x0).toFixed(1)} × ${Math.abs(y1 - y0).toFixed(1)} 米`, a.x, a.y - 8);
    }
    if (pv.circle) {
      const { x, y, r } = pv.circle;
      const c = cam.toScreen(x, y);
      ctx.beginPath(); ctx.arc(c.x, c.y, r * cam.scale, 0, TAU);
      ctx.fillStyle = col; ctx.globalAlpha = 0.5; ctx.fill(); ctx.globalAlpha = 1;
      ctx.strokeStyle = th.ink; ctx.lineWidth = 1.5; ctx.stroke();
      this.label(`半径 ${r.toFixed(2)} 米`, c.x - 30, c.y - r * cam.scale - 8);
    }
    if (pv.segment) {
      const a = cam.toScreen(pv.segment.x0, pv.segment.y0), b = cam.toScreen(pv.segment.x1, pv.segment.y1);
      ctx.setLineDash(pv.segment.dash ? [6, 5] : []);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.stroke();
      ctx.setLineDash([]);
      this.dot(a, 4); this.dot(b, 4);
    }
    if (pv.ring) {
      const c = cam.toScreen(pv.ring.x, pv.ring.y);
      ctx.beginPath(); ctx.arc(c.x, c.y, pv.ring.r * cam.scale, 0, TAU);
      ctx.strokeStyle = col; ctx.setLineDash([5, 5]); ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]);
    }
  }

  label(text, x, y) {
    const ctx = this.ctx;
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillStyle = this.theme.ink;
    ctx.globalAlpha = 0.8;
    ctx.fillText(text, x, y);
    ctx.globalAlpha = 1;
  }

  // An explosion: a flash, a fireball that rises and turns to smoke, a shock ring and flying embers.
  drawBlast(e, t, c) {
    const ctx = this.ctx, s = this.camera.scale, dark = this.theme.dark, R = e.r * s;
    if (!e.parts) {
      // the look of this one explosion, made once
      e.parts = [];
      for (let i = 0; i < 26; i++) e.parts.push({ a: Math.random() * TAU, v: 0.3 + Math.random() * 0.7, r: 0.4 + Math.random() * 0.6 });
    }
    // flash
    if (t < 0.18) {
      const k = 1 - t / 0.18;
      const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, R * 1.4);
      g.addColorStop(0, `rgba(255,250,225,${0.95 * k})`);
      g.addColorStop(0.35, `rgba(255,200,90,${0.55 * k})`);
      g.addColorStop(1, 'rgba(255,140,40,0)');
      ctx.globalAlpha = 1;
      ctx.fillStyle = g;
      ctx.fillRect(c.x - R * 1.4, c.y - R * 1.4, R * 2.8, R * 2.8);
    }
    // shock ring
    if (t < 0.35) {
      const k = t / 0.35;
      ctx.beginPath();
      ctx.arc(c.x, c.y, R * (0.15 + 0.95 * Math.sqrt(k)), 0, TAU);
      ctx.strokeStyle = dark ? '#ffe2b0' : '#ffffff';
      ctx.globalAlpha = 0.8 * (1 - k);
      ctx.lineWidth = 3 + 5 * (1 - k);
      ctx.stroke();
    }
    // smoke, rising and spreading
    const smoke = blob(dark ? '#6f737b' : '#4a4540');
    for (let i = 0; i < 9; i++) {
      const p = e.parts[i], r = R * (0.12 + 0.3 * p.r) * (0.6 + 1.2 * t);
      ctx.globalAlpha = (dark ? 0.35 : 0.3) * Math.min(1, t * 5) * (1 - t);
      ctx.drawImage(smoke, c.x + Math.cos(p.a) * R * 0.35 * p.v * t - r, c.y - R * (0.1 + 0.55 * t * p.v) - Math.sin(p.a) * R * 0.15 - r, 2 * r, 2 * r);
    }
    // fireball
    if (t < 0.5) {
      const k = t / 0.5;
      ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over';
      const colours = dark ? FLAME_DARK : FLAME_LIGHT;
      for (let i = 9; i < 20; i++) {
        const p = e.parts[i], d = R * 0.32 * p.v * Math.sqrt(k), r = R * (0.1 + 0.16 * p.r) * (1 - 0.6 * k);
        ctx.globalAlpha = 0.8 * (1 - k * k);
        ctx.drawImage(blob(colours[Math.min(colours.length - 1, Math.floor(k * colours.length * p.r))]),
          c.x + Math.cos(p.a) * d - r, c.y - Math.sin(p.a) * d * 0.7 - R * 0.15 * k - r, 2 * r, 2 * r);
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    // embers thrown out, falling
    ctx.fillStyle = '#ffb347';
    for (let i = 20; i < 26; i++) {
      const p = e.parts[i], d = R * 0.9 * p.v * t;
      ctx.globalAlpha = 1 - t;
      for (let j = 0; j < 3; j++) {
        const a = p.a + j * 2.1;
        ctx.fillRect(c.x + Math.cos(a) * d - 1.5, c.y - Math.sin(a) * d + 2.5 * s * t * t - 1.5, 3, 3);
      }
    }
    ctx.globalAlpha = 1;
  }

  // Shake the view for a moment (a big bang). Not for people who asked for less motion.
  shake(amount) {
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const now = performance.now();
    const left = this.shakeAmp && now - this.shakeT0 < 400 ? this.shakeAmp * (1 - (now - this.shakeT0) / 400) : 0;
    this.shakeAmp = Math.min(16, left + amount);
    this.shakeT0 = now;
  }

  addEffect(e) {
    e.t0 = performance.now();
    this.effects.push(e);
    if (this.effects.length > 80) this.effects.shift();
  }

  drawEffects(now) {
    const ctx = this.ctx, cam = this.camera;
    this.effects = this.effects.filter(e => now - e.t0 < e.life);
    for (const e of this.effects) {
      const t = (now - e.t0) / e.life;
      const c = cam.toScreen(e.x, e.y);
      if (e.kind === 'boom') {
        ctx.beginPath();
        ctx.arc(c.x, c.y, e.r * cam.scale * (0.2 + 0.8 * t), 0, TAU);
        ctx.strokeStyle = '#f39c4a';
        ctx.globalAlpha = 1 - t;
        ctx.lineWidth = 6 * (1 - t) + 1;
        ctx.stroke();
        ctx.fillStyle = '#f7c948';
        ctx.globalAlpha = 0.25 * (1 - t);
        ctx.fill();
      } else if (e.kind === 'blast') {
        this.drawBlast(e, t, c);
      } else if (e.kind === 'spark') {
        ctx.fillStyle = e.color || '#f7c948';
        ctx.globalAlpha = 1 - t;
        for (let i = 0; i < e.n; i++) {
          const a = e.dir + (i - (e.n - 1) / 2) * 0.5;
          const d = (6 + 22 * t) * e.size;
          ctx.beginPath();
          ctx.arc(c.x + Math.cos(a) * d, c.y - Math.sin(a) * d, 2 * (1 - t) + 0.5, 0, TAU);
          ctx.fill();
        }
      } else if (e.kind === 'shatter') {
        // glints flying out, and a quick flash
        ctx.globalAlpha = 0.5 * (1 - t) * (1 - t);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(c.x, c.y, (0.3 + e.size * t) * cam.scale, 0, TAU); ctx.fill();
        ctx.globalAlpha = 1 - t;
        ctx.fillStyle = '#d9f1fa';
        for (let i = 0; i < 14; i++) {
          const a = i * 2.39996 + e.seed, d = (0.2 + e.size * 1.6 * t * (0.5 + (i % 3) * 0.25)) * cam.scale;
          ctx.save();
          ctx.translate(c.x + Math.cos(a) * d, c.y - Math.sin(a) * d + 120 * t * t);
          ctx.rotate(a + t * 6);
          ctx.fillRect(-3, -1, 6, 2);
          ctx.restore();
        }
      } else if (e.kind === 'steam') {
        // soft white puffs rising and spreading
        const puff = blob(this.theme.dark ? '#e8eef5' : '#ffffff');
        for (let i = 0; i < 4; i++) {
          const a = i * 1.7 + e.seed, r = (0.12 + 0.35 * t) * cam.scale;
          ctx.globalAlpha = (this.theme.dark ? 0.4 : 0.75) * (1 - t);
          ctx.drawImage(puff, c.x + Math.cos(a) * 0.25 * t * cam.scale - r, c.y - (0.2 + 1.1 * t) * cam.scale * (0.6 + 0.2 * (i % 2)) - r, 2 * r, 2 * r);
        }
      } else if (e.kind === 'ash') {
        // the last embers and ash falling where a piece burnt away
        for (let i = 0; i < 12; i++) {
          const a = i * 2.39996 + e.seed, d = (0.1 + 0.3 * e.size * (i % 4) / 4) * cam.scale;
          ctx.globalAlpha = 1 - t;
          ctx.fillStyle = i % 3 === 0 ? '#ff8a3d' : this.theme.dark ? '#6b6560' : '#3a332e';
          ctx.fillRect(c.x + Math.cos(a) * d * (0.5 + t), c.y - Math.sin(a) * d * 0.4 + 90 * t * t, 3, 3);
        }
      } else if (e.kind === 'pop') {
        ctx.globalAlpha = 1 - t;
        ctx.strokeStyle = e.color || '#f7c948';
        ctx.lineWidth = 3 * (1 - t) + 1;
        for (let i = 0; i < 8; i++) {
          const a = i * TAU / 8, r0 = (0.3 + 0.5 * t) * e.size * cam.scale, r1 = r0 + 8;
          ctx.beginPath();
          ctx.moveTo(c.x + Math.cos(a) * r0, c.y + Math.sin(a) * r0);
          ctx.lineTo(c.x + Math.cos(a) * r1, c.y + Math.sin(a) * r1);
          ctx.stroke();
        }
      } else if (e.kind === 'warp') {
        // a flash of the portal's rim and a few sparks thrown out of its front
        const k = cam.scale, rot = Math.atan2(e.ty, e.tx);
        ctx.save();
        ctx.translate(c.x, c.y);
        ctx.rotate(-rot);
        ctx.globalAlpha = 1 - t;
        ctx.strokeStyle = e.color;
        ctx.lineWidth = 4 * (1 - t) + 1;
        ctx.beginPath();
        ctx.ellipse(0, 0, e.hw * k * (1 + 0.25 * t), Math.max(0.12, e.hw * 0.2) * k * (1 + 1.5 * t), 0, 0, TAU);
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        for (let i = 0; i < 7; i++) {
          const u = ((i * 0.618 + e.seed) % 1) * 2 - 1, d = (0.15 + 0.9 * t) * k * (0.6 + (i % 3) * 0.2);
          ctx.beginPath();
          ctx.arc(u * e.hw * k * 0.8, -d, 2.2 * (1 - t) + 0.6, 0, TAU);
          ctx.fill();
        }
        ctx.restore();
      } else if (e.kind === 'swallow') {
        this.drawSwallow(e, t);
      } else if (e.kind === 'gulp') {
        // a flash on the horizon where water fell in
        const k = cam.scale;
        ctx.globalAlpha = 0.7 * (1 - t);
        ctx.strokeStyle = '#ffe6a8';
        ctx.lineWidth = 3 * (1 - t) + 1;
        ctx.beginPath(); ctx.arc(c.x, c.y, e.r * k * (1.05 + 0.4 * t), 0, TAU); ctx.stroke();
      } else if (e.kind === 'win') {
        for (let i = 0; i < 24; i++) {
          const a = i / 24 * TAU, d = 20 + 160 * t;
          ctx.fillStyle = ['#ef6461', '#f7c948', '#4f9de0', '#8fcf5f'][i % 4];
          ctx.globalAlpha = 1 - t;
          ctx.fillRect(c.x + Math.cos(a + t) * d, c.y + Math.sin(a + t) * d + 80 * t * t, 6, 6);
        }
      }
      ctx.globalAlpha = 1;
    }
  }

  drawDebug(world) {
    const ctx = this.ctx, cam = this.camera;
    ctx.lineWidth = 1;
    // convex pieces
    ctx.strokeStyle = 'rgba(80,140,255,0.7)';
    for (const b of world.bodies) {
      for (const f of b.fixtures) {
        ctx.beginPath();
        if (f.shape.type === 'circle') {
          const c = cam.toScreen(f.wx, f.wy);
          ctx.arc(c.x, c.y, f.shape.r * cam.scale, 0, TAU);
        } else {
          for (let i = 0; i < f.shape.n; i++) {
            const p = cam.toScreen(f.wv[2 * i], f.wv[2 * i + 1]);
            if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y);
          }
          ctx.closePath();
        }
        ctx.stroke();
      }
      if (!b.isStatic) {
        const c = cam.toScreen(b.cx, b.cy);
        ctx.fillStyle = b.awake ? '#2fbf71' : '#8a8f99';
        ctx.fillRect(c.x - 2, c.y - 2, 4, 4);
      }
    }
    // broad phase tree (fat boxes of the leaves)
    ctx.strokeStyle = 'rgba(200,120,255,0.35)';
    const nodes = world.tree.nodes;
    for (const n of nodes) {
      if (n.height !== 0 || !n.data) continue;
      const a = cam.toScreen(n.minX, n.maxY);
      ctx.strokeRect(a.x, a.y, (n.maxX - n.minX) * cam.scale, (n.maxY - n.minY) * cam.scale);
    }
    // contact points and normals
    for (const c of world.contacts) {
      if (!c.touching) continue;
      const m = c.m;
      for (let i = 0; i < m.count; i++) {
        const p = cam.toScreen(m.p[i].x, m.p[i].y);
        ctx.fillStyle = m.p[i].sep > 0.005 ? '#f7c948' : '#ef4444';
        ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
        ctx.strokeStyle = '#ef4444';
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + m.nx * 10, p.y - m.ny * 10); ctx.stroke();
      }
    }
  }

  // Flames: every burning body keeps spawning little flames from inside it that rise, flicker and fade into
  // smoke; added together they make the fire. Also a warm glow around it.
  updateFire(world, now) {
    const dt = Math.min(0.05, Math.max(0, (now - (this.fireT || now)) / 1000));
    this.fireT = now;
    const list = this.flames;
    for (const b of world.bodies) {
      if (!b.burning || !b.fixtures.length) continue;
      const bb = b.bounds();
      if (b.mat === 'tnt') {
        // a lit fuse: a fizz of sparks from the top
        const cx = (bb.minX + bb.maxX) / 2, top = bb.maxY;
        for (let k = 60 * dt + Math.random(); k >= 1; k--) {
          const a = Math.PI / 2 + (Math.random() - 0.5) * 2.2, v = 1.5 + Math.random() * 2.5;
          list.push({ x: cx + (Math.random() - 0.5) * 0.08, y: top, vx: Math.cos(a) * v + b.vx, vy: Math.sin(a) * v + b.vy, age: 0, life: 0.2 + Math.random() * 0.3, r: 0.03, spark: true, seed: 0 });
        }
        continue;
      }
      const size = Math.min(3, Math.max(0.25, Math.sqrt((bb.maxX - bb.minX) * (bb.maxY - bb.minY))));
      // a fire that water is beating down burns lower
      const rate = 70 * size * dt * Math.min(1, Math.max(0.25, b.heat / 3));
      for (let k = rate + Math.random(); k >= 1; k--) {
        // a random point inside the body, biased to its upper part
        let x = 0, y = 0, ok = false;
        for (let tries = 0; tries < 6 && !ok; tries++) {
          x = bb.minX + Math.random() * (bb.maxX - bb.minX);
          y = bb.maxY - Math.random() * Math.random() * (bb.maxY - bb.minY);
          ok = b.contains(x, y) || b.tag === 'link';
        }
        if (!ok) continue;
        list.push({ x, y, vx: (Math.random() - 0.5) * 0.5 + b.vx * 0.6, vy: 0.9 + Math.random() * 0.9 + b.vy * 0.6, age: 0, life: 0.35 + Math.random() * 0.45, r: (0.1 + Math.random() * 0.14) * Math.sqrt(size), seed: Math.random() * 6 });
      }
      if (Math.random() < 9 * size * dt) list.push({ x: (bb.minX + bb.maxX) / 2 + (Math.random() - 0.5) * (bb.maxX - bb.minX), y: bb.maxY + 0.3, vx: (Math.random() - 0.5) * 0.3, vy: 0.7, age: 0, life: 1.6 + Math.random(), r: 0.2 * Math.sqrt(size), smoke: true, seed: 0 });
    }
    for (const p of list) {
      p.age += dt;
      if (p.spark) {
        p.vy -= 9 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        continue;
      }
      p.x += (p.vx + 0.35 * Math.sin(p.seed + p.age * 9)) * dt;
      p.y += p.vy * dt;
      if (p.smoke) p.r += 0.35 * dt;
    }
    this.flames = list.filter(p => p.age < p.life);
    if (this.flames.length > 2500) this.flames.splice(0, this.flames.length - 2500);
  }

  // A flame at a point (the fire tool).
  torch(x, y) {
    for (let i = 0; i < 3; i++) this.flames.push({ x: x + (Math.random() - 0.5) * 0.15, y, vx: (Math.random() - 0.5) * 0.4, vy: 1 + Math.random(), age: 0, life: 0.3 + Math.random() * 0.25, r: 0.08 + Math.random() * 0.08, seed: Math.random() * 6 });
  }

  drawFire(world) {
    const ctx = this.ctx, cam = this.camera, s = cam.scale, dark = this.theme.dark;
    // glow
    ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over';
    for (const b of world.bodies) {
      if (!b.burning || !b.fixtures.length || b.mat === 'tnt') continue;
      const bb = b.bounds();
      const c = cam.toScreen((bb.minX + bb.maxX) / 2, (bb.minY + bb.maxY) / 2 + 0.2);
      const R = (Math.max(bb.maxX - bb.minX, bb.maxY - bb.minY) * 0.9 + 0.8) * s;
      const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, R);
      g.addColorStop(0, dark ? 'rgba(255,140,50,0.35)' : 'rgba(255,150,60,0.22)');
      g.addColorStop(1, 'rgba(255,120,40,0)');
      ctx.fillStyle = g;
      ctx.fillRect(c.x - R, c.y - R, 2 * R, 2 * R);
    }
    ctx.globalCompositeOperation = 'source-over';
    const smoke = blob(dark ? '#8a8f99' : '#6b6661');
    for (const p of this.flames) {
      if (!p.smoke || p.spark) continue;
      const t = p.age / p.life, c = cam.toScreen(p.x, p.y), r = 1.6 * p.r * s;
      ctx.globalAlpha = (dark ? 0.2 : 0.22) * (1 - t) * Math.min(1, t * 4);
      ctx.drawImage(smoke, c.x - r, c.y - r, 2 * r, 2 * r);
    }
    // flames: soft blobs stretched upwards; on a dark background they add up to white-hot where they overlap
    ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over';
    const colours = dark ? FLAME_DARK : FLAME_LIGHT;
    for (const p of this.flames) {
      if (!p.spark) continue;
      const t = p.age / p.life, c = cam.toScreen(p.x, p.y);
      ctx.globalAlpha = 1 - t;
      ctx.fillStyle = t < 0.4 ? '#fff6c2' : '#ffb21f';
      ctx.fillRect(c.x - 1.5, c.y - 1.5, 3, 3);
    }
    for (const p of this.flames) {
      if (p.smoke || p.spark) continue;
      const t = p.age / p.life, c = cam.toScreen(p.x, p.y);
      const r = Math.max(1.5, 1.7 * p.r * (1 - 0.55 * t) * s);
      ctx.globalAlpha = (dark ? 0.6 : 0.7) * (1 - t * t);
      ctx.drawImage(blob(colours[Math.min(colours.length - 1, Math.floor(t * colours.length))]), c.x - r, c.y - 1.4 * r, 2 * r, 2.6 * r);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  render(state) {
    const cam = this.camera, now = performance.now();
    const k = this.shakeAmp ? 1 - (now - this.shakeT0) / 400 : 0;
    if (k <= 0) { this.shakeAmp = 0; this.renderScene(state); return; }
    const x = cam.x, y = cam.y, a = this.shakeAmp * k * k / cam.scale;
    cam.x += (Math.random() - 0.5) * 2 * a;
    cam.y += (Math.random() - 0.5) * 2 * a;
    try { this.renderScene(state); } finally { cam.x = x; cam.y = y; }
  }

  renderScene(state) {
    const { world, alpha = 1, selection, preview, level, time = 0, beams = null } = state;
    if (!this.theme) this.theme = readTheme();
    const ctx = this.ctx, th = this.theme;
    this.screenTransform();
    ctx.fillStyle = th.bg;
    ctx.fillRect(0, 0, this.camera.width, this.camera.height);
    this.drawGrid(world.gravitation ? wellsOf(world, alpha) : []);
    if (level) this.drawLevel(level, time);
    const view = this.camera.bounds();
    this.updateTrails(world, alpha);
    this.drawTrails();
    if (world.magnetism && this.showField !== false) this.drawField(world, view);
    const pad = 2;
    if (world.portals) world.portals.update();
    const portals = world.portals && world.portals.ends.length ? world.portals : null;
    const ends = portals ? portals.active : [], now = performance.now();
    const visible = b => {
      if (!b.fixtures.length) return true;
      const bb = b.bounds();
      return !(bb.maxX < view.minX - pad || bb.minX > view.maxX + pad || bb.maxY < view.minY - pad || bb.minY > view.maxY + pad);
    };
    for (const sb of world.softBodies) this.drawSoft(sb, alpha, selection && selection.body && selection.body.soft === sb);
    // with portals: fixed things first, then the portals' insides, then what moves (it can be partly through one)
    const order = portals ? [b => b.type !== 2 && b.tag !== 'portal', b => b.type === 2] : [b => true];
    for (let pass = 0; pass < order.length; pass++) {
      if (pass === 1) for (const e of portals.ends) this.drawPortal(e, now, true, false);
      for (const b of world.bodies) {
        if (!order[pass](b) || (b.tag === 'jelly' && b.soft) || b.tag === 'hole' || !visible(b)) continue; // jelly: drawn with its soft body
        const e = this.portalOf(b, ends);
        if (e) this.drawThrough(b, e, b.awake ? alpha : 1, selection && selection.body === b);
        else this.drawBody(b, b.awake ? alpha : 1, selection && selection.body === b);
      }
    }
    if (portals) for (const e of portals.ends) this.drawPortal(e, now, false, selection && selection.body === e.body);
    this.screenTransform();
    if (world.magnetism) this.drawPoleLetters(world, alpha);
    this.drawWater(world.fluid, view);
    if (world.gravitation) {
      for (const b of world.bodies) if (isHole(b) && visible(b)) this.drawHole(b, b.awake ? alpha : 1, now, selection && selection.body === b);
      this.screenTransform();
    }
    if (beams) this.drawBeams(beams);
    if (state.launch) this.drawLaunch(world, time);
    this.updateFire(world, performance.now());
    if (this.flames.length) this.drawFire(world);
    for (const j of world.joints) this.drawJoint(j, alpha, selection && selection.joint === j, time);
    if (this.debug) this.drawDebug(world);
    this.drawPreview(preview);
    this.drawEffects(performance.now());
  }
}

