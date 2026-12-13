// 告示牌：立在方块上，牌子正面朝着放它的人，上面能写几行字。字存档，拆了就没了。
// 纯计算，可以在 Node 里测试（画字在 components/Game.jsx 的 Signs 里）。
import { AIR, SIGN_BASE, isLiquid, isSign } from './blocks.js';
import { facingFromYaw } from './building.js';

export const MAX_LINES = 4;
export const MAX_CHARS = 12; // 每行最多几个字（中文、英文都算一个）

export const signKey = (x, y, z) => `${x},${y},${z}`;

// 整理要写上去的字：最多 4 行、每行 12 个字，去掉控制字符和末尾的空行
export function sanitizeSignText(raw) {
  if (typeof raw !== 'string') return '';
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .slice(0, MAX_LINES)
    .map((line) => Array.from(line.replace(/[\u0000-\u001f\u007f]/g, '')).slice(0, MAX_CHARS).join('').trimEnd());
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.join('\n');
}

// 牌子朝哪边：朝着放它的人（和人面对的方向相反）
export function signFacing(yaw) {
  return (facingFromYaw(yaw) + 2) % 4;
}

/**
 * 在格子 (x,y,z) 立一块告示牌：要空着（或者是水），底下是实心方块。
 * 返回 { cell: [x,y,z,id] } 或 { error }。
 */
export function signPlacement(world, x, y, z, yaw) {
  if (!world.inBounds(x, y, z)) return { error: '这里放不了' };
  const here = world.get(x, y, z);
  if (here !== AIR && !isLiquid(here)) return { error: '告示牌要放在空着的地方' };
  if (!world.isSolidBlock(x, y - 1, z)) return { error: '告示牌要立在方块上面' };
  return { cell: [x, y, z, SIGN_BASE + signFacing(yaw)] };
}

// 牌子正面在格子里的位置：返回 { center: [x,y,z], normal: [nx,0,nz] }（画字用）
export const BOARD = { bottom: 0.5, top: 1.0, half: 0.44, thick: 0.06 };
export function signFace(x, y, z, id) {
  const facing = id - SIGN_BASE;
  const n = [[0, -1], [1, 0], [0, 1], [-1, 0]][facing];
  const off = BOARD.thick + 0.004;
  return {
    center: [x + 0.5 + n[0] * off, y + (BOARD.bottom + BOARD.top) / 2, z + 0.5 + n[1] * off],
    normal: [n[0], 0, n[1]],
  };
}

export function serializeSigns(signs) {
  const out = {};
  for (const [key, text] of signs) if (text) out[key] = text;
  return out;
}

// 读档：只留下世界里确实还是告示牌的位置
export function deserializeSigns(raw, world) {
  const signs = new Map();
  if (!raw || typeof raw !== 'object') return signs;
  for (const [key, text] of Object.entries(raw)) {
    const parts = key.split(',').map(Number);
    if (parts.length !== 3 || !parts.every(Number.isInteger)) continue;
    if (!isSign(world.get(...parts))) continue;
    const clean = sanitizeSignText(text);
    if (clean) signs.set(signKey(...parts), clean);
  }
  return signs;
}
