import * as THREE from 'three';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface VertexData {
  pos: [number, number, number];
  norm: [number, number, number];
  uv: [number, number];
  col: [number, number, number];
}

export interface SliceTrianglesResult {
  frontPositions: number[];
  frontNormals: number[];
  frontUvs: number[];
  frontColors: number[];
  backPositions: number[];
  backNormals: number[];
  backUvs: number[];
  backColors: number[];
  cutSegments: Array<[[number, number, number], [number, number, number]]>;
}

const EPS = 1e-5;

function signedDist(
  p: [number, number, number],
  planePoint: Vec3Like,
  planeNormal: Vec3Like
): number {
  return (
    (p[0] - planePoint.x) * planeNormal.x +
    (p[1] - planePoint.y) * planeNormal.y +
    (p[2] - planePoint.z) * planeNormal.z
  );
}

function lerpVertex(a: VertexData, b: VertexData, t: number): VertexData {
  const nx = a.norm[0] + (b.norm[0] - a.norm[0]) * t;
  const ny = a.norm[1] + (b.norm[1] - a.norm[1]) * t;
  const nz = a.norm[2] + (b.norm[2] - a.norm[2]) * t;
  const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
  return {
    pos: [
      a.pos[0] + (b.pos[0] - a.pos[0]) * t,
      a.pos[1] + (b.pos[1] - a.pos[1]) * t,
      a.pos[2] + (b.pos[2] - a.pos[2]) * t,
    ],
    norm: [nx / nl, ny / nl, nz / nl],
    uv: [a.uv[0] + (b.uv[0] - a.uv[0]) * t, a.uv[1] + (b.uv[1] - a.uv[1]) * t],
    col: [
      a.col[0] + (b.col[0] - a.col[0]) * t,
      a.col[1] + (b.col[1] - a.col[1]) * t,
      a.col[2] + (b.col[2] - a.col[2]) * t,
    ],
  };
}

function pushTri(
  positions: number[],
  normals: number[],
  uvs: number[],
  colors: number[],
  v0: VertexData,
  v1: VertexData,
  v2: VertexData
): void {
  positions.push(
    v0.pos[0],
    v0.pos[1],
    v0.pos[2],
    v1.pos[0],
    v1.pos[1],
    v1.pos[2],
    v2.pos[0],
    v2.pos[1],
    v2.pos[2]
  );
  normals.push(
    v0.norm[0],
    v0.norm[1],
    v0.norm[2],
    v1.norm[0],
    v1.norm[1],
    v1.norm[2],
    v2.norm[0],
    v2.norm[1],
    v2.norm[2]
  );
  uvs.push(v0.uv[0], v0.uv[1], v1.uv[0], v1.uv[1], v2.uv[0], v2.uv[1]);
  colors.push(
    v0.col[0],
    v0.col[1],
    v0.col[2],
    v1.col[0],
    v1.col[1],
    v1.col[2],
    v2.col[0],
    v2.col[1],
    v2.col[2]
  );
}

// ---------------------------------------------------------------------------
// 2D Contour Loop Stitching & Ear-Clipping Triangulation for Clean Slice Caps
// ---------------------------------------------------------------------------

interface PlaneBasis {
  origin: Vec3Like;
  u: Vec3Like;
  v: Vec3Like;
  n: Vec3Like;
}

function buildPlaneBasis(origin: Vec3Like, n: Vec3Like): PlaneBasis {
  // Pick a helper vector not parallel to n
  const ax = Math.abs(n.x);
  const ay = Math.abs(n.y);
  const helper: Vec3Like =
    ax < 0.9 ? { x: 1, y: 0, z: 0 } : ay < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 };

  // u = normalize(cross(helper, n))
  const ux = helper.y * n.z - helper.z * n.y;
  const uy = helper.z * n.x - helper.x * n.z;
  const uz = helper.x * n.y - helper.y * n.x;
  const uLen = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1;
  const u: Vec3Like = { x: ux / uLen, y: uy / uLen, z: uz / uLen };

  // v = cross(n, u)
  const v: Vec3Like = {
    x: n.y * u.z - n.z * u.y,
    y: n.z * u.x - n.x * u.z,
    z: n.x * u.y - n.y * u.x,
  };

  return { origin, u, v, n };
}

