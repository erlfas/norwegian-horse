import * as THREE from 'three';
import { clamp, lerp, smoothstep, getTerrainHeight, getTerrainInfo } from '../math/terrain.js';
import { buildLoftGeometry } from '../geometry/loft.js';

// ============================================================================
// PURSUING NORDIC WOLF PACK ("OUTRUN THE NIGHT" CHASE SYSTEM)
// Articulated procedural timber wolves with glowing amber eyes, rotary bounding
// gallop kinematics, flank-lunging pursuit AI, and clean-jump breakaway bonuses.
// ============================================================================
export class WolfPackSystem {
  constructor(scene, textures, audio, hoofParticles, onEvent) {
    this.scene = scene;
    this.audio = audio;
    this.hoofParticles = hoofParticles;
    this.onEvent = onEvent || (() => {});

    this._createMaterials(textures);
    this._createSharedGeometries();

    // 3-Wolf Hunting Pack: Alpha (center-rear) + Left & Right Flankers (visible beside horse flanks!)
    this.wolves = [
      this._buildWolfInstance({ role: 'alpha', scale: 1.14, baseSide: 0.0, phaseOffset: 0.0 }),
      this._buildWolfInstance({ role: 'flankL', scale: 1.00, baseSide: -1.0, phaseOffset: 0.34 }),
      this._buildWolfInstance({ role: 'flankR', scale: 1.04, baseSide: 1.0, phaseOffset: 0.67 })
    ];

    // Chase State Machine: 'calm' | 'warning' | 'pursuit' | 'escaped'
    this.phase = 'calm';
    this.phaseTimer = 0;
    this.cooldownTimer = 6.0;
    this.firstChaseTriggered = false;

    this.packGap = 20.0;        // Distance behind horse in meters (1.6m = snapping at heels, 25m = breakaway!)
    this.escapeProgress = 0.0;  // 0..1 progress to outrun the pack
    this.dangerLevel = 0.0;     // 0..1 proximity threat
    this.heelNipTimer = 0.0;
    this.snarlCooldown = 1.8;
    this.chasesOutrun = 0;
    this.statusNotice = '';
    this.statusNoticeTimer = 0;
    this._snortTimer = null;

    this._pawPosTmp = new THREE.Vector3();
  }

  reset() {
    if (this._snortTimer) {
      clearTimeout(this._snortTimer);
      this._snortTimer = null;
    }
    this.phase = 'calm';
    this.phaseTimer = 0;
    this.cooldownTimer = 6.0;
    this.firstChaseTriggered = false;
    this.packGap = 20.0;
    this.escapeProgress = 0.0;
    this.dangerLevel = 0.0;
    this.heelNipTimer = 0.0;
    this.snarlCooldown = 1.8;
    this.chasesOutrun = 0;
    this.statusNotice = '';
    this.statusNoticeTimer = 0;
    for (const w of this.wolves) {
      w.root.visible = false;
    }
  }

  _createMaterials(textures) {
    this.mats = {
      darkFur: new THREE.MeshStandardMaterial({
        color: 0x202328,
        bumpMap: textures.coatBump,
        bumpScale: 0.028,
        roughness: 0.88,
        metalness: 0.03
      }),
      greyRuff: new THREE.MeshStandardMaterial({
        color: 0x454b54,
        bumpMap: textures.coatBump,
        bumpScale: 0.032,
        roughness: 0.90,
        metalness: 0.02
      }),
      muzzle: new THREE.MeshStandardMaterial({
        color: 0x141619,
        roughness: 0.55
      }),
      // High-HDR glowing amber predator eyes (catches UnrealBloomPass in forest gloom & night!)
      amberEye: new THREE.MeshStandardMaterial({
        color: 0xffd269,
        emissive: new THREE.Color(0xff9a14),
        emissiveIntensity: 5.5,
        roughness: 0.1
      })
    };
  }

