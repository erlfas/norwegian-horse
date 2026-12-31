import * as THREE from 'three';
import { WORLD_CONFIG } from '../config.js';
import {
  clamp,
  lerp,
  smoothstep,
  simplex,
  hash2,
  FORK_CONFIG,
  getBiomeWeightsAtDist,
  getTrailCenterX,
  getTrailTangentAngle,
  getForkStateAtZ,
  getActiveBranchTangentAngle,
  isInsideTrailCorridor,
  getTerrainInfo,
  getTerrainHeight,
  getTerrainNormal
} from '../math/terrain.js';
import { createTerrainMaterial } from '../materials/shaders.js';
import { createNordicPropAssets } from './props.js';
import { COURIER_CONFIG } from '../gameplay/CourierRunSystem.js';

export class WorldManager {
  constructor(scene, textures, sharedUniforms) {
    this.scene = scene;
    this.sharedUniforms = sharedUniforms;
    this.terrainMat = createTerrainMaterial(sharedUniforms);
    this.assets = createNordicPropAssets(textures, sharedUniforms);

    this.numChunks = WORLD_CONFIG.NUM_CHUNKS;
    this.chunkLen = WORLD_CONFIG.CHUNK_LENGTH;
    this.chunkW = WORLD_CONFIG.CHUNK_WIDTH;
    this.segX = WORLD_CONFIG.CHUNK_SEG_X;
    this.segZ = WORLD_CONFIG.CHUNK_SEG_Z;

    this.caps = {
      spruce: 58,
      pine: 34,
      birch: 36,
      foliage: 110,
      boulder: 28,
      crag: 18,
      fallenLog: 4,
      signpost: 2,
      timberRamp: 3,
      fjellstue: 1,
      beacon: 12,
      water: 10,
      godRay: 5
    };

    // Pre-allocated scratch helpers to eliminate GC churn during chunk builds & 60 FPS updates
    this._buildDummy = new THREE.Object3D();
    this._buildZeroM = new THREE.Matrix4().makeScale(0, 0, 0);
    this._buildCol = new THREE.Color();
    this._waterNorm = new THREE.Vector3();
    this._waterQAlign = new THREE.Quaternion();
    this._waterQYaw = new THREE.Quaternion();
    this._rayDummy = new THREE.Object3D();
    this._rayUp = new THREE.Vector3(0, 1, 0);
    this._rayDir = new THREE.Vector3();
    this._lastRayDir = new THREE.Vector3(0, -1, 0);
    this._rayQuat = new THREE.Quaternion();
    this._raysDirty = true;
    this._nearbyObsScratch = [];
    this._nearbyForkScratch = [];

    this._initInstancedPools();
    this._initGodRayPool();
    this._initDistantMountainRing();
    this._initTerrainChunks();

    this.chunkObstacles = new Map();
    this.chunkWaters = new Map();
    this.chunkForkZones = new Map();
    this.baseChunkIndex = null;
  }

