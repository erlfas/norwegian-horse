import * as THREE from 'three';

export function createTerrainMaterial(sharedUniforms) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.85,
    metalness: 0.02
  });

  mat.customProgramCacheKey = () => 'nordic-terrain-normal-sss-v2';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = sharedUniforms.uSunDir;
    shader.uniforms.uSunColor = sharedUniforms.uSunColor;
    shader.uniforms.uCameraPos = sharedUniforms.uCameraPos;
    shader.uniforms.uLanternPos = sharedUniforms.uLanternPos;
    shader.uniforms.uLanternColor = sharedUniforms.uLanternColor;
    shader.uniforms.uLanternIntensity = sharedUniforms.uLanternIntensity;
    shader.uniforms.uNightFactor = sharedUniforms.uNightFactor;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 aBiome;
        attribute float aTrail;
        varying vec4 vBiome;
        varying float vTrail;
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;
        varying vec3 vViewBasisX;
        varying vec3 vViewBasisY;
        varying vec3 vViewBasisZ;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 terrainWp = modelMatrix * vec4( transformed, 1.0 );
        vWorldPos = terrainWp.xyz;
        vWorldNorm = normalize( mat3( modelMatrix ) * objectNormal );
        vViewBasisX = ( viewMatrix * vec4( 1.0, 0.0, 0.0, 0.0 ) ).xyz;
        vViewBasisY = ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz;
        vViewBasisZ = ( viewMatrix * vec4( 0.0, 0.0, 1.0, 0.0 ) ).xyz;
        vBiome = aBiome;
        vTrail = aTrail;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uCameraPos;
        uniform vec3 uLanternPos;
        uniform vec3 uLanternColor;
        uniform float uLanternIntensity;
        uniform float uNightFactor;

        varying vec4 vBiome;
        varying float vTrail;
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;
        varying vec3 vViewBasisX;
        varying vec3 vViewBasisY;
        varying vec3 vViewBasisZ;

        float gSnowMask;
        float gSnowDrift;
        float gWetMudMask;
        float gWetSlateMask;
        float gRockMask;
        float gNoisyTrail;
        vec3 gPerturbedWorldNorm;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float vNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i + vec2(0.0, 0.0)), hash21(i + vec2(1.0, 0.0)), u.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        float fbmTerr(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * vNoise(p);
            p *= 2.07;
            a *= 0.5;
          }
          return v;
        }

        // Directional wind-carved snow sastrugi & crystalline crust heightfield
        float snowReliefField(vec2 wp) {
          vec2 windUv = mat2(0.86, -0.51, 0.51, 0.86) * wp;
          float sastrugi1 = 1.0 - abs(vNoise(windUv * vec2(0.55, 1.85)) * 2.0 - 1.0);
          float sastrugi2 = 1.0 - abs(vNoise(windUv * vec2(1.35, 4.20) + 7.4) * 2.0 - 1.0);
          float pillow = vNoise(wp * 0.85 + 3.1);
          float crustGrain = vNoise(wp * 9.5) * 0.24 + vNoise(wp * 24.0) * 0.12;
          return pillow * 0.36 + sastrugi1 * 0.34 + sastrugi2 * 0.16 + crustGrain;
        }

        // Unified multi-surface procedural bump heightfield (meters) for analytic normal mapping
        float sampleTerrainMicroRelief(vec2 wp, float trailM, float snowM, float rockM) {
          float trailPebbles = vNoise(wp * 6.5) * 0.022 + vNoise(wp * 17.5) * 0.011;
          float trailRuts = sin(wp.x * 3.4 + vNoise(wp * 0.6) * 2.5) * 0.014;
          float trailH = trailPebbles + trailRuts;

          float mossTuft = fbmTerr(wp * 1.85) * 0.055 + vNoise(wp * 8.2) * 0.014;
          float rockCrag = (1.0 - abs(vNoise(wp * 1.45) * 2.0 - 1.0)) * 0.085 + vNoise(wp * 7.0) * 0.018;
          float groundH = mix(mossTuft, rockCrag, rockM);

          float baseH = mix(groundH, trailH, trailM);
          float snowH = snowReliefField(wp) * 0.075;
          return mix(baseH, snowH, snowM);
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 wp = vWorldPos.xz;
        float macroN = fbmTerr(wp * 0.085);
        float midN = fbmTerr(wp * 0.42 + 11.3);
        float fineN = vNoise(wp * 2.6);
        float microGrain = vNoise(wp * 14.0);
        float slope = 1.0 - clamp(vWorldNorm.y, 0.0, 1.0);
        gRockMask = smoothstep(0.18, 0.42, slope + (macroN - 0.5) * 0.16);

        // 1. Deep Lowland Spruce: Rich damp emerald moss carpets, pine needle litter & dark loam
        vec3 emeraldMoss = mix(vec3(0.058, 0.165, 0.052), vec3(0.155, 0.285, 0.092), macroN);
        emeraldMoss = mix(emeraldMoss, vec3(0.055, 0.038, 0.025), smoothstep(0.55, 0.84, midN) * 0.62);

        // 2. Birch & Scots Pine Ridge: Olive bilberry undergrowth, moss & pale granite
        vec3 birchGround = mix(vec3(0.135, 0.225, 0.082), vec3(0.275, 0.225, 0.098), macroN);
        birchGround = mix(birchGround, vec3(0.34, 0.145, 0.095), smoothstep(0.60, 0.86, midN) * 0.48);

        // 3. Windswept Highland Moor: Rusty autumn heather, dark peat & pale reindeer lichen
        vec3 heatherMoor = mix(vec3(0.31, 0.118, 0.068), vec3(0.45, 0.195, 0.092), macroN);
        heatherMoor = mix(heatherMoor, vec3(0.11, 0.082, 0.064), smoothstep(0.62, 0.88, midN) * 0.58);
        float reindeerLichen = smoothstep(0.60, 0.80, fbmTerr(wp * 0.65 + 4.2));
        heatherMoor = mix(heatherMoor, vec3(0.46, 0.49, 0.39), reindeerLichen * 0.45);

        // 4. Alpine Ridge & Sheltered Nordic Snowdrifts
        vec3 wetSlate = mix(vec3(0.135, 0.16, 0.19), vec3(0.24, 0.27, 0.31), midN);

        float snowField = macroN * 0.68 + midN * 0.32 - slope * 0.55;
        float forestShadeDrift = smoothstep(0.70, 0.82, snowField) * (1.0 - vTrail) * (vBiome.x * 0.65 + vBiome.y * 0.85);
        float moorDrift = smoothstep(0.62, 0.76, snowField) * (1.0 - vTrail * 0.85) * vBiome.z;
        float alpineSnow = smoothstep(0.38, 0.58, snowField + (vWorldPos.y - 26.0) * 0.007) * (1.0 - vTrail * 0.58) * vBiome.w;
        gSnowMask = clamp(forestShadeDrift + moorDrift + alpineSnow, 0.0, 1.0);

        // Textured Snow Albedo: glacial blue-grey in wind troughs -> crisp powder on crests
        gSnowDrift = snowReliefField(wp);
        vec3 snowTroughCol = vec3(0.33, 0.43, 0.57);
        vec3 snowMidCol    = vec3(0.50, 0.56, 0.64);
        vec3 snowCrestCol  = vec3(0.64, 0.68, 0.73);
        vec3 snowAlbedo = mix(snowTroughCol, snowMidCol, smoothstep(0.18, 0.54, gSnowDrift));
        snowAlbedo = mix(snowAlbedo, snowCrestCol, smoothstep(0.54, 0.88, gSnowDrift));
        snowAlbedo *= (0.91 + 0.16 * microGrain);

        float meltRim = smoothstep(0.02, 0.22, gSnowMask) * (1.0 - smoothstep(0.22, 0.52, gSnowMask));

        vec3 wildColor =
          emeraldMoss * vBiome.x +
          birchGround * vBiome.y +
          heatherMoor * vBiome.z +
          wetSlate * vBiome.w;

        vec3 graniteCol = mix(vec3(0.22, 0.24, 0.26), vec3(0.39, 0.41, 0.43), midN);
        float lichenSpeck = smoothstep(0.68, 0.79, vNoise(wp * 1.65));
        graniteCol = mix(graniteCol, vec3(0.43, 0.48, 0.30), lichenSpeck * (1.0 - vBiome.w * 0.5));
        wildColor = mix(wildColor, graniteCol, gRockMask);

        vec3 mudTrail = mix(vec3(0.082, 0.056, 0.038), vec3(0.165, 0.118, 0.080), midN * 0.75 + fineN * 0.25);
        vec3 gravelTrail = mix(vec3(0.21, 0.175, 0.14), vec3(0.32, 0.28, 0.23), fineN * 0.7 + microGrain * 0.3);
        vec3 peatTrail = mix(vec3(0.14, 0.105, 0.082), vec3(0.25, 0.20, 0.16), midN);
        vec3 slateTrail = mix(vec3(0.15, 0.175, 0.205), vec3(0.27, 0.30, 0.34), fineN);

        vec3 trailCol =
          mudTrail * vBiome.x +
          gravelTrail * vBiome.y +
          peatTrail * vBiome.z +
          slateTrail * vBiome.w;

        gNoisyTrail = clamp(vTrail + (midN - 0.5) * 0.26 * vTrail * (1.0 - vTrail) * 3.0, 0.0, 1.0);
        vec3 finalTerrCol = mix(wildColor, trailCol, gNoisyTrail);
        finalTerrCol *= (0.86 + 0.26 * fineN);

        finalTerrCol = mix(finalTerrCol, vec3(0.32, 0.36, 0.41), meltRim * 0.55);
        finalTerrCol = mix(finalTerrCol, snowAlbedo, gSnowMask);

        diffuseColor.rgb *= finalTerrCol;`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        gWetMudMask = gNoisyTrail * vBiome.x * smoothstep(0.38, 0.72, fbmTerr(vWorldPos.xz * 0.55));
        gWetSlateMask = vBiome.w * (1.0 - gSnowMask) * (1.0 - smoothstep(0.55, 0.72, fbmTerr(vWorldPos.xz * 0.09)));
        roughnessFactor = 0.92;
        roughnessFactor = mix(roughnessFactor, 0.74, gNoisyTrail);
        roughnessFactor = mix(roughnessFactor, 0.22, gWetMudMask);
        roughnessFactor = mix(roughnessFactor, 0.35, gWetSlateMask * 0.75);
        float snowRough = mix(0.66, 0.38, smoothstep(0.35, 0.85, gSnowDrift));
        roughnessFactor = mix(roughnessFactor, snowRough, gSnowMask);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        float camDist = length(uCameraPos - vWorldPos);
        float bumpAtten = 1.0 - smoothstep(16.0, 92.0, camDist);
        vec3 baseWN = normalize(vWorldNorm);
        if (bumpAtten > 0.01) {
          float eps = mix(0.032, 0.14, smoothstep(4.0, 60.0, camDist));
          float hC = sampleTerrainMicroRelief(vWorldPos.xz, gNoisyTrail, gSnowMask, gRockMask);
          float hX = sampleTerrainMicroRelief(vWorldPos.xz + vec2(eps, 0.0), gNoisyTrail, gSnowMask, gRockMask);
          float hZ = sampleTerrainMicroRelief(vWorldPos.xz + vec2(0.0, eps), gNoisyTrail, gSnowMask, gRockMask);

          float bumpStrength = mix(1.25, 1.95, gSnowMask) * bumpAtten;
          float dHx = ((hX - hC) / eps) * bumpStrength;
          float dHz = ((hZ - hC) / eps) * bumpStrength;

          gPerturbedWorldNorm = normalize(vec3(baseWN.x - dHx, baseWN.y, baseWN.z - dHz));
          vec3 viewPerturbed = normalize(
            gPerturbedWorldNorm.x * vViewBasisX +
            gPerturbedWorldNorm.y * vViewBasisY +
            gPerturbedWorldNorm.z * vViewBasisZ
          );
          normal = viewPerturbed;
        } else {
          gPerturbedWorldNorm = baseWN;
        }`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (gSnowMask > 0.01) {
          vec3 dCam = uCameraPos - vWorldPos;
          vec3 Vw = dCam * inversesqrt(max(dot(dCam, dCam), 1e-8));
          vec3 Lw = uSunDir * inversesqrt(max(dot(uSunDir, uSunDir), 1e-8));
          vec3 Nw = gPerturbedWorldNorm;

          float rawNdotL = dot(Nw, Lw);
          float wrapBand = smoothstep(-0.45, 0.25, rawNdotL) * (1.0 - smoothstep(0.10, 0.78, rawNdotL));
          vec3 glacierCyan = vec3(0.14, 0.44, 0.68);
          float dayEnergy = mix(1.0, 0.35, uNightFactor);
          vec3 terminatorSss = glacierCyan * uSunColor * wrapBand * 0.38 * dayEnergy;

          vec3 rawBack = -Lw + Nw * 0.42;
          vec3 backDir = rawBack * inversesqrt(max(dot(rawBack, rawBack), 1e-8));
          float backScatter = pow(max(clamp(dot(Vw, backDir), 0.0, 1.0), 0.0001), 3.2) * smoothstep(0.35, 0.85, gSnowDrift);
          vec3 crestSss = mix(vec3(0.26, 0.58, 0.78), uSunColor, 0.55) * backScatter * 0.30 * dayEnergy;

          vec3 toLant = uLanternPos - vWorldPos;
          float lDist = length(toLant);
          float lSssAtten = clamp(1.0 / (1.0 + 0.085 * lDist * lDist), 0.0, 1.0) * uLanternIntensity;
          vec3 lanternSnowSss = uLanternColor * vec3(1.0, 0.62, 0.32) * lSssAtten * 0.26;

          float sparkleDistFade = 1.0 - smoothstep(6.0, 32.0, length(dCam));
          vec3 sparkleGlow = vec3(0.0);
          if (sparkleDistFade > 0.01) {
            vec2 cell = floor(vWorldPos.xz * 58.0);
            float hA = hash21(cell);
            float hB = hash21(cell + 19.7);
            if (hA > 0.82) {
              vec3 rawFacet = Nw + vec3(hA - 0.88, 0.35, hB - 0.5) * 1.4;
              vec3 facetN = rawFacet * inversesqrt(max(dot(rawFacet, rawFacet), 1e-8));
              vec3 sumLV = Lw + Vw;
              vec3 halfSun = sumLV * inversesqrt(max(dot(sumLV, sumLV), 1e-8));
              float glint = pow(max(dot(facetN, halfSun), 0.0001), 96.0) * max(0.0, rawNdotL + 0.15);
              sparkleGlow = mix(vec3(0.85, 0.94, 1.0), uSunColor, 0.4) * glint * 1.65 * sparkleDistFade;
            }
          }

          totalEmissiveRadiance += (terminatorSss + crestSss + lanternSnowSss + sparkleGlow) * gSnowMask;
        }`
      );
  };

  return mat;
}

export function createReflectiveWaterMaterial(sharedUniforms) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: sharedUniforms.uTime,
      uCameraPos: sharedUniforms.uCameraPos,
      uSunDir: sharedUniforms.uSunDir,
      uSunColor: sharedUniforms.uSunColor,
      uSkyTop: sharedUniforms.uSkyTop,
      uSkyHorizon: sharedUniforms.uSkyHorizon,
      uFogColor: sharedUniforms.uFogColor,
      uFogDensity: sharedUniforms.uFogDensity,
      uLanternPos: sharedUniforms.uLanternPos,
      uLanternColor: sharedUniforms.uLanternColor,
      uLanternIntensity: sharedUniforms.uLanternIntensity,
      uNightFactor: sharedUniforms.uNightFactor,
      uAuroraStrength: sharedUniforms.uAuroraStrength
    },
    vertexShader: `
      attribute float aWaterKind;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying float vKind;

      void main() {
        vUv = uv;
        vKind = aWaterKind;
        #ifdef USE_INSTANCING
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        #else
          vec4 wp = modelMatrix * vec4(position, 1.0);
        #endif
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uCameraPos;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyTop;
      uniform vec3 uSkyHorizon;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec3 uLanternPos;
      uniform vec3 uLanternColor;
      uniform float uLanternIntensity;
      uniform float uNightFactor;
      uniform float uAuroraStrength;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying float vKind;

      float h21(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }

      float n2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x),
          mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        vec2 centered = vUv * 2.0 - 1.0;
        float edgeWarp = (n2(vWorldPos.xz * 1.35) - 0.5) * 0.34;

        bool isStream = (vKind > 0.5 && vKind < 1.5);
        bool isBog = (vKind > 1.5 && vKind < 2.5);
        bool isIce = (vKind > 2.5);

        float alpha = 1.0;
        float rad = length(centered) + edgeWarp;
        if (isStream) {
          float bankDist = abs(centered.y) + edgeWarp * 0.35;
          alpha = 1.0 - smoothstep(0.62, 0.98, bankDist);
          alpha *= 1.0 - smoothstep(0.86, 1.0, abs(centered.x));
        } else {
          alpha = 1.0 - smoothstep(0.64, 0.98, rad);
        }
        if (alpha < 0.02) discard;

        vec2 flow = isIce
          ? vec2(0.0)
          : isStream
            ? vec2(uTime * 2.4, uTime * 0.35)
            : vec2(uTime * 0.28, -uTime * 0.22);
        float scale = isStream ? 5.2 : (isIce ? 2.4 : 3.4);

        float hA = n2(vWorldPos.xz * scale + flow);
        float hB = n2(vWorldPos.xz * (scale * 2.1) - flow * 0.7);
        float rippleStrength = isIce ? 0.011 : (isStream ? 0.085 : 0.028);
        vec3 N = normalize(vec3((hA - 0.5) * rippleStrength, 1.0, (hB - 0.5) * rippleStrength));

        vec3 dCamW = uCameraPos - vWorldPos;
        vec3 V = dCamW * inversesqrt(max(dot(dCamW, dCamW), 1e-8));
        vec3 R = reflect(-V, N);

        float NdotV = clamp(dot(N, V), 0.0, 0.9999);
        float f0 = isIce ? 0.26 : 0.08;
        float fresnel = mix(f0, 0.97, pow(max(1.0 - NdotV, 0.0001), 4.2));

        float skyT = clamp(R.y * 1.4 + 0.12, 0.0, 1.0);
        vec3 reflCol = mix(uSkyHorizon, uSkyTop, skyT);

        float auroraBand = sin(vWorldPos.x * 0.09 + uTime * 0.7) * 0.5 + 0.5;
        reflCol += vec3(0.10, 0.55, 0.34) * uAuroraStrength * auroraBand * 0.48;

        float silhouette = smoothstep(0.32, 0.72, n2(vWorldPos.xz * 0.18 + R.xz * 1.5));
        reflCol *= mix(0.62, 1.05, silhouette);

        vec3 sunD = uSunDir * inversesqrt(max(dot(uSunDir, uSunDir), 1e-8));
        float sunDot = max(dot(R, sunD), 0.0);
        float sunSpec = sunDot > 0.001 ? pow(sunDot, 128.0) : 0.0;
        vec3 specGlow = uSunColor * sunSpec * 3.2;

        vec3 toLantern = uLanternPos - vWorldPos;
        float lDist = length(toLantern);
        vec3 L = toLantern / max(lDist, 0.001);
        float lAtten = clamp(1.0 / (1.0 + 0.075 * lDist * lDist), 0.0, 1.0) * uLanternIntensity;
        float lDot = max(dot(R, L), 0.0);
        float lSpec = lDot > 0.001 ? pow(lDot, 42.0) : 0.0;
        float lDiff = max(dot(N, L), 0.0) * 0.25;
        vec3 lanternGlow = uLanternColor * (lSpec * 1.65 + lDiff) * lAtten;

        vec3 bedCol;
        if (isIce) {
          // Frozen Alpine Black Ice Tarn: deep glacial teal with sharp white fracture veins & frost rim
          float crackA = 1.0 - abs(n2(vWorldPos.xz * 2.15) * 2.0 - 1.0);
          float crackB = 1.0 - abs(n2(vWorldPos.xz * 4.7 + vec2(7.3, -3.1)) * 2.0 - 1.0);
          float veins = smoothstep(0.87, 0.985, crackA) * 0.75 + smoothstep(0.90, 0.99, crackB) * 0.45;
          float frostRim = smoothstep(0.42, 0.78, rad) * 0.55;
          bedCol = vec3(0.055, 0.145, 0.225) + vec3(0.48, 0.62, 0.72) * clamp(veins + frostRim, 0.0, 0.95);
        } else if (isBog) {
          bedCol = vec3(0.03, 0.04, 0.038);
        } else if (isStream) {
          bedCol = vec3(0.06, 0.085, 0.09) + vec3(0.32) * smoothstep(0.76, 0.95, hA * hB * 1.8);
        } else {
          bedCol = vec3(0.045, 0.035, 0.025);
        }

        vec3 waterCol = mix(bedCol * (1.0 - uNightFactor * (isIce ? 0.52 : 0.75)), reflCol, fresnel) + specGlow + lanternGlow;

        float distCam = length(dCamW);
        float fogF = 1.0 - exp(-uFogDensity * uFogDensity * distCam * distCam);
        waterCol = mix(waterCol, uFogColor, clamp(fogF, 0.0, 1.0));

        gl_FragColor = vec4(waterCol, alpha * 0.92);
      }
    `
  });
}

export function createHdrSanitizeMaterial() {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { tDiffuse: { value: null } },
    vertexShader: `
      out vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      in vec2 vUv;
      out vec4 pc_fragColor;
      void main() {
        vec4 c = texture(tDiffuse, vUv);
        pc_fragColor = vec4(
          (isnan(c.r) || isinf(c.r)) ? 0.0 : clamp(c.r, 0.0, 18.0),
          (isnan(c.g) || isinf(c.g)) ? 0.0 : clamp(c.g, 0.0, 18.0),
          (isnan(c.b) || isinf(c.b)) ? 0.0 : clamp(c.b, 0.0, 18.0),
          (isnan(c.a) || isinf(c.a)) ? 1.0 : clamp(c.a, 0.0, 1.0)
        );
      }
    `
  });
}

export const NordicVignetteGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uVignette: { value: 0.36 },
    uSprintRush: { value: 0.0 },
    uStumbleFlash: { value: 0.0 },
    uChaseDanger: { value: 0.0 },
    uFlowGlow: { value: 0.0 },
    uBlizzardFrost: { value: 0.0 },
    uTime: { value: 0.0 }
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    uniform float uSprintRush;
    uniform float uStumbleFlash;
    uniform float uChaseDanger;
    uniform float uFlowGlow;
    uniform float uBlizzardFrost;
    uniform float uTime;
    varying vec2 vUv;

    void main() {
      vec2 centered = vUv - 0.5;
      float ca = (uSprintRush * 0.0045 + uChaseDanger * 0.003) * dot(centered, centered) * 4.0;
      float r = texture2D(tDiffuse, vUv + centered * ca).r;
      float g = texture2D(tDiffuse, vUv).g;
      float b = texture2D(tDiffuse, vUv - centered * ca).b;
      vec3 col = vec3(r, g, b);

      col = mix(col, smoothstep(0.0, 1.0, col), 0.14);
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col += vec3(-0.012, -0.004, 0.016) * (1.0 - luma) * 0.55;

      vec2 vigUv = centered * vec2(1.12, 1.24);
      float dist = length(vigUv);
      float pulse = 0.75 + 0.25 * sin(uTime * 7.5);
      float vigAmt = uVignette + uSprintRush * 0.16 + uStumbleFlash * 0.28 + uChaseDanger * 0.22 * pulse;
      float vig = 1.0 - smoothstep(0.32, 0.92, dist) * vigAmt;
      col *= vig;

      col += vec3(0.22, 0.04, 0.02) * uStumbleFlash * smoothstep(0.25, 0.85, dist);
      // Subtle predator heartbeat amber-crimson edge glow when wolves close in!
      col += vec3(0.18, 0.045, 0.015) * uChaseDanger * pulse * smoothstep(0.32, 0.92, dist);
      // Golden-amber edge radiance during Perfect Leap surges & high x4-x5 Flow chains!
      col += vec3(0.15, 0.105, 0.03) * uFlowGlow * smoothstep(0.36, 0.94, dist);
      // Glacial frost-rime creeping along outer viewport corners during Highland Blizzards!
      col = mix(col, vec3(0.74, 0.85, 0.96), uBlizzardFrost * smoothstep(0.46, 0.98, dist) * 0.34);

      float grain = fract(sin(dot(vUv * (uTime * 0.07 + 1.0), vec2(12.9898, 78.233))) * 43758.5453);
      col += (grain - 0.5) * 0.011;

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `
};
