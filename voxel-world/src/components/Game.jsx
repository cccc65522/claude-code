import { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { ChunkRenderer } from '../game/renderer.js';
import { lightBrightness } from '../game/light.js';
import { sound, soundMaterial, stepFootsteps } from '../game/sound.js';
import { raycast } from '../game/raycast.js';
import { EYE_HEIGHT, eyeInWater, overlapsBlock, stepPlayer, touchesBlock } from '../game/player.js';
import { AIR, BLOCKS, CACTUS, CAMPFIRE, CHEST, isSign, EGG, FARMLAND, ICE, TORCH, WATER, FIREFLY_JAR, HIVE_BASE, COMPOSTER_BASE, TREASURE, flowerSoil, isComposter, isCrop, isFlower, isHive, isLiquid, isSapling, saplingSoil } from '../game/blocks.js';
import { BIOMES } from '../game/biomes.js';
import { WEATHER, precipitationAt, sheltered, stepWeather } from '../game/weather.js';
import { chestKey, emptyChestInto } from '../game/home.js';
import { doorPlacement, ladderPlacement, toggleDoor } from '../game/building.js';
import { GROW_STEP, SEED_CROPS, cropDrops, plantTarget } from '../game/farming.js';
import {
  BUCKET, SURVIVAL_HOTBAR, WATER_BUCKET, addItem, countOf, dropFor, itemName, takeItem,
} from '../game/items.js';
import { digInfo, toolKindName } from '../game/tools.js';
import { EXHAUSTION, addExhaustion, fallDamage, hurt, regenerate, updateAir, updateHunger } from '../game/health.js';
import { attackDamage } from '../game/tools.js';
import { SWEET_POTATO, DRIFT_BOTTLE, FERTILIZER, HONEY_JAR, PEBBLE, SIGN_ITEM, SLINGSHOT, BOAT, COAL, DOOR_ITEM, EMPTY_JAR, FISHING_ROD, LADDER_ITEM, SEEDS, STONE_HOE, armorOf, armoredDamage, bonusDrop } from '../game/items.js';
import { CATCH_REACH, CATCH_SIZE, glowOf, isFireflyTime, updateFireflies } from '../game/fireflies.js';
import { harvestHive, isBeeTime, updateBees } from '../game/bees.js';
import { NEAR_HINT, openBottle, removeSite, siteKey, treasureLoot } from '../game/treasure.js';
import { HEAR_DISTANCE, RING_COOLDOWN, bellAlarms, bellKey, directionText, scareMonsters, scaredDirection } from '../game/bell.js';
import { READY as COMPOST_READY, compostLevel, describeComposter, fertilizePlan, useComposter } from '../game/compost.js';
import { signFace, signKey, signPlacement } from '../game/signs.js';
import { COOLDOWN as SHOT_COOLDOWN, MAX_SHOTS, PEBBLE_DAMAGE, createShot, stepShots } from '../game/slingshot.js';
import { BURN_DAMAGE, campfireKey, describeCampfire, emptyCampfireInto, fleeDirection, stepCampfires, useCampfire } from '../game/campfire.js';
import { boatPlacement, createBoat, dismountSpot, seatPosition, stepBoat } from '../game/boats.js';
import { CAST_REACH, bobberOffset, castTarget, createLine, lineBroken, reel, stepLine } from '../game/fishing.js';
import {
  damageMonster, rayHitMonster, shouldRemove, stepMonster, trySpawn, DISSOLVE_SECONDS, SUNLIT,
} from '../game/monsters.js';
import {
  BABY_SCALE, SPECIES, animalDrops, animalName, breed, damageAnimal, feedAnimal, foodFor, shouldRemoveAnimal,
  stepAnimal, trySpawnAnimal,
} from '../game/animals.js';
import { SCARF_COLORS, canTame, isPet, petStatus, shootable, tamePet } from '../game/pets.js';
import { DAY_SECONDS, clockText, skyAt, wrapTime } from '../game/daynight.js';

const REACH = 6;
const REPEAT_SECONDS = 0.22;
const SKY_DISTANCE = 200;
const FLUID_STEP = 0.25; // 水每 0.25 秒流一格

// 给 Lambert 材质加上天光和火把光：每个顶点带 skyLight 和 blockLight（0–1）。
// 日光/月光照明先乘上天光（洞里、屋里是暗的），再和火把照明取较亮的那个，
// 所以白天火把不会把东西照得过曝，洞里只有火把能照亮。
function withBlockLight(material) {
  const torch = { value: new THREE.Color('#ffc27a') };
  material.userData.torch = torch;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTorchColor = torch;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float blockLight;\nattribute float skyLight;\nvarying float vBlockLight;\nvarying float vSkyLight;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBlockLight = blockLight;\nvSkyLight = skyLight;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uTorchColor;\nvarying float vBlockLight;\nvarying float vSkyLight;')
      .replace(
        '#include <opaque_fragment>',
        'outgoingLight *= max(vSkyLight, 0.035);\noutgoingLight = max(outgoingLight, diffuseColor.rgb * vBlockLight * uTorchColor);\n#include <opaque_fragment>',
      );
  };
  return material;
}

// ---------- 天空：颜色、光照、太阳、月亮、星星、雾、水下 ----------
function Environment({ world, playerRef, timeRef, activeRef, cloudMaterial, weatherRef }) {
  const { scene, camera } = useThree();
  const sun = useRef();
  const hemi = useRef();
  const sunMesh = useRef();
  const moonMesh = useRef();
  const stars = useRef();

  const { background, fog, starGeometry } = useMemo(() => {
    const pts = [];
    let s = 12345;
    const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < 700; i++) {
      // 只在上半球撒星星
      const u = rand() * 2 * Math.PI;
      const v = rand() * 0.95 + 0.05;
      const r = Math.sqrt(1 - v * v);
      pts.push(Math.cos(u) * r * SKY_DISTANCE, v * SKY_DISTANCE, Math.sin(u) * r * SKY_DISTANCE);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return { background: new THREE.Color(), fog: new THREE.Fog(0xffffff, 28, 92), starGeometry: g };
  }, []);

  useEffect(() => {
    scene.background = background;
    scene.fog = fog;
    return () => {
      scene.background = null;
      scene.fog = null;
      starGeometry.dispose();
    };
  }, [scene, background, fog, starGeometry]);

  const tmp = useMemo(() => ({ c: new THREE.Color(), warm: new THREE.Color('#ffc890'), white: new THREE.Color('#fffaf0'), moon: new THREE.Color('#a8bcff'), night: new THREE.Color('#6676b0'), deep: new THREE.Color('#06213f'), shallow: new THREE.Color('#1557a0') }), []);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.1);
    const weather = weatherRef.current;
    if (activeRef.current) {
      timeRef.current = wrapTime(timeRef.current + dt / DAY_SECONDS);
      stepWeather(weather, dt);
    }
    const s = skyAt(timeRef.current);
    const p = playerRef.current;
    const wet = weather.intensity; // 0 晴 … 1 下得正大：天变灰、光变弱、雾变近

    // 天空和雾同色，远处的地形会融进天空
    background.setRGB(s.sky[0], s.sky[1], s.sky[2], THREE.SRGBColorSpace);
    if (wet > 0) {
      const g = 0.18 + 0.32 * s.day;
      tmp.c.setRGB(g, g * 1.04, g * 1.1, THREE.SRGBColorSpace);
      background.lerp(tmp.c, 0.75 * wet);
    }
    const underwater = eyeInWater(world, p);
    if (underwater) {
      tmp.c.copy(tmp.deep).lerp(tmp.shallow, s.day);
      background.copy(tmp.c);
      fog.color.copy(tmp.c);
      fog.near = 0.5;
      fog.far = 9;
    } else {
      fog.color.copy(background);
      fog.near = 28 - 14 * wet;
      fog.far = 92 - 36 * wet;
    }

    // 白天用太阳当主光源，晚上换成蓝白色的月光
    const isDay = s.elevation > -0.05;
    const dir = isDay ? s.sunDir : s.sunDir.map((v) => -v);
    if (sun.current) {
      sun.current.position.set(dir[0] * 100, dir[1] * 100, dir[2] * 100);
      sun.current.intensity = (isDay ? s.sunIntensity : s.moonIntensity) * (1 - 0.65 * wet);
      if (isDay) sun.current.color.copy(tmp.white).lerp(tmp.warm, s.dusk);
      else sun.current.color.copy(tmp.moon);
    }
    if (hemi.current) {
      hemi.current.intensity = s.ambient * (1 - 0.3 * wet);
      hemi.current.color.copy(tmp.white).lerp(tmp.night, 1 - s.day);
    }

    // 太阳、月亮、星星跟着镜头走，看起来在无限远
    const cam = camera.position;
    if (sunMesh.current) {
      sunMesh.current.position.set(cam.x + s.sunDir[0] * SKY_DISTANCE, cam.y + s.sunDir[1] * SKY_DISTANCE, cam.z + s.sunDir[2] * SKY_DISTANCE);
      sunMesh.current.lookAt(cam);
      sunMesh.current.visible = s.sunDir[1] > -0.15 && !underwater && wet < 0.5;
    }
    if (moonMesh.current) {
      moonMesh.current.position.set(cam.x - s.sunDir[0] * SKY_DISTANCE, cam.y - s.sunDir[1] * SKY_DISTANCE, cam.z - s.sunDir[2] * SKY_DISTANCE);
      moonMesh.current.lookAt(cam);
      moonMesh.current.visible = s.sunDir[1] < 0.15 && !underwater && wet < 0.5;
    }
    if (stars.current) {
      stars.current.position.copy(cam);
      stars.current.material.opacity = underwater ? 0 : s.stars * (1 - wet);
      stars.current.visible = s.stars > 0.01 && !underwater;
    }
    cloudMaterial.color.setRGB(0.07 + 0.93 * s.day, 0.08 + 0.92 * s.day, 0.13 + 0.87 * s.day);
    cloudMaterial.color.lerp(tmp.warm, s.dusk * 0.35);
    cloudMaterial.color.multiplyScalar(1 - 0.45 * wet); // 雨天的云是灰的
  });

  return (
    <>
      <hemisphereLight ref={hemi} args={['#ffffff', '#9a8a70', 1.6]} />
      <directionalLight ref={sun} intensity={1.7} />
      <mesh ref={sunMesh} renderOrder={-1}>
        <planeGeometry args={[18, 18]} />
        <meshBasicMaterial color="#fff2b0" fog={false} depthWrite={false} />
      </mesh>
      <mesh ref={moonMesh} renderOrder={-1}>
        <planeGeometry args={[12, 12]} />
        <meshBasicMaterial color="#e6ecff" fog={false} depthWrite={false} />
      </mesh>
      <points ref={stars} geometry={starGeometry} renderOrder={-2}>
        <pointsMaterial color="#ffffff" size={2} sizeAttenuation={false} transparent opacity={0} fog={false} depthWrite={false} />
      </points>
    </>
  );
}

