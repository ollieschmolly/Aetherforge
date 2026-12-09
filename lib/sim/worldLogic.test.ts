import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRiverFreezeGrid,
  modifyRiverFreeze,
  computeRiverFrozenPercent,
  sampleRiverFreeze,
  stepStructureFire,
  computeBlackHoleForce,
} from './worldLogic';
import { riverCenterX } from './terrainMath';

test('river freeze grid freezes solid on frost and melts on fire', () => {
  const grid = createRiverFreezeGrid();
  assert.equal(computeRiverFrozenPercent(grid), 0);

  const rx = riverCenterX(0);
  modifyRiverFreeze(grid, rx, 0, 14, 1.5);
  const frozenPct = computeRiverFrozenPercent(grid);
  assert.ok(frozenPct > 10, `Expected frozen % > 10, got ${frozenPct}`);
  assert.ok(sampleRiverFreeze(grid, rx, 0) > 0.85, 'Center of frost cast should be frozen solid');

  modifyRiverFreeze(grid, rx, 0, 14, -2.0);
  assert.ok(sampleRiverFreeze(grid, rx, 0) < 0.1, 'Fire should melt frozen river section');
});

test('structure fire progresses smoothly and triggers burn-down collapse', () => {
  const state = { burning: true, burnProgress: 0, charAmount: 0, collapsed: false };
  let collapsedCount = 0;

  for (let i = 0; i < 40; i++) {
    const res = stepStructureFire(state, 0.25, 0.2);
    if (res.justCollapsed) collapsedCount++;
  }

  assert.equal(collapsedCount, 1, 'Structure should collapse exactly once');
  assert.equal(state.collapsed, true);
  assert.equal(state.burning, false);
  assert.equal(state.charAmount, 1);
});

test('black hole pulls distant debris inward and consumes objects at event horizon', () => {
  const pull = computeBlackHoleForce(10, 2, 0, 0, 6, 0);
  assert.equal(pull.consumed, false);
  assert.ok(pull.ax < 0, 'Should pull object in -X toward singularity');
  assert.ok(pull.ay > 0, 'Should lift object upward toward hovering singularity');
  assert.ok(Math.abs(pull.az) > 0, 'Should impart orbital tangential swirl');

  const eaten = computeBlackHoleForce(0.5, 6.2, 0.3, 0, 6, 0);
  assert.equal(eaten.consumed, true);
});
