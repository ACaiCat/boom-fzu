import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from 'three-mesh-bvh';
import {
  COMBO_WINDOW_SEC,
  DEFAULT_BOUNDS,
  getReticleRadius,
  HIGH_SCORE_KEY,
  MAX_COMBO,
  TIME_ATTACK_DURATION,
  WEAPONS,
  WEAPON_ORDER,
} from './constants';
import { AircraftController, type FlightInput } from './AircraftController';
import { AudioEngine } from './AudioEngine';
import { BombManager } from './BombManager';
import { BuildingManager } from './BuildingManager';
import { fetchChunkedBinary } from './chunkLoader';
import { EffectsManager } from './EffectsManager';
import { createAsphaltTexture, createGrassTexture, createWaterNormalTexture } from './proceduralTextures';
import type {
  CameraMode,
  CampusBounds,
  CampusManifest,
  ChunkSpec,
  FloatingScoreItem,
  GameMode,
  GameStatus,
  HitFeedbackEvent,
  HudSnapshot,
  KillFeedItem,
  LoadingProgress,
  TimeOfDay,
  WeaponId,
  ZoneId,
  ZoneMeta,
  ZoneSelection,
} from './types';

// Extend Three.js prototypes once for BVH-accelerated raycasting
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const WARMUP_HIDDEN_LAYER = 2;
const WARMUP_ACTIVE_LAYER = 3;
const nextFrame = () => new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()));

interface EngineCallbacks {
  onLoadingProgress: (progress: LoadingProgress) => void;
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onFloatingScore: (item: FloatingScoreItem) => void;
  onHitFeedback?: (ev: HitFeedbackEvent) => void;
  onLoadError: (message: string) => void;
}

interface SalvoState {
  remaining: number;
  timer: number;
  interval: number;
  weapon: WeaponId;
}

interface AtmospherePreset {
  useSky: boolean;
  bgHex: number;
  elevationDeg: number;
  azimuthDeg: number;
  turbidity: number;
  rayleigh: number;
  mieCoefficient: number;
  mieDirectionalG: number;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  fillIntensity: number;
  envIntensity: number;
  exposure: number;
  fogHex: number;
  fogDensity: number;
}

const ATMOSPHERES: Record<TimeOfDay, AtmospherePreset> = {
  day: {
    useSky: true,
    bgHex: 0xaed0ed,
    elevationDeg: 42,
    azimuthDeg: 140,
    turbidity: 3.0,
    rayleigh: 1.5,
    mieCoefficient: 0.004,
    mieDirectionalG: 0.8,
    sunColor: 0xfff2dc,
    sunIntensity: 2.8,
    hemiSky: 0xe8f3ff,
    hemiGround: 0x7d8a68,
    hemiIntensity: 0.55,
    fillIntensity: 0.16,
    envIntensity: 1.05,
    exposure: 1.0,
    fogHex: 0xcadcee,
    fogDensity: 0.00025,
  },
  sunset: {
    useSky: true,
    bgHex: 0xe4ab84,
    elevationDeg: 12,
    azimuthDeg: -115,
    turbidity: 5.5,
    rayleigh: 2.2,
    mieCoefficient: 0.007,
    mieDirectionalG: 0.84,
    sunColor: 0xffcf99,
    sunIntensity: 2.0,
    hemiSky: 0xffead7,
    hemiGround: 0x887468,
    hemiIntensity: 0.65,
    fillIntensity: 0.12,
    envIntensity: 0.72,
    exposure: 1.04,
    fogHex: 0xe8b69b,
    fogDensity: 0.00052,
  },
  night: {
    useSky: false,
    bgHex: 0x0f1b33,
    elevationDeg: 35,
    azimuthDeg: -140,
    turbidity: 2.0,
    rayleigh: 0.6,
    mieCoefficient: 0.003,
    mieDirectionalG: 0.7,
    sunColor: 0xafcaff,
    sunIntensity: 0.62,
    hemiSky: 0x829bca,
    hemiGround: 0x303951,
    hemiIntensity: 0.48,
    fillIntensity: 0.1,
    envIntensity: 0.42,
    exposure: 1.12,
    fogHex: 0x182742,
    fogDensity: 0.0006,
  },
};

export class GameEngine {
  private readonly container: HTMLElement;
  private readonly callbacks: EngineCallbacks;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly pmrem: THREE.PMREMGenerator;
  private readonly sky: Sky;
  private dayHdr: THREE.DataTexture | null = null;
  private readonly clouds = this.createClouds();
  private readonly stars = this.createStars();
  private readonly grass = createGrassTexture(1);
  private readonly asphalt = createAsphaltTexture(1);
  private readonly waterNormal = createWaterNormalTexture(1);
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;

  private readonly hemiLight: THREE.HemisphereLight;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly sunDirection = new THREE.Vector3(0.5, 0.75, 0.4).normalize();

  private readonly audio = new AudioEngine();
  private readonly effects: EffectsManager;
  private readonly aircraft: AircraftController;
  private readonly buildings = new BuildingManager();
  private readonly bombs: BombManager;

  private readonly dracoLoader: DRACOLoader;
  private readonly gltfLoader: GLTFLoader;

