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
  getTrailTangentAngle,
  getTerrainInfo,
  getTerrainHeight
} from './math/terrain.js';
import { createProceduralTextures } from './materials/textures.js';
import { createHdrSanitizeMaterial, NordicVignetteGradeShader } from './materials/shaders.js';
import { WorldManager } from './world/WorldManager.js';
import { HoofTrackSystem } from './world/HoofTrackSystem.js';
import { HoofParticleSystem } from './world/HoofParticleSystem.js';
import { HorseAndRiderRig } from './entities/HorseAndRiderRig.js';
import { NordicAtmosphere } from './atmosphere/NordicAtmosphere.js';
import { NordicAudioEngine } from './audio/NordicAudioEngine.js';

const container = document.getElementById('game-canvas-container');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.25, 620);

const hdrTarget = new THREE.WebGLRenderTarget(
  Math.floor(window.innerWidth * renderer.getPixelRatio()),
  Math.floor(window.innerHeight * renderer.getPixelRatio()),
  {
    type: THREE.HalfFloatType,
    samples: 4
  }
);
const composer = new EffectComposer(renderer, hdrTarget);
composer.addPass(new RenderPass(scene, camera));

if (renderer.capabilities.isWebGL2) {
  composer.addPass(new ShaderPass(createHdrSanitizeMaterial()));
}

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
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
const atmosphere = new NordicAtmosphere(scene, renderer, sharedUniforms);

const ui = {
  overlay: document.getElementById('start-overlay'),
  distance: document.getElementById('hud-distance'),
  elevation: document.getElementById('hud-elevation'),
  timeLabel: document.getElementById('hud-time'),
  celestialDot: document.getElementById('hud-celestial-dot'),
  btnTime: document.getElementById('btn-time'),
  btnMute: document.getElementById('btn-mute'),
  audioDot: document.getElementById('hud-audio-dot'),
  audioLabel: document.getElementById('hud-audio-label'),
  pace: document.getElementById('hud-pace'),
  speed: document.getElementById('hud-speed'),
  pips: [
    document.getElementById('pip-1'),
    document.getElementById('pip-2'),
    document.getElementById('pip-3'),
    document.getElementById('pip-4')
  ],
  staminaPct: document.getElementById('hud-stamina-pct'),
  staminaBar: document.getElementById('hud-stamina-bar'),
  biomeBanner: document.getElementById('biome-banner'),
  biomeKicker: document.getElementById('biome-kicker'),
  biomeTitle: document.getElementById('biome-title'),
  controlsHint: document.getElementById('hud-controls-hint')
};

const audio = new NordicAudioEngine(({ muted, state }) => {
  ui.audioDot.classList.toggle('muted', muted);
  ui.audioDot.classList.toggle('loading', !muted && state === 'loading');
  if (muted) {
    ui.audioLabel.textContent = 'Muted';
  } else if (state === 'loading') {
    ui.audioLabel.textContent = 'Loading Audio...';
  } else {
    ui.audioLabel.textContent = 'Sound On';
  }
});

const startY = getTerrainHeight(0, 0);
const player = {
  started: false,
  x: 0,
  y: startY,
  z: 0,
  heading: 0,
  turnRate: 0,
  paceIndex: 2,
  speed: 0,
  stamina: 1.0,
  staminaExhausted: false,
  isSprinting: false,
  isAirborne: false,
  airVelY: 0,
  terrainPitch: 0,
  stumbleCooldown: 0,
  stumbleShock: 0,
  distanceTraveled: 0,
  currentBiomeId: -1
};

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
  sprint: false,
  timeHeld: false
};
let paceHoldTimer = 0;
let timePressStart = 0;
let biomeBannerTimeout = null;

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
    ui.overlay.classList.add('hidden');
    showBiomeAnnouncement(0);
    player.currentBiomeId = 0;
    setTimeout(() => {
      if (ui.controlsHint) ui.controlsHint.style.opacity = '0.42';
    }, 9000);
  }
  audio.unlock();
}

ui.overlay.addEventListener('click', () => beginRide());
ui.btnMute.addEventListener('click', (e) => {
  e.stopPropagation();
  audio.unlock();
  audio.toggleMute();
});
ui.btnTime.addEventListener('click', (e) => {
  e.stopPropagation();
  atmosphere.stepToNextPhase();
});

function triggerJump() {
  if (!player.started) beginRide();
  if (!player.isAirborne && player.stamina > 0.06) {
    player.isAirborne = true;
    player.airVelY = 7.75 + Math.min(1.3, player.speed * 0.045);
    player.stamina = Math.max(0, player.stamina - 0.08);
    camState.dipVel += 1.6;
    audio.playOneShot('jump_exertion', 0.72, 0.96 + Math.random() * 0.08);
  }
}

