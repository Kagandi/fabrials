// carsim — entry point: renderer, input, fixed-step physics loop, chase cam,
// lap timing, and wiring everything together.

import * as THREE from 'three';
import { buildTrack, LapTracker } from './track.js';
import { buildWorld } from './world.js';
import { Car } from './car.js';
import { SkidMarks } from './fx.js';
import { Hud, formatMs } from './hud.js';
import { EngineAudio } from './audio.js';

// --- renderer ----------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.1, 2000);

// --- world ---------------------------------------------------------------------
const track = buildTrack(scene);
const world = buildWorld(scene, track);
const skids = new SkidMarks(scene);
const car = new Car();
car.reset(track.startPose);
scene.add(car.mesh);

const hud = new Hud();
const audio = new EngineAudio();

// --- input ---------------------------------------------------------------------
const keys = new Set();
window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
    e.preventDefault();
  }
  if (e.repeat) return;
  keys.add(e.code);
  if (e.code === 'KeyR') {
    car.reset(track.startPose);
    laps.reset();
    hud.toast('reset');
  }
  if (e.code === 'KeyM') {
    hud.setSound(audio.toggle());
    hud.toast(audio.enabled ? '🔊 sound on' : '🔇 sound off', 1);
  }
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

const input = { throttle: 0, brake: 0, steerLeft: false, steerRight: false, handbrake: false };
function readInput() {
  input.throttle = keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0;
  input.brake = keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0;
  input.steerLeft = keys.has('KeyA') || keys.has('ArrowLeft');
  input.steerRight = keys.has('KeyD') || keys.has('ArrowRight');
  input.handbrake = keys.has('Space');
}

// --- lap timing -------------------------------------------------------------------
const laps = new LapTracker(track);
laps.onLap = (ms) => hud.toast(`lap ${laps.count} — ${formatMs(ms)}`, 2.5);

// --- chase camera -------------------------------------------------------------------
const camPos = new THREE.Vector3();
const camLook = new THREE.Vector3();
let camInitialized = false;

function updateCamera(dt) {
  const fwd = new THREE.Vector3(Math.sin(car.heading), 0, Math.cos(car.heading));
  const speed01 = Math.min(Math.abs(car.vf) / 56, 1);
  const dist = 8.5 + speed01 * 3.5;
  const height = 3.6 + speed01 * 0.8;

  const desired = new THREE.Vector3(
    car.pos.x - fwd.x * dist,
    height,
    car.pos.y - fwd.z * dist
  );

  if (!camInitialized) {
    camPos.copy(desired);
    camLook.set(car.pos.x, 1.2, car.pos.y);
    camInitialized = true;
  }
  const k = 1 - Math.exp(-5 * dt);
  camPos.lerp(desired, k);
  camLook.lerp(new THREE.Vector3(car.pos.x + fwd.x * 3, 1.4, car.pos.y + fwd.z * 3), k);
  camera.position.copy(camPos);
  camera.lookAt(camLook);

  const targetFov = 68 + speed01 * 12;
  if (Math.abs(camera.fov - targetFov) > 0.1) {
    camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, k);
    camera.updateProjectionMatrix();
  }
}

// --- resize ----------------------------------------------------------------------------
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// --- main loop ----------------------------------------------------------------------------
const PHYS_DT = 1 / 120;
let accumulator = 0;
let lastTime = performance.now();
let skidCooldown = 0;
const wheelL = new THREE.Vector2();
const wheelR = new THREE.Vector2();

function frame(now) {
  requestAnimationFrame(frame);

  let dt = (now - lastTime) / 1000;
  lastTime = now;
  dt = Math.min(dt, 0.1); // avoid spiral of death after tab-away

  readInput();

  // fixed-step physics
  accumulator += dt;
  let steps = 0;
  while (accumulator >= PHYS_DT && steps < 10) {
    const prev = { x: car.pos.x, y: car.pos.y };
    car.step(PHYS_DT, input, track);
    const near = laps.update(prev, car.pos);

    // skid marks while drifting
    skidCooldown -= PHYS_DT;
    if (car.driftAmount > 0.25 && skidCooldown <= 0) {
      skidCooldown = 0.045;
      car.rearWheelPos(wheelL, wheelR);
      skids.emit(wheelL.x, wheelL.y, wheelR.x, wheelR.y, car.heading);
    }

    accumulator -= PHYS_DT;
    steps++;

    // far-off-track warning uses the last physics sample
    hud.setWarn(near.dist > track.halfWidth + 25);
  }

  // visuals
  car.updateMesh(dt);
  skids.update(dt);
  updateCamera(dt);
  world.updateShadowCenter(car.pos.x, car.pos.y);

  hud.updateSpeed(car.speedKmh, car.gear);
  hud.updateLap(
    laps.count,
    performance.now() - laps.lapStart,
    laps.last,
    laps.best
  );
  audio.update(Math.min(Math.abs(car.vf) / 56, 1), input.throttle, car.offRoad);

  renderer.render(scene, camera);
}

hud.toast('hold W to drive ✈️🏎️', 4);
requestAnimationFrame(frame);