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

### Mobile & Tablet (Multi-Touch)

Touch controls appear automatically on mobile phones and tablets in both **Portrait** and **Landscape** orientations (with Dynamic Island / notch safe-area support and automatic portrait FOV framing):

| Control | Action |
| --- | --- |
| **Left Virtual Thumbstick** (or drag lower-left screen) | Smooth proportional analog steering (`←` / `→`) & push/pull (`▲` / `▼`) to step pace up or down |
| **Pace & Stamina Pill** | Tap to cycle cruise pace (`Trot` → `Canter` → `Full Gallop`) |
| **Jump Button** (bottom-right) | Leap over fallen logs, rocky streams, and boulders |
| **Sprint Button** (bottom-right, hold) | Hold for stamina-limited Sprint Burst |
| **Time Pill** (top-right) | Tap to advance lighting phase / Press-and-hold to fast-forward time |
| **Sound Pill** (top-right) | Tap to mute / unmute audio |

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

### Production Build

```bash
npm run build
npm run preview
```

The production static bundle is output to `dist/`.

### Regenerating Static Audio (Optional)

All 12 sound effect, ambient, and music MP3s are already included in `public/audio/`. To regenerate them with the ElevenLabs Sound Generation & Music APIs:

```bash
ELEVENLABS_API_KEY=your_key_here npm run generate:audio -- --force
```

---

## Deploying to Netlify

This repository includes a preconfigured `netlify.toml`:

- **Build command**: `npm run build`
- **Publish directory**: `dist`
- **Environment variables**: None required (all audio assets are served statically from `public/audio/`)

Connect the Git repository directly in Netlify, run `npx netlify-cli deploy --prod`, or drag the built `dist/` folder onto Netlify Drop.
