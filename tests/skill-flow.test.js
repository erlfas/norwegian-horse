import test from 'node:test';
import assert from 'node:assert/strict';
import { SkillFlowSystem, FLOW_CONFIG } from '../src/gameplay/SkillFlowSystem.js';
import { NordicVignetteGradeShader } from '../src/materials/shaders.js';
import { NordicAudioEngine } from '../src/audio/NordicAudioEngine.js';

test('SkillFlowSystem: Perfect Leap vs. Clean Leap vs. unconfirmed empty jump', () => {
  const events = [];
  const flow = new SkillFlowSystem((evt) => events.push(evt));

  const player = { x: 0, y: 0, z: 0, heading: 0, speed: 18, started: true, isAirborne: false };
  const perfectLog = [{ kind: 'log', x: 0, z: -3.2, yaw: 0, halfWidth: 2.8 }];

  // 1. Jumping near an obstacle WITHOUT actually clearing it awards zero reward (anti-cheese guard)
  assert.equal(flow.onJumpTakeoff(player, perfectLog, []), 'perfect');
  const unconfirmed = flow.onJumpLanding();
  assert.equal(unconfirmed.quality, 'none');
  assert.equal(unconfirmed.staminaBonus, 0);
  assert.equal(flow.multiplier, 1);

  // 2. Timed takeoff inside [1.1 m, 5.0 m] + mid-air obstacle clearance -> Perfect Leap!
  assert.equal(flow.onJumpTakeoff(player, perfectLog, []), 'perfect');
  flow.confirmObstacleCleared();
  const perfectRes = flow.onJumpLanding();
  assert.equal(perfectRes.quality, 'perfect');
  assert.equal(perfectRes.staminaBonus, 0.24);
  assert.ok(perfectRes.speedBonus >= 3.4);
  assert.ok(perfectRes.wolfGapBonus >= 1.6);
  assert.ok(perfectRes.points > 0);
  assert.equal(flow.multiplier, 2);
  assert.equal(flow.landingFlash, 1.0);
  assert.equal(events.at(-1).type, 'perfect');

  // 3. Earlier takeoff inside (5.0 m, 8.6 m] + clearance -> Clean Leap
  const earlyStream = [{ kind: 'stream_jump', x: 0.4, z: -6.8, yaw: 0, halfWidth: 3.2 }];
  assert.equal(flow.onJumpTakeoff(player, earlyStream, []), 'clean');
  flow.confirmObstacleCleared();
  const cleanRes = flow.onJumpLanding();
  assert.equal(cleanRes.quality, 'clean');
  assert.equal(cleanRes.staminaBonus, 0.15);
  assert.equal(cleanRes.speedBonus, 2.0);
  assert.equal(flow.multiplier, 3); // streak = 2 + 1 = 3 -> x3 Flow

  // 4. Daredevil Ridge Broken Timber Bridge Gorge leap -> elevated Perfect Gorge Leap reward
  const gorgePlayer = { x: 8.1, y: 4.5, z: -197.6, heading: 0, speed: 22, started: true };
  const gorgeZones = [{ kind: 'daredevil_gorge', x: 8.0, halfWidth: 3.0, zLaunch: -200.0 }];
  assert.equal(flow.onJumpTakeoff(gorgePlayer, [], gorgeZones), 'perfect');
  flow.confirmDaredevilGorgeCleared();
  const gorgeRes = flow.onJumpLanding();
  assert.equal(gorgeRes.quality, 'perfect');
  assert.equal(gorgeRes.staminaBonus, 0.28);
  assert.ok(gorgeRes.speedBonus >= 3.8);
  assert.ok(gorgeRes.wolfGapBonus >= 2.5);
  assert.equal(flow.multiplier, 4); // streak = 3 + 2 = 5 -> x4 Flow
});