  _createSharedGeometries() {
    // Local space: -Z = Forward (Snout), +Z = Rear (Tail), +Y = Up
    this.geos = {
      rearBody: buildLoftGeometry([
        { pos: [0, 0.02, 0.50], rx: 0.105, ry: 0.115 },
        { pos: [0, 0.05, 0.30], rx: 0.135, ry: 0.145, offY: 0.015 },
        { pos: [0, 0.02, 0.04], rx: 0.118, ry: 0.130 } // Lean tucked wolf waist
      ], 14, 10, true),

      frontRuff: buildLoftGeometry([
        { pos: [0, 0.02, 0.08], rx: 0.122, ry: 0.135 },
        { pos: [0, 0.04, -0.18], rx: 0.165, ry: 0.185, offY: 0.035 }, // Bristled shoulder hackles!
        { pos: [0, 0.05, -0.40], rx: 0.140, ry: 0.155 }
      ], 14, 10, true),

      head: buildLoftGeometry([
        { pos: [0, 0.04, 0.05], rx: 0.115, ry: 0.108 },
        { pos: [0, 0.02, -0.09], rx: 0.122, ry: 0.112 },              // Wide cheek ruff
        { pos: [0, -0.03, -0.23], rx: 0.058, ry: 0.062 },             // Tapered lupine bridge
        { pos: [0, -0.045, -0.34], rx: 0.038, ry: 0.042 }             // Snout tip
      ], 14, 10, true),

      lowerJaw: buildLoftGeometry([
        { pos: [0, -0.04, -0.08], rx: 0.062, ry: 0.035 },
        { pos: [0, -0.085, -0.28], rx: 0.028, ry: 0.022 }
      ], 10, 6, true),

      ear: buildLoftGeometry([
        { pos: [0, 0, 0], rx: 0.032, ry: 0.024 },
        { pos: [0, 0.085, -0.01], rx: 0.026, ry: 0.018 },
        { pos: [0, 0.155, -0.02], rx: 0.006, ry: 0.006 }
      ], 8, 6, true),

      tail: buildLoftGeometry([
        { pos: [0, 0, 0], rx: 0.045, ry: 0.045 },
        { pos: [0, -0.08, 0.22], rx: 0.068, ry: 0.065 },
        { pos: [0, -0.15, 0.46], rx: 0.052, ry: 0.050 },
        { pos: [0, -0.18, 0.62], rx: 0.015, ry: 0.015 }
      ], 10, 8, true),

      upperLeg: buildLoftGeometry([
        { pos: [0, 0.03, 0], rx: 0.058, ry: 0.072 },
        { pos: [0, -0.15, 0], rx: 0.042, ry: 0.050 },
        { pos: [0, -0.28, 0], rx: 0.030, ry: 0.034 }
      ], 9, 7, true),

      lowerLeg: buildLoftGeometry([
        { pos: [0, 0.01, 0], rx: 0.028, ry: 0.032 },
        { pos: [0, -0.16, -0.02], rx: 0.023, ry: 0.026 },
        { pos: [0, -0.26, -0.05], rx: 0.032, ry: 0.024 } // Wolf paw
      ], 8, 6, true),

      eye: new THREE.SphereGeometry(0.021, 8, 8)
    };
  }

  _buildWolfInstance({ role, scale, baseSide, phaseOffset }) {
    const root = new THREE.Group();
    root.visible = false;
    root.scale.setScalar(scale);
    this.scene.add(root);

    const bodyGroup = new THREE.Group();
    bodyGroup.position.set(0, 0.54, 0);
    root.add(bodyGroup);

    const rearPivot = new THREE.Group();
    rearPivot.add(new THREE.Mesh(this.geos.rearBody, this.mats.darkFur));
    bodyGroup.add(rearPivot);

    const frontPivot = new THREE.Group();
    frontPivot.add(new THREE.Mesh(this.geos.frontRuff, role === 'alpha' ? this.mats.darkFur : this.mats.greyRuff));
    bodyGroup.add(frontPivot);

    const headPivot = new THREE.Group();
    headPivot.position.set(0, 0.09, -0.39);
    headPivot.add(new THREE.Mesh(this.geos.head, this.mats.greyRuff));
    const jaw = new THREE.Mesh(this.geos.lowerJaw, this.mats.muzzle);
    headPivot.add(jaw);

    for (const s of [-1, 1]) {
      const ear = new THREE.Mesh(this.geos.ear, this.mats.darkFur);
      ear.position.set(s * 0.074, 0.075, 0.0);
      ear.rotation.set(0.24, 0, -s * 0.22);
      headPivot.add(ear);

      const eye = new THREE.Mesh(this.geos.eye, this.mats.amberEye);
      eye.position.set(s * 0.068, 0.032, -0.145);
      eye.userData.noShadow = true;
      headPivot.add(eye);
    }
    frontPivot.add(headPivot);

    const tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0.05, 0.49);
    tailPivot.add(new THREE.Mesh(this.geos.tail, this.mats.darkFur));
    rearPivot.add(tailPivot);

