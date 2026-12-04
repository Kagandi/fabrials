// The player's car: a chunky low-poly model + arcade physics.
//
// Physics model (per fixed step):
//   - velocity is decomposed into forward (vf) and lateral (vl) components
//     relative to the car's heading.
//   - lateral velocity is damped by "grip" — high normally, low with the
//     handbrake, which is what produces drifts.
//   - yaw follows the bicycle model: omega = vf / wheelbase * tan(steer).

import * as THREE from 'three';

const WHEELBASE = 2.6;
const WHEEL_RADIUS = 0.35;

const ENGINE_ACCEL = 16;      // m/s^2 at full throttle
const BRAKE_DECEL = 30;       // m/s^2
const REVERSE_ACCEL = 8;
const MAX_REVERSE = 10;       // m/s
const TOP_SPEED = 56;         // m/s (~200 km/h)
const DRAG_QUAD = 0.0009;
const DRAG_LIN = 0.6;
const OFFROAD_DECEL = 7;      // extra deceleration on grass
const GRIP_NORMAL = 8.5;      // lateral damping rate (1/s)
const GRIP_HANDBRAKE = 1.6;
const HANDBRAKE_DECEL = 8;
const MAX_STEER = 0.5;        // rad at low speed
const MAX_YAW_RATE = 2.0;     // rad/s

export class Car {
  constructor() {
    // Physics state
    this.pos = new THREE.Vector2(0, 0);   // XZ plane
    this.vel = new THREE.Vector2(0, 0);   // m/s in XZ
    this.heading = 0;
    this.steer = 0;                        // current steering angle (rad)
    this.vf = 0;                           // forward speed
    this.vl = 0;                           // lateral speed
    this.offRoad = false;
    this.driftAmount = 0;                  // 0..1, for skid marks
    this.accelLong = 0;                    // m/s^2, for body pitch

    this.mesh = this._buildMesh();
    this._body = this.mesh.getObjectByName('body');
    this._wheels = [];
    this._frontAxles = [];
    for (const name of ['wheelFL', 'wheelFR']) this._frontAxles.push(this.mesh.getObjectByName(name));
    for (const name of ['wheelFL', 'wheelFR', 'wheelRL', 'wheelRR']) this._wheels.push(this.mesh.getObjectByName(name));
    this._brakeMat = this.mesh.getObjectByName('brakeLights').material;

    this._pitch = 0;
    this._roll = 0;
  }

  reset(pose) {
    this.pos.set(pose.x, pose.z);
    this.heading = pose.heading;
    this.vel.set(0, 0);
    this.vf = 0;
    this.vl = 0;
    this.steer = 0;
    this.driftAmount = 0;
    this.mesh.position.set(pose.x, 0, pose.z);
    this.mesh.rotation.y = pose.heading;
  }

