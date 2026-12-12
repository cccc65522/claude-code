// 小船：放在水面上，右键坐上去，往前走就往镜头朝向划；在水上比游泳快得多，搁浅在岸上就很慢。
// 纯计算，可以在 Node 里测试。
import { AIR, isLiquid } from './blocks.js';
import { WATER_SURFACE } from './mesher.js';
import { moveAxis } from './player.js';

export const BOAT_HALF = 0.6; // 1.2 x 1.2 的盒子（转向时不用改碰撞）
export const BOAT_HEIGHT = 0.6;
export const BOAT_SPEED = 8; // 水上（比游泳 3、跑步 7.2 都快）
export const BEACHED_SPEED = 1; // 搁浅在地上
export const SINK = 0.04; // 船底在水面下多深（船板刚好盖住水面，船里看不到水）
export const SEAT = 0.25; // 坐在船里时脚底比船底高多少（镜头用）
export const MAX_BOATS = 32;
const GRAVITY = 28;
const TURN_RATE = 4; // 船头每秒最多转多少弧度去对准镜头

export function createBoat(pos, yaw = 0) {
  return { pos: [...pos], vel: [0, 0, 0], yaw, half: BOAT_HALF, height: BOAT_HEIGHT, dissolve: 0, onGround: false, afloat: false, boat: true };
}

/**
 * 能不能把船放在视线点中的这一格。hit 是视线（算上水）点中的方块。
 * 返回 { pos } 或 { error }。
 */
export function boatPlacement(world, hit, boats = []) {
  if (!hit) return { error: '小船要放在水面上' };
  const [x, y, z] = hit;
  if (!isLiquid(world.get(x, y, z))) return { error: '小船要放在水面上' };
  if (world.get(x, y + 1, z) !== AIR) return { error: '水面上被挡住了' };
  if (boats.length >= MAX_BOATS) return { error: `最多只能放 ${MAX_BOATS} 条船` };
  const pos = [x + 0.5, y + WATER_SURFACE - SINK, z + 0.5];
  if (boats.some((b) => Math.hypot(b.pos[0] - pos[0], b.pos[2] - pos[2]) < BOAT_HALF * 2)) return { error: '这里已经有一条船了' };
  return { pos };
}

// 船所在这一列的水面高度（附近没有水面就是 null）
export function waterTop(world, b) {
  const x = Math.floor(b.pos[0]);
  const z = Math.floor(b.pos[2]);
  const y0 = Math.floor(b.pos[1]);
  for (let y = y0 + 1; y >= y0 - 1; y--) {
    if (isLiquid(world.get(x, y, z)) && !isLiquid(world.get(x, y + 1, z))) return y + WATER_SURFACE;
  }
  return null;
}

/**
 * 推进一步。control: { forward, right }（有人坐着时），yaw 是坐船的人朝哪看。
 * 没人坐的船只漂着慢慢停下。
 */
export function stepBoat(world, b, dt, control = null, yaw = b.yaw) {
  const steps = Math.ceil(dt / 0.02);
  const h = dt / steps;
  for (let i = 0; i < steps; i++) step(world, b, h, control, yaw);
}

function step(world, b, dt, control, yaw) {
  const top = waterTop(world, b);
  b.afloat = top !== null && b.pos[1] <= top + 0.05 && b.pos[1] > top - 1.5;
  // 船头慢慢转向坐船的人看的方向
  if (control) {
    let d = yaw - b.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    b.yaw += Math.max(-TURN_RATE * dt, Math.min(TURN_RATE * dt, d));
  }
  const f = control ? Math.max(-0.5, Math.min(1, control.forward || 0)) : 0; // 倒退慢一点
  const speed = b.afloat ? BOAT_SPEED : BEACHED_SPEED;
  const wantX = -Math.sin(b.yaw) * f * speed;
  const wantZ = -Math.cos(b.yaw) * f * speed;
  // 水上惯性大（慢慢加速、慢慢停），地上摩擦大
  const k = Math.min(1, dt * (b.afloat ? (f ? 2.5 : 1.2) : 10));
  b.vel[0] += (wantX - b.vel[0]) * k;
  b.vel[2] += (wantZ - b.vel[2]) * k;
  if (b.afloat) b.vel[1] = (top - SINK - b.pos[1]) * 8; // 浮在水面上
  else b.vel[1] = Math.max(b.vel[1] - GRAVITY * dt, -50);
  moveAxis(world, b, 0, b.vel[0] * dt);
  moveAxis(world, b, 2, b.vel[2] * dt);
  const falling = b.vel[1] < 0;
  b.onGround = moveAxis(world, b, 1, b.vel[1] * dt) && falling;
}

// 坐在船里的人的脚底位置
export function seatPosition(b) {
  return [b.pos[0], b.pos[1] + SEAT, b.pos[2]];
}

/**
 * 下船：在船旁边找一格能站的地方（脚下是实心方块、身体两格是空的），
 * 先找岸上的，找不到就站到船上面（会掉进水里）。
 */
export function dismountSpot(world, b) {
  const bx = Math.floor(b.pos[0]);
  const by = Math.floor(b.pos[1]);
  const bz = Math.floor(b.pos[2]);
  let best = null;
  for (let dy = 1; dy >= -1; dy--) for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
    if (!dx && !dz) continue;
    const x = bx + dx;
    const y = by + dy;
    const z = bz + dz;
    if (!world.inBounds(x, y, z)) continue;
    if (!world.isSolid(x, y - 1, z) || world.get(x, y, z) !== AIR || world.get(x, y + 1, z) !== AIR) continue;
    const d = Math.hypot(dx, dz) + Math.abs(dy) * 0.5;
    if (!best || d < best.d) best = { d, pos: [x + 0.5, y, z + 0.5] };
  }
  return best ? best.pos : [b.pos[0], b.pos[1] + BOAT_HEIGHT + 0.05, b.pos[2]];
}

// ---------- 存档 ----------
const r2 = (v) => Math.round(v * 100) / 100;
export function serializeBoats(boats) {
  return boats.filter((b) => b.dissolve === 0).map((b) => [r2(b.pos[0]), r2(b.pos[1]), r2(b.pos[2]), r2(b.yaw)]);
}

export function deserializeBoats(list, world) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const e of list) {
    if (out.length >= MAX_BOATS) break;
    if (!Array.isArray(e) || e.length !== 4 || !e.every(Number.isFinite)) continue;
    const [x, y, z, yaw] = e;
    if (!world.inBounds(Math.floor(x), 0, Math.floor(z)) || y < 0 || y >= world.sizeY) continue;
    const b = createBoat([x, y, z], yaw);
    if (world.isSolid(Math.floor(x), Math.floor(y), Math.floor(z))) b.pos[1] = world.topY(Math.floor(x), Math.floor(z)) + 1;
    out.push(b);
  }
  return out;
}
