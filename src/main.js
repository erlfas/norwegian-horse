import './styles.css';
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { WORLD_CONFIG, BIOMES, PACES, MAX_SPRINT_SPEED } from './config.js';
import {
  clamp,
  lerp,
  simplex,
  getActiveBranchTangentAngle,
  getForkStateAtZ,
  getTerrainInfo,
  getTerrainHeight
} from './math/terrain.js';
import { createProceduralTextures } from './materials/textures.js';
import { createHdrSanitizeMaterial, NordicVignetteGradeShader } from './materials/shaders.js';
import { WorldManager } from './world/WorldManager.js';
import { HoofTrackSystem } from './world/HoofTrackSystem.js';
import { HoofParticleSystem } from './world/HoofParticleSystem.js';
import { HorseAndRiderRig } from './entities/HorseAndRiderRig.js';
import { WolfPackSystem } from './entities/WolfPackSystem.js';
import { SkillFlowSystem } from './gameplay/SkillFlowSystem.js';
import { CourierRunSystem, COURIER_CONFIG } from './gameplay/CourierRunSystem.js';
import { WeatherAndSurfaceSystem } from './gameplay/WeatherAndSurfaceSystem.js';
import { resolveObstacleCollision } from './gameplay/RockCollisionPhysics.js';
import { NordicAtmosphere } from './atmosphere/NordicAtmosphere.js';
import { NordicAudioEngine } from './audio/NordicAudioEngine.js';

// Detect touch / smartphone hardware (e.g. Samsung Galaxy S25, iPhone, Android tablets)
const isTouchCapable =
  (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
  (typeof window !== 'undefined' && 'ontouchstart' in window) ||
  (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0);

const isMobileViewport = () => window.innerWidth <= 940 || window.innerHeight <= 540;
const isMobileDevice =
  isTouchCapable && (isMobileViewport() || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || ''));

const getViewportSize = () => ({
  width: Math.max(1, Math.floor(window.visualViewport ? window.visualViewport.width : window.innerWidth)),
  height: Math.max(1, Math.floor(window.visualViewport ? window.visualViewport.height : window.innerHeight))
});

// Crisp AMOLED pixel ratio cap (1.75 gives sharp detail on Galaxy S25 3x OLED at locked 60+ FPS)
const initialVp = getViewportSize();
const maxPixelRatio = isMobileDevice ? 1.75 : 2.0;

// Tactile Haptic Feedback (supported natively on Android Chrome / Samsung Galaxy S25)
function hapticPulse(pattern) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore on unsupported platforms
  }
}

const container = document.getElementById('game-canvas-container');
const renderer = new THREE.WebGLRenderer({
  antialias: !isMobileDevice,
  powerPreference: 'high-performance'
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPixelRatio));
renderer.setSize(initialVp.width, initialVp.height);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, initialVp.width / initialVp.height, 0.25, 620);

const hdrTarget = new THREE.WebGLRenderTarget(
  Math.floor(initialVp.width * renderer.getPixelRatio()),
  Math.floor(initialVp.height * renderer.getPixelRatio()),
  {
    type: THREE.HalfFloatType,
    samples: isMobileDevice ? 0 : 4
  }
);
const composer = new EffectComposer(renderer, hdrTarget);
composer.addPass(new RenderPass(scene, camera));

if (renderer.capabilities.isWebGL2) {
  composer.addPass(new ShaderPass(createHdrSanitizeMaterial()));
}

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(initialVp.width, initialVp.height),
  0.34,
  0.62,
  0.85
);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());

const gradePass = new ShaderPass(NordicVignetteGradeShader);
composer.addPass(gradePass);

const sharedUniforms = {
  uTime: { value: 0 },
  uCameraPos: { value: new THREE.Vector3() },
  uSunDir: { value: new THREE.Vector3(0.4, 0.3, -0.7).normalize() },
  uSunColor: { value: new THREE.Color(0xffb469) },
  uSkyTop: { value: new THREE.Color(0x234c8a) },
  uSkyHorizon: { value: new THREE.Color(0xe8964a) },
  uFogColor: { value: new THREE.Color(0xa6744c) },
  uFogDensity: { value: 0.0068 },
  uLanternPos: { value: new THREE.Vector3() },
  uLanternColor: { value: new THREE.Color(0xffa038) },
  uLanternIntensity: { value: 0 },
  uNightFactor: { value: 0 },
  uAuroraStrength: { value: 0 },
  uGodRayColor: { value: new THREE.Color(0xffb469) },
  uGodRayStrength: { value: 0.5 }
};

const textures = createProceduralTextures(renderer.capabilities.getMaxAnisotropy());
const world = new WorldManager(scene, textures, sharedUniforms);
const hoofTracks = new HoofTrackSystem(scene);
const hoofParticles = new HoofParticleSystem(scene);
const horseRig = new HorseAndRiderRig(scene, textures);
const atmosphere = new NordicAtmosphere(scene, renderer, sharedUniforms, { isMobile: isMobileDevice });

const ui = {
  overlay: document.getElementById('start-overlay'),
  startCtaText: document.getElementById('start-cta-text'),
  startKeysText: document.getElementById('start-keys-text'),
  distance: document.getElementById('hud-distance'),
  elevation: document.getElementById('hud-elevation'),
  flowScore: document.getElementById('hud-flow-score'),
  outrunBadge: document.getElementById('hud-outrun-badge'),
  courierHud: document.getElementById('courier-hud'),
  courierClock: document.getElementById('courier-clock'),
  courierNext: document.getElementById('courier-next'),
  courierTier: document.getElementById('courier-tier'),
  stabPips: [
    document.getElementById('stab-1'),
    document.getElementById('stab-2'),
    document.getElementById('stab-3')
  ],
  weatherHud: document.getElementById('weather-hud'),
  weatherLabel: document.getElementById('weather-label'),
  gameOverOverlay: document.getElementById('gameover-overlay'),
  goKicker: document.getElementById('go-kicker'),
  goBestBadge: document.getElementById('go-best-badge'),
  goTitle: document.getElementById('go-title'),
  goDist: document.getElementById('go-dist'),
  goDistBest: document.getElementById('go-dist-best'),
  goGates: document.getElementById('go-gates'),
  goTier: document.getElementById('go-tier'),
  goFlow: document.getElementById('go-flow'),
  goFlowPeak: document.getElementById('go-flow-peak'),
  goWolves: document.getElementById('go-wolves'),
  goGatesBest: document.getElementById('go-gates-best'),
  btnRestartRide: document.getElementById('btn-restart-ride'),
  goRestartHint: document.getElementById('go-restart-hint'),
  flowHud: document.getElementById('flow-hud'),
  flowMult: document.getElementById('flow-mult'),
  flowCallout: document.getElementById('flow-callout'),
  flowTimerFill: document.getElementById('flow-timer-fill'),
  chaseHud: document.getElementById('chase-hud'),
  chaseCard: document.getElementById('chase-card'),
  chaseTitle: document.getElementById('chase-title'),
  chaseGap: document.getElementById('chase-gap'),
  chaseBarFill: document.getElementById('chase-bar-fill'),
  chaseNotice: document.getElementById('chase-notice'),
  forkHud: document.getElementById('fork-hud'),
  forkLeft: document.getElementById('fork-left'),
  forkDivider: document.getElementById('fork-divider'),
  forkRight: document.getElementById('fork-right'),
  timeLabel: document.getElementById('hud-time'),
  celestialDot: document.getElementById('hud-celestial-dot'),
  btnTime: document.getElementById('btn-time'),
  btnMute: document.getElementById('btn-mute'),
  btnFullscreen: document.getElementById('btn-fullscreen'),
  audioDot: document.getElementById('hud-audio-dot'),
  audioLabel: document.getElementById('hud-audio-label'),
  pacePanel: document.getElementById('hud-pace-panel'),
  pace: document.getElementById('hud-pace'),
  speed: document.getElementById('hud-speed'),
  pips: [
    document.getElementById('pip-1'),
    document.getElementById('pip-2'),
    document.getElementById('pip-3'),
    document.getElementById('pip-4')
  ],
  gaitButtons: Array.from(document.querySelectorAll('.gait-seg')),
  staminaPct: document.getElementById('hud-stamina-pct'),
  staminaBar: document.getElementById('hud-stamina-bar'),
  biomeBanner: document.getElementById('biome-banner'),
  biomeKicker: document.getElementById('biome-kicker'),
  biomeTitle: document.getElementById('biome-title'),
  controlsHint: document.getElementById('hud-controls-hint'),
  touchCoach: document.getElementById('touch-coach'),
  reinPad: document.getElementById('touch-rein-pad'),
  reinArc: document.getElementById('touch-rein-arc'),
  reinKnob: document.getElementById('touch-rein-knob'),
  floatingRein: document.getElementById('floating-rein'),
  floatingReinFill: document.getElementById('floating-rein-fill'),
  floatingReinThumb: document.getElementById('floating-rein-thumb'),
  btnSprint: document.getElementById('btn-touch-sprint'),
  btnJump: document.getElementById('btn-touch-jump')
};

// Enable Fullscreen toggle button when supported by browser (e.g. Samsung Galaxy S25 Chrome / Samsung Internet)
const canFullscreen = Boolean(
  document.fullscreenEnabled || document.webkitFullscreenEnabled
);
if (canFullscreen) {
  document.body.classList.add('fullscreen-supported');
}

let touchModeActive = false;
function activateTouchMode() {
  if (touchModeActive) return;
  touchModeActive = true;
  document.body.classList.add('touch-enabled');
  if (ui.startCtaText) ui.startCtaText.textContent = 'Tap Anywhere to Ride';
  if (ui.startKeysText) {
    ui.startKeysText.textContent =
      'Slide Thumb Anywhere to Steer Reins  ·  Flick Up or Tap Jump  ·  Hold Sprint or Tap Gait';
  }
  if (ui.goRestartHint) {
    ui.goRestartHint.textContent = 'Tap Ride Again to Start a Fresh Dispatch';
  }
}