test('SkillFlowSystem: high-speed Near-Miss stereo side, speed threshold, and spatial cooldown', () => {
  const flow = new SkillFlowSystem();
  const rightTree = { kind: 'tree', x: 1.55, z: -10.3, radius: 0.45 };
  const leftBoulder = { kind: 'boulder', x: -1.65, z: -10.2, radius: 0.5 };

  // Slow trot (< 12.2 m/s) must never trigger a near-miss
  const slowPlayer = {
    started: true,
    x: 0,
    z: -10.0,
    heading: 0,
    speed: 8.0,
    stumbleCooldown: 0
  };
  assert.equal(flow.evaluateNearMisses(1.0, slowPlayer, [rightTree]).triggered, false);

  // Fast gallop skimming right tree triggers right-side (+1) stereo near-miss
  const fastPlayer = { ...slowPlayer, speed: 18.8 };
  const hitRight = flow.evaluateNearMisses(2.0, fastPlayer, [rightTree]);
  assert.equal(hitRight.triggered, true);
  assert.equal(hitRight.side, 1);
  assert.equal(hitRight.obsKind, 'tree');
  assert.equal(hitRight.staminaBonus, 0.08);
  assert.ok(hitRight.speedBonus >= 1.1 && hitRight.speedBonus <= 1.8);
  assert.equal(flow.multiplier, 2);

  // Immediate re-evaluation on next frame against the same tree must be suppressed by spatial cooldown
  const duplicateCheck = flow.evaluateNearMisses(2.05, fastPlayer, [rightTree]);
  assert.equal(duplicateCheck.triggered, false);

  // Skimming a boulder on the left side immediately triggers left-side (-1) stereo near-miss
  const hitLeft = flow.evaluateNearMisses(2.1, fastPlayer, [rightTree, leftBoulder]);
  assert.equal(hitLeft.triggered, true);
  assert.equal(hitLeft.side, -1);
  assert.equal(hitLeft.obsKind, 'boulder');
});

test('SkillFlowSystem: x5 Flow scaling, passive gallop score, graceful timer step-down, and stumble break', () => {
  const events = [];
  const flow = new SkillFlowSystem((evt) => events.push(evt));
  const player = {
    started: true,
    x: 0,
    y: 0,
    z: 0,
    heading: 0,
    speed: 20.0,
    isSprinting: false,
    isAirborne: false,
    stumbleCooldown: 0
  };
  const log = [{ kind: 'log', x: 0, z: -2.8, yaw: 0, halfWidth: 2.8 }];

  // Build up to Max Flow (x5 requires streak >= 8 -> four Perfect Leaps of +2 steps each)
  for (let i = 0; i < 4; i++) {
    flow.onJumpTakeoff(player, log, []);
    flow.confirmObstacleCleared();
    flow.onJumpLanding();
  }

  assert.equal(flow.multiplier, FLOW_CONFIG.MAX_MULTIPLIER);
  assert.ok(Math.abs(flow.getFlowSpeedMultiplier() - 1.1) < 1e-6);
  assert.ok(Math.abs(flow.getFlowStaminaRegenMultiplier() - 1.32) < 1e-6);

  const scoreBeforeCruise = flow.score;
  flow.update(0.5, player);
  assert.ok(flow.score > scoreBeforeCruise, 'Active Flow at high speed accrues continuous score');

  // Letting the combo window expire at x5 steps down gracefully by 1 tier (x5 -> x4), not straight to x1
  flow.update(12.0, { ...player, speed: 10.0 });
  assert.equal(flow.multiplier, 4);
  assert.ok(flow.comboTimer > 0);

  // Stumbling immediately shatters active Flow back to x1 and emits a broken event
  const broke = flow.onStumble();
  assert.equal(broke, true);
  assert.equal(flow.multiplier, 1);
  assert.equal(flow.streak, 0);
  assert.equal(flow.speedBoost, 0);
  assert.equal(events.at(-1).type, 'broken');
  assert.equal(events.at(-1).lostMultiplier, 4);
});

test('Skill Flow Shader & Procedural Audio Contracts: uFlowGlow uniform and safe headless audio methods', () => {
  assert.ok('uFlowGlow' in NordicVignetteGradeShader.uniforms, 'Vignette grade shader exposes uFlowGlow');
  assert.equal(NordicVignetteGradeShader.uniforms.uFlowGlow.value, 0.0);
  assert.match(NordicVignetteGradeShader.fragmentShader, /uniform float uFlowGlow;/);

  // Verify procedural Doppler whoosh & modal chime methods exist and safely no-op before Web Audio unlock
  const engine = new NordicAudioEngine();
  assert.equal(typeof engine.playNearMissWhoosh, 'function');
  assert.equal(typeof engine.playSkillChime, 'function');
  assert.doesNotThrow(() => {
    engine.playNearMissWhoosh(0.85, 4, -1);
    engine.playSkillChime('perfect', 5);
    engine.playSkillChime('broken', 1);
  });
});
