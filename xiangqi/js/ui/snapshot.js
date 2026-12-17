// A picture of a position, for sharing: the board, the pieces, the last move, the file
// numbers and a caption underneath. Always drawn in the light colours, whatever the
// page theme, so it reads the same wherever it is sent.

import { sq, fileOf, rankOf, sideOf, src, dst, RED } from '../engine/board.js';
import { pieceName } from '../engine/notation.js';

const C = {
  bg: '#f3ead8', wood1: '#e9c98d', wood2: '#d9b170', ink: '#5a3a1a', muted: '#7a6a58',
  piece: '#f7e8c4', pieceEdge: '#b8925a', red: '#b3261e', black: '#1f1d1a', last: '#1a73e8'
};
const KAI = '"Kaiti SC", "STKaiti", "KaiTi", "BiauKai", "Noto Serif CJK SC", "Songti SC", serif';
const RED_FILES = '九八七六五四三二一';

// Draws `pos` and returns the canvas. `cell` is the grid spacing in pixels.
export function drawPosition(pos, { flipped = false, last = 0, caption = '', cell = 72 } = {}) {
  const m = cell * 0.75;                     // margin around the grid
  const labels = cell * 0.45;                // rows for the file numbers
  const capH = caption ? cell * 0.8 : 0;
  const w = Math.round(8 * cell + 2 * m);
  const boardH = 9 * cell + 2 * m;
  const h = Math.round(boardH + 2 * labels + capH);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  g.fillStyle = C.bg;
  g.fillRect(0, 0, w, h);

  const top = labels;
  const grad = g.createLinearGradient(0, top, w, top + boardH);
  grad.addColorStop(0, C.wood1);
  grad.addColorStop(1, C.wood2);
  g.fillStyle = grad;
  roundRect(g, 0, top, w, boardH, cell * 0.16);
  g.fill();

  const disp = s => (flipped ? { x: 8 - fileOf(s), y: 9 - rankOf(s) } : { x: fileOf(s), y: rankOf(s) });
  const px = x => m + x * cell, py = y => top + m + y * cell;

  // Grid.
  g.strokeStyle = C.ink;
  g.lineWidth = Math.max(1, cell / 40);
  const line = (x1, y1, x2, y2) => { g.beginPath(); g.moveTo(px(x1), py(y1)); g.lineTo(px(x2), py(y2)); g.stroke(); };
  for (let y = 0; y < 10; y++) line(0, y, 8, y);
  for (let x = 0; x < 9; x++) {
    if (x === 0 || x === 8) line(x, 0, x, 9);
    else { line(x, 0, x, 4); line(x, 5, x, 9); }
  }
  for (const [y0, y1] of [[0, 2], [7, 9]]) { line(3, y0, 5, y1); line(5, y0, 3, y1); }
  g.lineWidth = cell / 18;
  g.strokeRect(px(0) - cell / 6, py(0) - cell / 6, 8 * cell + cell / 3, 9 * cell + cell / 3);
  g.fillStyle = C.ink;
  g.globalAlpha = 0.75;
  g.font = `${cell * 0.5}px ${KAI}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('楚 河', px(2), py(4.5));
  g.fillText('漢 界', px(6), py(4.5));
  g.globalAlpha = 1;

  // File numbers: red's on red's side.
  g.font = `${cell * 0.3}px ${KAI}`;
  g.fillStyle = C.muted;
  for (let x = 0; x < 9; x++) {
    const dx = flipped ? 8 - x : x;
    g.fillText(String(x + 1), px(dx), flipped ? h - capH - labels / 2 : labels / 2);
    g.fillText(RED_FILES[x], px(dx), flipped ? labels / 2 : h - capH - labels / 2);
  }

  // Last move: corner brackets on both points.
  if (last) {
    g.strokeStyle = C.last;
    g.lineWidth = cell / 20;
    const a = cell * 0.44, l = cell * 0.14;
    for (const s of [src(last), dst(last)]) {
      const { x, y } = disp(s);
      const cx = px(x), cy = py(y);
      for (const ex of [-1, 1]) for (const ey of [-1, 1]) {
        g.beginPath();
        g.moveTo(cx + ex * a, cy + ey * (a - l));
        g.lineTo(cx + ex * a, cy + ey * a);
        g.lineTo(cx + ex * (a - l), cy + ey * a);
        g.stroke();
      }
    }
  }

  // Pieces.
  const r = cell * 0.44;
  for (let y = 0; y < 10; y++) for (let x = 0; x < 9; x++) {
    const s = sq(x, y);
    const pc = pos.squares[s];
    if (!pc) continue;
    const d = disp(s);
    const cx = px(d.x), cy = py(d.y);
    const color = sideOf(pc) === RED ? C.red : C.black;
    g.fillStyle = C.pieceEdge;
    g.beginPath(); g.arc(cx, cy + cell * 0.03, r, 0, Math.PI * 2); g.fill();
    g.fillStyle = C.piece;
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
    g.strokeStyle = color;
    g.globalAlpha = 0.55;
    g.lineWidth = Math.max(1, cell / 48);
    g.beginPath(); g.arc(cx, cy, r * 0.82, 0, Math.PI * 2); g.stroke();
    g.globalAlpha = 1;
    g.fillStyle = color;
    g.font = `700 ${cell * 0.5}px ${KAI}`;
    g.fillText(pieceName(pc), cx, cy + cell * 0.02);
  }

  if (caption) {
    g.fillStyle = C.ink;
    g.font = `${cell * 0.32}px -apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`;
    g.fillText(caption, w / 2, h - capH / 2, w - cell / 2);
  }
  return canvas;
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
