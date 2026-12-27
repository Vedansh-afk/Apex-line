import type { BotArchetype, CarCustomization, InputState } from './types';
import type { CarPhysicsState } from './physics';
import { getSampleAtT, type TrackSpline } from './trackMath';

export interface BotProfile {
  id: string;
  name: string;
  archetype: BotArchetype;
  skill: number; // 0.85 .. 1.04
  preferredLane: number; // -0.45 .. 0.45 fraction of halfWidth
  car: CarCustomization;
}

export const BOT_ROSTER: BotProfile[] = [
  {
    id: 'bot-1',
    name: 'M. Rossi',
    archetype: 'apex',
    skill: 1.0,
    preferredLane: -0.18,
    car: {
      chassis: 'prototype',
      paintColor: '#0f766e',
      flakeColor: '#5eead4',
      flakeIntensity: 0.78,
      pearlColor: '#06b6d4',
      pearlStrength: 0.55,
      wheelFinish: 'platinum',
      caliperColor: '#f59e0b',
      wingStyle: 'endurance',
      liveryStyle: 'center',
      liveryColor: '#f8fafc',
      number: '12',
    },
  },
  {
    id: 'bot-2',
    name: 'K. Sato',
    archetype: 'latebraker',
    skill: 0.96,
    preferredLane: 0.22,
    car: {
      chassis: 'valkyrie',
      paintColor: '#d97706',
      flakeColor: '#fde68a',
      flakeIntensity: 0.8,
      pearlColor: '#f97316',
      pearlStrength: 0.5,
      wheelFinish: 'obsidian',
      caliperColor: '#ef4444',
      wingStyle: 'gt',
      liveryStyle: 'twin',
      liveryColor: '#111827',
      number: '88',
    },
  },
  {
    id: 'bot-3',
    name: 'L. Laurent',
    archetype: 'drifter',
    skill: 0.92,
    preferredLane: -0.28,
    car: {
      chassis: 'stradale',
      paintColor: '#e2e8f0',
      flakeColor: '#f8fafc',
      flakeIntensity: 0.6,
      pearlColor: '#38bdf8',
      pearlStrength: 0.4,
      wheelFinish: 'gold',
      caliperColor: '#b91c1c',
      wingStyle: 'street',
      liveryStyle: 'side',
      liveryColor: '#1d4ed8',
      number: '44',
    },
  },
  {
    id: 'bot-4',
    name: 'E. Lindqvist',
    archetype: 'blocker',
    skill: 0.91,
    preferredLane: 0.06,
    car: {
      chassis: 'monza',
      paintColor: '#3f1d6b',
      flakeColor: '#c084fc',
      flakeIntensity: 0.85,
      pearlColor: '#818cf8',
      pearlStrength: 0.65,
      wheelFinish: 'platinum',
      caliperColor: '#22c55e',
      wingStyle: 'street',
      liveryStyle: 'center',
      liveryColor: '#fde68a',
      number: '04',
    },
  },
  {
    id: 'bot-5',
    name: 'D. Morales',
    archetype: 'apex',
    skill: 0.88,
    preferredLane: 0.28,
    car: {
      chassis: 'gt3',
      paintColor: '#1e293b',
      flakeColor: '#94a3b8',
      flakeIntensity: 0.65,
      pearlColor: '#ef4444',
      pearlStrength: 0.45,
      wheelFinish: 'bronze',
      caliperColor: '#f59e0b',
      wingStyle: 'endurance',
      liveryStyle: 'twin',
      liveryColor: '#ef4444',
      number: '77',
    },
  },
];

