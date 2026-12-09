import * as THREE from 'three';

export type ParticleKind =
  | 'fire'
  | 'smoke'
  | 'ember'
  | 'frost'
  | 'steam'
  | 'dust'
  | 'arcane'
  | 'void';

export interface ActiveSingularityRef {
  x: number;
  y: number;
  z: number;
  strength: number;
}

const MAX_PARTICLES = 1800;

/**
 * Zero-GC pooled fluid & elemental particle system rendered via a single
 * custom-shader THREE.Points draw call. Supports buoyant convection (fire/smoke/steam),
 * gravity arcs (embers/dust), crystalline drift (frost), and black-hole orbital streams!
 */
export class ParticlePool {
  public readonly points: THREE.Points;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;

  private readonly positions = new Float32Array(MAX_PARTICLES * 3);
  private readonly colors = new Float32Array(MAX_PARTICLES * 3);
  private readonly sizes = new Float32Array(MAX_PARTICLES);
  private readonly alphas = new Float32Array(MAX_PARTICLES);

  private readonly velX = new Float32Array(MAX_PARTICLES);
  private readonly velY = new Float32Array(MAX_PARTICLES);
  private readonly velZ = new Float32Array(MAX_PARTICLES);
  private readonly age = new Float32Array(MAX_PARTICLES);
  private readonly life = new Float32Array(MAX_PARTICLES);
  private readonly baseSize = new Float32Array(MAX_PARTICLES);
  private readonly drag = new Float32Array(MAX_PARTICLES);
  private readonly buoyancy = new Float32Array(MAX_PARTICLES);
  private readonly kinds = new Uint8Array(MAX_PARTICLES);

  private cursor = 0;

