import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  DEFAULT_TERRAIN_CONFIG,
  carveCrater,
  createTerrainField,
  sampleTerrainHeight,
} from './terrainMath';
import { sliceBufferGeometryByPlane } from './meshSlicer';
import { createRiverFreezeGrid, modifyRiverFreeze } from './worldLogic';
import { RapierPhysicsWorld } from './rapierPhysics';

test('Rapier heightfield orientation matches TerrainField X and Z axes precisely', async () => {
  const physics = await RapierPhysicsWorld.create(-20);
  const field = createTerrainField(DEFAULT_TERRAIN_CONFIG);

  // Fill with an asymmetric ramp h(x, z) = 3.0 + 0.14 * x - 0.09 * z so X/Z swaps fail immediately!
  const half = field.size * 0.5;
  const step = field.size / field.segments;
  for (let iz = 0; iz <= field.segments; iz++) {
    const z = -half + iz * step;
    for (let ix = 0; ix <= field.segments; ix++) {
      const x = -half + ix * step;
      field.heights[iz * field.stride + ix] = 3.0 + 0.14 * x - 0.09 * z;
    }
  }

  physics.rebuildTerrainHeightfield(field, 64);

  const radius = 0.6;
  const testPoints = [
    { x: 20, z: -15 },
    { x: -18, z: 22 },
  ];

  for (const pt of testPoints) {
    const expectedGroundY = sampleTerrainHeight(field, pt.x, pt.z);
    const body = physics.createDebrisBody({
      shape: { kind: 'ball', radius },
      position: { x: pt.x, y: expectedGroundY + 2.4, z: pt.z },
      linvel: { x: 0, y: 0, z: 0 },
      friction: 1.5,
      restitution: 0.0,
      linearDamping: 4.0,
    });

    for (let i = 0; i < 90; i++) {
      physics.step(1 / 60);
    }

    const pos = body.translation();
    const groundAtFinal = sampleTerrainHeight(field, pos.x, pos.z);
    const err = Math.abs(pos.y - (groundAtFinal + radius));
    assert.ok(
      err < 0.22,
      `Expected ball at (${pos.x.toFixed(1)}, ${pos.z.toFixed(1)}) to rest at Y=${(groundAtFinal + radius).toFixed(2)}, got Y=${pos.y.toFixed(2)}`
    );
    physics.removeBody(body);
  }

  physics.dispose();
});

test('Rebuilding Rapier heightfield after crater carve drops resting rubble into crater', async () => {
  const physics = await RapierPhysicsWorld.create(-20);
  const field = createTerrainField(DEFAULT_TERRAIN_CONFIG);
  physics.rebuildTerrainHeightfield(field, 64);

  const x = -12;
  const z = 4;
  const radius = 0.5;
  const initialGround = sampleTerrainHeight(field, x, z);

  const rock = physics.createDebrisBody({
    shape: { kind: 'ball', radius },
    position: { x, y: initialGround + radius + 0.4, z },
    linvel: { x: 0, y: 0, z: 0 },
    restitution: 0.05,
  });

  // Let rock settle on pristine terrain
  for (let i = 0; i < 60; i++) physics.step(1 / 60);
  const yBefore = rock.translation().y;
  assert.ok(Math.abs(yBefore - (initialGround + radius)) < 0.25);

  // Carve deep crater directly underneath rock and rebuild heightfield collider
  carveCrater(field, x, z, 7.5, 4.2);
  physics.rebuildTerrainHeightfield(field, 64);
  physics.wakeBodiesInRadius(x, z, 10);

  for (let i = 0; i < 120; i++) physics.step(1 / 60);
  const yAfter = rock.translation().y;

  assert.ok(
    yAfter < yBefore - 2.5,
    `Expected rock to fall into carved crater (before=${yBefore.toFixed(2)}, after=${yAfter.toFixed(2)})`
  );

  physics.dispose();
});

test('Frozen river raises Rapier heightfield surface so debris lands on solid ice', async () => {
  const physics = await RapierPhysicsWorld.create(-20);
  const field = createTerrainField(DEFAULT_TERRAIN_CONFIG);
  const riverGrid = createRiverFreezeGrid();

  // Sample a point right in the center of the winding river at z = 0
  const rx = 8.2;
  const rz = 0;
  modifyRiverFreeze(riverGrid, rx, rz, 12, 1.5);
  physics.rebuildTerrainHeightfield(field, 64, riverGrid);

  const radius = 0.45;
  const stone = physics.createDebrisBody({
    shape: { kind: 'ball', radius },
    position: { x: rx, y: field.waterLevel + 3.0, z: rz },
    linvel: { x: 0, y: 0, z: 0 },
    restitution: 0.05,
    linearDamping: 2.0,
  });

  for (let i = 0; i < 90; i++) physics.step(1 / 60);
  const finalY = stone.translation().y;

  assert.ok(
    finalY >= field.waterLevel + radius - 0.18,
    `Expected stone to rest on frozen river ice (>= ${(field.waterLevel + radius - 0.18).toFixed(2)}), got ${finalY.toFixed(2)}`
  );

  physics.dispose();
});

test('Sliced building convex-hull rigid bodies collide solidly instead of passing through each other', async () => {
  const physics = await RapierPhysicsWorld.create(-20);
  const field = createTerrainField(DEFAULT_TERRAIN_CONFIG);
  // Flat floor at y = 0 for deterministic stacking test
  field.heights.fill(0);
  physics.rebuildTerrainHeightfield(field, 32);

  // Slice a 4x4x4 building horizontally at y = 2 into bottom and top halves
  const box = new THREE.BoxGeometry(4, 4, 4);
  box.translate(0, 2, 0);
  const sliced = sliceBufferGeometryByPlane(
    box,
    new THREE.Vector3(0, 2, 0),
    new THREE.Vector3(0, 1, 0)
  );
  assert.ok(sliced.front && sliced.back);

  // Recenter both geometries around their centroids
  const recenter = (geo: THREE.BufferGeometry): THREE.Vector3 => {
    geo.computeBoundingBox();
    const c = new THREE.Vector3();
    geo.boundingBox!.getCenter(c);
    geo.translate(-c.x, -c.y, -c.z);
    return c;
  };
  const topCenter = recenter(sliced.front);
  const botCenter = recenter(sliced.back);

  const botPosAttr = sliced.back.getAttribute('position') as THREE.BufferAttribute;
  const topPosAttr = sliced.front.getAttribute('position') as THREE.BufferAttribute;

  const botBody = physics.createConvexOrBoxBody(botPosAttr.array, {
    position: { x: botCenter.x, y: botCenter.y, z: botCenter.z },
    dynamic: true,
    restitution: 0.02,
  });

  const topBody = physics.createConvexOrBoxBody(topPosAttr.array, {
    position: { x: topCenter.x, y: topCenter.y + 1.5, z: topCenter.z },
    dynamic: true,
    restitution: 0.02,
  });

  for (let i = 0; i < 120; i++) {
    physics.step(1 / 60);
  }

  const botY = botBody.translation().y;
  const topY = topBody.translation().y;

  // Bottom half center should rest around y ~ 1.0, top half center should rest on top around y ~ 3.0
  assert.ok(botY > 0.7 && botY < 1.3, `Bottom half settled at unexpected Y=${botY.toFixed(2)}`);
  assert.ok(
    topY > botY + 1.6,
    `Top convex-hull half should rest solidly atop bottom half (botY=${botY.toFixed(2)}, topY=${topY.toFixed(2)})`
  );

  box.dispose();
  sliced.front.dispose();
  sliced.back.dispose();
  physics.dispose();
});
