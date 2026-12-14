// 方块定义。id 0 是空气。tiles 是纹理图集里的格子编号（见 atlas.js）。
export const AIR = 0;
export const GRASS = 1;
export const DIRT = 2;
export const STONE = 3;
export const SAND = 4;
export const LOG = 5;
export const LEAVES = 6;
export const PLANKS = 7;
export const GLASS = 8;
export const BRICK = 9;
export const SNOW = 10;
export const BEDROCK = 11;
export const WATER = 12; // 水源
export const TORCH = 13;
export const COAL_ORE = 14;
export const IRON_ORE = 15;
export const FARMLAND = 16;
export const EGG = 17; // 圆圆鸭下的蛋，放在地上
export const BED = 18;
export const CHEST = 31;
// 门：32–47。下半 / 上半 × 关 / 开 × 4 个朝向（见 doorId）
export const DOOR_BASE = 32;
// 梯子：48–51，4 个朝向（贴在哪一面墙上）
export const LADDER_BASE = 48;
export const CACTUS = 52;
export const ICE = 53;
export const SANDSTONE = 54;
// 野花：55–57（红铃花、蓝星花、黄绒菊），长在草地上，一碰就掉
export const FLOWER_RED = 55;
export const FLOWER_BLUE = 56;
export const FLOWER_YELLOW = 57;
export const FLOWERS = [FLOWER_RED, FLOWER_BLUE, FLOWER_YELLOW];
// 彩色玻璃：58–60（红、蓝、黄），玻璃 ×4 + 一朵花
export const STAINED_RED = 58;
export const STAINED_BLUE = 59;
export const STAINED_YELLOW = 60;
// 萤火虫瓶：装着萤火虫的玻璃瓶，放在方块上面，会发光
export const FIREFLY_JAR = 61;
// 蜂箱：62–65，存的蜂蜜 0–3 格（65 装满，侧面淌着蜂蜜）。附近有花，白天蜜蜂会采蜜慢慢装满
export const HIVE_BASE = 62;
export const HIVE_STAGES = 4;
// 树苗：树叶里有时掉出来，种在草地、泥土或雪地上，过一阵长成一棵树（雪地上长成雪松）
export const SAPLING = 66;
// 篝火：放在方块上，发光、冒烟，右键烤东西（见 campfire.js）
export const CAMPFIRE = 67;
// 告示牌：68–71，4 个朝向（牌子正面朝哪边），上面能写字（见 signs.js）
export const SIGN_BASE = 68;
// 堆肥箱：72–76，攒了几层 0–3，76 = 肥料好了（见 compost.js）
export const COMPOSTER_BASE = 72;
export const COMPOST_STAGES = 5;
// 蹦床：落上去会弹起来，不会摔伤（见 player.js 的 bounce）
export const TRAMPOLINE = 77;
// 警铃：木架子上挂一口铜铃，夜影走近会自己响（见 bell.js）
export const BELL = 78;
// 宝箱：打开漂流瓶以后埋在地底下，挖开就拿到里面的东西（见 treasure.js）
export const TREASURE = 79;
// 朝向：0 = 北（-z），1 = 东（+x），2 = 南（+z），3 = 西（-x）
export const SIDES = [[0, -1], [1, 0], [0, 1], [-1, 0]];
// 小麦：27–30，四个生长阶段（30 成熟）
export const WHEAT_BASE = 27;
export const WHEAT_STAGES = 4;
// 红薯：80–83，四个生长阶段（83 成熟）。红薯自己就是种子
export const POTATO_BASE = 80;
export const CROP_STAGES = 4; // 每种庄稼都是 4 个阶段，最后一阶成熟
// 流动的水：20–26，水位 1–7（7 最满，离水源最近）
export const FLOW_BASE = 19;
export const FLOW_MAX = 7;

