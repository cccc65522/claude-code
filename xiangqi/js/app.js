// 弈 · 中国象棋 — app controller.

import { Position, START_FEN, RED, BLACK, ROOK, sideOf, typeOf, src, dst, sideTag } from './engine/board.js';
import { Game, SIDE_NAME, parseMovetext, drawOfferAllowed, engineAcceptsDraw } from './engine/game.js';
import { toChinese, fromChinese, fromIccs, toIccs, pieceName } from './engine/notation.js';
import { LEVELS, MATE, WIN } from './engine/search.js';
import { bookMoves } from './engine/book.js';
import { PUZZLES } from './engine/puzzles.js';
import { GRADES, judgeMove, squash } from './engine/analysis.js';
import { Clock, TIME_CONTROLS, formatClock } from './engine/clock.js';
import { squaresFromFen, emptySquares, placePiece, movePiece, checkSetup, pieceCode, countOf, PALETTE_TYPES, MAX_COUNT } from './engine/editor.js';
import { addToHistory, updateHistory, removeFromHistory, sanitizeHistory, historyKey, levelRecord, levelAdvice } from './engine/history.js';
import { shareHash, parseShareHash } from './engine/share.js';
import { LESSONS, lessonMoves, lessonPlay, lessonRefusal, targetsLeft, minSteps } from './engine/lessons.js';
import { BoardView } from './ui/board-view.js';
import { drawPosition } from './ui/snapshot.js';
import { EngineClient } from './ui/engine-client.js';
import { dialog, menu, toast, esc } from './ui/ui.js';
import { sound, playSound } from './ui/sound.js';

const STORE = 'yi.state.v1';
const HISTORY_STORE = 'yi.history.v1';
const $ = id => document.getElementById(id);
const HINT_LEVEL = { timeMs: 1500, maxDepth: 64, noise: 0, book: true };
const DEFENSE_LEVEL = { timeMs: 900, maxDepth: 64, noise: 0, book: false };
const ANALYSIS_MS = 300; // per position
const GRADE = Object.fromEntries(GRADES.map(g => [g.id, g]));

const app = {
  game: new Game(),
  mode: 'ai',          // 'ai' | 'pvp' | 'puzzle'
  humanSide: RED,
  levelId: 'medium',
  timeId: 'none',
  clock: null,        // Clock while a timed game is on
  history: [],        // finished games, newest first (history.js)
  edit: null,         // { squares, side, tool } while setting up a position (摆棋)
  drawRefusedAt: null, // ply count when a draw offer was last turned down
  puzzleId: null,
  solved: [],
  lessonsDone: [],    // lesson ids finished at least once
  lesson: null,       // { id, pos, steps } during a beginner lesson (入门)
  manualFlip: false,
  showAnalysis: true,
  showFiles: true,     // file numbers around the board
  reviewIndex: null,   // record index being reviewed (-1 = start position), null = live
  selected: null,
  hint: 0,
  thinking: false,
  info: null,
  opening: '',
  busyToken: 0,
  demo: false,
  analysis: null,     // { key, ...result from the worker } for the current game
  analyzing: null,    // { done, total } while the whole-game analysis runs
  trial: null         // { ply, mv, thinking, ok, text } a move tried instead of a graded one (失误练习)
};

const engine = new EngineClient();
const board = new BoardView($('board'), {
  canDrag: s => (app.lesson ? lessonCanMove(s) : app.edit ? !!app.edit.squares[s] : canMoveFrom(s)),
  onTap: s => (app.lesson ? lessonTap(s) : app.edit ? editTap(s) : onTap(s)),
  onDrop: (from, to) => (app.lesson ? lessonMove(from, to) : app.edit ? editDrop(from, to) : tryMove(from, to)),
  onDragStart: s => { if (!app.edit) { app.selected = s; app.lesson ? renderLesson() : select(s); } },
  onDragCancel: () => render()
}, { fileRows: [$('files-top'), $('files-bottom')] });

const now = () => performance.now();
const level = () => LEVELS.find(l => l.id === app.levelId) || LEVELS[2];
const puzzle = () => PUZZLES.find(p => p.id === app.puzzleId) || null;
const engineSide = () => (app.mode === 'pvp' ? null : app.humanSide ^ 1);

// ---------- persistence ----------

function save() {
  try {
    localStorage.setItem(STORE, JSON.stringify({
      game: app.game.toJSON(), mode: app.mode, humanSide: app.humanSide, levelId: app.levelId,
      puzzleId: app.puzzleId, solved: app.solved, lessonsDone: app.lessonsDone, manualFlip: app.manualFlip,
      showAnalysis: app.showAnalysis, showFiles: app.showFiles, sound: sound.enabled,
      analysis: currentAnalysis(), timeId: app.timeId, clock: app.clock ? app.clock.toJSON(now()) : null
    }));
  } catch { /* private mode: fine */ }
}

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) || 'null');
    if (!s) return;
    app.game = Game.fromJSON(s.game);
    Object.assign(app, {
      mode: s.mode || 'ai', humanSide: s.humanSide ?? RED, levelId: s.levelId || 'medium',
      puzzleId: s.puzzleId || null, solved: s.solved || [], lessonsDone: s.lessonsDone || [], manualFlip: !!s.manualFlip,
      showAnalysis: s.showAnalysis !== false, showFiles: s.showFiles !== false,
      analysis: s.analysis || null, timeId: s.timeId || 'none'
    });
    app.clock = s.clock && !app.game.result ? new Clock(s.clock) : null;
    sound.enabled = s.sound !== false;
  } catch {
    app.game = new Game();
  }
}

function saveHistory() {
  try { localStorage.setItem(HISTORY_STORE, JSON.stringify(app.history)); } catch { /* full or private: fine */ }
}

function loadHistory() {
  try { app.history = sanitizeHistory(JSON.parse(localStorage.getItem(HISTORY_STORE) || '[]')); } catch { app.history = []; }
}

// ---------- helpers ----------

const isLive = () => app.reviewIndex === null;

// ---------- trying a better move (失误练习) ----------
// While reviewing an analysed game, the position before a mistake or blunder can be
// replayed: the player tries a move and the engine says whether it is better.

const TRIAL_MS = 2 * ANALYSIS_MS; // a little longer than the analysis looked, so a fair judge
const TRIAL_LEVEL = { timeMs: TRIAL_MS, maxDepth: 64, noise: 0, book: false };
const practiceGrade = m => m && (m.grade === 'mistake' || m.grade === 'blunder');

// Index of the graded move that follows the reviewed position, or null.
function trialPly() {
  if (isLive() || app.demo || app.analyzing || app.edit || app.lesson) return null;
  const a = currentAnalysis();
  const i = app.reviewIndex + 1;
  return a && practiceGrade(a.moves[i]) ? i : null;
}

const trialBase = i => new Position(app.game.records[i].fenBefore);
const trying = () => { const i = trialPly(); return i !== null && !app.trial ? i : null; };
const movePos = () => (trying() !== null ? trialBase(trying()) : app.game.pos);

// Mistakes to practise: the human's in a game against the computer, everyone's otherwise.
function practicePlies() {
  const a = currentAnalysis();
  if (!a) return [];
  const mine = app.mode === 'ai' ? app.humanSide : null;
  return a.moves.map((m, i) => (practiceGrade(m) && (mine === null || m.mover === mine) ? i : -1)).filter(i => i >= 0);
}

