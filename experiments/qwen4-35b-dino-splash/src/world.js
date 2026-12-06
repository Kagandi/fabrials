// world.js — sky, ground, clouds, lighting and atmosphere.
import * as THREE from 'three';

// ---- palette -------------------------------------------------------------
const SKY_TOP = 0x4aa8e0;   // zenith
const SKY_BOT = 0xbfe6f5;   // horizon haze
const GROUND_SAND = '#e9c893';
const GROUND_SAND_DARK = '#d8b276';
const GROUND_LINE = '#8a6b3f';

/** Build a vertical-gradient canvas texture (used for the sky dome). */
function makeSkyTexture() {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0.0, '#3f9fdb');
  g.addColorStop(0.55, '#8fc9ec');
  g.addColorStop(1.0, '#d7eef7');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 16, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Build a tileable desert-ground canvas texture with the classic horizon line. */
function makeGroundTexture() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d');

  // base sand
  ctx.fillStyle = GROUND_SAND;
  ctx.fillRect(0, 0, S, S);

  // subtle darker patches
  ctx.fillStyle = GROUND_SAND_DARK;
  for (let i = 0; i < 40; i++) {
    const x = Math.random() * S;
    const y = Math.random() * S;
    const r = 4 + Math.random() * 10;
    ctx.globalAlpha = 0.25;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // speckles / pebbles
  ctx.fillStyle = GROUND_LINE;
  for (let i = 0; i < 90; i++) {
    const x = Math.random() * S;
    const y = Math.random() * S;
    const s = 1 + Math.random() * 2.5;
    ctx.globalAlpha = 0.35 + Math.random() * 0.4;
    ctx.fillRect(x, y, s, s);
  }
  ctx.globalAlpha = 1;

  // the signature horizon line near the top of the tile
  ctx.strokeStyle = GROUND_LINE;
  ctx.lineWidth = 3;
  ctx.globalAlpha = 0.65;
  ctx.beginPath();
  ctx.moveTo(0, 26);
  ctx.lineTo(S, 26);
  ctx.stroke();
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** A chunky low-poly cloud: a few overlapping flat-shaded spheres. */
function makeCloud(material) {
  const cloud = new THREE.Group();
  const puffGeo = new THREE.IcosahedronGeometry(1, 1);
  const puffs = 4 + Math.floor(Math.random() * 3);
  for (let i = 0; i < puffs; i++) {
    const m = new THREE.Mesh(puffGeo, material);
    const s = 0.6 + Math.random() * 0.9;
    m.position.set((i - puffs / 2) * 0.9 + Math.random() * 0.4, Math.random() * 0.3, Math.random() * 0.5);
    m.scale.set(s * 1.3, s * 0.8, s);
    cloud.add(m);
  }
  return cloud;
}

/**
 * Create the whole environment attached to `scene`.
 * Returns an object with per-frame `update` and helpers.
 */
export function createWorld(scene) {
  const world = new THREE.Group();
  scene.add(world);

  // ---- atmosphere ---------------------------------------------------------
  scene.fog = new THREE.Fog(0xbfe6f5, 60, 220);

  // sky dome (rendered from the inside)
  const skyTex = makeSkyTexture();
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(400, 24, 16),
    new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false, depthWrite: false })
  );
  world.add(sky);

  // ---- lights -------------------------------------------------------------
  const hemi = new THREE.HemisphereLight(0xffffff, 0xd8b276, 0.85);
  scene.add(hemi);

  const ambient = new THREE.AmbientLight(0xffffff, 0.35);
  scene.add(ambient);

  const sun = new THREE.DirectionalLight(0xfff2d6, 1.55);
  sun.position.set(-18, 26, 12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 120;
  const d = 40;
  sun.shadow.camera.left = -d;
  sun.shadow.camera.right = d;
  sun.shadow.camera.top = d;
  sun.shadow.camera.bottom = -d;
  sun.shadow.bias = -0.0005;
  scene.add(sun);
  scene.add(sun.target); // target follows the dino below

  // ---- ground -------------------------------------------------------------
  const groundTex = makeGroundTexture();
  groundTex.repeat.set(24, 48);
  const groundMat = new THREE.MeshLambertMaterial({ map: groundTex });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 1200), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, 0, -300);
  ground.receiveShadow = true;
  world.add(ground);

  // a slightly raised "track" strip so the running lane reads clearly
  const trackTex = groundTex.clone();
  trackTex.needsUpdate = true;
  trackTex.repeat.set(6, 60);
  const track = new THREE.Mesh(
    new THREE.PlaneGeometry(9, 1200),
    new THREE.MeshLambertMaterial({ map: trackTex, color: 0xffffff })
  );
  track.rotation.x = -Math.PI / 2;
  track.position.set(0, 0.01, -300);
  track.receiveShadow = true;
  world.add(track);

  // ---- clouds -------------------------------------------------------------
  const cloudMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  const clouds = [];
  const cloudGroup = new THREE.Group();
  world.add(cloudGroup);
  for (let i = 0; i < 10; i++) {
    const cl = makeCloud(cloudMat);
    const scale = 1.5 + Math.random() * 2.5;
    cl.scale.setScalar(scale);
    cl.position.set(
      (Math.random() - 0.5) * 220,
      22 + Math.random() * 26,
      -40 - Math.random() * 260
    );
    cl.userData.speed = 0.6 + Math.random() * 0.8;
    clouds.push(cl);
    cloudGroup.add(cl);
  }

  // ---- per-frame update ----------------------------------------------------
  let scroll = 0;
  function update(dt, runSpeed) {
    // scroll the ground & track textures along the run axis (z)
    scroll += runSpeed * dt;
    groundTex.offset.y = (scroll * 0.06) % 1;
    trackTex.offset.y = (scroll * 0.06) % 1;

    // drift the clouds sideways slowly, wrapping around
    for (const cl of clouds) {
      cl.position.x += cl.userData.speed * dt * 0.6;
      if (cl.position.x > 130) cl.position.x = -130;
    }

    // keep the sun + its shadow camera centred on the action
    sun.target.position.set(0, 0, -10);
    sun.target.updateMatrixWorld();
  }

  return { group: world, ground, update, sky, hemi, sun };
}