// 雨和雪：在镜头周围一圈落下的粒子。雨是一道道浅蓝的短线，雪是慢慢飘的白点。
// 每一滴落到它那一列最高的方块就重新从上面开始，所以屋顶下面淋不到。
const DROPS = 900;
const DROP_RADIUS = 18;
function Precipitation({ world, weatherRef }) {
  const { camera } = useThree();
  const state = useMemo(() => {
    const rainPos = new Float32Array(DROPS * 6).fill(-1000);
    const snowPos = new Float32Array(DROPS * 3).fill(-1000);
    const rain = new THREE.BufferGeometry();
    rain.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
    const snow = new THREE.BufferGeometry();
    snow.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
    return {
      rain, snow, rainPos, snowPos,
      x: new Float32Array(DROPS), y: new Float32Array(DROPS), z: new Float32Array(DROPS),
      ground: new Float32Array(DROPS), kind: new Uint8Array(DROPS), // 0 不下 1 雨 2 雪
      fresh: true,
    };
  }, []);
  useEffect(() => () => {
    state.rain.dispose();
    state.snow.dispose();
  }, [state]);

  const respawn = (i, cam, anywhere) => {
    const x = cam.x + (Math.random() * 2 - 1) * DROP_RADIUS;
    const z = cam.z + (Math.random() * 2 - 1) * DROP_RADIUS;
    const fx = Math.floor(x);
    const fz = Math.floor(z);
    const kind = world.inBounds(fx, 0, fz) ? precipitationAt(world, fx, fz) : null;
    state.kind[i] = kind === 'rain' ? 1 : kind === 'snow' ? 2 : 0;
    state.x[i] = x;
    state.z[i] = z;
    state.ground[i] = world.inBounds(fx, 0, fz) ? world.topY(fx, fz) + 1 : 0;
    state.y[i] = cam.y + (anywhere ? Math.random() * 24 - 8 : 10 + Math.random() * 6);
  };

  useFrame((clock, rawDt) => {
    const dt = Math.min(rawDt, 0.1);
    const cam = camera.position;
    const active = Math.floor(DROPS * weatherRef.current.intensity);
    const { x, y, z, ground, kind, rainPos, snowPos } = state;
    if (state.fresh) {
      for (let i = 0; i < DROPS; i++) respawn(i, cam, true);
      state.fresh = false;
    }
    const t = clock.clock.elapsedTime;
    for (let i = 0; i < DROPS; i++) {
      let show = i < active && kind[i] !== 0;
      if (i < active) {
        y[i] -= (kind[i] === 2 ? 2.2 : 20) * dt;
        if (kind[i] === 2) x[i] += Math.sin(t * 1.3 + i) * 0.4 * dt; // 雪花左右飘
        const far = Math.abs(x[i] - cam.x) > DROP_RADIUS + 2 || Math.abs(z[i] - cam.z) > DROP_RADIUS + 2;
        if (y[i] < ground[i] || y[i] < cam.y - 12 || far) {
          respawn(i, cam, far);
          show = false;
        }
      }
      const r = i * 6;
      const p = i * 3;
      if (show && kind[i] === 1) {
        rainPos[r] = x[i]; rainPos[r + 1] = y[i]; rainPos[r + 2] = z[i];
        rainPos[r + 3] = x[i] + 0.04; rainPos[r + 4] = y[i] + 0.7; rainPos[r + 5] = z[i];
        snowPos[p + 1] = -1000;
      } else if (show && kind[i] === 2) {
        snowPos[p] = x[i]; snowPos[p + 1] = y[i]; snowPos[p + 2] = z[i];
        rainPos[r + 1] = -1000; rainPos[r + 4] = -1000;
      } else {
        rainPos[r + 1] = -1000; rainPos[r + 4] = -1000;
        snowPos[p + 1] = -1000;
      }
    }
    state.rain.attributes.position.needsUpdate = true;
    state.snow.attributes.position.needsUpdate = true;
  });

  return (
    <>
      <lineSegments geometry={state.rain} frustumCulled={false}>
        <lineBasicMaterial color="#b4cce8" transparent opacity={0.55} depthWrite={false} />
      </lineSegments>
      <points geometry={state.snow} frustumCulled={false}>
        <pointsMaterial color="#ffffff" size={0.13} transparent opacity={0.9} depthWrite={false} />
      </points>
    </>
  );
}

function Clouds({ world, material }) {
  const ref = useRef();
  const boxes = useMemo(() => {
    let s = world.seed;
    const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    return Array.from({ length: 36 }, () => ({
      x: rand() * world.sizeX * 1.6 - world.sizeX * 0.3,
      z: rand() * world.sizeZ * 1.6 - world.sizeZ * 0.3,
      w: 6 + rand() * 14,
      d: 4 + rand() * 10,
    }));
  }, [world]);
  useFrame((_, dt) => {
    if (!ref.current) return;
    ref.current.position.x += dt * 0.8;
    if (ref.current.position.x > world.sizeX) ref.current.position.x -= world.sizeX * 1.6;
  });
  return (
    <group ref={ref} position={[0, world.sizeY + 14, 0]}>
      {boxes.map((b, i) => (
        <mesh key={i} position={[b.x, 0, b.z]} material={material}>
          <boxGeometry args={[b.w, 1.5, b.d]} />
        </mesh>
      ))}
    </group>
  );
}

// 准星对着的方块：黑色线框；生存模式挖的时候方块慢慢变暗，表示挖的进度
function Highlight({ targetRef, digRef }) {
  const ref = useRef();
  const crack = useRef();
  const geometry = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(1.004, 1.004, 1.004)), []);
  useFrame(() => {
    const t = targetRef.current;
    if (!ref.current) return;
    ref.current.visible = !!t;
    if (t) ref.current.position.set(t.hit[0] + 0.5, t.hit[1] + 0.5, t.hit[2] + 0.5);
    const progress = digRef.current.progress;
    if (crack.current) {
      crack.current.visible = !!t && progress > 0;
      if (t) crack.current.position.copy(ref.current.position);
      crack.current.material.opacity = Math.min(0.6, progress * 0.6);
      // 越挖越碎：稍微缩一点
      crack.current.scale.setScalar(1.006 - progress * 0.03);
    }
  });
  return (
    <>
      <lineSegments ref={ref} geometry={geometry} visible={false}>
        <lineBasicMaterial color="#111111" transparent opacity={0.7} />
      </lineSegments>
      <mesh ref={crack} visible={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial color="#000000" transparent opacity={0} depthWrite={false} />
      </mesh>
    </>
  );
}