function practiceNext() {
  const list = practicePlies();
  if (!list.length) { toast('这盘棋没有需要练习的失误'); return; }
  const from = isLive() ? -1 : app.reviewIndex + 1;
  const next = list.find(i => i > from) ?? list[0];
  app.trial = null;
  enterReview(next - 1);
  $('report').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

async function tryTrial(mv) {
  const i = trialPly();
  const a = currentAnalysis();
  const rec = app.game.records[i];
  const base = trialBase(i);
  const notation = toChinese(base, mv);
  const trial = { ply: i, mv, thinking: true, ok: false, text: '' };
  app.trial = trial;
  app.selected = null;
  playSound('move');
  render(mv);
  const done = (ok, text) => { Object.assign(trial, { thinking: false, ok, text }); if (app.trial === trial) render(); };
  if (rec.iccs === toIccs(mv)) { done(false, `${notation} 就是棋局里走的那一步，再找找别的。`); return; }
  if (a.moves[i].best && a.moves[i].best === toIccs(mv)) { done(true, `找到了！${notation} 正是引擎的选择。`); return; }
  const after = new Position(base.toFen());
  after.makeMove(mv);
  let red;
  if (after.legalMoves().length === 0) red = after.side === RED ? -2000 : 2000; // mated (or stalemated) at once
  else {
    try {
      const res = await engine.think({ startFen: after.toFen(), moves: [], level: TRIAL_LEVEL });
      if (app.trial !== trial) return;
      red = squash(after.side === RED ? res.score : -res.score);
    } catch (e) {
      if (app.trial === trial) { app.trial = null; render(); }
      return;
    }
  }
  const { loss, grade } = judgeMove(a.evals[i], red, rec.mover);
  const better = a.moves[i].best ? toChinese(base, fromIccs(a.moves[i].best)) : '';
  if (!grade) done(true, `好棋！${notation} 和引擎的选择差不多${loss >= 20 && better ? `（引擎走 ${better}）` : ''}。`);
  else if (grade.id === 'inaccuracy') done(true, `可以，${notation} 比棋局里那步好多了；引擎更喜欢 ${better}。`);
  else done(false, `${notation} 也不好，比最好的走法少了 ${(Math.min(loss, 2000) / 100).toFixed(1)}，再试试。`);
}

function trialAnswer() {
  const i = trialPly();
  const a = currentAnalysis();
  if (i === null || !a.moves[i].best) return;
  const mv = fromIccs(a.moves[i].best);
  app.trial = { ply: i, mv, thinking: false, ok: true, answer: true, text: `引擎的选择：${toChinese(trialBase(i), mv)}` };
  app.selected = null;
  render(mv);
}

function trialRetry() {
  app.trial = null;
  render();
}

function trialHtml() {
  const i = trialPly();
  if (i === null) return '';
  const a = currentAnalysis();
  const rec = app.game.records[i];
  const t = app.trial && app.trial.ply === i ? app.trial : null;
  const more = practicePlies().length > 1 ? '<button class="btn small" data-cmd="trial-next">下一处</button>' : '';
  if (!t) {
    return `<div class="trial"><p>下一手 ${SIDE_NAME[rec.mover]}走了 <b class="better">${esc(rec.notation)}</b>，是<span class="tag ${a.moves[i].grade}">${GRADE[a.moves[i].grade].name}</span>。在棋盘上走一步，找找更好的。</p>
      <div class="report-row"><button class="btn small" data-cmd="trial-answer">看答案</button>${more}</div></div>`;
  }
  if (t.thinking) return `<div class="trial"><p>正在计算你走的 <b class="better">${esc(toChinese(trialBase(i), t.mv))}</b>…</p></div>`;
  return `<div class="trial ${t.ok ? 'ok' : 'bad'}"><p>${esc(t.text)}</p>
    <div class="report-row"><button class="btn small" data-cmd="trial-retry">${t.ok ? '再走一次' : '再试'}</button>${t.answer ? '' : '<button class="btn small" data-cmd="trial-answer">看答案</button>'}${more}</div></div>`;
}
const humanToMove = () => isLive() && !app.game.result && !app.demo && !app.analyzing && (app.mode === 'pvp' || app.game.side === app.humanSide);

function canMoveFrom(s) {
  if (trying() !== null) {
    const pos = movePos();
    return !!pos.squares[s] && sideOf(pos.squares[s]) === pos.side;
  }
  if (!humanToMove() || app.thinking) return false;
  const pc = app.game.pos.squares[s];
  return !!pc && sideOf(pc) === app.game.side;
}

function targetsFrom(s) {
  const pos = movePos();
  const moves = trying() !== null ? pos.legalMoves() : app.game.legalMoves();
  return moves.filter(m => src(m) === s).map(m => ({ sq: dst(m), capture: !!pos.squares[dst(m)] }));
}

function select(s) {
  app.selected = s;
  app.hint = 0;
  renderMarks();
}

function onTap(s) {
  if (trying() !== null) {
    if (app.selected !== null && app.selected !== s && tryMove(app.selected, s)) return;
    select(canMoveFrom(s) && app.selected !== s ? s : null);
    return;
  }
  if (!isLive() && trialPly() !== null) return; // a tried move is on the board: 再试 resets it
  if (!isLive()) { toast('正在复盘，点“回到对局”继续下棋'); return; }
  if (app.game.result) { toast(app.game.result.text); return; }
  if (app.analyzing) { toast('正在分析，可以先点“取消”'); return; }
  if (!humanToMove() || app.thinking) { if (app.thinking) toast('电脑正在思考…'); return; }
  if (app.selected !== null && app.selected !== s && tryMove(app.selected, s)) return;
  if (canMoveFrom(s)) select(app.selected === s ? null : s);
  else if (app.selected !== null) select(null);
}

function tryMove(from, to) {
  if (trying() !== null) {
    const pos = movePos();
    const mv = pos.legalMoves().find(m => src(m) === from && dst(m) === to);
    if (mv === undefined) return false;
    tryTrial(mv);
    return true;
  }
  if (!humanToMove() || app.thinking) return false;
  const mv = app.game.legalMoves().find(m => src(m) === from && dst(m) === to);
  if (mv === undefined) {
    // Explain the common illegal cases instead of failing silently.
    const pc = app.game.pos.squares[from];
    if (pc && sideOf(pc) === app.game.side && app.game.pos.isPseudoLegalFast(from | (to << 8))) {
      toast(app.game.pos.inCheck() ? '正在被将军，这步不能解将' : '这步会让自己的将帅被吃（或将帅照面）');
    }
    return false;
  }
  playMove(mv);
  afterMove();
  return true;
}

function playMove(mv) {
  const g = app.game;
  const book = bookMoves(g.pos).find(e => e.mv === mv);
  if (book) app.opening = book.name;
  const rec = g.play(mv);
  if (!rec) return null;
  if (app.clock) { if (g.result) app.clock.stop(now()); else app.clock.press(now()); }
  board.setPosition(g.pos, { mv });
  playSound(g.result ? 'check' : rec.check ? 'check' : rec.captured ? 'capture' : 'move');
  app.selected = null;
  app.hint = 0;
  $('live').textContent = `${SIDE_NAME[rec.mover]}：${rec.notation}${rec.check ? '，将军' : ''}`;
  save();
  render();
  return rec;
}

function afterMove() {
  const g = app.game;
  if (g.result) { gameOver(); return; }
  if (app.mode === 'puzzle') {
    const pz = puzzle();
    const redMoves = g.records.filter(r => r.mover === RED).length;
    if (g.side === BLACK && redMoves >= pz.moves) { puzzleFailed(); return; }
  }
  maybeEngine();
}

function maybeEngine() {
  const g = app.game;
  if (!isLive() || g.result || app.mode === 'pvp' || app.demo || app.analyzing || app.edit || app.lesson) return;
  if (g.side !== engineSide()) return;
  engineMove();
}

async function engineMove() {
  const g = app.game;
  const token = ++app.busyToken;
  app.thinking = true;
  app.info = null;
  render();
  let lvl = app.mode === 'puzzle' ? DEFENSE_LEVEL : level();
  if (app.clock) {
    // Don't let a long think lose on time: spend about 1/25 of what's left plus half the increment.
    const left = app.clock.left(g.side, now());
    lvl = { ...lvl, timeMs: Math.max(100, Math.min(lvl.timeMs, left / 25 + app.clock.inc / 2)), book: lvl.book && left > 5000 };
  }
  try {
    const started = performance.now();
    const res = await engine.think({
      startFen: g.startFen, moves: g.records.map(r => r.iccs), level: lvl,
      onInfo: info => { if (token === app.busyToken) { app.info = { ...info, side: g.side, ply: g.records.length }; renderAnalysis(); renderPlayers(); } }
    });
    if (token !== app.busyToken) return;
    // Don't snap instantly on book moves: give the human a beat to see their move land.
    const wait = 350 - (performance.now() - started);
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    if (token !== app.busyToken) return;
    app.thinking = false;
    app.info = { ...res, side: g.side, ply: g.records.length };
    if (!res.mv) { render(); return; }
    playMove(fromIccs(res.mv));
    afterMove();
  } catch (e) {
    if (token !== app.busyToken) return;
    app.thinking = false;
    if (!e.cancelled) toast(`引擎出错：${e.message}`);
    render();
  }
}

function stopEngine() {
  app.busyToken++;
  engine.stop();
  app.thinking = false;
  app.analyzing = null;
}

// ---------- commands ----------

function undo() {
  if (app.demo) return;
  if (!isLive()) exitReview();
  const g = app.game;
  stopEngine();
  if (!g.records.length) { toast('已经是开局了'); render(); return; }
  g.undo();
  if (app.mode !== 'pvp') while (g.records.length && g.side !== app.humanSide) g.undo();
  recomputeOpening();
  board.setPosition(g.pos, { animate: false });
  resumeClock();
  save();
  render();
  maybeEngine();
}

async function hint() {
  if (!humanToMove()) { toast(app.game.result ? '对局已经结束' : '现在不是你走棋'); return; }
  const pz = puzzle();
  if (app.mode === 'puzzle' && pz && !app.game.records.length) toast(`提示：${pz.hint}`, 3500);
  const g = app.game;
  const token = ++app.busyToken;
  app.thinking = true;
  render();
  try {
    const res = await engine.think({
      startFen: g.startFen, moves: g.records.map(r => r.iccs), level: app.mode === 'puzzle' ? { ...HINT_LEVEL, book: false } : HINT_LEVEL,
      onInfo: info => { if (token === app.busyToken) { app.info = { ...info, side: g.side, ply: g.records.length }; renderAnalysis(); } }
    });
    if (token !== app.busyToken) return;
    app.thinking = false;
    app.info = { ...res, side: g.side, ply: g.records.length };
    if (res.mv) {
      app.hint = fromIccs(res.mv);
      app.selected = null;
      toast(`建议：${toChinese(g.pos, app.hint)}${res.book ? `（${res.book}）` : ''}`);
    }
    render();
  } catch (e) {
    if (token !== app.busyToken) return;
    app.thinking = false;
    render();
  }
}

function moveNow() {
  if (app.thinking) engine.stop({ useBest: true });
}

function flip() {
  app.manualFlip = !app.manualFlip;
  save();
  render();
}

async function resign() {
  const g = app.game;
  if (g.result || !isLive()) return;
  const side = app.mode === 'pvp' ? g.side : app.humanSide;
  const ok = await dialog({
    title: '认输',
    body: `<p>确定${app.mode === 'pvp' ? `让${SIDE_NAME[side]}` : ''}认输吗？</p>`,
    buttons: [{ label: '取消', value: false }, { label: '认输', value: true, primary: true }]
  });
  if (!ok) return;
  stopEngine();
  g.resign(side);
  save();
  render();
  gameOver();
}

async function offerDraw() {
  const g = app.game;
  if (g.result || !isLive() || app.mode === 'puzzle' || app.demo) return;
  if (app.thinking) { toast('等电脑走完这步再求和'); return; }
  const allowed = drawOfferAllowed(g.records.length, app.drawRefusedAt);
  if (!allowed.ok) { toast(allowed.reason); return; }
  if (app.mode === 'pvp') {
    const offerer = g.side;
    const yes = await dialog({
      title: `${SIDE_NAME[offerer]}提议和棋`,
      body: `<p>${SIDE_NAME[offerer ^ 1]}，同意和棋吗？</p>`,
      buttons: [{ label: '不同意', value: false }, { label: '同意', value: true, primary: true }]
    });
    if (yes) agreeDraw();
    else if (yes === false) { app.drawRefusedAt = g.records.length; toast(`${SIDE_NAME[offerer ^ 1]}不同意和棋`); }
    return;
  }
  if (g.side !== app.humanSide) return;
  const token = ++app.busyToken;
  app.thinking = true;
  render();
  toast('电脑在考虑你的求和…');
  try {
    const res = await engine.think({ startFen: g.startFen, moves: g.records.map(r => r.iccs), level: { timeMs: 800, maxDepth: 64, noise: 0, book: false } });
    if (token !== app.busyToken) return;
    app.thinking = false;
    const engineScore = -res.score; // the search scored the position for the human, who is to move
    if (engineAcceptsDraw(engineScore)) {
      toast('电脑同意了和棋');
      agreeDraw();
    } else {
      app.drawRefusedAt = g.records.length;
      render();
      toast(`电脑拒绝了和棋：它觉得自己占优（${scoreText({ side: g.side, score: res.score, depth: res.depth })}）`, 3500);
    }
  } catch (e) {
    if (token !== app.busyToken) return;
    app.thinking = false;
    render();
  }
}

function agreeDraw() {
  stopEngine();
  app.game.agreeDraw();
  save();
  render();
  gameOver();
}

function startGame({ mode = app.mode, humanSide = app.humanSide, levelId = app.levelId, fen = START_FEN, puzzleId = null, timeId = app.timeId } = {}) {
  stopEngine();
  app.demo = false;
  app.edit = null;
  app.lesson = null;
  app.drawRefusedAt = null;
  Object.assign(app, { mode, humanSide, levelId, puzzleId, timeId, reviewIndex: null, selected: null, hint: 0, info: null, opening: '' });
  const tc = TIME_CONTROLS.find(t => t.id === timeId);
  app.clock = mode !== 'puzzle' && tc && tc.base ? new Clock(tc) : null;
  app.manualFlip = false;
  try {
    app.game = new Game(fen);
  } catch (e) {
    toast(`局面有误：${e.message}`, 4000);
    app.game = new Game();
  }
  board.setPosition(app.game.pos, { animate: false });
  resumeClock();
  save();
  render();
  maybeEngine();
}

// ---------- beginner lessons (入门) ----------

const lessonDef = () => LESSONS.find(l => l.id === app.lesson?.id);

function startLesson(id) {
  const l = LESSONS.find(x => x.id === id);
  if (!l) return;
  stopEngine();
  if (app.edit) app.edit = null;
  app.lesson = { id, pos: new Position(l.fen), steps: 0, best: minSteps(l.fen) };
  app.selected = null;
  app.hint = 0;
  resumeClock(); // pauses a timed game while the lesson is on
  render();
}

function exitLesson() {
  app.lesson = null;
  app.selected = null;
  board.setPosition(viewPosition().pos, { animate: false });
  resumeClock();
  render();
  maybeEngine();
}

function lessonCanMove(s) {
  const L = app.lesson;
  const pc = L.pos.squares[s];
  return !!pc && sideOf(pc) === RED && targetsLeft(L.pos) > 0;
}

function lessonTap(s) {
  if (app.selected !== null && app.selected !== s && !lessonCanMove(s)) { lessonMove(app.selected, s); return; }
  app.selected = lessonCanMove(s) && app.selected !== s ? s : null;
  renderLesson();
}

function lessonMove(from, to) {
  const L = app.lesson;
  const mv = from | (to << 8);
  const next = lessonPlay(L.pos, mv);
  if (!next) {
    const pc = L.pos.squares[from];
    let why = lessonRefusal(L.pos, mv);
    if (!why && L.pos.isPseudoLegalFast(mv)) why = typeOf(pc) === 0 ? '将帅不能在同一条线上照面' : '这步会让自己的帅被吃';
    toast(why || `${pieceName(pc)}不能这样走`);
    app.selected = null;
    renderLesson();
    return false;
  }
  const captured = L.pos.squares[to];
  L.pos = next;
  L.steps++;
  app.selected = null;
  playSound(captured ? 'capture' : 'move');
  board.setPosition(next, { mv });
  renderLesson();
  if (targetsLeft(next) === 0) lessonDone();
  return true;
}

async function lessonDone() {
  const L = app.lesson;
  const l = lessonDef();
  if (!app.lessonsDone.includes(l.id)) app.lessonsDone.push(l.id);
  save();
  playSound('win');
  const i = LESSONS.indexOf(l);
  const next = LESSONS[i + 1];
  const perfect = L.steps <= L.best;
  const choice = await dialog({
    title: `${l.piece}：完成！`,
    body: `<p>用了 ${L.steps} 步${perfect ? '，正好是最少的步数。' : `；最少 ${L.best} 步就能吃完，可以再试试。`}</p>${next ? '' : '<p>七种棋子都学过了，去“残局”里试试将死对方吧。</p>'}`,
    buttons: [{ label: '重来', value: 'again' }, next ? { label: `下一课：${next.piece}`, value: 'next', primary: true } : { label: '结束', value: 'exit', primary: true }]
  });
  if (app.lesson !== L) return;
  if (choice === 'again') startLesson(l.id);
  else if (choice === 'next') startLesson(next.id);
  else if (choice === 'exit') exitLesson();
}

function renderLesson() {
  const L = app.lesson;
  const l = lessonDef();
  const pos = L.pos;
  board.setPosition(pos, { animate: false });
  const targets = app.selected !== null ? lessonMoves(pos).filter(m => src(m) === app.selected).map(m => ({ sq: dst(m), capture: !!pos.squares[dst(m)] })) : [];
  board.setMarks({ selected: app.selected, targets });
  const i = LESSONS.indexOf(l);
  $('lesson-text').innerHTML = `<b>第 ${i + 1} 课 · ${esc(l.name)}</b>　${esc(l.text)}`;
  const left = targetsLeft(pos);
  $('lesson-msg').textContent = left ? `还剩 ${left} 个，已走 ${L.steps} 步` : `全部吃完，用了 ${L.steps} 步`;
  $('lesson').querySelector('[data-cmd=lesson-next]').hidden = i === LESSONS.length - 1;
  $('controls').hidden = true;
  $('review').hidden = true;
  $('move-input').hidden = true;
  $('editor').hidden = true;
  $('lesson').hidden = false;
  document.documentElement.classList.toggle('no-files', !app.showFiles);
  $('player-top').hidden = $('player-bottom').hidden = true; // nobody plays black in a lesson
  document.querySelector('.title').textContent = `入门 · ${l.piece}`;
}

// ---------- position editor (摆棋) ----------

function startEdit() {
  if (app.demo) return;
  stopEngine();
  const { pos } = viewPosition();
  app.edit = { squares: Array.from(pos.squares), side: pos.side, tool: pieceCode(RED, ROOK) };
  app.selected = null;
  app.hint = 0;
  resumeClock();
  render();
  toast('点棋盘放棋子，拖动可以挪位置；点一样的棋子再点一次就拿掉', 3500);
}

function editTap(s) {
  const e = app.edit;
  const pc = e.squares[s] === e.tool ? 0 : e.tool;
  const next = placePiece(e.squares, s, pc);
  if (!next) { toast(`${pieceName(e.tool)}最多 ${MAX_COUNT[typeOf(e.tool)]} 个`); return; }
  e.squares = next;
  render();
}

function editDrop(from, to) {
  const next = movePiece(app.edit.squares, from, to);
  if (!next) return false;
  app.edit.squares = next;
  render();
  return true;
}

function editCommand(cmd, el) {
  const e = app.edit;
  if (!e) return;
  if (cmd === 'edit-side') e.side = Number(el.dataset.side);
  else if (cmd === 'edit-start') { e.squares = squaresFromFen(START_FEN); e.side = RED; }
  else if (cmd === 'edit-clear') {
    // Keep the two kings so the board is never pointlessly invalid.
    const out = emptySquares();
    for (let s = 0; s < 256; s++) if (e.squares[s] && typeOf(e.squares[s]) === 0) out[s] = e.squares[s];
    e.squares = out;
  } else if (cmd === 'edit-tool') e.tool = Number(el.dataset.pc);
  else if (cmd === 'edit-cancel') { cancelEdit(); return; }
  else if (cmd === 'edit-done') { finishEdit(); return; }
  render();
}

function cancelEdit() {
  app.edit = null;
  board.setPosition(viewPosition().pos, { animate: false });
  resumeClock();
  render();
  maybeEngine();
}

async function finishEdit() {
  const r = checkSetup(app.edit.squares, app.edit.side);
  if (r.error) { toast(r.error, 3500); return; }
  await newGameDialog({ fen: r.fen, title: '用这个局面开始' });
}

function renderEditor() {
  const e = app.edit;
  board.setPosition({ squares: e.squares }, { animate: false });
  board.setMarks({});
  const pal = $('palette');
  // Two rows of eight: the red pieces and the eraser, then the black pieces.
  const tools = [...PALETTE_TYPES.map(t => pieceCode(RED, t)), 0, ...PALETTE_TYPES.map(t => pieceCode(BLACK, t))];
  pal.innerHTML = tools.map(pc => {
    if (pc === 0) return `<button class="pal erase${e.tool === 0 ? ' active' : ''}" data-cmd="edit-tool" data-pc="0" aria-pressed="${e.tool === 0}">拿掉</button>`;
    const left = MAX_COUNT[typeOf(pc)] - countOf(e.squares, pc);
    return `<button class="pal ${sideOf(pc) === RED ? 'red' : 'black'}${e.tool === pc ? ' active' : ''}" data-cmd="edit-tool" data-pc="${pc}"
      aria-pressed="${e.tool === pc}" aria-label="${sideOf(pc) === RED ? '红' : '黑'}${pieceName(pc)}，还能放 ${left} 个">${pieceName(pc)}<span class="left">${left}</span></button>`;
  }).join('');
  document.querySelectorAll('[data-cmd=edit-side]').forEach(b => b.setAttribute('aria-checked', String(Number(b.dataset.side) === e.side)));
  const r = checkSetup(e.squares, e.side);
  const msg = $('editor-msg');
  msg.textContent = r.error ? r.error : `局面合法，${e.side === RED ? '红' : '黑'}方先走。点“完成”开始对局。`;
  msg.classList.toggle('bad', !!r.error);
  $('controls').hidden = true;
  $('review').hidden = true;
  $('move-input').hidden = true;
  $('editor').hidden = false;
  document.querySelectorAll('.player .status').forEach(el => el.remove());
  document.querySelector('.title').textContent = '摆棋';
}

// ---------- clock ----------

// Run the clock for the side to move, unless the game is over or paused for analysis.
function resumeClock() {
  const c = app.clock;
  if (!c) return;
  if (app.game.result || app.analyzing || app.demo || app.edit || app.lesson) { c.stop(now()); return; }
  if (c.side !== app.game.side) c.start(app.game.side, now());
}

function renderClocks() {
  const c = app.clock;
  document.querySelectorAll('.player .clock').forEach(el => {
    if (!c) { el.hidden = true; return; }
    const side = Number(el.dataset.side);
    const left = c.left(side, now());
    el.hidden = false;
    el.textContent = formatClock(left);
    el.classList.toggle('running', c.side === side);
    el.classList.toggle('low', left < 30000);
  });
}

setInterval(() => {
  const c = app.clock;
  if (!c || c.side === null) return;
  const flag = c.flagged(now());
  if (flag !== null && !app.game.result) {
    stopEngine();
    c.stop(now());
    app.game.timeout(flag);
    app.reviewIndex = null;
    app.selected = null;
    board.setPosition(app.game.pos, { animate: false });
    playSound('check');
    save();
    gameOver();
    return;
  }
  renderClocks();
}, 100);

// Leaving the page saves the clock; coming back doesn't charge the time away.
addEventListener('pagehide', () => save());

async function newGameDialog({ fen = START_FEN, title = '新局' } = {}) {
  const body = document.createElement('div');
  body.className = 'newgame';
  body.innerHTML = `
    <fieldset><legend>对手</legend>
      <label class="chip"><input type="radio" name="mode" value="ai"> 电脑</label>
      <label class="chip"><input type="radio" name="mode" value="pvp"> 双人对弈</label></fieldset>
    <fieldset class="ai-only"><legend>我执</legend>
      <label class="chip"><input type="radio" name="side" value="0"> 红方（先走）</label>
      <label class="chip"><input type="radio" name="side" value="1"> 黑方</label></fieldset>
    <fieldset class="ai-only"><legend>难度</legend>
      ${LEVELS.map(l => `<label class="chip"><input type="radio" name="level" value="${l.id}"> ${l.name}</label>`).join('')}
      <p class="note" id="level-note"></p></fieldset>
    <fieldset><legend>计时</legend>
      ${TIME_CONTROLS.map(t => `<label class="chip"><input type="radio" name="time" value="${t.id}"> ${t.name}</label>`).join('')}
      <p class="note">时间用完判负；对方没有进攻子力时判和。</p></fieldset>`;
  const notes = {
    novice: '只看两步，还会犯错，适合刚学会规则。', easy: '看四步左右，会用开局库。', medium: '每步约 1 秒，业余爱好者水平。',
    hard: '每步约 3 秒，会主动找杀。', master: '每步约 8 秒，全力计算。'
  };
  const sync = () => {
    const mode = body.querySelector('[name=mode]:checked').value;
    body.querySelectorAll('.ai-only').forEach(f => { f.hidden = mode !== 'ai'; });
    body.querySelector('#level-note').textContent = notes[body.querySelector('[name=level]:checked').value];
  };
  body.querySelector(`[name=mode][value=${app.mode === 'pvp' ? 'pvp' : 'ai'}]`).checked = true;
  body.querySelector(`[name=side][value="${app.humanSide}"]`).checked = true;
  body.querySelector(`[name=level][value=${app.levelId}]`).checked = true;
  (body.querySelector(`[name=time][value="${app.timeId}"]`) || body.querySelector('[name=time]')).checked = true;
  body.addEventListener('change', sync);
  sync();
  const res = await dialog({
    title,
    body,
    buttons: [{ label: '取消', value: null }, {
      label: '开始', primary: true,
      value: b => ({
        mode: b.querySelector('[name=mode]:checked').value,
        humanSide: Number(b.querySelector('[name=side]:checked').value),
        levelId: b.querySelector('[name=level]:checked').value,
        timeId: b.querySelector('[name=time]:checked').value
      })
    }]
  });
  if (res) startGame({ ...res, fen });
  return !!res;
}

async function puzzlesDialog() {
  const body = document.createElement('div');
  body.className = 'puzzles';
  body.innerHTML = `<h3 class="sub">入门：棋子怎么走</h3><div class="lessons">${LESSONS.map(l => `
    <button class="lesson-item${app.lessonsDone.includes(l.id) ? ' done' : ''}" data-lesson="${l.id}" aria-label="${esc(l.name)}${app.lessonsDone.includes(l.id) ? '（已完成）' : ''}">${l.piece}</button>`).join('')}</div>
    <h3 class="sub">杀法练习</h3><p class="note">红先，在规定步数内将死黑方。黑方由电脑防守。</p><ul>${PUZZLES.map((p, i) => `
    <li><button class="puzzle-item" data-id="${p.id}"><span class="num">${i + 1}</span><span class="name">${esc(p.name)}</span>
    <span class="len">${p.moves} 步杀</span><span class="done">${app.solved.includes(p.id) ? '✓' : ''}</span></button></li>`).join('')}</ul>`;
  const picked = await dialog({
    title: '入门与残局', body, buttons: [{ label: '关闭', value: null }],
    onOpen: (el, finish) => el.addEventListener('click', e => {
      const ls = e.target.closest('[data-lesson]');
      if (ls) { finish({ lesson: ls.dataset.lesson }); return; }
      const b = e.target.closest('[data-id]');
      if (b) finish(b.dataset.id);
    })
  });
  if (picked?.lesson) startLesson(picked.lesson);
  else if (picked) startPuzzle(picked);
}

function startPuzzle(id) {
  const pz = PUZZLES.find(p => p.id === id);
  startGame({ mode: 'puzzle', humanSide: RED, fen: pz.fen, puzzleId: id });
  toast(`${pz.name}：红先，${pz.moves} 步之内将死黑方`, 3000);
}

async function puzzleFailed() {
  const pz = puzzle();
  render();
  const choice = await dialog({
    title: '再试一次？',
    body: `<p>没能在 ${pz.moves} 步之内将死黑方。</p>`,
    buttons: [{ label: '看答案', value: 'solution' }, { label: '重来', value: 'retry', primary: true }]
  });
  if (choice === 'retry') startPuzzle(pz.id);
  else if (choice === 'solution') showSolution(pz);
}

// Let the engine play the puzzle out for both sides, slowly.
async function showSolution(pz) {
  startGame({ mode: 'puzzle', humanSide: RED, fen: pz.fen, puzzleId: pz.id });
  app.demo = true;
  render();
  const token = app.busyToken;
  while (!app.game.result && app.demo && token === app.busyToken && app.game.records.length < pz.moves * 2) {
    const g = app.game;
    app.thinking = true;
    render();
    let res;
    try {
      res = await engine.think({ startFen: g.startFen, moves: g.records.map(r => r.iccs), level: { ...DEFENSE_LEVEL, timeMs: 1500 } });
    } catch { break; }
    if (token !== app.busyToken || !app.demo) return;
    app.thinking = false;
    if (!res.mv) break;
    playMove(fromIccs(res.mv));
    await new Promise(r => setTimeout(r, 650));
  }
  app.demo = false;
  app.thinking = false;
  render();
  if (app.game.result) toast(`答案演示完毕：${app.game.movetext().replace(/\n/g, ' ')}`, 5000);
}

async function gameOver() {
  const g = app.game;
  const r = g.result;
  app.clock?.stop(now());
  save();
  render();
  if (app.mode === 'puzzle') {
    const pz = puzzle();
    if (app.demo) return;
    if (r.winner === RED) {
      if (!app.solved.includes(pz.id)) app.solved.push(pz.id);
      save();
      playSound('win');
      const idx = PUZZLES.indexOf(pz);
      const next = PUZZLES[idx + 1];
      const choice = await dialog({
        title: '成功！',
        body: `<p>${esc(pz.name)}：${g.records.filter(x => x.mover === RED).length} 步将死。</p><p class="movetext">${esc(g.movetext())}</p>`,
        buttons: [{ label: '选题', value: 'list' }, ...(next ? [{ label: '下一题', value: 'next', primary: true }] : [{ label: '好', value: null, primary: true }])]
      });
      if (choice === 'next') startPuzzle(next.id);
      else if (choice === 'list') puzzlesDialog();
    } else {
      puzzleFailed();
    }
    return;
  }
  recordGame();
  const humanWon = app.mode === 'ai' && r.winner === app.humanSide;
  const humanLost = app.mode === 'ai' && r.winner === (app.humanSide ^ 1);
  playSound(humanLost ? 'lose' : 'win');
  const title = app.mode === 'pvp' ? r.text : humanWon ? '你赢了！' : humanLost ? '电脑获胜' : '和棋';
  const advice = app.mode === 'ai' ? levelAdvice(app.history, LEVELS.map(l => l.id), app.levelId) : null;
  const to = advice && LEVELS.find(l => l.id === advice.to);
  const choice = await dialog({
    title,
    body: `<p>${esc(r.text)}，共 ${g.records.length} 步。</p>${advice ? `<p class="advice">${esc(adviceText(advice))}</p>` : ''}`,
    buttons: [
      { label: '复盘', value: 'review' }, { label: '分析', value: 'analyze' },
      ...(advice ? [{ label: '再来一局', value: 'again' }, { label: `换${to.name}再来`, value: 'level', primary: true }] : [{ label: '再来一局', value: 'again', primary: true }])
    ]
  });
  if (choice === 'level') { startGame({ levelId: advice.to }); toast(`难度换成${to.name}`); }
  else if (choice === 'again') startGame({});
  else if (choice === 'review') enterReview(-1);
  else if (choice === 'analyze') analyzeGame();
}

// ---------- history ----------

function recordGame() {
  const g = app.game;
  if (!g.records.length || app.mode === 'puzzle') return;
  const key = gameKey();
  app.history = addToHistory(app.history, {
    key, date: Date.now(), mode: app.mode, humanSide: app.humanSide, levelId: app.levelId, timeId: app.timeId,
    startFen: g.startFen, moves: g.records.map(r => r.iccs), result: g.result, opening: app.opening,
    ...(currentAnalysis() ? { analysis: currentAnalysis() } : {})
  });
  saveHistory();
}

// "最近 5 盘对中级 4 胜 1 负，可以试试高级。" for a levelAdvice() result.
function adviceText(a) {
  const name = id => LEVELS.find(l => l.id === id)?.name || '';
  const tally = [a.win && `${a.win} 胜`, a.draw && `${a.draw} 和`, a.loss && `${a.loss} 负`].filter(Boolean).join(' ');
  return a.dir === 'up'
    ? `最近 ${a.games} 盘对${name(app.levelId)} ${tally}，可以试试${name(a.to)}。`
    : `最近 ${a.games} 盘对${name(app.levelId)} ${tally}，换${name(a.to)}练练也许更合适。`;
}

// Per-level results against the computer, for the top of the history list.
function historyStats() {
  const rec = levelRecord(app.history);
  const rows = LEVELS.filter(l => rec[l.id]).map(l => {
    const r = rec[l.id];
    return `<tr><th>${esc(l.name)}</th><td>${r.games} 盘</td><td class="win">胜 ${r.win}</td><td>和 ${r.draw}</td><td class="lose">负 ${r.loss}</td></tr>`;
  });
  return rows.length ? `<table class="stats" aria-label="对电脑的战绩">${rows.join('')}</table>` : '';
}

function historyOutcome(e) {
  if (!e.result) return { text: '未完', cls: '' };
  if (e.mode !== 'ai' || e.result.winner === null) return { text: e.result.text, cls: '' };
  return e.result.winner === e.humanSide ? { text: `胜 · ${e.result.text}`, cls: 'win' } : { text: `负 · ${e.result.text}`, cls: 'lose' };
}

function historyRows() {
  if (!app.history.length) return '<p class="note">还没有下完的对局。下完的棋会自动存在这里（最近 50 盘）。</p>';
  const pad = n => String(n).padStart(2, '0');
  return `${historyStats()}<ul>${app.history.map(e => {
    const d = new Date(e.date);
    const lvl = LEVELS.find(l => l.id === e.levelId);
    const who = e.mode === 'ai' ? `执${e.humanSide === RED ? '红' : '黑'} 对 电脑 · ${lvl ? lvl.name : ''}` : '双人对弈';
    const o = historyOutcome(e);
    const sub = [who, `${e.moves.length} 手`, e.opening, e.analysis ? '已分析' : ''].filter(Boolean).join(' · ');
    return `<li><button class="history-item" data-open="${esc(e.key)}"><span class="h-top"><span class="h-result ${o.cls}">${esc(o.text)}</span>
      <span class="h-date">${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}</span></span>
      <span class="h-sub">${esc(sub)}</span></button><button class="history-del" data-del="${esc(e.key)}" aria-label="删除这盘">✕</button></li>`;
  }).join('')}</ul>`;
}

async function historyDialog() {
  const body = document.createElement('div');
  body.className = 'history';
  body.innerHTML = historyRows();
  const picked = await dialog({
    title: '历史对局', className: 'wide', body,
    buttons: [{ label: '清空', value: 'clear' }, { label: '关闭', value: null, primary: true }],
    onOpen: (el, finish) => el.addEventListener('click', e => {
      const del = e.target.closest('[data-del]');
      if (del) {
        app.history = removeFromHistory(app.history, del.dataset.del);
        saveHistory();
        el.innerHTML = historyRows();
        return;
      }
      const b = e.target.closest('[data-open]');
      if (b) finish({ open: b.dataset.open });
    })
  });
  if (picked === 'clear') {
    if (!app.history.length) return;
    const ok = await dialog({
      title: '清空历史对局', body: `<p>删除全部 ${app.history.length} 盘对局记录？</p>`,
      buttons: [{ label: '取消', value: false }, { label: '清空', value: true, primary: true }]
    });
    if (ok) { app.history = []; saveHistory(); toast('历史对局已清空'); }
  } else if (picked?.open) openHistory(picked.open);
}

function openHistory(key) {
  const e = app.history.find(x => x.key === key);
  if (!e) return;
  const game = Game.fromJSON({ startFen: e.startFen, moves: e.moves, result: e.result });
  if (game.records.length !== e.moves.length) { toast('这盘棋的记录读不完整'); return; }
  stopEngine();
  app.demo = false;
  Object.assign(app, {
    game, mode: e.mode === 'ai' ? 'ai' : 'pvp', humanSide: e.humanSide ?? RED, levelId: e.levelId || app.levelId,
    puzzleId: null, clock: null, selected: null, hint: 0, info: null, manualFlip: false,
    analysis: e.analysis && e.analysis.key === key ? e.analysis : app.analysis
  });
  recomputeOpening();
  board.setPosition(game.pos, { animate: false });
  save();
  enterReview(-1);
  toast(game.result ? '从第一步开始复盘，用 ◀ ▶ 翻看' : '这盘棋没有下完，点“回到对局”可以接着下', 3000);
}

// ---------- review ----------

function enterReview(index) {
  if (app.demo) return;
  if (!app.analyzing) stopEngine(); // browsing the moves doesn't interrupt an analysis
  app.reviewIndex = Math.max(-1, Math.min(index, app.game.records.length - 1));
  app.selected = null;
  app.hint = 0;
  render();
}

function exitReview() {
  app.reviewIndex = null;
  board.setPosition(app.game.pos, { animate: false });
  render();
  maybeEngine();
}

function reviewStep(delta) {
  if (isLive()) enterReview(app.game.records.length - 1 + Math.min(0, delta));
  else {
    const prev = app.reviewIndex;
    app.selected = null;
    app.reviewIndex = Math.max(-1, Math.min(app.game.records.length - 1, app.reviewIndex + delta));
    const rec = app.game.records[app.reviewIndex];
    render(delta === 1 && rec && app.reviewIndex === prev + 1 ? rec.mv : 0);
  }
}

// ---------- whole-game analysis ----------

const gameKey = () => historyKey(app.game.startFen, app.game.records.map(r => r.iccs));

// The stored analysis, if it was made for exactly the moves on the board now.
function currentAnalysis() {
  return app.analysis && app.analysis.key === gameKey() ? app.analysis : null;
}

async function analyzeGame() {
  const g = app.game;
  if (app.demo) return;
  if (!g.records.length) { toast('还没有着法可以分析'); return; }
  if (currentAnalysis()) { $('report').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); toast('这盘棋已经分析过了'); return; }
  stopEngine();
  const token = app.busyToken;
  const key = gameKey();
  app.analyzing = { done: 0, total: g.records.length + 1 };
  resumeClock(); // pauses it: analysing mid-game shouldn't cost anyone time
  render();
  $('report').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  try {
    const res = await engine.analyze({
      startFen: g.startFen, moves: g.records.map(r => r.iccs), timeMs: ANALYSIS_MS,
      onProgress: p => { if (token === app.busyToken) { app.analyzing = p; renderReport(); } }
    });
    if (token !== app.busyToken) return;
    app.analyzing = null;
    resumeClock();
    app.analysis = { key, ...res };
    app.history = updateHistory(app.history, key, { analysis: app.analysis });
    saveHistory();
    save();
    const s = res.summary;
    const bad = s.reduce((n, x) => n + x.mistake + x.blunder, 0);
    toast(bad ? `分析完成：共有 ${bad} 处失误或漏着，已在棋谱里标出` : '分析完成：双方都没有明显失误');
    render();
    if (isLive() && g.result) enterReview(-1);
    else maybeEngine();
  } catch (e) {
    if (token !== app.busyToken) return;
    app.analyzing = null;
    resumeClock();
    if (!e.cancelled) toast(`分析出错：${e.message}`);
    render();
  }
}