function projectTo2D(p: [number, number, number], basis: PlaneBasis): [number, number] {
  const dx = p[0] - basis.origin.x;
  const dy = p[1] - basis.origin.y;
  const dz = p[2] - basis.origin.z;
  return [
    dx * basis.u.x + dy * basis.u.y + dz * basis.u.z,
    dx * basis.v.x + dy * basis.v.y + dz * basis.v.z,
  ];
}

function unprojectFrom2D(pt: [number, number], basis: PlaneBasis): [number, number, number] {
  return [
    basis.origin.x + pt[0] * basis.u.x + pt[1] * basis.v.x,
    basis.origin.y + pt[0] * basis.u.y + pt[1] * basis.v.y,
    basis.origin.z + pt[0] * basis.u.z + pt[1] * basis.v.z,
  ];
}

export function polygonSignedArea2D(loop: Array<[number, number]>): number {
  let area = 0;
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % n];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area * 0.5;
}

function distSq2D(a: [number, number], b: [number, number]): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  return dx * dx + dy * dy;
}

/**
 * Stitches directed 2D plane intersection segments into clean, strictly closed contour loops.
 * Uses directed head+tail matching (matching the consistent winding emitted by sliceTrianglesByPlane)
 * with undirected fallback, and rejects unclosed open chains so multi-part buildings (watchtowers,
 * arches, chimneys) never generate webbed chord triangles bridging empty air.
 */
