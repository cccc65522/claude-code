// Challenge levels. Each level is a scene of locked objects with one ball (tag 'ball'); the player adds a few
// shapes and joints so that the ball ends up inside the goal for a second.
//
// Every level ships with a reference solution. The unit tests run each solution through the physics engine and
// check it wins, check that doing nothing loses, and check that nudging the solution a little still wins. Because
// the engine is deterministic across browsers, a solution that passes in Node passes on an iPhone too.
//
// tools: which tools are available. limits: {shapes, pins, motors, ropes, springs, welds, portals, planets}.
// bounds (optional): the ball leaving this rectangle loses at once (for levels without a floor, like space).

import { SceneBuilder, ropePieces, localOf } from './build.js';
import { waterBlock } from './fluid.js';

const BALL = { m: 'wood', col: '#e5484d', tag: 'ball', lock: true };
const L = { lock: true };
const S = { lock: true, fixed: true, m: 'stone' };

// Player shapes for solutions, written like the editor creates them.
const user = () => new SceneBuilder();

// A rope in a solution, the same way the rope tool makes one. a, b: level body index, 'uN' for the player's
// N-th body, or −1 for the background.
function userRope(scene, u, joints, a, p1, b, p2) {
  const spec = r => (r === -1 ? null : typeof r === 'string' ? u.bodies[Number(r.slice(1))] : scene.bodies[r]);
  const pieces = ropePieces(p1, p2);
  const base = u.bodies.length;
  const rid = 1 + joints.filter(j => j.t === 'rope').length;
  for (const s of pieces.bodies) { s.rid = rid; u.bodies.push(s); }
  const ref = r => (r === 'start' ? a : r === 'end' ? b : 'u' + (base + r));
  for (const j of pieces.joints) {
    const A = ref(j.a), B = ref(j.b);
    if (j.t === 'pin') {
      joints.push({ t: 'pin', a: A, b: B, la: localOf(spec(A), j.p.x, j.p.y), lb: localOf(spec(B), j.p.x, j.p.y), ref: Math.round(((spec(B)?.a || 0) - (spec(A)?.a || 0)) * 1e4) / 1e4, rope: j.rope });
    } else {
      joints.push({ t: 'rope', a: A, b: B, la: localOf(spec(A), j.pa.x, j.pa.y), lb: localOf(spec(B), j.pb.x, j.pb.y), len: j.len, rid });
    }
  }
}

