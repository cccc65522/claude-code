import { AIR, BELL, BLOCKS, CACTUS, CAMPFIRE, EGG, FIREFLY_JAR, LADDER_BASE, SAND, SIDES, TORCH, isCrop, isDoor, isHive, isPlant, isSapling, isSign } from './blocks.js';
import { fillHives } from './bees.js';
import { growCrops, growSaplingAt, growSaplings, supportedBy } from './farming.js';
import { Fluids } from './fluid.js';
import { computeLight, computeSkyLight, updateBlockLight, updateSkyLight } from './light.js';

// 把“改方块”串起来：改数据、火把失去支撑会掉、通知水流、重算光照，
// 最后告诉调用的人哪些区块需要重建网格。
export class Sim {
  constructor(world) {
    this.world = world;
    this.fluids = new Fluids(world);
    // 所有庄稼所在的格子（长大要用）
    this.crops = new Set();
    // 所有蜂箱所在的格子（攒蜂蜜、放蜜蜂要用）
    this.hives = new Set();
    // 所有树苗所在的格子（长成树要用）
    this.saplings = new Set();
    // 所有篝火所在的格子（夜影躲火、冒烟要用）
    this.campfires = new Set();
    this.bells = new Set();
    for (let i = 0; i < world.data.length; i++) {
      if (isCrop(world.data[i])) this.crops.add(i);
      else if (isHive(world.data[i])) this.hives.add(i);
      else if (isSapling(world.data[i])) this.saplings.add(i);
      else if (world.data[i] === CAMPFIRE) this.campfires.add(i);
      else if (world.data[i] === BELL) this.bells.add(i);
    }
    computeLight(world);
    computeSkyLight(world);
    // 读档后，改过的地方可能还有没流完的水
    for (const key of world.edits.keys()) {
      const [x, y, z] = key.split(',').map(Number);
      this.fluids.schedule(x, y, z);
    }
  }

  chunkKeysFor(indices, out = new Set()) {
    for (const i of indices) {
      const [x, , z] = this.world.coords(i);
      for (const [cx, cz] of this.world.affectedChunks(x, z)) out.add(`${cx},${cz}`);
    }
    return out;
  }

  /**
   * 玩家改一个方块。返回需要重建的区块（"cx,cz" 的集合），没改动返回 null。
   */
  edit(x, y, z, id) {
    const world = this.world;
    const before = world.get(x, y, z);
    if (!world.set(x, y, z, id)) return null;
    const changed = [world.index(x, y, z)];
    // 因为没了支撑而一起掉下来的东西（火把、庄稼、蛋、门、梯子），调用的人可以把它们捡回背包
    this.lastRemoved = [];
    const remove = (ax, ay, az, drop = true) => {
      const was = world.get(ax, ay, az);
      if (!world.set(ax, ay, az, AIR)) return;
      changed.push(world.index(ax, ay, az));
      this.fluids.schedule(ax, ay, az);
      if (drop) this.lastRemoved.push(was);
    };

    if (isCrop(id)) this.crops.add(world.index(x, y, z));
    else this.crops.delete(world.index(x, y, z));
    if (isHive(id)) this.hives.add(world.index(x, y, z));
    else this.hives.delete(world.index(x, y, z));
    if (isSapling(id)) this.saplings.add(world.index(x, y, z));
    else this.saplings.delete(world.index(x, y, z));
    if (id === CAMPFIRE) this.campfires.add(world.index(x, y, z));
    else this.campfires.delete(world.index(x, y, z));
    if (id === BELL) this.bells.add(world.index(x, y, z));
    else this.bells.delete(world.index(x, y, z));

    // 门的上下两半是一起的：拆掉一半，另一半也没了（只掉一扇门）
    if (isDoor(before) && !isDoor(id)) {
      const other = BLOCKS[before].door.half ? y - 1 : y + 1;
      if (isDoor(world.get(x, other, z))) remove(x, other, z, false);
    }

    // 脚下的方块没了，上面的火把、蛋、门掉下来；耕地没了，上面的庄稼也没了
    const solid = world.isSolidBlock(x, y, z);
    const above = world.get(x, y + 1, z);
    const needsFloor = above === TORCH || above === EGG || above === FIREFLY_JAR || above === CAMPFIRE || above === BELL || isSign(above) || (isDoor(above) && BLOCKS[above].door.half === 0);
    if ((needsFloor && !solid) || (isPlant(above) && !supportedBy(above, world.get(x, y, z)))) {
      remove(x, y + 1, z);
      if (isDoor(above) && isDoor(world.get(x, y + 2, z))) remove(x, y + 2, z, false);
    }
    // 仙人掌只能长在沙子或仙人掌上：底下没了，上面整根倒下
    for (let cy = y + 1; world.get(x, cy, z) === CACTUS; cy++) {
      const below = world.get(x, cy - 1, z);
      if (below === SAND || below === CACTUS) break;
      remove(x, cy, z);
    }
    // 墙没了，贴在上面的梯子掉下来
    if (!solid) {
      SIDES.forEach(([sx, sz], f) => {
        if (world.get(x - sx, y, z - sz) === LADDER_BASE + f) remove(x - sx, y, z - sz);
      });
    }
    this.fluids.schedule(x, y, z);

    const dirty = this.chunkKeysFor(changed);
    // 放下或挖掉不透明的方块也会改变光的走向：重算附近的火把光和天光（只有光变了的区块才重建）
    this.chunkKeysFor(updateBlockLight(world, x, z), dirty);
    this.chunkKeysFor(updateSkyLight(world, x, z), dirty);
    return dirty;
  }