function cancelAnalysis() {
  stopEngine();
  resumeClock();
  render();
  maybeEngine();
}

// Red-POV score → y in [0, 100] (0 = red winning outright).
const graphY = v => 50 - 48 * Math.tanh(v / 350);

// The red share fills the graph from the bottom up: half-way is equal, higher is red ahead.
function graphSvg(a, cur) {
  const n = a.evals.length - 1;
  const gx = i => (2 + (i / Math.max(n, 1)) * 96).toFixed(2);
  const pts = a.evals.map((v, i) => `${gx(i)},${graphY(v).toFixed(2)}`);
  const area = `M0,100 L0,${graphY(a.evals[0]).toFixed(2)} L${pts.join(' L')} L100,${graphY(a.evals[n]).toFixed(2)} L100,100 Z`;
  const dots = a.moves.map((m, i) => (m.grade === 'mistake' || m.grade === 'blunder')
    // zero-length round-capped strokes stay round although the SVG is stretched
    ? `<path class="dot dot-${m.grade}" d="M${gx(i + 1)},${graphY(a.evals[i + 1]).toFixed(2)}h0"/>` : '').join('');
  const x = gx(cur + 1);
  return `<svg class="graph" id="graph" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="形势曲线：红色越高红方越好，中线为均势">
    <path class="red-area" d="${area}"/><line class="mid" x1="0" y1="50" x2="100" y2="50"/>
    <line class="cur" x1="${x}" y1="0" x2="${x}" y2="100"/>${dots}</svg>`;
}

