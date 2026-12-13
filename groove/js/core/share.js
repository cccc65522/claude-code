// Share links: the whole song packed into the URL fragment (#s=…), so a link *is* the song —
// nothing is uploaded anywhere, and the part after # never even reaches the web server.
//
// The song is first packed into a compact form (preset sounds by name, drum rows and notes as
// flat lists of integers, no ids), then deflate-compressed
// and written as base64url. A typical song becomes a link of a few kilobytes.

import { DRUM_IDS, STEPS_PER_BAR, defaultKit, newId, normalizeSong } from './song.js';
import { presetKeyOf } from './patches.js';

const VERSION = 1;
const r2 = v => Math.round(v * 100) / 100;

/** Song -> compact plain object. */
export function packSong(song) {
  return {
    v: VERSION,
    t: song.title,
    b: song.bpm,
    w: r2(song.swing),
    k: [song.key.root, song.key.scale],
    n: song.bars,
    l: [song.loop.on ? 1 : 0, song.loop.start, song.loop.end],
    m: [r2(song.master.volume), r2(song.master.reverb.size), song.master.delay.beats, r2(song.master.delay.feedback)],
    r: song.tracks.map(packTrack)
  };
}

function packTrack(t) {
  const out = {
    n: t.name,
    k: t.kind === 'drums' ? 'd' : 's',
    c: t.color,
    v: r2(t.volume),
    p: r2(t.pan),
    s: [r2(t.sends.reverb), r2(t.sends.delay)],
    x: (t.mute ? 1 : 0) | (t.solo ? 2 : 0)
  };
  const fx = t.fx;
  if (fx && (fx.drive || fx.low || fx.mid || fx.high)) out.f = [r2(fx.drive), r2(fx.low), r2(fx.mid), r2(fx.high)];
  if (t.kind === 'drums') {
    const kit = {};
    const def = defaultKit();
    for (const id of DRUM_IDS) {
      const k = t.instrument.kit[id];
      if (k.tune !== def[id].tune || k.decay !== def[id].decay || k.level !== def[id].level) kit[id] = [k.tune, r2(k.decay), r2(k.level)];
    }
    if (Object.keys(kit).length) out.i = kit;
  } else {
    const key = presetKeyOf(t.instrument);
    out.i = key ? `@${key}` : t.instrument;
    if (t.arp?.on) out.a = t.arp;
  }
  const index = new Map(t.patterns.map((p, i) => [p.id, i]));
  out.P = t.patterns.map(p => {
    const q = { n: p.name, b: p.bars };
    if (p.rows) {
      q.d = {};
      for (const id of DRUM_IDS) {
        const row = p.rows[id].map(v => Math.round(v * 100));
        while (row.length && !row[row.length - 1]) row.pop();
        if (row.length) q.d[id] = row;
      }
    } else {
      q.o = p.notes.flatMap(n => [n.step, n.len, n.pitch, Math.round(n.vel * 100)]);
    }
    return q;
  });
  out.C = t.clips.map(c => [c.bar, index.get(c.pattern)]);
  return out;
}

/** Compact object -> full song (validated by normalizeSong, like any other import). */
export function unpackSong(o) {
  if (!o || typeof o !== 'object' || !Array.isArray(o.r)) throw new Error('链接里没有曲子');
  if (o.v > VERSION) throw new Error('这个链接来自更新版本的律动，请刷新页面再试');
  const raw = {
    title: o.t,
    bpm: o.b,
    swing: o.w,
    key: { root: o.k?.[0], scale: o.k?.[1] },
    bars: o.n,
    loop: { on: !!o.l?.[0], start: o.l?.[1], end: o.l?.[2] },
    master: { volume: o.m?.[0], reverb: { size: o.m?.[1] }, delay: { beats: o.m?.[2], feedback: o.m?.[3] } },
    tracks: o.r.map(unpackTrack)
  };
  return normalizeSong(raw);
}

function unpackTrack(t) {
  const drums = t.k === 'd';
  const patterns = (Array.isArray(t.P) ? t.P : []).map(q => {
    const p = { id: newId('p'), name: q.n, bars: q.b };
    const steps = (Number(q.b) || 1) * STEPS_PER_BAR;
    if (drums) {
      p.rows = {};
      for (const id of DRUM_IDS) {
        const row = Array.isArray(q.d?.[id]) ? q.d[id] : [];
        p.rows[id] = Array.from({ length: steps }, (_, i) => (Number(row[i]) || 0) / 100);
      }
    } else {
      const f = Array.isArray(q.o) ? q.o : [];
      p.notes = [];
      for (let i = 0; i + 3 < f.length; i += 4) p.notes.push({ step: f[i], len: f[i + 1], pitch: f[i + 2], vel: f[i + 3] / 100 });
    }
    return p;
  });
  let instrument;
  if (drums) {
    const kit = defaultKit();
    for (const [id, k] of Object.entries(t.i || {})) if (kit[id] && Array.isArray(k)) kit[id] = { tune: k[0], decay: k[1], level: k[2] };
    instrument = { type: 'drums', kit };
  } else if (typeof t.i === 'string' && t.i.startsWith('@')) {
    instrument = { preset: t.i.slice(1) };
  } else {
    instrument = t.i;
  }
  return {
    name: t.n,
    kind: drums ? 'drums' : 'synth',
    color: t.c,
    instrument,
    arp: t.a,
    volume: t.v,
    pan: t.p,
    sends: { reverb: t.s?.[0], delay: t.s?.[1] },
    fx: Array.isArray(t.f) ? { drive: t.f[0], low: t.f[1], mid: t.f[2], high: t.f[3] } : undefined,
    mute: !!(t.x & 1),
    solo: !!(t.x & 2),
    patterns,
    clips: (Array.isArray(t.C) ? t.C : []).map(([bar, i]) => ({ bar, pattern: patterns[i]?.id }))
  };
}

// ------------------------------------------------------------------ bytes <-> link text

function toBase64Url(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, c => c.charCodeAt(0));
}

async function pipe(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

/**
 * Song -> link token. 'z' + deflate-raw where the browser can compress (all current ones),
 * otherwise 'j' + plain JSON.
 */
export async function encodeShare(song) {
  const json = new TextEncoder().encode(JSON.stringify(packSong(song)));
  try {
    return `z${toBase64Url(await pipe(json, new CompressionStream('deflate-raw')))}`;
  } catch {
    return `j${toBase64Url(json)}`;
  }
}

export async function decodeShare(token) {
  const kind = token[0];
  let bytes;
  try {
    bytes = fromBase64Url(token.slice(1));
  } catch {
    throw new Error('链接不完整或已损坏');
  }
  if (kind === 'z') {
    if (typeof DecompressionStream === 'undefined') throw new Error('这个浏览器太旧，打不开分享链接');
    try {
      bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
    } catch {
      throw new Error('链接不完整或已损坏（可能被聊天软件截断了）');
    }
  } else if (kind !== 'j') {
    throw new Error('无法识别的分享链接');
  }
  let obj;
  try {
    obj = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error('链接不完整或已损坏');
  }
  return unpackSong(obj);
}

/** The token in a URL or fragment ("…#s=TOKEN"), or null. */
export function shareToken(hash) {
  const m = /(?:^|[#&])s=([A-Za-z0-9_-]+)/.exec(hash || '');
  return m ? m[1] : null;
}
