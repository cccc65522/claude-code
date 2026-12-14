import {
  AIR, BED, BLOCKS, CAMPFIRE, COMPOSTER_BASE, TRAMPOLINE, BELL, TREASURE, isComposter, isSign, FIREFLY_JAR, HIVE_BASE, SAPLING, isHive, FLOWER_RED, FLOWER_BLUE, FLOWER_YELLOW, STAINED_RED, STAINED_BLUE, STAINED_YELLOW, BRICK, CHEST, COAL_ORE, DIRT, EGG, FARMLAND, ICE, isDoor, isLadder, GLASS, GRASS, IRON_ORE, LEAVES, LOG, PLANKS, SAND, SNOW, STONE, TILE, TORCH, isCrop,
} from './blocks.js';

// 物品 = 方块（id < 100）+ 不能放的材料（id >= 100）
export const STICK = 100;
export const COAL = 101;
export const STONE_PICKAXE = 102;
export const STONE_SHOVEL = 103;
export const STONE_AXE = 104;
export const IRON_PICKAXE = 105;
export const IRON_INGOT = 106;
export const BUCKET = 107;
export const WATER_BUCKET = 108;
export const APPLE = 109;
export const BERRIES = 110;
export const PIE = 111;
export const SEEDS = 112;
export const WHEAT = 113;
export const BREAD = 114;
export const STONE_HOE = 115;
export const RAW_MEAT = 116;
export const COOKED_MEAT = 117;
export const DUCK_EGG = 118;
export const EGG_PANCAKE = 119;
export const DOOR_ITEM = 120;
export const LADDER_ITEM = 121;
export const SCALE = 122;
export const SCALE_ARMOR = 123;
export const IRON_ARMOR = 124;
export const RAW_FISH = 125;
export const GOLDFIN = 126;
export const COOKED_FISH = 127;
export const FISHING_ROD = 128;
export const BOAT = 129;
export const EMPTY_JAR = 130;
export const HONEY_JAR = 131;
export const SLINGSHOT = 132;
export const PEBBLE = 133;
export const SIGN_ITEM = 134;
export const FERTILIZER = 135;
export const DRIFT_BOTTLE = 136;
export const SWEET_POTATO = 137;
export const ROAST_SWEET_POTATO = 138;

