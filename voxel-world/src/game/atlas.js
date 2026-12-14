import { mulberry32 } from './noise.js';
import { TILE } from './blocks.js';
import { ATLAS_COLS, ATLAS_ROWS } from './mesher.js';

// 在 canvas 上逐像素画出 16x16 的原创像素纹理，拼成一张图集。
export const TILE_PX = 16;

const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));

function painter(img, tile) {
  const ox = (tile % ATLAS_COLS) * TILE_PX;
  const oy = Math.floor(tile / ATLAS_COLS) * TILE_PX;
  const w = img.width;
  return (x, y, r, g, b, a = 255) => {
    const i = ((oy + y) * w + ox + x) * 4;
    img.data[i] = clamp(r);
    img.data[i + 1] = clamp(g);
    img.data[i + 2] = clamp(b);
    img.data[i + 3] = a;
  };
}

function fill(put, rand, [r, g, b], spread) {
  for (let y = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++) {
      const k = 1 + (rand() - 0.5) * spread;
      put(x, y, r * k, g * k, b * k);
    }
  }
}

const DIRT = [134, 96, 67];
const GRASS = [96, 168, 72];
const SNOW = [236, 242, 248];

function dirtWithTop(put, rand, top, depthBase) {
  fill(put, rand, DIRT, 0.35);
  for (let x = 0; x < TILE_PX; x++) {
    const depth = depthBase + Math.floor(rand() * 3);
    for (let y = 0; y < depth; y++) {
      const k = 1 + (rand() - 0.5) * 0.25 - y * 0.03;
      put(x, y, top[0] * k, top[1] * k, top[2] * k);
    }
  }
}

const painters = {
  [TILE.grassTop]: (put, rand) => fill(put, rand, GRASS, 0.3),
  [TILE.grassSide]: (put, rand) => dirtWithTop(put, rand, GRASS, 3),
  [TILE.dirt]: (put, rand) => fill(put, rand, DIRT, 0.35),
  [TILE.stone]: (put, rand) => {
    fill(put, rand, [128, 128, 132], 0.22);
    for (let i = 0; i < 5; i++) {
      let x = Math.floor(rand() * TILE_PX);
      let y = Math.floor(rand() * TILE_PX);
      for (let j = 0; j < 4; j++) {
        put(x, y, 98, 98, 104);
        x = (x + (rand() < 0.5 ? 1 : 0)) % TILE_PX;
        y = (y + (rand() < 0.5 ? 1 : 0)) % TILE_PX;
      }
    }
  },
  [TILE.sand]: (put, rand) => fill(put, rand, [222, 206, 152], 0.14),
  [TILE.logSide]: (put, rand) => {
    for (let x = 0; x < TILE_PX; x++) {
      const stripe = x % 4 === 0 ? 0.78 : 1;
      for (let y = 0; y < TILE_PX; y++) {
        const k = stripe * (1 + (rand() - 0.5) * 0.18);
        put(x, y, 112 * k, 80 * k, 50 * k);
      }
    }
  },
  [TILE.logTop]: (put, rand) => {
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
        const edge = d > 6.5;
        const ring = Math.floor(d) % 2 === 0 ? 0.88 : 1;
        const k = 1 + (rand() - 0.5) * 0.1;
        if (edge) put(x, y, 104 * k, 74 * k, 46 * k);
        else put(x, y, 184 * ring * k, 146 * ring * k, 94 * ring * k);
      }
    }
  },
  [TILE.leaves]: (put, rand) => {
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        if (rand() < 0.16) {
          put(x, y, 0, 0, 0, 0); // 透明的小洞
        } else {
          const k = 1 + (rand() - 0.5) * 0.5;
          put(x, y, 58 * k, 132 * k, 52 * k);
        }
      }
    }
  },
  [TILE.planks]: (put, rand) => {
    for (let y = 0; y < TILE_PX; y++) {
      const board = Math.floor(y / 4);
      const seam = y % 4 === 3;
      const shift = board % 2 === 0 ? 3 : 11;
      for (let x = 0; x < TILE_PX; x++) {
        const k = (seam || x === shift ? 0.7 : 1) * (1 + (rand() - 0.5) * 0.12);
        put(x, y, 186 * k, 146 * k, 92 * k);
      }
    }
  },
  [TILE.glass]: (put, rand) => {
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const border = x === 0 || y === 0 || x === TILE_PX - 1 || y === TILE_PX - 1;
        const shine = (x - y === 3 || x - y === 5) && x > 3 && x < 11;
        if (border) put(x, y, 196, 226, 236);
        else if (shine) put(x, y, 236, 248, 252);
        else put(x, y, 0, 0, 0, 0);
      }
    }
    void rand;
  },
  [TILE.brick]: (put, rand) => {
    for (let y = 0; y < TILE_PX; y++) {
      const rowIdx = Math.floor(y / 4);
      const mortarRow = y % 4 === 3;
      const offset = rowIdx % 2 === 0 ? 0 : 4;
      for (let x = 0; x < TILE_PX; x++) {
        const mortar = mortarRow || (x + offset) % 8 === 7;
        const k = 1 + (rand() - 0.5) * 0.18;
        if (mortar) put(x, y, 200 * k, 192 * k, 180 * k);
        else put(x, y, 168 * k, 72 * k, 56 * k);
      }
    }
  },
  [TILE.snowTop]: (put, rand) => fill(put, rand, SNOW, 0.06),
  [TILE.snowSide]: (put, rand) => dirtWithTop(put, rand, SNOW, 4),
  [TILE.bedrock]: (put, rand) => {
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const v = rand() < 0.35 ? 40 : 84 + rand() * 30;
        put(x, y, v, v, v + 4);
      }
    }
  },
};

// 水：蓝色带一些亮一点的波纹（透明度由材质控制）
painters[TILE.water] = (put, rand) => {
  for (let y = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++) {
      const wave = (x + Math.floor(y / 2) * 3) % 8 < 2 && y % 4 === 1;
      const k = 1 + (rand() - 0.5) * 0.12;
      if (wave) put(x, y, 120 * k, 180 * k, 236 * k);
      else put(x, y, 44 * k, 108 * k, 196 * k);
    }
  }
};

// 火把：只有中间两列像素有颜色，下面是木棍，上面三行是火苗；其它地方透明
painters[TILE.torch] = (put, rand) => {
  for (let y = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++) put(x, y, 0, 0, 0, 0);
  }
  for (let y = 6; y < TILE_PX; y++) {
    for (const x of [7, 8]) {
      const k = 1 + (rand() - 0.5) * 0.15;
      if (y === 6) put(x, y, 255, 236, 140);
      else if (y === 7) put(x, y, 255, 196 * k, 70);
      else if (y === 8) put(x, y, 240, 130 * k, 40);
      else put(x, y, 120 * k, 84 * k, 48 * k);
    }
  }
};

