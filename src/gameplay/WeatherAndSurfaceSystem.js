import { clamp, lerp, smoothstep } from '../math/terrain.js';

// ============================================================================
// DYNAMIC NORDIC WEATHER & TACTICAL GROUND PHYSICS
// 1. Dynamic Highland Blizzards: rolling mountain storm fronts with reduced
//    visibility, automatic lantern lifeline, and gusting lateral crosswinds
//    that push the horse sideways unless the rider counter-steers.
// 2. Tactical Ground Surfaces:
//    - Black Ice ('ice'): low steering traction (momentum drift) + slick glide
//    - Peat Bog ('bog'): heavy hoof drag & extra sprint stamina drain unless jumped
//    - Deep Off-Trail Snowdrift ('deep_snow'): powder drag off packed trail ruts
// ============================================================================
export const WEATHER_CONFIG = {
  FIRST_STORM_MIN_DIST: 360,
  CALM_BASE_SEC: 22.0,
  BUILD_SEC: 4.5,
  HOLD_BASE_SEC: 18.5,
  CLEAR_SEC: 4.5,
  MAX_LATERAL_DRIFT_MPS: 3.1,
  MAX_YAW_PUSH_RAD: 0.36,
  ICE_TRACTION: 0.19,
  ICE_SPEED_MULT: 1.055,
  BOG_SPEED_MULT: 0.72,
  BOG_DRAIN_MULT: 1.45,
  BOG_REGEN_MULT: 0.65,
  DEEP_SNOW_SPEED_MULT: 0.78,
  DEEP_SNOW_DRAIN_MULT: 1.22,
  DEEP_SNOW_REGEN_MULT: 0.70
};

export class WeatherAndSurfaceSystem {
  constructor(onEvent) {
    this.onEvent = onEvent || (() => {});

    // Pre-allocated zero-GC outputs
    this._surfaceOut = {
      hazard: 'normal', // 'normal' | 'ice' | 'bog' | 'deep_snow'
      traction: 1.0,
      speedMult: 1.0,
      staminaDrainMult: 1.0,
      staminaRegenMult: 1.0,
      foleySurface: 'gravel',
      label: ''
    };

    this._snapshot = {
      phase: 'clear',
      blizzardIntensity: 0,
      windSign: 1, // +1 = blowing Right, -1 = blowing Left
      gustStrength: 0,
      lateralPushMps: 0,
      yawPushRad: 0,
      windX: 0,
      windZ: 0,
      surfaceHazard: 'normal',
      traction: 1.0,
      speedMult: 1.0,
      staminaDrainMult: 1.0,
      staminaRegenMult: 1.0,
      foleySurface: 'gravel',
      hudLabel: '',
      hudTone: 'clear' // 'clear' | 'storm' | 'ice' | 'bog'
    };

    this.reset();
  }

  reset() {
    this.phase = 'clear'; // 'clear' | 'building' | 'blizzard' | 'clearing'
    this.phaseTimer = 14.0;
    this.phaseDuration = 14.0;
    this.rawStormLevel = 0.0;
    this.windSign = 1;
    this.stormCount = 0;
    this._gustSeed = 1.7;
  }

  // Deterministic helper for tests or scripted triggers
  forceStorm(windSign = 1, durationSec = WEATHER_CONFIG.HOLD_BASE_SEC) {
    this.phase = 'blizzard';
    this.phaseDuration = durationSec;
    this.phaseTimer = durationSec;
    this.rawStormLevel = 1.0;
    this.windSign = windSign >= 0 ? 1 : -1;
    this.stormCount += 1;
  }

