export type GamePhase = 'title' | 'playing' | 'paused' | 'gameover';
export type GameMode = 'single' | 'split2p' | 'online';
export type TrackId = 'coastal' | 'alpine' | 'canyon' | 'twilight';
export type CarChassis = 'valkyrie' | 'stradale' | 'prototype' | 'monza' | 'gt3';
export type WingStyle = 'street' | 'gt' | 'endurance';
export type WheelFinish = 'obsidian' | 'platinum' | 'bronze' | 'gold';
export type LiveryStyle = 'clean' | 'center' | 'twin' | 'side';
export type BotArchetype = 'apex' | 'latebraker' | 'blocker' | 'drifter';
export type CameraMode = 'chase' | 'low' | 'hood' | 'orbit';
export type SurfaceType = 'asphalt' | 'curb' | 'wet' | 'offroad';
export type AeroMode = 'NORMAL' | 'DRS' | 'AIRBRAKE';
export type SectorStatus = 'purple' | 'green' | 'amber' | null;

export interface CarCustomization {
  chassis: CarChassis;
  paintColor: string;
  flakeColor: string;
  flakeIntensity: number; // 0..1
  pearlColor: string;
  pearlStrength: number; // 0..1
  wheelFinish: WheelFinish;
  caliperColor: string;
  wingStyle: WingStyle;
  liveryStyle: LiveryStyle;
  liveryColor: string;
  number: string;
}

export type GraphicsPreset = 'ultra' | 'balanced' | 'low' | 'fast' | 'custom';
export type ShadowQuality = 'off' | 'medium' | 'high';
export type SunlightStyle = 'soft' | 'hard';

export interface GraphicsSettings {
  preset: GraphicsPreset;
  resolutionScale: number; // 0.5..1.0
  postProcessing: boolean;
  shadowQuality: ShadowQuality;
  reducedParticles: boolean;
  autoOptimize: boolean;
  clearcoatFlakes: boolean;
  dynamicReflections: boolean;
  parallaxOcclusion: boolean;
  leafTranslucency: boolean;
  cascadedShadows: boolean;
  rippleSimulation: boolean;
  volumetricSmoke: boolean;
  heatHaze: boolean;
  godRays: boolean;
  motionBlur: boolean;
  ambientOcclusion: boolean;
  emissiveBloom: boolean;
  atmosphericScattering: boolean;
  lightingEnabled: boolean;
  sunlightStyle: SunlightStyle;
}

export const GRAPHICS_PRESETS: Record<'ultra' | 'balanced' | 'low' | 'fast', GraphicsSettings> = {
  ultra: {
    preset: 'ultra',
    resolutionScale: 1.0,
    postProcessing: true,
    shadowQuality: 'high',
    reducedParticles: false,
    autoOptimize: false,
    clearcoatFlakes: true,
    dynamicReflections: true,
    parallaxOcclusion: true,
    leafTranslucency: true,
    cascadedShadows: true,
    rippleSimulation: true,
    volumetricSmoke: true,
    heatHaze: false,
    godRays: true,
    motionBlur: false,
    ambientOcclusion: true,
    emissiveBloom: true,
    atmosphericScattering: true,
    lightingEnabled: true,
    sunlightStyle: 'soft',
  },
  balanced: {
    preset: 'balanced',
    resolutionScale: 0.9,
    postProcessing: true,
    shadowQuality: 'medium',
    reducedParticles: false,
    autoOptimize: false,
    clearcoatFlakes: true,
    dynamicReflections: true,
    parallaxOcclusion: true,
    leafTranslucency: true,
    cascadedShadows: true,
    rippleSimulation: true,
    volumetricSmoke: true,
    heatHaze: false,
    godRays: true,
    motionBlur: false,
    ambientOcclusion: true,
    emissiveBloom: true,
    atmosphericScattering: true,
    lightingEnabled: true,
    sunlightStyle: 'soft',
  },
  low: {
    preset: 'low',
    resolutionScale: 0.75,
    postProcessing: false,
    shadowQuality: 'off',
    reducedParticles: true,
    autoOptimize: false,
    clearcoatFlakes: false,
    dynamicReflections: false,
    parallaxOcclusion: false,
    leafTranslucency: false,
    cascadedShadows: false,
    rippleSimulation: false,
    volumetricSmoke: false,
    heatHaze: false,
    godRays: false,
    motionBlur: false,
    ambientOcclusion: false,
    emissiveBloom: false,
    atmosphericScattering: false,
    lightingEnabled: true,
    sunlightStyle: 'soft',
  },
  fast: {
    preset: 'fast',
    resolutionScale: 0.55,
    postProcessing: false,
    shadowQuality: 'off',
    reducedParticles: true,
    autoOptimize: false,
    clearcoatFlakes: false,
    dynamicReflections: false,
    parallaxOcclusion: false,
    leafTranslucency: false,
    cascadedShadows: false,
    rippleSimulation: false,
    volumetricSmoke: false,
    heatHaze: false,
    godRays: false,
    motionBlur: false,
    ambientOcclusion: false,
    emissiveBloom: false,
    atmosphericScattering: false,
    lightingEnabled: false,
    sunlightStyle: 'soft',
  },
};

