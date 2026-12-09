import { riverCenterX, riverHalfWidth } from './terrainMath';

export interface RiverFreezeGrid {
  width: number;
  length: number;
  zMin: number;
  zMax: number;
  cells: Float32Array;
}

export function createRiverFreezeGrid(
  width = 24,
  length = 96,
  zMin = -68,
  zMax = 68
): RiverFreezeGrid {
  return {
    width,
    length,
    zMin,
    zMax,
    cells: new Float32Array(width * length),
  };
}

export function resetRiverFreezeGrid(grid: RiverFreezeGrid): void {
  grid.cells.fill(0);
}

/**
 * Checks whether world point (x, z) lies inside or right along the river channel.
 */
export function isPointInRiver(x: number, z: number, margin = 1.4): boolean {
  const cx = riverCenterX(z);
  const hw = riverHalfWidth(z) + margin;
  return Math.abs(x - cx) <= hw;
}

/**
 * Applies frost (+delta > 0) or melt (+delta < 0) to the river's freeze field around (wx, wz).
 */
export function modifyRiverFreeze(
  grid: RiverFreezeGrid,
  wx: number,
  wz: number,
  radius: number,
  delta: number
): boolean {
  let changed = false;
  const zSpan = grid.zMax - grid.zMin;

  for (let iz = 0; iz < grid.length; iz++) {
    const v = iz / (grid.length - 1);
    const z = grid.zMin + v * zSpan;
    const dz = z - wz;
    if (Math.abs(dz) > radius) continue;

    const cx = riverCenterX(z);
    const hw = riverHalfWidth(z) * 1.18;

    for (let ix = 0; ix < grid.width; ix++) {
      const u = ix / (grid.width - 1);
      const x = cx + (u * 2 - 1) * hw;
      const dx = x - wx;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist >= radius) continue;

      const t = 1 - dist / radius;
      const smooth = t * t * (3 - 2 * t);
      const idx = iz * grid.width + ix;
      const prev = grid.cells[idx];
      const next = Math.max(0, Math.min(1, prev + delta * smooth));
      if (Math.abs(next - prev) > 1e-4) {
        grid.cells[idx] = next;
        changed = true;
      }
    }
  }

  return changed;
}

/**
 * Computes the percentage (0..100) of playable river surface currently frozen solid.
 */
export function computeRiverFrozenPercent(grid: RiverFreezeGrid): number {
  // Measure over the playable valley core (-46..46m)
  let sum = 0;
  let count = 0;
  const zSpan = grid.zMax - grid.zMin;

  for (let iz = 0; iz < grid.length; iz++) {
    const z = grid.zMin + (iz / (grid.length - 1)) * zSpan;
    if (z < -46 || z > 46) continue;
    for (let ix = 0; ix < grid.width; ix++) {
      sum += grid.cells[iz * grid.width + ix];
      count++;
    }
  }

  if (count === 0) return 0;
  return Math.round((sum / count) * 100);
}

/**
 * Samples the freeze amount [0..1] at world (wx, wz).
 */
export function sampleRiverFreeze(grid: RiverFreezeGrid, wx: number, wz: number): number {
  const zSpan = grid.zMax - grid.zMin;
  const v = (wz - grid.zMin) / zSpan;
  if (v < 0 || v > 1) return 0;
  const cx = riverCenterX(wz);
  const hw = riverHalfWidth(wz) * 1.18;
  const u = (wx - cx) / (2 * hw) + 0.5;
  if (u < 0 || u > 1) return 0;

  const iz = Math.max(0, Math.min(grid.length - 1, Math.round(v * (grid.length - 1))));
  const ix = Math.max(0, Math.min(grid.width - 1, Math.round(u * (grid.width - 1))));
  return grid.cells[iz * grid.width + ix];
}

export interface BurnState {
  burning: boolean;
  burnProgress: number; // 0 = pristine, 1 = completely burned down
  charAmount: number;
  collapsed: boolean;
}

/**
 * Pure fire progression step for wooden/stone village structures.
 * Returns whether the structure just crossed the collapse threshold this tick.
 */
export function stepStructureFire(
  state: BurnState,
  dt: number,
  burnRate = 0.145
): { justCollapsed: boolean } {
  if (!state.burning || state.collapsed) {
    return { justCollapsed: false };
  }

  state.burnProgress = Math.min(1, state.burnProgress + dt * burnRate);
  state.charAmount = Math.min(1, Math.max(state.charAmount, state.burnProgress * 1.25));

  if (state.burnProgress >= 1) {
    state.collapsed = true;
    state.burning = false;
    return { justCollapsed: true };
  }

  return { justCollapsed: false };
}

export interface GravityForceResult {
  ax: number;
  ay: number;
  az: number;
  distance: number;
  consumed: boolean;
}

/**
 * Computes inward gravitational attraction + tangential orbital swirl acceleration
 * toward an active Black Hole singularity.
 */
export function computeBlackHoleForce(
  objX: number,
  objY: number,
  objZ: number,
  bhX: number,
  bhY: number,
  bhZ: number,
  strength = 420,
  swirlStrength = 14,
  eventHorizonRadius = 2.2
): GravityForceResult {
  const dx = bhX - objX;
  const dy = bhY - objY;
  const dz = bhZ - objZ;
  const distSq = dx * dx + dy * dy + dz * dz;
  const dist = Math.sqrt(distSq);

  if (dist <= eventHorizonRadius) {
    return { ax: 0, ay: 0, az: 0, distance: dist, consumed: true };
  }

  const clampedDist = Math.max(dist, 2.4);
  const pullMag = Math.min(85, strength / (clampedDist * clampedDist * 0.12 + clampedDist));

  const invD = 1 / dist;
  const dirX = dx * invD;
  const dirY = dy * invD;
  const dirZ = dz * invD;

  // Tangential swirl around Y axis
  const horizLen = Math.sqrt(dx * dx + dz * dz) || 1;
  const tangX = -dz / horizLen;
  const tangZ = dx / horizLen;
  const swirlMag = swirlStrength / (1 + dist * 0.12);

  return {
    ax: dirX * pullMag + tangX * swirlMag,
    ay: dirY * pullMag + Math.max(0, (bhY - objY) * 1.2),
    az: dirZ * pullMag + tangZ * swirlMag,
    distance: dist,
    consumed: false,
  };
}
