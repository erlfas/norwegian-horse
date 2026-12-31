import * as THREE from 'three';

export class HoofParticleSystem {
  constructor(scene) {
    this.maxParticles = 440;
    this.cursor = 0;

    const geo = new THREE.IcosahedronGeometry(0.065, 0);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.55,
      metalness: 0.05
    });

    this.mesh = new THREE.InstancedMesh(geo, mat, this.maxParticles);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;

    this.particles = [];
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const c = new THREE.Color(0xffffff);
    for (let i = 0; i < this.maxParticles; i++) {
      this.mesh.setMatrixAt(i, zero);
      this.mesh.setColorAt(i, c);
      this.particles.push({
        active: false,
        age: 0,
        life: 0.6,
        x: 0, y: 0, z: 0,
        vx: 0, vy: 0, vz: 0,
        rx: 0, ry: 0,
        gravity: 13.5,
        scale: 1
      });
    }

    scene.add(this.mesh);
    this._dummy = new THREE.Object3D();
    this._col = new THREE.Color();
  }

  spawnBurst(worldPos, heading, speed, surfaceType, count = 8, energyScale = 1.0) {
    const backX = Math.sin(heading);
    const backZ = Math.cos(heading);
    const rightX = Math.cos(heading);
    const rightZ = -Math.sin(heading);

    for (let i = 0; i < count; i++) {
      const p = this.particles[this.cursor];
      const idx = this.cursor;
      this.cursor = (this.cursor + 1) % this.maxParticles;

      p.active = true;
      p.age = 0;
      p.life = (0.38 + Math.random() * 0.36) * (surfaceType === 'snow' ? 1.25 : 1.0);
      p.x = worldPos.x + (Math.random() - 0.5) * 0.16;
      p.y = worldPos.y + 0.05 + Math.random() * 0.06;
      p.z = worldPos.z + (Math.random() - 0.5) * 0.16;

      const kickBack = (1.6 + speed * 0.24 + Math.random() * 2.4) * energyScale;
      const sideSpread = (Math.random() - 0.5) * (surfaceType === 'water' ? 4.8 : 2.8) * energyScale;
      const upKick = (2.2 + Math.random() * 3.4 + speed * 0.08) * energyScale;

      p.vx = backX * kickBack + rightX * sideSpread;
      p.vy = upKick * (surfaceType === 'water' ? 1.22 : 1.0);
      p.vz = backZ * kickBack + rightZ * sideSpread;
      p.rx = (Math.random() - 0.5) * 10;
      p.ry = (Math.random() - 0.5) * 10;

      if (surfaceType === 'ice') {
        p.gravity = 13.0;
        p.scale = (0.5 + Math.random() * 0.65) * energyScale;
        this._col.setRGB(0.82 + Math.random() * 0.16, 0.94 + Math.random() * 0.06, 1.0);
      } else if (surfaceType === 'water') {
        p.gravity = 14.5;
        p.scale = (0.55 + Math.random() * 0.75) * energyScale;
        this._col.setRGB(0.76 + Math.random() * 0.2, 0.89 + Math.random() * 0.1, 0.98);
      } else if (surfaceType === 'mud') {
        p.gravity = 16.5;
        p.scale = (0.7 + Math.random() * 0.85) * energyScale;
        const m = 0.08 + Math.random() * 0.08;
        this._col.setRGB(m * 1.45, m * 1.0, m * 0.68);
      } else if (surfaceType === 'snow') {
        p.gravity = 8.2;
        p.scale = (0.8 + Math.random() * 0.95) * energyScale;
        const s = 0.85 + Math.random() * 0.14;
        this._col.setRGB(s * 0.95, s * 0.98, s);
      } else {
        p.gravity = 14.0;
        p.scale = (0.55 + Math.random() * 0.75) * energyScale;
        const g = 0.28 + Math.random() * 0.16;
        this._col.setRGB(g * 1.12, g * 1.0, g * 0.86);
      }

      this.mesh.setColorAt(idx, this._col);
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  update(dt) {
    let dirty = false;
    const zero = this._dummy;
    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      dirty = true;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        zero.scale.set(0, 0, 0);
        zero.updateMatrix();
        this.mesh.setMatrixAt(i, zero.matrix);
        continue;
      }
      p.vy -= p.gravity * dt;
      p.vx *= 1.0 - 1.4 * dt;
      p.vz *= 1.0 - 1.4 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const t = p.age / p.life;
      const sc = p.scale * (1.0 - t * t * 0.88);
      zero.position.set(p.x, p.y, p.z);
      zero.rotation.set(p.age * p.rx, p.age * p.ry, 0);
      zero.scale.setScalar(Math.max(0.001, sc));
      zero.updateMatrix();
      this.mesh.setMatrixAt(i, zero.matrix);
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
  }

  reset() {
    this.cursor = 0;
    const zeroM = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < this.maxParticles; i++) {
      this.particles[i].active = false;
      this.mesh.setMatrixAt(i, zeroM);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
