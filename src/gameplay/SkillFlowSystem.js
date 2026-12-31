import { clamp, lerp } from '../math/terrain.js';

// ============================================================================
// SKILL REWARDS: PERFECT JUMPS, NEAR-MISSES & FLOW COMBOS
// Evaluates takeoff timing windows before obstacles/gorges, high-speed obstacle
// near-misses, and a tiered Flow Multiplier (x1..x5) that boosts top cruise
// speed & stamina regeneration until timer decay or a stumble breaks flow.
// ============================================================================
export const FLOW_CONFIG = {
  PERFECT_MIN_DIST: 1.1,
  PERFECT_MAX_DIST: 5.0,
  CLEAN_MAX_DIST: 8.6,
  NEAR_MISS_MIN_SPEED: 12.2,
  NEAR_MISS_MARGIN: 1.55,
  COMBO_WINDOW_SEC: 7.5,
  STEP_DOWN_WINDOW_SEC: 4.5,
  MAX_MULTIPLIER: 5,
  STORAGE_KEY: 'vidda_best_flow_score_v1'
};

export class SkillFlowSystem {
  constructor(onSkillEvent) {
    this.onSkillEvent = onSkillEvent || (() => {});

    this.streak = 0;
    this.multiplier = 1;
    this.maxMultiplierReached = 1;
    this.comboTimer = 0;
    this.comboMaxDuration = FLOW_CONFIG.COMBO_WINDOW_SEC;

    this.score = 0;
    this.bestScore = this._loadBestScore();

    // Pending jump assessment between takeoff -> mid-air clear -> landing touchdown
    this.pendingJump = {
      active: false,
      takeoffQuality: 'none', // 'none' | 'clean' | 'perfect'
      obstacleCleared: false,
      gorgeCleared: false
    };

    // Temporary momentum surge applied smoothly in main physics loop
    this.speedBoost = 0;
    this.landingFlash = 0;

    // Recent stunt callout banner state
    this.calloutText = '';
    this.calloutKind = 'neutral'; // 'perfect' | 'clean' | 'nearmiss' | 'broken'
    this.calloutTimer = 0;

    // Spatial deduplication map so a single tree/boulder only awards one near-miss per pass
    this._nearMissCooldowns = new Map();
  }

