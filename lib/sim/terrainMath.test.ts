import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createTerrainField,
  sampleTerrainHeight,
  carveCrater,
  applyTerrainFire,
  applyTerrainFrost,
  resetTerrainField,
  riverCenterX,
  riverHalfWidth,
  recomputeWaterFloodMask,
  sampleFloodedWater,
  computeFoundationSupport,
} from './terrainMath';

test('terrain heightfield creates a carved river valley below water level', () => {
  const field = createTerrainField({ size: 140, segments: 64, waterLevel: -0.55 });
  const rx = riverCenterX(0);
  const riverBedH = sampleTerrainHeight(field, rx, 0);
  const villageH = sampleTerrainHeight(field, -15, 0);

  assert.ok(riverBedH < field.waterLevel, `Riverbed (${riverBedH}) should be below water level`);
  assert.ok(villageH > 0.5, `Village terrace (${villageH}) should be elevated above water`);
});

test('carveCrater lowers the center, raises an ejecta rim, and heats scorch', () => {
  const field = createTerrainField({ size: 140, segments: 64, waterLevel: -0.55 });
  const cx = -14;
  const cz = 4;
  const beforeCenter = sampleTerrainHeight(field, cx, cz);
  const beforeRim = sampleTerrainHeight(field, cx + 6.8, cz);

  carveCrater(field, cx, cz, 5.5, 3.0);

  const afterCenter = sampleTerrainHeight(field, cx, cz);
  const afterRim = sampleTerrainHeight(field, cx + 6.8, cz);

  assert.ok(
    afterCenter < beforeCenter - 1.8,
    `Crater center should drop deeply (${beforeCenter} -> ${afterCenter})`
  );
  assert.ok(
    afterRim > beforeRim + 0.05,
    `Crater rim should rise slightly (${beforeRim} -> ${afterRim})`
  );

  resetTerrainField(field);
  assert.equal(sampleTerrainHeight(field, cx, cz), beforeCenter);
});

test('terrain frost and fire interact cleanly', () => {
  const field = createTerrainField({ size: 140, segments: 64, waterLevel: -0.55 });
  applyTerrainFrost(field, -10, 0, 8, 1.0);

  const maxFrost = Math.max(...field.frost);
  assert.ok(maxFrost > 0.8, 'Frost should coat terrain near cast point');

  applyTerrainFire(field, -10, 0, 8, 1.0);
  const maxScorch = Math.max(...field.scorch);
  assert.ok(maxScorch > 0.5, 'Fire should scorch terrain');
});

test('BFS crater flooding keeps inland craters dry and floods riverbank-breaching craters', () => {
  const field = createTerrainField({ size: 140, segments: 96, waterLevel: -0.55 });

  // Inland crater far from river stays dry even when carved deep below waterLevel
  const dryX = -22;
  const dryZ = 4;
  carveCrater(field, dryX, dryZ, 5.0, 4.0);
  recomputeWaterFloodMask(field);
  assert.ok(sampleTerrainHeight(field, dryX, dryZ) < field.waterLevel);
  assert.equal(
    sampleFloodedWater(field, dryX, dryZ),
    false,
    'Isolated inland crater should remain dry'
  );

  // Crater right on the west riverbank breaches the channel and floods via BFS
  const rx = riverCenterX(0);
  const bankX = rx - riverHalfWidth(0) - 2.4;
  carveCrater(field, bankX, 0, 6.2, 4.2);
  recomputeWaterFloodMask(field);
  assert.ok(sampleTerrainHeight(field, bankX, 0) < field.waterLevel);
  assert.equal(
    sampleFloodedWater(field, bankX, 0),
    true,
    'Crater breaching riverbank should flood with connected river water'
  );
});

test('computeFoundationSupport detects undermined building bases and tilts toward the crater', () => {
  const field = createTerrainField({ size: 140, segments: 96, waterLevel: -0.55 });
  const bx = -14;
  const bz = 0;
  const baseY = sampleTerrainHeight(field, bx, bz);

  const intact = computeFoundationSupport(field, bx, bz, 3.0, baseY);
  assert.ok(intact.supportRatio > 0.9, `Intact ground support should be ~1 (got ${intact.supportRatio})`);

  // Carve a crater under the +X side of the building
  carveCrater(field, bx + 2.2, bz, 5.5, 3.6);
  const undermined = computeFoundationSupport(field, bx, bz, 3.0, baseY);

  assert.ok(
    undermined.supportRatio < 0.55,
    `Undercut building support should drop below 0.55 (got ${undermined.supportRatio})`
  );
  assert.ok(
    undermined.tiltDirX > 0.5,
    `Building should tilt toward +X crater (tiltDirX=${undermined.tiltDirX})`
  );
});
