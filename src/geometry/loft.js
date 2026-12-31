import * as THREE from 'three';
import { clamp } from '../math/terrain.js';

// Builds a closed, smooth-normal organic mesh from control slices:
// slices: [{ pos: [x, y, z], rx, ry, offY? }]
export function buildLoftGeometry(slices, radialSegs = 16, tubularSegs = 18, capEnds = true) {
  const pts = slices.map((s) => new THREE.Vector3(s.pos[0], s.pos[1], s.pos[2]));
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);

  function sampleProfile(t) {
    const scaled = t * (slices.length - 1);
    const idx = Math.min(slices.length - 2, Math.max(0, Math.floor(scaled)));
    const f = scaled - idx;
    const s0 = slices[Math.max(0, idx - 1)];
    const s1 = slices[idx];
    const s2 = slices[idx + 1];
    const s3 = slices[Math.min(slices.length - 1, idx + 2)];

    const catmull = (p0, p1, p2, p3, u) =>
      0.5 * (
        (2 * p1) +
        (-p0 + p2) * u +
        (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u +
        (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u
      );

    return {
      rx: Math.max(0.002, catmull(s0.rx, s1.rx, s2.rx, s3.rx, f)),
      ry: Math.max(0.002, catmull(s0.ry, s1.ry, s2.ry, s3.ry, f)),
      offY: catmull(s0.offY || 0, s1.offY || 0, s2.offY || 0, s3.offY || 0, f)
    };
  }

  const ringSamples = [];
  if (capEnds) {
    const pStart = curve.getPoint(0);
    const tStart = curve.getTangent(0);
    const prof0 = sampleProfile(0);
    const capLen0 = Math.min(prof0.rx, prof0.ry) * 0.55;
    ringSamples.push({
      center: pStart.clone().addScaledVector(tStart, -capLen0),
      tangent: tStart.clone(),
      rx: 0.0015,
      ry: 0.0015,
      offY: prof0.offY,
      v: 0
    });
    ringSamples.push({
      center: pStart.clone().addScaledVector(tStart, -capLen0 * 0.45),
      tangent: tStart.clone(),
      rx: prof0.rx * 0.68,
      ry: prof0.ry * 0.68,
      offY: prof0.offY,
      v: 0.03
    });
  }

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    const prof = sampleProfile(t);
    ringSamples.push({
      center: curve.getPoint(t),
      tangent: curve.getTangent(t),
      rx: prof.rx,
      ry: prof.ry,
      offY: prof.offY,
      v: capEnds ? 0.05 + t * 0.9 : t
    });
  }

  if (capEnds) {
    const pEnd = curve.getPoint(1);
    const tEnd = curve.getTangent(1);
    const prof1 = sampleProfile(1);
    const capLen1 = Math.min(prof1.rx, prof1.ry) * 0.55;
    ringSamples.push({
      center: pEnd.clone().addScaledVector(tEnd, capLen1 * 0.45),
      tangent: tEnd.clone(),
      rx: prof1.rx * 0.68,
      ry: prof1.ry * 0.68,
      offY: prof1.offY,
      v: 0.97
    });
    ringSamples.push({
      center: pEnd.clone().addScaledVector(tEnd, capLen1),
      tangent: tEnd.clone(),
      rx: 0.0015,
      ry: 0.0015,
      offY: prof1.offY,
      v: 1.0
    });
  }

  const positions = [];
  const uvs = [];
  const indices = [];

  const T0 = ringSamples[0].tangent.clone().normalize();
  const R = Math.abs(T0.x) < 0.88 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
  R.addScaledVector(T0, -R.dot(T0)).normalize();
  const prevT = T0.clone();

  const ringCount = ringSamples.length;
  const stride = radialSegs + 1;

  for (let i = 0; i < ringCount; i++) {
    const rs = ringSamples[i];
    const T = rs.tangent.clone().normalize();
    const axis = new THREE.Vector3().crossVectors(prevT, T);
    const sinA = axis.length();
    if (sinA > 1e-5) {
      axis.divideScalar(sinA);
      const angle = Math.atan2(sinA, clamp(prevT.dot(T), -1, 1));
      R.applyAxisAngle(axis, angle);
    }
    R.addScaledVector(T, -R.dot(T)).normalize();
    const U = new THREE.Vector3().crossVectors(T, R).normalize();
    prevT.copy(T);

    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      const phi = u * Math.PI * 2.0;
      const cosP = Math.cos(phi);
      const sinP = Math.sin(phi);

      const localR = rs.rx * cosP;
      const localU = rs.ry * sinP + rs.offY * Math.max(0, sinP);

      const vx = rs.center.x + R.x * localR + U.x * localU;
      const vy = rs.center.y + R.y * localR + U.y * localU;
      const vz = rs.center.z + R.z * localR + U.z * localU;
      positions.push(vx, vy, vz);
      uvs.push(u, rs.v);
    }
  }

  for (let i = 0; i < ringCount - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const d = (i + 1) * stride + j;
      const c = d + 1;
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const normAttr = geo.attributes.normal;
  for (let i = 0; i < ringCount; i++) {
    const i0 = i * stride;
    const i1 = i0 + radialSegs;
    const nx = normAttr.getX(i0) + normAttr.getX(i1);
    const ny = normAttr.getY(i0) + normAttr.getY(i1);
    const nz = normAttr.getZ(i0) + normAttr.getZ(i1);
    const len = Math.hypot(nx, ny, nz) || 1;
    normAttr.setXYZ(i0, nx / len, ny / len, nz / len);
    normAttr.setXYZ(i1, nx / len, ny / len, nz / len);
  }
  normAttr.needsUpdate = true;
  return geo;
}