function Controller({ world, sim, renderer, materials, input, playerRef, selectedRef, modeRef, inventory, onInventory, onEdit, onMessage, statsRef, activeRef, onFlyingChange, timeRef, underwaterRef, digUiRef, hurtUiRef, onHealth, onDeath, onAir, onHunger, monsters, animals, peacefulRef, chests, onOpenChest, onSleep, map, weatherRef, lineRef, boats, onRidingChange, fireflies, bees, campfires, shots, signs, onEditSign, treasures, onOpenPet }) {
  const { camera } = useThree();
  const lastRiding = useRef(false);
  const targetRef = useRef(null);
  const statsTimer = useRef(0);
  const fluidTimer = useRef(0);
  const growTimer = useRef(0);
  const animalTimer = useRef(0);
  const mapTimer = useRef(0);
  // 音效用到的状态：脚步走了多远、上一帧在不在水里、挖方块的敲击、游泳划水
  const sfx = useRef({ walked: 0, wasInWater: false, digTick: 0, swim: 0, lastPos: null });
  const flicker = useMemo(() => ({ base: new THREE.Color('#ffc27a'), t: 0 }), []);
  const lastAir = useRef(null);
  const lastHunger = useRef(null);
  const spawnTimer = useRef(0);
  const attackTimer = useRef(0);
  const shotTimer = useRef(0); // 弹弓两发之间的间隔
  const bellTimers = useRef(new Map()); // 警铃自己响过以后的冷却
  const ringTimers = useRef(new Map()); // 手动敲铃的间隔
  const alarmToast = useRef(0); // 警铃提示别刷屏
  const treasureHints = useRef(new Set()); // 已经提示过“往下挖”的宝藏
  const lastFlying = useRef(playerRef.current.flying);
  // 生存模式挖方块的进度：key 是正在挖的方块坐标
  const digRef = useRef({ key: null, progress: 0, warned: null });

  // 生存模式：挖到的东西放进背包
  const pickUp = (id) => {
    if (id === null) return;
    addItem(inventory, id);
    if (!SURVIVAL_HOTBAR.includes(id)) onMessage(`+1 ${itemName(id)}`);
  };

  const lookDir = () => new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);

  const dig = (t) => {
    const survival = modeRef.current === 'survival';
    const [x, y, z] = t.hit;
    // 冰挖开以后变回水
    const dirty = sim.edit(x, y, z, t.block === ICE ? WATER : AIR);
    if (!dirty) return;
    const fell = sim.lastRemoved; // 因为没了支撑一起掉下来的东西
    renderer.rebuildKeys(dirty);
    sound.block(soundMaterial(t.block), [x + 0.5, y + 0.5, z + 0.5], 'break');
    // 挖掉箱子：里面的东西倒进背包
    if (t.block === CHEST) {
      const n = emptyChestInto(chests, chestKey(x, y, z), inventory);
      if (n) {
        onMessage(`箱子里的 ${n} 件东西放进了背包`);
        onInventory();
      }
    }
    // 挖开宝箱：里面的东西放进背包，地图上的红叉去掉
    if (t.block === TREASURE) {
      removeSite(treasures, [x, y, z]);
      const loot = treasureLoot();
      for (const [id, n] of loot) addItem(inventory, id, n);
      onInventory();
      sound.chime();
      onMessage(`挖开了宝箱！${loot.map(([id, n]) => `${itemName(id)} ×${n}`).join('、')}`);
    }
    // 拆掉告示牌（或者它底下的方块）：上面的字就没了
    if (isSign(t.block)) signs.delete(signKey(x, y, z));
    if (fell.some(isSign)) signs.delete(signKey(x, y + 1, z));
    // 拆掉篝火（或者篝火底下的方块）：火上烤着的东西拿回来
    for (const key of [campfireKey(x, y, z), ...(fell.includes(CAMPFIRE) ? [campfireKey(x, y + 1, z)] : [])]) {
      const n = emptyCampfireInto(campfires, key, inventory);
      if (n) {
        onMessage(`篝火上的 ${n} 样东西放进了背包`);
        onInventory();
      }
    }
    if (survival) {
      if (isCrop(t.block)) {
        for (const [id, n] of cropDrops(t.block)) for (let i = 0; i < n; i++) pickUp(id); // 收割
      } else {
        pickUp(dropFor(t.block));
        pickUp(bonusDrop(t.block)); // 树叶里的苹果、草里的野莓和麦种
      }
      addExhaustion(playerRef.current, EXHAUSTION.dig);
      // 跟着掉下来的火把、庄稼、蛋、门、梯子也捡起来
      for (const id of fell) {
        if (isCrop(id)) for (const [d, n] of cropDrops(id)) for (let i = 0; i < n; i++) pickUp(d);
        else pickUp(dropFor(id));
      }
      onInventory();
    }
    onEdit();
  };

  // 空桶：对着水源装水
  const fillBucket = () => {
    const w = raycast(world, camera.position.toArray(), lookDir().toArray(), REACH, { liquids: true });
    if (!w || !isLiquid(w.block)) return onMessage('对着水用空桶，可以装一桶水');
    if (w.block !== WATER) return onMessage('只能装不流动的水（水源）');
    const dirty = sim.edit(w.hit[0], w.hit[1], w.hit[2], AIR);
    if (!dirty) return;
    renderer.rebuildKeys(dirty);
    sound.bucket(true);
    takeItem(inventory, BUCKET);
    addItem(inventory, WATER_BUCKET);
    onInventory();
    onEdit();
  };

  // 这个位置现在有没有在下雨（下雨天鱼更容易咬钩）
  const rainingAt = (pos) => weatherRef.current.state === 'rain' && precipitationAt(world, Math.floor(pos[0]), Math.floor(pos[2])) === 'rain';

  // 钓竿：没抛竿时对着水抛竿；浮漂在水里时右键收竿（咬钩时收竿才钓得到）
  const fish = () => {
    const line = lineRef.current;
    if (line) {
      lineRef.current = null;
      sound.reel();
      const got = reel(line);
      if (got === null) return onMessage('什么也没钓到：等浮漂往下一沉、听到水声再收竿');
      if (modeRef.current === 'survival') {
        addItem(inventory, got);
        addExhaustion(playerRef.current, EXHAUSTION.dig);
        onInventory();
      }
      sound.pickup();
      return onMessage(`钓到了${itemName(got)}！`);
    }
    const w = raycast(world, camera.position.toArray(), lookDir().toArray(), CAST_REACH, { liquids: true });
    const r = castTarget(world, w && isLiquid(w.block) ? w.hit : null);
    if (r.error) return onMessage(r.error);
    lineRef.current = createLine(r.pos, { raining: rainingAt(r.pos) });
    sound.cast();
    sound.splash(r.pos, false);
  };

  // ---------- 萤火虫 ----------
  // 选着空瓶对着萤火虫右键：装进瓶子里（比方块近的才算）
  const catchFirefly = () => {
    // 萤火虫的位置是亮点的中心：碰撞盒以它为中心，比亮点大一圈，好抓一点
    const boxes = fireflies.filter((f) => f.dissolve === 0).map((f) => ({ fly: f, pos: [f.pos[0], f.pos[1] - CATCH_SIZE, f.pos[2]], half: CATCH_SIZE, height: CATCH_SIZE * 2, dissolve: 0 }));
    const hit = rayHitMonster(camera.position.toArray(), lookDir().toArray(), CATCH_REACH, boxes);
    const t = targetRef.current;
    if (!hit || (t && t.distance < hit.distance)) {
      return onMessage(isFireflyTime(timeRef.current) ? '对准一只萤火虫再右键（它们会飘来飘去）' : '萤火虫天黑以后才出来，在平原和森林的花草上面');
    }
    fireflies.splice(fireflies.indexOf(hit.monster.fly), 1);
    if (modeRef.current === 'survival') {
      takeItem(inventory, EMPTY_JAR);
      addItem(inventory, FIREFLY_JAR);
      onInventory();
    }
    sound.chime([880, 1320, 1760], 0.05);
    onMessage('抓到一只萤火虫！萤火虫瓶可以放在方块上当灯');
  };

  // ---------- 弹弓 ----------
  // 右键射一颗石子出去（生存模式要有石子，创造模式不用）
  const shoot = () => {
    if (shotTimer.current > 0) return;
    const survival = modeRef.current === 'survival';
    if (survival && countOf(inventory, PEBBLE) <= 0) return onMessage('没有石子了：石头 ×1 能合成 4 颗石子');
    if (shots.length >= MAX_SHOTS) return;
    shotTimer.current = SHOT_COOLDOWN;
    const dir = lookDir();
    const origin = camera.position.clone().addScaledVector(dir, 0.4);
    shots.push(createShot(origin.toArray(), dir.toArray()));
    if (survival) {
      takeItem(inventory, PEBBLE);
      addExhaustion(playerRef.current, EXHAUSTION.attack);
      onInventory();
    }
    sound.cast();
  };

  // ---------- 篝火 ----------
  // 右键篝火：放一样生的上去烤，或者把烤好的拿走
  const cookOn = (t) => {
    const r = useCampfire(campfires, campfireKey(...t.hit), inventory);
    if (r.error) return onMessage(r.error);
    onInventory();
    onEdit();
    if (r.added) {
      sound.block('wood', [t.hit[0] + 0.5, t.hit[1] + 0.5, t.hit[2] + 0.5], 'place');
      return onMessage(`把${itemName(r.added)}放到火上了，10 秒后好`);
    }
    sound.pickup();
    onMessage(`拿到了${r.collected.map(([id, n]) => `${itemName(id)} ×${n}`).join('、')}`);
  };

  // ---------- 蜂箱 ----------
  // 选着空瓶对着装满的蜂箱右键：装一瓶蜂蜜，蜂箱变空
  const collectHoney = (t) => {
    const r = harvestHive(world, ...t.hit);
    if (!r.ok) return onMessage(r.reason);
    const dirty = sim.edit(...t.hit, HIVE_BASE);
    if (dirty) renderer.rebuildKeys(dirty);
    if (modeRef.current === 'survival') {
      takeItem(inventory, EMPTY_JAR);
      addItem(inventory, HONEY_JAR);
      onInventory();
    }
    sound.pickup();
    onMessage('装了一瓶蜂蜜！吃完瓶子还会留下');
    onEdit();
  };

  // ---------- 堆肥箱 ----------
  // 右键堆肥箱：好了就拿肥料，不然放一样植物进去（手上的能堆就用手上的，不然自动挑树叶、树苗、麦种、仙人掌）
  const fillComposter = (t) => {
    const survival = modeRef.current === 'survival';
    const level = compostLevel(t.block);
    const at = [t.hit[0] + 0.5, t.hit[1] + 0.5, t.hit[2] + 0.5];
    const r = useComposter(level, inventory, selectedRef.current, Math.random, !survival);
    if (r.error) return onMessage(r.error);
    if (r.level !== level) {
      const dirty = sim.edit(...t.hit, COMPOSTER_BASE + r.level);
      if (dirty) renderer.rebuildKeys(dirty);
    }
    if (r.collected) {
      addItem(inventory, FERTILIZER);
      sound.pickup();
      onMessage('拿到一份肥料：放到快捷栏最后一格，对着小麦、树苗或草地右键');
    } else {
      sound.block('leaves', at, 'place');
      if (r.level === COMPOST_READY) onMessage('肥料堆好了！再右键一下拿出来');
      else onMessage(`放进去一份${itemName(r.used)}${r.raised ? '，堆肥涨了一层' : ''}（${describeComposter(r.level)}）`);
    }
    onInventory();
    onEdit();
  };

  // 选着肥料对着小麦 / 树苗 / 草地右键
  const fertilize = (t) => {
    if (!t) return onMessage('对着小麦、树苗或草地用肥料');
    const survival = modeRef.current === 'survival';
    const plan = fertilizePlan(world, ...t.hit);
    if (plan.error) return onMessage(plan.error);
    const dirty = new Set();
    const add = (d) => d && d.forEach((k) => dirty.add(k));
    if (plan.kind === 'tree') add(sim.growSaplingNow(...t.hit, Math.random));
    for (const [x, y, z, id] of plan.set ?? []) add(sim.edit(x, y, z, id));
    if (dirty.size) renderer.rebuildKeys(dirty);
    if (survival) {
      takeItem(inventory, FERTILIZER);
      onInventory();
    }
    sound.block('leaves', [t.hit[0] + 0.5, t.hit[1] + 1, t.hit[2] + 0.5], 'place');
    const text = { crop: '小麦长高了一截', tree: '树苗一下子长成了树！', wasted: '树苗抖了抖，这次没长成，再试试', flowers: `草地上冒出了 ${plan.set?.length ?? 0} 朵花` };
    onMessage(text[plan.kind]);
    onEdit();
  };

  // ---------- 漂流瓶 ----------
  // 右键打开漂流瓶：里面是藏宝图，宝箱埋到 40–100 格外的地底下，地图上画个红叉
  const readBottle = () => {
    const p = playerRef.current;
    const r = openBottle(world, treasures, p.pos);
    if (r.error) return onMessage(r.error);
    const dirty = sim.edit(...r.site, TREASURE);
    if (dirty) renderer.rebuildKeys(dirty);
    treasures.push(r.site);
    if (modeRef.current === 'survival') {
      takeItem(inventory, DRIFT_BOTTLE);
      onInventory();
    }
    sound.pickup();
    const where = directionText(p.pos, [r.site[0] + 0.5, r.site[1], r.site[2] + 0.5]);
    onMessage(`瓶子里是一张藏宝图：宝藏埋在你${where}，地图（M）上画了红叉`);
    onEdit();
  };

  // ---------- 警铃 ----------
  // 右键敲铃：当的一声，8 格内的夜影吓得往外跑几秒
  const ringBell = (t) => {
    const key = bellKey(...t.hit);
    const now = performance.now() / 1000;
    if (now - (ringTimers.current.get(key) ?? -99) < RING_COOLDOWN) return;
    ringTimers.current.set(key, now);
    sound.bell([t.hit[0] + 0.5, t.hit[1] + 0.7, t.hit[2] + 0.5]);
    const n = scareMonsters(monsters, t.hit);
    onMessage(n ? `当——！${n} 只夜影被吓跑了` : '当——！');
  };

  // ---------- 小船 ----------
  const placeBoat = () => {
    const w = raycast(world, camera.position.toArray(), lookDir().toArray(), REACH, { liquids: true });
    const r = boatPlacement(world, w && isLiquid(w.block) ? w.hit : null, boats);
    if (r.error) return onMessage(r.error);
    boats.push(createBoat(r.pos, playerRef.current.yaw));
    sound.splash(r.pos, false);
    if (modeRef.current === 'survival') {
      takeItem(inventory, BOAT);
      onInventory();
    }
    onMessage('右键坐上小船');
    onEdit();
  };

  const board = (b) => {
    const p = playerRef.current;
    if (p.riding) return;
    p.riding = b;
    p.flying = false;
    p.vel = [0, 0, 0];
    lineRef.current = null;
    sound.splash(b.pos, false);
    onMessage('往前走就往镜头方向划（W / 摇杆），C 或“下船”按钮下来');
  };

  const dismount = () => {
    const p = playerRef.current;
    const b = p.riding;
    if (!b) return;
    p.riding = null;
    p.pos = dismountSpot(world, b);
    p.vel = [0, 0, 0];
    p.fallStartY = null;
  };

  // 打一下就把船拆回背包（有人坐着的不行）
  const breakBoat = (b) => {
    if (playerRef.current.riding === b) return;
    const i = boats.indexOf(b);
    if (i < 0) return;
    boats.splice(i, 1);
    sound.block('wood', b.pos, 'break');
    if (modeRef.current === 'survival') {
      pickUp(BOAT);
      onInventory();
    }
    onEdit();
  };

  // 用麦种或红薯对着草地 / 泥土 / 耕地右键：需要的话先用锄头翻土，再种下
  const plant = (t, seed = SEEDS) => {
    if (!t) return;
    const survival = modeRef.current === 'survival';
    const target = plantTarget(world, t.hit);
    if (target.error) return onMessage(target.error);
    if (target.till && survival && countOf(inventory, STONE_HOE) <= 0) {
      return onMessage('要先翻土：用石头和木棍合成石锄');
    }
    const dirty = new Set();
    const add = (d) => d && d.forEach((k) => dirty.add(k));
    if (target.till) add(sim.edit(...target.base, FARMLAND));
    add(sim.edit(...target.above, SEED_CROPS[seed]));
    if (!dirty.size) return;
    renderer.rebuildKeys(dirty);
    sound.block('leaves', [target.above[0] + 0.5, target.above[1] + 0.5, target.above[2] + 0.5], 'place');
    if (survival) {
      takeItem(inventory, seed);
      addExhaustion(playerRef.current, EXHAUSTION.dig);
      onInventory();
    }
    onEdit();
  };

  // 对着动物右键：用背包里它爱吃的东西喂它（创造模式不消耗）。
  // 对着自己的宠物右键打开它的卡片；小动物喂一口就认你当妈妈，变成宠物
  const feed = (e) => {
    const survival = modeRef.current === 'survival';
    const sp = SPECIES[e.species];
    const food = foodFor(e);
    if (isPet(e)) {
      sound.animal(e.species, e.pos, 'idle');
      return onOpenPet(e, false);
    }
    if (e.baby) {
      if (!canTame(e)) return;
      if (survival && countOf(inventory, food) <= 0) return onMessage(`${animalName(e)}爱吃${itemName(food)}，背包里没有。喂它一口，它就会认你当妈妈`);
      if (survival) {
        takeItem(inventory, food);
        onInventory();
      }
      tamePet(e, animals);
      sound.eat();
      sound.animal(e.species, e.pos, 'idle');
      return onOpenPet(e, true);
    }
    if (survival && countOf(inventory, food) <= 0) return onMessage(`${sp.name}爱吃${itemName(food)}，背包里没有`);
    if (!feedAnimal(e)) {
      return onMessage(e.love > 0 ? `它已经吃过了，再喂一只${sp.name}` : `它刚生过${sp.babyName}，过一会儿再喂`);
    }
    if (survival) {
      takeItem(inventory, food);
      onInventory();
    }
    sound.eat();
    sound.animal(e.species, e.pos, 'idle');
    onMessage(`喂了${sp.name}${itemName(food)}：再喂一只靠近它的${sp.name}，就会生${sp.babyName}`);
  };

  // 改好几格，一起重建、出声、扣东西
  const applyCells = (cells, item, material) => {
    const dirty = new Set();
    for (const [x, y, z, id] of cells) sim.edit(x, y, z, id)?.forEach((k) => dirty.add(k));
    if (!dirty.size) return false;
    renderer.rebuildKeys(dirty);
    const [x, y, z] = cells[0];
    sound.block(material, [x + 0.5, y + 0.5, z + 0.5], 'place');
    if (item !== null && modeRef.current === 'survival') {
      takeItem(inventory, item);
      onInventory();
    }
    onEdit();
    return true;
  };

  // 放门（两格高，门板朝着玩家面对的方向）和梯子（贴在点中的墙上）
  const build = (t, item) => {
    if (!t) return;
    const p = playerRef.current;
    if (item === DOOR_ITEM) {
      const r = doorPlacement(world, t.hit[0] + t.normal[0], t.hit[1] + t.normal[1], t.hit[2] + t.normal[2], p.yaw);
      if (r.error) return onMessage(r.error);
      if (r.cells.some(([x, y, z]) => overlapsBlock(p, x, y, z))) return onMessage('站开一点再放门');
      return applyCells(r.cells, item, 'wood');
    }
    const r = ladderPlacement(world, t.hit, t.normal);
    if (r.error) return onMessage(r.error);
    return applyCells([r.cell], item, 'wood');
  };

  // 立告示牌：牌子朝着自己，放好马上打开写字的框
  const placeSign = (t) => {
    if (!t) return;
    const [x, y, z] = [0, 1, 2].map((a) => t.hit[a] + t.normal[a]);
    const r = signPlacement(world, x, y, z, playerRef.current.yaw);
    if (r.error) return onMessage(r.error);
    if (applyCells([r.cell], SIGN_ITEM, 'wood')) onEditSign(signKey(x, y, z));
  };

  // 开关门：站在门口时关不上
  const useDoor = (t) => {
    const cells = toggleDoor(world, ...t.hit);
    if (!cells) return;
    const closing = !BLOCKS[cells[0][3]].passable;
    if (closing && cells.some(([x, y, z]) => overlapsBlock(playerRef.current, x, y, z))) return onMessage('站在门口关不上门');
    const dirty = new Set();
    for (const [x, y, z, id] of cells) sim.edit(x, y, z, id)?.forEach((k) => dirty.add(k));
    renderer.rebuildKeys(dirty);
    sound.door(!closing, [cells[0][0] + 0.5, cells[0][1] + 1, cells[0][2] + 0.5]);
    onEdit();
  };

  const place = (t) => {
    const survival = modeRef.current === 'survival';
    const selected = selectedRef.current;
    const target = entityInSight();
    if (target?.boat) return board(target);
    if (target && isAnimal(target)) return feed(target);
    // 对着床 / 箱子右键是用它，不是放方块
    const use = t && BLOCKS[t.block]?.interact;
    if (use === 'chest') return onOpenChest(chestKey(...t.hit));
    if (use === 'sleep') return onSleep([...t.hit]);
    if (use === 'door') return useDoor(t);
    if (use === 'campfire') return cookOn(t);
    if (use === 'sign') return onEditSign(signKey(...t.hit));
    if (use === 'compost') return fillComposter(t);
    if (use === 'bell') return ringBell(t);
    if (survival && countOf(inventory, selected) <= 0) {
      if (selected === SEEDS) return onMessage('没有麦种了：挖草方块有时能挖到，收割小麦也会给');
      if (selected === SWEET_POTATO) return onMessage('没有红薯了：挖草方块偶尔能挖到，种下去熟了能收好几个');
      return onMessage(`没有${itemName(selected)}了，${selected < 100 ? '去背包里合成或者挖一些' : '可以在背包里合成'}`);
    }
    if (selected === FISHING_ROD) return fish();
    if (selected === BOAT) return placeBoat();
    if (selected === SLINGSHOT) return shoot();
    if (selected === FERTILIZER) return fertilize(t);
    if (selected === DRIFT_BOTTLE) return readBottle();
    if (selected === EMPTY_JAR && t && isHive(t.block)) return collectHoney(t);
    if (selected === EMPTY_JAR) return catchFirefly();
    if (selected === BUCKET) return fillBucket();
    if (selected === SEEDS || selected === SWEET_POTATO) return plant(t, selected);
    if (selected === SIGN_ITEM) return placeSign(t);
    if (selected === DOOR_ITEM || selected === LADDER_ITEM) return build(t, selected);
    if (!t) return;
    const x = t.hit[0] + t.normal[0];
    const y = t.hit[1] + t.normal[1];
    const z = t.hit[2] + t.normal[2];
    const here = world.get(x, y, z);
    // 空气和水的位置都能放方块（放进水里就把水换掉）
    if (!world.inBounds(x, y, z) || (here !== AIR && !isLiquid(here))) return;
    // 水桶倒出来的是一格水源
    const id = selected === WATER_BUCKET ? WATER : selected;
    if (id === TORCH) {
      if (here !== AIR) return onMessage('火把不能放在水里');
      if (!world.isSolidBlock(x, y - 1, z)) return onMessage('火把要立在方块上面');
    } else if (id === FIREFLY_JAR) {
      if (here !== AIR) return onMessage('萤火虫瓶不能放在水里');
      if (!world.isSolidBlock(x, y - 1, z)) return onMessage('萤火虫瓶要放在方块上面');
    } else if (isFlower(id)) {
      if (here !== AIR) return onMessage('花不能种在水里');
      if (!flowerSoil(world.get(x, y - 1, z))) return onMessage('花要种在草地、泥土或耕地上');
    } else if (isSapling(id)) {
      if (here !== AIR) return onMessage('树苗不能种在水里');
      if (!saplingSoil(world.get(x, y - 1, z))) return onMessage('树苗要种在草地、泥土或雪地上');
    } else if (!BLOCKS[id]?.passable && overlapsBlock(playerRef.current, x, y, z)) {
      return;
    }
    const dirty = sim.edit(x, y, z, id);
    if (!dirty) return;
    renderer.rebuildKeys(dirty);
    if (id === WATER) sound.bucket(false);
    else sound.block(soundMaterial(id), [x + 0.5, y + 0.5, z + 0.5], 'place');
    if (survival) {
      takeItem(inventory, selected);
      if (selected === WATER_BUCKET) addItem(inventory, BUCKET);
      onInventory();
    }
    onEdit();
  };

  // 生存模式按住挖：按方块硬度和背包里的工具算时间
  const updateDigging = (dt, active) => {
    const d = digRef.current;
    const t = targetRef.current;
    // 按住时对着怪物 / 动物就连续打它，不挖后面的方块
    const m = active && input.held.dig ? entityInSight() : null;
    if (!active || !input.held.dig || !t || m) {
      if (m) attack(m);
      d.key = null;
      d.progress = 0;
      return;
    }
    const key = t.hit.join(',');
    if (d.key !== key) {
      d.key = key;
      d.progress = 0;
    }
    const info = digInfo(t.block, inventory);
    if (info.time === Infinity) {
      if (d.warned !== key) {
        d.warned = key;
        onMessage(info.needs ? `挖${itemName(t.block)}需要${toolKindName(info.needs)}` : `${itemName(t.block)}挖不动`);
      }
      d.progress = 0;
      return;
    }
    d.progress += info.time > 0 ? dt / info.time : 1;
    // 挖的过程中一下下地敲
    sfx.current.digTick -= dt;
    if (sfx.current.digTick <= 0 && d.progress < 1) {
      sfx.current.digTick = 0.24;
      sound.block(soundMaterial(t.block), [t.hit[0] + 0.5, t.hit[1] + 0.5, t.hit[2] + 0.5], 'hit');
    }
    if (d.progress >= 1) {
      dig(t);
      d.key = null;
      d.progress = 0;
    }
  };

  // 准星对着的怪物（比方块近才算）
  // 准星对着的怪物或动物（比方块近才算）。怪物只在生存模式里有。
  const entityInSight = () => {
    const list = modeRef.current === 'survival' ? [...monsters, ...animals, ...boats] : [...animals, ...boats];
    if (!list.length) return null;
    const hit = rayHitMonster(camera.position.toArray(), lookDir().toArray(), 3.5, list);
    const t = targetRef.current;
    if (!hit || (t && t.distance < hit.distance)) return null;
    return hit.monster;
  };
  const isAnimal = (e) => Boolean(e.species);

  const attack = (e) => {
    if (attackTimer.current > 0) return;
    attackTimer.current = 0.35;
    const survival = modeRef.current === 'survival';
    if (survival) addExhaustion(playerRef.current, EXHAUSTION.attack);
    if (e.boat) return breakBoat(e);
    if (isPet(e)) return onMessage(`别打${e.pet.name}呀，它是你的宠物`);
    hurtEntity(e, attackDamage(inventory), playerRef.current.pos);
  };

  // 打夜影或动物（近身打、弹弓打都走这里）：扣血、往后弹，打死了掉东西
  const hurtEntity = (e, amount, from) => {
    const survival = modeRef.current === 'survival';
    if (isAnimal(e)) {
      sound.animal(e.species, e.pos, 'hit');
      if (!damageAnimal(e, amount, from, { hostile: survival && !peacefulRef.current })) return;
      e.dissolve = 0.01;
      if (survival) {
        for (const [id, n] of animalDrops(e)) for (let i = 0; i < n; i++) pickUp(id);
        onInventory();
      }
      return;
    }
    sound.monster(e.pos, 'hit');
    if (damageMonster(e, amount, from)) {
      sound.monster(e.pos, 'die');
      e.dissolve = 0.01; // 被打死：消散掉
      if (Math.random() < 0.5) {
        pickUp(COAL);
        onInventory();
      }
    }
  };

  const doAction = (kind) => {
    const t = targetRef.current;
    if (kind === 'place') return place(t);
    const m = entityInSight();
    if (m) return attack(m);
    if (!t || BLOCKS[t.block]?.unbreakable) return;
    // 生存模式靠按住慢慢挖（见 updateDigging），只有火把这种一碰就掉的直接挖
    if (modeRef.current === 'survival' && digInfo(t.block, inventory).time > 0) return;
    dig(t);
  };

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.1);
    const p = playerRef.current;
    const keys = input.keys;
    const active = activeRef.current;

    // 视角
    p.yaw -= input.lookX;
    p.pitch = Math.max(-1.55, Math.min(1.55, p.pitch - input.lookY));
    input.lookX = 0;
    input.lookY = 0;

    const k = (c) => (active && keys.has(c) ? 1 : 0);
    const move = active ? input.move : { x: 0, y: 0 };
    const control = {
      forward: k('KeyW') + k('ArrowUp') - k('KeyS') - k('ArrowDown') - move.y,
      right: k('KeyD') + k('ArrowRight') - k('KeyA') - k('ArrowLeft') + move.x,
      jump: k('Space') || (active && input.touchJump),
      down: k('KeyC') || k('ControlLeft') || (active && input.touchDown),
      sprint: k('ShiftLeft') || k('ShiftRight') || Math.hypot(move.x, move.y) > 0.95,
    };
    const prev = sfx.current.lastPos ?? p.pos;
    // 坐船：船跟着操作走，人坐在船上（不会摔、不会淹、不算走路）；按 C 下船
    if (p.riding && (p.health <= 0 || !boats.includes(p.riding))) p.riding = null;
    if (p.riding && active && control.down) dismount();
    let landed = 0;
    if (p.riding) {
      stepBoat(world, p.riding, dt, active ? control : null, p.yaw);
      p.pos = seatPosition(p.riding);
      p.vel = [0, 0, 0];
      p.onGround = true;
      p.inWater = false;
      p.fallStartY = null;
    } else {
      landed = stepPlayer(world, p, control, dt);
    }
    // 萤火虫：晚上在身边冒出来、飘来飘去，天亮散掉
    updateFireflies(world, fireflies, p.pos, timeRef.current, dt);
    stepCampfires(campfires, dt); // 火上烤着的东西
    // 走到宝藏旁边：提示往下挖（每个宝藏提示一次）
    for (const s of treasures) {
      const key = siteKey(s);
      if (treasureHints.current.has(key)) continue;
      if (Math.hypot(p.pos[0] - s[0] - 0.5, p.pos[2] - s[2] - 0.5) < NEAR_HINT) {
        treasureHints.current.add(key);
        onMessage('宝藏就埋在脚下附近，往下挖！');
      }
    }
    // 蜜蜂：白天在蜂箱和花之间飞来飞去，天黑、下雨回窝
    {
      const weather = weatherRef.current;
      updateBees(world, bees, sim.hivePositions(), p.pos, timeRef.current, weather.state === 'rain' && weather.intensity > 0.3, dt);
    }
    // 没人坐的船漂在水上慢慢停下
    for (const b of boats) if (b !== p.riding) stepBoat(world, b, dt);
    if (Boolean(p.riding) !== lastRiding.current) {
      lastRiding.current = Boolean(p.riding);
      onRidingChange?.(lastRiding.current);
    }
    const moving = Math.hypot(control.forward, control.right) > 0.1;
    // 钓鱼：换了别的格子、走太远、水没了就把线收回来；咬钩时浮漂一沉、有水声
    if (lineRef.current) {
      const line = lineRef.current;
      if (selectedRef.current !== FISHING_ROD || (modeRef.current === 'survival' && countOf(inventory, FISHING_ROD) <= 0) || p.health <= 0) {
        lineRef.current = null;
      } else if (lineBroken(world, line, p.pos)) {
        lineRef.current = null;
        onMessage('走得太远，钓线收回来了');
      } else if (active) {
        const ev = stepLine(line, dt, { raining: rainingAt(line.pos) });
        if (ev === 'bite') sound.splash(line.pos, true);
      }
    }
    // 脚步、落地、落水、划水
    {
      const st = sfx.current;
      const moved = Math.hypot(p.pos[0] - prev[0], p.pos[2] - prev[2]);
      st.lastPos = [...p.pos];
      const feet = [p.pos[0], p.pos[1], p.pos[2]];
      const below = world.get(Math.floor(p.pos[0]), Math.floor(p.pos[1] - 0.05), Math.floor(p.pos[2]));
      if (active && !p.flying && !p.inWater && !p.riding && stepFootsteps(st, moved, { onGround: p.onGround, sprinting: control.sprint })) {
        sound.block(soundMaterial(below), feet, 'step');
      }
      if (landed > 1.2) sound.land(feet, landed);
      if (p.bounced) {
        sound.bounce(feet, p.bounced);
        p.bounced = 0;
      }
      if (p.inWater && !st.wasInWater && Math.abs(p.vel[1]) > 2) sound.splash(feet, true);
      st.wasInWater = p.inWater;
      if (p.inWater && moving) {
        st.swim -= dt;
        if (st.swim <= 0) {
          st.swim = 0.9;
          sound.splash(feet, false);
        }
      }
    }
    const jumps = p.jumps;
    p.jumps = 0;

    // 生存模式：摔落、溺水、怪物，以及慢慢回血
    attackTimer.current = Math.max(0, attackTimer.current - dt);
    shotTimer.current = Math.max(0, shotTimer.current - dt);
    // 弹弓射出去的石子：打中夜影、动物就扣血，碰到方块就停
    if (shots.length) {
      for (const ev of stepShots(world, shots, dt, shootable(monsters, animals))) {
        if (ev.kind === 'hit') hurtEntity(ev.target, PEBBLE_DAMAGE, p.pos);
        else sound.block('stone', ev.pos, 'place');
      }
    }
    // armored：被咬、被撞、被扎这类伤害，背包里的护甲能挡掉一部分（摔落、溺水、饥饿不算）
    const takeDamage = (amount, cause, armored = false) => {
      const dmg = armored ? armoredDamage(amount, armorOf(inventory)) : amount;
      if (modeRef.current !== 'survival' || p.health <= 0 || hurt(p, dmg) <= 0) return;
      sound.hurt();
        const el = hurtUiRef.current;
        if (el) {
          el.classList.remove('hit');
          void el.offsetWidth; // 重新播放闪红动画
          el.classList.add('hit');
        }
        onHealth(p.health);
        if (p.health <= 0) onDeath(cause);
    };
    if (modeRef.current === 'survival' && p.health > 0) {
      const health0 = p.health;
      // 站进篝火里：每秒烧掉半颗心
      sfx.current.burn = Math.max(0, (sfx.current.burn ?? 0) - dt);
      if (sfx.current.burn === 0 && touchesBlock(world, p, CAMPFIRE, 0)) {
        sfx.current.burn = 1;
        takeDamage(BURN_DAMAGE, '被篝火烧倒了', true);
      }
      // 碰到仙人掌：每半秒扎掉半颗心
      sfx.current.cactus = Math.max(0, (sfx.current.cactus ?? 0) - dt);
      if (sfx.current.cactus === 0 && touchesBlock(world, p, CACTUS)) {
        sfx.current.cactus = 0.5;
        takeDamage(1, '被仙人掌扎倒了', true);
      }
      takeDamage(fallDamage(landed), `从 ${Math.round(landed)} 格高的地方摔了下来`);
      if (active) {
        takeDamage(updateAir(p, eyeInWater(world, p), dt), '淹死了');
        const hunger0 = p.hunger;
        takeDamage(
          updateHunger(p, dt, {
            sprinting: control.sprint && moving && !p.inWater && !p.flying,
            swimming: p.inWater && moving,
            jumps,
            peaceful: peacefulRef.current,
          }),
          '饿死了',
        );
        if (p.hunger !== lastHunger.current) {
          lastHunger.current = p.hunger;
          onHunger(p.hunger);
          if (hunger0 > 6 && p.hunger <= 6) onMessage('肚子饿了，快吃点东西');
        }
        const air = Math.ceil(p.air);
        if (air !== lastAir.current) {
          lastAir.current = air;
          onAir(air);
        }

        // 怪物：夜里在黑暗处出现，天亮后消散；和平模式下没有怪物
        if (peacefulRef.current) monsters.length = 0;
        const day = skyAt(timeRef.current).day > 0.5;
        spawnTimer.current += dt;
        if (!peacefulRef.current && spawnTimer.current > 2) {
          spawnTimer.current = 0;
          trySpawn(world, monsters, p, Math.random, { night: !day }); // 洞里白天也会有
        }
        const firePositions = sim.campfirePositions(); // 夜影怕火
        for (const m of monsters) {
          // 只有晒得到太阳的才会消散（洞里的不会）
          const sunlit = day && world.skyAt(Math.floor(m.pos[0]), Math.floor(m.pos[1] + 0.4), Math.floor(m.pos[2])) >= SUNLIT;
          const scared = scaredDirection(m, dt); // 被警铃吓到了
          const bite = stepMonster(world, m, p, dt, { day: sunlit, flee: fleeDirection(m.pos, firePositions) ?? scared });
          // 离得近时偶尔咕噜一声
          m.growl = (m.growl ?? 2 + Math.random() * 4) - dt;
          if (m.growl <= 0 && m.dissolve === 0) {
            m.growl = 3 + Math.random() * 5;
            sound.monster(m.pos, 'growl');
          }
          if (bite) {
            // 被咬到往后弹一下
            const dx = p.pos[0] - m.pos[0];
            const dz = p.pos[2] - m.pos[2];
            const len = Math.hypot(dx, dz) || 1;
            p.vel[0] += (dx / len) * 7;
            p.vel[2] += (dz / len) * 7;
            p.vel[1] = Math.max(p.vel[1], 5);
            takeDamage(bite, '被夜影咬倒了', true);
          }
          if (m.dissolve > 0) m.dissolve += dt * (m.health <= 0 ? 2 : 0); // 被打死的消散得更快
        }
        for (let i = monsters.length - 1; i >= 0; i--) {
          if (shouldRemove(monsters[i], p)) monsters.splice(i, 1);
        }
        // 警铃：夜影走近就自己响，告诉玩家夜影在哪边
        alarmToast.current = Math.max(0, alarmToast.current - dt);
        for (const { bell, monster } of bellAlarms(sim.bellPositions(), monsters, bellTimers.current, dt)) {
          const at = [bell[0] + 0.5, bell[1] + 0.7, bell[2] + 0.5];
          const far = Math.hypot(at[0] - p.pos[0], at[1] - p.pos[1], at[2] - p.pos[2]);
          if (far > HEAR_DISTANCE) continue;
          sound.bell(at, far < 24);
          if (alarmToast.current <= 0) {
            alarmToast.current = 6;
            onMessage(`警铃响了：夜影在你${directionText(p.pos, monster.pos)}`);
          }
        }
      }
      if (active && p.health === health0 && regenerate(p, dt)) onHealth(p.health);
    } else if (monsters.length) {
      monsters.length = 0; // 创造模式没有怪物
    }

    if (p.flying !== lastFlying.current) {
      lastFlying.current = p.flying;
      onFlyingChange(p.flying);
    }

    camera.position.set(p.pos[0], p.pos[1] + EYE_HEIGHT, p.pos[2]);
    // 远处还没建好的区块每帧建一点；离太远的区块不画
    renderer.update(p.pos[0], p.pos[2], 6);
    // 雨声：脚下这一列在下雨才有，在屋里小一点
    sfx.current.rainTick = (sfx.current.rainTick ?? 0) - dt;
    if (sfx.current.rainTick <= 0) {
      sfx.current.rainTick = 0.25;
      const fx = Math.floor(p.pos[0]);
      const fz = Math.floor(p.pos[2]);
      const kind = world.inBounds(fx, 0, fz) ? precipitationAt(world, fx, fz) : null;
      const loud = kind === 'rain' ? 1 : kind === 'snow' ? 0.12 : 0;
      sound.setRain(weatherRef.current.intensity * loud * (sheltered(world, p.pos[0], p.pos[1] + 1.6, p.pos[2]) ? 0.4 : 1));
    }

    // 地图：每半秒点亮走过的地方、更新改过的区块
    mapTimer.current += dt;
    if (map && mapTimer.current > 0.5) {
      mapTimer.current = 0;
      map.explore(p.pos[0], p.pos[2]);
      map.flush();
    }
    sound.setListener([p.pos[0], p.pos[1] + EYE_HEIGHT, p.pos[2]], p.yaw);
    camera.rotation.set(p.pitch, p.yaw, 0, 'YXZ');

    // 准星对着的方块
    targetRef.current = raycast(world, camera.position.toArray(), lookDir().toArray(), REACH);

    // 挖 / 放：点一下立即执行，按住持续执行（生存模式的挖另外按进度算）
    const survival = modeRef.current === 'survival';
    while (input.actions.length) doAction(input.actions.shift());
    if (survival) updateDigging(dt, active);
    else digRef.current.progress = 0;
    if (digUiRef.current) {
      const pr = digRef.current.progress;
      digUiRef.current.style.setProperty('--dig', String(pr));
      digUiRef.current.classList.toggle('on', pr > 0);
    }
    for (const kind of ['dig', 'place']) {
      if (!active || !input.held[kind]) continue;
      if (kind === 'dig' && survival) continue;
      input.held[kind + 'Timer'] = (input.held[kind + 'Timer'] || 0) + dt;
      if (input.held[kind + 'Timer'] >= REPEAT_SECONDS) {
        input.held[kind + 'Timer'] = 0;
        doAction(kind);
      }
    }

    // 动物：白天在各自住的地方出现（两种模式都有）
    if (active) {
      const daylight = skyAt(timeRef.current).day > 0.5;
      animalTimer.current += dt;
      const every = animals.length < 4 ? 1 : 5;
      if (daylight && animalTimer.current > every) {
        animalTimer.current = 0;
        trySpawnAnimal(world, animals, p);
      }
      // 选着麦种那一格时，背包里有它爱吃的东西的动物会跟过来
      const survival = modeRef.current === 'survival';
      const holdingFeed = selectedRef.current === SEEDS;
      const lure = (species) => holdingFeed && (!survival || countOf(inventory, SPECIES[species].food) > 0);
      const hostile = survival && !peacefulRef.current;
      for (const a of animals) {
        const ev = stepAnimal(world, a, p, dt, { lure, hostile });
        if (a.dissolve > 0) a.dissolve += dt * 2;
        if (ev.teleported) sound.animal(a.species, a.pos, 'idle'); // 跟丢的宠物跑回来了
        // 野猪和鸭子时不时叫一声（兔子很安静）
        if (a.species !== 'rabbit' && a.dissolve === 0) {
          a.call = (a.call ?? 3 + Math.random() * 8) - dt;
          if (a.call <= 0) {
            a.call = 6 + Math.random() * 10;
            sound.animal(a.species, a.pos, 'idle');
          }
        }
        if (ev.damage) {
          const dx = p.pos[0] - a.pos[0];
          const dz = p.pos[2] - a.pos[2];
          const len = Math.hypot(dx, dz) || 1;
          p.vel[0] += (dx / len) * 6;
          p.vel[2] += (dz / len) * 6;
          p.vel[1] = Math.max(p.vel[1], 4.5);
          takeDamage(ev.damage, `被${SPECIES[a.species].name}撞倒了`, true);
        }
        // 下蛋：脚下那格空着、下面是实心方块才放得下
        if (ev.egg) {
          const [ex, ey, ez] = ev.egg;
          if (world.get(ex, ey, ez) === AIR && world.isSolidBlock(ex, ey - 1, ez)) {
            const dirty = sim.edit(ex, ey, ez, EGG);
            if (dirty) {
              sound.block('egg', [ex + 0.5, ey + 0.2, ez + 0.5], 'place');
              renderer.rebuildKeys(dirty);
              onEdit();
            }
          }
        }
      }
      const born = breed(animals);
      if (born) onMessage(`生了一只${SPECIES[born.species].babyName}！趁它还小喂它一口${itemName(SPECIES[born.species].food)}，它就会认你当妈妈`);
      for (let i = animals.length - 1; i >= 0; i--) {
        if (shouldRemoveAnimal(animals[i])) animals.splice(i, 1);
      }
    }

    // 庄稼生长
    if (active) {
      growTimer.current += dt;
      if (growTimer.current >= GROW_STEP) {
        growTimer.current = 0;
        const weather = weatherRef.current;
        const dirty = sim.grow(Math.random, weather.state === 'rain' && weather.intensity > 0.5);
        if (dirty) {
          renderer.rebuildKeys(dirty);
          onEdit();
        }
        // 蜂箱攒蜂蜜（白天、不下雨，附近有花）
        const honey = sim.fillHives(Math.random, isBeeTime(timeRef.current, weather.state === 'rain' && weather.intensity > 0.3));
        if (honey) {
          renderer.rebuildKeys(honey);
          onEdit();
        }
      }
    }

    // 水流
    if (active) {
      fluidTimer.current += dt;
      if (fluidTimer.current >= FLUID_STEP) {
        fluidTimer.current = 0;
        const dirty = sim.tick();
        if (dirty) {
          renderer.rebuildKeys(dirty);
          onEdit();
        }
      }
    }

    // 火光轻轻闪烁
    flicker.t += dt;
    const f = 1 + Math.sin(flicker.t * 9) * 0.03 + Math.sin(flicker.t * 23.7) * 0.025;
    materials.solid.userData.torch.value.copy(flicker.base).multiplyScalar(f);
    materials.water.userData.torch.value.copy(flicker.base).multiplyScalar(f);

    if (underwaterRef.current) {
      underwaterRef.current.classList.toggle('on', eyeInWater(world, p));
    }

    statsTimer.current += dt;
    if (statsTimer.current > 0.25 && statsRef.current) {
      statsTimer.current = 0;
      const t = targetRef.current;
      statsRef.current.textContent =
        `${clockText(timeRef.current)}  ${BIOMES[world.biomeAt(Math.floor(p.pos[0]), Math.floor(p.pos[2]))]?.name ?? ''}  X ${p.pos[0].toFixed(1)}  Y ${p.pos[1].toFixed(1)}  Z ${p.pos[2].toFixed(1)}` +
        (weatherRef.current.intensity > 0.3
          ? `  · ${precipitationAt(world, Math.floor(p.pos[0]), Math.floor(p.pos[2])) === 'snow' ? '下雪' : precipitationAt(world, Math.floor(p.pos[0]), Math.floor(p.pos[2])) === 'rain' ? WEATHER.rain.name : '阴天'}`
          : '') +
        (p.flying ? '  · 飞行中' : p.inWater ? '  · 游泳中' : '') +
        ((e) => (e ? `  · 对准：${e.boat ? '小船' : isPet(e) ? `${e.pet.name}（${animalName(e)}，${petStatus(e)}）` : isAnimal(e) ? animalName(e) : '夜影'}` : t ? `  · 对准：${BLOCKS[t.block]?.name ?? '?'}${t.block === CAMPFIRE ? `（${describeCampfire(campfires.get(campfireKey(...t.hit)))}）` : ''}${isComposter(t.block) ? `（${describeComposter(compostLevel(t.block))}）` : ''}` : ''))(entityInSight());
    }
  });

  return <Highlight targetRef={targetRef} digRef={digRef} />;
}

