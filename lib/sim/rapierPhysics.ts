import RAPIER from '@dimforge/rapier3d-compat';
import {
  sampleFloodedWater,
  sampleTerrainFrost,
  sampleTerrainHeight,
  type TerrainField,
} from './terrainMath';
import {
  computeBlackHoleForce,
  sampleRiverFreeze,
  type RiverFreezeGrid,
} from './worldLogic';

let rapierInitPromise: Promise<void> | null = null;

/**
 * Lazily initializes the Rapier 3D WASM module once per runtime.
 */
export function initRapier(): Promise<void> {
  if (!rapierInitPromise) {
    rapierInitPromise = RAPIER.init();
  }
  return rapierInitPromise;
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface QuatLike {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface ConvexBodyOptions {
  position: Vec3Like;
  quaternion?: QuatLike;
  scale?: Vec3Like;
  dynamic: boolean;
  density?: number;
  friction?: number;
  restitution?: number;
  linearDamping?: number;
  angularDamping?: number;
  ccd?: boolean;
  linvel?: Vec3Like;
  angvel?: Vec3Like;
}

export type DebrisColliderShape =
  | { kind: 'ball'; radius: number }
  | { kind: 'cuboid'; hx: number; hy: number; hz: number }
  | { kind: 'cylinder'; halfHeight: number; radius: number };

export interface DebrisBodyOptions {
  shape: DebrisColliderShape;
  position: Vec3Like;
  quaternion?: QuatLike;
  linvel: Vec3Like;
  angvel?: Vec3Like;
  density?: number;
  friction?: number;
  restitution?: number;
  linearDamping?: number;
  angularDamping?: number;
  ccd?: boolean;
}

/**
 * Downsamples a flat XYZ vertex buffer to at most `maxPoints` vertices (scaled by optional scale)
 * so Rapier convex hull construction remains sub-millisecond even for detailed sliced buildings.
 */
export function subsampleVerticesForHull(
  positions: ArrayLike<number>,
  maxPoints = 192,
  scale: Vec3Like = { x: 1, y: 1, z: 1 }
): Float32Array {
  const totalVerts = Math.floor(positions.length / 3);
  if (totalVerts <= 0) return new Float32Array(0);

  const stride = Math.max(1, Math.floor(totalVerts / maxPoints));
  const outCount = Math.ceil(totalVerts / stride);
  const out = new Float32Array(outCount * 3);
  let write = 0;

  for (let v = 0; v < totalVerts && write < out.length; v += stride) {
    const i3 = v * 3;
    out[write++] = positions[i3] * scale.x;
    out[write++] = positions[i3 + 1] * scale.y;
    out[write++] = positions[i3 + 2] * scale.z;
  }

  return write === out.length ? out : out.subarray(0, write);
}

/**
 * Computes AABB center and half-extents of a flat XYZ vertex buffer.
 */
export function computeVertexBounds(
  positions: ArrayLike<number>,
  scale: Vec3Like = { x: 1, y: 1, z: 1 }
): { center: Vec3Like; halfExtents: Vec3Like } {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i + 2 < positions.length; i += 3) {
    const x = positions[i] * scale.x;
    const y = positions[i + 1] * scale.y;
    const z = positions[i + 2] * scale.z;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  if (!Number.isFinite(minX)) {
    return {
      center: { x: 0, y: 0, z: 0 },
      halfExtents: { x: 0.5, y: 0.5, z: 0.5 },
    };
  }

  return {
    center: {
      x: (minX + maxX) * 0.5,
      y: (minY + maxY) * 0.5,
      z: (minZ + maxZ) * 0.5,
    },
    halfExtents: {
      x: Math.max(0.18, (maxX - minX) * 0.5),
      y: Math.max(0.18, (maxY - minY) * 0.5),
      z: Math.max(0.18, (maxZ - minZ) * 0.5),
    },
  };
}

/**
 * Builds the column-major Float32Array heightfield buffer expected by Rapier 3D
 * `ColliderDesc.heightfield(nrows, ncols, heights, scale)`.
 *
 * Rapier 3D (`parry3d::shape::HeightField`) maps:
 *  - row index `r` (0..nrows) along world Z in `[-size/2, +size/2]`
 *  - col index `c` (0..ncols) along world X in `[-size/2, +size/2]`
 *  - array index = `c * (nrows + 1) + r` (column-major)
 */
export function buildRapierHeightfieldData(
  field: TerrainField,
  resolution = 64,
  riverGrid?: RiverFreezeGrid
): Float32Array {
  const nrows = resolution;
  const ncols = resolution;
  const stride = nrows + 1;
  const heights = new Float32Array(stride * (ncols + 1));
  const half = field.size * 0.5;

  for (let c = 0; c <= ncols; c++) {
    const x = -half + (c / ncols) * field.size;
    for (let r = 0; r <= nrows; r++) {
      const z = -half + (r / nrows) * field.size;
      let h = sampleTerrainHeight(field, x, z);

      // Frozen river ice & frozen flooded craters act as solid physical surfaces at waterLevel!
      if (h < field.waterLevel) {
        const riverFreeze = riverGrid ? sampleRiverFreeze(riverGrid, x, z) : 0;
        const craterFreeze = sampleFloodedWater(field, x, z) ? sampleTerrainFrost(field, x, z) : 0;
        if (Math.max(riverFreeze, craterFreeze) > 0.42) {
          h = field.waterLevel;
        }
      }

      heights[c * stride + r] = h;
    }
  }

  return heights;
}

/**
 * Manages the Rapier 3D WASM rigid-body & terrain heightfield physics world.
 */
export class RapierPhysicsWorld {
  public readonly world: RAPIER.World;
  private terrainBody: RAPIER.RigidBody;
  private terrainCollider: RAPIER.Collider | null = null;
  private accumulator = 0;
  private readonly fixedDt = 1 / 60;
  private disposed = false;

  private constructor(gravityY = -19.8) {
    this.world = new RAPIER.World({ x: 0, y: gravityY, z: 0 });
    this.world.timestep = this.fixedDt;
    this.terrainBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  }

  public static async create(gravityY = -19.8): Promise<RapierPhysicsWorld> {
    await initRapier();
    return new RapierPhysicsWorld(gravityY);
  }

  /**
   * Rebuilds the live terrain heightfield collider from `TerrainField` (and optional frozen river surface).
   * Called on init, after Meteor craters, during Black Hole terrain erosion, when freezing/thawing river ice, and on world reset.
   */
  public rebuildTerrainHeightfield(
    field: TerrainField,
    resolution = 64,
    riverGrid?: RiverFreezeGrid
  ): void {
    if (this.disposed) return;

    if (this.terrainCollider) {
      this.world.removeCollider(this.terrainCollider, true);
      this.terrainCollider = null;
    }

    const heights = buildRapierHeightfieldData(field, resolution, riverGrid);
    const scale = new RAPIER.Vector3(field.size, 1.0, field.size);
    const desc = RAPIER.ColliderDesc.heightfield(resolution, resolution, heights, scale)
      .setFriction(0.78)
      .setRestitution(0.16);

    this.terrainCollider = this.world.createCollider(desc, this.terrainBody);
  }

  /**
   * Wakes sleeping dynamic rigid bodies within a horizontal radius so rubble & building halves
   * immediately tumble down newly carved crater walls or thawed ice.
   */
  public wakeBodiesInRadius(cx: number, cz: number, radius: number): void {
    if (this.disposed) return;
    const rSq = radius * radius;
    this.world.forEachRigidBody((body) => {
      if (!body.isDynamic()) return;
      const t = body.translation();
      const dx = t.x - cx;
      const dz = t.z - cz;
      if (dx * dx + dz * dz <= rSq) {
        body.wakeUp();
      }
    });
  }

  /**
   * Creates a Fixed or Dynamic rigid body with a Rapier convex hull collider generated from mesh positions,
   * automatically falling back to an AABB cuboid if the mesh slice is degenerate or coplanar.
   */
  public createConvexOrBoxBody(
    positions: ArrayLike<number>,
    opts: ConvexBodyOptions
  ): RAPIER.RigidBody {
    const rbDesc = opts.dynamic
      ? RAPIER.RigidBodyDesc.dynamic()
      : RAPIER.RigidBodyDesc.fixed();

    rbDesc.setTranslation(opts.position.x, opts.position.y, opts.position.z);
    if (opts.quaternion) {
      rbDesc.setRotation(opts.quaternion);
    }
    if (opts.dynamic) {
      rbDesc.setLinearDamping(opts.linearDamping ?? 0.22);
      rbDesc.setAngularDamping(opts.angularDamping ?? 0.35);
      if (opts.ccd) rbDesc.setCcdEnabled(true);
      if (opts.linvel) rbDesc.setLinvel(opts.linvel.x, opts.linvel.y, opts.linvel.z);
      if (opts.angvel) {
        rbDesc.setAngvel({ x: opts.angvel.x, y: opts.angvel.y, z: opts.angvel.z });
      }
    }

    const body = this.world.createRigidBody(rbDesc);

    const scale = opts.scale ?? { x: 1, y: 1, z: 1 };
    const hullPts = subsampleVerticesForHull(positions, 192, scale);
    let colDesc = hullPts.length >= 12 ? RAPIER.ColliderDesc.convexHull(hullPts) : null;

    if (!colDesc) {
      const bounds = computeVertexBounds(positions, scale);
      colDesc = RAPIER.ColliderDesc.cuboid(
        bounds.halfExtents.x,
        bounds.halfExtents.y,
        bounds.halfExtents.z
      ).setTranslation(bounds.center.x, bounds.center.y, bounds.center.z);
    }

    colDesc
      .setDensity(opts.density ?? 2.2)
      .setFriction(opts.friction ?? 0.72)
      .setRestitution(opts.restitution ?? 0.14);

    this.world.createCollider(colDesc, body);
    return body;
  }

  /**
   * Replaces all colliders on an existing rigid body with a flattened cuboid (used when a house finishes burning down).
   */
  public flattenBodyCollider(
    body: RAPIER.RigidBody,
    hx: number,
    hy: number,
    hz: number,
    offsetY: number
  ): void {
    if (this.disposed) return;
    const count = body.numColliders();
    const toRemove: RAPIER.Collider[] = [];
    for (let i = 0; i < count; i++) {
      toRemove.push(body.collider(i));
    }
    for (const c of toRemove) {
      this.world.removeCollider(c, true);
    }
    const desc = RAPIER.ColliderDesc.cuboid(
      Math.max(0.25, hx),
      Math.max(0.18, hy),
      Math.max(0.25, hz)
    )
      .setTranslation(0, offsetY, 0)
      .setFriction(0.85)
      .setRestitution(0.08);
    this.world.createCollider(desc, body);
  }

  /**
   * Creates a fast dynamic rigid body for debris rocks, charred beams, boulders, and uprooted pine trees.
   */
  public createDebrisBody(opts: DebrisBodyOptions): RAPIER.RigidBody {
    const rbDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(opts.position.x, opts.position.y, opts.position.z)
      .setLinvel(opts.linvel.x, opts.linvel.y, opts.linvel.z)
      .setLinearDamping(opts.linearDamping ?? 0.14)
      .setAngularDamping(opts.angularDamping ?? 0.22);

    if (opts.quaternion) {
      rbDesc.setRotation(opts.quaternion);
    }
    if (opts.angvel) {
      rbDesc.setAngvel({ x: opts.angvel.x, y: opts.angvel.y, z: opts.angvel.z });
    }
    if (opts.ccd) {
      rbDesc.setCcdEnabled(true);
    }

    const body = this.world.createRigidBody(rbDesc);

    let colDesc: RAPIER.ColliderDesc;
    if (opts.shape.kind === 'ball') {
      colDesc = RAPIER.ColliderDesc.ball(Math.max(0.14, opts.shape.radius));
    } else if (opts.shape.kind === 'cuboid') {
      colDesc = RAPIER.ColliderDesc.cuboid(
        Math.max(0.1, opts.shape.hx),
        Math.max(0.1, opts.shape.hy),
        Math.max(0.1, opts.shape.hz)
      );
    } else {
      colDesc = RAPIER.ColliderDesc.cylinder(
        Math.max(0.2, opts.shape.halfHeight),
        Math.max(0.15, opts.shape.radius)
      );
    }

    colDesc
      .setDensity(opts.density ?? 1.8)
      .setFriction(opts.friction ?? 0.65)
      .setRestitution(opts.restitution ?? 0.28);

    this.world.createCollider(colDesc, body);
    return body;
  }

  /**
   * Removes a rigid body and all of its attached colliders from the Rapier world.
   */
  public removeBody(body: RAPIER.RigidBody | null | undefined): void {
    if (this.disposed || !body) return;
    if (this.world.bodies.contains(body.handle)) {
      this.world.removeRigidBody(body);
    }
  }

  /**
   * Applies radial shockwave velocity impulse to all dynamic bodies inside `radius` (e.g. Meteor blast).
   */
  public applyRadialExplosion(
    cx: number,
    cy: number,
    cz: number,
    radius: number,
    baseVelocityDelta: number,
    upwardLift = 7.5
  ): void {
    if (this.disposed) return;
    this.world.forEachRigidBody((body) => {
      if (!body.isDynamic()) return;
      const t = body.translation();
      const dx = t.x - cx;
      const dy = t.y - cy;
      const dz = t.z - cz;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist >= radius) return;

      const falloff = 1 - dist / radius;
      const horiz = Math.sqrt(dx * dx + dz * dz) || 1;
      const mass = Math.max(0.5, body.mass());
      const speed = baseVelocityDelta * (0.45 + 0.55 * falloff);
      body.applyImpulse(
        {
          x: (dx / horiz) * speed * mass,
          y: (upwardLift * (0.5 + 0.5 * falloff)) * mass,
          z: (dz / horiz) * speed * mass,
        },
        true
      );
      body.applyTorqueImpulse(
        {
          x: (Math.random() - 0.5) * mass * 2.2,
          y: (Math.random() - 0.5) * mass * 1.8,
          z: (Math.random() - 0.5) * mass * 2.2,
        },
        true
      );
    });
  }

  /**
   * Applies gravitational vortex pull from an active Black Hole to a dynamic Rapier rigid body.
   * Returns `{ distance, consumed }` so the caller can trigger spaghettification & consumption.
   */
  public applyBlackHolePullToBody(
    body: RAPIER.RigidBody,
    bhX: number,
    bhY: number,
    bhZ: number,
    strength: number,
    swirlStrength: number,
    eventHorizonRadius: number,
    maxPullDist: number,
    dt: number,
    accelScale = 1.0
  ): { distance: number; consumed: boolean } {
    const t = body.translation();
    const pull = computeBlackHoleForce(
      t.x,
      t.y,
      t.z,
      bhX,
      bhY,
      bhZ,
      strength,
      swirlStrength,
      eventHorizonRadius
    );

    if (pull.consumed || pull.distance >= maxPullDist) {
      return { distance: pull.distance, consumed: pull.consumed };
    }

    const mass = Math.max(0.4, body.mass());
    // Counteract part of gravity while inside strong singularity influence so bodies soar into orbit
    const antiGrav = 18.0 * Math.max(0, 1 - pull.distance / maxPullDist);
    body.applyImpulse(
      {
        x: pull.ax * accelScale * mass * dt,
        y: (pull.ay * accelScale + antiGrav) * mass * dt,
        z: pull.az * accelScale * mass * dt,
      },
      true
    );

    // Clamp peak velocity so fast orbiting bodies stay visually readable and never tunnel
    const lv = body.linvel();
    const speedSq = lv.x * lv.x + lv.y * lv.y + lv.z * lv.z;
    if (speedSq > 36 * 36) {
      const inv = 36 / Math.sqrt(speedSq);
      body.setLinvel({ x: lv.x * inv, y: lv.y * inv, z: lv.z * inv }, true);
    }

    return { distance: pull.distance, consumed: false };
  }

  /**
   * Advances Rapier simulation using a fixed 60Hz timestep accumulator (max 2 substeps per frame
   * so software-WebGL frames never stall or spiral).
   */
  public step(dt: number): void {
    if (this.disposed) return;
    const clampedDt = Math.min(Math.max(dt, 0.001), 0.05);
    this.accumulator += clampedDt;

    let steps = 0;
    while (this.accumulator >= this.fixedDt && steps < 2) {
      this.world.step();
      this.accumulator -= this.fixedDt;
      steps++;
    }

    // If dt was tiny (first frame), still step once so newly spawned bodies integrate immediately
    if (steps === 0 && clampedDt >= 0.008) {
      this.world.timestep = clampedDt;
      this.world.step();
      this.world.timestep = this.fixedDt;
      this.accumulator = 0;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.terrainCollider = null;
    this.world.free();
  }
}
