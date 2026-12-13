// Sound panel: track settings, instrument preset and every synth/pluck/drum parameter.

import { h } from './dom.js';
import { PRESETS, presetPatch, presetKeyOf, WAVES, WAVE_NAMES, FILTER_TYPES, LFO_TARGETS } from '../core/patches.js';
import { DRUM_ROWS, TRACK_COLORS, moveTrack, defaultFx } from '../core/song.js';
import { envAt } from '../audio/synth.js';
import { ARP_MODES, ARP_RATES } from '../core/arp.js';

const fmt = {
  pct: v => `${Math.round(v * 100)}%`,
  hz: v => (v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : `${Math.round(v)}`),
  s: v => (v < 1 ? `${Math.round(v * 1000)}ms` : `${v.toFixed(2)}s`),
  st: v => `${v > 0 ? '+' : ''}${Math.round(v)}`,
  ct: v => `${v > 0 ? '+' : ''}${Math.round(v)}¢`,
  x: v => v.toFixed(2),
  oct: v => `${v > 0 ? '+' : ''}${v}`,
  db: v => `${v > 0 ? '+' : ''}${v.toFixed(1)}dB`
};

/**
 * A labelled slider bound to obj[key]. `log` maps the slider logarithmically (for Hz and seconds).
 * Live edits go straight into the song (heard on the next note); release commits to history.
 */
export function knob(app, label, obj, key, { min, max, step = 0.01, log = false, format = fmt.x, onInput } = {}) {
  const toPos = v => (log ? Math.log(v / min) / Math.log(max / min) : v);
  const fromPos = p => (log ? min * (max / min) ** p : p);
  const out = h('output', format(obj[key]));
  const input = h('input', {
    type: 'range',
    min: log ? 0 : min, max: log ? 1 : max, step: log ? 0.001 : step,
    value: toPos(obj[key]),
    'aria-label': label,
    oninput: e => {
      let v = fromPos(Number(e.target.value));
      if (!log && step >= 1) v = Math.round(v);
      obj[key] = v;
      out.value = format(v);
      onInput?.(v);
      app.liveEdit();
    },
    onchange: () => app.commit({ skip: 'sound' })
  });
  return h('label.knob', h('span', label), input, out);
}

function choice(app, label, obj, key, options, onChange) {
  return h('label.knob', h('span', label),
    h('select', {
      'aria-label': label,
      onchange: e => { obj[key] = e.target.value; onChange?.(); app.commit({ skip: 'sound' }); }
    }, Object.entries(options).map(([v, name]) => h('option', { value: v, selected: String(obj[key]) === v }, name))),
    h('span'));
}

