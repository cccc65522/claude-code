import {
  BED, BRICK, CACTUS, CAMPFIRE, FIREFLY_JAR, CHEST, COAL_ORE, DIRT, EGG, FARMLAND, ICE, SANDSTONE, GLASS, GRASS, IRON_ORE, LEAVES, LOG, PLANKS, SAND, SNOW, STONE, TORCH, BLOCKS, isPlant,
} from './blocks.js';
import { IRON_PICKAXE, STONE_AXE, STONE_HOE, STONE_PICKAXE, STONE_SHOVEL, countOf } from './items.js';

// 生存模式挖方块要花时间（秒，空手）。没写的方块默认 1 秒。
export const HARDNESS = {
  [GRASS]: 0.6, [DIRT]: 0.5, [SAND]: 0.5, [SNOW]: 0.5,
  [LEAVES]: 0.25, [LOG]: 1.6, [PLANKS]: 1.4,
  [STONE]: 1.8, [COAL_ORE]: 2.2, [IRON_ORE]: 2.8, [BRICK]: 1.8,
  [GLASS]: 0.35, [TORCH]: 0, [EGG]: 0, [FIREFLY_JAR]: 0, [FARMLAND]: 0.6, [BED]: 0.5, [CHEST]: 1.2,
  [CACTUS]: 0.4, [ICE]: 0.5, [SANDSTONE]: 1.2, [CAMPFIRE]: 0.6,
};
// 门（32–47）和梯子（48–51）：用斧头快
for (let id = 32; id < 48; id++) HARDNESS[id] = 1;
for (let id = 48; id < 52; id++) HARDNESS[id] = 0.4;

// 每种方块用什么工具挖更快
export const TOOL_KIND = {
  [GRASS]: 'shovel', [DIRT]: 'shovel', [SAND]: 'shovel', [SNOW]: 'shovel', [FARMLAND]: 'shovel',
  [LOG]: 'axe', [PLANKS]: 'axe', [LEAVES]: 'axe', [BED]: 'axe', [CHEST]: 'axe',
  [STONE]: 'pickaxe', [COAL_ORE]: 'pickaxe', [IRON_ORE]: 'pickaxe', [BRICK]: 'pickaxe', [GLASS]: 'pickaxe',
  [ICE]: 'pickaxe', [SANDSTONE]: 'pickaxe', [CACTUS]: 'axe', [CAMPFIRE]: 'axe',
};
for (let id = 32; id < 52; id++) TOOL_KIND[id] = 'axe';
// 蜂箱（62–65）：木头做的
for (let id = 62; id < 66; id++) {
  HARDNESS[id] = 1;
  TOOL_KIND[id] = 'axe';
}
// 宝箱（79）
HARDNESS[79] = 1.2;
TOOL_KIND[79] = 'axe';
// 警铃（78）
HARDNESS[78] = 0.8;
TOOL_KIND[78] = 'axe';
// 蹦床（77）
HARDNESS[77] = 0.6;
TOOL_KIND[77] = 'axe';
// 堆肥箱（72–76）：木头箱子
for (let id = 72; id < 77; id++) {
  HARDNESS[id] = 0.8;
  TOOL_KIND[id] = 'axe';
}
// 告示牌（68–71）：小木牌，一下就倒
for (let id = 68; id < 72; id++) {
  HARDNESS[id] = 0.4;
  TOOL_KIND[id] = 'axe';
}

// 没有对应工具就挖不动的方块
export const NEEDS_TOOL = { [IRON_ORE]: 'pickaxe' };

export const TOOLS = {
  [STONE_PICKAXE]: { kind: 'pickaxe', speed: 4 },
  [IRON_PICKAXE]: { kind: 'pickaxe', speed: 8 },
  [STONE_SHOVEL]: { kind: 'shovel', speed: 4 },
  [STONE_AXE]: { kind: 'axe', speed: 4 },
  [STONE_HOE]: { kind: 'hoe', speed: 1 }, // 锄头用来翻土，不加快挖方块
};

const KIND_NAME = { pickaxe: '镐', shovel: '铲', axe: '斧', hoe: '锄头' };
export function toolKindName(kind) {
  return KIND_NAME[kind] ?? '';
}

// 背包里某一类最好的工具（没有就是 null）
export function bestTool(inv, kind) {
  let best = null;
  for (const [id, tool] of Object.entries(TOOLS)) {
    if (tool.kind !== kind || countOf(inv, Number(id)) <= 0) continue;
    if (!best || tool.speed > TOOLS[best].speed) best = Number(id);
  }
  return best;
}

/**
 * 生存模式挖一个方块要几秒；挖不动返回 Infinity。
 * 返回 { time, tool }，tool 是用到的工具（空手为 null）。
 */
export function digInfo(blockId, inv) {
  const def = BLOCKS[blockId];
  if (!def || def.unbreakable || def.liquid) return { time: Infinity, tool: null };
  const base = isPlant(blockId) ? 0 : HARDNESS[blockId] ?? 1; // 庄稼、野花一碰就掉
  const kind = TOOL_KIND[blockId];
  const tool = kind ? bestTool(inv, kind) : null;
  if (NEEDS_TOOL[blockId] && !tool) return { time: Infinity, tool: null, needs: NEEDS_TOOL[blockId] };
  return { time: tool ? base / TOOLS[tool].speed : base, tool };
}


// 打怪的伤害：空手 2，有石镐 3，有石斧 4，有铁镐 5（自动用最好的）
export function attackDamage(inv) {
  if (countOf(inv, IRON_PICKAXE) > 0) return 5;
  if (countOf(inv, STONE_AXE) > 0) return 4;
  if (countOf(inv, STONE_PICKAXE) > 0) return 3;
  return 2;
}
