import * as THREE from 'three';

// ---------- Setup ----------
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x6fb3e8);
scene.fog = new THREE.Fog(0x9cc8e8, 800, 4500);

const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.5, 8000);

const hemi = new THREE.HemisphereLight(0xbfd9ff, 0x3d5a2a, 0.9);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff2dd, 1.6);
sun.position.set(800, 1200, 600);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -400; sun.shadow.camera.right = 400;
sun.shadow.camera.top = 400; sun.shadow.camera.bottom = -400;
sun.shadow.camera.far = 4000;
scene.add(sun);
scene.add(sun.target);

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ---------- Noise / terrain ----------
function hash(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}
function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function terrainH(x, z) {
  return noise(x * 0.0016, z * 0.0016) * 420 + noise(x * 0.008, z * 0.008) * 70;
}

const TERRAIN_SIZE = 9000, TERRAIN_SEG = 180;
const terrainGeo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, TERRAIN_SEG, TERRAIN_SEG);
terrainGeo.rotateX(-Math.PI / 2);
const pos = terrainGeo.attributes.position;
const colors = new Float32Array(pos.count * 3);
const cLow = new THREE.Color(0x4a7c3a), cHigh = new THREE.Color(0x8a7a5a), cSnow = new THREE.Color(0xe8ecf0);
for (let i = 0; i < pos.count; i++) {
  const x = pos.getX(i), z = pos.getZ(i);
  const h = terrainH(x, z);
  pos.setY(i, h);
  const t = Math.min(1, h / 400);
  const c = cLow.clone().lerp(cHigh, t);
  if (h > 380) c.lerp(cSnow, Math.min(1, (h - 380) / 80));
  colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
}
terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
terrainGeo.computeVertexNormals();
const terrain = new THREE.Mesh(terrainGeo, new THREE.MeshLambertMaterial({ vertexColors: true }));
terrain.receiveShadow = true;
scene.add(terrain);

// Ocean plane below low terrain
const ocean = new THREE.Mesh(
  new THREE.PlaneGeometry(20000, 20000),
  new THREE.MeshPhongMaterial({ color: 0x1e4d6e, shininess: 120 })
);
ocean.rotation.x = -Math.PI / 2;
ocean.position.y = 12;
scene.add(ocean);

// ---------- Clouds ----------
const clouds = new THREE.Group();
const cloudMat = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 });
for (let i = 0; i < 60; i++) {
  const cloud = new THREE.Group();
  const puffs = 3 + Math.floor(hash(i, 7) * 4);
  for (let j = 0; j < puffs; j++) {
    const r = 40 + hash(i, j) * 60;
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), cloudMat);
    m.position.set((j - puffs / 2) * r * 1.1, hash(j, i) * 20, (hash(j * 3, i) - 0.5) * 60);
    m.scale.y = 0.55;
    cloud.add(m);
  }
  cloud.position.set(
    (hash(i, 1) - 0.5) * 7000,
    500 + hash(i, 2) * 500,
    (hash(i, 3) - 0.5) * 7000
  );
  clouds.add(cloud);
}
scene.add(clouds);

// ---------- Airplane ----------
function buildAirplane() {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshPhongMaterial({ color: 0xd8402a, shininess: 80 });
  const darkMat = new THREE.MeshPhongMaterial({ color: 0x222833, shininess: 60 });
  const glassMat = new THREE.MeshPhongMaterial({ color: 0x9fd8ff, shininess: 200, transparent: true, opacity: 0.7 });

  const fuselage = new THREE.Mesh(new THREE.CapsuleGeometry(1.6, 8, 6, 12), bodyMat);
  fuselage.rotation.x = Math.PI / 2;
  fuselage.castShadow = true;
  g.add(fuselage);

  const nose = new THREE.Mesh(new THREE.ConeGeometry(1.6, 3.5, 12), darkMat);
  nose.rotation.x = Math.PI / 2;
  nose.position.z = 6.5;
  nose.castShadow = true;
  g.add(nose);

  const canopy = new THREE.Mesh(new THREE.SphereGeometry(1.15, 10, 8), glassMat);
  canopy.position.set(0, 1.1, 2.2);
  canopy.scale.set(0.9, 0.6, 1.8);
  g.add(canopy);

  const wingGeo = new THREE.BoxGeometry(13, 0.35, 2.6);
  const wing = new THREE.Mesh(wingGeo, bodyMat);
  wing.position.set(0, -0.2, 1.2);
  wing.castShadow = true;
  g.add(wing);

  const tailH = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.3, 1.6), bodyMat);
  tailH.position.set(0, 0.2, -4.8);
  g.add(tailH);

  const tailV = new THREE.Mesh(new THREE.BoxGeometry(0.35, 2.4, 1.8), bodyMat);
  tailV.position.set(0, 1.2, -4.8);
  tailV.castShadow = true;
  g.add(tailV);

  const engine = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.1, 3.2, 10), darkMat);
  engine.rotation.x = Math.PI / 2;
  engine.position.set(0, -1.2, 3.4);
  g.add(engine);

  return g;
}
const plane = buildAirplane();
scene.add(plane);