export const LEVELS = [
  {
    id: 'bridge',
    name: '搭桥',
    hint: '小球会从坡上滚下来，掉进坑里。画一块木板搭在坑上。',
    tools: ['draw', 'box'],
    limits: { shapes: 2 },
    time: 15,
    view: { x: -1.5, y: 3, w: 22, h: 8 },
    goal: { x: 6, y: 2.4, w: 2.4, h: 1.6 },
    noDraw: [{ x: -7.5, y: 5.5, w: 7, h: 5 }, { x: 5.5, y: 3, w: 5, h: 3 }],
    build() {
      const b = new SceneBuilder();
      b.poly([[-12, -6], [-2, -6], [-2, 2], [-4, 2], [-9, 5], [-12, 5]], S);
      b.poly([[1.5, -6], [8.5, -6], [8.5, 4], [7.5, 4], [7.5, 1.6], [1.5, 2]], S);
      b.ball(-8.7, 5.55, 0.35, BALL);
      return b.scene();
    },
    solution() {
      const u = user();
      u.line([[-2.6, 2.25], [2.2, 2.25]], 0.2, { m: 'wood' });
      return { bodies: u.bodies, joints: [] };
    }
  },
  {
    id: 'stop',
    name: '刹车',
    hint: '这次是个铁球，平台又是冰做的。放一个够重的东西挡住它——试试别的材料。',
    tools: ['box', 'circle', 'draw'],
    limits: { shapes: 1 },
    time: 15,
    view: { x: -2, y: 3.5, w: 22, h: 9 },
    goal: { x: 5.2, y: 1.8, w: 3.6, h: 1.6 },
    noDraw: [{ x: -6, y: 6, w: 10, h: 8 }, { x: 9.5, y: 3, w: 5, h: 10 }],
    build() {
      const b = new SceneBuilder();
      b.poly([[-12, -4], [-1, -4], [-1, 1], [-11, 7], [-12, 7]], S);
      b.box(3.5, -1.5, 9, 5, { ...S, m: 'ice' });
      b.ball(-10.4, 7.0, 0.4, { ...BALL, m: 'metal' });
      return b.scene();
    },
    solution() {
      const u = user();
      u.box(6.2, 2.0, 1.2, 1.4, { m: 'metal' });
      return { bodies: u.bodies, joints: [] };
    }
  },
  {
    id: 'seesaw',
    name: '跷跷板',
    hint: '在跷跷板翘起的那头上方画一个重东西，让它砸下去，把小球抛上右边的高台。',
    tools: ['box', 'circle', 'draw'],
    limits: { shapes: 1 },
    time: 15,
    view: { x: 6, y: 5, w: 22, h: 11 },
    goal: { x: 11.6, y: 4.9, w: 5.4, h: 1.8 },
    noDraw: [{ x: -2, y: 2.5, w: 3, h: 5 }, { x: 11.5, y: 6, w: 8, h: 8 }],
    build() {
      const b = new SceneBuilder();
      b.box(0, -0.5, 60, 1, S);
      const stand = b.poly([[-0.6, 0], [0.6, 0], [0, 1.3]], S);
      const th = Math.asin(1.3 / 3.05), c = Math.cos(th), s = Math.sin(th);
      const at = (lx, ly) => [lx * c - ly * s, 1.4 + lx * s + ly * c];
      const plank = b.box(0, 1.4, 6, 0.2, { ...L, m: 'wood', a: th });
      b.pin(stand, plank, 0, 1.4);
      const [sx, sy] = at(-2.9, 0.35);
      const stop = b.box(sx, sy, 0.2, 0.5, { ...L, m: 'wood', a: th });
      b.weld(plank, stop, ...at(-2.9, 0.1));
      const [bx, by] = at(-2.45, 0.46);
      b.ball(bx, by, 0.35, BALL);
      b.poly([[8.5, 0], [14.5, 0], [14.5, 4], [8.5, 4]], S);
      b.box(14.9, 4, 0.8, 8, S);
      return b.scene();
    },
    solution() {
      const u = user();
      u.box(2.4, 8.5, 1.2, 1.2, { m: 'metal' });
      return { bodies: u.bodies, joints: [] };
    }
  },
  {
    id: 'domino',
    name: '多米诺',
    hint: '推倒第一块骨牌，最后一块会把小球推下台子。在左边的坡上画个能滚的东西。',
    tools: ['circle', 'box', 'draw'],
    limits: { shapes: 1 },
    time: 15,
    view: { x: -4, y: 3.5, w: 16, h: 8 },
    goal: { x: 1.5, y: 0.8, w: 2.2, h: 1.4 },
    noDraw: [{ x: -2.8, y: 5, w: 6.4, h: 4 }, { x: 2, y: 2.5, w: 4, h: 5 }],
    build() {
      const b = new SceneBuilder();
      b.box(0, -0.5, 40, 1, S);
      b.poly([[-11, 0], [0.3, 0], [0.3, 3], [-6.2, 3], [-6.2, 4.3], [-9, 6], [-11, 6]], S);
      for (let i = 0; i < 6; i++) b.box(-5.5 + i * 0.8, 3.7, 0.25, 1.4, { ...L, m: 'wood', col: ['#4f9de0', '#4cb7a5', '#8fcf5f', '#f7c948', '#f39c4a', '#c86fd0'][i] });
      b.box(-0.55, 3.4, 0.3, 0.8, S);
      b.ball(-0.55, 4.15, 0.35, BALL);
      b.box(5, -0.5, 14, 1, S);
      b.line([[0.4, 0.1], [2.8, 0.1], [2.9, 1.8]], 0.2, S);
      return b.scene();
    },
    solution() {
      const u = user();
      u.ball(-8.4, 6.6, 0.4, { m: 'stone' });
      return { bodies: u.bodies, joints: [] };
    }
  },
  {
    id: 'balloon',
    name: '升空',
    hint: '画一个气球材料的圆，再用绳子把它和小球连起来。',
    tools: ['circle', 'draw', 'rope'],
    limits: { shapes: 1, ropes: 1 },
    time: 15,
    view: { x: 0, y: 5.3, w: 10, h: 12 },
    goal: { x: 0, y: 8.5, w: 3.6, h: 3.4 },
    noDraw: [{ x: 0, y: 9.5, w: 4.6, h: 2.6 }],
    build() {
      const b = new SceneBuilder();
      b.box(0, -0.5, 30, 1, S);
      b.box(-1.5, 1, 0.4, 2, S);
      b.box(1.5, 1, 0.4, 2, S);
      b.line([[-2, 8.6], [-2, 10.6], [2, 10.6], [2, 8.6]], 0.3, S);
      b.ball(0, 0.35, 0.35, BALL);
      return b.scene();
    },
    solution() {
      const u = user(), joints = [];
      u.ball(0, 2.6, 0.9, { m: 'balloon' });
      userRope(this.scene, u, joints, 4, { x: 0, y: 0.68 }, 'u0', { x: 0, y: 1.72 });
      return { bodies: u.bodies, joints };
    }
  },
  {
    id: 'nails',
    name: '钉住',
    hint: '小球会直直掉下去。画一条斜坡，用两颗钉子把它钉在背景上。',
    tools: ['draw', 'box', 'pin'],
    limits: { shapes: 1, pins: 2 },
    time: 15,
    view: { x: 0.5, y: 5.5, w: 19, h: 14 },
    goal: { x: 6.4, y: 0, w: 2.8, h: 1.4 },
    noDraw: [{ x: -6.4, y: 9.5, w: 2.4, h: 4 }, { x: 4, y: 1.5, w: 10, h: 3 }],
    build() {
      const b = new SceneBuilder();
      b.poly([[-3, -2], [8.6, -2], [8.6, 2.4], [7.8, 2.4], [7.8, -0.7], [5, -0.7], [5, 0], [-3, 0]], S);
      b.box(-7.1, 10, 0.2, 3, S);
      b.box(-5.7, 10, 0.2, 3, S);
      b.ball(-6.4, 10.6, 0.35, BALL);
      return b.scene();
    },
    solution() {
      const u = user();
      const ramp = u.line([[-7.4, 7.2], [-1.6, 3.4]], 0.2, { m: 'wood' });
      const s = u.bodies[ramp];
      const joints = [[-6.6, 6.67], [-2.4, 3.92]].map(([x, y]) => ({ t: 'pin', a: -1, b: 'u0', la: localOf(null, x, y), lb: localOf(s, x, y), ref: 0 }));
      return { bodies: u.bodies, joints };
    }
  },
  {
    id: 'car',
    name: '造车',
    hint: '画车身和两个轮子（轮子和车身要叠在一起），再用马达工具点轮子中心。车头做低一点，不然车会从球上压过去。',
    tools: ['box', 'circle', 'draw', 'motor'],
    limits: { shapes: 4, motors: 2 },
    time: 20,
    view: { x: 0, y: 0.5, w: 25, h: 8 },
    goal: { x: 9.6, y: -1.0, w: 2.8, h: 2.0 },
    noDraw: [{ x: 5.5, y: 3, w: 14, h: 8 }],
    build() {
      const b = new SceneBuilder();
      b.poly([[-12, -3], [8.2, -3], [8.2, 0], [-12, 0]], S);
      b.box(9.6, -2.5, 3, 1, S);
      b.box(11.3, -0.5, 0.4, 5, S);
      b.ball(0, 0.4, 0.4, BALL);
      return b.scene();
    },
    solution() {
      const u = user();
      // a chassis with a low bumper in front, so the car pushes the ball instead of climbing over it
      const chassis = u.poly([[-5.4, 0.35], [-2.4, 0.35], [-2.4, 0.1], [-2.0, 0.1], [-2.0, 1.0], [-5.4, 0.85]], { m: 'wood' });
      const w1 = u.ball(-4.6, 0.5, 0.5, { m: 'rubber' });
      const w2 = u.ball(-3.0, 0.5, 0.5, { m: 'rubber' });
      const joints = [w1, w2].map(w => ({ t: 'pin', a: 'u' + chassis, b: 'u' + w, la: localOf(u.bodies[chassis], u.bodies[w].x, 0.5), lb: [0, 0], ref: 0, motor: { s: -6, t: 60 } }));
      return { bodies: u.bodies, joints };
    }
  },
  {
    id: 'trampoline',
    name: '蹦床',
    hint: '画一块向右下斜的板，用两根弹簧把它吊在背景上，让小球弹过墙。木头弹不高，试试橡胶。',
    tools: ['draw', 'box', 'spring'],
    limits: { shapes: 1, springs: 2 },
    time: 15,
    view: { x: 1, y: 6.5, w: 16, h: 14 },
    goal: { x: 3.8, y: 0.8, w: 6.4, h: 1.6 },
    noDraw: [{ x: 3.5, y: 5, w: 9, h: 12 }, { x: -4, y: 11.5, w: 2, h: 3.4 }],
    build() {
      const b = new SceneBuilder();
      b.box(-0.5, -0.5, 18, 1, S);
      b.box(0, 1.3, 0.4, 2.6, S);
      b.box(7.2, 3, 0.4, 6, S);
      b.box(-4.7, 11.5, 0.2, 3, S);
      b.box(-3.3, 11.5, 0.2, 3, S);
      b.ball(-4, 12, 0.35, BALL);
      return b.scene();
    },
    solution() {
      const u = user();
      const p = u.line([[-5.5, 3.6], [-2.5, 2.4]], 0.2, { m: 'rubber' });
      const s = u.bodies[p];
      const joints = [[-4.9, 3.36], [-3.1, 2.64]].map(([x, y]) => ({ t: 'spring', a: -1, b: 'u0', la: localOf(null, x, y + 2.5), lb: localOf(s, x, y), len: 2.5, hz: 3, z: 0.1 }));
      return { bodies: u.bodies, joints };
    }
  },
  {
    id: 'pendulum',
    name: '摆锤',
    hint: '在左上方画一个重物，用绳子把它挂到小球上方的背景上。松手后它会荡下来撞球。',
    tools: ['circle', 'box', 'draw', 'rope'],
    limits: { shapes: 1, ropes: 1 },
    time: 15,
    view: { x: 2, y: 5, w: 16, h: 11 },
    goal: { x: 6.4, y: 0.9, w: 3.2, h: 1.8 },
    noDraw: [{ x: 4, y: 4.2, w: 9, h: 8.4 }],
    build() {
      const b = new SceneBuilder();
      b.box(0, -0.5, 30, 1, S);
      b.box(2.2, 1.6, 2.4, 3.2, S);
      b.ball(2.6, 3.55, 0.35, BALL);
      b.line([[8.2, 2.4], [8.1, 0.1]], 0.2, S);
      return b.scene();
    },
    solution() {
      const u = user(), joints = [];
      u.ball(-3.0, 8.6, 0.6, { m: 'metal' });
      userRope(this.scene, u, joints, -1, { x: 1.6, y: 8.6 }, 'u0', { x: -2.4, y: 8.6 });
      return { bodies: u.bodies, joints };
    }
  }
];

