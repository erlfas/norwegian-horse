import * as THREE from 'three';
import { WORLD_CONFIG } from '../config.js';

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

export const FORK_CONFIG = {
  FIRST_FORK_DIST: 165,  // First fork appears ~165m into the ride
  FORK_PERIOD: 360,      // Repeats every 360m across all biomes
  FORK_LENGTH: 148       // Total split-to-rejoin length in meters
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

// ============================================================================
// DUAL-BRANCH TRAIL FORK TOPOLOGY (SAFE VALLEY vs. DAREDEVIL HIGH RIDGE)
// ============================================================================
export function getForkStateAtZ(z) {
  const dist = -z;
  if (dist < FORK_CONFIG.FIRST_FORK_DIST - 70) {
    return { active: false, approaching: false, splitEnv: 0 };
  }

  const rel = dist - FORK_CONFIG.FIRST_FORK_DIST;
  const forkIndex = Math.floor(rel / FORK_CONFIG.FORK_PERIOD);
  if (forkIndex < 0) {
    const distToSplit = FORK_CONFIG.FIRST_FORK_DIST - dist;
    return {
      active: false,
      approaching: distToSplit <= 62,
      distToSplit,
      forkIndex: 0,
      daredevilSide: 1, // +1 = Right side, -1 = Left side
      splitEnv: 0
    };
  }

  const localDist = rel - forkIndex * FORK_CONFIG.FORK_PERIOD;
  const len = FORK_CONFIG.FORK_LENGTH;
  const daredevilSide = forkIndex % 2 === 0 ? 1 : -1;

  // Check if approaching the NEXT fork
  const nextForkStart = (forkIndex + 1) * FORK_CONFIG.FORK_PERIOD;
  const distToNext = nextForkStart - rel;

  if (localDist > len) {
    const nextSide = (forkIndex + 1) % 2 === 0 ? 1 : -1;
    return {
      active: false,
      approaching: distToNext <= 62,
      distToSplit: distToNext,
      forkIndex: forkIndex + 1,
      daredevilSide: nextSide,
      splitEnv: 0
    };
  }

  const u = localDist / len; // 0..1 along the 148m fork
  // Smooth plateau envelope: opens smoothly over first 24%, holds wide plateau, merges smoothly over last 24%
  const splitEnv = smoothstep(0.0, 0.25, u) * (1.0 - smoothstep(0.75, 1.0, u));
  const baseCenterX = getTrailCenterX(z);

  const safeOffset = -daredevilSide * 8.6 * splitEnv;
  const dareOffset = daredevilSide * 9.0 * splitEnv;

  const safeX = baseCenterX + safeOffset;
  const dareX = baseCenterX + dareOffset;

  // Safe Valley dips gently (-1.4m); Daredevil Ridge climbs dramatically (+4.5m cliffside ledge!)
  const safeElev = -1.4 * splitEnv;
  let dareElev = 4.55 * splitEnv;

  // Daredevil Gorge / Broken Timber Bridge Gap at u in [0.555 .. 0.635] (~11.5m chasm!)
  // Subtle +0.52m launch ramp leading up to u=0.555, then -2.45m rocky gorge dip!
  const rampUp = smoothstep(0.47, 0.552, u) * (1.0 - smoothstep(0.552, 0.566, u)) * 0.52;
  const gorgeCleft =
    smoothstep(0.556, 0.575, u) * (1.0 - smoothstep(0.620, 0.642, u)) * -2.55;
  dareElev += rampUp + gorgeCleft;

  return {
    active: true,
    approaching: false,
    distToSplit: 0,
    forkIndex,
    u,
    splitEnv,
    daredevilSide,
    baseCenterX,
    safeX,
    dareX,
    safeHalfW: 3.65,
    dareHalfW: 2.50,
    safeElev,
    dareElev,
    inGorgeZone: u >= 0.552 && u <= 0.644
  };
}

// Branch-aware tangent angle so gentle steering assist tracks the player's chosen fork branch!
export function getActiveBranchTangentAngle(x, z) {
  const fk = getForkStateAtZ(z);
  if (!fk.active || fk.splitEnv < 0.05) {
    return getTrailTangentAngle(z);
  }
  const onDare = Math.abs(x - fk.dareX) < Math.abs(x - fk.safeX);
  const eps = 1.2;
  const fkAhead = getForkStateAtZ(z - eps);
  const fkBehind = getForkStateAtZ(z + eps);
  const xA = fkAhead.active ? (onDare ? fkAhead.dareX : fkAhead.safeX) : getTrailCenterX(z - eps);
  const xB = fkBehind.active ? (onDare ? fkBehind.dareX : fkBehind.safeX) : getTrailCenterX(z + eps);
  return Math.atan2(-(xA - xB), 2.0 * eps);
}

// Helper used by WorldManager so trees/boulders never block either fork branch!
export function isInsideTrailCorridor(x, z, extraMargin = 1.5) {
  const dist = Math.max(0, -z);
  const bw = getBiomeWeightsAtDist(dist);
  const fk = getForkStateAtZ(z);
  if (!fk.active || fk.splitEnv < 0.03) {
    const cx = getTrailCenterX(z);
    const hw = getTrailHalfWidth(bw);
    return Math.abs(x - cx) < hw + extraMargin;
  }
  const inSafe = Math.abs(x - fk.safeX) < fk.safeHalfW + extraMargin;
  const inDare = Math.abs(x - fk.dareX) < fk.dareHalfW + extraMargin;
  return inSafe || inDare;
}

export function getTerrainInfo(x, z) {
  const dist = Math.max(0, -z);
  const bw = getBiomeWeightsAtDist(dist);
  const baseTrailX = getTrailCenterX(z);
  const baseHalfW = getTrailHalfWidth(bw);

  const baseMacro = getMacroElevation(z);
  const trailUndulation =
    simplex.fbm(0.0, z * 0.011, 3) * (3.2 * bw.w0 + 7.5 * bw.w1 + 9.5 * bw.w2 + 8.0 * bw.w3);
  const trailBedY = baseMacro + trailUndulation;

  const dxBase = x - baseTrailX;
  const absDxBase = Math.abs(dxBase);

  const forestBumps =
    simplex.fbm(x * 0.032, z * 0.032, 3) * 3.8 +
    smoothstep(6, 45, absDxBase) * 7.5 * (0.5 + 0.5 * simplex.noise(x * 0.02, z * 0.02));
  const ridgeSlope =
    dxBase * 0.14 * Math.sin(dist * 0.004 + 0.6) + simplex.fbm(x * 0.024, z * 0.024, 4) * 9.5;
  const moorSwells =
    simplex.fbm(x * 0.016, z * 0.016, 4) * 14.5 + simplex.noise(x * 0.06, z * 0.06) * 1.4;
  const ridgeSide = Math.sin(dist * 0.0055);
  const cragWall =
    smoothstep(baseHalfW + 3.0, baseHalfW + 34.0, absDxBase) *
    (dxBase * ridgeSide > 0
      ? 24.0 * simplex.ridged(x * 0.028, z * 0.028, 3) + 6.0
      : -16.0 + 11.0 * simplex.ridged(x * 0.025, z * 0.025, 3));

  const wildOffset =
    bw.w0 * forestBumps +
    bw.w1 * ridgeSlope +
    bw.w2 * moorSwells +
    bw.w3 * cragWall;

  const fk = getForkStateAtZ(z);

  if (!fk.active || fk.splitEnv <= 0.001) {
    const trailFactor = 1.0 - smoothstep(baseHalfW * 0.72, baseHalfW + 2.3, absDxBase);
    const benchFactor = 1.0 - smoothstep(baseHalfW + 0.4, baseHalfW + 14.0, absDxBase);
    const rut = trailFactor * (-0.08 * Math.cos((dxBase / Math.max(baseHalfW, 1)) * Math.PI));
    const y = lerp(trailBedY + wildOffset, trailBedY, benchFactor) + rut;

    return {
      y,
      trailX: baseTrailX,
      dxTrail: dxBase,
      trailFactor,
      halfW: baseHalfW,
      bw,
      fork: fk,
      branch: 'main'
    };
  }

  // Dual-Branch Terrain Blending (Safe Valley Route + Central Divider Ridge + Daredevil High Ledge!)
  const dxSafe = x - fk.safeX;
  const dxDare = x - fk.dareX;
  const absSafe = Math.abs(dxSafe);
  const absDare = Math.abs(dxDare);

  const safeTrailF = 1.0 - smoothstep(fk.safeHalfW * 0.72, fk.safeHalfW + 2.0, absSafe);
  const dareTrailF = 1.0 - smoothstep(fk.dareHalfW * 0.72, fk.dareHalfW + 1.65, absDare);
  const trailFactor = Math.max(safeTrailF, dareTrailF);

  const safeBench = 1.0 - smoothstep(fk.safeHalfW + 0.35, fk.safeHalfW + 6.2, absSafe);
  const dareBench = 1.0 - smoothstep(fk.dareHalfW + 0.25, fk.dareHalfW + 5.2, absDare);

  // Rugged central divider crag/knoll rising between the Safe Valley and Daredevil Ridge
  const centerIslandMask =
    (1.0 - smoothstep(1.2, 5.2 * fk.splitEnv + 1.5, absDxBase)) *
    (1.0 - safeBench) *
    (1.0 - dareBench);
  const islandRidgeH =
    centerIslandMask * fk.splitEnv * (5.2 + 2.6 * simplex.ridged(x * 0.08, z * 0.08, 2));

  let y = trailBedY + wildOffset * (1.0 - 0.65 * Math.max(safeBench, dareBench)) + islandRidgeH;
  y = lerp(y, trailBedY + fk.safeElev, safeBench);
  y = lerp(y, trailBedY + fk.dareElev, dareBench);

  const onDare = absDare < absSafe;
  const activeDx = onDare ? dxDare : dxSafe;
  const activeHalfW = onDare ? fk.dareHalfW : fk.safeHalfW;
  const rut = trailFactor * (-0.07 * Math.cos((activeDx / Math.max(activeHalfW, 1)) * Math.PI));
  y += rut;

  return {
    y,
    trailX: baseTrailX,
    dxTrail: dxBase,
    trailFactor,
    halfW: activeHalfW,
    bw,
    fork: fk,
    branch: onDare ? 'daredevil' : 'safe'
  };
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
