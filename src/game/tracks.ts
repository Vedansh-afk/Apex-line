import type { SunlightStyle, TrackId } from './types';

export interface TrackPoint {
  x: number;
  y: number;
  z: number;
}

export interface PuddleZone {
  t: number; // 0..1 along spline
  lateral: number; // -1..1 fraction of half-width
  radiusX: number;
  radiusZ: number;
}

export interface TrackPhysicsProfile {
  asphaltGrip: number;
  curbGrip: number;
  puddleGrip: number;
  offroadGrip: number;
  offroadDrag: number;
  gravityScale: number;
  bankScale: number; // corner super-elevation scale
  aeroAirDensity: number; // 1.0 = sea level
  crosswindStrength: number; // Newtons peak gust
  curbBumpAmp: number; // meters vertical rumble
}

export interface TrackConfig {
  id: TrackId;
  name: string;
  region: string;
  lengthLabel: string;
  difficulty: 'Intermediate' | 'Technical' | 'High Speed' | 'Expert';
  width: number; // total road width in meters
  controlPoints: TrackPoint[];
  puddles: PuddleZone[];
  // Atmosphere & lighting palette
  skyTopColor: string;
  skyHorizonColor: string;
  skyBottomColor: string;
  fogColor: string;
  fogDensity: number;
  sunDirection: [number, number, number];
  sunColor: string;
  sunIntensity: number;
  hemiSkyColor: string;
  hemiGroundColor: string;
  hemiIntensity: number;
  exposure: number;
  // Terrain & foliage
  groundColor: string;
  groundAltColor: string;
  rockColor: string;
  foliageBaseColor: string;
  foliageTipColor: string;
  foliageBacklitColor: string;
  foliageDensity: number;
  waterLevel: number | null;
  waterColor: string;
  // Road finish & atmosphere FX weights
  wetness: number; // 0..1 base road dampness
  heatHazeStrength: number; // 0..1
  godRayStrength: number; // 0..1
  curbColorA: string;
  curbColorB: string;
  barrierColorA: string;
  barrierColorB: string;
  hasFloodlights: boolean;
  accentHex: string;
  description: string;
  physics: TrackPhysicsProfile;
}

