# Architecture, Core Gameplay & Graphic Techniques Reference

This document specifies the architecture, procedural graphics pipeline, shader invariants, gameplay subsystems, and automated regression tests protecting **Vidda — High-Speed Norwegian Wilderness Ride**.

---

## 1. System Architecture & Frame Pipeline

```mermaid
flowchart TD
  Input["Desktop Keyboard & Smartphone Reins-and-Spur Touch Engine"] --> Main["Main 60 FPS Simulation Loop (src/main.js)"]
  Main --> TerrainMath["Simplex2D Biomes & Dual-Branch Fork Topology (src/math/terrain.js)"]
  Main --> World["Sliding-Window Terrain Chunks & 13 InstancedMesh Pools (src/world/WorldManager.js)"]
  Main --> Horse["Articulated Horse & Rider 4-Beat Gallop Rig (src/entities/HorseAndRiderRig.js)"]
  Main --> Wolves["Pursuing Wolf Pack AI & Rotary Gallop (src/entities/WolfPackSystem.js)"]
  Main --> Atmo["Nordic Day/Night Sky, Stars, Moon, Aurora & FogExp2 (src/atmosphere/NordicAtmosphere.js)"]
  Horse -->|"4-Beat Hoof Contacts"| Tracks["Surface-Adaptive Hoof Decals (src/world/HoofTrackSystem.js)"]
  Horse -->|"4-Beat Hoof Contacts"| Particles["Mud / Gravel / Snow / Water Bursts (src/world/HoofParticleSystem.js)"]
  Horse -->|"4-Beat Hoof Contacts"| Audio["Static MP3 + Procedural Web Audio Mixer (src/audio/NordicAudioEngine.js)"]
  Wolves --> Audio
  World --> Render["RenderPass -> HalfFloatType HDR Target"]
  Atmo --> Render
  Render --> Firewall["GLSL3 Hardware NaN/Inf Sanitizer Pass"]
  Firewall --> Bloom["UnrealBloomPass (Threshold 0.85)"]
  Bloom --> Output["OutputPass (ACESFilmicToneMapping + sRGB)"]
  Output --> Grade["NordicVignetteGradeShader (Sprint, Stumble & Wolf Heartbeat)"]
```

### Module Directory

| File | Responsibility |
| --- | --- |
| `src/config.js` | World chunking dimensions, 2,400 m biome definitions, pace speeds, and static MP3 manifest |
| `src/math/terrain.js` | Seeded `Simplex2D` (`fbm`, `ridged`), biome weights, winding trail spine, dual-branch fork & gorge math |
| `src/geometry/loft.js` | Twist-free parallel-transport Catmull-Rom organic loft mesh builder with welded seam normals |
| `src/materials/textures.js` | Procedural HTML5 `CanvasTexture` PBR maps (albedo, bump, roughness) for equine coat, tack, barks, and granite |
| `src/materials/shaders.js` | Multi-biome normal-mapped + snow SSS terrain shader, Fresnel reflective water shader, HDR `NaN` firewall, and cinematic vignette |
| `src/world/props.js` | Procedural Norway spruce, Scots pine, silver birch, ferns/heather, boulders, crags, logs, fork signposts, and timber bridge ramps |
| `src/world/WorldManager.js` | 9-chunk sliding-window terrain recycler, 13 `InstancedMesh` slice pools, puddles/streams/bogs, distant mountain ring, and god-rays |
| `src/world/HoofTrackSystem.js` | 340-slot `InstancedMesh` horseshoe decal ring buffer aligned to terrain normals with GPU age fade |
| `src/world/HoofParticleSystem.js` | 440-slot ballistic clod/droplet `InstancedMesh` particle emitter |
| `src/entities/HorseAndRiderRig.js` | Hierarchical articulated horse & rider, 4-beat gallop kinematics, dynamic catenary reins, and dusk-ignited brass lantern |
| `src/entities/WolfPackSystem.js` | 3-wolf hunting pack (`Alpha` + `Left/Right Flankers`), HDR amber eyes, rotary predator gallop, and pursuit state machine |
| `src/atmosphere/NordicAtmosphere.js` | Continuous 155 s celestial loop, procedural sky dome, stars, moon, Aurora Borealis curtains, ambient particles, and PCF soft shadows |
| `src/audio/NordicAudioEngine.js` | Static `/audio/*.mp3` prefetch/decoder, transient onset detector, adaptive music filter, and procedural Web Audio fallbacks |
| `src/main.js` | Physics integration, obstacle/gorge/spring evaluation, "Reins & Spur" smartphone touch engine, spring chase camera, and HUD |

