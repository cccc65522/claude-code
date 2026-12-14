// 律动 — app controller: song state, history, autosave, audio lifecycle, transport, views.

import { $, h, toast, download } from './ui/dom.js';
import { ArrangeView } from './ui/arrange.js';
import { EditView } from './ui/edit.js';
import { SoundView } from './ui/sound.js';
import { MixerView, drawScope } from './ui/mixer.js';
import { Keyboard } from './ui/keyboard.js';
import { History } from './core/history.js';
import { DEMOS, makeDemo } from './core/demos.js';
import {
  normalizeSong, makeTrack, makePattern, placeClip, findPattern, clipAt, songEndBar,
  STEPS_PER_BAR, TRACK_COLORS, MAX_BARS
} from './core/song.js';
import { PRESETS, presetPatch, presetKeyOf } from './core/patches.js';
import { Transport } from './core/schedule.js';
import { AudioEngine } from './audio/engine.js';
import { renderSong, bufferToWav } from './audio/render.js';
import { songToMidi, importMidi } from './core/midi.js';
import { encodeShare, decodeShare, shareToken } from './core/share.js';
import { Hum } from './ui/hum.js';
import { Compose } from './ui/compose.js';
import { stepDuration } from './core/schedule.js';

const STORE = 'groove-song-v1';
const MAX_TRACKS = 16;

class App {
  constructor() {
    this.song = this.load() || makeDemo('nightWalk');
    this.history = new History();
    this.history.reset(this.song);
    this.sel = { track: null, pattern: null };
    this.curPattern = new Map();
    this.noteLen = 2;
    this.snap = false;
    this.brush = 'single';
    this.metronome = readPref('groove-metro') === '1';
    this.recording = false;
    this.startStep = 0;
    this.rollScroll = new Map();
    this.ctx = null;
    this.engine = null;
    this.transport = null;
    this.ensureSelection();

    this.views = {
      arrange: new ArrangeView(this, $('#arrange-body')),
      edit: new EditView(this, $('#view-edit')),
      sound: new SoundView(this, $('#view-sound')),
      mix: new MixerView(this, $('#view-mix'))
    };
    this.keys = new Keyboard(this);
    this.hum = new Hum(this);
    this.compose = new Compose(this);
    this.bindChrome();
    this.renderAll();
    this.frame = this.frame.bind(this);
    requestAnimationFrame(this.frame);
    this.openShared();
    window.addEventListener('hashchange', () => this.openShared());
  }

  // ------------------------------------------------------------------ state

  load() {
    try {
      const raw = localStorage.getItem(STORE);
      return raw ? normalizeSong(JSON.parse(raw)) : null;
    } catch {
      return null;
    }
  }