export function stitchSegmentsIntoLoops2D(
  segments: Array<[[number, number], [number, number]]>,
  weldEps = 1.8e-2
): Array<Array<[number, number]>> {
  const epsSq = weldEps * weldEps;
  const closeEpsSq = (weldEps * 3.0) * (weldEps * 3.0);

  // Filter degenerate zero-length segments
  const active: Array<{ a: [number, number]; b: [number, number]; used: boolean }> = [];
  for (let i = 0; i < segments.length; i++) {
    const [a, b] = segments[i];
    if (distSq2D(a, b) > 1e-8) {
      active.push({ a, b, used: false });
    }
  }

  const loops: Array<Array<[number, number]>> = [];

  for (let startIdx = 0; startIdx < active.length; startIdx++) {
    if (active[startIdx].used) continue;
    active[startIdx].used = true;

    const chain: Array<[number, number]> = [active[startIdx].a, active[startIdx].b];
    const maxSteps = active.length + 2;
    let closed = false;

    for (let step = 0; step < maxSteps; step++) {
      const head = chain[0];
      const tail = chain[chain.length - 1];
      if (chain.length >= 4 && distSq2D(tail, head) <= closeEpsSq) {
        chain.pop();
        closed = true;
        break;
      }

      // Pass 1: Prefer strictly directed tail -> seg.a continuation
      let bestIdx = -1;
      let bestDistSq = epsSq;
      let attachAtHead = false;
      let flip = false;

      for (let j = 0; j < active.length; j++) {
        if (active[j].used) continue;
        const dTailA = distSq2D(tail, active[j].a);
        if (dTailA < bestDistSq) {
          bestDistSq = dTailA;
          bestIdx = j;
          attachAtHead = false;
          flip = false;
        }
        const dHeadB = distSq2D(head, active[j].b);
        if (dHeadB < bestDistSq) {
          bestDistSq = dHeadB;
          bestIdx = j;
          attachAtHead = true;
          flip = false;
        }
      }

      // Pass 2: Undirected fallback only if no directed neighbor exists within weldEps
      if (bestIdx === -1) {
        for (let j = 0; j < active.length; j++) {
          if (active[j].used) continue;
          const dTailB = distSq2D(tail, active[j].b);
          if (dTailB < bestDistSq) {
            bestDistSq = dTailB;
            bestIdx = j;
            attachAtHead = false;
            flip = true;
          }
          const dHeadA = distSq2D(head, active[j].a);
          if (dHeadA < bestDistSq) {
            bestDistSq = dHeadA;
            bestIdx = j;
            attachAtHead = true;
            flip = true;
          }
        }
      }

      if (bestIdx === -1) break;
      active[bestIdx].used = true;

      if (!attachAtHead) {
        const nextPt = flip ? active[bestIdx].a : active[bestIdx].b;
        if (chain.length >= 3 && distSq2D(nextPt, head) <= closeEpsSq) {
          closed = true;
          break;
        }
        chain.push(nextPt);
      } else {
        const prevPt = flip ? active[bestIdx].b : active[bestIdx].a;
        if (chain.length >= 3 && distSq2D(prevPt, tail) <= closeEpsSq) {
          closed = true;
          break;
        }
        chain.unshift(prevPt);
      }
    }

    // Only accept truly closed loops (never bridge a giant gap across empty air!)
    if (!closed && chain.length >= 3 && distSq2D(chain[0], chain[chain.length - 1]) <= closeEpsSq) {
      chain.pop();
      closed = true;
    }

    if (closed && chain.length >= 3) {
      const cleaned: Array<[number, number]> = [];
      for (let i = 0; i < chain.length; i++) {
        const pt = chain[i];
        const prev = cleaned.length > 0 ? cleaned[cleaned.length - 1] : null;
        if (!prev || distSq2D(prev, pt) > 1e-6) {
          cleaned.push(pt);
        }
      }
      if (cleaned.length >= 3 && distSq2D(cleaned[0], cleaned[cleaned.length - 1]) <= 1e-6) {
        cleaned.pop();
      }

      // Prune strictly collinear vertices so ear-clipping stays crisp
      const simplified: Array<[number, number]> = [];
      const m = cleaned.length;
      for (let i = 0; i < m; i++) {
        const prev = cleaned[(i - 1 + m) % m];
        const curr = cleaned[i];
        const next = cleaned[(i + 1) % m];
        const cross =
          (curr[0] - prev[0]) * (next[1] - curr[1]) -
          (curr[1] - prev[1]) * (next[0] - curr[0]);
        if (Math.abs(cross) > 1e-6) {
          simplified.push(curr);
        }
      }

      if (simplified.length >= 3 && Math.abs(polygonSignedArea2D(simplified)) > 1e-4) {
        loops.push(simplified);
      }
    }
  }

  return loops;
}

function pointInTriangle2D(
  p: [number, number],
  a: [number, number],
  b: [number, number],
  c: [number, number]
): boolean {
  const c1 = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  const c2 = (c[0] - b[0]) * (p[1] - b[1]) - (c[1] - b[1]) * (p[0] - b[0]);
  const c3 = (a[0] - c[0]) * (p[1] - c[1]) - (a[1] - c[1]) * (p[0] - c[0]);
  const eps = -1e-6;
  return c1 >= eps && c2 >= eps && c3 >= eps;
}

/**
 * Triangulates a simple 2D polygon (convex OR concave!) via ear clipping.
 * Returns index triples `[i0, i1, i2]` in CCW order referencing the input `polygon` array.
 */
