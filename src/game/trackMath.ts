import type { SurfaceType } from './types';
import type { TrackConfig, TrackPhysicsProfile, TrackPoint } from './tracks';

export interface TrackSample {
  x: number;
  y: number;
  z: number;
  tx: number; // unit tangent x
  ty: number;
  tz: number; // unit tangent z
  nx: number; // unit right normal x (in XZ plane, perpendicular to tangent)
  nz: number;
  s: number; // cumulative arc length from start
  t: number; // normalized arc length [0, 1)
  curvature: number; // signed turn curvature rad/m
  bankAngle: number; // corner super-elevation rad (+ raises +nx side)
}

export interface TrackSpline {
  id: string;
  samples: TrackSample[];
  totalLength: number;
  width: number;
  halfWidth: number;
  physics: TrackPhysicsProfile;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  puddlesWorld: Array<{ x: number; y: number; z: number; rx: number; rz: number; tx: number; tz: number; nx: number; nz: number }>;
  boostPadsWorld: Array<{ x: number; y: number; z: number; tx: number; tz: number; nx: number; nz: number; width: number; length: number; t: number; bankAngle: number }>;
}

export interface TrackProjection {
  sampleIndex: number;
  sample: TrackSample;
  lateralOffset: number; // positive = right side of track
  distanceSq: number;
  t: number;
  y: number;
  slopeAngle: number; // longitudinal road slope rad (+ = uphill)
  bankAngle: number; // cross-section bank angle rad (+ = right/+nx higher)
  surface: SurfaceType;
  inPuddle: boolean;
  onBoostPad: boolean;
  puddleCenter?: { x: number; z: number; rx: number; rz: number };
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

function sampleClosedControlPoints(points: TrackPoint[], rawCount: number): TrackPoint[] {
  const n = points.length;
  const out: TrackPoint[] = [];
  for (let i = 0; i < rawCount; i++) {
    const u = (i / rawCount) * n;
    const seg = Math.floor(u) % n;
    const lt = u - Math.floor(u);
    const p0 = points[(seg - 1 + n) % n];
    const p1 = points[seg];
    const p2 = points[(seg + 1) % n];
    const p3 = points[(seg + 2) % n];
    out.push({
      x: catmullRom(p0.x, p1.x, p2.x, p3.x, lt),
      y: catmullRom(p0.y, p1.y, p2.y, p3.y, lt),
      z: catmullRom(p0.z, p1.z, p2.z, p3.z, lt),
    });
  }
  return out;
}

export function buildTrackSpline(config: TrackConfig, sampleCount = 320): TrackSpline {
  const rawCount = Math.max(sampleCount * 2, 480);
  const dense = sampleClosedControlPoints(config.controlPoints, rawCount);

  // Arc-length table
  const cumLen: number[] = [0];
  let total = 0;
  for (let i = 1; i <= rawCount; i++) {
    const a = dense[i - 1];
    const b = dense[i % rawCount];
    total += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    cumLen.push(total);
  }

  // Resample evenly by arc length
  const pts: TrackPoint[] = [];
  let j = 0;
  for (let i = 0; i < sampleCount; i++) {
    const targetS = (i / sampleCount) * total;
    while (j < rawCount - 1 && cumLen[j + 1] < targetS) j++;
    const s0 = cumLen[j];
    const s1 = cumLen[j + 1];
    const alpha = s1 > s0 ? (targetS - s0) / (s1 - s0) : 0;
    const a = dense[j];
    const b = dense[(j + 1) % rawCount];
    pts.push({
      x: a.x + (b.x - a.x) * alpha,
      y: a.y + (b.y - a.y) * alpha,
      z: a.z + (b.z - a.z) * alpha,
    });
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  const samples: TrackSample[] = [];
  for (let i = 0; i < sampleCount; i++) {
    const prev = pts[(i - 1 + sampleCount) % sampleCount];
    const curr = pts[i];
    const next = pts[(i + 1) % sampleCount];

    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const dz = next.z - prev.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    const tx = dx / len;
    const ty = dy / len;
    const tz = dz / len;

    // Right-hand normal in XZ plane: (tx, 0, tz) x (0, 1, 0) = (-tz, 0, tx)
    const xzLen = Math.hypot(tx, tz) || 1;
    const nx = -tz / xzLen;
    const nz = tx / xzLen;

    // Curvature estimate via heading change
    const dx1 = curr.x - prev.x;
    const dz1 = curr.z - prev.z;
    const dx2 = next.x - curr.x;
    const dz2 = next.z - curr.z;
    const h1 = Math.atan2(dx1, dz1);
    const h2 = Math.atan2(dx2, dz2);
    let dh = h2 - h1;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    const stepLen = total / sampleCount;
    const curvature = dh / Math.max(stepLen, 0.001);

    if (curr.x < minX) minX = curr.x;
    if (curr.x > maxX) maxX = curr.x;
    if (curr.z < minZ) minZ = curr.z;
    if (curr.z > maxZ) maxZ = curr.z;

    samples.push({
      x: curr.x,
      y: curr.y,
      z: curr.z,
      tx,
      ty,
      tz,
      nx,
      nz,
      s: (i / sampleCount) * total,
      t: i / sampleCount,
      curvature,
      bankAngle: 0,
    });
  }

  // Smooth corner banking / super-elevation across turns (zero on start/finish straight for clean grid)
  const bankScale = config.physics?.bankScale ?? 0.08;
  const rawBanks = samples.map((sp) => {
    const startFade = Math.min(1, Math.min(sp.t, 1 - sp.t) / 0.05);
    const target = sp.curvature * bankScale * 36 * startFade;
    return Math.max(-0.145, Math.min(0.145, target));
  });
  for (let i = 0; i < sampleCount; i++) {
    let sum = 0;
    let wSum = 0;
    for (let k = -5; k <= 5; k++) {
      const w = 6 - Math.abs(k);
      sum += rawBanks[(i + k + sampleCount) % sampleCount] * w;
      wSum += w;
    }
    samples[i].bankAngle = sum / wSum;
  }

  const halfWidth = config.width * 0.5;
  const puddlesWorld = config.puddles.map((p) => {
    const idx = Math.floor(((p.t % 1) + 1) % 1 * sampleCount) % sampleCount;
    const sp = samples[idx];
    const lat = p.lateral * halfWidth;
    return {
      x: sp.x + sp.nx * lat,
      y: sp.y + lat * Math.sin(sp.bankAngle) + 0.045,
      z: sp.z + sp.nz * lat,
      rx: p.radiusX,
      rz: p.radiusZ,
      tx: sp.tx,
      tz: sp.tz,
      nx: sp.nx,
      nz: sp.nz,
    };
  });

  // Place 4 high-speed neon turbo boost pads along straights & corner exits
  const boostPadFracs = [0.11, 0.34, 0.61, 0.88];
  const boostPadsWorld = boostPadFracs.map((frac, idx) => {
    const sampleIdx = Math.floor(frac * sampleCount) % sampleCount;
    const sp = samples[sampleIdx];
    const latOffset = (idx % 2 === 0 ? -0.18 : 0.18) * halfWidth;
    return {
      x: sp.x + sp.nx * latOffset,
      y: sp.y + latOffset * Math.sin(sp.bankAngle) + 0.04,
      z: sp.z + sp.nz * latOffset,
      tx: sp.tx,
      tz: sp.tz,
      nx: sp.nx,
      nz: sp.nz,
      width: 3.6,
      length: 10.5,
      t: sp.t,
      bankAngle: sp.bankAngle,
    };
  });

  return {
    id: config.id,
    samples,
    totalLength: total,
    width: config.width,
    halfWidth,
    physics: config.physics,
    bounds: { minX, maxX, minZ, maxZ },
    puddlesWorld,
    boostPadsWorld,
  };
}

export function getSampleAtT(spline: TrackSpline, t: number): TrackSample {
  const n = spline.samples.length;
  const wrapped = ((t % 1) + 1) % 1;
  const idx = Math.floor(wrapped * n) % n;
  return spline.samples[idx];
}

export function getStartGridPose(spline: TrackSpline, slotIndex: number): { x: number; y: number; z: number; heading: number } {
  const row = Math.floor(slotIndex / 2);
  const side = slotIndex % 2 === 0 ? -1 : 1;
  const backMeters = 10 + row * 8.5;
  const t = ((1 - backMeters / spline.totalLength) % 1 + 1) % 1;
  const s = getSampleAtT(spline, t);
  const lat = side * Math.min(3.1, spline.halfWidth * 0.42);
  return {
    x: s.x + s.nx * lat,
    y: s.y + lat * Math.sin(s.bankAngle),
    z: s.z + s.nz * lat,
    // Heading angle such that forward vector is (sin(h), cos(h))
    heading: Math.atan2(s.tx, s.tz),
  };
}

export function projectPointToTrack(
  spline: TrackSpline,
  x: number,
  z: number,
  hintIndex?: number
): TrackProjection {
  const samples = spline.samples;
  const n = samples.length;
  let bestIdx = 0;
  let bestDistSq = Infinity;

  if (hintIndex !== undefined && hintIndex >= 0 && hintIndex < n) {
    const window = 28;
    for (let o = -window; o <= window; o++) {
      const i = (hintIndex + o + n) % n;
      const sp = samples[i];
      const dx = x - sp.x;
      const dz = z - sp.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }
    // Fall back to global search if car jumped far away
    if (bestDistSq > 1600) {
      bestDistSq = Infinity;
      for (let i = 0; i < n; i++) {
        const sp = samples[i];
        const dx = x - sp.x;
        const dz = z - sp.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = i;
        }
      }
    }
  } else {
    for (let i = 0; i < n; i++) {
      const sp = samples[i];
      const dx = x - sp.x;
      const dz = z - sp.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }
  }

  const sp = samples[bestIdx];
  const dx = x - sp.x;
  const dz = z - sp.z;
  const lateralOffset = dx * sp.nx + dz * sp.nz;
  const along = dx * sp.tx + dz * sp.tz;
  const stepLen = spline.totalLength / n;
  const t = ((sp.t + along / spline.totalLength) % 1 + 1) % 1;

  // Interpolate height, slope, and bank angle smoothly along tangent & cross-section
  const next = samples[(bestIdx + 1) % n];
  const prev = samples[(bestIdx - 1 + n) % n];
  const slope = (next.y - prev.y) / (2 * stepLen);
  const bankSlope = (next.bankAngle - prev.bankAngle) / (2 * stepLen);
  const bankAngle = sp.bankAngle + along * bankSlope;
  const clampedLat = Math.max(-spline.halfWidth - 4.6, Math.min(spline.halfWidth + 4.6, lateralOffset));
  const y = sp.y + along * slope + clampedLat * Math.sin(bankAngle);
  const slopeAngle = Math.asin(Math.max(-0.45, Math.min(0.45, sp.ty)));

  let surface: SurfaceType = 'asphalt';
  const absLat = Math.abs(lateralOffset);
  if (absLat > spline.halfWidth + 1.3) {
    surface = 'offroad';
  } else if (absLat > spline.halfWidth - 0.35) {
    surface = 'curb';
  }

  let inPuddle = false;
  let puddleCenter: { x: number; z: number; rx: number; rz: number } | undefined;
  for (let i = 0; i < spline.puddlesWorld.length; i++) {
    const p = spline.puddlesWorld[i];
    const pdx = x - p.x;
    const pdz = z - p.z;
    const localN = (pdx * p.nx + pdz * p.nz) / p.rx;
    const localT = (pdx * p.tx + pdz * p.tz) / p.rz;
    if (localN * localN + localT * localT <= 1.0) {
      inPuddle = true;
      surface = 'wet';
      puddleCenter = { x: p.x, z: p.z, rx: p.rx, rz: p.rz };
      break;
    }
  }

  let onBoostPad = false;
  for (let i = 0; i < spline.boostPadsWorld.length; i++) {
    const bp = spline.boostPadsWorld[i];
    const bdx = x - bp.x;
    const bdz = z - bp.z;
    const localN = Math.abs(bdx * bp.nx + bdz * bp.nz);
    const localT = Math.abs(bdx * bp.tx + bdz * bp.tz);
    if (localN <= bp.width * 0.56 && localT <= bp.length * 0.54) {
      onBoostPad = true;
      break;
    }
  }

  return {
    sampleIndex: bestIdx,
    sample: sp,
    lateralOffset,
    distanceSq: bestDistSq,
    t,
    y,
    slopeAngle,
    bankAngle,
    surface,
    inPuddle,
    onBoostPad,
    puddleCenter,
  };
}

export interface ProgressUpdate {
  lap: number;
  checkpoint: number;
  crossedFinish: boolean;
  finishedRace: boolean;
  totalProgress: number;
}

export function advanceLapProgress(
  prevT: number,
  nextT: number,
  lap: number,
  checkpoint: number,
  totalLaps: number,
  numCheckpoints = 4
): ProgressUpdate {
  let nextCheckpoint = checkpoint;
  let nextLap = lap;
  let crossedFinish = false;
  let finishedRace = false;

  // Check sector progression strictly forward (avoid reverse-crossing start/finish exploit)
  const sector = Math.min(numCheckpoints - 1, Math.floor(nextT * numCheckpoints));
  if (sector === checkpoint + 1) {
    nextCheckpoint = sector;
  } else if (sector > checkpoint + 1 && prevT > 0.05) {
    // Allow fast frames skipping at most one sector near middle
    if (sector === checkpoint + 2 && checkpoint < numCheckpoints - 1) {
      nextCheckpoint = sector;
    }
  }

  // Crossed start/finish line forward (from >0.82 to <0.18) with all checkpoints hit
  if (prevT > 0.8 && nextT < 0.2 && checkpoint >= numCheckpoints - 1) {
    nextLap += 1;
    nextCheckpoint = 0;
    crossedFinish = true;
    if (nextLap > totalLaps) {
      finishedRace = true;
    }
  }

  // If on start grid right behind finish line (t > 0.9, checkpoint 0, lap 1), do not count as ahead of lap 1 start
  const effectiveT = nextLap === 1 && nextCheckpoint === 0 && nextT > 0.75 ? nextT - 1 : nextT;
  const totalProgress = (nextLap - 1) + effectiveT;

  return {
    lap: Math.min(nextLap, totalLaps),
    checkpoint: nextCheckpoint,
    crossedFinish,
    finishedRace,
    totalProgress,
  };
}

export function sortRaceStandings<T extends { id: string; finished: boolean; finishTimeMs: number; totalProgress: number }>(
  cars: T[]
): T[] {
  return [...cars].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTimeMs - b.finishTimeMs;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.totalProgress - a.totalProgress;
  });
}