// The bucket seesaw (level 10), built level and then tipped so its right end rests on the ground.
const PIVOT = { x: 0, y: 1.32 };
const WEIGHT_W = 2.6;
const WATER_H = 2.2;
const TILT = -Math.asin((PIVOT.y - 0.12) / 4);
function tipped(x, y) {
  const c = Math.cos(TILT), s = Math.sin(TILT), dx = x - PIVOT.x, dy = y - PIVOT.y;
  return [PIVOT.x + c * dx - s * dy, PIVOT.y + s * dx + c * dy];
}

LEVELS.push({
  id: 'bucket',
  name: '水桶',
  hint: '往左边的桶里倒水，水够重，跷跷板就会把右边的小球抬进星星框。可桶的左壁底下有道缝，水会漏光——先把它挡住。',
  tools: ['box', 'draw', 'water'],
  limits: { shapes: 1, water: 250 },
  time: 20,
  view: { x: -0.5, y: 2.8, w: 15, h: 8 },
  goal: { x: 3.4, y: 2.5, w: 1.8, h: 1.4 },
  noDraw: [{ x: 1, y: 2.4, w: 9, h: 4.8 }],
  build() {
    const b = new SceneBuilder();
    b.box(0, -0.5, 30, 1, S);
    b.poly([[-0.5, 0], [0.5, 0], [0, 1.15]], S);
    const at = (x, y) => tipped(x, y);
    const line = (pts, opt) => b.line(pts.map(p => at(...p)), 0.16, { ...L, ...opt });
    // the plank runs on past the pivot's left side to be the bucket's floor
    const plank = b.box(...at(-1, 1.32), 10, 0.24, { ...L, m: 'wood', a: TILT });
    // the pivot only lets the plank turn from resting on its right end to a little past level
    b.pin(-1, plank, ...at(0, 1.32), { lim: [-0.05, Math.round((0.15 - TILT) * 1e4) / 1e4] });
    // the bucket: a right wall, and a left wall that stops short of the floor — that gap is the leak
    const right = line([[-4.05, 1.44], [-4.05, 3.3]], { m: 'wood' });
    const left = line([[-5.9, 2.2], [-5.9, 3.3]], { m: 'wood' });
    b.weld(plank, right, ...at(-4.05, 1.44));
    b.weld(plank, left, ...at(-5.9, 2.2));
    // the cradle with the ball, and a metal counterweight
    const cradle = line([[3.05, 2.45], [3.05, 1.52], [3.95, 1.52], [3.95, 2.45]], { m: 'wood' });
    b.weld(plank, cradle, ...at(3.5, 1.44));
    const weight = b.box(...at(1.7, 1.84), WEIGHT_W, 0.8, { ...L, m: 'metal', a: TILT });
    b.weld(plank, weight, ...at(1.7, 1.44));
    b.ball(...at(3.5, 1.9), 0.3, BALL);
    return b.scene();
  },
  solution() {
    const u = user();
    // a block against the gap, taller than it: the water presses it onto the opening
    const [px, py] = tipped(-5.55, 2.06);
    u.box(px, py, 0.5, 1.2, { m: 'wood', a: Math.round(TILT * 1e4) / 1e4 });
    const [wx, wy] = tipped(-5, 3.6);
    return { bodies: u.bodies, joints: [], water: waterBlock(wx - 0.85, wy - 0.5, wx + 0.85, wy + WATER_H) };
  }
});

