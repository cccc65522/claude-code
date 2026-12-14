import { isLiquid } from './blocks.js';

// 宠物：小动物（还没长大的）吃了你喂的第一口它爱吃的东西，就把你当成妈妈，变成你的宠物。
// 宠物有名字和一条围巾，一直跟着你（也可以让它在原地等着），不会被你打伤、石子也打不到它；
// 跟丢了（离得太远、上下差太多）会自己跑回你身边。宠物不生小的。

export const MAX_NAME = 6; // 名字最多几个字（中文、英文、emoji 都算一个）
export const FOLLOW_START = 4; // 离你超过 4 格就跟上来
export const FOLLOW_STOP = 2; // 跟到 2 格以内就停下
export const CATCH_UP = 7; // 比这远就小跑
export const RUN_SPEED = 5.2; // 小跑的速度（比走路快一点，跑步的人还是会把它甩开）
export const TELEPORT_DISTANCE = 20; // 水平离你超过 20 格……
export const TELEPORT_HEIGHT = 8; // ……或者上下差 8 格以上，就直接回到你身边
export const HAPPY_SECONDS = 2.5; // 认主、改名以后头上冒一会儿红心

export const PET_NAMES = ['麻薯', '团子', '豆包', '糯米', '芝麻', '小满', '布丁', '饭团', '栗子', '年糕', '汤圆', '奶糖', '花卷', '小橘', '可可', '桂圆'];

// 围巾颜色（按编号存档）
export const SCARF_COLORS = [
  { name: '红', color: '#e0453a' },
  { name: '蓝', color: '#3f7fe0' },
  { name: '黄', color: '#f2c230' },
  { name: '粉', color: '#f38bb5' },
  { name: '紫', color: '#9b62d9' },
  { name: '青', color: '#2fb5a3' },
];

export function isPet(a) {
  return Boolean(a?.pet);
}

// 能认主的：还没长大、不是谁的宠物、没在消散
export function canTame(a) {
  return Boolean(a) && a.baby && !a.pet && a.dissolve === 0;
}

// 名字：只要第一行，去掉控制字符和首尾空白，最多 6 个字；整理完是空的就用 fallback
export function sanitizePetName(raw, fallback = '') {
  if (typeof raw !== 'string') return fallback;
  const line = raw.replace(/\r\n?/g, '\n').split('\n')[0].replace(/[\u0000-\u001f\u007f]/g, '').trim();
  const name = Array.from(line).slice(0, MAX_NAME).join('').trim();
  return name || fallback;
}

// 挑一个还没有宠物用过的名字；都用过了就在后面加数字
export function pickPetName(animals, rand = Math.random) {
  const used = new Set(animals.filter(isPet).map((a) => a.pet.name));
  const free = PET_NAMES.filter((n) => !used.has(n));
  if (free.length) return free[Math.floor(rand() * free.length)];
  const base = PET_NAMES[Math.floor(rand() * PET_NAMES.length)];
  for (let i = 2; ; i++) if (!used.has(`${base}${i}`)) return `${base}${i}`;
}

// 认主：从此跟着你。围巾颜色按已有宠物的数量轮换
export function tamePet(a, animals, rand = Math.random) {
  const count = animals.filter(isPet).length;
  a.pet = { name: pickPetName(animals, rand), stay: false, color: count % SCARF_COLORS.length };
  a.flee = 0;
  a.anger = 0;
  a.love = 0;
  a.happy = HAPPY_SECONDS;
  return a.pet;
}

// 在宠物卡片上改了名字、颜色、跟着还是等着
export function updatePet(a, { name, stay, color } = {}) {
  if (!isPet(a)) return false;
  a.pet.name = sanitizePetName(name, a.pet.name);
  if (typeof stay === 'boolean') a.pet.stay = stay;
  if (Number.isInteger(color) && color >= 0 && color < SCARF_COLORS.length) a.pet.color = color;
  a.happy = HAPPY_SECONDS;
  return true;
}

// 宠物现在在干什么（状态栏和卡片上用）
export function petStatus(a) {
  return a.pet.stay ? '在等你' : '跟着你';
}

// 一格能不能站：脚下和头上两格能穿过、不是水，底下是实心方块
function standable(world, x, y, z) {
  if (!world.inBounds(x, y, z) || !world.inBounds(x, y + 1, z)) return false;
  for (const yy of [y, y + 1]) if (world.isSolid(x, yy, z) || isLiquid(world.get(x, yy, z))) return false;
  return world.isSolidBlock(x, y - 1, z);
}

const RING = [];
for (let r = 1; r <= 2; r++) {
  for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) if (Math.max(Math.abs(dx), Math.abs(dz)) === r) RING.push([dx, dz]);
}
RING.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));

// 跟丢的宠物回到你身边：在你周围 2 格内找一个能站的地方（同一层优先），找不到返回 null
export function teleportSpot(world, player) {
  const fx = Math.floor(player.pos[0]);
  const fy = Math.floor(player.pos[1] + 0.01);
  const fz = Math.floor(player.pos[2]);
  for (const dy of [0, 1, -1]) {
    for (const [dx, dz] of RING) {
      if (standable(world, fx + dx, fy + dy, fz + dz)) return [fx + dx + 0.5, fy + dy, fz + dz + 0.5];
    }
  }
  return null;
}

// 跟着你的宠物离得太远了吗（你得站在地上，它才知道往哪儿跑）
export function lostPet(a, player) {
  if (!isPet(a) || a.pet.stay || a.dissolve > 0 || !player.onGround || player.health <= 0) return false;
  const horizontal = Math.hypot(player.pos[0] - a.pos[0], player.pos[2] - a.pos[2]);
  return horizontal > TELEPORT_DISTANCE || Math.abs(player.pos[1] - a.pos[1]) > TELEPORT_HEIGHT;
}

// 弹弓能打到的：夜影和不是宠物的动物
export function shootable(monsters, animals) {
  return [...monsters, ...animals.filter((a) => !isPet(a))];
}

// ---------- 存档 ----------
// 宠物在动物存档那一条后面多三项：[……, 1 跟着 / 2 等着, 围巾颜色编号, 名字]
export function petFields(a) {
  return isPet(a) ? [a.pet.stay ? 2 : 1, a.pet.color, a.pet.name] : [];
}

// 读档：三项都对才算宠物，不然返回 null（整条丢掉）
export function readPetFields(state, color, name) {
  if (state !== 1 && state !== 2) return null;
  if (!Number.isInteger(color) || color < 0 || color >= SCARF_COLORS.length) return null;
  if (typeof name !== 'string') return null;
  return { stay: state === 2, color, name: sanitizePetName(name, PET_NAMES[color % PET_NAMES.length]) };
}
