import * as THREE from 'three';
import { WORLD_CONFIG } from '../config.js';
import { clamp, lerp, smoothstep } from '../math/terrain.js';

const TIME_KEYFRAMES = [
  {
    t: 0.00, label: 'Night',
    skyTop: [0.016, 0.030, 0.075], skyMid: [0.035, 0.068, 0.145], skyHor: [0.065, 0.115, 0.210],
    fog: [0.038, 0.068, 0.125], sunCol: [0.46, 0.64, 0.92], sunInt: 0.58,
    hemiSky: [0.10, 0.17, 0.32], hemiGnd: [0.03, 0.04, 0.06], hemiInt: 0.26,
    exposure: 0.96
  },
  {
    t: 0.23, label: 'Dawn',
    skyTop: [0.085, 0.165, 0.340], skyMid: [0.420, 0.265, 0.340], skyHor: [0.950, 0.540, 0.250],
    fog: [0.680, 0.420, 0.260], sunCol: [1.00, 0.62, 0.29], sunInt: 2.35,
    hemiSky: [0.68, 0.48, 0.38], hemiGnd: [0.14, 0.11, 0.08], hemiInt: 0.58,
    exposure: 1.05
  },
  {
    t: 0.33, label: 'Morning',
    skyTop: [0.140, 0.320, 0.590], skyMid: [0.410, 0.590, 0.780], skyHor: [0.800, 0.840, 0.860],
    fog: [0.580, 0.670, 0.750], sunCol: [1.00, 0.91, 0.78], sunInt: 2.75,
    hemiSky: [0.58, 0.72, 0.88], hemiGnd: [0.16, 0.21, 0.14], hemiInt: 0.76,
    exposure: 1.02
  },
  {
    t: 0.50, label: 'Midday',
    skyTop: [0.135, 0.335, 0.630], skyMid: [0.390, 0.610, 0.830], skyHor: [0.710, 0.830, 0.920],
    fog: [0.560, 0.690, 0.800], sunCol: [0.99, 0.97, 0.93], sunInt: 3.05,
    hemiSky: [0.62, 0.78, 0.95], hemiGnd: [0.17, 0.23, 0.15], hemiInt: 0.88,
    exposure: 1.00
  },
  {
    t: 0.72, label: 'Golden Hour',
    skyTop: [0.110, 0.200, 0.410], skyMid: [0.540, 0.310, 0.320], skyHor: [0.980, 0.510, 0.210],
    fog: [0.720, 0.410, 0.230], sunCol: [1.00, 0.56, 0.23], sunInt: 2.45,
    hemiSky: [0.74, 0.46, 0.34], hemiGnd: [0.16, 0.11, 0.08], hemiInt: 0.56,
    exposure: 1.06
  },
  {
    t: 0.81, label: 'Blue Hour',
    skyTop: [0.042, 0.068, 0.195], skyMid: [0.135, 0.145, 0.355], skyHor: [0.350, 0.215, 0.365],
    fog: [0.125, 0.135, 0.265], sunCol: [0.56, 0.62, 0.88], sunInt: 0.75,
    hemiSky: [0.22, 0.26, 0.52], hemiGnd: [0.05, 0.06, 0.10], hemiInt: 0.36,
    exposure: 1.00
  },
  {
    t: 0.90, label: 'Night',
    skyTop: [0.016, 0.030, 0.075], skyMid: [0.035, 0.068, 0.145], skyHor: [0.065, 0.115, 0.210],
    fog: [0.038, 0.068, 0.125], sunCol: [0.46, 0.64, 0.92], sunInt: 0.58,
    hemiSky: [0.10, 0.17, 0.32], hemiGnd: [0.03, 0.04, 0.06], hemiInt: 0.26,
    exposure: 0.96
  },
  {
    t: 1.00, label: 'Night',
    skyTop: [0.016, 0.030, 0.075], skyMid: [0.035, 0.068, 0.145], skyHor: [0.065, 0.115, 0.210],
    fog: [0.038, 0.068, 0.125], sunCol: [0.46, 0.64, 0.92], sunInt: 0.58,
    hemiSky: [0.10, 0.17, 0.32], hemiGnd: [0.03, 0.04, 0.06], hemiInt: 0.26,
    exposure: 0.96
  }
];

