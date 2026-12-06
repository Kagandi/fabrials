// main.js — entry point: renderer, scene, camera, physics, input, state machine
// and the render loop for the 3D dino runner.
import * as THREE from 'three';
import { createWorld } from './world.js';
import { createDino } from './dino.js';
import { createObstacles } from './obstacles.js';
import { createAudio } from './audio.js';

// ---- tuning ----------------------------------------------------------------
const GRAVITY = 60;
const FAST_FALL = 135;      // extra gravity while diving
const JUMP_VELOCITY = 19;
const BASE_SPEED = 13;       // world units / s at the start
const MAX_SPEED = 32;
const SPEED_RAMP = 0.45;     // +units/s every second
const SCORE_MULT = 2;         // score gained per unit of distance
const MILESTONE = 100;       // ding + flash every N points

const DINO_HEIGHT = 1.5;
const DUCK_HEIGHT = 0.9;

// ---- renderer ----------------------------------------------------------------
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;

// ---- scene & camera -------------------------------------------------------------
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.1, 1200);
const CAM_BASE = new THREE.Vector3(0, 4.1, 8.2);
const CAM_LOOK = new THREE.Vector3(0, 1.25, -7);
const camLook = new THREE.Vector3().copy(CAM_LOOK);
camera.position.copy(CAM_BASE);
camera.lookAt(camLook);

// ---- actors ----------------------------------------------------------------------
const world = createWorld(scene);
const dino = createDino();
dino.group.position.set(0, 0, 0);
scene.add(dino.group);
const obstacles = createObstacles(scene);
const audio = createAudio();

// ---- game state -------------------------------------------------------------------
const State = { READY: 'ready', RUNNING: 'running', OVER: 'over' };
let state = State.READY;

let score = 0;
let highScore = Number(localStorage.getItem('dino3d.high') || 0);
let speed = BASE_SPEED;
let elapsed = 0;

let y = 0;          // dino feet height
let vy = 0;        // vertical velocity
let onGround = true;
let ducking = false;
let lastMilestone = 0;
let shake = 0;
let overTimer = 0;  // lockout so you don't instantly restart

// ---- DOM refs --------------------------------------------------------------------
const scoreEl = document.getElementById('score');
const hiEl = document.getElementById('hiscore');
const startScreen = document.getElementById('start-screen');
const gameoverScreen = document.getElementById('gameover-screen');
const finalScoreEl = document.getElementById('final-score');
const newBestEl = document.getElementById('new-best');
const speedbarEl = document.querySelector('#speedbar > i');
const muteBtn = document.getElementById('mute');

// a little ASCII dino on the start screen
const DINO_ASCII = String.raw`      __
     / _)
  .-'/ /
 /  / /
/  /_/
\_____\
|_|_|_|`;
document.getElementById('dino-ascii').textContent = DINO_ASCII;

// ---- state transitions ----------------------------------------------------------------
function startGame() {
  state = State.RUNNING;
  score = 0;
  elapsed = 0;
  speed = BASE_SPEED;
  y = 0;
  vy = 0;
  onGround = true;
  ducking = false;
  lastMilestone = 0;
  shake = 0;
  obstacles.reset();
  startScreen.classList.add('hidden');
  gameoverScreen.classList.add('hidden');
  newBestEl.style.display = 'none';
  audio.unlock();
}

function gameOver() {
  state = State.OVER;
  overTimer = 0.6;
  shake = 1;
  audio.gameOver();
  if (Math.floor(score) > highScore) {
    highScore = Math.floor(score);
    localStorage.setItem('dino3d.high', String(highScore));
    newBestEl.style.display = 'block';
  }
  finalScoreEl.textContent = String(Math.floor(score)).padStart(5, '0');
  gameoverScreen.classList.remove('hidden');
}

function primaryAction() {
  audio.unlock();
  if (state === State.READY) {
    startGame();
  } else if (state === State.RUNNING) {
    jump();
  } else if (state === State.OVER && overTimer <= 0) {
    startGame();
  }
}

function jump() {
  if (!onGround) return;
  vy = JUMP_VELOCITY;
  onGround = false;
  audio.jump();
}

// ---- input --------------------------------------------------------------------------------
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  switch (e.code) {
    case 'Space':
    case 'ArrowUp':
    case 'KeyW':
      e.preventDefault();
      primaryAction();
      break;
    case 'ArrowDown':
    case 'KeyS':
      e.preventDefault();
      ducking = true;
      break;
    case 'KeyR':
      if (state !== State.READY) startGame();
      break;
    case 'KeyM':
      setMute(!audio.muted);
      break;
  }
});

window.addEventListener('keyup', (e) => {
  switch (e.code) {
    case 'ArrowDown':
    case 'KeyS':
      ducking = false;
      break;
  }
});