  _loadBestScore() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(FLOW_CONFIG.STORAGE_KEY);
        const val = Number(raw);
        return Number.isFinite(val) && val > 0 ? Math.floor(val) : 0;
      }
    } catch {
      // Ignore storage restrictions
    }
    return 0;
  }

  _saveBestScore() {
    if (this.score > this.bestScore) {
      this.bestScore = Math.floor(this.score);
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem(FLOW_CONFIG.STORAGE_KEY, String(this.bestScore));
        }
      } catch {
        // Ignore storage restrictions
      }
    }
  }

  _computeMultiplierFromStreak(streak) {
    if (streak >= 8) return 5;
    if (streak >= 5) return 4;
    if (streak >= 3) return 3;
    if (streak >= 1) return 2;
    return 1;
  }

  _minStreakForMultiplier(mult) {
    if (mult >= 5) return 8;
    if (mult === 4) return 5;
    if (mult === 3) return 3;
    if (mult === 2) return 1;
    return 0;
  }

  _addFlowSteps(steps, basePoints, label, kind) {
    const prevMult = this.multiplier;
    this.streak += steps;
    this.multiplier = this._computeMultiplierFromStreak(this.streak);
    if (this.multiplier > this.maxMultiplierReached) {
      this.maxMultiplierReached = this.multiplier;
    }

    this.comboMaxDuration = FLOW_CONFIG.COMBO_WINDOW_SEC;
    this.comboTimer = this.comboMaxDuration;

    const awarded = Math.round(basePoints * this.multiplier);
    this.score += awarded;
    this._saveBestScore();

    const tieredUp = this.multiplier > prevMult;
    this.calloutText = label;
    this.calloutKind = kind;
    this.calloutTimer = kind === 'perfect' ? 2.2 : 1.7;

    this.onSkillEvent({
      type: kind,
      multiplier: this.multiplier,
      prevMultiplier: prevMult,
      tieredUp,
      points: awarded,
      totalScore: Math.floor(this.score),
      streak: this.streak
    });

    return awarded;
  }

  // Called at the exact moment the rider presses Jump / Flick-Up
  onJumpTakeoff(player, nearbyObstacles = [], nearbyForkZones = []) {
    const fwdX = -Math.sin(player.heading);
    const fwdZ = -Math.cos(player.heading);

    let bestQuality = 'none';

    // 1. Check jumpable trail obstacles ahead of the horse
    for (const obs of nearbyObstacles) {
      if (obs.kind === 'tree' || obs.kind === 'boulder' || obs.kind === 'crag') continue;
      const dx = obs.x - player.x;
      const dz = obs.z - player.z;
      const forwardDist = dx * fwdX + dz * fwdZ;
      if (forwardDist < 0.35 || forwardDist > FLOW_CONFIG.CLEAN_MAX_DIST) continue;

      // Verify lateral alignment with the obstacle
      const cosY = Math.cos(-obs.yaw);
      const sinY = Math.sin(-obs.yaw);
      const localX = (player.x - obs.x) * cosY - (player.z - obs.z) * sinY;
      if (Math.abs(localX) > (obs.halfWidth || 2.8) + 1.1) continue;

      if (
        forwardDist >= FLOW_CONFIG.PERFECT_MIN_DIST &&
        forwardDist <= FLOW_CONFIG.PERFECT_MAX_DIST
      ) {
        bestQuality = 'perfect';
        break;
      }
      bestQuality = 'clean';
    }

    // 2. Check Daredevil Ridge Broken Timber Bridge launch ramp
    if (bestQuality !== 'perfect') {
      for (const zItem of nearbyForkZones) {
        if (zItem.kind !== 'daredevil_gorge') continue;
        if (Math.abs(player.x - zItem.x) > zItem.halfWidth + 1.2) continue;
        // zLaunch is negative; forward motion decreases z toward zMid
        const distToLip = player.z - zItem.zLaunch;
        if (distToLip >= -1.8 && distToLip <= 4.8) {
          bestQuality = 'perfect';
          break;
        }
      }
    }

    this.pendingJump.active = true;
    this.pendingJump.takeoffQuality = bestQuality;
    this.pendingJump.obstacleCleared = false;
    this.pendingJump.gorgeCleared = false;

    return bestQuality;
  }

  // Called mid-air when passing cleanly above an obstacle
  confirmObstacleCleared() {
    if (!this.pendingJump.active) {
      this.pendingJump.active = true;
    }
    this.pendingJump.obstacleCleared = true;
    if (this.pendingJump.takeoffQuality === 'none') {
      this.pendingJump.takeoffQuality = 'clean';
    }
  }

  // Called when soaring cleanly across the Daredevil Ridge Gorge
  confirmDaredevilGorgeCleared() {
    if (!this.pendingJump.active) {
      this.pendingJump.active = true;
    }
    this.pendingJump.gorgeCleared = true;
    this.pendingJump.takeoffQuality = 'perfect';
  }

  // Called the exact frame the horse's hooves touch back down on the trail!
  // Returns { quality, staminaBonus, speedBonus, wolfGapBonus, points }
  onJumpLanding() {
    if (!this.pendingJump.active) {
      return { quality: 'none', staminaBonus: 0, speedBonus: 0, wolfGapBonus: 0, points: 0 };
    }

    const { takeoffQuality, obstacleCleared, gorgeCleared } = this.pendingJump;
    this.pendingJump.active = false;
    this.pendingJump.takeoffQuality = 'none';
    this.pendingJump.obstacleCleared = false;
    this.pendingJump.gorgeCleared = false;

    if (!obstacleCleared && !gorgeCleared) {
      return { quality: 'none', staminaBonus: 0, speedBonus: 0, wolfGapBonus: 0, points: 0 };
    }

    if (takeoffQuality === 'perfect') {
      const staminaBonus = gorgeCleared ? 0.28 : 0.24;
      const speedBonus = gorgeCleared ? 3.8 : 3.4;
      const wolfGapBonus = gorgeCleared ? 2.5 : 1.6;
      this.speedBoost = Math.max(this.speedBoost, speedBonus);
      this.landingFlash = 1.0;

      const label = gorgeCleared
        ? `Perfect Gorge Leap! ×${this._computeMultiplierFromStreak(this.streak + 2)}`
        : `Perfect Leap! +24% Stamina`;
      const points = this._addFlowSteps(2, gorgeCleared ? 220 : 150, label, 'perfect');

      return { quality: 'perfect', staminaBonus, speedBonus, wolfGapBonus, points };
    }

    // Standard Clean Leap
    const staminaBonus = 0.15;
    const speedBonus = 2.0;
    const wolfGapBonus = 0.6;
    this.speedBoost = Math.max(this.speedBoost, speedBonus);
    this.landingFlash = 0.55;

    const points = this._addFlowSteps(1, 90, 'Clean Leap! +15% Stamina', 'clean');
    return { quality: 'clean', staminaBonus, speedBonus, wolfGapBonus, points };
  }

  // Evaluates high-speed skims past trees, boulders, and crags without colliding
  // Returns { triggered, staminaBonus, speedBonus, side, obsKind }
  evaluateNearMisses(elapsed, player, nearbyObstacles = []) {
    if (
      !player.started ||
      player.speed < FLOW_CONFIG.NEAR_MISS_MIN_SPEED ||
      player.stumbleCooldown > 0.2
    ) {
      return { triggered: false, staminaBonus: 0, speedBonus: 0, side: 0 };
    }

    // Purge expired obstacle cooldown keys periodically
    if (this._nearMissCooldowns.size > 64) {
      for (const [k, exp] of this._nearMissCooldowns.entries()) {
        if (elapsed > exp) this._nearMissCooldowns.delete(k);
      }
    }

    const fwdX = -Math.sin(player.heading);
    const fwdZ = -Math.cos(player.heading);
    const rightX = Math.cos(player.heading);
    const rightZ = -Math.sin(player.heading);

    for (const obs of nearbyObstacles) {
      if (obs.kind !== 'tree' && obs.kind !== 'boulder' && obs.kind !== 'crag') continue;

      const dx = obs.x - player.x;
      const dz = obs.z - player.z;
      const distSq = dx * dx + dz * dz;

      const minCollideR = (obs.radius || 0.45) + 0.48;
      const outerGrazeR = minCollideR + FLOW_CONFIG.NEAR_MISS_MARGIN;

      if (distSq <= minCollideR * minCollideR || distSq > outerGrazeR * outerGrazeR) {
        continue;
      }

      // Trigger right as the rider passes abreast of the trunk/boulder
      const forwardProj = dx * fwdX + dz * fwdZ;
      if (forwardProj > 0.55 || forwardProj < -2.2) continue;

      const key = `${Math.round(obs.x * 2)}_${Math.round(obs.z * 2)}`;
      const cooldownUntil = this._nearMissCooldowns.get(key) || 0;
      if (elapsed < cooldownUntil) continue;

      this._nearMissCooldowns.set(key, elapsed + 3.5);

      const lateralSide = Math.sign(dx * rightX + dz * rightZ) || 1;
      const closeness = 1.0 - clamp((Math.sqrt(distSq) - minCollideR) / FLOW_CONFIG.NEAR_MISS_MARGIN, 0, 1);
      const speedBonus = lerp(1.1, 1.8, closeness);
      const staminaBonus = 0.08;

      this.speedBoost = Math.max(this.speedBoost, speedBonus);
      const nextMult = this._computeMultiplierFromStreak(this.streak + 1);
      this._addFlowSteps(1, 65, `Near Miss! ×${nextMult}`, 'nearmiss');

      return {
        triggered: true,
        staminaBonus,
        speedBonus,
        closeness,
        side: lateralSide,
        obsKind: obs.kind
      };
    }

    return { triggered: false, staminaBonus: 0, speedBonus: 0, side: 0 };
  }

  // Stumbling shatters an active Flow Combo!
  onStumble() {
    this.pendingJump.active = false;
    this.speedBoost = 0;
    this.landingFlash = 0;

    const hadFlow = this.multiplier > 1;
    const lostMult = this.multiplier;
    this.streak = 0;
    this.multiplier = 1;
    this.comboTimer = 0;

    if (hadFlow) {
      this.calloutText = `Flow ×${lostMult} Broken`;
      this.calloutKind = 'broken';
      this.calloutTimer = 1.8;
      this.onSkillEvent({
        type: 'broken',
        lostMultiplier: lostMult,
        multiplier: 1,
        totalScore: Math.floor(this.score)
      });
    }
    return hadFlow;
  }

  update(dt, player) {
    if (this.calloutTimer > 0) {
      this.calloutTimer = Math.max(0, this.calloutTimer - dt);
      if (this.calloutTimer === 0) this.calloutText = '';
    }

    this.speedBoost = Math.max(0, this.speedBoost - dt * 2.9);
    this.landingFlash = Math.max(0, this.landingFlash - dt * 2.4);

    if (!player.started || player.gameOver) return this.getSnapshot();

    // Accumulate continuous high-speed flow points when riding with an active Flow Multiplier (x2..x5)
    if (this.multiplier > 1 && player.speed > 12.0) {
      this.score += dt * (player.speed * 0.45) * this.multiplier;
      this._saveBestScore();
    }

    // Combo timer decay: pauses while airborne, drains slightly slower at Full Gallop / Sprint!
    if (this.streak > 0 && !player.isAirborne) {
      const speedHoldFactor = player.isSprinting ? 0.65 : player.speed >= 18.5 ? 0.8 : 1.0;
      this.comboTimer -= dt * speedHoldFactor;

      if (this.comboTimer <= 0) {
        if (this.multiplier > 2) {
          // Graceful 1-tier step-down instead of harsh full wipe on peaceful stretches
          this.multiplier -= 1;
          this.streak = this._minStreakForMultiplier(this.multiplier);
          this.comboMaxDuration = FLOW_CONFIG.STEP_DOWN_WINDOW_SEC;
          this.comboTimer = this.comboMaxDuration;
        } else {
          this.streak = 0;
          this.multiplier = 1;
          this.comboTimer = 0;
        }
      }
    }

    return this.getSnapshot();
  }

  // Flow rewards skilled riders with subtle top-speed & stamina-regen bonuses
  getFlowSpeedMultiplier() {
    // x1 -> 1.00, x2 -> 1.025, x3 -> 1.05, x4 -> 1.075, x5 -> 1.10
    return 1.0 + (this.multiplier - 1) * 0.025;
  }

  getFlowStaminaRegenMultiplier() {
    // x1 -> 1.00 .. x5 -> 1.32
    return 1.0 + (this.multiplier - 1) * 0.08;
  }

  reset() {
    this.streak = 0;
    this.multiplier = 1;
    this.maxMultiplierReached = 1;
    this.comboTimer = 0;
    this.comboMaxDuration = FLOW_CONFIG.COMBO_WINDOW_SEC;
    this.score = 0;
    this.pendingJump.active = false;
    this.pendingJump.takeoffQuality = 'none';
    this.pendingJump.obstacleCleared = false;
    this.pendingJump.gorgeCleared = false;
    this.speedBoost = 0;
    this.landingFlash = 0;
    this.calloutText = '';
    this.calloutKind = 'neutral';
    this.calloutTimer = 0;
    this._nearMissCooldowns.clear();
  }

  getSnapshot() {
    const timerRatio =
      this.comboMaxDuration > 0 ? clamp(this.comboTimer / this.comboMaxDuration, 0, 1) : 0;
    return {
      streak: this.streak,
      multiplier: this.multiplier,
      maxMultiplierReached: this.maxMultiplierReached,
      timerRatio,
      score: Math.floor(this.score),
      bestScore: this.bestScore,
      speedBoost: this.speedBoost,
      landingFlash: this.landingFlash,
      calloutText: this.calloutText,
      calloutKind: this.calloutKind,
      hasActiveFlow: this.multiplier > 1 || this.calloutTimer > 0
    };
  }
}