painters[TILE.coalOre] = (put, rand) => {
  painters[TILE.stone](put, rand);
  for (let i = 0; i < 6; i++) {
    const cx = 2 + Math.floor(rand() * 11);
    const cy = 2 + Math.floor(rand() * 11);
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      if (rand() < 0.8) put(cx + dx, cy + dy, 34, 34, 38);
    }
  }
};

// 物品图标（不是方块，只在背包和快捷栏里显示）
function transparent(put) {
  for (let y = 0; y < TILE_PX; y++) for (let x = 0; x < TILE_PX; x++) put(x, y, 0, 0, 0, 0);
}
painters[TILE.stick] = (put, rand) => {
  transparent(put);
  for (let i = 2; i < 14; i++) {
    const k = 1 + (rand() - 0.5) * 0.2;
    put(i, 15 - i, 140 * k, 100 * k, 60 * k);
    put(i + 1, 15 - i, 104 * k, 72 * k, 42 * k);
  }
};
painters[TILE.coal] = (put, rand) => {
  transparent(put);
  for (let y = 3; y < 13; y++) {
    for (let x = 3; x < 13; x++) {
      const d = Math.hypot(x - 7.5, y - 7.8);
      if (d > 5 + rand() * 0.8) continue;
      const v = 30 + rand() * 30 + (x + y < 13 ? 25 : 0);
      put(x, y, v, v, v + 6);
    }
  }
};

painters[TILE.ironOre] = (put, rand) => {
  painters[TILE.stone](put, rand);
  for (let i = 0; i < 6; i++) {
    const cx = 2 + Math.floor(rand() * 11);
    const cy = 2 + Math.floor(rand() * 11);
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1]]) put(cx + dx, cy + dy, 214, 162, 120);
  }
};

const STONE_HEAD = [132, 132, 138];
const IRON_HEAD = [218, 222, 228];

function handle(put, rand, from = 3, to = 12) {
  for (let i = from; i <= to; i++) {
    const k = 1 + (rand() - 0.5) * 0.2;
    put(i, 15 - i, 140 * k, 100 * k, 60 * k);
  }
}
function pickaxe(put, rand, [r, g, b]) {
  transparent(put);
  handle(put, rand, 2, 11);
  // 横着的镐头：一道弧
  const head = [[4, 3], [5, 2], [6, 2], [7, 2], [8, 2], [9, 3], [10, 3], [11, 4], [12, 5], [12, 6], [13, 7], [13, 8], [13, 9], [12, 10], [3, 4], [10, 4], [11, 5]];
  for (const [x, y] of head) {
    const k = 1 + (rand() - 0.5) * 0.15;
    put(x, y, r * k, g * k, b * k);
  }
}
painters[TILE.stonePickaxe] = (put, rand) => pickaxe(put, rand, STONE_HEAD);
painters[TILE.ironPickaxe] = (put, rand) => pickaxe(put, rand, IRON_HEAD);
painters[TILE.stoneShovel] = (put, rand) => {
  transparent(put);
  handle(put, rand, 2, 9);
  for (let y = 2; y <= 6; y++) for (let x = 9; x <= 13; x++) {
    if (Math.abs(x - 11) + Math.abs(y - 4) > 3) continue;
    const k = 1 + (rand() - 0.5) * 0.15;
    put(x, y, STONE_HEAD[0] * k, STONE_HEAD[1] * k, STONE_HEAD[2] * k);
  }
};
painters[TILE.stoneAxe] = (put, rand) => {
  transparent(put);
  handle(put, rand, 2, 12);
  for (let y = 2; y <= 7; y++) for (let x = 7; x <= 11; x++) {
    if (x + y < 10 || x - y > 6 || (x > 9 && y > 5)) continue;
    const k = 1 + (rand() - 0.5) * 0.15;
    put(x, y, STONE_HEAD[0] * k, STONE_HEAD[1] * k, STONE_HEAD[2] * k);
  }
};
painters[TILE.ironIngot] = (put, rand) => {
  transparent(put);
  for (let y = 6; y <= 10; y++) for (let x = 2; x <= 13; x++) {
    const inset = 10 - y; // 上窄下宽
    if (x < 2 + inset / 2 || x > 13 - inset / 2) continue;
    const edge = y === 10 || x < 3 + inset / 2 || x > 12 - inset / 2;
    const k = 1 + (rand() - 0.5) * 0.08;
    if (edge) put(x, y, 92, 96, 104);
    else if (y === 6) put(x, y, 226 * k, 230 * k, 236 * k);
    else put(x, y, 168 * k, 174 * k, 184 * k);
  }
};
function bucket(put, rand, water) {
  transparent(put);
  for (let y = 5; y <= 13; y++) {
    const half = 5 - Math.floor((y - 5) / 3);
    for (let x = 8 - half; x < 8 + half; x++) {
      const edge = x === 8 - half || x === 8 + half - 1 || y === 13;
      const k = 1 + (rand() - 0.5) * 0.1;
      if (water && y <= 7 && !edge) put(x, y, 50 * k, 120 * k, 210 * k);
      else if (edge || y === 5) put(x, y, 150 * k, 154 * k, 160 * k);
      else put(x, y, 196 * k, 200 * k, 206 * k);
    }
  }
  for (const [x, y] of [[3, 4], [4, 3], [5, 2], [6, 2], [7, 1], [8, 1], [9, 2], [10, 2], [11, 3], [12, 4]]) put(x, y, 120, 122, 128);
}
painters[TILE.bucket] = (put, rand) => bucket(put, rand, false);
painters[TILE.waterBucket] = (put, rand) => bucket(put, rand, true);

// 食物图标
painters[TILE.apple] = (put, rand) => {
  transparent(put);
  for (let y = 4; y < 15; y++) for (let x = 2; x < 14; x++) {
    const d = Math.hypot((x - 7.5) / 5.5, (y - 9.5) / 5.2);
    if (d > 1) continue;
    const k = 1 + (rand() - 0.5) * 0.12;
    const shine = x < 6 && y < 8;
    put(x, y, (shine ? 250 : 210) * k, (shine ? 110 : 40) * k, (shine ? 100 : 40) * k);
  }
  put(8, 3, 110, 76, 40);
  put(8, 2, 110, 76, 40);
  put(9, 2, 80, 160, 60);
  put(10, 2, 80, 160, 60);
  put(10, 1, 80, 160, 60);
};
painters[TILE.berries] = (put, rand) => {
  transparent(put);
  for (const [cx, cy] of [[5, 6], [10, 6], [7.5, 10], [4, 11], [11, 11]]) {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      if (Math.hypot(x - cx, y - cy) > 2.3) continue;
      const k = 1 + (rand() - 0.5) * 0.15;
      const shine = x < cx && y < cy;
      put(x, y, (shine ? 150 : 110) * k, (shine ? 80 : 30) * k, (shine ? 200 : 150) * k);
    }
  }
  for (const [x, y] of [[7, 2], [8, 2], [8, 3], [6, 3]]) put(x, y, 70, 140, 60);
};
painters[TILE.pie] = (put, rand) => {
  transparent(put);
  for (let y = 6; y <= 12; y++) for (let x = 1; x <= 14; x++) {
    const top = y <= 8;
    const inset = top ? 9 - y : 0;
    if (x < 1 + inset || x > 14 - inset) continue;
    const k = 1 + (rand() - 0.5) * 0.12;
    if (y === 12) put(x, y, 150 * k, 100 * k, 50 * k);
    else if (top && (x + y) % 3 === 0) put(x, y, 170 * k, 40 * k, 70 * k); // 露出来的果酱
    else put(x, y, 222 * k, 168 * k, 96 * k);
  }
};