// 怪物和动物站的地方有多亮：天光和火把光取亮的那个（洞里很暗）
function entityBrightness(world, pos, height) {
  const x = Math.floor(pos[0]);
  const y = Math.floor(pos[1] + height * 0.5);
  const z = Math.floor(pos[2]);
  return Math.max(0.06, lightBrightness(world.skyAt(x, y, z)), lightBrightness(world.lightAt(x, y, z)));
}

// 夜影的样子：深紫色的方块身体，两只发黄光的眼睛，跳的时候会被拉长、压扁
function Monsters({ monsters, world }) {
  const group = useRef();
  const shared = useMemo(
    () => ({
      body: new THREE.BoxGeometry(0.8, 0.8, 0.8),
      eye: new THREE.BoxGeometry(0.14, 0.12, 0.04),
      eyeMat: new THREE.MeshBasicMaterial({ color: '#ffe14d', fog: false }),
      red: new THREE.Color('#ff3030'),
      base: new THREE.Color('#3b2a55'),
    }),
    [],
  );
  const meshes = useRef(new Map());

  useEffect(
    () => () => {
      for (const obj of meshes.current.values()) obj.userData.mat.dispose();
      meshes.current.clear();
      Object.values(shared).forEach((v) => v.dispose?.());
    },
    [shared],
  );

  useFrame(() => {
    const g = group.current;
    if (!g) return;
    const alive = new Set();
    for (const m of monsters) {
      alive.add(m.id);
      let obj = meshes.current.get(m.id);
      if (!obj) {
        obj = new THREE.Group();
        const mat = new THREE.MeshLambertMaterial({ color: shared.base, emissive: '#160c26', transparent: true });
        const body = new THREE.Mesh(shared.body, mat);
        body.position.y = 0.4;
        const left = new THREE.Mesh(shared.eye, shared.eyeMat);
        const right = new THREE.Mesh(shared.eye, shared.eyeMat);
        left.position.set(-0.17, 0.52, 0.41);
        right.position.set(0.17, 0.52, 0.41);
        obj.add(body, left, right);
        obj.userData.mat = mat;
        meshes.current.set(m.id, obj);
        g.add(obj);
      }
      obj.position.set(m.pos[0], m.pos[1], m.pos[2]);
      obj.rotation.y = m.yaw;
      const stretch = Math.max(-0.2, Math.min(0.25, m.vel[1] * 0.035));
      const sy = 1 + stretch;
      const fade = 1 - Math.min(1, m.dissolve / DISSOLVE_SECONDS);
      obj.scale.set(fade / Math.sqrt(sy), sy * fade, fade / Math.sqrt(sy));
      const mat = obj.userData.mat;
      mat.color.copy(shared.base).lerp(shared.red, m.hurtFlash > 0 ? 0.8 : 0).multiplyScalar(entityBrightness(world, m.pos, m.height));
      mat.opacity = fade;
    }
    for (const [id, obj] of meshes.current) {
      if (alive.has(id)) continue;
      g.remove(obj);
      obj.userData.mat.dispose();
      meshes.current.delete(id);
    }
  });

  return <group ref={group} />;
}