// 图集格子编号
export const TILE = {
  grassTop: 0,
  grassSide: 1,
  dirt: 2,
  stone: 3,
  sand: 4,
  logSide: 5,
  logTop: 6,
  leaves: 7,
  planks: 8,
  glass: 9,
  brick: 10,
  snowTop: 11,
  snowSide: 12,
  bedrock: 13,
  water: 14,
  torch: 15,
  coalOre: 16,
  stick: 17,
  coal: 18,
  ironOre: 19,
  ironIngot: 20,
  bucket: 21,
  waterBucket: 22,
  stonePickaxe: 23,
  stoneShovel: 24,
  stoneAxe: 25,
  ironPickaxe: 26,
  apple: 27,
  berries: 28,
  pie: 29,
  farmland: 30,
  wheat0: 31,
  wheat1: 32,
  wheat2: 33,
  wheat3: 34,
  seeds: 35,
  wheatItem: 36,
  bread: 37,
  stoneHoe: 38,
  rawMeat: 39,
  cookedMeat: 40,
  duckEgg: 41,
  eggPancake: 42,
  eggBlock: 43,
  bedTop: 44,
  bedSide: 45,
  chestTop: 46,
  chestSide: 47,
  doorBottom: 48,
  doorTop: 49,
  ladder: 50,
  cactusSide: 51,
  cactusTop: 52,
  ice: 53,
  sandstoneSide: 54,
  sandstoneTop: 55,
  scale: 56,
  scaleArmor: 57,
  ironArmor: 58,
  fishingRod: 59,
  rawFish: 60,
  goldfin: 61,
  cookedFish: 62,
  boat: 63,
  flowerRed: 64,
  flowerBlue: 65,
  flowerYellow: 66,
  stainedRed: 67,
  stainedBlue: 68,
  stainedYellow: 69,
  fireflyJar: 70,
  emptyJar: 71,
  hiveTop: 72,
  hiveSide: 73,
  hiveFull: 74,
  honeyJar: 75,
  sapling: 76,
  campfire: 77,
  campfireFlame: 78,
  slingshot: 79,
  pebble: 80,
  sign: 81,
  composterSide: 82,
  compost: 83,
  compostReady: 84,
  fertilizer: 85,
  trampolineTop: 86,
  trampoline: 87,
  bell: 88,
  bellIcon: 89,
  treasureTop: 90,
  treasureSide: 91,
  driftBottle: 92,
  potato0: 93, // 93–96：红薯苗的四个阶段
  sweetPotato: 97,
  roastSweetPotato: 98,
};

const all = (t) => ({ top: t, side: t, bottom: t });

export const BLOCKS = {
  [GRASS]: { name: '草方块', tiles: { top: TILE.grassTop, side: TILE.grassSide, bottom: TILE.dirt } },
  [DIRT]: { name: '泥土', tiles: all(TILE.dirt) },
  [STONE]: { name: '石头', tiles: all(TILE.stone) },
  [SAND]: { name: '沙子', tiles: all(TILE.sand) },
  [LOG]: { name: '原木', tiles: { top: TILE.logTop, side: TILE.logSide, bottom: TILE.logTop } },
  [LEAVES]: { name: '树叶', tiles: all(TILE.leaves), transparent: true },
  [PLANKS]: { name: '木板', tiles: all(TILE.planks) },
  [GLASS]: { name: '玻璃', tiles: all(TILE.glass), transparent: true },
  [BRICK]: { name: '砖块', tiles: all(TILE.brick) },
  [SNOW]: { name: '雪地', tiles: { top: TILE.snowTop, side: TILE.snowSide, bottom: TILE.dirt } },
  [BEDROCK]: { name: '基岩', tiles: all(TILE.bedrock), unbreakable: true },
  [COAL_ORE]: { name: '煤矿石', tiles: all(TILE.coalOre) },
  [IRON_ORE]: { name: '铁矿石', tiles: all(TILE.ironOre) },
  // 床：矮矮的一格，右键睡觉、设重生点
  [BED]: { name: '床', tiles: { top: TILE.bedTop, side: TILE.bedSide, bottom: TILE.planks }, transparent: true, shape: 'bed', interact: 'sleep' },
  // 箱子：右键打开存东西
  [CHEST]: { name: '箱子', tiles: { top: TILE.chestTop, side: TILE.chestSide, bottom: TILE.chestTop }, interact: 'chest' },
  // 仙人掌：长在沙子上，碰到会扎人；底下没了支撑整根倒
  [CACTUS]: { name: '仙人掌', tiles: { top: TILE.cactusTop, side: TILE.cactusSide, bottom: TILE.cactusTop }, transparent: true, shape: 'cactus' },
  // 冰：雪原里的湖面结的冰，上面很滑；挖开会变回水
  [ICE]: { name: '冰', tiles: all(TILE.ice), slippery: true },
  [SANDSTONE]: { name: '砂岩', tiles: { top: TILE.sandstoneTop, side: TILE.sandstoneSide, bottom: TILE.sandstoneTop } },
  // 野花：交叉的两片贴图，能穿过，要长在草地、泥土或耕地上
  [FLOWER_RED]: { name: '红铃花', tiles: all(TILE.flowerRed), transparent: true, passable: true, shape: 'crop', flower: true },
  [FLOWER_BLUE]: { name: '蓝星花', tiles: all(TILE.flowerBlue), transparent: true, passable: true, shape: 'crop', flower: true },
  [FLOWER_YELLOW]: { name: '黄绒菊', tiles: all(TILE.flowerYellow), transparent: true, passable: true, shape: 'crop', flower: true },
  // 彩色玻璃：和玻璃一样透光，只是带颜色
  [STAINED_RED]: { name: '红玻璃', tiles: all(TILE.stainedRed), transparent: true },
  [STAINED_BLUE]: { name: '蓝玻璃', tiles: all(TILE.stainedBlue), transparent: true },
  [STAINED_YELLOW]: { name: '黄玻璃', tiles: all(TILE.stainedYellow), transparent: true },
  [CAMPFIRE]: { name: '篝火', tiles: all(TILE.campfire), transparent: true, passable: true, shape: 'campfire', light: 13, interact: 'campfire' },
  // 蹦床：side 是背包里的图标，网格是四条腿、一圈木框和一张麦秆编的垫子
  [TRAMPOLINE]: { name: '蹦床', tiles: { top: TILE.trampolineTop, side: TILE.trampoline, bottom: TILE.planks }, transparent: true, shape: 'trampoline', bouncy: true },
  // 警铃：side 是背包里的图标；能穿过，要立在方块上
  [BELL]: { name: '警铃', tiles: { top: TILE.bell, side: TILE.bellIcon, bottom: TILE.bell }, transparent: true, passable: true, shape: 'bell', interact: 'bell' },
  // 宝箱：玩家放不了，只能挖出来
  [TREASURE]: { name: '宝箱', tiles: { top: TILE.treasureTop, side: TILE.treasureSide, bottom: TILE.treasureTop }, treasure: true },
  [SAPLING]: { name: '树苗', tiles: all(TILE.sapling), transparent: true, passable: true, shape: 'crop', sapling: true },
  [FIREFLY_JAR]: { name: '萤火虫瓶', tiles: all(TILE.fireflyJar), transparent: true, passable: true, shape: 'jar', light: 11 },
  [EGG]: { name: '鸭蛋', tiles: all(TILE.eggBlock), transparent: true, passable: true, shape: 'egg' },
  [FARMLAND]: { name: '耕地', tiles: { top: TILE.farmland, side: TILE.dirt, bottom: TILE.dirt } },
  // 水源：半透明、能穿过、能游泳；会往低处和四周流
  [WATER]: { name: '水', tiles: all(TILE.water), transparent: true, liquid: true, passable: true },
  // 火把：只能立在实心方块上，会发光
  [TORCH]: { name: '火把', tiles: all(TILE.torch), transparent: true, passable: true, shape: 'torch', light: 14 },
};

