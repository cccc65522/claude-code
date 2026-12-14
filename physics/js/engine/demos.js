// Built-in demo scenes. Each one returns scene JSON plus a camera view {x, y, w} (centre and visible width, m).

import { SceneBuilder } from './build.js';
import { rng, cosSin } from './math.js';
import { planetGm, holeGm } from './gravity.js';

const RAINBOW = ['#ef6461', '#f39c4a', '#f7c948', '#8fcf5f', '#4cb7a5', '#4f9de0', '#7c74e0', '#c86fd0'];

function ground(b, w = 80, y = 0) {
  return b.box(0, y - 0.5, w, 1, { m: 'stone', fixed: true });
}

// A car: chassis with two motor-driven rubber wheels. Returns the chassis index.
export function car(b, x, y, { speed = -6, torque = 60, col = '#4f9de0' } = {}) {
  const chassis = b.poly([[x - 1.6, y], [x + 1.6, y], [x + 1.3, y + 0.5], [x + 0.2, y + 0.55], [x - 0.3, y + 1.0], [x - 1.2, y + 1.0], [x - 1.6, y + 0.5]], { m: 'wood', col });
  for (const dx of [-1.05, 1.05]) {
    const wheel = b.ball(x + dx, y - 0.05, 0.55, { m: 'rubber', col: '#3d4048' });
    b.pin(chassis, wheel, x + dx, y - 0.05, { motor: { s: speed, t: torque } });
  }
  return chassis;
}

function ragdoll(b, x, y, col) {
  const o = { m: 'wood', col };
  const torso = b.box(x, y + 1.0, 0.42, 0.75, o);
  const head = b.ball(x, y + 1.62, 0.24, o);
  b.pin(torso, head, x, y + 1.38, { lim: [-0.6, 0.6] });
  for (const side of [-1, 1]) {
    const ua = b.box(x + side * 0.3, y + 1.1, 0.14, 0.42, o);
    b.pin(torso, ua, x + side * 0.3, y + 1.3, { lim: [-2.6, 2.6] });
    const fa = b.box(x + side * 0.3, y + 0.72, 0.12, 0.4, o);
    b.pin(ua, fa, x + side * 0.3, y + 0.9, { lim: [-2.4, 0.1] });
    const th = b.box(x + side * 0.12, y + 0.4, 0.16, 0.5, o);
    b.pin(torso, th, x + side * 0.12, y + 0.63, { lim: [-1.8, 0.6] });
    const sh = b.box(x + side * 0.12, y - 0.08, 0.14, 0.48, o);
    b.pin(th, sh, x + side * 0.12, y + 0.15, { lim: [-0.1, 2.4] });
  }
  return torso;
}

