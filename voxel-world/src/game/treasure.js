import { BEDROCK, DIRT, GRASS, SAND, SNOW, TREASURE, isOpaque } from './blocks.js';
import { APPLE, COAL, GOLDFIN, HONEY_JAR, IRON_INGOT, PEBBLE, SCALE } from './items.js';

// 漂流瓶和宝箱：钓鱼偶尔钓到漂流瓶，打开是一张藏宝图——离你 40–100 格的地底下埋着一个宝箱，
// 地图上画一个红叉；走过去往下挖，挖开宝箱就拿到里面的东西。

export const MIN_DISTANCE = 40;
export const MAX_DISTANCE = 100;
export const MAX_TREASURES = 6; // 地图上最多同时画几个宝藏
export const BURY_DEPTH = 2; // 宝箱在地面往下第几格
export const NEAR_HINT = 3; // 走到离宝藏这么近（水平）时提示往下挖
const EDGE = 4; // 离世界边上至少这么远

const GROUNDS = new Set([SAND, GRASS, SNOW, DIRT]);

export const siteKey = ([x, y, z]) => `${x},${y},${z}`;

/**
 * 在 from 周围 40–100 格找个埋宝箱的地方：地面是沙子、草地、雪地或泥土（不在水里、树上），
 * 宝箱和它上面那格都埋在实心方块里（不会露在洞里）。沙滩、沙漠优先。
 * taken：已经有宝藏的格子（siteKey 的集合），不会重复。找不到返回 null。
 */
export function treasureSpot(world, from, rand = Math.random, taken = new Set()) {
  let fallback = null;
  for (let attempt = 0; attempt < 240; attempt++) {
    const angle = rand() * Math.PI * 2;
    const d = MIN_DISTANCE + rand() * (MAX_DISTANCE - MIN_DISTANCE);
    const x = Math.floor(from[0] + Math.cos(angle) * d);
    const z = Math.floor(from[2] + Math.sin(angle) * d);
    if (x < EDGE || z < EDGE || x >= world.sizeX - EDGE || z >= world.sizeZ - EDGE) continue;
    const top = world.topY(x, z);
    const ground = world.get(x, top, z);
    if (!GROUNDS.has(ground)) continue;
    const y = top - BURY_DEPTH;
    if (y < 2) continue;
    const here = world.get(x, y, z);
    if (here === BEDROCK || !isOpaque(here) || !isOpaque(world.get(x, y + 1, z))) continue;
    if (taken.has(siteKey([x, y, z]))) continue;
    if (ground === SAND) return [x, y, z];
    fallback ??= [x, y, z];
  }
  return fallback;
}

/**
 * 打开漂流瓶：sites 是地图上已经有的宝藏 [[x,y,z], ...]。
 * 返回 { site }（新宝藏的位置，调用的人把宝箱放进世界、加进 sites）或 { error }。
 */
export function openBottle(world, sites, playerPos, rand = Math.random) {
  if (sites.length >= MAX_TREASURES) return { error: `地图上已经有 ${MAX_TREASURES} 个宝藏了，先去挖出来几个` };
  const site = treasureSpot(world, playerPos, rand, new Set(sites.map(siteKey)));
  if (!site) return { error: '瓶子里的图看不清，换个地方再打开试试' };
  return { site };
}

// 宝箱里的东西：铁锭 2–4、煤炭 3–6，再加一两样别的
const EXTRAS = [
  [GOLDFIN, 2],
  [HONEY_JAR, 1],
  [SCALE, 3],
  [PEBBLE, 8],
  [APPLE, 4],
];

export function treasureLoot(rand = Math.random) {
  const loot = [
    [IRON_INGOT, 2 + Math.floor(rand() * 3)],
    [COAL, 3 + Math.floor(rand() * 4)],
  ];
  const pick = () => EXTRAS[Math.floor(rand() * EXTRAS.length)];
  const first = pick();
  loot.push([...first]);
  if (rand() < 0.3) {
    const second = pick();
    const same = loot.find(([id]) => id === second[0]);
    if (same) same[1] += second[1];
    else loot.push([...second]);
  }
  return loot;
}

// 挖掉了 pos 的宝箱：从地图上去掉
export function removeSite(sites, pos) {
  const key = siteKey(pos);
  const i = sites.findIndex((s) => siteKey(s) === key);
  if (i >= 0) sites.splice(i, 1);
  return i >= 0;
}

export function serializeTreasures(sites) {
  return sites.map((s) => [...s]);
}

// 读档：只留下世界里确实还埋着宝箱的位置
export function deserializeTreasures(raw, world) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const s of raw) {
    if (!Array.isArray(s) || s.length !== 3 || !s.every(Number.isInteger)) continue;
    if (world.get(...s) !== TREASURE || seen.has(siteKey(s))) continue;
    seen.add(siteKey(s));
    out.push([...s]);
    if (out.length >= MAX_TREASURES) break;
  }
  return out;
}
