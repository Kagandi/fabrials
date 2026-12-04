import * as THREE from 'three';

// ============================================================
// PlaneSim — a tiny offline flight simulator
// ============================================================

// ---------- Renderer / scene ----------
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8ecfee);
scene.fog = new THREE.Fog(0xa8d6f0, 1200, 7000);

const camera = new THREE.PerspectiveCamera(62, 1, 0.5, 16000);

const hemi = new THREE.HemisphereLight(0xcfe4ff, 0x44603c, 0.7);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff2d8, 1.8);
sun.position.set(-1400, 2200, 900);
scene.add(sun);

function onResize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', onResize);
onResize();

// ---------- Noise (deterministic value noise) ----------
function hash2(ix, iz) {
  let n = (Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iz, 0x9e3779b1)) | 0;
  n = Math.imul(n ^ (n >>> 15), 0x85ebca6b);
  n = Math.imul(n ^ (n >>> 13), 0xc2b2ae35);
  n ^= n >>> 16;
  return (n >>> 0) / 4294967296;
}
function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}
function fbm(x, z) {
  let amp = 0.5, f = 1, sum = 0, norm = 0;
  for (let i = 0; i < 5; i++) {
    sum += amp * vnoise(x * f, z * f);
    norm += amp; amp *= 0.5; f *= 2.03;
  }
  return sum / norm;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const clamp01 = v => clamp(v, 0, 1);
const smoothstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// ---------- Island terrain ----------
const ISLAND_R = 2600;

function baseHeight(x, z) {
  const d = Math.hypot(x, z) / ISLAND_R;
  let h = clamp((fbm(x * 0.00075 + 7.3, z * 0.00075 + 3.1) - 0.30) / 0.42, 0, 1);
  h = Math.pow(h, 1.4);
  let falloff = clamp(1 - d * d, 0, 1);
  falloff = Math.pow(falloff, 1.3);
  return -40 + (h * 460 + 26) * falloff;
}

// Pick a reasonably flat, above-water spot for the runway
function findRunwaySite() {
  for (let r = 1200; r <= 2500; r += 100) {
    for (let a = 0; a < 360; a += 20) {
      const x = Math.cos(a * Math.PI / 180) * r;
      const z = Math.sin(a * Math.PI / 180) * r;
      const h = baseHeight(x, z);
      if (h > 8 && h < 80) return { x, z, alt: Math.round(h) };
    }
  }
  return { x: 1600, z: 0, alt: 20 };
}
const RW = findRunwaySite();

// Orient the runway along the flattest, lowest corridor so takeoffs and
// approaches have room to breathe.
function chooseRunwayHeading() {
  let best = 0, bestScore = Infinity;
  for (let i = 0; i < 24; i++) {
    const ang = (i * Math.PI) / 12;
    const dx = Math.cos(ang), dz = Math.sin(ang);
    let worst = 0;
    for (let d = 200; d <= 800; d += 100) {
      const h1 = heightAt(RW.x + dx * d, RW.z + dz * d) - RW.alt;
      const h2 = heightAt(RW.x - dx * d, RW.z - dz * d) - RW.alt;
      worst = Math.max(worst, h1, h2);
    }
    if (worst < bestScore) { bestScore = worst; best = ang; }
  }
  return best;
}

function heightAt(x, z) {
  let h = baseHeight(x, z);
  const d = Math.hypot(x - RW.x, z - RW.z);
  if (d < 800) {
    const t = smoothstep(320, 800, d); // flatten near the runway
    h = RW.alt * (1 - t) + h * t;
  }
  return h;
}

// Terrain mesh
{
  const SIZE = 6400, SEG = 160;
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
  }
  geo.computeVertexNormals();

  // vertex colors by height + slope
  const nrm = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  const cSand = new THREE.Color(0xd9c58b), cGrass1 = new THREE.Color(0x55803e),
        cGrass2 = new THREE.Color(0x35602c), cRock = new THREE.Color(0x6f6a60),
        cSnow = new THREE.Color(0xeef2f5), cSea = new THREE.Color(0x9f8f68),
        tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const h = pos.getY(i), slope = 1 - nrm.getY(i);
    if (h < 0.5) tmp.copy(cSea);
    else if (h < 7) tmp.copy(cSand).lerp(cGrass1, smoothstep(3, 7, h));
    else if (h < 130) tmp.copy(cGrass1).lerp(cGrass2, smoothstep(7, 130, h));
    else tmp.copy(cGrass2).lerp(cRock, smoothstep(130, 210, h));
    if (h > 210) tmp.lerp(cSnow, smoothstep(210, 300, h) * (1 - clamp01(slope * 2)));
    if (slope > 0.28 && h > 5) tmp.lerp(cRock, clamp01((slope - 0.28) * 3));
    colors[i * 3] = tmp.r; colors[i * 3 + 1] = tmp.g; colors[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
  scene.add(new THREE.Mesh(geo, mat));
}

// Water
{
  const geo = new THREE.PlaneGeometry(14000, 14000);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x1c648f, roughness: 0.15, metalness: 0.05,
    transparent: true, opacity: 0.88,
  });
  const water = new THREE.Mesh(geo, mat);
  water.position.y = 0;
  scene.add(water);
}