export function triangulatePolygon2D(
  polygon: Array<[number, number]>
): Array<[number, number, number]> {
  const n = polygon.length;
  if (n < 3) return [];
  if (n === 3) {
    return polygonSignedArea2D(polygon) >= 0 ? [[0, 1, 2]] : [[0, 2, 1]];
  }

  // Work on CCW index ring
  const indices: number[] = [];
  if (polygonSignedArea2D(polygon) >= 0) {
    for (let i = 0; i < n; i++) indices.push(i);
  } else {
    for (let i = n - 1; i >= 0; i--) indices.push(i);
  }

  const tris: Array<[number, number, number]> = [];
  let guard = indices.length * indices.length + 16;

  while (indices.length > 3 && guard-- > 0) {
    const len = indices.length;
    let earFound = false;

    for (let i = 0; i < len; i++) {
      const iPrev = indices[(i - 1 + len) % len];
      const iCurr = indices[i];
      const iNext = indices[(i + 1) % len];

      const a = polygon[iPrev];
      const b = polygon[iCurr];
      const c = polygon[iNext];

      // Must be a strictly convex corner in CCW orientation
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (cross <= 1e-7) continue;

      // Ensure no other polygon vertex falls inside triangle (a, b, c)
      let containsOther = false;
      for (let j = 0; j < len; j++) {
        const idx = indices[j];
        if (idx === iPrev || idx === iCurr || idx === iNext) continue;
        if (pointInTriangle2D(polygon[idx], a, b, c)) {
          containsOther = true;
          break;
        }
      }

      if (!containsOther) {
        tris.push([iPrev, iCurr, iNext]);
        indices.splice(i, 1);
        earFound = true;
        break;
      }
    }

    // Fallback for slightly self-touching/near-degenerate composite meshes: clip sharpest convex corner
    if (!earFound) {
      let bestIdx = 0;
      let bestCross = -Infinity;
      for (let i = 0; i < len; i++) {
        const a = polygon[indices[(i - 1 + len) % len]];
        const b = polygon[indices[i]];
        const c = polygon[indices[(i + 1) % len]];
        const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (cross > bestCross) {
          bestCross = cross;
          bestIdx = i;
        }
      }
      const iPrev = indices[(bestIdx - 1 + len) % len];
      const iCurr = indices[bestIdx];
      const iNext = indices[(bestIdx + 1) % len];
      tris.push([iPrev, iCurr, iNext]);
      indices.splice(bestIdx, 1);
    }
  }

  if (indices.length === 3) {
    tris.push([indices[0], indices[1], indices[2]]);
  }

  return tris;
}

/**
 * Pure triangle-plane clipper that divides a soup of triangles into front (>= 0)
 * and back (< 0) halves, and generates clean contour-stitched ear-clipped cross-section caps
 * along the plane so arches, chimneys, and multi-part silhouettes cap without webbed artifacts.
 */