export const DEMOS = [
  {
    id: 'tower',
    name: '拆楼',
    desc: '78 块积木的金字塔，左边吊着一个大铁球。按播放看它荡下来。',
    view: { x: -1, y: 8, w: 40, portrait: { x: -4, y: 8, w: 27 } },
    build() {
      const b = new SceneBuilder();
      ground(b);
      const rows = 12;
      for (let r = 0; r < rows; r++) {
        for (let i = 0; i < rows - r; i++) b.box(-3.5 + i + r * 0.5 + 0.5, 0.5 + r, 0.98, 1, { m: 'wood', col: RAINBOW[r % RAINBOW.length], sleep: true });
      }
      const ball = b.ball(-15.5, 17, 1.2, { m: 'metal' });
      b.rope(-1, -3, 17, ball, -14.3, 17, { link: 0.5, width: 0.12 });
      return b.scene();
    }
  },
  {
    id: 'domino',
    name: '多米诺',
    desc: '每块骨牌比前一块大 15%，最后一块有 6 米多高。小球滚下来推倒第一块。',
    view: { x: 1, y: 4, w: 36 },
    build() {
      const b = new SceneBuilder();
      ground(b);
      b.line([[-17, 5], [-15.5, 4.7], [-12.2, 0.75], [-10.4, 0.6]], 0.3, { fixed: true });
      b.ball(-16.3, 5.5, 0.35, { m: 'wood' });
      let x = -9.6, h = 0.8;
      for (let i = 0; i < 15; i++) {
        const w = h * 0.2;
        b.box(x, h / 2, w, h, { m: 'wood', col: RAINBOW[i % RAINBOW.length], sleep: true });
        x += h * 0.55;
        h *= 1.15;
      }
      return b.scene();
    }
  },
  {
    id: 'car',
    name: '小车',
    desc: '两个轮子装了马达。选中轮子上的马达可以改转速和方向。',
    view: { x: -6, y: 3, w: 34 },
    build() {
      const b = new SceneBuilder();
      b.line([[-24, 0], [-12, 0], [-8, 1.5], [-5, 0.6], [-1, 0.6], [3.5, 2.6], [4.5, 2.7]], 0.4, { fixed: true });
      b.line([[6.6, 1.7], [10, 0.4], [40, 0.4]], 0.4, { fixed: true });
      b.box(6.5, -1.5, 30, 1, { m: 'stone', fixed: true });
      car(b, -18, 1.0, { speed: -9 });
      for (let i = 0; i < 4; i++) for (let k = 0; k < 4 - i; k++) b.box(20 + k * 0.82 + i * 0.41, 1.0 + i * 0.8, 0.8, 0.8, { m: 'wood', sleep: true });
      return b.scene();
    }
  },
  {
    id: 'catapult',
    name: '跷跷板投石',
    desc: '铁块砸在跷跷板一头，另一头的石球被抛过头顶，砸向右边的木塔。',
    view: { x: 6, y: 6, w: 34 },
    build() {
      const b = new SceneBuilder();
      ground(b);
      const stand = b.poly([[-0.7, 0], [0.7, 0], [0, 1.6]], { m: 'stone', fixed: true });
      const angle = Math.asin(1.5 / 4);
      const c = Math.cos(angle), s = Math.sin(angle);
      const at = (lx, ly) => [lx * c - ly * s, 1.6 + lx * s + ly * c]; // plank-local → world
      // plank tilted with its left end on the ground
      const plank = b.box(0, 1.6, 8, 0.24, { m: 'wood', a: angle });
      b.pin(stand, plank, 0, 1.6);
      const [cx, cy] = at(-3.9, 0.37);
      const cup = b.box(cx, cy, 0.2, 0.5, { m: 'wood', a: angle });
      b.weld(plank, cup, ...at(-3.9, 0.12));
      const [bx, by] = at(-3.45, 0.45);
      b.ball(bx, by, 0.32, { m: 'stone' });
      b.box(at(3.3, 0)[0], 12, 1.4, 1.4, { m: 'metal' });
      // target: a tower on a platform
      b.box(16, 1.5, 3, 3, { m: 'stone', fixed: true });
      for (let i = 0; i < 7; i++) {
        b.box(15.4, 3.5 + i, 0.5, 1, { m: 'wood', col: RAINBOW[i], sleep: true });
        b.box(16.6, 3.5 + i, 0.5, 1, { m: 'wood', col: RAINBOW[(i + 3) % 8], sleep: true });
      }
      return b.scene();
    }
  },
  {
    id: 'bridge',
    name: '吊桥',
    desc: '木板用绳子连成吊桥，小车开过去，东西从天上掉下来。用橡皮擦掉一段桥试试。',
    view: { x: 0, y: 4, w: 34 },
    build() {
      const b = new SceneBuilder();
      const left = b.poly([[-24, -6], [-6, -6], [-6, 4], [-24, 4]], { m: 'stone', fixed: true });
      const right = b.poly([[6, -6], [24, -6], [24, 4], [6, 4]], { m: 'stone', fixed: true });
      b.box(0, -6.5, 60, 1, { m: 'stone', fixed: true });
      b.rope(left, -6, 3.9, right, 6, 3.9, { link: 0.8, width: 0.2, mat: 'wood', sag: 0.5 });
      car(b, -12, 5.0, { speed: -4, torque: 40, col: '#ef6461' });
      b.box(-2, 9, 1, 1, { m: 'wood' });
      b.ball(1, 12, 0.5, { m: 'metal' });
      b.box(3, 15, 1.2, 0.8, { m: 'stone' });
      b.ball(-1, 18, 0.7, { m: 'rubber' });
      return b.scene();
    }
  },
  {
    id: 'pendulums',
    name: '谐波摆',
    desc: '12 个单摆挂在同一点，摆长不同，周期正好排成等差。看它们散开、又在 40 秒后重新排成一条线。',
    view: { x: 0, y: 8.4, w: 6, h: 3.6 },
    build() {
      const b = new SceneBuilder();
      const px = 0, py = 9.5, theta = 0.45;
      b.ball(px, py, 0.12, { m: 'metal', fixed: true, col: '#5b6778' });
      for (let k = 0; k < 12; k++) {
        const T = 40 / (16 + k);
        const L = 10 * (T / (2 * Math.PI)) * (T / (2 * Math.PI));
        const x = px + L * Math.sin(theta), y = py - L * Math.cos(theta);
        const bob = b.ball(x, y, 0.13, { m: 'metal', col: RAINBOW[k % RAINBOW.length], grp: -2 });
        b.rod(-1, px, py, bob, x, y);
      }
      return b.scene();
    }
  },
  {
    id: 'ragdolls',
    name: '滚楼梯',
    desc: '三个关节带角度限制的布娃娃从楼梯上摔下去。',
    view: { x: 0, y: 5, w: 30 },
    build() {
      const b = new SceneBuilder();
      ground(b);
      const pts = [[-14, 0], [-14, 10]];
      let x = -14, y = 10;
      for (let i = 0; i < 9; i++) {
        x += 1.7;
        pts.push([x, y]);
        y -= 1;
        pts.push([x, y]);
      }
      pts.push([x, 0]);
      b.poly(pts.slice().reverse(), { m: 'stone', fixed: true });
      ragdoll(b, -13, 10.15, '#ef6461');
      ragdoll(b, -11.4, 9.15, '#4f9de0');
      ragdoll(b, -9.8, 8.15, '#8fcf5f');
      b.ball(-13.6, 12.5, 0.3, { m: 'metal', v: [6, 0] });
      return b.scene();
    }
  },
  {
    id: 'galton',
    name: '高尔顿板',
    desc: '300 颗小球穿过钉阵落进格子里，堆出正态分布的钟形。',
    view: { x: 0, y: 11.5, w: 11, h: 23 },
    build() {
      const b = new SceneBuilder();
      ground(b, 20);
      b.box(-4.6, 9, 0.2, 18, { m: 'stone', fixed: true });
      b.box(4.6, 9, 0.2, 18, { m: 'stone', fixed: true });
      b.line([[-4.5, 15.2], [-0.42, 12.4]], 0.16, { fixed: true });
      b.line([[4.5, 15.2], [0.42, 12.4]], 0.16, { fixed: true });
      const rows = 12, gap = 0.62;
      for (let r = 0; r < rows; r++) {
        for (let i = 0; i <= r + 1; i++) {
          const x = (i - (r + 1) / 2) * gap;
          if (Math.abs(x) > 4.3) continue;
          b.ball(x, 11.7 - r * 0.56, 0.07, { m: 'stone', fixed: true, col: '#5b6778' });
        }
      }
      for (let k = -7; k <= 7; k++) b.box(k * gap, 2, 0.06, 4, { m: 'stone', fixed: true });
      const R = rng(4);
      let n = 0;
      for (let row = 0; row < 30 && n < 300; row++) {
        for (let i = 0; i < 14 && n < 300; i++) {
          const x = -3.25 + i * 0.5 + (row % 2) * 0.25, y = 15.5 + row * 0.33;
          if (Math.abs(x) > 4.2) continue;
          b.ball(x + (R() - 0.5) * 0.02, y, 0.11, { m: 'stone', col: RAINBOW[n % RAINBOW.length] });
          n++;
        }
      }
      return b.scene();
    }
  },
  {
    id: 'balloons',
    name: '气球',
    desc: '三个气球吊着木箱，一根绳子把箱子拴在地上。用橡皮擦断它。',
    view: { x: 0, y: 5.5, w: 18, h: 12 },
    build() {
      const b = new SceneBuilder();
      ground(b);
      const crate = b.box(0, 2.6, 1.6, 1.4, { m: 'wood' });
      const balloons = [[-2.2, 8.5], [0, 9.6], [2.2, 8.5]];
      for (const [x, y] of balloons) {
        const ball = b.ball(x, y, 0.9, { m: 'balloon', col: RAINBOW[(x + 3) | 0] });
        b.rope(crate, x * 0.3, 3.3, ball, x, y - 0.9, { link: 0.35, width: 0.05 });
      }
      b.rope(-1, 0, 0, crate, 0, 1.9, { link: 0.3, width: 0.06 });
      for (let i = 0; i < 5; i++) b.box(-7 + i * 0.25, 0.5 + i, 1, 1, { m: 'wood', col: RAINBOW[i] });
      return b.scene();
    }
  },
  {
    id: 'mixer',
    name: '搅拌机',
    desc: '马达带着十字转子，搅动 150 个各种材料的小东西。',
    view: { x: 0, y: 5, w: 18 },
    build() {
      const b = new SceneBuilder();
      ground(b);
      b.line([[-6, 9.5], [-6, 2], [-4.5, 0.6], [4.5, 0.6], [6, 2], [6, 9.5]], 0.3, { fixed: true });
      const r = 3.6, t = 0.18;
      const rotor = b.poly([[-r, -t], [-t, -t], [-t, -r], [t, -r], [t, -t], [r, -t], [r, t], [t, t], [t, r], [-t, r], [-t, t], [-r, t]].map(([x, y]) => [x, y + 4.6]), { m: 'metal' });
      b.pin(-1, rotor, 0, 4.6, { motor: { s: 1.2, t: 4000 } });
      const R = rng(9), mats = ['wood', 'rubber', 'ice', 'stone', 'metal'];
      for (let i = 0; i < 150; i++) {
        const x = -5 + (i % 15) * 0.7 + R() * 0.1, y = 9.5 + Math.floor(i / 15) * 0.7;
        const m = mats[i % mats.length], s = 0.18 + R() * 0.12;
        if (i % 3 === 0) b.ball(x, y, s, { m });
        else if (i % 3 === 1) b.box(x, y, 2 * s, 2 * s, { m, a: R() * 3 });
        else b.poly([[x - s, y - s], [x + s, y - s], [x, y + s]], { m });
      }
      return b.scene();
    }
  }
];

