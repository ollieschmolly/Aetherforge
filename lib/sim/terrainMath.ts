export interface TerrainConfig {
  size: number;
  segments: number;
  waterLevel: number;
}

export const DEFAULT_TERRAIN_CONFIG: TerrainConfig = {
  size: 140,
  segments: 128,
  waterLevel: -0.55,
};

export interface TerrainField {
  size: number;
  segments: number;
  stride: number;
  waterLevel: number;
  baseHeights: Float32Array;
  heights: Float32Array;
  scorch: Float32Array;
  heat: Float32Array;
  frost: Float32Array;
  /** 1 for river & river-connected flooded crater cells below waterLevel, 0 for dry land / dry craters */
  waterFloodMask: Uint8Array;
}

export interface FoundationSupport {
  /** 0..1 fraction of building base still solidly supported by terrain */
  supportRatio: number;
  /** Average vertical terrain drop below original baseY across footprint */
  avgDrop: number;
  /** Normalized horizontal direction pointing toward the deepest undercut (tipping direction) */
  tiltDirX: number;
  tiltDirZ: number;
}

export interface DirtyBounds {
  minIx: number;
  maxIx: number;
  minIz: number;
  maxIz: number;
}

/**
 * Winding alpine river center X coordinate as a function of world Z.
 */
export function riverCenterX(z: number): number {
  return Math.sin(z * 0.052) * 9.5 + Math.cos(z * 0.025 + 0.6) * 4.2 + 4.0;
}

/**
 * River half-width at world Z.
 */
export function riverHalfWidth(z: number): number {
  return 5.4 + Math.sin(z * 0.08 + 1.1) * 0.85;
}

/**
 * Deterministic multi-octave trigonometric value noise for natural hills and ridges.
 */
function smoothValleyNoise(x: number, z: number): number {
  const n1 = Math.sin(x * 0.065 + 0.4) * Math.cos(z * 0.058 - 0.3) * 1.4;
  const n2 = Math.sin((x + z) * 0.11 + 1.2) * 0.55;
  const n3 = Math.cos((x * 0.17 - z * 0.14) + 2.1) * 0.28;
  return n1 + n2 + n3;
}

/**
 * Computes the pristine alpine valley elevation at world (x, z).
 * Playable valley basin stays gently rolling around 0.8..2.6m while outer cliffs rise naturally to 12..22m.
 */
export function computeBaseTerrainHeight(x: number, z: number): number {
  const rCenter = riverCenterX(z);
  const rHalf = riverHalfWidth(z);
  const distToRiver = Math.abs(x - rCenter);

  // Base rolling meadow
  let h = 1.35 + smoothValleyNoise(x, z) * 0.52;

  // Gentle flattened village terrace on the west side of the river (-26..-4, -18..18)
  const villageDx = (x + 15) / 18;
  const villageDz = (z - 1) / 20;
  const villageDist = Math.sqrt(villageDx * villageDx + villageDz * villageDz);
  if (villageDist < 1.35) {
    const t = Math.max(0, Math.min(1, 1 - villageDist / 1.35));
    const smoothT = t * t * (3 - 2 * t);
    h = h * (1 - smoothT * 0.72) + 1.45 * (smoothT * 0.72);
  }

  // Natural encircling alpine foothills & cliffs beyond radius 40m so the world never feels like a box
  const radial = Math.sqrt(x * x + z * z);
  if (radial > 37) {
    const rimT = Math.min(1, (radial - 37) / 31);
    const ridgeNoise =
      1.0 +
      0.32 * Math.sin(Math.atan2(z, x) * 5.0 + 0.7) +
      0.18 * Math.cos(Math.atan2(z, x) * 9.0 - 1.3) +
      0.15 * Math.sin(x * 0.12) * Math.cos(z * 0.12);
    // Keep narrow valley gorge exits open along the river channel north & south
    const riverPass =
      distToRiver < rHalf * 2.1 ? Math.pow(distToRiver / (rHalf * 2.1), 1.6) : 1.0;
    h += rimT * rimT * 17.5 * ridgeNoise * (0.25 + 0.75 * riverPass);
  }

  // Carve the winding river valley & submerged riverbed
  const bankOuter = rHalf + 5.2;
  if (distToRiver < bankOuter) {
    const u = Math.max(0, Math.min(1, distToRiver / bankOuter));
    const bankCurve = u * u * (3 - 2 * u);
    const bedDepth = -2.25 + Math.sin(z * 0.19) * 0.14;
    // Inner channel stays deeply carved below waterLevel (-0.55)
    if (distToRiver < rHalf * 0.82) {
      h = bedDepth;
    } else {
      const innerT = (distToRiver - rHalf * 0.82) / (bankOuter - rHalf * 0.82);
      const s = innerT * innerT * (3 - 2 * innerT);
      h = bedDepth * (1 - s) + h * s * (0.75 + 0.25 * bankCurve);
    }
  }

  return h;
}

