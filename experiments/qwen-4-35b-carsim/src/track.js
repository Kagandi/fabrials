// Procedural circuit: a closed spline loop with road ribbons, lane dashes,
// edge lines, a checkered start/finish line, plus helpers for off-road
// detection and lap-line crossing.

import * as THREE from 'three';

export const ROAD_HALF_WIDTH = 7;
const SAMPLES = 600;

/** Build the track and add everything to the scene. Returns a track object. */
export function buildTrack(scene) {
  // --- centerline ---------------------------------------------------------
  const control = [];
  const N_CTRL = 14;
  for (let i = 0; i < N_CTRL; i++) {
    const a = (i / N_CTRL) * Math.PI * 2;
    const r = 120 + 50 * Math.sin(a * 2 + 0.9) + 25 * Math.sin(a * 3 + 2.1);
    control.push(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
  }
  const curve = new THREE.CatmullRomCurve3(control, true, 'catmullrom', 0.5);
  const length = curve.getLength();

  // Uniform-ish samples along the arc.
  const pts = [];
  for (let i = 0; i < SAMPLES; i++) pts.push(curve.getPointAt(i / SAMPLES));

  // Tangents + perpendicular (in the XZ plane) per sample.
  const tangents = [];
  const perps = [];
  for (let i = 0; i < SAMPLES; i++) {
    const prev = pts[(i - 1 + SAMPLES) % SAMPLES];
    const next = pts[(i + 1) % SAMPLES];
    const t = new THREE.Vector2(next.x - prev.x, next.z - prev.z).normalize();
    tangents.push(t);
    perps.push(new THREE.Vector2(t.y, -t.x)); // consistent side vector
  }

  // --- road surface ---------------------------------------------------------
  const roadMat = new THREE.MeshStandardMaterial({ color: 0x2b2d31, roughness: 0.95 });
  const road = buildRibbon(pts, perps, 0, ROAD_HALF_WIDTH * 2, 0.02, roadMat);
  road.receiveShadow = true;
  scene.add(road);

  // --- edge lines -----------------------------------------------------------
  const lineMat = new THREE.MeshStandardMaterial({ color: 0xdadde2, roughness: 0.8 });
  for (const side of [-1, 1]) {
    const line = buildRibbon(
      pts, perps,
      side * (ROAD_HALF_WIDTH - 0.45), 0.3, 0.035, lineMat
    );
    scene.add(line);
  }

  // --- center dashes (instanced) --------------------------------------------
  const dashSpacing = 9;
  const dashCount = Math.floor(length / dashSpacing);
  const dashGeo = new THREE.BoxGeometry(0.35, 0.02, 3);
  const dashMat = new THREE.MeshStandardMaterial({ color: 0xc9ccd2, roughness: 0.8 });
  const dashes = new THREE.InstancedMesh(dashGeo, dashMat, dashCount);
  const dummy = new THREE.Object3D();
  let dashIdx = 0;
  let acc = 0;
  for (let i = 0; i < SAMPLES && dashIdx < dashCount; i++) {
    const j = (i + 1) % SAMPLES;
    acc += pts[i].distanceTo(pts[j]);
    if (acc >= dashSpacing) {
      acc = 0;
      const t = tangents[i];
      dummy.position.set(pts[i].x, 0.035, pts[i].z);
      dummy.rotation.set(0, Math.atan2(t.x, t.y), 0);
      dummy.updateMatrix();
      dashes.setMatrixAt(dashIdx++, dummy.matrix);
    }
  }
  dashes.count = dashIdx;
  scene.add(dashes);

  // --- start / finish line ----------------------------------------------------
  const t0 = tangents[0];
  const headingAtStart = Math.atan2(t0.x, t0.y);
  const startLine = makeCheckerStrip(ROAD_HALF_WIDTH * 2 - 0.6, 2.6);
  startLine.position.set(pts[0].x, 0.045, pts[0].z);
  startLine.rotation.y = headingAtStart;
  scene.add(startLine);

  // Finish line segment in XZ (for crossing detection).
  const p0 = pts[0];
  const n0 = perps[0];
  const finishA = { x: p0.x + n0.x * ROAD_HALF_WIDTH, z: p0.z + n0.y * ROAD_HALF_WIDTH };
  const finishB = { x: p0.x - n0.x * ROAD_HALF_WIDTH, z: p0.z - n0.y * ROAD_HALF_WIDTH };

  // Spawn point: a few samples past the line so lap 1 requires a full loop.
  const spawn = pts[8];
  const spawnTangent = tangents[8];
  const startPose = {
    x: spawn.x,
    z: spawn.z,
    heading: Math.atan2(spawnTangent.x, spawnTangent.y),
  };

  return {
    length,
    halfWidth: ROAD_HALF_WIDTH,
    samples: pts,
    perps,
    startPose,
    finish: { a: finishA, b: finishB },

    /** Distance from an XZ point to the track centerline + nearest sample index. */
    nearest(x, z) {
      let best = Infinity;
      let bestIdx = 0;
      for (let i = 0; i < SAMPLES; i++) {
        const dx = pts[i].x - x;
        const dz = pts[i].z - z;
        const d = dx * dx + dz * dz;
        if (d < best) { best = d; bestIdx = i; }
      }
      return { dist: Math.sqrt(best), idx: bestIdx };
    },
  };
}

/** Flat ribbon following the centerline, offset sideways by `offset`, `width` wide. */
function buildRibbon(pts, perps, offset, width, y, material) {
  const n = pts.length;
  const positions = new Float32Array(n * 2 * 3);
  const normals = new Float32Array(n * 2 * 3);
  const indices = [];
  const hw = width / 2;

  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const q = perps[i];
    const cx = p.x + q.x * offset;
    const cz = p.z + q.y * offset;
    const lx = cx + q.x * hw, lz = cz + q.y * hw;
    const rx = cx - q.x * hw, rz = cz - q.y * hw;
    positions.set([lx, y, lz, rx, y, rz], i * 6);
    normals.set([0, 1, 0, 0, 1, 0], i * 6);

    const j = (i + 1) % n;
    const a = i * 2, b = i * 2 + 1, c = j * 2 + 1, d = j * 2;
    indices.push(a, b, c, a, c, d);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setIndex(indices);

  const mesh = new THREE.Mesh(geo, material);
  mesh.material.side = THREE.DoubleSide; // belt & braces against winding surprises
  return mesh;
}

/** Checkered start/finish strip laid on the ground. */
function makeCheckerStrip(width, depth) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 32;
  const g = c.getContext('2d');
  const cell = 16;
  for (let x = 0; x < c.width / cell; x++) {
    for (let y = 0; y < c.height / cell; y++) {
      g.fillStyle = (x + y) % 2 === 0 ? '#f2f2f2' : '#141414';
      g.fillRect(x * cell, y * cell, cell, cell);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = THREE.NearestFilter;
  tex.colorSpace = THREE.SRGBColorSpace;

  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), mat);
  mesh.rotation.x = -Math.PI / 2;

  // Wrap the plane in a group so the mesh's own rotation stays -90° on X.
  const group = new THREE.Group();
  group.add(mesh);
  return group;
}

