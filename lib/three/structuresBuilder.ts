import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { StructureBlueprint, StructureKind } from '../sim/types';
import { riverCenterX, riverHalfWidth } from '../sim/terrainMath';

/**
 * Helper: Converts any BufferGeometry to non-indexed, applies a matrix transform,
 * stamps uniform RGB vertex colors (with subtle shading variation), and normalizes
 * attributes (position, normal, uv, color) so mergeGeometries works cleanly and
 * the triangle-plane mesh slicer can slice the entire composite building cleanly!
 */
function makePart(
  geo: THREE.BufferGeometry,
  colorHex: number,
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1
): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (geo !== g) geo.dispose();

  const mat = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz)
  );
  g.applyMatrix4(mat);
  g.computeVertexNormals();

  const pos = g.getAttribute('position');
  const count = pos.count;

  if (!g.getAttribute('uv')) {
    const uvs = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      uvs[i * 2] = (pos.getX(i) + pos.getZ(i)) * 0.25;
      uvs[i * 2 + 1] = pos.getY(i) * 0.25;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  }

  const col = new THREE.Color(colorHex);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    // Subtle vertical ambient-occlusion darkening near ground for sculptural depth
    const py = pos.getY(i);
    const ao = Math.min(1.06, 0.86 + Math.max(0, py) * 0.045);
    colors[i * 3] = Math.min(1, col.r * ao);
    colors[i * 3 + 1] = Math.min(1, col.g * ao);
    colors[i * 3 + 2] = Math.min(1, col.b * ao);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  // Keep only the 4 canonical attributes for clean merging
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv' && key !== 'color') {
      g.deleteAttribute(key);
    }
  }
  return g;
}

/**
 * Creates a pitched gabled prism roof via ExtrudeGeometry with overhanging eaves.
 */
function createGabledRoof(width: number, height: number, length: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const hw = width * 0.5;
  shape.moveTo(-hw, 0);
  shape.lineTo(hw, 0);
  shape.lineTo(0, height);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: length,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.06,
    bevelSegments: 1,
  });
  geo.translate(0, 0, -length * 0.5);
  return geo;
}

/**
 * Builds a composite 10+ part Half-Timbered Alpine Cottage (bottom-center pivoted at y = 0).
 */
