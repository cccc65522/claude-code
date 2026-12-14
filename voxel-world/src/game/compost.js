import {
  AIR, CACTUS, COMPOSTER_BASE, COMPOST_STAGES, CROP_STAGES, FLOWERS, GRASS, LEAVES, SAPLING,
  cropBase, cropStage, isComposter, isCrop, isSapling,
} from './blocks.js';
import { APPLE, BERRIES, BREAD, PIE, ROAST_SWEET_POTATO, SEEDS, SWEET_POTATO, WHEAT, countOf, takeItem } from './items.js';
import { SAPLING_ROOM, saplingRoom } from './farming.js';

// 堆肥：往堆肥箱里放植物，每放一样有一定几率涨一层，涨满了出一份肥料。
// 肥料对着庄稼、树苗、草地用，让它们马上长。

export const READY = COMPOST_STAGES - 1; // 第 4 层 = 肥料好了

// 每样东西放进去涨一层的几率
export const COMPOST_CHANCE = {
  [LEAVES]: 0.3,
  [SEEDS]: 0.3,
  [SAPLING]: 0.3,
  [BERRIES]: 0.3,
  [CACTUS]: 0.5,
  [WHEAT]: 0.65,
  [APPLE]: 0.65,
  [FLOWERS[0]]: 0.65,
  [FLOWERS[1]]: 0.65,
  [FLOWERS[2]]: 0.65,
  [SWEET_POTATO]: 0.65,
  [BREAD]: 0.85,
  [ROAST_SWEET_POTATO]: 0.85,
  [PIE]: 1,
};

// 手上拿的不能堆肥时，自动从背包里挑的（只挑不值钱的，不会把吃的拿去堆肥）
export const AUTO_COMPOST = [LEAVES, SAPLING, SEEDS, CACTUS];

export function compostLevel(id) {
  return isComposter(id) ? id - COMPOSTER_BASE : -1;
}

export function compostChance(item) {
  return COMPOST_CHANCE[item] ?? 0;
}

// 这次放哪样：手上的能堆肥就用手上的，不然按 AUTO_COMPOST 的顺序找背包里有的
export function pickCompost(inv, held, creative = false) {
  if (compostChance(held) > 0 && (creative || countOf(inv, held) > 0)) return held;
  return AUTO_COMPOST.find((id) => countOf(inv, id) > 0) ?? null;
}

/**
 * 对着堆肥箱右键。level：现在几层；inv：背包（creative 时不消耗）。
 * 返回：
 * - { collected: true, level: 0 }：肥料好了，拿走（调用的人往背包里加肥料）
 * - { used, raised, level }：放进去一样东西，raised 表示涨了一层
 * - { error }
 */
export function useComposter(level, inv, held, rand = Math.random, creative = false) {
  if (level >= READY) return { collected: true, level: 0 };
  const item = pickCompost(inv, held, creative);
  if (item === null) return { error: '堆肥箱里要放树叶、麦种、树苗、花、小麦、水果这些' };
  if (!creative) takeItem(inv, item);
  const raised = rand() < compostChance(item);
  return { used: item, raised, level: raised ? level + 1 : level };
}

export function describeComposter(level) {
  if (level >= READY) return '肥料好了，右键拿';
  return `堆了 ${level}/${READY} 层`;
}

export const TREE_CHANCE = 0.45; // 肥料让树苗马上长成树的几率
export const FLOWER_RADIUS = 2;

/**
 * 对着 (x,y,z) 用肥料，算出要怎么改（不改世界）。返回：
 * - { kind: 'crop', set: [[x,y,z,id]] }：庄稼（小麦、红薯）长 1–2 阶
 * - { kind: 'tree' }：树苗这就长成树（调用的人去长）
 * - { kind: 'wasted' }：树苗这次没长成（肥料照样用掉）
 * - { kind: 'flowers', set: [[x,y,z,id], ...] }：草地上冒出几朵花
 * - { error }（肥料不用掉）
 */
export function fertilizePlan(world, x, y, z, rand = Math.random) {
  const id = world.get(x, y, z);
  if (isCrop(id)) {
    const stage = cropStage(id);
    if (stage >= CROP_STAGES - 1) return { error: '已经熟了，直接收吧' };
    const next = Math.min(CROP_STAGES - 1, stage + 1 + (rand() < 0.5 ? 1 : 0));
    return { kind: 'crop', set: [[x, y, z, cropBase(id) + next]] };
  }
  if (isSapling(id)) {
    if (!saplingRoom(world, x, y, z)) return { error: `树苗上面要空出 ${SAPLING_ROOM} 格才能长` };
    return rand() < TREE_CHANCE ? { kind: 'tree' } : { kind: 'wasted' };
  }
  if (id === GRASS) {
    const spots = [];
    for (let dz = -FLOWER_RADIUS; dz <= FLOWER_RADIUS; dz++) {
      for (let dx = -FLOWER_RADIUS; dx <= FLOWER_RADIUS; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const gy = y + dy;
          if (world.get(x + dx, gy, z + dz) === GRASS && world.get(x + dx, gy + 1, z + dz) === AIR) {
            spots.push([x + dx, gy + 1, z + dz]);
            break;
          }
        }
      }
    }
    if (!spots.length) return { error: '这片草地上没地方长花了' };
    // 打乱以后挑 3–6 个，花的颜色随机
    for (let i = spots.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [spots[i], spots[j]] = [spots[j], spots[i]];
    }
    const n = Math.min(spots.length, 3 + Math.floor(rand() * 4));
    return { kind: 'flowers', set: spots.slice(0, n).map(([fx, fy, fz]) => [fx, fy, fz, FLOWERS[Math.floor(rand() * FLOWERS.length)]]) };
  }
  return { error: '肥料要用在小麦、红薯、树苗或者草地上' };
}
