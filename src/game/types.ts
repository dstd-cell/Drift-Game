export type GameScreen = 'title' | 'playing' | 'paused' | 'challenge_complete';
export type GameMode = 'free' | 'challenge';
export type CameraMode = 'chase' | 'orbit';
export type GraphicsQuality = 'low' | 'medium' | 'high';
export type TouchControlsMode = 'auto' | 'on' | 'off';

export const SILVIA_MODEL_URL =
  'https://raw.githubusercontent.com/dstd-cell/drift-racing-assets/main/cars/nissan_silvia_s15_custom.glb';
export const SILVIA_MODEL_VERSION = '1.0.0';

export type ModelLoadStage =
  | 'IDLE'
  | 'DOWNLOADING MODEL'
  | 'VALIDATING MODEL'
  | 'PARSING 3D ASSET'
  | 'PREPARING VEHICLE'
  | 'MODEL READY'
  | 'ERROR';

export type CacheLookupStatus =
  | 'pending'
  | 'hit'
  | 'miss'
  | 'corrupted'
  | 'bypassed'
  | 'unavailable';

export interface AssetDiagnostics {
  url: string;
  version: string;
  cacheKey: string;
  stage: ModelLoadStage;
  cacheStatus: CacheLookupStatus;
  downloadedBytes: number;
  expectedBytes: number | null;
  progressPercent: number | null;
  downloadDurationMs: number | null;
  parseDurationMs: number | null;
  initDurationMs: number | null;
  attempt: number;
  maxRetries: number;
  lastError: string | null;
  errorHistory: string[];
  validationMessage: string | null;
  initStatus: 'pending' | 'fallback_active' | 'external_active' | 'failed';
  isLowMemoryDevice: boolean;
  glbMeshCount: number | null;
  glbMaterialCount: number | null;
  updatedAt: number;
}

export interface ModelLoadStatus {
  state: 'loading' | 'loaded' | 'error';
  stage: ModelLoadStage;
  progressPercent: number | null; // null = indeterminate (unknown total size)
  downloadedBytes: number;
  expectedBytes: number | null;
  message?: string;
  diagnostics: AssetDiagnostics;
}

export interface CarPreset {
  id: string;
  name: string;
  subtitle: string;
  bodyColor: string;
  accentColor: string;
  caliperColor: string;
  rimColor: string;
  wingStyle: 'gt' | 'ducktail' | 'twin' | 'none';
  power: number; // 0..100 stat display
  handling: number; // 0..100 stat display
  driftBalance: number; // 0..100 stat display
  // Physics multipliers
  accelForce: number;
  maxSpeed: number; // m/s
  gripFactor: number;
  driftFactor: number;
  mass: number;
}

export const CAR_PRESETS: CarPreset[] = [
  {
    id: 'apex_rs',
    name: 'RS-88 APEX',
    subtitle: 'Turbo Inline-6 · Balanced',
    bodyColor: '#dc2626',
    accentColor: '#111827',
    caliperColor: '#fbbf24',
    rimColor: '#e5e7eb',
    wingStyle: 'gt',
    power: 84,
    handling: 86,
    driftBalance: 90,
    accelForce: 28.5,
    maxSpeed: 54,
    gripFactor: 1.0,
    driftFactor: 1.0,
    mass: 1260,
  },
  {
    id: 'touge_s15',
    name: 'SR-15 TOUGE',
    subtitle: 'Light Coupe · Nimble',
    bodyColor: '#2563eb',
    accentColor: '#0f172a',
    caliperColor: '#ef4444',
    rimColor: '#cbd5e1',
    wingStyle: 'ducktail',
    power: 78,
    handling: 94,
    driftBalance: 92,
    accelForce: 27.5,
    maxSpeed: 52,
    gripFactor: 1.05,
    driftFactor: 1.06,
    mass: 1180,
  },
  {
    id: 'kuro_gtr',
    name: 'GT-R9 KURO',
    subtitle: 'Twin-Turbo V6 · High Speed',
    bodyColor: '#1e242b',
    accentColor: '#ef4444',
    caliperColor: '#ef4444',
    rimColor: '#d4d4d8',
    wingStyle: 'twin',
    power: 96,
    handling: 82,
    driftBalance: 84,
    accelForce: 31.0,
    maxSpeed: 58,
    gripFactor: 1.08,
    driftFactor: 0.96,
    mass: 1380,
  },
  {
    id: 'sunburst_z',
    name: 'ZR-35 SOL',
    subtitle: 'NA V6 · Long Angle Slide',
    bodyColor: '#f59e0b',
    accentColor: '#18181b',
    caliperColor: '#111827',
    rimColor: '#f3f4f6',
    wingStyle: 'gt',
    power: 88,
    handling: 88,
    driftBalance: 96,
    accelForce: 29.5,
    maxSpeed: 55,
    gripFactor: 0.95,
    driftFactor: 1.12,
    mass: 1290,
  },
];

export interface GameSettings {
  graphicsQuality: GraphicsQuality;
  audioMuted: boolean;
  audioVolume: number; // 0..1
  touchControls: TouchControlsMode;
  steeringSensitivity: number; // 0.6..1.5
}

export interface InputState {
  throttle: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  handbrake: boolean;
}

export interface MinimapPoint {
  x: number; // normalized 0..100
  y: number; // normalized 0..100
}

export interface TrackMinimapData {
  points: MinimapPoint[];
  startPoint: MinimapPoint;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

export interface HudTelemetry {
  speedKmh: number;
  rpm: number;
  maxRpm: number;
  gear: number; // -1 = R, 0 = N, 1..6
  totalScore: number;
  currentDriftScore: number;
  comboMultiplier: number;
  comboTimerRatio: number; // 0..1
  driftAngleDeg: number;
  isDrifting: boolean;
  bestScore: number;
  lap: number;
  totalLaps: number;
  lapTimeSec: number;
  bestLapSec: number | null;
  challengeTimeLeftSec: number;
  challengeTargetScore: number;
  maxCombo: number;
  lastBankedPopup: { amount: number; id: number; lost?: boolean } | null;
  cameraMode: CameraMode;
  offTrack: boolean;
  wrongWay: boolean;
  carNormX: number; // 0..100 minimap coord
  carNormY: number; // 0..100 minimap coord
  carYawRad: number;
  brakeActive: boolean;
  handbrakeActive: boolean;
  steerAngleNorm: number; // -1..1
}

export interface ChallengeSummary {
  totalScore: number;
  bestScore: number;
  isNewBest: boolean;
  maxCombo: number;
  lapsCompleted: number;
  bestLapSec: number | null;
  rank: 'S' | 'A' | 'B' | 'C';
  passed: boolean;
}