// ---------- 耕种 ----------
painters[TILE.farmland] = (put, rand) => {
  for (let y = 0; y < TILE_PX; y++) {
    const furrow = y % 4 === 0 || y % 4 === 1;
    for (let x = 0; x < TILE_PX; x++) {
      const k = (furrow ? 0.72 : 1) * (1 + (rand() - 0.5) * 0.25);
      put(x, y, 104 * k, 70 * k, 44 * k);
    }
  }
};

// 小麦四个阶段：越来越高，最后变成金黄色、顶上有麦穗
function wheat(stage) {
  return (put, rand) => {
    transparent(put);
    const height = [4, 7, 11, 14][stage];
    const stems = [1, 4, 7, 10, 13];
    for (const sx of stems) {
      const h = height - Math.floor(rand() * 2);
      for (let i = 0; i < h; i++) {
        const y = 15 - i;
        const x = sx + (i > h / 2 && sx % 2 ? 1 : 0);
        const k = 1 + (rand() - 0.5) * 0.2;
        if (stage === 3) {
          const head = i >= h - 4;
          if (head) {
            put(x, y, 226 * k, 186 * k, 84 * k);
            if (x + 1 < TILE_PX) put(x + 1, y, 200 * k, 160 * k, 64 * k);
          } else {
            put(x, y, 190 * k, 170 * k, 80 * k);
          }
        } else {
          const g = stage === 2 && i >= h - 3 ? [120, 170, 60] : [70, 150, 50];
          put(x, y, g[0] * k, g[1] * k, g[2] * k);
        }
      }
    }
  };
}
for (let s = 0; s < 4; s++) painters[TILE.wheat0 + s] = wheat(s);

painters[TILE.seeds] = (put, rand) => {
  transparent(put);
  for (const [x, y] of [[4, 6], [8, 4], [11, 7], [6, 10], [10, 11], [3, 12], [12, 3]]) {
    const k = 1 + (rand() - 0.5) * 0.2;
    put(x, y, 120 * k, 160 * k, 60 * k);
    put(x + 1, y, 90 * k, 130 * k, 40 * k);
  }
};
painters[TILE.wheatItem] = (put, rand) => {
  transparent(put);
  for (let i = 0; i < 12; i++) {
    for (const off of [-2, 0, 2]) {
      const x = 7 + off + Math.round((i - 6) * 0.12 * off);
      const y = 14 - i;
      if (x < 0 || x >= TILE_PX) continue;
      const k = 1 + (rand() - 0.5) * 0.2;
      const head = i > 6;
      put(x, y, (head ? 230 : 200) * k, (head ? 190 : 176) * k, (head ? 80 : 90) * k);
    }
  }
};
painters[TILE.bread] = (put, rand) => {
  transparent(put);
  for (let y = 5; y <= 12; y++) for (let x = 1; x <= 14; x++) {
    const d = Math.hypot((x - 7.5) / 6.8, (y - 9) / 4);
    if (d > 1) continue;
    const k = 1 + (rand() - 0.5) * 0.1;
    const crust = y <= 7 || d > 0.8;
    const cut = y <= 8 && (x === 4 || x === 8 || x === 12);
    if (cut) put(x, y, 240 * k, 210 * k, 150 * k);
    else if (crust) put(x, y, 180 * k, 110 * k, 50 * k);
    else put(x, y, 214 * k, 150 * k, 80 * k);
  }
};
painters[TILE.stoneHoe] = (put, rand) => {
  transparent(put);
  handle(put, rand, 2, 11);
  for (const [x, y] of [[9, 2], [10, 2], [11, 2], [12, 2], [12, 3], [13, 3], [13, 4], [10, 3], [11, 3]]) {
    const k = 1 + (rand() - 0.5) * 0.15;
    put(x, y, STONE_HEAD[0] * k, STONE_HEAD[1] * k, STONE_HEAD[2] * k);
  }
};

// 肉
function meat(cooked) {
  return (put, rand) => {
    transparent(put);
    for (let y = 3; y < 14; y++) for (let x = 2; x < 14; x++) {
      const d = Math.hypot((x - 7) / 5.5, (y - 8) / 4.5);
      if (d > 1) continue;
      const k = 1 + (rand() - 0.5) * 0.15;
      const fat = d > 0.78;
      if (cooked) {
        if (fat) put(x, y, 150 * k, 90 * k, 40 * k);
        else put(x, y, 168 * k, 96 * k, 52 * k);
      } else if (fat) put(x, y, 246 * k, 222 * k, 210 * k);
      else put(x, y, 222 * k, 92 * k, 96 * k);
    }
    // 一小截骨头
    for (const [x, y] of [[12, 11], [13, 12], [14, 13], [14, 12], [13, 13]]) put(x, y, 238, 232, 214);
  };
}
painters[TILE.rawMeat] = meat(false);
painters[TILE.cookedMeat] = meat(true);

// 鸭蛋：图标是一个椭圆的蛋，方块贴图是满格的蛋壳花纹
painters[TILE.duckEgg] = (put, rand) => {
  transparent(put);
  for (let y = 2; y < 15; y++) for (let x = 3; x < 13; x++) {
    const d = Math.hypot((x - 7.5) / 4.6, (y - 8.8) / (y < 9 ? 6.6 : 5.6));
    if (d > 1) continue;
    const k = 1 + (rand() - 0.5) * 0.06;
    const speck = rand() < 0.08;
    if (speck) put(x, y, 150, 170, 150);
    else put(x, y, (x < 6 && y < 8 ? 250 : 222) * k, (x < 6 && y < 8 ? 250 : 232) * k, (x < 6 && y < 8 ? 240 : 214) * k);
  }
};
painters[TILE.eggBlock] = (put, rand) => {
  for (let y = 0; y < TILE_PX; y++) for (let x = 0; x < TILE_PX; x++) {
    const k = 1 + (rand() - 0.5) * 0.06;
    if (rand() < 0.07) put(x, y, 150, 172, 150);
    else put(x, y, 226 * k, 236 * k, 218 * k);
  }
};
painters[TILE.eggPancake] = (put, rand) => {
  transparent(put);
  for (let y = 4; y < 13; y++) for (let x = 1; x < 15; x++) {
    const d = Math.hypot((x - 7.5) / 6.6, (y - 8.5) / 4.2);
    if (d > 1) continue;
    const k = 1 + (rand() - 0.5) * 0.1;
    const yolk = Math.hypot(x - 8, y - 8) < 2.2;
    if (yolk) put(x, y, 250 * k, 196 * k, 50 * k);
    else if (d > 0.82) put(x, y, 196 * k, 140 * k, 60 * k);
    else put(x, y, 242 * k, 222 * k, 160 * k);
  }
};

