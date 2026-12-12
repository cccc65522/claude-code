// 蜜蜂和蜂箱：蜂箱放在花多的地方，白天（不下雨）蜜蜂从蜂箱飞出去，到附近的花上停一会儿再飞回来。
// 蜂箱 5 格以内的花越多，蜂蜜攒得越快；装满以后拿空瓶右键装一瓶蜂蜜。
// 蜜蜂只是看的（不伤人、不存档），蜂蜜多少存在方块本身里（HIVE_BASE + 0–3）。纯计算，可以在 Node 里测试。
import { HIVE_BASE, HIVE_STAGES, hiveHoney, isFlower, isHive } from './blocks.js';
import { skyAt } from './daynight.js';

export const HIVE_RADIUS = 5; // 蜂箱周围多远的花算数（上下 2 格）
export const MAX_COUNTED_FLOWERS = 8; // 再多也不会更快
export const HONEY_CHANCE_PER_FLOWER = 1 / 200; // 每秒、每朵花，让蜂蜜多一格的几率
export const MAX_BEES_PER_HIVE = 3;
export const BEE_RANGE = 32; // 玩家这么近的蜂箱才放蜜蜂出来
export const DESPAWN_DISTANCE = 44;
const SPEED = 2.2;

// 蜜蜂干活的时候：白天、不下雨
export function isBeeTime(t, raining = false) {
  return !raining && skyAt(t).day > 0.5;
}

// 蜂箱 (x,y,z) 附近的花，返回 [[x,y,z], ...]
export function flowersNear(world, x, y, z, radius = HIVE_RADIUS) {
  const out = [];
  for (let dy = -2; dy <= 2; dy++) {
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (isFlower(world.get(x + dx, y + dy, z + dz))) out.push([x + dx, y + dy, z + dz]);
      }
    }
  }
  return out;
}

/**
 * 蜂箱攒蜂蜜：hives 是蜂箱所在格子的下标集合（会顺手去掉已经不是蜂箱的）。
 * working = 蜜蜂在干活（白天、不下雨）。返回蜂蜜变多了的格子下标。
 */
export function fillHives(world, hives, rand = Math.random, working = true) {
  const filled = [];
  if (!working) {
    for (const i of hives) if (!isHive(world.data[i])) hives.delete(i);
    return filled;
  }
  for (const i of hives) {
    const id = world.data[i];
    if (!isHive(id)) {
      hives.delete(i);
      continue;
    }
    const honey = hiveHoney(id);
    if (honey >= HIVE_STAGES - 1) continue;
    const [x, y, z] = world.coords(i);
    const flowers = Math.min(MAX_COUNTED_FLOWERS, flowersNear(world, x, y, z).length);
    if (!flowers || rand() >= flowers * HONEY_CHANCE_PER_FLOWER) continue;
    world.set(x, y, z, HIVE_BASE + honey + 1);
    filled.push(i);
  }
  return filled;
}

// 拿空瓶对着蜂箱：装满的才能装，装完蜂箱变空。返回 { ok, reason }
export function harvestHive(world, x, y, z) {
  const id = world.get(x, y, z);
  if (!isHive(id)) return { ok: false, reason: '这不是蜂箱' };
  const honey = hiveHoney(id);
  if (honey < HIVE_STAGES - 1) {
    return { ok: false, reason: `蜂蜜还没满（${honey}/${HIVE_STAGES - 1}）：附近花越多、白天越长，攒得越快` };
  }
  return { ok: true, id: HIVE_BASE };
}

// 蜂箱的出入口：顶上正中间
function entrance(hive) {
  return [hive[0] + 0.5, hive[1] + 1.15, hive[2] + 0.5];
}

const hiveKey = (h) => `${h[0]},${h[1]},${h[2]}`;

export function createBee(hive, rand = Math.random) {
  const pos = entrance(hive);
  return {
    hive: [...hive],
    pos,
    vel: [0, 0, 0],
    target: [...pos],
    phase: 'out', // out：飞去花那里；feed：停在花上；home：飞回蜂箱
    timer: 0,
    yaw: rand() * Math.PI * 2,
    wobble: rand() * Math.PI * 2,
    dissolve: 0,
    bee: true,
  };
}