// A wheel with six paddles (one concave outline, cut into convex pieces by the engine).
function paddleWheel(b, cx, cy, L, t, opt) {
  const pts = [];
  for (let k = 0; k < 6; k++) {
    const a = k * Math.PI / 3, c = Math.cos(a), s = Math.sin(a);
    pts.push([cx + L * c + t * s, cy + L * s - t * c], [cx + L * c - t * s, cy + L * s + t * c]);
    const m = a + Math.PI / 6;
    pts.push([cx + 2 * t * Math.cos(m), cy + 2 * t * Math.sin(m)]);
  }
  return b.poly(pts, opt);
}

DEMOS.push(
  {
    id: 'dam',
    name: '决堤',
    desc: '一大块水突然放开，冲向下游的木头小屋。木头会浮起来，石头沉底。',
    view: { x: 0, y: 3.5, w: 21, h: 9 },
    build() {
      const b = new SceneBuilder();
      b.line([[-9.6, 7], [-9.6, 0], [9.6, 0], [9.6, 4]], 0.4, { fixed: true });
      b.water(-9.4, 0.2, -5.6, 4.8);
      for (let r = 0; r < 3; r++) for (let i = 0; i < 3 - r; i++) b.box(3 + i * 0.85 + r * 0.42, 0.62 + r * 0.82, 0.8, 0.8, { m: 'wood', col: RAINBOW[(r + i) % 8], sleep: true });
      b.box(6.8, 0.75, 0.9, 1.1, { m: 'stone', sleep: true });
      b.poly([[-1.6, 0.2], [0.6, 0.2], [1, 0.75], [-2, 0.75]], { m: 'wood', col: '#c86fd0', sleep: true });
      b.ball(-3.5, 0.6, 0.4, { m: 'rubber', sleep: true });
      return b.scene();
    }
  },
  {
    id: 'waterwheel',
    name: '水车',
    desc: '水从上面的水箱流下来，冲着水车转。水车的轴是一个能自由转动的钉子。',
    view: { x: 0, y: 5.5, w: 16, h: 12 },
    build() {
      const b = new SceneBuilder();
      b.line([[-5.2, 12], [-5.2, 8.6], [0.7, 7.4]], 0.24, { fixed: true });
      b.line([[1.7, 7.4], [1.7, 12]], 0.24, { fixed: true });
      b.water(-5, 8.8, 1.55, 11.2);
      const wheel = paddleWheel(b, 0, 4, 2.4, 0.13, { m: 'wood', col: '#c98a4b', grp: -3 }); // same group as the axle: they don't collide
      b.pin(-1, wheel, 0, 4);
      b.ball(0, 4, 0.12, { m: 'metal', fixed: true, col: '#5b6778', grp: -3 });
      b.line([[-6.5, 1.8], [-6.5, 0], [6.5, 0], [6.5, 1.8]], 0.3, { fixed: true });
      return b.scene();
    }
  }
);