export function sliceTrianglesByPlane(
  triangles: Array<[VertexData, VertexData, VertexData]>,
  planePoint: Vec3Like,
  planeNormal: Vec3Like,
  capColor: [number, number, number] = [1.0, 0.56, 0.18]
): SliceTrianglesResult {
  const len =
    Math.sqrt(
      planeNormal.x * planeNormal.x +
        planeNormal.y * planeNormal.y +
        planeNormal.z * planeNormal.z
    ) || 1;
  const n: Vec3Like = {
    x: planeNormal.x / len,
    y: planeNormal.y / len,
    z: planeNormal.z / len,
  };

  const frontPositions: number[] = [];
  const frontNormals: number[] = [];
  const frontUvs: number[] = [];
  const frontColors: number[] = [];

  const backPositions: number[] = [];
  const backNormals: number[] = [];
  const backUvs: number[] = [];
  const backColors: number[] = [];

  const cutSegments: Array<[[number, number, number], [number, number, number]]> = [];

  for (let i = 0; i < triangles.length; i++) {
    const tri = triangles[i];
    const d0 = signedDist(tri[0].pos, planePoint, n);
    const d1 = signedDist(tri[1].pos, planePoint, n);
    const d2 = signedDist(tri[2].pos, planePoint, n);

    const s0 = d0 >= -EPS;
    const s1 = d1 >= -EPS;
    const s2 = d2 >= -EPS;

    if (s0 && s1 && s2) {
      pushTri(frontPositions, frontNormals, frontUvs, frontColors, tri[0], tri[1], tri[2]);
      continue;
    }
    if (!s0 && !s1 && !s2) {
      pushTri(backPositions, backNormals, backUvs, backColors, tri[0], tri[1], tri[2]);
      continue;
    }

    // Triangle straddles the cutting plane: find the lone vertex on one side
    const verts: [VertexData, VertexData, VertexData] = tri;
    const dists: [number, number, number] = [d0, d1, d2];
    const sides: [boolean, boolean, boolean] = [s0, s1, s2];

    let loneIdx = 0;
    if (sides[0] !== sides[1] && sides[0] !== sides[2]) loneIdx = 0;
    else if (sides[1] !== sides[0] && sides[1] !== sides[2]) loneIdx = 1;
    else loneIdx = 2;

    const iA = loneIdx;
    const iB = (loneIdx + 1) % 3;
    const iC = (loneIdx + 2) % 3;

    const vA = verts[iA];
    const vB = verts[iB];
    const vC = verts[iC];
    const dA = dists[iA];
    const dB = dists[iB];
    const dC = dists[iC];

    const tAB = dA / (dA - dB || 1);
    const tAC = dA / (dA - dC || 1);

    const vAB = lerpVertex(vA, vB, Math.max(0, Math.min(1, tAB)));
    const vAC = lerpVertex(vA, vC, Math.max(0, Math.min(1, tAC)));

    if (sides[iA]) {
      pushTri(frontPositions, frontNormals, frontUvs, frontColors, vA, vAB, vAC);
      pushTri(backPositions, backNormals, backUvs, backColors, vAB, vB, vC);
      pushTri(backPositions, backNormals, backUvs, backColors, vAB, vC, vAC);
      cutSegments.push([vAC.pos, vAB.pos]);
    } else {
      pushTri(backPositions, backNormals, backUvs, backColors, vA, vAB, vAC);
      pushTri(frontPositions, frontNormals, frontUvs, frontColors, vAB, vB, vC);
      pushTri(frontPositions, frontNormals, frontUvs, frontColors, vAB, vC, vAC);
      cutSegments.push([vAB.pos, vAC.pos]);
    }
  }

  // Generate clean ear-clipped cross-section caps per disjoint contour loop
  if (cutSegments.length >= 3) {
    const basis = buildPlaneBasis(planePoint, n);
    const segs2D: Array<[[number, number], [number, number]]> = [];
    for (let i = 0; i < cutSegments.length; i++) {
      segs2D.push([
        projectTo2D(cutSegments[i][0], basis),
        projectTo2D(cutSegments[i][1], basis),
      ]);
    }

    const loops = stitchSegmentsIntoLoops2D(segs2D);
    const frontCapNormal: [number, number, number] = [-n.x, -n.y, -n.z];
    const backCapNormal: [number, number, number] = [n.x, n.y, n.z];

    for (let l = 0; l < loops.length; l++) {
      const loop = loops[l];
      const triIndices = triangulatePolygon2D(loop);

      // Compute loop UV bounds for clean planar texturing on cross-section cap
      let minU = Infinity;
      let maxU = -Infinity;
      let minV = Infinity;
      let maxV = -Infinity;
      for (let i = 0; i < loop.length; i++) {
        if (loop[i][0] < minU) minU = loop[i][0];
        if (loop[i][0] > maxU) maxU = loop[i][0];
        if (loop[i][1] < minV) minV = loop[i][1];
        if (loop[i][1] > maxV) maxV = loop[i][1];
      }
      const spanU = maxU - minU || 1;
      const spanV = maxV - minV || 1;

      const pts3D = loop.map((pt) => unprojectFrom2D(pt, basis));

      for (let t = 0; t < triIndices.length; t++) {
        const [i0, i1, i2] = triIndices[t];
        const p0 = pts3D[i0];
        const p1 = pts3D[i1];
        const p2 = pts3D[i2];

        const uv0: [number, number] = [(loop[i0][0] - minU) / spanU, (loop[i0][1] - minV) / spanV];
        const uv1: [number, number] = [(loop[i1][0] - minU) / spanU, (loop[i1][1] - minV) / spanV];
        const uv2: [number, number] = [(loop[i2][0] - minU) / spanU, (loop[i2][1] - minV) / spanV];

        // Verify winding relative to frontCapNormal (-n)
        const e1x = p1[0] - p0[0];
        const e1y = p1[1] - p0[1];
        const e1z = p1[2] - p0[2];
        const e2x = p2[0] - p0[0];
        const e2y = p2[1] - p0[1];
        const e2z = p2[2] - p0[2];
        const cx = e1y * e2z - e1z * e2y;
        const cy = e1z * e2x - e1x * e2z;
        const cz = e1x * e2y - e1y * e2x;
        const dotFront =
          cx * frontCapNormal[0] + cy * frontCapNormal[1] + cz * frontCapNormal[2];

        const vf0: VertexData = { pos: p0, norm: frontCapNormal, uv: uv0, col: capColor };
        const vf1: VertexData = { pos: p1, norm: frontCapNormal, uv: uv1, col: capColor };
        const vf2: VertexData = { pos: p2, norm: frontCapNormal, uv: uv2, col: capColor };
        const vb0: VertexData = { pos: p0, norm: backCapNormal, uv: uv0, col: capColor };
        const vb1: VertexData = { pos: p1, norm: backCapNormal, uv: uv1, col: capColor };
        const vb2: VertexData = { pos: p2, norm: backCapNormal, uv: uv2, col: capColor };

        if (dotFront >= 0) {
          pushTri(frontPositions, frontNormals, frontUvs, frontColors, vf0, vf1, vf2);
          pushTri(backPositions, backNormals, backUvs, backColors, vb0, vb2, vb1);
        } else {
          pushTri(frontPositions, frontNormals, frontUvs, frontColors, vf0, vf2, vf1);
          pushTri(backPositions, backNormals, backUvs, backColors, vb0, vb1, vb2);
        }
      }
    }
  }

  return {
    frontPositions,
    frontNormals,
    frontUvs,
    frontColors,
    backPositions,
    backNormals,
    backUvs,
    backColors,
    cutSegments,
  };
}

