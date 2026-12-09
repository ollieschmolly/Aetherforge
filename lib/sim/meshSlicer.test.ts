import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  fractureBufferGeometry,
  sliceBufferGeometryByPlane,
  stitchSegmentsIntoLoops2D,
  triangulatePolygon2D,
} from './meshSlicer';

test('sliceBufferGeometryByPlane splits a BoxGeometry into two capped halves', () => {
  const box = new THREE.BoxGeometry(4, 6, 4);
  const result = sliceBufferGeometryByPlane(
    box,
    { x: 0, y: 0, z: 0 },
    { x: 1, y: 0.25, z: 0 }
  );

  assert.ok(result.front !== null, 'Front half should exist');
  assert.ok(result.back !== null, 'Back half should exist');
  assert.ok(result.cutCount >= 4, `Expected at least 4 cut segments, got ${result.cutCount}`);

  result.front.computeBoundingBox();
  result.back.computeBoundingBox();

  const frontBox = result.front.boundingBox!;
  const backBox = result.back.boundingBox!;

  assert.ok(frontBox.max.x > 1.5, 'Front half extends into +X');
  assert.ok(backBox.min.x < -1.5, 'Back half extends into -X');

  box.dispose();
  result.front.dispose();
  result.back.dispose();
});

test('sliceBufferGeometryByPlane returns null for empty side when plane misses geometry', () => {
  const box = new THREE.BoxGeometry(2, 2, 2);
  const result = sliceBufferGeometryByPlane(
    box,
    { x: 20, y: 0, z: 0 },
    { x: 1, y: 0, z: 0 }
  );

  assert.equal(result.front, null);
  assert.ok(result.back !== null);
  assert.equal(result.cutCount, 0);

  box.dispose();
  result.back?.dispose();
});

test('ear-clipping triangulates concave L-shape without bridging the empty notch', () => {
  // Concave L-shape with empty upper-right notch (1..2, 1..2)
  const lShape: Array<[number, number]> = [
    [0, 0],
    [2, 0],
    [2, 1],
    [1, 1],
    [1, 2],
    [0, 2],
  ];
  const tris = triangulatePolygon2D(lShape);
  assert.equal(tris.length, 4, '6-vertex simple polygon must produce exactly 4 triangles');

  // Verify no triangle centroid falls inside the empty notch (x > 1.05 && y > 1.05)
  let totalArea = 0;
  for (const [i0, i1, i2] of tris) {
    const a = lShape[i0];
    const b = lShape[i1];
    const c = lShape[i2];
    const cx = (a[0] + b[0] + c[0]) / 3;
    const cy = (a[1] + b[1] + c[1]) / 3;
    assert.ok(
      !(cx > 1.05 && cy > 1.05),
      `Cap triangle bridged empty concave notch at centroid (${cx.toFixed(2)}, ${cy.toFixed(2)})`
    );
    const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) * 0.5;
    totalArea += area;
  }
  assert.ok(Math.abs(totalArea - 3.0) < 1e-4, `Expected L-shape area 3.0, got ${totalArea}`);
});

test('slicing two disjoint columns produces two separate cap loops with zero webbed bridge', () => {
  const left = new THREE.BoxGeometry(2, 4, 2).toNonIndexed();
  left.translate(-4, 2, 0);
  const right = new THREE.BoxGeometry(2, 4, 2).toNonIndexed();
  right.translate(4, 2, 0);
  const merged = mergeGeometries([left, right], false)!;
  left.dispose();
  right.dispose();

  const res = sliceBufferGeometryByPlane(
    merged,
    { x: 0, y: 2, z: 0 },
    { x: 0, y: 1, z: 0 },
    [1, 0, 0]
  );
  assert.ok(res.front && res.back);

  // Inspect cap triangles in res.front: NONE should have a vertex near x = 0 (the empty gap between -3 and +3)
  const pos = res.front.getAttribute('position');
  for (let i = 0; i < pos.count; i += 3) {
    const x0 = pos.getX(i);
    const x1 = pos.getX(i + 1);
    const x2 = pos.getX(i + 2);
    const spansGap =
      Math.min(x0, x1, x2) < -2.5 && Math.max(x0, x1, x2) > 2.5;
    assert.equal(spansGap, false, 'Disjoint cross-section cap must never bridge across empty gap');
  }

  // Also verify loop stitcher finds 2 loops directly
  const twoSquares: Array<[[number, number], [number, number]]> = [
    [[0, 0], [1, 0]],
    [[1, 0], [1, 1]],
    [[1, 1], [0, 1]],
    [[0, 1], [0, 0]],
    [[5, 0], [6, 0]],
    [[6, 0], [6, 1]],
    [[6, 1], [5, 1]],
    [[5, 1], [5, 0]],
  ];
  const loops = stitchSegmentsIntoLoops2D(twoSquares);
  assert.equal(loops.length, 2, `Expected 2 disjoint contour loops, got ${loops.length}`);

  merged.dispose();
  res.front.dispose();
  res.back.dispose();
});

test('fractureBufferGeometry shatters a building into multiple capped 3D structural chunks', () => {
  const house = new THREE.BoxGeometry(5, 6, 4);
  house.translate(0, 3, 0);
  const chunks = fractureBufferGeometry(house, 5, [0.3, 0.25, 0.2], 42);

  assert.ok(chunks.length >= 4 && chunks.length <= 5, `Expected 4-5 chunks, got ${chunks.length}`);
  for (const chunk of chunks) {
    const pos = chunk.getAttribute('position');
    assert.ok(pos.count >= 12, 'Each fractured chunk should be a valid closed 3D mesh');
    chunk.dispose();
  }
  house.dispose();
});