---

## 2. Core Graphic & Shader Techniques

### 2.1 Parallel-Transport Organic Lofting & Seam Welding (`src/geometry/loft.js`)
- **Zero Boxy Primitives on Living Entities**: All anatomical segments of the horse, rider, and pursuing wolves are generated from control cross-sections `{ pos, rx, ry, offY }` interpolated along centripetal `CatmullRomCurve3` splines.
- **Gimbal-Free Parallel-Transport Framing**: Rather than crossing the spline tangent with a fixed world `+Y` vector (which produces `0/0 = NaN` on vertical leg bones pointing along `-Y`), an orthonormal right-handed triad `(R, U, T)` (`U = T × R`) is transported incrementally along consecutive tangent samples.
- **Outward Winding & Seam-Normal Welding**: Triangles are wound counter-clockwise `(a, b, d), (b, c, d)` so `dP/dφ × dP/dt` points strictly outward, and vertex normals along `j = 0` and `j = radialSegs` are averaged and re-normalized so glossy materials (such as the sweaty chestnut flank coat) never display a UV seam crease.

### 2.2 Procedural Nordic PBR Canvas Textures (`src/materials/textures.js`)
- Generates 11 `THREE.CanvasTexture` assets at startup with zero external image dependencies:
  - **Equine Coat**: Deep bay/chestnut gradient with 3,200 directional hair streaks (`SRGBColorSpace`), paired with a linear hair-grain `bumpMap` and a `roughnessMap` encoding lower roughness (`~0.20`) across sweaty shoulders and flanks.
  - **Landscape Palette**: Matte oiled leather, dark scaly Norway spruce bark with grey-green lichen flecks, coppery-red upper Scots pine bark, peeling chalk-white silver birch bark with horizontal lenticels, and *Rhizocarpon* lichen-speckled granite.
- **Color-Space Invariant**: Diffuse/albedo maps are tagged `THREE.SRGBColorSpace`; scalar height/roughness maps remain linear (`NoColorSpace`) to prevent gamma distortion of physical roughness and bump derivatives.

### 2.3 Multi-Biome Terrain Shader: Analytic Normal Mapping & Snow Subsurface Scattering (`src/materials/shaders.js`)
`createTerrainMaterial` extends `THREE.MeshStandardMaterial` via `onBeforeCompile` so the terrain retains full Three.js PBR directional PCF soft shadows, `HemisphereLight`, `PointLight` (saddle lantern), and `FogExp2` while adding four custom stages:

1. **Biome & Dual-Trail Blending (`#include <color_fragment>`)**:
   - Interpolates damp emerald moss & needle loam (`Biome 0`), bilberry & olive moss (`Biome 1`), rusty autumn heather, peat & reindeer lichen (`Biome 2`), and wet mountain slate (`Biome 3`) via vertex attribute `aBiome`, exposing lichen-speckled granite on steep slopes (`1.0 - vWorldNorm.y`) and mud/gravel/slate ruts along `aTrail`.
2. **Analytic Multi-Scale Normal Mapping (`#include <normal_fragment_maps>`)**:
   - Evaluates finite-difference world derivatives `(dHx, dHz)` of `sampleTerrainMicroRelief`—combining directional wind-carved snow *sastrugi* (`mat2(0.86, -0.51, 0.51, 0.86)`), pillowy snow mounds, granular crust bumps, longitudinal trail ruts, and fractured rock cleavage.
   - Transforms the perturbed world normal into view space using vertex-passed basis vectors `(vViewBasisX, vViewBasisY, vViewBasisZ)` and attenuates smoothly over `16–92 m` to prevent distant aliasing.
3. **Bloom-Safe Snow Albedo & Glacial Cavity Absorption**:
   - Calibrates linear snow albedo from **glacial ice-blue (`vec3(0.33, 0.43, 0.57)`)** in concave wind troughs (simulating red-wavelength absorption inside snow cavities) up to **`vec3(0.64, 0.68, 0.73)`** on wind-lip crests—staying safely below the `0.85` `UnrealBloomPass` threshold so normal-mapped snow grain never blows out under midday sun.