function sideLabel(side) {
  if (app.mode === 'ai') return side === app.humanSide ? `你（${SIDE_NAME[side]}）` : `电脑（${SIDE_NAME[side]}）`;
  return SIDE_NAME[side];
}

// Text for the move just played at record index i (in review) or the last move (live).
function verdictHtml(a, i) {
  const g = app.game;
  if (i < 0) return '<p class="verdict note">点曲线或棋谱里的着法，查看每一步的评价。</p>';
  const m = a.moves[i];
  const rec = g.records[i];
  const head = `第 ${i + 1} 手 ${SIDE_NAME[rec.mover]} <b class="better">${esc(rec.notation)}</b>`;
  if (!m.grade) return `<p class="verdict">${head}：<span class="tag">${m.loss < 20 ? '好棋' : '可以'}</span></p>`;
  let better = '';
  if (m.best) {
    const p = new Position(rec.fenBefore);
    const mv = fromIccs(m.best);
    if (p.isPseudoLegalFast(mv)) better = `，更好的是 <b class="better">${esc(toChinese(p, mv))}</b>`;
  }
  return `<p class="verdict">${head}：<span class="tag ${m.grade}">${GRADE[m.grade].name}</span>（少了 ${(Math.min(m.loss, 2000) / 100).toFixed(1)}）${better}</p>`;
}

