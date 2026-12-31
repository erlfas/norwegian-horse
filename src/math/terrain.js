import * as THREE from 'three';
import { WORLD_CONFIG } from '../config.js';

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

export class Simplex2D {
  constructor(seed = 1337) {
    this.p = new Uint8Array(512);
    const perm = new Uint8Array(256);
    for (let i = 0; i < 256; i++) perm[i] = i;
    let s = seed >>> 0;
    for (let i = 255; i > 0; i--) {
      s = (Math.imul(1664525, s) + 1013904223) >>> 0;
      const j = s % (i + 1);
      const tmp = perm[i];
      perm[i] = perm[j];
      perm[j] = tmp;
    }
    for (let i = 0; i < 512; i++) this.p[i] = perm[i & 255];
  }

  noise(xin, yin) {
    const F2 = 0.5 * (Math.sqrt(3.0) - 1.0);
    const G2 = (3.0 - Math.sqrt(3.0)) / 6.0;
    const s = (xin + yin) * F2;
    const i = Math.floor(xin + s);
    const j = Math.floor(yin + s);
    const t = (i + j) * G2;
    const X0 = i - t;
    const Y0 = j - t;
    const x0 = xin - X0;
    const y0 = yin - Y0;

    let i1, j1;
    if (x0 > y0) { i1 = 1; j1 = 0; } else { i1 = 0; j1 = 1; }
    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1.0 + 2.0 * G2;
    const y2 = y0 - 1.0 + 2.0 * G2;

    const ii = i & 255;
    const jj = j & 255;
    const gi0 = this.p[ii + this.p[jj]] % 12;
    const gi1 = this.p[ii + i1 + this.p[jj + j1]] % 12;
    const gi2 = this.p[ii + 1 + this.p[jj + 1]] % 12;

    const grad3 = [
      [1, 1], [-1, 1], [1, -1], [-1, -1],
      [1, 0], [-1, 0], [1, 0], [-1, 0],
      [0, 1], [0, -1], [0, 1], [0, -1]
    ];

    let n0 = 0, n1 = 0, n2 = 0;
    let t0 = 0.5 - x0 * x0 - y0 * y0;
    if (t0 >= 0) {
      t0 *= t0;
      n0 = t0 * t0 * (grad3[gi0][0] * x0 + grad3[gi0][1] * y0);
    }
    let t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 >= 0) {
      t1 *= t1;
      n1 = t1 * t1 * (grad3[gi1][0] * x1 + grad3[gi1][1] * y1);
    }
    let t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 >= 0) {
      t2 *= t2;
      n2 = t2 * t2 * (grad3[gi2][0] * x2 + grad3[gi2][1] * y2);
    }
    return 70.0 * (n0 + n1 + n2);
  }

  fbm(x, y, octaves = 4, lacunarity = 2.05, gain = 0.48) {
    let sum = 0;
    let amp = 0.5;
    let freq = 1.0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * this.noise(x * freq, y * freq);
      freq *= lacunarity;
      amp *= gain;
    }
    return sum;
  }

  ridged(x, y, octaves = 3) {
    let sum = 0;
    let amp = 0.55;
    let freq = 1.0;
    for (let i = 0; i < octaves; i++) {
      const n = 1.0 - Math.abs(this.noise(x * freq, y * freq));
      sum += amp * n * n;
      freq *= 2.12;
      amp *= 0.48;
    }
    return sum;
  }
}

export const simplex = new Simplex2D(90421);

export function hash2(x, y) {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return h - Math.floor(h);
}

// Player rides forward toward -Z, so distance = max(0, -z)
export function getBiomeWeightsAtDist(rawDist) {
  const cycle = WORLD_CONFIG.BIOME_CYCLE_METERS;
  const d = ((rawDist % cycle) + cycle) % cycle;
  const blend = 110;

  let w0 = 0, w1 = 0, w2 = 0, w3 = 0;
  if (d < 600 - blend) {
    if (rawDist < cycle) {
      w0 = 1;
    } else {
      const tWrap = smoothstep(0, blend, d);
      w0 = tWrap;
      w3 = 1 - tWrap;
    }
  } else if (d < 600 + blend) {
    const t = smoothstep(600 - blend, 600 + blend, d);
    w0 = 1 - t;
    w1 = t;
  } else if (d < 1200 - blend) {
    w1 = 1;
  } else if (d < 1200 + blend) {
    const t = smoothstep(1200 - blend, 1200 + blend, d);
    w1 = 1 - t;
    w2 = t;
  } else if (d < 1800 - blend) {
    w2 = 1;
  } else if (d < 1800 + blend) {
    const t = smoothstep(1800 - blend, 1800 + blend, d);
    w2 = 1 - t;
    w3 = t;
  } else if (d < 2400 - blend) {
    w3 = 1;
  } else {
    const t = smoothstep(2400 - blend, 2400, d);
    w3 = 1 - t;
    w0 = t;
  }

  let dominant = 0;
  let maxW = w0;
  if (w1 > maxW) { maxW = w1; dominant = 1; }
  if (w2 > maxW) { maxW = w2; dominant = 2; }
  if (w3 > maxW) { maxW = w3; dominant = 3; }

  return { w0, w1, w2, w3, dominant, cycleDist: d };
}

