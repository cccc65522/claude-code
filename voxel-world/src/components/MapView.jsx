import { useEffect, useRef } from 'react';
import { SCARF_COLORS, isPet } from '../game/pets.js';

const MINI_RANGE = 64; // 小地图显示玩家周围 64×64 格

// 画玩家箭头：地图上北（-z）在上，所以朝向 yaw=0（面朝 -z）时箭头朝上
function drawArrow(ctx, x, y, yaw, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-yaw);
  ctx.beginPath();
  ctx.moveTo(0, -size);
  ctx.lineTo(size * 0.7, size * 0.8);
  ctx.lineTo(0, size * 0.35);
  ctx.lineTo(-size * 0.7, size * 0.8);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#1d2433';
  ctx.lineWidth = 2;
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawBed(ctx, x, y, size) {
  ctx.beginPath();
  ctx.arc(x, y, size, 0, Math.PI * 2);
  ctx.fillStyle = '#e53935';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.fill();
  ctx.stroke();
}

// 宝藏：红色的叉，白边
function drawCross(ctx, x, y, size) {
  ctx.save();
  ctx.lineCap = 'round';
  for (const [color, width] of [['#ffffff', size * 0.75], ['#d32f2f', size * 0.42]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x - size, y - size);
    ctx.lineTo(x + size, y + size);
    ctx.moveTo(x + size, y - size);
    ctx.lineTo(x - size, y + size);
    ctx.stroke();
  }
  ctx.restore();
}

// 宠物：围巾颜色的小爱心，白边；大地图上旁边写名字
function drawPet(ctx, x, y, size, pet, label) {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.moveTo(0, size * 0.9);
  ctx.bezierCurveTo(-size * 1.5, -size * 0.1, -size * 0.6, -size * 1.2, 0, -size * 0.35);
  ctx.bezierCurveTo(size * 0.6, -size * 1.2, size * 1.5, -size * 0.1, 0, size * 0.9);
  ctx.closePath();
  ctx.fillStyle = SCARF_COLORS[pet.color].color;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.fill();
  ctx.stroke();
  if (label) {
    ctx.font = '600 15px system-ui, "PingFang SC", "Noto Sans CJK SC", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.strokeText(pet.name, size + 5, 0);
    ctx.fillStyle = '#1d2433';
    ctx.fillText(pet.name, size + 5, 0);
  }
  ctx.restore();
}

/**
 * 地图。mode="mini"：右上角的小地图；mode="full"：整个世界（按 M 打开）。
 * map 是 game/map.js 的 MapData；playerRef 里有位置、朝向和床的位置（spawn）。
 * treasures：漂流瓶藏宝图上的宝藏 [[x,y,z], ...]，画成红叉；小地图上画不下的贴在边上。
 * animals：动物列表，里面的宠物画成围巾颜色的小爱心（大地图上带名字）。
 */
export default function MapView({ map, playerRef, treasures = [], animals = [], mode, onClose, isTouch }) {
  const canvasRef = useRef(null);
  const source = useRef(null);

  useEffect(() => {
    // 整张地图先画到一张 256×256 的离屏画布上，有变化时才更新
    const off = document.createElement('canvas');
    off.width = map.w;
    off.height = map.h;
    source.current = { canvas: off, ctx: off.getContext('2d'), version: -1 };
  }, [map]);

  useEffect(() => {
    let raf = 0;
    let last = 0;
    const draw = (t) => {
      raf = requestAnimationFrame(draw);
      if (t - last < (mode === 'mini' ? 100 : 200)) return; // 小地图每秒刷新 10 次就够了
      last = t;
      const canvas = canvasRef.current;
      const src = source.current;
      if (!canvas || !src) return;
      if (src.version !== map.version) {
        src.ctx.putImageData(new ImageData(map.pixels, map.w, map.h), 0, 0);
        src.version = map.version;
      }
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      const p = playerRef.current;
      const W = canvas.width;
      ctx.fillStyle = '#ded6be';
      ctx.fillRect(0, 0, W, W);
      if (mode === 'mini') {
        const scale = W / MINI_RANGE;
        const sx = p.pos[0] - MINI_RANGE / 2;
        const sz = p.pos[2] - MINI_RANGE / 2;
        ctx.drawImage(src.canvas, sx, sz, MINI_RANGE, MINI_RANGE, 0, 0, W, W);
        if (p.spawn) {
          const bx = (p.spawn[0] + 0.5 - sx) * scale;
          const bz = (p.spawn[2] + 0.5 - sz) * scale;
          if (bx > 0 && bx < W && bz > 0 && bz < W) drawBed(ctx, bx, bz, 4);
        }
        for (const [tx, , tz] of treasures) {
          const cx = (tx + 0.5 - sx) * scale;
          const cz = (tz + 0.5 - sz) * scale;
          const inside = cx > 0 && cx < W && cz > 0 && cz < W;
          const m = 8;
          drawCross(ctx, Math.min(W - m, Math.max(m, cx)), Math.min(W - m, Math.max(m, cz)), inside ? 5 : 4.5);
        }
        for (const a of animals) {
          if (!isPet(a)) continue;
          const ax = (a.pos[0] - sx) * scale;
          const az = (a.pos[2] - sz) * scale;
          if (ax > 0 && ax < W && az > 0 && az < W) drawPet(ctx, ax, az, 4.5, a.pet, false);
        }
        drawArrow(ctx, W / 2, W / 2, p.yaw, 7);
      } else {
        const scale = W / map.w;
        ctx.drawImage(src.canvas, 0, 0, map.w, map.h, 0, 0, W, W);
        if (p.spawn) drawBed(ctx, (p.spawn[0] + 0.5) * scale, (p.spawn[2] + 0.5) * scale, 6);
        for (const [tx, , tz] of treasures) drawCross(ctx, (tx + 0.5) * scale, (tz + 0.5) * scale, 8);
        for (const a of animals) if (isPet(a)) drawPet(ctx, a.pos[0] * scale, a.pos[2] * scale, 7, a.pet, true);
        drawArrow(ctx, p.pos[0] * scale, p.pos[2] * scale, p.yaw, 10);
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [map, playerRef, treasures, animals, mode]);

  if (mode === 'mini') {
    return <canvas ref={canvasRef} className="minimap" width={180} height={180} aria-label="小地图" role="img" />;
  }
  const pct = Math.round(map.exploredFraction() * 100);
  const pets = animals.some(isPet);
  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel map-panel" role="dialog" aria-label="地图">
        <div className="bag-head">
          <h2>地图</h2>
          <button type="button" className="close" onClick={onClose} aria-label="关闭">×</button>
        </div>
        <canvas ref={canvasRef} className="fullmap" width={768} height={768} />
        <p className="bag-foot">
          白色箭头是你，红点是你的床{treasures.length ? '，红叉是藏宝图上的宝藏（走过去往下挖）' : ''}{pets ? '，彩色的心是你的宠物' : ''}。已经探索了 {pct}%，没去过的地方是空白。{isTouch ? '点 × 回到游戏' : '按 M 或点 × 回到游戏'}
        </p>
      </div>
    </div>
  );
}