DEMOS.push({
  id: 'glass',
  name: '玻璃房',
  desc: '一颗铁球飞过来，撞穿玻璃窗，再砸进玻璃塔。玻璃按撞击点裂成碎片，碎片落地还会再碎。',
  view: { x: 0, y: 3.6, w: 24, h: 9 },
  build() {
    const b = new SceneBuilder();
    b.box(0, -0.5, 60, 1, { m: 'stone', fixed: true });
    b.box(-2, 2.2, 0.1, 4.4, { m: 'glass', fixed: true });
    b.box(-2, 4.5, 0.8, 0.2, { m: 'stone', fixed: true });
    for (let r = 0; r < 5; r++) for (let c = 0; c < 3 - (r > 2 ? 1 : 0); c++) {
      b.box(3.6 + c * 0.92 + (r > 2 ? 0.46 : 0), 0.45 + r * 0.9, 0.9, 0.88, { m: 'glass', sleep: true });
    }
    b.box(8.2, 0.9, 1.2, 1.8, { m: 'stone', fixed: true });
    b.box(8.2, 2.0, 0.9, 0.4, { m: 'glass', sleep: true });
    b.ball(-10, 2.2, 0.5, { m: 'metal', v: [22, 3] });
    return b.scene();
  }
});

DEMOS.push({
  id: 'jelly',
  name: '果冻',
  desc: '软体：铁球砸进果冻垫子又被弹起来，几块形状各异的果冻掉下来、压扁、再弹回原形。运行时可以拖住果冻把它拉长。',
  view: { x: 0, y: 4.2, w: 16, h: 10 },
  build() {
    const b = new SceneBuilder();
    b.box(0, -0.5, 40, 1, { m: 'stone', fixed: true });
    b.line([[8.6, 3.4], [5.2, 0.55]], 0.3, { fixed: true });
    b.add({ shape: { t: 'box', w: 6, h: 0.9 }, x: -1, y: 0.47, a: 0, m: 'jelly' });
    b.ball(-1.6, 6.5, 0.45, { m: 'metal' });
    b.add({ shape: { t: 'box', w: 1.3, h: 1.3 }, x: -5.6, y: 5, a: 0.3, m: 'jelly', col: '#f39c4a' });
    b.add({ shape: { t: 'circle', r: 0.65 }, x: 7.6, y: 5, a: 0, m: 'jelly', col: '#ef6f9a' });
    const star = [];
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? 0.45 : 1, a = Math.PI / 2 + i * Math.PI / 5;
      star.push(Math.round(r * Math.cos(a) * 1e4) / 1e4, Math.round(r * Math.sin(a) * 1e4) / 1e4);
    }
    b.add({ shape: { t: 'poly', pts: star }, x: 1.2, y: 7.5, a: 0, m: 'jelly', col: '#f7c948' });
    return b.scene();
  }
});