// ---------- State ----------
const state = {
  x: 0, y: 700, z: 0,
  heading: 0, pitch: 0, roll: 0,
  speed: 60, throttle: 0.5,
  crashed: false,
  time: 0,
};

function reset() {
  state.x = 0; state.y = 700; state.z = 0;
  state.heading = 0; state.pitch = 0; state.roll = 0;
  state.speed = 60; state.throttle = 0.5;
  state.crashed = false;
}

const keys = {};
addEventListener('keydown', e => { keys[e.code] = true; if (e.code === 'Space') { reset(); e.preventDefault(); } });
addEventListener('keyup', e => keys[e.code] = false);

function update(dt) {
  if (state.crashed) return;
  state.time += dt;
  const pitchIn = (keys.ArrowUp ? 1 : 0) - (keys.ArrowDown ? 1 : 0);
  const rollIn = (keys.ArrowLeft ? 1 : 0) - (keys.ArrowRight ? 1 : 0);
  if (keys.KeyW) state.throttle = Math.min(1, state.throttle + dt * 0.4);
  if (keys.KeyS) state.throttle = Math.max(0, state.throttle - dt * 0.4);

  state.pitch += pitchIn * dt * 0.9;
  state.pitch = Math.max(-0.85, Math.min(0.85, state.pitch));
  state.roll += rollIn * dt * 2.4;
  state.roll *= (1 - dt * 2.2);
  state.heading -= state.roll * dt * 1.5;

  const targetSpeed = 25 + state.throttle * 175;
  state.speed += (targetSpeed - state.speed) * dt * 0.5;

  state.x += Math.sin(state.heading) * state.speed * Math.cos(state.pitch) * dt;
  state.z += Math.cos(state.heading) * state.speed * Math.cos(state.pitch) * dt;
  state.y += Math.sin(state.pitch) * state.speed * dt;
  state.y -= (1 - state.throttle) * 10 * dt;
  if (state.speed < 38) state.y -= 22 * dt;

  // Keep inside world
  const R = 4300;
  const d = Math.hypot(state.x, state.z);
  if (d > R) {
    state.heading = Math.atan2(-state.x, -state.z);
    state.x = Math.sin(state.heading) * R;
    state.z = Math.cos(state.heading) * R;
  }

  const g = terrainH(state.x, state.z);
  if (state.y < g + 3) {
    if (Math.abs(state.pitch) > 0.4 || state.speed > 150) state.crashed = true;
    else { state.y = g + 3; state.pitch = Math.min(state.pitch, 0); state.throttle = Math.max(0, state.throttle - dt); }
  }
}

const hud = document.getElementById('hud');
const msg = document.getElementById('msg');

function updateHUD() {
  const alt = Math.max(0, Math.round(state.y - terrainH(state.x, state.z)));
  const hdg = ((state.heading * 180 / Math.PI) % 360 + 360) % 360;
  hud.textContent =
    `SPD  ${Math.round(state.speed)} kt\n` +
    `ALT  ${alt} ft\n` +
    `HDG  ${hdg.toFixed(0).padStart(3, '0')}°\n` +
    `THR  ${(state.throttle * 100).toFixed(0)}%\n` +
    `PITCH ${(state.pitch * 180 / Math.PI).toFixed(0)}°`;
  msg.textContent = state.crashed ? '💥 Crashed! Press SPACE to reset' : 'W/S throttle · Arrow keys pitch/roll · SPACE reset';
}

// ---------- Loop ----------
let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  update(dt);

  plane.position.set(state.x, state.y, state.z);
  plane.rotation.order = 'YXZ';
  plane.rotation.y = state.heading;
  plane.rotation.x = -state.pitch;
  plane.rotation.z = -state.roll;

  // Chase camera
  const back = 16, up = 6;
  const cx = state.x - Math.sin(state.heading) * Math.cos(state.pitch) * back;
  const cz = state.z - Math.cos(state.heading) * Math.cos(state.pitch) * back;
  const cy = state.y + up - Math.sin(state.pitch) * back * 0.3;
  camera.position.lerp(new THREE.Vector3(cx, cy, cz), 1 - Math.pow(0.001, dt));
  camera.lookAt(state.x, state.y + 1.5, state.z);

  // Sun follows plane for tight shadows
  sun.position.set(state.x + 800, state.y + 1200, state.z + 600);
  sun.target.position.set(state.x, state.y, state.z);

  // Clouds drift
  clouds.children.forEach((c, i) => {
    c.position.x += dt * (4 + i % 5);
    if (c.position.x > 4200) c.position.x = -4200;
  });

  updateHUD();
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}
reset();
requestAnimationFrame(loop);
