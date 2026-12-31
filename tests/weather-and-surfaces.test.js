import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { WeatherAndSurfaceSystem, WEATHER_CONFIG } from '../src/gameplay/WeatherAndSurfaceSystem.js';
import { NordicAtmosphere } from '../src/atmosphere/NordicAtmosphere.js';
import { NordicVignetteGradeShader } from '../src/materials/shaders.js';

test('WeatherAndSurfaceSystem: tactical surfaces (Black Ice drift, Peat Bog drag, Deep Snowdrift, and airborne jump bypass)', () => {
  const sys = new WeatherAndSurfaceSystem();
  const alpineBw = { w0: 0, w1: 0, w2: 0.1, w3: 0.9, dominant: 3 };
  const moorBw = { w0: 0, w1: 0, w2: 0.9, w3: 0.1, dominant: 2 };

  const groundedPlayer = { started: true, gameOver: false, isAirborne: false, speed: 19, heading: 0, rawDistance: 500 };

  // 1. Frozen Alpine Black Ice Tarn -> drastically reduced steering traction + slight slick glide boost
  const iceSnap = sys.update(0.016, 5.0, groundedPlayer, { bw: alpineBw, trailFactor: 0.9 }, 'ice', 'ice', 1);
  assert.equal(iceSnap.surfaceHazard, 'ice');
  assert.equal(iceSnap.traction, WEATHER_CONFIG.ICE_TRACTION);
  assert.ok(iceSnap.speedMult > 1.0, 'Black ice grants slight slick speed glide while cutting grip');
  assert.equal(iceSnap.foleySurface, 'ice');

  // 2. Highland Peat Bog -> heavy speed drag & accelerated sprint stamina drain while wading
  const bogSnap = sys.update(0.016, 5.1, groundedPlayer, { bw: moorBw, trailFactor: 0.5 }, 'bog', 'water', 1);
  assert.equal(bogSnap.surfaceHazard, 'bog');
  assert.equal(bogSnap.speedMult, WEATHER_CONFIG.BOG_SPEED_MULT);
  assert.ok(bogSnap.staminaDrainMult > 1.3);

  // 3. Jumping cleanly over a Peat Bog or Black Ice sheet completely bypasses surface drag!
  const airbornePlayer = { ...groundedPlayer, isAirborne: true };
  const jumpedBog = sys.update(0.016, 5.2, airbornePlayer, { bw: moorBw, trailFactor: 0.5 }, 'bog', 'water', 1);
  assert.equal(jumpedBog.surfaceHazard, 'normal');
  assert.equal(jumpedBog.speedMult, 1.0);
  assert.equal(jumpedBog.traction, 1.0);

  // 4. Deep Off-Trail Alpine Snowdrift -> powder drag off the packed trail rut
  const offTrailSnow = sys.update(0.016, 5.3, groundedPlayer, { bw: alpineBw, trailFactor: 0.08 }, null, 'snow', 1);
  assert.equal(offTrailSnow.surfaceHazard, 'deep_snow');
  assert.equal(offTrailSnow.speedMult, WEATHER_CONFIG.DEEP_SNOW_SPEED_MULT);
});

test('WeatherAndSurfaceSystem: Highland Blizzard lifecycle, crosswind push direction, and spruce canopy shelter', () => {
  const events = [];
  const sys = new WeatherAndSurfaceSystem((evt) => events.push(evt));
  const highlandInfo = { bw: { w0: 0, w1: 0, w2: 0.2, w3: 0.8, dominant: 3 }, trailFactor: 1.0 };
  const spruceInfo = { bw: { w0: 1.0, w1: 0, w2: 0, w3: 0, dominant: 0 }, trailFactor: 1.0 };
  const player = { started: true, gameOver: false, isAirborne: false, speed: 18.5, heading: 0, rawDistance: 600 };

  // Advance through calm -> building -> full blizzard
  sys.update(20.0, 20.0, player, highlandInfo, null, 'gravel', 2);
  assert.equal(sys.phase, 'building');
  assert.equal(events.some((e) => e.type === 'blizzard_warning'), true);

  sys.update(WEATHER_CONFIG.BUILD_SEC + 0.2, 25.0, player, highlandInfo, null, 'gravel', 2);
  assert.equal(sys.phase, 'blizzard');

  // Force right-blowing (+1) vs left-blowing (-1) crosswinds and verify directional push & canopy shelter
  sys.forceStorm(1);
  const exposedRight = sys.update(0.05, 30.0, player, highlandInfo, null, 'gravel', 2);
  const exposedPush = exposedRight.lateralPushMps;
  assert.ok(exposedPush > 0.6, 'Rightward blizzard crosswind pushes horse toward +X when heading 0');
  assert.ok(exposedRight.yawPushRad < 0, 'Rightward crosswind induces yaw drift requiring left counter-steer');

  const shelteredRight = sys.update(0.05, 30.0, player, spruceInfo, null, 'mud', 2);
  assert.ok(shelteredRight.lateralPushMps < exposedPush, 'Dense Lowland Spruce canopy shelters crosswind force');

  sys.forceStorm(-1);
  const exposedLeft = sys.update(0.05, 30.0, player, highlandInfo, null, 'gravel', 2);
  assert.ok(exposedLeft.lateralPushMps < -0.6, 'Leftward blizzard crosswind reverses lateral push sign');
});

test('Blizzard Whiteout Atmosphere & Frost Vignette Shader Integration: thickens fog and auto-ignites midday lantern', () => {
  assert.ok('uBlizzardFrost' in NordicVignetteGradeShader.uniforms);

  const scene = new THREE.Scene();
  const mockRenderer = { toneMappingExposure: 1.0 };
  const sharedUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color() },
    uSkyTop: { value: new THREE.Color() },
    uSkyHorizon: { value: new THREE.Color() },
    uFogColor: { value: new THREE.Color() },
    uFogDensity: { value: 0.006 },
    uNightFactor: { value: 0 },
    uAuroraStrength: { value: 0 },
    uGodRayColor: { value: new THREE.Color() },
    uGodRayStrength: { value: 0 }
  };

  const atmo = new NordicAtmosphere(scene, mockRenderer, sharedUniforms, { isMobile: true });
  atmo.timeOfDay = 0.5; // Bright Midday (normally lanternFactor === 0)
  const alpineBw = { w0: 0, w1: 0, w2: 0, w3: 1.0 };

  const calmMidday = atmo.update(0.016, false, new THREE.Vector3(0, 20, -2000), alpineBw, {
    blizzardIntensity: 0,
    windX: 0,
    windZ: 0
  });
  const calmFog = sharedUniforms.uFogDensity.value;
  assert.equal(calmMidday.lanternFactor, 0, 'Saddle lantern is off during clear midday weather');

  const blizzardMidday = atmo.update(0.016, false, new THREE.Vector3(0, 20, -2000), alpineBw, {
    blizzardIntensity: 0.95,
    windX: 1.2,
    windZ: 0.3
  });
  assert.ok(sharedUniforms.uFogDensity.value > calmFog + 0.015, 'Blizzard whiteout substantially thickens fog density');
  assert.ok(blizzardMidday.lanternFactor > 0.85, 'Heavy daytime blizzard automatically ignites the brass saddle lantern lifeline');
});