const laserAt = (b, x, y, a, beam = 'red') => b.add({ shape: { t: 'box', w: 0.6, h: 0.26 }, x, y, a, m: 'metal', tag: 'laser', beam, fixed: true, col: '#3a3f4a' });

DEMOS.push(
  {
    id: 'prism',
    name: '棱镜',
    desc: '白光穿过玻璃三棱镜，分成一道彩虹；下面的红光穿过玻璃球被聚焦。拖动棱镜或者激光器试试。',
    view: { x: 0, y: 3.6, w: 17, h: 8 },
    build() {
      const b = new SceneBuilder();
      b.box(0, -0.5, 40, 1, { m: 'stone', fixed: true });
      laserAt(b, -7.2, 2.6, 0.26, 'white');
      b.poly([[-1.2, 3.2], [1.2, 3.2], [0, 5.3]], { m: 'glass', fixed: true });
      b.box(7.6, 3.6, 0.3, 7.2, { m: 'stone', fixed: true });
      laserAt(b, -7.2, 1.4, 0, 'red');
      laserAt(b, -7.2, 1.9, 0, 'red');
      laserAt(b, -7.2, 0.9, 0, 'red');
      b.ball(-2.5, 1.4, 0.9, { m: 'glass', fixed: true });
      return b.scene();
    }
  },
  {
    id: 'lightshow',
    name: '激光秀',
    desc: '四壁都是镜子的房间里，马达转着一个金属十字，三束激光在墙上来回反射；玻璃球和果冻掉进光里，把光折得乱七八糟。',
    view: { x: 0, y: 5, w: 20, h: 11 },
    build() {
      const b = new SceneBuilder();
      const wall = { m: 'metal', fixed: true };
      b.box(0, -0.2, 19, 0.4, wall);
      b.box(0, 10.2, 19, 0.4, wall);
      b.box(-9.3, 5, 0.4, 10.8, wall);
      b.box(9.3, 5, 0.4, 10.8, wall);
      const r = 1.7, t = 0.12;
      const cross = b.poly([[-r, -t], [-t, -t], [-t, -r], [t, -r], [t, -t], [r, -t], [r, t], [t, t], [t, r], [-t, r], [-t, t], [-r, t]].map(([x, y]) => [x, y + 5]), { m: 'metal', col: '#c9d3e0' });
      b.pin(-1, cross, 0, 5, { motor: { s: 0.5, t: 2000 } });
      laserAt(b, -8.6, 1.2, 0.42, 'red');
      laserAt(b, 8.6, 8.8, Math.PI + 0.3, 'white');
      laserAt(b, -8.6, 9, -0.2, 'red');
      b.ball(-4, 8, 0.55, { m: 'glass' });
      b.ball(4.5, 7, 0.45, { m: 'glass' });
      b.add({ shape: { t: 'circle', r: 0.6 }, x: 3, y: 9, a: 0, m: 'jelly', col: '#7fd6c8' });
      return b.scene();
    }
  }
);

export const demo = id => DEMOS.find(d => d.id === id);

