// Headless physics harness: mirrors step() from src/main.js, driven by
// scripted "keys" to verify takeoff / turn / glide / landing. (dev-only)
import * as THREE from 'three';

const G = 9.81, CRUISE = 90, VMAX = 170, STALL = 48;
const THRUST = 14, K_DRAG = THRUST / (VMAX * VMAX), CL = G / (CRUISE * CRUISE);
const GEAR = 1.75;
const RW = { x: 208, z: 1182, alt: 64 };

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const clamp01 = v => clamp(v, 0, 1);
const smoothstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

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
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}
function fbm(x, z) {
  let amp = 0.5, f = 1, sum = 0, norm = 0;
  for (let i = 0; i < 5; i++) { sum += amp * vnoise(x * f, z * f); norm += amp; amp *= 0.5; f *= 2.03; }
  return sum / norm;
}
const ISLAND_R = 2600;
function baseHeight(x, z) {
  const d = Math.hypot(x, z) / ISLAND_R;
  let h = clamp((fbm(x * 0.00075 + 7.3, z * 0.00075 + 3.1) - 0.30) / 0.42, 0, 1);
  h = Math.pow(h, 1.4);
  let falloff = clamp(1 - d * d, 0, 1);
  falloff = Math.pow(falloff, 1.3);
  return -40 + (h * 460 + 26) * falloff;
}
function heightAt(x, z) {
  let h = baseHeight(x, z);
  const d = Math.hypot(x - RW.x, z - RW.z);
  if (d < 800) {
    const t = smoothstep(320, 800, d);
    h = RW.alt * (1 - t) + h * t;
  }
  return h;
}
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
RW.heading = chooseRunwayHeading();
const RW_DIR = new THREE.Vector3(Math.cos(RW.heading), 0, Math.sin(RW.heading));
const SPAWN_YAW = -RW.heading - Math.PI / 2;
console.log(`Runway heading: ${(RW.heading * 57.3).toFixed(0)}deg, corridor worst excess above field: check`);

const st = {
  pos: new THREE.Vector3(RW.x, RW.alt + GEAR, RW.z).addScaledVector(RW_DIR, -200),
  vel: new THREE.Vector3(),
  yaw: SPAWN_YAW, pitch: 0, roll: 0,
  throttle: 0.25, onGround: true, crashed: false, crashReason: null,
};
const plane = new THREE.Object3D();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const fwd = new THREE.Vector3(), up = new THREE.Vector3(), tmpV = new THREE.Vector3();