// Runway
{
  const g = new THREE.Group();
  const asphalt = new THREE.Mesh(
    new THREE.BoxGeometry(520, 0.6, 26),
    new THREE.MeshStandardMaterial({ color: 0x4a4d52, roughness: 0.95 }));
  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(520, 0.62, 1.6),
    new THREE.MeshStandardMaterial({ color: 0xe8e8e0, roughness: 0.9 }));
  stripe.position.y = 0.01;
  g.add(asphalt, stripe);
  g.position.set(RW.x, RW.alt + 0.3, RW.z);
  g.rotation.y = -RW.heading;
  scene.add(g);
}

// Trees (instanced cones)
{
  const geo = new THREE.ConeGeometry(1, 1, 6);
  geo.translate(0, 0.5, 0); // base at origin
  const mat = new THREE.MeshStandardMaterial({ color: 0x2e5527, roughness: 1 });
  const COUNT = 1100;
  const inst = new THREE.InstancedMesh(geo, mat, COUNT);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  let placed = 0;
  for (let i = 0; i < COUNT * 6 && placed < COUNT; i++) {
    const x = (hash2(i, 11) - 0.5) * 5600;
    const z = (hash2(i, 29) - 0.5) * 5600;
    const h = heightAt(x, z);
    if (h < 8 || h > 150) continue;
    if (Math.hypot(x - RW.x, z - RW.z) < 500) continue; // keep runway clear
    const hs = 7 + hash2(i, 47) * 9;
    s.set(hs * 0.55, hs, hs * 0.55);
    m.compose(new THREE.Vector3(x, h - 0.5, z), q, s);
    inst.setMatrixAt(placed++, m);
  }
  inst.count = placed;
  scene.add(inst);
}