  _makePool(geo, mat, perChunk, castShadow = true, receiveShadow = true, withColors = false) {
    const total = perChunk * this.numChunks;
    const mesh = new THREE.InstancedMesh(geo, mat, total);
    mesh.frustumCulled = false;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < total; i++) {
      mesh.setMatrixAt(i, zero);
      if (withColors) mesh.setColorAt(i, white);
    }
    this.scene.add(mesh);
    return mesh;
  }

  _initInstancedPools() {
    // Ensure getTerrainNormal is imported/available via terrain helpers
    const { geos, mats } = this.assets;
    this.pools = {
      spruceTrunk: this._makePool(geos.spruceTrunkGeo, mats.spruceTrunk, this.caps.spruce, true, true),
      spruceCrown: this._makePool(geos.spruceCrownGeo, mats.spruceCrown, this.caps.spruce, true, true, true),
      pineTrunk: this._makePool(geos.pineTrunkGeo, mats.pineTrunk, this.caps.pine, true, true),
      pineCrown: this._makePool(geos.pineCrownGeo, mats.pineCrown, this.caps.pine, true, true, true),
      birchTrunk: this._makePool(geos.birchTrunkGeo, mats.birchTrunk, this.caps.birch, true, true),
      birchCrown: this._makePool(geos.birchCrownGeo, mats.birchCrown, this.caps.birch, true, true, true),
      foliage: this._makePool(geos.foliageClumpGeo, mats.foliageClump, this.caps.foliage, false, true, true),
      boulder: this._makePool(geos.boulderGeo, mats.granite, this.caps.boulder, true, true, true),
      crag: this._makePool(geos.cragGeo, mats.granite, this.caps.crag, true, true, true),
      fallenLog: this._makePool(geos.fallenLogGeo, mats.fallenLog, this.caps.fallenLog, true, true),
      signpost: this._makePool(geos.forkSignpostGeo, mats.timber, this.caps.signpost, true, true),
      timberRamp: this._makePool(geos.timberRampGeo, mats.timber, this.caps.timberRamp, true, true),
      fjellstue: this._makePool(geos.fjellstueGateGeo, mats.timber, this.caps.fjellstue, true, true),
      beacon: this._makePool(geos.beaconOrbGeo, mats.beaconGlow, this.caps.beacon, false, false, true)
    };

    const totalWater = this.caps.water * this.numChunks;
    this.waterKinds = new Float32Array(totalWater);
    const waterGeo = geos.waterPlaneGeo.clone();
    const kindAttr = new THREE.InstancedBufferAttribute(this.waterKinds, 1);
    kindAttr.setUsage(THREE.DynamicDrawUsage);
    waterGeo.setAttribute('aWaterKind', kindAttr);
    this.pools.water = this._makePool(waterGeo, mats.water, this.caps.water, false, false);
    this.pools.water.renderOrder = 2;
  }

  _initGodRayPool() {
    const coneGeo = new THREE.ConeGeometry(4.2, 26.0, 14, 1, true);
    coneGeo.translate(0, 12.5, 0);
    this.godRayMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: this.sharedUniforms.uTime,
        uRayColor: this.sharedUniforms.uGodRayColor,
        uRayStrength: this.sharedUniforms.uGodRayStrength,
        uCameraPos: this.sharedUniforms.uCameraPos
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vWorldP;
        void main() {
          vUv = uv;
          #ifdef USE_INSTANCING
            vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
            vec3 rawN = mat3(modelMatrix) * mat3(instanceMatrix) * normal;
          #else
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vec3 rawN = mat3(modelMatrix) * normal;
          #endif
          vNormalW = rawN * inversesqrt(max(dot(rawN, rawN), 1e-8));
          vWorldP = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uRayColor;
        uniform float uRayStrength;
        uniform vec3 uCameraPos;
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vWorldP;

        void main() {
          if (uRayStrength <= 0.005) discard;
          float nLen2 = dot(vNormalW, vNormalW);
          if (nLen2 < 1e-6) discard;
          vec3 nW = vNormalW * inversesqrt(nLen2);
          vec3 dCam = uCameraPos - vWorldP;
          float dist = length(dCam);
          vec3 V = dCam / max(dist, 0.001);
          float edgeSoft = pow(max(abs(dot(nW, V)), 0.0001), 1.65);
          float vertFade = smoothstep(0.0, 0.34, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
          float shimmer = 0.82 + 0.18 * sin(vUv.x * 18.8 + uTime * 0.45 + vWorldP.z * 0.1);
          float distFade = smoothstep(6.0, 22.0, dist) * (1.0 - smoothstep(140.0, 230.0, dist));
          float a = clamp(edgeSoft * vertFade * shimmer * distFade * uRayStrength * 0.16, 0.0, 1.0);
          gl_FragColor = vec4(uRayColor * a, a);
        }
      `
    });

    this.godRayOrigins = [];
    const totalRays = this.caps.godRay * this.numChunks;
    for (let i = 0; i < totalRays; i++) {
      this.godRayOrigins.push({ active: false, x: 0, y: 0, z: 0, scale: 1 });
    }
    this.pools.godRay = this._makePool(coneGeo, this.godRayMat, this.caps.godRay, false, false);
    this.pools.godRay.renderOrder = 3;
  }

  _initDistantMountainRing() {
    const segs = 96;
    const radius = 340;
    const positions = [];
    const colors = [];
    const indices = [];

    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const ang = u * Math.PI * 2.0;
      const cx = Math.cos(ang) * radius;
      const cz = Math.sin(ang) * radius;
      const ridgeH = 26 + 56 * simplex.ridged(Math.cos(ang) * 2.4 + 4.1, Math.sin(ang) * 2.4 - 1.7, 4);

      positions.push(cx, -25, cz);
      positions.push(cx * 1.04, ridgeH, cz * 1.04);

      colors.push(0.11, 0.14, 0.19);
      const snow = smoothstep(46, 72, ridgeH);
      colors.push(lerp(0.18, 0.62, snow), lerp(0.21, 0.68, snow), lerp(0.26, 0.76, snow));
    }

    for (let i = 0; i < segs; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.02,
      side: THREE.DoubleSide
    });
    this.mountainRing = new THREE.Mesh(geo, mat);
    this.mountainRing.frustumCulled = false;
    this.scene.add(this.mountainRing);
  }

  _initTerrainChunks() {
    this.chunks = [];
    const cols = this.segX + 1;
    const rows = this.segZ + 1;
    const vertCount = cols * rows;

    for (let s = 0; s < this.numChunks; s++) {
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(vertCount * 3);
      const uvs = new Float32Array(vertCount * 2);
      const biomes = new Float32Array(vertCount * 4);
      const trails = new Float32Array(vertCount);
      const indices = [];

      for (let rz = 0; rz < this.segZ; rz++) {
        for (let cx = 0; cx < this.segX; cx++) {
          const a = rz * cols + cx;
          const b = a + 1;
          const d = (rz + 1) * cols + cx;
          const c = d + 1;
          indices.push(a, b, d);
          indices.push(b, c, d);
        }
      }

      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geo.setAttribute('aBiome', new THREE.BufferAttribute(biomes, 4));
      geo.setAttribute('aTrail', new THREE.BufferAttribute(trails, 1));
      geo.setIndex(indices);

      const mesh = new THREE.Mesh(geo, this.terrainMat);
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.scene.add(mesh);

      this.chunks.push({ slot: s, chunkIndex: null, mesh, geo });
    }
  }

  _rng(chunkIdx, salt) {
    return hash2(chunkIdx * 17.31 + salt * 3.17, salt * 11.93 - chunkIdx * 5.41);
  }

  _buildChunk(slotObj, chunkIdx) {
    if (slotObj.chunkIndex !== null) {
      this.chunkObstacles.delete(slotObj.chunkIndex);
      this.chunkWaters.delete(slotObj.chunkIndex);
      this.chunkForkZones.delete(slotObj.chunkIndex);
    }
    slotObj.chunkIndex = chunkIdx;

    const zStart = -chunkIdx * this.chunkLen;
    const cols = this.segX + 1;
    const rows = this.segZ + 1;

    const posAttr = slotObj.geo.attributes.position;
    const uvAttr = slotObj.geo.attributes.uv;
    const bioAttr = slotObj.geo.attributes.aBiome;
    const trAttr = slotObj.geo.attributes.aTrail;

    for (let rz = 0; rz < rows; rz++) {
      const vz = zStart - (rz / this.segZ) * this.chunkLen;
      const centerAtZ = getTrailCenterX(vz);
      for (let cx = 0; cx < cols; cx++) {
        const u = cx / this.segX;
        const vx = centerAtZ + (u - 0.5) * this.chunkW;
        const info = getTerrainInfo(vx, vz);
        const idx = rz * cols + cx;

        posAttr.setXYZ(idx, vx, info.y, vz);
        uvAttr.setXY(idx, vx * 0.12, vz * 0.12);
        bioAttr.setXYZW(idx, info.bw.w0, info.bw.w1, info.bw.w2, info.bw.w3);
        trAttr.setX(idx, info.trailFactor);
      }
    }

    posAttr.needsUpdate = true;
    uvAttr.needsUpdate = true;
    bioAttr.needsUpdate = true;
    trAttr.needsUpdate = true;
    slotObj.geo.computeVertexNormals();

    this._populateChunkProps(slotObj.slot, chunkIdx, zStart);
  }

  _populateChunkProps(slot, chunkIdx, zStart) {
    const dummy = this._buildDummy;
    const zeroM = this._buildZeroM;
    const col = this._buildCol;

    const zMid = zStart - this.chunkLen * 0.5;
    const midDist = Math.max(0, -zMid);
    const bw = getBiomeWeightsAtDist(midDist);
    const chunkTier = 1 + Math.floor(midDist / COURIER_CONFIG.FJELLSTUE_INTERVAL);

    const obstacles = [];
    const waters = [];
    const forkZones = [];

    const finalizeSlice = (poolName, cap, usedCount, hasColor = false) => {
      const mesh = this.pools[poolName];
      const base = slot * cap;
      for (let i = usedCount; i < cap; i++) {
        mesh.setMatrixAt(base + i, zeroM);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (hasColor && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    };

    // 1. TREES
    let nSpruce = 0, nPine = 0, nBirch = 0;
    const treeCandidates = 96;
    for (let i = 0; i < treeCandidates; i++) {
      const rZ = this._rng(chunkIdx, i * 5 + 1);
      const rX = this._rng(chunkIdx, i * 5 + 2);
      const rType = this._rng(chunkIdx, i * 5 + 3);
      const rScale = this._rng(chunkIdx, i * 5 + 4);

      const vz = zStart - rZ * this.chunkLen;
      const infoCenter = getTerrainInfo(getTrailCenterX(vz), vz);
      const side = rX < 0.5 ? -1 : 1;
      const uDist = Math.abs(rX - 0.5) * 2.0;
      const minClearance = infoCenter.halfW + lerp(1.35, 3.5, bw.w2 + bw.w3);
      const offset = minClearance + Math.pow(uDist, 1.28) * (this.chunkW * 0.46 - minClearance);
      const vx = infoCenter.trailX + side * offset;
      if (isInsideTrailCorridor(vx, vz, 1.65)) continue;
      const vy = getTerrainHeight(vx, vz);

      const treeProb = bw.w0 * 0.96 + bw.w1 * 0.72 + bw.w2 * 0.12 + bw.w3 * 0.08;
      if (this._rng(chunkIdx, i * 7 + 91) > treeProb) continue;

      const pSpruce = (bw.w0 * 0.88 + bw.w1 * 0.14 + bw.w3 * 0.35) / (bw.w0 + bw.w1 + bw.w2 + bw.w3);
      const pBirch = (bw.w0 * 0.07 + bw.w1 * 0.48 + bw.w2 * 0.55) / (bw.w0 + bw.w1 + bw.w2 + bw.w3);

      const rotY = rScale * Math.PI * 2.0;
      const stunted = lerp(1.0, 0.54, clamp(bw.w2 + bw.w3 * 0.8, 0, 1));

      if (rType < pSpruce && nSpruce < this.caps.spruce) {
        const sc = (0.78 + rScale * 0.68) * stunted;
        dummy.position.set(vx, vy - 0.15, vz);
        dummy.rotation.set((rZ - 0.5) * 0.06, rotY, (rX - 0.5) * 0.06);
        dummy.scale.set(sc, sc * (0.92 + rZ * 0.25), sc);
        dummy.updateMatrix();

        const idx = slot * this.caps.spruce + nSpruce++;
        this.pools.spruceTrunk.setMatrixAt(idx, dummy.matrix);
        this.pools.spruceCrown.setMatrixAt(idx, dummy.matrix);
        col.setHSL(0.38 + (rScale - 0.5) * 0.04, 0.38, 0.15 + rZ * 0.06);
        this.pools.spruceCrown.setColorAt(idx, col);

        obstacles.push({ kind: 'tree', x: vx, y: vy, z: vz, radius: 0.48 * sc, height: 8.0 });
      } else if (rType < pSpruce + pBirch && nBirch < this.caps.birch) {
        const sc = (0.82 + rScale * 0.52) * stunted;
        dummy.position.set(vx, vy - 0.1, vz);
        dummy.rotation.set((rZ - 0.5) * 0.1, rotY, (rX - 0.5) * 0.12);
        dummy.scale.set(sc, sc, sc);
        dummy.updateMatrix();

        const idx = slot * this.caps.birch + nBirch++;
        this.pools.birchTrunk.setMatrixAt(idx, dummy.matrix);
        this.pools.birchCrown.setMatrixAt(idx, dummy.matrix);
        const autumnTint = smoothstep(0.35, 0.9, rScale + bw.w2 * 0.35);
        col.setRGB(lerp(0.24, 0.62, autumnTint), lerp(0.38, 0.44, autumnTint), lerp(0.13, 0.11, autumnTint));
        this.pools.birchCrown.setColorAt(idx, col);

        obstacles.push({ kind: 'tree', x: vx, y: vy, z: vz, radius: 0.36 * sc, height: 6.5 });
      } else if (nPine < this.caps.pine) {
        const sc = (0.82 + rScale * 0.58) * stunted;
        dummy.position.set(vx, vy - 0.15, vz);
        dummy.rotation.set((rZ - 0.5) * 0.08, rotY, (rX - 0.5) * 0.08);
        dummy.scale.set(sc, sc, sc);
        dummy.updateMatrix();

        const idx = slot * this.caps.pine + nPine++;
        this.pools.pineTrunk.setMatrixAt(idx, dummy.matrix);
        this.pools.pineCrown.setMatrixAt(idx, dummy.matrix);
        col.setHSL(0.31 + (rScale - 0.5) * 0.03, 0.34, 0.18 + rZ * 0.05);
        this.pools.pineCrown.setColorAt(idx, col);

        obstacles.push({ kind: 'tree', x: vx, y: vy, z: vz, radius: 0.46 * sc, height: 7.5 });
      }
    }
    finalizeSlice('spruceTrunk', this.caps.spruce, nSpruce);
    finalizeSlice('spruceCrown', this.caps.spruce, nSpruce, true);
    finalizeSlice('birchTrunk', this.caps.birch, nBirch);
    finalizeSlice('birchCrown', this.caps.birch, nBirch, true);
    finalizeSlice('pineTrunk', this.caps.pine, nPine);
    finalizeSlice('pineCrown', this.caps.pine, nPine, true);

    // 2. UNDERGROWTH CLUMPS
    let nFoliage = 0;
    const folDensity = Math.floor(this.caps.foliage * (bw.w0 * 0.95 + bw.w1 * 0.85 + bw.w2 * 0.9 + bw.w3 * 0.18));
    for (let i = 0; i < folDensity && nFoliage < this.caps.foliage; i++) {
      const rZ = this._rng(chunkIdx, 600 + i * 3);
      const rX = this._rng(chunkIdx, 601 + i * 3);
      const rS = this._rng(chunkIdx, 602 + i * 3);

      const vz = zStart - rZ * this.chunkLen;
      const tInfo = getTerrainInfo(getTrailCenterX(vz), vz);
      const side = rX < 0.5 ? -1 : 1;
      const off = tInfo.halfW + 0.35 + Math.pow(Math.abs(rX - 0.5) * 2.0, 1.4) * 34.0;
      const vx = tInfo.trailX + side * off;
      if (isInsideTrailCorridor(vx, vz, 0.45)) continue;
      const vy = getTerrainHeight(vx, vz);

      const sc = 0.7 + rS * 0.85;
      dummy.position.set(vx, vy - 0.03, vz);
      dummy.rotation.set(0, rS * Math.PI * 2, 0);
      dummy.scale.set(sc, sc * lerp(1.05, 0.65, bw.w2), sc);
      dummy.updateMatrix();

      const idx = slot * this.caps.foliage + nFoliage++;
      this.pools.foliage.setMatrixAt(idx, dummy.matrix);

      if (bw.dominant === 0) {
        col.setRGB(0.13 + rS * 0.08, 0.31 + rS * 0.12, 0.10);
      } else if (bw.dominant === 1) {
        col.setRGB(0.22 + rS * 0.14, 0.30 + rS * 0.08, 0.11);
      } else {
        col.setRGB(0.42 + rS * 0.16, 0.17 + rS * 0.08, 0.10 + rS * 0.04);
      }
      this.pools.foliage.setColorAt(idx, col);
    }
    finalizeSlice('foliage', this.caps.foliage, nFoliage, true);

    // 3. GLACIAL BOULDERS & CRAGS
    let nBoulder = 0, nCrag = 0;
    const rockCandidates = Math.floor(6 + bw.w1 * 12 + bw.w2 * 18 + bw.w3 * 22);
    for (let i = 0; i < rockCandidates && nBoulder < this.caps.boulder; i++) {
      const rZ = this._rng(chunkIdx, 1100 + i * 4);
      const rX = this._rng(chunkIdx, 1101 + i * 4);
      const rS = this._rng(chunkIdx, 1102 + i * 4);
      const vz = zStart - rZ * this.chunkLen;
      const tInfo = getTerrainInfo(getTrailCenterX(vz), vz);
      const side = rX < 0.5 ? -1 : 1;
      const off = tInfo.halfW + 1.6 + Math.pow(Math.abs(rX - 0.5) * 2.0, 1.2) * 42.0;
      const vx = tInfo.trailX + side * off;
      if (isInsideTrailCorridor(vx, vz, 1.85)) continue;
      const vy = getTerrainHeight(vx, vz);

      const sx = 0.8 + rS * 2.1;
      const sy = sx * (0.65 + this._rng(chunkIdx, 1103 + i) * 0.55);
      dummy.position.set(vx, vy - 0.25, vz);
      dummy.rotation.set(rZ * 0.3, rS * 6.28, rX * 0.3);
      dummy.scale.set(sx, sy, sx * 0.92);
      dummy.updateMatrix();

      const idx = slot * this.caps.boulder + nBoulder++;
      this.pools.boulder.setMatrixAt(idx, dummy.matrix);
      const shade = 0.72 + rS * 0.35;
      col.setRGB(shade, shade * 1.01, shade * 1.03);
      this.pools.boulder.setColorAt(idx, col);

      // Register EVERY spawned granite boulder with accurate 3D visual radius so none can ever be ghosted through!
      obstacles.push({
        kind: 'boulder',
        x: vx,
        y: vy,
        z: vz,
        radius: sx * 1.04,
        height: Math.max(1.1, sy * 1.2)
      });
    }

    const cragCount = Math.floor(bw.w3 * 16 + bw.w2 * 3);
    for (let i = 0; i < cragCount && nCrag < this.caps.crag; i++) {
      const rZ = this._rng(chunkIdx, 1500 + i * 3);
      const rX = this._rng(chunkIdx, 1501 + i * 3);
      const rS = this._rng(chunkIdx, 1502 + i * 3);
      const vz = zStart - rZ * this.chunkLen;
      const tInfo = getTerrainInfo(getTrailCenterX(vz), vz);
      const side = i % 2 === 0 ? -1 : 1;
      const off = tInfo.halfW + 3.8 + rX * 36.0;
      const vx = tInfo.trailX + side * off;
      if (isInsideTrailCorridor(vx, vz, 3.2)) continue;
      const vy = getTerrainHeight(vx, vz);

      const sc = 0.85 + rS * 1.65;
      dummy.position.set(vx, vy - 1.2, vz);
      dummy.rotation.set((rZ - 0.5) * 0.2, rS * 6.28, -side * (0.08 + rX * 0.14));
      dummy.scale.set(sc, sc * (0.9 + rX * 0.6), sc);
      dummy.updateMatrix();

      const idx = slot * this.caps.crag + nCrag++;
      this.pools.crag.setMatrixAt(idx, dummy.matrix);
      const snowBright = lerp(0.65, 1.02, rS * bw.w3);
      col.setRGB(snowBright * 0.92, snowBright * 0.96, snowBright);
      this.pools.crag.setColorAt(idx, col);

      // Register EVERY jagged Alpine Crag spire as a solid fatal granite rock obstacle!
      obstacles.push({
        kind: 'crag',
        x: vx,
        y: vy,
        z: vz,
        radius: sc * 1.9,
        height: sc * 7.2
      });
    }

    // 4. JUMPABLE TRAIL OBSTACLES, BRANCHING FORK LANDMARKS, FJELLSTUE GATES & REFLECTIVE WATER
    let nLogs = 0;
    let nWater = 0;
    let nSign = 0;
    let nRamp = 0;
    let nFjellstue = 0;
    let nBeacon = 0;
    let gateZInChunk = null;

    const zEnd = zStart - this.chunkLen;
    const chunkContainsZ = (tz) => tz <= zStart && tz > zEnd;

    // 4.0 Fjellstue Mountain Lodge Checkpoint Archway & Twin Blazing Bonfires (every 1,080 m)
    const minGateIdx = Math.max(1, Math.ceil(-zStart / COURIER_CONFIG.FJELLSTUE_INTERVAL));
    const maxGateIdx = Math.floor(-zEnd / COURIER_CONFIG.FJELLSTUE_INTERVAL);
    for (let gIdx = minGateIdx; gIdx <= maxGateIdx; gIdx++) {
      const zGate = -(gIdx * COURIER_CONFIG.FJELLSTUE_INTERVAL);
      if (chunkContainsZ(zGate) && nFjellstue < this.caps.fjellstue) {
        gateZInChunk = zGate;
        const gx = getTrailCenterX(zGate);
        const gy = getTerrainHeight(gx, zGate);
        const gYaw = getTrailTangentAngle(zGate);

        dummy.position.set(gx, gy - 0.08, zGate);
        dummy.rotation.set(0, gYaw, 0);
        dummy.scale.setScalar(1.0);
        dummy.updateMatrix();
        this.pools.fjellstue.setMatrixAt(slot * this.caps.fjellstue + nFjellstue++, dummy.matrix);

        // Twin blazing HDR bonfire flames atop the stone braziers (x = +-4.75, z = +1.15 local)
        const cosG = Math.cos(gYaw);
        const sinG = Math.sin(gYaw);
        for (const side of [-1, 1]) {
          const lx = side * 4.75;
          const lz = 1.15;
          const wx = gx + lx * cosG + lz * sinG;
          const wz = zGate - lx * sinG + lz * cosG;
          const wy = getTerrainHeight(wx, wz);

          if (nBeacon < this.caps.beacon) {
            dummy.position.set(wx, wy + 1.38, wz);
            dummy.rotation.set(0, gIdx * 0.7, 0);
            dummy.scale.set(2.25, 2.55, 2.25);
            dummy.updateMatrix();
            const bOuter = slot * this.caps.beacon + nBeacon++;
            this.pools.beacon.setMatrixAt(bOuter, dummy.matrix);
            col.setHex(0xffa424);
            this.pools.beacon.setColorAt(bOuter, col);
          }
          if (nBeacon < this.caps.beacon) {
            dummy.position.set(wx, wy + 1.72, wz);
            dummy.rotation.set(0, -gIdx * 0.9, 0);
            dummy.scale.set(1.25, 1.85, 1.25);
            dummy.updateMatrix();
            const bCore = slot * this.caps.beacon + nBeacon++;
            this.pools.beacon.setMatrixAt(bCore, dummy.matrix);
            col.setHex(0xff4e12);
            this.pools.beacon.setColorAt(bCore, col);
          }
        }
      }
    }

    // Check if any Periodic Trail Fork milestones fall inside this chunk [zEnd .. zStart]
    const minDist = Math.max(0, -zStart);
    const maxDist = Math.max(0, -zEnd);
    const firstIdx = Math.max(0, Math.floor((minDist - FORK_CONFIG.FIRST_FORK_DIST - FORK_CONFIG.FORK_LENGTH) / FORK_CONFIG.FORK_PERIOD));
    const lastIdx = Math.floor((maxDist - FORK_CONFIG.FIRST_FORK_DIST + 20) / FORK_CONFIG.FORK_PERIOD);

    for (let fIdx = firstIdx; fIdx <= lastIdx; fIdx++) {
      if (fIdx < 0) continue;
      const fStartDist = FORK_CONFIG.FIRST_FORK_DIST + fIdx * FORK_CONFIG.FORK_PERIOD;
      const fLen = FORK_CONFIG.FORK_LENGTH;

      // 4A. Fork Entrance Signpost & Dual Glowing Waystones (u = 0.04)
      const zSign = -(fStartDist + 0.04 * fLen);
      if (chunkContainsZ(zSign) && nSign < this.caps.signpost) {
        const fk = getForkStateAtZ(zSign);
        const sx = fk.baseCenterX;
        const sy = getTerrainHeight(sx, zSign);
        const yaw = getTrailTangentAngle(zSign);

        dummy.position.set(sx, sy - 0.1, zSign);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.setScalar(1.08);
        dummy.updateMatrix();
        this.pools.signpost.setMatrixAt(slot * this.caps.signpost + nSign++, dummy.matrix);

        // Glowing Emerald-Gold Waystone on Safe Side, Blazing Amber-Crimson Torch on Daredevil Side!
        if (nBeacon + 2 <= this.caps.beacon) {
          // Safe beacon
          const safeBx = sx - fk.daredevilSide * 1.45;
          dummy.position.set(safeBx, getTerrainHeight(safeBx, zSign) + 0.95, zSign);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.setScalar(1.05);
          dummy.updateMatrix();
          const bSafeIdx = slot * this.caps.beacon + nBeacon++;
          this.pools.beacon.setMatrixAt(bSafeIdx, dummy.matrix);
          col.setHex(0x4ef29c);
          this.pools.beacon.setColorAt(bSafeIdx, col);

          // Daredevil beacon
          const dareBx = sx + fk.daredevilSide * 1.45;
          dummy.position.set(dareBx, getTerrainHeight(dareBx, zSign) + 1.05, zSign);
          dummy.scale.setScalar(1.18);
          dummy.updateMatrix();
          const bDareIdx = slot * this.caps.beacon + nBeacon++;
          this.pools.beacon.setMatrixAt(bDareIdx, dummy.matrix);
          col.setHex(0xff6820);
          this.pools.beacon.setColorAt(bDareIdx, col);
        }
      }

      // 4B. Central Divider Island Crag Spire (u = 0.45) separating Safe Valley & Daredevil Ridge
      const zIsland = -(fStartDist + 0.45 * fLen);
      if (chunkContainsZ(zIsland) && nCrag < this.caps.crag) {
        const ix = getTrailCenterX(zIsland);
        const iy = getTerrainHeight(ix, zIsland);
        dummy.position.set(ix, iy - 1.0, zIsland);
        dummy.rotation.set(0, fIdx * 1.7, 0);
        dummy.scale.set(1.45, 1.35, 1.55);
        dummy.updateMatrix();
        const cIdx = slot * this.caps.crag + nCrag++;
        this.pools.crag.setMatrixAt(cIdx, dummy.matrix);
        col.setRGB(0.66, 0.70, 0.74);
        this.pools.crag.setColorAt(cIdx, col);
        obstacles.push({ kind: 'crag', x: ix, y: iy, z: zIsland, radius: 2.75, height: 9.5 });
      }

      // 4C. Safe Valley Stamina Sanctuary Spring & Golden Cloudberry Glow-Stones (u = 0.52)
      const zSanct = -(fStartDist + 0.52 * fLen);
      if (chunkContainsZ(zSanct)) {
        const fkS = getForkStateAtZ(zSanct);
        const sx = fkS.safeX;
        const sy = getTerrainHeight(sx, zSanct);

        if (nWater < this.caps.water) {
          const sYaw = 0.3;
          getTerrainNormal(sx, zSanct, this._waterNorm);
          this._waterQAlign.setFromUnitVectors(this._rayUp, this._waterNorm);
          this._waterQYaw.setFromAxisAngle(this._rayUp, sYaw);
          dummy.position.set(sx, sy + 0.048, zSanct);
          dummy.quaternion.multiplyQuaternions(this._waterQAlign, this._waterQYaw);
          dummy.scale.set(3.8, 1.0, 4.4);
          dummy.updateMatrix();
          dummy.rotation.set(0, 0, 0);
          const wIdx = slot * this.caps.water + nWater++;
          this.pools.water.setMatrixAt(wIdx, dummy.matrix);
          this.waterKinds[wIdx] = 0.0;
          waters.push({
            kind: 'puddle',
            x: sx,
            z: zSanct,
            rx: 1.8,
            rz: 2.0,
            cosY: Math.cos(-sYaw),
            sinY: Math.sin(-sYaw)
          });
        }

        for (const side of [-1, 1]) {
          if (nBeacon < this.caps.beacon) {
            const bx = sx + side * 2.15;
            dummy.position.set(bx, getTerrainHeight(bx, zSanct) + 0.45, zSanct);
            dummy.rotation.set(0, side * 0.6, 0);
            dummy.scale.setScalar(0.95);
            dummy.updateMatrix();
            const bIdx = slot * this.caps.beacon + nBeacon++;
            this.pools.beacon.setMatrixAt(bIdx, dummy.matrix);
            col.setHex(0x52f5a8);
            this.pools.beacon.setColorAt(bIdx, col);
          }
        }

        forkZones.push({
          kind: 'stamina_spring',
          forkIndex: fIdx,
          x: sx,
          y: sy,
          z: zSanct,
          radius: 4.3
        });
      }

      // 4D. Daredevil High Ridge Broken Timber Bridge Launch Ramp & Gorge Leap (u = 0.545 .. 0.648)
      const zLaunch = -(fStartDist + 0.546 * fLen);
      if (chunkContainsZ(zLaunch) && nRamp < this.caps.timberRamp) {
        const fkD = getForkStateAtZ(zLaunch);
        const dx = fkD.dareX;
        const dy = getTerrainHeight(dx, zLaunch);
        const brYaw = getActiveBranchTangentAngle(dx, zLaunch);

        dummy.position.set(dx, dy - 0.06, zLaunch);
        dummy.rotation.set(0, brYaw, 0);
        dummy.scale.set(1.0, 1.0, 1.0);
        dummy.updateMatrix();
        this.pools.timberRamp.setMatrixAt(slot * this.caps.timberRamp + nRamp++, dummy.matrix);

        // Two blazing amber torches flanking the gorge jump takeoff lip!
        for (const side of [-1, 1]) {
          if (nBeacon < this.caps.beacon) {
            const tx = dx + Math.cos(brYaw) * side * 2.05;
            const tz = zLaunch - Math.sin(brYaw) * side * 2.05;
            dummy.position.set(tx, dy + 0.95, tz);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.setScalar(1.1);
            dummy.updateMatrix();
            const bIdx = slot * this.caps.beacon + nBeacon++;
            this.pools.beacon.setMatrixAt(bIdx, dummy.matrix);
            col.setHex(0xff7724);
            this.pools.beacon.setColorAt(bIdx, col);
          }
        }

        // Broken landing abutment across the gorge
        const zLand = -(fStartDist + 0.652 * fLen);
        if (nRamp < this.caps.timberRamp) {
          const fkLand = getForkStateAtZ(zLand);
          const lx = fkLand.active ? fkLand.dareX : dx;
          const ly = getTerrainHeight(lx, zLand);
          const lYaw = getActiveBranchTangentAngle(lx, zLand);
          dummy.position.set(lx, ly - 0.14, zLand);
          dummy.rotation.set(0, lYaw + Math.PI, 0);
          dummy.scale.set(1.0, 0.78, 0.85);
          dummy.updateMatrix();
          this.pools.timberRamp.setMatrixAt(slot * this.caps.timberRamp + nRamp++, dummy.matrix);
        }

        const zGorgeMid = -(fStartDist + 0.598 * fLen);
        const fkMid = getForkStateAtZ(zGorgeMid);
        const gx = fkMid.active ? fkMid.dareX : dx;
        forkZones.push({
          kind: 'daredevil_gorge',
          forkIndex: fIdx,
          x: gx,
          zLaunch,
          zMid: zGorgeMid,
          zLand: -(fStartDist + 0.648 * fLen),
          launchY: dy,
          halfWidth: 3.45
        });
      }
    }

    const midForkState = getForkStateAtZ(zMid);

    // Standard single-trail obstacles only spawn outside active fork splits (and escalate with Wilderness Tier!)
    if (chunkIdx >= 1 && !midForkState.active) {
      const tierBoost = Math.min(chunkTier - 1, 4) * 0.055;
      const slotConfigs = [
        {
          roll: this._rng(chunkIdx, 2001),
          uZ: 0.24 + this._rng(chunkIdx, 2002) * 0.24,
          threshLog: 0.68 + tierBoost,
          threshStream: 0.68 + tierBoost,
          threshRock: 0.62 + tierBoost,
          saltBase: 2003
        }
      ];

      // Wilderness Tier 2+ introduces occasional staggered double-obstacle rhythm challenges
      if (chunkTier >= 2) {
        const secondChance = clamp((chunkTier - 1) * 0.22, 0, 0.58);
        if (this._rng(chunkIdx, 2050) < secondChance) {
          slotConfigs.push({
            roll: 0.1, // Guaranteed when secondChance passes
            uZ: 0.72 + this._rng(chunkIdx, 2051) * 0.16,
            threshLog: 1.0,
            threshStream: 1.0,
            threshRock: 1.0,
            saltBase: 2055
          });
        }
      }

      for (const scfg of slotConfigs) {
        const featZ = zStart - scfg.uZ * this.chunkLen;
        if (gateZInChunk !== null && Math.abs(featZ - gateZInChunk) < 14.0) continue;

        const featX = getTrailCenterX(featZ);
        const featYaw = getTrailTangentAngle(featZ);
        const featY = getTerrainHeight(featX, featZ);

        if (bw.dominant === 0 && scfg.roll < scfg.threshLog && nLogs < this.caps.fallenLog) {
          dummy.position.set(featX, featY + 0.04, featZ);
          dummy.rotation.set(0, featYaw + (this._rng(chunkIdx, scfg.saltBase) - 0.5) * 0.28, 0);
          dummy.scale.set(1.08, 0.95, 1.0);
          dummy.updateMatrix();
          this.pools.fallenLog.setMatrixAt(slot * this.caps.fallenLog + nLogs++, dummy.matrix);

          obstacles.push({
            kind: 'log',
            x: featX,
            y: featY,
            z: featZ,
            yaw: dummy.rotation.y,
            halfWidth: 2.8,
            depth: 0.55,
            jumpHeight: 0.72
          });
        } else if (bw.dominant === 1 && scfg.roll < scfg.threshStream && nWater < this.caps.water) {
          const stYaw = featYaw + 0.15;
          dummy.position.set(featX, featY + 0.055, featZ);
          dummy.rotation.set(0, stYaw, 0);
          dummy.scale.set(15.0, 1.0, 3.1);
          dummy.updateMatrix();

          const wIdx = slot * this.caps.water + nWater++;
          this.pools.water.setMatrixAt(wIdx, dummy.matrix);
          this.waterKinds[wIdx] = 1.0;

          waters.push({
            kind: 'stream',
            x: featX,
            z: featZ,
            rx: 6.5,
            rz: 1.65,
            cosY: Math.cos(-stYaw),
            sinY: Math.sin(-stYaw)
          });

          for (let sb = -1; sb <= 1; sb += 2) {
            if (nBoulder < this.caps.boulder) {
              const bx = featX + sb * 2.35;
              const bz = featZ + sb * 0.35;
              const by = getTerrainHeight(bx, bz);
              dummy.position.set(bx, by - 0.15, bz);
              dummy.rotation.set(0.1, sb * 1.2, 0);
              dummy.scale.set(0.95, 0.55, 0.85);
              dummy.updateMatrix();
              const bIdx = slot * this.caps.boulder + nBoulder++;
              this.pools.boulder.setMatrixAt(bIdx, dummy.matrix);
              col.setRGB(0.62, 0.66, 0.68);
              this.pools.boulder.setColorAt(bIdx, col);
              obstacles.push({
                kind: 'boulder',
                x: bx,
                y: by,
                z: bz,
                radius: 0.88,
                height: 0.42
              });
            }
          }
          obstacles.push({
            kind: 'stream_rocks',
            x: featX,
            y: featY,
            z: featZ,
            yaw: featYaw + 0.15,
            halfWidth: 3.1,
            depth: 0.75,
            jumpHeight: 0.52
          });
        } else if ((bw.dominant === 2 || bw.dominant === 3) && scfg.roll < scfg.threshRock && nBoulder < this.caps.boulder) {
          const offsetSide = (this._rng(chunkIdx, scfg.saltBase + 5) - 0.5) * 1.6;
          const rx = featX + offsetSide;
          const ry = getTerrainHeight(rx, featZ);
          dummy.position.set(rx, ry - 0.22, featZ);
          dummy.rotation.set(0.06, featYaw + 0.2, 0.04);
          dummy.scale.set(1.65, 0.62, 0.85);
          dummy.updateMatrix();
          const bIdx = slot * this.caps.boulder + nBoulder++;
          this.pools.boulder.setMatrixAt(bIdx, dummy.matrix);
          col.setRGB(0.75, 0.78, 0.82);
          this.pools.boulder.setColorAt(bIdx, col);

          obstacles.push({
            kind: 'rock_ledge',
            x: rx,
            y: ry,
            z: featZ,
            yaw: featYaw + 0.2,
            halfWidth: 1.6,
            depth: 0.75,
            jumpHeight: 0.72
          });
        }
      }
    }

    const puddleTargets = Math.floor(bw.w0 * 5 + bw.w1 * 3 + bw.w2 * 6 + bw.w3 * 4);
    for (let i = 0; i < puddleTargets && nWater < this.caps.water; i++) {
      const rZ = this._rng(chunkIdx, 2400 + i * 3);
      const rX = this._rng(chunkIdx, 2401 + i * 3);
      const rS = this._rng(chunkIdx, 2402 + i * 3);

      const vz = zStart - rZ * this.chunkLen;
      if (gateZInChunk !== null && Math.abs(vz - gateZInChunk) < 10.0) continue;

      const fkP = getForkStateAtZ(vz);
      const tCenter = fkP.active ? fkP.safeX : getTrailCenterX(vz);
      const isIce = bw.w3 > 0.38 || (bw.w2 > 0.45 && bw.w3 > 0.15 && i === 0);
      const isBog = !isIce && bw.w2 > 0.45 && (i % 2 === 1 || rS > 0.55);

      // Place Black Ice sheets & occasional Peat Bogs right across trail bends so steering/jumping matters!
      const off = isIce
        ? (rX - 0.5) * 2.8
        : isBog
          ? (i === 1 ? (rX - 0.5) * 2.4 : (rX < 0.5 ? -1 : 1) * (2.6 + rS * 8.5))
          : (rX - 0.5) * 3.4;
      const vx = tCenter + off;
      const vy = getTerrainHeight(vx, vz);

      const sx = isIce ? 4.8 + rS * 3.0 : isBog ? 4.8 + rS * 4.8 : 1.7 + rS * 2.2;
      const sz = isIce ? 5.8 + rX * 3.8 : isBog ? 4.2 + rX * 4.5 : 2.2 + rX * 2.9;

      const rotY = isIce ? getTrailTangentAngle(vz) + (rS - 0.5) * 0.3 : rS * Math.PI;
      getTerrainNormal(vx, vz, this._waterNorm);
      this._waterQAlign.setFromUnitVectors(this._rayUp, this._waterNorm);
      this._waterQYaw.setFromAxisAngle(this._rayUp, rotY);

      dummy.position.set(vx, vy + 0.048, vz);
      dummy.quaternion.multiplyQuaternions(this._waterQAlign, this._waterQYaw);
      dummy.scale.set(sx, 1.0, sz);
      dummy.updateMatrix();
      dummy.rotation.set(0, 0, 0);

      const wIdx = slot * this.caps.water + nWater++;
      this.pools.water.setMatrixAt(wIdx, dummy.matrix);
      this.waterKinds[wIdx] = isIce ? 3.0 : isBog ? 2.0 : 0.0;

      waters.push({
        kind: isIce ? 'ice' : isBog ? 'bog' : 'puddle',
        x: vx,
        z: vz,
        rx: sx * 0.46,
        rz: sz * 0.46,
        cosY: Math.cos(-rotY),
        sinY: Math.sin(-rotY)
      });
    }

    finalizeSlice('boulder', this.caps.boulder, nBoulder, true);
    finalizeSlice('crag', this.caps.crag, nCrag, true);
    finalizeSlice('fallenLog', this.caps.fallenLog, nLogs);
    finalizeSlice('signpost', this.caps.signpost, nSign);
    finalizeSlice('timberRamp', this.caps.timberRamp, nRamp);
    finalizeSlice('fjellstue', this.caps.fjellstue, nFjellstue);
    finalizeSlice('beacon', this.caps.beacon, nBeacon, true);
    finalizeSlice('water', this.caps.water, nWater);
    this.pools.water.geometry.attributes.aWaterKind.needsUpdate = true;

    // 5. VOLUMETRIC GOD-RAY ANCHOR ORIGINS
    const rayDensity = Math.ceil(this.caps.godRay * (bw.w0 * 1.0 + bw.w1 * 0.85 + bw.w2 * 0.45 + bw.w3 * 0.4));
    const rayBase = slot * this.caps.godRay;
    for (let i = 0; i < this.caps.godRay; i++) {
      const entry = this.godRayOrigins[rayBase + i];
      if (i < rayDensity) {
        const rZ = this._rng(chunkIdx, 3100 + i * 2);
        const rX = this._rng(chunkIdx, 3101 + i * 2);
        const vz = zStart - rZ * this.chunkLen;
        const vx = getTrailCenterX(vz) + (rX - 0.5) * 24.0;
        const vy = getTerrainHeight(vx, vz);
        entry.active = true;
        entry.x = vx;
        entry.y = vy - 0.5;
        entry.z = vz;
        entry.scale = 0.85 + rZ * 0.65;
      } else {
        entry.active = false;
        this.pools.godRay.setMatrixAt(rayBase + i, zeroM);
      }
    }

    this.chunkObstacles.set(chunkIdx, obstacles);
    this.chunkWaters.set(chunkIdx, waters);
    this.chunkForkZones.set(chunkIdx, forkZones);
  }

  update(playerX, playerZ, sunDir) {
    this.mountainRing.position.set(playerX, 0, playerZ);

    const curChunk = Math.floor(Math.max(0, -playerZ) / this.chunkLen);
    const desiredBase = curChunk - WORLD_CONFIG.CHUNKS_BEHIND;

    if (this.baseChunkIndex !== desiredBase) {
      const needed = new Set();
      for (let c = desiredBase; c < desiredBase + this.numChunks; c++) needed.add(c);

      const freeSlots = [];
      for (const ch of this.chunks) {
        if (ch.chunkIndex !== null && needed.has(ch.chunkIndex)) {
          needed.delete(ch.chunkIndex);
        } else {
          freeSlots.push(ch);
        }
      }

      let ptr = 0;
      for (const cIdx of needed) {
        this._buildChunk(freeSlots[ptr++], cIdx);
      }
      this.baseChunkIndex = desiredBase;
      this._raysDirty = true;
    }

    if (this.sharedUniforms.uGodRayStrength.value > 0.005) {
      const rayDir = this._rayDir.copy(sunDir).normalize();
      rayDir.y = Math.max(0.22, rayDir.y);
      rayDir.normalize();

      if (this._raysDirty || rayDir.distanceToSquared(this._lastRayDir) > 1.5e-5) {
        this._lastRayDir.copy(rayDir);
        this._raysDirty = false;
        const dummy = this._rayDummy;
        const q = this._rayQuat.setFromUnitVectors(this._rayUp, rayDir);

        const total = this.godRayOrigins.length;
        for (let i = 0; i < total; i++) {
          const g = this.godRayOrigins[i];
          if (!g.active) continue;
          dummy.position.set(g.x, g.y, g.z);
          dummy.quaternion.copy(q);
          dummy.scale.set(g.scale, 1.0, g.scale);
          dummy.updateMatrix();
          this.pools.godRay.setMatrixAt(i, dummy.matrix);
        }
        this.pools.godRay.instanceMatrix.needsUpdate = true;
      }
    }
  }

  resetObstructionFlags() {
    for (const list of this.chunkObstacles.values()) {
      for (let i = 0; i < list.length; i++) {
        if (list[i]._leapRewarded !== undefined) {
          list[i]._leapRewarded = undefined;
        }
      }
    }
  }

  isPointInWater(x, z) {
    const curChunk = Math.floor(Math.max(0, -z) / this.chunkLen);
    for (let c = curChunk - 1; c <= curChunk + 1; c++) {
      const list = this.chunkWaters.get(c);
      if (!list) continue;
      for (let i = 0; i < list.length; i++) {
        const w = list[i];
        const dx = x - w.x;
        const dz = z - w.z;
        const lx = dx * w.cosY - dz * w.sinY;
        const lz = dx * w.sinY + dz * w.cosY;
        const nx = lx / w.rx;
        const nz = lz / w.rz;
        if (nx * nx + nz * nz <= 1.0) return w.kind;
      }
    }
    return null;
  }

  getNearbyObstacles(z) {
    const curChunk = Math.floor(Math.max(0, -z) / this.chunkLen);
    const out = this._nearbyObsScratch;
    out.length = 0;
    for (let c = curChunk - 1; c <= curChunk + 1; c++) {
      const list = this.chunkObstacles.get(c);
      if (list) {
        for (let i = 0; i < list.length; i++) out.push(list[i]);
      }
    }
    return out;
  }

  getNearbyForkZones(z) {
    const curChunk = Math.floor(Math.max(0, -z) / this.chunkLen);
    const out = this._nearbyForkScratch;
    out.length = 0;
    for (let c = curChunk - 1; c <= curChunk + 1; c++) {
      const list = this.chunkForkZones.get(c);
      if (list) {
        for (let i = 0; i < list.length; i++) out.push(list[i]);
      }
    }
    return out;
  }
}