export function createTerrainField(
  config: TerrainConfig = DEFAULT_TERRAIN_CONFIG
): TerrainField {
  const { size, segments, waterLevel } = config;
  const stride = segments + 1;
  const count = stride * stride;
  const baseHeights = new Float32Array(count);
  const heights = new Float32Array(count);
  const scorch = new Float32Array(count);
  const heat = new Float32Array(count);
  const frost = new Float32Array(count);
  const waterFloodMask = new Uint8Array(count);

  const half = size * 0.5;
  const step = size / segments;

  for (let iz = 0; iz <= segments; iz++) {
    const z = -half + iz * step;
    for (let ix = 0; ix <= segments; ix++) {
      const x = -half + ix * step;
      const idx = iz * stride + ix;
      const h = computeBaseTerrainHeight(x, z);
      baseHeights[idx] = h;
      heights[idx] = h;
    }
  }

  const field: TerrainField = {
    size,
    segments,
    stride,
    waterLevel,
    baseHeights,
    heights,
    scorch,
    heat,
    frost,
    waterFloodMask,
  };
  recomputeWaterFloodMask(field);
  return field;
}

export function resetTerrainField(field: TerrainField): void {
  field.heights.set(field.baseHeights);
  field.scorch.fill(0);
  field.heat.fill(0);
  field.frost.fill(0);
  recomputeWaterFloodMask(field);
}

/**
 * Flood-fills from the natural river channel across the deformed terrain heightfield.
 * Any crater or sinkhole carved below `waterLevel` that breaches the riverbank becomes flooded (`1`),
 * whereas isolated inland craters stay dry (`0`).
 * Returns the total number of flooded grid cells.
 */
export function recomputeWaterFloodMask(field: TerrainField): number {
  const { stride, segments, size, waterLevel, heights, waterFloodMask } = field;
  waterFloodMask.fill(0);

  const half = size * 0.5;
  const step = size / segments;
  const threshold = waterLevel + 0.04;
  const queue = new Int32Array(stride * stride);
  let head = 0;
  let tail = 0;

  // Seed along the natural river channel centerline wherever bed is below waterLevel
  for (let iz = 0; iz <= segments; iz++) {
    const wz = -half + iz * step;
    const rx = riverCenterX(wz);
    const centerIx = Math.round(((rx + half) / size) * segments);
    for (let dx = -2; dx <= 2; dx++) {
      const ix = centerIx + dx;
      if (ix < 0 || ix > segments) continue;
      const idx = iz * stride + ix;
      if (waterFloodMask[idx] === 0 && heights[idx] < threshold) {
        waterFloodMask[idx] = 1;
        queue[tail++] = idx;
      }
    }
  }

  // 4-connected BFS outward into any breached crater or tributary below waterLevel
  while (head < tail) {
    const idx = queue[head++];
    const iz = Math.floor(idx / stride);
    const ix = idx - iz * stride;

    if (ix > 0) {
      const n = idx - 1;
      if (waterFloodMask[n] === 0 && heights[n] < threshold) {
        waterFloodMask[n] = 1;
        queue[tail++] = n;
      }
    }
    if (ix < segments) {
      const n = idx + 1;
      if (waterFloodMask[n] === 0 && heights[n] < threshold) {
        waterFloodMask[n] = 1;
        queue[tail++] = n;
      }
    }
    if (iz > 0) {
      const n = idx - stride;
      if (waterFloodMask[n] === 0 && heights[n] < threshold) {
        waterFloodMask[n] = 1;
        queue[tail++] = n;
      }
    }
    if (iz < segments) {
      const n = idx + stride;
      if (waterFloodMask[n] === 0 && heights[n] < threshold) {
        waterFloodMask[n] = 1;
        queue[tail++] = n;
      }
    }
  }

  return tail;
}

