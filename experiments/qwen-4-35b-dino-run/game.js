// Dino Run 3D — a tiny three.js take on the chrome dino game.
//
// The simulation half (CONFIG / createGame / stepGame / input helpers) is
// plain JS with no DOM or three.js dependency, so it can be smoke-tested in
// Node. The renderer and scene only boot in a browser, where `three` is
// resolved through the import map in index.html.

export const CONFIG = {
  gravity: -38,
  jumpVelocity: 13,
  jumpCutMultiplier: 0.5, // variable jump height: release early to cut
  fastFallGravity: -70, // extra gravity while ducking in the air
  speedStart: 15,
  speedMax: 30,
  speedRamp: 0.01, // extra world speed per score point
  scorePerUnit: 0.6, // score gained per world unit travelled
  spawnZ: -95,
  despawnZ: 14,
  firstSpawnIn: 6, // world units of grace before the first obstacle spawns
  minGapSeconds: 0.82,
  maxGapSeconds: 1.5,
  birdScoreGate: 120, // pterodactyls show up once the run is going
  dayNightCycle: 75, // seconds per full day/night cycle
  dino: {
    halfWidth: 0.42,
    standHeight: 2.3,
    duckHeight: 1.25,
    halfDepthStand: 0.62,
    halfDepthDuck: 0.9,
    duckCenterZ: -0.28, // ducking pushes the hitbox forward (head first)
  },
};

const CACTUS_SIZES = {
  small: { w: 0.5, h: 0.95, d: 0.5 },
  large: { w: 0.72, h: 1.35, d: 0.7 },
};

// Pterodactyl altitude by centre y: low → jump, mid → duck, high → run under.
const BIRD_LEVELS = { low: 0.8, mid: 1.8, high: 2.95 };

const HIT_MARGIN = 0.08; // forgiving hitboxes, like the original

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createGame(seed = Date.now()) {
  return {
    rng: mulberry32(seed),
    status: "idle", // idle | running | dead
    time: 0,
    score: 0,
    speed: CONFIG.speedStart,
    distance: 0,
    milestone: 0,
    dino: {
      y: 0,
      vy: 0,
      grounded: true,
      ducking: false,
      jumpHeld: false,
      phase: 0, // run-cycle phase
    },
    duckHeld: false,
    obstacles: [],
    nextId: 1,
    nextSpawnIn: CONFIG.firstSpawnIn,
    events: [], // drained by the shell every frame
  };
}

export function resetRun(state, seed = Date.now()) {
  Object.assign(state, createGame(seed));
  state.status = "running";
  state.events.push({ type: "reset" }, { type: "start" });
}

export function startRun(state) {
  if (state.status === "idle") {
    state.status = "running";
    state.events.push({ type: "start" });
  }
}

export function pressJump(state) {
  if (state.status === "dead") return false; // the shell owns restarts
  if (state.status === "idle") {
    startRun(state); // first press starts the run, no jump (like the original)
    return true;
  }
  const d = state.dino;
  if (d.grounded) {
    d.vy = CONFIG.jumpVelocity;
    d.grounded = false;
    d.jumpHeld = true;
    state.events.push({ type: "jump" });
  }
  return true;
}

export function releaseJump(state) {
  const d = state.dino;
  d.jumpHeld = false;
  if (!d.grounded && d.vy > 0) d.vy *= CONFIG.jumpCutMultiplier;
}

export function setDuck(state, held) {
  state.duckHeld = held;
}

export function dinoHitbox(state) {
  const cfg = CONFIG.dino;
  const d = state.dino;
  const ducking = d.ducking;
  return {
    halfWidth: cfg.halfWidth,
    halfDepth: ducking ? cfg.halfDepthDuck : cfg.halfDepthStand,
    centerZ: ducking ? cfg.duckCenterZ : 0,
    bottom: d.y,
    top: d.y + (ducking ? cfg.duckHeight : cfg.standHeight),
  };
}

export function obstacleHitbox(o) {
  const m = HIT_MARGIN;
  return {
    halfWidth: Math.max(0.05, o.w / 2 - m),
    halfDepth: Math.max(0.05, o.d / 2 - m),
    centerZ: o.z,
    bottom: o.hitBottom + m,
    top: o.hitTop - m,
  };
}