LEVELS.push({
  id: 'window',
  name: '破窗',
  hint: '小球被一块玻璃托着。在左边画个重东西砸下去，把玻璃砸碎。',
  tools: ['box', 'circle', 'draw'],
  limits: { shapes: 1 },
  time: 15,
  view: { x: 0, y: 3.5, w: 14, h: 9 },
  goal: { x: 1.15, y: 0.7, w: 2.6, h: 1.4 },
  noDraw: [{ x: 2.2, y: 5.6, w: 5.6, h: 5.6 }, { x: 1.15, y: 1, w: 3.6, h: 2 }],
  build() {
    const b = new SceneBuilder();
    b.box(0, -0.5, 30, 1, S);
    b.box(-2.3, 1.5, 0.3, 3, S);
    b.box(3.3, 1.5, 0.3, 3, S);
    b.line([[-0.25, 1.5], [-0.25, 0.1], [2.55, 0.1], [2.55, 1.5]], 0.16, S);
    b.box(0.5, 3.1, 5.3, 0.2, { ...S, m: 'glass' });
    b.ball(1.3, 3.55, 0.35, BALL);
    return b.scene();
  },
  solution() {
    const u = user();
    u.box(-1.2, 6, 0.9, 0.9, { m: 'stone' });
    return { bodies: u.bodies, joints: [] };
  }
});