    const legs = {};
    for (const [k, s] of [['FL', -1], ['FR', 1]]) {
      const upper = new THREE.Group();
      upper.position.set(s * 0.115, -0.04, -0.28);
      upper.add(new THREE.Mesh(this.geos.upperLeg, this.mats.greyRuff));
      const lower = new THREE.Group();
      lower.position.set(0, -0.27, 0);
      lower.add(new THREE.Mesh(this.geos.lowerLeg, this.mats.darkFur));
      upper.add(lower);
      frontPivot.add(upper);
      legs[k] = { isFore: true, upper, lower };
    }

    for (const [k, s] of [['HL', -1], ['HR', 1]]) {
      const upper = new THREE.Group();
      upper.position.set(s * 0.11, -0.02, 0.36);
      upper.add(new THREE.Mesh(this.geos.upperLeg, this.mats.darkFur));
      const lower = new THREE.Group();
      lower.position.set(0, -0.27, 0);
      lower.add(new THREE.Mesh(this.geos.lowerLeg, this.mats.darkFur));
      upper.add(lower);
      rearPivot.add(upper);
      legs[k] = { isFore: false, upper, lower };
    }

    root.traverse((obj) => {
      if (obj.isMesh && !obj.userData.noShadow) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });

    return {
      role,
      scale,
      baseSide,
      phase: phaseOffset,
      root,
      bodyGroup,
      rearPivot,
      frontPivot,
      headPivot,
      jaw,
      tailPivot,
      legs,
      x: 0,
      y: 0,
      z: 0,
      heading: 0,
      curSideOffset: baseSide * 12.0,
      curBehindOffset: 16.0,
      particleTimer: Math.random() * 0.25
    };
  }

  // Triggered when rider leaps across the high Daredevil Ridge Gorge!
  registerDaredevilGorgeLeap() {
    if (this.phase !== 'pursuit' && this.phase !== 'warning') return false;
    this.packGap = Math.min(26.5, this.packGap + 9.0);
    this.escapeProgress = Math.min(1.0, this.escapeProgress + 0.35);
    this.statusNotice = 'Gorge Leaped! Wolves Shaken!';
    this.statusNoticeTimer = 2.4;
    return true;
  }

  // Triggered when rider cleanly leaps over an obstacle during an active chase!
  registerCleanJump(obstacleCleared = false) {
    if (this.phase !== 'pursuit' && this.phase !== 'warning') return false;
    const bonusGap = obstacleCleared ? 3.8 : 2.1;
    const bonusEsc = obstacleCleared ? 0.13 : 0.06;
    this.packGap = Math.min(26.0, this.packGap + bonusGap);
    this.escapeProgress = Math.min(1.0, this.escapeProgress + bonusEsc);
    if (obstacleCleared) {
      this.statusNotice = 'Clean Leap! +Gap & Stamina';
      this.statusNoticeTimer = 1.9;
    }
    return true;
  }

  registerPlayerStumble() {
    if (this.phase === 'pursuit') {
      // Stumbling lets the pack surge aggressively closer!
      this.packGap = Math.max(2.1, this.packGap - 4.2);
      this.audio.playOneShot('wolf_snarl', 0.85, 0.96 + Math.random() * 0.1);
    }
  }

  _beginWarning(player, isNight) {
    this.phase = 'warning';
    this.phaseTimer = 2.8;
    this.packGap = 13.5;
    this.escapeProgress = 0.0;
    this.heelNipTimer = 0.0;
    this.statusNotice = '';
    this.statusNoticeTimer = 0;

    // Position wolves out in the left/right forest treeline ready to converge onto the trail
    const backX = Math.sin(player.heading);
    const backZ = Math.cos(player.heading);
    const rightX = Math.cos(player.heading);
    const rightZ = -Math.sin(player.heading);

    for (const w of this.wolves) {
      const emergeSide = w.baseSide === 0 ? (Math.random() < 0.5 ? -8.5 : 8.5) : w.baseSide * 13.5;
      w.curSideOffset = emergeSide;
      w.curBehindOffset = 13.0 + Math.random() * 4.0;
      w.x = player.x + backX * w.curBehindOffset + rightX * w.curSideOffset;
      w.z = player.z + backZ * w.curBehindOffset + rightZ * w.curSideOffset;
      w.y = getTerrainHeight(w.x, w.z);
      w.heading = player.heading;
      w.root.visible = true;
    }

    this.audio.playOneShot('wolf_howl', 0.88, isNight ? 0.96 : 1.02);
    if (this._snortTimer) clearTimeout(this._snortTimer);
    this._snortTimer = setTimeout(() => {
      this._snortTimer = null;
      if (this.phase === 'warning' || this.phase === 'pursuit') {
        this.audio.playOneShot('horse_snort', 0.72, 1.08);
      }
    }, 650);

    this.onEvent({ type: 'chase_warning', isNight });
  }

  _completeEscape() {
    this.phase = 'escaped';
    this.phaseTimer = 3.6;
    this.chasesOutrun += 1;
    this.dangerLevel = 0;
    this.audio.playOneShot('wolf_howl', 0.52, 0.88);
    this.onEvent({ type: 'chase_escaped', count: this.chasesOutrun });
  }

  update(dt, elapsed, player, nightFactor, biomeWeights, activeBranch = 'main', wildernessTier = 1) {
    if (this.statusNoticeTimer > 0) {
      this.statusNoticeTimer = Math.max(0, this.statusNoticeTimer - dt);
      if (this.statusNoticeTimer === 0) this.statusNotice = '';
    }

    const isNight = nightFactor > 0.35;
    const tierLevel = Math.max(0, wildernessTier - 1);

    // 1. State Machine Transitions
    if (!player.started || player.gameOver) {
      return this._getHudSnapshot(isNight);
    }

    if (this.phase === 'calm') {
      this.dangerLevel = lerp(this.dangerLevel, 0, Math.min(1, dt * 3));
      this.cooldownTimer -= dt * (isNight ? 1.45 : 1.0) * (1.0 + Math.min(tierLevel, 5) * 0.1);

      const readyFirst = !this.firstChaseTriggered && (player.distanceTraveled >= 210 || (isNight && player.distanceTraveled >= 90));
      const readyNext = this.firstChaseTriggered && this.cooldownTimer <= 0 && player.speed > 5.0;

      if (readyFirst || readyNext) {
        this.firstChaseTriggered = true;
        this._beginWarning(player, isNight);
      }
      return this._getHudSnapshot(isNight);
    }

    if (this.phase === 'warning') {
      this.phaseTimer -= dt;
      this.dangerLevel = lerp(this.dangerLevel, 0.32, Math.min(1, dt * 2.5));
      if (this.phaseTimer <= 0) {
        this.phase = 'pursuit';
        this.snarlCooldown = 0.6;
        this.audio.playOneShot('wolf_snarl', 0.78, 1.0);
        this.onEvent({ type: 'chase_started', isNight });
      }
    } else if (this.phase === 'pursuit') {
      // Wolf pack pursuit speed scales up with Nightfall AND Wilderness Tier!
      const tierSpeedBonus = Math.min(tierLevel, 5) * 0.45;
      const packBaseSpeed =
        (isNight ? 18.6 : 17.6) +
        tierSpeedBonus +
        biomeWeights.w0 * 0.4 +
        Math.sin(elapsed * 0.9) * 0.55;
      const relDelta = player.speed - packBaseSpeed; // + = pulling away, - = wolves closing in!

      this.packGap = clamp(this.packGap + relDelta * dt * 0.88, 1.55, 26.5);

      // Escape progress fills steadily while keeping wolves at bay, and faster on the narrow Daredevil Ridge!
      const ridgeMult = activeBranch === 'daredevil' ? 1.22 : 1.0;
      const survivalRate =
        this.packGap > 3.0
          ? (1.0 / 25.0) * lerp(0.7, 1.65, smoothstep(6.0, 20.0, this.packGap)) * ridgeMult
          : 0.008;
      this.escapeProgress = clamp(this.escapeProgress + survivalRate * dt, 0, 1);

      this.dangerLevel = 1.0 - smoothstep(2.0, 13.5, this.packGap);

      // Periodic close-range wolf snarls & hunting pants as they close within 8.5m
      if (this.packGap < 8.8) {
        this.snarlCooldown -= dt;
        if (this.snarlCooldown <= 0) {
          this.snarlCooldown = lerp(1.35, 3.1, clamp((this.packGap - 2.0) / 7.0, 0, 1));
          const vol = lerp(0.86, 0.36, clamp((this.packGap - 2.0) / 7.0, 0, 1));
          this.audio.playOneShot('wolf_snarl', vol, 0.92 + Math.random() * 0.16);
        }
      }

      // Heel-Nip consequence if wolves stay locked at <= 2.0m!
      if (this.packGap <= 2.05 && !player.isAirborne) {
        this.heelNipTimer += dt;
        if (this.heelNipTimer >= 1.05) {
          this.heelNipTimer = 0;
          this.packGap = 6.2; // Panicked horse bolts ahead slightly!
          this.escapeProgress = Math.max(0, this.escapeProgress - 0.20);
          this.statusNotice = 'Wolves Nipped! Spur Faster!';
          this.statusNoticeTimer = 2.2;
          this.audio.playOneShot('wolf_snarl', 0.95, 1.06);
          this.audio.playOneShot('horse_snort', 0.88, 1.14);
          this.onEvent({ type: 'wolf_nip' });
        }
      } else {
        this.heelNipTimer = Math.max(0, this.heelNipTimer - dt * 1.5);
      }

      // Victory condition: full escape progress OR decisive 25m breakaway!
      if (this.escapeProgress >= 1.0 || this.packGap >= 25.0) {
        this._completeEscape();
      }
    } else if (this.phase === 'escaped') {
      this.phaseTimer -= dt;
      this.packGap += 12.0 * dt;
      this.dangerLevel = lerp(this.dangerLevel, 0, Math.min(1, dt * 4));
      if (this.phaseTimer <= 0) {
        this.phase = 'calm';
        this.cooldownTimer = Math.max(13.0, 28.0 - tierLevel * 3.5) + Math.random() * 8.0;
        for (const w of this.wolves) w.root.visible = false;
      }
    }

    // 2. Update 3D Articulated Wolf Positions & Rotary Bounding Gallop Kinematics
    this._updateWolves3D(dt, elapsed, player);

    return this._getHudSnapshot(isNight);
  }

  _updateWolves3D(dt, elapsed, player) {
    const backX = Math.sin(player.heading);
    const backZ = Math.cos(player.heading);
    const rightX = Math.cos(player.heading);
    const rightZ = -Math.sin(player.heading);

    for (let i = 0; i < this.wolves.length; i++) {
      const w = this.wolves[i];
      if (!w.root.visible) continue;

      // Map logical packGap to dramatic on-screen chase framing:
      // Chase camera is ~5.6m behind horse. When packGap < 11m, flanker wolves surge into
      // 0.7m..4.4m behind the horse (±1.65m..2.75m sideways) so they bound VISIBLY right beside
      // the horse inside the camera's field of view, lit by the saddle lantern!
      let targetBehind;
      let targetSide;

      if (this.phase === 'escaped') {
        targetBehind = 9.0 + (3.6 - this.phaseTimer) * 6.5;
        targetSide = (w.baseSide === 0 ? 1.2 : w.baseSide) * (6.0 + (3.6 - this.phaseTimer) * 4.5);
      } else if (this.phase === 'warning') {
        const converge = 1.0 - clamp(this.phaseTimer / 2.8, 0, 1);
        targetBehind = lerp(11.5, 4.6, converge) + (w.role === 'alpha' ? 0.6 : 0);
        targetSide = w.baseSide === 0
          ? Math.sin(elapsed * 2.0) * 1.1
          : w.baseSide * lerp(10.5, 2.5, converge);
      } else {
        // Active pursuit: close in smoothly as packGap shrinks from 15m -> 1.6m
        const closeness = 1.0 - clamp((this.packGap - 1.6) / 13.5, 0, 1); // 0 far .. 1 right on heels!
        const weave = Math.sin(elapsed * (2.1 + i * 0.45) + i * 2.1) * 0.42;

        if (w.role === 'alpha') {
          // Alpha hunts directly in the horse's wake (2.0m..6.8m behind horse)
          targetBehind = lerp(6.8, 1.95, closeness);
          targetSide = weave * 0.95;
        } else {
          // Flankers surge forward along the left & right edges of the horse (0.65m..5.4m behind, ±1.55..2.85m wide!)
          targetBehind = lerp(5.6, 0.72, closeness) + (i === 1 ? 0.25 : 0.0);
          targetSide = w.baseSide * lerp(3.1, 1.62, closeness) + weave * 0.45;
        }
      }

      w.curBehindOffset = lerp(w.curBehindOffset, targetBehind, Math.min(1, dt * 4.8));
      w.curSideOffset = lerp(w.curSideOffset, targetSide, Math.min(1, dt * 4.2));

      const desiredX = player.x + backX * w.curBehindOffset + rightX * w.curSideOffset;
      const desiredZ = player.z + backZ * w.curBehindOffset + rightZ * w.curSideOffset;

      const prevX = w.x;
      const prevZ = w.z;
      w.x = lerp(w.x, desiredX, Math.min(1, dt * 11.0));
      w.z = lerp(w.z, desiredZ, Math.min(1, dt * 11.0));

      const groundY = getTerrainHeight(w.x, w.z);
      const aheadY = getTerrainHeight(w.x - backX * 0.9, w.z - backZ * 0.9);
      const slopePitch = Math.atan2(aheadY - groundY, 0.9);
      w.y = groundY;

      const moveDx = w.x - prevX;
      const moveDz = w.z - prevZ;
      if (moveDx * moveDx + moveDz * moveDz > 0.0004) {
        const moveHeading = Math.atan2(-moveDx, -moveDz);
        let hDiff = moveHeading - w.heading;
        while (hDiff > Math.PI) hDiff -= Math.PI * 2;
        while (hDiff < -Math.PI) hDiff += Math.PI * 2;
        w.heading += hDiff * Math.min(1, dt * 10.0);
      } else {
        w.heading = player.heading;
      }

      w.root.position.set(w.x, w.y, w.z);
      w.root.rotation.y = w.heading;

      // Aggressive Rotary Wolf Bounding Animation (~3.9 Hz)
      const wolfFreq = 3.55 + clamp(player.speed / 24.0, 0, 1.2) * 0.85;
      w.phase = (w.phase + dt * wolfFreq) % 1.0;
      const p = w.phase;
      const twoPi = Math.PI * 2.0;

      const boundBounce = Math.max(0, Math.sin((p - 0.15) * twoPi)) * 0.095;
      const spineWave = Math.sin((p - 0.05) * twoPi);

      w.bodyGroup.position.y = 0.52 + boundBounce;
      w.bodyGroup.rotation.x = slopePitch + Math.cos((p - 0.15) * twoPi) * 0.11;

      w.rearPivot.rotation.x = -spineWave * 0.16;
      w.frontPivot.rotation.x = spineWave * 0.18;

      // Head focused intently up at the horse & rider; jaws snapping during close pursuit!
      w.headPivot.rotation.x = -spineWave * 0.12 + 0.08;
      const lookInward = clamp(-w.curSideOffset * 0.12, -0.32, 0.32);
      w.headPivot.rotation.y = lookInward;
      w.jaw.rotation.x = -0.14 - Math.max(0, Math.sin(elapsed * 11.0 + i * 2.0)) * (0.12 + this.dangerLevel * 0.18);

      // Streaming wolf tail
      w.tailPivot.rotation.x = -0.82 + spineWave * 0.16;
      w.tailPivot.rotation.z = Math.sin(elapsed * 8.0 + i) * 0.12;

      // 4-Leg Rotary Bounding Footfalls
      const legOffsets = { FL: 0.0, FR: 0.13, HR: 0.50, HL: 0.63 };
      for (const [key, off] of Object.entries(legOffsets)) {
        const leg = w.legs[key];
        const lp = ((p - off) % 1.0 + 1.0) % 1.0;
        if (lp < 0.36) {
          const u = lp / 0.36;
          leg.upper.rotation.x = lerp(0.88, -0.98, u);
          leg.lower.rotation.x = Math.sin(u * Math.PI) * (leg.isFore ? -0.15 : 0.18);
        } else {
          const u = (lp - 0.36) / 0.64;
          const s = 0.5 - 0.5 * Math.cos(u * Math.PI);
          leg.upper.rotation.x = lerp(-0.98, 0.88, s);
          const fold = Math.sin(u * Math.PI) * 0.95;
          leg.lower.rotation.x = leg.isFore ? -fold : fold * 0.85;
        }
      }

      // Kick up mud/snow/gravel spray from close bounding wolves!
      if (w.curBehindOffset < 7.5 && this.hoofParticles) {
        w.particleTimer -= dt;
        if (w.particleTimer <= 0) {
          w.particleTimer = 0.16 + Math.random() * 0.12;
          const tInfo = getTerrainInfo(w.x, w.z);
          const surf = tInfo.bw.w3 > 0.5 ? 'snow' : tInfo.bw.w0 > 0.5 ? 'mud' : 'gravel';
          this._pawPosTmp.set(w.x, w.y, w.z);
          this.hoofParticles.spawnBurst(this._pawPosTmp, w.heading, 16.0, surf, 3, 0.65);
        }
      }
    }
  }

  _getHudSnapshot(isNight) {
    return {
      active: this.phase !== 'calm',
      phase: this.phase,
      isNight,
      gapMeters: Math.round(this.packGap),
      escapeProgress: this.escapeProgress,
      dangerLevel: this.dangerLevel,
      chasesOutrun: this.chasesOutrun,
      notice: this.statusNotice
    };
  }
}