  private readonly baseGroup = new THREE.Group();
  private readonly treeZoneGroups = new Map<ZoneSelection, THREE.Group>();
  private readonly treeTrunkGeo: THREE.CylinderGeometry;
  private readonly treeCrownGeo: THREE.DodecahedronGeometry;
  private readonly treeTrunkMat: THREE.MeshStandardMaterial;
  private readonly treeCrownMat: THREE.MeshStandardMaterial;
  private readonly warmupRT = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true, stencilBuffer: false });
  private readonly warmupCamera = new THREE.PerspectiveCamera(56, 1, 4, 5600);
  private gpuWarmupQueue: Promise<void> = Promise.resolve();
  private zoneSwitchSeq = 0;
  private readonly tacticalMarkerGroup = new THREE.Group();
  private readonly tacticalOuter: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private readonly beaconGroup: THREE.Group;
  private readonly beaconRing: THREE.Mesh;

  private manifest: CampusManifest | null = null;
  private zones: ZoneMeta[] = [];
  private activeZone: ZoneSelection = 'center';
  private zoneLoading = false;
  private loadingZone: ZoneSelection | null = null;
  private zoneLoadProgress = 0;
  private readonly zoneProgressMap = new Map<ZoneId, number>();
  private zoneLoadPromises = new Map<ZoneId, Promise<void>>();
  private terrainRayTargets: THREE.Object3D[] = [];
  private activeCombinedRayTargets: THREE.Object3D[] = [];
  private allTrees: [number, number, number, number, number][] = [];
  private bounds: CampusBounds = { ...DEFAULT_BOUNDS };

  // Separate raycasters so ground far=280 NEVER leaks into tactical picking
  private readonly groundRaycaster = new THREE.Raycaster();
  private readonly tacticalRaycaster = new THREE.Raycaster();
  private readonly downVec = new THREE.Vector3(0, -1, 0);
  private readonly fallbackPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private groundSampleTimer = 0;
  private cachedGroundY = 0;
  private tacticalHoverTimer = 0;

  private rafId = 0;
  private lastTime = 0;
  private hudEmitTimer = 0;
  private attractAngle = 0.55;
  private shakeTrauma = 0;
  private disposed = false;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private currentFps = 60;

  // Game state
  private status: GameStatus = 'loading';
  private mode: GameMode = 'time-attack';
  private cameraMode: CameraMode = 'pilot';
  private timeOfDay: TimeOfDay = 'day';
  private selectedWeapon: WeaponId = 'standard';
  private cooldowns: Record<WeaponId, number> = {
    standard: 0,
    cluster: 0,
    bunker: 0,
    carpet: 0,
  };
  private salvo: SalvoState | null = null;
  private score = 0;
  private highScore = 0;
  private isNewRecord = false;
  private combo = 1;
  private comboTimer = 0;
  private maxCombo = 1;
  private timeRemaining = TIME_ATTACK_DURATION;
  private bombsDropped = 0;
  private targetLandmarkId: string | null = null;
  private killFeed: KillFeedItem[] = [];
  private nextEventId = 1;

  // Tactical cursor & multi-touch tracking
  private readonly pointerNdc = new THREE.Vector2();
  private pointerDownPos = { x: 0, y: 0 };
  private readonly activePointers = new Set<number>();
  private wasMultiTouch = false;
  private virtualControl = { turn: 0, throttle: 0, altitude: 0 };
  private tacticalTarget = new THREE.Vector3(0, 0, 0);
  private tacticalHoverValid = false;
  private orbitFocusLerpTarget: THREE.Vector3 | null = null;

  // Smooth camera vectors
  private readonly camPos = new THREE.Vector3(180, 220, 420);
  private readonly camLook = new THREE.Vector3(0, 18, 20);
  private readonly desiredCamPos = new THREE.Vector3();
  private readonly desiredCamLook = new THREE.Vector3();
  private readonly tmpScreenVec = new THREE.Vector3();
  private readonly viewDirection = new THREE.Vector3();
  private readonly keys = new Set<string>();

  constructor(container: HTMLElement, callbacks: EngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    try {
      const saved = window.localStorage.getItem(HIGH_SCORE_KEY);
      if (saved) this.highScore = Math.max(0, Number.parseInt(saved, 10) || 0);
    } catch {
      // Ignore storage errors
    }

    this.groundRaycaster.far = 280;
    this.groundRaycaster.firstHitOnly = true;
    this.tacticalRaycaster.far = 3200;
    this.tacticalRaycaster.firstHitOnly = true;

    this.scene = new THREE.Scene();
    const day = ATMOSPHERES.day;
    this.scene.fog = new THREE.FogExp2(day.fogHex, day.fogDensity);

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);

    this.camera = new THREE.PerspectiveCamera(56, w / h, 4, 5600);
    this.camera.position.copy(this.camPos);

    const isMobile =
      window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      logarithmicDepthBuffer: true,
      powerPreference: 'high-performance',
    });
    // Cap DPR at 2.0 on mobile, 1.75 on desktop for crisp edges without excessive GPU load
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 2.0 : 1.75));
    this.renderer.setSize(w, h);
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.grass.anisotropy = maxAniso;
    this.asphalt.anisotropy = maxAniso;
    this.grass.needsUpdate = true;
    this.asphalt.needsUpdate = true;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileEquirectangularShader();

    this.sky = new Sky();
    this.sky.scale.setScalar(2600);
    this.scene.add(this.sky, this.clouds, this.stars);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.screenSpacePanning = false;
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.46;
    this.controls.minDistance = 85;
    this.controls.maxDistance = 1450;
    this.controls.enabled = false;

    // Lights
    this.warmupCamera.layers.set(WARMUP_ACTIVE_LAYER);
    this.hemiLight = new THREE.HemisphereLight(day.hemiSky, day.hemiGround, day.hemiIntensity);
    this.hemiLight.layers.enable(WARMUP_ACTIVE_LAYER);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(day.sunColor, day.sunIntensity);
    this.sunLight.castShadow = true;
    this.sunLight.layers.enable(WARMUP_ACTIVE_LAYER);
    const shadowSize = isMobile ? 1024 : 2048;
    this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 1600;
    const d = 380;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.45;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.fillLight = new THREE.DirectionalLight(0x93c5fd, 0.16);
    this.fillLight.position.set(-480, 320, -520);
    this.fillLight.layers.enable(WARMUP_ACTIVE_LAYER);
    this.scene.add(this.fillLight);

    this.treeTrunkGeo = new THREE.CylinderGeometry(0.45, 0.72, 1, 6);
    this.treeTrunkGeo.translate(0, 0.5, 0);
    this.treeTrunkMat = new THREE.MeshStandardMaterial({
      color: 0x5c4033,
      roughness: 0.92,
      metalness: 0.0,
    });
    this.treeCrownGeo = new THREE.DodecahedronGeometry(1, 0);
    this.treeCrownMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.0,
    });

    this.scene.add(this.baseGroup);
    const meadow = new THREE.CircleGeometry(4200, 48).rotateX(-Math.PI / 2);
    this.projectTerrainUVs(meadow, 64);
    const ground = new THREE.Mesh(meadow, new THREE.MeshStandardMaterial({
      map: this.grass, color: 0xd4decb, roughness: 0.98,
      polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2,
    }));
    ground.position.y = -2.5;
    this.baseGroup.add(ground);

    const baseUrl = import.meta.env.BASE_URL;
    this.dracoLoader = new DRACOLoader();
    this.dracoLoader.setDecoderPath(`${baseUrl}draco/`);
    this.dracoLoader.setWorkerLimit(isMobile ? 2 : 3);
    this.dracoLoader.preload();
    this.gltfLoader = new GLTFLoader();
    this.gltfLoader.setDRACOLoader(this.dracoLoader);

    this.effects = new EffectsManager(this.scene);
    this.aircraft = new AircraftController(this.scene);
    this.bombs = new BombManager(this.scene);

    // Tactical click-to-strike ring
    const ringGeo = new THREE.RingGeometry(0.88, 1.0, 64);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.85,
      toneMapped: false,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.tacticalOuter = new THREE.Mesh(ringGeo, ringMat);
    const centerDot = new THREE.Mesh(
      new THREE.CircleGeometry(1.4, 16).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0xff2028, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
      }),
    );
    this.tacticalMarkerGroup.add(this.tacticalOuter, centerDot);
    this.tacticalMarkerGroup.renderOrder = 5;
    this.tacticalMarkerGroup.visible = false;
    this.scene.add(this.tacticalMarkerGroup);

    // Target landmark waypoint beacon
    this.beaconGroup = new THREE.Group();
    const beamGeo = new THREE.CylinderGeometry(1.6, 5.0, 260, 12, 1, true);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const beaconBeam = new THREE.Mesh(beamGeo, beamMat);
    beaconBeam.position.y = 130;
    this.beaconGroup.add(beaconBeam);

    const bRingGeo = new THREE.RingGeometry(24, 28, 36);
    bRingGeo.rotateX(-Math.PI / 2);
    const bRingMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.beaconRing = new THREE.Mesh(bRingGeo, bRingMat);
    this.beaconRing.position.y = 2.0;
    this.beaconGroup.add(this.beaconRing);
    this.beaconGroup.visible = false;
    this.scene.add(this.beaconGroup);

    this.applyAtmosphere(this.timeOfDay);
    this.bindEvents();

    this.lastTime = performance.now();
    this.rafId = window.requestAnimationFrame(this.loop);

    void this.loadInitialCampus();
  }

  private async loadInitialCampus(): Promise<void> {
    const baseUrl = import.meta.env.BASE_URL;
    try {
      this.callbacks.onLoadingProgress({ percent: 8, stage: '正在读取分区清单...' });
      const resp = await fetch(`${baseUrl}models/campus_manifest.json`);
      if (!resp.ok) throw new Error(`Manifest HTTP ${resp.status}`);
      const manifest = (await resp.json()) as CampusManifest;
      if (this.disposed) return;
      void this.loadDaySky(
        manifest.skyHdr ?? 'sky_qishan.hdr',
        manifest.skyHdrChunks,
        manifest.skyHdrBytes,
      );
      this.manifest = manifest;
      this.zones = manifest.zones;
      this.allTrees = manifest.trees;
      this.buildings.initializeManifest(manifest.landmarks);

      const defaultZone = manifest.zones.find((z) => z.id === 'center') ?? manifest.zones[0];
      if (!defaultZone) throw new Error('清单中没有可用区域');

      this.callbacks.onLoadingProgress({
        percent: 22,
        stage: '正在并行加载地形与中轴核心区...',
        detail: `地形 ${(manifest.terrain.bytes / (1024 * 1024)).toFixed(1)} MB · 核心区 ${(defaultZone.bytes / (1024 * 1024)).toFixed(1)} MB`,
      });

      const terrainPromise = this.loadGlbWithProgress(
        manifest.terrain.glb,
        (r) => {
          this.callbacks.onLoadingProgress({
            percent: Math.round(22 + r * 35),
            stage: '正在加载校园地形与水系...',
          });
        },
        manifest.terrain.bytes,
        manifest.terrain.chunks,
      );

      const zonePromise = this.ensureZoneLoaded(defaultZone.id, (r) => {
        this.callbacks.onLoadingProgress({
          percent: Math.round(57 + r * 35),
          stage: `正在加载${defaultZone.name}...`,
        });
      });

      const [terrainGltf] = await Promise.all([terrainPromise, zonePromise]);
      if (this.disposed) return;

      const terrainMeshes: THREE.Mesh[] = [];
      terrainGltf.scene.traverse((child) => {
        if (child instanceof THREE.Mesh) terrainMeshes.push(child);
      });
      let frameStart = performance.now();
      for (const child of terrainMeshes) {
        if (performance.now() - frameStart >= 6) {
          await nextFrame();
          if (this.disposed) return;
          frameStart = performance.now();
        }
        // GLTFLoader puts multi-material primitives under a named Group.
        const layer = child.parent?.name.startsWith('BASE_') ? child.parent.name : child.name;
        const isMountains = layer.startsWith('BASE_mountains');
        child.castShadow = false;
        child.receiveShadow = !isMountains;
        if (child.geometry instanceof THREE.BufferGeometry && typeof child.geometry.computeBoundsTree === 'function') {
          child.geometry.computeBoundsTree();
        }
        this.applyTerrainMaterial(child, layer);
        if (!isMountains) {
          this.terrainRayTargets.push(child);
        }
      }
      this.baseGroup.add(terrainGltf.scene);

      this.callbacks.onLoadingProgress({ percent: 94, stage: '正在构建区域光照与植被...' });
      await this.prepareZoneTreesAsync(defaultZone.id);
      if (this.disposed) return;
      this.applyActiveZone(defaultZone.id, true);

      this.aircraft.setVisible(false);
      this.aircraft.setReticleVisible(false);

      this.status = 'menu';
      this.callbacks.onLoadingProgress({ percent: 100, stage: '准备就绪' });
      this.emitHud();
    } catch (err) {
      const message = err instanceof Error ? err.message : '加载三维校园模型失败';
      this.callbacks.onLoadError(message);
    }
  }

  // The exporter bakes all BASE transforms into vertex positions. Use metres
  // per tile across primitives, including the extension beyond the campus.
  private projectTerrainUVs(geometry: THREE.BufferGeometry, metres: number): void {
    const pos = geometry.getAttribute('position');
    const uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
    for (let i = 0; i < pos.count; i++) {
      uv.setXY(i, pos.getX(i) / metres, -pos.getZ(i) / metres);
    }
    geometry.setAttribute('uv', uv);
  }

  private applyTerrainMaterial(mesh: THREE.Mesh, layer: string): void {
    if (!(mesh.material instanceof THREE.MeshStandardMaterial)) return;
    // Materials such as lawn and kerb are shared between different GLB layers.
    const mat = mesh.material.clone();
    mesh.material = mat;
    const { r, g, b } = mat.color;
    const isGrass = g > r * 1.15 && g > b * 1.25;
    const isGrey = Math.max(r, g, b) < 0.26 && Math.max(r, g, b) - Math.min(r, g, b) < 0.04;
    mat.side = THREE.FrontSide;
    if (layer.startsWith('BASE_roads') || layer.startsWith('BASE_water')) {
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = mat.polygonOffsetUnits = layer.startsWith('BASE_roads') ? -1 : -0.5;
    }
    if (layer.startsWith('BASE_water')) {
      this.projectTerrainUVs(mesh.geometry, 28);
      mat.side = THREE.DoubleSide;
      mat.normalMap = this.waterNormal;
      mat.normalScale.set(0.22, 0.22);
      mat.color.setHex(0x367b83);
      mat.roughness = 0.26;
      if (mat instanceof THREE.MeshPhysicalMaterial) mat.specularIntensity = 1;
    } else if (layer.startsWith('BASE_mountains')) {
      mat.side = THREE.DoubleSide;
      // The mountain mesh has no UV channel for its exported land texture.
      if (!mesh.geometry.hasAttribute('uv')) {
        this.projectTerrainUVs(mesh.geometry, 64);
        mat.map = this.grass;
        // Match the extension at the foot of the hills, cool the higher slopes.
        const pos = mesh.geometry.getAttribute('position');
        const colors = new Float32Array(pos.count * 3);
        const plain = new THREE.Color(0xd4decb);
        const ridge = new THREE.Color(0x7899a5);
        const tint = new THREE.Color();
        for (let i = 0; i < pos.count; i++) {
          tint.lerpColors(plain, ridge, THREE.MathUtils.smoothstep(pos.getY(i), 0, 95));
          tint.toArray(colors, i * 3);
        }
        mesh.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        mat.vertexColors = true;
      }
    } else if (layer.startsWith('BASE_hills') ||
      (layer.startsWith('BASE_campus_ground') && (isGrass || mat.name.includes('草甸')))) {
      this.projectTerrainUVs(mesh.geometry, 64);
      mat.map = this.grass;
      mat.color.setHex(layer.startsWith('BASE_hills') ? 0xcadabc : 0xd4decb);
      mat.roughness = 0.96;
    } else if ((layer.startsWith('BASE_roads') && isGrey && mat.metalness < 0.1) ||
      /内环及院系支路|深色环道|asphalt/i.test(mat.name)) {
      this.projectTerrainUVs(mesh.geometry, 24);
      mat.map = this.asphalt;
      mat.color.setHex(0xf0eeeb);
      mat.roughness = 0.85;
    }
  }

  private updateZoneLoadProgress(): void {
    if (!this.zoneLoading || !this.loadingZone) return;
    let next = 0.02;
    if (this.loadingZone === 'all') {
      const totalBytes = Math.max(1, this.zones.reduce((sum, z) => sum + z.bytes, 0));
      const weighted = this.zones.reduce(
        (sum, z) => sum + z.bytes * (this.zoneProgressMap.get(z.id) ?? 0),
        0,
      );
      next = weighted / totalBytes;
    } else {
      next = this.zoneProgressMap.get(this.loadingZone) ?? 0;
    }
    next = Math.max(this.zoneLoadProgress, Math.min(1, next));
    if (next - this.zoneLoadProgress >= 0.015 || next >= 0.99) {
      this.zoneLoadProgress = next;
      this.emitHud();
    }
  }

  private enqueueWarmup<T>(task: () => Promise<T>): Promise<T> {
    const run = this.gpuWarmupQueue.then(task, task);
    this.gpuWarmupQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async warmupObject3DAsync(
    root: THREE.Object3D,
    onStep?: (ratio: number) => void,
  ): Promise<void> {
    const meshes: THREE.Mesh[] = [];
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) meshes.push(obj);
    });
    if (meshes.length === 0) return;

    for (const mesh of meshes) mesh.layers.set(WARMUP_HIDDEN_LAYER);
    root.visible = true;
    if (!root.parent) this.scene.add(root);

    const batchSize = 2;
    let frameStart = performance.now();
    for (let i = 0; i < meshes.length; i += batchSize) {
      if (this.disposed) return;
      const end = Math.min(meshes.length, i + batchSize);
      const savedCull: boolean[] = [];
      for (let j = i; j < end; j += 1) {
        const mesh = meshes[j];
        savedCull.push(mesh.frustumCulled);
        mesh.frustumCulled = false;
        mesh.layers.set(WARMUP_ACTIVE_LAYER);
      }

      const prevRT = this.renderer.getRenderTarget();
      const prevAutoUpdate = this.renderer.shadowMap.autoUpdate;
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.setRenderTarget(this.warmupRT);
      this.renderer.render(this.scene, this.warmupCamera);
      this.renderer.setRenderTarget(prevRT);
      this.renderer.shadowMap.autoUpdate = prevAutoUpdate;

      for (let j = i; j < end; j += 1) {
        const mesh = meshes[j];
        mesh.frustumCulled = savedCull[j - i];
        mesh.layers.set(WARMUP_HIDDEN_LAYER);
      }

      onStep?.(Math.min(1, end / meshes.length));
      if (end < meshes.length || performance.now() - frameStart >= 4) {
        await nextFrame();
        frameStart = performance.now();
      }
    }

    root.visible = false;
    for (const mesh of meshes) mesh.layers.set(0);
  }

  private disposeDetachedRoot(root: THREE.Object3D): void {
    root.removeFromParent();
    root.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry.disposeBoundsTree?.();
      child.geometry.dispose();
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const mat of mats) mat.dispose();
    });
  }

  private ensureZoneLoaded(zoneId: ZoneId, onProgress?: (ratio: number) => void): Promise<void> {
    const existing = this.zoneLoadPromises.get(zoneId);
    if (existing) return existing;

    const meta = this.zones.find((z) => z.id === zoneId);
    if (!meta) return Promise.reject(new Error('未知区域'));

    const p = this.loadGlbWithProgress(meta.glb, (r) => {
      this.zoneProgressMap.set(zoneId, r * 0.7);
      onProgress?.(r);
      this.updateZoneLoadProgress();
    }, meta.bytes, meta.chunks).then(({ scene: root }) => this.enqueueWarmup(async () => {
      if (this.disposed) {
        this.disposeDetachedRoot(root);
        return;
      }
      this.zoneProgressMap.set(zoneId, 0.72);
      this.updateZoneLoadProgress();
      await this.buildings.attachZoneAsync(zoneId, root);
      if (this.disposed) {
        this.disposeDetachedRoot(root);
        return;
      }
      this.zoneProgressMap.set(zoneId, 0.84);
      this.updateZoneLoadProgress();
      await this.warmupObject3DAsync(root, (step) => {
        this.zoneProgressMap.set(zoneId, 0.84 + step * 0.14);
        this.updateZoneLoadProgress();
      });
      if (this.disposed) {
        this.disposeDetachedRoot(root);
        return;
      }
      this.buildings.registerZoneRoot(zoneId, root);
      this.zoneProgressMap.set(zoneId, 1);
      this.updateZoneLoadProgress();
    })).catch(error => {
      this.zoneLoadPromises.delete(zoneId);
      this.zoneProgressMap.delete(zoneId);
      throw error;
    });
    this.zoneLoadPromises.set(zoneId, p);
    return p;
  }

  private async loadGlbWithProgress(
    glbName: string,
    onProgress: (ratio: number) => void,
    fallbackBytes?: number,
    chunks?: ChunkSpec,
  ): Promise<{ scene: THREE.Group }> {
    const baseUrl = import.meta.env.BASE_URL;
    if (chunks && chunks.count > 0) {
      const buffer = await fetchChunkedBinary(
        baseUrl,
        chunks,
        fallbackBytes ?? chunks.count * chunks.chunkSize,
        onProgress,
      );
      return this.gltfLoader.parseAsync(buffer, `${baseUrl}models/`);
    }
    const url = `${baseUrl}models/${glbName}`;
    return new Promise((resolve, reject) => {
      this.gltfLoader.load(
        url,
        (gltf) => resolve(gltf),
        (ev) => {
          if (ev.total > 0) {
            onProgress(Math.min(1, ev.loaded / ev.total));
          } else if (fallbackBytes && fallbackBytes > 0) {
            onProgress(Math.min(0.99, ev.loaded / fallbackBytes));
          }
        },
        (err) => reject(err),
      );
    });
  }

  public async selectZone(zone: ZoneSelection): Promise<void> {
    if (!this.manifest) return;
    this.audio.unlock();
    this.audio.playUiClick();

    const seq = ++this.zoneSwitchSeq;
    if (zone === this.activeZone) {
      this.zoneLoading = false;
      this.loadingZone = null;
      this.zoneLoadProgress = 0;
      this.emitHud();
      return;
    }

    // A tree group only exists once all constituent GLBs have finished warming.
    if (!this.treeZoneGroups.has(zone)) {
      this.zoneLoading = true;
      this.loadingZone = zone;
      this.zoneLoadProgress = 0.02;
      this.updateZoneLoadProgress();
      this.emitHud();
      try {
        if (zone === 'all') {
          await Promise.all(this.zones.map(z => this.ensureZoneLoaded(z.id)));
        } else {
          await this.ensureZoneLoaded(zone);
        }
        if (this.disposed || seq !== this.zoneSwitchSeq) return;
        await this.prepareZoneTreesAsync(zone);
        if (this.disposed || seq !== this.zoneSwitchSeq) return;
        this.zoneLoadProgress = 1;
      } catch {
        if (this.disposed || seq !== this.zoneSwitchSeq) return;
        this.pushKillFeed('区域加载失败，请重试', 0, 'clear');
        this.zoneLoading = false;
        this.loadingZone = null;
        this.zoneLoadProgress = 0;
        this.emitHud();
        return;
      }
    }

    this.applyActiveZone(zone, true);
    this.zoneLoading = false;
    this.loadingZone = null;
    this.zoneLoadProgress = 0;
    this.emitHud();
  }

  private applyActiveZone(zone: ZoneSelection, repositionCamera: boolean): void {
    this.activeZone = zone;
    this.buildings.setActiveZone(zone);
    this.activeCombinedRayTargets = [
      ...this.buildings.getRaycastTargets(zone),
      ...this.terrainRayTargets,
    ];

    const zMeta = zone === 'all' ? null : this.zones.find((z) => z.id === zone) ?? null;
    if (zMeta) {
      this.bounds = { ...zMeta.bounds };
    } else if (this.manifest) {
      this.bounds = { ...this.manifest.bounds };
    }

    for (const [id, group] of this.treeZoneGroups) group.visible = id === zone;
    this.orbitFocusLerpTarget = null;
    this.tacticalHoverTimer = this.groundSampleTimer = 0;
    this.cachedGroundY = 0;
    this.tacticalHoverValid = false;
    this.tacticalMarkerGroup.visible = false;

    // Recenter tight shadow frustum on active zone focus
    const focus = zMeta ? zMeta.focus : [0, 18, -140];
    const frustumHalf = zone === 'all' ? 760 : 380;
    this.sunLight.shadow.camera.left = -frustumHalf;
    this.sunLight.shadow.camera.right = frustumHalf;
    this.sunLight.shadow.camera.top = frustumHalf;
    this.sunLight.shadow.camera.bottom = -frustumHalf;
    this.sunLight.shadow.camera.updateProjectionMatrix();
    this.sunLight.target.position.set(focus[0], 0, focus[2]);
    this.sunLight.position.set(
      focus[0] + this.sunDirection.x * 680,
      this.sunDirection.y * 680,
      focus[2] + this.sunDirection.z * 680,
    );

    if (repositionCamera) {
      if (zMeta) {
        const [sx, sy, sz, yaw] = zMeta.spawn;
        this.aircraft.resetToSpawn(sx, sy, sz, yaw);
        this.camLook.set(focus[0], focus[1], focus[2]);
        this.camPos.set(sx, sy + 32, sz + 72);
        if (this.cameraMode === 'tactical') {
          this.camera.position.set(focus[0] + 220, 380, focus[2] + 340);
          this.controls.target.set(focus[0], focus[1], focus[2]);
          this.controls.update();
        }
      } else {
        this.aircraft.resetToSpawn(20, 148, 395, 0.05);
        this.camLook.set(-60, 18, -180);
        this.camPos.set(20, 180, 467);
        if (this.cameraMode === 'tactical') {
          this.camera.position.set(160, 560, 520);
          this.controls.target.set(-80, 15, -180);
          this.controls.update();
        }
      }
      if (this.cameraMode !== 'tactical') {
        this.camera.position.copy(this.camPos);
        this.camera.lookAt(this.camLook);
      }
    }

    // Clear target beacon if outside active zone
    if (this.targetLandmarkId) {
      const m = this.buildings.getById(this.targetLandmarkId);
      if (!m || (zone !== 'all' && m.zoneId !== zone)) {
        this.targetLandmarkId = null;
        this.beaconGroup.visible = false;
      }
    }
  }

  private clearZoneTrees(): void {
    for (const group of this.treeZoneGroups.values()) {
      group.removeFromParent();
      for (const child of group.children) {
        if (!(child instanceof THREE.InstancedMesh)) continue;
        child.dispose();
      }
    }
    this.treeZoneGroups.clear();
  }

  private async prepareZoneTreesAsync(zone: ZoneSelection): Promise<void> {
    if (this.treeZoneGroups.has(zone)) return;
    const bounds = this.zones.find(z => z.id === zone)?.bounds ?? this.manifest?.bounds ?? DEFAULT_BOUNDS;
    const group = new THREE.Group();
    group.visible = false;
    this.populateTrees(group, bounds);
    await this.enqueueWarmup(async () => {
      if (this.disposed) return;
      await this.warmupObject3DAsync(group);
    });
    if (this.disposed) {
      group.removeFromParent();
      for (const child of group.children) {
        if (child instanceof THREE.InstancedMesh) child.dispose();
      }
      return;
    }
    if (this.treeZoneGroups.has(zone)) {
      group.removeFromParent();
      for (const child of group.children) {
        if (child instanceof THREE.InstancedMesh) child.dispose();
      }
      return;
    }
    this.treeZoneGroups.set(zone, group);
    this.scene.add(group);
  }

  private populateTrees(group: THREE.Group, bounds: CampusBounds): void {
    const pad = 160;
    const filtered = this.allTrees.filter(
      ([x, , z]) =>
        x >= bounds.minX - pad &&
        x <= bounds.maxX + pad &&
        z >= bounds.minZ - pad &&
        z <= bounds.maxZ + pad,
    );
    if (filtered.length === 0) return;

    const count = filtered.length;
    const trunks = new THREE.InstancedMesh(this.treeTrunkGeo, this.treeTrunkMat, count);
    const crowns = new THREE.InstancedMesh(this.treeCrownGeo, this.treeCrownMat, count);
    const tops = new THREE.InstancedMesh(this.treeCrownGeo, this.treeCrownMat, count);
    crowns.receiveShadow = true;
    tops.receiveShadow = true;
    crowns.castShadow = true;
    tops.castShadow = true;

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const greens = [0x4f7d2d, 0x5c8f35, 0x3f6e27, 0x6a993d, 0x46752b, 0x376123];
    const springGreen = new THREE.Color(0x9cbd4c);

    for (let i = 0; i < count; i += 1) {
      const [x, gy, z, r, h] = filtered[i];
      const trunkH = Math.max(1.8, h * 0.42);
      const crownR = THREE.MathUtils.clamp(r * 1.04, 2.2, 9);
      const seed = Math.abs(Math.round(x * 17 + z * 31));

      dummy.position.set(x, gy, z);
      dummy.rotation.set(0, (i * 1.7) % (Math.PI * 2), 0);
      dummy.scale.set(1, trunkH, 1);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);

      dummy.position.set(x, gy + h * 0.55, z);
      dummy.rotation.set(0.12, seed % 6, 0.08);
      dummy.scale.set(crownR, Math.max(2.2, h * 0.32), crownR * 0.94);
      dummy.updateMatrix();
      crowns.setMatrixAt(i, dummy.matrix);

      color.setHex(greens[seed % greens.length]);
      crowns.setColorAt(i, color);

      dummy.position.set(x + crownR * 0.18, gy + h * 0.8, z - crownR * 0.21);
      dummy.rotation.set(-0.16, seed * 0.73, 0.18);
      dummy.scale.set(crownR * 0.74, h * 0.27, crownR * 0.69);
      dummy.updateMatrix();
      tops.setMatrixAt(i, dummy.matrix);
      tops.setColorAt(i, color.lerp(springGreen, 0.18 + (seed % 5) * 0.03));
    }

    for (const mesh of [trunks, crowns, tops]) mesh.computeBoundingSphere();
    group.add(trunks, crowns, tops);
  }

  private createClouds() {
    const puffs = new THREE.InstancedMesh(
      new THREE.SphereGeometry(1, 9, 6),
      new THREE.MeshLambertMaterial({
        color: 0xffffff, emissive: 0x9299a4, transparent: true, depthWrite: false,
      }),
      36 * 5,
    );
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 36; i++) {
      const x = (Math.random() - 0.5) * 4800;
      const y = 380 + Math.random() * 92;
      const z = (Math.random() - 0.5) * 4400 - 220;
      const size = 32 + Math.random() * 46;
      for (let j = 0; j < 5; j++) {
        const t = j - 2;
        const r = size * (1 - Math.abs(t) * 0.18) * (0.8 + Math.random() * 0.28);
        const rise = Math.min(18, r * (j === 2 ? 0.36 : Math.random() * 0.18));
        dummy.position.set(x + t * size * 0.72, y + rise, z + Math.sin(j + i) * size * 0.4);
        dummy.scale.set(r * 1.16, r * (0.38 + Math.random() * 0.34), r * 0.86);
        dummy.updateMatrix();
        puffs.setMatrixAt(i * 5 + j, dummy.matrix);
      }
    }
    puffs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    puffs.frustumCulled = false;
    return puffs;
  }

  private createStars() {
    const positions = new Float32Array(450 * 3);
    const colors = new Float32Array(positions.length);
    const point = new THREE.Vector3();
    for (let i = 0; i < 450; i++) {
      point.randomDirection().multiplyScalar(2100);
      point.y = Math.abs(point.y);
      point.toArray(positions, i * 3);
      const brightness = 0.35 + Math.random() * 0.65;
      colors.set([brightness * 0.85, brightness * 0.92, brightness], i * 3);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return new THREE.Points(geometry, new THREE.PointsMaterial({
      size: 1.6, sizeAttenuation: false, fog: false, vertexColors: true, depthWrite: false,
    }));
  }

  private renderFrame(dt: number): void {
    this.sky.position.copy(this.camera.position);
    this.stars.position.copy(this.camera.position);
    if (this.clouds.visible) {
      // Move each bank as a unit and wrap only after its trailing edge exits.
      const matrices = this.clouds.instanceMatrix.array;
      for (let i = 0; i < this.clouds.count; i += 5) {
        const dx = dt * (2.4 + (i % 7) * 0.23) - (matrices[i * 16 + 12] > 2450 ? 5200 : 0);
        for (let j = i; j < i + 5; j++) matrices[j * 16 + 12] += dx;
      }
      this.clouds.instanceMatrix.needsUpdate = true;
      // Keep the tactical top-down sightline clear above cloud level.
      this.clouds.material.opacity = 0.84 - THREE.MathUtils.smoothstep(this.camera.position.y, 300, 380) * 0.8;
    }
    const offset = this.waterNormal.offset;
    offset.set((offset.x + dt * 0.013) % 1, (offset.y + dt * 0.008) % 1);
    // A skybox corner exactly on the eye plane (clip w = 0) can stretch
    // the entire HDR background in software WebGL. Nudge by a subpixel.
    if (this.scene.background === this.dayHdr && this.dayHdr) {
      const { x, y, z } = this.camera.getWorldDirection(this.viewDirection);
      const corner = Math.min(Math.abs(x + y + z), Math.abs(x + y - z),
        Math.abs(x - y + z), Math.abs(x - y - z));
      if (corner < 1e-6) this.camera.rotateY(0.00001);
    }
    this.renderer.render(this.scene, this.camera);
  }

  private async loadDaySky(
    filename: string,
    chunks?: ChunkSpec,
    totalBytes?: number,
  ): Promise<void> {
    try {
      let hdr: THREE.DataTexture;
      if (chunks && chunks.count > 0) {
        const buf = await fetchChunkedBinary(
          import.meta.env.BASE_URL,
          chunks,
          totalBytes ?? chunks.count * chunks.chunkSize,
        );
        const parsed = new RGBELoader().parse(buf);
        hdr = new THREE.DataTexture(
          parsed.data as unknown as Uint16Array,
          parsed.width,
          parsed.height,
        );
        hdr.type = parsed.type;
        hdr.colorSpace = THREE.LinearSRGBColorSpace;
        hdr.minFilter = THREE.LinearFilter;
        hdr.magFilter = THREE.LinearFilter;
        hdr.generateMipmaps = false;
        hdr.flipY = true;
        hdr.needsUpdate = true;
      } else {
        hdr = await new RGBELoader().loadAsync(`${import.meta.env.BASE_URL}models/${filename}`);
      }
      if (this.disposed) {
        hdr.dispose();
        return;
      }
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      // The exported solar disc peaks above 60,000. Limit just those hot
      // texels so the shadow-casting sun doesn't get counted twice by PMREM.
      const pixels = hdr.image.data;
      if (pixels instanceof Uint16Array) {
        const peak = THREE.DataUtils.toHalfFloat(64);
        for (let i = 0; i < pixels.length; i++) {
          if (pixels[i] > peak) pixels[i] = peak;
        }
      }
      this.dayHdr = hdr;
      if (this.timeOfDay === 'day') this.applyAtmosphere('day');
    } catch {
      // The physical sky and its environment stay active throughout loading.
      this.dayHdr?.dispose();
      this.dayHdr = null;
    }
  }

  private applyAtmosphere(tod: TimeOfDay): void {
    const preset = ATMOSPHERES[tod];

    const phi = THREE.MathUtils.degToRad(90 - preset.elevationDeg);
    const theta = THREE.MathUtils.degToRad(preset.azimuthDeg);
    this.sunDirection.setFromSphericalCoords(1, phi, theta).normalize();

    const hdr = tod === 'day' ? this.dayHdr : null;
    let nextRT: THREE.WebGLRenderTarget;
    if (hdr) {
      nextRT = this.pmrem.fromEquirectangular(hdr);
    } else if (preset.useSky) {
      const uniforms = this.sky.material.uniforms;
      uniforms.turbidity.value = preset.turbidity;
      uniforms.rayleigh.value = preset.rayleigh;
      uniforms.mieCoefficient.value = preset.mieCoefficient;
      uniforms.mieDirectionalG.value = preset.mieDirectionalG;
      uniforms.sunPosition.value.copy(this.sunDirection);

      // Bake sky-only PMREM environment map for realistic PBR reflections on aircraft/glass/water
      const envScene = new THREE.Scene();
      const envSky = this.sky.clone();
      envSky.visible = true;
      envSky.position.set(0, 0, 0);
      envSky.scale.setScalar(100);
      envScene.add(envSky);
      nextRT = this.pmrem.fromScene(envScene, 0.04, 0.1, 500);
    } else {
      // Soft dark-blue ambient dome for crisp readable night silhouettes
      const envScene = new THREE.Scene();
      envScene.background = new THREE.Color(0x1b2d4d);
      nextRT = this.pmrem.fromScene(envScene);
    }

    this.envRenderTarget?.dispose();
    this.envRenderTarget = nextRT;
    this.scene.environment = nextRT.texture;
    this.scene.environmentIntensity = preset.envIntensity;
    this.scene.background = hdr ?? new THREE.Color(preset.bgHex);
    this.scene.backgroundBlurriness = hdr ? 0.015 : 0;
    this.scene.backgroundIntensity = 1;
    this.sky.visible = preset.useSky && !hdr;
    this.clouds.visible = tod !== 'night';
    this.clouds.material.color.setHex(tod === 'sunset' ? 0xffd9b6 : 0xffffff);
    this.clouds.material.emissive.setHex(tod === 'sunset' ? 0xa1674d : 0x9299a4);
    this.stars.visible = tod === 'night';
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.setHex(preset.fogHex);
      this.scene.fog.density = preset.fogDensity;
    }

    this.hemiLight.color.setHex(preset.hemiSky);
    this.hemiLight.groundColor.setHex(preset.hemiGround);
    this.hemiLight.intensity = preset.hemiIntensity;

    this.sunLight.color.setHex(preset.sunColor);
    this.sunLight.intensity = preset.sunIntensity;
    const targetPos = this.sunLight.target.position;
    this.sunLight.position.set(
      targetPos.x + this.sunDirection.x * 680,
      this.sunDirection.y * 680,
      targetPos.z + this.sunDirection.z * 680,
    );

    this.fillLight.intensity = preset.fillIntensity;
    this.renderer.toneMappingExposure = tod === 'day' && !hdr ? 0.74 : preset.exposure;
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.clearKeys);

    const dom = this.renderer.domElement;
    dom.addEventListener('pointermove', this.handlePointerMove);
    dom.addEventListener('pointerdown', this.handlePointerDown);
    dom.addEventListener('pointerup', this.handlePointerUp);
    dom.addEventListener('pointercancel', this.handlePointerCancel);
  }

  private handleResize = (): void => {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, window.innerWidth < 768 ? 2.0 : 1.75));
    this.renderer.setSize(w, h);
  };

  private handleKeyDown = (ev: KeyboardEvent): void => {
    const code = ev.code;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code)) {
      ev.preventDefault();
    }
    this.keys.add(code);
    if (this.status === 'playing' && this.cameraMode === 'tactical' &&
      /^(Arrow(Up|Down|Left|Right)|Key[WASDQE])$/.test(code)) {
      this.orbitFocusLerpTarget = null;
    }

    if (this.status === 'playing') {
      if (code === 'Space' && this.cameraMode !== 'tactical') {
        this.audio.unlock();
        this.triggerDropOrStrike();
      } else if (code === 'Digit1') {
        this.selectWeapon('standard');
      } else if (code === 'Digit2') {
        this.selectWeapon('cluster');
      } else if (code === 'Digit3') {
        this.selectWeapon('bunker');
      } else if (code === 'Digit4') {
        this.selectWeapon('carpet');
      } else if (code === 'KeyV') {
        this.cycleCameraMode();
      } else if (code === 'KeyR') {
        this.rebuildCampus();
      } else if (code === 'KeyM') {
        this.toggleMute();
      } else if (code === 'Escape') {
        this.setPaused(true);
      }
    } else if (this.status === 'paused' && code === 'Escape') {
      this.setPaused(false);
    }
  };

  private clearKeys = () => this.keys.clear();

  private handleKeyUp = (ev: KeyboardEvent): void => {
    this.keys.delete(ev.code);
  };

  private updatePointerNdc(ev: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private raycastTacticalTarget(): boolean {
    this.camera.updateMatrixWorld();
    this.tacticalRaycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.tacticalRaycaster.intersectObjects(this.activeCombinedRayTargets, false);
    if (hits.length > 0) {
      this.tacticalTarget.copy(hits[0].point);
      this.tacticalHoverValid = true;
      return true;
    }
    if (this.tacticalRaycaster.ray.intersectPlane(this.fallbackPlane, this.tacticalTarget)) {
      this.tacticalHoverValid = true;
      return true;
    }
    this.tacticalHoverValid = false;
    return false;
  }

  private handlePointerMove = (ev: PointerEvent): void => {
    this.updatePointerNdc(ev);
  };

  private handlePointerDown = (ev: PointerEvent): void => {
    this.audio.unlock();
    this.updatePointerNdc(ev);
    if (this.activePointers.size === 0) {
      this.wasMultiTouch = false;
      this.pointerDownPos = { x: ev.clientX, y: ev.clientY };
    } else {
      this.wasMultiTouch = true;
    }
    this.activePointers.add(ev.pointerId);
  };

  private handlePointerUp = (ev: PointerEvent): void => {
    this.activePointers.delete(ev.pointerId);
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    const wasMulti = this.wasMultiTouch;
    if (this.activePointers.size === 0) {
      this.wasMultiTouch = false;
    }
    if (this.status !== 'playing' || wasMulti || this.activePointers.size > 0) return;

    this.updatePointerNdc(ev);
    const moved = Math.hypot(ev.clientX - this.pointerDownPos.x, ev.clientY - this.pointerDownPos.y);
    if (this.cameraMode === 'tactical') {
      if (moved < 10 && this.raycastTacticalTarget()) {
        this.triggerDropOrStrike(this.tacticalTarget.clone());
      }
    } else if (moved < 10) {
      this.triggerDropOrStrike();
    }
  };

  private handlePointerCancel = (ev: PointerEvent): void => {
    this.activePointers.delete(ev.pointerId);
    if (this.activePointers.size === 0) {
      this.wasMultiTouch = false;
    }
  };

  // --- Public UI API ---

  public setVirtualControl(patch: { turn?: number; throttle?: number; altitude?: number }): void {
    if (patch.turn !== undefined) {
      this.virtualControl.turn = THREE.MathUtils.clamp(patch.turn, -1, 1);
    }
    if (patch.throttle !== undefined) {
      this.virtualControl.throttle = THREE.MathUtils.clamp(patch.throttle, -1, 1);
    }
    if (patch.altitude !== undefined) {
      this.virtualControl.altitude = THREE.MathUtils.clamp(patch.altitude, -1, 1);
    }
  }

  public clearVirtualControls(): void {
    this.virtualControl.turn = 0;
    this.virtualControl.throttle = 0;
    this.virtualControl.altitude = 0;
  }

  public startGame(mode: GameMode): void {
    this.audio.unlock();
    this.audio.playUiClick();
    this.mode = mode;
    this.status = 'playing';
    this.score = 0;
    this.isNewRecord = false;
    this.combo = 1;
    this.comboTimer = 0;
    this.maxCombo = 1;
    this.timeRemaining = TIME_ATTACK_DURATION;
    this.bombsDropped = 0;
    this.killFeed = [];
    this.salvo = null;
    this.cooldowns = { standard: 0, cluster: 0, bunker: 0, carpet: 0 };
    this.buildings.resetAll();
    this.bombs.clearAll();
    this.effects.clearAll();

    this.applyActiveZone(this.activeZone, true);
    this.aircraft.setVisible(true);
    this.aircraft.setReticleVisible(this.cameraMode !== 'tactical');
    this.controls.enabled = this.cameraMode === 'tactical';
    this.emitHud();
  }

  public setPaused(paused: boolean): void {
    if (this.status !== 'playing' && this.status !== 'paused') return;
    this.status = paused ? 'paused' : 'playing';
    this.controls.enabled = !paused && this.cameraMode === 'tactical';
    if (paused) this.clearVirtualControls();
    this.audio.playUiClick();
    this.emitHud();
  }

  public returnToMenu(): void {
    this.audio.playUiClick();
    this.status = 'menu';
    this.clearVirtualControls();
    this.salvo = null;
    this.bombs.clearAll();
    this.aircraft.setVisible(false);
    this.aircraft.setReticleVisible(false);
    this.tacticalMarkerGroup.visible = false;
    this.controls.enabled = false;
    this.emitHud();
  }

  public rebuildCampus(): void {
    this.audio.playUiClick();
    this.buildings.resetAll();
    this.effects.clearAll();
    this.bombs.clearAll();
    this.salvo = null;
    this.combo = 1;
    this.comboTimer = 0;
    this.pushKillFeed('校园已重置重建', 0, 'clear');
    this.emitHud();
  }

  public selectWeapon(weapon: WeaponId): void {
    this.audio.unlock();
    this.selectedWeapon = weapon;
    this.audio.playUiClick();
    this.emitHud();
  }

  public setCameraMode(mode: CameraMode): void {
    this.audio.unlock();
    this.cameraMode = mode;
    this.orbitFocusLerpTarget = null;
    this.audio.playUiClick();
    const isTactical = mode === 'tactical';
    this.tacticalHoverTimer = 0;
    this.controls.enabled = isTactical && this.status === 'playing';
    this.aircraft.setReticleVisible(!isTactical && this.status === 'playing');
    if (isTactical) {
      const zMeta = this.activeZone === 'all' ? null : this.zones.find((z) => z.id === this.activeZone) ?? null;
      const focus = zMeta ? zMeta.focus : [0, 18, -140];
      this.camera.position.set(focus[0] + 220, 380, focus[2] + 340);
      this.controls.target.set(focus[0], focus[1], focus[2]);
      this.controls.update();
    }
    this.emitHud();
  }

  public cycleCameraMode(): void {
    const order: CameraMode[] = ['pilot', 'bombardier', 'tactical'];
    this.setCameraMode(order[(order.indexOf(this.cameraMode) + 1) % order.length]);
  }

  public setTimeOfDay(tod: TimeOfDay): void {
    this.audio.unlock();
    this.timeOfDay = tod;
    this.applyAtmosphere(tod);
    this.audio.playUiClick();
    this.emitHud();
  }

  public cycleTimeOfDay(): void {
    const order: TimeOfDay[] = ['day', 'sunset', 'night'];
    this.setTimeOfDay(order[(order.indexOf(this.timeOfDay) + 1) % order.length]);
  }

  public toggleMute(): void {
    this.audio.unlock();
    this.audio.setMuted(!this.audio.isMuted());
    this.emitHud();
  }

  public focusLandmark(id: string): void {
    this.audio.unlock();
    this.audio.playUiClick();
    if (this.targetLandmarkId === id && this.cameraMode !== 'tactical') {
      this.targetLandmarkId = null;
      this.beaconGroup.visible = false;
      this.emitHud();
      return;
    }
    const meta = this.buildings.getById(id);
    if (!meta) return;
    this.targetLandmarkId = id;
    this.beaconGroup.position.set(meta.center[0], 0, meta.center[2]);
    this.beaconGroup.visible = true;
    if (this.cameraMode === 'tactical') {
      this.orbitFocusLerpTarget = new THREE.Vector3(meta.center[0], 10, meta.center[2]);
    }
    this.emitHud();
  }

  public triggerDropOrStrike(overrideTarget?: THREE.Vector3): void {
    if (this.status !== 'playing') return;
    this.audio.unlock();

    const wId = this.selectedWeapon;
    if (this.cooldowns[wId] > 0) return;

    const cfg = WEAPONS[wId];
    this.cooldowns[wId] = cfg.cooldown;
    this.audio.playBombDrop(wId);

    if (this.cameraMode === 'tactical') {
      const target = overrideTarget ?? this.tacticalTarget.clone();
      this.bombs.spawnTacticalStrike(target, wId, target.y);
      this.bombsDropped += wId === 'carpet' ? cfg.salvoCount ?? 5 : 1;
    } else if (wId === 'carpet' && cfg.salvoCount) {
      this.spawnAircraftBomb('carpet');
      this.salvo = {
        remaining: cfg.salvoCount - 1,
        timer: cfg.salvoInterval ?? 0.13,
        interval: cfg.salvoInterval ?? 0.13,
        weapon: 'carpet',
      };
    } else {
      this.spawnAircraftBomb(wId);
    }
    this.emitHud();
  }

  private spawnAircraftBomb(weapon: WeaponId): void {
    const pos = this.aircraft.getBombSpawnPoint();
    const vel = this.aircraft.getVelocity();
    this.bombs.spawnBomb(pos, vel, weapon, false);
    this.bombsDropped += 1;
  }

  private pushKillFeed(label: string, score: number, kind: KillFeedItem['kind']): void {
    this.killFeed.unshift({
      id: this.nextEventId++,
      label,
      score,
      kind,
      createdAt: performance.now(),
    });
    if (this.killFeed.length > 4) this.killFeed.length = 4;
  }

  private emitFloatingScore(
    worldPos: THREE.Vector3,
    text: string,
    subtext: string | undefined,
    accent: FloatingScoreItem['accent'],
  ): void {
    this.tmpScreenVec.copy(worldPos).project(this.camera);
    if (this.tmpScreenVec.z > 1 || this.tmpScreenVec.z < -1) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const x = (this.tmpScreenVec.x * 0.5 + 0.5) * w;
    const y = (-this.tmpScreenVec.y * 0.5 + 0.5) * h;
    if (x < -40 || x > w + 40 || y < -40 || y > h + 40) return;
    this.callbacks.onFloatingScore({
      id: this.nextEventId++,
      x,
      y,
      text,
      subtext,
      accent,
    });
  }

  private sampleGroundY(x: number, z: number): number {
    if (this.terrainRayTargets.length === 0) return 0;
    this.groundRaycaster.set(new THREE.Vector3(x, 220, z), this.downVec);
    const hits = this.groundRaycaster.intersectObjects(this.terrainRayTargets, false);
    return hits.length > 0 ? Math.max(0, hits[0].point.y) : 0;
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = window.requestAnimationFrame(this.loop);

    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));

    this.fpsAccum += rawDt;
    this.fpsFrames += 1;
    if (this.fpsAccum >= 0.45) {
      this.currentFps = Math.max(1, Math.round(this.fpsFrames / this.fpsAccum));
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    if (this.status === 'loading') {
      this.renderFrame(dt);
      return;
    }

    if (this.status === 'menu') {
      this.attractAngle += dt * 0.1;
      const zMeta = this.activeZone === 'all' ? null : this.zones.find((z) => z.id === this.activeZone) ?? null;
      const focus = zMeta ? zMeta.focus : [0, 18, -140];
      const radius = this.activeZone === 'all' ? 680 : 380;
      this.camera.position.set(
        focus[0] + Math.cos(this.attractAngle) * radius,
        175 + Math.sin(this.attractAngle * 1.8) * 28,
        focus[2] + Math.sin(this.attractAngle) * radius,
      );
      this.camera.lookAt(focus[0], focus[1], focus[2]);
      this.effects.update(dt);
      this.renderFrame(dt);
      return;
    }

    if (this.status === 'playing') {
      this.stepGameplay(dt, now);
    } else {
      this.audio.updateEngineHum(0, false);
    }

    this.effects.update(dt);
    this.buildings.update(dt, this.activeZone);
    this.updateBeacon(dt);
    this.updateCamera(dt);
    if (this.status === 'playing') this.updateTacticalMarker(dt);
    this.renderFrame(dt);

    this.hudEmitTimer += dt;
    if (this.hudEmitTimer >= 0.08) {
      this.hudEmitTimer = 0;
      this.emitHud();
    }
  };

  private stepGameplay(dt: number, now: number): void {
    for (const id of WEAPON_ORDER) {
      if (this.cooldowns[id] > 0) this.cooldowns[id] = Math.max(0, this.cooldowns[id] - dt);
    }

    if (this.salvo) {
      this.salvo.timer -= dt;
      if (this.salvo.timer <= 0 && this.salvo.remaining > 0) {
        this.spawnAircraftBomb(this.salvo.weapon);
        this.salvo.remaining -= 1;
        this.salvo.timer = this.salvo.interval;
        if (this.salvo.remaining <= 0) this.salvo = null;
      }
    }

    if (this.comboTimer > 0) {
      this.comboTimer = Math.max(0, this.comboTimer - dt);
      if (this.comboTimer === 0) this.combo = 1;
    }

    this.killFeed = this.killFeed.filter((item) => now - item.createdAt < 3400);

    if (this.mode === 'time-attack') {
      this.timeRemaining = Math.max(0, this.timeRemaining - dt);
      if (this.timeRemaining <= 0) {
        this.finishGame();
        return;
      }
    }

    const input: FlightInput = {
      throttleUp: this.keys.has('KeyW') || this.keys.has('ArrowUp'),
      throttleDown: this.keys.has('KeyS') || this.keys.has('ArrowDown'),
      turnLeft: this.keys.has('KeyA') || this.keys.has('ArrowLeft'),
      turnRight: this.keys.has('KeyD') || this.keys.has('ArrowRight'),
      climb: this.keys.has('KeyQ') || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
      descend: this.keys.has('KeyE') || this.keys.has('ControlLeft') || this.keys.has('ControlRight'),
      turnAxis: this.virtualControl.turn,
      throttleAxis: this.virtualControl.throttle,
      altitudeAxis: this.virtualControl.altitude,
    };
    const flyActive = this.cameraMode !== 'tactical';

    // Throttle ground sampling to ~20 Hz using BVH raycaster
    this.groundSampleTimer -= dt;
    if (this.groundSampleTimer <= 0 && flyActive) {
      this.groundSampleTimer = 0.05;
      const ccip = this.aircraft.getCcipPoint();
      this.cachedGroundY = this.sampleGroundY(ccip.x, ccip.z);
    }
    this.aircraft.update(dt, input, this.bounds, this.selectedWeapon, this.cachedGroundY, flyActive);
    this.aircraft.setReticleVisible(flyActive);
    this.audio.updateEngineHum(this.aircraft.getSpeedRatio(), flyActive);

    // Update falling bombs
    this.bombs.update(
      dt,
      this.activeCombinedRayTargets,
      (splitPos) => {
        this.audio.playClusterSplit();
        this.effects.spawnExplosion(splitPos, 8, 0.55, false);
      },
      (impact) => {
        this.effects.spawnExplosion(impact.pos, impact.blastRadius, impact.intensity);
        this.audio.playExplosion(impact.intensity);
        this.shakeTrauma = Math.min(1.0, this.shakeTrauma + 0.25 * impact.intensity);

        const hits = this.buildings.applyExplosion(
          this.activeZone,
          impact.pos,
          impact.blastRadius,
          impact.damage,
          (smokePos, scale) => this.effects.addPersistentSmoke(smokePos, scale),
          (burstPos, r) => {
            this.effects.spawnExplosion(burstPos, r, 1.75, false);
            this.audio.playExplosion(1.65);
            this.shakeTrauma = Math.min(1.0, this.shakeTrauma + 0.42);
          },
        );

        for (const h of hits) {
          const hitPts = Math.round(h.damage * 2.2 * this.combo);
          this.score += hitPts;
          if (h.destroyedNow) {
            this.combo = Math.min(MAX_COMBO, this.combo + 1);
            this.maxCombo = Math.max(this.maxCombo, this.combo);
            this.comboTimer = COMBO_WINDOW_SEC;
            const bonus = Math.round(h.landmark.meta.score * this.combo);
            this.score += bonus;
            this.audio.playLandmarkDestroyed(this.combo);
            this.callbacks.onHitFeedback?.({
              id: this.nextEventId++, kind: 'kill', landmarkId: h.landmark.meta.id, label: h.landmark.meta.name,
              score: bonus, combo: this.combo, isCore: h.landmark.meta.category === 'core',
              createdAt: performance.now(),
            });
            this.pushKillFeed(`${h.landmark.meta.name} 已摧毁`, bonus, 'destroy');
            this.emitFloatingScore(h.worldPos, `+${bonus}`, `${h.landmark.meta.name} 已摧毁`, 'red');

            if (this.targetLandmarkId === h.landmark.meta.id) {
              this.targetLandmarkId = null;
              this.beaconGroup.visible = false;
            }
          } else {
            this.comboTimer = Math.max(this.comboTimer, COMBO_WINDOW_SEC * 0.75);
            this.audio.playHitMarker();
            this.callbacks.onHitFeedback?.({
              id: this.nextEventId++, kind: 'hit', score: hitPts, combo: this.combo,
              createdAt: performance.now(),
            });
            this.emitFloatingScore(h.worldPos, `+${hitPts}`, undefined, 'amber');
          }
        }

        if (this.score > this.highScore) {
          this.highScore = this.score;
          this.isNewRecord = true;
          try {
            window.localStorage.setItem(HIGH_SCORE_KEY, String(this.highScore));
          } catch {
            // Ignore storage errors
          }
        }

        if (
          hits.some((h) => h.destroyedNow) &&
          this.buildings.getDestroyedCount(this.activeZone) === this.buildings.getTotalCount(this.activeZone) &&
          this.buildings.getTotalCount(this.activeZone) > 0
        ) {
          this.pushKillFeed('当前区域地标已全部清空', 2500, 'clear');
          this.score += 2500;
          if (this.score > this.highScore) {
            this.highScore = this.score;
            this.isNewRecord = true;
          }
          if (this.mode === 'time-attack') {
            this.finishGame();
          }
        }
      },
    );
  }

  private finishGame(): void {
    this.status = 'gameover';
    this.clearVirtualControls();
    this.audio.updateEngineHum(0, false);
    if (this.score >= this.highScore && this.score > 0) {
      this.highScore = this.score;
      try {
        window.localStorage.setItem(HIGH_SCORE_KEY, String(this.highScore));
      } catch {
        // Ignore storage errors
      }
    }
    this.emitHud();
  }

  private updateBeacon(dt: number): void {
    if (!this.beaconGroup.visible) return;
    this.beaconRing.rotation.z += dt * 1.4;
    this.beaconRing.scale.setScalar(1 + Math.sin(performance.now() * 0.005) * 0.14);
  }

  private updateTacticalMarker(dt: number): void {
    // Throttled Tactical raycast hover ring (dedicated far=3200 raycaster!)
    if (this.cameraMode === 'tactical') {
      this.tacticalHoverTimer -= dt;
      if (this.tacticalHoverTimer <= 0) {
        this.tacticalHoverTimer = 0.04;
        this.raycastTacticalTarget();
      }
      this.tacticalMarkerGroup.visible = this.tacticalHoverValid;
      if (this.tacticalHoverValid) {
        const w = WEAPONS[this.selectedWeapon];
        this.tacticalMarkerGroup.position.copy(this.tacticalTarget);
        this.tacticalMarkerGroup.position.y += 0.8;
        this.tacticalOuter.scale.setScalar(getReticleRadius(w));
        this.tacticalOuter.material.color.set(w.color);
      }
    } else {
      this.tacticalMarkerGroup.visible = false;
    }
  }

  private moveTacticalCamera(dt: number): void {
    const held = (code: string, arrow: string) => Number(this.keys.has(code) || this.keys.has(arrow));
    const forward = held('KeyW', 'ArrowUp') - held('KeyS', 'ArrowDown');
    const right = held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft');
    const zoom = Number(this.keys.has('KeyQ')) - Number(this.keys.has('KeyE'));
    if (!forward && !right && !zoom) return;
    this.orbitFocusLerpTarget = null;

    const { position } = this.camera;
    const { target, minDistance, maxDistance } = this.controls;
    const dist = position.distanceTo(target);
    const step = Math.max(140, dist * 0.85) * dt;
    const yaw = this.controls.getAzimuthalAngle();
    const scale = step / Math.max(1, Math.hypot(forward, right));
    const dx = (right * Math.cos(yaw) - forward * Math.sin(yaw)) * scale;
    const dz = (-right * Math.sin(yaw) - forward * Math.cos(yaw)) * scale;
    const { minX, maxX, minZ, maxZ } = this.bounds;
    // Ease off only when heading out of bounds, so returning stays responsive.
    const ease = (v: number, delta: number, min: number, max: number) =>
      delta * THREE.MathUtils.clamp(((delta > 0 ? max - v : v - min) + 100) / 85, 0, 1);
    const shift = this.viewDirection.set(ease(target.x, dx, minX, maxX), 0, ease(target.z, dz, minZ, maxZ));
    target.add(shift);
    position.add(shift);
    if (zoom) {
      const distance = THREE.MathUtils.clamp(dist + zoom * step * 0.65, minDistance, maxDistance);
      position.sub(target).setLength(distance).add(target);
    }
  }

  private updateCamera(dt: number): void {
    if (this.shakeTrauma > 0) {
      this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 1.45);
    }
    const shakeAmt = this.shakeTrauma * this.shakeTrauma * 5.0;
    const sx = (Math.random() - 0.5) * shakeAmt;
    const sy = (Math.random() - 0.5) * shakeAmt;

    if (this.cameraMode === 'tactical') {
      if (this.status === 'playing') this.moveTacticalCamera(dt);
      if (this.orbitFocusLerpTarget) {
        this.controls.target.lerp(this.orbitFocusLerpTarget, Math.min(1, dt * 4.5));
        if (this.controls.target.distanceTo(this.orbitFocusLerpTarget) < 2.0) {
          this.orbitFocusLerpTarget = null;
        }
      }
      this.controls.update();
      return;
    }

    const pos = this.aircraft.getPosition();
    const fwd = this.aircraft.getForwardVector();
    const ccip = this.aircraft.getCcipPoint();

    if (this.cameraMode === 'pilot') {
      this.desiredCamPos.set(pos.x - fwd.x * 68, pos.y + 30, pos.z - fwd.z * 68);
      this.desiredCamLook.set(pos.x + fwd.x * 115, pos.y - 36, pos.z + fwd.z * 115);
      const targetFov = 54 + this.aircraft.getSpeedRatio() * 14;
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 4));
      this.camera.updateProjectionMatrix();
    } else {
      this.desiredCamPos.set(pos.x - fwd.x * 18, pos.y - 4, pos.z - fwd.z * 18);
      this.desiredCamLook.copy(ccip);
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 48, Math.min(1, dt * 5));
      this.camera.updateProjectionMatrix();
    }

    const damp = Math.min(1, dt * 6.5);
    this.camPos.lerp(this.desiredCamPos, damp);
    this.camLook.lerp(this.desiredCamLook, damp);
    this.camera.position.set(this.camPos.x + sx, this.camPos.y + sy, this.camPos.z);
    this.camera.lookAt(this.camLook);
  }

  private emitHud(): void {
    const pos = this.aircraft.getPosition();
    this.callbacks.onHudUpdate({
      status: this.status,
      mode: this.mode,
      cameraMode: this.cameraMode,
      timeOfDay: this.timeOfDay,
      activeZone: this.activeZone,
      zoneLoading: this.zoneLoading,
      loadingZone: this.loadingZone,
      zoneLoadProgress: this.zoneLoadProgress,
      zones: this.zones,
      muted: this.audio.isMuted(),
      score: this.score,
      highScore: this.highScore,
      isNewRecord: this.isNewRecord,
      combo: this.combo,
      comboTimer: this.comboTimer,
      maxCombo: this.maxCombo,
      timeRemaining: this.timeRemaining,
      bombsDropped: this.bombsDropped,
      destroyedCount: this.buildings.getDestroyedCount(this.activeZone),
      totalLandmarks: this.buildings.getTotalCount(this.activeZone),
      selectedWeapon: this.selectedWeapon,
      cooldowns: { ...this.cooldowns },
      altitude: Math.round(this.aircraft.getAltitude()),
      speed: Math.round(this.aircraft.getSpeed()),
      headingDeg: this.aircraft.getHeadingDeg(),
      fps: this.currentFps,
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      aircraftX: pos.x,
      aircraftZ: pos.z,
      targetLandmarkId: this.targetLandmarkId,
      bounds: this.bounds,
      landmarks: this.buildings.getStates(this.activeZone),
      killFeed: [...this.killFeed],
    });
  }

  public dispose(): void {
    this.disposed = true;
    window.cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.clearKeys);

    const dom = this.renderer.domElement;
    dom.removeEventListener('pointermove', this.handlePointerMove);
    dom.removeEventListener('pointerdown', this.handlePointerDown);
    dom.removeEventListener('pointerup', this.handlePointerUp);
    dom.removeEventListener('pointercancel', this.handlePointerCancel);

    this.clearZoneTrees();
    this.treeTrunkGeo.dispose();
    this.treeCrownGeo.dispose();
    this.treeTrunkMat.dispose();
    this.treeCrownMat.dispose();
    this.warmupRT.dispose();
    this.buildings.dispose();
    this.sunLight.shadow.dispose();
    this.clouds.dispose();
    for (const obj of [this.sky, this.clouds, this.stars]) {
      obj.geometry.dispose();
      obj.material.dispose();
    }
    for (const group of [this.baseGroup, this.tacticalMarkerGroup, this.beaconGroup]) {
      group.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        obj.geometry.disposeBoundsTree?.();
        obj.geometry.dispose();
        obj.material.dispose();
      });
    }
    this.grass.dispose();
    this.asphalt.dispose();
    this.waterNormal.dispose();
    this.dayHdr?.dispose();
    this.envRenderTarget?.dispose();
    this.pmrem.dispose();
    this.dracoLoader.dispose();
    this.controls.dispose();
    this.aircraft.dispose();
    this.bombs.dispose();
    this.effects.dispose();
    this.audio.dispose();
    this.renderer.dispose();
    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
  }
}