LEVELS.push({
  id: 'beam',
  name: '光路',
  win: 'beam',
  allowFixed: true,
  hint: '让激光照进右上方的感光器，照满 1 秒。墙挡住了直路：画两块金属当镜子，勾选「固定」让它们停在空中。',
  tools: ['box', 'draw'],
  limits: { shapes: 2 },
  time: 10,
  view: { x: -0.5, y: 3.6, w: 15, h: 8.6 },
  goal: { x: 4.5, y: 6, w: 1, h: 1 },
  noDraw: [{ x: -1, y: 2.3, w: 1.6, h: 4.6 }, { x: 4.5, y: 3, w: 4, h: 6 }],
  build() {
    const b = new SceneBuilder();
    b.box(0, -0.5, 30, 1, S);
    b.box(-1, 2.2, 0.4, 4.4, S);
    b.add({ shape: { t: 'box', w: 0.6, h: 0.26 }, x: -6, y: 1.2, a: 0, m: 'metal', tag: 'laser', beam: 'red', fixed: true, col: '#3a3f4a', lock: true });
    b.box(5.6, 6, 0.3, 1.6, S);
    return b.scene();
  },
  solution() {
    const u = user();
    // two fixed mirrors at 45°: up, then right over the wall
    u.box(-4, 1.2, 1.2, 0.1, { m: 'metal', fixed: true, a: 0.7854 });
    u.box(-4, 6, 1.2, 0.1, { m: 'metal', fixed: true, a: 0.7854 });
    return { bodies: u.bodies, joints: [] };
  }
});