/** Do segment p0->p1 cross segment a->b? (2D, XZ plane) */
export function segmentsCross(p0, p1, a, b) {
  const d = (p1.x - p0.x) * (b.z - a.z) - (p1.z - p0.z) * (b.x - a.x);
  if (Math.abs(d) < 1e-9) return false;
  const t = ((a.x - p0.x) * (b.z - a.z) - (a.z - p0.z) * (b.x - a.x)) / d;
  const u = ((a.x - p0.x) * (p1.z - p0.z) - (a.z - p0.z) * (p1.x - p0.x)) / d;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}

/**
 * Lap timer. Feed it consecutive car positions (Vector2-style {x, y} in the
 * XZ plane); it detects finish-line crossings (valid only after passing the
 * halfway checkpoint) and fires onLap(lapMs).
 */
export class LapTracker {
  constructor(track) {
    this.track = track;
    this.onLap = null;
    this.reset();
  }

  reset() {
    this.count = 0;
    this.last = null;
    this.best = null;
    this.halfPassed = false;
    this.lapStart = performance.now();
  }

  update(prev, cur, now = performance.now()) {
    const near = this.track.nearest(cur.x, cur.y);
    const N = this.track.samples.length;

    // require passing roughly the halfway sample before a lap counts
    if (near.idx > N * 0.4 && near.idx < N * 0.65) this.halfPassed = true;

    if (
      this.halfPassed &&
      segmentsCross(
        { x: prev.x, z: prev.y },
        { x: cur.x, z: cur.y },
        this.track.finish.a,
        this.track.finish.b
      )
    ) {
      const lapMs = now - this.lapStart;
      this.count++;
      this.last = lapMs;
      if (this.best === null || lapMs < this.best) this.best = lapMs;
      this.lapStart = now;
      this.halfPassed = false;
      if (this.onLap) this.onLap(lapMs);
    }
    return near;
  }
}