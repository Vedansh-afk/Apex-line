import type { TrackId } from '../types';

export interface AtmosphereProfile {
  /** Normalized wavelength-dependent Rayleigh scattering color (blue scatters strongest). */
  rayleighColor: string;
  /** Rayleigh optical scattering intensity multiplier. */
  rayleighStrength: number;
  /** Henyey-Greenstein Mie anisotropy factor g (0..0.95; higher = tighter solar aureole). */
  mieG: number;
  /** Mie aerosol haze scattering multiplier. */
  mieStrength: number;
  /** Upper-atmosphere ozone Chappuis absorption tint (creates crisp twilight cobalt/violet belt). */
  ozoneColor: string;
  /** Ozone belt strength during low sun / dusk. */
  ozoneStrength: number;
  /** Atmospheric dust / moisture turbidity (1 = clear mountain air, >2 = dusty desert). */
  turbidity: number;
  /** Strength of screen-space aerial perspective in-scattering over distant geometry. */
  aerialStrength: number;
}

const ATMOSPHERE_PROFILES: Record<TrackId, AtmosphereProfile> = {
  coastal: {
    rayleighColor: '#4c94f5',
    rayleighStrength: 1.05,
    mieG: 0.78,
    mieStrength: 0.92,
    ozoneColor: '#2d3b7d',
    ozoneStrength: 0.45,
    turbidity: 1.55,
    aerialStrength: 0.42,
  },
  alpine: {
    rayleighColor: '#3b82f6',
    rayleighStrength: 1.18,
    mieG: 0.72,
    mieStrength: 0.48,
    ozoneColor: '#1e3a8a',
    ozoneStrength: 0.34,
    turbidity: 0.95,
    aerialStrength: 0.32,
  },
  canyon: {
    rayleighColor: '#6f87d9',
    rayleighStrength: 0.92,
    mieG: 0.84,
    mieStrength: 1.28,
    ozoneColor: '#4a2545',
    ozoneStrength: 0.56,
    turbidity: 2.35,
    aerialStrength: 0.46,
  },
  twilight: {
    rayleighColor: '#2e5cb8',
    rayleighStrength: 0.88,
    mieG: 0.8,
    mieStrength: 0.86,
    ozoneColor: '#1e1b4b',
    ozoneStrength: 0.72,
    turbidity: 1.85,
    aerialStrength: 0.48,
  },
};

/** Returns physically-tuned Rayleigh/Mie/Ozone scattering constants per circuit. */
export function getAtmosphereProfile(trackId: TrackId): AtmosphereProfile {
  return ATMOSPHERE_PROFILES[trackId];
}

/** Rayleigh phase function: symmetric forward/back molecular scatter. */
export function rayleighPhase(cosTheta: number): number {
  const c = Math.max(-1, Math.min(1, cosTheta));
  return (3 / (16 * Math.PI)) * (1 + c * c);
}

/** Henyey-Greenstein Mie phase function: strong forward aerosol glow toward the sun. */
export function henyeyGreensteinPhase(cosTheta: number, g: number): number {
  const c = Math.max(-1, Math.min(1, cosTheta));
  const clampedG = Math.max(-0.95, Math.min(0.95, g));
  const g2 = clampedG * clampedG;
  const denom = Math.pow(Math.max(0.0001, 1 + g2 - 2 * clampedG * c), 1.5);
  return (1 - g2) / (4 * Math.PI * denom);
}