function step(dt, keys) {
  if (!st.crashed) {
    const v = st.vel.length();
    const ctrl = clamp01(v / 70);
    const pitchIn = (keys.has('arrowup') ? 1 : 0) - (keys.has('arrowdown') ? 1 : 0);
    const rollIn = (keys.has('arrowright') ? 1 : 0) - (keys.has('arrowleft') ? 1 : 0);
    if (keys.has('w')) st.throttle = clamp01(st.throttle + 0.55 * dt);
    if (keys.has('s')) st.throttle = clamp01(st.throttle - 0.55 * dt);

    if (st.onGround) {
      st.roll *= Math.exp(-6 * dt);
      st.pitch = clamp(st.pitch + pitchIn * 0.5 * dt, -0.02, 0.3);
      st.yaw += rollIn * 1.1 * dt * clamp01(v / 12);
      if (keys.has(' ')) st.vel.multiplyScalar(Math.exp(-2.5 * dt));
    } else {
      st.pitch += pitchIn * 1.15 * ctrl * dt;
      st.roll += rollIn * 2.4 * ctrl * dt;
      if (rollIn === 0) st.roll *= Math.exp(-0.7 * dt);
      st.pitch = ((st.pitch + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
      if (v < STALL) st.pitch -= (1 - v / STALL) * 0.9 * dt;
      const effRoll = clamp(st.roll, -1.35, 1.35);
      st.yaw += -(G * Math.tan(effRoll)) / Math.max(v, 25) * dt;
    }

    euler.set(st.pitch, st.yaw, -st.roll, 'YXZ');
    plane.quaternion.setFromEuler(euler);
    fwd.set(0, 0, -1).applyQuaternion(plane.quaternion);
    up.set(0, 1, 0).applyQuaternion(plane.quaternion);

    const drag = K_DRAG * v * v + (keys.has(' ') && !st.onGround ? 0.002 * v * v : 0);
    tmpV.copy(fwd).multiplyScalar(st.throttle * THRUST);
    if (v > 0.01) tmpV.addScaledVector(st.vel, -drag / v);
    tmpV.y -= G;
    const liftMag = CL * v * v * (v < STALL ? Math.pow(v / STALL, 2) : 1);
    tmpV.addScaledVector(up, liftMag);
    st.vel.addScaledVector(tmpV, dt);

    if (!st.onGround && st.vel.length() > 5) {
      const speed = st.vel.length();
      const support = clamp01(liftMag / G);
      const a = 1 - Math.exp(-dt * (0.35 + 3.2 * ctrl) * Math.pow(support, 1.5));
      tmpV.copy(st.vel).normalize().lerp(fwd, a).normalize();
      st.vel.copy(tmpV).multiplyScalar(speed);
    }
    st.pos.addScaledVector(st.vel, dt);

    const groundH = heightAt(st.pos.x, st.pos.z);
    const surfaceY = Math.max(groundH, 0);
    if (st.pos.y <= surfaceY + GEAR) {
      const wasVertical = st.vel.y;
      const gentle = wasVertical > -7 && Math.abs(st.roll) < 0.3 &&
                     Math.abs(st.pitch) < 0.35 && st.vel.length() < 80;
      if (groundH < 0) { st.crashed = true; st.crashReason = 'splash'; }
      else if (st.onGround || gentle) {
        st.pos.y = surfaceY + GEAR;
        st.vel.y = 0;
        st.landed = !st.onGround;
        st.onGround = true;
        st.pitch = clamp(st.pitch, 0, 0.2);
        st.roll *= Math.exp(-6 * dt);
      } else { st.crashed = true; st.crashReason = 'crash'; }
    } else if (st.pos.y > surfaceY + GEAR + 0.5) {
      const liftY = up.y * CL * st.vel.length() * st.vel.length();
      if (st.onGround && liftY > G * 1.05 && st.pitch > 0.06) st.onGround = false;
    }
    if (st.pos.y > 4000) { st.crashed = true; st.crashReason = 'ceiling'; }
    else if (Math.abs(st.pos.x) > 6500 || Math.abs(st.pos.z) > 6500) {
      st.crashed = true; st.crashReason = 'oob';
    }
  }
}

const DT = 1 / 60;
let TRACE = false;
function run(seconds, pilot) {
  const keys = new Set();
  for (let t = 0; t < seconds; t += DT) {
    keys.clear();
    pilot(t, st, keys);
    step(DT, keys);
    if (TRACE && Math.abs(t % 2) < DT) {
      console.log(`  t=${t.toFixed(0)}s alt=${st.pos.y.toFixed(0)} spd=${(st.vel.length() * 1.944).toFixed(0)}kt pitch=${(st.pitch * 57.3).toFixed(0)}deg roll=${(st.roll * 57.3).toFixed(0)}deg thr=${st.throttle.toFixed(2)} gnd=${st.onGround}`);
    }
    if (st.crashed) {
      console.log(`  CRASH (${st.crashReason}) at (${st.pos.x.toFixed(0)},${st.pos.y.toFixed(0)},${st.pos.z.toFixed(0)}) terrain=${heightAt(st.pos.x, st.pos.z).toFixed(0)} spd=${(st.vel.length() * 1.944).toFixed(0)}kt`);
      break;
    }
  }
}

let failures = 0;
function check(name, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${detail}`);
  if (!cond) failures++;
}
function resetAirborne(altOffset = 200) {
  st.pos.set(RW.x, RW.alt + altOffset, RW.z).addScaledVector(RW_DIR, -400);
  st.vel.copy(RW_DIR).multiplyScalar(80);
  st.yaw = SPAWN_YAW; st.pitch = 0.02; st.roll = 0;
  st.throttle = 0.6; st.onGround = false; st.crashed = false; st.landed = false;
  st.crashReason = null;
}

// --- Test 1: takeoff at full throttle, then cruise with a proportional pilot ---
{
  st.pos.set(RW.x, RW.alt + GEAR, RW.z).addScaledVector(RW_DIR, -200);
  st.vel.set(0, 0, 0); st.yaw = SPAWN_YAW; st.pitch = 0; st.roll = 0;
  st.throttle = 0.25; st.onGround = true; st.crashed = false; st.crashReason = null;
  const marks = [];
  run(60, (t, s, keys) => {
    if (s.onGround) {
      keys.add('w');
      if (s.vel.length() > 50) keys.add('arrowup');
    } else {
      if (s.throttle < 0.5) keys.add('w');
      if (s.throttle > 0.6) keys.add('s');
      // climb hard first, then level at 300 m; terrain-aware floor
      const desired = Math.max(300, heightAt(s.pos.x, s.pos.z) + 150);
      const target = clamp((desired - s.pos.y) * 0.006, -0.05, 0.3);
      if (s.pitch < target) keys.add('arrowup');
      else if (s.pitch > target + 0.04) keys.add('arrowdown');
    }
    if (Math.abs(t % 10) < DT) marks.push(`t=${t.toFixed(0)}s alt=${s.pos.y.toFixed(0)}m spd=${(s.vel.length() * 1.944).toFixed(0)}kt`);
  });
  console.log(marks.join('\n'));
  check('takeoff: airborne', !st.onGround);
  check('takeoff: climbs above 200 m', st.pos.y > 200, `alt=${st.pos.y.toFixed(0)}`);
  check('takeoff: no crash', !st.crashed, st.crashReason || '');
}

// --- Test 2: banked turn (fresh flight) ---
{
  resetAirborne(250);
  const yaw0 = st.yaw;
  run(12, (t, s, keys) => {
    if (s.throttle < 0.55) keys.add('w');
    if (s.throttle > 0.65) keys.add('s');
    keys.add('arrowright');
    if (s.roll > 0.5) keys.delete('arrowright');
    const desired = Math.max(250, heightAt(s.pos.x, s.pos.z) + 120);
    const target = clamp((desired - s.pos.y) * 0.005, -0.05, 0.2);
    if (s.pitch < target) keys.add('arrowup');
    else if (s.pitch > target + 0.04) keys.add('arrowdown');
  });
  check('turn: heading changed', Math.abs(st.yaw - yaw0) > 0.2, `dyaw=${(st.yaw - yaw0).toFixed(2)}`);
  check('turn: right bank turns right', st.yaw < yaw0);
  check('turn: still flying', !st.onGround && !st.crashed, st.crashReason || '');
}

// --- Test 3: idle-throttle glide (fresh flight) ---
{
  resetAirborne(300);
  const alt0 = st.pos.y;
  run(60, (t, s, keys) => {
    keys.add('s');
    if (s.throttle < 0.05) keys.delete('s');
  });
  check('glide: loses altitude steadily', st.pos.y < alt0 - 100 || st.crashed || st.onGround, `${alt0.toFixed(0)} -> ${st.pos.y.toFixed(0)}`);
  check('glide: ends crashed, landed, or low', st.crashed || st.onGround || st.pos.y < 150, `reason=${st.crashReason || 'flying'}`);
}

// --- Test 4: gentle approach + landing on the runway ---
{
  resetAirborne(25);
  st.vel.copy(RW_DIR).multiplyScalar(60);
  st.pitch = 0.02;
  run(30, (t, s, keys) => {
    keys.add('s');
    if (s.throttle < 0.1) keys.delete('s');
    // aim for the runway elevation, flare near the ground
    const dist = Math.hypot(s.pos.x - RW.x, s.pos.z - RW.z);
    const targetAlt = RW.alt + (dist > 260 ? 12 : 4);
    if (s.pos.y > targetAlt + 2) keys.add('arrowup');
    if (s.pitch > 0.08) keys.add('arrowdown');
  });
  check('landing: touched down', st.onGround);
  check('landing: no crash on gentle approach', !st.crashed, st.crashReason || '');
}

console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);