4. **Physical Snow Subsurface Scattering & Ice Sparkles (`#include <emissivemap_fragment>`)**:
   - **Terminator Wrap-Diffuse SSS**: Injects glacier-cyan (`vec3(0.14, 0.44, 0.68) * uSunColor`) subsurface light across grazing `N·L` shadow terminators.
   - **Back-Lit Crest Translucency**: Forward-scatters celestial light through thin *sastrugi* wind-lips when looking toward low sun or moonlight.
   - **Warm Saddle Lantern Snow Diffusion**: Diffuses warm golden-amber light (`uLanternColor`) softly inside nearby snowdrifts at dusk and night.
   - **Crystalline Micro-Sparkles**: Evaluates discrete `~1.7 cm` Voronoi/grid crystal facet glints (`pow(..., 96.0)`) within `32 m` of the camera.

### 2.4 Fresnel Reflective Water Planes (`createReflectiveWaterMaterial`)
- Renders irregular organic-edged forest rain puddles (`aWaterKind = 0`), flowing rocky streams (`aWaterKind = 1`), and peaty highland bog pools (`aWaterKind = 2`) in a single instanced draw call.
- Perturbs surface normals with dual scrolling noise waves, applies Schlick Fresnel (`F0 = 0.08 -> 0.96`), reflects the live sky gradient, adds HDR sun/moon specular streaks (`> 1.0` for selective bloom), reflects night Aurora Borealis emerald bands, and computes real-time point-light specular/diffuse reflections from the rider's swinging brass saddle lantern (`uLanternPos`).

### 2.5 Sliding-Window Terrain Chunks (`+Y` Winding Invariant) & `InstancedMesh` Pools (`src/world/WorldManager.js`)
- **9-Chunk Sliding Window**: Maintains `9 × 40 m = 360 m` of terrain (`74 × 28` segments per chunk). Crossing a `40 m` boundary recycles only the single rear-most chunk to the front (`< 1.5 ms`, zero GC churn).
- **Critical Winding Invariant**: Because chunk rows advance forward toward `-Z` (`vz = zStart - (rz / segZ) * chunkLen`) while columns advance toward `+X`, quad triangles **must** be wound `(a, b, d)` and `(b, c, d)` so `(B - A) × (D - A) = (+dx, 0, 0) × (0, 0, -dz) = (0, +dx·dz, 0)` points strictly upward (`+Y`). Reversing this winding causes backface culling to hide the terrain and expose the lower sky dome.
- **13 Global `InstancedMesh` Slice Pools**: All trees, crowns, undergrowth, boulders, crags, fallen logs, fork signposts, timber ramps, glowing beacons, puddles/streams, and volumetric god-ray cones share pre-allocated global `InstancedMesh` buffers sliced by `slot * cap`, rendering thousands of props in ~15 draw calls.

### 2.6 HDR Post-Processing & D3D11/HLSL `NaN` Bloom Firewall
- **Pipeline**: `RenderPass` (`HalfFloatType` HDR target) → `HdrSanitizePass` (WebGL2 `THREE.GLSL3`) → `UnrealBloomPass` (`strength: 0.34, radius: 0.62, threshold: 0.85`) → `OutputPass` (`ACESFilmicToneMapping`) → `NordicVignetteGradeShader`.
- **D3D11 / ANGLE `NaN` Invariant**: On Windows Direct3D 11 (ANGLE), GLSL `pow(x, y)` compiles to `exp2(y * log2(x))`, which evaluates to `NaN` whenever `x <= 0.0` (e.g., perspective-interpolated `1.0 - vUv.y` slightly overshooting `0` at the top edge of additive Aurora ribbons). A single `NaN` pixel in the HDR buffer expands across `UnrealBloomPass`'s 5-level Gaussian mip chain into a large screen-aligned black box.
  - **Defense Layer 1**: Every non-integer `pow()` base across all custom shaders is clamped strictly positive (`max(base, 0.0001)`), and potentially zero-length vector normalizations use `v * inversesqrt(max(dot(v, v), 1e-8))`.
  - **Defense Layer 2**: `createHdrSanitizeMaterial()` executes hardware `isnan()` / `isinf()` checks and clamps finite HDR channels to `[0.0, 18.0]` immediately before `UnrealBloomPass`.

---

## 3. Core Gameplay, Kinematics & Cross-Platform Controls

