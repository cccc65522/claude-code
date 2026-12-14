// 一键编曲: harmonize the selected melody, show the chords bar by bar (each one can be changed),
// then write drums, bass and chord parts in the chosen style.

import { $, h, toast } from './dom.js';
import { harmonize, alternatives } from '../core/harmony.js';
import { accompany, applyAccompaniment, melodyOf, STYLES, ACC_PREFIX } from '../core/accompany.js';
import { placeClip, songEndBar, STEPS_PER_BAR } from '../core/song.js';
import { estimateKey, SCALES, NOTE_NAMES } from '../core/theory.js';

const MAX_TRACKS = 16;
const keyName = k => `${NOTE_NAMES[k.root]} ${SCALES[k.scale]?.name || k.scale}`;

export class Compose {
  constructor(app) {
    this.app = app;
    this.dlg = $('#compose');
    const style = $('#compose-style');
    for (const [k, s] of Object.entries(STYLES)) style.append(h('option', { value: k }, s.name));
    style.onchange = () => this.describe();
    $('#compose-rhythm').onchange = () => { this.fixed = []; this.analyse(); };
    $('#compose-key').onchange = () => { this.fixed = []; this.analyse(); };
    $('#compose-go').onclick = () => this.generate();
  }

  /** The melody to work from: the selected synth track, else the first one with notes. */
  source() {
    const app = this.app;
    const usable = t => t.kind === 'synth' && !t.name.startsWith(ACC_PREFIX);
    let t = app.track();
    if (!t || !usable(t) || !melodyOf(t, app.sel.pattern).notes.length) {
      t = app.song.tracks.find(x => usable(x) && melodyOf(x, null).notes.length) || (t && usable(t) ? t : null);
    }
    return t;
  }

  open() {
    const t = this.source();
    if (!t) { toast('先在一条合成器音轨上写（或哼）一段旋律'); return; }
    this.trackId = t.id;
    this.patternId = t.id === this.app.sel.track ? this.app.sel.pattern : null;
    this.fixed = [];
    this.melody = melodyOf(t, this.patternId, songEndBar(this.app.song));
    const m = this.melody;
    const span = m.bars > 1 ? `第 ${m.fromBar + 1}–${m.fromBar + m.bars} 小节` : `第 ${m.fromBar + 1} 小节`;
    const where = m.placed ? span : `新片段（会放到${span}）`;
    $('#compose-src').textContent = `${t.name} · ${where}`;
    // The song's key, or what the melody sounds like if that is different.
    const song = this.app.song.key;
    const guess = estimateKey(m.notes);
    const keySel = $('#compose-key');
    keySel.textContent = '';
    const songKey = song.scale === 'chromatic' ? { root: guess.root, scale: guess.scale } : song;
    keySel.append(h('option', { value: `${songKey.root}:${songKey.scale}` }, `${keyName(songKey)}（歌曲的调）`));
    if (m.notes.length && (guess.root !== songKey.root || guess.scale !== songKey.scale)) {
      keySel.append(h('option', { value: `${guess.root}:${guess.scale}` }, `${keyName(guess)}（听旋律推测）`));
    }
    $('#compose-status').textContent = '';
    this.describe();
    this.analyse();
    this.dlg.showModal();
  }

  key() {
    const [root, scale] = $('#compose-key').value.split(':');
    return { root: Number(root), scale };
  }

  describe() {
    const s = STYLES[$('#compose-style').value];
    $('#compose-desc').textContent = s.desc;
  }

  analyse() {
    const m = this.melody;
    const opts = { ...this.key(), fromBar: m.fromBar, bars: m.bars, rhythm: $('#compose-rhythm').value, fixed: this.fixed };
    this.result = harmonize(m.notes, opts);
    this.drawChart();
  }

  drawChart() {
    const m = this.melody, slots = this.result.slots;
    const chart = $('#compose-chart');
    chart.textContent = '';
    const key = this.key();
    const pick = (k0, k1, cur) => {
      const alt = alternatives(m.notes, slots, k0, k1, { ...key, fromBar: m.fromBar });
      return h('select', {
        'aria-label': `第 ${m.fromBar + (k0 >> 1) + 1} 小节${k1 - k0 === 1 ? (k0 % 2 ? '后半' : '前半') : ''}的和弦`,
        class: this.fixed[k0] != null ? 'fixed' : '',
        onchange: e => {
          const id = Number(e.target.value);
          for (let k = k0; k < k1; k++) this.fixed[k] = id;
          this.analyse();
        }
      }, alt.map(a => h('option', { value: a.chord.id, selected: a.chord.id === cur.id }, `${a.chord.name} ${a.chord.roman}`)));
    };
    for (let b = 0; b < m.bars; b++) {
      const a = slots[2 * b], c = slots[2 * b + 1];
      chart.append(h('div.bar',
        h('span.num', String(m.fromBar + b + 1)),
        a.id === c.id ? pick(2 * b, 2 * b + 2, a) : h('div.pair', pick(2 * b, 2 * b + 1, a), pick(2 * b + 1, 2 * b + 2, c))));
    }
    const names = this.result.chords.map(c => c.name);
    $('#compose-summary').textContent = `${names.length} 个和弦：${names.slice(0, 12).join(' → ')}${names.length > 12 ? ' …' : ''}`;
  }

  generate() {
    const app = this.app;
    const m = this.melody;
    const style = $('#compose-style').value;
    const res = accompany({
      chords: this.result.chords, melody: m.notes, fromBar: m.fromBar, bars: m.bars,
      style, ending: $('#compose-ending').checked
    });
    const kept = app.song.tracks.filter(t => !t.name.startsWith(ACC_PREFIX)).length;
    if (kept + res.parts.length > MAX_TRACKS) {
      $('#compose-status').textContent = `音轨太多：伴奏需要 ${res.parts.length} 条，最多 ${MAX_TRACKS} 条。先删掉几条音轨再试。`;
      return;
    }
    app.change(song => {
      if (!m.placed) {
        const t = song.tracks.find(x => x.id === this.trackId);
        if (t) placeClip(t, m.fromBar, m.patternId);
      }
      const k = this.key();
      song.key = { root: k.root, scale: song.key.scale === 'chromatic' ? 'chromatic' : k.scale };
      applyAccompaniment(song, res, { fromBar: m.fromBar, bars: m.bars, maxTracks: MAX_TRACKS, soloWith: $('#compose-mute').checked ? this.trackId : null });
    });
    this.dlg.close();
    toast(`已生成 ${res.parts.length} 条伴奏音轨（${STYLES[style].name}，可撤销）`);
    app.seek(m.fromBar * STEPS_PER_BAR);
    app.play(m.fromBar * STEPS_PER_BAR);
  }
}
