import * as THREE from 'three';

// ---------- Scene setup ----------
const container = document.getElementById('game');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf7f3e8);
scene.fog = new THREE.Fog(0xf7f3e8, 30, 75);

const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 200);
camera.position.set(0, 4.2, 9);
camera.lookAt(0, 1.2, 0);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
container.appendChild(renderer.domElement);

const ambient = new THREE.AmbientLight(0xffffff, 0.9);
scene.add(ambient);
const dir = new THREE.DirectionalLight(0xffffff, 1.2);
dir.position.set(4, 10, 6);
scene.add(dir);

// ---------- Ground ----------
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(300, 30),
  new THREE.MeshLambertMaterial({ color: 0xefe9d8 })
);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);

const lineGeo = new THREE.BoxGeometry(300, 0.12, 0.12);
const lineMat = new THREE.MeshBasicMaterial({ color: 0x3d3d3d });
const groundLine = new THREE.Mesh(lineGeo, lineMat);
groundLine.position.y = 0.06;
scene.add(groundLine);

// Scrolling dashed ground markers
const dashes = [];
const dashGeo = new THREE.BoxGeometry(2.2, 0.04, 0.18);
for (let i = 0; i < 30; i++) {
  const d = new THREE.Mesh(dashGeo, new THREE.MeshBasicMaterial({ color: 0xc9c2ae }));
  d.position.set(-60 + i * 4, 0.02, 0.8);
  scene.add(d);
  dashes.push(d);
}

// Decorative background hills
const hillMat = new THREE.MeshLambertMaterial({ color: 0xe2dcc8 });
const hills = [];
for (let i = 0; i < 8; i++) {
  const hill = new THREE.Mesh(new THREE.SphereGeometry(3 + Math.random() * 3, 16, 12), hillMat);
  hill.scale.y = 0.35;
  hill.position.set(-70 + i * 20 + Math.random() * 8, 0, -14 - Math.random() * 6);
  scene.add(hill);
  hills.push(hill);
}

// ---------- Dino (built from boxes/spheres) ----------
function buildDino() {
  const g = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color: 0x4a7c3a });
  const bellyMat = new THREE.MeshLambertMaterial({ color: 0xd8e6c0 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.9, 0.7), mat);
  body.position.set(0, 1.0, 0);
  g.add(body);

  const belly = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.4, 0.72), bellyMat);
  belly.position.set(0.05, 0.78, 0);
  g.add(belly);

  const neck = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.7, 0.4), mat);
  neck.position.set(0.7, 1.55, 0);
  neck.rotation.z = -0.35;
  g.add(neck);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.45, 0.45), mat);
  head.position.set(1.05, 1.95, 0);
  g.add(head);

  const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.16, 0.38), bellyMat);
  jaw.position.set(1.12, 1.72, 0);
  g.add(jaw);

  // Eyes
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const pupilMat = new THREE.MeshBasicMaterial({ color: 0x222222 });
  for (const z of [0.24, -0.24]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 8), eyeMat);
    eye.position.set(1.22, 2.08, z);
    g.add(eye);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 6), pupilMat);
    pupil.position.set(1.30, 2.08, z);
    g.add(pupil);
  }

  // Tail
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.28, 1.3, 8), mat);
  tail.rotation.z = Math.PI / 2 + 0.25;
  tail.position.set(-1.15, 1.05, 0);
  g.add(tail);

  // Legs
  const legGeo = new THREE.BoxGeometry(0.28, 0.75, 0.3);
  const legL = new THREE.Mesh(legGeo, mat);
  legL.position.set(0.3, 0.38, 0.18);
  const legR = new THREE.Mesh(legGeo, mat);
  legR.position.set(0.3, 0.38, -0.18);
  g.add(legL, legR);

  // Tiny arms
  const armGeo = new THREE.BoxGeometry(0.35, 0.14, 0.14);
  const armL = new THREE.Mesh(armGeo, mat);
  armL.position.set(0.65, 0.95, 0.3);
  const armR = new THREE.Mesh(armGeo, mat);
  armR.position.set(0.65, 0.95, -0.3);
  g.add(armL, armR);

  // Spines
  const spineGeo = new THREE.ConeGeometry(0.09, 0.3, 4);
  for (let i = 0; i < 4; i++) {
    const s = new THREE.Mesh(spineGeo, mat);
    s.position.set(0.5 - i * 0.38, 1.52, 0);
    g.add(s);
  }

  g.userData = { legL, legR, head, neck, body };
  return g;
}