  /** Advance physics by dt seconds. input: { throttle, brake, steerLeft, steerRight, handbrake } */
  step(dt, input, track) {
    const prevVf = this.vf;

    // --- steering: target angle shrinks with speed, input is smoothed ---
    const steerInput = (input.steerLeft ? 1 : 0) + (input.steerRight ? -1 : 0);
    const steerMax = MAX_STEER / (1 + Math.abs(this.vf) * 0.12);
    const steerTarget = steerInput * steerMax;
    const steerRate = steerInput === 0 ? 6 : 3.5;
    this.steer += THREE.MathUtils.clamp(steerTarget - this.steer, -steerRate * dt, steerRate * dt);

    // --- decompose velocity into forward / lateral ---
    const fwd = new THREE.Vector2(Math.sin(this.heading), Math.cos(this.heading));
    const side = new THREE.Vector2(fwd.y, -fwd.x);
    let vf = this.vel.dot(fwd);
    let vl = this.vel.dot(side);

    // --- longitudinal forces ---
    if (input.throttle > 0) {
      if (vf >= 0) {
        vf += ENGINE_ACCEL * input.throttle * (1 - Math.max(vf, 0) / TOP_SPEED) * dt;
      } else {
        vf = Math.min(vf + BRAKE_DECEL * input.throttle * dt, 0); // braking out of reverse
      }
    }
    if (input.brake > 0) {
      if (vf > 0.2) {
        vf = Math.max(vf - BRAKE_DECEL * input.brake * dt, 0);
      } else {
        vf = Math.max(vf - REVERSE_ACCEL * input.brake * dt, -MAX_REVERSE);
      }
    }
    if (input.handbrake) {
      const dec = HANDBRAKE_DECEL * dt;
      vf = Math.abs(vf) <= dec ? 0 : vf - Math.sign(vf) * dec;
    }

    // drag (skip when coasting slowly so the car actually stops)
    const drag = DRAG_QUAD * vf * Math.abs(vf) + DRAG_LIN * Math.sign(vf);
    vf -= drag * dt;
    if (Math.abs(vf) < 0.04 && input.throttle === 0 && input.brake === 0) vf = 0;

    // --- off-road penalty ---
    this.offRoad = false;
    if (track) {
      const near = track.nearest(this.pos.x, this.pos.y);
      this.offRoad = near.dist > track.halfWidth;
      if (this.offRoad) {
        vf -= Math.sign(vf) * OFFROAD_DECEL * dt;
        if (Math.abs(vf) < 0.04) vf = 0;
      }
    }

    // --- lateral grip ---
    const grip = (input.handbrake ? GRIP_HANDBRAKE : GRIP_NORMAL) * (this.offRoad ? 0.55 : 1);
    vl *= Math.exp(-grip * dt);

    // --- yaw (bicycle model) ---
    let omega = (vf / WHEELBASE) * Math.tan(this.steer);
    omega = THREE.MathUtils.clamp(omega, -MAX_YAW_RATE, MAX_YAW_RATE);
    this.heading += omega * dt;

    // --- reassemble & integrate ---
    this.vel.copy(fwd).multiplyScalar(vf).addScaledVector(side, vl);
    this.pos.addScaledVector(this.vel, dt);

    this.vf = vf;
    this.vl = vl;
    this.accelLong = (vf - prevVf) / dt;
    this.driftAmount = THREE.MathUtils.clamp(Math.abs(vl) / 8, 0, 1);
    if (input.handbrake && Math.abs(vf) > 3) this.driftAmount = Math.max(this.driftAmount, 0.6);
  }

  /** Get a rear wheel's world XZ position (for skid marks). */
  rearWheelPos(outLeft, outRight) {
    const fwd = new THREE.Vector2(Math.sin(this.heading), Math.cos(this.heading));
    const side = new THREE.Vector2(fwd.y, -fwd.x);
    const back = -1.35;
    outLeft.set(
      this.pos.x + side.x * -0.8 + fwd.x * back,
      this.pos.y + side.y * -0.8 + fwd.y * back
    );
    outRight.set(
      this.pos.x + side.x * 0.8 + fwd.x * back,
      this.pos.y + side.y * 0.8 + fwd.y * back
    );
  }

  /** Sync the visual mesh (call once per rendered frame). */
  updateMesh(dt) {
    this.mesh.position.set(this.pos.x, 0, this.pos.y);
    this.mesh.rotation.y = this.heading;

    // wheel spin + steering
    const spin = (this.vf / WHEEL_RADIUS) * dt;
    for (const w of this._wheels) w.rotation.x += spin;
    for (const axle of this._frontAxles) axle.rotation.y = this.steer;

    // body lean: pitch under accel/brake, roll in corners
    const targetPitch = THREE.MathUtils.clamp(-this.accelLong * 0.006, -0.06, 0.06);
    const targetRoll = THREE.MathUtils.clamp(-omegaEstimate(this) * this.vf * 0.012, -0.1, 0.1);
    this._pitch = THREE.MathUtils.damp(this._pitch, targetPitch, 6, dt);
    this._roll = THREE.MathUtils.damp(this._roll, targetRoll, 6, dt);
    this._body.rotation.set(this._pitch, 0, this._roll);

    // brake lights
    this._brakeMat.emissiveIntensity = this.accelLong < -2 ? 2.5 : 0.35;
  }

