// ============================================================================
// SWEPT ANTI-TUNNELING ROCK & OBSTACLE COLLISION RESOLVER
// Ensures the horse can NEVER ghost or tunnel through big granite boulders,
// jagged alpine crags, or unjumped trail boulders—even at full sprint speed
// or during an active stumbleCooldown from an earlier tree/log brush.
// ============================================================================

const _hitResult = {
  type: 'none', // 'none' | 'fatal_rock' | 'stumble'
  obsKind: '',
  obs: null,
  clampedX: 0,
  clampedZ: 0,
  rollSide: 1
};

// Closest point on 2D segment A(ax, az) -> B(bx, bz) to circle center C(cx, cz)
export function closestPointOnSegment2D(ax, az, bx, bz, cx, cz, out) {
  const abx = bx - ax;
  const abz = bz - az;
  const abLenSq = abx * abx + abz * abz;
  if (abLenSq < 1e-8) {
    out.x = ax;
    out.z = az;
    out.t = 0;
    return out;
  }
  let t = ((cx - ax) * abx + (cz - az) * abz) / abLenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  out.x = ax + abx * t;
  out.z = az + abz * t;
  out.t = t;
  return out;
}

const _segPt = { x: 0, z: 0, t: 0 };

export function resolveObstacleCollision({
  prevX,
  prevZ,
  x,
  z,
  heading,
  clearance,
  stumbleCooldown,
  nearbyObstacles
}) {
  _hitResult.type = 'none';
  _hitResult.obsKind = '';
  _hitResult.obs = null;
  _hitResult.clampedX = x;
  _hitResult.clampedZ = z;
  _hitResult.rollSide = 1;

  const fwdX = -Math.sin(heading);
  const fwdZ = -Math.cos(heading);
  const rightX = Math.cos(heading);
  const rightZ = -Math.sin(heading);

  // Horse chest leads center by ~0.62m along heading; sweep from previous center to current chest!
  const chestLead = 0.62;
  const endX = x + fwdX * chestLead;
  const endZ = z + fwdZ * chestLead;

  // PASS 1: FATAL GRANITE ROCKS ('boulder', 'crag', and unjumped 'rock_ledge')
  // Checked unconditionally—stumbleCooldown NEVER allows ghosting through solid stone!
  for (let i = 0; i < nearbyObstacles.length; i++) {
    const obs = nearbyObstacles[i];

    if (obs.kind === 'boulder' || obs.kind === 'crag') {
      if (clearance >= obs.height) continue;

      const horseBodyR = 0.52;
      const minR = obs.radius + horseBodyR;
      closestPointOnSegment2D(prevX, prevZ, endX, endZ, obs.x, obs.z, _segPt);

      const dx = _segPt.x - obs.x;
      const dz = _segPt.z - obs.z;
      const d2 = dx * dx + dz * dz;

      if (d2 < minR * minR) {
        // Push horse strictly outside the rock surface along the approach normal so zero clipping occurs!
        let nx = prevX - obs.x;
        let nz = prevZ - obs.z;
        let nLen = Math.hypot(nx, nz);
        if (nLen < 1e-4) {
          nx = -fwdX;
          nz = -fwdZ;
          nLen = 1.0;
        }
        nx /= nLen;
        nz /= nLen;

        const stopDist = minR + 0.14;
        _hitResult.type = 'fatal_rock';
        _hitResult.obsKind = obs.kind;
        _hitResult.obs = obs;
        _hitResult.clampedX = obs.x + nx * stopDist;
        _hitResult.clampedZ = obs.z + nz * stopDist;
        const sideDot = (obs.x - x) * rightX + (obs.z - z) * rightZ;
        _hitResult.rollSide = sideDot >= 0 ? -1 : 1;
        return _hitResult;
      }
    } else if (obs.kind === 'rock_ledge') {
      // Low trail granite boulder: jumpable when airborne above jumpHeight * 0.56, fatal if ridden straight into!
      if (clearance >= obs.jumpHeight * 0.56) continue;

      const cosY = Math.cos(-obs.yaw);
      const sinY = Math.sin(-obs.yaw);

      // Check both horse center and leading chest against oriented boulder box
      for (let p = 0; p < 2; p++) {
        const px = p === 0 ? endX : x;
        const pz = p === 0 ? endZ : z;
        const rdx = px - obs.x;
        const rdz = pz - obs.z;
        const localX = rdx * cosY - rdz * sinY;
        const localZ = rdx * sinY + rdz * cosY;

        if (Math.abs(localX) < obs.halfWidth + 0.25 && Math.abs(localZ) < obs.depth + 0.25) {
          // Stop horse cleanly against the front face of the oriented rock ledge
          const prevLocalZ = (prevX - obs.x) * sinY + (prevZ - obs.z) * cosY;
          const faceSign = prevLocalZ >= 0 ? 1 : -1;
          const clampedLocalZ = faceSign * (obs.depth + 0.55);
          const clampedLocalX = Math.max(-obs.halfWidth, Math.min(obs.halfWidth, localX));

          const cosInv = Math.cos(obs.yaw);
          const sinInv = Math.sin(obs.yaw);
          _hitResult.type = 'fatal_rock';
          _hitResult.obsKind = 'rock_ledge';
          _hitResult.obs = obs;
          _hitResult.clampedX = obs.x + clampedLocalX * cosInv - clampedLocalZ * sinInv;
          _hitResult.clampedZ = obs.z + clampedLocalX * sinInv + clampedLocalZ * cosInv;
          _hitResult.rollSide = localX >= 0 ? 1 : -1;
          return _hitResult;
        }
      }
    }
  }

  // PASS 2: NON-FATAL TREES, FALLEN LOGS & STREAM ROCKS
  for (let i = 0; i < nearbyObstacles.length; i++) {
    const obs = nearbyObstacles[i];

    if (obs.kind === 'tree') {
      if (clearance >= obs.height) continue;
      const minR = obs.radius + 0.48;
      closestPointOnSegment2D(prevX, prevZ, x, z, obs.x, obs.z, _segPt);
      const dx = x - obs.x;
      const dz = z - obs.z;
      const segDx = _segPt.x - obs.x;
      const segDz = _segPt.z - obs.z;
      if (segDx * segDx + segDz * segDz < minR * minR) {
        const d = Math.hypot(dx, dz) || 0.01;
        // Always deflect physically outside tree trunk even during stumbleCooldown!
        _hitResult.clampedX = obs.x + (dx / d) * (minR + 0.12);
        _hitResult.clampedZ = obs.z + (dz / d) * (minR + 0.12);
        if (stumbleCooldown <= 0) {
          _hitResult.type = 'stumble';
          _hitResult.obsKind = 'tree';
          _hitResult.obs = obs;
          return _hitResult;
        }
      }
    } else if (obs.kind === 'log' || obs.kind === 'stream_rocks') {
      if (stumbleCooldown > 0 || clearance >= obs.jumpHeight * 0.58) continue;

      const dx = x - obs.x;
      const dz = z - obs.z;
      const cosY = Math.cos(-obs.yaw);
      const sinY = Math.sin(-obs.yaw);
      const localX = dx * cosY - dz * sinY;
      const localZ = dx * sinY + dz * cosY;

      if (Math.abs(localX) < obs.halfWidth && Math.abs(localZ) < obs.depth) {
        _hitResult.type = 'stumble';
        _hitResult.obsKind = obs.kind;
        _hitResult.obs = obs;
        return _hitResult;
      }
    }
  }

  return _hitResult;
}
