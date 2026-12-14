// Pattern editor: header with pattern tools, then a drum grid or a piano roll.

import { h, toast } from './dom.js';
import { DrumGrid } from './drum-grid.js';
import { PianoRoll } from './piano-roll.js';
import {
  findPattern, addPattern, duplicatePattern, deletePattern, setPatternBars, doublePattern, clearPattern,
  transposePattern, resolveClipOverlaps, MAX_PATTERN_BARS
} from '../core/song.js';
import { SCALES, NOTE_NAMES, BRUSHES } from '../core/theory.js';

const LENS = [[1, '1/16'], [2, '1/8'], [4, '1/4'], [8, '1/2'], [16, '全']];

export class EditView {
  constructor(app, el) {
    this.app = app;
    this.el = el;
    this.editor = null;
  }

  render() {
    const { app } = this;
    this.editor?.destroy?.();
    this.editor = null;
    this.el.textContent = '';
    const track = app.track();
    if (!track) { this.el.append(h('div.empty', '还没有音轨。在「编曲」里添加一条吧。')); return; }
    const pattern = findPattern(track, app.sel.pattern) || track.patterns[0];

    const select = h('select', { 'aria-label': '片段', onchange: e => app.select(track.id, e.target.value) },
      track.patterns.map(p => h('option', { value: p.id, selected: p.id === pattern.id }, `${p.name}（${p.bars} 小节）`)));
    const bar = h('div.ebar',
      h('span.title', h('span.dot', { style: { background: track.color } }), track.name),
      select,
      h('button.chip', { title: '新建空白片段', onclick: () => { let p; app.change(() => { p = addPattern(track, pattern.bars); }); app.select(track.id, p.id); } }, '新建'),
      h('button.chip', { title: '复制为新片段', onclick: () => { let p; app.change(() => { p = duplicatePattern(track, pattern.id); }); app.select(track.id, p.id); } }, '复制'),
      h('button.chip', {
        title: '删除片段（和它在编曲里的位置）',
        onclick: () => {
          if (track.patterns.length <= 1) { toast('至少保留一个片段'); return; }
          app.change(() => deletePattern(track, pattern.id));
          app.select(track.id, track.patterns[0].id);
        }
      }, '删除'),
      h('span.seg', { role: 'group', 'aria-label': '片段长度' }, [1, 2, 4].map(n => h('button', {
        'aria-pressed': String(pattern.bars === n),
        onclick: () => app.change(() => { setPatternBars(pattern, n); resolveClipOverlaps(track); })
      }, `${n} 小节`))),
      h('button.chip', {
        title: '长度加倍并复制内容', disabled: pattern.bars * 2 > MAX_PATTERN_BARS,
        onclick: () => app.change(() => { doublePattern(pattern); resolveClipOverlaps(track); })
      }, '×2'),
      h('button.chip', { title: '清空片段', onclick: () => app.change(() => clearPattern(pattern)) }, '清空'));

    if (track.kind === 'synth') {
      const t = n => () => app.change(() => transposePattern(pattern, n));
      bar.append(
        h('span.seg', { role: 'group', 'aria-label': '移调' },
          h('button', { title: '降八度', onclick: t(-12) }, '−8'),
          h('button', { title: '降半音', onclick: t(-1) }, '−1'),
          h('button', { title: '升半音', onclick: t(1) }, '+1'),
          h('button', { title: '升八度', onclick: t(12) }, '+8')),
        h('span.seg', { role: 'group', 'aria-label': '新音符时值' }, LENS.map(([n, label]) => h('button', {
          'aria-pressed': String(app.noteLen === n),
          onclick: e => { app.noteLen = n; for (const b of e.target.parentElement.children) b.setAttribute('aria-pressed', String(b === e.target)); }
        }, label))),
        h('button.chip.hum-btn', { title: '对着麦克风唱或哼一段，自动变成音符', onclick: () => app.hum.open(track, pattern) }, '哼唱'),
        h('button.chip.compose-btn', { title: '按这条音轨的旋律自动配和弦、鼓、贝斯和伴奏', onclick: () => app.compose.open() }, '编曲'),
        h('select', {
          'aria-label': '画笔', title: '点一下放一个音，还是一整个和弦（按当前调的音阶搭建）',
          onchange: e => { app.brush = e.target.value; }
        }, Object.entries(BRUSHES).map(([k, name]) => h('option', { value: k, selected: app.brush === k }, `笔：${name}`))),
        h('button.chip', {
          'aria-pressed': String(app.snap),
          title: '只把音符放在调内音上',
          onclick: () => { app.snap = !app.snap; this.render(); }
        }, '音阶吸附'),
        h('select', { 'aria-label': '调', onchange: e => app.change(s => { s.key.root = Number(e.target.value); }) },
          NOTE_NAMES.map((n, i) => h('option', { value: i, selected: app.song.key.root === i }, n))),
        h('select', { 'aria-label': '音阶', onchange: e => app.change(s => { s.key.scale = e.target.value; }) },
          Object.entries(SCALES).map(([k, v]) => h('option', { value: k, selected: app.song.key.scale === k }, v.name))));
    } else {
      bar.append(h('span.hint', { style: { color: 'var(--faint)', fontSize: '12px' } }, '点格子开关 · 长按或 Shift+点击 = 重音'));
    }
    this.el.append(bar);

    this.editor = track.kind === 'drums' ? new DrumGrid(app, track, pattern) : new PianoRoll(app, track, pattern);
    this.el.append(this.editor.el);
    if (this.editor.layout) requestAnimationFrame(() => this.editor?.layout(true));
  }

  setNow(step) {
    this.editor?.setNow(step);
  }
}