if (isTouchCapable) {
  activateTouchMode();
}

const audio = new NordicAudioEngine(({ muted, state }) => {
  ui.audioDot.classList.toggle('muted', muted);
  ui.audioDot.classList.toggle('loading', !muted && state === 'loading');
  if (muted) {
    ui.audioLabel.textContent = 'Muted';
  } else if (state === 'loading') {
    ui.audioLabel.textContent = 'Loading';
  } else {
    ui.audioLabel.textContent = 'Sound';
  }
});

let openJumpBonusCooldown = 0;
let flowPopTimeout = null;
let crashModalTimeout = null;
let gameOverAtMs = 0;
const _burstVecTmp = new THREE.Vector3();
const _playerVecTmp = new THREE.Vector3();
const _rigStateTmp = {
  x: 0,
  y: 0,
  z: 0,
  heading: 0,
  speed: 0,
  maxSprintSpeed: MAX_SPRINT_SPEED,
  turnRate: 0,
  isAirborne: false,
  airVelY: 0,
  terrainPitch: 0,
  stumbleShock: 0,
  isSprinting: false,
  crosswind: 0,
  getGroundY: getTerrainHeight
};

function getRunStats() {
  return {
    distance: player.distanceTraveled,
    flowScore: Math.floor(skillFlow.score),
    peakMultiplier: skillFlow.maxMultiplierReached,
    packsOutrun: wolfPack.chasesOutrun
  };
}

function presentGameOverModal(summary) {
  gameOverAtMs = performance.now();
  player.gameOver = true;
  resetAllHeldInputs();

  if (!ui.gameOverOverlay) return;
  const isTime = summary.reason === 'time_expired';
  const isRockCrush = summary.reason === 'rock_crush';
  if (ui.goKicker) {
    ui.goKicker.textContent = isRockCrush
      ? 'Crushed Against Granite'
      : isTime
        ? 'Nightfall Claimed the Dispatch'
        : 'Unseated in the Wilderness';
  }
  if (ui.goTitle) {
    ui.goTitle.textContent = isRockCrush
      ? 'Thrown From the Saddle'
      : isTime
        ? 'Time Expired'
        : 'Saddle Lost';
  }
  if (ui.goBestBadge) {
    ui.goBestBadge.hidden = !summary.isNewBestDistance;
  }
  if (ui.goDist) ui.goDist.textContent = `${summary.distance.toLocaleString()} m`;
  if (ui.goDistBest) ui.goDistBest.textContent = `Best: ${summary.bestDistance.toLocaleString()} m`;
  if (ui.goGates) ui.goGates.textContent = String(summary.checkpointsReached);
  if (ui.goTier) ui.goTier.textContent = `Wilderness Tier ${summary.tier}`;
  if (ui.goFlow) ui.goFlow.textContent = summary.flowScore.toLocaleString();
  if (ui.goFlowPeak) ui.goFlowPeak.textContent = `Peak ×${summary.peakMultiplier} Flow`;
  if (ui.goWolves) ui.goWolves.textContent = String(summary.packsOutrun);
  if (ui.goGatesBest) ui.goGatesBest.textContent = `Best Lodges: ${summary.bestCheckpoints}`;

  ui.gameOverOverlay.classList.remove('hidden');
}

const skillFlow = new SkillFlowSystem((evt) => {
  if (ui.flowHud && evt.type !== 'broken') {
    ui.flowHud.classList.remove('pop');
    void ui.flowHud.offsetWidth;
    ui.flowHud.classList.add('pop');
    if (flowPopTimeout) clearTimeout(flowPopTimeout);
    flowPopTimeout = setTimeout(() => ui.flowHud.classList.remove('pop'), 190);
  }
  if (evt.type === 'broken') {
    audio.playSkillChime('broken', 1);
  }
});

const courierRun = new CourierRunSystem((evt) => {
  if (evt.type === 'checkpoint_reached') {
    player.stamina = Math.min(1.0, player.stamina + 0.35);
    player.staminaExhausted = false;
    audio.playFjellstueHorn(evt.tier);
    hoofParticles.spawnBurst(
      _burstVecTmp.set(player.x, player.y + 0.15, player.z),
      player.heading,
      player.speed,
      'snow',
      20,
      1.5
    );
    hapticPulse([18, 28, 24, 28, 36]);
    showForkToast(
      `Fjellstue #${evt.checkpointsReached} Reached! +${evt.bonusSec}s · Wilderness Tier ${evt.tier}`,
      'reward-tint',
      3.4
    );
  } else if (evt.type === 'urgent_tick') {
    audio.playUrgentPulse(evt.critical);
    if (evt.critical) hapticPulse(12);
  } else if (evt.type === 'stability_damaged') {
    hapticPulse([38, 24, 48]);
  } else if (evt.type === 'game_over') {
    if (crashModalTimeout) {
      clearTimeout(crashModalTimeout);
      crashModalTimeout = null;
    }
    if (evt.reason === 'rock_crush') {
      // Lock controls immediately so player watches the horse crumple and rider fly over the boulder for 1.0s!
      gameOverAtMs = performance.now();
      player.gameOver = true;
      resetAllHeldInputs();
      crashModalTimeout = setTimeout(() => {
        crashModalTimeout = null;
        if (player.gameOver) presentGameOverModal(evt.summary);
      }, 1020);
    } else {
      audio.playSkillChime('broken', 1);
      hapticPulse([55, 40, 75]);
      presentGameOverModal(evt.summary);
    }
  }
});

const weatherSystem = new WeatherAndSurfaceSystem((evt) => {
  if (evt.type === 'blizzard_warning') {
    const dirLabel = evt.windSign > 0 ? 'Crosswind ▶' : '◀ Crosswind';
    showForkToast(`❄ Highland Blizzard Rolling In · Counter-Steer ${dirLabel}`, 'safe-tint', 2.8);
    hapticPulse([12, 30, 16]);
  }
});

const wolfPack = new WolfPackSystem(scene, textures, audio, hoofParticles, (evt) => {
  if (evt.type === 'chase_warning') {
    hapticPulse([22, 40, 35]);
    // Hide biome banner temporarily so chase warning takes clean focus
    if (ui.biomeBanner) ui.biomeBanner.classList.remove('visible');
  } else if (evt.type === 'chase_started') {
    // Auto-step up from Walk/Trot to at least Canter when wolves charge!
    if (player.paceIndex < 2) setPaceIndex(2);
    hapticPulse([18, 25, 28]);
  } else if (evt.type === 'wolf_nip') {
    // Panicked adrenaline horse bolt when nipped at the heels + erodes 1 Saddle Stability!
    player.stamina = Math.max(0.08, player.stamina - 0.30);
    player.speed = Math.max(player.speed, 22.8);
    player.stumbleShock = 0.85;
    camState.shakeTrauma = Math.min(1.0, camState.shakeTrauma + 0.78);
    camState.dipVel -= 2.6;
    hapticPulse([45, 30, 55]);
    skillFlow.onStumble();
    courierRun.damageStability('wolf_nip', getRunStats());
  } else if (evt.type === 'chase_escaped') {
    // Reward: Full 100% golden stamina surge + 1 Saddle Stability restored on outrunning the pack!
    player.stamina = 1.0;
    player.staminaExhausted = false;
    courierRun.restoreStability(1);
    hapticPulse([14, 30, 22, 30, 28]);
    if (ui.outrunBadge) {
      ui.outrunBadge.hidden = false;
      ui.outrunBadge.textContent = `${evt.count} Outrun`;
    }
  }
});

const startY = getTerrainHeight(0, 0);
const player = {
  started: false,
  gameOver: false,
  x: 0,
  y: startY,
  z: 0,
  prevX: 0,
  prevZ: 0,
  heading: 0,
  moveHeading: 0,
  turnRate: 0,
  paceIndex: 2, // Brisk Canter by default
  speed: 0,
  stamina: 1.0,
  staminaExhausted: false,
  isSprinting: false,
  isAirborne: false,
  airVelY: 0,
  terrainPitch: 0,
  stumbleCooldown: 0,
  stumbleShock: 0,
  rawDistance: 0,
  bonusDistance: 0,
  distanceTraveled: 0,
  ridgesCleared: 0,
  currentBiomeId: -1
};

const claimedSprings = new Set();
const resolvedGorges = new Set();
const forkToast = {
  text: '',
  tone: 'reward-tint',
  timer: 0
};

function showForkToast(text, tone = 'reward-tint', duration = 2.7) {
  forkToast.text = text;
  forkToast.tone = tone;
  forkToast.timer = duration;
}

const camState = {
  pos: new THREE.Vector3(0, startY + 3.4, 6.2),
  vel: new THREE.Vector3(),
  look: new THREE.Vector3(0, startY + 1.8, -6.0),
  fov: 62,
  dipOffset: 0,
  dipVel: 0,
  shakeTrauma: 0
};

const keys = {
  left: false,
  right: false,
  up: false,
  down: false,
  keySprint: false,
  touchSprint: false,
  timeHeld: false
};

// "Reins & Spur" Smartphone Touch State
// Features Dynamic Chasing-Anchor steering, mid-steer Flick-Up Jump, Flick-Down Slow, and Double-Tap-Hold Sprint!
const reinState = {
  active: false,
  pointerId: null,
  fromPad: false,
  anchorX: 0,
  anchorY: 0,
  maxRadius: 54,     // ~13.5mm comfortable thumb glide on Galaxy S25 screen
  steer: 0,          // +1 = turn left, -1 = turn right
  oneHandSprint: false,
  samples: [],       // Rolling 120ms touch trajectory for crisp upward/downward flick detection
  flickCooldown: 0,
  lastTapTime: 0,
  lastTapX: 0,
  lastTapY: 0,
  hasSteered: false,
  hasJumped: false,
  coachDismissed: false
};