// pointer: tap/click = jump; drag down = duck
let pointerStartY = 0;
let pointerDucking = false;
canvas.addEventListener('pointerdown', (e) => {
  pointerStartY = e.clientY;
  pointerDucking = false;
  primaryAction();
});
canvas.addEventListener('pointermove', (e) => {
  if (e.buttons > 0 || e.pointerType === 'touch') {
    if (e.clientY - pointerStartY > 28) {
      ducking = true;
      pointerDucking = true;
    }
  }
});
canvas.addEventListener('pointerup', () => {
  if (pointerDucking) {
    ducking = false;
    pointerDucking = false;
  }
});

// touch: swipe down to duck, tap to jump
let touchStartY = 0;
canvas.addEventListener('touchstart', (e) => {
  touchStartY = e.touches[0].clientY;
}, { passive: true });
canvas.addEventListener('touchmove', (e) => {
  if (e.touches[0].clientY - touchStartY > 28) {
    ducking = true;
  }
}, { passive: true });
canvas.addEventListener('touchend', () => {
  ducking = false;
}, { passive: true });

function setMute(m) {
  audio.muted = m;
  muteBtn.innerHTML = m ? '&#128263;' : '&#128266;';
  muteBtn.style.opacity = m ? 0.5 : 1;
}
muteBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setMute(!audio.muted);
});

// ---- physics & simulation -----------------------------------------------------------------
function stepPhysics(dt) {
  // variable gravity: dive faster when ducking in the air
  const g = (!onGround && ducking) ? FAST_FALL : GRAVITY;
  vy -= g * dt;
  y += vy * dt;

  if (y <= 0) {
    if (!onGround && vy < -8) shake = Math.min(1, shake + 0.35); // landing thump
    y = 0;
    vy = 0;
    onGround = true;
  } else {
    onGround = false;
  }
  dino.group.position.y = y;
}

function updateSpeed(dt) {
  elapsed += dt;
  speed = Math.min(MAX_SPEED, BASE_SPEED + elapsed * SPEED_RAMP);
  score += speed * dt * SCORE_MULT;

  const m = Math.floor(score / MILESTONE);
  if (m > lastMilestone) {
    lastMilestone = m;
    audio.milestone();
    flashScore();
  }
}

let flashT = 0;
function flashScore() {
  flashT = 0.6;
  scoreEl.parentElement.classList.add('blink');
}

// ---- camera ----------------------------------------------------------------------------------
function updateCamera(dt) {
  // gentle vertical follow so a high jump stays in frame
  const targetY = CAM_BASE.y + y * 0.22;
  camera.position.y += (targetY - camera.position.y) * Math.min(1, dt * 5);
  camera.position.x += (0 - camera.position.x) * Math.min(1, dt * 5);
  camera.position.z += (CAM_BASE.z - camera.position.z) * Math.min(1, dt * 5);

  camLook.y += ((CAM_LOOK.y + y * 0.3) - camLook.y) * Math.min(1, dt * 5);

  // collision shake
  if (shake > 0) {
    const s = shake * 0.35;
    camera.position.x += (Math.random() - 0.5) * s;
    camera.position.y += (Math.random() - 0.5) * s;
    shake = Math.max(0, shake - dt * 2.2);
  }

  camera.lookAt(camLook);
}

// ---- UI ------------------------------------------------------------------------------------------
function updateUI(dt) {
  scoreEl.textContent = String(Math.floor(score)).padStart(5, '0');
  hiEl.textContent = String(Math.floor(highScore)).padStart(5, '0');
  const frac = (speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED);
  speedbarEl.style.width = (15 + frac * 85) + '%';

  if (flashT > 0) {
    flashT -= dt;
    if (flashT <= 0) scoreEl.parentElement.classList.remove('blink');
  }
}

// ---- main loop ----------------------------------------------------------------------------------------
const clock = new THREE.Clock();
function loop() {
  requestAnimationFrame(loop);
  let dt = clock.getDelta();
  dt = Math.min(dt, 1 / 20); // clamp after tab switches

  if (state === State.RUNNING) {
    updateSpeed(dt);
    stepPhysics(dt);
  } else if (state === State.OVER) {
    overTimer -= dt;
    // let the dino settle on the ground
    y = Math.max(0, y + vy * dt);
    vy -= GRAVITY * dt;
    if (y <= 0) { y = 0; vy = 0; }
    dino.group.position.y = y;
  }

  const st = {
    speed,
    moving: state === State.RUNNING,
    onGround,
    ducking,
    dead: state === State.OVER,
    vy,
  };
  dino.update(dt, st);

  const runSpeed = state === State.RUNNING ? speed : 0;
  obstacles.update(dt, speed, state === State.RUNNING);
  world.update(dt, runSpeed);

  if (state === State.RUNNING && obstacles.checkCollision({ y, height: ducking ? DUCK_HEIGHT : DINO_HEIGHT })) {
    gameOver();
  }

  updateCamera(dt);
  updateUI(dt);
  renderer.render(scene, camera);
}

// ---- resize ---------------------------------------------------------------------------------------------
function onResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', onResize);

// ---- go -----------------------------------------------------------------------------------------------
hiEl.textContent = String(Math.floor(highScore)).padStart(5, '0');
loop();