  evaluateSurface(player, terrainInfo, waterKind, baseSurface) {
    const out = this._surfaceOut;

    // Airborne leaps soar cleanly over bogs, black ice, and deep snowbanks!
    if (!player.isAirborne) {
      if (waterKind === 'ice') {
        out.hazard = 'ice';
        out.traction = WEATHER_CONFIG.ICE_TRACTION;
        out.speedMult = WEATHER_CONFIG.ICE_SPEED_MULT;
        out.staminaDrainMult = 0.9;
        out.staminaRegenMult = 1.0;
        out.foleySurface = 'ice';
        out.label = 'Black Ice · Low Grip';
        return out;
      }

      if (waterKind === 'bog') {
        out.hazard = 'bog';
        out.traction = 0.84;
        out.speedMult = WEATHER_CONFIG.BOG_SPEED_MULT;
        out.staminaDrainMult = WEATHER_CONFIG.BOG_DRAIN_MULT;
        out.staminaRegenMult = WEATHER_CONFIG.BOG_REGEN_MULT;
        out.foleySurface = 'water';
        out.label = 'Peat Bog · Jump or Steer Clear';
        return out;
      }

      const bw = terrainInfo.bw;
      const highSnowExposure = bw.w3 + bw.w2 * 0.45;
      if (baseSurface === 'snow' && terrainInfo.trailFactor < 0.25 && highSnowExposure > 0.42) {
        out.hazard = 'deep_snow';
        out.traction = 0.78;
        out.speedMult = WEATHER_CONFIG.DEEP_SNOW_SPEED_MULT;
        out.staminaDrainMult = WEATHER_CONFIG.DEEP_SNOW_DRAIN_MULT;
        out.staminaRegenMult = WEATHER_CONFIG.DEEP_SNOW_REGEN_MULT;
        out.foleySurface = 'snow';
        out.label = 'Deep Snowdrift · Hold the Trail';
        return out;
      }
    }

    out.hazard = 'normal';
    out.traction = 1.0;
    out.speedMult = 1.0;
    out.staminaDrainMult = 1.0;
    out.staminaRegenMult = 1.0;
    out.foleySurface = waterKind === 'ice' ? 'ice' : baseSurface;
    out.label = '';
    return out;
  }