function overlaps(a, b) {
  return (
    Math.abs(b.centerZ - a.centerZ) < a.halfDepth + b.halfDepth &&
    a.bottom < b.top &&
    a.top > b.bottom
  );
}

function makeCactus(state, variant, zOffset) {
  const s = CACTUS_SIZES[variant];
  return {
    id: state.nextId++,
    kind: "cactus",
    variant,
    z: CONFIG.spawnZ + zOffset,
    w: s.w,
    h: s.h,
    d: s.d,
    hitBottom: 0,
    hitTop: s.h,
  };
}

function makeBird(state, variant, zOffset) {
  const centerY = BIRD_LEVELS[variant];
  return {
    id: state.nextId++,
    kind: "bird",
    variant,
    z: CONFIG.spawnZ + zOffset,
    w: 0.62, // body only — the wingspan is visual, not lethal
    h: 0.6,
    d: 0.9,
    hitBottom: centerY - 0.3,
    hitTop: centerY + 0.3,
    flap: state.rng() * Math.PI * 2,
  };
}

function spawnWave(state) {
  const r = state.rng;
  const emitted = [];

  if (state.score > CONFIG.birdScoreGate && r() < 0.3) {
    // A pterodactyl. Pairs must share an altitude and sit far enough apart
    // that one jump/duck covers both — mixed heights this close are a trap.
    const roll = r();
    const variant = roll < 0.42 ? "low" : roll < 0.8 ? "mid" : "high";
    emitted.push(makeBird(state, variant, 0));
    if (r() < 0.25) emitted.push(makeBird(state, variant, -18));
  } else if (r() < 0.34) {
    emitted.push(makeCactus(state, "small", 0));
  } else if (r() < 0.68) {
    emitted.push(makeCactus(state, "large", 0));
  } else {
    // Cactus cluster: 2–3 plants close together, cleared with one jump.
    const count = r() < 0.6 ? 2 : 3;
    for (let i = 0; i < count; i++) {
      emitted.push(makeCactus(state, r() < 0.5 ? "small" : "large", -i * 1.0));
    }
  }

  for (const o of emitted) {
    state.obstacles.push(o);
    state.events.push({ type: "spawn", obstacle: o });
  }

  let deepest = 0;
  for (const o of emitted) deepest = Math.min(deepest, o.z - CONFIG.spawnZ);
  const gap =
    state.speed *
    (CONFIG.minGapSeconds + r() * (CONFIG.maxGapSeconds - CONFIG.minGapSeconds));
  state.nextSpawnIn = gap - deepest;
}

