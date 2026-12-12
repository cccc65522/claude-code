// 萤火虫：天黑以后，平原和森林的草地上方会飘起一闪一闪的萤火虫（花多的地方更多）。
// 用空瓶对着它右键就能装进瓶子里，变成能放下的萤火虫瓶（不用煤炭的小灯）。天亮就慢慢散掉，不存档。
// 纯计算，可以在 Node 里测试。
import { AIR, GRASS, isFlower } from './blocks.js';
import { skyAt } from './daynight.js';

export const MAX_FIREFLIES = 24;
export const SPAWN_RADIUS = 18; // 在玩家附近多远的范围里冒出来
export const DESPAWN_DISTANCE = 36;
export const SPAWN_TRIES = 6; // 每秒试几次
export const CATCH_REACH = 4;
export const CATCH_SIZE = 0.3; // 抓的时候以亮点为中心、半边 0.3 格的盒子
const SPEED = 0.8;

// 现在是不是萤火虫出来的时候（太阳下山以后）
export function isFireflyTime(t) {
  return skyAt(t).day < 0.3;
}

/**
 * (x, z) 这一列能不能冒萤火虫：平原或森林，地面是草，上面空着。
 * 返回萤火虫活动的地面高度（草方块上面那一格的 y），不行就是 null。花旁边几率更大（由调用的人决定）。
 */
export function groundFor(world, x, z) {
  if (!world.inBounds(x, 0, z)) return null;
  const biome = world.biomeAt(x, z);
  if (biome !== 'plains' && biome !== 'forest') return null;
  const y = world.topY(x, z);
  if (world.get(x, y, z) !== GRASS) return null;
  const above = world.get(x, y + 1, z);
  if (above !== AIR && !isFlower(above)) return null;
  return y + 1;
}

export function createFirefly(pos, rand = Math.random) {
  return {
    pos: [...pos],
    home: [...pos], // 在这附近绕来绕去
    vel: [0, 0, 0],
    target: [...pos],
    phase: rand() * Math.PI * 2, // 每只闪的节奏不一样
    rate: 1.6 + rand() * 1.4,
    dissolve: 0, // > 0 时在散掉（天亮了）
    firefly: true,
  };
}

// 亮度 0–1：大部分时间暗暗的，隔一会儿亮一下
export function glowOf(f, clock) {
  const s = Math.sin(f.phase + clock * f.rate);
  const flash = Math.max(0, s) ** 3;
  return (0.15 + 0.85 * flash) * (1 - Math.min(1, f.dissolve / 2));
}

function pickTarget(world, f, rand) {
  const x = f.home[0] + (rand() - 0.5) * 4;
  const z = f.home[2] + (rand() - 0.5) * 4;
  const ground = groundFor(world, Math.floor(x), Math.floor(z)) ?? Math.floor(f.home[1]);
  f.target = [x, ground + 0.4 + rand() * 1.8, z];
}

/**
 * 推进一步：晚上在玩家附近补充萤火虫，每只慢慢飘向附近随便一个点；
 * 天亮了就慢慢散掉，离得太远的直接去掉。
 */
export function updateFireflies(world, list, playerPos, time, dt, rand = Math.random) {
  const night = isFireflyTime(time);
  if (night && list.length < MAX_FIREFLIES) {
    for (let i = 0; i < SPAWN_TRIES; i++) {
      if (rand() > dt) continue; // 平均每秒 SPAWN_TRIES 次
      const x = Math.floor(playerPos[0] + (rand() - 0.5) * 2 * SPAWN_RADIUS);
      const z = Math.floor(playerPos[2] + (rand() - 0.5) * 2 * SPAWN_RADIUS);
      const ground = groundFor(world, x, z);
      if (ground === null) continue;
      // 花上面一定冒，普通草地只有三分之一的机会
      if (!isFlower(world.get(x, ground, z)) && rand() > 0.33) continue;
      const f = createFirefly([x + 0.5, ground + 0.5 + rand() * 1.5, z + 0.5], rand);
      pickTarget(world, f, rand);
      list.push(f);
      if (list.length >= MAX_FIREFLIES) break;
    }
  }
  for (let i = list.length - 1; i >= 0; i--) {
    const f = list[i];
    if (!night || f.dissolve > 0) f.dissolve += dt;
    const far = Math.hypot(f.pos[0] - playerPos[0], f.pos[2] - playerPos[2]) > DESPAWN_DISTANCE;
    if (far || f.dissolve >= 2) {
      list.splice(i, 1);
      continue;
    }
    const d = [f.target[0] - f.pos[0], f.target[1] - f.pos[1], f.target[2] - f.pos[2]];
    const len = Math.hypot(...d);
    if (len < 0.3) pickTarget(world, f, rand);
    const k = Math.min(1, dt * 2);
    for (let a = 0; a < 3; a++) {
      const want = len > 1e-6 ? (d[a] / len) * SPEED : 0;
      f.vel[a] += (want - f.vel[a]) * k;
    }
    const next = f.pos.map((v, a) => v + f.vel[a] * dt);
    // 不钻进方块里：撞上了就换个方向
    if (world.isSolid(Math.floor(next[0]), Math.floor(next[1]), Math.floor(next[2]))) {
      f.vel = [0, 0, 0];
      pickTarget(world, f, rand);
    } else {
      f.pos = next;
    }
  }
}
