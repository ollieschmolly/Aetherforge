import {
  sampleFloodedWater,
  sampleTerrainFrost,
  sampleTerrainHeight,
  type TerrainField,
} from './terrainMath';
import {
  isPointInRiver,
  sampleRiverFreeze,
  type RiverFreezeGrid,
} from './worldLogic';

export interface FirstPersonState {
  x: number;
  y: number; // feet elevation in world space
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  grounded: boolean;
  coyoteTimer: number;
  onIce: boolean;
  inWater: boolean;
  bobPhase: number;
  bobAmount: number;
}

export interface FirstPersonInput {
  forward: number; // -1..1
  right: number; // -1..1
  jump: boolean;
  sprint: boolean;
}

export interface CylinderObstacle {
  x: number;
  z: number;
  radius: number;
}

export const FP_EYE_HEIGHT = 1.85;
export const FP_PLAYER_RADIUS = 0.65;
export const FP_WALK_SPEED = 8.8;
export const FP_SPRINT_SPEED = 14.5;
export const FP_JUMP_SPEED = 9.4;
export const FP_GRAVITY = 24.0;
export const FP_WORLD_LIMIT = 48;

export function createFirstPersonState(
  x: number,
  y: number,
  z: number,
  yaw = 0.4,
  pitch = -0.05
): FirstPersonState {
  return {
    x,
    y,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw,
    pitch,
    grounded: true,
    coyoteTimer: 0.12,
    onIce: false,
    inWater: false,
    bobPhase: 0,
    bobAmount: 0,
  };
}

/**
 * Resolves a clear, open spawn location for First-Person Mode so the wizard never spawns
 * inside a house, watchtower, or deep liquid river channel.
 */
export function findSafeWizardSpawn(
  preferredX: number,
  preferredZ: number,
  field: TerrainField,
  riverGrid: RiverFreezeGrid,
  obstacles: readonly CylinderObstacle[]
): { x: number; y: number; z: number } {
  let x = Math.max(-FP_WORLD_LIMIT + 4, Math.min(FP_WORLD_LIMIT - 4, preferredX));
  let z = Math.max(-FP_WORLD_LIMIT + 4, Math.min(FP_WORLD_LIMIT - 4, preferredZ));

  // Iteratively push out of any intact building footprint
  for (let pass = 0; pass < 4; pass++) {
    let pushed = false;
    for (const obs of obstacles) {
      const dx = x - obs.x;
      const dz = z - obs.z;
      const minDist = obs.radius + FP_PLAYER_RADIUS + 1.4;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist) {
        const dist = Math.sqrt(distSq);
        const nx = dist > 1e-4 ? dx / dist : 0.707;
        const nz = dist > 1e-4 ? dz / dist : 0.707;
        x = obs.x + nx * minDist;
        z = obs.z + nz * minDist;
        pushed = true;
      }
    }
    if (!pushed) break;
  }

  x = Math.max(-FP_WORLD_LIMIT + 4, Math.min(FP_WORLD_LIMIT - 4, x));
  z = Math.max(-FP_WORLD_LIMIT + 4, Math.min(FP_WORLD_LIMIT - 4, z));

  const surf = computeSupportSurface(x, z, field, riverGrid);
  return { x, y: surf.surfaceY, z };
}

/**
 * Computes the walkable surface elevation at (x, z), accounting for deformed craters,
 * flooded river-connected craters, frozen ice sheets (solid walkable at waterLevel), and liquid wading.
 */
export function computeSupportSurface(
  x: number,
  z: number,
  field: TerrainField,
  riverGrid: RiverFreezeGrid
): { surfaceY: number; onIce: boolean; inWater: boolean } {
  const terrainY = sampleTerrainHeight(field, x, z);
  const inRiver = isPointInRiver(x, z, 1.2);
  const inFlood = sampleFloodedWater(field, x, z);

  if (terrainY < field.waterLevel && (inRiver || inFlood)) {
    const freeze = Math.max(
      inRiver ? sampleRiverFreeze(riverGrid, x, z) : 0,
      sampleTerrainFrost(field, x, z)
    );
    if (freeze > 0.42) {
      return { surfaceY: field.waterLevel, onIce: true, inWater: false };
    }
    // Wading/swimming level in unfrozen water so player never sinks underneath the surface
    const wadeY = Math.max(terrainY, field.waterLevel - 0.65);
    return { surfaceY: wadeY, onIce: false, inWater: true };
  }
  return { surfaceY: terrainY, onIce: false, inWater: false };
}

/**
 * Advances First-Person wizard kinematics: WASD walk/sprint, Space jump with coyote time,
 * frozen river skating physics, crater slope climbing, and building wall sliding.
 */