export const ITEMS = {
  [STICK]: { name: '木棍', icon: TILE.stick },
  [COAL]: { name: '煤炭', icon: TILE.coal },
  [IRON_INGOT]: { name: '铁锭', icon: TILE.ironIngot },
  [STONE_PICKAXE]: { name: '石镐', icon: TILE.stonePickaxe },
  [STONE_SHOVEL]: { name: '石铲', icon: TILE.stoneShovel },
  [STONE_AXE]: { name: '石斧', icon: TILE.stoneAxe },
  [IRON_PICKAXE]: { name: '铁镐', icon: TILE.ironPickaxe },
  [BUCKET]: { name: '空桶', icon: TILE.bucket },
  [WATER_BUCKET]: { name: '水桶', icon: TILE.waterBucket },
  [APPLE]: { name: '苹果', icon: TILE.apple, food: 4 },
  [BERRIES]: { name: '野莓', icon: TILE.berries, food: 2 },
  [PIE]: { name: '果派', icon: TILE.pie, food: 10 },
  [SEEDS]: { name: '麦种', icon: TILE.seeds },
  [WHEAT]: { name: '小麦', icon: TILE.wheatItem },
  [BREAD]: { name: '面包', icon: TILE.bread, food: 6 },
  [STONE_HOE]: { name: '石锄', icon: TILE.stoneHoe },
  [RAW_MEAT]: { name: '生肉', icon: TILE.rawMeat, food: 2 },
  [COOKED_MEAT]: { name: '烤肉', icon: TILE.cookedMeat, food: 8 },
  [DUCK_EGG]: { name: '鸭蛋', icon: TILE.duckEgg },
  [EGG_PANCAKE]: { name: '蛋饼', icon: TILE.eggPancake, food: 6 },
  // 门和梯子放下去时会按朝向变成不同的方块，所以背包里是单独的物品
  [DOOR_ITEM]: { name: '门', icon: TILE.doorBottom, placeable: true },
  [LADDER_ITEM]: { name: '梯子', icon: TILE.ladder, placeable: true },
  // 告示牌放下去时按朝向变成不同的方块
  [SIGN_ITEM]: { name: '告示牌', icon: TILE.sign, placeable: true },
  [SCALE]: { name: '鳞片', icon: TILE.scale },
  // 护甲：放在背包里就自动穿上（用最好的那件），被咬、被撞、被扎时少受伤
  [SCALE_ARMOR]: { name: '鳞甲', icon: TILE.scaleArmor, armor: 0.25 },
  [IRON_ARMOR]: { name: '铁甲', icon: TILE.ironArmor, armor: 0.45 },
  // 钓鱼：钓竿要放到快捷栏最后一格才能用（usable）
  [FISHING_ROD]: { name: '钓竿', icon: TILE.fishingRod, usable: true },
  [RAW_FISH]: { name: '生鱼', icon: TILE.rawFish, food: 2 },
  [GOLDFIN]: { name: '金鳍鱼', icon: TILE.goldfin, food: 3 },
  [COOKED_FISH]: { name: '烤鱼', icon: TILE.cookedFish, food: 6 },
  [BOAT]: { name: '小船', icon: TILE.boat, usable: true },
  // 空瓶：晚上对着萤火虫右键，装进去变成萤火虫瓶
  [EMPTY_JAR]: { name: '空瓶', icon: TILE.emptyJar, usable: true },
  // 蜂蜜：空瓶对着装满的蜂箱右键装一瓶；吃完瓶子还给你（returns）
  // 弹弓：放到快捷栏最后一格，右键射石子（见 slingshot.js）
  [SLINGSHOT]: { name: '弹弓', icon: TILE.slingshot, usable: true },
  [PEBBLE]: { name: '石子', icon: TILE.pebble, ammo: true }, // 弹弓的子弹
  // 肥料：堆肥箱里攒出来，放到快捷栏最后一格，对着小麦、树苗、草地右键
  [FERTILIZER]: { name: '肥料', icon: TILE.fertilizer, usable: true },
  // 漂流瓶：钓鱼偶尔钓到，放到快捷栏最后一格右键打开，里面是一张藏宝图（见 treasure.js）
  [DRIFT_BOTTLE]: { name: '漂流瓶', icon: TILE.driftBottle, usable: true },
  // 红薯：挖草地偶尔挖到，种在耕地上（自己就是种子），生吃也行；烤红薯很顶饱
  [SWEET_POTATO]: { name: '红薯', icon: TILE.sweetPotato, food: 2, usable: true },
  [ROAST_SWEET_POTATO]: { name: '烤红薯', icon: TILE.roastSweetPotato, food: 7 },
  [HONEY_JAR]: { name: '蜂蜜', icon: TILE.honeyJar, food: 5, returns: EMPTY_JAR },
};

export function itemName(id) {
  return BLOCKS[id]?.name ?? ITEMS[id]?.name ?? '?';
}

export function itemIcon(id) {
  return BLOCKS[id]?.tiles.side ?? ITEMS[id]?.icon ?? 0;
}

export function isPlaceable(id) {
  return BLOCKS[id] !== undefined && id !== AIR;
}

// 挖掉一个方块得到什么（null = 什么都没有）
export function dropFor(blockId) {
  if (blockId === GRASS || blockId === SNOW || blockId === FARMLAND) return DIRT;
  if (isCrop(blockId)) return null; // 庄稼的收获见 farming.js 的 cropDrops
  if (blockId === EGG) return DUCK_EGG;
  if (blockId === ICE) return null; // 冰挖开变回水，不掉东西
  if (isDoor(blockId)) return DOOR_ITEM;
  if (isLadder(blockId)) return LADDER_ITEM;
  if (isSign(blockId)) return SIGN_ITEM;
  if (isHive(blockId)) return HIVE_BASE; // 里面的蜂蜜就没了
  if (isComposter(blockId)) return COMPOSTER_BASE; // 里面的堆肥就没了
  if (blockId === TREASURE) return null; // 宝箱里的东西见 treasure.js 的 treasureLoot
  if (blockId === COAL_ORE) return COAL;
  const def = BLOCKS[blockId];
  if (!def || def.unbreakable || def.liquid) return null;
  return blockId;
}

// 生存模式的快捷栏（1–9 选方块，0 空桶，- 水桶，= 麦种）。工具不用选，挖的时候自动用。
export const SURVIVAL_HOTBAR = [DIRT, STONE, SAND, LOG, PLANKS, LEAVES, GLASS, BRICK, TORCH, BUCKET, WATER_BUCKET, SEEDS];