export const GRAPHICS_PRESET_META: Array<{
  id: 'ultra' | 'balanced' | 'low' | 'fast';
  label: string;
  shortLabel: string;
  desc: string;
}> = [
  { id: 'ultra', label: 'Ultra', shortLabel: 'Ultra', desc: 'Full shaders, SSR, bloom & 2048px shadows' },
  { id: 'balanced', label: 'Balanced', shortLabel: 'Balanced', desc: '85% scale, 1024px shadows, lighter FX' },
  { id: 'low', label: 'Low-End PC', shortLabel: 'Low-End', desc: '70% scale, fast forward render, max FPS' },
  { id: 'fast', label: 'Fast Mode', shortLabel: 'Fast Mode', desc: 'Turns off all laggy FX, lighting, shadows, grass & particles' },
];

export const DEFAULT_GRAPHICS: GraphicsSettings = GRAPHICS_PRESETS.ultra;

export const PAINT_PRESETS: Array<{
  name: string;
  paintColor: string;
  flakeColor: string;
  pearlColor: string;
  flakeIntensity: number;
  pearlStrength: number;
}> = [
  { name: 'Rosso Corsa', paintColor: '#b91c1c', flakeColor: '#ff9e66', pearlColor: '#ef4444', flakeIntensity: 0.72, pearlStrength: 0.45 },
  { name: 'Solar Amber', paintColor: '#d97706', flakeColor: '#fef08a', pearlColor: '#f97316', flakeIntensity: 0.8, pearlStrength: 0.55 },
  { name: 'Riviera Cobalt', paintColor: '#1d4ed8', flakeColor: '#93c5fd', pearlColor: '#06b6d4', flakeIntensity: 0.85, pearlStrength: 0.65 },
  { name: 'British Emerald', paintColor: '#065f46', flakeColor: '#6ee7b7', pearlColor: '#10b981', flakeIntensity: 0.75, pearlStrength: 0.55 },
  { name: 'Titanium Chalk', paintColor: '#cbd5e1', flakeColor: '#f8fafc', pearlColor: '#94a3b8', flakeIntensity: 0.55, pearlStrength: 0.35 },
  { name: 'Obsidian Violet', paintColor: '#2e1065', flakeColor: '#c084fc', pearlColor: '#38bdf8', flakeIntensity: 0.9, pearlStrength: 0.8 },
  { name: 'Burnt Copper', paintColor: '#9a3412', flakeColor: '#fdba74', pearlColor: '#f59e0b', flakeIntensity: 0.78, pearlStrength: 0.6 },
  { name: 'Stealth Graphite', paintColor: '#1f2937', flakeColor: '#9ca3af', pearlColor: '#64748b', flakeIntensity: 0.5, pearlStrength: 0.25 },
];

export const DEFAULT_P1_CAR: CarCustomization = {
  chassis: 'valkyrie',
  paintColor: '#b91c1c',
  flakeColor: '#ff9e66',
  flakeIntensity: 0.75,
  pearlColor: '#f59e0b',
  pearlStrength: 0.45,
  wheelFinish: 'bronze',
  caliperColor: '#f59e0b',
  wingStyle: 'gt',
  liveryStyle: 'center',
  liveryColor: '#f8fafc',
  number: '07',
};

export const DEFAULT_P2_CAR: CarCustomization = {
  chassis: 'stradale',
  paintColor: '#1d4ed8',
  flakeColor: '#93c5fd',
  flakeIntensity: 0.82,
  pearlColor: '#06b6d4',
  pearlStrength: 0.6,
  wheelFinish: 'platinum',
  caliperColor: '#ef4444',
  wingStyle: 'gt',
  liveryStyle: 'twin',
  liveryColor: '#f59e0b',
  number: '21',
};

export interface ChassisStats {
  name: string;
  tagline: string;
  maxSpeedMs: number;
  engineForce: number;
  grip: number;
  downforce: number;
  mass: number;
  brakeForce: number;
  length: number;
  width: number;
  stats: { speed: number; grip: number; accel: number; aero: number };
}

