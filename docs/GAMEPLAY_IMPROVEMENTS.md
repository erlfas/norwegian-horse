# Proposed Gameplay Improvements Roadmap — Vidda

This roadmap documents proposed gameplay enhancements designed to make **Vidda — High-Speed Norwegian Wilderness Ride** more challenging, unpredictable, and rewarding across both desktop keyboard and smartphone ("Reins & Spur") touch controls without adding extra button clutter.

---

## 1. *Fjellstue* Checkpoint Race & Escalating Stakes ("Courier of the Vidda")
- **Status**: ✅ Implemented (`src/gameplay/CourierRunSystem.js`, `src/world/props.js`, `src/world/WorldManager.js`)
- **Why it makes the game more challenging**: Gives the ride real survival stakes, time pressure, and progressively harder wilderness tiers over long distances.
- **Core Mechanics**:
  - **Fjellstue Mountain Lodge Checkpoints**: Every `1,080 m` (`3 × 360 m` fork period, mathematically guaranteed on the unified main trail), a carved Norwegian timber **Fjellstue** archway flanked by twin blazing HDR fire-braziers marks a courier waystation.
  - **Courier Countdown & Lur Horn Milestone**: Riders carry an urgent dispatch against a ticking Courier Clock (`72 s` initial budget). Passing through a *Fjellstue* gate blasts a resonant Nordic *lur* horn (`playFjellstueHorn`), restores `+35%` Stamina and `+1` Saddle Stability, extends the countdown clock, and advances the **Wilderness Tier** (`Tier 1` → `Tier 2` → `Tier 3+`). Clearing a Daredevil Gorge also awards `+7 s` bonus time.
  - **Escalating Wilderness Tiers**: Higher tiers tighten checkpoint time bonuses, introduce staggered double-obstacle rhythm gauntlets along the trail, and embolden faster pursuing wolf packs with shorter rest intervals.
  - **Saddle Stability (Rider Morale) & Run Summary**: Wolf heel-nips, falling into a Daredevil Gorge, or high-speed/pursuit crashes erode Saddle Stability (3 pips); if stability breaks—or if the Courier Clock expires before reaching the next *Fjellstue*—the run concludes with a **Courier Run Summary & Personal Best** card (`Distance`, `Peak Flow`, `Flow Score`, `Fjellstuer Reached`, `Wolf Packs Outrun`) and an instant 1-tap **Ride Again** reset.

---

## 2. Dynamic Nordic Weather & Tactical Ground Physics (Blizzards, Crosswinds & Black Ice)
- **Status**: ✅ Implemented (`src/gameplay/WeatherAndSurfaceSystem.js`, `src/atmosphere/NordicAtmosphere.js`, `src/materials/shaders.js`)
- **Why it makes the game more challenging**: Transforms weather and ground surfaces from purely visual/audio scenery into physical forces that actively test steering, line selection, and stamina management.
- **Core Mechanics**:
  - **Sudden Highland Blizzards**: Dynamic weather fronts roll across the wilderness after `360 m` (gathering faster on the Highland Moor and Alpine Ridge), driving 900 horizontal GPU snow particles, thickening whiteout fog, automatically igniting the rider's brass saddle lantern as a glowing lifeline, frosting viewport edges (`uBlizzardFrost`), and howling through a stereo-panned blizzard wind bus.
  - **Gusting Lateral Crosswinds**: Storm fronts unleash directional crosswind gusts (`◀ Crosswind` / `Crosswind ▶`, visibly deflecting the horse's mane, tail, and lantern) that push the horse sideways and induce yaw drift—requiring active counter-steering (while dense Lowland Spruce canopy shelters 45% of wind force).
  - **Tactical Surface Physics**:
    - **Alpine Black Ice Tarns (`aWaterKind = 3.0`)**: Crystalline frozen ice sheets with glacial fracture veins lower steering traction (`0.19`), decoupling `moveHeading` from `heading` for authentic high-speed cornering drift alongside crystalline ice-clink foley.
    - **Deep Off-Trail Snowdrifts & Highland Peat Bogs**: Wading grounded through moorland peat bogs (`0.72×` speed, `1.45×` sprint drain) or veering off packed alpine ruts into deep snowdrifts (`0.78×` speed) bogs down hooves—whereas **jumping cleanly over** a bog or drift completely bypasses the drag.

---

## 3. Living Trail Hazards: Crossing Reindeer & Alpine Rockslides
- **Status**: Proposed (Future)
- **Why it makes the game more challenging**: Stationary obstacles can be solved 40 m in advance; moving wildlife and rockfalls demand reactive split-second line changes.
- **Core Mechanics**:
  - **Startled Reindeer Herds**: Wild reindeer bolt across forest clearings and highland moors at diagonal angles, rewarding **Wildlife Near-Misses** for clean weaving behind or ahead of the herd.
  - **Rolling Alpine Rockfalls**: Warning rumbles and dust plumes precede boulders tumbling across the narrow alpine slate ledge (`1,800–2,400 m`), requiring riders to sprint past before impact or check pace and cut behind them.

---

## 4. Compound Obstacle Gauntlets & Rhythm Jump Chains
- **Status**: Proposed (Future)
- **Why it makes the game more challenging**: Replaces isolated single jumps with multi-stride rhythmic combinations and steering-plus-jumping puzzles.
- **Core Mechanics**:
  - **Double-Bounce Log & Cascade Combos**: Paired logs or stepped streams spaced 1–2 strides apart where a *Perfect Leap* on the first places the horse directly inside the takeoff sweet spot for the second (**Chain Vault** bonus).
  - **Half-Blocked Windfall Chicanes**: Fallen spruces with high upturned root balls blocking half the trail, requiring simultaneous lateral alignment and timed takeoff followed by an S-bend slalom.

---

## 5. Aurora Wisps & Risk-Reward Racing Lines
- **Status**: Proposed (Future)
- **Why it makes the game more challenging**: Pulls riders out of the safe trail center onto daring outer lines.
- **Core Mechanics**:
  - **Vidda Wisp Ribbons**: Arcs of golden sun-motes by day and emerald Aurora sparks at night trace high-risk lines skimming outer tree trunks, arcing high over logs, and hugging the Daredevil Ridge edge.
  - **Aurora Surge**: Sweeping a complete 5-wisp ribbon ignites temporary zero-stamina-drain over-gallop speed that blasts pursuing wolves backward.

---

## 6. Rival Courier / Personal-Best Ghost Duels
- **Status**: Proposed (Future)
- **Why it makes the game more challenging**: Adds forward-looking racing pressure to complement the rear pursuit pressure of the Wolf Pack.
- **Core Mechanics**:
  - **800 m Cairn-to-Cairn Duels**: Race either a procedural **Rival Mountain Courier** carrying a crimson saddle lantern or a translucent **Aurora Ghost** of your own Personal Best run, using slipstream drafting, Daredevil shortcuts, and `×5 Flow` speed bonuses to overtake before the finish cairn.
