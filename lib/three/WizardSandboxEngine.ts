import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Sky } from 'three/addons/objects/Sky.js';
import {
  SPELLS,
  type CameraMode,
  type GamePhase,
  type SpellId,
  type WorldStats,
} from '../sim/types';
import {
  DEFAULT_TERRAIN_CONFIG,
  applyGravityErosion,
  applyTerrainFire,
  applyTerrainFrost,
  carveCrater,
  computeFoundationSupport,
  coolTerrainHeat,
  createTerrainField,
  recomputeWaterFloodMask,
  resetTerrainField,
  riverCenterX,
  riverHalfWidth,
  sampleTerrainHeight,
  sampleTerrainNormal,
  type DirtyBounds,
  type TerrainField,
} from '../sim/terrainMath';
import {
  fractureBufferGeometry,
  sliceBufferGeometryByPlane,
} from '../sim/meshSlicer';
import {
  computeBlackHoleForce,
  computeRiverFrozenPercent,
  createRiverFreezeGrid,
  isPointInRiver,
  modifyRiverFreeze,
  resetRiverFreezeGrid,
  stepStructureFire,
  type RiverFreezeGrid,
} from '../sim/worldLogic';
import {
  createAccretionDiskMaterial,
  createCleaveBladeMaterial,
  createEventHorizonMaterial,
  createFloodWaterMaterial,
  createRiverMaterial,
  createTargetingReticleMaterial,
  enhanceTerrainMaterial,
} from './shaders';
import { createProceduralTextures, type ProceduralTextureSet } from './textures';
import {
  VILLAGE_BLUEPRINTS,
  createPineTreeGeometry,
  createStructureGeometry,
} from './structuresBuilder';
import { ParticlePool, type ActiveSingularityRef } from './particles';
import type RAPIER from '@dimforge/rapier3d-compat';
import {
  RapierPhysicsWorld,
  type DebrisColliderShape,
} from '../sim/rapierPhysics';
import {
  FP_EYE_HEIGHT,
  createFirstPersonState,
  findSafeWizardSpawn,
  stepFirstPersonController,
  type CylinderObstacle,
  type FirstPersonState,
} from '../sim/firstPersonMath';
import { WizardStaffViewmodel } from './wizardStaff';
import { soundEngine } from '../audio/soundEngine';

interface StructurePiece {
  id: string;
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  baseColor: THREE.Color;
  isPrimary: boolean;
  intact: boolean;
  burning: boolean;
  burnProgress: number;
  charAmount: number;
  frostAmount: number;
  collapsed: boolean;
  slicedCount: number;
  isDynamic: boolean;
  centered: boolean;
  body: RAPIER.RigidBody | null;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  radius: number;
  height: number;
  baseY: number;
  isBridge: boolean;
  fireEmitTimer: number;
  consumed: boolean;
}

interface DebrisPiece {
  mesh: THREE.Mesh;
  body: RAPIER.RigidBody | null;
  shape: DebrisColliderShape;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  radius: number;
  life: number;
  maxLife: number;
  burning: boolean;
  baseScale: number;
}

interface FallingMeteor {
  mesh: THREE.Mesh;
  telegraphRing: THREE.Mesh;
  startPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  progress: number;
  duration: number;
}

interface SpellProjectile {
  kind: 'inferno' | 'frost';
  mesh: THREE.Mesh;
  startPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  progress: number;
  duration: number;
}

interface CleaveSlashVisual {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  life: number;
  maxLife: number;
  forward: THREE.Vector3;
}

interface ShockwaveRing {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
  maxScale: number;
}

interface ActiveBlackHole {
  group: THREE.Group;
  disk: THREE.Mesh;
  lensRing: THREE.Mesh;
  diskMat: THREE.ShaderMaterial;
  horizonMat: THREE.ShaderMaterial;
  pos: THREE.Vector3;
  age: number;
  duration: number;
  strength: number;
  erosionTimer: number;
}

interface ForestInstance {
  x: number;
  y: number;
  z: number;
  scale: number;
  rotY: number;
  alive: boolean;
  burning: boolean;
  burnTimer: number;
}

interface BoulderInstance {
  x: number;
  y: number;
  z: number;
  scale: number;
  rotX: number;
  rotY: number;
  alive: boolean;
}

export interface EngineCallbacks {
  onStatsChange: (stats: WorldStats) => void;
  onSpellCooldown?: (spellId: SpellId, remaining: number) => void;
  onSpellSelect?: (spellId: SpellId) => void;
}

// Module-scoped scratch math objects for zero-GC animation loop
const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();
const _vecC = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _scaleVec = new THREE.Vector3();
const _euler = new THREE.Euler();
const _colorA = new THREE.Color();
const _colorB = new THREE.Color();
const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();

function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

export class WizardSandboxEngine {
  private readonly container: HTMLElement;
  private readonly callbacks: EngineCallbacks;
  private readonly isSoftwareGl: boolean;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly textures: ProceduralTextureSet;
  private readonly particles: ParticlePool;

  // Terrain & River state
  private readonly terrainField: TerrainField;
  private readonly terrainGeometry: THREE.PlaneGeometry;
  private readonly terrainMesh: THREE.Mesh;
  private readonly terrainShaderUniforms: { uTime: { value: number } };
  private readonly riverGrid: RiverFreezeGrid;
  private readonly riverFreezeData: Uint8Array;
  private readonly riverFreezeTexture: THREE.DataTexture;
  private readonly riverMaterial: THREE.ShaderMaterial;
  private readonly riverMesh: THREE.Mesh;
  private readonly floodWaterData: Uint8Array;
  private readonly floodWaterTexture: THREE.DataTexture;
  private readonly floodWaterMaterial: THREE.ShaderMaterial;
  private readonly floodWaterMesh: THREE.Mesh;
  private hasFloodedCraters = false;

  // World entities
  private structures: StructurePiece[] = [];
  private debris: DebrisPiece[] = [];
  private meteors: FallingMeteor[] = [];
  private projectiles: SpellProjectile[] = [];
  private cleaveSlashes: CleaveSlashVisual[] = [];
  private shockwaves: ShockwaveRing[] = [];
  private blackHoles: ActiveBlackHole[] = [];

  // Instanced foliage & boulders
  private readonly treeGeometry: THREE.BufferGeometry;
  private readonly treeMaterial: THREE.MeshStandardMaterial;
  private readonly treeInstanced: THREE.InstancedMesh;
  private forestInstances: ForestInstance[] = [];

  private readonly boulderGeometry: THREE.BufferGeometry;
  private readonly boulderMaterial: THREE.MeshStandardMaterial;
  private readonly boulderInstanced: THREE.InstancedMesh;
  private boulderInstances: BoulderInstance[] = [];

  // Rapier 3D WASM physics engine
  private physics: RapierPhysicsWorld | null = null;
  private terrainColliderDirty = false;
  private terrainRebuildTimer = 0;

  // Shared debris geometries & materials
  private readonly debrisRockGeo = new THREE.DodecahedronGeometry(0.55, 0);
  private readonly debrisBeamGeo = new THREE.BoxGeometry(0.32, 0.28, 1.85);
  private readonly debrisTreeGeo: THREE.BufferGeometry;
  private readonly debrisRockMat: THREE.MeshStandardMaterial;
  private readonly debrisCharMat: THREE.MeshStandardMaterial;
  private readonly meteorGeo = new THREE.DodecahedronGeometry(2.3, 1);
  private readonly meteorMat: THREE.MeshStandardMaterial;
  private readonly projectileGeo = new THREE.IcosahedronGeometry(0.62, 1);
  private readonly infernoProjMat: THREE.MeshStandardMaterial;
  private readonly frostProjMat: THREE.MeshStandardMaterial;

  // Targeting reticle
  private readonly reticleMaterial: THREE.ShaderMaterial;
  private readonly reticleMesh: THREE.Mesh;
  private reticleTarget = new THREE.Vector3(-10, 1.5, 2);
  private reticleVisible = false;
  private cleaveAngle = 0.45;

  // Game & camera state
  private phase: GamePhase = 'title';
  private cameraMode: CameraMode = 'god';
  private activeSpell: SpellId = 'inferno';
  private spellCooldowns: Record<SpellId, number> = {
    inferno: 0,
    frost: 0,
    meteor: 0,
    cleave: 0,
    singularity: 0,
  };

  private cameraTarget = new THREE.Vector3(-4.5, 2.8, -1.5);
  private cameraTargetGoal = new THREE.Vector3(-4.5, 2.8, -1.5);
  private cameraYaw = 0.56;
  private cameraYawGoal = 0.56;
  private cameraPitch = 0.56;
  private cameraPitchGoal = 0.56;
  private cameraDistance = 47;
  private cameraDistanceGoal = 47;
  private titleOrbitAngle = 0.58;

  // First-person wizard state & 3D staff viewmodel
  private fpState: FirstPersonState = createFirstPersonState(-4, 1.5, 16, 0.35, -0.05);
  private readonly wizardStaff: WizardStaffViewmodel;
  private isPointerLocked = false;
  private pointerLockGraceUntil = 0;
  private readonly onPointerLockChangeBound: () => void;

  private trauma = 0;
  private hitstopTimer = 0;
  private elapsed = 0;
  private lastTickTime = 0;
  private frameId = 0;
  private disposed = false;

  // Input state
  private keysHeld = new Set<string>();
  private isOrbitDragging = false;
  private isCleaveDragging = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private lastRaycastMs = 0;
  private pointerInside = false;

  // Stats tracking
  private cratersCarved = 0;
  private structuresSliced = 0;
  private spellsCast = 0;
  private lastStatsSignature = '';
  private statsThrottleTimer = 0;

  // Bound event listeners
  private readonly resizeObserver: ResizeObserver;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onBlurBound: () => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: (e: PointerEvent) => void;
  private readonly onPointerLeaveBound: () => void;
  private readonly onWheelBound: (e: WheelEvent) => void;
  private readonly onContextMenuBound: (e: MouseEvent) => void;

  constructor(container: HTMLElement, callbacks: EngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    // 1. Software-WebGL probe (exact threejs skill pattern)
    this.isSoftwareGl = (() => {
      const probeCanvas = document.createElement('canvas');
      const gl = probeCanvas.getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const width = Math.max(1, container.clientWidth || window.innerWidth);
    const height = Math.max(1, container.clientHeight || window.innerHeight);
    const pixelRatio = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.setAttribute('data-testid', 'sandbox-canvas');
    container.appendChild(this.renderer.domElement);

    // 2. Scene, Horizon Fog & Sky Atmosphere
    this.scene = new THREE.Scene();
    const fogColor = new THREE.Color(0xc2d5e6);
    this.scene.background = fogColor;
    this.scene.fog = new THREE.FogExp2(fogColor.getHex(), 0.0072);

    this.camera = new THREE.PerspectiveCamera(46, width / height, 0.15, 320);
    this.scene.add(this.camera);

    // Procedural Studio PMREM Environment Map (balanced intensity so colors stay rich)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.38;
    pmrem.dispose();

    // Procedural Daytime Alpine Sky dome
    const sky = new Sky();
    sky.scale.setScalar(260);
    const skyUniforms = sky.material.uniforms;
    skyUniforms['turbidity'].value = 5.0;
    skyUniforms['rayleigh'].value = 1.85;
    skyUniforms['mieCoefficient'].value = 0.004;
    skyUniforms['mieDirectionalG'].value = 0.82;
    const sunDir = new THREE.Vector3(0.58, 0.52, 0.44).normalize();
    skyUniforms['sunPosition'].value.copy(sunDir);
    this.scene.add(sky);

    // 3. Balanced Warm/Cool Three-Point Lighting Rig (1 shadow caster)
    const hemiLight = new THREE.HemisphereLight(0xa8cef2, 0x3b422d, 0.58);
    this.scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xffeed0, 1.85);
    sunLight.position.copy(sunDir).multiplyScalar(75);
    sunLight.castShadow = !this.isSoftwareGl;
    sunLight.shadow.mapSize.set(1024, 1024);
    sunLight.shadow.camera.near = 10;
    sunLight.shadow.camera.far = 165;
    sunLight.shadow.camera.left = -46;
    sunLight.shadow.camera.right = 46;
    sunLight.shadow.camera.top = 46;
    sunLight.shadow.camera.bottom = -46;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.025;
    this.scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight(0x7caee8, 0.45);
    rimLight.position.set(-45, 28, -50);
    this.scene.add(rimLight);

    // 4. Procedural PBR Textures & First-Person Wizard Staff Viewmodel
    this.textures = createProceduralTextures(this.renderer.capabilities.getMaxAnisotropy());
    this.wizardStaff = new WizardStaffViewmodel(this.textures.woodBump);
    this.camera.add(this.wizardStaff.group);

    // 5. Shared Debris & Projectile Materials
    this.debrisRockMat = new THREE.MeshStandardMaterial({
      color: 0x6c6e73,
      roughness: 0.88,
      metalness: 0.05,
      bumpMap: this.textures.terrainBump,
      bumpScale: 0.14,
    });
    this.debrisCharMat = new THREE.MeshStandardMaterial({
      color: 0x26201c,
      emissive: 0xd9480f,
      emissiveIntensity: 0.35,
      roughness: 0.92,
      metalness: 0.0,
      bumpMap: this.textures.woodBump,
      bumpScale: 0.12,
    });
    this.meteorMat = new THREE.MeshStandardMaterial({
      color: 0x3b1f1a,
      emissive: 0xff5412,
      emissiveIntensity: 1.65,
      roughness: 0.72,
      metalness: 0.12,
      bumpMap: this.textures.terrainBump,
      bumpScale: 0.25,
    });
    this.infernoProjMat = new THREE.MeshStandardMaterial({
      color: 0xffa033,
      emissive: 0xff5a12,
      emissiveIntensity: 2.2,
      roughness: 0.3,
    });
    this.frostProjMat = new THREE.MeshStandardMaterial({
      color: 0xc2f1ff,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.6,
      roughness: 0.18,
      metalness: 0.15,
    });

    // 6. Deformable Terrain Heightfield Mesh (with triplanar strata & magma crack shader)
    this.terrainField = createTerrainField(DEFAULT_TERRAIN_CONFIG);
    const { size, segments, stride } = this.terrainField;
    this.terrainGeometry = new THREE.PlaneGeometry(size, size, segments, segments);
    this.terrainGeometry.rotateX(-Math.PI / 2);
    const vertCount = stride * stride;
    this.terrainGeometry.setAttribute(
      'color',
      new THREE.BufferAttribute(new Float32Array(vertCount * 3), 3)
    );
    this.terrainGeometry.setAttribute(
      'aTerrainState',
      new THREE.BufferAttribute(new Float32Array(vertCount * 3), 3)
    );
    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.02,
      bumpMap: this.textures.terrainBump,
      bumpScale: 0.22,
    });
    this.terrainShaderUniforms = enhanceTerrainMaterial(terrainMat);
    this.terrainMesh = new THREE.Mesh(this.terrainGeometry, terrainMat);
    this.terrainMesh.receiveShadow = true;
    this.scene.add(this.terrainMesh);
    this.syncTerrainGeometry(null);

