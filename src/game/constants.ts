import type { CampusBounds, WeaponConfig, WeaponId } from './types';

export const WEAPON_ORDER: WeaponId[] = ['standard', 'cluster', 'bunker', 'carpet'];

export const WEAPONS: Record<WeaponId, WeaponConfig> = {
  standard: {
    id: 'standard',
    hotkey: '1',
    name: '蹦蹦炸弹',
    shortName: '蹦蹦',
    description: '快速装填，精准打击 11 米内的目标',
    cooldown: 0.42,
    blastRadius: 11,
    damage: 48,
    submunitions: 1,
    color: '#f59e0b',
  },
  cluster: {
    id: 'cluster',
    hotkey: '2',
    name: '分裂蹦蹦弹',
    shortName: '诡雷',
    description: '空中分裂为 7 枚四叶草诡雷',
    cooldown: 2.2,
    blastRadius: 9,
    damage: 28,
    submunitions: 7,
    splitAltitude: 62,
    color: '#fb923c',
  },
  bunker: {
    id: 'bunker',
    hotkey: '3',
    name: '特大蹦蹦弹',
    shortName: '特大',
    description: '金色光环标记，专攻核心地标',
    cooldown: 3.0,
    blastRadius: 20,
    damage: 135,
    submunitions: 1,
    color: '#ef4444',
  },
  carpet: {
    id: 'carpet',
    hotkey: '4',
    name: '蹦蹦齐射',
    shortName: '齐射',
    description: '沿航线连续投下 5 枚蹦蹦炸弹',
    cooldown: 6.0,
    blastRadius: 13,
    damage: 54,
    submunitions: 1,
    salvoCount: 5,
    salvoInterval: 0.13,
    color: '#eab308',
  },
};

export function getReticleRadius(weapon: WeaponConfig): number {
  return weapon.blastRadius * (weapon.id === 'cluster' ? 1.4 : 1);
}

export const TIME_ATTACK_DURATION = 90;
export const COMBO_WINDOW_SEC = 30;
export const MAX_COMBO = 5;
export const GRAVITY = 94;
export const HIGH_SCORE_KEY = 'boom-fzu-highscore-v1';

export const DEFAULT_BOUNDS: CampusBounds = {
  minX: -1250,
  maxX: 850,
  minZ: -1250,
  maxZ: 680,
  maxHeight: 110,
};

export const FLIGHT_LIMITS = {
  minSpeed: 50,
  cruiseSpeed: 98,
  maxSpeed: 185,
  accel: 120,
  turnRate: 1.18,
  climbRate: 68,
  minAlt: 58,
  maxAlt: 280,
  defaultAlt: 138,
};

export const CATEGORY_LABELS: Record<string, string> = {
  core: '核心',
  academic: '教学',
  landmark: '地标',
  sports: '体育',
  dorm: '生活',
};