const sprintPointers = new Set();
let paceHoldTimer = 0;
let timePressStart = 0;
let timePointerId = null;
let biomeBannerTimeout = null;
let coachAutoTimer = null;

function dismissTouchCoach() {
  if (reinState.coachDismissed) return;
  reinState.coachDismissed = true;
  if (ui.touchCoach) ui.touchCoach.classList.add('dismissed');
}

function checkCoachProgress() {
  if (reinState.hasSteered && reinState.hasJumped && !reinState.coachDismissed) {
    setTimeout(dismissTouchCoach, 1600);
  }
}

function setPaceIndex(newIdx, withHaptic = false) {
  const clamped = clamp(newIdx, 0, PACES.length - 1);
  if (clamped !== player.paceIndex) {
    player.paceIndex = clamped;
    if (withHaptic) hapticPulse(10);
  }
}

function showBiomeAnnouncement(biomeId) {
  const b = BIOMES[biomeId];
  if (!b) return;
  ui.biomeKicker.textContent = b.kicker;
  ui.biomeTitle.textContent = b.name;
  ui.biomeBanner.classList.add('visible');
  if (biomeBannerTimeout) clearTimeout(biomeBannerTimeout);
  biomeBannerTimeout = setTimeout(() => {
    ui.biomeBanner.classList.remove('visible');
  }, 4300);
}

function beginRide() {
  if (!player.started) {
    player.started = true;
    document.body.classList.add('ride-active');
    ui.overlay.classList.add('hidden');
    showBiomeAnnouncement(0);
    player.currentBiomeId = 0;
    setTimeout(() => {
      if (ui.controlsHint) ui.controlsHint.style.opacity = '0.42';
    }, 9000);
    if (!coachAutoTimer) {
      coachAutoTimer = setTimeout(dismissTouchCoach, 11000);
    }
  }
  audio.unlock();
}

function restartRide() {
  if (performance.now() - gameOverAtMs < 420) return;

  if (crashModalTimeout) {
    clearTimeout(crashModalTimeout);
    crashModalTimeout = null;
  }
  resetAllHeldInputs();
  claimedSprings.clear();
  resolvedGorges.clear();
  forkToast.timer = 0;
  forkToast.text = '';
  openJumpBonusCooldown = 0;

  const y0 = getTerrainHeight(0, 0);
  player.started = true;
  player.gameOver = false;
  player.x = 0;
  player.y = y0;
  player.z = 0;
  player.prevX = 0;
  player.prevZ = 0;
  player.heading = 0;
  player.moveHeading = 0;
  player.turnRate = 0;
  player.paceIndex = 2;
  player.speed = 0;
  player.stamina = 1.0;
  player.staminaExhausted = false;
  player.isSprinting = false;
  player.isAirborne = false;
  player.airVelY = 0;
  player.terrainPitch = 0;
  player.stumbleCooldown = 0;
  player.stumbleShock = 0;
  player.rawDistance = 0;
  player.bonusDistance = 0;
  player.distanceTraveled = 0;
  player.ridgesCleared = 0;
  player.currentBiomeId = 0;

  courierRun.reset();
  weatherSystem.reset();
  skillFlow.reset();
  wolfPack.reset();
  horseRig.resetCrashState();
  hoofTracks.reset();
  hoofParticles.reset();
  world.resetObstructionFlags();
  world.update(0, 0, sharedUniforms.uSunDir.value);

  camState.pos.set(0, y0 + 3.4, 6.2);
  camState.vel.set(0, 0, 0);
  camState.look.set(0, y0 + 1.8, -6.0);
  camState.dipOffset = 0;
  camState.dipVel = 0;
  camState.shakeTrauma = 0;

  if (ui.flowScore) {
    ui.flowScore.hidden = true;
    ui.flowScore.textContent = '0 Flow';
  }
  if (ui.outrunBadge) {
    ui.outrunBadge.hidden = true;
    ui.outrunBadge.textContent = '0 Outrun';
  }
  if (ui.flowHud) ui.flowHud.classList.remove('visible', 'pop', 'broken', 'max-flow');
  if (ui.weatherHud) ui.weatherHud.classList.remove('visible', 'storm', 'ice', 'bog');
  if (ui.chaseHud) ui.chaseHud.classList.remove('visible');
  if (ui.forkHud) ui.forkHud.classList.remove('visible');
  if (ui.gameOverOverlay) ui.gameOverOverlay.classList.add('hidden');

  audio.unlock();
  showBiomeAnnouncement(0);
  hapticPulse(14);
}

if (ui.btnRestartRide) {
  ui.btnRestartRide.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') activateTouchMode();
    e.preventDefault();
    e.stopPropagation();
    restartRide();
  });
  ui.btnRestartRide.addEventListener('click', (e) => {
    e.preventDefault();
    restartRide();
  });
}
if (ui.gameOverOverlay) {
  ui.gameOverOverlay.addEventListener('pointerdown', (e) => {
    if (e.target === ui.gameOverOverlay) {
      if (e.pointerType === 'touch') activateTouchMode();
      e.preventDefault();
      restartRide();
    }
  });
}

// Start Overlay
ui.overlay.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') activateTouchMode();
  e.preventDefault();
  beginRide();
});
ui.overlay.addEventListener('click', () => beginRide());

// Mute Button
ui.btnMute.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') activateTouchMode();
  e.preventDefault();
  e.stopPropagation();
  audio.unlock();
  audio.toggleMute();
  hapticPulse(8);
});

// Fullscreen Button (hides mobile browser chrome on Galaxy S25 / Android!)
if (ui.btnFullscreen) {
  ui.btnFullscreen.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') activateTouchMode();
    e.preventDefault();
    e.stopPropagation();
    const docEl = document.documentElement;
    const isFs = document.fullscreenElement || document.webkitFullscreenElement;
    if (!isFs) {
      if (docEl.requestFullscreen) docEl.requestFullscreen().catch(() => {});
      else if (docEl.webkitRequestFullscreen) docEl.webkitRequestFullscreen();
    } else {
      if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    }
    hapticPulse(8);
  });
}

// Time Pill: Tap to advance phase, or Press-and-Hold to fast-forward sky continuously
ui.btnTime.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') activateTouchMode();
  e.preventDefault();
  e.stopPropagation();
  audio.unlock();
  timePointerId = e.pointerId;
  timePressStart = performance.now();
  keys.timeHeld = true;
  hapticPulse(8);
  if (ui.btnTime.setPointerCapture) {
    try { ui.btnTime.setPointerCapture(e.pointerId); } catch {}
  }
});

const releaseTimePill = (e) => {
  if (timePointerId === null || (e && e.pointerId !== undefined && e.pointerId !== timePointerId)) return;
  keys.timeHeld = false;
  timePointerId = null;
  if (performance.now() - timePressStart < 230) {
    atmosphere.stepToNextPhase();
  }
};
ui.btnTime.addEventListener('pointerup', releaseTimePill);
ui.btnTime.addEventListener('pointercancel', releaseTimePill);
ui.btnTime.addEventListener('lostpointercapture', releaseTimePill);

// 1-Tap Segmented Gait Selector Buttons (Trot | Canter | Gallop)
for (const btn of ui.gaitButtons) {
  btn.addEventListener('pointerdown', (e) => {
    if (player.gameOver) return;
    activateTouchMode();
    e.preventDefault();
    e.stopPropagation();
    beginRide();
    const targetPace = Number(btn.dataset.pace);
    if (!Number.isNaN(targetPace)) {
      setPaceIndex(targetPace, true);
    }
  });
}

function triggerJump() {
  if (player.gameOver) return;
  if (!player.started) beginRide();
  else audio.unlock();
  if (!player.isAirborne && player.stamina > 0.06) {
    // Evaluate takeoff distance to upcoming logs, streams, rocks, or Daredevil Gorge lip!
    skillFlow.onJumpTakeoff(
      player,
      world.getNearbyObstacles(player.z),
      world.getNearbyForkZones(player.z)
    );

    player.isAirborne = true;
    // Extra upward launch kick if jumping off the Daredevil Timber Bridge Ramp!
    const fkNow = getForkStateAtZ(player.z);
    const onRamp =
      fkNow.active &&
      fkNow.u >= 0.46 &&
      fkNow.u <= 0.575 &&
      Math.abs(player.x - fkNow.dareX) < fkNow.dareHalfW + 1.2;
    const rampBoost = onRamp ? 1.35 : 0.0;

    player.airVelY = 7.75 + Math.min(1.3, player.speed * 0.045) + rampBoost;
    player.stamina = Math.max(0, player.stamina - 0.08);
    camState.dipVel += 1.6;
    audio.playOneShot('jump_exertion', 0.72, 0.96 + Math.random() * 0.08);
    hapticPulse(onRamp ? [16, 20, 18] : 14);
    reinState.hasJumped = true;
    checkCoachProgress();
    if (player.speed > 13.5 && openJumpBonusCooldown <= 0) {
      if (wolfPack.registerCleanJump(false)) {
        openJumpBonusCooldown = 3.2;
      }
    }
  }
}

// ============================================================================
// "REINS & SPUR" TOUCH ENGINE (OPTIMIZED FOR SAMSUNG GALAXY S25)
// ============================================================================
function syncReinVisuals(normX) {
  // normX in [-1 (left) .. +1 (right)]
  if (ui.reinKnob) {
    const padPx = normX * 38;
    ui.reinKnob.style.transform = `translate3d(${padPx.toFixed(1)}px, 0, 0)`;
  }

  if (!reinState.fromPad && reinState.active && ui.floatingRein) {
    const dispY = Math.max(85, reinState.anchorY);
    ui.floatingRein.style.transform = `translate3d(${reinState.anchorX.toFixed(1)}px, ${dispY.toFixed(1)}px, 0) scale(1)`;
    const thumbPx = normX * 52;
    if (ui.floatingReinThumb) {
      ui.floatingReinThumb.style.transform = `translate3d(${thumbPx.toFixed(1)}px, 0, 0)`;
    }
    if (ui.floatingReinFill) {
      if (normX >= 0) {
        ui.floatingReinFill.style.left = '50%';
        ui.floatingReinFill.style.width = `${(normX * 48).toFixed(1)}%`;
      } else {
        const w = Math.abs(normX) * 48;
        ui.floatingReinFill.style.left = `${(50 - w).toFixed(1)}%`;
        ui.floatingReinFill.style.width = `${w.toFixed(1)}%`;
      }
    }
  }
}