LEVELS.push({
  id: 'fuse',
  name: '引火',
  hint: '左边的火把烧完之前，把火引到托着小球的木板上：木头碰到火就会着。小球是石头做的，烧不着。',
  tools: ['box', 'draw'],
  limits: { shapes: 1 },
  time: 20,
  view: { x: -0.5, y: 3, w: 14, h: 8 },
  goal: { x: 2.5, y: 0.7, w: 2, h: 1.4 },
  build() {
    const b = new SceneBuilder();
    b.box(0, -0.5, 30, 1, S);
    b.box(-4, 1.5, 1.2, 3, S); // the torch's pedestal
    b.box(-4, 3.35, 0.7, 0.7, { lock: true, m: 'wood', burn: true });
    b.box(1.2, 1.5, 0.4, 3, S);
    b.box(3.8, 1.5, 0.4, 3, S);
    b.box(2.5, 3.125, 3, 0.25, { lock: true, m: 'wood' });
    b.ball(2.5, 3.55, 0.3, { ...BALL, m: 'stone' });
    return b.scene();
  },
  solution() {
    const u = user();
    // a long stick from the top of the torch to the end of the plank: a fuse
    const x0 = -4.2, y0 = 3.87, x1 = 1.6, y1 = 3.42;
    u.box((x0 + x1) / 2, (y0 + y1) / 2, Math.hypot(x1 - x0, y1 - y0), 0.2, { m: 'wood', a: Math.atan2(y1 - y0, x1 - x0) });
    return { bodies: u.bodies, joints: [] };
  }
});

LEVELS.push({
  id: 'gate',
  name: '磁门',
  allowFixed: true,
  hint: '铁门只能往左开，木球推不动它。放一块磁铁把门吸开：磁铁只吸金属，不吸木头。记得勾选「固定」，不然磁铁会掉下去。',
  tools: ['magnet'],
  limits: { shapes: 1 },
  time: 12,
  view: { x: -0.5, y: 2.6, w: 14, h: 7 },
  goal: { x: 3, y: 0.6, w: 2, h: 1.2 },
  build() {
    const b = new SceneBuilder();
    b.box(0, -0.5, 30, 1, S);
    b.poly([[-7, 0], [-2, 0], [-7, 2]], S); // the ramp
    b.ball(-6.3, 2.05, 0.3, BALL);
    b.box(0, 4.15, 0.4, 3.7, S); // the wall the gate hangs from
    b.box(0, 1.3, 0.14, 1.7, { lock: true, m: 'metal' }); // the iron gate…
    b.pin(-1, 4, 0, 2.05); // …on a hinge at its top
    b.ball(0.17, 0.75, 0.08, S); // a stop: the gate can't swing to the right
    b.box(4.3, 0.6, 0.4, 1.2, S);
    return b.scene();
  },
  solution() {
    const u = user();
    // a fixed magnet up and to the left of the gate: it swings the gate up, and the ball rolls under both
    u.add({ shape: { t: 'box', w: 1.2, h: 0.36 }, x: -1.3, y: 1.9, a: 0, m: 'metal', tag: 'magnet', mag: 1, fixed: true });
    return { bodies: u.bodies, joints: [] };
  }
});

LEVELS.push({
  id: 'blast',
  name: '炸柱',
  hint: '石柱撑着翻板，小球在翻板上。激光照到炸药就会把它点着：在光路上放一块炸药（选「炸药」材料），离石柱近一点，把它炸倒，小球就掉进下面的框里。',
  tools: ['box', 'draw'],
  limits: { shapes: 1 },
  time: 12,
  view: { x: -0.5, y: 2.6, w: 14, h: 7 },
  goal: { x: -0.9, y: 0.6, w: 1.8, h: 1.2 },
  build() {
    const b = new SceneBuilder();
    b.box(0, -0.5, 30, 1, S);
    b.box(-3.75, 2.6, 0.7, 0.8, S); // the trapdoor's hinge block (the laser shines underneath)
    const door = b.box(-1.7, 3.1, 3.4, 0.2, { lock: true });
    b.pin(-1, door, -3.3, 3.1);
    b.box(-0.25, 1.5, 0.3, 3, { lock: true, m: 'stone' }); // the pillar holding it up
    b.ball(-0.9, 3.5, 0.3, { ...BALL, m: 'stone' }); // stone, so the laser can't set it alight
    b.box(-1.25, 3.25, 0.1, 0.1, { lock: true }); // a chock so the ball waits
    b.add({ shape: { t: 'box', w: 0.6, h: 0.24 }, x: -6.2, y: 0.45, a: 0, m: 'metal', tag: 'laser', beam: 'red', fixed: true, lock: true });
    return b.scene();
  },
  solution() {
    const u = user();
    u.box(-0.75, 0.3, 0.6, 0.6, { m: 'tnt' });
    return { bodies: u.bodies, joints: [] };
  }
});