const dino = buildDino();
scene.add(dino);

// ---------- Obstacles ----------
const cactusMat = new THREE.MeshLambertMaterial({ color: 0x3e7c4f });
function buildCactus(scale = 1) {
  const g = new THREE.Group();
  const main = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.0 * scale, 0.35), cactusMat);
  main.position.y = 0.5 * scale;
  g.add(main);
  const armGeo = new THREE.BoxGeometry(0.18, 0.45 * scale, 0.18);
  const armL = new THREE.Mesh(armGeo, cactusMat);
  armL.position.set(-0.28, 0.55 * scale, 0);
  const armL2 = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.18, 0.18), cactusMat);
  armL2.position.set(-0.22, 0.38 * scale, 0);
  const armR = new THREE.Mesh(armGeo, cactusMat);
  armR.position.set(0.28, 0.7 * scale, 0);
  const armR2 = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.18, 0.18), cactusMat);
  armR2.position.set(0.22, 0.5 * scale, 0);
  g.add(armL, armL2, armR, armR2);
  return g;
}

const birdMat = new THREE.MeshLambertMaterial({ color: 0x5a5a5a });
function buildBird() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.3, 0.25), birdMat);
  g.add(body);
  const wingL = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.08, 0.35), birdMat);
  wingL.position.z = 0.3;
  const wingR = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.08, 0.35), birdMat);
  wingR.position.z = -0.3;
  g.add(wingL, wingR);
  g.userData = { wingL, wingR };
  return g;
}

const obstacles = []; // { mesh, type, halfW, halfH }
const obstaclesGroup = new THREE.Group();
scene.add(obstaclesGroup);

function spawnObstacle(x) {
  const isBird = Math.random() < 0.3;
  let mesh, halfW, halfH, baseY;
  if (isBird) {
    mesh = buildBird();
    baseY = 1.55; // flies at head height
    halfW = 0.4; halfH = 0.35;
  } else {
    const scale = 0.8 + Math.random() * 0.7;
    mesh = buildCactus(scale);
    baseY = 0;
    halfW = 0.35 * scale; halfH = 0.5 * scale;
  }
  mesh.position.set(x, baseY, 0);
  obstaclesGroup.add(mesh);
  obstacles.push({ mesh, type: isBird ? 'bird' : 'cactus', halfW, halfH, centerY: baseY + (isBird ? 0 : halfH) });
}

// ---------- Game state ----------
const state = {
  running: false,
  over: false,
  speed: 8,
  targetSpeed: 8,
  distance: 0,
  score: 0,
  best: parseInt(localStorage.getItem('dino-best') || '0', 10),
  vy: 0,
  jumping: false,
  ducking: false,
  duckTimer: 0,
  spawnTimer: 0,
  elapsed: 0,
};

const scoreEl = document.getElementById('score');
const bestEl = document.getElementById('best');
const overlay = document.getElementById('overlay');
const statusEl = document.getElementById('status');
bestEl.textContent = 'BEST ' + state.best;

function reset() {
  for (const o of obstacles) obstaclesGroup.remove(o.mesh);
  obstacles.length = 0;
  dino.position.set(0, 0, 0);
  dino.scale.set(1, 1, 1);
  state.speed = 8; state.targetSpeed = 8;
  state.distance = 0; state.score = 0;
  state.vy = 0; state.jumping = false; state.ducking = false;
  state.spawnTimer = 1.2; state.elapsed = 0;
  state.over = false;
  overlay.classList.add('hidden');
  state.running = true;
}

function gameOver() {
  state.running = false;
  state.over = true;
  state.best = Math.max(state.best, state.score);
  localStorage.setItem('dino-best', String(state.best));
  bestEl.textContent = 'BEST ' + state.best;
  statusEl.textContent = `Game over — score ${state.score}`;
  overlay.classList.remove('hidden');
}

function jump() {
  if (!state.running) { reset(); return; }
  if (!state.jumping) {
    state.vy = 7.5;
    state.jumping = true;
  }
}