for (let honey = 0; honey < HIVE_STAGES; honey++) {
  BLOCKS[HIVE_BASE + honey] = {
    name: honey === HIVE_STAGES - 1 ? '装满蜂蜜的蜂箱' : '蜂箱',
    tiles: { top: TILE.hiveTop, side: honey === HIVE_STAGES - 1 ? TILE.hiveFull : TILE.hiveSide, bottom: TILE.planks },
    honey,
  };
}

// 小麦：交叉的两片贴图，能穿过，一碰就掉，只能长在耕地上
// 门：一块薄木板，关着挡路、开着能过；上下两半各是一个方块
for (let half = 0; half < 2; half++) {
  for (let open = 0; open < 2; open++) {
    for (let facing = 0; facing < 4; facing++) {
      BLOCKS[DOOR_BASE + half * 8 + open * 4 + facing] = {
        name: '门',
        tiles: all(half ? TILE.doorTop : TILE.doorBottom),
        transparent: true,
        passable: open === 1,
        shape: 'door',
        door: { half, open: open === 1, facing },
        interact: 'door',
      };
    }
  }
}

// 堆肥箱：没盖子的木箱子，里面的堆肥一层层变高；挡路，能站在上面
for (let level = 0; level < COMPOST_STAGES; level++) {
  BLOCKS[COMPOSTER_BASE + level] = {
    name: level === COMPOST_STAGES - 1 ? '堆好肥的堆肥箱' : '堆肥箱',
    tiles: { top: TILE.composterSide, side: TILE.composterSide, bottom: TILE.planks },
    transparent: true,
    shape: 'composter',
    compost: level,
    interact: 'compost',
  };
}

// 告示牌：一根小木桩上一块木板，能穿过，要立在方块上；右键改上面的字
for (let facing = 0; facing < 4; facing++) {
  BLOCKS[SIGN_BASE + facing] = { name: '告示牌', tiles: all(TILE.planks), transparent: true, passable: true, shape: 'sign', sign: facing, interact: 'sign' };
}