window.addEventListener('keydown', (e) => {
  const code = e.code;
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code)) {
    e.preventDefault();
  }

  if (!player.started && ['Space', 'KeyW', 'ArrowUp', 'KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(code)) {
    beginRide();
  }

  if (code === 'KeyA' || code === 'ArrowLeft') keys.left = true;
  if (code === 'KeyD' || code === 'ArrowRight') keys.right = true;

  if (code === 'KeyW' || code === 'ArrowUp') {
    if (!keys.up) {
      player.paceIndex = Math.min(PACES.length - 1, player.paceIndex + 1);
      paceHoldTimer = 0.36;
    }
    keys.up = true;
  }

  if (code === 'KeyS' || code === 'ArrowDown') {
    if (!keys.down) {
      player.paceIndex = Math.max(0, player.paceIndex - 1);
      paceHoldTimer = 0.36;
    }
    keys.down = true;
  }

  if (code === 'ShiftLeft' || code === 'ShiftRight') keys.sprint = true;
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
  if (code === 'ShiftLeft' || code === 'ShiftRight') keys.sprint = false;

  if (code === 'KeyT') {
    keys.timeHeld = false;
    if (performance.now() - timePressStart < 210) {
      atmosphere.stepToNextPhase();
    }
  }
});

window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
  bloomPass.setSize(w, h);
});

function classifySurfaceAt(x, z, terrainInfo) {
  const waterKind = world.isPointInWater(x, z);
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
  player.stumbleCooldown = 1.15;
  player.stumbleShock = 1.0;
  player.speed *= kind === 'stream_rocks' ? 0.66 : 0.52;
  player.paceIndex = Math.max(1, player.paceIndex - 1);
  camState.shakeTrauma = Math.min(1.0, camState.shakeTrauma + 0.85);
  camState.dipVel -= 3.2;

  audio.playOneShot('stumble_impact', 0.82, 0.95 + Math.random() * 0.1);
  audio.playOneShot('horse_snort', 0.68, 1.06);
}

