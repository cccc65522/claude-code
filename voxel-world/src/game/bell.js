// 警铃：夜影走近时自己响，告诉你夜影在哪边；手动敲一下，附近的夜影吓得往外跑几秒。

export const ALARM_RADIUS = 12; // 夜影离铃这么近就响（上下也算）
export const ALARM_COOLDOWN = 8; // 同一个铃响过以后隔几秒才会再自己响
export const HEAR_DISTANCE = 64; // 玩家离铃多远以内能听到、收到提示
export const SCARE_RADIUS = 8; // 手动敲铃吓跑多远以内的夜影
export const SCARE_SECONDS = 4;
export const RING_COOLDOWN = 1; // 手动敲铃的间隔

export const bellKey = (x, y, z) => `${x},${y},${z}`;

/**
 * 哪些铃这次该自己响。bells：铃的坐标 [[x,y,z], ...]；timers：Map 铃 → 还要冷却几秒（会更新）。
 * 返回 [{ bell, monster }]，monster 是离这个铃最近的那只。
 */
export function bellAlarms(bells, monsters, timers, dt) {
  for (const [key, t] of timers) {
    if (t - dt <= 0) timers.delete(key);
    else timers.set(key, t - dt);
  }
  const out = [];
  for (const bell of bells) {
    const key = bellKey(...bell);
    if (timers.has(key)) continue;
    const cx = bell[0] + 0.5;
    const cy = bell[1] + 0.5;
    const cz = bell[2] + 0.5;
    let best = null;
    let bestD = ALARM_RADIUS;
    for (const m of monsters) {
      if (m.dissolve > 0) continue;
      if (Math.abs(m.pos[1] - cy) > ALARM_RADIUS) continue;
      const d = Math.hypot(m.pos[0] - cx, m.pos[2] - cz);
      if (d >= bestD) continue;
      bestD = d;
      best = m;
    }
    if (!best) continue;
    timers.set(key, ALARM_COOLDOWN);
    out.push({ bell, monster: best });
  }
  return out;
}

const DIRS = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];

// 从 from 看 to 在哪个方向、多远（北是 -z，东是 +x），例如“东北边 20 格”
export function directionText(from, to) {
  const dx = to[0] - from[0];
  const dz = to[2] - from[2];
  const d = Math.round(Math.hypot(dx, dz));
  if (d < 2) return '身边';
  const angle = Math.atan2(dx, -dz); // 0 = 北，顺时针
  const i = ((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8;
  return `${DIRS[i]}边 ${d} 格`;
}

/**
 * 手动敲铃：吓跑 SCARE_RADIUS 格内的夜影（记下吓跑的时间和从哪儿跑开）。返回吓到了几只。
 */
export function scareMonsters(monsters, bell) {
  const cx = bell[0] + 0.5;
  const cz = bell[2] + 0.5;
  let n = 0;
  for (const m of monsters) {
    if (m.dissolve > 0) continue;
    if (Math.abs(m.pos[1] - bell[1] - 0.5) > SCARE_RADIUS) continue;
    if (Math.hypot(m.pos[0] - cx, m.pos[2] - cz) >= SCARE_RADIUS) continue;
    m.scared = SCARE_SECONDS;
    m.scareFrom = [cx, cz];
    n++;
  }
  return n;
}

// 被吓到的夜影往哪跑（单位向量，没被吓到是 null）。顺手倒计时。
export function scaredDirection(m, dt) {
  if (!(m.scared > 0)) return null;
  m.scared -= dt;
  const dx = m.pos[0] - m.scareFrom[0];
  const dz = m.pos[2] - m.scareFrom[1];
  const d = Math.hypot(dx, dz);
  return d > 1e-6 ? [dx / d, dz / d] : [1, 0];
}
