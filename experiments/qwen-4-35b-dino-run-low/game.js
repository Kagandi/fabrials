// Dino Run — Low Poly
// A pocket-sized 3D take on the chrome dino game. Zero assets: every mesh,
// texture and sound is generated at runtime. three.js comes from the vendored
// copy via the import map in index.html, so this runs fully offline.

import * as THREE from "three";

// ---------------------------------------------------------------- tuning ---

const CFG = {
  dinoX: -3.5,          // where the dino stands (obstacles come from +x)
  gravity: 26,
  jumpVel: 9.2,
  fastFallMul: 2.3,     // extra gravity while ducking mid-air
  floatGrav: 0.8,       // lighter gravity near the jump apex (floaty feel)

  speedStart: 12.5,
  speedMax: 30,
  speedAccel: 0.14,     // per second
  speedPerMilestone: 0.35,

  scorePerUnit: 1.1,    // score gained per world unit travelled
  milestone: 100,

  coyoteTime: 0.09,
  jumpBuffer: 0.13,
  duckPulse: 0.65,      // seconds a swipe-down duck lasts on touch

  fogNear: 34,
  fogFar: 95,
};

// Warm desert by day, dusty indigo by night.
const PAL = {
  day: {
    sky: "#f2d9a6", fog: "#eed49f", ground: "#e3bd77", track: "#d3a75e",
    hillA: "#c98d54", hillB: "#b57947", hemiSky: "#fff2d8", hemiGround: "#caa05e",
    sun: "#ffd27a", ink: "#4a3b28",
  },
  night: {
    sky: "#1b2036", fog: "#232a44", ground: "#57517a", track: "#4a4468",
    hillA: "#3a3560", hillB: "#312c52", hemiSky: "#8f9cd6", hemiGround: "#3a3558",
    sun: "#e9edf6", ink: "#cdd5ea",
  },
};

const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v === null ? fallback : v; }
    catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, String(value)); } catch { /* private mode */ }
  },
};

// ------------------------------------------------------------------- dom ---

const canvas = document.getElementById("scene");
const hudEl = document.getElementById("hud");
const hiEl = document.getElementById("hi");
const scoreEl = document.getElementById("score");
const startOverlay = document.getElementById("start-overlay");
const overOverlay = document.getElementById("over-overlay");
const pauseOverlay = document.getElementById("pause-overlay");
const restartBtn = document.getElementById("restart-btn");
const finalLine = document.getElementById("final-line");

// ----------------------------------------------------------------- audio ---
// Tiny synth: everything is oscillator blips, no audio files needed.

const AudioSys = {
  ctx: null,
  muted: store.get("dinolow.muted", "0") === "1",

  ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
    return this.ctx;
  },

  blip(freqA, freqB, dur, type = "square", vol = 0.1, when = 0) {
    if (this.muted) return;
    const ctx = this.ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqA, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, freqB), t0 + dur);
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  },

  jump() { this.blip(300, 620, 0.12, "square", 0.07); },
  point() { this.blip(880, 880, 0.06, "square", 0.06); this.blip(1318, 1318, 0.09, "square", 0.06, 0.07); },
  die() { this.blip(420, 60, 0.45, "sawtooth", 0.09); },
  start() { this.blip(520, 900, 0.1, "triangle", 0.08); },
};

// -------------------------------------------------------------- renderer ---

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
} catch (err) {
  const blink = document.querySelector("#start-overlay .blink");
  if (blink) blink.textContent = "THIS DEVICE OR BROWSER HAS NO WEBGL";
  throw err;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap; // PCFSoftShadowMap was removed in r186

const scene = new THREE.Scene();
scene.background = new THREE.Color(PAL.day.sky);
scene.fog = new THREE.Fog(new THREE.Color(PAL.day.fog), CFG.fogNear, CFG.fogFar);

const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 200);
const CAM_POS = new THREE.Vector3(-0.4, 3.1, 11.2);
const CAM_TARGET = new THREE.Vector3(-0.4, 1.35, 0);
camera.position.copy(CAM_POS);
camera.lookAt(CAM_TARGET);

const hemi = new THREE.HemisphereLight(new THREE.Color(PAL.day.hemiSky), new THREE.Color(PAL.day.hemiGround), 1.05);
scene.add(hemi);

const sunLight = new THREE.DirectionalLight("#fff2d0", 1.7);
sunLight.position.set(-6, 9, 7);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(1024, 1024);
sunLight.shadow.camera.left = -12;
sunLight.shadow.camera.right = 12;
sunLight.shadow.camera.top = 10;
sunLight.shadow.camera.bottom = -4;
sunLight.shadow.camera.near = 1;
sunLight.shadow.camera.far = 40;
sunLight.shadow.bias = -0.0006;
sunLight.shadow.camera.updateProjectionMatrix();
scene.add(sunLight);
scene.add(sunLight.target);

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // pull the camera back a touch on narrow (portrait) screens
  const stretch = THREE.MathUtils.clamp(1.9 - camera.aspect, 0, 1);
  camera.position.z = CAM_POS.z + stretch * 4.5;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);
