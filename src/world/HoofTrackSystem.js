import * as THREE from 'three';
import { getTerrainHeight, getTerrainNormal } from '../math/terrain.js';

export class HoofTrackSystem {
  constructor(scene) {
    this.maxTracks = 340;
    this.cursor = 0;

    const shape = new THREE.RingGeometry(0.044, 0.098, 12, 1, 0.35, Math.PI * 1.65);
    shape.rotateX(-Math.PI * 0.5);
    shape.rotateY(Math.PI * 0.18);

    this.ages = new Float32Array(this.maxTracks).fill(999);
    const ageAttr = new THREE.InstancedBufferAttribute(this.ages, 1);
    ageAttr.setUsage(THREE.DynamicDrawUsage);
    shape.setAttribute('aSpawnTime', ageAttr);

    this.material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.45,
      metalness: 0.05,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    });

    this.uNow = { value: 0 };
    this.material.customProgramCacheKey = () => 'hoof-track-fade-v1';
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.uTrackNow = this.uNow;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute float aSpawnTime;
          varying float vTrackFade;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vTrackFade = 1.0 - smoothstep(14.0, 26.0, max(0.0, uTrackNow - aSpawnTime));`
        );
      shader.vertexShader = 'uniform float uTrackNow;\n' + shader.vertexShader;

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying float vTrackFade;`
        )
        .replace(
          '#include <dithering_fragment>',
          `#include <dithering_fragment>
          gl_FragColor.a *= vTrackFade * 0.82;`
        );
    };

    this.mesh = new THREE.InstancedMesh(shape, this.material, this.maxTracks);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;

    const zeroM = new THREE.Matrix4().makeScale(0, 0, 0);
    const c = new THREE.Color(0x1b130d);
    for (let i = 0; i < this.maxTracks; i++) {
      this.mesh.setMatrixAt(i, zeroM);
      this.mesh.setColorAt(i, c);
    }
    scene.add(this.mesh);

    this._dummy = new THREE.Object3D();
    this._up = new THREE.Vector3(0, 1, 0);
    this._norm = new THREE.Vector3();
    this._qAlign = new THREE.Quaternion();
    this._qYaw = new THREE.Quaternion();
    this._col = new THREE.Color();
  }

  addTrack(x, z, heading, surfaceType, elapsed) {
    const y = getTerrainHeight(x, z);
    getTerrainNormal(x, z, this._norm);

    this._dummy.position.set(x, y + 0.024, z);
    this._qAlign.setFromUnitVectors(this._up, this._norm);
    this._qYaw.setFromAxisAngle(this._up, heading);
    this._dummy.quaternion.multiplyQuaternions(this._qAlign, this._qYaw);

    const scale = surfaceType === 'water' ? 1.55 : surfaceType === 'mud' ? 1.15 : 1.0;
    this._dummy.scale.set(scale, 1, scale * 1.12);
    this._dummy.updateMatrix();

    const idx = this.cursor;
    this.cursor = (this.cursor + 1) % this.maxTracks;

    this.mesh.setMatrixAt(idx, this._dummy.matrix);

    if (surfaceType === 'ice') {
      this._col.setHex(0xd4eeff);
    } else if (surfaceType === 'snow') {
      this._col.setHex(0x4c6682);
    } else if (surfaceType === 'water') {
      this._col.setHex(0xaecbe0);
    } else if (surfaceType === 'mud') {
      this._col.setHex(0x120c07);
    } else {
      this._col.setHex(0x2e251e);
    }
    this.mesh.setColorAt(idx, this._col);

    this.ages[idx] = elapsed;
    this.mesh.geometry.attributes.aSpawnTime.needsUpdate = true;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  update(elapsed) {
    this.uNow.value = elapsed;
  }

  reset() {
    this.cursor = 0;
    this.ages.fill(-999);
    const zeroM = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < this.maxTracks; i++) {
      this.mesh.setMatrixAt(i, zeroM);
    }
    this.mesh.geometry.attributes.aSpawnTime.needsUpdate = true;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