export function stepFirstPersonController(
  state: FirstPersonState,
  input: FirstPersonInput,
  field: TerrainField,
  riverGrid: RiverFreezeGrid,
  obstacles: readonly CylinderObstacle[],
  dt: number
): void {
  const clampedDt = Math.min(Math.max(dt, 0.001), 0.05);

  // Camera forward/right basis on XZ plane
  const fwdX = -Math.sin(state.yaw);
  const fwdZ = -Math.cos(state.yaw);
  const rightX = Math.cos(state.yaw);
  const rightZ = -Math.sin(state.yaw);

  let wishX = fwdX * input.forward + rightX * input.right;
  let wishZ = fwdZ * input.forward + rightZ * input.right;
  const wishLen = Math.sqrt(wishX * wishX + wishZ * wishZ);
  if (wishLen > 1e-4) {
    wishX /= wishLen;
    wishZ /= wishLen;
  }

  const baseSpeed = input.sprint ? FP_SPRINT_SPEED : FP_WALK_SPEED;
  const speedScale = state.inWater ? 0.68 : state.onIce ? 1.12 : 1.0;
  const targetVx = wishX * baseSpeed * speedScale;
  const targetVz = wishZ * baseSpeed * speedScale;

  // Responsive land acceleration, playful low-friction glide on frozen river ice
  const accelRate = state.grounded ? (state.onIce ? 3.2 : 14.0) : 4.8;
  const blend = 1 - Math.exp(-accelRate * clampedDt);
  state.vx += (targetVx - state.vx) * blend;
  state.vz += (targetVz - state.vz) * blend;

  // Coyote time + Jump
  if (state.grounded) {
    state.coyoteTimer = 0.12;
  } else {
    state.coyoteTimer = Math.max(0, state.coyoteTimer - clampedDt);
  }

  if (input.jump && (state.grounded || state.coyoteTimer > 0 || state.inWater)) {
    state.vy = state.inWater ? FP_JUMP_SPEED * 0.88 : FP_JUMP_SPEED;
    state.grounded = false;
    state.coyoteTimer = 0;
  }

  // Gravity & vertical integration
  state.vy -= FP_GRAVITY * clampedDt;
  state.x += state.vx * clampedDt;
  state.z += state.vz * clampedDt;
  state.y += state.vy * clampedDt;

  // Slide cleanly around intact building footprints
  for (const obs of obstacles) {
    const dx = state.x - obs.x;
    const dz = state.z - obs.z;
    const minDist = obs.radius + FP_PLAYER_RADIUS;
    const distSq = dx * dx + dz * dz;
    if (distSq < minDist * minDist) {
      const dist = Math.sqrt(distSq);
      const nx = dist > 1e-4 ? dx / dist : 1;
      const nz = dist > 1e-4 ? dz / dist : 0;
      state.x = obs.x + nx * minDist;
      state.z = obs.z + nz * minDist;
      // Remove inward radial velocity component so sliding along walls is smooth
      const vn = state.vx * nx + state.vz * nz;
      if (vn < 0) {
        state.vx -= vn * nx;
        state.vz -= vn * nz;
      }
    }
  }

  // Clamp inside alpine valley cliffs
  state.x = Math.max(-FP_WORLD_LIMIT, Math.min(FP_WORLD_LIMIT, state.x));
  state.z = Math.max(-FP_WORLD_LIMIT, Math.min(FP_WORLD_LIMIT, state.z));

  // Grounding against live terrain heightfield & frozen river surface
  const surf = computeSupportSurface(state.x, state.z, field, riverGrid);
  state.onIce = surf.onIce;
  state.inWater = surf.inWater;

  if (state.y <= surf.surfaceY) {
    state.y = surf.surfaceY;
    if (state.vy < 0) state.vy = 0;
    state.grounded = true;
  } else if (state.grounded && state.y - surf.surfaceY < 0.45 && state.vy <= 0) {
    // Stick smoothly when descending gentle hills or crater slopes
    state.y = surf.surfaceY;
    state.vy = 0;
    state.grounded = true;
  } else {
    state.grounded = false;
  }

  // Smooth viewmodel & camera head-bob while walking on ground
  const horizSpeed = Math.sqrt(state.vx * state.vx + state.vz * state.vz);
  const bobTarget = state.grounded && horizSpeed > 0.6 ? Math.min(1, horizSpeed / FP_WALK_SPEED) : 0;
  state.bobAmount += (bobTarget - state.bobAmount) * (1 - Math.exp(-10 * clampedDt));
  if (state.bobAmount > 0.01) {
    state.bobPhase += clampedDt * (6.5 + horizSpeed * 0.45);
  }
}