    // 7. Interactive River Mesh + Freeze Field DataTexture + Flooded Crater Basin Water
    this.riverGrid = createRiverFreezeGrid(24, 96, -68, 68);
    this.riverFreezeData = new Uint8Array(this.riverGrid.width * this.riverGrid.length * 4);
    this.riverFreezeTexture = new THREE.DataTexture(
      this.riverFreezeData,
      this.riverGrid.width,
      this.riverGrid.length,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.riverFreezeTexture.magFilter = THREE.LinearFilter;
    this.riverFreezeTexture.minFilter = THREE.LinearFilter;
    this.riverFreezeTexture.needsUpdate = true;

    this.riverMaterial = createRiverMaterial(this.riverFreezeTexture);
    this.riverMesh = new THREE.Mesh(this.buildRiverGeometry(), this.riverMaterial);
    this.riverMesh.renderOrder = 2;
    this.scene.add(this.riverMesh);

    this.floodWaterData = new Uint8Array(stride * stride * 4);
    this.floodWaterTexture = new THREE.DataTexture(
      this.floodWaterData,
      stride,
      stride,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.floodWaterTexture.magFilter = THREE.LinearFilter;
    this.floodWaterTexture.minFilter = THREE.LinearFilter;
    this.floodWaterTexture.flipY = false;
    this.floodWaterTexture.needsUpdate = true;

    this.floodWaterMaterial = createFloodWaterMaterial(this.floodWaterTexture);
    const floodGeo = new THREE.PlaneGeometry(size, size, 72, 72);
    floodGeo.rotateX(-Math.PI / 2);
    this.floodWaterMesh = new THREE.Mesh(floodGeo, this.floodWaterMaterial);
    this.floodWaterMesh.position.y = this.terrainField.waterLevel - 0.012;
    this.floodWaterMesh.renderOrder = 1;
    this.floodWaterMesh.visible = false;
    this.scene.add(this.floodWaterMesh);

    // 8. Instanced Alpine Pine Forest & Boulders
    this.treeGeometry = createPineTreeGeometry();
    this.debrisTreeGeo = this.treeGeometry.clone();
    this.debrisTreeGeo.translate(0, -2.2, 0);
    this.treeMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.84,
      metalness: 0.02,
    });
    this.treeInstanced = new THREE.InstancedMesh(this.treeGeometry, this.treeMaterial, 115);
    this.treeInstanced.castShadow = !this.isSoftwareGl;
    this.treeInstanced.receiveShadow = true;
    this.treeInstanced.frustumCulled = false;
    this.scene.add(this.treeInstanced);

    this.boulderGeometry = new THREE.DodecahedronGeometry(1.0, 0);
    this.boulderMaterial = new THREE.MeshStandardMaterial({
      color: 0x7c828a,
      roughness: 0.9,
      metalness: 0.04,
      bumpMap: this.textures.terrainBump,
      bumpScale: 0.18,
    });
    this.boulderInstanced = new THREE.InstancedMesh(
      this.boulderGeometry,
      this.boulderMaterial,
      56
    );
    this.boulderInstanced.castShadow = !this.isSoftwareGl;
    this.boulderInstanced.receiveShadow = true;
    this.boulderInstanced.frustumCulled = false;
    this.scene.add(this.boulderInstanced);

    // 9. Pooled Fluid Particle System
    this.particles = new ParticlePool(pixelRatio);
    this.scene.add(this.particles.points);

    // 10. Ground-Projected Targeting Rune Reticle
    this.reticleMaterial = createTargetingReticleMaterial();
    const reticleGeo = new THREE.PlaneGeometry(7.2, 7.2);
    reticleGeo.rotateX(-Math.PI / 2);
    this.reticleMesh = new THREE.Mesh(reticleGeo, this.reticleMaterial);
    this.reticleMesh.visible = false;
    this.reticleMesh.renderOrder = 5;
    this.scene.add(this.reticleMesh);

    // 11. Populate Initial Village, Forest, & Boulders, then boot Rapier 3D WASM Physics
    this.spawnVillage();
    this.populateForestAndBoulders();
    void this.initPhysics();
    this.emitStats(true);

