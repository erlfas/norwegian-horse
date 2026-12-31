import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { WorldManager } from '../src/world/WorldManager.js';
import { HorseAndRiderRig } from '../src/entities/HorseAndRiderRig.js';
import { CourierRunSystem } from '../src/gameplay/CourierRunSystem.js';
import { resolveObstacleCollision } from '../src/gameplay/RockCollisionPhysics.js';
import { NordicAudioEngine } from '../src/audio/NordicAudioEngine.js';
import { MAX_SPRINT_SPEED } from '../src/config.js';

function makeStubTextures() {
  const t = new THREE.Texture();
  return {
    coatMap: t, coatBump: t, coatRough: t,
    leatherMap: t, leatherBump: t,
    spruceBark: t, spruceBump: t,
    pineBark: t, birchBark: t,
    graniteMap: t, graniteBump: t
  };
}

function makeSharedUniforms() {
  return {
    uTime: { value: 0 },
    uCameraPos: { value: new THREE.Vector3() },
    uSunDir: { value: new THREE.Vector3(0.4, 0.3, -0.7).normalize() },
    uSunColor: { value: new THREE.Color() },
    uSkyTop: { value: new THREE.Color() },
    uSkyHorizon: { value: new THREE.Color() },
    uFogColor: { value: new THREE.Color() },
    uFogDensity: { value: 0.0068 },
    uLanternPos: { value: new THREE.Vector3() },
    uLanternColor: { value: new THREE.Color() },
    uLanternIntensity: { value: 0 },
    uNightFactor: { value: 0 },
    uAuroraStrength: { value: 0 },
    uGodRayColor: { value: new THREE.Color() },
    uGodRayStrength: { value: 0.5 }
  };
}

test('WorldManager 100% Solid Rock Invariant: every rendered boulder and alpine crag instance has a physical rock collider', () => {
  const scene = new THREE.Scene();
  const world = new WorldManager(scene, makeStubTextures(), makeSharedUniforms());
  const mat = new THREE.Matrix4();
  const scale = new THREE.Vector3();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();

  // Sweep across Spruce Forest, Birch Ridge, Highland Moor, and Alpine Crags (including fork islands)
  for (const testZ of [-120, -780, -1480, -2060]) {
    world.update(0, testZ, new THREE.Vector3(0, 1, 0));

    let renderedRocks = 0;
    for (let i = 0; i < world.pools.boulder.count; i++) {
      world.pools.boulder.getMatrixAt(i, mat);
      mat.decompose(pos, quat, scale);
      if (scale.x > 0.01) renderedRocks++;
    }
    for (let i = 0; i < world.pools.crag.count; i++) {
      world.pools.crag.getMatrixAt(i, mat);
      mat.decompose(pos, quat, scale);
      if (scale.x > 0.01) renderedRocks++;
    }

    let colliderRocks = 0;
    for (const obsList of world.chunkObstacles.values()) {
      for (const obs of obsList) {
        if (obs.kind === 'boulder' || obs.kind === 'crag' || obs.kind === 'rock_ledge') {
          colliderRocks++;
        }
      }
    }

    assert.ok(renderedRocks > 0, `Expected boulders/crags at z=${testZ}`);
    assert.equal(
      colliderRocks,
      renderedRocks,
      `Every single rendered 3D boulder/crag (${renderedRocks}) must have a solid rock collider (${colliderRocks})—zero ghost rocks!`
    );
  }
});