export function getTrailCenterX(z) {
  const d = -z;
  const slowCurve = Math.sin(d * 0.0068) * 18.0 + Math.sin(d * 0.0155 + 1.1) * 8.5;
  const noiseWeave = simplex.noise(d * 0.0042, 3.7) * 14.0;
  const startEase = smoothstep(0, 35, Math.abs(z));
  return (slowCurve + noiseWeave) * startEase;
}

export function getTrailTangentAngle(z) {
  const eps = 1.0;
  const dx = getTrailCenterX(z - eps) - getTrailCenterX(z + eps);
  const dz = 2.0 * eps;
  return Math.atan2(-dx, dz);
}

export function getTrailHalfWidth(bw) {
  return bw.w0 * 3.1 + bw.w1 * 3.5 + bw.w2 * 3.9 + bw.w3 * 2.95;
}

export function getMacroElevation(z) {
  const d = Math.max(0, -z);
  const cycle = WORLD_CONFIG.BIOME_CYCLE_METERS;
  const u = ((d % cycle) / cycle) * Math.PI * 2.0;
  const climb = 0.5 - 0.5 * Math.cos(u - 0.22 * Math.sin(u));
  return climb * 58.0;
}

export function getTerrainInfo(x, z) {
  const dist = Math.max(0, -z);
  const bw = getBiomeWeightsAtDist(dist);
  const trailX = getTrailCenterX(z);
  const dxTrail = x - trailX;
  const absDx = Math.abs(dxTrail);
  const halfW = getTrailHalfWidth(bw);

  const trailFactor = 1.0 - smoothstep(halfW * 0.72, halfW + 2.3, absDx);
  const benchFactor = 1.0 - smoothstep(halfW + 0.4, halfW + 14.0, absDx);

  const baseMacro = getMacroElevation(z);
  const trailUndulation =
    simplex.fbm(0.0, z * 0.011, 3) * (3.2 * bw.w0 + 7.5 * bw.w1 + 9.5 * bw.w2 + 8.0 * bw.w3);
  const trailBedY = baseMacro + trailUndulation;

  const forestBumps =
    simplex.fbm(x * 0.032, z * 0.032, 3) * 3.8 +
    smoothstep(6, 45, absDx) * 7.5 * (0.5 + 0.5 * simplex.noise(x * 0.02, z * 0.02));
  const ridgeSlope =
    dxTrail * 0.14 * Math.sin(dist * 0.004 + 0.6) + simplex.fbm(x * 0.024, z * 0.024, 4) * 9.5;
  const moorSwells =
    simplex.fbm(x * 0.016, z * 0.016, 4) * 14.5 + simplex.noise(x * 0.06, z * 0.06) * 1.4;
  const ridgeSide = Math.sin(dist * 0.0055);
  const cragWall =
    smoothstep(halfW + 3.0, halfW + 34.0, absDx) *
    (dxTrail * ridgeSide > 0
      ? 24.0 * simplex.ridged(x * 0.028, z * 0.028, 3) + 6.0
      : -16.0 + 11.0 * simplex.ridged(x * 0.025, z * 0.025, 3));

  const wildOffset =
    bw.w0 * forestBumps +
    bw.w1 * ridgeSlope +
    bw.w2 * moorSwells +
    bw.w3 * cragWall;

  const rut = trailFactor * (-0.08 * Math.cos((dxTrail / Math.max(halfW, 1)) * Math.PI));
  const y = lerp(trailBedY + wildOffset, trailBedY, benchFactor) + rut;

  return { y, trailX, dxTrail, trailFactor, halfW, bw };
}

export function getTerrainHeight(x, z) {
  return getTerrainInfo(x, z).y;
}

export function getTerrainNormal(x, z, out = new THREE.Vector3()) {
  const e = 0.45;
  const hL = getTerrainHeight(x - e, z);
  const hR = getTerrainHeight(x + e, z);
  const hD = getTerrainHeight(x, z - e);
  const hU = getTerrainHeight(x, z + e);
  return out.set(hL - hR, 2.0 * e, hD - hU).normalize();
}