function beginReinTouch(e, fromPad) {
  if (player.gameOver || reinState.active) return;
  activateTouchMode();
  beginRide();

  const now = performance.now();
  // Detect One-Handed Double-Tap & Hold anywhere on trail to trigger Sprint Burst while steering!
  const dtTap = now - reinState.lastTapTime;
  const distTap = Math.hypot(e.clientX - reinState.lastTapX, e.clientY - reinState.lastTapY);
  reinState.oneHandSprint = !fromPad && dtTap < 300 && distTap < 54;
  if (reinState.oneHandSprint) {
    hapticPulse(12);
  }
  reinState.lastTapTime = now;
  reinState.lastTapX = e.clientX;
  reinState.lastTapY = e.clientY;

  reinState.active = true;
  reinState.pointerId = e.pointerId;
  reinState.fromPad = fromPad;

  if (fromPad && ui.reinArc) {
    const rect = ui.reinArc.getBoundingClientRect();
    reinState.anchorX = rect.left + rect.width * 0.5;
    reinState.anchorY = rect.top + rect.height * 0.5;
    reinState.maxRadius = Math.max(38, rect.width * 0.34);
  } else {
    reinState.anchorX = e.clientX;
    reinState.anchorY = e.clientY;
    reinState.maxRadius = Math.min(62, Math.max(44, window.innerWidth * 0.135));
  }

  reinState.samples = [{ x: e.clientX, y: e.clientY, t: now }];
  if (ui.reinArc) ui.reinArc.classList.add('active');
  if (!fromPad && ui.floatingRein) {
    ui.floatingRein.classList.add('visible');
  }

  updateReinTouch(e.clientX, e.clientY, now);
}

function updateReinTouch(clientX, clientY, now = performance.now()) {
  // 1. Dynamic Chasing Anchor on horizontal axis:
  // If thumb slides past maxRadius, anchor glides behind thumb so reversing turn direction is instantaneous!
  let dx = clientX - reinState.anchorX;
  const maxR = reinState.maxRadius;
  if (!reinState.fromPad && Math.abs(dx) > maxR) {
    reinState.anchorX = clientX - Math.sign(dx) * maxR;
    dx = clientX - reinState.anchorX;
  }

  const normX = clamp(dx / maxR, -1, 1);
  const deadzone = 0.055;
  const shaped = Math.abs(normX) < deadzone
    ? 0
    : Math.sign(normX) * ((Math.abs(normX) - deadzone) / (1 - deadzone));

  // Sign convention: +steer turns LEFT, -steer turns RIGHT
  reinState.steer = -shaped;
  if (Math.abs(shaped) > 0.2) {
    reinState.hasSteered = true;
    checkCoachProgress();
  }

  syncReinVisuals(normX);

  // 2. Rolling 115ms Vertical Flick Detector (Mid-Steer Swipe-Up = JUMP, Swipe-Down = SLOW PACE)
  reinState.samples.push({ x: clientX, y: clientY, t: now });
  while (reinState.samples.length > 1 && now - reinState.samples[0].t > 125) {
    reinState.samples.shift();
  }

  if (now >= reinState.flickCooldown && reinState.samples.length >= 2) {
    const oldest = reinState.samples[0];
    const fDx = clientX - oldest.x;
    const fDy = clientY - oldest.y;

    // Crisp Upward Flick -> Jump immediately without interrupting horizontal steering!
    if (fDy < -27 && Math.abs(fDy) > Math.abs(fDx) * 1.15) {
      triggerJump();
      reinState.flickCooldown = now + 400;
      reinState.anchorY = clientY;
      reinState.samples = [{ x: clientX, y: clientY, t: now }];
    } else if (fDy > 36 && Math.abs(fDy) > Math.abs(fDx) * 1.35) {
      // Crisp Downward Pull on Reins -> Step pace down smoothly
      setPaceIndex(Math.max(1, player.paceIndex - 1), true);
      reinState.flickCooldown = now + 450;
      reinState.anchorY = clientY;
      reinState.samples = [{ x: clientX, y: clientY, t: now }];
    }
  }
}

function endReinTouch(pointerId) {
  if (!reinState.active || (pointerId !== undefined && pointerId !== reinState.pointerId)) return;
  reinState.active = false;
  reinState.pointerId = null;
  reinState.steer = 0;
  reinState.oneHandSprint = false;
  reinState.samples.length = 0;

  if (ui.reinKnob) ui.reinKnob.style.transform = 'translate3d(0, 0, 0)';
  if (ui.reinArc) ui.reinArc.classList.remove('active');
  if (ui.floatingRein) ui.floatingRein.classList.remove('visible');
}

// Left Rein-Pad Listeners
ui.reinPad.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (ui.reinPad.setPointerCapture) {
    try { ui.reinPad.setPointerCapture(e.pointerId); } catch {}
  }
  beginReinTouch(e, true);
});

ui.reinPad.addEventListener('pointermove', (e) => {
  if (reinState.active && e.pointerId === reinState.pointerId) {
    e.preventDefault();
    updateReinTouch(e.clientX, e.clientY);
  }
});

ui.reinPad.addEventListener('pointerup', (e) => endReinTouch(e.pointerId));
ui.reinPad.addEventListener('pointercancel', (e) => endReinTouch(e.pointerId));
ui.reinPad.addEventListener('lostpointercapture', (e) => endReinTouch(e.pointerId));

// Anywhere-Screen Rein Drag & Swipe-Jump on the 3D Canvas (ideal for One-Handed Galaxy S25 Portrait!)
container.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'touch' && !touchModeActive) return;
  e.preventDefault();
  if (container.setPointerCapture) {
    try { container.setPointerCapture(e.pointerId); } catch {}
  }
  beginReinTouch(e, false);
});

container.addEventListener('pointermove', (e) => {
  if (reinState.active && e.pointerId === reinState.pointerId) {
    e.preventDefault();
    updateReinTouch(e.clientX, e.clientY);
  }
});

container.addEventListener('pointerup', (e) => endReinTouch(e.pointerId));
container.addEventListener('pointercancel', (e) => endReinTouch(e.pointerId));
container.addEventListener('lostpointercapture', (e) => endReinTouch(e.pointerId));

// Right Thumb Primary Jump Button
ui.btnJump.addEventListener('pointerdown', (e) => {
  activateTouchMode();
  e.preventDefault();
  e.stopPropagation();
  ui.btnJump.classList.add('pressed');
  if (ui.btnJump.setPointerCapture) {
    try { ui.btnJump.setPointerCapture(e.pointerId); } catch {}
  }
  triggerJump();
});

const releaseJumpBtn = () => ui.btnJump.classList.remove('pressed');
ui.btnJump.addEventListener('pointerup', releaseJumpBtn);
ui.btnJump.addEventListener('pointercancel', releaseJumpBtn);
ui.btnJump.addEventListener('lostpointercapture', releaseJumpBtn);

// Right Thumb Sprint Hold Button
ui.btnSprint.addEventListener('pointerdown', (e) => {
  if (player.gameOver) return;
  activateTouchMode();
  e.preventDefault();
  e.stopPropagation();
  beginRide();
  sprintPointers.add(e.pointerId);
  keys.touchSprint = true;
  ui.btnSprint.classList.add('pressed');
  hapticPulse(10);
  if (ui.btnSprint.setPointerCapture) {
    try { ui.btnSprint.setPointerCapture(e.pointerId); } catch {}
  }
});

const releaseSprintBtn = (e) => {
  if (e && e.pointerId !== undefined) sprintPointers.delete(e.pointerId);
  else sprintPointers.clear();
  keys.touchSprint = sprintPointers.size > 0;
  ui.btnSprint.classList.toggle('pressed', keys.touchSprint);
};
ui.btnSprint.addEventListener('pointerup', releaseSprintBtn);
ui.btnSprint.addEventListener('pointercancel', releaseSprintBtn);
ui.btnSprint.addEventListener('lostpointercapture', releaseSprintBtn);

// Block accidental browser zoom / context-menu popups during intense multi-touch play
window.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
window.addEventListener('contextmenu', (e) => {
  if (touchModeActive) e.preventDefault();
});

function resetAllHeldInputs() {
  keys.left = false;
  keys.right = false;
  keys.up = false;
  keys.down = false;
  keys.keySprint = false;
  keys.touchSprint = false;
  keys.timeHeld = false;
  sprintPointers.clear();
  ui.btnSprint.classList.remove('pressed');
  ui.btnJump.classList.remove('pressed');
  endReinTouch(reinState.pointerId);
}
window.addEventListener('blur', resetAllHeldInputs);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) resetAllHeldInputs();
});