resize();

// --------------------------------------------------------------- texture ---
// Procedural canvas textures (still zero assets — they're drawn in code).

function makeCanvas(w, h, draw) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

const sandTex = makeCanvas(256, 256, (g, w, h) => {
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 900; i++) {
    const shade = 225 + Math.floor(Math.random() * 30);
    g.fillStyle = `rgb(${shade},${shade},${shade})`;
    g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
  }
  // a few darker pebble specks
  for (let i = 0; i < 60; i++) {
    g.fillStyle = "rgba(120,95,60,0.5)";
    g.fillRect(Math.random() * w, Math.random() * h, 3, 2);
  }
});

const trackTex = makeCanvas(256, 64, (g, w, h) => {
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, w, h);
  g.fillStyle = "rgba(90,70,40,0.35)";
  // dashes so ground speed reads clearly
  for (let i = 0; i < 5; i++) {
    g.fillRect(10 + i * 51, h / 2 - 2, 26, 4);
  }
  for (let i = 0; i < 120; i++) {
    g.fillStyle = `rgba(90,70,40,${0.08 + Math.random() * 0.15})`;
    g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
  }
});

// ----------------------------------------------------------------- world ---

const groundMat = new THREE.MeshLambertMaterial({ map: sandTex, color: PAL.day.ground });
sandTex.repeat.set(50, 7); // tile ≈ 10 world units
const ground = new THREE.Mesh(new THREE.PlaneGeometry(500, 70), groundMat);
ground.rotation.x = -Math.PI / 2;
ground.position.z = -18;
ground.receiveShadow = true;
scene.add(ground);

const trackMat = new THREE.MeshLambertMaterial({ map: trackTex, color: PAL.day.track });
trackTex.repeat.set(100, 1); // tile = 5 world units
const track = new THREE.Mesh(new THREE.PlaneGeometry(500, 3.6), trackMat);
track.rotation.x = -Math.PI / 2;
track.position.set(0, 0.02, 0);
track.receiveShadow = true;
scene.add(track);

// --- sun / moon discs + stars --------------------------------------------

const orbGeo = new THREE.CircleGeometry(2.4, 24);
const sunMat = new THREE.MeshBasicMaterial({ color: PAL.day.sun, fog: false, transparent: true, opacity: 1 });
const sunDisc = new THREE.Mesh(orbGeo, sunMat);
sunDisc.position.set(-13, 11.5, -60);
scene.add(sunDisc);

const moonMat = new THREE.MeshBasicMaterial({ color: PAL.night.sun, fog: false, transparent: true, opacity: 0 });
const moonDisc = new THREE.Mesh(orbGeo, moonMat);
moonDisc.position.set(11, 12.5, -60);
scene.add(moonDisc);

const starGeo = new THREE.BufferGeometry();
{
  const pts = [];
  for (let i = 0; i < 140; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 30 + Math.random() * 45;
    pts.push(Math.cos(a) * r, 9 + Math.random() * 34, -30 - Math.random() * 30);
  }
  starGeo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
}
const starMat = new THREE.PointsMaterial({ color: "#dfe6ff", size: 0.55, fog: false, transparent: true, opacity: 0 });
scene.add(new THREE.Points(starGeo, starMat));

// --- hills (two parallax rows of low-poly mesas) ---------------------------

const hillMats = [
  new THREE.MeshLambertMaterial({ color: PAL.day.hillA }),
  new THREE.MeshLambertMaterial({ color: PAL.day.hillB }),
];
const hills = [];
{
  const geo = new THREE.CylinderGeometry(0.28, 1, 1, 5, 1); // tapered pentagonal mesa
  for (let i = 0; i < 12; i++) {
    const row = i % 2;                       // 0 = far, 1 = near
    const m = new THREE.Mesh(geo, hillMats[row]);
    const s = row === 0 ? 9 + Math.random() * 7 : 5 + Math.random() * 4;
    m.scale.set(s * (0.8 + Math.random() * 0.8), s * (0.55 + Math.random() * 0.5), s);
    m.position.x = -66 + i * 12 + Math.random() * 6;
    m.position.z = row === 0 ? -46 - Math.random() * 8 : -26 - Math.random() * 6;
    m.position.y = m.scale.y * 0.5 - 0.4;
    m.rotation.y = Math.random() * Math.PI;
    scene.add(m);
    hills.push({ mesh: m, row, speed: row === 0 ? 0.1 : 0.22 });
  }
}

// --- clouds ----------------------------------------------------------------

