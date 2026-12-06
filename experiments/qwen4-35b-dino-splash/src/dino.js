// dino.js — a chunky low-poly "chrome dino" built from primitives, with a
// running / jumping / ducking / dead animation rig.
import * as THREE from 'three';

// ---- palette -------------------------------------------------------------
const SKIN = 0x59a161;      // main green
const SKIN_DARK = 0x3c7a45; // shading / spikes
const BELLY = 0xbfe3a0;     // light underside
const MOUTH = 0x8c1f2f;

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 1.0,
    metalness: 0.0,
    flatShading: true,
    ...opts,
  });
}

function box(w, h, d, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/**
 * Build the dino. The dino faces -Z (the direction it runs).
 * Returns an object with { group, parts, update(dt, state) }.
 */
export function createDino() {
  const skin = mat(SKIN);
  const skinDark = mat(SKIN_DARK);
  const belly = mat(BELLY);

  // root: positioned by the physics in main.js
  const group = new THREE.Group();

  // --- body pivot (bobs) ---------------------------------------------------
  // hip sits at 0.48 so the toes (leg-local y = -0.48) rest exactly on y=0.
  const bodyPivot = new THREE.Group();
  bodyPivot.position.y = 0.48;
  group.add(bodyPivot);

  const torso = new THREE.Group();
  bodyPivot.add(torso);

  // main body mass + lighter belly
  torso.add(box(0.62, 0.62, 0.95, skin, 0, 0.34, 0.02));
  torso.add(box(0.5, 0.3, 0.8, belly, 0, 0.14, -0.06));

  // --- neck + head --------------------------------------------------------
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.62, -0.34); // top-front of the torso
  torso.add(headPivot);

  const head = new THREE.Group();
  headPivot.add(head);

  head.add(box(0.52, 0.44, 0.62, skin, 0, 0.16, -0.16));   // skull
  head.add(box(0.44, 0.24, 0.34, skin, 0, 0.1, -0.5));       // snout
  head.add(box(0.46, 0.1, 0.3, skinDark, 0, 0.26, -0.42));   // brow ridge

  // lower jaw (animates for the "chomp")
  const jaw = new THREE.Group();
  jaw.position.set(0, 0.02, -0.34);
  head.add(jaw);
  jaw.add(box(0.4, 0.16, 0.5, skin, 0, -0.02, -0.16));
  jaw.add(box(0.34, 0.06, 0.42, mat(MOUTH), 0, 0.06, -0.18));

  // --- eyes ----------------------------------------------------------------
  const eyeGeo = new THREE.SphereGeometry(0.1, 10, 8);
  const eyeWhite = mat(0xffffff, { flatShading: false, roughness: 0.4 });
  const pupilMat = mat(0x1a1a1a, { flatShading: false, roughness: 0.3 });

  function makeEye(side) {
    const g = new THREE.Group();
    const white = new THREE.Mesh(eyeGeo, eyeWhite);
    white.castShadow = true;
    g.add(white);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), pupilMat);
    pupil.position.set(0, 0, -0.07);
    g.add(pupil);
    g.position.set(side * 0.2, 0.28, -0.36);
    return { group: g, white, pupil };
  }
  const eyeL = makeEye(-1);
  const eyeR = makeEye(1);
  head.add(eyeL.group, eyeR.group);

  // --- tail ------------------------------------------------------------------
  const tail = new THREE.Group();
  tail.position.set(0, 0.24, 0.4);
  torso.add(tail);
  const tailSegs = [];
  const tailSizes = [
    [0.42, 0.4, 0.34],
    [0.32, 0.3, 0.3],
    [0.22, 0.22, 0.26],
    [0.12, 0.14, 0.2],
  ];
  tailSizes.forEach(([w, h, d], i) => {
    const segPivot = new THREE.Group();
    segPivot.position.z = i * 0.26;
    segPivot.position.y = i * 0.03;
    const seg = box(w, h, d, skin, 0, 0, -d / 2 + 0.02);
    segPivot.add(seg);
    tail.add(segPivot);
    tailSegs.push(segPivot);
  });

  // --- arms (tiny) -----------------------------------------------------------------
  function makeArm(side) {
    const arm = new THREE.Group();
    arm.position.set(side * 0.3, 0.34, -0.16);
    arm.add(box(0.12, 0.12, 0.3, skinDark, 0, 0, -0.12));
    return arm;
  }
  const armL = makeArm(-1);
  const armR = makeArm(1);
  torso.add(armL, armR);

  // --- back spikes (raptor flair) -----------------------------------------------------
  const spikeMat = mat(SKIN_DARK);
  const spikeGeo = new THREE.ConeGeometry(0.07, 0.2, 4);
  for (let i = 0; i < 5; i++) {
    const spike = new THREE.Mesh(spikeGeo, spikeMat);
    spike.position.set(0, 0.62, 0.28 - i * 0.22);
    spike.rotation.x = -0.5;
    spike.castShadow = true;
    torso.add(spike);
  }

  // --- legs ----------------------------------------------------------------------------
  function makeLeg(side) {
    const leg = new THREE.Group();
    leg.position.set(side * 0.22, 0, 0.05); // hip joint
    leg.add(box(0.24, 0.34, 0.34, skin, 0, -0.17, 0));          // thigh
    leg.add(box(0.26, 0.16, 0.4, skinDark, 0, -0.42, -0.06));    // foot
    leg.add(box(0.1, 0.08, 0.16, skinDark, -0.08, -0.48, -0.2));  // toe
    leg.add(box(0.1, 0.08, 0.16, skinDark, 0.08, -0.48, -0.2));
    return leg;
  }
  const legL = makeLeg(-1);
  const legR = makeLeg(1);
  bodyPivot.add(legL, legR);

  // ---------------------------------------------------------------------------
  // animation
  // ---------------------------------------------------------------------------
  let runPhase = 0;
  let chompTimer = 2 + Math.random() * 3;
  let chompHold = 0;
  let jawOpen = 0;

  const api = {
    group,
    parts: { torso, head, headPivot, jaw, tail, tailSegs, legL, legR, eyeL, eyeR, armL, armR, bodyPivot },
    height: 1.5,
    update(dt, state) {
      const { speed, moving, onGround, ducking, dead, vy } = state;

      if (dead) {
        // classic "game over": tip over, jaw hangs open
        group.rotation.z = THREE.MathUtils.lerp(group.rotation.z, Math.PI / 2.2, dt * 6);
        group.position.y = THREE.MathUtils.lerp(group.position.y, 0.25, dt * 6);
        group.rotation.x = THREE.MathUtils.lerp(group.rotation.x, 0.2, dt * 6);
        jawOpen = THREE.MathUtils.lerp(jawOpen, 0.6, dt * 6);
      } else {
        group.rotation.z = THREE.MathUtils.lerp(group.rotation.z, 0, dt * 8);
        group.rotation.x = THREE.MathUtils.lerp(group.rotation.x, 0, dt * 8);
      }

      // running cycle: swing the legs around the hip (x axis)
      const cadence = 6 + speed * 0.5;
      if (moving && onGround && !ducking) runPhase += dt * cadence;
      else if (!onGround) runPhase += dt * cadence * 0.4;

      const swing = Math.sin(runPhase);
      const swing2 = Math.sin(runPhase + Math.PI);
      const legAmp = moving && onGround && !ducking ? 0.9 : 0.25;
      legL.rotation.x = swing * legAmp;
      legR.rotation.x = swing2 * legAmp;
      legL.position.y = Math.max(0, swing) * 0.06;
      legR.position.y = Math.max(0, swing2) * 0.06;

      // body bob & lean
      const bob = moving && onGround ? Math.abs(Math.sin(runPhase)) * 0.05 : 0;
      torso.position.y = bob;
      const lean = THREE.MathUtils.clamp(-vy * 0.012, -0.25, 0.25);
      torso.rotation.x = THREE.MathUtils.lerp(torso.rotation.x, lean, dt * 10);

      // ducking: squash & widen the whole dino down toward the ground
      const duckSY = ducking ? 0.6 : 1;
      const duckSXZ = ducking ? 1.12 : 1;
      group.scale.y = THREE.MathUtils.lerp(group.scale.y, duckSY, dt * 14);
      group.scale.x = THREE.MathUtils.lerp(group.scale.x, duckSXZ, dt * 14);
      group.scale.z = THREE.MathUtils.lerp(group.scale.z, duckSXZ, dt * 14);

      // occasional chomp while running on the ground
      if (moving && onGround && !ducking) {
        chompTimer -= dt;
        if (chompTimer <= 0 && chompHold <= 0) {
          chompHold = 0.22;
          chompTimer = 2 + Math.random() * 4;
        }
      }
      if (chompHold > 0) { chompHold -= dt; jawOpen = 0.6; }
      else jawOpen = THREE.MathUtils.lerp(jawOpen, 0, dt * 12);
      jaw.rotation.x = jawOpen * 0.5;

      // head bobs opposite the legs
      headPivot.rotation.x = THREE.MathUtils.lerp(headPivot.rotation.x, -bob * 0.6, dt * 10);

      // tail sway
      tail.rotation.y = THREE.MathUtils.lerp(tail.rotation.y, Math.sin(runPhase * 0.5) * 0.12, dt * 8);
      tailSegs.forEach((seg, i) => {
        seg.rotation.y = Math.sin(runPhase * 0.5 - i * 0.4) * 0.1;
      });

      // arms wave
      const armSwing = Math.sin(runPhase) * 0.3;
      armL.rotation.x = armSwing;
      armR.rotation.x = -armSwing;
    },
  };

  return api;
}