DEMOS.push({
  id: 'fire',
  name: '火与冰',
  desc: '木塔从底下烧起来，火顺着绳子爬上去把气球烤爆；冰架在火上慢慢化成水，水又把火浇灭；激光烧断绳子，石块砸碎玻璃。用「火」工具点木头，用水灭火。',
  view: { x: 0, y: 3.6, w: 20, h: 10 },
  build() {
    const b = new SceneBuilder();
    b.box(0, -0.5, 40, 1, { m: 'stone', fixed: true });
    // a wooden tower with a fire at its foot, and a balloon tied to its roof
    b.box(-7, 0.2, 0.8, 0.4, { burn: true });
    b.box(-7.7, 0.75, 0.3, 1.5);
    b.box(-6.3, 0.75, 0.3, 1.5);
    b.box(-7, 1.65, 1.9, 0.3);
    b.box(-7.55, 2.4, 0.3, 1.2);
    b.box(-6.45, 2.4, 0.3, 1.2);
    const roof = b.poly([[-8.1, 3], [-5.9, 3], [-7, 3.8]]);
    const bal = b.ball(-7, 5.6, 0.6, { m: 'balloon', col: '#ef6f9a' });
    b.rope(roof, -7, 3.75, bal, -7, 5);
    // ice over a fire: the water it melts into puts the fire out
    b.box(-0.95, 0.8, 0.5, 1.6, { m: 'stone', fixed: true });
    b.box(0.95, 0.8, 0.5, 1.6, { m: 'stone', fixed: true });
    b.box(0, 0.3, 0.7, 0.6, { m: 'stone', fixed: true });
    b.box(0, 0.85, 1.2, 0.5, { burn: true });
    b.box(0, 1.95, 2.5, 0.7, { m: 'ice' });
    // a laser burns through a rope; the stone falls on a pane of glass
    laserAt(b, 9, 5.6, Math.PI, 'red');
    b.box(2.6, 5.6, 0.3, 1.2, { m: 'stone', fixed: true }); // where the beam ends once the rope is gone
    const stone = b.box(5, 4, 0.7, 0.7, { m: 'stone' });
    b.rope(-1, 5, 8, stone, 5, 4.35);
    b.box(4, 0.7, 0.4, 1.4, { m: 'stone', fixed: true });
    b.box(6, 0.7, 0.4, 1.4, { m: 'stone', fixed: true });
    b.box(5, 1.5, 2.6, 0.2, { m: 'glass' });
    return b.scene();
  }
});

const magnetAt = (b, x, y, a, opt = {}) => b.add({ shape: { t: 'box', w: opt.w ?? 1.2, h: opt.h ?? 0.36 }, x, y, a, m: 'metal', tag: 'magnet', mag: opt.mag ?? 1, ...(opt.fixed ? { fixed: true } : {}) });

DEMOS.push({
  id: 'magnets',
  name: '磁铁',
  desc: '一圈小磁针转过来对准磁场；玻璃管里同极相对的磁铁悬在半空；吊在绳子上的磁铁荡过去，把铁球吸起来，木块不理。淡淡的线是磁感线，拖动磁铁能看到它跟着变。',
  view: { x: 0.5, y: 4, w: 20, h: 10 },
  build() {
    const b = new SceneBuilder();
    b.box(0, -0.5, 40, 1, { m: 'stone', fixed: true });
    // compass needles round a magnet
    magnetAt(b, -6.5, 3.6, 0, { fixed: true });
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4, x = -6.5 + 1.9 * Math.cos(a), y = 3.6 + 1.9 * Math.sin(a);
      const n = magnetAt(b, x, y, 0, { w: 0.6, h: 0.1, mag: 0.25 });
      b.pin(-1, n, x, y);
    }
    // levitation: like poles face each other in a glass tube
    b.box(-0.25, 1.6, 0.1, 3.2, { m: 'glass', fixed: true });
    b.box(0.25, 1.6, 0.1, 3.2, { m: 'glass', fixed: true });
    magnetAt(b, 0, 0.4, Math.PI / 2, { w: 0.8, fixed: true });
    magnetAt(b, 0, 2.6, -Math.PI / 2, { w: 0.8 });
    // a crane: a magnet on a rope swings over iron balls (and a wooden block it ignores)
    const crane = magnetAt(b, 2.2, 2.5, 0, { w: 1.4, mag: 1.4 });
    b.rope(-1, 6, 8.6, crane, 2.2, 2.68);
    for (const x of [5.2, 5.8, 6.4, 7.0]) b.ball(x, 0.25, 0.25, { m: 'metal' });
    b.box(7.9, 0.35, 0.7, 0.7);
    return b.scene();
  }
});