// 动物模型（都由方块拼成）。每种的主材质会在被打时闪红，头上有喂食后的红心。
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const lambert = (color) => new THREE.MeshLambertMaterial({ color });

function part(geometry, material, x, y, z) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  return m;
}

const MODELS = {
  // 绒耳兔：奶油色身体和头，两只长耳朵，白色小尾巴
  rabbit: (mat, shared) => {
    const g = new THREE.Group();
    const earL = part(shared.rabbitEar, shared.earMat, -0.1, 0.74, 0.3);
    const earR = part(shared.rabbitEar, shared.earMat, 0.1, 0.74, 0.3);
    earL.rotation.z = 0.15;
    earR.rotation.z = -0.15;
    g.add(
      part(box(0.5, 0.4, 0.66), mat, 0, 0.22, -0.04),
      part(box(0.36, 0.34, 0.32), mat, 0, 0.42, 0.34),
      earL, earR,
      part(shared.tail, shared.white, 0, 0.3, -0.4),
      part(shared.eye, shared.dark, -0.1, 0.46, 0.505),
      part(shared.eye, shared.dark, 0.1, 0.46, 0.505),
    );
    return { group: g, heartY: 1.05, flop: [earL, earR] };
  },
  // 鬃毛野猪：深棕色壮实身体，背上一道深色鬃毛，前面的猪鼻子和两颗白獠牙，四条短腿
  boar: (mat, shared) => {
    const g = new THREE.Group();
    g.add(
      part(box(0.8, 0.55, 1.05), mat, 0, 0.55, -0.05),
      part(box(0.6, 0.5, 0.42), mat, 0, 0.6, 0.62),
      part(box(0.18, 0.14, 0.95), shared.mane, 0, 0.88, -0.05),
      part(box(0.3, 0.2, 0.1), shared.snout, 0, 0.5, 0.87),
      part(box(0.06, 0.14, 0.06), shared.white, -0.18, 0.42, 0.86),
      part(box(0.06, 0.14, 0.06), shared.white, 0.18, 0.42, 0.86),
      part(shared.eye, shared.dark, -0.17, 0.7, 0.835),
      part(shared.eye, shared.dark, 0.17, 0.7, 0.835),
      part(box(0.18, 0.28, 0.18), mat, -0.24, 0.14, 0.3),
      part(box(0.18, 0.28, 0.18), mat, 0.24, 0.14, 0.3),
      part(box(0.18, 0.28, 0.18), mat, -0.24, 0.14, -0.4),
      part(box(0.18, 0.28, 0.18), mat, 0.24, 0.14, -0.4),
    );
    return { group: g, heartY: 1.25 };
  },
  // 圆圆鸭：圆滚滚的奶白色身体，绿色的头，橙色扁嘴和脚掌，翘起的小尾巴
  duck: (mat, shared) => {
    const g = new THREE.Group();
    g.add(
      part(box(0.44, 0.32, 0.56), mat, 0, 0.26, -0.03),
      part(box(0.26, 0.26, 0.26), shared.duckHead, 0, 0.52, 0.2),
      part(box(0.16, 0.06, 0.14), shared.orange, 0, 0.47, 0.39),
      part(box(0.2, 0.1, 0.1), mat, 0, 0.38, -0.33),
      part(box(0.1, 0.1, 0.12), shared.orange, -0.1, 0.05, 0.02),
      part(box(0.1, 0.1, 0.12), shared.orange, 0.1, 0.05, 0.02),
      part(shared.eye, shared.dark, -0.08, 0.57, 0.335),
      part(shared.eye, shared.dark, 0.08, 0.57, 0.335),
    );
    return { group: g, heartY: 0.85 };
  },
};