export const TRACKS: Record<TrackId, TrackConfig> = {
  coastal: {
    id: 'coastal',
    name: 'Amalfi Riviera',
    region: 'Coastal Circuit',
    lengthLabel: '2.4 km',
    difficulty: 'Intermediate',
    width: 15,
    controlPoints: [
      { x: 0, y: 0.4, z: 0 },
      { x: 85, y: 0.4, z: 0 },
      { x: 165, y: 2.0, z: -18 },
      { x: 205, y: 4.5, z: -85 },
      { x: 165, y: 6.2, z: -158 },
      { x: 80, y: 5.5, z: -175 },
      { x: 20, y: 3.0, z: -130 },
      { x: -35, y: 2.0, z: -165 },
      { x: -120, y: 3.8, z: -168 },
      { x: -180, y: 4.2, z: -110 },
      { x: -165, y: 1.8, z: -32 },
      { x: -95, y: 0.4, z: 4 },
    ],
    puddles: [
      { t: 0.14, lateral: -0.25, radiusX: 5.5, radiusZ: 7.5 },
      { t: 0.44, lateral: 0.2, radiusX: 6.0, radiusZ: 8.5 },
      { t: 0.78, lateral: -0.15, radiusX: 5.0, radiusZ: 7.0 },
    ],
    skyTopColor: '#1a4987',
    skyHorizonColor: '#f8be86',
    skyBottomColor: '#265c78',
    fogColor: '#e5b98e',
    fogDensity: 0.00175,
    sunDirection: [0.76, 0.22, -0.61],
    sunColor: '#ffd49b',
    sunIntensity: 2.35,
    hemiSkyColor: '#91bfea',
    hemiGroundColor: '#695846',
    hemiIntensity: 1.24,
    exposure: 0.98,
    groundColor: '#4f6336',
    groundAltColor: '#87765a',
    rockColor: '#b09270',
    foliageBaseColor: '#284f2b',
    foliageTipColor: '#728d38',
    foliageBacklitColor: '#d9c94e',
    foliageDensity: 1.0,
    waterLevel: -4.2,
    waterColor: '#0c5e7d',
    wetness: 0.34,
    heatHazeStrength: 0.24,
    godRayStrength: 0.58,
    curbColorA: '#c92a2a',
    curbColorB: '#f1f5f9',
    barrierColorA: '#e2e8f0',
    barrierColorB: '#c92a2a',
    hasFloodlights: false,
    accentHex: '#0ea5e9',
    description: 'Sun-drenched Mediterranean cliffs, olive groves, and coastal puddles.',
    physics: {
      asphaltGrip: 1.0,
      curbGrip: 0.9,
      puddleGrip: 0.72,
      offroadGrip: 0.56,
      offroadDrag: 0.78,
      gravityScale: 1.0,
      bankScale: 0.06,
      aeroAirDensity: 1.0,
      crosswindStrength: 210,
      curbBumpAmp: 0.032,
    },
  },
  alpine: {
    id: 'alpine',
    name: 'Stelvio Summit',
    region: 'Alpine Pass',
    lengthLabel: '2.7 km',
    difficulty: 'Technical',
    width: 14,
    controlPoints: [
      { x: 0, y: 2.0, z: 0 },
      { x: 95, y: 3.5, z: 0 },
      { x: 175, y: 8.5, z: -25 },
      { x: 190, y: 12.0, z: -98 },
      { x: 110, y: 14.0, z: -118 },
      { x: 65, y: 16.0, z: -168 },
      { x: 15, y: 17.5, z: -210 },
      { x: -70, y: 13.0, z: -195 },
      { x: -135, y: 8.5, z: -140 },
      { x: -175, y: 5.5, z: -72 },
      { x: -130, y: 3.0, z: -12 },
      { x: -65, y: 2.0, z: 2 },
    ],
    puddles: [
      { t: 0.22, lateral: 0.15, radiusX: 5.2, radiusZ: 7.0 },
      { t: 0.52, lateral: -0.2, radiusX: 6.2, radiusZ: 8.0 },
      { t: 0.85, lateral: 0.1, radiusX: 5.8, radiusZ: 7.5 },
    ],
    skyTopColor: '#1e4a87',
    skyHorizonColor: '#cfe0ee',
    skyBottomColor: '#7a8f9e',
    fogColor: '#c9dae8',
    fogDensity: 0.0017,
    sunDirection: [-0.55, 0.52, -0.65],
    sunColor: '#fff2dc',
    sunIntensity: 2.0,
    hemiSkyColor: '#b2d0ec',
    hemiGroundColor: '#616c73',
    hemiIntensity: 1.38,
    exposure: 0.95,
    groundColor: '#48604a',
    groundAltColor: '#7d8a8e',
    rockColor: '#707b84',
    foliageBaseColor: '#1f4030',
    foliageTipColor: '#3f6b4b',
    foliageBacklitColor: '#8cb369',
    foliageDensity: 1.2,
    waterLevel: null,
    waterColor: '#2a5f7a',
    wetness: 0.34,
    heatHazeStrength: 0.08,
    godRayStrength: 0.4,
    curbColorA: '#e11d48',
    curbColorB: '#f8fafc',
    barrierColorA: '#cbd5e1',
    barrierColorB: '#334155',
    hasFloodlights: false,
    accentHex: '#64748b',
    description: 'High-altitude elevation swings, pine switchbacks, and crisp meltwater.',
    physics: {
      asphaltGrip: 0.94,
      curbGrip: 0.86,
      puddleGrip: 0.58,
      offroadGrip: 0.5,
      offroadDrag: 0.92,
      gravityScale: 1.15,
      bankScale: 0.1,
      aeroAirDensity: 0.92,
      crosswindStrength: 185,
      curbBumpAmp: 0.036,
    },
  },
  canyon: {
    id: 'canyon',
    name: 'Mojave Dusk',
    region: 'Red Rock Canyon',
    lengthLabel: '2.9 km',
    difficulty: 'High Speed',
    width: 16.5,
    controlPoints: [
      { x: 0, y: 0.5, z: 0 },
      { x: 115, y: 0.5, z: 0 },
      { x: 215, y: 1.5, z: -30 },
      { x: 235, y: 4.0, z: -115 },
      { x: 185, y: 6.5, z: -195 },
      { x: 90, y: 4.5, z: -215 },
      { x: 10, y: 2.0, z: -165 },
      { x: -75, y: 3.5, z: -200 },
      { x: -175, y: 5.0, z: -165 },
      { x: -215, y: 3.0, z: -85 },
      { x: -165, y: 1.0, z: -18 },
      { x: -85, y: 0.5, z: 2 },
    ],
    puddles: [
      { t: 0.32, lateral: 0.0, radiusX: 6.5, radiusZ: 9.0 },
      { t: 0.68, lateral: -0.22, radiusX: 5.5, radiusZ: 7.8 },
    ],
    skyTopColor: '#3f2e56',
    skyHorizonColor: '#f29f58',
    skyBottomColor: '#7a442a',
    fogColor: '#e29e69',
    fogDensity: 0.0016,
    sunDirection: [0.85, 0.22, -0.48],
    sunColor: '#ffc082',
    sunIntensity: 2.25,
    hemiSkyColor: '#f5c396',
    hemiGroundColor: '#6b412c',
    hemiIntensity: 1.26,
    exposure: 0.98,
    groundColor: '#9c5c38',
    groundAltColor: '#bd7c4d',
    rockColor: '#a64d2e',
    foliageBaseColor: '#4b5a33',
    foliageTipColor: '#8d8c45',
    foliageBacklitColor: '#e6b84e',
    foliageDensity: 0.55,
    waterLevel: null,
    waterColor: '#4c7c88',
    wetness: 0.08,
    heatHazeStrength: 0.58,
    godRayStrength: 0.62,
    curbColorA: '#f59e0b',
    curbColorB: '#1e293b',
    barrierColorA: '#d97706',
    barrierColorB: '#f1f5f9',
    hasFloodlights: false,
    accentHex: '#f59e0b',
    description: 'Blistering desert sweepers, sandstone mesas, intense heat haze & sunset rays.',
    physics: {
      asphaltGrip: 0.97,
      curbGrip: 0.92,
      puddleGrip: 0.74,
      offroadGrip: 0.46,
      offroadDrag: 1.14,
      gravityScale: 1.0,
      bankScale: 0.12,
      aeroAirDensity: 0.97,
      crosswindStrength: 270,
      curbBumpAmp: 0.028,
    },
  },
  twilight: {
    id: 'twilight',
    name: 'Suzuka Twilight',
    region: 'Rainy Dusk Circuit',
    lengthLabel: '2.5 km',
    difficulty: 'Expert',
    width: 15,
    controlPoints: [
      { x: 0, y: 0.4, z: 0 },
      { x: 92, y: 0.4, z: 0 },
      { x: 162, y: 1.5, z: -22 },
      { x: 185, y: 3.2, z: -85 },
      { x: 145, y: 4.0, z: -138 },
      { x: 90, y: 2.8, z: -118 },
      { x: 42, y: 1.5, z: -158 },
      { x: -18, y: 2.2, z: -195 },
      { x: -105, y: 3.8, z: -180 },
      { x: -168, y: 2.2, z: -112 },
      { x: -148, y: 0.8, z: -38 },
      { x: -82, y: 0.4, z: 2 },
    ],
    puddles: [
      { t: 0.08, lateral: 0.18, radiusX: 6.5, radiusZ: 9.0 },
      { t: 0.25, lateral: -0.2, radiusX: 6.8, radiusZ: 10.0 },
      { t: 0.47, lateral: 0.08, radiusX: 6.2, radiusZ: 8.8 },
      { t: 0.65, lateral: -0.15, radiusX: 6.5, radiusZ: 9.2 },
      { t: 0.86, lateral: 0.22, radiusX: 6.0, radiusZ: 8.5 },
    ],
    skyTopColor: '#0c162d',
    skyHorizonColor: '#3b4f7a',
    skyBottomColor: '#121c2e',
    fogColor: '#1f2d47',
    fogDensity: 0.0022,
    sunDirection: [-0.72, 0.16, -0.68],
    sunColor: '#f5b188',
    sunIntensity: 1.6,
    hemiSkyColor: '#5b7ab0',
    hemiGroundColor: '#2c3747',
    hemiIntensity: 1.24,
    exposure: 1.06,
    groundColor: '#1e3028',
    groundAltColor: '#2c3a40',
    rockColor: '#3b4656',
    foliageBaseColor: '#193529',
    foliageTipColor: '#345c43',
    foliageBacklitColor: '#f59e0b',
    foliageDensity: 1.05,
    waterLevel: -3.2,
    waterColor: '#142d47',
    wetness: 0.72,
    heatHazeStrength: 0.22,
    godRayStrength: 0.44,
    curbColorA: '#ef4444',
    curbColorB: '#e2e8f0',
    barrierColorA: '#334155',
    barrierColorB: '#f59e0b',
    hasFloodlights: true,
    accentHex: '#ef4444',
    description: 'Mirror-wet GP asphalt, deep puddle ripples, floodlight gantries & twilight glow.',
    physics: {
      asphaltGrip: 0.86,
      curbGrip: 0.78,
      puddleGrip: 0.54,
      offroadGrip: 0.54,
      offroadDrag: 0.82,
      gravityScale: 1.0,
      bankScale: 0.08,
      aeroAirDensity: 1.02,
      crosswindStrength: 95,
      curbBumpAmp: 0.04,
    },
  },
};