/**
 * Returns true if world (x, z) lies inside a river-connected flooded basin or crater below waterLevel.
 */
export function sampleFloodedWater(field: TerrainField, x: number, z: number): boolean {
  const half = field.size * 0.5;
  const ix = Math.max(0, Math.min(field.segments, Math.round(((x + half) / field.size) * field.segments)));
  const iz = Math.max(0, Math.min(field.segments, Math.round(((z + half) / field.size) * field.segments)));
  return field.waterFloodMask[iz * field.stride + ix] === 1;
}

/**
 * Bilinearly samples terrain frost coating (0..1) at world (x, z).
 */
export function sampleTerrainFrost(field: TerrainField, x: number, z: number): number {
  const half = field.size * 0.5;
  const fx = ((x + half) / field.size) * field.segments;
  const fz = ((z + half) / field.size) * field.segments;

  const ix0 = Math.max(0, Math.min(field.segments - 1, Math.floor(fx)));
  const iz0 = Math.max(0, Math.min(field.segments - 1, Math.floor(fz)));
  const ix1 = ix0 + 1;
  const iz1 = iz0 + 1;

  const tx = Math.max(0, Math.min(1, fx - ix0));
  const tz = Math.max(0, Math.min(1, fz - iz0));

  const s = field.stride;
  const f00 = field.frost[iz0 * s + ix0];
  const f10 = field.frost[iz0 * s + ix1];
  const f01 = field.frost[iz1 * s + ix0];
  const f11 = field.frost[iz1 * s + ix1];

  const fx0 = f00 + (f10 - f00) * tx;
  const fx1 = f01 + (f11 - f01) * tx;
  return fx0 + (fx1 - fx0) * tz;
}

/**
 * Evaluates how much solid ground remains beneath a structure's footprint.
 * When craters or black-hole erosion carve beneath a building's foundation, `supportRatio` drops
 * and `(tiltDirX, tiltDirZ)` points toward the undercut so the structure tips into the crater.
 */
export function computeFoundationSupport(
  field: TerrainField,
  x: number,
  z: number,
  radius: number,
  baseY: number
): FoundationSupport {
  const sampleR = Math.max(0.9, radius * 0.78);
  let supportedWeight = 0;
  let totalWeight = 0;
  let dropSum = 0;
  let dirX = 0;
  let dirZ = 0;

  // Center sample (weight 2) + 8 perimeter points (weight 1 each)
  const samples: Array<[number, number, number]> = [[0, 0, 2.0]];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    samples.push([Math.cos(a) * sampleR, Math.sin(a) * sampleR, 1.0]);
  }

  for (const [ox, oz, w] of samples) {
    const h = sampleTerrainHeight(field, x + ox, z + oz);
    const drop = Math.max(0, baseY - h);
    dropSum += drop * w;
    totalWeight += w;

    // A sample loses support progressively between 0.35m and 1.35m of erosion below baseY
    const localSupport = Math.max(0, Math.min(1, 1 - (drop - 0.35) / 1.0));
    supportedWeight += localSupport * w;

    if (drop > 0.3 && (ox !== 0 || oz !== 0)) {
      dirX += ox * drop;
      dirZ += oz * drop;
    }
  }

  const len = Math.sqrt(dirX * dirX + dirZ * dirZ);
  return {
    supportRatio: totalWeight > 0 ? supportedWeight / totalWeight : 1,
    avgDrop: totalWeight > 0 ? dropSum / totalWeight : 0,
    tiltDirX: len > 1e-4 ? dirX / len : 1,
    tiltDirZ: len > 1e-4 ? dirZ / len : 0,
  };
}

/**
 * Bilinearly samples the live deformed terrain height at world (x, z).
 */