DEMOS.push({
  id: 'demolition',
  name: '爆破',
  desc: '火把点着导火索，火顺着绳子烧到楼外的第一包炸药；它一炸，绑在柱子上的炸药一包接一包跟着炸，柱子被炸飞，整栋楼塌下来，最后一包把玻璃塔炸碎。用「火」工具点炸药，或者用炸弹直接引爆。',
  view: { x: 0.5, y: 3.6, w: 21, h: 10 },
  build() {
    const b = new SceneBuilder();
    b.box(0, -0.5, 50, 1, { m: 'stone', fixed: true });
    // the torch, the fuse and the first charge
    b.box(-8.2, 0.6, 0.8, 1.2, { m: 'stone', fixed: true });
    const torch = b.box(-8.2, 1.4, 0.6, 0.4, { burn: true });
    const first = b.box(-6.4, 0.3, 0.6, 0.6, { m: 'tnt' });
    b.rope(torch, -8, 1.4, first, -6.55, 0.4);
    // a three-storey building: wooden pillars and floors, glass windows
    const cols = [-3.9, -1.3, 1.3, 3.9], base = [];
    for (let f = 0; f < 3; f++) {
      const y0 = f * 1.9;
      for (const x of cols) { const c = b.box(x, y0 + 0.8, 0.3, 1.6); if (f === 0) base.push(c); }
      b.box(0, y0 + 1.75, 8.4, 0.3);
      if (f > 0) for (const x of [-2.6, 0, 2.6]) b.box(x, y0 + 0.75, 0.08, 1.5, { m: 'glass' });
    }
    // charges strapped to the inner side of each ground-floor pillar, close enough to set each other off
    [-3.45, -0.85, 0.85, 3.45].forEach((x, i) => b.weld(b.box(x, 0.3, 0.6, 0.6, { m: 'tnt' }), base[i], x + (x < cols[i] ? 0.3 : -0.3), 0.3));
    // one more out in the open, and a glass tower beside it
    b.box(6.1, 0.3, 0.6, 0.6, { m: 'tnt' });
    for (let k = 0; k < 6; k++) b.box(8.3, 0.25 + k * 0.5, 1, 0.5, { m: 'glass' });
    return b.scene();
  }
});

DEMOS.push({
  id: 'portals',
  name: '传送门',
  desc: '同色的两个传送门连成一对，从一个门的正面进去，就从另一个门的正面出来，速度不变。左边：玻璃管里的水掉进地上的门，从天花板上的门流出来，又掉回去，永远流不完；中间：石球掉进地上的门，从柱子侧面的门横着飞出去，撞倒木塔；右边：白光照进地上的门，从墙上的门射出来，穿过棱镜变成彩虹。',
  view: { x: 0, y: 4.2, w: 25, h: 11 },
  build() {
    const b = new SceneBuilder();
    const S = { m: 'stone', fixed: true };
    b.box(0, -0.5, 50, 1, S);
    // a waterfall that never runs out: the water drains through the floor and pours out of the ceiling again
    b.box(-9.95, 3.75, 0.12, 7.5, { m: 'glass', fixed: true }); // a glass tube round it
    b.box(-8.05, 3.75, 0.12, 7.5, { m: 'glass', fixed: true });
    b.box(-9, 7.7, 3, 0.4, S);
    b.portal(-9, 0.01, 0, 1);
    b.portal(-9, 7.49, Math.PI, 1);
    b.water(-9.75, 0.1, -8.25, 1.6);
    // a ball dropped into the floor flies out of the side of a pillar into a wooden tower
    b.ball(-3, 4.5, 0.35, { m: 'stone' });
    b.portal(-3, 0.01, 0, 2);
    b.box(-1.2, 1.5, 0.6, 3, S);
    b.portal(-0.89, 2.2, -Math.PI / 2, 2);
    for (let k = 0; k < 5; k++) b.box(3.2, 0.3 + k * 0.6, 0.6, 0.6);
    // white light down into the floor and out of a wall, through a prism
    b.add({ shape: { t: 'box', w: 0.6, h: 0.26 }, x: 8.1, y: 4.5, a: -Math.PI / 2, m: 'metal', tag: 'laser', beam: 'white', fixed: true, col: '#3a3f4a' });
    b.portal(8.1, 0.01, 0, 3);
    b.box(12, 3, 0.6, 6, S);
    b.portal(11.69, 3.2, Math.PI / 2, 3);
    b.poly([[9.2, 2.6], [10.4, 2.6], [9.8, 3.7]], { m: 'glass', fixed: true });
    b.box(5.9, 1.2, 0.3, 2.4, S); // keeps the flying tower out of the light's portal
    return b.scene();
  }
});

// Starting state for something on a circular orbit of radius r round a fixed body of pull gm at (cx, cy),
// at angle a, going anticlockwise.
function orbitAt(gm, cx, cy, r, a, hole = 0) {
  const v = hole ? Math.sqrt(gm * r) / (r - hole) : Math.sqrt(gm / r), q = cosSin(a, {});
  return { x: cx + q.c * r, y: cy + q.s * r, v: [Math.round(-q.s * v * 1e4) / 1e4, Math.round(q.c * v * 1e4) / 1e4] };
}

