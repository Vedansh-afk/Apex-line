import { CHASSIS_SPECS, type CarChassis, type InputState, type SurfaceType } from './types';
import {
  advanceLapProgress,
  isHeadingWrongWay,
  projectPointToTrack,
  type TrackSpline,
} from './trackMath';

export interface CarPhysicsState {
  id: string;
  chassis: CarChassis;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  heading: number; // radians, forward = (sin(h), cos(h))
  angularVel: number; // rad/s
  steerAngle: number; // front wheel angle in rad
  speed: number; // signed forward speed m/s
  lateralSpeed: number; // m/s
  slipAngle: number; // radians
  rpm: number; // 1200..8600
  gear: number; // -1, 1..6
  nitro: number; // 0..100
  boosting: boolean;
  drifting: boolean;
  handbraking: boolean;
  brakeLight: boolean;
  pitch: number; // rad (weight transfer)
  roll: number; // rad (body roll)
  roadPitchAngle: number; // rad (road longitudinal incline alignment)
  roadRollAngle: number; // rad (road cross-section bank alignment)
  suspensionBumpY: number; // meters vertical curb/offroad chatter
  wheelSpin: number; // rad cumulative
  surface: SurfaceType;
  inPuddle: boolean;
  onBoostPad: boolean;
  sampleIndex: number;
  trackT: number;
  prevTrackT: number;
  lateralOffset: number;
  lap: number;
  checkpoint: number;
  totalProgress: number;
  lapStartTimeMs: number;
  bestLapMs: number | null;
  totalTimeMs: number;
  finishTimeMs: number;
  finished: boolean;
  wrongWay: boolean;
  driftScore: number;
  driftCombo: number;
  driftDuration: number;
  driftBoostTimer: number;
  maxSpeedKmh: number;
  collisionImpulse: number; // transient pulse for hitstop/shake/audio
  puddleSplashIntensity: number; // 0..1
}

const GEAR_RATIOS = [0, 3.15, 2.22, 1.62, 1.24, 0.98, 0.8];
const GEAR_MAX_SPEEDS = [0, 18, 30, 44, 58, 74, 96];

const SURFACE_GRIP: Record<SurfaceType, number> = {
  asphalt: 1.0,
  curb: 0.9,
  wet: 0.72,
  offroad: 0.56,
};

const SURFACE_DRAG: Record<SurfaceType, number> = {
  asphalt: 0.0,
  curb: 0.05,
  wet: 0.16,
  offroad: 0.78,
};