// ============================================================================
// DESKTOP KEYBOARD CONTROLS
// ============================================================================
window.addEventListener('keydown', (e) => {
  const code = e.code;
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code)) {
    e.preventDefault();
  }

  if (player.gameOver) {
    if (['Space', 'Enter'].includes(code) && !e.repeat) {
      restartRide();
    }
    return;
  }

  if (!player.started && ['Space', 'KeyW', 'ArrowUp', 'KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(code)) {
    beginRide();
  }

  if (code === 'KeyA' || code === 'ArrowLeft') keys.left = true;
  if (code === 'KeyD' || code === 'ArrowRight') keys.right = true;

  if (code === 'KeyW' || code === 'ArrowUp') {
    if (!keys.up) {
      setPaceIndex(player.paceIndex + 1);
      paceHoldTimer = 0.36;
    }
    keys.up = true;
  }

  if (code === 'KeyS' || code === 'ArrowDown') {
    if (!keys.down) {
      setPaceIndex(player.paceIndex - 1);
      paceHoldTimer = 0.36;
    }
    keys.down = true;
  }

  if (code === 'ShiftLeft' || code === 'ShiftRight') keys.keySprint = true;
  if (code === 'Space') triggerJump();

  if (code === 'KeyM' && !e.repeat) {
    audio.unlock();
    audio.toggleMute();
  }

  if (code === 'KeyT' && !e.repeat) {
    keys.timeHeld = true;
    timePressStart = performance.now();
  }
});

window.addEventListener('keyup', (e) => {
  const code = e.code;
  if (code === 'KeyA' || code === 'ArrowLeft') keys.left = false;
  if (code === 'KeyD' || code === 'ArrowRight') keys.right = false;
  if (code === 'KeyW' || code === 'ArrowUp') keys.up = false;
  if (code === 'KeyS' || code === 'ArrowDown') keys.down = false;
  if (code === 'ShiftLeft' || code === 'ShiftRight') keys.keySprint = false;

  if (code === 'KeyT') {
    keys.timeHeld = false;
    if (performance.now() - timePressStart < 210) {
      atmosphere.stepToNextPhase();
    }
  }
});

function handleResize() {
  const { width: w, height: h } = getViewportSize();
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPixelRatio));
  renderer.setSize(w, h);
  composer.setSize(w, h);
  bloomPass.setSize(w, h);
}

window.addEventListener('resize', handleResize);
window.addEventListener('orientationchange', () => {
  setTimeout(handleResize, 120);
});
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', handleResize);
}

function classifySurfaceAt(x, z, terrainInfo, preWaterKind = undefined) {
  const waterKind = preWaterKind !== undefined ? preWaterKind : world.isPointInWater(x, z);
  if (waterKind === 'ice') return 'ice';
  if (waterKind) return 'water';

  const bw = terrainInfo.bw;
  const macroN = simplex.fbm(x * 0.085, z * 0.085, 3) * 0.5 + 0.5;
  const midN = simplex.fbm(x * 0.42 + 11.3, z * 0.42 + 11.3, 3) * 0.5 + 0.5;
  const snowField = macroN * 0.68 + midN * 0.32;
  if (bw.w3 > 0.42 && snowField + (terrainInfo.y - 26.0) * 0.007 > 0.48 && terrainInfo.trailFactor < 0.72) {
    return 'snow';
  }
  if (terrainInfo.trailFactor < 0.35 && snowField > 0.72) {
    return 'snow';
  }
  if (bw.w0 > 0.48) return 'mud';
  if (bw.w2 > 0.5 && terrainInfo.trailFactor < 0.35) return 'mud';
  return 'gravel';
}

function triggerStumble(kind) {
  const preStumbleSpeed = player.speed;
  player.stumbleCooldown = 1.15;
  player.stumbleShock = 1.0;
  player.speed *= kind === 'stream_rocks' ? 0.66 : 0.52;
  player.paceIndex = Math.max(1, player.paceIndex - 1);
  camState.shakeTrauma = Math.min(1.0, camState.shakeTrauma + 0.85);
  camState.dipVel -= 3.2;

  audio.playOneShot('stumble_impact', 0.82, 0.95 + Math.random() * 0.1);
  audio.playOneShot('horse_snort', 0.68, 1.06);
  hapticPulse([32, 28, 42]);
  wolfPack.registerPlayerStumble();
  skillFlow.onStumble();

  // Severe stumbles (falling into a gorge, crashing during an active wolf pursuit, or high-speed gallop crash) erode Saddle Stability!
  if (kind === 'gorge_fall' || wolfPack.phase === 'pursuit' || preStumbleSpeed >= 18.0) {
    courierRun.damageStability(kind, getRunStats());
  }
}

function triggerFatalRockCrash(hit) {
  const preCrashSpeed = Math.max(player.speed, 11.0);
  player.x = hit.clampedX;
  player.z = hit.clampedZ;
  player.prevX = player.x;
  player.prevZ = player.z;
  player.speed = 0;
  player.turnRate = 0;
  player.isSprinting = false;
  player.isAirborne = false;
  player.airVelY = 0;
  player.stumbleShock = 1.0;

  camState.shakeTrauma = 1.0;
  camState.dipVel -= 4.8;

  // Crush horse at base of boulder and hurl rider forward out of the saddle!
  horseRig.triggerRockCrushAndEject({
    heading: player.heading,
    preSpeed: preCrashSpeed,
    rollSide: hit.rollSide
  });

  const gY = getTerrainHeight(player.x, player.z);
  player.y = gY;
  hoofParticles.spawnBurst(
    _burstVecTmp.set(player.x, gY + 0.45, player.z),
    player.heading,
    preCrashSpeed,
    'gravel',
    30,
    1.65
  );

  audio.playRockCrashAndShout();
  hapticPulse([65, 30, 85, 35, 95]);
  skillFlow.onStumble();
  courierRun.triggerFatalCrash('rock_crush', getRunStats());
}

function evaluateObstacleCollisions(dt, groundY) {
  const clearance = player.y - groundY;
  const nearby = world.getNearbyObstacles(player.z);

  // Detect mid-air clearance over fallen logs, rocky streams, and jumpable trail ledges
  if (player.isAirborne) {
    for (const obs of nearby) {
      if (
        obs.kind === 'tree' ||
        obs.kind === 'boulder' ||
        obs.kind === 'crag' ||
        obs._leapRewarded === Math.floor(-player.z / 30)
      ) {
        continue;
      }
      if (clearance >= obs.jumpHeight * 0.56) {
        const dx = player.x - obs.x;
        const dz = player.z - obs.z;
        const cosY = Math.cos(-obs.yaw);
        const sinY = Math.sin(-obs.yaw);
        const localX = dx * cosY - dz * sinY;
        const localZ = dx * sinY + dz * cosY;
        if (Math.abs(localX) < obs.halfWidth + 0.65 && Math.abs(localZ) < obs.depth + 0.85) {
          obs._leapRewarded = Math.floor(-player.z / 30);
          skillFlow.confirmObstacleCleared();
          wolfPack.registerCleanJump(true);
        }
      }
    }
  }

  if (player.stumbleCooldown > 0) {
    player.stumbleCooldown = Math.max(0, player.stumbleCooldown - dt);
  }

  const hit = resolveObstacleCollision({
    prevX: player.prevX,
    prevZ: player.prevZ,
    x: player.x,
    z: player.z,
    heading: player.heading,
    clearance,
    stumbleCooldown: player.stumbleCooldown,
    nearbyObstacles: nearby
  });

  // Always apply physical deflection against tree trunks so horse never overlaps solid props
  player.x = hit.clampedX;
  player.z = hit.clampedZ;

  if (hit.type === 'fatal_rock') {
    triggerFatalRockCrash(hit);
    return;
  }

  if (hit.type === 'stumble') {
    if (hit.obsKind === 'stream_rocks') {
      hoofParticles.spawnBurst(
        _burstVecTmp.set(player.x, groundY, player.z),
        player.heading,
        player.speed,
        'water',
        22,
        1.35
      );
      audio.playHoofbeat('water', 1.0, true);
    }
    triggerStumble(hit.obsKind);
  }
}

function evaluateForkZones(groundY) {
  const zones = world.getNearbyForkZones(player.z);
  for (const zItem of zones) {
    if (zItem.kind === 'stamina_spring') {
      if (claimedSprings.has(zItem.forkIndex)) continue;
      const dx = player.x - zItem.x;
      const dz = player.z - zItem.z;
      if (dx * dx + dz * dz <= zItem.radius * zItem.radius) {
        claimedSprings.add(zItem.forkIndex);
        player.stamina = Math.min(1.0, player.stamina + 0.34);
        player.staminaExhausted = false;
        hoofParticles.spawnBurst(
          _burstVecTmp.set(player.x, groundY, player.z),
          player.heading,
          player.speed,
          'water',
          18,
          1.2
        );
        audio.playHoofbeat('water', 0.85, true);
        audio.playOneShot('horse_snort', 0.55, 1.04);
        hapticPulse([12, 22, 14]);
        showForkToast('Safe Valley Spring · +34% Stamina', 'safe-tint', 2.6);
      }
    } else if (zItem.kind === 'daredevil_gorge') {
      if (resolvedGorges.has(zItem.forkIndex)) continue;
      if (Math.abs(player.x - zItem.x) > zItem.halfWidth + 1.4) continue;

      // Player is crossing the chasm span between launch lip and landing ledge
      if (player.z <= zItem.zMid + 1.6 && player.z >= zItem.zLand - 3.2) {
        if (player.isAirborne || player.y >= zItem.launchY - 0.95) {
          // HEROIC DAREDEVIL GORGE CLEAR!
          resolvedGorges.add(zItem.forkIndex);
          player.ridgesCleared += 1;
          player.bonusDistance += 120;
          player.stamina = Math.min(1.0, player.stamina + 0.45);
          player.staminaExhausted = false;
          player.speed = Math.min(MAX_SPRINT_SPEED + 2.2, Math.max(player.speed + 2.8, 22.5));
          skillFlow.confirmDaredevilGorgeCleared();
          wolfPack.registerDaredevilGorgeLeap();
          courierRun.addBonusTime(COURIER_CONFIG.GORGE_BONUS_SEC);
          audio.playOneShot('horse_snort', 0.72, 1.1);
          hapticPulse([14, 24, 18, 24, 26]);
          showForkToast('Daredevil Gorge Cleared! +7s · +120m · +45% Stamina', 'reward-tint', 3.1);
        } else if (!player.isAirborne && player.y < zItem.launchY - 1.35) {
          // Dropped into the ravine cleft without jumping!
          resolvedGorges.add(zItem.forkIndex);
          triggerStumble('gorge_fall');
          showForkToast('Missed Gorge Leap · -1 Saddle Stability', 'dare-tint', 2.4);
        }
      }
    }
  }
}