1. **4-Beat Transverse Gallop & Sample-Accurate Foley (`src/entities/HorseAndRiderRig.js`)**:
   - Smoothly blends from 2-beat diagonal Trot (`< 7.5 m/s`) into 3-beat Canter and 4-beat Transverse Gallop (`HL @ 0.04` → `HR @ 0.19` → `FL @ 0.41` → `FR lead @ 0.55` → gathered suspension).
   - Each hoof's exact ground-strike phase crossing emits a world-space contact event that simultaneously stamps a normal-aligned decal (`HoofTrackSystem`), spawns surface-classified ballistic particles (`HoofParticleSystem`), and triggers onset-trimmed audio (`NordicAudioEngine`).
2. **Pursuing Wolf Pack — "Outrun the Night" (`src/entities/WolfPackSystem.js`)**:
   - 3 articulated wolves (`Alpha` + `Left/Right Flankers`) emerge at `210 m` (or earlier after nightfall) with an echoing howl (`warning` → `pursuit` → `escaped`).
   - When `packGap` narrows, flankers surge into `0.7–4.5 m` behind and `±1.6–2.8 m` beside the horse so they remain visible inside the chase camera frustum, lit by the saddle lantern.
   - **Clean Leaps** over trail obstacles push wolves back (`+3.8 m` gap, `+15%` stamina); leaping the **Daredevil Gorge** shakes them back by `+9.0 m` (`+35%` escape progress); outrunning the pack awards a **100% Stamina refill**.
3. **Periodic Dual-Branch Trail Forks (`src/math/terrain.js`, `src/world/WorldManager.js`)**:
   - Every `360 m` (starting at `165 m`, alternating sides), the path splits for `148 m` around a central crag spire into the **Safe Valley Route** (`+34% Stamina` spring sanctuary) and the **Daredevil Ridge** (`+4.55 m` cliffside ledge with an angled broken timber bridge jump awarding `+120 m` shortcut distance and `+45% Stamina`).
4. **"Reins & Spur" Smartphone Touch Controls (`src/main.js`, `src/styles.css`)**:
   - Tailored for 19.5:9 smartphones (e.g., Samsung Galaxy S25) in both one-handed Portrait and two-handed Landscape: dynamic chasing-anchor drag steering anywhere on screen, mid-steer upward flick-to-jump (`fDy < -27 px` in `125 ms`), downward flick-to-slow, one-handed double-tap-hold sprint, 1-tap `Trot | Canter | Gallop` selector, dedicated `Jump` and `Sprint` buttons inset from Android back-swipe edges, portrait FOV framing compensation, and `navigator.vibrate` haptics.

---

## 4. Automated Regression Test Suite (`npm test`)

Run via Node's built-in test runner (`node --test tests/*.test.js`), also enforced before production builds in `netlify.toml`:

| Test Suite | Protected Functionality & Graphic Invariants |
| --- | --- |
| `tests/terrain-and-forks.test.js` | Deterministic `Simplex2D`, partition-of-unity biome weights, opening Spruce Forest guard, alternating dual-branch trail forks, Daredevil Gorge elevation profile, corridor prop clearance, and `+Y` surface normals |
| `tests/geometry-and-textures.test.js` | Gimbal-free Catmull-Rom lofting across vertical/horizontal/arched splines, outward radial normals, welded UV-seam normals, and all 11 procedural PBR `CanvasTexture` color-space (`sRGB` vs. linear) & anisotropy invariants |
| `tests/graphics-and-shaders.test.js` | Non-null `BufferGeometry` verification for all merged world props, counter-clockwise `+Y` triangle winding on every terrain chunk, `MeshStandardMaterial` `onBeforeCompile` injection of *sastrugi* normal mapping + snow SSS + ice sparkles, `GLSL3` `isnan`/`isinf` firewall, shader `pow()` `NaN` guards, and Dawn/Midday/Night atmosphere + automatic lantern ignition |
| `tests/entities-and-gameplay.test.js` | Zero-`BoxGeometry` invariant on horse & rider, sequential 4-beat gallop hoof contacts (`HL, HR, FL, FR` lead), airborne leg tucking, hoof decal/particle pool recycling, and full Wolf Pack chase state machine (warning → pursuit → stumble → clean-jump & gorge breakaway → escaped) |
| `tests/audio-and-assets.test.js` | Physical presence & valid MP3 frame/ID3 headers for all 14 static audio files in `public/audio/`, sample-accurate transient onset detection stripping leading MP3 silence, and client source security scan preventing leaked API keys |