export function createInitialCarState(
  id: string,
  chassis: CarChassis,
  pose: { x: number; y: number; z: number; heading: number },
  sampleIndex = 0,
  trackT = 0.98
): CarPhysicsState {
  return {
    id,
    chassis,
    x: pose.x,
    y: pose.y,
    z: pose.z,
    vx: 0,
    vz: 0,
    heading: pose.heading,
    angularVel: 0,
    steerAngle: 0,
    speed: 0,
    lateralSpeed: 0,
    slipAngle: 0,
    rpm: 1400,
    gear: 1,
    nitro: 100,
    boosting: false,
    drifting: false,
    handbraking: false,
    brakeLight: false,
    pitch: 0,
    roll: 0,
    roadPitchAngle: 0,
    roadRollAngle: 0,
    suspensionBumpY: 0,
    wheelSpin: 0,
    surface: 'asphalt',
    inPuddle: false,
    onBoostPad: false,
    sampleIndex,
    trackT,
    prevTrackT: trackT,
    lateralOffset: 0,
    lap: 1,
    checkpoint: 0,
    totalProgress: trackT > 0.75 ? trackT - 1 : trackT,
    lapStartTimeMs: 0,
    bestLapMs: null,
    totalTimeMs: 0,
    finishTimeMs: 0,
    finished: false,
    wrongWay: false,
    driftScore: 0,
    driftCombo: 0,
    driftDuration: 0,
    driftBoostTimer: 0,
    maxSpeedKmh: 0,
    collisionImpulse: 0,
    puddleSplashIntensity: 0,
  };
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function selectGearAndRpm(forwardSpeed: number, throttle: number, currentGear: number): { gear: number; rpm: number } {
  const absSpeed = Math.abs(forwardSpeed);
  if (forwardSpeed < -0.6) {
    const rpm = clamp(1800 + absSpeed * 260, 1500, 7600);
    return { gear: -1, rpm };
  }

  let gear = Math.max(1, currentGear);
  while (gear < 6 && absSpeed > GEAR_MAX_SPEEDS[gear] * 0.94) gear++;
  while (gear > 1 && absSpeed < GEAR_MAX_SPEEDS[gear - 1] * 0.72) gear--;

  const gearMin = gear === 1 ? 0 : GEAR_MAX_SPEEDS[gear - 1] * 0.56;
  const gearMax = GEAR_MAX_SPEEDS[gear];
  const ratio = clamp((absSpeed - gearMin) / Math.max(1, gearMax - gearMin), 0, 1);
  const idleBump = absSpeed < 2 ? throttle * 2400 : 0;
  const rpm = clamp(1400 + ratio * 6800 + idleBump, 1300, 8600);
  return { gear, rpm };
}

export function stepCarPhysics(
  car: CarPhysicsState,
  input: InputState,
  spline: TrackSpline,
  rawDt: number,
  raceTimeMs: number,
  totalLaps: number,
  wetnessFactor = 0.15,
  elapsedSec = 0
): void {
  const dt = clamp(rawDt, 0.001, 0.05);
  const spec = CHASSIS_SPECS[car.chassis];
  const mapPhys = spline.physics ?? {
    asphaltGrip: 1.0,
    curbGrip: 0.9,
    puddleGrip: 0.72,
    offroadGrip: 0.56,
    offroadDrag: 0.78,
    gravityScale: 1.0,
    bankScale: 0.08,
    aeroAirDensity: 1.0,
    crosswindStrength: 0,
    curbBumpAmp: 0.032,
  };

  car.collisionImpulse = 0;
  car.puddleSplashIntensity = 0;

  // Responsive speed-adaptive steering curve (snappy turn-in + crisp return to center)
  const maxSteerAtSpeed = clamp(0.58 - Math.abs(car.speed) * 0.0042, 0.22, 0.58);
  const steerCurved = Math.sign(-input.steer) * Math.pow(Math.abs(input.steer), 0.92);
  const targetSteer = clamp(steerCurved, -1, 1) * maxSteerAtSpeed;
  const steerRate = Math.abs(input.steer) < 0.05 ? 14.0 : 12.0;
  car.steerAngle += (targetSteer - car.steerAngle) * Math.min(1, dt * steerRate);

  const sinH = Math.sin(car.heading);
  const cosH = Math.cos(car.heading);
  // Local basis: forward = (sinH, cosH), right = (-cosH, sinH)
  const rightX = -cosH;
  const rightZ = sinH;

  let vForward = car.vx * sinH + car.vz * cosH;
  let vLateral = car.vx * rightX + car.vz * rightZ;

  // Map-specific surface grip & rain wetness
  const wetMod = car.surface === 'asphalt' ? 1 - wetnessFactor * 0.16 : 1.0;
  const baseSurfaceGrip =
    car.surface === 'asphalt' ? mapPhys.asphaltGrip :
    car.surface === 'curb' ? mapPhys.curbGrip :
    car.surface === 'wet' ? mapPhys.puddleGrip :
    mapPhys.offroadGrip;
  const surfaceGrip = (baseSurfaceGrip ?? SURFACE_GRIP[car.surface]) * wetMod;
  const offroadDrag = car.surface === 'offroad' ? mapPhys.offroadDrag : SURFACE_DRAG[car.surface];

  // Turbo / Nitro boost (manual turbo + drift-release mini-turbo + boost pad surge)
  car.handbraking = input.handbrake;
  if (car.driftBoostTimer > 0) {
    car.driftBoostTimer = Math.max(0, car.driftBoostTimer - dt);
  }
  const manualBoost = input.boost && car.nitro > 3 && vForward > 2 && !car.finished;
  const padOrDriftBoost = (car.driftBoostTimer > 0 || car.onBoostPad) && !car.finished;
  const canBoost = manualBoost || padOrDriftBoost;
  car.boosting = canBoost;
  if (manualBoost) {
    car.nitro = Math.max(0, car.nitro - dt * 28);
  } else {
    // Drifting rapidly refills turbo gauge (rewarding chained slides!)
    const refillRate = car.drifting ? 26 : 5.5;
    car.nitro = Math.min(100, car.nitro + dt * refillRate);
  }
  if (car.onBoostPad && !car.finished) {
    car.nitro = Math.min(100, car.nitro + dt * 60);
    car.driftBoostTimer = Math.max(car.driftBoostTimer, 0.75);
  }

  // Longitudinal forces
  let longForce = 0;
  const throttle = clamp(input.throttle, 0, 1);
  const brake = clamp(input.brake, 0, 1);
  car.brakeLight = brake > 0.1 || input.handbrake;

  const boostMult = canBoost ? (manualBoost ? 1.58 : 1.44) : 1.0;
  const gearTorqueFactor = car.gear > 0 ? clamp(0.62 + GEAR_RATIOS[car.gear] * 0.25, 0.66, 1.38) : 0.85;
  const speedCap = spec.maxSpeedMs * (canBoost ? 1.24 : 1.0) * (car.surface === 'offroad' ? 0.68 : 1.0);

  if (throttle > 0.01 || padOrDriftBoost) {
    const effThrottle = Math.max(throttle, padOrDriftBoost ? 1.0 : 0);
    if (vForward < -0.8) {
      longForce += spec.brakeForce * effThrottle;
    } else if (vForward < speedCap) {
      const taper = clamp(1 - Math.pow(Math.max(0, vForward) / speedCap, 2.3), 0.14, 1);
      longForce += spec.engineForce * effThrottle * gearTorqueFactor * boostMult * taper;
    }
  }

  if (brake > 0.01) {
    if (vForward > 0.8) {
      longForce -= spec.brakeForce * brake;
    } else if (vForward > -20) {
      longForce -= spec.engineForce * 0.45 * brake;
    }
  }

  // Handbrake gently checks speed into corners without killing drift momentum
  if (input.handbrake && Math.abs(vForward) > 4) {
    const hbFactor = throttle > 0.2 ? 0.22 : 0.52;
    longForce -= Math.sign(vForward) * spec.brakeForce * hbFactor;
  }

  // Map elevation slope gravity, super-elevation banking assist & crosswind forces
  const preSample = spline.samples[Math.max(0, Math.min(spline.samples.length - 1, car.sampleIndex))];
  const slopeGravF = -spec.mass * 9.81 * preSample.ty * mapPhys.gravityScale;
  const bankGravF = -spec.mass * 9.81 * Math.sin(preSample.bankAngle) * mapPhys.gravityScale;
  const gust = mapPhys.crosswindStrength * Math.sin(car.trackT * 18.8 + elapsedSec * 0.45) * (0.55 + 0.45 * Math.cos(elapsedSec * 0.27));
  const envFx = preSample.tx * slopeGravF + preSample.nx * (bankGravF + gust);
  const envFz = preSample.tz * slopeGravF + preSample.nz * (bankGravF + gust);
  const envLongForce = envFx * sinH + envFz * cosH;
  const envLatAccel = (envFx * rightX + envFz * rightZ) / spec.mass;

  // Aerodynamic drag (air density varies with altitude) + rolling resistance + slope/wind
  const aeroDrag = 0.44 * mapPhys.aeroAirDensity * vForward * Math.abs(vForward);
  const rollingRes = (260 + offroadDrag * 3800) * vForward;
  const longAccel = (longForce + envLongForce - aeroDrag - rollingRes) / spec.mass;

  vForward += longAccel * dt;
  if (throttle < 0.05 && brake < 0.05 && !padOrDriftBoost && Math.abs(vForward) < 0.35 && Math.abs(preSample.ty) < 0.035) {
    vForward = 0;
  }

  // Downforce aids high-speed grip (scaled by air density)
  const speedSq = vForward * vForward;
  const downforceBonus = (spec.downforce * mapPhys.aeroAirDensity * speedSq) / (spec.mass * 16);
  const totalGrip = spec.grip * surfaceGrip * (1 + clamp(downforceBonus, 0, 0.55));

  // Detect natural high-speed power-slide drift OR intentional handbrake drift
  const sharpTurnPower = Math.abs(input.steer) > 0.65 && Math.abs(vForward) > 22 && throttle > 0.4;
  const driftSlipActive = input.handbrake || (car.drifting && Math.abs(vForward) > 10 && Math.abs(input.steer) > 0.15) || sharpTurnPower;

  // Slip angle & Pacejka-like lateral force
  const absFwd = Math.max(Math.abs(vForward), 1.5);
  car.slipAngle = Math.atan2(vLateral, absFwd);
  const driftBias = input.handbrake ? 0.26 : driftSlipActive ? 0.56 : 1.0;
  const maxLatAccel = 19.0 * totalGrip * driftBias;

  // Lateral damping opposes sideways velocity (lower during handbrake/slide for silky controllable drifts!)
  const latStiffness = input.handbrake ? 2.8 : driftSlipActive ? 5.6 : car.inPuddle ? 6.2 : 11.4;
  const desiredLatAccel = clamp(-vLateral * latStiffness * totalGrip, -maxLatAccel, maxLatAccel);
  vLateral += (desiredLatAccel + envLatAccel) * dt;

  // Angular steering response (controlled arcade power-slide — never spins out 90°!)
  const dirSign = vForward >= -0.2 ? 1 : -1;
  const wheelbase = spec.length * 0.58;
  const yawBoost = input.handbrake ? 1.25 : driftSlipActive ? 1.08 : 0.96;
  const rawYaw = (vForward / wheelbase) * Math.tan(car.steerAngle) * yawBoost;
  const maxYaw = input.handbrake ? 1.95 : driftSlipActive ? 1.48 : 1.32;
  const speedFade = clamp(Math.abs(vForward) / 4.2, 0, 1);
  const driftOversteer = input.handbrake
    ? Math.sign(-input.steer) * 0.55 * speedFade
    : driftSlipActive
      ? Math.sign(-input.steer) * 0.16 * speedFade
      : 0;
  // Counter-steer damping prevents uncontrollable helicopter spins at high speed
  const slipDamp = Math.abs(car.slipAngle) > 0.65 ? 0.35 : 1.0;
  const targetYawRate = clamp(rawYaw * slipDamp + driftOversteer, -maxYaw, maxYaw);

  car.angularVel += (targetYawRate - car.angularVel) * Math.min(1, dt * (input.handbrake ? 6.5 : 8.5));
  if (Math.abs(vForward) < 0.25) {
    car.angularVel *= 0.8;
  }

  // Integrate heading first, then convert local velocity deltas back in the PRE-rotation basis
  // so turning or pulling the handbrake naturally kicks the tail out into a real sideways drift!
  car.heading += car.angularVel * dt * (dirSign < 0 ? 0.9 : 1);
  car.vx = sinH * vForward + rightX * vLateral;
  car.vz = cosH * vForward + rightZ * vLateral;

  const newSin = Math.sin(car.heading);
  const newCos = Math.cos(car.heading);
  const newRightX = -newCos;
  const newRightZ = newSin;

  car.x += car.vx * dt;
  car.z += car.vz * dt;

  // Track projection & boundary barrier physics
  const proj = projectPointToTrack(spline, car.x, car.z, car.sampleIndex);
  car.sampleIndex = proj.sampleIndex;
  car.y = proj.y;
  car.surface = proj.surface;
  car.inPuddle = proj.inPuddle;
  car.onBoostPad = proj.onBoostPad;
  car.lateralOffset = proj.lateralOffset;
  car.prevTrackT = car.trackT;
  car.trackT = proj.t;

  // Outer guardrail barrier
  const barrierLimit = spline.halfWidth + 4.4;
  if (Math.abs(proj.lateralOffset) > barrierLimit) {
    const sign = Math.sign(proj.lateralOffset);
    const excess = Math.abs(proj.lateralOffset) - barrierLimit;
    car.x -= proj.sample.nx * sign * excess;
    car.z -= proj.sample.nz * sign * excess;
    car.lateralOffset = sign * barrierLimit;

    const vn = car.vx * proj.sample.nx * sign + car.vz * proj.sample.nz * sign;
    if (vn > 0) {
      car.collisionImpulse = Math.max(car.collisionImpulse, clamp(vn / 18, 0.15, 1.0));
      car.vx -= proj.sample.nx * sign * vn * 1.28;
      car.vz -= proj.sample.nz * sign * vn * 1.28;
      // Friction scrape along barrier
      car.vx *= 0.91;
      car.vz *= 0.91;
      car.angularVel *= 0.45;
    }
  }

  // Immediate neon boost pad surge on the exact frame the car hits the pad
  if (car.onBoostPad && !car.finished) {
    car.boosting = true;
    car.nitro = Math.min(100, car.nitro + dt * 80);
    car.driftBoostTimer = Math.max(car.driftBoostTimer, 0.8);
  }

  // Re-evaluate local velocities post-collision
  car.speed = car.vx * newSin + car.vz * newCos;
  car.lateralSpeed = car.vx * newRightX + car.vz * newRightZ;

  // Drift detection, live combo & drift-release mini-turbo boost
  const absSpeed = Math.abs(car.speed);
  const wasDrifting = car.drifting;
  car.drifting =
    absSpeed > 8 &&
    (Math.abs(car.lateralSpeed) > 2.4 || (input.handbrake && Math.abs(input.steer) > 0.15));
  if (car.drifting && !car.finished && car.surface !== 'offroad') {
    car.driftDuration += dt;
    const slipRate = Math.max(Math.abs(car.lateralSpeed), input.handbrake ? 3.2 : 0);
    car.driftCombo += slipRate * absSpeed * dt * 0.85;
    car.driftScore += slipRate * absSpeed * dt * 0.85;
  } else {
    if (wasDrifting && car.driftDuration > 0.85 && throttle > 0.4 && !car.finished) {
      // Reward releasing a sustained slide with a snappy mini-turbo burst!
      car.driftBoostTimer = Math.max(car.driftBoostTimer, Math.min(1.15, car.driftDuration * 0.45));
    }
    car.driftDuration = 0;
    car.driftCombo = 0;
  }

  // Puddle splash signal for water ripple simulation & spray particles
  if (car.inPuddle && absSpeed > 3) {
    car.puddleSplashIntensity = clamp(absSpeed / 32, 0.15, 1.0);
  }

  // Transmission & suspension pitch/roll
  const gearData = selectGearAndRpm(car.speed, throttle, car.gear);
  car.gear = gearData.gear;
  car.rpm += (gearData.rpm - car.rpm) * Math.min(1, dt * 14);

  const targetPitch = clamp(-longAccel * 0.0028, -0.055, 0.05);
  const lateralAccel = car.angularVel * car.speed;
  const targetRoll = clamp(lateralAccel * 0.0024, -0.085, 0.085);
  car.pitch += (targetPitch - car.pitch) * Math.min(1, dt * 8.5);
  car.roll += (targetRoll - car.roll) * Math.min(1, dt * 9.0);
  car.wheelSpin += (car.speed / 0.36) * dt;

  // Align chassis smoothly with road elevation slope & super-elevation banking + curb/offroad chatter
  const projSp = proj.sample;
  const sinBank = Math.sin(proj.bankAngle);
  const gradX = projSp.tx * projSp.ty + projSp.nx * sinBank;
  const gradZ = projSp.tz * projSp.ty + projSp.nz * sinBank;
  const fwdSlope = newSin * gradX + newCos * gradZ;
  const rightSlope = newRightX * gradX + newRightZ * gradZ;
  const targetRoadPitch = -Math.asin(clamp(fwdSlope, -0.4, 0.4));
  const targetRoadRoll = -Math.asin(clamp(rightSlope, -0.35, 0.35));
  car.roadPitchAngle += (targetRoadPitch - car.roadPitchAngle) * Math.min(1, dt * 16);
  car.roadRollAngle += (targetRoadRoll - car.roadRollAngle) * Math.min(1, dt * 16);

  const speedChatterScale = clamp(absSpeed / 16, 0, 1);
  const targetBump =
    car.surface === 'curb' && absSpeed > 2
      ? Math.sin(car.wheelSpin * 2.4) * mapPhys.curbBumpAmp * speedChatterScale
      : car.surface === 'offroad' && absSpeed > 2
        ? Math.sin(car.wheelSpin * 1.15) * (mapPhys.curbBumpAmp * 1.85) * speedChatterScale
        : 0;
  car.suspensionBumpY += (targetBump - car.suspensionBumpY) * Math.min(1, dt * 24);

  // Lap & checkpoint update
  if (!car.finished && raceTimeMs >= 0) {
    const progress = advanceLapProgress(
      car.prevTrackT,
      car.trackT,
      car.lap,
      car.checkpoint,
      totalLaps
    );
    if (progress.crossedFinish) {
      const lapDuration = raceTimeMs - car.lapStartTimeMs;
      if (lapDuration > 4000) {
        if (car.bestLapMs === null || lapDuration < car.bestLapMs) {
          car.bestLapMs = lapDuration;
        }
      }
      car.lapStartTimeMs = raceTimeMs;
    }
    car.lap = progress.lap;
    car.checkpoint = progress.checkpoint;
    car.totalProgress = progress.totalProgress;
    car.totalTimeMs = raceTimeMs;
    if (progress.finishedRace) {
      car.finished = true;
      car.finishTimeMs = raceTimeMs;
    }
  }

  car.wrongWay = absSpeed > 3 && isHeadingWrongWay(car.heading, proj.sample.tx, proj.sample.tz);
  const kmh = absSpeed * 3.6;
  if (kmh > car.maxSpeedKmh) car.maxSpeedKmh = kmh;
}

export function resolveCarCollision(a: CarPhysicsState, b: CarPhysicsState): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const distSq = dx * dx + dz * dz;
  const minDist = 2.65;
  if (distSq >= minDist * minDist || distSq < 0.0001) return 0;

  const dist = Math.sqrt(distSq);
  const nx = dx / dist;
  const nz = dz / dist;
  const overlap = (minDist - dist) * 0.5;

  a.x -= nx * overlap;
  a.z -= nz * overlap;
  b.x += nx * overlap;
  b.z += nz * overlap;

  const rvx = b.vx - a.vx;
  const rvz = b.vz - a.vz;
  const relNormal = rvx * nx + rvz * nz;
  if (relNormal > 0) return 0;

  const restitution = 0.42;
  const j = -(1 + restitution) * relNormal * 0.5;
  a.vx -= nx * j;
  a.vz -= nz * j;
  b.vx += nx * j;
  b.vz += nz * j;

  const impactStrength = clamp(Math.abs(relNormal) / 22, 0.15, 1.0);
  a.collisionImpulse = Math.max(a.collisionImpulse, impactStrength);
  b.collisionImpulse = Math.max(b.collisionImpulse, impactStrength);
  return impactStrength;
}