// 沙丘蜥：扁扁的沙色身子，背上两道深色条纹，长尾巴，四条小短腿
MODELS.lizard = (mat, shared) => {
  const g = new THREE.Group();
  const tail = part(box(0.1, 0.08, 0.6), mat, 0, 0.1, -0.6);
  tail.rotation.x = 0.08;
  g.add(
    part(box(0.34, 0.18, 0.62), mat, 0, 0.16, -0.02),
    part(box(0.24, 0.16, 0.24), mat, 0, 0.18, 0.4),
    part(box(0.3, 0.02, 0.08), shared.stripe, 0, 0.255, 0.08),
    part(box(0.3, 0.02, 0.08), shared.stripe, 0, 0.255, -0.14),
    tail,
    part(shared.eye, shared.dark, -0.1, 0.22, 0.525),
    part(shared.eye, shared.dark, 0.1, 0.22, 0.525),
    part(box(0.08, 0.1, 0.08), mat, -0.2, 0.05, 0.18),
    part(box(0.08, 0.1, 0.08), mat, 0.2, 0.05, 0.18),
    part(box(0.08, 0.1, 0.08), mat, -0.2, 0.05, -0.2),
    part(box(0.08, 0.1, 0.08), mat, 0.2, 0.05, -0.2),
  );
  return { group: g, heartY: 0.6 };
};

const BASE_COLOR = { rabbit: '#d8bf98', boar: '#6e4b33', duck: '#f1e8cf', lizard: '#d6b26a' };

// 宠物的围巾：套在脖子上的一圈（比头大一点的扁盒子）加一截垂下来的围巾尾巴。[宽, 高, 厚, x, y, z]
const SCARF = {
  rabbit: { ring: [0.46, 0.42, 0.1, 0, 0.42, 0.21], tail: [0.1, 0.18, 0.05, 0.14, 0.3, 0.27] },
  boar: { ring: [0.7, 0.6, 0.1, 0, 0.6, 0.52], tail: [0.12, 0.24, 0.06, 0.24, 0.4, 0.58] },
  duck: { ring: [0.34, 0.08, 0.34, 0, 0.45, 0.2], tail: [0.08, 0.14, 0.04, 0.1, 0.38, 0.37] },
  lizard: { ring: [0.3, 0.22, 0.07, 0, 0.18, 0.32], tail: [0.06, 0.12, 0.04, 0.1, 0.1, 0.36] },
};
const TAG_DISTANCE = 24; // 宠物头上的名字 24 格内才画

// 宠物头上的名牌：半透明深色底、白字
function nameTag(name) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const font = '600 34px system-ui, "PingFang SC", "Noto Sans CJK SC", sans-serif';
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(name).width) + 30;
  canvas.width = w;
  canvas.height = 52;
  ctx.font = font;
  ctx.fillStyle = 'rgba(20, 24, 36, 0.7)';
  ctx.beginPath();
  ctx.roundRect(0, 0, w, 52, 14);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name, w / 2, 28);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sprite.scale.set((0.24 * w) / 52, 0.24, 1);
  sprite.userData.name = name;
  return sprite;
}
function disposeTag(sprite) {
  sprite.material.map.dispose();
  sprite.material.dispose();
}