function duck(start) {
  if (!state.running) return;
  state.ducking = start;
}

addEventListener('keydown', (e) => {
  if (e.code === 'Space' || e.code === 'ArrowUp') {
    e.preventDefault();
    if (state.over) { reset(); return; }
    jump();
  } else if (e.code === 'ArrowDown' || e.code === 'KeyS') {
    e.preventDefault();
    duck(true);
  }
});
addEventListener('keyup', (e) => {
  if (e.code === 'ArrowDown' || e.code === 'KeyS') duck(false);
});

// Touch / click support
let touchStartY = null;
addEventListener('pointerdown', (e) => {
  if (e.target.closest('#restart-btn')) return;
  if (state.over) { reset(); return; }
  touchStartY = e.clientY;
});
addEventListener('pointerup', (e) => {
  if (state.over) return;
  if (touchStartY !== null && e.clientY - touchStartY > 30) { /* swipe down */ return; }
  jump();
  touchStartY = null;
});
document.getElementById('restart-btn').addEventListener('click', () => reset());

// ---------- Collision (2D box approx in x-y) ----------
function checkCollision() {
  const dinoHalfW = 0.75;
  const sy = dino.scale.y;
  const dinoHalfH = 0.85 * sy;
  const dinoY = dino.position.y + 0.85 * sy;
  for (const o of obstacles) {
    const dx = Math.abs(o.mesh.position.x - dino.position.x);
    if (dx > dinoHalfW + o.halfW) continue;
    const dy = Math.abs(o.centerY - dinoY);
    if (dy < dinoHalfH + o.halfH) return true;
  }
  return false;
}

// ---------- Loop ----------
const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);

  if (state.running) {
    state.elapsed += dt;
    // difficulty ramp
    state.targetSpeed = 8 + Math.min(state.distance * 0.004, 7);
    state.speed += (state.targetSpeed - state.speed) * dt * 0.5;
    state.distance += state.speed * dt;
    state.score = Math.floor(state.distance / 10);
    scoreEl.textContent = String(state.score);

    // Gravity / jump
    if (state.jumping) {
      state.vy -= 22 * dt;
      dino.position.y += state.vy * dt;
      if (dino.position.y <= 0) {
        dino.position.y = 0;
        state.jumping = false;
        state.vy = 0;
      }
    }

    // Duck scale
    const targetScale = state.ducking ? 0.55 : 1;
    dino.scale.y += (targetScale - dino.scale.y) * Math.min(1, dt * 15);
    dino.scale.x = 1 + (1 - dino.scale.y) * 0.5;

    // Leg animation
    const t = state.elapsed * (state.speed * 1.6);
    const u = dino.userData;
    u.legL.rotation.x = Math.sin(t) * 0.9;
    u.legR.rotation.x = Math.sin(t + Math.PI) * 0.9;
    if (!state.jumping) dino.position.y += Math.abs(Math.sin(t)) * 0.04;

    // Spawn
    state.spawnTimer -= dt;
    if (state.spawnTimer <= 0) {
      spawnObstacle(28);
      const base = Math.max(0.75, 1.9 - state.distance * 0.0008);
      state.spawnTimer = base * (0.7 + Math.random() * 0.8);
    }

    // Move obstacles
    for (let i = obstacles.length - 1; i >= 0; i--) {
      const o = obstacles[i];
      o.mesh.position.x -= state.speed * dt;
      if (o.type === 'bird') {
        const w = o.mesh.userData;
        const flap = Math.sin(state.elapsed * 14) * 0.7;
        w.wingL.rotation.z = flap; w.wingR.rotation.z = -flap;
      }
      if (o.mesh.position.x < -12) {
        obstaclesGroup.remove(o.mesh);
        obstacles.splice(i, 1);
      }
    }

    // Scroll ground dashes & hills
    for (const d of dashes) {
      d.position.x -= state.speed * dt;
      if (d.position.x < -60) d.position.x += 120;
    }
    for (const h of hills) {
      h.position.x -= state.speed * dt * 0.25;
      if (h.position.x < -85) h.position.x += 160;
    }

    if (checkCollision()) gameOver();
  }

  renderer.render(scene, camera);
}
animate();

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