export function sampleTerrainHeight(field: TerrainField, x: number, z: number): number {
  const half = field.size * 0.5;
  const fx = ((x + half) / field.size) * field.segments;
  const fz = ((z + half) / field.size) * field.segments;

  const ix0 = Math.max(0, Math.min(field.segments - 1, Math.floor(fx)));
  const iz0 = Math.max(0, Math.min(field.segments - 1, Math.floor(fz)));
  const ix1 = ix0 + 1;
  const iz1 = iz0 + 1;

  const tx = Math.max(0, Math.min(1, fx - ix0));
  const tz = Math.max(0, Math.min(1, fz - iz0));

  const s = field.stride;
  const h00 = field.heights[iz0 * s + ix0];
  const h10 = field.heights[iz0 * s + ix1];
  const h01 = field.heights[iz1 * s + ix0];
  const h11 = field.heights[iz1 * s + ix1];

  const hx0 = h00 + (h10 - h00) * tx;
  const hx1 = h01 + (h11 - h01) * tx;
  return hx0 + (hx1 - hx0) * tz;
}

/**
 * Computes approximate terrain surface normal at world (x, z).
 */
export function sampleTerrainNormal(
  field: TerrainField,
  x: number,
  z: number
): { x: number; y: number; z: number } {
  const eps = field.size / field.segments;
  const hL = sampleTerrainHeight(field, x - eps, z);
  const hR = sampleTerrainHeight(field, x + eps, z);
  const hD = sampleTerrainHeight(field, x, z - eps);
  const hU = sampleTerrainHeight(field, x, z + eps);

  const nx = hL - hR;
  const ny = 2.0 * eps;
  const nz = hD - hU;
  const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
  return { x: nx / len, y: ny / len, z: nz / len };
}

function getGridRange(
  field: TerrainField,
  cx: number,
  cz: number,
  radius: number
): DirtyBounds {
  const half = field.size * 0.5;
  const step = field.size / field.segments;
  const minIx = Math.max(0, Math.floor((cx - radius + half) / step));
  const maxIx = Math.min(field.segments, Math.ceil((cx + radius + half) / step));
  const minIz = Math.max(0, Math.floor((cz - radius + half) / step));
  const maxIz = Math.min(field.segments, Math.ceil((cz + radius + half) / step));
  return { minIx, maxIx, minIz, maxIz };
}

/**
 * Carves a realistic impact crater with a deep parabolic bowl, raised ejecta rim,
 * scorched bedrock, and hot glowing magma heat that cools gradually.
 */
export function carveCrater(
  field: TerrainField,
  cx: number,
  cz: number,
  radius: number,
  depth: number
): DirtyBounds {
  const outerRadius = radius * 1.48;
  const bounds = getGridRange(field, cx, cz, outerRadius);
  const half = field.size * 0.5;
  const step = field.size / field.segments;

  for (let iz = bounds.minIz; iz <= bounds.maxIz; iz++) {
    const wz = -half + iz * step;
    const dz = wz - cz;
    for (let ix = bounds.minIx; ix <= bounds.maxIx; ix++) {
      const wx = -half + ix * step;
      const dx = wx - cx;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist >= outerRadius) continue;

      const idx = iz * field.stride + ix;
      const rNorm = dist / radius;

      // Subtle angular irregularity so craters feel organic rather than sterile cones
      const angle = Math.atan2(dz, dx);
      const jitter = 1.0 + 0.08 * Math.sin(angle * 5.0 + cx) + 0.05 * Math.cos(angle * 8.0 - cz);
      const rn = rNorm / jitter;

      if (rn < 1.0) {
        // Parabolic bowl excavation
        const bowl = Math.pow(1.0 - rn * rn, 1.35);
        field.heights[idx] = Math.max(-7.5, field.heights[idx] - depth * bowl);
        const scorchAmt = Math.min(1, 0.72 + 0.28 * (1 - rn));
        field.scorch[idx] = Math.max(field.scorch[idx], scorchAmt);
        field.heat[idx] = Math.max(field.heat[idx], Math.pow(1 - rn, 0.75));
        field.frost[idx] = 0;
      } else if (rn < 1.48) {
        // Raised ejecta rim
        const rimT = (rn - 1.0) / 0.48;
        const rimBell = Math.sin(rimT * Math.PI);
        field.heights[idx] += depth * 0.24 * rimBell * rimBell;
        field.scorch[idx] = Math.max(field.scorch[idx], (1 - rimT) * 0.85);
        field.heat[idx] = Math.max(field.heat[idx], (1 - rimT) * 0.55);
        field.frost[idx] = Math.max(0, field.frost[idx] - (1 - rimT));
      }
    }
  }

  return bounds;
}