const cloudMat = new THREE.MeshLambertMaterial({ color: "#ffffff", transparent: true, opacity: 0.92 });
const clouds = [];
{
  const geo = new THREE.BoxGeometry(1, 1, 1);
  for (let i = 0; i < 6; i++) {
    const g = new THREE.Group();
    const puffs = 3 + Math.floor(Math.random() * 2);
    for (let p = 0; p < puffs; p++) {
      const m = new THREE.Mesh(geo, cloudMat);
      m.scale.set(1.6 + Math.random() * 1.6, 0.55 + Math.random() * 0.4, 0.9);
      m.position.set(p * 1.15 - puffs * 0.55, Math.random() * 0.3, Math.random() * 0.4);
      g.add(m);
    }
    g.position.set(-30 + i * 11 + Math.random() * 5, 7.5 + Math.random() * 3.5, -20 - Math.random() * 8);
    scene.add(g);
    clouds.push({ mesh: g, speed: 0.05 + Math.random() * 0.04 });
  }
}

// --- pebbles & scrub scrolling past on the ground --------------------------

const pebbleMat = new THREE.MeshLambertMaterial({ color: "#b98f52" });
const scrubMat = new THREE.MeshLambertMaterial({ color: "#9d8a4a" });
const pebbles = [];
{
  const pebbleGeo = new THREE.DodecahedronGeometry(0.14, 0);
  const scrubGeo = new THREE.ConeGeometry(0.22, 0.3, 5);
  for (let i = 0; i < 26; i++) {
    const isScrub = i % 4 === 0;
    const m = new THREE.Mesh(isScrub ? scrubGeo : pebbleGeo, isScrub ? scrubMat : pebbleMat);
    resetScenery(m, true);
    scene.add(m);
    pebbles.push(m);
  }
}
function resetScenery(mesh, spread = false) {
  // spread: initial distribution across the whole strip; otherwise re-enter from the right
  mesh.position.x = spread ? -16 + Math.random() * 46 : 10 + Math.random() * 22;
  const z = (Math.random() < 0.5 ? -1 : 1) * (1.9 + Math.random() * 7);
  mesh.position.z = z;
  const s = 0.6 + Math.random() * 1.4;
  mesh.scale.setScalar(s);
  mesh.rotation.y = Math.random() * Math.PI;
  mesh.position.y = mesh.geometry.type === "ConeGeometry" ? 0.14 * s : 0.08 * s;
}

// ------------------------------------------------------------------ dino ---

const dinoMat = new THREE.MeshLambertMaterial({ color: "#4b4b55" });
const dinoEyeMat = new THREE.MeshLambertMaterial({ color: "#f4f4f4" });
const boxGeo = new THREE.BoxGeometry(1, 1, 1);

function box(mat, w, h, d, x, y, z, parent) {
  const m = new THREE.Mesh(boxGeo, mat);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  m.castShadow = true;
  parent.add(m);
  return m;
}

const dino = new THREE.Group();
dino.position.x = CFG.dinoX;
scene.add(dino);

const dinoTilt = new THREE.Group();      // pivots at the hips for jump/duck poses
dinoTilt.position.y = 0.78;
dino.add(dinoTilt);

// torso + tail
box(dinoMat, 0.95, 0.6, 0.5, 0.02, 0.3, 0, dinoTilt);
box(dinoMat, 0.5, 0.3, 0.3, -0.55, 0.34, 0, dinoTilt);
box(dinoMat, 0.36, 0.22, 0.2, -0.92, 0.55, 0, dinoTilt);
// head
const head = new THREE.Group();
head.position.set(0.48, 0.62, 0);
dinoTilt.add(head);
box(dinoMat, 0.5, 0.38, 0.42, 0.22, 0.16, 0, head);       // skull
box(dinoMat, 0.36, 0.2, 0.34, 0.6, 0.02, 0, head);        // snout
box(dinoMat, 0.16, 0.14, 0.3, 0.06, 0.4, 0, head);        // brow
box(dinoEyeMat, 0.09, 0.09, 0.06, 0.22, 0.22, 0.2, head); // eye (camera side)
// arms
box(dinoMat, 0.13, 0.26, 0.11, 0.3, 0.22, 0.2, dinoTilt).rotation.z = 0.5;
box(dinoMat, 0.13, 0.26, 0.11, 0.3, 0.22, -0.2, dinoTilt).rotation.z = 0.5;

// legs — groups pivot at the hip so they can swing
function makeLeg(zSide) {
  const leg = new THREE.Group();
  leg.position.set(0.02, 0.78, zSide);
  box(dinoMat, 0.26, 0.44, 0.22, 0, -0.2, 0, leg);   // thigh
  box(dinoMat, 0.17, 0.36, 0.16, 0.03, -0.55, 0, leg); // shin
  box(dinoMat, 0.34, 0.11, 0.2, 0.13, -0.72, 0, leg);  // foot
  dino.add(leg);
  return leg;
}
const legL = makeLeg(0.16);
const legR = makeLeg(-0.16);