// 挑一朵花飞过去（没花就在蜂箱旁边转一圈）
function pickFlower(world, b, rand) {
  const flowers = flowersNear(world, ...b.hive);
  if (flowers.length) {
    const [x, y, z] = flowers[Math.floor(rand() * flowers.length)];
    b.target = [x + 0.5, y + 0.55, z + 0.5];
  } else {
    const e = entrance(b.hive);
    b.target = [e[0] + (rand() - 0.5) * 3, e[1] + rand() * 1.2, e[2] + (rand() - 0.5) * 3];
  }
}

/**
 * 推进一步。hives：附近蜂箱的坐标 [[x,y,z], ...]（调用的人从 Sim 里拿）。
 * 干活的时候每个蜂箱补到 1–3 只蜜蜂（花越多越多）；天黑或下雨都飞回去，进了蜂箱就消失。
 */
export function updateBees(world, bees, hives, playerPos, time, raining, dt, rand = Math.random) {
  const working = isBeeTime(time, raining);
  if (working) {
    const count = new Map();
    for (const b of bees) count.set(hiveKey(b.hive), (count.get(hiveKey(b.hive)) ?? 0) + 1);
    for (const h of hives) {
      if (Math.hypot(h[0] + 0.5 - playerPos[0], h[2] + 0.5 - playerPos[2]) > BEE_RANGE) continue;
      const have = count.get(hiveKey(h)) ?? 0;
      // 一只一只慢慢飞出来（平均每秒一只）；数花比较费事，要出来的时候才数
      if (have >= MAX_BEES_PER_HIVE || rand() >= dt) continue;
      const flowers = flowersNear(world, ...h).length;
      const want = flowers ? Math.min(MAX_BEES_PER_HIVE, 1 + Math.floor(flowers / 3)) : 1;
      if (have < want) {
        const b = createBee(h, rand);
        pickFlower(world, b, rand);
        bees.push(b);
      }
    }
  }
  for (let i = bees.length - 1; i >= 0; i--) {
    const b = bees[i];
    // 蜂箱被拆了：蜜蜂慢慢散掉
    if (!isHive(world.get(...b.hive)) || b.dissolve > 0) b.dissolve += dt;
    const far = Math.hypot(b.pos[0] - playerPos[0], b.pos[2] - playerPos[2]) > DESPAWN_DISTANCE;
    if (far || b.dissolve >= 1) {
      bees.splice(i, 1);
      continue;
    }
    if (!working && b.phase !== 'home') {
      b.phase = 'home';
      b.target = entrance(b.hive);
    }
    const d = [b.target[0] - b.pos[0], b.target[1] - b.pos[1], b.target[2] - b.pos[2]];
    const len = Math.hypot(...d);
    if (b.phase === 'feed') {
      b.timer -= dt;
      if (b.timer <= 0) {
        b.phase = 'home';
        b.target = entrance(b.hive);
      }
    } else if (len < 0.25) {
      if (b.phase === 'out') {
        b.phase = 'feed';
        b.timer = 2 + rand() * 2;
      } else if (!working) {
        bees.splice(i, 1); // 回窝了
        continue;
      } else {
        b.phase = 'out';
        pickFlower(world, b, rand);
      }
    }
    // 停在花上时只轻轻晃；飞的时候带一点左右摆
    b.wobble += dt * 9;
    const speed = b.phase === 'feed' ? 0.4 : SPEED;
    const k = Math.min(1, dt * 4);
    for (let a = 0; a < 3; a++) {
      const want = len > 1e-6 ? (d[a] / len) * Math.min(speed, len * 3) : 0;
      b.vel[a] += (want - b.vel[a]) * k;
    }
    b.vel[1] += Math.sin(b.wobble) * 0.6 * dt;
    if (Math.hypot(b.vel[0], b.vel[2]) > 0.05) b.yaw = Math.atan2(b.vel[0], b.vel[2]);
    const next = b.pos.map((v, a) => v + b.vel[a] * dt);
    // 不钻进方块：前面挡着就往上飞
    if (world.isSolid(Math.floor(next[0]), Math.floor(next[1]), Math.floor(next[2]))) {
      b.pos[1] += SPEED * dt;
      b.vel = [0, 0, 0];
    } else {
      b.pos = next;
    }
  }
}