export function computeBotInput(
  bot: CarPhysicsState,
  profile: BotProfile,
  spline: TrackSpline,
  allCars: CarPhysicsState[],
  leaderProgress: number
): InputState {
  const speed = Math.max(0, bot.speed);
  const lookAheadMeters = Math.min(40, 14 + speed * 0.44);
  const targetT = (bot.trackT + lookAheadMeters / spline.totalLength) % 1;
  const midT = (bot.trackT + (lookAheadMeters + 16) / spline.totalLength) % 1;
  const farT = (bot.trackT + (lookAheadMeters + 36) / spline.totalLength) % 1;
  const targetSample = getSampleAtT(spline, targetT);
  const midSample = getSampleAtT(spline, midT);
  const farSample = getSampleAtT(spline, farT);

  // Dynamic out-in-out racing line target based on upcoming curvature
  const curvature = targetSample.curvature;
  const futureCurv = midSample.curvature;
  let desiredLat = profile.preferredLane * spline.halfWidth;
  if (Math.abs(curvature) > 0.006 || Math.abs(futureCurv) > 0.008) {
    if (profile.archetype === 'apex' || profile.archetype === 'drifter') {
      const sign = Math.abs(curvature) >= Math.abs(futureCurv) ? Math.sign(curvature) : Math.sign(futureCurv);
      desiredLat = -sign * Math.min(0.66, Math.max(Math.abs(curvature), Math.abs(futureCurv)) * 30) * spline.halfWidth;
    } else if (profile.archetype === 'latebraker') {
      desiredLat = Math.sign(curvature) * Math.min(0.42, Math.abs(curvature) * 16) * spline.halfWidth;
    }
  }

  // Smarter overtaking & car avoidance (checks both sides and shifts toward open lane)
  const fx = Math.sin(bot.heading);
  const fz = Math.cos(bot.heading);
  let drafting = false;
  let blockLeft = 0;
  let blockRight = 0;
  for (let i = 0; i < allCars.length; i++) {
    const other = allCars[i];
    if (other.id === bot.id) continue;
    const dx = other.x - bot.x;
    const dz = other.z - bot.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 22 && dist > 0.1) {
      const ahead = dx * fx + dz * fz;
      const right = -dx * fz + dz * fx;
      if (ahead > 4 && ahead < 20 && Math.abs(right) < 2.2) {
        drafting = true;
      }
      if (ahead > 0.5 && ahead < 16 && Math.abs(right) < 4.2) {
        if (right >= 0) blockRight += 1 / Math.max(1, ahead);
        else blockLeft += 1 / Math.max(1, ahead);
      }
    }
  }
  if (blockRight > 0 || blockLeft > 0) {
    const passDir = blockRight > blockLeft ? -1 : 1;
    desiredLat += passDir * 3.8;
  }

  desiredLat = Math.max(-spline.halfWidth * 0.72, Math.min(spline.halfWidth * 0.72, desiredLat));

  const tx = targetSample.x + targetSample.nx * desiredLat;
  const tz = targetSample.z + targetSample.nz * desiredLat;

  const toX = tx - bot.x;
  const toZ = tz - bot.z;
  const targetHeading = Math.atan2(toX, toZ);
  let headingErr = targetHeading - bot.heading;
  while (headingErr > Math.PI) headingErr -= Math.PI * 2;
  while (headingErr < -Math.PI) headingErr += Math.PI * 2;

  const steer = Math.max(-1, Math.min(1, -headingErr * 2.25));

  // 3-horizon corner speed planning for smooth braking before hairpins
  const maxCurv = Math.max(Math.abs(curvature), Math.abs(midSample.curvature) * 0.92, Math.abs(farSample.curvature) * 0.78);
  const brakeBias = profile.archetype === 'latebraker' ? 1.12 : profile.archetype === 'drifter' ? 0.97 : 1.02;
  const cornerSpeedCap = maxCurv > 0.007 ? (26.5 / Math.sqrt(maxCurv * 62)) * profile.skill * brakeBias : 96;

  // Competitive pack balancing (gentle rubber-banding keeps races exciting)
  const progressGap = leaderProgress - bot.totalProgress;
  const catchup = Math.max(-0.08, Math.min(0.12, progressGap * 0.38));
  const targetSpeed = Math.min(84 * (profile.skill + catchup), cornerSpeedCap);

  let throttle = 0;
  let brake = 0;
  let handbrake = false;
  let boost = false;

  if (speed < targetSpeed - 1.5) {
    throttle = Math.abs(headingErr) > 0.45 ? 0.65 : 1.0;
  } else if (speed > targetSpeed + 4.5) {
    brake = Math.min(1.0, (speed - targetSpeed) * 0.095);
    if (profile.archetype === 'drifter' && maxCurv > 0.017 && speed > 28) {
      handbrake = true;
    }
  } else {
    throttle = 0.52;
  }

  // Straightaway & slipstream nitro boost
  if (maxCurv < 0.0075 && bot.nitro > 38 && Math.abs(headingErr) < 0.14 && (progressGap > 0.03 || drafting)) {
    boost = true;
  }

  if (Math.abs(bot.lateralOffset) > spline.halfWidth + 0.5) {
    throttle = Math.min(throttle, 0.74);
  }

  return { throttle, brake, steer, handbrake, boost };
}