// ---------------------------------------------------------------- dust -----
// Small pooled boxes kicked up when running and landing.

const dustMat = new THREE.MeshBasicMaterial({ color: "#d9b878", transparent: true, opacity: 0.5 });
const dust = [];
for (let i = 0; i < 24; i++) {
  const m = new THREE.Mesh(boxGeo, dustMat);
  m.visible = false;
  scene.add(m);
  dust.push({ mesh: m, life: 0, vx: 0, vy: 0 });
}
function puffDust(x, y, n, spread = 1) {
  let spawned = 0;
  for (const p of dust) {
    if (spawned >= n) break;
    if (p.life > 0) continue;
    p.life = 0.45 + Math.random() * 0.2;
    p.mesh.visible = true;
    p.mesh.position.set(x + (Math.random() - 0.5) * 0.3, y + Math.random() * 0.15, (Math.random() - 0.5) * 0.4);
    p.vx = -(1 + Math.random() * 2) * spread;
    p.vy = 0.8 + Math.random() * 1.4;
    p.mesh.scale.setScalar(0.5 + Math.random() * 0.7);
    spawned++;
  }
}
function updateDust(dt, worldSpeed) {
  for (const p of dust) {
    if (p.life <= 0) continue;
    p.life -= dt;
    if (p.life <= 0) { p.mesh.visible = false; continue; }
    p.mesh.position.x += (p.vx - worldSpeed * 0.4) * dt;
    p.mesh.position.y += p.vy * dt;
    p.vy -= 3 * dt;
    const s = Math.max(0.05, p.life * 1.2);
    p.mesh.scale.setScalar(s);
  }
}

// ------------------------------------------------------------- obstacles ---

const cactusMat = new THREE.MeshLambertMaterial({ color: "#3f9b52" });
const birdMat = new THREE.MeshLambertMaterial({ color: "#e0763a" });
const birdWingMat = new THREE.MeshLambertMaterial({ color: "#c25f2b" });
const birdEyeMat = new THREE.MeshLambertMaterial({ color: "#f4f4f4" });

function makeCactus(size) {
  // size: 'small' | 'medium' | 'tall'
  const g = new THREE.Group();
  const dims = { small: [0.3, 0.8], medium: [0.36, 1.1], tall: [0.42, 1.5] }[size];
  const [w, h] = dims;
  box(cactusMat, w, h, w, 0, h / 2, 0, g);
  if (size !== "small") {
    box(cactusMat, 0.14, h * 0.34, 0.14, -w * 0.5 - 0.06, h * 0.52, 0, g);
    box(cactusMat, 0.12, h * 0.2, 0.12, -w * 0.5 - 0.1, h * 0.68, 0, g);
    box(cactusMat, 0.14, h * 0.3, 0.14, w * 0.5 + 0.06, h * 0.42, 0, g);
    box(cactusMat, 0.12, h * 0.18, 0.12, w * 0.5 + 0.1, h * 0.56, 0, g);
  }
  return g;
}

function makeBird() {
  const g = new THREE.Group();
  box(birdMat, 0.62, 0.3, 0.3, 0, 0, 0, g);            // body
  box(birdMat, 0.3, 0.2, 0.2, 0.42, 0.06, 0, g);       // head
  box(birdMat, 0.22, 0.08, 0.12, 0.62, 0.02, 0, g);    // beak
  box(birdEyeMat, 0.06, 0.06, 0.05, 0.44, 0.12, 0.11, g);
  box(birdMat, 0.24, 0.1, 0.16, -0.4, 0.02, 0, g);     // tail
  const wingGeo = new THREE.BoxGeometry(0.24, 0.5, 0.08);
  const wingL = new THREE.Mesh(wingGeo, birdWingMat);
  wingL.position.set(0, 0.22, 0.2);
  const wingR = new THREE.Mesh(wingGeo, birdWingMat);
  wingR.position.set(0, 0.22, -0.2);
  g.add(wingL, wingR);
  g.userData.wings = [wingL, wingR];
  return g;
}

// Cactus hitboxes shrink a little vs. their visuals — forgiving collisions.
const CACTUS_SPECS = {
  small: { halfW: 0.24, halfH: 0.4 },
  medium: { halfW: 0.28, halfH: 0.55 },
  tall: { halfW: 0.32, halfH: 0.75 },
};
const BIRD_SPEC = { halfW: 0.5, halfH: 0.26 };
const BIRD_ROWS = [0.8, 1.45, 2.3]; // low = jump, mid = duck, high = free pass

const obstacles = [];   // active: {group, boxes, speedMul, bobPhase, kind}
const cactusPool = { small: [], medium: [], tall: [] };
const birdPool = [];