LEVELS.push({
  id: 'portal',
  name: '穿墙',
  hint: '小球关在一个封死的竖井里，井底有一个传送门，可它还没有另一头。放一个传送门和它连上：小球掉进井底的门，就从你放的门里原速飞出来。贴着斜坡点一下，门就开在坡面上，小球会斜着飞出去。',
  tools: ['portal'],
  limits: { portals: 1 },
  time: 10,
  view: { x: 2, y: 3.6, w: 21, h: 9 },
  goal: { x: 10, y: 0.85, w: 1.7, h: 1.3 },
  noDraw: [{ x: 8.75, y: 4.5, w: 10.5, h: 9 }],
  build() {
    const b = new SceneBuilder();
    b.box(0, -0.5, 40, 1, S);
    // the sealed shaft, the ball at the top and the portal at the bottom
    b.box(-7.15, 3.5, 0.3, 7, S);
    b.box(-4.85, 3.5, 0.3, 7, S);
    b.box(-6, 7.15, 2.6, 0.3, S);
    b.portal(-6, 0.01, 0, 1, 1.4, L);
    b.ball(-6, 5.6, 0.3, { ...BALL, m: 'stone' });
    // a slope to launch from, and the basket
    b.poly([[-2.6, 0], [-0.4, 0], [-2.6, 2.2]], S);
    b.box(9.05, 0.7, 0.2, 1.4, S);
    b.box(10.95, 0.7, 0.2, 1.4, S);
    return b.scene();
  },
  solution() {
    const u = user();
    const n = Math.SQRT1_2;
    u.add({ shape: { t: 'box', w: 1.4, h: 0.16 }, x: -1.5 + n * 0.01, y: 1.1 + n * 0.01, a: -Math.PI / 4, m: 'stone', tag: 'portal', pid: 1, fixed: true });
    return { bodies: u.bodies, joints: [] };
  }
});

LEVELS.push({
  id: 'slingshot',
  name: '引力弹弓',
  hint: '这里是失重的太空，小球正往右飘，直直撞向一个黑洞。放一颗星球把它的路拉弯，让它落到右上方的蓝色星球上。星球离小球的路越近，拉得越狠；从中心往外拖可以放大星球。',
  tools: ['planet'],
  limits: { planets: 1 },
  time: 14,
  view: { x: -1, y: 0, w: 22, h: 12 },
  bounds: { x: -1, y: 0, w: 36, h: 24 }, // drifting out here means it's gone for good
  goal: { x: 6, y: 2.5, w: 4.4, h: 4.4 },
  build() {
    const b = new SceneBuilder();
    b.ball(-9, -3, 0.3, { ...BALL, v: [2.5, 0] });
    b.hole(6, -3.5, 0.25, { ...L, fixed: true });
    b.planet(6, 2.5, 1.4, 10, { ...L, fixed: true, col: '#4f9de0' }); // home
    return b.scene({ g: [0, 0] });
  },
  solution() {
    const u = user();
    u.planet(-5.5, 0.4, 1, 10, { fixed: true });
    return { bodies: u.bodies, joints: [] };
  }
});

function prepare(l) {
  if (!l.scene) {
    l.scene = l.build();
    for (const j of l.scene.joints) j.lock = true;
    for (const b of l.scene.bodies) b.lock = true;
  }
  return l;
}

export const level = id => {
  const l = LEVELS.find(x => x.id === id);
  return l ? prepare(l) : null;
};

export function allLevels() {
  return LEVELS.map(prepare);
}

