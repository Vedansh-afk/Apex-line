import {
  GRAPHICS_PRESETS,
  type GraphicsPreset,
  type GraphicsSettings,
} from './types';

export type GyroMode = 'camera' | 'steer' | 'both';
export type MobileControlsVisibility = 'auto' | 'always' | 'off';
export type MobileLayoutPreset = 'standard' | 'wide' | 'compact';

export interface ControlSettings {
  gyroEnabled: boolean;
  gyroMode: GyroMode;
  gyroSensitivity: number; // 0.3..2.5
  gyroDeadzoneDeg: number; // degrees before tilt engages
  touchSensitivity: number; // 0.4..2.2
  invertTouchY: boolean;
  mobileControls: MobileControlsVisibility;
  buttonOpacity: number; // 0.25..1.0
  buttonSize: number; // 0.75..1.4
  layoutPreset: MobileLayoutPreset;
  swapPedals: boolean;
  haptics: boolean;
}

export const DEFAULT_CONTROL_SETTINGS: ControlSettings = {
  gyroEnabled: false,
  gyroMode: 'camera',
  gyroSensitivity: 1.15,
  gyroDeadzoneDeg: 2.2,
  touchSensitivity: 1.0,
  invertTouchY: false,
  mobileControls: 'auto',
  buttonOpacity: 0.78,
  buttonSize: 1.0,
  layoutPreset: 'standard',
  swapPedals: false,
  haptics: true,
};

const STORAGE_KEY = 'apex_controls_v1';

export function detectMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const touchPoints = navigator.maxTouchPoints > 0;
  const uaMobile = /Android|iPhone|iPad|iPod|Mobile|Silk/i.test(navigator.userAgent || '');
  return (coarse && touchPoints) || uaMobile;
}

/**
 * Picks a sensible initial graphics profile for fresh installs without mutating GRAPHICS_PRESETS.
 * Mobile devices start on a cool, high-FPS balanced profile; desktop starts on Ultra.
 */
export function getDefaultGraphicsForDevice(isMobile: boolean): GraphicsSettings {
  if (!isMobile) {
    return { ...GRAPHICS_PRESETS.ultra };
  }
  return {
    ...GRAPHICS_PRESETS.balanced,
    resolutionScale: 0.85,
    shadowQuality: 'medium',
    reducedParticles: true,
    autoOptimize: true,
    clearcoatFlakes: true,
    dynamicReflections: false,
    parallaxOcclusion: false,
    leafTranslucency: false,
    cascadedShadows: true,
    rippleSimulation: true,
    volumetricSmoke: true,
    heatHaze: false,
    godRays: false,
    motionBlur: false,
    ambientOcclusion: true,
    emissiveBloom: true,
    atmosphericScattering: true,
    lightingEnabled: true,
    sunlightStyle: 'soft',
  };
}

/**
 * Pure DPR calculation capping mobile fillrate while keeping Ultra desktop crisp up to 4K.
 */
export function computeTargetPixelRatio(params: {
  isSoftwareGl: boolean;
  isMobile: boolean;
  width: number;
  height: number;
  devicePixelRatio: number;
  preset: GraphicsPreset;
  resolutionScale: number;
  activeResScale: number;
}): number {
  if (params.isSoftwareGl) return 1;
  const w = Math.max(1, params.width);
  const h = Math.max(1, params.height);
  const baseDpr = Math.max(1, params.devicePixelRatio || 1);
  const max4kDpr = Math.sqrt((3840 * 2160) / (w * h));

  if (params.isMobile) {
    const mobileCap =
      params.preset === 'fast'
        ? 0.9
        : params.preset === 'low'
          ? 1.15
          : params.preset === 'balanced'
            ? 1.5
            : 2.0;
    return Math.max(0.5, Math.min(baseDpr, mobileCap, max4kDpr) * params.activeResScale);
  }

  if (params.preset === 'ultra' || (params.preset === 'custom' && params.resolutionScale >= 0.99)) {
    return Math.max(1.0, Math.min(Math.max(baseDpr, 2.0), max4kDpr) * params.activeResScale);
  }
  const desktopCap =
    params.preset === 'fast'
      ? 0.9
      : params.preset === 'low'
        ? 1.0
        : Math.min(max4kDpr, Math.max(baseDpr, 1.5));
  return Math.max(0.5, Math.min(baseDpr, desktopCap, max4kDpr) * params.activeResScale);
}