function buildCottageGeometry(roofTint: number, plasterTint: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const W = 5.4;
  const D = 4.6;
  const plinthH = 0.7;
  const wallH = 3.1;

  // 1. Ashlar stone plinth foundation
  parts.push(makePart(new THREE.BoxGeometry(W + 0.35, plinthH, D + 0.35), 0x6f747a, 0, plinthH * 0.5, 0));
  // 2. Main warm plaster walls
  parts.push(makePart(new THREE.BoxGeometry(W, wallH, D), plasterTint, 0, plinthH + wallH * 0.5, 0));

  // 3. Exposed dark oak timber corner posts & horizontal beams
  const beamCol = 0x4b3424;
  const postY = plinthH + wallH * 0.5;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push(
        makePart(
          new THREE.BoxGeometry(0.28, wallH + 0.1, 0.28),
          beamCol,
          sx * (W * 0.5 - 0.05),
          postY,
          sz * (D * 0.5 - 0.05)
        )
      );
    }
  }
  // Upper & mid timber tie beams
  parts.push(makePart(new THREE.BoxGeometry(W + 0.22, 0.24, D + 0.22), beamCol, 0, plinthH + wallH - 0.1, 0));
  parts.push(makePart(new THREE.BoxGeometry(W + 0.12, 0.18, D + 0.12), beamCol, 0, plinthH + wallH * 0.52, 0));

  // 4. Steep gabled roof with eaves
  const roofH = 2.65;
  parts.push(makePart(createGabledRoof(W + 1.05, roofH, D + 0.9), roofTint, 0, plinthH + wallH - 0.05, 0));

  // 5. Timber ridge beam cap
  parts.push(
    makePart(new THREE.BoxGeometry(0.24, 0.24, D + 1.05), 0x3b281c, 0, plinthH + wallH + roofH - 0.08, 0)
  );

  // 6. Stone chimney rising through the roof slope
  parts.push(makePart(new THREE.BoxGeometry(0.85, 3.6, 0.85), 0x676b70, 1.55, plinthH + wallH + 1.25, -0.75));
  parts.push(makePart(new THREE.BoxGeometry(1.05, 0.22, 1.05), 0x54585d, 1.55, plinthH + wallH + 3.05, -0.75));

  // 7. Recessed oak doorway with stone threshold & solid jambs (flush on front wall)
  const doorZ = D * 0.5 + 0.04;
  parts.push(makePart(new THREE.BoxGeometry(1.15, 2.05, 0.18), 0x5d3d24, -0.65, plinthH + 1.02, doorZ));
  parts.push(makePart(new THREE.BoxGeometry(0.2, 2.2, 0.26), 0x3b2618, -1.28, plinthH + 1.1, doorZ));
  parts.push(makePart(new THREE.BoxGeometry(0.2, 2.2, 0.26), 0x3b2618, -0.02, plinthH + 1.1, doorZ));
  parts.push(makePart(new THREE.BoxGeometry(1.52, 0.22, 0.3), 0x3b2618, -0.65, plinthH + 2.15, doorZ));
  parts.push(makePart(new THREE.BoxGeometry(1.65, 0.28, 0.65), 0x7c8187, -0.65, 0.28, doorZ + 0.22));

  // 8. Warm sunlit mullioned windows on front, sides, and back
  const winCol = 0xf4c772;
  const frameCol = 0x3e2a1d;
  const addWindow = (wx: number, wy: number, wz: number, ry: number) => {
    parts.push(makePart(new THREE.BoxGeometry(0.95, 1.05, 0.16), frameCol, wx, wy, wz, 0, ry, 0));
    parts.push(makePart(new THREE.BoxGeometry(0.74, 0.84, 0.2), winCol, wx, wy, wz, 0, ry, 0));
  };
  addWindow(1.35, plinthH + 1.65, D * 0.5 + 0.02, 0);
  addWindow(-1.2, plinthH + 1.65, -D * 0.5 - 0.02, 0);
  addWindow(1.2, plinthH + 1.65, -D * 0.5 - 0.02, 0);
  addWindow(W * 0.5 + 0.02, plinthH + 1.65, 0, Math.PI * 0.5);
  addWindow(-W * 0.5 - 0.02, plinthH + 1.65, 0, Math.PI * 0.5);

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged!;
}

/**
 * Builds the tall signature Arcane Watchtower (14m tall silhouette landmark!).
 */
function buildWatchtowerGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // 1. Stepped octagonal stone base
  parts.push(makePart(new THREE.CylinderGeometry(3.4, 3.85, 1.4, 8), 0x5d646e, 0, 0.7, 0));
  parts.push(makePart(new THREE.CylinderGeometry(2.95, 3.3, 1.0, 8), 0x6b727d, 0, 1.9, 0));

  // 2. Main tapered stone tower shaft
  parts.push(makePart(new THREE.CylinderGeometry(2.35, 2.85, 7.2, 8), 0x828891, 0, 6.0, 0));

  // 3. Stone buttress ribs around tower
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    parts.push(
      makePart(
        new THREE.BoxGeometry(0.55, 6.4, 0.85),
        0x666d78,
        Math.cos(a) * 2.65,
        4.4,
        Math.sin(a) * 2.65,
        0,
        -a,
        0
      )
    );
  }

  // 4. Cantilevered timber & plaster arcane belfry chamber
  parts.push(makePart(new THREE.CylinderGeometry(3.15, 2.5, 0.85, 8), 0x4f3a29, 0, 9.95, 0));
  parts.push(makePart(new THREE.CylinderGeometry(3.05, 3.05, 2.4, 8), 0xd8cdb8, 0, 11.55, 0));
  parts.push(makePart(new THREE.CylinderGeometry(3.25, 3.25, 0.35, 8), 0x463222, 0, 12.85, 0));

  // 5. Steep verdigris-copper wizard spire roof + finial
  parts.push(makePart(new THREE.ConeGeometry(3.55, 4.6, 8), 0x2d6a6e, 0, 15.25, 0));
  parts.push(makePart(new THREE.CylinderGeometry(0.14, 0.24, 1.6, 8), 0xc89b44, 0, 18.0, 0));
  parts.push(makePart(new THREE.OctahedronGeometry(0.45, 0), 0x74e4ff, 0, 18.95, 0));

  // 6. Arched doorway with stone jambs + glowing lancet windows
  parts.push(makePart(new THREE.BoxGeometry(1.5, 2.5, 0.85), 0x525861, 0, 2.1, 2.85));
  parts.push(makePart(new THREE.BoxGeometry(1.02, 2.15, 0.95), 0x4e321e, 0, 1.95, 2.9));

  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    // Lower slit windows
    parts.push(
      makePart(
        new THREE.BoxGeometry(0.46, 1.35, 0.24),
        0xf5cc76,
        Math.cos(a) * 2.55,
        6.5,
        Math.sin(a) * 2.55,
        0,
        -a + Math.PI / 2,
        0
      )
    );
    // Belfry arcane glow windows
    parts.push(
      makePart(
        new THREE.BoxGeometry(0.85, 1.35, 0.22),
        0x79e0ff,
        Math.cos(a) * 2.98,
        11.55,
        Math.sin(a) * 2.98,
        0,
        -a + Math.PI / 2,
        0
      )
    );
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged!;
}

/**
 * Builds the Riverside Watermill (stone lower millhouse, timber upper loft, overhanging wheel hub).
 */
function buildWatermillGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const W = 5.6;
  const D = 5.2;

  // Lower stone mill base
  parts.push(makePart(new THREE.BoxGeometry(W, 2.4, D), 0x767c82, 0, 1.2, 0));
  // Upper timber-framed grain loft
  parts.push(makePart(new THREE.BoxGeometry(W + 0.3, 2.3, D + 0.2), 0xdccbb2, 0, 3.55, 0));
  // Timber fascia band
  parts.push(makePart(new THREE.BoxGeometry(W + 0.45, 0.26, D + 0.35), 0x4a3322, 0, 2.42, 0));
  // Steep slate gabled roof
  parts.push(makePart(createGabledRoof(W + 1.1, 2.8, D + 0.9), 0x455163, 0, 4.65, 0));
  // Wooden mill chute / axle housing on river-facing side (+X)
  parts.push(makePart(new THREE.BoxGeometry(1.4, 0.45, 1.1), 0x5c3e26, W * 0.5 + 0.65, 1.6, 0));
  // Spoked waterwheel built directly as composite geometry so Cleave can slice it too!
  const wheelX = W * 0.5 + 0.95;
  const wheelY = 1.45;
  parts.push(
    makePart(new THREE.TorusGeometry(1.75, 0.16, 8, 18), 0x5b3b22, wheelX, wheelY, 0, 0, Math.PI * 0.5, 0)
  );
  parts.push(
    makePart(new THREE.CylinderGeometry(0.28, 0.28, 0.9, 10), 0x3f2918, wheelX, wheelY, 0, 0, 0, Math.PI * 0.5)
  );
  for (let s = 0; s < 6; s++) {
    const a = (s * Math.PI) / 6;
    parts.push(
      makePart(new THREE.BoxGeometry(0.18, 3.4, 0.22), 0x6b4628, wheelX, wheelY, 0, a, 0, 0)
    );
  }
  // Door & windows
  parts.push(makePart(new THREE.BoxGeometry(1.15, 2.0, 0.22), 0x523620, -W * 0.5 - 0.02, 1.05, 0, 0, Math.PI * 0.5, 0));
  parts.push(makePart(new THREE.BoxGeometry(0.85, 0.95, 0.2), 0xf3c56e, 0, 3.55, D * 0.5 + 0.12));
  parts.push(makePart(new THREE.BoxGeometry(0.85, 0.95, 0.2), 0xf3c56e, 0, 3.55, -D * 0.5 - 0.12));

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged!;
}