// Water in rings round (cx, cy) from radius r0 to r1, every drop on a circular orbit of a body of pull gm (or
// moving with velocity v when gm is 0).
function waterRings(cx, cy, r0, r1, gm, v = [0, 0], hole = 0) {
  const out = [], s = 0.13, r4 = x => Math.round(x * 1e4) / 1e4;
  for (let r = r0, ring = 0; r <= r1 + 1e-9; r += s, ring++) {
    const n = Math.floor(2 * Math.PI * r / s);
    for (let k = 0; k < n; k++) {
      const q = cosSin((k + ring * 0.5) / n * 2 * Math.PI, {});
      const w = !gm ? 0 : hole ? Math.sqrt(gm * r) / (r - hole) : Math.sqrt(gm / r);
      out.push(r4(cx + q.c * r), r4(cy + q.s * r), r4(v[0] - q.s * w), r4(v[1] + q.c * w));
    }
  }
  return out;
}

DEMOS.push({
  id: 'space',
  name: '太空',
  desc: '失重的太空里，一颗固定的太阳吸着一切：小行星带、带着海洋的蓝色星球、一颗拖着长尾巴的彗星都绕着它转（越靠里转得越快）。拖着星球甩一下试试，或者用「星球」工具再放一颗',
  view: { x: 0, y: 0, w: 30, h: 19 },
  build() {
    const b = new SceneBuilder();
    const sun = planetGm(1.6, 80);
    b.planet(0, 0, 1.6, 80, { fixed: true, m: 'rubber', col: '#f6b13c' });
    // a small rocky planet close in
    const p1 = orbitAt(sun, 0, 0, 2.6, 2.4);
    b.planet(p1.x, p1.y, 0.3, 4, { v: p1.v });
    // an asteroid belt
    for (let k = 0; k < 12; k++) {
      const o = orbitAt(sun, 0, 0, 4.6 + ((k * 0.618) % 1 - 0.5) * 0.5, k / 12 * 2 * Math.PI + 0.3);
      b.ball(o.x, o.y, Math.round((0.08 + ((k * 0.37) % 1) * 0.06) * 1e4) / 1e4, { m: 'stone', v: o.v, col: '#8d8478' });
    }
    // a blue planet with an ocean (the water goes round with it)
    const p2 = orbitAt(sun, 0, 0, 8.6, 0.5);
    b.planet(p2.x, p2.y, 0.5, 12, { v: p2.v, col: '#4f9de0' });
    b.drops = waterRings(b.bodies[b.bodies.length - 1].x, b.bodies[b.bodies.length - 1].y, 0.59, 0.73, 0, p2.v);
    // a comet on a long ellipse
    b.ball(-12, 0, 0.14, { m: 'ice', v: [0, -3.28] });
    return b.scene({ g: [0, 0] });
  }
});

DEMOS.push({
  id: 'blackhole',
  name: '黑洞',
  desc: '黑洞把周围的一切都往里吸：一圈水绕着它转，慢慢旋进去被吞掉；方块在外面的轨道上转；石球、铁板、橡胶块一个接一个掉进去，被拉长、吞掉。左边三束激光从它旁边经过：离得最近的那束掉了进去，中间那束绕着它转了一圈，最外面那束只是拐了个弯',
  view: { x: -0.5, y: 0.5, w: 30, h: 17 },
  build() {
    const b = new SceneBuilder();
    const r = 0.6, gm = holeGm(r);
    b.hole(0, 0, r, { fixed: true });
    // things on orbits further out
    for (let k = 0; k < 6; k++) {
      const o = orbitAt(gm, 0, 0, 5.6 + (k % 2) * 0.7, k / 6 * 2 * Math.PI + 0.4, r);
      b.box(o.x, o.y, 0.32, 0.32, { m: k % 2 ? 'rubber' : 'stone', v: o.v, a: k * 0.5 }); // nothing the lasers could set alight
    }
    // things falling in: far out, and too slow sideways to stay on an orbit (the further out, the later)
    const fall = (r, a) => { const q = cosSin(a, {}); return { x: q.c * r, y: q.s * r, v: [Math.round(-q.s * 0.4 * 1e4) / 1e4, Math.round(q.c * 0.4 * 1e4) / 1e4] }; };
    const f1 = fall(6, 3.3), f2 = fall(9, 0.35), f3 = fall(12.5, -1.2);
    b.ball(f1.x, f1.y, 0.3, { m: 'stone', v: f1.v });
    b.box(f2.x, f2.y, 1.4, 0.2, { m: 'metal', v: f2.v, a: 0.6 });
    b.box(f3.x, f3.y, 0.45, 0.45, { m: 'rubber', v: f3.v });
    // red lasers passing it at different distances
    for (const y of [1.05, 1.7, 2.7]) b.add({ shape: { t: 'box', w: 0.6, h: 0.26 }, x: -13.5, y, a: 0, m: 'metal', tag: 'laser', beam: 'red', fixed: true, col: '#3a3f4a' });
    b.drops = waterRings(0, 0, 2.9, 3.18, gm, [0, 0], r);
    return b.scene({ g: [0, 0] });
  }
});