function renderReport() {
  const el = $('report');
  const a = currentAnalysis();
  el.hidden = !a && !app.analyzing;
  if (el.hidden) return;
  const body = $('report-body');
  if (app.analyzing) {
    const { done, total } = app.analyzing;
    $('report-sub').textContent = `分析中 ${done}/${total}`;
    body.innerHTML = `<div class="progress"><span style="width:${Math.round((done / total) * 100)}%"></span></div>
      <div class="report-row"><span class="note">引擎逐个局面计算，每步约 ${ANALYSIS_MS / 1000} 秒。</span><button class="btn small" data-cmd="analysis-cancel">取消</button></div>`;
    return;
  }
  const cur = isLive() ? app.game.records.length - 1 : app.reviewIndex;
  $('report-sub').textContent = `深度约 ${Math.round(a.depths.filter(Boolean).reduce((x, y) => x + y, 0) / Math.max(1, a.depths.filter(Boolean).length))} 层`;
  const rows = a.summary.filter(s => s.moves).map(s => `<b>${esc(sideLabel(s.side))}</b><span><span class="acc">准确度 ${s.accuracy}</span> ·
    <span class="g-blunder">漏着 ${s.blunder}</span> · <span class="g-mistake">失误 ${s.mistake}</span> · <span class="g-inaccuracy">欠佳 ${s.inaccuracy}</span></span>`).join('');
  const n = practicePlies().length;
  const practise = n && trialPly() === null ? `<div class="report-row"><span class="note">有 ${n} 处失误可以重新走一遍。</span><button class="btn small" data-cmd="practice">练习失误</button></div>` : '';
  body.innerHTML = `<div class="sum">${rows}</div>${graphSvg(a, cur)}${verdictHtml(a, cur)}${trialHtml()}${practise}`;
}