function acquireCactus(size) {
  const g = cactusPool[size].pop() || (() => {
    const m = makeCactus(size);
    scene.add(m);
    return m;
  })();
  g.visible = true;
  return g;
}
function acquireBird() {
  const g = birdPool.pop() || (() => {
    const m = makeBird();
    scene.add(m);
    return m;
  })();
  g.visible = true;
  return g;
}
function releaseObstacle(o) {
  o.group.visible = false;
  if (o.kind === "cactus") cactusPool[o.size].push(o.group);
  else birdPool.push(o.group);
}

function spawnCactusCluster(x) {
  const count = Math.random() < 0.55 ? 1 : Math.random() < 0.8 ? 2 : 3;
  const sizeRoll = Math.random();
  const size = sizeRoll < 0.4 ? "small" : sizeRoll < 0.75 ? "medium" : "tall";
  const spec = CACTUS_SPECS[size];
  const boxes = [];
  const gap = spec.halfW * 2 + 0.32;
  for (let i = 0; i < count; i++) {
    const g = acquireCactus(size);
    const ox = x + i * gap;
    g.position.set(ox, 0, 0);
    g.rotation.y = (Math.random() - 0.5) * 0.6;
    obstacles.push({ kind: "cactus", size, group: g, speedMul: 1, boxes: [{ dx: ox, halfW: spec.halfW, baseY: 0, halfH: spec.halfH }] });
  }
}

function spawnBird(x) {
  const g = acquireBird();
  const row = BIRD_ROWS[Math.floor(Math.random() * BIRD_ROWS.length)];
  g.position.set(x, row, 0);
  g.rotation.y = Math.PI; // face the dino (flies "into" the scene leftwards)
  obstacles.push({
    kind: "bird", size: null, group: g,
    speedMul: 0.92 + Math.random() * 0.2,
    bobPhase: Math.random() * Math.PI * 2, baseY: row,
    boxes: [{ dx: x, halfW: BIRD_SPEC.halfW, baseY: row, halfH: BIRD_SPEC.halfH, bob: 0.12 }],
  });
}

// ---------------------------------------------------------------- input ---

const input = {
  duckHeld: false,
  jumpBufferedAt: -Infinity,
  touchStartY: 0,
  touchDuckFired: false,
  swallowUp: false, // skip the pointerup that follows a tap-to-resume
  activePointerId: null,
};
let duckKeyDown = false; // is ArrowDown/S physically held? survives pause cycles

let state = "idle"; // idle | running | dead | paused
let deadAt = 0;

function requestJump() {
  input.jumpBufferedAt = performance.now();
}

function pressJump() {
  AudioSys.ensure();
  if (state === "idle") { startRun(); return; }
  if (state === "dead") {
    if (performance.now() - deadAt > 450) restartRun();
    return;
  }
  if (state === "paused") { setPaused(false); return; }
  requestJump();
}

function setDuck(on) {
  input.duckHeld = on;
}

window.addEventListener("keydown", (e) => {
  if (e.repeat) return;
  switch (e.code) {
    case "Space":
    case "ArrowUp":
    case "KeyW":
      e.preventDefault();
      pressJump();
      break;
    case "ArrowDown":
    case "KeyS":
      e.preventDefault();
      duckKeyDown = true;
      if (state === "running") setDuck(true);
      break;
    case "KeyP":
      if (state === "running" || state === "paused") setPaused(state === "running");
      break;
    case "KeyM":
      toggleMute();
      break;
    case "KeyR":
      if (state === "dead" || state === "paused") restartRun();
      break;
  }
});
window.addEventListener("keyup", (e) => {
  if (e.code === "ArrowDown" || e.code === "KeyS") { duckKeyDown = false; setDuck(false); }
});

canvas.addEventListener("pointerdown", (e) => {
  AudioSys.ensure();
  input.activePointerId = e.pointerId;
  if (state === "paused") { setPaused(false); input.swallowUp = true; return; }
  input.touchStartY = e.clientY;
  input.touchDuckFired = false;
});
canvas.addEventListener("pointermove", (e) => {
  if (state !== "running" || input.touchDuckFired || e.pointerId !== input.activePointerId) return;
  if (e.clientY - input.touchStartY > 42) {
    input.touchDuckFired = true;
    duckPulseUntil = clock + CFG.duckPulse;
  }
});
canvas.addEventListener("pointerup", (e) => {
  if (e.pointerId !== input.activePointerId) return;
  input.activePointerId = null;
  if (input.swallowUp) { input.swallowUp = false; return; }
  if (input.touchDuckFired) return;
  pressJump();
});
canvas.addEventListener("pointercancel", (e) => {
  if (e.pointerId !== input.activePointerId) return;
  input.activePointerId = null;
  input.swallowUp = false;
  input.touchDuckFired = false;
});

restartBtn.addEventListener("click", () => restartRun());