/**
 * Builds an arched medieval Stone Bridge spanning across the winding alpine river.
 */
function buildBridgeGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const span = 13.8;
  const width = 4.4;

  // Twin riverside stone abutments extending deep into banks
  parts.push(makePart(new THREE.BoxGeometry(3.2, 3.4, width + 0.4), 0x6c727a, -span * 0.5 + 1.2, 1.2, 0));
  parts.push(makePart(new THREE.BoxGeometry(3.2, 3.4, width + 0.4), 0x6c727a, span * 0.5 - 1.2, 1.2, 0));

  // Curved arched stone deck built from 7 beveled voussoir segments
  const segs = 7;
  for (let i = 0; i < segs; i++) {
    const t = (i + 0.5) / segs;
    const x = -span * 0.5 + t * span;
    const archY = Math.sin(t * Math.PI) * 1.45 + 2.35;
    const slopeAngle = Math.cos(t * Math.PI) * 0.24;
    parts.push(
      makePart(new THREE.BoxGeometry(span / segs + 0.25, 0.65, width), 0x868c94, x, archY, 0, 0, 0, slopeAngle)
    );
    // Low stone parapet walls on both edges
    parts.push(
      makePart(new THREE.BoxGeometry(span / segs + 0.15, 0.85, 0.42), 0x737982, x, archY + 0.68, width * 0.5 - 0.21, 0, 0, slopeAngle)
    );
    parts.push(
      makePart(new THREE.BoxGeometry(span / segs + 0.15, 0.85, 0.42), 0x737982, x, archY + 0.68, -width * 0.5 + 0.21, 0, 0, slopeAngle)
    );
  }

  // Four corner stone bollards
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push(
        makePart(
          new THREE.BoxGeometry(0.65, 1.45, 0.65),
          0x5d636c,
          sx * (span * 0.5 - 0.25),
          3.2,
          sz * (width * 0.5 - 0.1)
        )
      );
    }
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged!;
}

/**
 * Builds the Village Stone Well with timber A-frame roof canopy.
 */
function buildWellGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(makePart(new THREE.CylinderGeometry(1.5, 1.65, 0.35, 10), 0x6f757c, 0, 0.17, 0));
  parts.push(makePart(new THREE.CylinderGeometry(1.15, 1.22, 1.05, 10), 0x848a92, 0, 0.85, 0));
  parts.push(makePart(new THREE.BoxGeometry(0.22, 2.2, 0.22), 0x523722, -1.0, 2.0, 0));
  parts.push(makePart(new THREE.BoxGeometry(0.22, 2.2, 0.22), 0x523722, 1.0, 2.0, 0));
  parts.push(makePart(new THREE.CylinderGeometry(0.1, 0.1, 2.1, 8), 0x452d1a, 0, 2.25, 0, 0, 0, Math.PI * 0.5));
  parts.push(makePart(createGabledRoof(2.7, 1.25, 2.1), 0x8b4634, 0, 3.05, 0));

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged!;
}

/**
 * Builds an Ancient Runestone Obelisk standing on a stepped dais.
 */
function buildObeliskGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(makePart(new THREE.CylinderGeometry(2.2, 2.5, 0.55, 6), 0x636973, 0, 0.27, 0));
  parts.push(makePart(new THREE.CylinderGeometry(1.5, 1.75, 0.45, 6), 0x727882, 0, 0.75, 0));
  parts.push(makePart(new THREE.CylinderGeometry(0.55, 0.95, 5.4, 4), 0x4b5362, 0, 3.6, 0, 0, Math.PI * 0.25, 0));
  parts.push(makePart(new THREE.ConeGeometry(0.55, 1.1, 4), 0x6cd8ff, 0, 6.85, 0, 0, Math.PI * 0.25, 0));
  // Floating bronze rune collar
  parts.push(makePart(new THREE.TorusGeometry(0.95, 0.09, 6, 16), 0xd4a44a, 0, 4.3, 0, Math.PI * 0.5, 0, 0));

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged!;
}