// 床：顶面一半是白枕头、一半是红格子被子；侧面是木框
painters[TILE.bedTop] = (put, rand) => {
  for (let y = 0; y < TILE_PX; y++) for (let x = 0; x < TILE_PX; x++) {
    const k = 1 + (rand() - 0.5) * 0.08;
    const frame = x === 0 || x === 15 || y === 0 || y === 15;
    if (frame) put(x, y, 150 * k, 106 * k, 62 * k);
    else if (y < 5) put(x, y, 238 * k, 236 * k, 228 * k);
    else {
      const check = (Math.floor(x / 3) + Math.floor(y / 3)) % 2 === 0;
      put(x, y, (check ? 196 : 168) * k, (check ? 56 : 40) * k, (check ? 60 : 46) * k);
    }
  }
};
painters[TILE.bedSide] = (put, rand) => {
  for (let y = 0; y < TILE_PX; y++) for (let x = 0; x < TILE_PX; x++) {
    const k = 1 + (rand() - 0.5) * 0.1;
    // 贴图下面 9 行会露出来：上面 4 行是被子，下面是木框
    if (y >= 7 && y < 11) put(x, y, 186 * k, 50 * k, 54 * k);
    else put(x, y, 150 * k, 106 * k, 62 * k);
  }
};
// 箱子：木板拼的，侧面中间有一道铁边和锁扣
painters[TILE.chestTop] = (put, rand) => {
  for (let y = 0; y < TILE_PX; y++) for (let x = 0; x < TILE_PX; x++) {
    const k = (x === 0 || y === 0 || x === 15 || y === 15 ? 0.7 : 1) * (1 + (rand() - 0.5) * 0.12);
    put(x, y, 168 * k, 116 * k, 62 * k);
  }
};
painters[TILE.chestSide] = (put, rand) => {
  for (let y = 0; y < TILE_PX; y++) for (let x = 0; x < TILE_PX; x++) {
    const k = (x === 0 || y === 0 || x === 15 || y === 15 ? 0.7 : 1) * (1 + (rand() - 0.5) * 0.12);
    const band = y === 6;
    const latch = x >= 7 && x <= 8 && y >= 5 && y <= 8;
    if (latch) put(x, y, 210, 210, 216);
    else if (band) put(x, y, 70 * k, 48 * k, 28 * k);
    else put(x, y, 168 * k, 116 * k, 62 * k);
  }
};

// 门：木板拼的，上半有一扇小窗（透明），下半有个门把手
function door(top) {
  return (put, rand) => {
    for (let y = 0; y < TILE_PX; y++) for (let x = 0; x < TILE_PX; x++) {
      const frame = x <= 1 || x >= 14 || (top ? y <= 1 : y >= 14);
      const k = (frame ? 0.78 : 1) * (1 + (rand() - 0.5) * 0.12) * (x % 5 === 0 ? 0.9 : 1);
      if (top && x >= 4 && x <= 11 && y >= 4 && y <= 10 && x !== 7 && x !== 8 && y !== 7) put(x, y, 0, 0, 0, 0);
      else put(x, y, 160 * k, 112 * k, 64 * k);
    }
    if (!top) {
      put(11, 6, 210, 200, 120);
      put(11, 7, 180, 170, 100);
    }
  };
}
painters[TILE.doorBottom] = door(false);
painters[TILE.doorTop] = door(true);
// 梯子：两根竖杆加四根横档，其它地方透明
painters[TILE.ladder] = (put, rand) => {
  transparent(put);
  for (let y = 0; y < TILE_PX; y++) {
    for (const x of [2, 3, 12, 13]) {
      const k = 1 + (rand() - 0.5) * 0.15;
      put(x, y, 130 * k, 92 * k, 54 * k);
    }
    if (y % 4 === 1 || y % 4 === 2) {
      for (let x = 4; x < 12; x++) {
        const k = (y % 4 === 2 ? 0.8 : 1) * (1 + (rand() - 0.5) * 0.15);
        put(x, y, 160 * k, 114 * k, 66 * k);
      }
    }
  }
};

// 仙人掌：深浅绿的竖条纹加小刺；顶面是一圈环
painters[TILE.cactusSide] = (put, rand) => {
  for (let y = 0; y < TILE_PX; y++) for (let x = 0; x < TILE_PX; x++) {
    const rib = x % 4 === 1;
    const k = (rib ? 1.18 : 0.92) * (1 + (rand() - 0.5) * 0.1);
    if (!rib && (x + y * 3) % 7 === 0) put(x, y, 230, 226, 190); // 刺
    else put(x, y, 70 * k, 140 * k, 62 * k);
  }
};
painters[TILE.cactusTop] = (put, rand) => {
  for (let y = 0; y < TILE_PX; y++) for (let x = 0; x < TILE_PX; x++) {
    const d = Math.hypot(x - 7.5, y - 7.5);
    const k = (d > 5 ? 0.85 : d > 3 ? 1.1 : 0.95) * (1 + (rand() - 0.5) * 0.1);
    put(x, y, 78 * k, 150 * k, 68 * k);
  }
};
// 冰：淡蓝色，有几道白色的裂纹
painters[TILE.ice] = (put, rand) => {
  for (let y = 0; y < TILE_PX; y++) for (let x = 0; x < TILE_PX; x++) {
    const k = 1 + (rand() - 0.5) * 0.06;
    const crack = x - y === 4 || x + y === 18 || (y === 10 && x > 2 && x < 8);
    if (crack) put(x, y, 236, 246, 252);
    else put(x, y, 160 * k, 200 * k, 236 * k);
  }
};
// 砂岩：沙色的横向层理
painters[TILE.sandstoneSide] = (put, rand) => {
  for (let y = 0; y < TILE_PX; y++) {
    const band = y < 3 ? 1.08 : y % 5 === 0 ? 0.88 : 1;
    for (let x = 0; x < TILE_PX; x++) {
      const k = band * (1 + (rand() - 0.5) * 0.08);
      put(x, y, 214 * k, 192 * k, 134 * k);
    }
  }
};
painters[TILE.sandstoneTop] = (put, rand) => fill(put, rand, [220, 200, 142], 0.08);