// Clouds (sprites with a soft blob texture)
{
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const ctx = cv.getContext('2d');
  for (const [cx, cy, r] of [[90, 140, 70], [160, 120, 85], [120, 100, 60], [190, 150, 55]]) {
    const gr = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    gr.addColorStop(0, 'rgba(255,255,255,0.85)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(cv);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.8, depthWrite: false });
  for (let i = 0; i < 42; i++) {
    const spr = new THREE.Sprite(mat);
    const x = (hash2(i, 101) - 0.5) * 9000;
    const z = (hash2(i, 202) - 0.5) * 9000;
    spr.position.set(x, 380 + hash2(i, 303) * 320, z);
    const sc = 260 + hash2(i, 404) * 420;
    spr.scale.set(sc, sc * 0.6, 1);
    scene.add(spr);
  }
}

// ---------- Rings to fly through ----------
const rings = [];
{
  const geo = new THREE.TorusGeometry(24, 2.4, 10, 40);
  for (let i = 0; i < 16; i++) {
    const t = i / 16;
    const ang = t * Math.PI * 2.4 + 0.6;
    const rad = 900 + t * 1900;
    const x = RW.x * 0.3 + Math.cos(ang) * rad;
    const z = RW.z * 0.3 + Math.sin(ang) * rad;
    const y = Math.max(heightAt(x, z), 0) + 90 + hash2(i, 55) * 160;
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffc23d, roughness: 0.4,
      emissive: 0x664400, emissiveIntensity: 0.6,
    });
    const ring = new THREE.Mesh(geo, mat);
    ring.position.set(x, y, z);
    // face along the flight path (tangent of the spiral)
    const na = ang + 0.25;
    ring.lookAt(RW.x * 0.3 + Math.cos(na) * rad, y, RW.z * 0.3 + Math.sin(na) * rad);
    ring.userData.hit = false;
    scene.add(ring);
    rings.push(ring);
  }
}
let ringsHit = 0;

// ---------- The plane ----------
const plane = new THREE.Group();
{
  const white = new THREE.MeshStandardMaterial({ color: 0xeceff2, roughness: 0.55 });
  const red = new THREE.MeshStandardMaterial({ color: 0xd23b2f, roughness: 0.55 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a3f55, roughness: 0.3 });

  const fus = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.65, 8, 12), white);
  fus.geometry.rotateX(Math.PI / 2); // axis along Z, nose at -Z
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.72, 1.5, 12), red);
  nose.geometry.rotateX(-Math.PI / 2);
  nose.position.z = -4.6;
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.85, 2.3), dark);
  canopy.position.set(0, 0.85, -0.9);
  const wing = new THREE.Mesh(new THREE.BoxGeometry(15, 0.22, 2.5), red);
  wing.position.set(0, 0.5, -0.6);
  const hstab = new THREE.Mesh(new THREE.BoxGeometry(5.4, 0.18, 1.7), white);
  hstab.position.set(0, 0.15, 3.5);
  const vstab = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.1, 1.5), red);
  vstab.position.set(0, 1.1, 3.8);
  plane.add(fus, nose, canopy, wing, hstab, vstab);

  // wheels
  const wheelGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.3, 10);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.9 });
  for (const [wx, wz] of [[-1.3, 0], [1.3, 0], [0, -3]]) {
    const w = new THREE.Mesh(wheelGeo, wheelMat);
    w.position.set(wx, -1.35, wz);
    plane.add(w);
  }
}
const prop = new THREE.Group();
{
  const blade = new THREE.Mesh(
    new THREE.BoxGeometry(0.3, 5.2, 0.12),
    new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.6 }));
  const blade2 = blade.clone();
  blade2.rotation.z = Math.PI / 2;
  prop.add(blade, blade2);
  prop.position.z = -5.1;
  plane.add(prop);
}
scene.add(plane);

// ---------- Flight state ----------
const G = 9.81;
const CRUISE = 90;          // m/s where lift ≈ weight
const VMAX = 170;           // terminal speed at full throttle
const STALL = 48;           // m/s
const THRUST = 14;          // m/s² at full throttle
const K_DRAG = THRUST / (VMAX * VMAX);
const CL = G / (CRUISE * CRUISE);
const GEAR = 1.75;          // wheel radius offset → ground contact height
RW.heading = chooseRunwayHeading();
const RW_DIR = new THREE.Vector3(Math.cos(RW.heading), 0, Math.sin(RW.heading));
const RW_START = new THREE.Vector3(RW.x, RW.alt + GEAR, RW.z).addScaledVector(RW_DIR, -200);
const SPAWN_YAW = -RW.heading - Math.PI / 2; // nose down the runway

const st = {
  pos: RW_START.clone(),
  vel: new THREE.Vector3(),
  yaw: SPAWN_YAW,
  pitch: 0,
  roll: 0,
  throttle: 0.25,
  onGround: true,
  crashed: false,
};