export function createStructureGeometry(kind: StructureKind, variantIndex = 0): THREE.BufferGeometry {
  switch (kind) {
    case 'watchtower':
      return buildWatchtowerGeometry();
    case 'watermill':
      return buildWatermillGeometry();
    case 'bridge':
      return buildBridgeGeometry();
    case 'well':
      return buildWellGeometry();
    case 'obelisk':
      return buildObeliskGeometry();
    case 'cottage':
    default: {
      const roofPalette = [0x9e4736, 0x4b5c6e, 0x8f5634, 0x5d4b47];
      const plasterPalette = [0xe4d9c6, 0xdcd4c4, 0xe7d6bc, 0xd8d1c7];
      return buildCottageGeometry(
        roofPalette[variantIndex % roofPalette.length],
        plasterPalette[variantIndex % plasterPalette.length]
      );
    }
  }
}

/**
 * Builds a composite multi-tier alpine Pine Tree geometry (trunk + 3 conical boughs)
 * with vertex colors, bottom-center pivoted at y = 0.
 */
export function createPineTreeGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(makePart(new THREE.CylinderGeometry(0.2, 0.34, 2.2, 7), 0x5c3e26, 0, 1.1, 0));
  parts.push(makePart(new THREE.ConeGeometry(1.85, 2.9, 7), 0x264b34, 0, 3.1, 0));
  parts.push(makePart(new THREE.ConeGeometry(1.42, 2.5, 7), 0x2f5a3d, 0, 4.75, 0));
  parts.push(makePart(new THREE.ConeGeometry(0.92, 2.1, 7), 0x3b6c4a, 0, 6.2, 0));
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged!;
}

const BRIDGE_Z = 5.5;
const BRIDGE_X = riverCenterX(BRIDGE_Z);
const BRIDGE_TANGENT_DX = riverCenterX(BRIDGE_Z + 1) - riverCenterX(BRIDGE_Z - 1);
const BRIDGE_ROT_Y = Math.atan2(BRIDGE_TANGENT_DX, 2.0);

const MILL_Z = -12.5;
const MILL_X = riverCenterX(MILL_Z) - riverHalfWidth(MILL_Z) - 3.35;

/**
 * Default curated alpine village layout positioned cleanly on the village terrace and riverbanks.
 */
export const VILLAGE_BLUEPRINTS: StructureBlueprint[] = [
  {
    id: 'watchtower',
    name: 'Arcane Watchtower',
    kind: 'watchtower',
    x: -15.5,
    z: -8.5,
    rotationY: 0.35,
  },
  {
    id: 'cottage-north',
    name: 'Timber Cottage',
    kind: 'cottage',
    x: -23.5,
    z: 2.0,
    rotationY: 0.58,
  },
  {
    id: 'cottage-center',
    name: 'Hearthstone Cottage',
    kind: 'cottage',
    x: -10.8,
    z: 3.5,
    rotationY: -0.32,
  },
  {
    id: 'cottage-south',
    name: 'Bakery House',
    kind: 'cottage',
    x: -17.5,
    z: 13.0,
    rotationY: 1.05,
  },
  {
    id: 'cottage-east',
    name: 'Riverbank Lodge',
    kind: 'cottage',
    x: riverCenterX(-4.5) + riverHalfWidth(-4.5) + 8.5,
    z: -4.5,
    rotationY: -1.35,
  },
  {
    id: 'watermill',
    name: 'Riverside Mill',
    kind: 'watermill',
    x: MILL_X,
    z: MILL_Z,
    rotationY: 0.14,
  },
  {
    id: 'bridge',
    name: 'Stone Arch Bridge',
    kind: 'bridge',
    x: BRIDGE_X,
    z: BRIDGE_Z,
    rotationY: -BRIDGE_ROT_Y,
  },
  {
    id: 'obelisk',
    name: 'Runestone Obelisk',
    kind: 'obelisk',
    x: riverCenterX(10.0) + riverHalfWidth(10.0) + 7.2,
    z: 10.0,
    rotationY: 0.25,
  },
];