export const CHASSIS_SPECS: Record<CarChassis, ChassisStats> = {
  valkyrie: {
    name: 'Valkyrie GT',
    tagline: 'Mid-Engine Hypercar',
    maxSpeedMs: 88, // ~317 km/h
    engineForce: 15800,
    grip: 1.16,
    downforce: 2.3,
    mass: 1280,
    brakeForce: 22500,
    length: 4.55,
    width: 2.02,
    stats: { speed: 94, grip: 88, accel: 92, aero: 86 },
  },
  stradale: {
    name: 'Stradale RS',
    tagline: 'Widebody Track Coupe',
    maxSpeedMs: 84, // ~302 km/h
    engineForce: 16200,
    grip: 1.22,
    downforce: 2.0,
    mass: 1320,
    brakeForce: 23500,
    length: 4.42,
    width: 2.08,
    stats: { speed: 86, grip: 94, accel: 95, aero: 80 },
  },
  prototype: {
    name: 'Apex LMP',
    tagline: 'Endurance Aero Spec',
    maxSpeedMs: 92, // ~331 km/h
    engineForce: 15200,
    grip: 1.28,
    downforce: 3.1,
    mass: 1180,
    brakeForce: 24500,
    length: 4.78,
    width: 2.04,
    stats: { speed: 98, grip: 96, accel: 89, aero: 99 },
  },
  monza: {
    name: 'Monza SP2',
    tagline: 'Open-Cockpit V12 Speedster',
    maxSpeedMs: 89, // ~320 km/h
    engineForce: 16600,
    grip: 1.14,
    downforce: 1.75,
    mass: 1210,
    brakeForce: 23000,
    length: 4.62,
    width: 2.06,
    stats: { speed: 95, grip: 85, accel: 97, aero: 76 },
  },
  gt3: {
    name: 'Corsa GT3',
    tagline: 'Widebody Cup Racer',
    maxSpeedMs: 86, // ~310 km/h
    engineForce: 15600,
    grip: 1.26,
    downforce: 2.85,
    mass: 1245,
    brakeForce: 25000,
    length: 4.58,
    width: 2.12,
    stats: { speed: 89, grip: 97, accel: 91, aero: 94 },
  },
};

export interface InputState {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (left) .. 1 (right)
  handbrake: boolean;
  boost: boolean;
}

export interface CarHudSnapshot {
  id: string;
  label: string;
  isPlayer: boolean;
  color: string;
  speedKmh: number;
  rpmNorm: number; // 0..1
  gear: number; // -1 R, 0 N, 1..6
  nitro: number; // 0..100
  lap: number;
  totalLaps: number;
  position: number;
  totalCars: number;
  lapTimeMs: number;
  bestLapMs: number | null;
  totalTimeMs: number;
  driftScore: number;
  drifting: boolean;
  boosting: boolean;
  drafting: boolean;
  handbraking: boolean;
  driftCombo: number;
  surface: SurfaceType;
  aeroMode: AeroMode;
  tireTempC: number;
  activeSector: 0 | 1 | 2;
  sectorTimesMs: [number | null, number | null, number | null];
  sectorStatuses: [SectorStatus, SectorStatus, SectorStatus];
  lastSectorDeltaMs: number | null;
  ghostActive: boolean;
  finished: boolean;
  wrongWay: boolean;
  maxSpeedKmh: number;
  progress: number;
  trackX: number;
  trackZ: number;
  heading: number;
}

export interface RaceResultEntry {
  id: string;
  label: string;
  color: string;
  isPlayer: boolean;
  isBot: boolean;
  position: number;
  totalTimeMs: number;
  bestLapMs: number | null;
  maxSpeedKmh: number;
  driftScore: number;
  finished: boolean;
}

export interface OnlinePlayerInfo {
  id: string;
  name: string;
  color: string;
  chassis: CarChassis;
  car: CarCustomization;
  ready: boolean;
  isHost: boolean;
}

export interface NetCarState {
  id: string;
  x: number;
  y: number;
  z: number;
  heading: number;
  vx: number;
  vz: number;
  steerAngle: number;
  speed: number;
  lap: number;
  checkpoint: number;
  progress: number;
  brakeLight: boolean;
  boosting: boolean;
  drifting: boolean;
  finished: boolean;
  totalTimeMs: number;
  bestLapMs: number | null;
  driftScore: number;
}

export interface RoomStatePayload {
  code: string;
  trackId: TrackId;
  laps: number;
  phase: 'lobby' | 'countdown' | 'racing' | 'finished';
  players: OnlinePlayerInfo[];
  hostId: string;
  countdownSec?: number;
}

export interface MinimapCarDot {
  id: string;
  x: number;
  y: number;
  z: number;
  heading: number;
  color: string;
  isP1: boolean;
  isP2: boolean;
}

export interface HudState {
  countdown: number; // >0 while counting down, 0 = GO
  goFlash: number; // 0..1
  raceTimeMs: number;
  p1: CarHudSnapshot | null;
  p2: CarHudSnapshot | null;
  standings: Array<{ id: string; label: string; color: string; position: number; isPlayer: boolean; gapLabel: string }>;
  minimapDots: MinimapCarDot[];
  results: RaceResultEntry[];
  activeCamera: CameraMode;
  wrongWayP1: boolean;
  wrongWayP2: boolean;
  speedAlert: string | null;
}