function toggleMute() {
  AudioSys.muted = !AudioSys.muted;
  store.set("dinolow.muted", AudioSys.muted ? "1" : "0");
  if (!AudioSys.muted) AudioSys.blip(660, 660, 0.07, "square", 0.06);
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden && state === "running") setPaused(true);
});
window.addEventListener("blur", () => {
  duckKeyDown = false; // no keyup will arrive while unfocused; don't duck on refocus
  setDuck(false); // a keyup missed while unfocused must not leave the dino ducked
  if (state === "running") setPaused(true);
});

// ----------------------------------------------------------- game state ---

let clock = 0;              // seconds since load
let duckPulseUntil = -1;    // touch duck hold-until time
let speed = CFG.speedStart;
let score = 0;
let hiScore = parseInt(store.get("dinolow.hi", "0"), 10) || 0;
let nextMilestone = CFG.milestone;
let nextSpawnX = 26;        // world-x where the next obstacle appears

const SPAWN_AHEAD = 34;     // spawn just beyond the right edge of the view

// dino physics
let dinoY = 0;
let dinoVY = 0;
let grounded = true;
let lastGroundedAt = 0;
let runPhase = 0;
let tilt = 0;               // smoothed body tilt
let shake = 0;

function setHUD() {
  scoreEl.textContent = String(Math.floor(score)).padStart(5, "0");
  hiEl.textContent = "HI " + String(hiScore).padStart(5, "0");
}
setHUD();

function flashHUD() {
  hudEl.classList.remove("flash");
  void hudEl.offsetWidth; // restart the css animation
  hudEl.classList.add("flash");
}

function clearObstacles() {
  for (const o of obstacles) releaseObstacle(o);
  obstacles.length = 0;
}

function resetDino() {
  dinoY = 0; dinoVY = 0; grounded = true; tilt = 0;
  dino.position.y = 0;
  dino.rotation.z = 0;
  dinoTilt.rotation.z = 0;
  legL.rotation.z = 0; legR.rotation.z = 0;
}

function startRun() {
  state = "running";
  startOverlay.classList.add("hidden");
  overOverlay.classList.add("hidden");
  AudioSys.start();
  requestJump(); // the starting press also hops, like the original
}

function restartRun() {
  clearObstacles();
  resetDino();
  setDuck(duckKeyDown); // keep ducking if the key is still physically held
  input.touchDuckFired = false;
  input.swallowUp = false;
  input.activePointerId = null;
  duckPulseUntil = -1;
  speed = CFG.speedStart;
  score = 0;
  nextMilestone = CFG.milestone;
  nextSpawnX = 26;
  setHUD();
  overOverlay.classList.add("hidden");
  pauseOverlay.classList.add("hidden");
  state = "running";
  AudioSys.start();
}

function die() {
  state = "dead";
  deadAt = performance.now();
  AudioSys.die();
  shake = 0.5;
  if (score > hiScore) {
    hiScore = Math.floor(score);
    store.set("dinolow.hi", hiScore);
    finalLine.textContent = `NEW HIGH SCORE — ${String(hiScore).padStart(5, "0")}`;
  } else {
    finalLine.textContent = `SCORE ${String(Math.floor(score)).padStart(5, "0")} · BEST ${String(hiScore).padStart(5, "0")}`;
  }
  setHUD();
  setTimeout(() => {
    if (state === "dead") overOverlay.classList.remove("hidden");
  }, 550);
}

function setPaused(on) {
  if (on && state === "running") {
    state = "paused";
    setDuck(false);
    pauseOverlay.classList.remove("hidden");
  } else if (!on && state === "paused") {
    state = "running";
    if (duckKeyDown) setDuck(true); // re-sync a duck key still held across the pause
    pauseOverlay.classList.add("hidden");
  }
}

// ------------------------------------------------------------ collisions ---

const DINO_BOX = {
  standing: { dx: 0.12, halfW: 0.6, baseY: 0.06, halfH: 0.85 },  // top ≈ 1.76
  ducking: { dx: 0.2, halfW: 0.78, baseY: 0.05, halfH: 0.45 },   // top ≈ 0.95
};

function hits(ob) {
  const ducking = isDucking();
  const db = ducking ? DINO_BOX.ducking : DINO_BOX.standing;
  const dinoCx = CFG.dinoX + db.dx;
  const dinoCy = dinoY + db.baseY + db.halfH;
  for (const b of ob.boxes) {
    // birds bob vertically; cacti have no bob (guard against NaN there)
    const by = b.baseY + b.halfH + (b.bob ? Math.sin(ob.bobPhase) * b.bob : 0);
    if (
      Math.abs(b.dx - dinoCx) < b.halfW + db.halfW &&
      Math.abs(by - dinoCy) < b.halfH + db.halfH
    ) return true;
  }
  return false;
}

function isDucking() {
  return input.duckHeld || clock < duckPulseUntil;
}