export function triggerHaptic(pattern: number | number[], enabled: boolean): void {
  if (!enabled || typeof navigator === 'undefined') return;
  try {
    if (typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore vibration permission/support errors
  }
}

export function loadControlSettings(): ControlSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CONTROL_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<ControlSettings>;
    return {
      ...DEFAULT_CONTROL_SETTINGS,
      ...parsed,
      gyroSensitivity: clampNum(parsed.gyroSensitivity ?? DEFAULT_CONTROL_SETTINGS.gyroSensitivity, 0.3, 2.5),
      gyroDeadzoneDeg: clampNum(parsed.gyroDeadzoneDeg ?? DEFAULT_CONTROL_SETTINGS.gyroDeadzoneDeg, 0.5, 8),
      touchSensitivity: clampNum(parsed.touchSensitivity ?? DEFAULT_CONTROL_SETTINGS.touchSensitivity, 0.4, 2.2),
      buttonOpacity: clampNum(parsed.buttonOpacity ?? DEFAULT_CONTROL_SETTINGS.buttonOpacity, 0.25, 1.0),
      buttonSize: clampNum(parsed.buttonSize ?? DEFAULT_CONTROL_SETTINGS.buttonSize, 0.75, 1.4),
      haptics: parsed.haptics ?? DEFAULT_CONTROL_SETTINGS.haptics,
    };
  } catch {
    return { ...DEFAULT_CONTROL_SETTINGS };
  }
}

export function saveControlSettings(settings: ControlSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

export function clampNum(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

/** Shortest signed angular delta in degrees (-180..180). */
export function shortestAngleDeltaDeg(current: number, reference: number): number {
  let d = current - reference;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

/**
 * Converts raw DeviceOrientation beta/gamma into landscape-oriented (roll, pitch) deltas
 * so both landscape-left (90°) and landscape-right (-90° / 270°) steer and look naturally.
 */
export function computeLandscapeTilt(
  rawBeta: number,
  rawGamma: number,
  screenAngleDeg: number
): { rollDeg: number; pitchDeg: number } {
  const normAngle = ((Math.round(screenAngleDeg / 90) * 90) % 360 + 360) % 360;
  if (normAngle === 90) {
    // Landscape-left (device rotated counter-clockwise; top edge is left)
    return { rollDeg: rawBeta, pitchDeg: -rawGamma };
  }
  if (normAngle === 270) {
    // Landscape-right (device rotated clockwise; top edge is right)
    return { rollDeg: -rawBeta, pitchDeg: rawGamma };
  }
  // Fallback for portrait or non-standard orientation
  return { rollDeg: rawGamma, pitchDeg: rawBeta };
}

/**
 * Applies stationary deadzone + soft curve + exponential low-pass smoothing
 * to prevent camera jitter or drift when the phone is held still.
 */
export function applyGyroDeadzoneAndSmooth(params: {
  prevValue: number;
  rawDeltaDeg: number;
  deadzoneDeg: number;
  maxRangeDeg: number;
  sensitivity: number;
  alpha: number; // smoothing factor 0..1
}): number {
  const abs = Math.abs(params.rawDeltaDeg);
  let target = 0;
  if (abs > params.deadzoneDeg) {
    const effective = (abs - params.deadzoneDeg) / Math.max(1, params.maxRangeDeg - params.deadzoneDeg);
    const shaped = Math.pow(clampNum(effective, 0, 1.4), 1.15);
    target = clampNum(Math.sign(params.rawDeltaDeg) * shaped * params.sensitivity, -1, 1);
  }
  const smoothed = params.prevValue + (target - params.prevValue) * clampNum(params.alpha, 0.02, 1);
  return Math.abs(smoothed) < 0.004 && target === 0 ? 0 : smoothed;
}

/**
 * Attempts to lock mobile screens into landscape using the Screen Orientation API.
 * Gracefully returns false on browsers that block orientation lock outside fullscreen (e.g. iOS Safari / desktop).
 */
export async function tryLockLandscape(enterFullscreen = false): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    if (enterFullscreen && document.documentElement.requestFullscreen && !document.fullscreenElement) {
      await document.documentElement.requestFullscreen().catch(() => {});
    }
    const orientation = screen.orientation as ScreenOrientation & {
      lock?: (mode: 'landscape' | 'landscape-primary') => Promise<void>;
    };
    if (orientation && typeof orientation.lock === 'function') {
      await orientation.lock('landscape');
      return true;
    }
  } catch {
    // Expected on desktop or iOS Safari outside PWA standalone mode
  }
  return false;
}