function envCanvas(env) {
  const c = h('canvas.envviz', { width: 520, height: 112 });
  const draw = () => {
    const g = c.getContext('2d');
    const W = c.width, H = c.height;
    g.clearRect(0, 0, W, H);
    const hold = 0.35;
    const total = env.a + env.d + hold + env.r;
    const sx = W / Math.max(0.5, total * 1.05);
    g.strokeStyle = '#ff7a59';
    g.lineWidth = 3;
    g.beginPath();
    const noteOff = env.a + env.d + hold;
    const offV = envAt(env, 1, noteOff);
    for (let i = 0; i <= 200; i++) {
      const t = (i / 200) * total;
      const v = t < noteOff ? envAt(env, 1, t) : offV * Math.exp(-(t - noteOff) / (env.r / 4));
      const x = t * sx, y = H - 8 - v * (H - 16);
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.stroke();
    g.fillStyle = '#6c6979';
    g.fillRect(noteOff * sx, 4, 1, H - 8);
  };
  draw();
  c.redraw = draw;
  return c;
}

export class SoundView {
  constructor(app, el) {
    this.app = app;
    this.el = el;
  }

  render() {
    const { app } = this;
    const scroll = this.el.firstChild?.scrollTop || 0;
    this.el.textContent = '';
    const track = app.track();
    if (!track) { this.el.append(h('div.empty', '还没有音轨。')); return; }
    const wrap = h('div.sound');
    wrap.append(this.trackCard(track));
    if (track.kind === 'drums') {
      wrap.append(this.fxCard(track));
      for (const row of DRUM_ROWS) wrap.append(this.drumCard(track, row));
    } else {
      wrap.append(this.presetCard(track), this.fxCard(track), this.arpCard(track));
      const p = track.instrument;
      if (p.type === 'pluck') {
        wrap.append(h('div.card', h('h3', '拨弦模型（Karplus-Strong）'),
          knob(app, '余音', p, 'decay', { min: 0, max: 1, format: fmt.pct }),
          knob(app, '明亮', p, 'brightness', { min: 0, max: 1, format: fmt.pct }),
          knob(app, '拨弦位置', p, 'body', { min: 0, max: 1, format: fmt.pct }),
          knob(app, '音量', p, 'gain', { min: 0, max: 1.5, format: fmt.pct }),
          h('p', { style: { color: 'var(--faint)', fontSize: '12px', margin: '8px 0 0' } },
            '一段噪声在延迟线里循环、被逐渐磨平——这就是弦振动的物理模型。每个音都在音频线程里逐个采样实时计算。')));
      } else {
        wrap.append(...this.synthCards(p));
      }
    }
    this.el.append(wrap);
    wrap.scrollTop = scroll;
  }

  trackCard(track) {
    const { app } = this;
    const name = h('input', { type: 'text', value: track.name, maxlength: 30, 'aria-label': '音轨名称', onchange: e => app.change(() => { track.name = e.target.value.trim() || track.name; }) });
    return h('div.card.wide',
      h('h3', '音轨'),
      h('div.trow',
        name,
        h('span.colors', TRACK_COLORS.map(c => h('button', {
          style: { background: c }, 'aria-label': `颜色 ${c}`, 'aria-pressed': String(track.color === c),
          onclick: () => app.change(() => { track.color = c; })
        }))),
        h('button.chip', { onclick: () => app.change(s => moveTrack(s, track.id, -1)), 'aria-label': '上移音轨' }, '上移'),
        h('button.chip', { onclick: () => app.change(s => moveTrack(s, track.id, 1)), 'aria-label': '下移音轨' }, '下移'),
        h('button.danger', { onclick: () => app.deleteTrack(track.id) }, '删除音轨')));
  }

  presetCard(track) {
    const { app } = this;
    const cur = presetKeyOf(track.instrument);
    const sel = h('select', {
      'aria-label': '预设音色',
      onchange: e => {
        if (!e.target.value) return;
        app.change(() => { track.instrument = presetPatch(e.target.value); });
        app.audition(track, 60);
      }
    },
    h('option', { value: '', selected: !cur }, cur ? '— 选择预设 —' : '（已修改）'),
    Object.entries(PRESETS).map(([k, v]) => h('option', { value: k, selected: k === cur }, `${v.name}${v.patch.type === 'pluck' ? ' · 物理建模' : ''}`)));
    return h('div.card.wide', h('h3', '音色预设', h('button.chip', { onclick: () => app.audition(track, 60, 0.8, 0.6) }, '试听')), h('div.trow', sel));
  }

  fxCard(track) {
    const { app } = this;
    const fx = track.fx;
    return h('div.card.fx',
      h('h3', '效果器', h('button.chip', {
        onclick: () => app.change(() => { track.fx = defaultFx(); })
      }, '复位')),
      knob(app, '失真', fx, 'drive', { min: 0, max: 1, format: fmt.pct }),
      knob(app, '低音', fx, 'low', { min: -15, max: 15, step: 0.5, format: fmt.db }),
      knob(app, '中音', fx, 'mid', { min: -15, max: 15, step: 0.5, format: fmt.db }),
      knob(app, '高音', fx, 'high', { min: -15, max: 15, step: 0.5, format: fmt.db }),
      h('p.note', '失真让声音更脏更厚；三段均衡分别在 220Hz 以下、1.1kHz 附近和 4.5kHz 以上提升或削减。'));
  }

  arpCard(track) {
    const { app } = this;
    const a = track.arp;
    return h('div.card.arp',
      h('h3', '琶音器', h('button.chip', {
        'aria-pressed': String(a.on),
        'aria-label': a.on ? '关闭琶音器' : '打开琶音器',
        onclick: () => app.change(() => { a.on = !a.on; })
      }, a.on ? '已开启' : '已关闭')),
      choice(app, '顺序', a, 'mode', ARP_MODES),
      choice(app, '速度', a, 'rate', Object.fromEntries(Object.entries(ARP_RATES).map(([k, v]) => [k, v.name]))),
      choice(app, '音域', a, 'octaves', { 1: '1 个八度', 2: '2 个八度', 3: '3 个八度' }, () => { a.octaves = Number(a.octaves); }),
      knob(app, '时值', a, 'gate', { min: 0.1, max: 1, format: fmt.pct }),
      h('p.note', '片段里同时按住的音会被拆开，一个接一个地弹出来。在钢琴卷帘里写和弦，白色细线就是实际弹出的音。'));
  }

  synthCards(p) {
    const { app } = this;
    const osc = (title, o, extra = []) => h('div.card', h('h3', title),
      choice(app, '波形', o, 'wave', WAVE_NAMES),
      knob(app, '八度', o, 'octave', { min: -2, max: 2, step: 1, format: fmt.oct }),
      knob(app, '微调', o, 'detune', { min: -1200, max: 1200, step: 1, format: fmt.ct }),
      knob(app, '音量', o, 'level', { min: 0, max: 1, format: fmt.pct }),
      ...extra);
    const ampViz = envCanvas(p.ampEnv);
    const fltViz = envCanvas(p.filterEnv);
    const env = (title, e, viz) => h('div.card', h('h3', title),
      knob(app, '起音 A', e, 'a', { min: 0.001, max: 4, log: true, format: fmt.s, onInput: viz.redraw }),
      knob(app, '衰减 D', e, 'd', { min: 0.01, max: 6, log: true, format: fmt.s, onInput: viz.redraw }),
      knob(app, '保持 S', e, 's', { min: 0, max: 1, format: fmt.pct, onInput: viz.redraw }),
      knob(app, '释音 R', e, 'r', { min: 0.01, max: 6, log: true, format: fmt.s, onInput: viz.redraw }),
      viz);
    return [
      osc('振荡器 1', p.osc1),
      osc('振荡器 2', p.osc2, [
        knob(app, 'FM 深度', p.fm, 'amount', { min: 0, max: 8, format: fmt.x }),
        knob(app, 'FM 衰减', p.fm, 'decay', { min: 0.01, max: 4, log: true, format: fmt.s })
      ]),
      h('div.card', h('h3', '滤波器'),
        choice(app, '类型', p.filter, 'type', FILTER_TYPES),
        knob(app, '截止频率', p.filter, 'cutoff', { min: 40, max: 18000, log: true, format: fmt.hz }),
        knob(app, '共振', p.filter, 'q', { min: 0.1, max: 20, log: true, format: fmt.x }),
        knob(app, '包络量', p.filter, 'envAmount', { min: -8000, max: 8000, step: 10, format: v => `${Math.round(v)}Hz` }),
        knob(app, '噪声', p, 'noise', { min: 0, max: 1, format: fmt.pct })),
      env('音量包络', p.ampEnv, ampViz),
      env('滤波包络', p.filterEnv, fltViz),
      h('div.card', h('h3', 'LFO 调制'),
        choice(app, '目标', p.lfo, 'target', LFO_TARGETS),
        choice(app, '波形', p.lfo, 'wave', Object.fromEntries(WAVES.map(w => [w, WAVE_NAMES[w]]))),
        knob(app, '速度', p.lfo, 'rate', { min: 0.05, max: 20, log: true, format: v => `${v.toFixed(2)}Hz` }),
        knob(app, '深度', p.lfo, 'depth', { min: 0, max: 1, format: fmt.pct }),
        knob(app, '总音量', p, 'gain', { min: 0, max: 1.5, format: fmt.pct }))
    ];
  }

  drumCard(track, row) {
    const { app } = this;
    const k = track.instrument.kit[row.id];
    return h('div.card',
      h('h3', row.name, h('button.chip', { onclick: () => app.auditionDrum(track, row.id) }, '试听')),
      knob(app, '音高', k, 'tune', { min: -12, max: 12, step: 1, format: fmt.st }),
      knob(app, '长度', k, 'decay', { min: 0.2, max: 3, format: v => `×${v.toFixed(2)}` }),
      knob(app, '音量', k, 'level', { min: 0, max: 1.5, format: fmt.pct }));
  }
}
