// 钓鱼：选着钓竿对着水右键抛竿，浮漂漂在水面上；过一会儿鱼咬钩（浮漂往下一沉、有水花声），
// 这时候再右键收竿就能钓到东西，慢了鱼就跑了。纯计算，可以在 Node 里测试。
import { AIR, LEAVES, WATER, isLiquid } from './blocks.js';
import { WATER_SURFACE } from './mesher.js';
import { DRIFT_BOTTLE, GOLDFIN, RAW_FISH, STICK } from './items.js';

export const CAST_REACH = 12; // 最远抛多远
export const LINE_LENGTH = 16; // 走开超过这么远，线就断了（浮漂收回来）
export const WAIT_SECONDS = [6, 20]; // 抛下去到咬钩要等多久
export const RAIN_FACTOR = 0.6; // 下雨天鱼更容易咬钩
export const BITE_SECONDS = 1.2; // 咬钩以后多久不收竿，鱼就跑了

// 钓上来什么：大多是鱼，偶尔是金鳍鱼，也会钩到木棍、树叶，很少会钩到漂流瓶（里面是藏宝图）
export const CATCHES = [
  [RAW_FISH, 0.62],
  [GOLDFIN, 0.13],
  [STICK, 0.13],
  [LEAVES, 0.08],
  [DRIFT_BOTTLE, 0.04],
];

const between = ([a, b], rand) => a + rand() * (b - a);

/**
 * 看能不能把浮漂抛到这一格。hit 是视线（算上水）点中的方块。
 * 返回 { pos }（浮漂的位置）或 { error }。
 */
export function castTarget(world, hit) {
  if (!hit) return { error: '对着水抛竿' };
  const [x, y, z] = hit;
  const id = world.get(x, y, z);
  if (!isLiquid(id)) return { error: '对着水抛竿' };
  if (id !== WATER) return { error: '流动的水里没有鱼，找一片平静的水' };
  if (world.get(x, y + 1, z) !== AIR) return { error: '水面上被挡住了' };
  return { pos: [x + 0.5, y + WATER_SURFACE, z + 0.5] };
}

export function createLine(pos, { raining = false } = {}, rand = Math.random) {
  return { pos: [...pos], cell: pos.map(Math.floor), phase: 'waiting', timer: waitTime(raining, rand), bob: 0 };
}

function waitTime(raining, rand) {
  return between(WAIT_SECONDS, rand) * (raining ? RAIN_FACTOR : 1);
}

/**
 * 推进一步。返回这一步发生的事：'bite'（咬钩了）、'escaped'（鱼跑了）或 null。
 */
export function stepLine(line, dt, { raining = false } = {}, rand = Math.random) {
  line.bob += dt;
  line.timer -= dt;
  if (line.timer > 0) return null;
  if (line.phase === 'waiting') {
    line.phase = 'bite';
    line.timer = BITE_SECONDS;
    return 'bite';
  }
  line.phase = 'waiting';
  line.timer = waitTime(raining, rand);
  return 'escaped';
}

// 线还在不在：浮漂那格的水没了、上面被盖住了，或者人走得太远，线就收回来
export function lineBroken(world, line, playerPos) {
  const [x, y, z] = line.cell;
  if (world.get(x, y, z) !== WATER || world.get(x, y + 1, z) !== AIR) return true;
  const d = Math.hypot(line.pos[0] - playerPos[0], line.pos[1] - playerPos[1], line.pos[2] - playerPos[2]);
  return d > LINE_LENGTH;
}

// 浮漂现在往下沉了多少（画浮漂用）：等的时候轻轻上下晃，咬钩时猛地往下一沉
export function bobberOffset(line) {
  if (line.phase === 'bite') return -0.14 + Math.sin(line.bob * 30) * 0.03;
  return Math.sin(line.bob * 2.2) * 0.025;
}

/**
 * 收竿。咬钩时收竿就钓到东西，返回物品 id；没咬钩时返回 null。
 */
export function reel(line, rand = Math.random) {
  if (line.phase !== 'bite') return null;
  let r = rand();
  for (const [id, p] of CATCHES) {
    if (r < p) return id;
    r -= p;
  }
  return CATCHES[0][0];
}