function buildGeometryFromArrays(
  positions: number[],
  normals: number[],
  uvs: number[],
  colors: number[]
): THREE.BufferGeometry | null {
  if (positions.length < 9) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Slices a THREE.BufferGeometry cleanly along a local-space cutting plane, returning
 * both capped halves (or null for a side if the plane did not intersect the geometry).
 */
export function sliceBufferGeometryByPlane(
  geometry: THREE.BufferGeometry,
  planePoint: Vec3Like,
  planeNormal: Vec3Like,
  capColor: [number, number, number] = [1.0, 0.56, 0.18]
): {
  front: THREE.BufferGeometry | null;
  back: THREE.BufferGeometry | null;
  cutCount: number;
} {
  const nonIndexed = geometry.index ? geometry.toNonIndexed() : geometry;
  const posAttr = nonIndexed.getAttribute('position');
  const normAttr = nonIndexed.getAttribute('normal');
  const uvAttr = nonIndexed.getAttribute('uv');
  const colAttr = nonIndexed.getAttribute('color');

  const triangles: Array<[VertexData, VertexData, VertexData]> = [];

  const readVert = (idx: number): VertexData => ({
    pos: [posAttr.getX(idx), posAttr.getY(idx), posAttr.getZ(idx)],
    norm: normAttr
      ? [normAttr.getX(idx), normAttr.getY(idx), normAttr.getZ(idx)]
      : [0, 1, 0],
    uv: uvAttr ? [uvAttr.getX(idx), uvAttr.getY(idx)] : [0, 0],
    col: colAttr
      ? [colAttr.getX(idx), colAttr.getY(idx), colAttr.getZ(idx)]
      : [0.85, 0.82, 0.78],
  });

  for (let i = 0; i < posAttr.count; i += 3) {
    triangles.push([readVert(i), readVert(i + 1), readVert(i + 2)]);
  }

  if (nonIndexed !== geometry) {
    nonIndexed.dispose();
  }

  const sliced = sliceTrianglesByPlane(triangles, planePoint, planeNormal, capColor);

  return {
    front: buildGeometryFromArrays(
      sliced.frontPositions,
      sliced.frontNormals,
      sliced.frontUvs,
      sliced.frontColors
    ),
    back: buildGeometryFromArrays(
      sliced.backPositions,
      sliced.backNormals,
      sliced.backUvs,
      sliced.backColors
    ),
    cutCount: sliced.cutSegments.length,
  };
}

/**
 * Recursively shatters a building BufferGeometry along tilted structural fracture planes
 * into `targetChunks` (typically 4–6) real, capped 3D masonry/timber fragments!
 * Used for Meteor shockwave shattering and Inferno burn-down structural collapses.
 */
export function fractureBufferGeometry(
  geometry: THREE.BufferGeometry,
  targetChunks = 5,
  capColor: [number, number, number] = [0.34, 0.28, 0.24],
  seed = 1337
): THREE.BufferGeometry[] {
  let s = seed >>> 0;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };

  let chunks: THREE.BufferGeometry[] = [geometry.clone()];
  const maxIterations = Math.max(1, targetChunks + 3);

  for (let iter = 0; iter < maxIterations && chunks.length < targetChunks; iter++) {
    // Pick the largest chunk by bounding-box volume to split next
    let largestIdx = 0;
    let largestVol = -1;
    for (let i = 0; i < chunks.length; i++) {
      chunks[i].computeBoundingBox();
      const bb = chunks[i].boundingBox!;
      const vol =
        (bb.max.x - bb.min.x) * (bb.max.y - bb.min.y) * (bb.max.z - bb.min.z);
      if (vol > largestVol) {
        largestVol = vol;
        largestIdx = i;
      }
    }

    const candidate = chunks[largestIdx];
    candidate.computeBoundingBox();
    const bb = candidate.boundingBox!;
    const sx = bb.max.x - bb.min.x;
    const sy = bb.max.y - bb.min.y;
    const sz = bb.max.z - bb.min.z;

    if (Math.max(sx, sy, sz) < 0.85) break;

    const cx = (bb.min.x + bb.max.x) * 0.5 + (rand() - 0.5) * sx * 0.22;
    const cy = (bb.min.y + bb.max.y) * 0.5 + (rand() - 0.5) * sy * 0.22;
    const cz = (bb.min.z + bb.max.z) * 0.5 + (rand() - 0.5) * sz * 0.22;

    // Bias cut normal along the chunk's longest axis with natural diagonal fracture tilt
    let nx = (rand() - 0.5) * 0.7;
    let ny = (rand() - 0.5) * 0.7;
    let nz = (rand() - 0.5) * 0.7;
    if (sy >= sx && sy >= sz) ny = 0.85 + (rand() - 0.5) * 0.3;
    else if (sx >= sz) nx = 0.85 + (rand() - 0.5) * 0.3;
    else nz = 0.85 + (rand() - 0.5) * 0.3;

    const res = sliceBufferGeometryByPlane(
      candidate,
      { x: cx, y: cy, z: cz },
      { x: nx, y: ny, z: nz },
      capColor
    );

    if (res.front && res.back && res.cutCount >= 3) {
      candidate.dispose();
      chunks.splice(largestIdx, 1, res.front, res.back);
    } else {
      res.front?.dispose();
      res.back?.dispose();
    }
  }

  return chunks;
}