export class NordicAtmosphere {
  constructor(scene, renderer, sharedUniforms, { isMobile = false } = {}) {
    this.scene = scene;
    this.renderer = renderer;
    this.u = sharedUniforms;

    this.timeOfDay = 0.245;
    this.targetAdvance = 0;

    this.fog = new THREE.FogExp2(0x887058, 0.0065);
    scene.fog = this.fog;

    this.hemiLight = new THREE.HemisphereLight(0x9bb8d4, 0x263320, 0.7);
    scene.add(this.hemiLight);

    const shadowRes = isMobile ? 1024 : 2048;
    this.dirLight = new THREE.DirectionalLight(0xffdfba, 2.5);
    this.dirLight.castShadow = true;
    this.dirLight.shadow.mapSize.width = shadowRes;
    this.dirLight.shadow.mapSize.height = shadowRes;
    this.dirLight.shadow.camera.near = 2.0;
    this.dirLight.shadow.camera.far = 175.0;
    const dBox = 44;
    this.dirLight.shadow.camera.left = -dBox;
    this.dirLight.shadow.camera.right = dBox;
    this.dirLight.shadow.camera.top = dBox;
    this.dirLight.shadow.camera.bottom = -dBox;
    this.dirLight.shadow.bias = -0.00045;
    this.dirLight.shadow.normalBias = 0.025;
    scene.add(this.dirLight);
    scene.add(this.dirLight.target);

    this.sunVec = new THREE.Vector3();
    this.moonVec = new THREE.Vector3();
    this.activeLightDir = new THREE.Vector3(0.5, 0.4, -0.6).normalize();
    this._stormColorTmp = new THREE.Color();
    this._driftIntegrated = new THREE.Vector3(0, 0, 0);

    this._buildSkyDome();
    this._buildAuroraRibbons();
    this._buildAmbientParticles();
  }

  _buildSkyDome() {
    const skyGeo = new THREE.SphereGeometry(490, 32, 20);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTime: this.u.uTime,
        uSkyTop: this.u.uSkyTop,
        uSkyMid: { value: new THREE.Color() },
        uSkyHorizon: this.u.uSkyHorizon,
        uTrueSunDir: { value: new THREE.Vector3(0, 0.3, -1) },
        uMoonDir: { value: new THREE.Vector3(0, 0.5, -1) },
        uSunGlowCol: this.u.uSunColor,
        uStarFade: this.u.uNightFactor
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uSkyTop;
        uniform vec3 uSkyMid;
        uniform vec3 uSkyHorizon;
        uniform vec3 uTrueSunDir;
        uniform vec3 uMoonDir;
        uniform vec3 uSunGlowCol;
        uniform float uStarFade;
        varying vec3 vDir;

        float hash31(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }

        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y, 0.0, 1.0);

          vec3 col = mix(uSkyHorizon, uSkyMid, smoothstep(0.0, 0.26, h));
          col = mix(col, uSkyTop, smoothstep(0.22, 0.85, h));

          vec3 sunD = uTrueSunDir * inversesqrt(max(dot(uTrueSunDir, uTrueSunDir), 1e-8));
          float sunCos = max(dot(d, sunD), 0.0001);
          float sunVis = smoothstep(-0.12, 0.06, uTrueSunDir.y);
          col += uSunGlowCol * pow(sunCos, 7.0) * 0.36 * sunVis;
          col += uSunGlowCol * (sunCos > 0.5 ? pow(sunCos, 128.0) : 0.0) * 1.45 * sunVis;
          col += vec3(1.0, 0.96, 0.88) * smoothstep(0.99935, 0.99975, sunCos) * 3.2 * sunVis;

