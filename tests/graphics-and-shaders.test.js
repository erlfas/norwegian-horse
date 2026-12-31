import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  createTerrainMaterial,
  createReflectiveWaterMaterial,
  createHdrSanitizeMaterial,
  NordicVignetteGradeShader
} from '../src/materials/shaders.js';
import { WorldManager } from '../src/world/WorldManager.js';
import { NordicAtmosphere } from '../src/atmosphere/NordicAtmosphere.js';

function makeSharedUniforms() {
  return {
    uTime: { value: 0 },
    uCameraPos: { value: new THREE.Vector3(0, 3, 6) },
    uSunDir: { value: new THREE.Vector3(0.4, 0.3, -0.7).normalize() },
    uSunColor: { value: new THREE.Color(0xffb469) },
    uSkyTop: { value: new THREE.Color(0x234c8a) },
    uSkyHorizon: { value: new THREE.Color(0xe8964a) },
    uFogColor: { value: new THREE.Color(0xa6744c) },
    uFogDensity: { value: 0.0068 },
    uLanternPos: { value: new THREE.Vector3(0.3, 1.5, -0.5) },
    uLanternColor: { value: new THREE.Color(0xffa038) },
    uLanternIntensity: { value: 0 },
    uNightFactor: { value: 0 },
    uAuroraStrength: { value: 0 },
    uGodRayColor: { value: new THREE.Color(0xffb469) },
    uGodRayStrength: { value: 0.5 }
  };
}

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