// ---------------------------------------------------------------- spawning ---

function scheduleNextSpawn() {
  // gap in world units, shrinks a little as speed grows but always leaves
  // at least ~0.9s of reaction time at the current speed
  const t = 0.95 + Math.random() * 0.85;
  const shrink = 1 - Math.min(0.22, speed / 140);
  nextSpawnX += Math.max(speed * t * shrink, speed * 0.9) + 2;
}

function maybeSpawn() {
  while (nextSpawnX < SPAWN_AHEAD) {
    const x = nextSpawnX;
    if (score > 120 && Math.random() < 0.38) spawnBird(x);
    else spawnCactusCluster(x);
    scheduleNextSpawn();
  }
}

// -------------------------------------------------------------- day/night ---

const _cA = new THREE.Color(), _cB = new THREE.Color();
function lerpPal(target, dayHex, nightHex, t) {
  _cA.set(dayHex); _cB.set(nightHex);
  target.copy(_cA).lerp(_cB, t);
}

let lastNf = -1;
let inkDark = null;

function nightFactor() {
  // dark side every 900 points: dusk 300→370, dawn 730→800
  const t = score % 900;
  const dusk = THREE.MathUtils.smoothstep(t, 300, 370);
  const dawn = 1 - THREE.MathUtils.smoothstep(t, 730, 800);
  return Math.min(dusk, dawn);
}

function applyTheme(nf) {
  if (nf === lastNf) return; // static scene (idle/dead/paused): nothing to redo
  lastNf = nf;
  const P = PAL.day, Q = PAL.night;
  lerpPal(scene.background, P.sky, Q.sky, nf);
  lerpPal(scene.fog.color, P.fog, Q.fog, nf);
  lerpPal(groundMat.color, P.ground, Q.ground, nf);
  lerpPal(trackMat.color, P.track, Q.track, nf);
  lerpPal(hillMats[0].color, P.hillA, Q.hillA, nf);
  lerpPal(hillMats[1].color, P.hillB, Q.hillB, nf);
  lerpPal(hemi.color, P.hemiSky, Q.hemiSky, nf);
  lerpPal(hemi.groundColor, P.hemiGround, Q.hemiGround, nf);
  lerpPal(sunMat.color, P.sun, Q.sun, nf);
  hemi.intensity = THREE.MathUtils.lerp(1.05, 0.55, nf);
  sunLight.intensity = THREE.MathUtils.lerp(1.7, 0.5, nf);
  sunMat.opacity = 1 - nf;
  moonMat.opacity = nf;
  starMat.opacity = nf * 0.9;
  cloudMat.opacity = THREE.MathUtils.lerp(0.92, 0.35, nf);
  const dark = nf > 0.5;
  if (dark !== inkDark) {
    inkDark = dark;
    dustMat.color.set(dark ? "#8f88b8" : "#d9b878");
    document.documentElement.style.setProperty("--ink", dark ? PAL.night.ink : PAL.day.ink);
  }
}

// ------------------------------------------------------------------ loop ---

let lastT = performance.now();
let dustTimer = 0;

