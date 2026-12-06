// obstacles.js — cacti & pterodactyls: models, a pooled spawner, movement and
// AABB collision against the dino.
import * as THREE from 'three';

const CACTUS_GREEN = 0x3f8a46;
const CACTUS_GREEN_DARK = 0x2f6b36;
const CACTUS_SPIKE = 0x9fd08a;
const BIRD_BODY = 0x8a7f77;
const BIRD_BODY_DARK = 0x6b615a;
const BIRD_BEAK = 0xd9a441;
const BIRD_WING = 0x9a8f86;

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 1, metalness:0, flatShading: true, ...opts });
}

function mesh(geo, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

// shared geometry / material cache so pooling is cheap
const G = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 7),
  sphere: new THREE.SphereGeometry(0.5, 8, 6),
  cone: new THREE.ConeGeometry(0.5, 1, 6),
};

// ---------------------------------------------------------------------------
// Cactus
// ---------------------------------------------------------------------------
function buildCactus(scale) {
  const g = new THREE.Group();
  const skin = mat(CACTUS_GREEN);
  const dark = mat(CACTUS_GREEN_DARK);
  const spike = mat(CACTUS_SPIKE, { flatShading: false });

  const trunkH = 1.0 * scale;
  const trunk = mesh(G.cyl, skin, 0, trunkH / 2, 0);
  trunk.scale.set(0.34, trunkH, 0.34);
  g.add(trunk);

  // rounded top
  const top = mesh(G.sphere, skin, 0, trunkH, 0);
  top.scale.setScalar(0.34);
  g.add(top);

  // two arms that curve up
  const armDefs = [
    { side: -1, y: trunkH * 0.55, len: 0.34 },
    { side: 1, y: trunkH * 0.42, len: 0.28 },
  ];
  for (const a of armDefs) {
    const armGroup = new THREE.Group();
    armGroup.position.set(a.side * 0.16, a.y, 0);
    // horizontal segment out from the trunk
    const out = mesh(G.cyl, dark, a.side * 0.13, 0, 0);
    out.scale.set(0.2, 0.26, 0.2);
    out.rotation.z = Math.PI / 2;
    armGroup.add(out);
    // vertical segment up
    const up = mesh(G.cyl, skin, a.side * 0.26, 0.16, 0);
    up.scale.set(0.2, a.len + 0.1, 0.2);
    armGroup.add(up);
    // rounded tip
    const tip = mesh(G.sphere, skin, a.side * 0.26, a.len + 0.16, 0);
    tip.scale.setScalar(0.2);
    armGroup.add(tip);
    g.add(armGroup);
  }

  // a few spikes for texture
  const spikeGeo = G.cone;
  for (let i = 0; i < 6; i++) {
    const s = mesh(spikeGeo, spike, 0, 0.2 + i * (trunkH / 6), 0);
    s.scale.set(0.05, 0.12, 0.05);
    s.rotation.z = (i % 2 ? 1 : -1) * 0.6;
    s.position.x = (i % 2 ? 0.16 : -0.16);
    g.add(s);
  }

  return g;
}

// ---------------------------------------------------------------------------
// Bird (pterodactyl)
// ---------------------------------------------------------------------------
function buildBird() {
  const g = new THREE.Group();
  const body = mat(BIRD_BODY);
  const dark = mat(BIRD_BODY_DARK);
  const beak = mat(BIRD_BEAK);
  const wing = mat(BIRD_WING);

  // torso
  const torso = mesh(G.sphere, body, 0, 0, 0);
  torso.scale.set(0.34, 0.3, 0.62);
  g.add(torso);

  // head + crest
  const head = mesh(G.sphere, body, 0, 0.12, -0.42);
  head.scale.set(0.24, 0.24, 0.3);
  g.add(head);
  const crest = mesh(G.cone, dark, 0, 0.26, -0.34);
  crest.scale.set(0.12, 0.3, 0.12);
  crest.rotation.x = -0.5;
  g.add(crest);

  // beak
  const beakMesh = mesh(G.cone, beak, 0, 0.08, -0.66);
  beakMesh.scale.set(0.12, 0.34, 0.12);
  beakMesh.rotation.x = -Math.PI / 2;
  g.add(beakMesh);

  // tail
  const tail = mesh(G.cone, dark, 0, 0.02, 0.42);
  tail.scale.set(0.16, 0.3, 0.16);
  tail.rotation.x = Math.PI / 2;
  g.add(tail);

  // wings (animated)
  function makeWing(side) {
    const w = new THREE.Group();
    w.position.set(side * 0.16, 0.08, 0);
    const blade = mesh(G.box, wing, side * 0.42, 0, 0.05);
    blade.scale.set(0.84, 0.06, 0.4);
    w.add(blade);
    const tip = mesh(G.box, dark, side * 0.8, 0, 0.02);
    tip.scale.set(0.3, 0.05, 0.28);
    w.add(tip);
    return w;
  }
  const wingL = makeWing(-1);
  const wingR = makeWing(1);
  g.add(wingL, wingR);

  g.userData.wings = [wingL, wingR];
  return g;
}

