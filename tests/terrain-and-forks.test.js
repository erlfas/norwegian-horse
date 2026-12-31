import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  Simplex2D,
  FORK_CONFIG,
  getBiomeWeightsAtDist,
  getTrailCenterX,
  getForkStateAtZ,
  getActiveBranchTangentAngle,
  isInsideTrailCorridor,
  getTerrainInfo,
  getTerrainHeight,
  getTerrainNormal
} from '../src/math/terrain.js';

describe('Simplex2D & Infinite Nordic Biome Progression', () => {
  it('produces deterministic, bounded 2D simplex, fbm, and ridged noise', () => {
    const a = new Simplex2D(90421);
    const b = new Simplex2D(90421);
    const c = new Simplex2D(12345);

    for (let i = -20; i <= 20; i += 3.7) {
      const nA = a.noise(i * 0.13, i * -0.29);
      const nB = b.noise(i * 0.13, i * -0.29);
      assert.equal(nA, nB, 'Same seed must produce identical noise');
      assert.ok(Number.isFinite(nA) && Math.abs(nA) <= 1.05, `Noise out of bounds: ${nA}`);

      const fbmVal = a.fbm(i * 0.05, i * 0.08, 4);
      const ridgeVal = a.ridged(i * 0.05, i * 0.08, 3);
      assert.ok(Number.isFinite(fbmVal));
      assert.ok(Number.isFinite(ridgeVal) && ridgeVal >= 0, 'Ridged noise must be non-negative');
    }

    assert.notEqual(a.noise(1.23, 4.56), c.noise(1.23, 4.56));
  });

  it('maintains partition-of-unity biome weights and starts cleanly in Lowland Spruce Forest', () => {
    // Regression guard: opening 0..480m must be 100% Deep Lowland Spruce (w0=1, w3=0)
    for (const d of [0, 15, 100, 300, 480]) {
      const bw = getBiomeWeightsAtDist(d);
      assert.equal(bw.w0, 1, `Expected w0=1 at opening distance ${d}m`);
      assert.equal(bw.w3, 0, `Expected w3=0 at opening distance ${d}m (no early alpine wrap)`);
      assert.equal(bw.dominant, 0);
    }

    // Verify dominant biomes across the 2,400m loop and wrap into second loop
    assert.equal(getBiomeWeightsAtDist(900).dominant, 1);  // Birch & Scots Pine Ridge
    assert.equal(getBiomeWeightsAtDist(1500).dominant, 2); // Windswept Highland Moor
    assert.equal(getBiomeWeightsAtDist(2100).dominant, 3); // Alpine Ridge & Valley Descent
    assert.equal(getBiomeWeightsAtDist(2600).dominant, 0); // Wrapped back into fresh Spruce Valley

    // Partition of unity across entire 0..5000m span
    for (let d = 0; d <= 5000; d += 25) {
      const bw = getBiomeWeightsAtDist(d);
      const sum = bw.w0 + bw.w1 + bw.w2 + bw.w3;
      assert.ok(bw.w0 >= 0 && bw.w1 >= 0 && bw.w2 >= 0 && bw.w3 >= 0);
      assert.ok(Math.abs(sum - 1.0) < 1e-6, `Biome weights must sum to 1 at ${d}m, got ${sum}`);
    }
  });
});