  constructor(pixelRatio: number) {
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1));

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      uniforms: {
        uPixelRatio: { value: pixelRatio },
      },
      vertexShader: `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        uniform float uPixelRatio;
        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uPixelRatio * (260.0 / max(1.0, -mvPosition.z));
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          if (vAlpha <= 0.01) discard;
          vec2 c = gl_PointCoord - vec2(0.5);
          float d = length(c) * 2.0;
          if (d > 1.0) discard;
          float soft = pow(1.0 - d, 1.85);
          gl_FragColor = vec4(vColor, soft * vAlpha);
        }
      `,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
  }

  public spawn(
    kind: ParticleKind,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    size: number,
    lifeSec: number
  ): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % MAX_PARTICLES;

    const i3 = i * 3;
    this.positions[i3] = x;
    this.positions[i3 + 1] = y;
    this.positions[i3 + 2] = z;

    this.velX[i] = vx;
    this.velY[i] = vy;
    this.velZ[i] = vz;
    this.age[i] = 0;
    this.life[i] = lifeSec;
    this.baseSize[i] = size;
    this.sizes[i] = size;
    this.alphas[i] = 1.0;

    switch (kind) {
      case 'fire':
        this.kinds[i] = 0;
        this.buoyancy[i] = 4.2;
        this.drag[i] = 1.2;
        this.colors[i3] = 1.0;
        this.colors[i3 + 1] = 0.52 + Math.random() * 0.34;
        this.colors[i3 + 2] = 0.1;
        break;
      case 'smoke':
        this.kinds[i] = 1;
        this.buoyancy[i] = 2.6;
        this.drag[i] = 1.4;
        {
          const g = 0.14 + Math.random() * 0.14;
          this.colors[i3] = g;
          this.colors[i3 + 1] = g * 0.96;
          this.colors[i3 + 2] = g * 0.94;
        }
        break;
      case 'ember':
        this.kinds[i] = 2;
        this.buoyancy[i] = -7.5;
        this.drag[i] = 0.5;
        this.colors[i3] = 1.0;
        this.colors[i3 + 1] = 0.72 + Math.random() * 0.25;
        this.colors[i3 + 2] = 0.2;
        break;
      case 'frost':
        this.kinds[i] = 3;
        this.buoyancy[i] = -0.7;
        this.drag[i] = 1.8;
        this.colors[i3] = 0.72 + Math.random() * 0.26;
        this.colors[i3 + 1] = 0.92 + Math.random() * 0.08;
        this.colors[i3 + 2] = 1.0;
        break;
      case 'steam':
        this.kinds[i] = 4;
        this.buoyancy[i] = 3.2;
        this.drag[i] = 1.6;
        this.colors[i3] = 0.88;
        this.colors[i3 + 1] = 0.93;
        this.colors[i3 + 2] = 0.97;
        break;
      case 'dust':
        this.kinds[i] = 5;
        this.buoyancy[i] = -4.2;
        this.drag[i] = 1.6;
        this.colors[i3] = 0.56 + Math.random() * 0.14;
        this.colors[i3 + 1] = 0.48 + Math.random() * 0.12;
        this.colors[i3 + 2] = 0.39 + Math.random() * 0.1;
        break;
      case 'arcane':
        this.kinds[i] = 6;
        this.buoyancy[i] = 0.4;
        this.drag[i] = 2.0;
        this.colors[i3] = 1.0;
        this.colors[i3 + 1] = 0.86;
        this.colors[i3 + 2] = 0.42;
        break;
      case 'void':
        this.kinds[i] = 7;
        this.buoyancy[i] = 0.0;
        this.drag[i] = 0.4;
        {
          const hot = Math.random() > 0.55;
          this.colors[i3] = hot ? 1.0 : 0.62;
          this.colors[i3 + 1] = hot ? 0.56 : 0.22;
          this.colors[i3 + 2] = hot ? 0.22 : 1.0;
        }
        break;
    }
  }

  public burst(
    kind: ParticleKind,
    x: number,
    y: number,
    z: number,
    count: number,
    speed: number,
    size: number,
    lifeSec: number,
    upBias = 0.45
  ): void {
    for (let k = 0; k < count; k++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.5) * Math.PI;
      const sp = speed * (0.35 + Math.random() * 0.75);
      const vx = Math.cos(theta) * Math.cos(phi) * sp;
      const vy = (Math.sin(phi) + upBias) * sp;
      const vz = Math.sin(theta) * Math.cos(phi) * sp;
      this.spawn(
        kind,
        x + (Math.random() - 0.5) * 0.6,
        y + (Math.random() - 0.5) * 0.4,
        z + (Math.random() - 0.5) * 0.6,
        vx,
        vy,
        vz,
        size * (0.7 + Math.random() * 0.65),
        lifeSec * (0.65 + Math.random() * 0.55)
      );
    }
  }

  public update(dt: number, singularities: ActiveSingularityRef[], elapsed: number): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const l = this.life[i];
      if (l <= 0) continue;

      const nextAge = this.age[i] + dt;
      if (nextAge >= l) {
        this.life[i] = 0;
        this.alphas[i] = 0;
        this.sizes[i] = 0;
        continue;
      }

      this.age[i] = nextAge;
      const t = nextAge / l;
      const i3 = i * 3;
      const kind = this.kinds[i];

      let vx = this.velX[i];
      let vy = this.velY[i];
      let vz = this.velZ[i];

      // Fluid curl turbulence for fire, smoke, and steam
      if (kind === 0 || kind === 1 || kind === 4) {
        const px = this.positions[i3];
        const py = this.positions[i3 + 1];
        const pz = this.positions[i3 + 2];
        vx += Math.sin(py * 0.9 + elapsed * 3.1 + i) * 1.4 * dt;
        vz += Math.cos(px * 0.9 + elapsed * 2.7 - pz) * 1.4 * dt;
      }

      // Gravitational swirl pull from active Black Holes!
      for (let s = 0; s < singularities.length; s++) {
        const bh = singularities[s];
        const dx = bh.x - this.positions[i3];
        const dy = bh.y - this.positions[i3 + 1];
        const dz = bh.z - this.positions[i3 + 2];
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq < 1.9 * 1.9) {
          this.life[i] = 0;
          this.alphas[i] = 0;
          this.sizes[i] = 0;
          break;
        }
        if (dSq < 36 * 36) {
          const d = Math.sqrt(dSq);
          const pull = Math.min(75, (bh.strength * 0.65) / (d + 1.5));
          vx += (dx / d) * pull * dt;
          vy += (dy / d) * pull * dt;
          vz += (dz / d) * pull * dt;
          // Tangential orbital swirl
          const hLen = Math.sqrt(dx * dx + dz * dz) || 1;
          vx += (-dz / hLen) * 14 * dt;
          vz += (dx / hLen) * 14 * dt;
        }
      }

      const damping = Math.max(0, 1 - this.drag[i] * dt);
      vx *= damping;
      vy = vy * damping + this.buoyancy[i] * dt;
      vz *= damping;

      this.velX[i] = vx;
      this.velY[i] = vy;
      this.velZ[i] = vz;

      this.positions[i3] += vx * dt;
      this.positions[i3 + 1] += vy * dt;
      this.positions[i3 + 2] += vz * dt;

      // Species-specific size & alpha envelopes
      if (kind === 0) {
        // Fire cools from bright yellow-orange into dark crimson smoke
        this.sizes[i] = this.baseSize[i] * (0.7 + t * 0.9);
        this.alphas[i] = (1 - t) * 0.9;
        this.colors[i3 + 1] = Math.max(0.15, (1 - t) * 0.72);
      } else if (kind === 1 || kind === 4) {
        // Smoke & steam expand smoothly as they rise
        this.sizes[i] = this.baseSize[i] * (0.65 + t * 1.9);
        this.alphas[i] = Math.sin(Math.min(1, t * 3.5) * Math.PI * 0.5) * (1 - t) * 0.58;
      } else {
        this.sizes[i] = this.baseSize[i] * (1 - t * 0.55);
        this.alphas[i] = (1 - t) * 0.92;
      }
    }

    (this.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute('aColor') as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
  }

  public clear(): void {
    this.life.fill(0);
    this.alphas.fill(0);
    this.sizes.fill(0);
    (this.geometry.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
  }

  public dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
