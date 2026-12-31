# Vidda — High-Speed Norwegian Wilderness Ride

A playable 3D third-person horseback riding game set across an evolving Norwegian wilderness, built with **Three.js** and **Vite**. Every mesh, PBR surface texture, normal-mapped/subsurface-scattered terrain layer, and atmospheric shader is procedurally generated—paired with static pre-generated Nordic folk music and surface-aware equine foley mixed in real time via the Web Audio API.

---

## Features

- **Articulated Procedural Horse & Rider**: Smooth Catmull-Rom lofted and lathe meshes (zero boxy primitives) animated with a 4-beat transverse gallop, 3-beat canter, and 2-beat trot, spine undulation, head/neck bobbing, wind-driven mane and multi-strand tail, dynamic catenary reins, and a swinging brass saddle lantern that automatically ignites at dusk.
- **Evolving Norwegian Biomes**: Infinite recycling terrain chunks and `InstancedMesh` pools smoothly transitioning across a 2,400 m elevation loop:
  1. **Deep Lowland Spruce Forest (0–600 m)** — Towering Norway spruce, damp emerald moss carpets, ferns, muddy rain puddles, and jumpable mossy fallen logs.
  2. **Birch & Scots Pine Ridge (600–1,200 m)** — Rolling uphill climb with peeling white silver birch, coppery Scots pine, bilberry undergrowth, lichen-speckled granite, and shallow rocky streams to leap across.
  3. **Windswept Highland Moor (1,200–1,800 m)** — Stunted wind-gnarled trees, rust-colored autumn heather, reindeer lichen, misty peat bog pools, and glacial erratic boulders.
  4. **Alpine Ridge & Valley Descent (1,800–2,400 m)** — Narrow wet mountain slate trail flanked by jagged granite crags, normal-mapped *sastrugi* snowdrifts with glacial subsurface scattering and ice micro-sparkles, and distant fjord mountain silhouettes descending back into the valley.
- **Pursuing Wolf Pack ("Outrun the Night" Chase Phases)**: Articulated procedural Norwegian timber wolves with glowing HDR amber eyes, rotary bounding gallop animation, and echoing howls/snarls emerge from the treeline to hunt you (prowling even faster after nightfall). Outpace them at Full Gallop/Sprint and nail **Clean Leaps** over logs, streams, and rocks (`+Gap` & `+15% Stamina`) to break away for a full **100% Stamina Surge**—while stumbling or slowing lets flanker wolves lunge alongside your stirrups and nip at your horse's heels.
- **Branching Trail Forks (Safe Valley vs. Daredevil Ridge)**: Every 360 m (starting at 165 m), a stacked *Varde* stone cairn and dual timber signpost with glowing emerald/amber waystone beacons splits the trail around a central crag island into two distinct paths:
  - **Safe Valley Route**: Wide sheltered path with a shimmering Mountain Spring sanctuary that restores **`+34% Stamina`**.
  - **Daredevil Ridge**: Narrow elevated cliffside ledge (`+4.5 m`) culminating in an angled **Broken Timber Bridge** leap across a mountain gorge—clearing the chasm awards **`+120 m` shortcut distance**, **`+45% Stamina`**, a landing speed boost, and shakes pursuing wolves back by **`+9 m`**.
- **Skill Rewards: Perfect Jumps, Near-Misses & Flow Combos**:
  - **Perfect & Clean Leaps**: Timing a jump right before fallen logs, rocky streams, boulders, or the Daredevil Gorge ramp (`1.1–5.0 m`) triggers a **Perfect Leap** touchdown surge (`+24%` Stamina, landing speed burst, golden hoof sparks, D-Dorian chord chime, and extra wolf-pack separation).
  - **Stereo Near-Misses**: Skimming past tree trunks or glacial boulders at high speed triggers a directional stereo-panned Doppler wind-whoosh + harmonic pluck, `+8%` Stamina, and a micro speed boost.
  - **Flow Multiplier (`×2` → `×5`)**: Chaining jumps and near-misses builds Nordic Flow—boosting top cruise speed up to **`+10%`**, accelerating stamina regeneration up to **`+32%`**, expanding chase-camera FOV, and bathing screen edges in warm golden radiance until timer decay steps down or a stumble shatters the combo.
- **Fjellstue Checkpoint Race & Escalating Stakes ("Courier of the Vidda")**:
  - Race against a ticking Courier Clock between carved timber **Fjellstue** mountain lodge portals and twin blazing bonfires every `1,080 m`. Passing a gate sounds a resonant Nordic *lur* horn, restores **`+35% Stamina`** and **`+1 Saddle Stability`**, extends your clock, and advances the **Wilderness Tier** (tighter time bonuses, double-obstacle rhythm gauntlets, faster wolf packs).
  - Manage **3-pip Saddle Stability** against wolf heel-nips and high-speed stumbles—while slamming directly into massive **granite boulders or alpine crags** crushes the horse at the rock face, **throws the rider flying from the saddle** with a shout, and ends the run immediately. Track Personal Bests on the **Courier Summary** card and jump right back in with 1-tap **Ride Again**.