  update(dt, elapsed, player, terrainInfo, waterKind, baseSurface, wildernessTier = 1) {
    const surf = this.evaluateSurface(player, terrainInfo, waterKind, baseSurface);
    const bw = terrainInfo.bw;
    const highlandExposure = clamp(bw.w1 * 0.35 + bw.w2 * 0.92 + bw.w3 * 1.0, 0, 1);
    const tierFactor = Math.min(wildernessTier - 1, 5);

    if (player.started && !player.gameOver) {
      if (this.phase === 'clear') {
        // Storms gather faster on exposed highland moors, alpine ridges, and higher Wilderness Tiers
        const rate = 1.0 + highlandExposure * 0.75 + tierFactor * 0.14;
        if ((player.rawDistance || 0) >= WEATHER_CONFIG.FIRST_STORM_MIN_DIST) {
          this.phaseTimer -= dt * rate;
        }
        this.rawStormLevel = 0.0;

        if (this.phaseTimer <= 0) {
          this.phase = 'building';
          this.phaseDuration = WEATHER_CONFIG.BUILD_SEC;
          this.phaseTimer = this.phaseDuration;
          this.stormCount += 1;
          this.windSign = this.stormCount % 2 === 1 ? 1 : -1;
          this._gustSeed = this.stormCount * 2.37;
          this.onEvent({
            type: 'blizzard_warning',
            windSign: this.windSign,
            stormCount: this.stormCount
          });
        }
      } else if (this.phase === 'building') {
        this.phaseTimer -= dt;
        const u = 1.0 - clamp(this.phaseTimer / this.phaseDuration, 0, 1);
        this.rawStormLevel = smoothstep(0, 1, u);
        if (this.phaseTimer <= 0) {
          this.phase = 'blizzard';
          this.phaseDuration = WEATHER_CONFIG.HOLD_BASE_SEC + tierFactor * 1.5;
          this.phaseTimer = this.phaseDuration;
          this.rawStormLevel = 1.0;
          this.onEvent({
            type: 'blizzard_peak',
            windSign: this.windSign
          });
        }
      } else if (this.phase === 'blizzard') {
        this.phaseTimer -= dt;
        this.rawStormLevel = 1.0;
        if (this.phaseTimer <= 0) {
          this.phase = 'clearing';
          this.phaseDuration = WEATHER_CONFIG.CLEAR_SEC;
          this.phaseTimer = this.phaseDuration;
        }
      } else if (this.phase === 'clearing') {
        this.phaseTimer -= dt;
        const u = clamp(this.phaseTimer / this.phaseDuration, 0, 1);
        this.rawStormLevel = smoothstep(0, 1, u);
        if (this.phaseTimer <= 0) {
          this.phase = 'clear';
          this.rawStormLevel = 0.0;
          this.phaseDuration = Math.max(12.0, WEATHER_CONFIG.CALM_BASE_SEC - tierFactor * 1.8);
          this.phaseTimer = this.phaseDuration;
        }
      }
    }

    // Dense lowland spruce forest canopies shelter 45% of crosswind force; open moors/ridges get 100%!
    const canopyShelter = lerp(1.0, 0.55, bw.w0 * 0.85);
    const blizzardIntensity = clamp(this.rawStormLevel * lerp(0.72, 1.0, highlandExposure), 0, 1);

    const gustWave =
      0.54 +
      0.28 * Math.sin(elapsed * 1.55 + this._gustSeed) +
      0.18 * Math.sin(elapsed * 3.35 - this._gustSeed * 0.7);
    const gustStrength = blizzardIntensity * clamp(gustWave, 0.25, 1.0) * canopyShelter;

    const airExposure = player.isAirborne ? 1.15 : 1.0;
    const speedFactor = smoothstep(2.0, 12.0, player.speed || 0);
    const lateralPushMps =
      this.windSign * gustStrength * WEATHER_CONFIG.MAX_LATERAL_DRIFT_MPS * airExposure * speedFactor;
    const yawPushRad =
      -this.windSign * gustStrength * WEATHER_CONFIG.MAX_YAW_PUSH_RAD * speedFactor;

    // World-space wind vector relative to rider's heading (+windSign pushes toward rider's right)
    const rightX = Math.cos(player.heading || 0);
    const rightZ = -Math.sin(player.heading || 0);
    const fwdX = -Math.sin(player.heading || 0);
    const fwdZ = -Math.cos(player.heading || 0);

    const snap = this._snapshot;
    snap.phase = this.phase;
    snap.blizzardIntensity = blizzardIntensity;
    snap.windSign = this.windSign;
    snap.gustStrength = gustStrength;
    snap.lateralPushMps = lateralPushMps;
    snap.yawPushRad = yawPushRad;
    snap.windX = rightX * this.windSign * (0.5 + gustStrength * 1.4) - fwdX * 0.35;
    snap.windZ = rightZ * this.windSign * (0.5 + gustStrength * 1.4) - fwdZ * 0.35;

    snap.surfaceHazard = surf.hazard;
    snap.traction = surf.traction;
    snap.speedMult = surf.speedMult;
    snap.staminaDrainMult = surf.staminaDrainMult;
    snap.staminaRegenMult = surf.staminaRegenMult;
    snap.foleySurface = surf.foleySurface;

    // Priority HUD label: active surface hazard takes immediate tactical focus, otherwise active blizzard crosswind
    if (surf.hazard === 'ice') {
      snap.hudLabel = surf.label;
      snap.hudTone = 'ice';
    } else if (surf.hazard === 'bog' || surf.hazard === 'deep_snow') {
      snap.hudLabel = surf.label;
      snap.hudTone = 'bog';
    } else if (blizzardIntensity > 0.18) {
      const windArrow = this.windSign > 0 ? 'Crosswind ▶' : '◀ Crosswind';
      snap.hudLabel =
        this.phase === 'building'
          ? `Blizzard Front · ${windArrow}`
          : `Blizzard Whiteout · ${windArrow}`;
      snap.hudTone = 'storm';
    } else {
      snap.hudLabel = '';
      snap.hudTone = 'clear';
    }

    return snap;
  }
}