// 鳞片和护甲图标
painters[TILE.scale] = (put, rand) => {
  transparent(put);
  for (let y = 3; y < 14; y++) for (let x = 3; x < 13; x++) {
    const d = Math.hypot((x - 7.5) / 4.6, (y - 8) / 5.2);
    if (d > 1) continue;
    const k = 1 + (rand() - 0.5) * 0.12;
    const ridge = (x + y) % 4 === 0;
    put(x, y, (ridge ? 150 : 200) * k, (ridge ? 120 : 168) * k, (ridge ? 70 : 100) * k);
  }
};
function armor(base, dark) {
  return (put, rand) => {
    transparent(put);
    for (let y = 2; y < 15; y++) for (let x = 1; x < 15; x++) {
      const sleeve = y < 6 && (x < 4 || x > 11);
      const body = x >= 4 && x <= 11;
      const neck = y < 4 && x >= 6 && x <= 9;
      if ((!sleeve && !body) || neck) continue;
      const k = 1 + (rand() - 0.5) * 0.1;
      const edge = x === 4 || x === 11 || y === 14 || (sleeve && (y === 5));
      const c = edge ? dark : base;
      put(x, y, c[0] * k, c[1] * k, c[2] * k);
    }
  };
}
painters[TILE.scaleArmor] = armor([206, 172, 104], [140, 108, 60]);
painters[TILE.ironArmor] = armor([196, 200, 208], [110, 114, 124]);

// 钓竿：斜着的竹竿，竿尖垂下一根线和红白浮漂
painters[TILE.fishingRod] = (put, rand) => {
  transparent(put);
  for (let i = 1; i < 13; i++) {
    const k = 1 + (rand() - 0.5) * 0.2;
    const knot = i % 4 === 0;
    put(i, 14 - i, (knot ? 120 : 176) * k, (knot ? 96 : 140) * k, (knot ? 50 : 72) * k);
    put(i + 1, 14 - i, 128 * k, 96 * k, 50 * k);
  }
  for (let y = 3; y < 11; y++) put(13, y, 230, 230, 230);
  put(12, 11, 220, 40, 40); put(13, 11, 220, 40, 40); put(14, 11, 220, 40, 40);
  put(12, 12, 245, 245, 245); put(13, 12, 245, 245, 245); put(14, 12, 245, 245, 245);
};
// 鱼：侧面的鱼身、尾巴和眼睛
function fish(body, belly, fin) {
  return (put, rand) => {
    transparent(put);
    for (let y = 4; y < 13; y++) for (let x = 1; x < 12; x++) {
      const d = Math.hypot((x - 6.5) / 5.2, (y - 8.2) / 3.6);
      if (d > 1) continue;
      const k = 1 + (rand() - 0.5) * 0.1;
      const c = y > 9 ? belly : body;
      put(x, y, c[0] * k, c[1] * k, c[2] * k);
    }
    for (let y = 5; y < 12; y++) {
      const w = Math.abs(y - 8.2) < 1 ? 1 : 3;
      for (let x = 12; x < 12 + w && x < 16; x++) put(x, y, fin[0], fin[1], fin[2]);
    }
    for (let x = 5; x < 9; x++) put(x, 4, fin[0], fin[1], fin[2]);
    put(3, 7, 20, 20, 30);
  };
}
painters[TILE.rawFish] = fish([120, 150, 170], [210, 222, 226], [90, 116, 136]);
painters[TILE.goldfin] = fish([226, 170, 60], [246, 224, 160], [230, 110, 40]);
painters[TILE.cookedFish] = fish([170, 108, 56], [206, 150, 86], [130, 80, 40]);

// 小船：侧面看的木船，船舷深一点
painters[TILE.boat] = (put, rand) => {
  transparent(put);
  for (let y = 7; y < 13; y++) {
    const inset = y - 7 > 2 ? y - 9 : 0;
    for (let x = 1 + inset; x < 15 - inset; x++) {
      const k = 1 + (rand() - 0.5) * 0.15;
      const rim = y === 7;
      const plank = y % 2 === 0;
      put(x, y, (rim ? 120 : plank ? 170 : 186) * k, (rim ? 82 : plank ? 124 : 138) * k, (rim ? 44 : plank ? 70 : 80) * k);
    }
  }
  for (let y = 4; y < 7; y++) { put(4, y, 110, 76, 40); put(11, y, 110, 76, 40); } // 船桨
};

// 野花：细茎、两片叶子，顶上一朵花（透明底，交叉贴图）
function flower(petal, center, shape) {
  return (put, rand) => {
    transparent(put);
    for (let y = 7; y < 16; y++) put(8, y, 70, 140, 60);
    for (const [x, y] of [[6, 12], [7, 11], [9, 10], [10, 9]]) put(x, y, 86, 160, 70);
    for (let y = 1; y < 9; y++) for (let x = 3; x < 14; x++) {
      const dx = x - 8;
      const dy = y - 4.5;
      if (!shape(dx, dy)) continue;
      const k = 1 + (rand() - 0.5) * 0.15;
      const c = Math.hypot(dx, dy) < 1.3 ? center : petal;
      put(x, y, c[0] * k, c[1] * k, c[2] * k);
    }
  };
}
// 红铃花：倒挂的铃铛
painters[TILE.flowerRed] = flower([214, 52, 66], [250, 210, 120], (dx, dy) => dy > -3 && Math.abs(dx) <= 2 + (dy > 1 ? 1 : 0) && dy < 3);
// 蓝星花：五角星一样的尖花瓣
painters[TILE.flowerBlue] = flower([86, 116, 232], [246, 246, 250], (dx, dy) => Math.abs(dx) + Math.abs(dy) <= 3.2 || (Math.abs(dx) <= 0.5 && Math.abs(dy) <= 4));
// 黄绒菊：圆圆的绒球
painters[TILE.flowerYellow] = flower([246, 204, 52], [196, 120, 30], (dx, dy) => Math.hypot(dx, dy * 1.1) <= 3.4);

// 彩色玻璃：带颜色的边框，中间大多透明，几道斜的色带
function stained(rgb) {
  return (put) => {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const edge = x === 0 || y === 0 || x === 15 || y === 15;
      const streak = (x + y) % 7 === 0 || (x - y + 16) % 11 === 0;
      if (edge) put(x, y, rgb[0] * 0.75, rgb[1] * 0.75, rgb[2] * 0.75);
      else if (streak) put(x, y, rgb[0], rgb[1], rgb[2]);
      else put(x, y, 0, 0, 0, 0);
    }
  };
}
painters[TILE.stainedRed] = stained([226, 70, 80]);
painters[TILE.stainedBlue] = stained([90, 130, 236]);
painters[TILE.stainedYellow] = stained([246, 210, 70]);