describe('Branching Trail Forks (Safe Valley vs. Daredevil High Ridge)', () => {
  it('alternates Daredevil Ridge sides periodically and separates Safe vs. Daredevil corridors', () => {
    const firstMidZ = -(FORK_CONFIG.FIRST_FORK_DIST + FORK_CONFIG.FORK_LENGTH * 0.45);
    const secondMidZ = -(FORK_CONFIG.FIRST_FORK_DIST + FORK_CONFIG.FORK_PERIOD + FORK_CONFIG.FORK_LENGTH * 0.45);

    const fk0 = getForkStateAtZ(firstMidZ);
    const fk1 = getForkStateAtZ(secondMidZ);

    assert.equal(fk0.active, true);
    assert.equal(fk1.active, true);
    assert.equal(fk0.daredevilSide, 1);
    assert.equal(fk1.daredevilSide, -1);
    assert.ok(Math.abs(fk0.dareX - fk0.safeX) > 14.0, 'Fork branches must separate by >14m at plateau');

    // Both branches must be textured as rideable trails while center divider is wild island crag
    const safeInfo = getTerrainInfo(fk0.safeX, firstMidZ);
    const dareInfo = getTerrainInfo(fk0.dareX, firstMidZ);
    const islandInfo = getTerrainInfo(fk0.baseCenterX, firstMidZ);

    assert.equal(safeInfo.branch, 'safe');
    assert.equal(dareInfo.branch, 'daredevil');
    assert.ok(safeInfo.trailFactor > 0.92, `Safe branch should have full trail mask, got ${safeInfo.trailFactor}`);
    assert.ok(dareInfo.trailFactor > 0.92, `Daredevil branch should have full trail mask, got ${dareInfo.trailFactor}`);
    assert.ok(islandInfo.trailFactor < 0.2, 'Center divider island should not be marked as trail');

    // Daredevil Ridge must climb significantly above Safe Valley (+5m+ relative difference)
    assert.ok(
      dareInfo.y - safeInfo.y > 4.5,
      `Daredevil Ridge (${dareInfo.y}) must sit well above Safe Valley (${safeInfo.y})`
    );
    // Central crag divider island rises above the Safe Valley
    assert.ok(islandInfo.y > safeInfo.y + 3.0);

    // Prop clearance helper protects both branches simultaneously
    assert.equal(isInsideTrailCorridor(fk0.safeX, firstMidZ, 1.5), true);
    assert.equal(isInsideTrailCorridor(fk0.dareX, firstMidZ, 1.5), true);
    assert.equal(isInsideTrailCorridor(fk0.baseCenterX, firstMidZ, 0.5), false);
  });

  it('carves the Daredevil Gorge launch ramp and ravine cleft continuously without NaNs', () => {
    const fStart = FORK_CONFIG.FIRST_FORK_DIST;
    const fLen = FORK_CONFIG.FORK_LENGTH;

    const zBeforeRamp = -(fStart + 0.44 * fLen);
    const zLaunchLip = -(fStart + 0.548 * fLen);
    const zGorgeBottom = -(fStart + 0.598 * fLen);
    const zLanding = -(fStart + 0.66 * fLen);

    const fkBefore = getForkStateAtZ(zBeforeRamp);
    const fkLaunch = getForkStateAtZ(zLaunchLip);
    const fkGorge = getForkStateAtZ(zGorgeBottom);
    const fkLand = getForkStateAtZ(zLanding);

    const yBefore = getTerrainHeight(fkBefore.dareX, zBeforeRamp);
    const yLaunch = getTerrainHeight(fkLaunch.dareX, zLaunchLip);
    const yGorge = getTerrainHeight(fkGorge.dareX, zGorgeBottom);
    const yLand = getTerrainHeight(fkLand.dareX, zLanding);

    assert.equal(fkGorge.inGorgeZone, true);
    assert.ok(yLaunch > yGorge + 2.0, `Launch lip (${yLaunch}) must tower >2m over gorge floor (${yGorge})`);
    assert.ok(yLand > yGorge + 1.6, `Landing ledge (${yLand}) must sit above gorge floor (${yGorge})`);
    assert.ok(Number.isFinite(yBefore) && Number.isFinite(yLaunch) && Number.isFinite(yGorge) && Number.isFinite(yLand));
  });

  it('computes normalized upward (+Y) terrain normals and branch-aware steering tangents', () => {
    for (let z = 0; z >= -2400; z -= 37) {
      const fk = getForkStateAtZ(z);
      const rideableX = fk.active ? fk.safeX : getTrailCenterX(z);
      const nTrail = getTerrainNormal(rideableX, z);
      assert.ok(Math.abs(nTrail.length() - 1.0) < 1e-5);
      assert.ok(nTrail.y > 0.75, `Rideable trail surface normal should be gently sloped (+Y > 0.75), got y=${nTrail.y} at z=${z}`);

      // Even on steep off-trail crags/dividers, normal must remain strictly upward (+Y > 0)
      const nCenter = getTerrainNormal(getTrailCenterX(z), z);
      assert.ok(nCenter.y > 0.0, `Terrain heightfield normal must have y > 0, got ${nCenter.y}`);

      const yaw = getActiveBranchTangentAngle(rideableX, z);
      assert.ok(Number.isFinite(yaw) && Math.abs(yaw) <= Math.PI);
    }
  });
});