  get speedKmh() {
    return Math.abs(this.vf) * 3.6;
  }

  get gear() {
    if (this.vf > 0.5) return 'D';
    if (this.vf < -0.5) return 'R';
    return 'N';
  }

  // --- model ---------------------------------------------------------------
  _buildMesh() {
    const group = new THREE.Group();

    const paint = new THREE.MeshStandardMaterial({ color: 0xd62828, roughness: 0.35, metalness: 0.4 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x14181f, roughness: 0.6 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x1d2b3a, roughness: 0.15, metalness: 0.8 });

    const body = new THREE.Group();
    body.name = 'body';

    const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.5, 4.2), paint);
    chassis.position.y = 0.55;
    chassis.castShadow = true;
    body.add(chassis);

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.42, 2.0), glass);
    cabin.position.set(0, 1.0, -0.2);
    cabin.castShadow = true;
    body.add(cabin);

    const spoiler = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.08, 0.5), dark);
    spoiler.position.set(0, 1.05, -2.0);
    body.add(spoiler);
    const spoilerStemL = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.3, 0.1), dark);
    spoilerStemL.position.set(-0.6, 0.9, -2.0);
    body.add(spoilerStemL);
    const spoilerStemR = spoilerStemL.clone();
    spoilerStemR.position.x = 0.6;
    body.add(spoilerStemR);

    // lights
    const headMat = new THREE.MeshStandardMaterial({
      color: 0xfff6d8, emissive: 0xfff2b8, emissiveIntensity: 1.2,
    });
    const brakeMat = new THREE.MeshStandardMaterial({
      color: 0x800000, emissive: 0xff1a1a, emissiveIntensity: 0.35,
    });
    brakeMat.name = 'brake';
    for (const s of [-1, 1]) {
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.06), headMat);
      head.position.set(s * 0.62, 0.62, 2.11);
      body.add(head);
    }
    const brakeLights = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.16, 0.06), brakeMat);
    brakeLights.name = 'brakeLights';
    brakeLights.position.set(0, 0.62, -2.11);
    body.add(brakeLights);

    group.add(body);

    // wheels: cylinder with its axis along X so rotation.x spins them
    const wheelGeo = new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, 0.3, 18);
    wheelGeo.rotateZ(Math.PI / 2);
    const hubGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.32, 12);
    hubGeo.rotateZ(Math.PI / 2);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x181818, roughness: 0.9 });
    const hubMat = new THREE.MeshStandardMaterial({ color: 0xb8bcc4, roughness: 0.4, metalness: 0.7 });

    const wheelSpots = [
      ['wheelFL', -0.85, 1.45, true],
      ['wheelFR', 0.85, 1.45, true],
      ['wheelRL', -0.85, -1.45, false],
      ['wheelRR', 0.85, -1.45, false],
    ];
    for (const [name, x, z, isFront] of wheelSpots) {
      const wheel = new THREE.Mesh(wheelGeo, wheelMat);
      wheel.castShadow = true;
      wheel.add(new THREE.Mesh(hubGeo, hubMat));
      if (isFront) {
        const axle = new THREE.Group();
        axle.name = name;
        axle.rotation.order = 'YXZ'; // yaw (steer) applied after wheel spin
        axle.position.set(x, WHEEL_RADIUS, z);
        axle.add(wheel);
        group.add(axle);
      } else {
        wheel.name = name;
        wheel.position.set(x, WHEEL_RADIUS, z);
        group.add(wheel);
      }
    }

    return group;
  }
}


function omegaEstimate(car) {
  return (car.vf / WHEELBASE) * Math.tan(car.steer);
}