/**
 * Scorches terrain, heats embers, and melts frost (used by Inferno spell).
 */
export function applyTerrainFire(
  field: TerrainField,
  cx: number,
  cz: number,
  radius: number,
  intensity = 1.0
): DirtyBounds {
  const bounds = getGridRange(field, cx, cz, radius);
  const half = field.size * 0.5;
  const step = field.size / field.segments;

  for (let iz = bounds.minIz; iz <= bounds.maxIz; iz++) {
    const wz = -half + iz * step;
    const dz = wz - cz;
    for (let ix = bounds.minIx; ix <= bounds.maxIx; ix++) {
      const wx = -half + ix * step;
      const dx = wx - cx;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist >= radius) continue;

      const t = 1 - dist / radius;
      const falloff = t * t * (3 - 2 * t) * intensity;
      const idx = iz * field.stride + ix;
      field.scorch[idx] = Math.min(1, field.scorch[idx] + falloff * 0.85);
      field.heat[idx] = Math.min(1, field.heat[idx] + falloff * 0.95);
      field.frost[idx] = Math.max(0, field.frost[idx] - falloff * 1.4);
    }
  }

  return bounds;
}

/**
 * Coats terrain in persistent rime frost and cools hot embers (used by Frost spell).
 */
export function applyTerrainFrost(
  field: TerrainField,
  cx: number,
  cz: number,
  radius: number,
  intensity = 1.0
): DirtyBounds {
  const bounds = getGridRange(field, cx, cz, radius);
  const half = field.size * 0.5;
  const step = field.size / field.segments;

  for (let iz = bounds.minIz; iz <= bounds.maxIz; iz++) {
    const wz = -half + iz * step;
    const dz = wz - cz;
    for (let ix = bounds.minIx; ix <= bounds.maxIx; ix++) {
      const wx = -half + ix * step;
      const dx = wx - cx;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist >= radius) continue;

      const t = 1 - dist / radius;
      const falloff = t * t * (3 - 2 * t) * intensity;
      const idx = iz * field.stride + ix;
      field.frost[idx] = Math.min(1, field.frost[idx] + falloff * 1.15);
      field.heat[idx] = Math.max(0, field.heat[idx] - falloff * 1.5);
      field.scorch[idx] = Math.max(0, field.scorch[idx] - falloff * 0.35);
    }
  }

  return bounds;
}

/**
 * Gravitational erosion beneath a Black Hole: pulls a central spire/warp or carves a vortex depression.
 */
export function applyGravityErosion(
  field: TerrainField,
  cx: number,
  cz: number,
  radius: number,
  dt: number
): DirtyBounds {
  const bounds = getGridRange(field, cx, cz, radius);
  const half = field.size * 0.5;
  const step = field.size / field.segments;

  for (let iz = bounds.minIz; iz <= bounds.maxIz; iz++) {
    const wz = -half + iz * step;
    const dz = wz - cz;
    for (let ix = bounds.minIx; ix <= bounds.maxIx; ix++) {
      const wx = -half + ix * step;
      const dx = wx - cx;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist >= radius) continue;

      const rn = dist / radius;
      const idx = iz * field.stride + ix;
      // Carves an eerie terraced sinkhole beneath the event horizon as earth is ripped skyward
      const pull = Math.pow(1 - rn, 1.8) * dt * 1.15;
      field.heights[idx] = Math.max(-6.8, field.heights[idx] - pull);
      field.scorch[idx] = Math.min(1, field.scorch[idx] + pull * 0.35);
    }
  }

  return bounds;
}

/**
 * Cools molten crater heat slowly over time while preserving charred scorch marks.
 */
export function coolTerrainHeat(field: TerrainField, dt: number): boolean {
  let changed = false;
  const decay = dt * 0.14;
  for (let i = 0; i < field.heat.length; i++) {
    if (field.heat[i] > 0.001) {
      field.heat[i] = Math.max(0, field.heat[i] - decay);
      changed = true;
    }
  }
  return changed;
}