let lastTime = performance.now();
let elapsed = 0;

world.update(0, 0, sharedUniforms.uSunDir.value);

function animate(nowMs) {
  requestAnimationFrame(animate);

  const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastTime) * 0.001));
  lastTime = nowMs;
  elapsed += dt;
  sharedUniforms.uTime.value = elapsed;
  if (openJumpBonusCooldown > 0) openJumpBonusCooldown -= dt;
  if (forkToast.timer > 0) forkToast.timer = Math.max(0, forkToast.timer - dt);

  // Pre-evaluate terrain, water/ice/bog patch & dynamic weather/crosswind physics at current position
  const tInfoPre = getTerrainInfo(player.x, player.z);
  const curWaterKind = world.isPointInWater(player.x, player.z);
  const curBaseSurf = classifySurfaceAt(player.x, player.z, tInfoPre, curWaterKind);
  const weatherSnap = weatherSystem.update(
    dt,
    elapsed,
    player,
    tInfoPre,
    curWaterKind,
    curBaseSurf,
    courierRun.tier
  );

  if (player.started && !player.gameOver) {
    if (keys.up || keys.down) {
      paceHoldTimer -= dt;
      if (paceHoldTimer <= 0) {
        if (keys.up) setPaceIndex(player.paceIndex + 1);
        if (keys.down) setPaceIndex(player.paceIndex - 1);
        paceHoldTimer = 0.28;
      }
    }

    const sprintActiveInput = keys.keySprint || keys.touchSprint || reinState.oneHandSprint;
    const wantsSprint = sprintActiveInput && player.paceIndex >= 1 && !player.staminaExhausted;
    if (wantsSprint && player.stamina > 0.01) {
      player.isSprinting = true;
      const drainRate = 0.24 * weatherSnap.staminaDrainMult;
      player.stamina = Math.max(0, player.stamina - dt * drainRate);
      if (player.stamina <= 0.005) {
        player.staminaExhausted = true;
        player.isSprinting = false;
        audio.playOneShot('horse_snort', 0.65, 0.92);
        hapticPulse(20);
      }
    } else {
      player.isSprinting = false;
      const baseRegen = player.paceIndex <= 1 ? 0.26 : 0.15;
      const regenRate =
        baseRegen * skillFlow.getFlowStaminaRegenMultiplier() * weatherSnap.staminaRegenMult;
      player.stamina = Math.min(1.0, player.stamina + dt * regenRate);
      if (player.staminaExhausted && player.stamina > 0.28) {
        player.staminaExhausted = false;
      }
    }

    const baseDesiredSpeed = player.isSprinting
      ? MAX_SPRINT_SPEED
      : PACES[player.paceIndex].targetSpeed * skillFlow.getFlowSpeedMultiplier();
    const desiredSpeed = (baseDesiredSpeed + skillFlow.speedBoost) * weatherSnap.speedMult;

    const accelRate = desiredSpeed > player.speed ? (player.isSprinting ? 4.8 : 3.2) : 4.6;
    player.speed = lerp(player.speed, desiredSpeed, Math.min(1, dt * accelRate));

    // Combine keyboard steering with smooth proportional Rein-Drag steering & Crosswind pressure
    const keySteer = (keys.left ? 1 : 0) - (keys.right ? 1 : 0);
    const steerInput = clamp(keySteer + reinState.steer, -1, 1);
    const maxTurn = lerp(1.9, 1.24, clamp(player.speed / MAX_SPRINT_SPEED, 0, 1));
    let targetTurnRate = steerInput * maxTurn + weatherSnap.yawPushRad;

    // Gentle trail alignment weakens during active blizzard crosswinds or on Black Ice so steering matters!
    const assistScale = (1.0 - weatherSnap.gustStrength * 0.78) * weatherSnap.traction;
    if (Math.abs(steerInput) < 0.03 && tInfoPre.trailFactor > 0.2 && assistScale > 0.05) {
      const trailYaw = getActiveBranchTangentAngle(player.x, player.z);
      let diff = trailYaw - player.heading;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      targetTurnRate += clamp(diff * 0.92, -0.52, 0.52) * assistScale;
    }

    const edgeLimit = WORLD_CONFIG.CHUNK_WIDTH * 0.41;
    if (Math.abs(tInfoPre.dxTrail) > edgeLimit) {
      const pullSign = tInfoPre.dxTrail > 0 ? 1 : -1;
      targetTurnRate += pullSign * 1.4;
    }

    const turnResp = lerp(4.2, 8.2, weatherSnap.traction);
    player.turnRate = lerp(player.turnRate, targetTurnRate, Math.min(1, dt * turnResp));
    player.heading += player.turnRate * dt;

    // Momentum direction: tracks nose tightly on packed ground, drifts smoothly across Frozen Black Ice!
    let moveDiff = player.heading - player.moveHeading;
    while (moveDiff > Math.PI) moveDiff -= Math.PI * 2;
    while (moveDiff < -Math.PI) moveDiff += Math.PI * 2;
    const gripRate = lerp(2.1, 15.0, weatherSnap.traction);
    player.moveHeading += moveDiff * Math.min(1, dt * gripRate);

    const stepDist = player.speed * dt;
    // Attenuate lateral wind push on narrow Daredevil Ridge ledges and prevent blowing past outer terrain bounds
    const ridgeShelter = tInfoPre.branch === 'daredevil' && tInfoPre.fork && tInfoPre.fork.active ? 0.55 : 1.0;
    const edgeGuard = 1.0 - clamp((Math.abs(tInfoPre.dxTrail) - edgeLimit * 0.75) / (edgeLimit * 0.25), 0, 1);
    const safeLatPush = weatherSnap.lateralPushMps * ridgeShelter * edgeGuard;
    const rightPushX = Math.cos(player.heading) * safeLatPush * dt;
    const rightPushZ = -Math.sin(player.heading) * safeLatPush * dt;
    const vx = -Math.sin(player.moveHeading) * stepDist + rightPushX;
    const vz = -Math.cos(player.moveHeading) * stepDist + rightPushZ;
    player.prevX = player.x;
    player.prevZ = player.z;
    player.x += vx;
    player.z += vz;
    if (-vz > 0) player.rawDistance = Math.max(player.rawDistance, -player.z);
    player.distanceTraveled = player.rawDistance + player.bonusDistance;
  } else if (player.gameOver) {
    player.isSprinting = false;
    if (horseRig.crashState.active) {
      // Dead stop against granite boulder—never drift forward through the rock!
      player.speed = 0;
      player.turnRate = 0;
    } else {
      // Coast smoothly to a halt on time-expiry / wolf unseating
      player.speed = lerp(player.speed, 0, Math.min(1, dt * 4.2));
      player.turnRate = lerp(player.turnRate, 0, Math.min(1, dt * 6.0));
      const stepDist = player.speed * dt;
      player.x += -Math.sin(player.moveHeading) * stepDist;
      player.z += -Math.cos(player.moveHeading) * stepDist;
    }
  } else {
    player.speed = 0;
    player.turnRate = 0;
    player.moveHeading = player.heading;
  }

  const tInfo = getTerrainInfo(player.x, player.z);
  const groundY = tInfo.y;
  const aheadX = player.x - Math.sin(player.heading) * 1.3;
  const aheadZ = player.z - Math.cos(player.heading) * 1.3;
  const groundAheadY = getTerrainHeight(aheadX, aheadZ);
  player.terrainPitch = Math.atan2(groundAheadY - groundY, 1.3);

  if (player.isAirborne) {
    player.airVelY -= 19.2 * dt;
    player.y += player.airVelY * dt;

    if (player.y <= groundY) {
      const impactSpeed = Math.abs(player.airVelY);
      player.y = groundY;
      player.isAirborne = false;
      player.airVelY = 0;

      camState.dipVel -= clamp(impactSpeed * 0.52, 2.2, 5.2);
      camState.shakeTrauma = Math.min(1.0, camState.shakeTrauma + 0.38);
      hapticPulse(24);

      const surf = classifySurfaceAt(player.x, player.z, tInfo);
      audio.playOneShot('land_thud', clamp(impactSpeed * 0.11, 0.55, 0.95), 0.95 + Math.random() * 0.1);
      if (surf === 'water' || surf === 'ice') audio.playHoofbeat(surf, 1.0, true);

      hoofParticles.spawnBurst(
        _burstVecTmp.set(player.x, groundY, player.z),
        player.heading,
        player.speed,
        surf,
        surf === 'water' ? 24 : 16,
        1.3
      );
      hoofTracks.addTrack(player.x - 0.18, player.z, player.heading, surf, elapsed);
      hoofTracks.addTrack(player.x + 0.18, player.z, player.heading, surf, elapsed);

      // Trigger Perfect Leap / Clean Leap Landing Surge!
      const landingSurge = player.gameOver ? { quality: 'none' } : skillFlow.onJumpLanding();
      if (landingSurge.quality !== 'none') {
        player.stamina = Math.min(1.0, player.stamina + landingSurge.staminaBonus);
        player.staminaExhausted = false;
        player.speed = Math.min(MAX_SPRINT_SPEED + 3.5, player.speed + landingSurge.speedBonus);
        if (wolfPack.phase === 'pursuit') {
          wolfPack.packGap = Math.min(26.5, wolfPack.packGap + landingSurge.wolfGapBonus);
        }
        audio.playSkillChime(landingSurge.quality, skillFlow.multiplier);
        hapticPulse(landingSurge.quality === 'perfect' ? [12, 18, 24] : [10, 20, 14]);

        // Extra celebratory high-energy landing burst on Perfect Leap!
        if (landingSurge.quality === 'perfect') {
          hoofParticles.spawnBurst(
            _burstVecTmp.set(player.x, groundY + 0.08, player.z),
            player.heading,
            player.speed,
            'snow',
            14,
            1.45
          );
        }
      }
    }
  } else {
    player.y = groundY;
  }

  if (player.started && !player.gameOver) {
    evaluateObstacleCollisions(dt, groundY);
    evaluateForkZones(groundY);

    // Evaluate High-Speed Near-Misses skimming past trees, boulders & crags!
    const nearMiss = skillFlow.evaluateNearMisses(
      elapsed,
      player,
      world.getNearbyObstacles(player.z)
    );
    if (nearMiss.triggered) {
      player.stamina = Math.min(1.0, player.stamina + nearMiss.staminaBonus);
      player.staminaExhausted = false;
      player.speed = Math.min(MAX_SPRINT_SPEED + 2.5, player.speed + nearMiss.speedBonus * 0.65);
      audio.playNearMissWhoosh(nearMiss.closeness, skillFlow.multiplier, nearMiss.side);
      hapticPulse(9);
    }
  }
  const flowSnap = skillFlow.update(dt, player);
  const courierSnap = courierRun.update(dt, player, getRunStats());
  player.stumbleShock = Math.max(0, player.stumbleShock - dt * 2.6);

  const atmoState = atmosphere.update(
    dt,
    keys.timeHeld && !player.gameOver,
    _playerVecTmp.set(player.x, player.y, player.z),
    tInfo.bw,
    weatherSnap
  );
  world.update(player.x, player.z, atmoState.lightDir);

  _rigStateTmp.x = player.x;
  _rigStateTmp.y = player.y;
  _rigStateTmp.z = player.z;
  _rigStateTmp.heading = player.heading;
  _rigStateTmp.speed = player.speed;
  _rigStateTmp.turnRate = player.turnRate;
  _rigStateTmp.isAirborne = player.isAirborne;
  _rigStateTmp.airVelY = player.airVelY;
  _rigStateTmp.terrainPitch = player.terrainPitch;
  _rigStateTmp.stumbleShock = player.stumbleShock;
  _rigStateTmp.isSprinting = player.isSprinting;
  _rigStateTmp.crosswind = weatherSnap.windSign * weatherSnap.gustStrength;
  const hoofContacts = horseRig.update(dt, elapsed, _rigStateTmp, atmoState.lanternFactor);

  // Spawn snow/gravel impact puff & thud when the thrown rider hits the ground!
  if (horseRig.crashState.justHitGround) {
    const rp = horseRig.crashState.riderPos;
    const rInfo = getTerrainInfo(rp.x, rp.z);
    const rSurf = classifySurfaceAt(rp.x, rp.z, rInfo);
    hoofParticles.spawnBurst(rp, player.heading, 10.0, rSurf, 18, 1.25);
    audio.playOneShot('land_thud', 0.85, 0.88);
    hapticPulse([28, 20, 36]);
  }

  sharedUniforms.uLanternPos.value.copy(horseRig.lanternWorldPos);
  sharedUniforms.uLanternIntensity.value = atmoState.lanternFactor;

  const speedNorm = clamp(player.speed / MAX_SPRINT_SPEED, 0, 1);
  for (const hit of hoofContacts) {
    const hInfo = getTerrainInfo(hit.worldPos.x, hit.worldPos.z);
    const surf = classifySurfaceAt(hit.worldPos.x, hit.worldPos.z, hInfo);

    hoofTracks.addTrack(hit.worldPos.x, hit.worldPos.z, player.heading, surf, elapsed);
    const burstCount = Math.floor(3 + speedNorm * (surf === 'water' ? 11 : 7));
    hoofParticles.spawnBurst(hit.worldPos, player.heading, player.speed, surf, burstCount, 0.75 + speedNorm * 0.55);
    audio.playHoofbeat(surf, speedNorm, hit.isLead);
  }

  hoofTracks.update(elapsed);
  hoofParticles.update(dt);

  // Update Pursuing Nordic Wolf Pack ("Outrun the Night"), scaling with Wilderness Tier
  const chaseState = wolfPack.update(
    dt,
    elapsed,
    player,
    atmoState.nightFactor,
    tInfo.bw,
    tInfo.branch,
    courierSnap.tier
  );
  const chaseAudioIntensity =
    chaseState.phase === 'pursuit'
      ? 0.45 + chaseState.dangerLevel * 0.55
      : chaseState.phase === 'warning'
        ? 0.25
        : 0.0;

  audio.update(
    dt,
    player.speed,
    MAX_SPRINT_SPEED,
    player.isSprinting,
    tInfo.bw,
    atmoState.nightFactor,
    chaseAudioIntensity,
    weatherSnap.gustStrength,
    weatherSnap.windSign
  );

  const springK = 125.0;
  const springDamp = 14.5;
  camState.dipVel += (-springK * camState.dipOffset - springDamp * camState.dipVel) * dt;
  camState.dipOffset += camState.dipVel * dt;

  const backX = Math.sin(player.heading);
  const backZ = Math.cos(player.heading);
  const rightX = Math.cos(player.heading);
  const rightZ = -Math.sin(player.heading);

  // Galaxy S25 19.5:9 Portrait camera framing boost (aspect ~ 0.46)
  const portraitFactor = clamp((1.05 - camera.aspect) / 0.58, 0, 1);
  const portraitDistBoost = portraitFactor * 1.05;
  const portraitFovBoost = portraitFactor * 15.5;

  const onHighRidge = tInfo.branch === 'daredevil' && tInfo.fork.active ? tInfo.fork.splitEnv : 0;
  const followDist =
    (player.started ? lerp(5.1, 6.25, speedNorm) + (player.isSprinting ? 0.45 : 0) : 4.7) +
    portraitDistBoost +
    onHighRidge * 0.45;
  const followHeight =
    (player.started ? lerp(2.55, 2.85, speedNorm) : 2.35) +
    portraitFactor * 0.28 +
    onHighRidge * 0.35;
  const lateralSwing = player.started
    ? clamp(player.turnRate * 0.85, -1.25, 1.25) * (1.0 - portraitFactor * 0.35)
    : 1.15 * (1.0 - portraitFactor * 0.45);

  const gallopCamBob = !player.isAirborne && player.speed > 2.0
    ? Math.sin((horseRig.stridePhase - 0.22) * Math.PI * 2.0) * (0.025 + speedNorm * 0.065)
    : 0;

  const desiredCamX = player.x + backX * followDist + rightX * lateralSwing;
  const desiredCamZ = player.z + backZ * followDist + rightZ * lateralSwing;
  const camGroundFloor = getTerrainHeight(desiredCamX, desiredCamZ) + 0.9;
  const desiredCamY = Math.max(camGroundFloor, player.y + followHeight + gallopCamBob + camState.dipOffset);

  const posStiff = 1.0 - Math.exp(-dt * 9.5);
  camState.pos.x = lerp(camState.pos.x, desiredCamX, posStiff);
  camState.pos.y = lerp(camState.pos.y, desiredCamY, posStiff);
  camState.pos.z = lerp(camState.pos.z, desiredCamZ, posStiff);

  const lookAhead = lerp(3.5, 8.5, speedNorm);
  let desiredLookX = player.x - backX * lookAhead - rightX * (player.turnRate * 0.6);
  let desiredLookY = player.y + 1.58 + Math.sin(player.terrainPitch) * 2.4 + camState.dipOffset * 0.45;
  let desiredLookZ = player.z - backZ * lookAhead - rightZ * (player.turnRate * 0.6);

  // Frame both the crushed horse against the boulder and the thrown rider flying ahead!
  if (horseRig.crashState.active) {
    const rp = horseRig.crashState.riderPos;
    desiredLookX = lerp(player.x, rp.x, 0.62);
    desiredLookY = lerp(player.y + 0.9, rp.y + 0.45, 0.55);
    desiredLookZ = lerp(player.z, rp.z, 0.62);
  }

  const lookStiff = 1.0 - Math.exp(-dt * 13.0);
  camState.look.x = lerp(camState.look.x, desiredLookX, lookStiff);
  camState.look.y = lerp(camState.look.y, desiredLookY, lookStiff);
  camState.look.z = lerp(camState.look.z, desiredLookZ, lookStiff);

  camState.shakeTrauma = Math.max(0, camState.shakeTrauma - dt * 2.2);
  const highSpeedShake = Math.pow(clamp((player.speed - 14.0) / 14.0, 0, 1), 1.6) * 0.032;
  const totalShake = highSpeedShake + camState.shakeTrauma * camState.shakeTrauma * 0.16;

  const shakeX = (Math.sin(elapsed * 43.0) + Math.cos(elapsed * 67.0)) * 0.5 * totalShake;
  const shakeY = (Math.cos(elapsed * 53.0) + Math.sin(elapsed * 79.0)) * 0.5 * totalShake;

  camera.position.set(camState.pos.x + shakeX, camState.pos.y + shakeY, camState.pos.z);
  camera.lookAt(camState.look);
  sharedUniforms.uCameraPos.value.copy(camera.position);

  const baseTargetFov = player.isSprinting
    ? 81.5
    : lerp(59.0, 71.5, clamp(player.speed / 20.5, 0, 1));
  const chaseFovBoost = chaseState.phase === 'pursuit' ? 2.5 + chaseState.dangerLevel * 3.0 : 0;
  const ridgeFovBoost = onHighRidge * 3.2;
  const flowFovBoost = (flowSnap.multiplier - 1) * 1.15 + flowSnap.landingFlash * 3.6;
  const targetFov = clamp(
    baseTargetFov + portraitFovBoost + chaseFovBoost + ridgeFovBoost + flowFovBoost,
    58.0,
    98.0
  );
  if (Math.abs(camera.fov - targetFov) > 0.02) {
    camera.fov = lerp(camera.fov, targetFov, Math.min(1, dt * 6.2));
    camera.updateProjectionMatrix();
  }

  gradePass.uniforms.uTime.value = elapsed;
  gradePass.uniforms.uSprintRush.value = lerp(
    gradePass.uniforms.uSprintRush.value,
    player.isSprinting ? 1.0 : 0.0,
    Math.min(1, dt * 6.0)
  );
  gradePass.uniforms.uStumbleFlash.value = player.stumbleShock;
  gradePass.uniforms.uChaseDanger.value = lerp(
    gradePass.uniforms.uChaseDanger.value,
    chaseState.dangerLevel,
    Math.min(1, dt * 4.5)
  );
  const targetFlowGlow =
    clamp((flowSnap.multiplier - 2) * 0.28, 0, 0.85) + flowSnap.landingFlash * 0.65;
  gradePass.uniforms.uFlowGlow.value = lerp(
    gradePass.uniforms.uFlowGlow.value,
    targetFlowGlow,
    Math.min(1, dt * 6.0)
  );
  gradePass.uniforms.uBlizzardFrost.value = lerp(
    gradePass.uniforms.uBlizzardFrost.value,
    weatherSnap.blizzardIntensity,
    Math.min(1, dt * 3.5)
  );

  // Update Dynamic Weather Crosswind & Tactical Surface Hazard Pill
  if (ui.weatherHud) {
    const showWeather = player.started && !player.gameOver && Boolean(weatherSnap.hudLabel);
    ui.weatherHud.classList.toggle('visible', showWeather);
    if (showWeather) {
      ui.weatherHud.classList.toggle('storm', weatherSnap.hudTone === 'storm');
      ui.weatherHud.classList.toggle('ice', weatherSnap.hudTone === 'ice');
      ui.weatherHud.classList.toggle('bog', weatherSnap.hudTone === 'bog');
      if (ui.weatherLabel) ui.weatherLabel.textContent = weatherSnap.hudLabel;
    }
  }

  // Update Fjellstue Courier Clock, Wilderness Tier & Saddle Stability HUD
  if (ui.courierHud) {
    ui.courierHud.classList.toggle('urgent', courierSnap.urgent && !courierSnap.critical);
    ui.courierHud.classList.toggle('critical', courierSnap.critical);
    ui.courierHud.classList.toggle('damaged', courierSnap.stabilityFlash > 0.2);
    if (ui.courierClock) ui.courierClock.textContent = courierSnap.clockText;
    if (ui.courierNext) {
      ui.courierNext.textContent = `Fjellstue ${courierSnap.metersToNext.toLocaleString()}m`;
    }
    if (ui.courierTier) ui.courierTier.textContent = `Tier ${courierSnap.tier}`;
    for (let i = 0; i < ui.stabPips.length; i++) {
      const pip = ui.stabPips[i];
      if (!pip) continue;
      pip.classList.toggle('active', i < courierSnap.stability);
      pip.classList.toggle('last-pip', courierSnap.stability === 1 && i === 0);
    }
  }

  // Update Skill Flow Combo Pill & Flow Score Telemetry
  if (ui.flowScore && flowSnap.score > 0) {
    ui.flowScore.hidden = false;
    ui.flowScore.textContent = `${flowSnap.score.toLocaleString()} Flow`;
  }
  if (ui.flowHud) {
    ui.flowHud.classList.toggle('visible', flowSnap.hasActiveFlow);
    if (flowSnap.hasActiveFlow) {
      const isBroken = flowSnap.calloutKind === 'broken' && flowSnap.multiplier === 1;
      ui.flowHud.classList.toggle('broken', isBroken);
      ui.flowHud.classList.toggle('max-flow', flowSnap.multiplier >= 5);
      ui.flowMult.textContent = isBroken ? 'Flow Lost' : `×${flowSnap.multiplier} Flow`;
      ui.flowCallout.textContent =
        flowSnap.calloutText ||
        (flowSnap.multiplier >= 5 ? 'Max Nordic Flow!' : `+${Math.round((flowSnap.multiplier - 1) * 2.5)}% Speed`);
      ui.flowCallout.className = `flow-callout ${flowSnap.calloutKind}`;
      ui.flowTimerFill.style.transform = `scaleX(${(isBroken ? 0 : flowSnap.timerRatio).toFixed(3)})`;
    }
  }

  // Update Wolf Pack Chase HUD
  if (ui.chaseHud) {
    ui.chaseHud.classList.toggle('visible', chaseState.active);
    if (chaseState.active) {
      const isDanger = chaseState.phase === 'pursuit' && chaseState.dangerLevel > 0.62;
      const isEscaped = chaseState.phase === 'escaped';
      ui.chaseCard.classList.toggle('danger', isDanger);
      ui.chaseCard.classList.toggle('escaped', isEscaped);

      if (chaseState.phase === 'warning') {
        ui.chaseTitle.textContent = chaseState.isNight ? 'Night Pack Stalking!' : 'Wolf Pack Stalking!';
        ui.chaseGap.textContent = 'Spur Ahead';
        ui.chaseBarFill.style.transform = 'scaleX(0.04)';
      } else if (chaseState.phase === 'pursuit') {
        ui.chaseTitle.textContent = chaseState.isNight ? 'Outrun the Night' : 'Outrun the Pack';
        ui.chaseGap.textContent = `${chaseState.gapMeters}m behind`;
        ui.chaseBarFill.style.transform = `scaleX(${chaseState.escapeProgress.toFixed(3)})`;
      } else if (isEscaped) {
        ui.chaseTitle.textContent = 'Pack Outrun!';
        ui.chaseGap.textContent = '+100% Stamina';
        ui.chaseBarFill.style.transform = 'scaleX(1)';
      }

      ui.chaseNotice.textContent = chaseState.notice || '';
    }
  }

  // Update Branching Trail Fork HUD (Directional Split Preview, Gorge Prompt & Completion Toast)
  if (ui.forkHud && player.started) {
    ui.forkHud.classList.toggle('shifted-down', chaseState.active);
    const fk = tInfo.fork;
    let showFork = false;

    if (forkToast.timer > 0) {
      showFork = true;
      ui.forkLeft.textContent = forkToast.text;
      ui.forkLeft.className = `fork-opt ${forkToast.tone}`;
      ui.forkDivider.style.display = 'none';
      ui.forkRight.style.display = 'none';
    } else if (fk && (fk.approaching || (fk.active && fk.u < 0.20))) {
      showFork = true;
      ui.forkDivider.style.display = '';
      ui.forkRight.style.display = '';
      if (fk.daredevilSide > 0) {
        ui.forkLeft.textContent = '◀ Safe Valley (+Stamina)';
        ui.forkLeft.className = 'fork-opt safe-tint';
        ui.forkRight.textContent = 'Daredevil Ridge (+120m · Gorge) ▶';
        ui.forkRight.className = 'fork-opt dare-tint';
      } else {
        ui.forkLeft.textContent = '◀ Daredevil Ridge (+120m · Gorge)';
        ui.forkLeft.className = 'fork-opt dare-tint';
        ui.forkRight.textContent = 'Safe Valley (+Stamina) ▶';
        ui.forkRight.className = 'fork-opt safe-tint';
      }
    } else if (fk && fk.active && tInfo.branch === 'daredevil' && fk.u >= 0.20 && fk.u <= 0.56 && !resolvedGorges.has(fk.forkIndex)) {
      showFork = true;
      ui.forkLeft.textContent = '⚡ Daredevil Ridge — Jump the Broken Bridge!';
      ui.forkLeft.className = 'fork-opt dare-tint';
      ui.forkDivider.style.display = 'none';
      ui.forkRight.style.display = 'none';
    }

    ui.forkHud.classList.toggle('visible', showFork);
  }

  if (player.started && tInfo.bw.dominant !== player.currentBiomeId) {
    player.currentBiomeId = tInfo.bw.dominant;
    if (!chaseState.active) {
      showBiomeAnnouncement(player.currentBiomeId);
    }
  }

  ui.distance.textContent = Math.floor(player.distanceTraveled).toLocaleString();
  ui.elevation.textContent = `${Math.round(42 + player.y * 5.2)} m ASL`;
  ui.timeLabel.textContent = atmosphere.getFormattedClock(atmoState.phaseLabel);

  if (atmoState.nightFactor > 0.55) {
    ui.celestialDot.style.background = '#9ec5ff';
    ui.celestialDot.style.boxShadow = '0 0 9px #7aaeff';
  } else if (atmoState.phaseLabel === 'Dawn' || atmoState.phaseLabel === 'Golden Hour') {
    ui.celestialDot.style.background = '#ff983f';
    ui.celestialDot.style.boxShadow = '0 0 10px #ff8c2b';
  } else {
    ui.celestialDot.style.background = '#ffe6a3';
    ui.celestialDot.style.boxShadow = '0 0 8px #ffe6a3';
  }

  const kmh = Math.round(player.speed * 2.35);
  ui.speed.textContent = `${kmh} km/h`;
  ui.pace.textContent = player.isSprinting ? 'Sprint Burst' : PACES[player.paceIndex].name;
  ui.pace.classList.toggle('sprinting', player.isSprinting);

  for (let i = 0; i < 4; i++) {
    const pip = ui.pips[i];
    const active = i < player.paceIndex || (i === 3 && player.isSprinting);
    pip.classList.toggle('active', active && !player.isSprinting);
    pip.classList.toggle('sprint-active', player.isSprinting && i <= 3);
  }

  for (const btn of ui.gaitButtons) {
    const bPace = Number(btn.dataset.pace);
    btn.classList.toggle('active', bPace === player.paceIndex);
  }

  const stamPct = Math.round(player.stamina * 100);
  ui.staminaPct.textContent = `${stamPct}%`;
  ui.staminaBar.style.transform = `scaleX(${player.stamina.toFixed(3)})`;
  ui.staminaBar.classList.toggle('depleted', player.staminaExhausted);

  composer.render();
}

requestAnimationFrame(animate);