function evaluateObstacleCollisions(dt, groundY) {
  if (player.stumbleCooldown > 0) {
    player.stumbleCooldown -= dt;
    return;
  }

  const clearance = player.y - groundY;
  const nearby = world.getNearbyObstacles(player.z);

  for (const obs of nearby) {
    if (obs.kind === 'tree' || obs.kind === 'boulder') {
      const dx = player.x - obs.x;
      const dz = player.z - obs.z;
      const minR = obs.radius + 0.48;
      const d2 = dx * dx + dz * dz;
      if (d2 < minR * minR && clearance < obs.height) {
        const d = Math.sqrt(d2) || 0.01;
        player.x = obs.x + (dx / d) * (minR + 0.12);
        triggerStumble(obs.kind);
        return;
      }
    } else {
      if (clearance >= obs.jumpHeight * 0.58) continue;

      const dx = player.x - obs.x;
      const dz = player.z - obs.z;
      const cosY = Math.cos(-obs.yaw);
      const sinY = Math.sin(-obs.yaw);
      const localX = dx * cosY - dz * sinY;
      const localZ = dx * sinY + dz * cosY;

      if (Math.abs(localX) < obs.halfWidth && Math.abs(localZ) < obs.depth) {
        if (obs.kind === 'stream_rocks') {
          hoofParticles.spawnBurst(
            new THREE.Vector3(player.x, groundY, player.z),
            player.heading,
            player.speed,
            'water',
            22,
            1.35
          );
          audio.playHoofbeat('water', 1.0, true);
        }
        triggerStumble(obs.kind);
        return;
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

  if (player.started) {
    if (keys.up || keys.down) {
      paceHoldTimer -= dt;
      if (paceHoldTimer <= 0) {
        if (keys.up) player.paceIndex = Math.min(PACES.length - 1, player.paceIndex + 1);
        if (keys.down) player.paceIndex = Math.max(0, player.paceIndex - 1);
        paceHoldTimer = 0.28;
      }
    }

    const wantsSprint = keys.sprint && player.paceIndex >= 1 && !player.staminaExhausted;
    if (wantsSprint && player.stamina > 0.01) {
      player.isSprinting = true;
      player.stamina = Math.max(0, player.stamina - dt * 0.24);
      if (player.stamina <= 0.005) {
        player.staminaExhausted = true;
        player.isSprinting = false;
        audio.playOneShot('horse_snort', 0.65, 0.92);
      }
    } else {
      player.isSprinting = false;
      const regenRate = player.paceIndex <= 1 ? 0.26 : 0.15;
      player.stamina = Math.min(1.0, player.stamina + dt * regenRate);
      if (player.staminaExhausted && player.stamina > 0.28) {
        player.staminaExhausted = false;
      }
    }

    const desiredSpeed = player.isSprinting
      ? MAX_SPRINT_SPEED
      : PACES[player.paceIndex].targetSpeed;

    const accelRate = desiredSpeed > player.speed ? (player.isSprinting ? 4.8 : 3.2) : 4.6;
    player.speed = lerp(player.speed, desiredSpeed, Math.min(1, dt * accelRate));

    const steerInput = (keys.left ? 1 : 0) - (keys.right ? 1 : 0);
    const maxTurn = lerp(1.85, 1.18, clamp(player.speed / MAX_SPRINT_SPEED, 0, 1));
    let targetTurnRate = steerInput * maxTurn;

    const tInfoCur = getTerrainInfo(player.x, player.z);
    if (steerInput === 0 && tInfoCur.trailFactor > 0.2) {
      const trailYaw = getTrailTangentAngle(player.z);
      let diff = trailYaw - player.heading;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      targetTurnRate += clamp(diff * 0.85, -0.45, 0.45);
    }

    const edgeLimit = WORLD_CONFIG.CHUNK_WIDTH * 0.41;
    if (Math.abs(tInfoCur.dxTrail) > edgeLimit) {
      const pullSign = tInfoCur.dxTrail > 0 ? 1 : -1;
      targetTurnRate += pullSign * 1.4;
    }

    player.turnRate = lerp(player.turnRate, targetTurnRate, Math.min(1, dt * 7.5));
    player.heading += player.turnRate * dt;

    const stepDist = player.speed * dt;
    const vx = -Math.sin(player.heading) * stepDist;
    const vz = -Math.cos(player.heading) * stepDist;
    player.x += vx;
    player.z += vz;
    if (-vz > 0) player.distanceTraveled = Math.max(player.distanceTraveled, -player.z);
  } else {
    player.speed = 0;
    player.turnRate = 0;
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

      const surf = classifySurfaceAt(player.x, player.z, tInfo);
      audio.playOneShot('land_thud', clamp(impactSpeed * 0.11, 0.55, 0.95), 0.95 + Math.random() * 0.1);
      if (surf === 'water') audio.playHoofbeat('water', 1.0, true);

      hoofParticles.spawnBurst(
        new THREE.Vector3(player.x, groundY, player.z),
        player.heading,
        player.speed,
        surf,
        surf === 'water' ? 24 : 16,
        1.3
      );
      hoofTracks.addTrack(player.x - 0.18, player.z, player.heading, surf, elapsed);
      hoofTracks.addTrack(player.x + 0.18, player.z, player.heading, surf, elapsed);
    }
  } else {
    player.y = groundY;
  }

  if (player.started) {
    evaluateObstacleCollisions(dt, groundY);
  }
  player.stumbleShock = Math.max(0, player.stumbleShock - dt * 2.6);

  const atmoState = atmosphere.update(
    dt,
    keys.timeHeld,
    new THREE.Vector3(player.x, player.y, player.z),
    tInfo.bw
  );
  world.update(player.x, player.z, atmoState.lightDir);

  const hoofContacts = horseRig.update(dt, elapsed, {
    x: player.x,
    y: player.y,
    z: player.z,
    heading: player.heading,
    speed: player.speed,
    maxSprintSpeed: MAX_SPRINT_SPEED,
    turnRate: player.turnRate,
    isAirborne: player.isAirborne,
    airVelY: player.airVelY,
    terrainPitch: player.terrainPitch,
    stumbleShock: player.stumbleShock,
    isSprinting: player.isSprinting
  }, atmoState.lanternFactor);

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
  audio.update(dt, player.speed, MAX_SPRINT_SPEED, player.isSprinting, tInfo.bw, atmoState.nightFactor);

  const springK = 125.0;
  const springDamp = 14.5;
  camState.dipVel += (-springK * camState.dipOffset - springDamp * camState.dipVel) * dt;
  camState.dipOffset += camState.dipVel * dt;

  const backX = Math.sin(player.heading);
  const backZ = Math.cos(player.heading);
  const rightX = Math.cos(player.heading);
  const rightZ = -Math.sin(player.heading);

  const followDist = player.started ? lerp(5.1, 6.25, speedNorm) + (player.isSprinting ? 0.45 : 0) : 4.7;
  const followHeight = player.started ? lerp(2.55, 2.85, speedNorm) : 2.35;
  const lateralSwing = player.started ? clamp(player.turnRate * 0.85, -1.25, 1.25) : 1.15;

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
  const desiredLookX = player.x - backX * lookAhead - rightX * (player.turnRate * 0.6);
  const desiredLookY = player.y + 1.58 + Math.sin(player.terrainPitch) * 2.4 + camState.dipOffset * 0.45;
  const desiredLookZ = player.z - backZ * lookAhead - rightZ * (player.turnRate * 0.6);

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

  const targetFov = player.isSprinting
    ? 81.5
    : lerp(59.0, 71.5, clamp(player.speed / 20.5, 0, 1));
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

  if (player.started && tInfo.bw.dominant !== player.currentBiomeId) {
    player.currentBiomeId = tInfo.bw.dominant;
    showBiomeAnnouncement(player.currentBiomeId);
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

  const stamPct = Math.round(player.stamina * 100);
  ui.staminaPct.textContent = `${stamPct}%`;
  ui.staminaBar.style.transform = `scaleX(${player.stamina.toFixed(3)})`;
  ui.staminaBar.classList.toggle('depleted', player.staminaExhausted);

  composer.render();
}

requestAnimationFrame(animate);
