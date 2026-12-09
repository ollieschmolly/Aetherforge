import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TERRAIN_CONFIG,
  carveCrater,
  createTerrainField,
  riverCenterX,
  sampleTerrainHeight,
} from './terrainMath';
import { createRiverFreezeGrid, modifyRiverFreeze } from './worldLogic';
import {
  FP_PLAYER_RADIUS,
  createFirstPersonState,
  findSafeWizardSpawn,
  stepFirstPersonController,
} from './firstPersonMath';

test('findSafeWizardSpawn pushes wizard outside building footprints onto open terrain', () => {
  const field = createTerrainField(DEFAULT_TERRAIN_CONFIG);
  const river = createRiverFreezeGrid();
  const obstacles = [{ x: -12, z: 2, radius: 4.5 }];

  const spawn = findSafeWizardSpawn(-12, 2, field, river, obstacles);
  const dist = Math.hypot(spawn.x - (-12), spawn.z - 2);
  assert.ok(
    dist >= 4.5 + FP_PLAYER_RADIUS + 1.0,
    `Wizard spawned too close to obstacle (dist=${dist.toFixed(2)})`
  );
  assert.ok(Math.abs(spawn.y - sampleTerrainHeight(field, spawn.x, spawn.z)) < 0.05);
});

test('first-person wizard walks forward, jumps cleanly, and climbs down into carved craters', () => {
  const field = createTerrainField(DEFAULT_TERRAIN_CONFIG);
  const river = createRiverFreezeGrid();
  const startY = sampleTerrainHeight(field, -16, 10);
  const state = createFirstPersonState(-16, startY, 10, 0, 0); // yaw=0 faces -Z

  // Walk forward for 0.5s
  for (let i = 0; i < 30; i++) {
    stepFirstPersonController(
      state,
      { forward: 1, right: 0, jump: false, sprint: false },
      field,
      river,
      [],
      1 / 60
    );
  }
  assert.ok(state.z < 6.5, `Expected wizard to move along -Z, got z=${state.z.toFixed(2)}`);
  assert.equal(state.grounded, true);

  // Jump upward
  stepFirstPersonController(
    state,
    { forward: 0, right: 0, jump: true, sprint: false },
    field,
    river,
    [],
    1 / 60
  );
  assert.equal(state.grounded, false);
  assert.ok(state.vy > 8.0, `Expected upward jump velocity, got vy=${state.vy.toFixed(2)}`);

  // Carve a deep crater beneath the wizard and let them fall cleanly onto the crater floor
  carveCrater(field, state.x, state.z, 7.5, 4.2);
  for (let i = 0; i < 120; i++) {
    stepFirstPersonController(
      state,
      { forward: 0, right: 0, jump: false, sprint: false },
      field,
      river,
      [],
      1 / 60
    );
  }
  const finalCraterFloor = sampleTerrainHeight(field, state.x, state.z);
  assert.equal(state.grounded, true);
  assert.ok(
    state.y < startY - 2.5,
    `Expected wizard to drop deep into crater (startY=${startY.toFixed(2)}, y=${state.y.toFixed(2)})`
  );
  assert.ok(
    Math.abs(state.y - finalCraterFloor) < 0.05,
    `Expected wizard to settle on crater floor ${finalCraterFloor.toFixed(2)}, got ${state.y.toFixed(2)}`
  );
});

test('first-person wizard walks solidly across frozen river ice at waterLevel', () => {
  const field = createTerrainField(DEFAULT_TERRAIN_CONFIG);
  const river = createRiverFreezeGrid();

  const rz = 0;
  const rx = riverCenterX(rz);
  modifyRiverFreeze(river, rx, rz, 12, 1.5);

  const state = createFirstPersonState(rx, field.waterLevel + 1.0, rz, 0, 0);
  for (let i = 0; i < 60; i++) {
    stepFirstPersonController(
      state,
      { forward: 0, right: 0, jump: false, sprint: false },
      field,
      river,
      [],
      1 / 60
    );
  }

  assert.equal(state.onIce, true);
  assert.equal(state.inWater, false);
  assert.ok(
    Math.abs(state.y - field.waterLevel) < 0.05,
    `Expected wizard to stand on frozen ice at Y=${field.waterLevel}, got ${state.y.toFixed(2)}`
  );
});