          if (uStarFade > 0.01 && d.y > 0.02) {
            vec3 starGrid = floor(d * 230.0);
            float rnd = hash31(starGrid);
            if (rnd > 0.985) {
              float dist = length(d * 230.0 - (starGrid + 0.5));
              float spot = smoothstep(0.38, 0.05, dist);
              float twinkle = 0.68 + 0.32 * sin(uTime * (1.8 + rnd * 4.0) + rnd * 60.0);
              float horizonMask = smoothstep(0.02, 0.24, d.y);
              col += vec3(0.82, 0.90, 1.0) * spot * twinkle * horizonMask * uStarFade * 1.35;
            }
          }

          vec3 moonD = uMoonDir * inversesqrt(max(dot(uMoonDir, uMoonDir), 1e-8));
          float moonCos = max(dot(d, moonD), 0.0001);
          float moonVis = uStarFade * smoothstep(-0.05, 0.12, uMoonDir.y);
          if (moonVis > 0.01) {
            col += vec3(0.38, 0.54, 0.82) * pow(moonCos, 38.0) * 0.38 * moonVis;
            float moonDisc = smoothstep(0.9991, 0.99935, moonCos);
            float mare = 0.82 + 0.18 * sin(d.x * 160.0 + d.y * 120.0);
            col += vec3(0.92, 0.96, 1.05) * moonDisc * mare * 2.35 * moonVis;
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `
    });

    this.skyMesh = new THREE.Mesh(skyGeo, this.skyMat);
    this.skyMesh.frustumCulled = false;
    this.scene.add(this.skyMesh);
  }

  _buildAuroraRibbons() {
    this.auroraGroup = new THREE.Group();
    this.scene.add(this.auroraGroup);

    this.auroraMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: this.u.uTime,
        uStrength: this.u.uAuroraStrength
      },
      vertexShader: `
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec3 p = position;
          float wave = sin(p.x * 0.022 + uTime * 0.38) * 14.0 + cos(p.x * 0.05 - uTime * 0.24) * 6.5;
          p.z += wave * (0.4 + vUv.y * 0.8);
          p.y += sin(p.x * 0.018 - uTime * 0.2) * 5.0;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uStrength;
        varying vec2 vUv;

        float h1(float n) { return fract(sin(n) * 43758.5453); }
        float noise1(float x) {
          float i = floor(x);
          float f = fract(x);
          f = f * f * (3.0 - 2.0 * f);
          return mix(h1(i), h1(i + 1.0), f);
        }

        void main() {
          if (uStrength <= 0.01) discard;
          float rays = noise1(vUv.x * 42.0 + uTime * 0.45) * 0.65 + noise1(vUv.x * 95.0 - uTime * 0.8) * 0.35;
          rays = smoothstep(0.28, 0.92, rays);

          float topFade = max(1.0 - clamp(vUv.y, 0.0, 1.0), 0.0001);
          float vert = smoothstep(0.0, 0.16, vUv.y) * pow(topFade, 1.65) * (1.0 - smoothstep(0.94, 1.0, vUv.y));
          float endFade = smoothstep(0.0, 0.18, vUv.x) * (1.0 - smoothstep(0.82, 1.0, vUv.x));

          vec3 emerald = vec3(0.12, 1.15, 0.56);
          vec3 violet = vec3(0.46, 0.24, 1.05);
          vec3 col = mix(emerald, violet, smoothstep(0.18, 0.78, clamp(vUv.y, 0.0, 1.0)));

          float alpha = clamp(rays * vert * endFade * uStrength * 0.62, 0.0, 1.0);
          gl_FragColor = vec4(col * alpha, alpha);
        }
      `
    });

    for (let r = 0; r < 2; r++) {
      const ribbonGeo = new THREE.PlaneGeometry(460, 95, 72, 6);
      const pos = ribbonGeo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const curveZ = -290 + x * x * 0.0018 + r * 38;
        pos.setXYZ(i, x + (r - 0.5) * 55, y + 155 + r * 24, curveZ);
      }
      ribbonGeo.computeVertexNormals();
      const mesh = new THREE.Mesh(ribbonGeo, this.auroraMat);
      mesh.frustumCulled = false;
      this.auroraGroup.add(mesh);
    }
  }

  _buildAmbientParticles() {
    const count = 900;
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 58;
      positions[i * 3 + 1] = Math.random() * 16;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 58;
      seeds[i * 3] = Math.random();
      seeds[i * 3 + 1] = Math.random();
      seeds[i * 3 + 2] = Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));

    this.ambientMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: this.u.uTime,
        uOrigin: { value: new THREE.Vector3() },
        uModeWeights: { value: new THREE.Vector3(1, 0, 0) },
        uBlizzard: { value: 0.0 },
        uDriftOffset: { value: new THREE.Vector3(0, 0, 0) }
      },
      vertexShader: `
        attribute vec3 aSeed;
        uniform float uTime;
        uniform vec3 uOrigin;
        uniform vec3 uModeWeights;
        uniform float uBlizzard;
        uniform vec3 uDriftOffset;
        varying float vAlpha;
        varying vec3 vCol;

        void main() {
          vec3 box = vec3(56.0, 15.0, 56.0);
          vec3 flutter = vec3(
            sin(uTime * (0.45 + aSeed.x * 0.6 + uBlizzard * 2.4) + aSeed.y * 6.28) * (1.6 + uBlizzard * 1.5),
            sin(uTime * (0.85 + aSeed.z * 0.5) + aSeed.x * 6.28) * (0.65 + uBlizzard * 0.6),
            cos(uTime * (0.38 + aSeed.y * 0.6 + uBlizzard * 2.1) + aSeed.z * 6.28) * (1.6 + uBlizzard * 1.5)
          );
          vec3 drift = uDriftOffset + flutter;

          vec3 rel = mod(position + drift - uOrigin + box * 0.5, box) - box * 0.5;
          vec3 wp = uOrigin + rel;
          wp.y = max(uOrigin.y - 1.5, wp.y);

          vec4 mv = modelViewMatrix * vec4(wp, 1.0);
          gl_Position = projectionMatrix * mv;

          float dist = length(rel.xz);
          float edgeFade = 1.0 - smoothstep(18.0, 27.5, dist);

          float pulse = 0.45 + 0.55 * sin(uTime * (2.2 + aSeed.x * 3.5) + aSeed.y * 20.0);
          float fireflyMask = step(0.62, aSeed.z);

          vec3 pollenCol = vec3(1.0, 0.86, 0.55);
          vec3 snowCol = vec3(0.86, 0.93, 1.0);
          vec3 fireflyCol = vec3(0.72, 1.15, 0.28);

          vec3 calmCol = pollenCol * uModeWeights.x + snowCol * uModeWeights.y + fireflyCol * uModeWeights.z + vec3(0.001);
          vec3 normCalm = calmCol * inversesqrt(max(dot(calmCol, calmCol), 1e-6));
          vCol = mix(normCalm, snowCol, uBlizzard);

          float calmSize = 26.0 * uModeWeights.x + 34.0 * uModeWeights.y + 42.0 * uModeWeights.z * fireflyMask;
          float sizeBase = mix(calmSize, 48.0 + aSeed.z * 26.0, uBlizzard);
          gl_PointSize = clamp(sizeBase / max(1.0, -mv.z), 1.5, 11.5);

          float activeFirefly = mix(1.0, fireflyMask * pulse, uModeWeights.z * (1.0 - uBlizzard));
          float calmAlpha = 0.48 * uModeWeights.x + 0.62 * uModeWeights.y + 0.85 * uModeWeights.z;
          vAlpha = edgeFade * activeFirefly * mix(calmAlpha, 0.88, uBlizzard);
        }
      `,
      fragmentShader: `
        varying float vAlpha;
        varying vec3 vCol;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          if (d > 1.0) discard;
          float omD = max(0.0, 1.0 - d);
          float soft = omD * omD;
          gl_FragColor = vec4(vCol * soft, clamp(soft * vAlpha, 0.0, 1.0));
        }
      `
    });

    this.ambientPoints = new THREE.Points(geo, this.ambientMat);
    this.ambientPoints.frustumCulled = false;
    this.scene.add(this.ambientPoints);
  }

  stepToNextPhase() {
    this.targetAdvance += 0.19;
  }

  update(dt, fastForwardHeld, playerPos, biomeWeights, weatherState = null) {
    const bliz = weatherState ? clamp(weatherState.blizzardIntensity || 0, 0, 1) : 0;
    const baseRate = 1.0 / WORLD_CONFIG.DAY_CYCLE_SECONDS;
    let deltaT = dt * baseRate * (fastForwardHeld ? 17.0 : 1.0);
    if (this.targetAdvance > 0.0005) {
      const step = Math.min(this.targetAdvance, dt * 0.42);
      deltaT += step;
      this.targetAdvance -= step;
    }
    this.timeOfDay = (this.timeOfDay + deltaT) % 1.0;

    let k0 = TIME_KEYFRAMES[0];
    let k1 = TIME_KEYFRAMES[1];
    for (let i = 0; i < TIME_KEYFRAMES.length - 1; i++) {
      if (this.timeOfDay >= TIME_KEYFRAMES[i].t && this.timeOfDay <= TIME_KEYFRAMES[i + 1].t) {
        k0 = TIME_KEYFRAMES[i];
        k1 = TIME_KEYFRAMES[i + 1];
        break;
      }
    }
    const span = Math.max(0.0001, k1.t - k0.t);
    const f = smoothstep(0, 1, (this.timeOfDay - k0.t) / span);

    const mixRGB = (a, b, targetCol) =>
      targetCol.setRGB(lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f));

    mixRGB(k0.skyTop, k1.skyTop, this.u.uSkyTop.value);
    mixRGB(k0.skyMid, k1.skyMid, this.skyMat.uniforms.uSkyMid.value);
    mixRGB(k0.skyHor, k1.skyHor, this.u.uSkyHorizon.value);
    mixRGB(k0.fog, k1.fog, this.u.uFogColor.value);
    mixRGB(k0.sunCol, k1.sunCol, this.u.uSunColor.value);

    const sunAng = (this.timeOfDay - 0.25) * Math.PI * 2.0;
    const sunElev = Math.sin(sunAng);
    const nightFactor = smoothstep(0.06, -0.18, sunElev);

    // Blizzard whiteout shifts sky & fog toward cold storm-slate and reduces visibility so beacons & lantern shine!
    if (bliz > 0.005) {
      const stormLuma = lerp(0.58, 0.14, nightFactor);
      this._stormColorTmp.setRGB(stormLuma * 0.90, stormLuma * 0.95, stormLuma * 1.04);
      this.u.uFogColor.value.lerp(this._stormColorTmp, bliz * 0.78);
      this.u.uSkyHorizon.value.lerp(this._stormColorTmp, bliz * 0.82);
      this.skyMat.uniforms.uSkyMid.value.lerp(this._stormColorTmp, bliz * 0.68);
    }

    this.fog.color.copy(this.u.uFogColor.value);
    const biomeFog =
      biomeWeights.w0 * 0.0076 +
      biomeWeights.w1 * 0.0056 +
      biomeWeights.w2 * 0.0064 +
      biomeWeights.w3 * 0.0044;
    const goldenMist = Math.exp(-Math.pow((sunElev - 0.14) / 0.24, 2.0)) * 0.0018;
    this.fog.density = biomeFog + goldenMist + bliz * 0.0185;
    this.u.uFogDensity.value = this.fog.density;

    const sunAz = Math.cos(sunAng);
    this.sunVec.set(sunAz * 0.78, sunElev * 0.78, -0.58).normalize();
    this.moonVec.set(-sunAz * 0.68, Math.max(0.18, -sunElev * 0.75 + 0.15), -0.66).normalize();

    this.skyMat.uniforms.uTrueSunDir.value.copy(this.sunVec);
    this.skyMat.uniforms.uMoonDir.value.copy(this.moonVec);

    // Automatically ignite the rider's brass saddle lantern inside heavy blizzard whiteouts as a lifeline!
    const lanternFactor = Math.max(
      smoothstep(0.12, -0.08, sunElev),
      smoothstep(0.18, 0.68, bliz) * 0.92
    );
    this.u.uNightFactor.value = nightFactor;
    this.u.uAuroraStrength.value = smoothstep(0.35, 0.92, nightFactor) * (1.0 - bliz * 0.75);

    const godRayEnv = smoothstep(-0.02, 0.08, sunElev) * (1.0 - smoothstep(0.26, 0.56, sunElev));
    const canopyBoost = lerp(0.55, 1.15, biomeWeights.w0 + biomeWeights.w1 * 0.8);
    this.u.uGodRayStrength.value = godRayEnv * canopyBoost * (1.0 - bliz * 0.88);
    this.u.uGodRayColor.value.copy(this.u.uSunColor.value);

    this.activeLightDir.copy(this.sunVec).lerp(this.moonVec, nightFactor).normalize();
    this.activeLightDir.y = Math.max(0.14, this.activeLightDir.y);
    this.activeLightDir.normalize();
    this.u.uSunDir.value.copy(this.activeLightDir);

    this.dirLight.color.copy(this.u.uSunColor.value);
    this.dirLight.intensity = lerp(k0.sunInt, k1.sunInt, f) * (1.0 - bliz * 0.42);

    this.dirLight.target.position.set(playerPos.x, playerPos.y, playerPos.z - 12);
    this.dirLight.position.copy(this.dirLight.target.position).addScaledVector(this.activeLightDir, 76);

    this.hemiLight.color.setRGB(
      lerp(k0.hemiSky[0], k1.hemiSky[0], f),
      lerp(k0.hemiSky[1], k1.hemiSky[1], f),
      lerp(k0.hemiSky[2], k1.hemiSky[2], f)
    );
    this.hemiLight.groundColor.setRGB(
      lerp(k0.hemiGnd[0], k1.hemiGnd[0], f),
      lerp(k0.hemiGnd[1], k1.hemiGnd[1], f),
      lerp(k0.hemiGnd[2], k1.hemiGnd[2], f)
    );
    this.hemiLight.intensity = lerp(k0.hemiInt, k1.hemiInt, f);
    this.renderer.toneMappingExposure = lerp(k0.exposure, k1.exposure, f);

    this.skyMesh.position.copy(playerPos);
    this.auroraGroup.position.set(playerPos.x, 0, playerPos.z);
    this.ambientMat.uniforms.uOrigin.value.set(playerPos.x, playerPos.y + 3.0, playerPos.z - 8.0);

    const highlandWeight = clamp(biomeWeights.w2 * 0.75 + biomeWeights.w3 * 1.0, 0, 1);
    const fireflyWeight = nightFactor * (1.0 - biomeWeights.w3 * 0.75);
    const pollenWeight = Math.max(0, (1.0 - highlandWeight) * (1.0 - nightFactor));
    this.ambientMat.uniforms.uModeWeights.value.set(pollenWeight, highlandWeight, fireflyWeight);
    this.ambientMat.uniforms.uBlizzard.value = bliz;

    // Integrate wind & snowfall displacement incrementally (mod 840 = 15 * 56m, 56 * 15m) so turning or storm build/clear never jumps!
    const wx = weatherState ? weatherState.windX || 0 : 0;
    const wz = weatherState ? weatherState.windZ || 0 : 0;
    const snowDrive = Math.max(highlandWeight, bliz);
    this._driftIntegrated.x = (this._driftIntegrated.x + (3.8 * highlandWeight + wx * 18.5 * bliz) * dt) % 840.0;
    this._driftIntegrated.y = (this._driftIntegrated.y - (0.25 + 2.4 * snowDrive + 4.8 * bliz) * dt) % 840.0;
    this._driftIntegrated.z = (this._driftIntegrated.z + (1.5 * highlandWeight + wz * 18.5 * bliz) * dt) % 840.0;
    this.ambientMat.uniforms.uDriftOffset.value.copy(this._driftIntegrated);

    return {
      phaseLabel: f < 0.5 ? k0.label : k1.label,
      nightFactor,
      lanternFactor,
      lightDir: this.activeLightDir
    };
  }

  getFormattedClock(phaseLabel) {
    const totalMins = Math.floor(this.timeOfDay * 24 * 60);
    const hh = String(Math.floor(totalMins / 60) % 24).padStart(2, '0');
    const mm = String(totalMins % 60).padStart(2, '0');
    return `${hh}:${mm} · ${phaseLabel}`;
  }
}