  // 庄稼生长：返回要重建的区块，没长就是 null
  grow(rand, raining = false) {
    const dirty = new Set();
    if (this.crops.size) {
      const grown = growCrops(this.world, this.crops, rand, raining);
      this.chunkKeysFor(grown, dirty);
    }
    // 树苗长成树：树干挡住天光，要重算附近的光照
    this.lastTrees = [];
    if (this.saplings.size) {
      const { changed, trees } = growSaplings(this.world, this.saplings, rand);
      this.chunkKeysFor(changed, dirty);
      for (const [x, , z] of trees) {
        this.chunkKeysFor(updateSkyLight(this.world, x, z), dirty);
        this.chunkKeysFor(updateBlockLight(this.world, x, z), dirty);
      }
      this.lastTrees = trees;
    }
    return dirty.size ? dirty : null;
  }

  // 肥料让 (x,y,z) 的树苗马上长成树：返回要重建的区块，没长就是 null
  growSaplingNow(x, y, z, rand) {
    const changed = growSaplingAt(this.world, x, y, z, rand);
    if (!changed) return null;
    this.saplings.delete(this.world.index(x, y, z));
    const dirty = this.chunkKeysFor(changed);
    this.chunkKeysFor(updateSkyLight(this.world, x, z), dirty);
    this.chunkKeysFor(updateBlockLight(this.world, x, z), dirty);
    return dirty;
  }

  // 蜂箱攒蜂蜜：返回要重建的区块，没变就是 null
  fillHives(rand, working) {
    if (!this.hives.size) return null;
    const filled = fillHives(this.world, this.hives, rand, working);
    return filled.length ? this.chunkKeysFor(filled) : null;
  }

  // 篝火的坐标（给夜影躲火、冒烟用；水冲掉的顺手去掉）
  campfirePositions() {
    for (const i of this.campfires) if (this.world.data[i] !== CAMPFIRE) this.campfires.delete(i);
    return [...this.campfires].map((i) => this.world.coords(i));
  }

  // 警铃的坐标（水冲掉的顺手去掉）
  bellPositions() {
    for (const i of this.bells) if (this.world.data[i] !== BELL) this.bells.delete(i);
    return [...this.bells].map((i) => this.world.coords(i));
  }

  // 蜂箱的坐标（给蜜蜂用）
  hivePositions() {
    return [...this.hives].filter((i) => isHive(this.world.data[i])).map((i) => this.world.coords(i));
  }

  // 推进一步水流
  tick() {
    if (!this.fluids.busy) return null;
    const { changed, removedTorches } = this.fluids.tick();
    if (!changed.length) return null;
    const dirty = this.chunkKeysFor(changed);
    for (const i of removedTorches) {
      const [x, , z] = this.world.coords(i);
      this.chunkKeysFor(updateBlockLight(this.world, x, z), dirty);
    }
    return dirty;
  }
}