// ---------- menu ----------

function moreMenu(anchor) {
  if (app.lesson) {
    menu([{ label: '结束入门练习', action: exitLesson }, '-', { label: '规则与帮助', action: help }], anchor);
    return;
  }
  if (app.edit) {
    menu([
      { label: '复制这个局面（FEN）', action: () => copyText(checkSetup(app.edit.squares, app.edit.side).fen, '已复制局面') },
      { label: '取消摆棋', action: cancelEdit }
    ], anchor);
    return;
  }
  menu([
    { label: '历史对局', action: historyDialog },
    '-',
    { label: '复制棋谱', action: copyRecord },
    { label: matchMedia('(pointer: coarse)').matches && navigator.share ? '分享链接' : '复制分享链接', action: copyShareLink },
    { label: '复制局面（FEN）', action: () => copyText(app.game.pos.toFen(), '已复制局面') },
    { label: '保存局面图片', action: savePicture },
    { label: '摆棋…', action: startEdit },
    { label: '导入棋谱…', action: importRecord },
    { label: '从局面开始…', action: importFen },
    { label: '全盘分析', action: analyzeGame },
    '-',
    { label: '声音', checked: sound.enabled, action: () => { sound.enabled = !sound.enabled; save(); toast(sound.enabled ? '声音已打开' : '声音已关闭'); } },
    { label: '棋盘路数', checked: app.showFiles, action: () => { app.showFiles = !app.showFiles; save(); render(); } },
    { label: '引擎分析', checked: app.showAnalysis, action: () => { app.showAnalysis = !app.showAnalysis; save(); render(); } },
    '-',
    { label: '规则与帮助', action: help }
  ], anchor);
}

async function copyText(text, msg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(msg);
  } catch {
    dialog({ title: '复制', body: `<textarea class="copybox" readonly>${esc(text)}</textarea>`, buttons: [{ label: '好', value: null, primary: true }], onOpen: el => el.querySelector('textarea').select() });
  }
}

function copyRecord() {
  const g = app.game;
  const head = g.startFen === new Position().toFen() ? '' : `[FEN "${g.startFen}"]\n`;
  const tail = g.result ? `\n${g.result.text}` : '';
  copyText(`${head}${g.movetext()}${tail}`, '已复制棋谱');
}

// The position on the board as a PNG: the share sheet on phones, a download elsewhere.
async function savePicture() {
  const { pos, last } = viewPosition();
  const g = app.game;
  const n = isLive() ? g.records.length : app.reviewIndex + 1;
  const parts = [n ? `第 ${n} 手后` : '开局'];
  if (isLive() && g.result) parts.push(g.result.text);
  else parts.push(`轮到${SIDE_NAME[pos.side]}`);
  if (app.opening && n) parts.push(app.opening);
  const canvas = drawPosition(pos, { flipped: board.flipped, last, caption: parts.join(' · ') });
  const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
  if (!blob) { toast('生成图片失败'); return; }
  const d = new Date();
  const pad = x => String(x).padStart(2, '0');
  const name = `xiangqi-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.png`;
  const file = new File([blob], name, { type: 'image/png' });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: '象棋局面' });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return; // closed the share sheet
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  toast('已保存局面图片');
}

