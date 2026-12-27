import type { AeroMode, SectorStatus, SurfaceType } from './types';

export interface SectorTrackerState {
  activeSector: 0 | 1 | 2;
  sectorStartMs: number;
  currentSectorsMs: [number | null, number | null, number | null];
  personalBestSectorsMs: [number | null, number | null, number | null];
  statuses: [SectorStatus, SectorStatus, SectorStatus];
  lastDeltaMs: number | null;
  lastUpdatedSector: 0 | 1 | 2 | null;
  deltaExpiresAtMs: number;
}

export interface GhostFrame {
  tMs: number;
  x: number;
  y: number;
  z: number;
  heading: number;
  roadPitch: number;
  roadRoll: number;
  steerAngle: number;
}

export function getTrackSectorIndex(t: number): 0 | 1 | 2 {
  const norm = ((t % 1) + 1) % 1;
  if (norm < 1 / 3) return 0;
  if (norm < 2 / 3) return 1;
  return 2;
}

export function createSectorTracker(startMs = 0): SectorTrackerState {
  return {
    activeSector: 0,
    sectorStartMs: startMs,
    currentSectorsMs: [null, null, null],
    personalBestSectorsMs: [null, null, null],
    statuses: [null, null, null],
    lastDeltaMs: null,
    lastUpdatedSector: null,
    deltaExpiresAtMs: 0,
  };
}

export function advanceSectorTelemetry(
  state: SectorTrackerState,
  prevT: number,
  nextT: number,
  crossedFinish: boolean,
  raceTimeMs: number,
  sessionBestSectorsMs: [number | null, number | null, number | null]
): void {
  if (raceTimeMs < 0) return;

  const commitSector = (completedIdx: 0 | 1 | 2) => {
    const dur = Math.max(250, Math.round(raceTimeMs - state.sectorStartMs));
    const prevPb = state.personalBestSectorsMs[completedIdx];
    const prevSession = sessionBestSectorsMs[completedIdx];

    const reference = prevPb ?? prevSession;
    state.lastDeltaMs = reference !== null ? dur - reference : null;
    state.lastUpdatedSector = completedIdx;
    state.deltaExpiresAtMs = raceTimeMs + 3400;

    if (prevSession === null || dur < prevSession) {
      sessionBestSectorsMs[completedIdx] = dur;
      state.statuses[completedIdx] = 'purple';
    } else if (prevPb === null || dur <= prevPb) {
      state.statuses[completedIdx] = 'green';
    } else {
      state.statuses[completedIdx] = 'amber';
    }

    if (prevPb === null || dur < prevPb) {
      state.personalBestSectorsMs[completedIdx] = dur;
    }
    state.currentSectorsMs[completedIdx] = dur;
    state.sectorStartMs = raceTimeMs;
  };

  if (crossedFinish) {
    if (state.activeSector === 2) {
      commitSector(2);
    } else {
      state.sectorStartMs = raceTimeMs;
    }
    state.activeSector = 0;
    return;
  }

  // Ignore start-grid wrap before crossing start line for Lap 1
  if (prevT > 0.75 && state.activeSector === 0 && nextT > 0.65) {
    state.sectorStartMs = raceTimeMs;
    return;
  }

  const nextSector = getTrackSectorIndex(nextT);
  if (state.activeSector === 0 && nextSector === 1 && prevT < 0.45) {
    // Reset upcoming S2/S3 displays cleanly as a fresh lap enters S2
    state.currentSectorsMs[1] = null;
    state.currentSectorsMs[2] = null;
    state.statuses[1] = null;
    state.statuses[2] = null;
    commitSector(0);
    state.activeSector = 1;
  } else if (state.activeSector === 1 && nextSector === 2 && prevT < 0.8) {
    commitSector(1);
    state.activeSector = 2;
  }
}

export function computeAeroMode(speedMs: number, brakeLight: boolean, boosting: boolean): AeroMode {
  const absSpeed = Math.abs(speedMs);
  if (brakeLight && absSpeed > 16) return 'AIRBRAKE';
  if ((absSpeed > 48 || boosting) && !brakeLight) return 'DRS';
  return 'NORMAL';
}

export function stepTireTemperature(
  currentTempC: number,
  params: { speedMs: number; drifting: boolean; surface: SurfaceType; brakeLight: boolean; dt: number }
): number {
  const absSpeed = Math.abs(params.speedMs);
  const ambient = 42;
  let target = ambient + Math.min(34, absSpeed * 0.46);
  if (params.drifting) target += 26;
  if (params.brakeLight && absSpeed > 14) target += 12;
  if (params.surface === 'curb') target += 6;
  if (params.surface === 'wet') target -= 18;
  if (params.surface === 'offroad') target -= 8;
  const clampedTarget = Math.max(38, Math.min(115, target));
  const rate = clampedTarget > currentTempC ? 0.55 : 0.35;
  return currentTempC + (clampedTarget - currentTempC) * Math.min(1, params.dt * rate);
}

function wrapAngleDelta(a: number, b: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function sampleGhostPose(frames: GhostFrame[], tMs: number): GhostFrame | null {
  if (frames.length === 0) return null;
  if (tMs <= frames[0].tMs) return frames[0];
  const last = frames[frames.length - 1];
  if (tMs >= last.tMs) return last;

  let lo = 0;
  let hi = frames.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].tMs <= tMs) lo = mid;
    else hi = mid;
  }

  const a = frames[lo];
  const b = frames[hi];
  const span = Math.max(1, b.tMs - a.tMs);
  const alpha = Math.max(0, Math.min(1, (tMs - a.tMs) / span));

  return {
    tMs,
    x: a.x + (b.x - a.x) * alpha,
    y: a.y + (b.y - a.y) * alpha,
    z: a.z + (b.z - a.z) * alpha,
    heading: a.heading + wrapAngleDelta(a.heading, b.heading) * alpha,
    roadPitch: a.roadPitch + (b.roadPitch - a.roadPitch) * alpha,
    roadRoll: a.roadRoll + (b.roadRoll - a.roadRoll) * alpha,
    steerAngle: a.steerAngle + (b.steerAngle - a.steerAngle) * alpha,
  };
}