// 玻璃瓶：淡蓝的瓶身，亮边；萤火虫瓶里有几个黄绿色的亮点，蜂蜜瓶里是金黄的蜜
function jar(content) {
  return (put, rand) => {
    transparent(put);
    for (let y = 3; y < 16; y++) for (let x = 2; x < 14; x++) {
      const edge = x === 2 || x === 13 || y === 15 || y === 3;
      const neck = y < 5 && (x < 4 || x > 11);
      if (neck) continue;
      if (edge) put(x, y, 200, 226, 236);
      else if (content === 'glow') put(x, y, 40, 52, 40); // 深色的瓶子里面，衬得亮点更亮
      else if (content === 'honey' && y >= 6) {
        const shine = x === 4 && y < 12;
        const v = 1 - (y - 6) * 0.035 + (rand() - 0.5) * 0.08;
        if (shine) put(x, y, 255, 236, 160);
        else put(x, y, Math.round(232 * v), Math.round(156 * v), Math.round(36 * v));
      } else put(x, y, 170, 206, 222, 110);
    }
    if (content === 'glow') {
      for (let i = 0; i < 6; i++) {
        const x = 4 + Math.floor(rand() * 8);
        const y = 6 + Math.floor(rand() * 8);
        put(x, y, 236, 255, 120);
        put(x + 1, y, 190, 230, 90);
      }
    }
    for (let x = 4; x < 12; x++) for (let y = 0; y < 3; y++) put(x, y, 150, 110, 64); // 木盖子
  };
}
painters[TILE.emptyJar] = jar(null);
painters[TILE.fireflyJar] = jar('glow');
painters[TILE.honeyJar] = jar('honey');

// 告示牌图标：一块木板钉在小木桩上，板上几道字的痕迹
painters[TILE.sign] = (put, rand) => {
  transparent(put);
  for (let y = 10; y < 16; y++) for (let x = 7; x < 9; x++) put(x, y, 110, 78, 44);
  for (let y = 2; y < 10; y++) {
    for (let x = 1; x < 15; x++) {
      const edge = y === 2 || y === 9 || x === 1 || x === 14;
      const v = (edge ? 0.78 : 1) * (1 + (rand() - 0.5) * 0.1);
      put(x, y, Math.round(196 * v), Math.round(156 * v), Math.round(98 * v));
    }
  }
  for (const [y, from, to] of [[4, 3, 12], [6, 3, 10], [8, 3, 8]]) for (let x = from; x <= to; x++) if (rand() > 0.2) put(x, y, 92, 62, 34);
};

// 弹弓：Y 字形的木叉，两头之间一根皮筋，中间兜着一颗石子
painters[TILE.slingshot] = (put, rand) => {
  transparent(put);
  const wood = (x, y) => put(x, y, 150 + Math.floor(rand() * 20), 104, 58);
  for (let y = 8; y < 16; y++) for (let x = 7; x < 9; x++) wood(x, y); // 把手
  for (let i = 0; i < 7; i++) {
    for (let t = 0; t < 2; t++) {
      wood(7 - i + t, 8 - i); // 左叉
      wood(8 + i - t, 8 - i); // 右叉
    }
  }
  for (let x = 2; x < 14; x++) {
    const sag = Math.round(Math.sin(((x - 2) / 11) * Math.PI) * 2);
    put(x, 2 + sag, 200, 190, 150); // 皮筋
  }
  for (const [x, y] of [[7, 4], [8, 4], [7, 5], [8, 5]]) put(x, y, 130, 130, 136);
};
// 石子：几颗圆圆的灰色小石头
painters[TILE.pebble] = (put, rand) => {
  transparent(put);
  for (const [cx, cy, r] of [[6, 9, 3.2], [11, 6, 2.4], [10, 12, 2.2]]) {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const d = Math.hypot(x - cx, (y - cy) * 1.15);
      if (d > r) continue;
      const v = 1 - (y - cy) / (r * 4) + (rand() - 0.5) * 0.12;
      put(x, y, Math.round(150 * v), Math.round(150 * v), Math.round(156 * v));
    }
  }
};

// 篝火的火苗：下面黄白、往上变橙红，几簇尖尖的火舌（贴在交叉的两片上）
painters[TILE.campfireFlame] = (put, rand) => {
  transparent(put);
  const tongues = [[4, 9], [8, 13], [11, 10], [6, 7]]; // [中心 x, 高度]
  for (const [cx, h] of tongues) {
    for (let y = 0; y < h; y++) {
      const py = 15 - y;
      const w = Math.max(0, Math.round((1 - y / h) * 2.6));
      for (let x = cx - w; x <= cx + w; x++) {
        const k = y / h;
        const core = Math.abs(x - cx) < w * 0.5 && k < 0.5;
        if (core) put(x, py, 255, 244, 170);
        else put(x, py, 250, Math.round(190 - k * 120), Math.round(50 - k * 40));
      }
    }
  }
  for (let i = 0; i < 4; i++) put(3 + Math.floor(rand() * 10), 2 + Math.floor(rand() * 4), 255, 200, 90); // 火星
};
// 篝火图标：两根交叉的木头上一团火
painters[TILE.campfire] = (put, rand) => {
  transparent(put);
  for (let i = 0; i < 12; i++) {
    for (let t = 0; t < 3; t++) {
      put(2 + i, 11 + Math.floor(i / 4) + t, 120, 84, 48);
      put(13 - i, 11 + Math.floor(i / 4) + t, 98, 70, 40);
    }
  }
  painters[TILE.campfireFlame]((x, y, r, g, b, a) => {
    if (a === 0) return;
    const ny = Math.round(y * 0.7) - 1;
    if (ny >= 0 && ny < 12) put(x, ny, r, g, b, a);
  }, rand);
};

// 树苗：细细的棕色小茎，上面几片嫩绿的叶子
painters[TILE.sapling] = (put, rand) => {
  transparent(put);
  for (let y = 7; y < 16; y++) put(7 + (y < 11 ? 0 : y % 2), y, 110, 78, 44);
  const leaf = (cx, cy, r) => {
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
      if (x * x + y * y > r * r + 1) continue;
      const v = 1 + (rand() - 0.5) * 0.25 - (y > 0 ? 0.12 : 0);
      put(cx + x, cy + y, Math.round(86 * v), Math.round(168 * v), Math.round(64 * v));
    }
  };
  leaf(7, 4, 3);
  leaf(4, 8, 2);
  leaf(11, 7, 2);
  leaf(10, 2, 1);
};