// 梯子：贴在墙上的一层，能穿过，站在上面能爬
for (let facing = 0; facing < 4; facing++) {
  BLOCKS[LADDER_BASE + facing] = { name: '梯子', tiles: all(TILE.ladder), transparent: true, passable: true, shape: 'ladder', ladder: facing };
}

for (let stage = 0; stage < WHEAT_STAGES; stage++) {
  BLOCKS[WHEAT_BASE + stage] = {
    name: stage === WHEAT_STAGES - 1 ? '成熟的小麦' : '小麦苗',
    tiles: all(TILE.wheat0 + stage),
    transparent: true,
    passable: true,
    shape: 'crop',
    stage,
  };
}

// 红薯：贴着地长的藤叶，熟了土里露出紫红色的红薯；只能长在耕地上
for (let stage = 0; stage < CROP_STAGES; stage++) {
  BLOCKS[POTATO_BASE + stage] = {
    name: stage === CROP_STAGES - 1 ? '成熟的红薯' : '红薯苗',
    tiles: all(TILE.potato0 + stage),
    transparent: true,
    passable: true,
    shape: 'crop',
    stage,
  };
}

for (let level = 1; level <= FLOW_MAX; level++) {
  BLOCKS[FLOW_BASE + level] = {
    name: '流动的水',
    tiles: all(TILE.water),
    transparent: true,
    liquid: true,
    passable: true,
    level,
  };
}

// 快捷栏里能放的方块（按 1-9、0 选择）
// 第 12 格（=）是麦种（物品 112，定义在 items.js）
export const HOTBAR = [GRASS, DIRT, STONE, SAND, LOG, PLANKS, LEAVES, GLASS, BRICK, TORCH, WATER, 112];

// 快捷栏每格对应的按键
export const HOTBAR_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '='];

export function isLiquid(id) {
  return BLOCKS[id]?.liquid === true;
}

export function isFlowing(id) {
  return id > FLOW_BASE && id <= FLOW_BASE + FLOW_MAX;
}

export function flowId(level) {
  return FLOW_BASE + level;
}

// 水位：水源 8，流动的水 1–7，其它 0
export function waterLevel(id) {
  if (id === WATER) return 8;
  return isFlowing(id) ? id - FLOW_BASE : 0;
}

// 人能不能穿过（空气、水、火把）
export function doorId(half, open, facing) {
  return DOOR_BASE + half * 8 + (open ? 4 : 0) + facing;
}

export function isDoor(id) {
  return id >= DOOR_BASE && id < DOOR_BASE + 16;
}

export function isSign(id) {
  return id >= SIGN_BASE && id < SIGN_BASE + 4;
}

export function isLadder(id) {
  return id >= LADDER_BASE && id < LADDER_BASE + 4;
}

export function isFlower(id) {
  return BLOCKS[id]?.flower === true;
}

// 花能长在什么上面
export function flowerSoil(below) {
  return below === GRASS || below === DIRT || below === FARMLAND;
}

export function isSapling(id) {
  return id === SAPLING;
}

// 树苗能种在什么上面
export function saplingSoil(below) {
  return below === GRASS || below === DIRT || below === SNOW;
}

// 小麦、野花、树苗这种一碰就掉、会被水冲走的植物
export function isPlant(id) {
  return isCrop(id) || isFlower(id) || isSapling(id);
}

export function isComposter(id) {
  return id >= COMPOSTER_BASE && id < COMPOSTER_BASE + COMPOST_STAGES;
}

export function isHive(id) {
  return id >= HIVE_BASE && id < HIVE_BASE + HIVE_STAGES;
}

export function hiveHoney(id) {
  return isHive(id) ? id - HIVE_BASE : -1;
}

export function isWheat(id) {
  return id >= WHEAT_BASE && id < WHEAT_BASE + WHEAT_STAGES;
}

export function isPotato(id) {
  return id >= POTATO_BASE && id < POTATO_BASE + CROP_STAGES;
}

export function isCrop(id) {
  return isWheat(id) || isPotato(id);
}

// 这种庄稼第 0 阶的方块 id（不是庄稼返回 -1）
export function cropBase(id) {
  if (isWheat(id)) return WHEAT_BASE;
  if (isPotato(id)) return POTATO_BASE;
  return -1;
}

export function cropStage(id) {
  return isCrop(id) ? id - cropBase(id) : -1;
}

export function isPassable(id) {
  return id === AIR || BLOCKS[id]?.passable === true;
}

export function isTransparent(id) {
  return id === AIR || BLOCKS[id]?.transparent === true;
}

// 会挡住光线、用来算环境光遮蔽的方块
export function isOpaque(id) {
  return id !== AIR && !BLOCKS[id]?.transparent;
}
