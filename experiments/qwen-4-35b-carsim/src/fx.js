// Pooled skid marks: little dark quads dropped under the rear wheels while
// drifting. Reused in a ring buffer so we never allocate mid-race.

import * as THREE from 'three';

const POOL_SIZE = 160;
const MARK_LIFE = 3; // seconds (keep < POOL_SIZE / emission rate)

export class SkidMarks {
  constructor(scene) {
    this.scene = scene;
    this.geo = new THREE.PlaneGeometry(0.28, 0.55);
    this.geo.rotateX(-Math.PI / 2);
    this.pool = [];
    for (let i = 0; i < POOL_SIZE; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x101010,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.visible = false;
      mesh.renderOrder = 1;
      scene.add(mesh);
      this.pool.push({ mesh, mat, age: Infinity });
    }
    this.cursor = 0;
  }

  /** Drop a pair of marks at the given XZ positions, oriented along `heading`. */
  emit(xL, zL, xR, zR, heading) {
    for (const [x, z] of [[xL, zL], [xR, zR]]) {
      const mark = this.pool[this.cursor];
      this.cursor = (this.cursor + 1) % POOL_SIZE;
      mark.mesh.position.set(x, 0.04, z);
      mark.mesh.rotation.y = heading;
      mark.mesh.visible = true;
      mark.mat.opacity = 0.55;
      mark.age = 0;
    }
  }

  update(dt) {
    for (const mark of this.pool) {
      if (mark.age > MARK_LIFE) continue;
      mark.age += dt;
      const t = mark.age / MARK_LIFE;
      if (t >= 1) {
        mark.mesh.visible = false;
        mark.mat.opacity = 0;
      } else {
        mark.mat.opacity = 0.55 * (1 - t);
      }
    }
  }
}