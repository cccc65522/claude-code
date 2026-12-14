import { AIR, CROP_STAGES, DIRT, FARMLAND, GRASS, LEAVES, POTATO_BASE, SNOW, WHEAT_BASE, cropStage, isPotato, flowerSoil, isCrop, isFlower, isLiquid, isSapling, saplingSoil } from './blocks.js';
import { SEEDS, SWEET_POTATO, WHEAT } from './items.js';

// 耕种：种子种在耕地上，一步步长大；附近有水长得快。

export const WET_RADIUS = 4; // 耕地周围 4 格内有水就算湿润
export const GROW_STEP = 1; // 每隔几秒判断一次要不要长
export const GROW_CHANCE_DRY = 1 / 30;
export const GROW_CHANCE_WET = 1 / 12;

// 种什么长出什么：麦种 → 小麦，红薯 → 红薯
export const SEED_CROPS = { [SEEDS]: WHEAT_BASE, [SWEET_POTATO]: POTATO_BASE };

// 植物要靠什么托着
export function supportedBy(plant, below) {
  if (isCrop(plant)) return below === FARMLAND;
  if (isFlower(plant)) return flowerSoil(below);
  if (isSapling(plant)) return saplingSoil(below);
  return true;
}

// 对着 hit 这一格用种子：能不能种，需不需要先翻土
export function plantTarget(world, hit) {
  const [x, y, z] = hit;
  const base = world.get(x, y, z);
  if (base !== GRASS && base !== DIRT && base !== FARMLAND) {
    return { error: '种子要种在草地、泥土或耕地上' };
  }
  if (world.get(x, y + 1, z) !== AIR) return { error: '上面要空着才能种' };
  return { till: base !== FARMLAND, base: [x, y, z], above: [x, y + 1, z] };
}

// 耕地 (x,y,z) 附近（同一层和上一层，4 格以内）有没有水
export function isWet(world, x, y, z) {
  for (let dy = 0; dy <= 1; dy++) {
    for (let dz = -WET_RADIUS; dz <= WET_RADIUS; dz++) {
      for (let dx = -WET_RADIUS; dx <= WET_RADIUS; dx++) {
        if (isLiquid(world.get(x + dx, y + dy, z + dz))) return true;
      }
    }
  }
  return false;
}

/**
 * 让一批庄稼按概率长一阶。crops 是庄稼所在格子的下标集合（会顺手去掉已经不是庄稼的）。
 * 返回长了的格子下标。
 */
// raining：正在下雨（露天的庄稼淋到雨，和旁边有水一样长得快）
export function growCrops(world, crops, rand = Math.random, raining = false) {
  const grown = [];
  for (const i of crops) {
    const id = world.data[i];
    if (!isCrop(id)) {
      crops.delete(i);
      continue;
    }
    const stage = cropStage(id);
    if (stage >= CROP_STAGES - 1) continue;
    const [x, y, z] = world.coords(i);
    // 淋得到雨：头顶上什么都没有（庄稼自己就是这一列最高的方块），而且不在沙漠
    const rained = raining && world.topY(x, z) <= y && world.biomeAt?.(x, z) !== 'desert';
    const chance = rained || isWet(world, x, y - 1, z) ? GROW_CHANCE_WET : GROW_CHANCE_DRY;
    if (rand() >= chance) continue;
    world.set(x, y, z, id + 1); // 同一种庄稼的下一阶
    grown.push(i);
  }
  return grown;
}

// 收割：成熟的小麦给小麦和 1–2 颗种子，成熟的红薯给 2–4 个红薯；没熟的只把种下去的还回来
export function cropDrops(id, rand = Math.random) {
  if (!isCrop(id)) return [];
  const ripe = cropStage(id) >= CROP_STAGES - 1;
  if (isPotato(id)) return [[SWEET_POTATO, ripe ? 2 + Math.floor(rand() * 3) : 1]];
  if (!ripe) return [[SEEDS, 1]];
  return [[WHEAT, 1], [SEEDS, rand() < 0.5 ? 1 : 2]];
}

// ---------- 树苗 ----------
export const SAPLING_CHANCE = 1 / 90; // 每秒长成树的几率（平均一分半钟）
export const SAPLING_ROOM = 7; // 树苗上面要空出几格（树叶不算挡）

// 树苗 (x,y,z) 上面有没有地方长树
export function saplingRoom(world, x, y, z) {
  if (y + SAPLING_ROOM + 3 >= world.sizeY) return false;
  for (let dy = 1; dy <= SAPLING_ROOM; dy++) {
    const id = world.get(x, y + dy, z);
    if (id !== AIR && id !== LEAVES) return false;
  }
  return true;
}

// 雪地上或者雪原里的树苗长成雪松，别的地方长成圆圆的阔叶树
export function treeKind(world, x, y, z) {
  return world.get(x, y - 1, z) === SNOW || world.biomeAt?.(x, z) === 'snow' ? 'spruce' : 'tree';
}

/**
 * 让一批树苗按概率长成树。saplings 是树苗所在格子的下标集合（会顺手去掉已经不是树苗的）。
 * 长树用 world.set（算玩家改动，会存档）。返回 { changed: 改了的格子下标, trees: 长成的树的位置 [x,y,z] }。
 */
export function growSaplings(world, saplings, rand = Math.random) {
  const changed = [];
  const trees = [];
  for (const i of [...saplings]) {
    if (!isSapling(world.data[i])) {
      saplings.delete(i);
      continue;
    }
    if (rand() >= SAPLING_CHANCE) continue;
    const [x, y, z] = world.coords(i);
    const grown = growSaplingAt(world, x, y, z, rand);
    if (!grown) continue;
    changed.push(...grown);
    saplings.delete(i);
    trees.push([x, y, z]);
  }
  return { changed, trees };
}

// 让 (x,y,z) 的树苗马上长成树（头顶没地方就不长，返回 null）。返回改了的格子下标。
export function growSaplingAt(world, x, y, z, rand = Math.random) {
  if (!isSapling(world.get(x, y, z)) || !saplingRoom(world, x, y, z)) return null;
  const changed = [];
  const put = (px, py, pz, id) => {
    if (world.set(px, py, pz, id)) changed.push(world.index(px, py, pz));
  };
  const kind = treeKind(world, x, y, z);
  world.set(x, y, z, AIR); // 树干从树苗这一格长起
  changed.push(world.index(x, y, z));
  if (kind === 'spruce') world.growSpruce(x, y, z, rand, put);
  else world.growTree(x, y, z, rand, put);
  return changed;
}