function Animals({ animals, world }) {
  const group = useRef();
  const tagGroup = useRef();
  const tags = useRef(new Map()); // 宠物 id → 名牌
  const shared = useMemo(
    () => ({
      rabbitEar: box(0.08, 0.34, 0.06),
      tail: box(0.16, 0.16, 0.12),
      eye: box(0.06, 0.06, 0.02),
      heart: box(0.16, 0.16, 0.04),
      earMat: lambert('#e7b9a6'),
      white: lambert('#f6f2ea'),
      dark: new THREE.MeshBasicMaterial({ color: '#2a1f1a' }),
      mane: lambert('#3a2618'),
      snout: lambert('#b07a66'),
      duckHead: lambert('#3e8a62'),
      orange: lambert('#f0962e'),
      stripe: lambert('#8a6230'),
      heartMat: new THREE.MeshBasicMaterial({ color: '#ff4d6a', fog: false }),
      red: new THREE.Color('#ff3b3b'),
    }),
    [],
  );
  const meshes = useRef(new Map());
  // 删掉一只动物时，释放它自己的材质和形状（共用的不动）
  const release = (obj) => {
    const keep = new Set([shared.rabbitEar, shared.tail, shared.eye, shared.heart]);
    obj.userData.mat.dispose();
    obj.userData.scarf?.userData.mat.dispose();
    obj.traverse((o) => o.isMesh && !keep.has(o.geometry) && o.geometry.dispose());
  };

  useEffect(
    () => () => {
      for (const obj of meshes.current.values()) release(obj);
      meshes.current.clear();
      for (const t of tags.current.values()) disposeTag(t);
      tags.current.clear();
      Object.values(shared).forEach((v) => v.dispose?.());
    },
    [shared],
  );

  useFrame((state) => {
    const g = group.current;
    if (!g) return;
    const alive = new Set();
    for (const a of animals) {
      alive.add(a.id);
      let obj = meshes.current.get(a.id);
      if (!obj) {
        const base = new THREE.Color(BASE_COLOR[a.species]);
        const mat = new THREE.MeshLambertMaterial({ color: base.clone(), transparent: true });
        const model = MODELS[a.species](mat, shared);
        obj = model.group;
        const heart = part(shared.heart, shared.heartMat, 0, model.heartY, 0.3);
        heart.rotation.z = Math.PI / 4;
        obj.add(heart);
        obj.userData = { mat, base, heart, heartY: model.heartY, flop: model.flop ?? [], scarf: null };
        meshes.current.set(a.id, obj);
        g.add(obj);
      }
      // 宠物的围巾（认主以后才加上；换了颜色就改颜色）
      if (a.pet && !obj.userData.scarf) {
        const { ring, tail } = SCARF[a.species];
        const scarfMat = new THREE.MeshLambertMaterial({ color: SCARF_COLORS[a.pet.color].color, transparent: true });
        const scarf = new THREE.Group();
        scarf.add(part(box(ring[0], ring[1], ring[2]), scarfMat, ring[3], ring[4], ring[5]), part(box(tail[0], tail[1], tail[2]), scarfMat, tail[3], tail[4], tail[5]));
        scarf.userData = { mat: scarfMat, color: a.pet.color, base: new THREE.Color(SCARF_COLORS[a.pet.color].color) };
        obj.add(scarf);
        obj.userData.scarf = scarf;
      }
      obj.position.set(a.pos[0], a.pos[1], a.pos[2]);
      obj.rotation.y = a.yaw;
      const size = a.baby ? BABY_SCALE : 1;
      const stretch = Math.max(-0.15, Math.min(0.2, a.vel[1] * 0.03));
      const fade = 1 - Math.min(1, a.dissolve / 0.8);
      const sit = a.pet?.stay && a.onGround ? 0.82 : 1; // 等着的宠物坐下来（矮一点）
      obj.scale.set(size * fade, size * (1 + stretch) * fade * sit, size * fade);
      const { mat, base, heart, heartY, flop, scarf } = obj.userData;
      // 被打闪红；生气的野猪一直带点红
      const redness = a.hurtFlash > 0 ? 0.7 : a.anger > 0 ? 0.25 : 0;
      const light = entityBrightness(world, a.pos, a.height);
      mat.color.copy(base).lerp(shared.red, redness).multiplyScalar(light);
      if (scarf) {
        if (scarf.userData.color !== a.pet.color) {
          scarf.userData.color = a.pet.color;
          scarf.userData.base.set(SCARF_COLORS[a.pet.color].color);
        }
        scarf.userData.mat.color.copy(scarf.userData.base).multiplyScalar(light);
        scarf.userData.mat.opacity = fade;
      }
      mat.opacity = fade;
      heart.visible = a.love > 0 || a.happy > 0;
      heart.position.y = heartY + Math.sin(state.clock.elapsedTime * 4) * 0.05;
      for (const ear of flop) ear.rotation.x = a.onGround ? 0 : -0.35; // 跳起来时耳朵往后甩
    }
    for (const [id, obj] of meshes.current) {
      if (alive.has(id)) continue;
      g.remove(obj);
      release(obj);
      meshes.current.delete(id);
    }
    // 宠物头上的名字（近处才画，改了名字就重画）
    const tg = tagGroup.current;
    if (!tg) return;
    const cam = state.camera.position;
    const shownTags = new Set();
    for (const a of animals) {
      if (!a.pet || a.dissolve > 0 || Math.hypot(a.pos[0] - cam.x, a.pos[2] - cam.z) > TAG_DISTANCE) continue;
      shownTags.add(a.id);
      let tag = tags.current.get(a.id);
      if (tag && tag.userData.name !== a.pet.name) {
        tg.remove(tag);
        disposeTag(tag);
        tag = null;
      }
      if (!tag) {
        tag = nameTag(a.pet.name);
        tags.current.set(a.id, tag);
        tg.add(tag);
      }
      const size = a.baby ? BABY_SCALE : 1;
      const sit = a.pet.stay && a.onGround ? 0.82 : 1;
      tag.position.set(a.pos[0], a.pos[1] + (meshes.current.get(a.id)?.userData.heartY ?? 1) * size * sit + 0.26, a.pos[2]);
    }
    for (const [id, tag] of tags.current) {
      if (shownTags.has(id)) continue;
      tg.remove(tag);
      disposeTag(tag);
      tags.current.delete(id);
    }
  });

  return (
    <>
      <group ref={group} />
      <group ref={tagGroup} />
    </>
  );
}

// 萤火虫：一个小亮点加一圈淡淡的光晕（不受光照影响，晚上才看得见）
const MAX_FLIES_DRAWN = 32;
function Fireflies({ fireflies }) {
  const { dots, halos } = useMemo(() => {
    const dots = new THREE.InstancedMesh(new THREE.BoxGeometry(0.07, 0.07, 0.07), new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }), MAX_FLIES_DRAWN);
    const halos = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.22, 8, 6),
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }),
      MAX_FLIES_DRAWN,
    );
    for (const m of [dots, halos]) {
      m.frustumCulled = false;
      m.count = 0;
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_FLIES_DRAWN * 3), 3);
    }
    return { dots, halos };
  }, []);
  useEffect(() => () => {
    for (const m of [dots, halos]) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }, [dots, halos]);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), c: new THREE.Color(), base: new THREE.Color('#d8ff6a') }), []);
  useFrame((state) => {
    const n = Math.min(fireflies.length, MAX_FLIES_DRAWN);
    for (let i = 0; i < n; i++) {
      const f = fireflies[i];
      const g = glowOf(f, state.clock.elapsedTime);
      tmp.m.makeTranslation(f.pos[0], f.pos[1], f.pos[2]);
      dots.setMatrixAt(i, tmp.m);
      halos.setMatrixAt(i, tmp.m);
      tmp.c.copy(tmp.base).multiplyScalar(0.25 + g);
      dots.setColorAt(i, tmp.c);
      tmp.c.copy(tmp.base).multiplyScalar(g);
      halos.setColorAt(i, tmp.c);
    }
    for (const m of [dots, halos]) {
      m.count = n;
      m.instanceMatrix.needsUpdate = true;
      m.instanceColor.needsUpdate = true;
    }
  });
  return (
    <>
      <primitive object={dots} />
      <primitive object={halos} />
    </>
  );
}

// 蜜蜂：黄色的小身子、一道黑条纹、两片扇动的半透明翅膀（三个 InstancedMesh）
const MAX_BEES_DRAWN = 48;
function Bees({ bees, world }) {
  const parts = useMemo(() => {
    const make = (geo, mat, per = 1) => {
      const m = new THREE.InstancedMesh(geo, mat, MAX_BEES_DRAWN * per);
      m.frustumCulled = false;
      m.count = 0;
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BEES_DRAWN * 3), 3);
      return m;
    };
    return {
      body: make(new THREE.BoxGeometry(0.1, 0.09, 0.15), new THREE.MeshBasicMaterial({ color: '#ffffff' })),
      stripe: make(new THREE.BoxGeometry(0.105, 0.095, 0.035), new THREE.MeshBasicMaterial({ color: '#ffffff' })),
      wing: make(
        new THREE.BoxGeometry(0.11, 0.01, 0.07),
        new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55, depthWrite: false }),
        2,
      ),
    };
  }, []);
  useEffect(() => () => {
    for (const m of Object.values(parts)) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }, [parts]);
  const tmp = useMemo(() => ({
    m: new THREE.Matrix4(), o: new THREE.Object3D(), c: new THREE.Color(),
    yellow: new THREE.Color('#f2c230'), dark: new THREE.Color('#2a2016'), wing: new THREE.Color('#eef6ff'),
  }), []);
  useFrame((state) => {
    const n = Math.min(bees.length, MAX_BEES_DRAWN);
    const t = state.clock.elapsedTime;
    const { o } = tmp;
    let w = 0;
    for (let i = 0; i < n; i++) {
      const b = bees[i];
      const s = 1 - Math.min(1, b.dissolve);
      const light = entityBrightness(world, b.pos, 0);
      o.position.set(b.pos[0], b.pos[1], b.pos[2]);
      o.rotation.set(0, b.yaw, 0);
      o.scale.setScalar(s);
      o.updateMatrix();
      parts.body.setMatrixAt(i, o.matrix);
      parts.body.setColorAt(i, tmp.c.copy(tmp.yellow).multiplyScalar(light));
      // 条纹在身子中间偏后一点
      o.translateZ(-0.025 * s);
      o.updateMatrix();
      parts.stripe.setMatrixAt(i, o.matrix);
      parts.stripe.setColorAt(i, tmp.c.copy(tmp.dark).multiplyScalar(light));
      // 两片翅膀：在背上左右各一片，上下扇
      const flap = Math.sin(t * 60 + i) * 0.6;
      for (const side of [-1, 1]) {
        o.position.set(b.pos[0], b.pos[1], b.pos[2]);
        o.rotation.set(0, b.yaw, 0);
        o.translateY(0.055 * s);
        o.translateX(side * 0.06 * s);
        o.rotateZ(side * flap);
        o.translateX(side * 0.04 * s);
        o.updateMatrix();
        parts.wing.setMatrixAt(w, o.matrix);
        parts.wing.setColorAt(w, tmp.c.copy(tmp.wing).multiplyScalar(light));
        w++;
      }
    }
    parts.body.count = n;
    parts.stripe.count = n;
    parts.wing.count = w;
    for (const m of Object.values(parts)) {
      m.instanceMatrix.needsUpdate = true;
      m.instanceColor.needsUpdate = true;
    }
  });
  return (
    <>
      <primitive object={parts.body} />
      <primitive object={parts.stripe} />
      <primitive object={parts.wing} />
    </>
  );
}