// 背包里的显示顺序
export const ITEM_ORDER = [
  DIRT, STONE, SAND, LOG, PLANKS, STICK, COAL, IRON_ORE, IRON_INGOT, LEAVES, GLASS, BRICK, TORCH,
  STONE_PICKAXE, IRON_PICKAXE, STONE_SHOVEL, STONE_AXE, STONE_HOE, BUCKET, WATER_BUCKET,
  SEEDS, WHEAT, SWEET_POTATO, ROAST_SWEET_POTATO, APPLE, BERRIES, BREAD, PIE, RAW_MEAT, COOKED_MEAT, DUCK_EGG, EGG_PANCAKE, BED, CHEST, DOOR_ITEM, LADDER_ITEM, SCALE, SCALE_ARMOR, IRON_ARMOR,
  FISHING_ROD, RAW_FISH, GOLDFIN, COOKED_FISH, BOAT,
  FLOWER_RED, FLOWER_BLUE, FLOWER_YELLOW, STAINED_RED, STAINED_BLUE, STAINED_YELLOW,
  EMPTY_JAR, FIREFLY_JAR, HIVE_BASE, HONEY_JAR, SAPLING, CAMPFIRE, SLINGSHOT, PEBBLE, SIGN_ITEM, COMPOSTER_BASE, FERTILIZER, TRAMPOLINE, BELL, DRIFT_BOTTLE,
];

// ---------- 食物 ----------
export const FOODS = [APPLE, BERRIES, RAW_MEAT, RAW_FISH, SWEET_POTATO, GOLDFIN, HONEY_JAR, BREAD, EGG_PANCAKE, COOKED_FISH, ROAST_SWEET_POTATO, COOKED_MEAT, PIE];

export function foodValue(id) {
  return ITEMS[id]?.food ?? 0;
}

// 挖方块时额外掉的东西（有几率）：树叶掉苹果或树苗，草方块里挖出野莓、麦种或红薯
export function bonusDrop(blockId, rand = Math.random) {
  if (blockId === LEAVES) {
    const r = rand();
    if (r < 0.1) return APPLE;
    if (r < 0.16) return SAPLING; // 种下去能长成新树
    return null;
  }
  if (blockId === GRASS) {
    const r = rand();
    if (r < 0.15) return BERRIES;
    if (r < 0.4) return SEEDS;
    if (r < 0.43) return SWEET_POTATO; // 3%
  }
  return null;
}

// 自动挑一样吃的：尽量不浪费——先找吃了不会超过上限的里面最顶饱的，没有就挑最小的
export function bestFood(inv, hunger, max = 20) {
  const owned = FOODS.filter((id) => countOf(inv, id) > 0);
  if (!owned.length) return null;
  const missing = max - hunger;
  const fits = owned.filter((id) => foodValue(id) <= missing).sort((a, b) => foodValue(b) - foodValue(a));
  if (fits.length) return fits[0];
  return owned.sort((a, b) => foodValue(a) - foodValue(b))[0];
}

/**
 * 吃东西。返回 { ok, gained, reason }。
 */
export function eat(inv, p, id, max = 20) {
  if (!foodValue(id)) return { ok: false, reason: '这个不能吃' };
  if (p.hunger >= max) return { ok: false, reason: '已经吃饱了' };
  if (!takeItem(inv, id)) return { ok: false, reason: `没有${itemName(id)}` };
  const before = p.hunger;
  p.hunger = Math.min(max, p.hunger + foodValue(id));
  if (ITEMS[id].returns) addItem(inv, ITEMS[id].returns);
  return { ok: true, gained: p.hunger - before };
}

export function countOf(inv, id) {
  return inv[id] ?? 0;
}

export function addItem(inv, id, n = 1) {
  inv[id] = countOf(inv, id) + n;
}

export function takeItem(inv, id, n = 1) {
  if (countOf(inv, id) < n) return false;
  inv[id] -= n;
  if (inv[id] === 0) delete inv[id];
  return true;
}

export const MAX_STACK = 9999;

// 读档：只留下认识的物品和合理的数量
export function sanitizeInventory(raw) {
  const inv = {};
  if (!raw || typeof raw !== 'object') return inv;
  for (const [key, value] of Object.entries(raw)) {
    const id = Number(key);
    if (!Number.isInteger(id) || !Number.isInteger(value) || value <= 0) continue;
    if (!BLOCKS[id] && !ITEMS[id]) continue;
    inv[id] = Math.min(value, MAX_STACK);
  }
  return inv;
}

// ---------- 护甲 ----------
// 背包里最好的那件护甲能挡掉几成伤害（没有就是 0）
export function armorOf(inv) {
  let best = 0;
  for (const [id, def] of Object.entries(ITEMS)) if (def.armor && countOf(inv, Number(id)) > 0) best = Math.max(best, def.armor);
  return best;
}

// 穿着护甲时实际受到的伤害（至少 1 点，不会完全免疫）
export function armoredDamage(amount, armor) {
  if (amount <= 0) return 0;
  return Math.max(1, Math.round(amount * (1 - armor)));
}
