// Explosions. A blast at a point pushes everything within its radius away from it: the push grows with how
// much of the body faces the blast (its width) and falls off with distance, so a pebble flies and a stone
// block only shifts. Glass close enough shatters (fixed windows too), and water is thrown about. The heat of
// the blast (lighting wood, popping balloons, setting off other explosives) is the heat module's job; this
// only reports what was reached and how close it was.
//
// The bomb tool and exploding TNT both use it. Plain arithmetic over the bodies in creation order, so it is as
// deterministic as the rest of the engine.

import { DYNAMIC } from './world.js';
import { nearestPoint } from './magnet.js';
import { isGlass, shatterBody } from './fracture.js';

export const BLAST = {
  up: 0, // blasts near the ground throw things upwards: added to the direction before normalising
  maxSpeed: 22, // m/s: the most a blast can add to a body's speed (at its centre; less further out)
  water: 1.4 // water is pushed this many m/s per unit of strength (at the centre)
};

export const BOMB = { R: 4, P: 10 }; // the bomb tool's blast

// Width a body shows to a blast: the diameter of a disc with the same area.
function width(b) {
  let a = 0;
  for (const f of b.fixtures) a += f.shape.type === 'circle' ? Math.PI * f.shape.r * f.shape.r : f.shape.area;
  return 2 * Math.sqrt(a / Math.PI);
}

function reach(world, x, y, R) {
  const found = new Set();
  world.queryBox(x - R, y - R, x + R, y + R, f => { found.add(f.body); });
  return [...found].sort((a, b) => a.id - b.id);
}

// Blast at (x, y) with radius R and strength P (N·s per metre of width at the very centre).
// Returns { reached: [{ body, t }] } with t = 1 at the centre … 0 at the edge, for every dynamic body pushed.
export function blast(world, x, y, R, P) {
  const near = { x: 0, y: 0, d: 0 };
  // glass first, so its shards are thrown with everything else
  for (const b of reach(world, x, y, R)) {
    if (!isGlass(b)) continue;
    nearestPoint(b, x, y, near);
    if (near.d >= R) continue;
    const t = 1 - near.d / R;
    // glass is brittle: it takes the blast with a gentler fall-off than the push (windows break a long way off)
    shatterBody(world, b, near.x, near.y, P * t * width(b));
  }
  const reached = [];
  for (const b of reach(world, x, y, R)) {
    if (b.type !== DYNAMIC || !b.fixtures.length) continue;
    nearestPoint(b, x, y, near);
    if (near.d >= R) continue;
    const t = 1 - near.d / R;
    // away from the blast: towards the nearest point, or the centre of mass if the blast is inside the body
    let dx = near.x - x, dy = near.y - y;
    if (near.d < 1e-6) { dx = b.cx - x; dy = b.cy - y; }
    let l = Math.sqrt(dx * dx + dy * dy);
    if (l < 1e-9) { dx = 0; dy = 1; l = 1; }
    dx /= l; dy = dy / l + BLAST.up;
    l = Math.sqrt(dx * dx + dy * dy);
    dx /= l; dy /= l;
    let J = P * t * t * width(b);
    const cap = BLAST.maxSpeed * t * b.mass;
    if (J > cap) J = cap;
    // pushed a little off-centre so it tumbles (a hard spin would jam a loaded pillar instead of kicking it out)
    b.applyImpulse(dx * J, dy * J, b.cx + (near.x - b.cx) * 0.15, b.cy + (near.y - b.cy) * 0.15);
    reached.push({ body: b, t });
  }
  world.fluid.explode(x, y, R, P * BLAST.water);
  return { reached };
}