    // Pre-warm shaders once on hardware GPUs
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // 12. Wire Input & Resize Events
    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onBlurBound = this.handleWindowBlur.bind(this);
    this.onPointerMoveBound = this.handlePointerMove.bind(this);
    this.onPointerDownBound = this.handlePointerDown.bind(this);
    this.onPointerUpBound = this.handlePointerUp.bind(this);
    this.onPointerLeaveBound = () => {
      this.pointerInside = false;
      this.reticleVisible = false;
      this.reticleMesh.visible = false;
    };
    this.onWheelBound = this.handleWheel.bind(this);
    this.onContextMenuBound = (e: MouseEvent) => e.preventDefault();
    this.onPointerLockChangeBound = () => {
      const locked = document.pointerLockElement === this.renderer.domElement;
      if (locked && !this.isPointerLocked) {
        // Ignore browser-synthesized cursor-recenter movement spikes during Pointer Lock handoff
        this.pointerLockGraceUntil = performance.now() + 80;
      }
      this.isPointerLocked = locked;
    };

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onBlurBound);
    document.addEventListener('visibilitychange', this.onBlurBound);
    document.addEventListener('pointerlockchange', this.onPointerLockChangeBound);

    const dom = this.renderer.domElement;
    dom.addEventListener('pointermove', this.onPointerMoveBound);
    dom.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('pointerup', this.onPointerUpBound);
    dom.addEventListener('pointerleave', this.onPointerLeaveBound);
    dom.addEventListener('wheel', this.onWheelBound, { passive: false });
    dom.addEventListener('contextmenu', this.onContextMenuBound);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    // Start paced render/simulation loop
    this.lastTickTime = performance.now();
    this.updateCamera(0.016);
    this.tick();
  }

  // ---------------------------------------------------------------------------
  // Public Control API
  // ---------------------------------------------------------------------------

  public setPhase(next: GamePhase): void {
    const prev = this.phase;
    this.phase = next;
    if (next !== 'playing') {
      this.keysHeld.clear();
      this.isOrbitDragging = false;
      this.isCleaveDragging = false;
      this.reticleMesh.visible = false;
      this.wizardStaff.setVisible(false);
      this.exitPointerLockIfActive();
    } else {
      if (this.cameraMode === 'first-person') {
        this.camera.fov = 66;
        this.camera.updateProjectionMatrix();
        this.wizardStaff.setVisible(true);
      } else {
        this.camera.fov = 46;
        this.camera.updateProjectionMatrix();
        this.wizardStaff.setVisible(false);
        if (prev === 'title') {
          // Settle onto a clean, iconic valley overlook framing full watchtower spire, village houses & river
          this.cameraTargetGoal.set(-4.5, 2.8, -1.5);
          this.cameraYawGoal = 0.56;
          this.cameraPitchGoal = 0.56;
          this.cameraDistanceGoal = 47;
        }
      }
    }
  }

  public setCameraMode(mode: CameraMode): void {
    if (this.cameraMode === mode) return;
    this.cameraMode = mode;
    this.isOrbitDragging = false;
    this.isCleaveDragging = false;

    if (mode === 'first-person') {
      // Spawn wizard on a clear open vantage overlooking the village plaza & Watchtower
      const prefX = Math.max(-34, Math.min(34, this.cameraTarget.x + Math.sin(this.cameraYaw) * 14));
      const prefZ = Math.max(-34, Math.min(34, this.cameraTarget.z + Math.cos(this.cameraYaw) * 14));
      const spawn = findSafeWizardSpawn(
        prefX,
        prefZ,
        this.terrainField,
        this.riverGrid,
        this.collectStructureObstacles()
      );
      // Aim directly toward the village center / Watchtower so player immediately faces the action
      const lookDx = this.cameraTarget.x - spawn.x;
      const lookDz = this.cameraTarget.z - spawn.z;
      const initYaw = Math.atan2(-lookDx, -lookDz);
      this.fpState = createFirstPersonState(spawn.x, spawn.y, spawn.z, initYaw, -0.04);

      this.camera.fov = 66;
      this.camera.updateProjectionMatrix();
      this.wizardStaff.setVisible(this.phase === 'playing');
      const def = SPELLS.find((s) => s.id === this.activeSpell);
      if (def) this.wizardStaff.setSpellColor(def.reticleHex);
    } else {
      this.exitPointerLockIfActive();
      this.wizardStaff.setVisible(false);
      this.camera.fov = 46;
      this.camera.updateProjectionMatrix();

      // Pull God Mode camera smoothly up from the wizard's current spot & facing direction
      this.cameraTargetGoal.set(
        Math.max(-38, Math.min(38, this.fpState.x)),
        Math.max(1.2, this.fpState.y + 1.5),
        Math.max(-38, Math.min(38, this.fpState.z))
      );
      this.cameraYawGoal = this.fpState.yaw;
      this.cameraPitchGoal = 0.56;
      this.cameraDistanceGoal = 44;
    }
  }

  public setActiveSpell(spell: SpellId): void {
    this.activeSpell = spell;
    const def = SPELLS.find((s) => s.id === spell);
    if (def) {
      this.reticleMaterial.uniforms.uColor.value.setHex(def.reticleHex);
      this.reticleMaterial.uniforms.uIsCleave.value = spell === 'cleave' ? 1.0 : 0.0;
      this.wizardStaff.setSpellColor(def.reticleHex);
    }
  }

  public resetWorld(): void {
    // Clear dynamic spells, debris, black holes, projectiles
    this.clearTransientEffects();

    // Restore pristine terrain heightfield & colors
    resetTerrainField(this.terrainField);
    this.syncTerrainGeometry(null);
    this.refreshFloodedCraters();

    // Thaw river completely
    resetRiverFreezeGrid(this.riverGrid);
    this.uploadRiverFreezeTexture();

    // Clear and respawn all village structures, forest, and boulders
    this.disposeStructures();
    this.spawnVillage();
    this.populateForestAndBoulders();

    // Rebuild pristine Rapier terrain heightfield collider
    this.terrainColliderDirty = false;
    this.terrainRebuildTimer = 0;
    this.physics?.rebuildTerrainHeightfield(this.terrainField, 64, this.riverGrid);

    // If in First-Person Mode, safely re-ground wizard outside respawned buildings
    if (this.cameraMode === 'first-person') {
      const safe = findSafeWizardSpawn(
        this.fpState.x,
        this.fpState.z,
        this.terrainField,
        this.riverGrid,
        this.collectStructureObstacles()
      );
      this.fpState.x = safe.x;
      this.fpState.y = safe.y;
      this.fpState.z = safe.z;
      this.fpState.vx = 0;
      this.fpState.vy = 0;
      this.fpState.vz = 0;
    }

    this.particles.clear();
    this.cratersCarved = 0;
    this.structuresSliced = 0;
    this.spellsCast = 0;
    this.trauma = 0;
    this.hitstopTimer = 0;

    this.emitStats(true);
    soundEngine.playUiSelect();
  }

  /**
   * Programmatic cast helper (also used by pointer click) for any world (x, z).
   */
  public castSpellAt(wx: number, wz: number, cleaveYawOverride?: number): void {
    const spell = this.activeSpell;
    if (this.spellCooldowns[spell] > 0) return;

    const def = SPELLS.find((s) => s.id === spell);
    if (def) {
      this.spellCooldowns[spell] = def.cooldown;
    }
    this.spellsCast++;
    soundEngine.playSpellCast(spell);
    if (this.cameraMode === 'first-person') {
      this.wizardStaff.triggerCast();
    }

    const wy = Math.max(
      this.terrainField.waterLevel,
      sampleTerrainHeight(this.terrainField, wx, wz)
    );
    const target = new THREE.Vector3(wx, wy, wz);

    if (spell === 'inferno') {
      this.launchProjectile('inferno', target);
    } else if (spell === 'frost') {
      this.launchProjectile('frost', target);
    } else if (spell === 'meteor') {
      this.summonMeteor(target);
    } else if (spell === 'cleave') {
      const defaultYaw =
        this.cameraMode === 'first-person' ? this.fpState.yaw + Math.PI * 0.5 : this.cleaveAngle;
      this.castRiftCleave(target, cleaveYawOverride ?? defaultYaw);
    } else if (spell === 'singularity') {
      this.summonSingularity(target);
    }

    this.emitStats(true);
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);

    this.resizeObserver.disconnect();
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onBlurBound);
    document.removeEventListener('visibilitychange', this.onBlurBound);
    document.removeEventListener('pointerlockchange', this.onPointerLockChangeBound);
    window.removeEventListener('pointerup', this.onPointerUpBound);
    this.exitPointerLockIfActive();

    const dom = this.renderer.domElement;
    dom.removeEventListener('pointermove', this.onPointerMoveBound);
    dom.removeEventListener('pointerdown', this.onPointerDownBound);
    dom.removeEventListener('pointerleave', this.onPointerLeaveBound);
    dom.removeEventListener('wheel', this.onWheelBound);
    dom.removeEventListener('contextmenu', this.onContextMenuBound);

    this.clearTransientEffects();
    this.disposeStructures();
    this.wizardStaff.dispose();
    this.physics?.dispose();
    this.physics = null;
    this.terrainGeometry.dispose();
    (this.terrainMesh.material as THREE.Material).dispose();
    this.riverMesh.geometry.dispose();
    this.riverMaterial.dispose();
    this.riverFreezeTexture.dispose();
    this.floodWaterMesh.geometry.dispose();
    this.floodWaterMaterial.dispose();
    this.floodWaterTexture.dispose();
    this.treeGeometry.dispose();
    this.debrisTreeGeo.dispose();
    this.treeMaterial.dispose();
    this.boulderGeometry.dispose();
    this.boulderMaterial.dispose();
    this.debrisRockGeo.dispose();
    this.debrisBeamGeo.dispose();
    this.debrisRockMat.dispose();
    this.debrisCharMat.dispose();
    this.meteorGeo.dispose();
    this.meteorMat.dispose();
    this.projectileGeo.dispose();
    this.infernoProjMat.dispose();
    this.frostProjMat.dispose();
    this.reticleMesh.geometry.dispose();
    this.reticleMaterial.dispose();
    this.particles.dispose();
    this.textures.dispose();

    this.renderer.dispose();
    if (dom.parentNode === this.container) {
      this.container.removeChild(dom);
    }
  }

  // ---------------------------------------------------------------------------
  // Rapier 3D Physics Integration Helpers
  // ---------------------------------------------------------------------------

  private async initPhysics(): Promise<void> {
    try {
      const world = await RapierPhysicsWorld.create(-19.8);
      if (this.disposed) {
        world.dispose();
        return;
      }
      this.physics = world;
      world.rebuildTerrainHeightfield(this.terrainField, 64, this.riverGrid);

      // Attach Rapier colliders to all already-spawned village structures
      for (const s of this.structures) {
        if (s.consumed || s.body) continue;
        if (s.collapsed) {
          this.attachStructureBody(s, false);
          if (s.body) {
            world.flattenBodyCollider(s.body, s.radius * 0.95, 0.5, s.radius * 0.95, 0.45);
          }
        } else {
          this.attachStructureBody(
            s,
            s.isDynamic,
            s.isDynamic ? s.vel : undefined,
            s.isDynamic ? s.angVel : undefined
          );
        }
      }

      // Attach Rapier dynamic bodies to any debris spawned before WASM finished initializing
      for (const d of this.debris) {
        if (d.body) continue;
        d.body = world.createDebrisBody({
          shape: d.shape,
          position: d.mesh.position,
          quaternion: d.mesh.quaternion,
          linvel: d.vel,
          angvel: d.angVel,
          ccd: true,
        });
      }
    } catch (err) {
      console.error('Failed to initialize Rapier 3D physics:', err);
    }
  }

  private rebuildPhysicsTerrain(wakeX?: number, wakeZ?: number, wakeRadius = 14): void {
    if (!this.physics) return;
    this.physics.rebuildTerrainHeightfield(this.terrainField, 64, this.riverGrid);
    this.terrainColliderDirty = false;
    if (wakeX !== undefined && wakeZ !== undefined) {
      this.physics.wakeBodiesInRadius(wakeX, wakeZ, wakeRadius);
    }
  }

  /**
   * Recenters a structure's BufferGeometry around its bounding-box centroid and adjusts
   * mesh.position in world space so dynamic Rapier convex-hull bodies rotate naturally
   * around their true center of mass.
   */
  private recenterStructureGeometry(s: StructurePiece): void {
    if (s.centered) return;
    const geo = s.mesh.geometry;
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    if (!bb) return;

    const center = new THREE.Vector3();
    bb.getCenter(center);
    geo.translate(-center.x, -center.y, -center.z);
    geo.computeBoundingBox();
    geo.computeBoundingSphere();

    center.multiply(s.mesh.scale).applyQuaternion(s.mesh.quaternion);
    s.mesh.position.add(center);
    s.centered = true;
  }

  private attachStructureBody(
    s: StructurePiece,
    dynamic: boolean,
    linvel?: THREE.Vector3,
    angvel?: THREE.Vector3
  ): void {
    if (!this.physics) return;
    if (s.body) {
      this.physics.removeBody(s.body);
      s.body = null;
    }
    if (dynamic) {
      this.recenterStructureGeometry(s);
    }
    const posAttr = s.mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!posAttr || posAttr.count < 3) return;

    s.body = this.physics.createConvexOrBoxBody(posAttr.array, {
      position: s.mesh.position,
      quaternion: s.mesh.quaternion,
      scale: s.mesh.scale,
      dynamic,
      density: s.isPrimary ? 2.6 : 2.0,
      friction: 0.72,
      restitution: 0.14,
      linearDamping: 0.2,
      angularDamping: 0.34,
      ccd: dynamic,
      linvel,
      angvel,
    });
  }

  private makeStructureDynamic(
    s: StructurePiece,
    linvel: THREE.Vector3,
    angvel: THREE.Vector3
  ): void {
    s.isDynamic = true;
    s.intact = false;
    s.vel.copy(linvel);
    s.angVel.copy(angvel);
    if (this.physics) {
      this.attachStructureBody(s, true, linvel, angvel);
    }
  }

  /**
   * Keeps total live structure/rubble meshes bounded for smooth Rapier & WebGL frame pacing
   * by cleanly evicting the oldest non-primary rubble chunks when above `maxPieces`.
   */
  private enforceStructurePieceCap(maxPieces = 62): void {
    while (this.structures.length > maxPieces) {
      const evictIdx = this.structures.findIndex((p) => !p.isPrimary);
      if (evictIdx < 0) break;
      const old = this.structures.splice(evictIdx, 1)[0];
      if (old.body) {
        this.physics?.removeBody(old.body);
        old.body = null;
      }
      this.scene.remove(old.mesh);
      old.mesh.geometry.dispose();
      old.material.dispose();
    }
  }

  /**
   * Fractures an architectural structure into `targetChunks` solid, ear-clip-capped 3D masonry
   * fragments with independent Rapier convex-hull rigid bodies.
   */
  private shatterStructure(
    s: StructurePiece,
    impactPos: THREE.Vector3,
    targetChunks: number,
    capColor: [number, number, number],
    radialSpeed: number,
    upwardSpeed: number,
    opts: {
      burning?: boolean;
      collapsed?: boolean;
      charAmount?: number;
      tiltBiasX?: number;
      tiltBiasZ?: number;
    } = {}
  ): StructurePiece[] {
    if (s.consumed) return [];
    const chunks = fractureBufferGeometry(
      s.mesh.geometry,
      targetChunks,
      capColor,
      Math.floor(this.elapsed * 1000) + s.id.length * 41
    );
    if (chunks.length < 2) {
      for (const g of chunks) g.dispose();
      return [];
    }

    // Remove parent rigid body & mesh before spawning fractured child hulls
    if (s.body) {
      this.physics?.removeBody(s.body);
      s.body = null;
    }
    this.scene.remove(s.mesh);
    s.consumed = true;
    s.intact = false;

    const created: StructurePiece[] = [];
    for (let idx = 0; idx < chunks.length; idx++) {
      const geo = chunks[idx];
      geo.computeBoundingBox();
      const centroid = new THREE.Vector3();
      if (geo.boundingBox) {
        geo.boundingBox.getCenter(centroid);
        geo.translate(-centroid.x, -centroid.y, -centroid.z);
        geo.computeBoundingBox();
        geo.computeBoundingSphere();
      }

      const worldOffset = centroid
        .clone()
        .multiply(s.mesh.scale)
        .applyQuaternion(s.mesh.quaternion);
      const worldPos = s.mesh.position.clone().add(worldOffset);

      // Compute outward radial blast velocity from impact point (or structure center)
      let dirX = worldPos.x - impactPos.x;
      let dirZ = worldPos.z - impactPos.z;
      const horizLen = Math.sqrt(dirX * dirX + dirZ * dirZ);
      if (horizLen > 0.15) {
        dirX /= horizLen;
        dirZ /= horizLen;
      } else {
        const a = (idx / chunks.length) * Math.PI * 2 + Math.random() * 0.5;
        dirX = Math.cos(a);
        dirZ = Math.sin(a);
      }
      if (opts.tiltBiasX !== undefined && opts.tiltBiasZ !== undefined) {
        dirX = dirX * 0.45 + opts.tiltBiasX * 0.95;
        dirZ = dirZ * 0.45 + opts.tiltBiasZ * 0.95;
      }

      const spd = radialSpeed * (0.65 + Math.random() * 0.65);
      const linvel = new THREE.Vector3(
        dirX * spd,
        upwardSpeed * (0.55 + Math.random() * 0.7),
        dirZ * spd
      );
      const angvel = new THREE.Vector3(
        (Math.random() - 0.5) * 4.2,
        (Math.random() - 0.5) * 3.4,
        (Math.random() - 0.5) * 4.2
      );

      const mat = s.material.clone();
      const chunkMesh = new THREE.Mesh(geo, mat);
      chunkMesh.position.copy(worldPos);
      chunkMesh.quaternion.copy(s.mesh.quaternion);
      chunkMesh.scale.copy(s.mesh.scale);
      chunkMesh.castShadow = !this.isSoftwareGl;
      chunkMesh.receiveShadow = true;
      this.scene.add(chunkMesh);

      const bb = geo.boundingBox!;
      const cSizeX = (bb.max.x - bb.min.x) * s.mesh.scale.x;
      const cSizeY = (bb.max.y - bb.min.y) * s.mesh.scale.y;
      const cSizeZ = (bb.max.z - bb.min.z) * s.mesh.scale.z;

      const piece: StructurePiece = {
        id: `${s.id}-chunk-${idx}-${Date.now()}`,
        mesh: chunkMesh,
        material: mat,
        baseColor: s.baseColor.clone(),
        isPrimary: false,
        intact: false,
        burning: opts.burning ?? s.burning,
        burnProgress: opts.collapsed ? 1 : s.burnProgress,
        charAmount: opts.charAmount ?? s.charAmount,
        frostAmount: s.frostAmount,
        collapsed: opts.collapsed ?? false,
        slicedCount: Math.max(2, s.slicedCount + 1),
        isDynamic: true,
        centered: true,
        body: null,
        vel: linvel,
        angVel: angvel,
        radius: Math.max(0.45, Math.max(cSizeX, cSizeZ) * 0.48),
        height: Math.max(0.45, cSizeY),
        baseY: s.baseY,
        isBridge: s.isBridge,
        fireEmitTimer: 0,
        consumed: false,
      };
      this.attachStructureBody(piece, true, linvel, angvel);
      created.push(piece);
    }

    s.mesh.geometry.dispose();
    s.material.dispose();

    const idxInList = this.structures.indexOf(s);
    if (idxInList >= 0) {
      this.structures.splice(idxInList, 1);
    }
    this.structures.push(...created);
    this.enforceStructurePieceCap(62);
    return created;
  }

  /**
   * Checks every grounded building's foundation against the live deformed terrain heightfield.
   * Buildings whose ground was carved away by a Meteor crater or Black Hole sinkhole either
   * tip and slide dynamically into the crater or fracture apart if catastrophically undercut.
   */
  private checkUnderminedStructures(): void {
    const snapshot = [...this.structures];
    let anyCollapsed = false;

    for (const s of snapshot) {
      if (s.consumed || s.isDynamic || s.collapsed || s.isBridge) continue;
      const sup = computeFoundationSupport(
        this.terrainField,
        s.mesh.position.x,
        s.mesh.position.z,
        s.radius,
        s.baseY
      );

      if (sup.supportRatio < 0.34 && s.slicedCount < 2) {
        const chunks = this.shatterStructure(
          s,
          s.mesh.position,
          4,
          [0.44, 0.40, 0.36],
          2.6,
          2.2,
          {
            burning: s.burning,
            collapsed: false,
            tiltBiasX: sup.tiltDirX,
            tiltBiasZ: sup.tiltDirZ,
          }
        );
        if (chunks.length > 0) {
          anyCollapsed = true;
          this.particles.burst(
            'dust',
            s.mesh.position.x,
            s.mesh.position.y + 1.5,
            s.mesh.position.z,
            24,
            7.5,
            2.6,
            1.6,
            0.4
          );
        }
      } else if (sup.supportRatio < 0.64) {
        const nudge = new THREE.Vector3(sup.tiltDirX * 2.8, 0.75, sup.tiltDirZ * 2.8);
        // Torque perpendicular to tilt direction so the building tips smoothly into the crater
        const tiltTorque = new THREE.Vector3(-sup.tiltDirZ * 1.45, 0, sup.tiltDirX * 1.45);
        this.makeStructureDynamic(s, nudge, tiltTorque);
        anyCollapsed = true;
      }
    }

    if (anyCollapsed) {
      soundEngine.playStructureCollapse();
      this.emitStats(true);
    }
  }

  // ---------------------------------------------------------------------------
  // Terrain & River Geometry Builders
  // ---------------------------------------------------------------------------

  private buildRiverGeometry(): THREE.BufferGeometry {
    const wSegs = this.riverGrid.width - 1;
    const lSegs = this.riverGrid.length - 1;
    const zMin = this.riverGrid.zMin;
    const zSpan = this.riverGrid.zMax - zMin;

    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let iz = 0; iz <= lSegs; iz++) {
      const v = iz / lSegs;
      const z = zMin + v * zSpan;
      const cx = riverCenterX(z);
      const hw = riverHalfWidth(z) * 1.18;

      for (let ix = 0; ix <= wSegs; ix++) {
        const u = ix / wSegs;
        const x = cx + (u * 2 - 1) * hw;
        positions.push(x, this.terrainField.waterLevel, z);
        normals.push(0, 1, 0);
        uvs.push(u, v);
      }
    }

    const rowStride = wSegs + 1;
    for (let iz = 0; iz < lSegs; iz++) {
      for (let ix = 0; ix < wSegs; ix++) {
        const a = iz * rowStride + ix;
        const b = a + 1;
        const c = a + rowStride;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    return geo;
  }

  private uploadRiverFreezeTexture(): void {
    const cells = this.riverGrid.cells;
    const data = this.riverFreezeData;
    for (let i = 0; i < cells.length; i++) {
      const v = Math.round(Math.max(0, Math.min(1, cells[i])) * 255);
      const i4 = i * 4;
      data[i4] = v;
      data[i4 + 1] = v;
      data[i4 + 2] = v;
      data[i4 + 3] = 255;
    }
    this.riverFreezeTexture.needsUpdate = true;
  }

  /**
   * Recomputes BFS river-connected crater flooding and uploads the flood/freeze/depth
   * DataTexture to the flooded-crater water sheet.
   */
  private refreshFloodedCraters(): void {
    recomputeWaterFloodMask(this.terrainField);
    const f = this.terrainField;
    const data = this.floodWaterData;
    const half = f.size * 0.5;
    const step = f.size / f.segments;
    let anyFloodedOutsideRiver = false;

    for (let iz = 0; iz <= f.segments; iz++) {
      const wz = -half + iz * step;
      const rCx = riverCenterX(wz);
      const rHalf = riverHalfWidth(wz);
      const texRow = f.segments - iz;

      for (let ix = 0; ix <= f.segments; ix++) {
        const idx = iz * f.stride + ix;
        const i4 = (texRow * f.stride + ix) * 4;

        if (f.waterFloodMask[idx] === 1) {
          const wx = -half + ix * step;
          const distToRiver = Math.abs(wx - rCx);
          // Feather seamlessly out from river margin so main river channel never double-blends
          if (distToRiver > rHalf * 0.72) {
            const blend = Math.max(0, Math.min(1, (distToRiver - rHalf * 0.72) / (rHalf * 0.24)));
            const depth = Math.max(0, Math.min(1, (f.waterLevel - f.heights[idx]) / 1.75));
            const freeze = Math.max(0, Math.min(1, f.frost[idx]));
            data[i4] = Math.round(blend * 255);
            data[i4 + 1] = Math.round(freeze * 255);
            data[i4 + 2] = Math.round(depth * 255);
            data[i4 + 3] = 255;
            if (distToRiver > rHalf * 1.12) {
              anyFloodedOutsideRiver = true;
            }
            continue;
          }
        }
        data[i4] = 0;
        data[i4 + 1] = 0;
        data[i4 + 2] = 0;
        data[i4 + 3] = 0;
      }
    }

    this.hasFloodedCraters = anyFloodedOutsideRiver;
    this.floodWaterMesh.visible = anyFloodedOutsideRiver;
    this.floodWaterTexture.needsUpdate = true;
  }

  /**
   * Synchronizes the terrain heightfield, scorch, lava glow, and frost buffers onto
   * the Three.js PlaneGeometry vertex attributes and recomputes lighting normals.
   */
  private syncTerrainGeometry(bounds: DirtyBounds | null): void {
    const f = this.terrainField;
    const posAttr = this.terrainGeometry.getAttribute('position') as THREE.BufferAttribute;
    const colAttr = this.terrainGeometry.getAttribute('color') as THREE.BufferAttribute;
    const stateAttr = this.terrainGeometry.getAttribute('aTerrainState') as THREE.BufferAttribute;

    const minIz = bounds ? bounds.minIz : 0;
    const maxIz = bounds ? bounds.maxIz : f.segments;
    const minIx = bounds ? bounds.minIx : 0;
    const maxIx = bounds ? bounds.maxIx : f.segments;

    for (let iz = minIz; iz <= maxIz; iz++) {
      for (let ix = minIx; ix <= maxIx; ix++) {
        const idx = iz * f.stride + ix;
        const h = f.heights[idx];
        posAttr.setY(idx, h);

        // Estimate slope from neighbors for alpine cliff granite coloration
        const hL = f.heights[iz * f.stride + Math.max(0, ix - 1)];
        const hR = f.heights[iz * f.stride + Math.min(f.segments, ix + 1)];
        const hD = f.heights[Math.max(0, iz - 1) * f.stride + ix];
        const hU = f.heights[Math.min(f.segments, iz + 1) * f.stride + ix];
        const slope = Math.sqrt((hR - hL) * (hR - hL) + (hU - hD) * (hU - hD));

        // Base biome color in linear RGB space: riverbed pebble -> rich alpine meadow -> granite cliffs -> snow peaks
        let r = 0.085;
        let g = 0.21;
        let b = 0.055;

        if (h < f.waterLevel + 0.42) {
          // Warm wet pebble & sand riverbank
          const bankT = Math.max(0, Math.min(1, (h - (f.waterLevel - 0.8)) / 1.22));
          r = 0.14 * (1 - bankT) + 0.22 * bankT;
          g = 0.12 * (1 - bankT) + 0.19 * bankT;
          b = 0.085 * (1 - bankT) + 0.12 * bankT;
        } else {
          // Lush alpine meadow variation
          const meadowVar = 0.86 + 0.24 * Math.sin(ix * 0.21 + iz * 0.17);
          r = 0.082 * meadowVar;
          g = 0.205 * meadowVar;
          b = 0.054 * meadowVar;

          // Subtle worn dirt footpaths near village center (-15, 2)
          const pathDx = (ix - f.segments * 0.39) * 0.08;
          const pathDz = (iz - f.segments * 0.52) * 0.08;
          const pathD = Math.sqrt(pathDx * pathDx + pathDz * pathDz);
          if (pathD < 1.1) {
            const pT = Math.max(0, 1 - pathD / 1.1) * 0.55;
            r = r * (1 - pT) + 0.22 * pT;
            g = g * (1 - pT) + 0.18 * pT;
            b = b * (1 - pT) + 0.12 * pT;
          }

          // Rocky steep slopes & elevated alpine cliffs
          const rockMix = Math.max(
            0,
            Math.min(1, (slope - 0.45) * 0.95 + Math.max(0, (h - 4.8) * 0.09))
          );
          r = r * (1 - rockMix) + 0.18 * rockMix;
          g = g * (1 - rockMix) + 0.19 * rockMix;
          b = b * (1 - rockMix) + 0.21 * rockMix;

          // High mountain snow caps on distant alpine rim
          if (h > 11.2) {
            const snowT = Math.min(1, (h - 11.2) / 5.2);
            r = r * (1 - snowT) + 0.72 * snowT;
            g = g * (1 - snowT) + 0.78 * snowT;
            b = b * (1 - snowT) + 0.86 * snowT;
          }
        }

        // Layer 1: Persistent scorch (deep charred obsidian earth)
        const sc = f.scorch[idx];
        if (sc > 0.01) {
          const sAmt = Math.min(1, sc * 0.94);
          r = r * (1 - sAmt) + 0.018 * sAmt;
          g = g * (1 - sAmt) + 0.014 * sAmt;
          b = b * (1 - sAmt) + 0.014 * sAmt;
        }

        // Layer 2: Hot incandescent lava/ember heat inside fresh craters
        const ht = f.heat[idx];
        if (ht > 0.01) {
          r = Math.min(1.6, r + ht * 1.45);
          g = Math.min(0.85, g + ht * 0.34);
          b = Math.min(0.25, b + ht * 0.03);
        }

        // Layer 3: Crystalline Glacier frost rime
        const fr = f.frost[idx];
        if (fr > 0.01) {
          const fAmt = Math.min(1, fr * 0.88);
          r = r * (1 - fAmt) + 0.56 * fAmt;
          g = g * (1 - fAmt) + 0.78 * fAmt;
          b = b * (1 - fAmt) + 0.96 * fAmt;
        }

        colAttr.setXYZ(idx, r, g, b);
        stateAttr.setXYZ(idx, sc, ht, fr);
      }
    }

    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    stateAttr.needsUpdate = true;
    this.terrainGeometry.computeVertexNormals();
  }

  // ---------------------------------------------------------------------------
  // Village, Forest, & Boulders Spawning
  // ---------------------------------------------------------------------------

  private spawnVillage(): void {
    let cottageIdx = 0;
    for (const bp of VILLAGE_BLUEPRINTS) {
      const geo = createStructureGeometry(bp.kind, bp.kind === 'cottage' ? cottageIdx++ : 0);
      geo.computeBoundingBox();
      geo.computeBoundingSphere();

      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: bp.kind === 'obelisk' ? 0.55 : 0.78,
        metalness: bp.kind === 'watchtower' ? 0.14 : 0.05,
        bumpMap: this.textures.masonryBump,
        bumpScale: 0.16,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = !this.isSoftwareGl;
      mesh.receiveShadow = true;

      // Ground flush on terrain (bridge seats onto bank level above river water)
      const groundY =
        bp.kind === 'bridge'
          ? this.terrainField.waterLevel - 1.65
          : sampleTerrainHeight(this.terrainField, bp.x, bp.z) - 0.12;

      mesh.position.set(bp.x, groundY, bp.z);
      mesh.rotation.y = bp.rotationY;
      this.scene.add(mesh);

      const bb = geo.boundingBox!;
      const sizeX = bb.max.x - bb.min.x;
      const sizeY = bb.max.y - bb.min.y;
      const sizeZ = bb.max.z - bb.min.z;

      const piece: StructurePiece = {
        id: bp.id,
        mesh,
        material: mat,
        baseColor: new THREE.Color(0xffffff),
        isPrimary: true,
        intact: true,
        burning: false,
        burnProgress: 0,
        charAmount: 0,
        frostAmount: 0,
        collapsed: false,
        slicedCount: 0,
        isDynamic: false,
        centered: false,
        body: null,
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        radius: Math.max(sizeX, sizeZ) * 0.48,
        height: sizeY,
        baseY: sampleTerrainHeight(this.terrainField, bp.x, bp.z),
        isBridge: bp.kind === 'bridge',
        fireEmitTimer: 0,
        consumed: false,
      };
      this.attachStructureBody(piece, false);
      this.structures.push(piece);
    }
  }

  private populateForestAndBoulders(): void {
    const rand = seededRandom(2026);
    this.forestInstances = [];
    this.boulderInstances = [];

    // 115 pine trees nestled around the village perimeter, east meadows, and foothills
    let placed = 0;
    let attempts = 0;
    while (placed < 115 && attempts < 1400) {
      attempts++;
      const angle = rand() * Math.PI * 2;
      const dist = 12 + rand() * 38;
      const x = Math.cos(angle) * dist;
      const z = Math.sin(angle) * dist;

      // Keep river channel & bridge clear
      if (isPointInRiver(x, z, 2.8)) continue;
      // Keep buildings clear
      let tooClose = false;
      for (const s of VILLAGE_BLUEPRINTS) {
        const dx = x - s.x;
        const dz = z - s.z;
        const minD = s.kind === 'bridge' ? 9.0 : 7.0;
        if (dx * dx + dz * dz < minD * minD) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      const y = sampleTerrainHeight(this.terrainField, x, z) - 0.1;
      if (y < this.terrainField.waterLevel + 0.5 || y > 11.5) continue;

      const scale = 0.78 + rand() * 0.52;
      const rotY = rand() * Math.PI * 2;
      this.forestInstances.push({
        x,
        y,
        z,
        scale,
        rotY,
        alive: true,
        burning: false,
        burnTimer: 0,
      });

      _euler.set(0, rotY, 0);
      _quat.setFromEuler(_euler);
      _scaleVec.setScalar(scale);
      _vecA.set(x, y, z);
      _mat4.compose(_vecA, _quat, _scaleVec);
      this.treeInstanced.setMatrixAt(placed, _mat4);
      // Subtle foliage tint variation per instance
      _colorA.setRGB(0.88 + rand() * 0.22, 0.9 + rand() * 0.18, 0.88 + rand() * 0.18);
      this.treeInstanced.setColorAt(placed, _colorA);
      placed++;
    }
    this.treeInstanced.count = placed;
    this.treeInstanced.instanceMatrix.needsUpdate = true;
    if (this.treeInstanced.instanceColor) this.treeInstanced.instanceColor.needsUpdate = true;

    // 56 alpine boulders along riverbanks and meadow clusters
    let bPlaced = 0;
    attempts = 0;
    while (bPlaced < 56 && attempts < 900) {
      attempts++;
      const angle = rand() * Math.PI * 2;
      const dist = 7 + rand() * 38;
      const x = Math.cos(angle) * dist;
      const z = Math.sin(angle) * dist;

      if (isPointInRiver(x, z, 0.3)) continue;
      let clear = true;
      for (const s of VILLAGE_BLUEPRINTS) {
        const dx = x - s.x;
        const dz = z - s.z;
        if (dx * dx + dz * dz < 5.8 * 5.8) {
          clear = false;
          break;
        }
      }
      if (!clear) continue;

      const y = sampleTerrainHeight(this.terrainField, x, z) + 0.18;
      const scale = 0.55 + rand() * 0.85;
      const rotX = rand() * Math.PI;
      const rotY = rand() * Math.PI;
      this.boulderInstances.push({ x, y, z, scale, rotX, rotY, alive: true });

      _euler.set(rotX, rotY, 0);
      _quat.setFromEuler(_euler);
      _scaleVec.set(scale * 1.15, scale * 0.82, scale);
      _vecA.set(x, y, z);
      _mat4.compose(_vecA, _quat, _scaleVec);
      this.boulderInstanced.setMatrixAt(bPlaced, _mat4);
      const tint = 0.82 + rand() * 0.28;
      _colorA.setRGB(tint, tint * 0.99, tint * 0.97);
      this.boulderInstanced.setColorAt(bPlaced, _colorA);
      bPlaced++;
    }
    this.boulderInstanced.count = bPlaced;
    this.boulderInstanced.instanceMatrix.needsUpdate = true;
    if (this.boulderInstanced.instanceColor) {
      this.boulderInstanced.instanceColor.needsUpdate = true;
    }
  }

  private hideForestInstance(index: number): void {
    const inst = this.forestInstances[index];
    if (!inst || !inst.alive) return;
    inst.alive = false;
    _mat4.makeScale(0, 0, 0);
    this.treeInstanced.setMatrixAt(index, _mat4);
    this.treeInstanced.instanceMatrix.needsUpdate = true;
  }

  private hideBoulderInstance(index: number): void {
    const inst = this.boulderInstances[index];
    if (!inst || !inst.alive) return;
    inst.alive = false;
    _mat4.makeScale(0, 0, 0);
    this.boulderInstanced.setMatrixAt(index, _mat4);
    this.boulderInstanced.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------
  // Spell Casting Implementations
  // ---------------------------------------------------------------------------

  private launchProjectile(kind: 'inferno' | 'frost', target: THREE.Vector3): void {
    // Launch straight from the wizard's glowing staff crystal in First-Person Mode,
    // or from an elevated tactical shoulder arc in God Mode.
    const start =
      this.cameraMode === 'first-person'
        ? this.wizardStaff.getTipWorldPosition(new THREE.Vector3())
        : this.camera.position
            .clone()
            .add(new THREE.Vector3(0, -1.8, 0))
            .lerp(target, 0.16);

    const mesh = new THREE.Mesh(
      this.projectileGeo,
      kind === 'inferno' ? this.infernoProjMat : this.frostProjMat
    );
    mesh.position.copy(start);
    this.scene.add(mesh);

    this.projectiles.push({
      kind,
      mesh,
      startPos: start,
      targetPos: target.clone(),
      progress: 0,
      duration: 0.28,
    });
  }

  private detonateInferno(pos: THREE.Vector3): void {
    const radius = 8.5;
    const bounds = applyTerrainFire(this.terrainField, pos.x, pos.z, radius, 1.0);
    this.syncTerrainGeometry(bounds);

    // Melt any frozen river or flooded-crater ice into rising steam clouds and update collision surface
    const riverMelted = modifyRiverFreeze(this.riverGrid, pos.x, pos.z, radius + 3.5, -1.7);
    if (riverMelted) {
      this.uploadRiverFreezeTexture();
    }
    if (this.hasFloodedCraters) {
      this.refreshFloodedCraters();
    }
    if (riverMelted || this.hasFloodedCraters) {
      this.rebuildPhysicsTerrain(pos.x, pos.z, radius + 5.5);
      if (riverMelted) {
        this.particles.burst('steam', pos.x, this.terrainField.waterLevel + 0.6, pos.z, 26, 5.2, 2.8, 1.8, 0.9);
      }
    }

    // Ignite any nearby buildings!
    for (const s of this.structures) {
      if (s.consumed || s.collapsed) continue;
      const dx = s.mesh.position.x - pos.x;
      const dz = s.mesh.position.z - pos.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist <= radius + s.radius) {
        s.burning = true;
        s.frostAmount = Math.max(0, s.frostAmount - 0.8);
      }
    }

    // Ignite nearby pine trees
    for (let i = 0; i < this.forestInstances.length; i++) {
      const t = this.forestInstances[i];
      if (!t.alive) continue;
      const dx = t.x - pos.x;
      const dz = t.z - pos.z;
      if (dx * dx + dz * dz <= (radius + 1.5) * (radius + 1.5)) {
        t.burning = true;
      }
    }

    this.particles.burst('fire', pos.x, pos.y + 0.9, pos.z, 38, 7.5, 2.2, 1.15, 0.85);
    this.particles.burst('ember', pos.x, pos.y + 0.8, pos.z, 28, 12.5, 0.95, 1.4, 1.0);
    this.particles.burst('smoke', pos.x, pos.y + 1.6, pos.z, 18, 4.2, 3.2, 2.2, 0.9);
    this.spawnShockwave(pos.x, pos.y + 0.25, pos.z, 0xff6b24, 9.5, 0.45);
    this.addTrauma(0.28);
  }

  private detonateFrost(pos: THREE.Vector3): void {
    const radius = 10.5;
    const bounds = applyTerrainFrost(this.terrainField, pos.x, pos.z, radius, 1.0);
    this.syncTerrainGeometry(bounds);

    // Freeze river surface & any flooded craters solid (shader ice + solid Rapier heightfield)!
    const riverFroze = modifyRiverFreeze(this.riverGrid, pos.x, pos.z, radius + 4.5, 1.65);
    if (riverFroze) {
      this.uploadRiverFreezeTexture();
    }
    if (this.hasFloodedCraters) {
      this.refreshFloodedCraters();
    }
    if (riverFroze || this.hasFloodedCraters) {
      this.rebuildPhysicsTerrain(pos.x, pos.z, radius + 6.0);
    }

    // Chill buildings & extinguish fires into steam clouds
    for (const s of this.structures) {
      if (s.consumed) continue;
      const dx = s.mesh.position.x - pos.x;
      const dz = s.mesh.position.z - pos.z;
      if (Math.sqrt(dx * dx + dz * dz) <= radius + s.radius) {
        if (s.burning) {
          s.burning = false;
          this.particles.burst(
            'steam',
            s.mesh.position.x,
            s.mesh.position.y + s.height * 0.5,
            s.mesh.position.z,
            22,
            4.5,
            2.6,
            1.7,
            0.9
          );
        }
        s.frostAmount = Math.min(1, s.frostAmount + 0.85);
      }
    }

    // Extinguish burning trees
    for (const t of this.forestInstances) {
      if (!t.alive || !t.burning) continue;
      const dx = t.x - pos.x;
      const dz = t.z - pos.z;
      if (dx * dx + dz * dz <= radius * radius) {
        t.burning = false;
      }
    }

    this.particles.burst('frost', pos.x, pos.y + 1.1, pos.z, 54, 8.8, 1.65, 1.5, 0.45);
    this.spawnShockwave(pos.x, pos.y + 0.25, pos.z, 0x72e0ff, 12.0, 0.55);
    this.addTrauma(0.18);
  }

  private summonMeteor(target: THREE.Vector3): void {
    const startPos = new THREE.Vector3(
      target.x - 18 + (Math.random() - 0.5) * 6,
      target.y + 42,
      target.z - 14 + (Math.random() - 0.5) * 6
    );
    const mesh = new THREE.Mesh(this.meteorGeo, this.meteorMat);
    mesh.position.copy(startPos);
    mesh.castShadow = !this.isSoftwareGl;
    this.scene.add(mesh);

    // Glowing impact warning telegraph ring on ground
    const ringGeo = new THREE.RingGeometry(5.2, 6.4, 36);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xff451a,
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const telegraphRing = new THREE.Mesh(ringGeo, ringMat);
    telegraphRing.position.set(target.x, target.y + 0.22, target.z);
    this.scene.add(telegraphRing);

    this.meteors.push({
      mesh,
      telegraphRing,
      startPos,
      targetPos: target.clone(),
      progress: 0,
      duration: 0.68,
    });
  }

  private detonateMeteor(pos: THREE.Vector3): void {
    const craterRadius = 7.8;
    const craterDepth = 4.3;
    const bounds = carveCrater(this.terrainField, pos.x, pos.z, craterRadius, craterDepth);
    this.syncTerrainGeometry(bounds);
    this.refreshFloodedCraters();
    this.cratersCarved++;

    // Melt any river ice within blast radius
    if (modifyRiverFreeze(this.riverGrid, pos.x, pos.z, craterRadius + 5, -2.0)) {
      this.uploadRiverFreezeTexture();
      this.particles.burst('steam', pos.x, this.terrainField.waterLevel + 1, pos.z, 24, 7, 3.0, 1.9, 1.0);
    }

    // Rebuild live Rapier heightfield collider immediately so rubble & building halves roll into the crater!
    this.rebuildPhysicsTerrain(pos.x, pos.z, craterRadius + 12);

    // Blast rocks, uproot nearby trees, and launch fiery debris flying outward with real Rapier bodies!
    for (let i = 0; i < 20; i++) {
      const ang = (i / 20) * Math.PI * 2 + Math.random() * 0.3;
      const spd = 10 + Math.random() * 14;
      const scale = 0.75 + Math.random() * 0.8;
      this.spawnDebris(
        this.debrisRockGeo,
        i % 3 === 0 ? this.debrisCharMat : this.debrisRockMat,
        pos.x + Math.cos(ang) * 1.6,
        pos.y + 1.2,
        pos.z + Math.sin(ang) * 1.6,
        Math.cos(ang) * spd,
        11 + Math.random() * 11,
        Math.sin(ang) * spd,
        scale,
        i % 2 === 0,
        { kind: 'ball', radius: 0.52 * scale }
      );
    }

    // Uproot pine trees in blast radius and hurl them as cylindrical Rapier rigid-body trunks
    for (let i = 0; i < this.forestInstances.length; i++) {
      const t = this.forestInstances[i];
      if (!t.alive) continue;
      const dx = t.x - pos.x;
      const dz = t.z - pos.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d < craterRadius + 4.5) {
        this.hideForestInstance(i);
        const inv = 1 / (d || 1);
        this.spawnDebris(
          this.debrisTreeGeo,
          this.treeMaterial,
          t.x,
          t.y + 2.2 * t.scale,
          t.z,
          dx * inv * 14,
          10 + Math.random() * 7,
          dz * inv * 14,
          t.scale,
          true,
          { kind: 'cylinder', halfHeight: 1.85 * t.scale, radius: 0.52 * t.scale }
        );
      }
    }

    // Launch nearby instanced boulders outward as solid colliding spheres
    for (let i = 0; i < this.boulderInstances.length; i++) {
      const b = this.boulderInstances[i];
      if (!b.alive) continue;
      const dx = b.x - pos.x;
      const dz = b.z - pos.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d < craterRadius + 6.0) {
        this.hideBoulderInstance(i);
        const inv = 1 / (d || 1);
        this.spawnDebris(
          this.boulderGeometry,
          this.boulderMaterial,
          b.x,
          b.y + 0.6,
          b.z,
          dx * inv * 16,
          9 + Math.random() * 8,
          dz * inv * 16,
          b.scale,
          false,
          { kind: 'ball', radius: 0.88 * b.scale }
        );
      }
    }

    // Shatter buildings in direct blast radius into colliding 3D masonry chunks, ignite outer structures
    const structureSnapshot = [...this.structures];
    for (const s of structureSnapshot) {
      if (s.consumed) continue;
      const dx = s.mesh.position.x - pos.x;
      const dz = s.mesh.position.z - pos.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d < craterRadius + s.radius * 0.72 && s.slicedCount < 2 && !s.collapsed) {
        const chunks = this.shatterStructure(
          s,
          pos,
          5,
          [0.52, 0.36, 0.24],
          10.8,
          8.8,
          { burning: true, charAmount: Math.min(1, s.charAmount + 0.55) }
        );
        if (chunks.length > 0) {
          this.particles.burst(
            'dust',
            s.mesh.position.x,
            s.mesh.position.y + 1.8,
            s.mesh.position.z,
            26,
            10.5,
            2.6,
            1.6,
            0.4
          );
          continue;
        }
      }
      if (d < craterRadius + s.radius + 3.4) {
        s.burning = true;
        s.burnProgress = Math.min(1, s.burnProgress + 0.42);
        s.charAmount = Math.min(1, s.charAmount + 0.48);
      }
    }

    // Destabilize any nearby buildings whose foundations were undercut by the new crater!
    this.checkUnderminedStructures();

    // Blast all existing dynamic Rapier bodies (sliced halves, shattered chunks, boulders, rubble) outward!
    this.physics?.applyRadialExplosion(
      pos.x,
      pos.y + 0.5,
      pos.z,
      craterRadius + 13.0,
      13.5,
      9.2
    );

    this.particles.burst('fire', pos.x, pos.y + 1.0, pos.z, 64, 15, 2.9, 1.35, 0.9);
    this.particles.burst('ember', pos.x, pos.y + 1.2, pos.z, 52, 20, 1.2, 1.9, 1.0);
    this.particles.burst('dust', pos.x, pos.y + 0.6, pos.z, 44, 14, 3.0, 1.8, 0.7);
    this.particles.burst('smoke', pos.x, pos.y + 2.0, pos.z, 26, 6.5, 4.2, 2.7, 0.9);
    this.spawnShockwave(pos.x, pos.y + 0.4, pos.z, 0xff5a1f, 18.0, 0.62);

    // Visceral impact hitstop + heavy camera trauma
    this.hitstopTimer = 0.055;
    this.addTrauma(0.78);
    soundEngine.playMeteorImpact();
    this.emitStats(true);
  }

  /**
   * Rift Cleave: Sweeps a luminous dimensional blade and literally slices any intersected
   * building into TWO capped 3D rigid-body halves using sliceBufferGeometryByPlane!
   */
  private castRiftCleave(target: THREE.Vector3, slashYaw: number): void {
    // Cutting plane passes nearly vertically (with crisp 4.5-deg heroic tilt) through target along slashYaw
    const cutDir = new THREE.Vector3(Math.cos(slashYaw), 0, Math.sin(slashYaw)).normalize();
    const worldPlaneNormal = new THREE.Vector3(-cutDir.z, 0.08, cutDir.x).normalize();

    // Visual crescent blade sweeping through the world
    const bladeGeo = new THREE.PlaneGeometry(18, 2.8, 12, 1);
    const bladeMat = createCleaveBladeMaterial();
    const bladeMesh = new THREE.Mesh(bladeGeo, bladeMat);
    bladeMesh.position.set(target.x, target.y + 3.4, target.z);
    bladeMesh.rotation.set(0.08, -slashYaw, 0);
    bladeMesh.renderOrder = 6;
    this.scene.add(bladeMesh);

    this.cleaveSlashes.push({
      mesh: bladeMesh,
      material: bladeMat,
      life: 0,
      maxLife: 0.36,
      forward: cutDir.clone(),
    });

    this.particles.burst('arcane', target.x, target.y + 3.0, target.z, 34, 11, 1.25, 0.8, 0.2);

    // Test every structure along the cleave corridor and split intersected buildings cleanly in half!
    const newlyCreated: StructurePiece[] = [];
    const toRemove = new Set<StructurePiece>();
    let didSliceAny = false;

    for (const s of this.structures) {
      if (s.consumed || s.collapsed || s.slicedCount >= 2) continue;

      // Distance from structure center to cleave target
      const toStruct = _vecA.subVectors(s.mesh.position, target);
      const along = toStruct.dot(cutDir);
      const perp = Math.abs(
        toStruct.x * worldPlaneNormal.x + toStruct.z * worldPlaneNormal.z
      );

      if (Math.abs(along) > 11.5 + s.radius || perp > s.radius + 3.2) continue;

      // Transform cutting plane into the structure's local mesh space!
      s.mesh.updateMatrixWorld(true);
      const invWorld = _mat4.copy(s.mesh.matrixWorld).invert();
      // Pass plane through the structure's visual midpoint (adjusted slightly toward target)
      const worldCenter = s.centered
        ? s.mesh.position.clone()
        : s.mesh.position.clone().add(new THREE.Vector3(0, s.height * 0.42, 0));
      const cutWorldPt = worldCenter.clone().lerp(
        new THREE.Vector3(target.x, worldCenter.y, target.z),
        0.35
      );

      const localPoint = cutWorldPt.clone().applyMatrix4(invWorld);
      // Correctly transform world plane normal into local space via inverse rotation & scale
      const invQuat = _quat.copy(s.mesh.quaternion).invert();
      const localNormal = worldPlaneNormal.clone().applyQuaternion(invQuat);
      localNormal.multiply(s.mesh.scale).normalize();

      const sliced = sliceBufferGeometryByPlane(
        s.mesh.geometry,
        localPoint,
        localNormal,
        [1.0, 0.64, 0.2] // Glowing seared molten-arcane cross-section cap!
      );

      if (sliced.front && sliced.back && sliced.cutCount >= 3) {
        didSliceAny = true;
        toRemove.add(s);
        if (s.isPrimary && s.intact) {
          this.structuresSliced++;
        }

        // Remove parent's Rapier collider BEFORE creating the two dynamic halves so they never interpenetrate it
        if (s.body) {
          this.physics?.removeBody(s.body);
          s.body = null;
        }

        const makeHalf = (geo: THREE.BufferGeometry, sideSign: number): StructurePiece => {
          // Recenter each sliced half around its centroid so its Rapier convexHull rotates around true center of mass
          geo.computeBoundingBox();
          const centroid = new THREE.Vector3();
          if (geo.boundingBox) {
            geo.boundingBox.getCenter(centroid);
            geo.translate(-centroid.x, -centroid.y, -centroid.z);
            geo.computeBoundingBox();
            geo.computeBoundingSphere();
          }

          const worldOffset = centroid
            .clone()
            .multiply(s.mesh.scale)
            .applyQuaternion(s.mesh.quaternion);

          const mat = s.material.clone();
          const halfMesh = new THREE.Mesh(geo, mat);
          halfMesh.position
            .copy(s.mesh.position)
            .add(worldOffset)
            .addScaledVector(worldPlaneNormal, sideSign * 0.14);
          halfMesh.quaternion.copy(s.mesh.quaternion);
          halfMesh.scale.copy(s.mesh.scale);
          halfMesh.castShadow = !this.isSoftwareGl;
          halfMesh.receiveShadow = true;
          this.scene.add(halfMesh);

          // Dramatic physical separation impulse perpendicular to the cut plane
          const sepVel = worldPlaneNormal
            .clone()
            .multiplyScalar(sideSign * (3.8 + Math.random() * 1.4));
          sepVel.y = sideSign > 0 ? 3.4 : 1.5;

          // Torque axis along cutDir so the two severed halves tip outward apart!
          const tiltAxis = cutDir.clone().multiplyScalar(-sideSign * (1.35 + Math.random() * 0.45));

          const piece: StructurePiece = {
            id: `${s.id}-half-${sideSign > 0 ? 'a' : 'b'}-${Date.now()}`,
            mesh: halfMesh,
            material: mat,
            baseColor: s.baseColor.clone(),
            isPrimary: false,
            intact: false,
            burning: s.burning,
            burnProgress: s.burnProgress,
            charAmount: s.charAmount,
            frostAmount: s.frostAmount,
            collapsed: false,
            slicedCount: s.slicedCount + 1,
            isDynamic: true,
            centered: true,
            body: null,
            vel: sepVel,
            angVel: tiltAxis,
            radius: s.radius * 0.65,
            height: s.height * 0.7,
            baseY: s.baseY,
            isBridge: s.isBridge,
            fireEmitTimer: 0,
            consumed: false,
          };

          this.attachStructureBody(piece, true, sepVel, tiltAxis);
          return piece;
        };

        newlyCreated.push(makeHalf(sliced.front, 1));
        newlyCreated.push(makeHalf(sliced.back, -1));

        // Burst of golden sparks & stone masonry dust right along the cut seam
        this.particles.burst('arcane', worldCenter.x, worldCenter.y, worldCenter.z, 36, 9.5, 1.35, 1.0, 0.35);
        this.particles.burst('dust', worldCenter.x, worldCenter.y, worldCenter.z, 26, 6.5, 2.3, 1.4, 0.3);
      } else {
        sliced.front?.dispose();
        sliced.back?.dispose();
      }
    }

    if (toRemove.size > 0) {
      this.structures = this.structures.filter((s) => {
        if (toRemove.has(s)) {
          if (s.body) {
            this.physics?.removeBody(s.body);
            s.body = null;
          }
          this.scene.remove(s.mesh);
          s.mesh.geometry.dispose();
          s.material.dispose();
          return false;
        }
        return true;
      });
      this.structures.push(...newlyCreated);
      this.enforceStructurePieceCap(62);
    }

    // Also cleave any pine trees right along the slash path!
    for (let i = 0; i < this.forestInstances.length; i++) {
      const t = this.forestInstances[i];
      if (!t.alive) continue;
      const dx = t.x - target.x;
      const dz = t.z - target.z;
      if (dx * dx + dz * dz < 8.5 * 8.5) {
        this.hideForestInstance(i);
        this.spawnDebris(
          this.debrisTreeGeo,
          this.treeMaterial,
          t.x,
          t.y + 2.2 * t.scale,
          t.z,
          worldPlaneNormal.x * 6,
          5.5,
          worldPlaneNormal.z * 6,
          t.scale,
          false,
          { kind: 'cylinder', halfHeight: 1.85 * t.scale, radius: 0.52 * t.scale }
        );
      }
    }

    if (didSliceAny) {
      this.hitstopTimer = 0.045;
      this.addTrauma(0.45);
      soundEngine.playSliceImpact();
    } else {
      this.addTrauma(0.14);
    }
    this.emitStats(true);
  }

  /**
   * Singularity: Summons a relativistic Black Hole hovering 7m above target that rips
   * trees, boulders, debris, and buildings into an accelerating vortex orbit!
   */
  private summonSingularity(target: THREE.Vector3): void {
    // Cap at 2 concurrent black holes for crisp readability & performance
    if (this.blackHoles.length >= 2) {
      this.collapseBlackHole(this.blackHoles.shift()!);
    }

    const pos = new THREE.Vector3(target.x, target.y + 7.6, target.z);
    const group = new THREE.Group();
    group.position.copy(pos);

    const horizonMat = createEventHorizonMaterial();
    const horizonMesh = new THREE.Mesh(new THREE.SphereGeometry(2.35, 28, 28), horizonMat);
    group.add(horizonMesh);

    const diskMat = createAccretionDiskMaterial();
    const diskMesh = new THREE.Mesh(new THREE.PlaneGeometry(17.5, 17.5), diskMat);
    diskMesh.rotation.x = -Math.PI * 0.36;
    diskMesh.rotation.y = 0.25;
    diskMesh.renderOrder = 6;
    group.add(diskMesh);

    // Secondary perpendicular lensing halo so the black hole reads dramatically from any angle
    const lensRing = new THREE.Mesh(new THREE.PlaneGeometry(13.2, 13.2), diskMat);
    lensRing.renderOrder = 6;
    group.add(lensRing);

    group.scale.setScalar(0.15);
    this.scene.add(group);

    this.blackHoles.push({
      group,
      disk: diskMesh,
      lensRing,
      diskMat,
      horizonMat,
      pos,
      age: 0,
      duration: 9.5,
      strength: 460,
      erosionTimer: 0,
    });

    this.spawnShockwave(pos.x, target.y + 0.35, pos.z, 0xa855f7, 16.0, 0.7);
    this.addTrauma(0.42);
  }

  private collapseBlackHole(bh: ActiveBlackHole): void {
    // Hawking implosion shockwave burst
    this.particles.burst('void', bh.pos.x, bh.pos.y, bh.pos.z, 65, 18, 1.9, 1.25, 0.15);
    this.particles.burst('arcane', bh.pos.x, bh.pos.y, bh.pos.z, 32, 14, 1.4, 0.9, 0.1);
    this.spawnShockwave(bh.pos.x, bh.pos.y, bh.pos.z, 0xc084fc, 18.0, 0.55);
    this.addTrauma(0.38);

    this.scene.remove(bh.group);
    bh.group.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) {
        (obj as THREE.Mesh).geometry.dispose();
      }
    });
    bh.diskMat.dispose();
    bh.horizonMat.dispose();
  }

  private spawnDebris(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    scale: number,
    burning: boolean,
    shape: DebrisColliderShape = { kind: 'ball', radius: 0.52 * scale }
  ): void {
    // Cap max live physics debris at 90 for buttery frame pacing
    if (this.debris.length >= 90) {
      const oldest = this.debris.shift()!;
      if (oldest.body) {
        this.physics?.removeBody(oldest.body);
      }
      this.scene.remove(oldest.mesh);
    }
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(scale);
    mesh.castShadow = !this.isSoftwareGl;
    this.scene.add(mesh);

    const linvel = new THREE.Vector3(vx, vy, vz);
    const angvel = new THREE.Vector3(
      (Math.random() - 0.5) * 6,
      (Math.random() - 0.5) * 6,
      (Math.random() - 0.5) * 6
    );

    const body = this.physics
      ? this.physics.createDebrisBody({
          shape,
          position: mesh.position,
          quaternion: mesh.quaternion,
          linvel,
          angvel,
          ccd: true,
        })
      : null;

    this.debris.push({
      mesh,
      body,
      shape,
      vel: linvel,
      angVel: angvel,
      radius: 0.55 * scale,
      life: 0,
      maxLife: 12 + Math.random() * 5,
      burning,
      baseScale: scale,
    });
  }

  private spawnShockwave(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    maxScale: number,
    maxAge: number
  ): void {
    const geo = new THREE.RingGeometry(0.75, 1.0, 32);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.renderOrder = 5;
    this.scene.add(mesh);
    this.shockwaves.push({ mesh, material: mat, age: 0, maxAge, maxScale });
  }

  // ---------------------------------------------------------------------------
  // Simulation Loop & Physics
  // ---------------------------------------------------------------------------

  private tick(): void {
    if (this.disposed) return;

    const now = performance.now();
    const rawDt = (now - this.lastTickTime) / 1000;
    this.lastTickTime = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

    if (this.phase !== 'paused') {
      this.elapsed += dt;
      this.riverMaterial.uniforms.uTime.value = this.elapsed;
      this.terrainShaderUniforms.uTime.value = this.elapsed;
      if (this.hasFloodedCraters) {
        this.floodWaterMaterial.uniforms.uTime.value = this.elapsed;
      }
      this.reticleMaterial.uniforms.uTime.value = this.elapsed;

      // Hitstop pauses simulation physics briefly while camera shake & rendering stay alive!
      if (this.hitstopTimer > 0) {
        this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
      } else {
        this.stepSimulation(dt);
      }

      this.updateCamera(dt);
    }

    this.renderer.render(this.scene, this.camera);

    if (this.isSoftwareGl) {
      this.afterDraw(() => this.tick());
    } else {
      this.frameId = requestAnimationFrame(() => this.tick());
    }
  }

  /**
   * Exact software-WebGL pacing guard from the threejs skill: waits for SwiftShader
   * commands to complete before pausing 80ms so the main thread & browser never starve.
   */
  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private stepSimulation(dt: number): void {
    // 1. Cooldowns & Trauma decay
    for (const key of Object.keys(this.spellCooldowns) as SpellId[]) {
      if (this.spellCooldowns[key] > 0) {
        this.spellCooldowns[key] = Math.max(0, this.spellCooldowns[key] - dt);
      }
    }
    this.trauma = Math.max(0, this.trauma - dt * 1.45);

    // 2. Cool molten crater embers gradually
    if (coolTerrainHeat(this.terrainField, dt)) {
      // Refresh colors smoothly at throttled cadence
      if (Math.floor(this.elapsed * 6) !== Math.floor((this.elapsed - dt) * 6)) {
        this.syncTerrainGeometry(null);
      }
    }

    // 3. Collect active Black Hole singularity gravity wells
    const activeBhRefs: ActiveSingularityRef[] = [];
    for (let i = this.blackHoles.length - 1; i >= 0; i--) {
      const bh = this.blackHoles[i];
      bh.age += dt;
      bh.diskMat.uniforms.uTime.value = this.elapsed;
      bh.horizonMat.uniforms.uTime.value = this.elapsed;

      // Smooth spawn grow-in and collapse shrink-out
      const growIn = Math.min(1, bh.age / 0.45);
      const shrinkOut = bh.age > bh.duration - 0.55 ? Math.max(0.05, (bh.duration - bh.age) / 0.55) : 1;
      bh.group.scale.setScalar(growIn * shrinkOut);
      bh.disk.rotation.z += dt * 1.8;
      bh.lensRing.lookAt(this.camera.position);

      // Slowly erode earth beneath the singularity, flood if breaching river, & undermine nearby buildings
      bh.erosionTimer += dt;
      if (bh.erosionTimer >= 0.16) {
        bh.erosionTimer = 0;
        const bounds = applyGravityErosion(this.terrainField, bh.pos.x, bh.pos.z, 9.5, 0.25);
        this.syncTerrainGeometry(bounds);
        this.refreshFloodedCraters();
        this.checkUnderminedStructures();
        this.terrainColliderDirty = true;
      }

      // Spawn swirling cosmic accretion particles pulled inward from surroundings
      if (Math.random() < 0.85) {
        const ang = Math.random() * Math.PI * 2;
        const r = 7 + Math.random() * 14;
        this.particles.spawn(
          'void',
          bh.pos.x + Math.cos(ang) * r,
          bh.pos.y + (Math.random() - 0.5) * 6,
          bh.pos.z + Math.sin(ang) * r,
          -Math.sin(ang) * 7,
          0.5,
          Math.cos(ang) * 7,
          1.25,
          1.3
        );
      }

      // Tear instanced trees & boulders out of the ground as real Rapier rigid bodies and pull them into orbit!
      for (let tIdx = 0; tIdx < this.forestInstances.length; tIdx++) {
        const t = this.forestInstances[tIdx];
        if (!t.alive) continue;
        const dx = t.x - bh.pos.x;
        const dz = t.z - bh.pos.z;
        if (dx * dx + dz * dz < 22 * 22 && Math.random() < dt * 1.8) {
          this.hideForestInstance(tIdx);
          this.spawnDebris(
            this.debrisTreeGeo,
            this.treeMaterial,
            t.x,
            t.y + 2.2 * t.scale,
            t.z,
            0,
            4.5,
            0,
            t.scale,
            t.burning,
            { kind: 'cylinder', halfHeight: 1.85 * t.scale, radius: 0.52 * t.scale }
          );
        }
      }
      for (let bIdx = 0; bIdx < this.boulderInstances.length; bIdx++) {
        const b = this.boulderInstances[bIdx];
        if (!b.alive) continue;
        const dx = b.x - bh.pos.x;
        const dz = b.z - bh.pos.z;
        if (dx * dx + dz * dz < 24 * 24 && Math.random() < dt * 2.4) {
          this.hideBoulderInstance(bIdx);
          this.spawnDebris(
            this.boulderGeometry,
            this.boulderMaterial,
            b.x,
            b.y + 0.6,
            b.z,
            0,
            5.0,
            0,
            b.scale,
            false,
            { kind: 'ball', radius: 0.88 * b.scale }
          );
        }
      }

      if (bh.age >= bh.duration) {
        this.collapseBlackHole(bh);
        this.blackHoles.splice(i, 1);
      } else {
        activeBhRefs.push({
          x: bh.pos.x,
          y: bh.pos.y,
          z: bh.pos.z,
          strength: bh.strength * growIn,
        });
      }
    }

    // 4. Update Spell Projectiles (Inferno & Frost orbs)
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.progress += dt / p.duration;
      const t = Math.min(1, p.progress);
      p.mesh.position.lerpVectors(p.startPos, p.targetPos, t);
      // Crisp sightline arc in First-Person Mode, taller tactical arc in God Mode
      const arcHeight = this.cameraMode === 'first-person' ? 1.0 : 3.8;
      p.mesh.position.y += Math.sin(t * Math.PI) * arcHeight;
      p.mesh.rotation.x += dt * 8;
      p.mesh.rotation.y += dt * 6;

      this.particles.spawn(
        p.kind === 'inferno' ? 'fire' : 'frost',
        p.mesh.position.x,
        p.mesh.position.y,
        p.mesh.position.z,
        (Math.random() - 0.5) * 2,
        0.5,
        (Math.random() - 0.5) * 2,
        1.4,
        0.45
      );

      if (p.progress >= 1) {
        this.scene.remove(p.mesh);
        this.projectiles.splice(i, 1);
        if (p.kind === 'inferno') this.detonateInferno(p.targetPos);
        else this.detonateFrost(p.targetPos);
      }
    }

    // 5. Update Descending Meteors
    for (let i = this.meteors.length - 1; i >= 0; i--) {
      const m = this.meteors[i];
      m.progress += dt / m.duration;
      const t = Math.min(1, m.progress);
      // Accelerating dive curve
      const easeT = t * t * (0.4 + 0.6 * t);
      m.mesh.position.lerpVectors(m.startPos, m.targetPos, easeT);
      m.mesh.rotation.x += dt * 5;
      m.mesh.rotation.z += dt * 4;

      const ringScale = 1.25 - t * 0.45;
      m.telegraphRing.scale.setScalar(ringScale);

      // Fiery blazing tail particles
      this.particles.burst('fire', m.mesh.position.x, m.mesh.position.y, m.mesh.position.z, 3, 4.5, 2.5, 0.7, 0.2);
      this.particles.spawn('smoke', m.mesh.position.x, m.mesh.position.y + 0.8, m.mesh.position.z, 0, 2, 0, 3.2, 1.1);

      if (m.progress >= 1) {
        this.scene.remove(m.mesh);
        this.scene.remove(m.telegraphRing);
        m.telegraphRing.geometry.dispose();
        (m.telegraphRing.material as THREE.Material).dispose();
        this.meteors.splice(i, 1);
        this.detonateMeteor(m.targetPos);
      }
    }

    // 6. Update Cleave Blade Visuals
    for (let i = this.cleaveSlashes.length - 1; i >= 0; i--) {
      const sl = this.cleaveSlashes[i];
      sl.life += dt;
      const t = sl.life / sl.maxLife;
      sl.mesh.position.addScaledVector(sl.forward, dt * 16);
      sl.mesh.scale.set(1 + t * 0.45, 1 + t * 0.15, 1);
      sl.material.uniforms.uOpacity.value = Math.max(0, 1 - t);
      if (sl.life >= sl.maxLife) {
        this.scene.remove(sl.mesh);
        sl.mesh.geometry.dispose();
        sl.material.dispose();
        this.cleaveSlashes.splice(i, 1);
      }
    }

    // 7. Update Shockwave Rings
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.age += dt;
      const t = Math.min(1, sw.age / sw.maxAge);
      const easeOut = 1 - Math.pow(1 - t, 3);
      sw.mesh.scale.setScalar(0.5 + easeOut * sw.maxScale);
      sw.material.opacity = (1 - t) * 0.82;
      if (sw.age >= sw.maxAge) {
        this.scene.remove(sw.mesh);
        sw.mesh.geometry.dispose();
        sw.material.dispose();
        this.shockwaves.splice(i, 1);
      }
    }

    // 8. Update Burning Forest Trees
    for (let i = 0; i < this.forestInstances.length; i++) {
      const t = this.forestInstances[i];
      if (!t.alive || !t.burning) continue;
      t.burnTimer += dt;
      if (Math.random() < dt * 7) {
        this.particles.spawn(
          'fire',
          t.x + (Math.random() - 0.5) * 1.4,
          t.y + 2.2 + Math.random() * 2.5,
          t.z + (Math.random() - 0.5) * 1.4,
          0,
          3.2,
          0,
          1.7,
          0.8
        );
      }
      if (t.burnTimer > 4.2) {
        this.hideForestInstance(i);
        this.particles.burst('smoke', t.x, t.y + 2.0, t.z, 10, 3.5, 2.6, 1.8, 0.9);
      }
    }

    // 9. Update Structures (Fire progression, Burn-down collapse, Dynamic sliced halves & Black Hole pull!)
    for (let i = this.structures.length - 1; i >= 0; i--) {
      const s = this.structures[i];
      if (s.consumed) continue;

      // Fire progression & collapse!
      if (s.burning && !s.collapsed) {
        const res = stepStructureFire(s, dt, 0.145);
        s.fireEmitTimer += dt;
        if (s.fireEmitTimer >= 0.045) {
          s.fireEmitTimer = 0;
          for (let fCount = 0; fCount < 2; fCount++) {
            const ox = (Math.random() - 0.5) * s.radius * 1.5;
            const oz = (Math.random() - 0.5) * s.radius * 1.5;
            const oy = 0.8 + Math.random() * Math.max(1.8, s.height * (1 - s.burnProgress * 0.45));
            this.particles.spawn(
              'fire',
              s.mesh.position.x + ox,
              s.mesh.position.y + oy,
              s.mesh.position.z + oz,
              (Math.random() - 0.5) * 1.8,
              4.2 + Math.random() * 3.0,
              (Math.random() - 0.5) * 1.8,
              2.8,
              1.05
            );
          }
          if (Math.random() < 0.78) {
            this.particles.spawn(
              'smoke',
              s.mesh.position.x + (Math.random() - 0.5) * s.radius,
              s.mesh.position.y + s.height * 0.65,
              s.mesh.position.z + (Math.random() - 0.5) * s.radius,
              (Math.random() - 0.5) * 1.4,
              3.4,
              (Math.random() - 0.5) * 1.4,
              3.8,
              2.4
            );
          }
        }

        // Visual sagging as timber frame weakens in the blaze
        const sagScaleY = 1 - s.burnProgress * 0.32;
        s.mesh.scale.y = Math.max(0.28, sagScaleY);

        if (res.justCollapsed) {
          s.intact = false;
          const cx = s.mesh.position.x;
          const cz = s.mesh.position.z;
          const groundH = sampleTerrainHeight(this.terrainField, cx, cz);

          // Crumble burnt structure into 5 charred colliding 3D masonry/timber fragments!
          let shattered = false;
          if (s.slicedCount < 2) {
            s.mesh.scale.y = Math.max(0.65, s.mesh.scale.y);
            const chunks = this.shatterStructure(
              s,
              new THREE.Vector3(cx, groundH + 0.5, cz),
              5,
              [0.14, 0.10, 0.08],
              3.4,
              4.2,
              { burning: false, collapsed: true, charAmount: 0.96 }
            );
            shattered = chunks.length >= 2;
          }

          if (!shattered) {
            s.mesh.scale.set(1.06, 0.24, 1.06);
            if (!s.centered) {
              s.mesh.position.y = groundH - 0.2;
            }
            if (s.body && this.physics) {
              if (s.isDynamic) {
                this.physics.removeBody(s.body);
                s.body = null;
                s.isDynamic = false;
              } else {
                this.physics.flattenBodyCollider(
                  s.body,
                  s.radius * 0.95,
                  0.48,
                  s.radius * 0.95,
                  0.45
                );
              }
            }
          }

          // Burst of charred roof timbers & embers flying out on collapse!
          for (let k = 0; k < 10; k++) {
            const ang = (k / 10) * Math.PI * 2 + Math.random() * 0.4;
            const scale = 0.9 + Math.random() * 0.5;
            this.spawnDebris(
              this.debrisBeamGeo,
              this.debrisCharMat,
              cx + Math.cos(ang) * 1.5,
              groundH + 1.8,
              cz + Math.sin(ang) * 1.5,
              Math.cos(ang) * (5 + Math.random() * 5),
              5 + Math.random() * 6,
              Math.sin(ang) * (5 + Math.random() * 5),
              scale,
              true,
              { kind: 'cuboid', hx: 0.16 * scale, hy: 0.14 * scale, hz: 0.92 * scale }
            );
          }
          this.particles.burst('fire', cx, groundH + 1.8, cz, 34, 8, 2.5, 1.2, 0.9);
          this.particles.burst('smoke', cx, groundH + 2.4, cz, 28, 6, 3.8, 2.5, 0.9);
          this.addTrauma(0.32);
          soundEngine.playStructureCollapse();
          this.emitStats(true);
          if (shattered) continue;
        }
      }

      // Apply char + ember glow + frost tint to structure PBR material
      _colorA.setRGB(1, 1, 1);
      if (s.charAmount > 0.01) {
        _colorB.setRGB(0.18, 0.14, 0.12);
        _colorA.lerp(_colorB, s.charAmount * 0.88);
      }
      if (s.frostAmount > 0.01) {
        _colorB.setRGB(0.74, 0.92, 1.0);
        _colorA.lerp(_colorB, s.frostAmount * 0.72);
      }
      s.material.color.copy(_colorA);
      if (s.burning) {
        const flicker = 0.45 + 0.3 * Math.sin(this.elapsed * 14 + i);
        s.material.emissive.setRGB(1.0, 0.34, 0.04);
        s.material.emissiveIntensity = flicker * (0.4 + s.burnProgress * 0.75);
      } else if (s.frostAmount > 0.25) {
        s.material.emissive.setRGB(0.14, 0.45, 0.72);
        s.material.emissiveIntensity = s.frostAmount * 0.22;
      } else {
        s.material.emissiveIntensity = Math.max(0, s.material.emissiveIntensity - dt * 0.8);
      }

      // Black hole gravity can tear buildings & sliced halves right off their foundations!
      for (const bh of activeBhRefs) {
        const refY = s.centered ? s.mesh.position.y : s.mesh.position.y + s.height * 0.35;
        const dx = bh.x - s.mesh.position.x;
        const dy = bh.y - refY;
        const dz = bh.z - s.mesh.position.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const uprootDist = s.isDynamic ? 36 : 19.0;

        if (dist < uprootDist && !s.isDynamic) {
          this.makeStructureDynamic(
            s,
            new THREE.Vector3(0, 3.6, 0),
            new THREE.Vector3(
              (Math.random() - 0.5) * 1.4,
              (Math.random() - 0.5) * 1.8,
              (Math.random() - 0.5) * 1.4
            )
          );
        }

        if (s.isDynamic && s.body && this.physics) {
          const res = this.physics.applyBlackHolePullToBody(
            s.body,
            bh.x,
            bh.y,
            bh.z,
            bh.strength,
            16,
            2.7,
            36,
            dt,
            s.isPrimary ? 0.58 : 0.88
          );
          if (res.consumed) {
            s.consumed = true;
            s.intact = false;
            s.burning = false;
            this.physics.removeBody(s.body);
            s.body = null;
            this.scene.remove(s.mesh);
            s.mesh.geometry.dispose();
            s.material.dispose();
            this.particles.burst('void', bh.x, bh.y, bh.z, 26, 12, 1.7, 0.9, 0.1);
            this.structures.splice(i, 1);
            this.emitStats(true);
            break;
          }
          if (res.distance < 8.5) {
            const shrink = Math.max(0.25, res.distance / 8.5);
            s.mesh.scale.setScalar(shrink);
          }
        } else if (!this.physics) {
          // Graceful fallback only during the brief ~100ms before WASM finishes booting
          const pull = computeBlackHoleForce(
            s.mesh.position.x,
            refY,
            s.mesh.position.z,
            bh.x,
            bh.y,
            bh.z,
            bh.strength,
            15,
            2.6
          );
          if (pull.consumed) {
            s.consumed = true;
            s.intact = false;
            s.burning = false;
            this.scene.remove(s.mesh);
            s.mesh.geometry.dispose();
            s.material.dispose();
            this.particles.burst('void', bh.x, bh.y, bh.z, 26, 12, 1.7, 0.9, 0.1);
            this.structures.splice(i, 1);
            this.emitStats(true);
            break;
          }
          if (pull.distance < uprootDist) {
            const massFactor = s.isPrimary ? 0.48 : 0.78;
            s.vel.x += pull.ax * massFactor * dt;
            s.vel.y += pull.ay * massFactor * dt;
            s.vel.z += pull.az * massFactor * dt;
            if (pull.distance < 8.5) {
              s.mesh.scale.setScalar(Math.max(0.25, pull.distance / 8.5));
            }
          }
        }
      }
      if (s.consumed) continue;

      // Fallback ballistic motion only if Rapier has not yet finished async WASM init
      if (s.isDynamic && !s.body) {
        s.vel.y -= 17.5 * dt;
        s.mesh.position.addScaledVector(s.vel, dt);
        s.mesh.rotation.x += s.angVel.x * dt;
        s.mesh.rotation.y += s.angVel.y * dt;
        s.mesh.rotation.z += s.angVel.z * dt;

        const floorY = sampleTerrainHeight(
          this.terrainField,
          s.mesh.position.x,
          s.mesh.position.z
        );
        if (s.mesh.position.y < floorY + 0.15) {
          s.mesh.position.y = floorY + 0.15;
          s.vel.y *= -0.18;
          s.vel.x *= 0.72;
          s.vel.z *= 0.72;
          s.angVel.multiplyScalar(0.68);
        }
      }
    }

    // 10. Apply Black Hole Forces to Physics Debris & Expire Aged Debris
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.life += dt;

      let eaten = false;
      for (const bh of activeBhRefs) {
        if (d.body && this.physics) {
          const res = this.physics.applyBlackHolePullToBody(
            d.body,
            bh.x,
            bh.y,
            bh.z,
            bh.strength * 1.15,
            19,
            2.2,
            38,
            dt,
            1.08
          );
          if (res.consumed) {
            eaten = true;
            this.particles.burst('void', bh.x, bh.y, bh.z, 8, 7, 1.1, 0.55, 0.1);
            break;
          }
          if (res.distance < 7.5) {
            d.mesh.scale.setScalar(d.baseScale * Math.max(0.2, res.distance / 7.5));
          }
        } else {
          const pull = computeBlackHoleForce(
            d.mesh.position.x,
            d.mesh.position.y,
            d.mesh.position.z,
            bh.x,
            bh.y,
            bh.z,
            bh.strength * 1.15,
            18,
            2.2
          );
          if (pull.consumed) {
            eaten = true;
            this.particles.burst('void', bh.x, bh.y, bh.z, 8, 7, 1.1, 0.55, 0.1);
            break;
          }
          if (pull.distance < 38) {
            d.vel.x += pull.ax * dt;
            d.vel.y += pull.ay * dt;
            d.vel.z += pull.az * dt;
            if (pull.distance < 7.5) {
              d.mesh.scale.setScalar(d.baseScale * Math.max(0.2, pull.distance / 7.5));
            }
          }
        }
      }

      if (eaten || d.life >= d.maxLife) {
        if (d.body) {
          this.physics?.removeBody(d.body);
          d.body = null;
        }
        this.scene.remove(d.mesh);
        this.debris.splice(i, 1);
        continue;
      }

      // Fallback integration only if Rapier is not yet initialized
      if (!d.body) {
        d.vel.y -= 21.0 * dt;
        d.mesh.position.addScaledVector(d.vel, dt);
        d.mesh.rotation.x += d.angVel.x * dt;
        d.mesh.rotation.y += d.angVel.y * dt;
        d.mesh.rotation.z += d.angVel.z * dt;

        const groundY = sampleTerrainHeight(
          this.terrainField,
          d.mesh.position.x,
          d.mesh.position.z
        );
        if (d.mesh.position.y < groundY + d.radius * 0.5) {
          d.mesh.position.y = groundY + d.radius * 0.5;
          d.vel.y *= -0.32;
          d.vel.x *= 0.74;
          d.vel.z *= 0.74;
          d.angVel.multiplyScalar(0.75);
        }
      }

      if (d.burning && Math.random() < dt * 7) {
        this.particles.spawn(
          'fire',
          d.mesh.position.x,
          d.mesh.position.y,
          d.mesh.position.z,
          0,
          1.8,
          0,
          1.0,
          0.5
        );
      }
    }

    // 10b. Throttled Rapier Heightfield Rebuild (for continuous Black Hole terrain erosion) & Physics Step!
    if (this.physics) {
      if (this.terrainColliderDirty) {
        this.terrainRebuildTimer += dt;
        if (this.terrainRebuildTimer >= 0.32) {
          this.terrainRebuildTimer = 0;
          this.rebuildPhysicsTerrain();
          for (const bh of activeBhRefs) {
            this.physics.wakeBodiesInRadius(bh.x, bh.z, 15);
          }
        }
      }

      this.physics.step(dt);

      // Sync dynamic StructurePiece meshes from Rapier rigid bodies
      for (let i = this.structures.length - 1; i >= 0; i--) {
        const s = this.structures[i];
        if (!s.isDynamic || !s.body || s.consumed) continue;
        const pos = s.body.translation();
        const rot = s.body.rotation();
        if (pos.y < -25) {
          this.physics.removeBody(s.body);
          s.body = null;
          s.consumed = true;
          this.scene.remove(s.mesh);
          s.mesh.geometry.dispose();
          s.material.dispose();
          this.structures.splice(i, 1);
          continue;
        }
        s.mesh.position.set(pos.x, pos.y, pos.z);
        s.mesh.quaternion.set(rot.x, rot.y, rot.z, rot.w);
      }

      // Sync DebrisPiece meshes from Rapier rigid bodies
      for (let i = this.debris.length - 1; i >= 0; i--) {
        const d = this.debris[i];
        if (!d.body) continue;
        const pos = d.body.translation();
        const rot = d.body.rotation();
        if (pos.y < -25) {
          this.physics.removeBody(d.body);
          d.body = null;
          this.scene.remove(d.mesh);
          this.debris.splice(i, 1);
          continue;
        }
        d.mesh.position.set(pos.x, pos.y, pos.z);
        d.mesh.quaternion.set(rot.x, rot.y, rot.z, rot.w);
      }
    }

    // 11. Ambient floating valley magic motes during Title flyover
    if (this.phase === 'title' && Math.random() < dt * 6) {
      this.particles.spawn(
        'arcane',
        -12 + (Math.random() - 0.5) * 32,
        4 + Math.random() * 14,
        (Math.random() - 0.5) * 28,
        (Math.random() - 0.5) * 0.6,
        0.5,
        (Math.random() - 0.5) * 0.6,
        0.75,
        2.6
      );
    }

    // 12. Step Pooled Fluid Particle System
    this.particles.update(dt, activeBhRefs, this.elapsed);

    // Throttled HUD telemetry sync (<= 6Hz)
    this.statsThrottleTimer += dt;
    if (this.statsThrottleTimer >= 0.2) {
      this.statsThrottleTimer = 0;
      this.emitStats(false);
    }
  }

  private updateCamera(dt: number): void {
    if (this.phase === 'title') {
      // Smooth atmospheric Live World Camera Tour gliding around the valley & Watchtower
      this.titleOrbitAngle += dt * 0.12;
      const radius = 43;
      const cx = -4 + Math.sin(this.titleOrbitAngle) * radius;
      const cz = 1 + Math.cos(this.titleOrbitAngle) * radius;
      const cy = 15.5 + Math.sin(this.titleOrbitAngle * 1.5) * 2.0;
      this.camera.position.set(cx, cy, cz);
      // Frame sky horizon on upper-left behind title while showcasing Watchtower, cottages & river
      this.camera.lookAt(-9.5, 5.8, -3.0);
      return;
    }

    if (this.cameraMode === 'first-person') {
      this.updateFirstPersonCamera(dt);
      return;
    }

    // God Mode: WASD / Arrow camera pan relative to camera yaw
    const panSpeed = (24 + this.cameraDistance * 0.35) * dt;
    const fwdX = -Math.sin(this.cameraYawGoal);
    const fwdZ = -Math.cos(this.cameraYawGoal);
    const rightX = Math.cos(this.cameraYawGoal);
    const rightZ = -Math.sin(this.cameraYawGoal);

    if (this.keysHeld.has('KeyW') || this.keysHeld.has('ArrowUp')) {
      this.cameraTargetGoal.x += fwdX * panSpeed;
      this.cameraTargetGoal.z += fwdZ * panSpeed;
    }
    if (this.keysHeld.has('KeyS') || this.keysHeld.has('ArrowDown')) {
      this.cameraTargetGoal.x -= fwdX * panSpeed;
      this.cameraTargetGoal.z -= fwdZ * panSpeed;
    }
    if (this.keysHeld.has('KeyA') || this.keysHeld.has('ArrowLeft')) {
      this.cameraTargetGoal.x -= rightX * panSpeed;
      this.cameraTargetGoal.z -= rightZ * panSpeed;
    }
    if (this.keysHeld.has('KeyD') || this.keysHeld.has('ArrowRight')) {
      this.cameraTargetGoal.x += rightX * panSpeed;
      this.cameraTargetGoal.z += rightZ * panSpeed;
    }
    if (this.keysHeld.has('KeyQ')) {
      this.cameraYawGoal -= 1.35 * dt;
    }
    if (this.keysHeld.has('KeyE')) {
      this.cameraYawGoal += 1.35 * dt;
    }

    // Clamp camera target within playable valley basin
    this.cameraTargetGoal.x = Math.max(-42, Math.min(42, this.cameraTargetGoal.x));
    this.cameraTargetGoal.z = Math.max(-42, Math.min(42, this.cameraTargetGoal.z));
    const groundAtTarget = sampleTerrainHeight(
      this.terrainField,
      this.cameraTargetGoal.x,
      this.cameraTargetGoal.z
    );
    this.cameraTargetGoal.y = Math.max(0.5, groundAtTarget + 1.2);

    // Frame-rate independent exponential damping
    const damp = 1 - Math.exp(-8.5 * dt);
    this.cameraTarget.lerp(this.cameraTargetGoal, damp);
    this.cameraYaw += (this.cameraYawGoal - this.cameraYaw) * damp;
    this.cameraPitch += (this.cameraPitchGoal - this.cameraPitch) * damp;
    this.cameraDistance += (this.cameraDistanceGoal - this.cameraDistance) * damp;

    const horiz = Math.cos(this.cameraPitch) * this.cameraDistance;
    const vert = Math.sin(this.cameraPitch) * this.cameraDistance;

    let camX = this.cameraTarget.x + Math.sin(this.cameraYaw) * horiz;
    let camY = this.cameraTarget.y + vert;
    let camZ = this.cameraTarget.z + Math.cos(this.cameraYaw) * horiz;

    // Decaying trauma^2 camera shake on heavy impacts
    if (this.trauma > 0.005) {
      const shake = this.trauma * this.trauma * 1.45;
      camX += Math.sin(this.elapsed * 43.0) * shake;
      camY += Math.cos(this.elapsed * 37.0) * shake;
      camZ += Math.sin(this.elapsed * 51.0 + 1.3) * shake;
    }

    this.camera.position.set(camX, camY, camZ);
    this.camera.lookAt(this.cameraTarget);
  }

  private updateFirstPersonCamera(dt: number): void {
    // Keyboard look fallback (Q/E) in addition to Pointer Lock & Right-Drag mouse look
    if (this.keysHeld.has('KeyQ')) {
      this.fpState.yaw += 1.65 * dt;
    }
    if (this.keysHeld.has('KeyE')) {
      this.fpState.yaw -= 1.65 * dt;
    }

    const forward =
      (this.keysHeld.has('KeyW') || this.keysHeld.has('ArrowUp') ? 1 : 0) -
      (this.keysHeld.has('KeyS') || this.keysHeld.has('ArrowDown') ? 1 : 0);
    const right =
      (this.keysHeld.has('KeyD') || this.keysHeld.has('ArrowRight') ? 1 : 0) -
      (this.keysHeld.has('KeyA') || this.keysHeld.has('ArrowLeft') ? 1 : 0);
    const jump = this.keysHeld.has('Space');
    const sprint =
      this.keysHeld.has('ShiftLeft') || this.keysHeld.has('ShiftRight');

    stepFirstPersonController(
      this.fpState,
      { forward, right, jump, sprint },
      this.terrainField,
      this.riverGrid,
      this.collectStructureObstacles(),
      dt
    );

    // Subtle gravitational tug when standing close to an active Black Hole
    for (const bh of this.blackHoles) {
      const dx = bh.pos.x - this.fpState.x;
      const dz = bh.pos.z - this.fpState.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 3.5 && dist < 24) {
        const pull = (1 - dist / 24) * 5.2 * dt;
        this.fpState.vx += (dx / dist) * pull;
        this.fpState.vz += (dz / dist) * pull;
      }
    }

    // Subtle walking head-bob & impact camera trauma shake
    const bobOffset = Math.sin(this.fpState.bobPhase * 2.0) * 0.055 * this.fpState.bobAmount;
    let shakeX = 0;
    let shakeY = 0;
    let shakePitch = 0;
    if (this.trauma > 0.005) {
      const shake = this.trauma * this.trauma * 0.32;
      shakeX = Math.sin(this.elapsed * 43.0) * shake;
      shakeY = Math.cos(this.elapsed * 37.0) * shake;
      shakePitch = Math.sin(this.elapsed * 51.0) * shake * 0.14;
    }

    this.camera.position.set(
      this.fpState.x + shakeX,
      this.fpState.y + FP_EYE_HEIGHT + bobOffset + shakeY,
      this.fpState.z
    );
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.set(this.fpState.pitch + shakePitch, this.fpState.yaw, 0);

    // Update 3D Arcane Wizard Staff viewmodel
    this.wizardStaff.update(dt, this.elapsed, this.fpState.bobPhase, this.fpState.bobAmount);

    // Keep ground rune reticle aligned to center-screen crosshair aim point
    const now = performance.now();
    if (now - this.lastRaycastMs >= 32) {
      this.lastRaycastMs = now;
      this.updateReticleFromNdc(0, 0);
    }
  }

  private collectStructureObstacles(): CylinderObstacle[] {
    const out: CylinderObstacle[] = [];
    for (let i = 0; i < this.structures.length; i++) {
      const s = this.structures[i];
      if (!s.consumed && !s.collapsed && !s.isDynamic) {
        out.push({
          x: s.mesh.position.x,
          z: s.mesh.position.z,
          radius: Math.max(1.2, s.radius * 0.85),
        });
      }
    }
    return out;
  }

  private tryRequestPointerLock(): void {
    try {
      const dom = this.renderer.domElement;
      if (document.pointerLockElement !== dom && typeof dom.requestPointerLock === 'function') {
        const res = dom.requestPointerLock() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') {
          res.catch(() => {
            // Silently fall back to right-drag / Q-E look when pointer lock is unavailable
          });
        }
      }
    } catch {
      // Ignore pointer lock restrictions in sandboxed environments
    }
  }

  private exitPointerLockIfActive(): void {
    try {
      if (document.pointerLockElement === this.renderer.domElement) {
        document.exitPointerLock?.();
      }
    } catch {
      // Ignore
    }
    this.isPointerLocked = false;
  }

  private addTrauma(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  // ---------------------------------------------------------------------------
  // Input & Raycasting
  // ---------------------------------------------------------------------------

  private updateReticleFromNdc(ndcX: number, ndcY: number): THREE.Vector3 | null {
    _ndc.set(ndcX, ndcY);
    _raycaster.setFromCamera(_ndc, this.camera);
    // Raycast strictly against terrain, river, and live structures (small flat list, never scene.children)
    const targets: THREE.Object3D[] = [this.terrainMesh, this.riverMesh];
    for (let i = 0; i < this.structures.length; i++) {
      if (!this.structures[i].consumed) {
        targets.push(this.structures[i].mesh);
      }
    }
    const hits = _raycaster.intersectObjects(targets, false);

    let pt: THREE.Vector3;
    if (hits.length > 0) {
      pt = hits[0].point;
    } else if (this.cameraMode === 'first-person') {
      // If aiming toward the sky in First-Person Mode, project 30m along forward aim onto the valley floor
      const dir = _vecA.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
      const fx = Math.max(-46, Math.min(46, this.camera.position.x + dir.x * 30));
      const fz = Math.max(-46, Math.min(46, this.camera.position.z + dir.z * 30));
      const fy = Math.max(
        this.terrainField.waterLevel,
        sampleTerrainHeight(this.terrainField, fx, fz)
      );
      pt = _vecB.set(fx, fy, fz);
    } else {
      return null;
    }

    this.reticleTarget.copy(pt);
    const groundY = Math.max(
      this.terrainField.waterLevel,
      sampleTerrainHeight(this.terrainField, pt.x, pt.z)
    );
    const norm = sampleTerrainNormal(this.terrainField, pt.x, pt.z);
    this.reticleMesh.position.set(pt.x, groundY + 0.16, pt.z);

    // Align reticle softly to terrain slope
    _vecB.set(0, 1, 0);
    _vecC.set(norm.x, norm.y, norm.z);
    this.reticleMesh.quaternion.setFromUnitVectors(_vecB, _vecC);
    if (this.cameraMode === 'first-person') {
      this.reticleMaterial.uniforms.uCleaveAngle.value = -(this.fpState.yaw + Math.PI * 0.5);
    }
    this.reticleVisible = true;
    this.reticleMesh.visible = this.phase === 'playing';
    return this.reticleTarget;
  }

  private updateReticleFromPointer(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    return this.updateReticleFromNdc(ndcX, ndcY);
  }

  private handlePointerMove(e: PointerEvent): void {
    this.pointerInside = true;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    if (this.phase !== 'playing') return;

    if (this.cameraMode === 'first-person') {
      if (this.isPointerLocked) {
        if (performance.now() < this.pointerLockGraceUntil) return;
        const rawX = e.movementX || 0;
        const rawY = e.movementY || 0;
        // Reject synthetic warp spikes (> 180px in a single event) and clamp smooth look deltas
        if (Math.abs(rawX) > 180 || Math.abs(rawY) > 180) return;
        const mx = Math.max(-75, Math.min(75, rawX));
        const my = Math.max(-75, Math.min(75, rawY));
        this.fpState.yaw -= mx * 0.0024;
        this.fpState.pitch = Math.max(
          -1.22,
          Math.min(1.22, this.fpState.pitch - my * 0.0022)
        );
        this.wizardStaff.addLookSway(mx, my);
      } else if (this.isOrbitDragging) {
        this.fpState.yaw -= dx * 0.0055;
        this.fpState.pitch = Math.max(
          -1.22,
          Math.min(1.22, this.fpState.pitch - dy * 0.005)
        );
        this.wizardStaff.addLookSway(dx, dy);
      }
      return;
    }

    if (this.isOrbitDragging) {
      this.cameraYawGoal -= dx * 0.0075;
      this.cameraPitchGoal = Math.max(
        0.28,
        Math.min(1.28, this.cameraPitchGoal + dy * 0.0065)
      );
      return;
    }

    if (this.isCleaveDragging && this.activeSpell === 'cleave') {
      const dragDx = e.clientX - this.dragStartX;
      const dragDy = e.clientY - this.dragStartY;
      if (dragDx * dragDx + dragDy * dragDy > 100) {
        const screenAngle = Math.atan2(dragDy, dragDx);
        this.cleaveAngle = screenAngle + this.cameraYaw;
        this.reticleMaterial.uniforms.uCleaveAngle.value = -this.cleaveAngle;
      }
      return;
    }

    // Throttle hover raycasts for smooth pointer performance
    const now = performance.now();
    if (now - this.lastRaycastMs >= 28) {
      this.lastRaycastMs = now;
      this.updateReticleFromPointer(e.clientX, e.clientY);
    }
  }

  private handlePointerDown(e: PointerEvent): void {
    if (this.phase !== 'playing') return;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.dragStartX = e.clientX;
    this.dragStartY = e.clientY;

    // Right-click or Alt+Left-click orbits (God Mode) or drag-looks (First-Person Mode)
    if (e.button === 2 || (e.button === 0 && e.altKey)) {
      this.isOrbitDragging = true;
      return;
    }

    if (e.button === 0) {
      if (this.cameraMode === 'first-person') {
        const hit = this.updateReticleFromNdc(0, 0);
        if (hit) {
          this.castSpellAt(hit.x, hit.z, this.fpState.yaw + Math.PI * 0.5);
        }
        if (!this.isPointerLocked) {
          this.tryRequestPointerLock();
        }
        return;
      }

      const hit = this.updateReticleFromPointer(e.clientX, e.clientY);
      if (!hit) return;

      if (this.activeSpell === 'cleave') {
        // Allow drag-to-aim cleave angle, or quick click to fire immediately on release
        this.isCleaveDragging = true;
      } else {
        this.castSpellAt(hit.x, hit.z);
      }
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    if (this.isOrbitDragging) {
      this.isOrbitDragging = false;
      return;
    }

    if (this.isCleaveDragging) {
      this.isCleaveDragging = false;
      if (this.phase === 'playing') {
        const dragDx = e.clientX - this.dragStartX;
        const dragDy = e.clientY - this.dragStartY;
        if (dragDx * dragDx + dragDy * dragDy > 144) {
          this.cleaveAngle = Math.atan2(dragDy, dragDx) + this.cameraYaw;
        }
        this.castSpellAt(this.reticleTarget.x, this.reticleTarget.z, this.cleaveAngle);
      }
    }
  }

  private handleWheel(e: WheelEvent): void {
    if (this.phase !== 'playing') return;
    e.preventDefault();
    if (this.cameraMode === 'first-person') {
      // Scroll wheel cycles smoothly through the 5 spells in First-Person Mode
      const idx = SPELLS.findIndex((s) => s.id === this.activeSpell);
      const dir = e.deltaY > 0 ? 1 : -1;
      const nextSpell = SPELLS[(idx + dir + SPELLS.length) % SPELLS.length];
      if (nextSpell) {
        this.setActiveSpell(nextSpell.id);
        this.callbacks.onSpellSelect?.(nextSpell.id);
      }
      return;
    }
    this.cameraDistanceGoal = Math.max(
      18,
      Math.min(72, this.cameraDistanceGoal + e.deltaY * 0.03)
    );
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (this.phase !== 'playing') return;
    if (e.code === 'Space' && this.cameraMode === 'first-person') {
      e.preventDefault();
    }
    this.keysHeld.add(e.code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keysHeld.delete(e.code);
  }

  private handleWindowBlur(): void {
    this.keysHeld.clear();
    this.isOrbitDragging = false;
    this.isCleaveDragging = false;
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.renderer.render(this.scene, this.camera);
  }

  // ---------------------------------------------------------------------------
  // Cleanup & Telemetry Helpers
  // ---------------------------------------------------------------------------

  private clearTransientEffects(): void {
    for (const d of this.debris) {
      if (d.body) {
        this.physics?.removeBody(d.body);
        d.body = null;
      }
      this.scene.remove(d.mesh);
    }
    this.debris = [];

    for (const p of this.projectiles) this.scene.remove(p.mesh);
    this.projectiles = [];

    for (const m of this.meteors) {
      this.scene.remove(m.mesh);
      this.scene.remove(m.telegraphRing);
      m.telegraphRing.geometry.dispose();
      (m.telegraphRing.material as THREE.Material).dispose();
    }
    this.meteors = [];

    for (const sl of this.cleaveSlashes) {
      this.scene.remove(sl.mesh);
      sl.mesh.geometry.dispose();
      sl.material.dispose();
    }
    this.cleaveSlashes = [];

    for (const sw of this.shockwaves) {
      this.scene.remove(sw.mesh);
      sw.mesh.geometry.dispose();
      sw.material.dispose();
    }
    this.shockwaves = [];

    for (const bh of this.blackHoles) {
      this.scene.remove(bh.group);
      bh.group.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
      });
      bh.diskMat.dispose();
      bh.horizonMat.dispose();
    }
    this.blackHoles = [];
  }

  private disposeStructures(): void {
    for (const s of this.structures) {
      if (s.body) {
        this.physics?.removeBody(s.body);
        s.body = null;
      }
      this.scene.remove(s.mesh);
      s.mesh.geometry.dispose();
      s.material.dispose();
    }
    this.structures = [];
  }

  private emitStats(force: boolean): void {
    const structuresIntact = this.structures.filter((s) => s.isPrimary && s.intact).length;
    const structuresBurning = this.structures.filter((s) => s.burning).length;
    const riverFrozenPct = computeRiverFrozenPercent(this.riverGrid);
    const stats: WorldStats = {
      structuresIntact,
      structuresTotal: VILLAGE_BLUEPRINTS.length,
      structuresBurning,
      structuresSliced: this.structuresSliced,
      cratersCarved: this.cratersCarved,
      riverFrozenPct,
      activeBlackHoles: this.blackHoles.length,
      spellsCast: this.spellsCast,
    };

    const sig = `${stats.structuresIntact}|${stats.structuresBurning}|${stats.structuresSliced}|${stats.cratersCarved}|${stats.riverFrozenPct}|${stats.activeBlackHoles}|${stats.spellsCast}`;
    if (force || sig !== this.lastStatsSignature) {
      this.lastStatsSignature = sig;
      this.callbacks.onStatsChange(stats);
    }
  }
}
