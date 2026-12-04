// Scenery: sky, fog, lights, ground, trees, roadside posts, distant mountains.

import * as THREE from 'three';

export function buildWorld(scene, track) {
  // --- sky & fog ---
  const sky = new THREE.Color(0x8fc1e8);
  scene.background = sky;
  scene.fog = new THREE.Fog(sky, 150, 850);

  // --- lights ---
  const hemi = new THREE.HemisphereLight(0xcfe4ff, 0x46603c, 0.8);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xfff1d6, 2.6);
  sun.position.set(60, 90, 35);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -70;
  sun.shadow.camera.right = 70;
  sun.shadow.camera.top = 70;
  sun.shadow.camera.bottom = -70;
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 300;
  sun.shadow.bias = -0.0004;
  scene.add(sun);
  scene.add(sun.target);

  // --- ground ---
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(900, 64),
    new THREE.MeshStandardMaterial({ color: 0x5b8547, roughness: 1 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // --- trees (instanced, keeping clear of the road) ---
  const TREE_COUNT = 240;
  const trunkGeo = new THREE.CylinderGeometry(0.25, 0.4, 2.4, 6);
  trunkGeo.translate(0, 1.2, 0);
  const leafGeo = new THREE.ConeGeometry(2.3, 5.5, 7);
  leafGeo.translate(0, 4.6, 0);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 1 });
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x2f6b33, roughness: 1 });

  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, TREE_COUNT);
  const leaves = new THREE.InstancedMesh(leafGeo, leafMat, TREE_COUNT);
  trunks.castShadow = true;
  leaves.castShadow = true;

  const dummy = new THREE.Object3D();
  let placed = 0;
  let guard = 0;
  while (placed < TREE_COUNT && guard++ < TREE_COUNT * 60) {
    const x = (Math.random() * 2 - 1) * 340;
    const z = (Math.random() * 2 - 1) * 340;
    if (track.nearest(x, z).dist < 18) continue; // don't grow on the road
    const s = 0.7 + Math.random() * 0.9;
    dummy.position.set(x, 0, z);
    dummy.scale.setScalar(s);
    dummy.rotation.y = Math.random() * Math.PI * 2;
    dummy.updateMatrix();
    trunks.setMatrixAt(placed, dummy.matrix);
    leaves.setMatrixAt(placed, dummy.matrix);
    placed++;
  }
  trunks.count = placed;
  leaves.count = placed;
  scene.add(trunks, leaves);

  // --- roadside posts ---
  const postSpacing = 16;
  const postCount = Math.floor(track.length / postSpacing) * 2;
  const postGeo = new THREE.BoxGeometry(0.14, 1.0, 0.14);
  postGeo.translate(0, 0.5, 0);
  const capGeo = new THREE.BoxGeometry(0.18, 0.18, 0.18);
  capGeo.translate(0, 1.05, 0);
  const postMat = new THREE.MeshStandardMaterial({ color: 0xe8e8e8, roughness: 0.7 });
  const capMat = new THREE.MeshStandardMaterial({ color: 0xff5533, roughness: 0.5 });
  const posts = new THREE.InstancedMesh(postGeo, postMat, postCount);
  const caps = new THREE.InstancedMesh(capGeo, capMat, postCount);
  let pi = 0;
  let acc = 0;
  const S = track.samples.length;
  for (let i = 0; i < S && pi + 2 <= postCount; i++) {
    const j = (i + 1) % S;
    acc += track.samples[i].distanceTo(track.samples[j]);
    if (acc >= postSpacing) {
      acc = 0;
      const p = track.samples[i];
      const n = track.perps[i];
      for (const side of [-1, 1]) {
        const px = p.x + n.x * side * (track.halfWidth + 1.0);
        const pz = p.z + n.y * side * (track.halfWidth + 1.0);
        dummy.position.set(px, 0, pz);
        dummy.scale.setScalar(1);
        dummy.rotation.y = 0;
        dummy.updateMatrix();
        posts.setMatrixAt(pi, dummy.matrix);
        caps.setMatrixAt(pi, dummy.matrix);
        pi++;
      }
    }
  }
  posts.count = pi;
  caps.count = pi;
  scene.add(posts, caps);

  // --- distant mountains ---
  const mtnMat = new THREE.MeshStandardMaterial({ color: 0x64789b, roughness: 1, flatShading: true });
  const mountains = new THREE.Group();
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + Math.random() * 0.2;
    const r = 640 + Math.random() * 120;
    const h = 90 + Math.random() * 110;
    const mtn = new THREE.Mesh(new THREE.ConeGeometry(80 + Math.random() * 90, h, 5), mtnMat);
    mtn.position.set(Math.cos(a) * r, h / 2 - 4, Math.sin(a) * r);
    mtn.rotation.y = Math.random() * Math.PI;
    mountains.add(mtn);
  }
  scene.add(mountains);

  /** Keep the sun's shadow box centered on the car. */
  return {
    updateShadowCenter(x, z) {
      sun.position.set(x + 60, 90, z + 35);
      sun.target.position.set(x, 0, z);
    },
  };
}