// ---------------------------------------------------------------------------
// Obstacle manager
// ---------------------------------------------------------------------------
const Z_SPAWN = -90;   // where obstacles appear (far ahead, -Z)
const Z_REMOVE = 14;   // where they are recycled (behind the camera)

export function createObstacles(scene) {
  const root = new THREE.Group();
  scene.add(root);

  // pools by type
  const pools = {
    cactus_small: [],
    cactus_medium: [],
    cactus_large: [],
    bird: [],
  };
  const builders = {
    cactus_small: () => buildCactus(0.9),
    cactus_medium: () => buildCactus(1.25),
    cactus_large: () => buildCactus(1.6),
    bird: () => buildBird(),
  };
  const hitboxes = {
    cactus_small: { w: 0.42, h: 0.9, d: 0.42 },
    cactus_medium: { w: 0.5, h: 1.25, d: 0.5 },
    cactus_large: { w: 0.56, h: 1.6, d: 0.56 },
    bird: { w: 0.7, h: 0.6, d: 0.9 },
  };

  const active = [];

  function acquire(type) {
    const pool = pools[type];
    let obj = pool.pop();
    if (!obj) {
      obj = builders[type]();
      obj.userData.type = type;
    }
    obj.visible = true;
    return obj;
  }

  function release(obj) {
    obj.visible = false;
    obj.position.set(0, 0, Z_SPAWN);
    obj.rotation.set(0, 0, 0);
    pools[obj.userData.type].push(obj);
  }

  function spawn(type, z, yOffset = 0) {
    const obj = acquire(type);
    obj.position.set(0, yOffset, z);
    obj.userData.hit = hitboxes[type];
    obj.userData.baseY = yOffset;
    obj.userData.flapPhase = Math.random() * Math.PI * 2;
    obj.userData.bobPhase = Math.random() * Math.PI * 2;
    root.add(obj);
    active.push(obj);
    return obj;
  }

  // ---- spawning rhythm ----------------------------------------------------
  let distSinceSpawn = 0;
  let nextGap = 26;

  function rollType(speed) {
    // birds appear a bit more often once the player is warmed up
    const r = Math.random();
    if (speed > 16 && r < 0.22) return 'bird';
    if (r < 0.5) return 'cactus_small';
    if (r < 0.8) return 'cactus_medium';
    return 'cactus_large';
  }

  function update(dt, speed, running) {
    // move & recycle
    for (let i = active.length - 1; i >= 0; i--) {
      const o = active[i];
      o.position.z += speed * dt;

      // animate birds
      if (o.userData.type === 'bird') {
        o.userData.flapPhase += dt * 14;
        o.userData.bobPhase += dt * 6;
        const flap = Math.sin(o.userData.flapPhase);
        const [wl, wr] = o.userData.wings;
        if (wl) wl.rotation.z = flap * 0.7;
        if (wr) wr.rotation.z = -flap * 0.7;
        o.position.y = o.userData.baseY + Math.sin(o.userData.bobPhase) * 0.12;
        o.rotation.x = Math.sin(o.userData.bobPhase) * 0.08;
      }

      if (o.position.z > Z_REMOVE) {
        root.remove(o);
        release(o);
        active.splice(i, 1);
      }
    }

    if (!running) return;

    // distance-based spawning
    distSinceSpawn += speed * dt;
    if (distSinceSpawn >= nextGap) {
      distSinceSpawn = 0;
      // shrink the gap as speed climbs, with a fair floor
      nextGap = Math.max(15, 24 - (speed - 12) * 0.4) + Math.random() * 10;

      const type = rollType(speed);
      if (type === 'bird') {
        // birds fly at a height you duck under (or jump over)
        spawn('bird', Z_SPAWN, 1.0 + Math.random() * 0.3);
      } else {
        // occasionally a cluster of cacti
        spawn(type, Z_SPAWN);
        if (Math.random() < 0.3 && speed > 18) {
          spawn(type, Z_SPAWN - 3.2);
        }
      }
    }
  }

  function reset() {
    for (const o of active) {
      root.remove(o);
      release(o);
    }
    active.length = 0;
    distSinceSpawn = 0;
    nextGap = 26;
  }

  // ---- collision ------------------------------------------------------------
  // dino hitbox: x[-0.28,0.28] y[y0, y0+height] z[-0.42,0.42]
  function checkCollision(dino) {
    const dx = 0.28;
    const dz = 0.42;
    const dinoTop = dino.y + dino.height;
    for (const o of active) {
      const hb = o.userData.hit;
      if (!hb) continue;
      const oz = o.position.z;
      const oy = o.position.y; // base of the obstacle (cacti sit on ground)
      // z overlap
      if (oz - hb.d / 2 > dz || oz + hb.d / 2 < -dz) continue;
      // y overlap (obstacle spans [oy, oy+hb.h])
      if (oy >= dinoTop || oy + hb.h <= dino.y) continue;
      return true;
    }
    return false;
  }

  return { root, update, reset, checkCollision, active, pools };
}