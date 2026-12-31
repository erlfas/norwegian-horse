import test from 'node:test';
import assert from 'node:assert/strict';
import { CourierRunSystem, COURIER_CONFIG } from '../src/gameplay/CourierRunSystem.js';
import { getForkStateAtZ } from '../src/math/terrain.js';

test('CourierRunSystem: Fjellstue checkpoints sit strictly on unified main trail outside all fork splits', () => {
  // Verify first 12 Fjellstuer (up to ~13 km) never collide with a dual-branch trail fork
  for (let k = 1; k <= 12; k++) {
    const zGate = -(k * COURIER_CONFIG.FJELLSTUE_INTERVAL);
    const fk = getForkStateAtZ(zGate);
    assert.equal(
      fk.active,
      false,
      `Fjellstue #${k} at z=${zGate} must sit on unified main trail, not inside an active fork`
    );
  }
});

test('CourierRunSystem: checkpoint arrival extends clock, advances Wilderness Tier, and restores Saddle Stability', () => {
  const events = [];
  const courier = new CourierRunSystem((evt) => events.push(evt));

  const player = { started: true, gameOver: false, rawDistance: 0, distanceTraveled: 0 };

  // Erode 1 stability from a wolf heel-nip (3 -> 2)
  assert.equal(courier.damageStability('wolf_nip', { distance: 250 }), true);
  assert.equal(courier.stability, 2);
  // Grace window blocks immediate double-hit on consecutive frame
  assert.equal(courier.damageStability('crash', { distance: 252 }), false);
  assert.equal(courier.stability, 2);

  // Advance 50 seconds and cross first Fjellstue at 1,080 m
  courier.update(50.0, player);
  assert.ok(Math.abs(courier.timeLeft - 22.0) < 1e-6);

  player.rawDistance = COURIER_CONFIG.FJELLSTUE_INTERVAL + 4;
  player.distanceTraveled = player.rawDistance;
  const snap = courier.update(0.1, player);

  assert.equal(snap.checkpointsReached, 1);
  assert.equal(snap.tier, 2);
  assert.equal(snap.stability, 3, 'Reaching Fjellstue restores +1 Saddle Stability');
  assert.ok(snap.timeLeft > 75.0, 'Reaching Fjellstue grants substantial dispatch time extension');
  assert.equal(events.some((e) => e.type === 'checkpoint_reached' && e.tier === 2), true);
});

test('CourierRunSystem: time expiry and 0 Saddle Stability trigger game_over and reset() restores fresh run', () => {
  const events = [];
  const courier = new CourierRunSystem((evt) => events.push(evt));
  const player = { started: true, gameOver: false, rawDistance: 640, distanceTraveled: 760 };

  // 1. Time expiry
  courier.update(COURIER_CONFIG.INITIAL_TIME_SEC + 1.0, player, {
    flowScore: 1450,
    peakMultiplier: 4,
    packsOutrun: 1
  });
  assert.equal(courier.gameOver, true);
  assert.equal(courier.gameOverReason, 'time_expired');
  assert.equal(courier.summary.distance, 760);
  assert.equal(courier.summary.flowScore, 1450);
  assert.equal(courier.summary.peakMultiplier, 4);

  // 2. Reset for Ride Again
  courier.reset();
  assert.equal(courier.gameOver, false);
  assert.equal(courier.tier, 1);
  assert.equal(courier.stability, COURIER_CONFIG.MAX_STABILITY);
  assert.equal(courier.timeLeft, COURIER_CONFIG.INITIAL_TIME_SEC);

  // 3. Unseated after 3 distinct hits separated by grace duration
  for (let hit = 0; hit < COURIER_CONFIG.MAX_STABILITY; hit++) {
    courier.damageStability('wolf_nip', { distance: 400 + hit * 50 });
    courier.update(COURIER_CONFIG.STABILITY_GRACE_SEC + 0.1, player);
  }
  assert.equal(courier.gameOver, true);
  assert.equal(courier.gameOverReason, 'unseated');
  assert.equal(events.at(-1).reason, 'unseated');
});