function frame(now) {
  requestAnimationFrame(frame);
  let dt = (now - lastT) / 1000;
  lastT = now;
  if (dt > 0.05) dt = 0.05; // tab was hidden or hitched — don't teleport
  if (state === "paused") { renderer.render(scene, camera); return; }
  clock += dt;

  const running = state === "running";
  const worldSpeed = running ? speed : 0; // idle and dead: the world stands still

  // --- speed & score ---
  if (running) {
    speed = Math.min(CFG.speedMax, speed + CFG.speedAccel * dt);
    score += worldSpeed * dt * CFG.scorePerUnit;
    if (score >= nextMilestone) {
      nextMilestone += CFG.milestone;
      speed = Math.min(CFG.speedMax, speed + CFG.speedPerMilestone);
      flashHUD();
      AudioSys.point();
    }
    setHUD();
  }

  // --- spawn / move obstacles ---
  if (running) {
    nextSpawnX -= worldSpeed * dt; // the spawn line scrolls left with the world
    maybeSpawn();
    for (let i = obstacles.length - 1; i >= 0; i--) {
      const o = obstacles[i];
      const step = worldSpeed * o.speedMul * dt;
      o.group.position.x -= step;
      for (const b of o.boxes) b.dx -= step;
      if (o.kind === "bird") {
        o.bobPhase += dt * 5;
        o.group.position.y = o.baseY + Math.sin(o.bobPhase) * 0.12;
        const flap = Math.sin(clock * 18) * 0.85;
        o.group.userData.wings[0].rotation.x = flap;
        o.group.userData.wings[1].rotation.x = -flap;
      }
      if (o.group.position.x < -16) {
        releaseObstacle(o);
        obstacles.splice(i, 1);
      }
    }
  }

  // --- dino physics ---
  if (running || state === "dead") {
    const wantJump = performance.now() - input.jumpBufferedAt < CFG.jumpBuffer * 1000;
    if (running && wantJump && (grounded || clock - lastGroundedAt < CFG.coyoteTime)) {
      dinoVY = CFG.jumpVel;
      grounded = false;
      input.jumpBufferedAt = -Infinity;
      puffDust(CFG.dinoX - 0.2, 0.1, 5);
      AudioSys.jump();
    }

    let g = CFG.gravity;
    if (!grounded) {
      if (isDucking()) g *= CFG.fastFallMul;
      else if (Math.abs(dinoVY) < 2.2) g *= CFG.floatGrav;
    }
    if (!grounded || state === "dead") {
      dinoVY -= g * dt;
      dinoY += dinoVY * dt;
      if (dinoY <= 0) {
        if (!grounded && dinoVY < -6) { puffDust(CFG.dinoX, 0.1, 6); shake = Math.max(shake, 0.12); }
        dinoY = 0; dinoVY = 0;
        grounded = true;
        lastGroundedAt = clock;
      }
    }
    dino.position.y = dinoY;

    // --- pose ---
    const ducking = running && isDucking();
    const targetTilt = state === "dead" ? -1.35 : ducking ? -0.62 : !grounded ? 0.18 : 0;
    tilt = THREE.MathUtils.damp(tilt, targetTilt, 14, dt);
    dinoTilt.rotation.z = tilt;
    dinoTilt.position.y = 0.78 - (ducking ? 0.24 : 0);

    if (state === "dead") {
      dino.rotation.z = Math.min(dino.rotation.z + dt * 3, 0.9); // topple backwards
      dino.position.y = Math.max(dinoY, -0.2);
    } else if (grounded && running) {
      // run cycle
      runPhase += dt * (9 + speed * 0.35);
      const swing = Math.sin(runPhase) * 0.9;
      legL.rotation.z = swing;
      legR.rotation.z = -swing;
      dustTimer -= dt;
      if (dustTimer <= 0) {
        dustTimer = 0.16;
        puffDust(CFG.dinoX - 0.35, 0.08, 1, 0.6);
      }
    } else if (!grounded) {
      legL.rotation.z = THREE.MathUtils.damp(legL.rotation.z, 0.55, 8, dt);
      legR.rotation.z = THREE.MathUtils.damp(legR.rotation.z, -0.35, 8, dt);
    } else {
      legL.rotation.z = THREE.MathUtils.damp(legL.rotation.z, 0, 10, dt);
      legR.rotation.z = THREE.MathUtils.damp(legR.rotation.z, 0, 10, dt);
      head.position.y = 0.62 + Math.sin(clock * 2) * 0.012; // idle breathing
    }
  }

  // --- collisions ---
  if (running) {
    for (const o of obstacles) {
      if (o.group.position.x < CFG.dinoX - 3 || o.group.position.x > CFG.dinoX + 6) continue;
      if (hits(o)) { die(); break; }
    }
  }

  // --- ambient world motion ---
  const scroll = worldSpeed * dt;
  sandTex.offset.x += scroll / 10;
  trackTex.offset.x += scroll / 5;
  for (const h of hills) {
    h.mesh.position.x -= scroll * h.speed;
    if (h.mesh.position.x < -70) h.mesh.position.x += 132;
  }
  for (const c of clouds) {
    c.mesh.position.x -= scroll * c.speed + dt * 0.35;
    if (c.mesh.position.x < -42) {
      c.mesh.position.x = 42;
      c.mesh.position.y = 7.5 + Math.random() * 3.5;
    }
  }
  for (const p of pebbles) {
    p.position.x -= scroll;
    if (p.position.x < -16) resetScenery(p);
  }
  updateDust(dt, worldSpeed);

  // --- theme ---
  applyTheme(nightFactor());

  // --- camera: subtle bob + shake ---
  shake = Math.max(0, shake - dt * 1.4);
  const bob = running && grounded ? Math.sin(runPhase * 0.5) * 0.02 : 0;
  camera.position.x = CAM_POS.x + (Math.random() - 0.5) * shake * 0.5;
  camera.position.y = CAM_POS.y + bob + (Math.random() - 0.5) * shake * 0.5;
  camera.lookAt(CAM_TARGET);

  renderer.render(scene, camera);
}

requestAnimationFrame((t) => { lastT = t; requestAnimationFrame(frame); });

// Read-only debug hook (used by the headless E2E harness; harmless in play).
window.__dinolow = Object.freeze({
  get state() { return state; },
  get score() { return Math.floor(score); },
  get obstacles() { return obstacles.map((o) => ({ x: o.group.position.x, kind: o.kind, y: o.baseY ?? 0 })); },
  get nextSpawnX() { return nextSpawnX; },
});