// 蜂箱：浅色木板一层层叠起来，中间一道黑色的门缝；装满时从缝里淌出蜂蜜
const HIVE_WOOD = [222, 184, 112];
function hiveSide(full) {
  return (put, rand) => {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const seam = y % 4 === 3;
      const v = (seam ? 0.72 : 1) * (1 + (rand() - 0.5) * 0.12);
      put(x, y, ...HIVE_WOOD.map((c) => Math.round(c * v)));
    }
    for (let x = 5; x < 11; x++) for (let y = 8; y < 10; y++) put(x, y, 40, 28, 16); // 出入口
    if (full) {
      // 蜂蜜从门缝上沿往下淌，几道长短不一
      const drips = [5, 7, 8, 10];
      for (const x of drips) {
        const len = 3 + Math.floor(rand() * 5);
        for (let y = 7; y < 7 + len && y < 16; y++) {
          if (y === 8 || y === 9) continue;
          put(x, y, 238, 162, 30);
        }
      }
      for (let x = 4; x < 12; x++) put(x, 7, 246, 180, 48);
    }
  };
}
painters[TILE.hiveSide] = hiveSide(false);
painters[TILE.hiveFull] = hiveSide(true);
painters[TILE.hiveTop] = (put, rand) => {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const rim = x === 0 || y === 0 || x === 15 || y === 15;
    const v = (rim ? 0.75 : 1) * (1 + (rand() - 0.5) * 0.1);
    put(x, y, ...[206, 166, 96].map((c) => Math.round(c * v)));
  }
  // 顶上几块六边形的蜂巢纹
  for (const [cx, cy] of [[5, 5], [10, 5], [7.5, 9.5], [5, 13], [10, 13]]) {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const d = Math.max(Math.abs(x - cx) * 0.87 + Math.abs(y - cy) * 0.5, Math.abs(y - cy));
      if (d > 1.4 && d < 2.3) put(x, y, 176, 128, 56);
    }
  }
};

// 堆肥箱侧面：竖着的木条，条和条之间有深色的缝
painters[TILE.composterSide] = (put, rand) => {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const gap = x % 4 === 3;
    const band = y < 2 || y > 13; // 上下各一道横木
    const v = (gap && !band ? 0.55 : band ? 0.85 : 1) * (1 + (rand() - 0.5) * 0.14);
    put(x, y, Math.round(160 * v), Math.round(118 * v), Math.round(70 * v));
  }
};
// 堆肥：棕色的土，夹着没烂完的绿叶子和小木屑
painters[TILE.compost] = (put, rand) => {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const r = rand();
    if (r < 0.12) put(x, y, 92, 136, 58);
    else if (r < 0.18) put(x, y, 150, 112, 64);
    else {
      const v = 1 + (rand() - 0.5) * 0.3;
      put(x, y, Math.round(98 * v), Math.round(72 * v), Math.round(44 * v));
    }
  }
};
// 堆好的肥：更黑更细，点点白色的菌丝
painters[TILE.compostReady] = (put, rand) => {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const v = 1 + (rand() - 0.5) * 0.3;
    if (rand() < 0.05) put(x, y, 214, 208, 190);
    else put(x, y, Math.round(62 * v), Math.round(46 * v), Math.round(30 * v));
  }
};
// 肥料：一小袋，口上扎着绳子，袋口露出黑色的肥
painters[TILE.fertilizer] = (put, rand) => {
  transparent(put);
  for (let y = 5; y < 15; y++) {
    const half = y < 7 ? 3 : Math.min(6, 3 + (y - 6));
    for (let x = 8 - half; x < 8 + half; x++) {
      const edge = x === 8 - half || x === 7 + half || y === 14;
      const v = (edge ? 0.75 : 1) * (1 + (rand() - 0.5) * 0.1);
      put(x, y, Math.round(206 * v), Math.round(178 * v), Math.round(128 * v));
    }
  }
  for (let x = 5; x < 11; x++) put(x, 6, 120, 84, 46); // 绳子
  for (let x = 6; x < 10; x++) for (let y = 2; y < 5; y++) if (rand() > 0.2) put(x, y, 62, 46, 30); // 袋口的肥
  for (const [x, y] of [[7, 10], [8, 10], [6, 11], [9, 11], [7, 12], [8, 12]]) put(x, y, 96, 150, 64); // 袋子上画一片叶子
};

// 蹦床的垫子：麦秆编的，横竖交错的格子纹
painters[TILE.trampolineTop] = (put, rand) => {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const over = (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0;
    const v = (over ? 1 : 0.8) * (1 + (rand() - 0.5) * 0.12);
    put(x, y, Math.round(226 * v), Math.round(196 * v), Math.round(110 * v));
  }
};
// 蹦床图标：侧面看，四条腿撑着一圈木框，框里绷着垫子
painters[TILE.trampoline] = (put, rand) => {
  transparent(put);
  for (const lx of [1, 13]) for (let y = 7; y < 15; y++) for (let x = lx; x < lx + 2; x++) put(x, y, 110, 78, 44);
  for (const lx of [4, 10]) for (let y = 7; y < 13; y++) for (let x = lx; x < lx + 2; x++) put(x, y, 90, 64, 36);
  for (let x = 0; x < 16; x++) for (let y = 4; y < 7; y++) {
    const v = 1 + (rand() - 0.5) * 0.1;
    put(x, y, Math.round(186 * v), Math.round(140 * v), Math.round(84 * v));
  }
  for (let x = 2; x < 14; x++) put(x, 3, 236, 206, 118); // 垫子
  for (const x of [3, 7, 11]) put(x, 2, 236, 206, 118);
};

// 铃的铜面：暖黄色，上亮下暗，带几道竖着的高光
painters[TILE.bell] = (put, rand) => {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const shine = x === 4 || x === 5 ? 1.25 : 1;
    const v = shine * (1.1 - y / 40) * (1 + (rand() - 0.5) * 0.08);
    put(x, y, Math.round(214 * v), Math.round(160 * v), Math.round(64 * v));
  }
  for (let x = 0; x < 16; x++) put(x, 13, 150, 104, 40); // 下沿一道箍
};
// 警铃图标：木架子上挂一口铃
painters[TILE.bellIcon] = (put, rand) => {
  transparent(put);
  for (let y = 2; y < 16; y++) for (const x of [1, 2, 13, 14]) put(x, y, 110, 78, 44);
  for (let x = 1; x < 15; x++) for (let y = 1; y < 3; y++) put(x, y, 150, 112, 66);
  for (let y = 3; y < 13; y++) {
    const half = y < 5 ? 1 : y < 7 ? 2 : Math.min(4, 2 + Math.floor((y - 6) / 2));
    for (let x = 8 - half; x < 8 + half; x++) {
      const v = (x === 8 - half + 1 ? 1.25 : 1) * (1 + (rand() - 0.5) * 0.1);
      put(x, y, Math.round(214 * v), Math.round(160 * v), Math.round(64 * v));
    }
  }
  put(7, 13, 120, 84, 40);
  put(8, 13, 120, 84, 40); // 铃舌
};

