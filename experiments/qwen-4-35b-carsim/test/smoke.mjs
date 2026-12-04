// Headless smoke test for the car physics (no browser needed): node test/smoke.mjs

import { Car } from '../src/car.js';
import { segmentsCross } from '../src/track.js';

const DT = 1 / 120;
const flatTrack = { halfWidth: 7, nearest: () => ({ dist: 0, idx: 0 }) };

function assert(cond, msg) {
  if (!cond) {
    console.error(`FAIL: ${msg}`);
    process.exitCode = 1;
  } else {
    console.log(`ok: ${msg}`);
  }
}

const car = new Car();
car.reset({ x: 0, z: 0, heading: 0 });

// 1. Acceleration: full throttle for 4s should reach a decent speed and move forward (+Z)
for (let i = 0; i < 4 * 120; i++) car.step(DT, { throttle: 1, brake: 0, steerLeft: false, steerRight: false, handbrake: false }, flatTrack);
assert(car.vf > 25, `accelerates to ${car.vf.toFixed(1)} m/s in 4s`);
assert(car.pos.y > 40, `moves forward along +Z (z=${car.pos.y.toFixed(1)})`);

// 2. Top speed cap
for (let i = 0; i < 30 * 120; i++) car.step(DT, { throttle: 1, brake: 0, steerLeft: false, steerRight: false, handbrake: false }, flatTrack);
assert(car.vf <= 56.5 && car.vf > 40, `top speed capped near 56 m/s (got ${car.vf.toFixed(1)})`);

// 3. Steering: D (right) should decrease heading (turn toward -X when facing +Z)
car.reset({ x: 0, z: 0, heading: 0 });
for (let i = 0; i < 2 * 120; i++) car.step(DT, { throttle: 1, brake: 0, steerLeft: false, steerRight: true, handbrake: false }, flatTrack);
assert(car.heading < -0.2, ` steering right turns heading negative (${car.heading.toFixed(2)} rad)`);
assert(car.pos.x < 0, ` turning right moves toward -X (x=${car.pos.x.toFixed(1)})`);

// 4. Braking from speed
car.reset({ x: 0, z: 0, heading: 0 });
for (let i = 0; i < 3 * 120; i++) car.step(DT, { throttle: 1, brake: 0, steerLeft: false, steerRight: false, handbrake: false }, flatTrack);
const speedBeforeBrake = car.vf;
for (let i = 0; i < 1.5 * 120; i++) car.step(DT, { throttle: 0, brake: 1, steerLeft: false, steerRight: false, handbrake: false }, flatTrack);
assert(car.vf < speedBeforeBrake - 20, `brakes hard (${speedBeforeBrake.toFixed(1)} -> ${car.vf.toFixed(1)} m/s)`);

// 5. Reverse
for (let i = 0; i < 3 * 120; i++) car.step(DT, { throttle: 0, brake: 1, steerLeft: false, steerRight: false, handbrake: false }, flatTrack);
assert(car.vf < -5, `reverse engages (${car.vf.toFixed(1)} m/s)`);
assert(car.gear === 'R', `gear indicator shows R`);

// 6. Handbrake drift: build speed, yank the wheel + handbrake -> lateral slip
car.reset({ x: 0, z: 0, heading: 0 });
for (let i = 0; i < 3 * 120; i++) car.step(DT, { throttle: 1, brake: 0, steerLeft: false, steerRight: false, handbrake: false }, flatTrack);
for (let i = 0; i < 1 * 120; i++) car.step(DT, { throttle: 0, brake: 0, steerLeft: true, steerRight: false, handbrake: true }, flatTrack);
assert(car.driftAmount > 0.3, `handbrake produces drift (drift=${car.driftAmount.toFixed(2)})`);

// 7. Off-road slows the car
const grass = { halfWidth: 7, nearest: () => ({ dist: 30, idx: 0 }) };
car.reset({ x: 0, z: 0, heading: 0 });
for (let i = 0; i < 3 * 120; i++) car.step(DT, { throttle: 1, brake: 0, steerLeft: false, steerRight: false, handbrake: false }, flatTrack);
const roadSpeed = car.vf;
for (let i = 0; i < 2 * 120; i++) car.step(DT, { throttle: 1, brake: 0, steerLeft: false, steerRight: false, handbrake: false }, grass);
assert(car.offRoad, `off-road detected`);
assert(car.vf < roadSpeed, `off-road slows the car (${roadSpeed.toFixed(1)} -> ${car.vf.toFixed(1)} m/s)`);

// 8. Lap-line segment crossing helper
assert(segmentsCross({ x: -1, z: 0 }, { x: 1, z: 0 }, { x: 0, z: -1 }, { x: 0, z: 1 }) === true, 'crossing detected');
assert(segmentsCross({ x: -1, z: 0.5 }, { x: 1, z: 0.5 }, { x: -1, z: 2 }, { x: 1, z: 2 }) === false, 'parallel lines do not cross');
assert(segmentsCross({ x: -1, z: 0 }, { x: 1, z: 0 }, { x: 2, z: -1 }, { x: 2, z: 1 }) === false, 'near-miss beyond endpoint does not count');

console.log(process.exitCode ? '\nSome checks FAILED' : '\nAll physics checks passed ✔');