- **Dynamic Highland Blizzards, Crosswinds & Tactical Surface Physics**:
  - **Rolling Blizzards & Crosswinds**: Mountain whiteouts drive 900 horizontal snow streaks across the trail, cut visibility so your auto-ignited brass saddle lantern and glowing waystones guide the way, and unleash stereo-panned lateral crosswind gusts that physically push your horse unless you counter-steer.
  - **Black Ice, Peat Bogs & Deep Snowdrifts**: Crystalline **Alpine Black Ice** tarns trigger authentic momentum cornering drift + ice-clink foley, while **Highland Peat Bogs** and **Deep Off-Trail Snowdrifts** drag down hoof speed and sap stamina unless you hold the packed rut or leap cleanly over them.
- **Dynamic Day-and-Night Cycle & Nordic Sky**: Continuous ~2.5-minute celestial loop interpolating Dawn, Midday, Golden Hour, Blue Hour, and Night—complete with slanted additive volumetric god-rays, twinkling boreal starfield, procedural moon, shimmering **Aurora Borealis** curtains, and reflective water planes catching sky, aurora, sun/moon glints, and saddle lantern light.
- **Surface-Aware Audio & Adaptive Nordic Soundtrack**: Static pre-generated MP3 sound effects and Hardanger fiddle / cello drone / frame drum music (`public/audio/`) mixed through the Web Audio API—syncing mud, gravel, snow, and water hoofbeats directly to each hoof strike, crossfading biome/night ambiences, dynamically filtering music intensity with speed and sprint bursts, and falling back to procedural Web Audio synthesis if offline.
- **Cinematic Post-Processing**: HDR `EffectComposer` pipeline with `UnrealBloomPass`, `ACESFilmicToneMapping`, directional sprint/stumble vignette, and subtle film grain.

---

## Controls

### Desktop (Keyboard)

| Key | Action |
| --- | --- |
| `A` / `D` or `Left` / `Right` | Steer (horse leans into turns) |
| `W` / `S` or `Up` / `Down` | Increase / decrease pace (Walk, Trot, Canter, Full Gallop) |
| `Shift` | Stamina-limited Sprint Burst |
| `Space` | Jump over fallen logs, rocky streams, and boulders |
| `T` | Tap to advance lighting phase / Hold to fast-forward time of day |
| `M` | Mute / unmute audio |

### Mobile & Smartphone ("Reins & Spur" Touch Controls)

Designed for modern 19.5:9 smartphones such as the **Samsung Galaxy S25** in both **one-handed Portrait** and **two-handed Landscape** modes (with curved-edge Android back-gesture margins, 1-tap Fullscreen, automatic portrait FOV framing, and Android haptic feedback):

| Gesture / Control | Action |
| --- | --- |
| **Slide Thumb Left / Right Anywhere** (or on the Rein Pad) | Dynamic chasing-anchor **Rein Steering** — reversing thumb direction turns immediately with zero dead travel |
| **Flick Thumb Up (`↑`) While Steering** (or tap **⤴ Jump**) | **Jump** over fallen logs, rocky streams, and boulders without lifting your steering thumb |
| **Flick Thumb Down (`↓`)** | Pull reins to step pace down smoothly |
| **1-Tap Gait Selector (`Trot` \| `Canter` \| `Gallop`)** | Directly lock in your cruise speed without thumb fatigue |
| **Hold `⚡ Sprint`** (or **Double-Tap & Hold** anywhere one-handed) | Stamina-limited **Sprint Burst** |
| **Time Pill** (top-right) | Tap to advance lighting phase / Press-and-hold to fast-forward the sky |
| **Sound & `⛶` Fullscreen** (top-right) | Mute/unmute audio or expand edge-to-edge fullscreen |

---

## Getting Started

### Prerequisites

- **Node.js** 18+ and **npm**

### Install & Run Locally

```bash
npm install
npm run dev
```

Open `http://127.0.0.1:8765` in your browser.

### Production Build & Automated Tests

```bash
npm test
npm run build
npm run preview
```

- `npm test` runs the 31-test automated regression suite (`tests/*.test.js`) protecting terrain/fork topology, `+Y` triangle winding, Catmull-Rom loft geometry & PBR texture color spaces, multi-scale snow normal mapping & subsurface scattering shaders, D3D11/HLSL `NaN` bloom guards, 4-beat gallop kinematics, 100% solid rock collision & rider throw-off physics, pursuing wolf pack AI, Perfect Leap / Near-Miss / Flow Combo rewards, *Fjellstue* checkpoint & Saddle Stability rules, Highland Blizzard crosswinds & Black-Ice/Bog surface physics, and static MP3 asset/security integrity.
- The production static bundle is output to `dist/`.
- For technical architecture and future gameplay roadmap details, see [docs/ARCHITECTURE_AND_GRAPHICS.md](docs/ARCHITECTURE_AND_GRAPHICS.md) and [docs/GAMEPLAY_IMPROVEMENTS.md](docs/GAMEPLAY_IMPROVEMENTS.md).

### Regenerating Static Audio (Optional)

All 12 sound effect, ambient, and music MP3s are already included in `public/audio/`. To regenerate them with the ElevenLabs Sound Generation & Music APIs:

```bash
ELEVENLABS_API_KEY=your_key_here npm run generate:audio -- --force
```

---

## Deploying to Netlify

This repository includes a preconfigured `netlify.toml`:

- **Build command**: `npm test && npm run build`
- **Publish directory**: `dist`
- **Environment variables**: None required (all audio assets are served statically from `public/audio/`)

Connect the Git repository directly in Netlify, run `npx netlify-cli deploy --prod`, or drag the built `dist/` folder onto Netlify Drop.