describe('Core Graphic Techniques & Shader Pipeline Protection', () => {
  it('enforces counter-clockwise (+Y upward) triangle winding on all terrain chunks (backface-cull regression guard)', () => {
    const scene = new THREE.Scene();
    const u = makeSharedUniforms();
    const world = new WorldManager(scene, makeStubTextures(), u);

    // Regression guard: ensure every merged/procedural prop BufferGeometry succeeded (never null!)
    for (const [geoName, geo] of Object.entries(world.assets.geos)) {
      assert.ok(
        geo instanceof THREE.BufferGeometry && geo.attributes.position.count > 0,
        `Prop asset ${geoName} failed to build a valid BufferGeometry`
      );
    }

    // Test both initial forest chunks and fork/gorge chunks further down the trail
    for (const testZ of [0, -220, -900, -1950]) {
      world.update(0, testZ, u.uSunDir.value);

      const vA = new THREE.Vector3();
      const vB = new THREE.Vector3();
      const vC = new THREE.Vector3();
      const e1 = new THREE.Vector3();
      const e2 = new THREE.Vector3();
      const cross = new THREE.Vector3();

      for (const chunk of world.chunks) {
        const pos = chunk.geo.attributes.position;
        const idx = chunk.geo.index;
        assert.ok(pos.count > 0 && idx.count > 0);

        for (let i = 0; i < idx.count; i += 3) {
          vA.fromBufferAttribute(pos, idx.getX(i));
          vB.fromBufferAttribute(pos, idx.getX(i + 1));
          vC.fromBufferAttribute(pos, idx.getX(i + 2));

          assert.ok(Number.isFinite(vA.y) && Number.isFinite(vB.y) && Number.isFinite(vC.y));

          e1.subVectors(vB, vA);
          e2.subVectors(vC, vA);
          cross.crossVectors(e1, e2);

          // Every terrain triangle projected onto XZ must wind counter-clockwise (+Y normal > 0)!
          assert.ok(
            cross.y > 0,
            `Terrain chunk ${chunk.chunkIndex} triangle ${i / 3} has inverted normal (cross.y=${cross.y})!`
          );
        }
      }
    }
  });

  it('injects multi-scale Normal Mapping, calibrated Snow Albedo, Subsurface Scattering (SSS), and Ice Sparkles into MeshStandardMaterial', () => {
    const u = makeSharedUniforms();
    const mat = createTerrainMaterial(u);

    const mockShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader
    };
    mat.onBeforeCompile(mockShader);

    // Verify vertex attributes & view-space normal-mapping basis varyings injected into Three.js r169 standard shader
    assert.match(mockShader.vertexShader, /attribute vec4 aBiome;/);
    assert.match(mockShader.vertexShader, /attribute float aTrail;/);
    assert.match(mockShader.vertexShader, /vViewBasisX\s*=\s*\(\s*viewMatrix/);

    // Verify analytic finite-difference Normal Mapping (wind-carved sastrugi + micro-relief)
    assert.match(mockShader.fragmentShader, /float snowReliefField\(vec2 wp\)/);
    assert.match(mockShader.fragmentShader, /float sampleTerrainMicroRelief\(/);
    assert.match(mockShader.fragmentShader, /normal\s*=\s*viewPerturbed;/);

    // Verify glacial blue-grey snow cavity shading & bloom-safe crest albedo (< 0.85 HDR threshold)
    assert.match(mockShader.fragmentShader, /snowTroughCol\s*=\s*vec3\(0\.33,\s*0\.43,\s*0\.57\)/);
    assert.match(mockShader.fragmentShader, /snowCrestCol\s*=\s*vec3\(0\.64,\s*0\.68,\s*0\.73\)/);

    // Verify Physical Snow Subsurface Scattering (terminator wrap, crest translucency, warm lantern diffusion) & crystal sparkles
    assert.match(mockShader.fragmentShader, /terminatorSss/);
    assert.match(mockShader.fragmentShader, /crestSss/);
    assert.match(mockShader.fragmentShader, /lanternSnowSss/);
    assert.match(mockShader.fragmentShader, /sparkleGlow/);
    assert.match(mockShader.fragmentShader, /totalEmissiveRadiance\s*\+=/);
  });

  it('protects against D3D11/HLSL NaN & FP16 Infinity bloom black-boxes across all custom shaders', () => {
    const scene = new THREE.Scene();
    const u = makeSharedUniforms();
    const mockRenderer = { toneMappingExposure: 1.0 };

    const waterMat = createReflectiveWaterMaterial(u);
    const sanitizeMat = createHdrSanitizeMaterial();
    const world = new WorldManager(scene, makeStubTextures(), u);

    // Regression guard: ensure every merged/procedural prop BufferGeometry succeeded (never null!)
    for (const [geoName, geo] of Object.entries(world.assets.geos)) {
      assert.ok(
        geo instanceof THREE.BufferGeometry && geo.attributes.position.count > 0,
        `Prop asset ${geoName} failed to build a valid BufferGeometry`
      );
    }
    const atmo = new NordicAtmosphere(scene, mockRenderer, u);

    // 1. Verify WebGL2 GLSL3 hardware isnan/isinf firewall pass
    assert.equal(sanitizeMat.glslVersion, THREE.GLSL3);
    assert.match(sanitizeMat.fragmentShader, /isnan\(c\.r\)\s*\|\|\s*isinf\(c\.r\)/);
    assert.match(sanitizeMat.fragmentShader, /clamp\(c\.r,\s*0\.0,\s*18\.0\)/);

    // 2. Audit all custom shaders for dangerous unguarded pow(1.0 - vUv.y, ...) or pow(1.0 - NdotV, ...)
    const allCustomShaders = [
      { name: 'ReflectiveWater', src: waterMat.fragmentShader },
      { name: 'GodRay', src: world.godRayMat.fragmentShader },
      { name: 'SkyDome', src: atmo.skyMat.fragmentShader },
      { name: 'AuroraBorealis', src: atmo.auroraMat.fragmentShader },
      { name: 'AmbientParticles', src: atmo.ambientMat.fragmentShader },
      { name: 'VignetteGrade', src: NordicVignetteGradeShader.fragmentShader }
    ];

    for (const s of allCustomShaders) {
      assert.doesNotMatch(
        s.src,
        /pow\(\s*1\.0\s*-\s*vUv\.y/,
        `${s.name} contains unguarded pow(1.0 - vUv.y, ...) which causes NaN black boxes at Blue Hour!`
      );
      assert.doesNotMatch(
        s.src,
        /pow\(\s*1\.0\s*-\s*NdotV/,
        `${s.name} contains unguarded pow(1.0 - NdotV, ...) without max(..., 0.0001)!`
      );
      assert.doesNotMatch(
        s.src,
        /pow\(\s*abs\(/,
        `${s.name} contains unguarded pow(abs(...), ...) without max(..., 0.0001)!`
      );
    }

    // 3. Verify Vignette shader includes sprint rush, stumble flash, and wolf-chase heartbeat danger uniform
    assert.ok('uChaseDanger' in NordicVignetteGradeShader.uniforms);
    assert.match(NordicVignetteGradeShader.fragmentShader, /uChaseDanger/);
  });

  it('smoothly interpolates Dawn, Midday, Dusk, and Starry Aurora Night lighting, god-rays, and automatic lantern ignition', () => {
    const scene = new THREE.Scene();
    const u = makeSharedUniforms();
    const mockRenderer = { toneMappingExposure: 1.0 };
    const atmo = new NordicAtmosphere(scene, mockRenderer, u);
    const playerPos = new THREE.Vector3(0, 2, -100);
    const spruceBw = { w0: 1, w1: 0, w2: 0, w3: 0 };

    // Dawn (0.255): low sun -> volumetric god-rays active, night aurora off
    atmo.timeOfDay = 0.255;
    const dawn = atmo.update(0.016, false, playerPos, spruceBw);
    assert.ok(u.uGodRayStrength.value > 0.15, `Expected strong dawn god-rays, got ${u.uGodRayStrength.value}`);
    assert.ok(u.uAuroraStrength.value < 0.05);

    // Midday (0.50): high sun -> lantern off, nightFactor=0, god-rays faded out
    atmo.timeOfDay = 0.50;
    const midday = atmo.update(0.016, false, playerPos, spruceBw);
    assert.equal(midday.phaseLabel, 'Midday');
    assert.equal(midday.nightFactor, 0);
    assert.equal(midday.lanternFactor, 0);
    assert.equal(u.uGodRayStrength.value, 0);

    // Deep Night (0.98): starry sky, shimmering aurora active, saddle lantern automatically ignited!
    atmo.timeOfDay = 0.98;
    const night = atmo.update(0.016, false, playerPos, spruceBw);
    assert.equal(night.phaseLabel, 'Night');
    assert.ok(night.nightFactor > 0.95);
    assert.ok(night.lanternFactor > 0.95, 'Saddle brass lantern must automatically ignite at dusk/night');
    assert.ok(u.uAuroraStrength.value > 0.85, 'Aurora Borealis ribbons must shimmer at night');
  });
});