function resetPlane() {
  st.pos.copy(RW_START);
  st.vel.set(0, 0, 0);
  st.yaw = SPAWN_YAW;
  st.pitch = 0; st.roll = 0;
  st.throttle = 0.25;
  st.onGround = true;
  st.crashed = false;
  plane.position.copy(st.pos);
  showMsg('');
}

// ---------- Input ----------
const keys = new Set();
let cameraMode = 0; // 0 chase, 1 cockpit
let soundOn = true;
let helpVisible = true;

window.addEventListener('keydown', e => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
  keys.add(e.key.toLowerCase());
  ensureAudio();
  const k = e.key.toLowerCase();
  if (k === 'c') cameraMode = 1 - cameraMode;
  if (k === 'r') resetPlane();
  if (k === 'm') soundOn = !soundOn;
  if (k === 'h') {
    helpVisible = !helpVisible;
    document.getElementById('help').style.opacity = helpVisible ? 1 : 0;
  }
});
window.addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => keys.clear());
setTimeout(() => {
  helpVisible = false;
  document.getElementById('help').style.opacity = 0;
}, 9000);

// ---------- Audio (simple synthesized engine) ----------
let AC = null, engGain = null, engOsc1 = null, engOsc2 = null;
function ensureAudio() {
  if (AC) return;
  try {
    AC = new (window.AudioContext || window.webkitAudioContext)();
    const filter = AC.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 500;
    engGain = AC.createGain();
    engGain.gain.value = 0;
    engOsc1 = AC.createOscillator(); engOsc1.type = 'sawtooth';
    engOsc2 = AC.createOscillator(); engOsc2.type = 'sawtooth'; engOsc2.detune.value = 12;
    engOsc1.connect(filter); engOsc2.connect(filter);
    filter.connect(engGain); engGain.connect(AC.destination);
    engOsc1.start(); engOsc2.start();
  } catch { AC = null; }
}
function blip(f1, f2) {
  if (!AC || !soundOn) return;
  try {
    const o = AC.createOscillator(), g = AC.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(f1, AC.currentTime);
    o.frequency.exponentialRampToValueAtTime(f2, AC.currentTime + 0.15);
    g.gain.setValueAtTime(0.18, AC.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, AC.currentTime + 0.35);
    o.connect(g); g.connect(AC.destination);
    o.start(); o.stop(AC.currentTime + 0.4);
  } catch { /* ignore */ }
}

// ---------- HUD ----------
const elSpd = document.getElementById('spd');
const elAlt = document.getElementById('alt');
const elHdg = document.getElementById('hdg');
const elThr = document.getElementById('thrfill');
const elMsg = document.getElementById('msg');
const elWarn = document.getElementById('warn');
const elRings = document.getElementById('rings');
elRings.textContent = `0/${rings.length}`;

let msgTimer = 0;
function showMsg(text, seconds = 4) {
  elMsg.textContent = text;
  elMsg.style.opacity = text ? 1 : 0;
  msgTimer = text ? seconds : 0;
}

// ---------- Physics + main loop ----------
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const camQuat = new THREE.Quaternion();
const fwd = new THREE.Vector3(), up = new THREE.Vector3(), tmpV = new THREE.Vector3();

function crash(text) {
  st.crashed = true;
  st.vel.set(0, 0, 0);
  showMsg(text + '\nPress R to restart', 999);
}