export const TRACK_LIST: TrackConfig[] = [
  TRACKS.coastal,
  TRACKS.alpine,
  TRACKS.canyon,
  TRACKS.twilight,
];

export interface LightingProfile {
  sunIntensity: number;
  hemiIntensity: number;
  exposure: number;
  godRayStrength: number;
  heatHazeStrength: number;
  rimIntensity: number;
  shadowRadiusMedium: number;
  shadowRadiusHigh: number;
  bloomStrength: number;
  bloomThreshold: number;
  gradeContrast: number;
  gradeSaturation: number;
  highlightRolloff: number;
}

/**
 * Computes per-track lighting, shadow crispness, bloom, and grade parameters
 * for either comfortable "soft" sunlight or high-contrast dramatic "hard" sunlight (like before).
 */
export function getLightingProfile(config: TrackConfig, style: SunlightStyle): LightingProfile {
  const isCyber = config.id === 'twilight';
  if (style === 'hard') {
    const hardSun =
      config.id === 'coastal' ? 3.35 :
      config.id === 'alpine' ? 2.65 :
      config.id === 'canyon' ? 3.15 : 1.95;
    const hardHemi =
      config.id === 'coastal' ? 0.96 :
      config.id === 'alpine' ? 1.15 :
      config.id === 'canyon' ? 1.0 : 0.92;
    const hardExposure =
      config.id === 'coastal' ? 1.1 :
      config.id === 'alpine' ? 1.04 :
      config.id === 'canyon' ? 1.1 : 1.18;
    const hardRays =
      config.id === 'coastal' ? 0.95 :
      config.id === 'alpine' ? 0.65 :
      config.id === 'canyon' ? 1.05 : 0.72;
    const hardHaze =
      config.id === 'coastal' ? 0.34 :
      config.id === 'alpine' ? 0.12 :
      config.id === 'canyon' ? 0.85 : 0.32;
    return {
      sunIntensity: hardSun,
      hemiIntensity: hardHemi,
      exposure: hardExposure,
      godRayStrength: hardRays,
      heatHazeStrength: hardHaze,
      rimIntensity: 0.65,
      shadowRadiusMedium: 0.85,
      shadowRadiusHigh: 1.1,
      bloomStrength: isCyber ? 0.52 : config.id === 'canyon' ? 0.36 : 0.31,
      bloomThreshold: isCyber ? 0.84 : 0.9,
      gradeContrast: isCyber ? 1.11 : 1.08,
      gradeSaturation: isCyber ? 1.24 : 1.16,
      highlightRolloff: 0.05,
    };
  }
  return {
    sunIntensity: config.sunIntensity,
    hemiIntensity: config.hemiIntensity,
    exposure: config.exposure,
    godRayStrength: config.godRayStrength,
    heatHazeStrength: config.heatHazeStrength,
    rimIntensity: 0.45,
    shadowRadiusMedium: 2.2,
    shadowRadiusHigh: 2.8,
    bloomStrength: isCyber ? 0.44 : config.id === 'canyon' ? 0.28 : 0.24,
    bloomThreshold: isCyber ? 0.88 : 0.94,
    gradeContrast: isCyber ? 1.06 : 1.03,
    gradeSaturation: isCyber ? 1.18 : 1.08,
    highlightRolloff: 0.22,
  };
}