export function isHeadingWrongWay(heading: number, tx: number, tz: number): boolean {
  const fx = Math.sin(heading);
  const fz = Math.cos(heading);
  return fx * tx + fz * tz < -0.35;
}

function hash2D(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbmNoise2D(x: number, z: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for (let o = 0; o < 4; o++) {
    sum += (valueNoise2D(x * freq, z * freq) * 2 - 1) * amp;
    freq *= 2.07;
    amp *= 0.48;
  }
  return sum;
}

export function getTerrainHeightAroundTrack(
  spline: TrackSpline,
  x: number,
  z: number,
  config: TrackConfig
): number {
  const proj = projectPointToTrack(spline, x, z);
  const distFromEdge = Math.abs(proj.lateralOffset) - spline.halfWidth;
  if (distFromEdge <= 2.2) {
    return proj.y - 0.14;
  }

  // Multi-octave FBM noise displacement for organic terrain relief & bumps
  const fbmLarge = fbmNoise2D(x * 0.0085 + 3.1, z * 0.0085 - 2.4);
  const fbmMid = fbmNoise2D(x * 0.024 - 1.7, z * 0.024 + 5.2);
  const ridge = 1 - Math.abs(fbmNoise2D(x * 0.011 + 8.3, z * 0.011 + 1.9));
  const microBump = fbmNoise2D(x * 0.065, z * 0.065) * 0.9;

  const blend = Math.min(1, Math.max(0, (distFromEdge - 2.2) / 26));
  const smoothBlend = blend * blend * (3 - 2 * blend);

  let hill = 0;
  if (config.id === 'coastal') {
    const seaFactor = proj.sample.z > -60 && z > 20 ? -8.8 : 0;
    hill = (fbmLarge * 15 + ridge * 7.5 + fbmMid * 3.2 + microBump + seaFactor + 3.0) * smoothBlend;
    if (z > 48) {
      hill = Math.min(hill, -6.5);
    }
  } else if (config.id === 'alpine') {
    hill = (ridge * 22 + Math.abs(fbmLarge) * 14 + fbmMid * 4.5 + microBump + 2.5) * smoothBlend;
  } else if (config.id === 'canyon') {
    const raw = (Math.abs(fbmLarge * 1.15 + ridge * 0.65) * 20 + fbmMid * 2.4);
    const terrace = Math.floor(raw / 5.2) * 5.2 + Math.pow((raw % 5.2) / 5.2, 3) * 5.2;
    hill = (terrace + microBump * 0.5) * smoothBlend;
  } else {
    // Rolling cyber-valley mounds framing neon skyline
    hill = (fbmLarge * 9.5 + fbmMid * 2.8 + microBump + 1.4) * smoothBlend;
  }

  return proj.y - 0.14 + hill;
}
