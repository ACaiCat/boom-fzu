export type GameStatus = 'loading' | 'menu' | 'playing' | 'paused' | 'gameover';

export type GameMode = 'time-attack' | 'free-play';

export type CameraMode = 'pilot' | 'bombardier' | 'tactical';

export type TimeOfDay = 'day' | 'sunset' | 'night';

export type WeaponId = 'standard' | 'cluster' | 'bunker' | 'carpet';

export type ZoneId = 'center' | 'academic' | 'west_lake' | 'dorms';

export type ZoneSelection = ZoneId | 'all';

export type LandmarkCategory = 'core' | 'academic' | 'landmark' | 'sports' | 'dorm';

export interface WeaponConfig {
  id: WeaponId;
  hotkey: string;
  name: string;
  shortName: string;
  description: string;
  cooldown: number;
  blastRadius: number;
  damage: number;
  submunitions: number;
  splitAltitude?: number;
  salvoCount?: number;
  salvoInterval?: number;
  color: string;
}

export interface CampusBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  maxHeight: number;
}

export interface ChunkSpec {
  prefix: string;
  count: number;
  chunkSize: number;
  ext?: string;
  pad?: number;
}

export interface ZoneMeta {
  id: ZoneId;
  name: string;
  subtitle: string;
  glb: string;
  bytes: number;
  tris: number;
  landmarkCount: number;
  bounds: CampusBounds;
  chunks?: ChunkSpec;
  /** [x, y, z, yaw] in Three.js +Y up coordinates */
  spawn: [number, number, number, number];
  /** [x, y, z] focus point for camera and shadow frustum */
  focus: [number, number, number];
}

export interface LandmarkMeta {
  id: string;
  zoneId: ZoneId;
  name: string;
  category: LandmarkCategory;
  hp: number;
  score: number;
  pivot: [number, number, number];
  center: [number, number, number];
  size: [number, number, number];
  radius: number;
  polys: number;
  tris: number;
  rawPolys: number;
}

export interface CampusManifest {
  source: {
    name: string;
    url: string;
    blenderVersion: string;
    exportedAt: string;
  };
  skyHdr?: string | null;
  skyHdrChunks?: ChunkSpec;
  skyHdrBytes?: number;
  terrain: {
    glb: string;
    bytes: number;
    tris: number;
    chunks?: ChunkSpec;
  };
  bounds: CampusBounds;
  zones: ZoneMeta[];
  stats: {
    landmarkCount: number;
    landmarkTris: number;
    terrainTris: number;
    treeCount: number;
    landmarksGlbBytes: number;
    terrainGlbBytes: number;
  };
  landmarks: LandmarkMeta[];
  /** Each entry: [x, groundY, z, radius, height] in Three.js +Y up coordinates */
  trees: [number, number, number, number, number][];
}

export interface LandmarkState {
  id: string;
  zoneId: ZoneId;
  name: string;
  category: LandmarkCategory;
  hp: number;
  maxHp: number;
  score: number;
  destroyed: boolean;
  center: [number, number, number];
  size: [number, number, number];
  radius: number;
}

export interface KillFeedItem {
  id: number;
  label: string;
  score: number;
  kind: 'destroy' | 'combo' | 'clear';
  createdAt: number;
}

export interface FloatingScoreItem {
  id: number;
  x: number;
  y: number;
  text: string;
  subtext?: string;
  accent: 'amber' | 'red' | 'sky';
}

export interface HitFeedbackEvent {
  id: number;
  kind: 'hit' | 'kill';
  landmarkId?: string;
  label?: string;
  score?: number;
  combo: number;
  isCore?: boolean;
  createdAt: number;
}

export interface LoadingProgress {
  percent: number;
  stage: string;
  detail?: string;
}

export interface HudSnapshot {
  status: GameStatus;
  mode: GameMode;
  cameraMode: CameraMode;
  timeOfDay: TimeOfDay;
  activeZone: ZoneSelection;
  zoneLoading: boolean;
  loadingZone: ZoneSelection | null;
  zoneLoadProgress: number;
  zones: ZoneMeta[];
  muted: boolean;
  score: number;
  highScore: number;
  isNewRecord: boolean;
  combo: number;
  comboTimer: number;
  maxCombo: number;
  timeRemaining: number;
  bombsDropped: number;
  destroyedCount: number;
  totalLandmarks: number;
  selectedWeapon: WeaponId;
  cooldowns: Record<WeaponId, number>;
  altitude: number;
  speed: number;
  headingDeg: number;
  fps: number;
  drawCalls: number;
  triangles: number;
  aircraftX: number;
  aircraftZ: number;
  targetLandmarkId: string | null;
  bounds: CampusBounds;
  landmarks: LandmarkState[];
  killFeed: KillFeedItem[];
}