function step(dt) {
  const k = keys;
  if (!st.crashed) {
    // controls
    const v = st.vel.length();
    const ctrl = clamp01(v / 70); // control authority grows with airspeed
    const pitchIn = (k.has('arrowup') ? 1 : 0) - (k.has('arrowdown') ? 1 : 0);
    const rollIn = (k.has('arrowright') ? 1 : 0) - (k.has('arrowleft') ? 1 : 0);

    if (k.has('w')) st.throttle = clamp01(st.throttle + 0.55 * dt);
    if (k.has('s')) st.throttle = clamp01(st.throttle - 0.55 * dt);

    if (st.onGround) {
      // taxiing: hold the runway
      st.roll *= Math.exp(-6 * dt);
      st.pitch = clamp(st.pitch + pitchIn * 0.5 * dt, -0.02, 0.3);
      st.yaw += rollIn * 1.1 * dt * clamp01(v / 12);
      if (k.has(' ')) st.vel.multiplyScalar(Math.exp(-2.5 * dt)); // wheel brakes
    } else {
      st.pitch += pitchIn * 1.15 * ctrl * dt;
      st.roll += rollIn * 2.4 * ctrl * dt; // positive roll = right bank
      if (rollIn === 0) st.roll *= Math.exp(-0.7 * dt); // gentle auto-level
      st.pitch = ((st.pitch + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;

      // stall: mushy controls + nose drop
      if (v < STALL) {
        st.pitch -= (1 - v / STALL) * 0.9 * dt;
      }

      // coordinated turn from bank angle
      const effRoll = clamp(st.roll, -1.35, 1.35);
      st.yaw += -(G * Math.tan(effRoll)) / Math.max(v, 25) * dt;
    }

    // attitude quaternion (yaw → pitch → roll)
    euler.set(st.pitch, st.yaw, -st.roll, 'YXZ');
    plane.quaternion.setFromEuler(euler);
    fwd.set(0, 0, -1).applyQuaternion(plane.quaternion);
    up.set(0, 1, 0).applyQuaternion(plane.quaternion);

    // forces (v from the controls section above)
    const drag = K_DRAG * v * v + (k.has(' ') && !st.onGround ? 0.002 * v * v : 0);
    tmpV.copy(fwd).multiplyScalar(st.throttle * THRUST); // thrust
    if (v > 0.01) tmpV.addScaledVector(st.vel, -drag / v); // quadratic drag
    tmpV.y -= G; // gravity
    const liftMag = CL * v * v * (v < STALL ? Math.pow(v / STALL, 2) : 1);
    tmpV.addScaledVector(up, liftMag); // lift along body up
    st.vel.addScaledVector(tmpV, dt);

    // velocity coherence: the wing pulls the airflow to point where the nose points.
    // Scaled by lift support so a stalled wing can't cheat gravity — you dive,
    // build airspeed, and recover.
    if (!st.onGround && st.vel.length() > 5) {
      const speed = st.vel.length();
      const support = clamp01(liftMag / G);
      const a = 1 - Math.exp(-dt * (0.35 + 3.2 * ctrl) * Math.pow(support, 1.5));
      tmpV.copy(st.vel).normalize().lerp(fwd, a).normalize();
      st.vel.copy(tmpV).multiplyScalar(speed);
    }

    st.pos.addScaledVector(st.vel, dt);

    // ground / water interaction
    const groundH = heightAt(st.pos.x, st.pos.z);
    const surfaceY = Math.max(groundH, 0);
    if (st.pos.y <= surfaceY + GEAR) {
      const wasVertical = st.vel.y;
      const gentle = wasVertical > -7 && Math.abs(st.roll) < 0.3 &&
                     Math.abs(st.pitch) < 0.35 && st.vel.length() < 80;
      if (groundH < 0) {
        crash('💦 You splashed into the ocean!');
      } else if (st.onGround || gentle) {
        st.pos.y = surfaceY + GEAR;
        st.vel.y = 0;
        if (!st.onGround) {
          showMsg(`🛬 Smooth landing! +${Math.round(st.vel.length())} style points`, 4);
          blip(660, 990);
        }
        st.onGround = true;
        st.pitch = clamp(st.pitch, 0, 0.2);
        st.roll *= Math.exp(-6 * dt);
      } else {
        crash('💥 Crashed!');
      }
    } else if (st.pos.y > surfaceY + GEAR + 0.5) {
      // liftoff check
      const liftY = up.y * CL * st.vel.length() * st.vel.length();
      if (st.onGround && liftY > G * 1.05 && st.pitch > 0.06) {
        st.onGround = false;
        showMsg('🛫 Airborne!', 2);
      }
    }

    if (st.pos.y > 4000) {
      crash('☁️ Ceiling reached — 13,000 ft is the limit!');
    } else if (Math.abs(st.pos.x) > 6500 || Math.abs(st.pos.z) > 6500) {
      crash('🌍 You flew off the map!');
    }
  }

  plane.position.copy(st.pos);
  prop.rotation.z += (st.throttle * 45 + st.vel.length() * 0.25) * dt * 8;

  // rings
  if (!st.crashed) {
    for (const ring of rings) {
      if (ring.userData.hit) continue;
      const n = tmpV.set(0, 0, 1).applyQuaternion(ring.quaternion);
      const rel = new THREE.Vector3().subVectors(st.pos, ring.position);
      const along = rel.dot(n);
      const radial = rel.addScaledVector(n, -along).length();
      if (Math.abs(along) < 7 && radial < 20) {
        ring.userData.hit = true;
        ring.material.color.set(0x51d88a);
        ring.material.emissive.set(0x0a5522);
        ringsHit++;
        elRings.textContent = `${ringsHit}/${rings.length}`;
        blip(880, 1320);
        if (ringsHit === rings.length) showMsg('🏆 All rings! You are a legend!', 8);
        else showMsg(`✨ Ring ${ringsHit}/${rings.length}`, 1.5);
      }
    }
  }

  // camera
  camQuat.slerp(plane.quaternion, 1 - Math.exp(-4.5 * dt));
  if (cameraMode === 0) {
    const offset = tmpV.set(0, 7, 26).applyQuaternion(camQuat);
    camera.position.copy(st.pos).add(offset);
    tmpV.set(0, 2, -30).applyQuaternion(plane.quaternion).add(st.pos);
    camera.lookAt(tmpV);
    plane.visible = true;
  } else {
    tmpV.set(0, 1.1, -1.5).applyQuaternion(plane.quaternion).add(st.pos);
    camera.position.copy(tmpV);
    tmpV.set(0, 1.1, -50).applyQuaternion(plane.quaternion).add(st.pos);
    camera.lookAt(tmpV);
    plane.visible = false;
  }
  camera.fov = 62 + clamp01(st.vel.length() / VMAX) * 14;
  camera.updateProjectionMatrix();

  // HUD
  elSpd.textContent = Math.round(st.vel.length() * 1.944);
  elAlt.textContent = Math.round(st.pos.y * 3.281);
  const hdgDeg = (Math.atan2(fwd.x, -fwd.z) * 180 / Math.PI + 360) % 360;
  elHdg.textContent = String(Math.round(hdgDeg)).padStart(3, '0');
  elThr.style.width = `${Math.round(st.throttle * 100)}%`;
  const stallWarn = !st.onGround && !st.crashed && st.vel.length() < STALL * 1.12;
  elWarn.style.opacity = stallWarn ? 1 : 0;
  elWarn.classList.toggle('blink', stallWarn);

  if (msgTimer > 0) {
    msgTimer -= dt;
    if (msgTimer <= 0) elMsg.style.opacity = 0;
  }

  // engine sound
  if (AC) {
    const t = AC.currentTime;
    const f = 50 + st.throttle * 110 + st.vel.length() * 0.25;
    engOsc1.frequency.setTargetAtTime(f, t, 0.08);
    engOsc2.frequency.setTargetAtTime(f * 0.5, t, 0.08);
    const vol = soundOn && !st.crashed ? 0.025 + st.throttle * 0.05 : 0;
    engGain.gain.setTargetAtTime(vol, t, 0.1);
  }
}

const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  step(dt);
  renderer.render(scene, camera);
}
resetPlane();
animate();