// 宝箱：深色的旧木板，两道铁箍，正面一把小铜锁
const TREASURE_WOOD = [104, 66, 38];
painters[TILE.treasureSide] = (put, rand) => {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const seam = y % 5 === 4;
    const v = (seam ? 0.7 : 1) * (1 + (rand() - 0.5) * 0.18);
    put(x, y, ...TREASURE_WOOD.map((c) => Math.round(c * v)));
  }
  for (const bx of [2, 13]) for (let y = 0; y < 16; y++) for (let x = bx; x < bx + 2; x++) put(x, y, 120, 122, 128); // 铁箍
  for (let y = 5; y < 10; y++) for (let x = 6; x < 10; x++) put(x, y, 224, 176, 70); // 锁
  put(7, 7, 60, 40, 20);
  put(8, 7, 60, 40, 20);
  put(7, 8, 60, 40, 20);
};
painters[TILE.treasureTop] = (put, rand) => {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const v = (x % 5 === 4 ? 0.72 : 1) * (1 + (rand() - 0.5) * 0.18);
    put(x, y, ...TREASURE_WOOD.map((c) => Math.round(c * v)));
  }
  for (const by of [2, 13]) for (let x = 0; x < 16; x++) for (let y = by; y < by + 2; y++) put(x, y, 120, 122, 128);
};
// 漂流瓶：斜躺着的绿玻璃瓶，木塞，里面卷着一张发黄的纸
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
painters[TILE.driftBottle] = (put, rand) => {
  transparent(put);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const px = x + 0.5;
    const py = y + 0.5;
    const body = segDist(px, py, 4, 12, 9.5, 6.5);
    const neck = segDist(px, py, 9.5, 6.5, 12.5, 3.5);
    const cork = segDist(px, py, 12.8, 3.2, 14, 2);
    const paper = segDist(px, py, 5, 11, 8.5, 7.5);
    if (cork < 1.3) put(x, y, 150, 104, 58);
    else if (paper < 1.1) put(x, y, 236, 220, 168);
    else if (body < 3.2 || neck < 1.4) {
      const edge = body > 2.4 && neck > 0.8;
      const shine = Math.abs(px - py - 0) < 1 && body < 2.4; // 一道高光
      const v = (edge ? 0.72 : shine ? 1.3 : 1) * (1 + (rand() - 0.5) * 0.08);
      put(x, y, Math.round(92 * v), Math.round(168 * v), Math.round(130 * v), 235);
    }
  }
};

// 红薯苗：贴着地的心形绿叶，一阶比一阶多；熟了叶子有点发黄，土里露出紫红色的红薯
function sweetPotatoPlant(stage) {
  return (put, rand) => {
    transparent(put);
    const leaves = [
      [[7, 12], [9, 13]],
      [[5, 11], [10, 11], [7, 9]],
      [[3, 10], [8, 8], [12, 10], [6, 12], [10, 13]],
      [[3, 9], [8, 7], [12, 9], [5, 11], [11, 11]],
    ][stage];
    const r = [1.6, 2, 2.4, 2.4][stage];
    for (const [cx, cy] of leaves) for (let y = cy; y < 16; y++) put(cx, y, 74, 118, 52); // 藤
    for (const [cx, cy] of leaves) {
      for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) {
        // 心形：上面两个圆鼓包，下面收尖
        const heart = y < 0 ? Math.min(Math.hypot(x + 1, y + 0.5), Math.hypot(x - 1, y + 0.5)) * 1.25 : Math.abs(x) + y * 0.9;
        if (heart > r) continue;
        const px = cx + x;
        const py = cy + y;
        if (px < 0 || px > 15 || py < 0 || py > 15) continue;
        const k = 1 + (rand() - 0.5) * 0.2;
        const yellow = stage === 3 && rand() < 0.25;
        put(px, py, (yellow ? 156 : 72) * k, (yellow ? 162 : 152) * k, (yellow ? 64 : 58) * k);
      }
    }
    if (stage === 3) {
      // 两个半埋在土里的红薯，上面亮一点
      for (const cx of [4.5, 11]) for (let y = 13; y < 16; y++) for (let x = Math.floor(cx - 2); x <= Math.ceil(cx + 2); x++) {
        if (Math.hypot((x - cx) / 1.8, (y - 15) / 1.6) > 1) continue;
        const k = (1 + (rand() - 0.5) * 0.15) * (y === 13 || (y === 14 && Math.abs(x - cx) > 1) ? 1.15 : 0.92);
        put(x, y, 140 * k, 56 * k, 86 * k);
      }
    }
  };
}
for (let s = 0; s < 4; s++) painters[TILE.potato0 + s] = sweetPotatoPlant(s);

// 红薯：两头尖尖的紫红色块根，带几个小坑和根须；烤红薯皮烤焦了，中间裂开露出金黄的瓤
function sweetPotato(roasted) {
  return (put, rand) => {
    transparent(put);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const along = (x - 7.5) * 0.92 + (y - 8.5) * 0.4; // 斜着摆
      const across = -(x - 7.5) * 0.4 + (y - 8.5) * 0.92;
      const d = Math.hypot(along / 6.6, across / 3.2);
      if (d > 1) continue;
      const k = (1 + (rand() - 0.5) * 0.16) * (across < -1 ? 1.12 : across > 1.5 ? 0.85 : 1);
      if (roasted && Math.abs(across + 0.3) < 0.9 && Math.abs(along) < 4.5) put(x, y, 246 * k, 172 * k, 58 * k); // 裂口里的瓤
      else if (roasted) put(x, y, 104 * k, 54 * k, 40 * k);
      else if (rand() < 0.06) put(x, y, 110, 40, 64); // 小坑
      else put(x, y, 166 * k, 64 * k, 98 * k);
    }
    const tail = roasted ? [70, 40, 30] : [196, 150, 120];
    put(1, 4, ...tail);
    put(14, 13, ...tail);
    if (roasted) for (const [x, y] of [[6, 2], [7, 1], [9, 2], [10, 1]]) put(x, y, 230, 230, 236, 150); // 热气
  };
}
painters[TILE.sweetPotato] = sweetPotato(false);
painters[TILE.roastSweetPotato] = sweetPotato(true);

export function createAtlasCanvas(seed = 2024) {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_COLS * TILE_PX;
  canvas.height = ATLAS_ROWS * TILE_PX;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(canvas.width, canvas.height);
  for (const [tile, paint] of Object.entries(painters)) {
    paint(painter(img, Number(tile)), mulberry32(seed + Number(tile) * 101));
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}