  save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      try { localStorage.setItem(STORE, JSON.stringify(this.song)); } catch { /* storage full or blocked */ }
    }, 300);
  }

  track() {
    return this.song.tracks.find(t => t.id === this.sel.track) || null;
  }

  currentPattern(track) {
    const id = this.curPattern.get(track.id);
    return findPattern(track, id) ? id : track.patterns[0].id;
  }

  ensureSelection() {
    let t = this.track();
    if (!t) t = this.song.tracks[0];
    if (!t) { this.sel = { track: null, pattern: null }; return; }
    const pid = findPattern(t, this.sel.pattern) ? this.sel.pattern : this.currentPattern(t);
    this.sel = { track: t.id, pattern: pid };
    this.curPattern.set(t.id, pid);
  }

  select(trackId, patternId) {
    const t = this.song.tracks.find(x => x.id === trackId);
    if (!t) return;
    const pid = patternId && findPattern(t, patternId) ? patternId : this.currentPattern(t);
    const same = this.sel.track === trackId && this.sel.pattern === pid;
    this.sel = { track: trackId, pattern: pid };
    this.curPattern.set(trackId, pid);
    if (!same) this.renderAll();
  }

  /** Mutate the song, then record history, save and refresh. */
  change(fn, opts) {
    fn(this.song);
    this.commit(opts);
  }

  commit({ skip } = {}) {
    if (this.history.commit(this.song)) this.save();
    this.ensureSelection();
    this.engine?.sync(this.song);
    this.renderAll(skip);
  }

  /** A slider is moving: apply to the audio graph now, commit on release. */
  liveEdit() {
    this.engine?.sync(this.song, true, false);
  }

  syncMixer() {
    this.liveEdit();
  }

  setSong(song, { undoable = true, message } = {}) {
    if (this.playing) this.stop();
    this.song = song;
    this.sel = { track: null, pattern: null };
    this.curPattern.clear();
    this.startStep = 0;
    if (undoable) this.history.commit(song); else this.history.reset(song);
    this.save();
    this.ensureSelection();
    this.engine?.sync(this.song, false);
    this.renderAll();
    if (message) toast(message);
  }

  undo() {
    const s = this.history.undo();
    if (s) { this.song = s; this.afterTimeTravel(); }
  }

  redo() {
    const s = this.history.redo();
    if (s) { this.song = s; this.afterTimeTravel(); }
  }

  afterTimeTravel() {
    this.save();
    this.ensureSelection();
    this.engine?.sync(this.song);
    this.renderAll();
  }

  addTrack(kind) {
    if (this.song.tracks.length >= MAX_TRACKS) { toast(`最多 ${MAX_TRACKS} 条音轨`); return; }
    const used = new Set(this.song.tracks.map(t => t.color));
    const color = TRACK_COLORS.find(c => !used.has(c)) || TRACK_COLORS[this.song.tracks.length % TRACK_COLORS.length];
    const keys = ['lead', 'epiano', 'bass', 'pluck', 'pad', 'guzheng', 'bell', 'strings', 'chip'];
    const synths = this.song.tracks.filter(t => t.kind === 'synth').length;
    const preset = keys[synths % keys.length];
    const track = makeTrack(kind, {
      name: kind === 'drums' ? '鼓组' : PRESETS[preset].name,
      color,
      instrument: kind === 'drums' ? undefined : presetPatch(preset)
    });
    track.patterns = [makePattern(kind, 1, '片段 1')];
    this.change(song => {
      song.tracks.push(track);
      placeClip(track, Math.min(song.loop.start, MAX_BARS - 1), track.patterns[0].id);
    });
    this.select(track.id, track.patterns[0].id);
    toast(`已添加「${track.name}」，去「编辑」里写点什么吧`);
  }

  deleteTrack(id) {
    const t = this.song.tracks.find(x => x.id === id);
    if (!t) return;
    this.change(song => { song.tracks = song.tracks.filter(x => x.id !== id); });
    toast(`已删除「${t.name}」（可撤销）`);
  }

  instrumentName(track) {
    const k = presetKeyOf(track.instrument);
    if (k) return PRESETS[k].name;
    return track.instrument?.type === 'pluck' ? '拨弦（自定义）' : '合成器（自定义）';
  }

  // ------------------------------------------------------------------ audio

  async ensureAudio() {
    if (!this.ctx) {
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* iOS ring/silent switch */ }
      const Ctx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new Ctx({ latencyHint: 'interactive' });
      this.engine = new AudioEngine(this.ctx);
      this.engine.sync(this.song, false);
      this.transport = new Transport({
        getSong: () => this.song,
        now: () => this.ctx.currentTime,
        onEvent: (ev, time, sd) => this.engine.play(this.song, ev, time, sd),
        onEnd: () => this.stop(),
        onBeat: (step, time) => { if (this.metronome || this.hum.take?.metro) this.engine.click(time, step % STEPS_PER_BAR === 0); }
      });
      this.startTicker();
      this.engine.init(); // the pluck worklet loads in the background; buffers are used until then
    }
    // resume() can stay pending forever where no audio device is available: don't wait on it.
    if (this.ctx.state !== 'running') await Promise.race([this.ctx.resume().catch(() => {}), new Promise(r => setTimeout(r, 600))]);
    return this.engine;
  }

  /** A worker-driven tick keeps scheduling steady when the tab is in the background. */
  startTicker() {
    const tick = () => this.transport?.tick();
    try {
      const url = URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 25);'], { type: 'text/javascript' }));
      this.ticker = new Worker(url);
      this.ticker.onmessage = tick;
    } catch {
      setInterval(tick, 25);
    }
  }

  get playing() {
    return !!this.transport?.playing;
  }

  async play(from = this.startStep) {
    await this.ensureAudio();
    if (this.playing) this.transport.stop();
    this.engine.stopAll();
    let at = this.ctx.currentTime + 0.05;
    if (this.recording) {
      // One bar of clicks first, so you come in on time.
      const beat = 4 * stepDuration(this.song.bpm);
      for (let k = 0; k < 4; k++) this.engine.click(at + k * beat, k === 0);
      at += 4 * beat;
    }
    this.transport.start(from, at);
    document.body.classList.add('playing');
    $('#play').setAttribute('aria-label', '停止');
  }

  stop() {
    this.transport?.stop();
    this.engine?.stopAll();
    document.body.classList.remove('playing');
    $('#play').setAttribute('aria-label', '播放');
    this.views.edit.setNow(-1);
    this.showPosition(this.startStep);
  }

  showPosition(step) {
    $('#position').value = fmtPos(step);
    this.views.arrange.updatePlayhead(step);
  }

  async togglePlay() {
    if (this.playing) this.stop(); else await this.play();
  }

  seek(step) {
    this.startStep = Math.max(0, step);
    if (this.playing) this.play(this.startStep);
    else this.showPosition(this.startStep);
  }

  displayStep() {
    return this.playing ? this.transport.position() : this.startStep;
  }

  loopSteps() {
    return (this.song.loop.end - this.song.loop.start) * STEPS_PER_BAR;
  }

  /** Song step for a note being recorded right now (null unless recording + playing). */
  recordPosition() {
    if (!this.recording || !this.playing) return null;
    const lat = (this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0);
    const t = this.ctx.currentTime - lat;
    const a = this.transport.anchor;
    // Still counting in (a note just before the downbeat still counts as on it).
    if (!this.transport.prevAnchor && t < a.t0 - a.sd / 2) return null;
    return this.transport.position(t);
  }

  setMetronome(on) {
    this.metronome = on;
    $('#metro').setAttribute('aria-pressed', String(on));
    writePref('groove-metro', on ? '1' : '0');
  }

  async audition(track, pitch, vel = 0.8, dur = 0.25) {
    await this.ensureAudio();
    this.engine.noteOn(track, pitch, vel);
    setTimeout(() => this.engine.noteOff(track, pitch), dur * 1000);
  }

  async auditionDrum(track, row, vel = 0.8) {
    await this.ensureAudio();
    this.engine.drum(track, row, vel, this.ctx.currentTime + 0.005);
  }

  async liveNoteOn(track, pitch, vel) {
    await this.ensureAudio();
    this.engine.noteOn(track, pitch, vel);
  }

  liveNoteOff(track, pitch) {
    this.engine?.noteOff(track, pitch);
  }

  async exportWav(loopOnly = false) {
    const song = this.song;
    const from = loopOnly ? song.loop.start * STEPS_PER_BAR : 0;
    const to = loopOnly ? song.loop.end * STEPS_PER_BAR : songEndBar(song) * STEPS_PER_BAR;
    toast('正在渲染音频…', 60000);
    try {
      const { buffer } = await renderSong(JSON.parse(JSON.stringify(song)), { from, to });
      download(new Blob([bufferToWav(buffer)], { type: 'audio/wav' }), `${song.title || '律动'}${loopOnly ? '-循环段' : ''}.wav`);
      toast(`已导出 ${buffer.duration.toFixed(1)} 秒的 WAV`);
    } catch (err) {
      console.error(err);
      toast('导出失败：这个浏览器不支持离线渲染');
    }
  }

  /** A link with the whole song in its fragment. */
  async share() {
    let url;
    try {
      url = `${location.origin}${location.pathname}#s=${await encodeShare(this.song)}`;
    } catch (err) {
      console.error(err);
      toast('生成链接失败');
      return;
    }
    $('#share-url').value = url;
    $('#share-size').textContent = url.length > 8000
      ? `链接有 ${url.length} 个字符，比较长，有的聊天软件会截断它。也可以用「保存工程文件」发送。`
      : `链接长度 ${url.length} 个字符。`;
    const native = $('#share-native');
    native.hidden = !navigator.share;
    native.onclick = () => navigator.share({ title: `${this.song.title} · 律动`, url }).catch(() => {});
    $('#share-copy').onclick = async () => {
      try {
        await navigator.clipboard.writeText(url);
        toast('链接已复制');
      } catch {
        const ta = $('#share-url');
        ta.focus();
        ta.select();
        toast(document.execCommand?.('copy') ? '链接已复制' : '请长按链接手动复制');
      }
    };
    $('#share').showModal();
    $('#share-url').scrollTop = 0;
  }

  /** Opened from a share link: load the song in it (the previous song stays one undo away). */
  async openShared() {
    const token = shareToken(location.hash);
    if (!token) return;
    history.replaceState(null, '', location.pathname + location.search);
    try {
      const song = await decodeShare(token);
      this.setSong(song, { message: `已打开分享的「${song.title}」，点 ▶ 播放（原来的工程可以撤销找回）` });
    } catch (err) {
      toast(err.message || '打不开这个分享链接');
    }
  }

  exportMidi() {
    const name = this.song.title || '律动';
    download(new Blob([songToMidi(this.song)], { type: 'audio/midi' }), `${name}.mid`);
    toast('已导出 MIDI：可以用库乐队、Logic、FL Studio、MuseScore 等打开');
  }

  /** Open a dropped or picked file: a .mid/.midi or a 律动 project. */
  async openFile(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const isMidi = /\.(mid|midi|kar|rmi)$/i.test(file.name) || (bytes[0] === 0x4d && bytes[1] === 0x54 && bytes[2] === 0x68 && bytes[3] === 0x64);
    if (isMidi) {
      try {
        const { song, stats } = importMidi(bytes, { title: file.name.replace(/\.[^.]+$/, '') });
        let msg = `已导入「${song.title}」：${stats.tracks} 条音轨、${stats.notes} 个音符`;
        if (stats.voices > 16) msg += `（只保留了音符最多的 16 个声部）`;
        else if (stats.dropped) msg += `（${stats.dropped} 个超出范围的音被略过）`;
        this.setSong(song, { message: `${msg}，可撤销` });
      } catch (err) {
        toast(`无法导入：${err.message || '不是有效的 MIDI 文件'}`);
      }
      return;
    }
    try {
      this.setSong(normalizeSong(JSON.parse(new TextDecoder().decode(bytes))), { message: `已打开「${file.name}」` });
    } catch {
      toast('无法读取：不是律动工程文件或 MIDI 文件');
    }
  }

  // ------------------------------------------------------------------ views

  renderAll(skip) {
    for (const [name, v] of Object.entries(this.views)) if (name !== skip) v.render();
    this.keys.render();
    this.renderChrome();
  }

  renderChrome() {
    const s = this.song;
    const bpm = $('#bpm');
    if (document.activeElement !== bpm) bpm.value = Math.round(s.bpm);
    $('#swing').value = s.swing;
    $('#loop').setAttribute('aria-pressed', String(s.loop.on));
    $('#undo').disabled = !this.history.canUndo;
    $('#redo').disabled = !this.history.canRedo;
    $('#title').value = s.title;
    document.title = `${s.title} · 律动`;
    if (!this.playing) $('#position').value = fmtPos(this.startStep);
  }

  setTab(tab) {
    document.body.dataset.tab = tab;
    for (const b of document.querySelectorAll('.panel-tabs [data-tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  }

  setView(view) {
    document.body.dataset.view = view;
    if (view !== 'arrange') this.setTab(view);
    for (const b of document.querySelectorAll('.bottom-nav [data-view]')) {
      if (b.dataset.view === view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
  }

  toggleKeys(force) {
    const panel = $('#keys');
    const show = force ?? panel.hidden;
    panel.hidden = !show;
    $('#keys-toggle').setAttribute('aria-pressed', String(show));
    $('#keys-btn').setAttribute('aria-pressed', String(show));
    if (show) this.keys.render();
  }

  bindChrome() {
    this.setTab('edit');
    $('#play').onclick = () => this.togglePlay();
    $('#rewind').onclick = () => this.seek(0);
    $('#record').onclick = () => {
      this.recording = !this.recording;
      $('#record').setAttribute('aria-pressed', String(this.recording));
      document.body.classList.toggle('recording', this.recording);
      if (this.recording) {
        if ($('#keys').hidden && matchMedia('(max-width: 760px)').matches) this.toggleKeys(true);
        toast('录制已打开：按播放后先响一小节预备拍，之后弹的音会写进当前片段');
      }
    };
    $('#loop').onclick = () => this.change(s => { s.loop.on = !s.loop.on; });
    $('#metro').setAttribute('aria-pressed', String(this.metronome));
    $('#metro').onclick = () => { this.setMetronome(!this.metronome); toast(this.metronome ? '节拍器已打开' : '节拍器已关闭'); };
    $('#bpm').onchange = e => {
      const v = Math.round(Number(e.target.value));
      if (!(v >= 40 && v <= 240)) { e.target.value = Math.round(this.song.bpm); toast('速度范围是 40–240'); return; }
      this.change(s => { s.bpm = v; });
    };
    $('#swing').oninput = e => { this.song.swing = Number(e.target.value); };
    $('#swing').onchange = () => this.commit();
    $('#undo').onclick = () => this.undo();
    $('#redo').onclick = () => this.redo();
    $('#keys-toggle').onclick = () => this.toggleKeys();
    $('#keys-btn').onclick = () => this.toggleKeys();
    for (const b of document.querySelectorAll('.panel-tabs [data-tab]')) b.onclick = () => this.setTab(b.dataset.tab);
    for (const b of document.querySelectorAll('.bottom-nav [data-view]')) b.onclick = () => this.setView(b.dataset.view);

    // Menu
    const menu = $('#menu'), btn = $('#menu-btn');
    const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
    btn.onclick = e => { e.stopPropagation(); menu.hidden = !menu.hidden; btn.setAttribute('aria-expanded', String(!menu.hidden)); };
    document.addEventListener('pointerdown', e => { if (!menu.hidden && !menu.contains(e.target) && e.target !== btn && !btn.contains(e.target)) close(); });
    $('#title').onchange = e => this.change(s => { s.title = e.target.value.trim().slice(0, 60) || '未命名'; });
    const list = $('#demo-list');
    for (const [key, d] of Object.entries(DEMOS)) {
      if (key === 'blank') continue;
      list.append(h('button', { role: 'menuitem', dataset: { demo: key } }, d.name));
    }
    menu.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      const act = b.dataset.act, demo = b.dataset.demo;
      if (demo) { this.setSong(makeDemo(demo), { message: `已载入「${DEMOS[demo].name}」，点 ▶ 播放（可撤销）` }); close(); return; }
      if (!act) return;
      close();
      if (act === 'new') this.setSong(makeDemo('blank'), { message: '新工程（可撤销）' });
      else if (act === 'export-wav') this.exportWav(false);
      else if (act === 'export-loop') this.exportWav(true);
      else if (act === 'save-file') download(new Blob([JSON.stringify(this.song, null, 1)], { type: 'application/json' }), `${this.song.title || '律动'}.groove.json`);
      else if (act === 'open-file') $('#file-input').click();
      else if (act === 'export-midi') this.exportMidi();
      else if (act === 'share') this.share();
      else if (act === 'compose') this.compose.open();
      else if (act === 'open-midi') $('#midi-input').click();
      else if (act === 'midi') this.keys.connectMidi();
      else if (act === 'help') $('#help').showModal();
    });
    for (const input of [$('#file-input'), $('#midi-input')]) {
      input.onchange = e => {
        const file = e.target.files[0];
        e.target.value = '';
        if (file) this.openFile(file);
      };
    }
    // Drop a .mid or a project file anywhere on the page.
    window.addEventListener('dragover', e => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); document.body.classList.add('dropping'); } });
    window.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('dropping'); });
    window.addEventListener('drop', e => {
      document.body.classList.remove('dropping');
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      e.preventDefault();
      this.openFile(file);
    });

    window.addEventListener('keydown', e => {
      const a = document.activeElement;
      const typing = a && ((a.tagName === 'INPUT' && a.type !== 'range') || a.tagName === 'SELECT' || a.tagName === 'TEXTAREA');
      if (e.key === 'Escape') close();
      if (typing) return;
      const mod = e.metaKey || e.ctrlKey;
      if (e.code === 'Space' && !mod) { e.preventDefault(); this.togglePlay(); }
      else if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); this.redo(); }
    });
    // Mobile Safari suspends audio when the page is hidden; resume on return.
    document.addEventListener('visibilitychange', () => { if (!document.hidden && this.ctx?.state === 'suspended' && this.playing) this.ctx.resume(); });
  }

  frame() {
    requestAnimationFrame(this.frame);
    const playing = this.playing;
    const step = this.displayStep();
    if (playing) {
      this.showPosition(step);
      this.views.arrange.follow(step);
      const t = this.track();
      let local = -1;
      if (t) {
        const hit = clipAt(t, Math.floor(step / STEPS_PER_BAR));
        if (hit && hit.pattern?.id === this.sel.pattern) local = Math.floor(step - hit.clip.bar * STEPS_PER_BAR);
      }
      this.views.edit.setNow(local);
    }
    if (this.engine) {
      drawScope($('#scope'), this.engine.analyser);
      this.views.mix.frame(this.engine);
    }
  }
}

function readPref(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function writePref(key, value) {
  try { localStorage.setItem(key, value); } catch { /* private mode */ }
}

export function fmtPos(step) {
  const s = Math.max(0, Math.floor(step + 1e-6));
  return `${Math.floor(s / 16) + 1}.${Math.floor((s % 16) / 4) + 1}.${(s % 4) + 1}`;
}

const app = new App();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// For automated tests and the curious.
window.__groove = { app, renderSong, bufferToWav, makeDemo, normalizeSong };
