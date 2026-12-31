import { clamp } from '../math/terrain.js';

// ============================================================================
// FJELLSTUE CHECKPOINT RACE & ESCALATING STAKES ("COURIER OF THE VIDDA")
// Manages the 1,080 m mountain lodge checkpoint gates (3x FORK_PERIOD, always
// on the unified main trail), countdown Courier Clock, escalating Wilderness
// Tiers, 3-pip Saddle Stability (morale), and end-of-run Personal Best records.
// ============================================================================
export const COURIER_CONFIG = {
  FJELLSTUE_INTERVAL: 1080, // 3 * 360m FORK_PERIOD -> guaranteed outside all fork splits
  INITIAL_TIME_SEC: 72.0,
  MAX_RESERVE_SEC: 90.0,
  MAX_STABILITY: 3,
  STABILITY_GRACE_SEC: 2.4,
  GORGE_BONUS_SEC: 7.0,
  STORAGE_KEY: 'vidda_courier_records_v1'
};

export class CourierRunSystem {
  constructor(onEvent) {
    this.onEvent = onEvent || (() => {});
    this.records = this._loadRecords();
    this.reset();
  }

  _loadRecords() {
    const fallback = { bestDistance: 0, bestCheckpoints: 0, bestFlowScore: 0 };
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(COURIER_CONFIG.STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          return {
            bestDistance: Math.max(0, Math.floor(Number(parsed.bestDistance) || 0)),
            bestCheckpoints: Math.max(0, Math.floor(Number(parsed.bestCheckpoints) || 0)),
            bestFlowScore: Math.max(0, Math.floor(Number(parsed.bestFlowScore) || 0))
          };
        }
      }
    } catch {
      // Ignore storage errors
    }
    return fallback;
  }

  _saveRecords() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(COURIER_CONFIG.STORAGE_KEY, JSON.stringify(this.records));
      }
    } catch {
      // Ignore storage errors
    }
  }

  reset() {
    this.timeLeft = COURIER_CONFIG.INITIAL_TIME_SEC;
    this.tier = 1;
    this.checkpointsReached = 0;
    this.nextCheckpointRawDist = COURIER_CONFIG.FJELLSTUE_INTERVAL;

    this.stability = COURIER_CONFIG.MAX_STABILITY;
    this.stabilityGrace = 0;
    this.stabilityFlash = 0;

    this.bannerText = '';
    this.bannerTimer = 0;
    this.lastUrgentSecond = 11;

    this.gameOver = false;
    this.gameOverReason = '';
    this.summary = null;
  }

  // Time bonus awarded per Fjellstue gate tightens gradually with Wilderness Tier
  _getCheckpointTimeBonus(nextTier) {
    return Math.max(49, 68 - nextTier * 3);
  }

  addBonusTime(seconds, notice = '') {
    if (this.gameOver || seconds <= 0) return 0;
    const prev = this.timeLeft;
    this.timeLeft = Math.min(COURIER_CONFIG.MAX_RESERVE_SEC, this.timeLeft + seconds);
    const added = this.timeLeft - prev;
    if (this.timeLeft > 10) {
      this.lastUrgentSecond = 11;
    }
    if (notice) {
      this.bannerText = notice;
      this.bannerTimer = 2.4;
    }
    return added;
  }

  restoreStability(amount = 1) {
    if (this.gameOver || amount <= 0) return this.stability;
    this.stability = clamp(this.stability + amount, 0, COURIER_CONFIG.MAX_STABILITY);
    return this.stability;
  }

  // Called on wolf heel-nips, falling into a Daredevil Gorge, or high-speed/chase crashes
  damageStability(source = 'wolf_nip', stats = {}) {
    if (this.gameOver) return false;
    if (this.stabilityGrace > 0) return false;

    this.stability = Math.max(0, this.stability - 1);
    this.stabilityGrace = COURIER_CONFIG.STABILITY_GRACE_SEC;
    this.stabilityFlash = 1.0;

    this.onEvent({
      type: 'stability_damaged',
      source,
      stability: this.stability,
      maxStability: COURIER_CONFIG.MAX_STABILITY
    });

    if (this.stability <= 0) {
      this._triggerGameOver('unseated', stats);
    }
    return true;
  }

  // Immediate fatal crash when slamming into a massive boulder or alpine crag (horse crushed, rider thrown off)
  triggerFatalCrash(reason = 'rock_crush', stats = {}) {
    if (this.gameOver) return false;
    this.stability = 0;
    this.stabilityFlash = 1.0;
    this._triggerGameOver(reason, stats);
    return true;
  }

  _reachNextFjellstue() {
    this.checkpointsReached += 1;
    this.tier = this.checkpointsReached + 1;
    this.nextCheckpointRawDist = (this.checkpointsReached + 1) * COURIER_CONFIG.FJELLSTUE_INTERVAL;

    const bonusSec = this._getCheckpointTimeBonus(this.tier);
    this.timeLeft = Math.min(COURIER_CONFIG.MAX_RESERVE_SEC, this.timeLeft + bonusSec);
    this.lastUrgentSecond = 11;
    this.restoreStability(1);

    this.bannerText = `Fjellstue #${this.checkpointsReached} · +${bonusSec}s · Tier ${this.tier}`;
    this.bannerTimer = 3.2;

    this.onEvent({
      type: 'checkpoint_reached',
      checkpointsReached: this.checkpointsReached,
      tier: this.tier,
      bonusSec,
      timeLeft: this.timeLeft,
      stability: this.stability
    });
  }

  _triggerGameOver(reason, stats = {}) {
    if (this.gameOver) return;
    this.gameOver = true;
    this.gameOverReason = reason;

    const dist = Math.floor(stats.distance || 0);
    const flowScore = Math.floor(stats.flowScore || 0);
    const peakMultiplier = Math.max(1, Math.floor(stats.peakMultiplier || 1));
    const packsOutrun = Math.max(0, Math.floor(stats.packsOutrun || 0));

    const isNewBestDistance = dist > this.records.bestDistance;
    if (isNewBestDistance) this.records.bestDistance = dist;
    if (this.checkpointsReached > this.records.bestCheckpoints) {
      this.records.bestCheckpoints = this.checkpointsReached;
    }
    if (flowScore > this.records.bestFlowScore) {
      this.records.bestFlowScore = flowScore;
    }
    this._saveRecords();

    this.summary = {
      reason,
      isNewBestDistance,
      distance: dist,
      bestDistance: this.records.bestDistance,
      checkpointsReached: this.checkpointsReached,
      bestCheckpoints: this.records.bestCheckpoints,
      tier: this.tier,
      flowScore,
      bestFlowScore: this.records.bestFlowScore,
      peakMultiplier,
      packsOutrun
    };

    this.onEvent({
      type: 'game_over',
      reason,
      summary: this.summary
    });
  }

  update(dt, player, stats = {}) {
    if (this.stabilityGrace > 0) {
      this.stabilityGrace = Math.max(0, this.stabilityGrace - dt);
    }
    if (this.stabilityFlash > 0) {
      this.stabilityFlash = Math.max(0, this.stabilityFlash - dt * 2.2);
    }
    if (this.bannerTimer > 0) {
      this.bannerTimer = Math.max(0, this.bannerTimer - dt);
      if (this.bannerTimer === 0) this.bannerText = '';
    }

    if (!player.started || player.gameOver || this.gameOver) {
      return this.getSnapshot(player);
    }

    // Check physical passage past the 1,080 m * k Fjellstue mountain lodge archway
    while (player.rawDistance >= this.nextCheckpointRawDist) {
      this._reachNextFjellstue();
    }

    // Tick down Courier dispatch clock
    this.timeLeft = Math.max(0, this.timeLeft - dt);

    if (this.timeLeft > 0 && this.timeLeft <= 10.0) {
      const wholeSec = Math.ceil(this.timeLeft);
      if (wholeSec < this.lastUrgentSecond) {
        this.lastUrgentSecond = wholeSec;
        this.onEvent({
          type: 'urgent_tick',
          secondsLeft: wholeSec,
          critical: wholeSec <= 5
        });
      }
    }

    if (this.timeLeft <= 0) {
      this._triggerGameOver('time_expired', {
        distance: player.distanceTraveled,
        ...stats
      });
    }

    return this.getSnapshot(player);
  }

  formatClock() {
    const total = Math.max(0, Math.ceil(this.timeLeft));
    const mins = Math.floor(total / 60);
    const secs = String(total % 60).padStart(2, '0');
    return `${mins}:${secs}`;
  }

  getSnapshot(player = { rawDistance: 0 }) {
    const metersToNext = Math.max(0, Math.ceil(this.nextCheckpointRawDist - (player.rawDistance || 0)));
    return {
      timeLeft: this.timeLeft,
      clockText: this.formatClock(),
      urgent: !this.gameOver && this.timeLeft <= 12.0,
      critical: !this.gameOver && this.timeLeft <= 6.0,
      tier: this.tier,
      checkpointsReached: this.checkpointsReached,
      stability: this.stability,
      maxStability: COURIER_CONFIG.MAX_STABILITY,
      stabilityFlash: this.stabilityFlash,
      metersToNext,
      bannerText: this.bannerText,
      gameOver: this.gameOver,
      gameOverReason: this.gameOverReason,
      summary: this.summary,
      records: this.records
    };
  }
}