test('Swept Anti-Tunneling Rock Collision: blocks sprinting through boulders/crags even during stumbleCooldown', () => {
  const boulder = { kind: 'boulder', x: 0, y: 0, z: -20, radius: 1.8, height: 2.5 };

  // Simulate high-speed frame step attempting to tunnel straight through the boulder center (-18.0 -> -21.5)
  // even while stumbleCooldown = 1.1s is active!
  const hit = resolveObstacleCollision({
    prevX: 0,
    prevZ: -17.2,
    x: 0,
    z: -21.5,
    heading: 0,
    clearance: 0,
    stumbleCooldown: 1.1,
    nearbyObstacles: [boulder]
  });

  assert.equal(hit.type, 'fatal_rock');
  assert.equal(hit.obsKind, 'boulder');
  const distFromCenter = Math.hypot(hit.clampedX - boulder.x, hit.clampedZ - boulder.z);
  assert.ok(
    distFromCenter >= boulder.radius + 0.52,
    `Horse must be stopped strictly outside the boulder surface (dist=${distFromCenter.toFixed(2)}, min=${(boulder.radius + 0.52).toFixed(2)})`
  );

  // Low trail rock_ledge: jumpable when airborne above jumpHeight * 0.56, fatal when ridden straight into on ground
  const ledge = { kind: 'rock_ledge', x: 0, y: 0, z: -40, yaw: 0, halfWidth: 1.6, depth: 0.75, jumpHeight: 0.72 };
  const jumpedHit = resolveObstacleCollision({
    prevX: 0,
    prevZ: -39.0,
    x: 0,
    z: -40.0,
    heading: 0,
    clearance: 0.65,
    stumbleCooldown: 0,
    nearbyObstacles: [ledge]
  });
  assert.equal(jumpedHit.type, 'none', 'Jumping cleanly above a low rock_ledge clears it safely');

  const groundedLedgeHit = resolveObstacleCollision({
    prevX: 0,
    prevZ: -38.5,
    x: 0,
    z: -40.0,
    heading: 0,
    clearance: 0.0,
    stumbleCooldown: 0.9,
    nearbyObstacles: [ledge]
  });
  assert.equal(groundedLedgeHit.type, 'fatal_rock', 'Riding straight into a trail rock without jumping triggers fatal rock crash');
});

test('Fatal Rock Crash End-to-End: crushes horse, throws rider off saddle in parabolic arc, plays crash+shout, and triggers Game Over', () => {
  const scene = new THREE.Scene();
  const rig = new HorseAndRiderRig(scene, makeStubTextures());
  const events = [];
  const courier = new CourierRunSystem((evt) => events.push(evt));
  const audio = new NordicAudioEngine();

  assert.equal(typeof audio.playRockCrashAndShout, 'function');
  assert.doesNotThrow(() => audio.playRockCrashAndShout());

  // Position horse right before boulder impact
  const runState = {
    x: 0,
    y: 0,
    z: -50,
    heading: 0,
    speed: 22.0,
    maxSprintSpeed: MAX_SPRINT_SPEED,
    turnRate: 0,
    isAirborne: false,
    airVelY: 0,
    terrainPitch: 0,
    stumbleShock: 0,
    isSprinting: true,
    getGroundY: () => 0
  };
  rig.update(0.016, 1.0, runState, 0);

  // Trigger fatal rock collision!
  rig.triggerRockCrushAndEject({ heading: 0, preSpeed: 22.0, rollSide: 1 });
  courier.triggerFatalCrash('rock_crush', { distance: 50 });

  assert.equal(rig.crashState.active, true);
  assert.equal(rig.riderHipPivot.parent, scene, 'Rider must physically detach from saddle onto world scene');
  assert.equal(rig.reins[0].line.visible, false, 'Reins snap/drop when rider is thrown');
  assert.equal(courier.gameOver, true);
  assert.equal(courier.gameOverReason, 'rock_crush');
  assert.equal(events.at(-1).reason, 'rock_crush');

  // Simulate 1.2s post-crash: horse crumples down while rider flies forward (-Z) and lands on ground ahead!
  let bouncedSeen = false;
  for (let step = 0; step < 40; step++) {
    rig.update(0.03, 1.0 + step * 0.03, { ...runState, speed: 0 }, 0);
    if (rig.crashState.justHitGround) bouncedSeen = true;
  }

  assert.ok(rig.pelvisGroup.position.y < 0.55, 'Crushed horse must crumple down at the base of the boulder');
  assert.ok(rig.riderHipPivot.position.z < -55.0, 'Thrown rider must fly several meters forward over the rock');
  assert.equal(bouncedSeen, true, 'Thrown rider must impact and bounce on the ground ahead');

  // Resetting for Ride Again cleanly remounts rider in saddle and restores reins
  rig.resetCrashState();
  assert.equal(rig.crashState.active, false);
  assert.equal(rig.riderHipPivot.parent, rig.saddleGroup);
  assert.equal(rig.reins[0].line.visible, true);
});
