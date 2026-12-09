import * as THREE from 'three';

export interface ProceduralTextureSet {
  terrainBump: THREE.CanvasTexture;
  masonryBump: THREE.CanvasTexture;
  woodBump: THREE.CanvasTexture;
  dispose: () => void;
}

function makeSeededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

/**
 * Generates procedural grayscale bump/micro-relief CanvasTextures in linear space
 * for alpine earth, stone masonry, and weathered timber (zero external files/404s).
 */
export function createProceduralTextures(maxAnisotropy: number): ProceduralTextureSet {
  // 1. Terrain micro-detail bump map
  const terrainCanvas = document.createElement('canvas');
  terrainCanvas.width = 256;
  terrainCanvas.height = 256;
  const tCtx = terrainCanvas.getContext('2d')!;
  tCtx.fillStyle = '#808080';
  tCtx.fillRect(0, 0, 256, 256);
  const randT = makeSeededRandom(42);
  for (let i = 0; i < 4200; i++) {
    const x = randT() * 256;
    const y = randT() * 256;
    const r = 1 + randT() * 4.5;
    const v = Math.floor(96 + randT() * 72);
    tCtx.fillStyle = `rgba(${v},${v},${v},0.32)`;
    tCtx.beginPath();
    tCtx.arc(x, y, r, 0, Math.PI * 2);
    tCtx.fill();
  }
  const terrainBump = new THREE.CanvasTexture(terrainCanvas);
  terrainBump.wrapS = THREE.RepeatWrapping;
  terrainBump.wrapT = THREE.RepeatWrapping;
  terrainBump.repeat.set(18, 18);
  terrainBump.anisotropy = Math.min(8, maxAnisotropy);

  // 2. Ashlar stone / plaster architectural bump map
  const masonryCanvas = document.createElement('canvas');
  masonryCanvas.width = 256;
  masonryCanvas.height = 256;
  const mCtx = masonryCanvas.getContext('2d')!;
  mCtx.fillStyle = '#929292';
  mCtx.fillRect(0, 0, 256, 256);
  const randM = makeSeededRandom(1337);
  const rows = 8;
  const rowH = 256 / rows;
  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * 32;
    for (let x = -32; x < 288; x += 64) {
      const shade = Math.floor(126 + randM() * 46);
      mCtx.fillStyle = `rgb(${shade},${shade},${shade})`;
      mCtx.fillRect(x + offset + 2, r * rowH + 2, 60, rowH - 4);
    }
  }
  // Fine stone grain
  for (let i = 0; i < 1600; i++) {
    const x = randM() * 256;
    const y = randM() * 256;
    const v = Math.floor(80 + randM() * 90);
    mCtx.fillStyle = `rgba(${v},${v},${v},0.22)`;
    mCtx.fillRect(x, y, 2, 2);
  }
  const masonryBump = new THREE.CanvasTexture(masonryCanvas);
  masonryBump.wrapS = THREE.RepeatWrapping;
  masonryBump.wrapT = THREE.RepeatWrapping;
  masonryBump.repeat.set(2, 2);
  masonryBump.anisotropy = Math.min(8, maxAnisotropy);

  // 3. Weathered timber / shingle bump map
  const woodCanvas = document.createElement('canvas');
  woodCanvas.width = 256;
  woodCanvas.height = 256;
  const wCtx = woodCanvas.getContext('2d')!;
  wCtx.fillStyle = '#848484';
  wCtx.fillRect(0, 0, 256, 256);
  const randW = makeSeededRandom(9001);
  for (let i = 0; i < 90; i++) {
    const y = (i / 90) * 256;
    const shade = Math.floor(100 + randW() * 64);
    wCtx.fillStyle = `rgba(${shade},${shade},${shade},0.45)`;
    wCtx.fillRect(0, y, 256, 2 + randW() * 2);
  }
  const woodBump = new THREE.CanvasTexture(woodCanvas);
  woodBump.wrapS = THREE.RepeatWrapping;
  woodBump.wrapT = THREE.RepeatWrapping;
  woodBump.repeat.set(2, 2);
  woodBump.anisotropy = Math.min(8, maxAnisotropy);

  return {
    terrainBump,
    masonryBump,
    woodBump,
    dispose: () => {
      terrainBump.dispose();
      masonryBump.dispose();
      woodBump.dispose();
    },
  };
}