// 告示牌上的字：每块有字的牌子一张小画布贴在牌面前面（32 格内才画，字改了就重画）
const SIGN_DISTANCE = 32;
function signTexture(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 144;
  const ctx = canvas.getContext('2d');
  const lines = text.split('\n');
  ctx.fillStyle = '#3a2814';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 26px system-ui, "PingFang SC", "Noto Sans CJK SC", sans-serif';
  lines.forEach((line, i) => ctx.fillText(line, 128, 72 + (i - (lines.length - 1) / 2) * 32, 240));
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
function Signs({ signs, world }) {
  const group = useRef();
  const shown = useRef(new Map()); // key → { mesh, text }
  const geometry = useMemo(() => new THREE.PlaneGeometry(0.86, 0.48), []);
  useEffect(() => () => {
    for (const { mesh } of shown.current.values()) {
      mesh.material.map.dispose();
      mesh.material.dispose();
    }
    shown.current.clear();
    geometry.dispose();
  }, [geometry]);
  useFrame((state) => {
    const g = group.current;
    if (!g) return;
    const cam = state.camera.position;
    const want = new Set();
    for (const [key, text] of signs) {
      const [x, y, z] = key.split(',').map(Number);
      const id = world.get(x, y, z);
      if (!isSign(id) || !text || Math.hypot(x + 0.5 - cam.x, z + 0.5 - cam.z) > SIGN_DISTANCE) continue;
      want.add(key);
      let s = shown.current.get(key);
      if (s && (s.text !== text || s.id !== id)) {
        g.remove(s.mesh);
        s.mesh.material.map.dispose();
        s.mesh.material.dispose();
        s = null;
      }
      if (!s) {
        const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: signTexture(text), transparent: true, depthWrite: false }));
        const { center, normal } = signFace(x, y, z, id);
        mesh.position.set(...center);
        mesh.rotation.y = Math.atan2(normal[0], normal[2]);
        g.add(mesh);
        s = { mesh, text, id };
        shown.current.set(key, s);
      }
      const light = entityBrightness(world, [x + 0.5, y + 0.5, z + 0.5], 0.5);
      s.mesh.material.color.setScalar(light);
    }
    for (const [key, s] of shown.current) {
      if (want.has(key)) continue;
      g.remove(s.mesh);
      s.mesh.material.map.dispose();
      s.mesh.material.dispose();
      shown.current.delete(key);
    }
  });
  return <group ref={group} />;
}

// 弹弓射出去的石子：灰色的小方块，边飞边转
function Pebbles({ shots }) {
  const mesh = useMemo(() => {
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 0.12, 0.12), new THREE.MeshLambertMaterial({ color: '#8d8d93' }), MAX_SHOTS);
    m.frustumCulled = false;
    m.count = 0;
    return m;
  }, []);
  useEffect(() => () => {
    mesh.geometry.dispose();
    mesh.material.dispose();
  }, [mesh]);
  const o = useMemo(() => new THREE.Object3D(), []);
  useFrame(() => {
    const n = Math.min(shots.length, MAX_SHOTS);
    for (let i = 0; i < n; i++) {
      const s = shots[i];
      o.position.set(...s.pos);
      o.rotation.set(s.life * 9, s.life * 7, 0);
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
  });
  return <primitive object={mesh} />;
}

// 篝火的烟：每堆火上几团灰色的小方块，一边往上飘一边变大再变小（只按时间算位置，没有状态）
const PUFFS_PER_FIRE = 7;
const MAX_PUFFS = PUFFS_PER_FIRE * 12;
const SMOKE_DISTANCE = 48;
function Smoke({ sim, world }) {
  const mesh = useMemo(() => {
    const m = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.45, depthWrite: false }),
      MAX_PUFFS,
    );
    m.frustumCulled = false;
    m.count = 0;
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PUFFS * 3), 3);
    return m;
  }, []);
  useEffect(() => () => {
    mesh.geometry.dispose();
    mesh.material.dispose();
  }, [mesh]);
  const tmp = useMemo(() => ({ o: new THREE.Object3D(), c: new THREE.Color(), gray: new THREE.Color('#9a9a9a') }), []);
  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const cam = state.camera.position;
    let n = 0;
    for (const [x, y, z] of sim.campfirePositions()) {
      if (n + PUFFS_PER_FIRE > MAX_PUFFS) break;
      if (Math.hypot(x + 0.5 - cam.x, z + 0.5 - cam.z) > SMOKE_DISTANCE) continue;
      const seed = (x * 7 + z * 13) % 10;
      const light = Math.max(0.25, entityBrightness(world, [x + 0.5, y + 1, z + 0.5], 0));
      for (let k = 0; k < PUFFS_PER_FIRE; k++) {
        const p = (t * 0.28 + k / PUFFS_PER_FIRE + seed * 0.037) % 1; // 0 刚冒出来，1 散掉
        const sway = Math.sin(t * 0.9 + k * 2.1 + seed) * 0.25 * p;
        tmp.o.position.set(x + 0.5 + sway, y + 0.6 + p * 2.6, z + 0.5 + Math.cos(t * 0.7 + k * 1.3) * 0.2 * p);
        tmp.o.rotation.set(0, k + t * 0.3, 0);
        tmp.o.scale.setScalar(0.08 + Math.sin(Math.PI * p) * 0.3);
        tmp.o.updateMatrix();
        mesh.setMatrixAt(n, tmp.o.matrix);
        mesh.setColorAt(n, tmp.c.copy(tmp.gray).multiplyScalar(light * (1.1 - p * 0.3)));
        n++;
      }
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
  });
  return <primitive object={mesh} />;
}

// 小船：船底、四面船舷和一根横梁
function Boats({ boats, world }) {
  const group = useRef();
  const meshes = useRef(new Map());
  const shared = useMemo(() => ({
    bottom: box(1.1, 0.08, 1.7),
    side: box(0.08, 0.36, 1.7),
    end: box(1.1, 0.36, 0.08),
    seat: box(1.0, 0.06, 0.24),
    base: new THREE.Color('#a8763e'),
  }), []);
  useEffect(() => () => {
    for (const obj of meshes.current.values()) obj.userData.mat.dispose();
    meshes.current.clear();
    for (const v of Object.values(shared)) v.dispose?.();
  }, [shared]);
  useFrame(() => {
    const g = group.current;
    if (!g) return;
    for (const b of boats) {
      let obj = meshes.current.get(b);
      if (!obj) {
        const mat = new THREE.MeshLambertMaterial({ color: shared.base.clone() });
        obj = new THREE.Group();
        obj.add(
          part(shared.bottom, mat, 0, 0.04, 0),
          part(shared.side, mat, -0.55, 0.22, 0),
          part(shared.side, mat, 0.55, 0.22, 0),
          part(shared.end, mat, 0, 0.22, -0.81),
          part(shared.end, mat, 0, 0.22, 0.81),
          part(shared.seat, mat, 0, 0.3, 0.15),
        );
        obj.userData = { mat };
        meshes.current.set(b, obj);
        g.add(obj);
      }
      obj.position.set(b.pos[0], b.pos[1], b.pos[2]);
      obj.rotation.y = b.yaw;
      obj.userData.mat.color.copy(shared.base).multiplyScalar(entityBrightness(world, b.pos, 1));
    }
    for (const [b, obj] of meshes.current) {
      if (boats.includes(b)) continue;
      g.remove(obj);
      obj.userData.mat.dispose();
      meshes.current.delete(b);
    }
  });
  return <group ref={group} />;
}

// 钓线和浮漂：线从竿尖（画面右下角）垂到水面上的浮漂
const LINE_POINTS = 16;
const ROD_TIP = new THREE.Vector3(0.32, -0.14, -0.6); // 竿尖（相对镜头）
const ROD_BASE = new THREE.Vector3(0.5, -0.5, -0.42);
function FishingLine({ lineRef, selectedRef }) {
  const { camera } = useThree();
  const { bobber, line, rod } = useMemo(() => {
    // 选着钓竿时画面右下角拿着的竿子
    const rod = new THREE.Group();
    const len = ROD_TIP.distanceTo(ROD_BASE);
    const stick = new THREE.Mesh(new THREE.BoxGeometry(0.022, len, 0.022), new THREE.MeshLambertMaterial({ color: '#b58c4a' }));
    stick.position.copy(ROD_BASE).add(ROD_TIP).multiplyScalar(0.5);
    stick.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), ROD_TIP.clone().sub(ROD_BASE).normalize());
    rod.add(stick);
    const bobber = new THREE.Group();
    const top = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.08, 0.12), new THREE.MeshLambertMaterial({ color: '#d83a2c' }));
    top.position.y = 0.06;
    const bottom = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.08, 0.12), new THREE.MeshLambertMaterial({ color: '#f4f1ea' }));
    bottom.position.y = -0.02;
    bobber.add(top, bottom);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(LINE_POINTS * 3), 3));
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: '#e8e8e8', transparent: true, opacity: 0.8 }));
    line.frustumCulled = false;
    return { bobber, line, rod };
  }, []);
  useEffect(() => () => {
    for (const g of [bobber, rod]) g.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    line.geometry.dispose();
    line.material.dispose();
  }, [bobber, line]);
  const tip = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    const l = lineRef.current;
    rod.visible = selectedRef.current === FISHING_ROD;
    if (rod.visible) {
      rod.position.copy(camera.position);
      rod.quaternion.copy(camera.quaternion);
    }
    bobber.visible = line.visible = Boolean(l);
    if (!l) return;
    const y = l.pos[1] + bobberOffset(l);
    bobber.position.set(l.pos[0], y, l.pos[2]);
    tip.copy(ROD_TIP).applyQuaternion(camera.quaternion).add(camera.position);
    const arr = line.geometry.attributes.position.array;
    const end = [l.pos[0], y + 0.1, l.pos[2]];
    const dist = Math.hypot(end[0] - tip.x, end[1] - tip.y, end[2] - tip.z);
    for (let i = 0; i < LINE_POINTS; i++) {
      const t = i / (LINE_POINTS - 1);
      const sag = Math.sin(Math.PI * t) * Math.min(1.2, dist * 0.08); // 线中间往下垂一点
      arr[i * 3] = tip.x + (end[0] - tip.x) * t;
      arr[i * 3 + 1] = tip.y + (end[1] - tip.y) * t - sag;
      arr[i * 3 + 2] = tip.z + (end[2] - tip.z) * t;
    }
    line.geometry.attributes.position.needsUpdate = true;
  });
  return (
    <>
      <primitive object={rod} />
      <primitive object={bobber} />
      <primitive object={line} />
    </>
  );
}

function WorldScene(props) {
  const { world, texture } = props;
  const lineRef = useRef(null); // 钓鱼时水面上的浮漂（不存档）
  const fireflies = useMemo(() => [], [world]); // 晚上的萤火虫（不存档）
  const bees = useMemo(() => [], [world]); // 白天的蜜蜂（不存档）
  const shots = useMemo(() => [], [world]); // 弹弓射出去还在飞的石子（不存档）
  const materials = useMemo(
    () => ({
      solid: withBlockLight(new THREE.MeshLambertMaterial({ map: texture, vertexColors: true, alphaTest: 0.5 })),
      water: withBlockLight(
        new THREE.MeshLambertMaterial({
          map: texture,
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
          side: THREE.DoubleSide, // 在水下也能看到水面
        }),
      ),
      cloud: new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.82, fog: false }),
    }),
    [texture],
  );
  const renderer = useMemo(() => {
    const r = new ChunkRenderer(world, materials.solid, materials.water);
    // 先把玩家身边的区块建好，远处的在 Controller 里每帧建一些
    const p = props.playerRef.current;
    r.buildAround(p.pos[0], p.pos[2], 2);
    r.onRebuild = (cx, cz) => props.map?.markChunk(cx, cz);
    return r;
  }, [world, materials]); // eslint-disable-line react-hooks/exhaustive-deps
  // 开发服务器里方便调试：可以手动重建区块（打包后没有）
  if (import.meta.env.DEV && window.__voxel) Object.assign(window.__voxel, { renderer, line: lineRef, fireflies, bees, shots, sim: props.sim });
  useEffect(() => () => {
    renderer.dispose();
    Object.values(materials).forEach((m) => m.dispose());
  }, [renderer, materials]);

  return (
    <>
      <Environment {...props} cloudMaterial={materials.cloud} />
      <primitive object={renderer.group} />
      <Clouds world={world} material={materials.cloud} />
      <Precipitation world={world} weatherRef={props.weatherRef} />
      <Monsters monsters={props.monsters} world={world} />
      <Animals animals={props.animals} world={world} />
      <Boats boats={props.boats} world={world} />
      <Fireflies fireflies={fireflies} />
      <Bees bees={bees} world={world} />
      <Smoke sim={props.sim} world={world} />
      <Pebbles shots={shots} />
      <Signs signs={props.signs} world={world} />
      <FishingLine lineRef={lineRef} selectedRef={props.selectedRef} />
      <Controller {...props} renderer={renderer} materials={materials} lineRef={lineRef} fireflies={fireflies} bees={bees} shots={shots} />
    </>
  );
}

// While the start or pause menu covers the game nothing in the world moves (time, weather and
// the player only advance while playing), so stop redrawing: 'demand' keeps the last frame and
// only redraws on a resize. That spares a phone's battery while it sits on the menu.
export default function Game({ onCanvas, idle = false, ...props }) {
  return (
    <Canvas
      frameloop={idle ? 'demand' : 'always'}
      dpr={[1, 2]}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      camera={{ fov: 75, near: 0.05, far: 260 }}
      onCreated={({ gl }) => onCanvas(gl.domElement)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <WorldScene {...props} />
    </Canvas>
  );
}
