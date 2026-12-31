import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import { lerp, simplex } from '../math/terrain.js';
import { buildLoftGeometry } from '../geometry/loft.js';
import { createReflectiveWaterMaterial } from '../materials/shaders.js';

export function createNordicPropAssets(textures, sharedUniforms) {
  // 1. Norway Spruce: Tall tapered dark scaly trunk + multi-tiered drooping boreal bough cones
  const spruceTrunkGeo = new THREE.CylinderGeometry(0.11, 0.42, 14.0, 7, 1);
  spruceTrunkGeo.translate(0, 7.0, 0);

  const boughGeos = [];
  const tiers = 7;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const radius = lerp(3.1, 0.75, t);
    const height = lerp(3.6, 2.3, t);
    const yBase = lerp(2.2, 11.8, t);
    const cone = new THREE.ConeGeometry(radius, height, 13, 1, false);
    const pos = cone.attributes.position;
    for (let v = 0; v < pos.count; v++) {
      const vx = pos.getX(v);
      const vy = pos.getY(v);
      const vz = pos.getZ(v);
      if (vy < 0) {
        const ang = Math.atan2(vz, vx);
        const flare = 1.0 + 0.16 * Math.sin(ang * 4.0 + i * 1.3);
        pos.setX(v, vx * flare);
        pos.setZ(v, vz * flare);
        pos.setY(v, vy - 0.25 * (flare - 0.85));
      }
    }
    cone.computeVertexNormals();
    cone.translate(0, yBase + height * 0.45, 0);
    boughGeos.push(cone);
  }
  const spruceCrownGeo = BufferGeometryUtils.mergeGeometries(boughGeos);

  // 2. Scots Pine: Sinuous tall trunk (coppery upper bark) + high sculptural dome clusters
  const pineTrunkGeo = buildLoftGeometry([
    { pos: [0, 0.0, 0], rx: 0.42, ry: 0.42 },
    { pos: [0.14, 3.5, 0.06], rx: 0.29, ry: 0.29 },
    { pos: [-0.12, 7.2, -0.08], rx: 0.21, ry: 0.21 },
    { pos: [0.08, 10.6, 0.05], rx: 0.13, ry: 0.13 }
  ], 8, 10, false);

  const pineClusters = [];
  const clusterSpecs = [
    [0.0, 10.8, 0.0, 2.5, 1.35],
    [-1.35, 9.6, 0.65, 1.85, 1.05],
    [1.4, 9.9, -0.5, 1.75, 1.0],
    [0.35, 8.7, 1.1, 1.5, 0.9]
  ];
  for (const [cx, cy, cz, rx, ry] of clusterSpecs) {
    const g = new THREE.IcosahedronGeometry(1.0, 1);
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k), y = p.getY(k), z = p.getZ(k);
      const n = 1.0 + 0.18 * simplex.noise(x * 2.1 + cx, z * 2.1 + cy);
      p.setXYZ(k, x * rx * n + cx, y * ry * n + cy, z * rx * n + cz);
    }
    g.computeVertexNormals();
    pineClusters.push(g);
  }
  const pineCrownGeo = BufferGeometryUtils.mergeGeometries(pineClusters);

  // 3. Silver Birch: Slender forked white trunk + airy layered Nordic birch foliage
  const birchMain = buildLoftGeometry([
    { pos: [0, 0, 0], rx: 0.24, ry: 0.24 },
    { pos: [0.08, 2.8, 0.04], rx: 0.17, ry: 0.17 },
    { pos: [-0.1, 5.8, -0.05], rx: 0.11, ry: 0.11 },
    { pos: [-0.28, 8.6, 0.12], rx: 0.055, ry: 0.055 }
  ], 7, 9, false);
  const birchFork = buildLoftGeometry([
    { pos: [0.02, 3.4, 0.02], rx: 0.12, ry: 0.12 },
    { pos: [0.45, 5.7, -0.18], rx: 0.08, ry: 0.08 },
    { pos: [0.78, 8.1, -0.32], rx: 0.04, ry: 0.04 }
  ], 6, 7, false);
  const birchTrunkGeo = BufferGeometryUtils.mergeGeometries([birchMain, birchFork]);

  const birchLeaves = [];
  const bSpecs = [
    [-0.25, 7.8, 0.1, 1.55, 1.9],
    [0.75, 7.3, -0.28, 1.35, 1.65],
    [0.12, 5.9, 0.35, 1.45, 1.4],
    [-0.55, 6.2, -0.35, 1.2, 1.35]
  ];
  for (const [cx, cy, cz, rx, ry] of bSpecs) {
    const g = new THREE.DodecahedronGeometry(1.0, 1);
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k), y = p.getY(k), z = p.getZ(k);
      const n = 1.0 + 0.2 * simplex.noise(x * 2.5 + cy, z * 2.5);
      p.setXYZ(k, x * rx * n + cx, y * ry * n + cy, z * rx * n + cz);
    }
    g.computeVertexNormals();
    birchLeaves.push(g);
  }
  const birchCrownGeo = BufferGeometryUtils.mergeGeometries(birchLeaves);

  // 4. Forest Ferns / Heather / Bilberry Clump
  const fronds = [];
  for (let f = 0; f < 7; f++) {
    const ang = (f / 7) * Math.PI * 2.0 + (f % 2) * 0.2;
    const frond = buildLoftGeometry([
      { pos: [0, 0.02, 0], rx: 0.05, ry: 0.02 },
      { pos: [Math.cos(ang) * 0.32, 0.34, Math.sin(ang) * 0.32], rx: 0.17, ry: 0.025 },
      { pos: [Math.cos(ang) * 0.68, 0.42, Math.sin(ang) * 0.68], rx: 0.13, ry: 0.02 },
      { pos: [Math.cos(ang) * 0.96, 0.22, Math.sin(ang) * 0.96], rx: 0.02, ry: 0.01 }
    ], 5, 6, false);
    fronds.push(frond);
  }
  const foliageClumpGeo = BufferGeometryUtils.mergeGeometries(fronds);

  // 5. Glacial Granite Boulder & Jagged Alpine Crag
  const boulderGeo = new THREE.IcosahedronGeometry(1.0, 2);
  {
    const p = boulderGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const n = 1.0 + 0.26 * simplex.fbm(x * 1.6 + 2.1, z * 1.6 + y * 1.2, 3);
      p.setXYZ(i, x * n * 1.15, (y * 0.78 + 0.35) * n, z * n);
    }
    boulderGeo.computeVertexNormals();
  }

  const cragGeo = new THREE.ConeGeometry(2.4, 8.5, 7, 4);
  {
    const p = cragGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const ridge = 0.75 + 0.48 * simplex.ridged(x * 0.6 + y * 0.25, z * 0.6, 2);
      p.setXYZ(i, x * ridge + (y + 4.25) * 0.08, y + 4.0, z * ridge);
    }
    cragGeo.computeVertexNormals();
  }

  // 6. Jumpable Mossy Fallen Log
  const fallenLogGeo = new THREE.CylinderGeometry(0.36, 0.44, 5.4, 10, 4);
  fallenLogGeo.rotateZ(Math.PI * 0.5);
  {
    const p = fallenLogGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const bend = Math.sin(x * 0.55) * 0.14;
      p.setXYZ(i, x, y + 0.26, z + bend);
    }
    fallenLogGeo.computeVertexNormals();
  }

  const waterPlaneGeo = new THREE.PlaneGeometry(1, 1, 1, 1);
  waterPlaneGeo.rotateX(-Math.PI * 0.5);

  // 7. Nordic Fork Signpost (Stacked Varde Stone Cairn + Weathered Timber Post + Dual Cross-Arms)
  const signParts = [];
  for (let s = 0; s < 3; s++) {
    const stone = new THREE.DodecahedronGeometry(0.58 - s * 0.12, 0);
    stone.scale(1.25, 0.55, 1.15);
    stone.translate(0, 0.22 + s * 0.28, 0);
    signParts.push(stone);
  }
  const post = new THREE.CylinderGeometry(0.09, 0.12, 2.85, 7);
  post.translate(0, 1.65, 0);
  signParts.push(post);

  const armL = new THREE.BoxGeometry(1.35, 0.22, 0.08);
  armL.rotateZ(0.12);
  armL.translate(-0.58, 2.68, 0.06);
  signParts.push(armL);

  const armR = new THREE.BoxGeometry(1.35, 0.22, 0.08);
  armR.rotateZ(-0.14);
  armR.translate(0.58, 2.46, -0.06);
  signParts.push(armR);
  const forkSignpostGeo = BufferGeometryUtils.mergeGeometries(
    signParts.map((g) => (g.index ? g.toNonIndexed() : g))
  );

  // 8. Broken Nordic Timber Bridge / Gorge Launch Ramp
  const rampParts = [];
  for (const side of [-1.65, 1.65]) {
    const beam = new THREE.CylinderGeometry(0.14, 0.16, 4.2, 7);
    beam.rotateX(Math.PI * 0.5 + 0.16); // Tilted up toward -Z launch!
    beam.translate(side, 0.36, 0);
    rampParts.push(beam);
  }
  for (let pIdx = 0; pIdx < 8; pIdx++) {
    const t = pIdx / 7; // 0 (back +Z) -> 1 (front launch lip -Z)
    const pz = lerp(1.75, -1.75, t);
    const py = lerp(0.08, 0.66, t);
    const plankW = 3.8 - (pIdx === 7 ? 0.35 : 0);
    const plank = new THREE.BoxGeometry(plankW, 0.10, 0.38);
    plank.rotateX(0.16);
    plank.rotateY((pIdx % 2 === 0 ? 1 : -1) * 0.025);
    plank.translate(0, py, pz);
    rampParts.push(plank);
  }
  const timberRampGeo = BufferGeometryUtils.mergeGeometries(rampParts);

  // 9. Glowing Waystone / Torch / Cloudberry Sanctuary Beacon Crystal
  const beaconOrbGeo = new THREE.OctahedronGeometry(0.26, 1);
  beaconOrbGeo.scale(0.85, 1.35, 0.85);

  // 10. Norwegian Fjellstue Mountain Lodge Checkpoint Portal & Twin Stone Braziers
  const gateParts = [];
  for (const side of [-1, 1]) {
    const px = side * 4.25;
    // Stacked stone plinth base
    const plinth = new THREE.DodecahedronGeometry(0.72, 0);
    plinth.scale(1.25, 0.62, 1.25);
    plinth.translate(px, 0.32, 0);
    gateParts.push(plinth);

    // Carved Norway timber portal column
    const colPost = new THREE.CylinderGeometry(0.23, 0.30, 5.2, 8);
    colPost.translate(px, 2.75, 0);
    gateParts.push(colPost);

    // Angled knee brace supporting overhead crossbeam
    const brace = new THREE.BoxGeometry(1.85, 0.22, 0.22);
    brace.rotateZ(side * 0.56);
    brace.translate(side * 3.45, 4.35, 0);
    gateParts.push(brace);

    // Roadside stone fire-brazier pedestal flanking the portal approach
    const brazierBase = new THREE.CylinderGeometry(0.46, 0.58, 1.05, 7);
    brazierBase.translate(side * 4.75, 0.52, 1.15);
    gateParts.push(brazierBase);
  }

  // Main horizontal carved timber lintel tie-beam
  const lintel = new THREE.BoxGeometry(9.6, 0.34, 0.44);
  lintel.translate(0, 5.05, 0);
  gateParts.push(lintel);

  // Peaked stave-style gable roof rafters meeting above trail center
  for (const side of [-1, 1]) {
    const rafter = new THREE.BoxGeometry(5.35, 0.24, 1.28);
    rafter.rotateZ(-side * 0.25);
    rafter.translate(side * 2.45, 5.72, 0);
    gateParts.push(rafter);
  }

  // Central carved ridge finial spire
  const finial = new THREE.CylinderGeometry(0.06, 0.16, 1.15, 6);
  finial.translate(0, 6.55, 0);
  gateParts.push(finial);

  const fjellstueGateGeo = BufferGeometryUtils.mergeGeometries(
    gateParts.map((g) => (g.index ? g.toNonIndexed() : g))
  );

  const mats = {
    spruceTrunk: new THREE.MeshStandardMaterial({
      map: textures.spruceBark,
      bumpMap: textures.spruceBump,
      bumpScale: 0.04,
      roughness: 0.92
    }),
    spruceCrown: new THREE.MeshStandardMaterial({
      color: 0x23422b,
      bumpMap: textures.spruceBump,
      bumpScale: 0.02,
      roughness: 0.84,
      metalness: 0.02
    }),
    pineTrunk: new THREE.MeshStandardMaterial({
      map: textures.pineBark,
      bumpMap: textures.spruceBump,
      bumpScale: 0.03,
      roughness: 0.85
    }),
    pineCrown: new THREE.MeshStandardMaterial({
      color: 0x294425,
      roughness: 0.84
    }),
    birchTrunk: new THREE.MeshStandardMaterial({
      map: textures.birchBark,
      roughness: 0.78
    }),
    birchCrown: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.82
    }),
    foliageClump: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.88
    }),
    granite: new THREE.MeshStandardMaterial({
      map: textures.graniteMap,
      bumpMap: textures.graniteBump,
      bumpScale: 0.06,
      roughness: 0.78,
      metalness: 0.05
    }),
    fallenLog: new THREE.MeshStandardMaterial({
      map: textures.spruceBark,
      bumpMap: textures.spruceBump,
      bumpScale: 0.05,
      color: 0x6f805e,
      roughness: 0.88
    }),
    timber: new THREE.MeshStandardMaterial({
      map: textures.spruceBark,
      bumpMap: textures.spruceBump,
      bumpScale: 0.04,
      color: 0x7a624c,
      roughness: 0.86
    }),
    beaconGlow: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 3.4,
      roughness: 0.2
    }),
    water: createReflectiveWaterMaterial(sharedUniforms)
  };

  return {
    geos: {
      spruceTrunkGeo,
      spruceCrownGeo,
      pineTrunkGeo,
      pineCrownGeo,
      birchTrunkGeo,
      birchCrownGeo,
      foliageClumpGeo,
      boulderGeo,
      cragGeo,
      fallenLogGeo,
      forkSignpostGeo,
      timberRampGeo,
      beaconOrbGeo,
      fjellstueGateGeo,
      waterPlaneGeo
    },
    mats
  };
}