export function stepGame(state, dt) {
  if (state.status !== "running") return;
  state.time += dt;

  state.speed = Math.min(
    CONFIG.speedMax,
    CONFIG.speedStart + state.score * CONFIG.speedRamp,
  );
  const dy = state.speed * dt;
  state.distance += dy;
  state.score += dy * CONFIG.scorePerUnit;

  const milestone = Math.floor(state.score / 100);
  if (milestone > state.milestone) {
    state.milestone = milestone;
    state.events.push({ type: "point", score: milestone * 100 });
  }

  // Dino physics.
  const d = state.dino;
  d.phase += dt * state.speed * 2.2;
  if (!d.grounded) {
    const g = CONFIG.gravity + (state.duckHeld ? CONFIG.fastFallGravity : 0);
    d.vy += g * dt;
    d.y += d.vy * dt;
    if (d.y <= 0) {
      d.y = 0;
      d.vy = 0;
      d.grounded = true;
      state.events.push({ type: "land" });
    }
  }
  d.ducking = d.grounded && state.duckHeld;

  // Move obstacles toward the dino and cull the ones behind.
  for (let i = state.obstacles.length - 1; i >= 0; i--) {
    const o = state.obstacles[i];
    o.z += dy;
    if (o.z > CONFIG.despawnZ) {
      state.obstacles.splice(i, 1);
      state.events.push({ type: "despawn", id: o.id });
    }
  }

  state.nextSpawnIn -= dy;
  if (state.nextSpawnIn <= 0) spawnWave(state);

  // Collisions (single lane, so only z and y matter).
  const hb = dinoHitbox(state);
  for (const o of state.obstacles) {
    if (o.z < -4 || o.z > 4) continue;
    if (overlaps(hb, obstacleHitbox(o))) {
      state.status = "dead";
      state.events.push({ type: "death", score: Math.floor(state.score) });
      break;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Browser shell: three.js scene, input, sound, HUD.                   */
/* ------------------------------------------------------------------ */

if (typeof window !== "undefined" && typeof document !== "undefined") {
  boot().catch((err) => console.error("Dino Run 3D failed to start:", err));
}

async function boot() {
  const THREE = await import("three");

  // -- DOM -----------------------------------------------------------
  const canvas = document.getElementById("scene");
  const hudEl = document.getElementById("hud");
  const scoreEl = document.getElementById("score");
  const hiEl = document.getElementById("hi");
  const startOverlay = document.getElementById("start-overlay");
  const overOverlay = document.getElementById("over-overlay");
  const finalLine = document.getElementById("final-line");
  const restartBtn = document.getElementById("restart-btn");
  const toastEl = document.getElementById("toast");

  const store = {
    get(key, fallback) {
      try {
        const v = localStorage.getItem(key);
        return v === null ? fallback : v;
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(key, value);
      } catch {
        /* private mode etc. — high score just won't persist */
      }
    },
  };

  // -- renderer / scene / camera -------------------------------------
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const skyColor = new THREE.Color();
  scene.background = skyColor;
  scene.fog = new THREE.Fog(skyColor.getHex(), 55, 170);

  const camera = new THREE.PerspectiveCamera(
    55,
    window.innerWidth / window.innerHeight,
    0.1,
    600,
  );
  const CAM_HOME = new THREE.Vector3(9.5, 3.7, 5.0);
  const camTarget = new THREE.Vector3(-0.6, 1.6, -5.0);
  camera.position.copy(CAM_HOME);
  camera.lookAt(camTarget);

  // -- palette ---------------------------------------------------------
  const C = (hex) => new THREE.Color(hex);
  const PAL = {
    day: {
      sky: C(0xbfd9e2),
      ground: C(0xdfc493),
      track: C(0xd2b478),
      mountain: C(0xc2a06b),
      dash: C(0xf3ead2),
      pebble: C(0xb59767),
      cloud: C(0xffffff),
      hemiSky: C(0xcfe5ee),
      hemiGround: C(0xcaa96f),
      sun: C(0xfff1d6),
    },
    night: {
      sky: C(0x11162a),
      ground: C(0x3f4560),
      track: C(0x363c55),
      mountain: C(0x2c3350),
      dash: C(0x8b93b8),
      pebble: C(0x333a54),
      cloud: C(0x39406b),
      hemiSky: C(0x2a3560),
      hemiGround: C(0x1c2338),
      sun: C(0x9fb4ff),
    },
  };
  const mix = (target, key, t) => target.copy(PAL.day[key]).lerp(PAL.night[key], t);

  // -- lights ------------------------------------------------------------
  const hemi = new THREE.HemisphereLight(0xcfe5ee, 0xcaa96f, 1.5);
  scene.add(hemi);

  const dir = new THREE.DirectionalLight(0xfff1d6, 2.4);
  dir.position.set(14, 22, 10);
  dir.target.position.set(0, 0, -14);
  dir.castShadow = true;
  dir.shadow.mapSize.set(2048, 2048);
  Object.assign(dir.shadow.camera, {
    left: -26,
    right: 26,
    top: 30,
    bottom: -30,
    near: 1,
    far: 90,
  });
  dir.shadow.bias = -0.0003;
  dir.shadow.normalBias = 0.03;
  dir.shadow.camera.updateProjectionMatrix(); // extents changed above
  scene.add(dir, dir.target);

  // -- materials (shared; palette updates mutate these) -------------------
  const groundMat = new THREE.MeshLambertMaterial({ color: PAL.day.ground.clone() });
  const trackMat = new THREE.MeshLambertMaterial({ color: PAL.day.track.clone() });
  const mountainMat = new THREE.MeshLambertMaterial({
    color: PAL.day.mountain.clone(),
    flatShading: true,
  });
  const dashMat = new THREE.MeshLambertMaterial({ color: PAL.day.dash.clone() });
  const pebbleMat = new THREE.MeshLambertMaterial({ color: PAL.day.pebble.clone() });
  const cloudMat = new THREE.MeshLambertMaterial({ color: PAL.day.cloud.clone() });
  const dinoMat = new THREE.MeshLambertMaterial({ color: 0x4d4d57 });
  const dinoDarkMat = new THREE.MeshLambertMaterial({ color: 0x2e2e36 });
  const eyeMat = new THREE.MeshLambertMaterial({ color: 0xf5f5f0 });
  const cactusMatA = new THREE.MeshLambertMaterial({ color: 0x5e8f57 });
  const cactusMatB = new THREE.MeshLambertMaterial({ color: 0x548049 });
  const birdBodyMat = new THREE.MeshLambertMaterial({ color: 0x9b7653 });
  const birdWingMat = new THREE.MeshLambertMaterial({ color: 0x7d5f43 });
  const birdBeakMat = new THREE.MeshLambertMaterial({ color: 0xd98e3a });

  // -- terrain -------------------------------------------------------------
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(220, 380), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, 0, -150);
  ground.receiveShadow = true;
  scene.add(ground);

  const track = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.08, 380), trackMat);
  track.position.set(0, 0.04, -150);
  track.receiveShadow = true;
  scene.add(track);

  // Edge dashes sell the speed.
  const dashGeo = new THREE.BoxGeometry(0.16, 0.06, 1.5);
  const DASH_COUNT = 21;
  const DASH_SPAN = DASH_COUNT * 5.5;
  const dashes = [];
  for (const x of [-3.05, 3.05]) {
    for (let i = 0; i < DASH_COUNT; i++) {
      const m = new THREE.Mesh(dashGeo, dashMat);
      m.position.set(x, 0.1, 10 - i * 5.5);
      scene.add(m);
      dashes.push(m);
    }
  }

  // Scattered pebbles off the track.
  const pebbleGeo = new THREE.BoxGeometry(1, 1, 1);
  const pebbles = [];
  for (let i = 0; i < 30; i++) {
    const m = new THREE.Mesh(pebbleGeo, pebbleMat);
    const s = 0.2 + Math.random() * 0.4;
    m.scale.set(s * (0.8 + Math.random()), s * 0.5, s * (0.8 + Math.random()));
    m.position.set(
      (Math.random() < 0.5 ? -1 : 1) * (4.5 + Math.random() * 25),
      m.scale.y / 2,
      -160 + Math.random() * 174,
    );
    m.rotation.y = Math.random() * Math.PI;
    scene.add(m);
    pebbles.push(m);
  }

  // Hazy mountains on the horizon.
  for (let i = 0; i < 6; i++) {
    const r = 16 + Math.random() * 14;
    const h = 10 + Math.random() * 10;
    const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, 5), mountainMat);
    const side = i % 2 === 0 ? -1 : 1;
    m.position.set(side * (18 + Math.random() * 55), h / 2 - 0.5, -120 - Math.random() * 35);
    m.rotation.y = Math.random() * Math.PI;
    scene.add(m);
  }

  // Drifting clouds.
  const clouds = [];
  for (let i = 0; i < 7; i++) {
    const g = new THREE.Group();
    const puffs = 3;
    for (let p = 0; p < puffs; p++) {
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(3 + Math.random() * 4, 1 + Math.random() * 0.6, 2 + Math.random() * 1.2),
        cloudMat,
      );
      box.position.set((p - 1) * (2.2 + Math.random()), Math.random() * 0.5, Math.random() * 1.5);
      g.add(box);
    }
    g.position.set(-50 + Math.random() * 100, 13 + Math.random() * 9, -150 + Math.random() * 130);
    scene.add(g);
    clouds.push(g);
  }

  // Stars (fade in at night).
  const starCount = 260;
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const v = new THREE.Vector3(
      Math.random() * 2 - 1,
      Math.random() * 0.9 + 0.15,
      Math.random() * 2 - 1,
    )
      .normalize()
      .multiplyScalar(210);
    starPos.set([v.x, v.y, v.z], i * 3);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0xffffff,
    size: 2,
    sizeAttenuation: false,
    transparent: true,
    opacity: 0,
    fog: false,
    depthWrite: false,
  });
  scene.add(new THREE.Points(starGeo, starMat));

  // Sun and moon.
  const sunMat = new THREE.MeshBasicMaterial({ color: 0xffd75e, fog: false, transparent: true });
  const sun = new THREE.Mesh(new THREE.CircleGeometry(7, 24), sunMat);
  sun.position.set(-40, 30, -190);
  scene.add(sun);
  const moonMat = new THREE.MeshBasicMaterial({ color: 0xe8ecff, fog: false, transparent: true, opacity: 0 });
  const moon = new THREE.Mesh(new THREE.CircleGeometry(4.5, 24), moonMat);
  moon.position.set(45, -20, -190);
  scene.add(moon);

  // -- the dino -------------------------------------------------------------
  function box(w, h, d, mat, x, y, z) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    return m;
  }

  const dinoRoot = new THREE.Group();
  const bodyGroup = new THREE.Group();
  dinoRoot.add(bodyGroup);

  bodyGroup.add(box(0.88, 1.0, 1.2, dinoMat, 0, 1.42, -0.02)); // torso
  bodyGroup.children[0].rotation.x = -0.16;
  bodyGroup.add(box(0.42, 0.42, 0.55, dinoMat, 0, 1.5, 0.72)); // tail base
  const tailTip = box(0.3, 0.3, 0.5, dinoMat, 0, 1.72, 1.14); // tail tip, angled up
  tailTip.rotation.x = 0.3;
  bodyGroup.add(tailTip);

  const HEAD_Z = -0.42;
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.98, HEAD_Z);
  headGroup.add(box(0.66, 0.56, 0.85, dinoMat, 0, 0.18, -0.18)); // skull
  headGroup.add(box(0.5, 0.34, 0.5, dinoMat, 0, 0.02, -0.72)); // snout
  headGroup.add(box(0.46, 0.16, 0.6, dinoMat, 0, -0.2, -0.62)); // jaw
  for (const side of [-1, 1]) {
    headGroup.add(box(0.12, 0.16, 0.12, eyeMat, side * 0.33, 0.3, -0.3));
    headGroup.add(box(0.06, 0.08, 0.06, dinoDarkMat, side * 0.37, 0.3, -0.34));
  }
  bodyGroup.add(headGroup);

  function makeLeg(side) {
    const g = new THREE.Group();
    g.position.set(side * 0.26, 0.92, 0.02);
    g.add(box(0.26, 0.62, 0.3, dinoMat, 0, -0.31, 0));
    g.add(box(0.3, 0.16, 0.52, dinoMat, 0, -0.84, -0.12));
    dinoRoot.add(g);
    return g;
  }
  const legL = makeLeg(-1);
  const legR = makeLeg(1);

  function makeArm(side) {
    const g = new THREE.Group();
    g.position.set(side * 0.47, 1.66, -0.3);
    const arm = box(0.16, 0.14, 0.44, dinoMat, 0, -0.04, -0.18);
    g.add(arm);
    g.rotation.x = 0.45;
    bodyGroup.add(g);
    return g;
  }
  const armL = makeArm(-1);
  const armR = makeArm(1);

  scene.add(dinoRoot);

  // -- obstacle meshes ---------------------------------------------------------
  function buildCactusMesh(o) {
    const g = new THREE.Group();
    const mat = o.id % 2 === 0 ? cactusMatA : cactusMatB;
    const { w, h, d } = o;
    g.add(box(w, h, d * 0.85, mat, 0, h / 2, 0));
    const armH = h * 0.42;
    const armY = h * 0.52;
    for (const side of [-1, 1]) {
      if (h < 1.2 && side === -1) continue; // small cacti get one arm
      g.add(box(0.16, armH, 0.16, mat, side * (w / 2 + 0.13), armY, 0));
      g.add(box(0.2, 0.14, 0.14, mat, side * (w / 2 + 0.03), armY - armH / 2 + 0.05, 0));
    }
    g.rotation.y = (Math.random() - 0.5) * 0.5;
    g.position.z = o.z;
    return g;
  }

  function buildBirdMesh(o) {
    const g = new THREE.Group();
    g.add(box(0.5, 0.42, 0.85, birdBodyMat, 0, 0, 0));
    g.add(box(0.3, 0.3, 0.42, birdBodyMat, 0, 0.18, -0.5)); // head
    g.add(box(0.16, 0.14, 0.4, birdBeakMat, 0, 0.1, -0.85)); // beak
    const crest = box(0.1, 0.22, 0.3, birdBeakMat, 0, 0.36, -0.35);
    crest.rotation.x = 0.5;
    g.add(crest);
    g.add(box(0.16, 0.14, 0.4, birdWingMat, 0, 0.05, 0.55)); // tail
    const wingL = new THREE.Group();
    wingL.position.set(-0.25, 0.1, 0);
    wingL.add(box(1.15, 0.07, 0.55, birdWingMat, -0.575, 0, 0));
    const wingR = new THREE.Group();
    wingR.position.set(0.25, 0.1, 0);
    wingR.add(box(1.15, 0.07, 0.55, birdWingMat, 0.575, 0, 0));
    g.add(wingL, wingR);
    g.userData.wings = [wingL, wingR];
    g.position.z = o.z;
    return g;
  }

  const obstacleMeshes = new Map(); // obstacle id → { group, obstacle }

  function addObstacleMesh(o) {
    const group = o.kind === "cactus" ? buildCactusMesh(o) : buildBirdMesh(o);
    scene.add(group);
    obstacleMeshes.set(o.id, { group, obstacle: o });
  }

  function removeObstacleMesh(id) {
    const entry = obstacleMeshes.get(id);
    if (!entry) return;
    scene.remove(entry.group);
    obstacleMeshes.delete(id);
  }

  function clearObstacleMeshes() {
    for (const id of obstacleMeshes.keys()) removeObstacleMesh(id);
  }

  // -- sound (WebAudio, no assets) ----------------------------------------------
  let audioCtx = null;
  let muted = store.get("dino3d.muted", "0") === "1";

  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
  }

  function tone(f0, f1, dur, delay = 0, type = "square", vol = 0.05) {
    if (muted || !audioCtx) return;
    const t0 = audioCtx.currentTime + delay;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(1, f0), t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t0 + dur);
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  const sfx = {
    jump: () => tone(320, 640, 0.11, 0, "square", 0.035),
    point: () => {
      tone(784, 784, 0.07, 0, "triangle", 0.06);
      tone(1175, 1175, 0.09, 0.09, "triangle", 0.06);
    },
    death: () => tone(260, 65, 0.42, 0, "sawtooth", 0.05),
    start: () => tone(523, 880, 0.14, 0, "triangle", 0.05),
  };

  let toastTimer = 0;
  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 1100);
  }

  function toggleMute() {
    muted = !muted;
    store.set("dino3d.muted", muted ? "1" : "0");
    toast(muted ? "SOUND OFF" : "SOUND ON");
  }

  // -- game state ---------------------------------------------------------------
  let state = createGame();
  let hiScore = parseInt(store.get("dino3d.hi", "0"), 10) || 0;
  let deadAt = 0;
  let lastNf = -1;
  let lastScoreText = "";

  // Visual-only animation state.
  let duckT = 0; // 0..1 duck blend
  let airT = 0; // 0..1 airborne blend
  let squash = 0; // landing squash, decays
  let deathT = 0; // death topple progress

  const pad = (n) => String(Math.max(0, Math.floor(n))).padStart(5, "0");

  function updateHud() {
    const scoreText = pad(state.score);
    if (scoreText !== lastScoreText) {
      scoreEl.textContent = scoreText;
      lastScoreText = scoreText;
    }
    hiEl.textContent = `HI ${pad(hiScore)}`;
  }

  function noteScore() {
    const s = Math.floor(state.score);
    if (s > hiScore) {
      hiScore = s;
      store.set("dino3d.hi", String(hiScore));
    }
  }

  function flashHud() {
    hudEl.classList.remove("flash");
    void hudEl.offsetWidth; // restart the CSS animation
    hudEl.classList.add("flash");
  }

  function showGameOver(finalScore) {
    noteScore();
    const isNewBest = finalScore >= hiScore && finalScore > 0;
    finalLine.textContent = `SCORE ${pad(finalScore)} · BEST ${pad(hiScore)}${isNewBest ? " · NEW BEST!" : ""}`;
    overOverlay.classList.remove("hidden");
  }

  function handleEvents(events) {
    for (const ev of events) {
      switch (ev.type) {
        case "spawn":
          addObstacleMesh(ev.obstacle);
          break;
        case "despawn":
          removeObstacleMesh(ev.id);
          break;
        case "start":
          startOverlay.classList.add("hidden");
          overOverlay.classList.add("hidden");
          deathT = 0;
          squash = 0;
          dinoRoot.rotation.set(0, 0, 0);
          dinoRoot.position.y = 0;
          sfx.start();
          break;
        case "reset":
          clearObstacleMeshes();
          break;
        case "jump":
          sfx.jump();
          break;
        case "land":
          squash = 1;
          break;
        case "point":
          flashHud();
          noteScore();
          sfx.point();
          break;
        case "death":
          deadAt = performance.now();
          deathT = 0;
          sfx.death();
          setTimeout(() => showGameOver(ev.score), 380);
          break;
      }
    }
  }

  // -- input --------------------------------------------------------------------
  const JUMP_KEYS = new Set(["Space", "ArrowUp", "KeyW"]);
  const DUCK_KEYS = new Set(["ArrowDown", "KeyS"]);

  function tryRestart() {
    if (state.status !== "dead") return;
    if (performance.now() - deadAt < 500) return; // don't insta-restart on a held key
    resetRun(state);
  }

  window.addEventListener("keydown", (e) => {
    if (JUMP_KEYS.has(e.code)) {
      e.preventDefault();
      if (e.repeat) return;
      ensureAudio();
      if (state.status === "dead") tryRestart();
      else pressJump(state);
    } else if (DUCK_KEYS.has(e.code)) {
      e.preventDefault();
      setDuck(state, true);
    } else if (e.code === "KeyM" && !e.repeat) {
      toggleMute();
    }
  });

  window.addEventListener("keyup", (e) => {
    if (JUMP_KEYS.has(e.code)) releaseJump(state);
    else if (DUCK_KEYS.has(e.code)) setDuck(state, false);
  });

  window.addEventListener("blur", () => {
    setDuck(state, false);
    releaseJump(state);
  });

  // Pointer: mouse clicks jump; touch taps jump, swipes down duck.
  let touchY = null;
  let touchDucked = false;

  canvas.addEventListener("pointerdown", (e) => {
    ensureAudio();
    if (state.status === "dead") {
      tryRestart();
      return;
    }
    if (e.pointerType === "mouse") {
      pressJump(state);
      touchY = null;
      return;
    }
    touchY = e.clientY;
    touchDucked = false;
  });

  canvas.addEventListener("pointermove", (e) => {
    if (touchY === null || touchDucked) return;
    if (e.clientY - touchY > 36) {
      touchDucked = true;
      setDuck(state, true);
    }
  });

  function endPointer(e) {
    if (touchY !== null && !touchDucked && e.type === "pointerup") {
      if (Math.abs(e.clientY - touchY) < 36) pressJump(state);
    }
    if (touchDucked) setDuck(state, false);
    touchY = null;
    touchDucked = false;
  }
  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", endPointer);
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());

  restartBtn.addEventListener("click", () => {
    ensureAudio();
    tryRestart();
  });

  window.addEventListener("resize", () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  });

  // -- palette / day-night --------------------------------------------------------
  const smoothstep = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  const hudDay = new THREE.Color(0x4c4c56);
  const hudNight = new THREE.Color(0xc9d2ea);
  const hudColor = new THREE.Color();

  function applyPalette(nf) {
    if (Math.abs(nf - lastNf) < 0.004) return;
    lastNf = nf;

    mix(skyColor, "sky", nf);
    mix(scene.fog.color, "sky", nf);
    mix(groundMat.color, "ground", nf);
    mix(trackMat.color, "track", nf);
    mix(mountainMat.color, "mountain", nf);
    mix(dashMat.color, "dash", nf);
    mix(pebbleMat.color, "pebble", nf);
    mix(cloudMat.color, "cloud", nf);
    mix(hemi.color, "hemiSky", nf);
    mix(hemi.groundColor, "hemiGround", nf);
    mix(dir.color, "sun", nf);

    hemi.intensity = 1.5 - nf * 0.95;
    dir.intensity = 2.4 - nf * 1.95;

    starMat.opacity = nf;
    sun.position.y = 30 - nf * 48;
    sunMat.opacity = Math.max(0, 1 - nf * 1.6);
    moon.position.y = -14 + nf * 46;
    moonMat.opacity = Math.max(0, nf * 1.5 - 0.3);

    hudColor.copy(hudDay).lerp(hudNight, nf);
    hudEl.style.color = `#${hudColor.getHexString()}`;
  }

  function nightFactor() {
    const t = (state.time % CONFIG.dayNightCycle) / CONFIG.dayNightCycle;
    const wave = 0.5 - 0.5 * Math.cos(t * Math.PI * 2);
    return smoothstep(0.55, 0.95, wave);
  }

  // -- dino posing ------------------------------------------------------------------
  function updateDino(dt, now) {
    const d = state.dino;
    duckT += ((d.ducking ? 1 : 0) - duckT) * Math.min(1, dt * 14);
    airT += ((d.grounded ? 0 : 1) - airT) * Math.min(1, dt * 10);
    squash = Math.max(0, squash - dt * 5);

    if (state.status === "dead") {
      deathT = Math.min(1, deathT + dt * 2.6);
      dinoRoot.rotation.x = deathT * 1.25; // topple backwards
      dinoRoot.position.y = Math.sin(deathT * Math.PI) * 0.45;
      legL.rotation.x = 0.5;
      legR.rotation.x = -0.3;
      return;
    }

    dinoRoot.rotation.x = 0;
    dinoRoot.position.y = 0;

    const grounded = d.grounded;
    const swing = grounded ? Math.sin(d.phase) * 0.95 * (1 - 0.45 * duckT) : 0;
    if (!grounded) {
      legL.rotation.x = -0.6;
      legR.rotation.x = -0.35;
    } else {
      legL.rotation.x = swing;
      legR.rotation.x = -swing;
    }

    const bob = grounded ? Math.abs(Math.cos(d.phase)) * 0.07 * (1 - duckT) : 0;
    const idleBob = state.status === "idle" ? Math.sin(now * 0.002) * 0.03 : 0;
    bodyGroup.position.y = bob + idleBob - duckT * 0.5;
    bodyGroup.rotation.x = -0.5 * duckT - 0.08 * airT;
    headGroup.rotation.x = -0.45 * duckT;
    headGroup.position.z = HEAD_Z - 0.3 * duckT;
    tailTip.rotation.y = Math.sin(d.phase * 0.5) * 0.12;

    const armSwing = grounded ? 0.45 + swing * 0.3 : -0.5;
    armL.rotation.x = armSwing * (1 - duckT * 0.5);
    armR.rotation.x = armSwing * (1 - duckT * 0.5);

    dinoRoot.scale.set(1 + squash * 0.18, 1 - squash * 0.22, 1 + squash * 0.18);
  }

  // -- main loop ---------------------------------------------------------------------
  const clock = new THREE.Clock();

  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.05);
    const now = performance.now();

    stepGame(state, dt);
    const events = state.events;
    state.events = [];
    handleEvents(events);

    applyPalette(nightFactor());
    updateHud();
    updateDino(dt, now);

    // Obstacles follow the simulation; birds flap and bob.
    const t = state.time;
    for (const { group, obstacle: o } of obstacleMeshes.values()) {
      group.position.z = o.z;
      if (o.kind === "bird") {
        const centerY = (o.hitBottom + o.hitTop) / 2;
        group.position.y = centerY + Math.sin(t * 2.5 + o.flap) * 0.12;
        const flap = Math.sin(t * 16 + o.flap) * 0.75;
        group.userData.wings[0].rotation.z = flap;
        group.userData.wings[1].rotation.z = -flap;
      }
    }

    // Scenery scrolls with the world.
    const dy = state.status === "running" ? state.speed * dt : 0;
    for (const m of dashes) {
      m.position.z += dy;
      if (m.position.z > 12) m.position.z -= DASH_SPAN;
    }
    for (const m of pebbles) {
      m.position.z += dy;
      if (m.position.z > 14) {
        m.position.z -= 174;
        m.position.x = (Math.random() < 0.5 ? -1 : 1) * (4.5 + Math.random() * 25);
      }
    }
    for (const g of clouds) {
      g.position.z += dy * 0.06;
      if (g.position.z > 25) {
        g.position.z -= 180;
        g.position.x = -50 + Math.random() * 100;
      }
    }

    // Camera drifts up slightly when the dino jumps.
    const camY = CAM_HOME.y + state.dino.y * 0.22;
    camera.position.y += (camY - camera.position.y) * Math.min(1, dt * 5);
    camTarget.y = 1.6 + state.dino.y * 0.3;
    camera.lookAt(camTarget);

    renderer.render(scene, camera);
  });

  updateHud();
}