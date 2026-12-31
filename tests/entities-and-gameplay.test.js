import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { HorseAndRiderRig } from '../src/entities/HorseAndRiderRig.js';
import { WolfPackSystem } from '../src/entities/WolfPackSystem.js';
import { HoofTrackSystem } from '../src/world/HoofTrackSystem.js';
import { HoofParticleSystem } from '../src/world/HoofParticleSystem.js';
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

describe('Articulated Horse & Rider Rig and 4-Beat Gallop Kinematics', () => {
  it('constructs horse, rider, tack, and swinging brass lantern without any boxy primitives', () => {
    const scene = new THREE.Scene();
    const rig = new HorseAndRiderRig(scene, makeStubTextures());

    let meshCount = 0;
    rig.root.traverse((obj) => {
      if (obj.isMesh) {
        meshCount++;
        assert.notEqual(
          obj.geometry.type,
          'BoxGeometry',
          'Horse and rider must use smooth procedural Loft/Lathe/Capsule/Sphere/Torus meshes—no BoxGeometry!'
        );
      }
    });

    assert.ok(meshCount >= 30, `Expected rich articulated horse & rider mesh hierarchy, found ${meshCount}`);
    assert.ok(rig.lanternLight instanceof THREE.PointLight);
    assert.equal(Object.keys(rig.legs).length, 4);
  });

  it('fires all 4 distinct sequential hoof contacts (HL, HR, FL, FR lead) across a Full Gallop stride and ignites lantern at night', () => {
    const scene = new THREE.Scene();
    const rig = new HorseAndRiderRig(scene, makeStubTextures());

    const baseState = {
      x: 0,
      y: 0,
      z: -50,
      heading: 0,
      speed: 20.4,
      maxSprintSpeed: MAX_SPRINT_SPEED,
      turnRate: 0.4,
      isAirborne: false,
      airVelY: 0,
      terrainPitch: 0.05,
      stumbleShock: 0,
      isSprinting: false
    };

    // Midday (nightLightFactor = 0): lantern PointLight off
    rig.update(0.016, 1.0, baseState, 0.0);
    assert.equal(rig.lanternLight.intensity, 0);

    // Night (nightLightFactor = 1.0): lantern PointLight ignited and flickering warmly, horse leaning into turn
    const hitOrder = [];
    let leadHitSeen = false;
    let elapsed = 2.0;
    for (let step = 0; step < 45; step++) {
      elapsed += 0.016;
      const contacts = rig.update(0.016, elapsed, baseState, 1.0);
      for (const c of contacts) {
        hitOrder.push(c.key);
        if (c.key === 'FR' && c.isLead) leadHitSeen = true;
      }
    }

    assert.ok(rig.lanternLight.intensity > 3.5, 'Brass lantern must glow brightly at night');
    assert.ok(Math.abs(rig.postureGroup.rotation.z) > 0.02, 'Horse must lean smoothly into turns');
    for (const hoof of ['HL', 'HR', 'FL', 'FR']) {
      assert.ok(hitOrder.includes(hoof), `Missing ${hoof} ground strike in 4-beat gallop cycle`);
    }
    assert.equal(leadHitSeen, true, 'FR must be flagged as the 4th-beat lead foreleg');

    // Airborne jump: legs tuck and zero ground-strike contacts fire
    const airContacts = rig.update(0.016, elapsed + 0.016, { ...baseState, isAirborne: true, airVelY: 5.5 }, 1.0);
    assert.equal(airContacts.length, 0);
  });
});

describe('Surface-Adaptive Hoof Tracks, Particle Bursts & Pursuing Wolf Pack AI', () => {
  it('stamps surface-tinted hoof decals and simulates gravitational particle bursts', () => {
    const scene = new THREE.Scene();
    const tracks = new HoofTrackSystem(scene);
    const particles = new HoofParticleSystem(scene);

    tracks.addTrack(0, -10, 0.1, 'mud', 1.0);
    tracks.addTrack(0.2, -11, 0.1, 'snow', 1.2);
    tracks.addTrack(-0.2, -12, 0.1, 'water', 1.4);
    tracks.update(2.0);
    assert.equal(tracks.cursor, 3);
    assert.equal(tracks.uNow.value, 2.0);

    particles.spawnBurst(new THREE.Vector3(0, 1, -10), 0, 18.0, 'snow', 12, 1.0);
    const activeBefore = particles.particles.filter((p) => p.active).length;
    assert.equal(activeBefore, 12);

    // Advance past particle lifetime to verify clean pool recycling
    for (let i = 0; i < 40; i++) particles.update(0.05);
    const activeAfter = particles.particles.filter((p) => p.active).length;
    assert.equal(activeAfter, 0);
  });

  it('runs the Wolf Pack chase lifecycle: stalking warning -> active pursuit -> clean-jump & Daredevil Gorge breakaway -> escaped reward', () => {
    const scene = new THREE.Scene();
    const events = [];
    const playedSfx = [];
    const mockAudio = {
      playOneShot(id) {
        playedSfx.push(id);
      }
    };
    const particles = new HoofParticleSystem(scene);
    const pack = new WolfPackSystem(scene, makeStubTextures(), mockAudio, particles, (e) => events.push(e));

    // Verify 3 wolves with HDR glowing amber eyes
    assert.equal(pack.wolves.length, 3);
    assert.ok(pack.mats.amberEye.emissiveIntensity >= 5.0);

    const player = {
      started: true,
      x: 0,
      y: 0,
      z: -225,
      heading: 0,
      speed: 20.4,
      distanceTraveled: 225,
      isAirborne: false
    };
    const bw = { w0: 1, w1: 0, w2: 0, w3: 0 };

    // Crossing 210m triggers 'warning' phase & wolf_howl!
    let snap = pack.update(0.1, 10.0, player, 0.8, bw, 'main');
    assert.equal(snap.phase, 'warning');
    assert.ok(playedSfx.includes('wolf_howl'));
    assert.ok(events.some((e) => e.type === 'chase_warning'));

    // Advance through 2.8s warning into 'pursuit'
    for (let i = 0; i < 32; i++) {
      snap = pack.update(0.1, 10.5 + i * 0.1, player, 0.8, bw, 'main');
    }
    assert.equal(snap.phase, 'pursuit');
    assert.ok(events.some((e) => e.type === 'chase_started'));

    // Stumbling brings wolves closer
    const gapBeforeStumble = pack.packGap;
    pack.registerPlayerStumble();
    assert.ok(pack.packGap < gapBeforeStumble - 3.5);

    // Clean obstacle jump & Daredevil Gorge leap push wolves far back and boost escape progress!
    const gapAfterStumble = pack.packGap;
    pack.registerCleanJump(true);
    assert.ok(pack.packGap > gapAfterStumble + 3.0);

    pack.registerDaredevilGorgeLeap();
    assert.ok(pack.escapeProgress >= 0.35);

    // Sprint to finish outrunning the pack!
    player.speed = 27.6;
    for (let i = 0; i < 120 && pack.phase === 'pursuit'; i++) {
      snap = pack.update(0.1, 15.0 + i * 0.1, player, 0.8, bw, 'daredevil');
    }

    assert.equal(pack.phase, 'escaped');
    assert.equal(pack.chasesOutrun, 1);
    assert.ok(events.some((e) => e.type === 'chase_escaped' && e.count === 1));
  });
});
