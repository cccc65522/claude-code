// 篝火：放在方块上，会发光、冒烟；右键把背包里的生肉 / 生鱼 / 红薯放上去烤（不用煤炭），烤好了再右键拿走。
// 夜影怕火，离篝火太近会跑开；人站进火里会被烧。烤着的东西存档。纯计算，可以在 Node 里测试。
import { CAMPFIRE } from './blocks.js';
import { COOKED_FISH, COOKED_MEAT, GOLDFIN, RAW_FISH, RAW_MEAT, ROAST_SWEET_POTATO, SWEET_POTATO, addItem, countOf, itemName, takeItem } from './items.js';

export const COOK_SECONDS = 10;
export const MAX_SLOTS = 4; // 一堆火上最多同时烤几样
export const FEAR_RADIUS = 5; // 夜影离篝火这么近就跑开
export const BURN_DAMAGE = 1; // 站在火里每秒掉的血

// 能烤的东西 → 烤好变成什么、几份
export const COOKS = {
  [RAW_MEAT]: [COOKED_MEAT, 1],
  [RAW_FISH]: [COOKED_FISH, 1],
  [GOLDFIN]: [COOKED_FISH, 2],
  [SWEET_POTATO]: [ROAST_SWEET_POTATO, 1],
};

export const campfireKey = (x, y, z) => `${x},${y},${z}`;

export function isDone(slot) {
  return slot.t >= COOK_SECONDS;
}

/**
 * 右键篝火：有烤好的就全部拿走；没有的话，从背包里拿一样生的放上去；放满了就告诉还要等多久。
 * fires：Map(key → [{ raw, t }])。返回 { collected: [[id, n], ...] } / { added: id } / { error }。
 */
export function useCampfire(fires, key, inventory) {
  const slots = fires.get(key) ?? [];
  const done = slots.filter(isDone);
  if (done.length) {
    const collected = new Map();
    for (const s of done) {
      const [id, n] = COOKS[s.raw];
      addItem(inventory, id, n);
      collected.set(id, (collected.get(id) ?? 0) + n);
    }
    const left = slots.filter((s) => !isDone(s));
    if (left.length) fires.set(key, left);
    else fires.delete(key);
    return { collected: [...collected] };
  }
  if (slots.length >= MAX_SLOTS) {
    const wait = Math.ceil(COOK_SECONDS - Math.max(...slots.map((s) => s.t)));
    return { error: `火上放满了，${wait} 秒后第一份就烤好了` };
  }
  const raw = Object.keys(COOKS).map(Number).find((id) => countOf(inventory, id) > 0);
  if (raw === undefined) {
    if (slots.length) {
      const wait = Math.ceil(COOK_SECONDS - Math.max(...slots.map((s) => s.t)));
      return { error: `还在烤，${wait} 秒后好` };
    }
    return { error: '背包里没有能烤的：生肉、生鱼、金鳍鱼、红薯' };
  }
  takeItem(inventory, raw);
  fires.set(key, [...slots, { raw, t: 0 }]);
  return { added: raw };
}

// 推进烤东西的进度
export function stepCampfires(fires, dt) {
  for (const slots of fires.values()) for (const s of slots) s.t = Math.min(COOK_SECONDS, s.t + dt);
}

// 篝火被拆了：火上的东西（生的、熟的）都回到背包。返回回来了几样
export function emptyCampfireInto(fires, key, inventory) {
  const slots = fires.get(key) ?? [];
  fires.delete(key);
  for (const s of slots) {
    if (isDone(s)) addItem(inventory, ...COOKS[s.raw]);
    else addItem(inventory, s.raw);
  }
  return slots.length;
}

// 状态栏上的说明：火上烤着什么
export function describeCampfire(slots) {
  if (!slots?.length) return '空着，右键放上生肉、生鱼或红薯';
  return slots.map((s) => `${itemName(s.raw)}${isDone(s) ? '（好了）' : `（${Math.ceil(COOK_SECONDS - s.t)} 秒）`}`).join('、');
}

/**
 * 夜影要不要躲火：pos 离最近的篝火不到 FEAR_RADIUS 格时，返回往外跑的水平方向（单位向量），不然 null。
 * fires：篝火的坐标 [[x,y,z], ...]。
 */
export function fleeDirection(pos, fires) {
  let best = null;
  let bestD = FEAR_RADIUS;
  for (const [x, y, z] of fires) {
    if (Math.abs(y + 0.5 - pos[1]) > FEAR_RADIUS) continue;
    const dx = pos[0] - (x + 0.5);
    const dz = pos[2] - (z + 0.5);
    const d = Math.hypot(dx, dz);
    if (d >= bestD) continue;
    bestD = d;
    best = d > 1e-6 ? [dx / d, dz / d] : [1, 0];
  }
  return best;
}

export function serializeCampfires(fires) {
  const out = {};
  for (const [key, slots] of fires) if (slots.length) out[key] = slots.map((s) => [s.raw, Math.round(s.t * 10) / 10]);
  return out;
}

// 读档：只留下世界里确实还是篝火的位置，和认识的生食
export function deserializeCampfires(raw, world) {
  const fires = new Map();
  if (!raw || typeof raw !== 'object') return fires;
  for (const [key, list] of Object.entries(raw)) {
    const parts = key.split(',').map(Number);
    if (parts.length !== 3 || !parts.every(Number.isInteger)) continue;
    if (world.get(...parts) !== CAMPFIRE || !Array.isArray(list)) continue;
    const slots = [];
    for (const item of list.slice(0, MAX_SLOTS)) {
      if (!Array.isArray(item) || !COOKS[item[0]]) continue;
      const t = Number(item[1]);
      slots.push({ raw: item[0], t: Number.isFinite(t) ? Math.max(0, Math.min(COOK_SECONDS, t)) : 0 });
    }
    if (slots.length) fires.set(campfireKey(...parts), slots);
  }
  return fires;
}
