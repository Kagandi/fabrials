// Headless test for track & world construction (no browser needed): node test/track.mjs
// Stubs just enough of the DOM for the checkered-texture canvas.

globalThis.document = {
  createElement() {
    return {
      width: 0,
      height: 0,
      getContext: () => ({ fillStyle: '', fillRect() {} }),
    };
  },
};

const { buildTrack, LapTracker, ROAD_HALF_WIDTH } = await import('../src/track.js');
const { buildWorld } = await import('../src/world.js');

const added = [];
const scene = { add: (...objs) => added.push(...objs) };

function assert(cond, msg) {
  if (!cond) {
    console.error(`FAIL: ${msg}`);
    process.exitCode = 1;
  } else {
    console.log(`ok: ${msg}`);
  }
}

const track = buildTrack(scene);

// track sanity
assert(track.length > 500 && track.length < 1200, `track length plausible (${track.length.toFixed(0)} m)`);
assert(Number.isFinite(track.startPose.heading), 'start pose heading is finite');
assert(track.nearest(track.startPose.x, track.startPose.z).dist < 10, 'spawn point sits on the centerline');

// finish line spans the road width
const fdx = track.finish.a.x - track.finish.b.x;
const fdz = track.finish.a.z - track.finish.b.z;
const fw = Math.hypot(fdx, fdz);
assert(Math.abs(fw - ROAD_HALF_WIDTH * 2) < 0.5, `finish line spans road width (${fw.toFixed(2)} m)`);

// no sample is unreasonably close to its neighbor (no spline blowups)
let maxGap = 0;
for (let i = 0; i < track.samples.length; i++) {
  const p = track.samples[i];
  const q = track.samples[(i + 1) % track.samples.length];
  maxGap = Math.max(maxGap, Math.hypot(p.x - q.x, p.z - q.z));
  if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) {
    assert(false, `sample ${i} has non-finite coords`);
    break;
  }
}
assert(maxGap < 10, `smooth centerline, max sample gap ${maxGap.toFixed(2)} m`);

// road ribbon geometry is complete and NaN-free
const road = added.find((o) => o.geometry && o.geometry.index && o.geometry.attributes.position.count === track.samples.length * 2);
assert(road !== undefined, 'road ribbon mesh added');
if (road) {
  const pos = road.geometry.attributes.position.array;
  const idx = road.geometry.index.array;
  let nan = false;
  for (let i = 0; i < pos.length; i++) if (!Number.isFinite(pos[i])) nan = true;
  assert(!nan, 'road vertices contain no NaN');
  assert(idx.length === track.samples.length * 6, 'road index buffer complete (wraps around)');
}

// world builds on top of the track
const world = buildWorld(scene, track);
assert(typeof world.updateShadowCenter === 'function', 'world exposes shadow updater');
world.updateShadowCenter(1, 2); // must not throw

// --- lap tracking ----------------------------------------------------------
const S = track.samples.length;

// Virtual car drives forward along the centerline from just past the start
// line, all the way around and through it again. One lap must register.
const toV2 = (p) => ({ x: p.x, y: p.z });
let lapToasts = [];
const tracker = new LapTracker(track);
tracker.onLap = (ms) => lapToasts.push(ms);

let now = tracker.lapStart;
let prev = toV2(track.samples[9]);
for (let i = 10; i <= S + 4; i++) {
  now += 100; // 100ms per sample ~ 15 m/s
  const cur = toV2(track.samples[i % S]);
  tracker.update(prev, cur, now);
  prev = cur;
}
assert(tracker.count === 1, `full lap counted exactly once (count=${tracker.count})`);
assert(lapToasts.length === 1, 'onLap callback fired');
assert(tracker.last !== null && tracker.last > 0, `lap time recorded (${tracker.last} ms)`);
assert(tracker.best === tracker.last, 'best == first lap');

// A second short hop across the line WITHOUT passing halfway must not count.
const t2 = new LapTracker(track);
const m = {
  x: (track.finish.a.x + track.finish.b.x) / 2,
  z: (track.finish.a.z + track.finish.b.z) / 2,
};
const tan = {
  x: track.samples[1].x - track.samples[0].x,
  y: track.samples[1].z - track.samples[0].z,
};
t2.update(
  { x: m.x - tan.x, y: m.z - tan.y },
  { x: m.x + tan.x, y: m.z + tan.y },
  t2.lapStart + 5000
);
assert(t2.count === 0, 'crossing without halfway checkpoint does not count');

// Reset works.
t2.reset();
assert(t2.count === 0 && t2.halfPassed === false && t2.last === null, 'reset clears state');

// instanced scenery got populated (track dashes + world trees/posts)
const instanced = added.filter((o) => o.isInstancedMesh);
assert(instanced.length >= 5, `instanced meshes created (${instanced.length}: dashes, trees, posts...)`);
for (const im of instanced) {
  assert(im.count > 0 && im.count <= im.instanceMatrix.count, `instanced mesh "${im.geometry.type}" has ${im.count} instances`);
}

console.log(process.exitCode ? '\nSome checks FAILED' : '\nAll track/world checks passed ✔');