// 弹弓：放到快捷栏最后一格，右键把一颗石子射出去。石子沿抛物线飞，碰到实心方块就停（石子没了），
// 打中夜影或动物扣血、往后弹。石子不存档。纯计算，可以在 Node 里测试。
import { rayHitMonster } from './monsters.js';

export const SHOT_SPEED = 26; // 每秒几格
export const GRAVITY = 16;
export const MAX_LIFE = 3; // 最多飞几秒
export const PEBBLE_DAMAGE = 4;
export const COOLDOWN = 0.5; // 两发之间至少隔几秒
export const MAX_SHOTS = 16;
const STEP = 0.1; // 检查碰撞的步长（格）

export function createShot(origin, dir) {
  const len = Math.hypot(...dir) || 1;
  return { pos: [...origin], vel: dir.map((v) => (v / len) * SHOT_SPEED), life: 0 };
}

/**
 * 推进所有石子。targets：能被打中的东西（夜影、动物，带 pos/half/height/dissolve）。
 * 碰到方块、打中东西或飞太久的石子从列表里去掉。
 * 返回这一步发生的事：[{ kind: 'hit', target, pos }] / [{ kind: 'block', pos }]
 */
export function stepShots(world, shots, dt, targets = []) {
  const events = [];
  for (let i = shots.length - 1; i >= 0; i--) {
    const s = shots[i];
    s.life += dt;
    s.vel[1] -= GRAVITY * dt;
    const move = s.vel.map((v) => v * dt);
    const len = Math.hypot(...move);
    const dir = len > 1e-9 ? move.map((v) => v / len) : [0, -1, 0];
    // 这一段路上先碰到谁：东西（夜影、动物）还是方块
    const hit = len > 0 ? rayHitMonster(s.pos, dir, len, targets) : null;
    let wall = null;
    for (let d = 0; d <= Math.min(len, hit ? hit.distance : len); d += STEP) {
      const p = s.pos.map((v, a) => v + dir[a] * d);
      if (world.isSolid(Math.floor(p[0]), Math.floor(p[1]), Math.floor(p[2]))) {
        wall = { distance: d, pos: p };
        break;
      }
    }
    if (hit && (!wall || hit.distance <= wall.distance)) {
      events.push({ kind: 'hit', target: hit.monster, pos: s.pos.map((v, a) => v + dir[a] * hit.distance) });
      shots.splice(i, 1);
      continue;
    }
    if (wall) {
      events.push({ kind: 'block', pos: wall.pos });
      shots.splice(i, 1);
      continue;
    }
    s.pos = s.pos.map((v, a) => v + move[a]);
    if (s.life >= MAX_LIFE || s.pos[1] < 0) shots.splice(i, 1);
  }
  return events;
}