async function copyShareLink() {
  const url = `${location.origin}${location.pathname}${shareHash(app.game)}`;
  // Phones: the share sheet sends it straight to a chat; elsewhere copy it.
  if (matchMedia('(pointer: coarse)').matches && navigator.share) {
    try {
      await navigator.share({ title: '象棋对局', text: app.opening || '象棋对局', url });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }
  copyText(url, app.game.records.length ? '已复制链接，对方打开就能复盘这盘棋' : '已复制链接');
}

// Opening a link made by 复制分享链接: load the game and replay it from the first move.
async function openShared() {
  const parsed = parseShareHash(location.hash);
  if (!parsed) return;
  history.replaceState(null, '', location.pathname + location.search);
  const { game, error } = parsed;
  if (error && !game.records.length) { toast(error, 4000); return; }
  const note = error ? `${error}，只打开了前 ${game.records.length} 手` : '';
  const cur = app.game;
  if (cur.records.length && !cur.result && app.mode !== 'puzzle') {
    const ok = await dialog({
      title: '打开分享的棋局',
      body: `<p>链接里有一盘 ${game.records.length} 手的棋。打开它会替换你现在没下完的这盘。</p>`,
      buttons: [{ label: '不打开', value: false }, { label: '打开', value: true, primary: true }]
    });
    if (!ok) return;
  }
  if (app.edit) cancelEdit();
  if (app.lesson) exitLesson();
  stopEngine();
  app.demo = false;
  Object.assign(app, { mode: 'pvp', puzzleId: null, reviewIndex: null, selected: null, hint: 0, info: null, manualFlip: false, clock: null });
  app.game = game;
  recomputeOpening();
  board.setPosition(game.pos, { animate: false });
  save();
  if (game.records.length) {
    enterReview(-1);
    toast(note || '分享的棋局：从第一步开始复盘，用 ◀ ▶ 翻看', note ? 4000 : 3000);
  } else {
    render();
    toast('已打开分享的局面，双人对弈');
  }
}

async function importFen() {
  const res = await dialog({
    title: '从局面开始',
    body: `<p class="note">粘贴 FEN，例如 <code>${START_FEN}</code></p><textarea class="copybox" id="fen-in" spellcheck="false"></textarea>`,
    buttons: [{ label: '取消', value: null }, { label: '开始', primary: true, value: b => b.querySelector('textarea').value.trim() }]
  });
  if (!res) return;
  try {
    new Position(res);
  } catch (e) {
    toast(`局面有误：${e.message}`, 4000);
    return;
  }
  startGame({ mode: app.mode === 'puzzle' ? 'ai' : app.mode, fen: res });
}

async function importRecord() {
  const text = await dialog({
    title: '导入棋谱',
    body: `<p class="note">粘贴棋谱，例如 <code>1. 炮二平五 马8进7 2. 马二进三 车9平8</code>。支持中文记谱和 h2e2 这种坐标；从局面开始的棋谱在最前面写 <code>[FEN "…"]</code>（“复制棋谱”就是这个格式）。</p><textarea class="copybox" id="record-in" spellcheck="false" autocapitalize="off"></textarea>`,
    buttons: [{ label: '取消', value: null }, { label: '导入', primary: true, value: b => b.querySelector('textarea').value }],
    onOpen: el => setTimeout(() => el.querySelector('textarea').focus(), 0)
  });
  if (!text || !text.trim()) return;
  const { game, error } = parseMovetext(text);
  if (error) {
    if (!game.records.length) { toast(error, 4000); return; }
    const ok = await dialog({
      title: '棋谱没有读完',
      body: `<p>${esc(error)}。</p><p>要导入能读到的前 ${game.records.length} 手吗？</p>`,
      buttons: [{ label: '取消', value: false }, { label: '导入', value: true, primary: true }]
    });
    if (!ok) return;
  }
  stopEngine();
  app.demo = false;
  Object.assign(app, { mode: 'pvp', puzzleId: null, reviewIndex: null, selected: null, hint: 0, info: null, manualFlip: false });
  app.game = game;
  app.clock = null;
  recomputeOpening();
  board.setPosition(game.pos, { animate: false });
  save();
  render();
  toast(`已导入 ${game.records.length} 手，可以复盘，或在菜单里点“全盘分析”`, 3500);
}

function help() {
  dialog({
    title: '规则与帮助',
    className: 'wide',
    body: `<div class="help">
      <p><b>走法</b>：点一下自己的棋子，再点要去的位置；电脑上也可以直接拖动。可以走的位置会显示圆点。</p>
      <p><b>胜负</b>：将死对方，或者对方无子可动（困毙）都算赢。60 回合没有吃子判和。</p>
      <p><b>重复局面</b>：同一局面出现第三次时按最近一轮来判：一直将军的一方“长将”判负；不将军、但每步都在追捉同一个子（或一将一捉）的一方“长捉”判负；长将比长捉更重；双方犯同样的规则或都没犯就判和。</p>
      <p><b>什么算“捉”</b>：走完这步后，新出现了吃掉对方某个子的威胁，而且吃了能得子——那个子没有保护，或者价值比捉它的子高（比如马捉有保护的车）。以下不算：将帅和兵卒去捉；捉对方的将帅或没过河的兵卒；同等子力互相对着、对方也能吃回来（兑子）；原本就存在的威胁。</p>
      <p><b>记谱</b>：红方用中文数字从右往左数路（一到九），黑方用阿拉伯数字。“进”是向对方走，“退”是往回走，“平”是横走。马、相、仕后面的数字是到达的路，车、炮、兵、帅是走的步数。同一路上有两个相同的棋子时用“前”“后”区分。</p>
      <p><b>输入着法</b>：在右边的输入框里输入“炮二平五”“马8进7”或坐标“h2e2”也能走棋。</p>
      <p><b>键盘</b>：按 Tab 键选中棋盘后，用方向键移动光标，回车或空格选子、走子，读屏软件会读出光标所在的位置和棋子；← → 翻看棋谱，Esc 取消选择或回到对局，Ctrl+Z 悔棋。</p>
      <p><b>刚学下棋</b>：点“残局”，上面七课“棋子怎么走”一课讲一种棋子。下完一盘可以点“分析”，再点“练习失误”把走错的地方重新走一遍。</p>
      <p><b>菜单（⋯）</b>：历史对局和战绩、复制棋谱或分享链接、摆棋、导入棋谱、全盘分析、声音开关。</p>
      <p><b>引擎</b>：迭代加深的 alpha-beta 搜索，带置换表、空着裁剪、静态搜索和开局库，在后台线程计算，不会卡住界面。</p>
    </div>`
  });
}

// ---------- rendering ----------

function viewPosition() {
  const g = app.game;
  if (isLive()) return { pos: g.pos, last: g.records[g.records.length - 1]?.mv || 0 };
  const t = app.trial;
  if (t && t.ply === app.reviewIndex + 1 && trialPly() === t.ply) {
    const pos = trialBase(t.ply);
    pos.makeMove(t.mv);
    return { pos, last: t.mv };
  }
  const rec = g.records[app.reviewIndex];
  return { pos: new Position(rec ? rec.fenAfter : g.startFen), last: rec ? rec.mv : 0 };
}

function renderMarks() {
  const { pos, last } = viewPosition();
  const check = pos.inCheck() ? pos.kingSq[pos.side] : null;
  board.setMarks({
    selected: isLive() || trying() !== null ? app.selected : null,
    targets: (isLive() || trying() !== null) && app.selected !== null ? targetsFrom(app.selected) : [],
    lastMove: last, hint: isLive() ? app.hint : 0, check
  });
}

function capturedBy(side) {
  return app.game.records.filter((r, i) => r.captured && r.mover === side && (isLive() || i <= app.reviewIndex)).map(r => r.captured);
}

function playerLabel(side) {
  if (app.mode === 'pvp') return SIDE_NAME[side];
  if (app.mode === 'puzzle') return side === RED ? '你（红方）' : '黑方（电脑防守）';
  return side === app.humanSide ? `你（${SIDE_NAME[side]}）` : `电脑 · ${level().name}（${SIDE_NAME[side]}）`;
}

function renderPlayers() {
  const flipped = (app.mode !== 'pvp' && app.humanSide === BLACK) !== app.manualFlip;
  board.setFlipped(flipped);
  const g = app.game;
  const toMove = isLive() ? g.side : (app.reviewIndex >= 0 ? g.records[app.reviewIndex].mover ^ 1 : new Position(g.startFen).side);
  for (const [el, side] of [[$('player-top'), flipped ? RED : BLACK], [$('player-bottom'), flipped ? BLACK : RED]]) {
    const caps = capturedBy(side).sort((a, b) => (a & 7) - (b & 7));
    let status = '';
    if (isLive() && !g.result && toMove === side) {
      if (app.thinking && (side === engineSide() || app.demo)) {
        const d = app.info?.depth ? ` · 深度 ${app.info.depth}` : '';
        status = `<span class="status thinking">思考中${d}</span>`;
      } else status = `<span class="status turn">${app.mode === 'pvp' || side !== app.humanSide ? '走棋' : '轮到你'}</span>`;
    }
    if (g.result && isLive() && g.result.winner === side) status = '<span class="status win">胜</span>';
    el.innerHTML = `<span class="dot ${side === RED ? 'red' : 'black'}"></span><span class="name">${esc(playerLabel(side))}</span>${status}
      <span class="caps">${caps.map(pc => `<span class="cap ${sideOf(pc) === RED ? 'red' : 'black'}">${pieceName(pc)}</span>`).join('')}</span>
      <span class="clock" data-side="${side}" role="timer" aria-label="${SIDE_NAME[side]}剩余时间" hidden></span>`;
  }
  renderClocks();
}

function renderMoves() {
  const g = app.game;
  const list = $('moves');
  const cur = isLive() ? g.records.length - 1 : app.reviewIndex;
  let html = '';
  let num = 1;
  const firstBlack = g.records[0]?.mover === BLACK;
  for (let i = 0; i < g.records.length;) {
    let row = `<li><span class="n">${num}.</span>`;
    if (i === 0 && firstBlack) row += '<span class="mv empty">……</span>';
    else { row += moveBtn(i, cur); i++; }
    if (i < g.records.length && g.records[i].mover === BLACK) { row += moveBtn(i, cur); i++; }
    html += `${row}</li>`;
    num++;
  }
  if (!g.records.length) html = '<li class="empty-note">还没有着法</li>';
  if (g.result) html += `<li class="result">${esc(g.result.text)}</li>`;
  list.innerHTML = html;
  // Keep the current move visible inside the list without scrolling the page.
  const curEl = list.querySelector('.mv.current');
  if (curEl) {
    const top = curEl.offsetTop - list.offsetTop;
    if (top < list.scrollTop || top + curEl.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top - list.clientHeight / 2;
  }
  $('opening').textContent = app.opening;
}

function moveBtn(i, cur) {
  const r = app.game.records[i];
  const grade = currentAnalysis()?.moves[i]?.grade;
  const label = grade ? `${r.notation}，${GRADE[grade].name}` : r.notation;
  return `<button class="mv${i === cur ? ' current' : ''}${r.check ? ' check' : ''}" data-ply="${i}"${grade ? ` data-grade="${grade}" aria-label="${esc(label)}"` : ''}>${esc(r.notation)}</button>`;
}

function scoreText(info) {
  if (!info || info.depth === undefined) return '';
  const red = info.side === RED ? info.score : -info.score;
  if (Math.abs(red) > WIN) {
    const plies = MATE - Math.abs(red);
    return `${red > 0 ? '红' : '黑'}方 ${Math.ceil(plies / 2)} 步杀`;
  }
  const v = (red / 100).toFixed(1);
  return red === 0 ? '均势 0.0' : `${red > 0 ? '红优' : '黑优'} ${red > 0 ? '+' : ''}${v}`;
}

function pvText(info) {
  if (!info?.pv?.length) return '';
  const g = app.game;
  // The line starts from the position the search was given, which may be a move or two back.
  if (info.ply === undefined || info.ply > g.records.length) return '';
  const p = new Position(g.startFen);
  for (const r of g.records.slice(0, info.ply)) p.makeMove(r.mv);
  const out = [];
  for (const m of info.pv) {
    const mv = fromIccs(m);
    if (!p.isPseudoLegalFast(mv)) break;
    const t = toChinese(p, mv);
    if (!p.makeMove(mv)) break;
    out.push(t);
  }
  return out.join(' ');
}

function renderAnalysis() {
  const box = $('analysis');
  $('show-analysis').checked = app.showAnalysis;
  box.classList.toggle('off', !app.showAnalysis);
  const body = $('analysis-body');
  if (!app.showAnalysis) { body.innerHTML = ''; return; }
  const i = app.info;
  if (!i) { body.innerHTML = '<p class="note">电脑思考或点“提示”时，这里显示它的计算。</p>'; return; }
  if (i.book) { body.innerHTML = `<p>开局库：<b>${esc(i.book)}</b></p>`; return; }
  const nps = i.timeMs ? Math.round(i.nodes / (i.timeMs / 1000)) : 0;
  body.innerHTML = `<div class="stats"><span>${esc(scoreText(i))}</span><span>深度 ${i.depth}</span><span>${(i.nodes / 1000).toFixed(0)}k 节点</span>${nps ? `<span>${Math.round(nps / 1000)}k/秒</span>` : ''}</div>
    <p class="pv">${esc(pvText(i))}</p>`;
}

// Persistent status goes in the title; the over-the-board pill only flashes for checks.
let flashTimer = 0;
let flashedPly = -1;
function renderBanner() {
  const g = app.game;
  const title = document.querySelector('.title');
  if (app.mode === 'puzzle' && puzzle()) {
    const pz = puzzle();
    const used = g.records.filter(r => r.mover === RED).length;
    title.textContent = app.demo ? `答案演示 · ${pz.name}` : g.result ? `${pz.name} · ${g.result.winner === RED ? '成功' : '未完成'}` : `${pz.name} · 第 ${Math.min(used + 1, pz.moves)}/${pz.moves} 步`;
  } else {
    title.textContent = g.result && isLive() ? g.result.text : '中国象棋';
  }
  const el = $('banner');
  const last = g.records[g.records.length - 1];
  if (isLive() && last?.check && !g.result && flashedPly !== g.records.length) {
    flashedPly = g.records.length;
    el.textContent = '将军！';
    el.hidden = false;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { el.hidden = true; }, 1200);
  } else if (!last?.check || !isLive()) {
    el.hidden = true;
  }
}

function render(animateMv = 0) {
  if (app.lesson) { renderLesson(); return; }
  $('lesson').hidden = true;
  $('player-top').hidden = $('player-bottom').hidden = false;
  document.documentElement.classList.toggle('no-files', !app.showFiles);
  if (app.edit) { renderEditor(); return; }
  $('editor').hidden = true;
  if (app.trial && (isLive() || app.trial.ply !== app.reviewIndex + 1)) app.trial = null;
  const { pos } = viewPosition();
  board.setPosition(pos, { mv: animateMv, animate: !!animateMv });
  renderPlayers();
  renderMarks();
  renderMoves();
  renderAnalysis();
  renderReport();
  renderBanner();
  const live = isLive();
  $('controls').hidden = !live;
  $('review').hidden = live;
  if (!live) $('review-label').textContent = app.reviewIndex < 0 ? '开局' : `第 ${app.reviewIndex + 1} / ${app.game.records.length} 手`;
  const ctl = $('controls');
  ctl.querySelector('[data-cmd=move-now]').hidden = !(app.thinking && app.mode !== 'pvp' && app.game.side === engineSide());
  ctl.querySelector('[data-cmd=hint]').hidden = app.thinking && app.game.side === engineSide();
  ctl.querySelector('[data-cmd=resign]').hidden = app.mode === 'puzzle';
  ctl.querySelector('[data-cmd=draw]').hidden = app.mode === 'puzzle' || (app.thinking && app.game.side === engineSide());
  ctl.querySelector('[data-cmd=undo]').disabled = !app.game.records.length || app.demo;
  $('move-input').hidden = !live;
}

function recomputeOpening() {
  app.opening = '';
  const p = new Position(app.game.startFen);
  for (const r of app.game.records) {
    const b = bookMoves(p).find(e => e.mv === r.mv);
    if (b) app.opening = b.name;
    p.makeMove(r.mv);
  }
}

// ---------- wiring ----------

const COMMANDS = {
  new: () => newGameDialog(),
  puzzles: () => puzzlesDialog(),
  menu: el => moreMenu(el),
  undo, hint, flip, resign,
  draw: () => offerDraw(),
  'move-now': moveNow,
  'review-first': () => { if (isLive()) enterReview(-1); else { app.reviewIndex = -1; render(); } },
  'review-prev': () => reviewStep(-1),
  'review-next': () => reviewStep(1),
  'review-last': () => { if (!isLive()) { app.reviewIndex = app.game.records.length - 1; render(); } },
  'review-exit': () => exitReview(),
  'analysis-cancel': () => cancelAnalysis(),
  practice: () => practiceNext(),
  'trial-next': () => practiceNext(),
  'trial-answer': () => trialAnswer(),
  'trial-retry': () => trialRetry(),
  'edit-side': el => editCommand('edit-side', el),
  'edit-tool': el => editCommand('edit-tool', el),
  'edit-start': () => editCommand('edit-start'),
  'edit-clear': () => editCommand('edit-clear'),
  'edit-cancel': () => editCommand('edit-cancel'),
  'edit-done': () => editCommand('edit-done'),
  'lesson-exit': () => exitLesson(),
  'lesson-reset': () => startLesson(app.lesson.id),
  'lesson-next': () => { const i = LESSONS.indexOf(lessonDef()); if (LESSONS[i + 1]) startLesson(LESSONS[i + 1].id); }
};

document.addEventListener('click', e => {
  const b = e.target.closest('[data-cmd]');
  if (b && !b.disabled) {
    // While setting up a position only the editor's own buttons and the menus apply.
    if (app.edit && !b.dataset.cmd.startsWith('edit-') && !['menu', 'new', 'puzzles'].includes(b.dataset.cmd)) return;
    if (app.lesson && !b.dataset.cmd.startsWith('lesson-') && !['menu', 'new', 'puzzles'].includes(b.dataset.cmd)) return;
    COMMANDS[b.dataset.cmd]?.(b);
  }
  const mv = e.target.closest('[data-ply]');
  if (mv && !app.edit && !app.lesson) enterReview(Number(mv.dataset.ply));
});

// Clicking the graph jumps to that point of the game.
$('report').addEventListener('click', e => {
  const svg = e.target.closest('#graph');
  const a = currentAnalysis();
  if (!svg || !a) return;
  const r = svg.getBoundingClientRect();
  const n = a.evals.length - 1;
  const ply = Math.round(((((e.clientX - r.left) / r.width) * 100 - 2) / 96) * n);
  enterReview(Math.max(-1, Math.min(n - 1, ply - 1)));
});

$('show-analysis').addEventListener('change', e => { app.showAnalysis = e.target.checked; save(); render(); });

$('move-input').addEventListener('submit', e => {
  e.preventDefault();
  const input = $('move-text');
  const text = input.value.trim();
  if (!text) return;
  if (!humanToMove() || app.thinking) { toast('现在不能走棋'); return; }
  const g = app.game;
  const mv = /^[a-i]\d-?[a-i]\d$/i.test(text) ? fromIccs(text) : fromChinese(g.pos, text);
  if (mv === null || !g.legalMoves().includes(mv)) { toast(`“${text}”不是合法着法`); return; }
  input.value = '';
  playMove(mv);
  afterMove();
});

document.addEventListener('keydown', e => {
  if (e.target.closest('input, textarea') || document.querySelector('.modal-back')) return;
  if (app.edit) { if (e.key === 'Escape') cancelEdit(); return; }
  if (app.lesson) { if (e.key === 'Escape') exitLesson(); return; }
  if (e.key === 'ArrowLeft') { e.preventDefault(); reviewStep(-1); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); if (!isLive()) reviewStep(1); }
  else if (e.key === 'Escape') { if (!isLive()) exitReview(); else select(null); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
});

// ---------- boot ----------

load();
loadHistory();
recomputeOpening();
resumeClock();
board.setPosition(app.game.pos, { animate: false });
render();
maybeEngine();
openShared();
window.addEventListener('hashchange', openShared);

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

window.__xq = { app, board, engine, startGame, startPuzzle, PUZZLES, analyzeGame, historyDialog, startEdit, shareHash, startLesson };

export { typeOf, sideTag };
