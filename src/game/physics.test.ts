import test from 'node:test';
import assert from 'node:assert/strict';
import { TRACKS } from './tracks';
import { buildTrackSpline, getStartGridPose } from './trackMath';
import { createInitialCarState, resolveCarCollision, stepCarPhysics } from './physics';

test('car accelerates smoothly, shifts gears, and gains RPM under throttle', () => {
  const spline = buildTrackSpline(TRACKS.coastal, 240);
  const pose = getStartGridPose(spline, 0);
  const car = createInitialCarState('p1', 'valkyrie', pose);

  for (let i = 0; i < 160; i++) {
    stepCarPhysics(car, { throttle: 1, brake: 0, steer: 0, handbrake: false, boost: false }, spline, 1 / 60, i * 16.6, 3, 0);
  }
  assert.ok(car.speed > 28, `Expected speed > 28 m/s, got ${car.speed}`);
  assert.ok(car.gear >= 3, `Expected gear >= 3, got ${car.gear}`);
  assert.ok(car.rpm > 3500, 'Expected elevated RPM');
});

test('braking slows the car and illuminates brake lights', () => {
  const spline = buildTrackSpline(TRACKS.coastal, 240);
  const pose = getStartGridPose(spline, 0);
  const car = createInitialCarState('p1', 'valkyrie', pose);
  car.vx = Math.sin(car.heading) * 40;
  car.vz = Math.cos(car.heading) * 40;
  car.speed = 40;

  stepCarPhysics(car, { throttle: 0, brake: 1, steer: 0, handbrake: false, boost: false }, spline, 1 / 60, 1000, 3, 0);
  assert.equal(car.brakeLight, true);
  assert.ok(car.speed < 40, 'Braking must reduce speed');
});

test('nitro boost consumes fuel and yields higher acceleration', () => {
  const spline = buildTrackSpline(TRACKS.coastal, 240);
  const pose = getStartGridPose(spline, 0);
  const normal = createInitialCarState('a', 'valkyrie', pose);
  const boosted = createInitialCarState('b', 'valkyrie', pose);

  for (let i = 0; i < 90; i++) {
    stepCarPhysics(normal, { throttle: 1, brake: 0, steer: 0, handbrake: false, boost: false }, spline, 1 / 60, i * 16, 3, 0);
    stepCarPhysics(boosted, { throttle: 1, brake: 0, steer: 0, handbrake: false, boost: true }, spline, 1 / 60, i * 16, 3, 0);
  }
  assert.ok(boosted.speed > normal.speed + 3, 'Boosted car should be faster');
  assert.ok(boosted.nitro < 95, 'Nitro tank should drain while boosting');
});

test('barrier collision clamps car inside track corridor', () => {
  const spline = buildTrackSpline(TRACKS.coastal, 240);
  const s = spline.samples[30];
  const car = createInitialCarState('p1', 'stradale', {
    x: s.x + s.nx * (spline.halfWidth + 10),
    y: s.y,
    z: s.z + s.nz * (spline.halfWidth + 10),
    heading: Math.atan2(s.nx, s.nz),
  }, 30, s.t);
  car.vx = s.nx * 25;
  car.vz = s.nz * 25;

  stepCarPhysics(car, { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false }, spline, 1 / 60, 1000, 3, 0);
  assert.ok(Math.abs(car.lateralOffset) <= spline.halfWidth + 4.5);
  assert.ok(car.collisionImpulse > 0);
});

test('resolveCarCollision separates overlapping vehicles and triggers impulse', () => {
  const spline = buildTrackSpline(TRACKS.coastal, 240);
  const s = spline.samples[10];
  const a = createInitialCarState('a', 'valkyrie', { x: s.x, y: s.y, z: s.z, heading: 0 });
  const b = createInitialCarState('b', 'valkyrie', { x: s.x + 1.4, y: s.y, z: s.z, heading: 0 });
  a.vx = 10;
  b.vx = -10;

  const impulse = resolveCarCollision(a, b);
  assert.ok(impulse > 0);
  assert.ok(Math.hypot(b.x - a.x, b.z - a.z) >= 2.6);
  assert.ok(a.vx < b.vx);
});

test('handbrake initiates drift, scores points, and recharges turbo', () => {
  const spline = buildTrackSpline(TRACKS.twilight, 240);
  const pose = getStartGridPose(spline, 0);
  const car = createInitialCarState('p1', 'valkyrie', pose);
  car.vx = Math.sin(car.heading) * 32;
  car.vz = Math.cos(car.heading) * 32;
  car.speed = 32;
  car.nitro = 40;

  for (let i = 0; i < 20; i++) {
    stepCarPhysics(car, { throttle: 1, brake: 0, steer: 1, handbrake: true, boost: false }, spline, 1 / 60, i * 16.6, 3, 0.2);
  }
  assert.equal(car.drifting, true, `Car should be actively drifting (speed=${car.speed.toFixed(1)}, lat=${car.lateralSpeed.toFixed(1)}, offset=${car.lateralOffset.toFixed(1)})`);
  assert.ok(car.driftScore > 25, `Expected drift score > 25, got ${car.driftScore}`);
  assert.ok(car.nitro > 45, `Expected drifting to recharge turbo from 40, got ${car.nitro}`);
});

test('driving over a neon boost pad triggers turbo surge and refills gauge', () => {
  const spline = buildTrackSpline(TRACKS.twilight, 240);
  const bp = spline.boostPadsWorld[0];
  const car = createInitialCarState('p1', 'valkyrie', {
    x: bp.x,
    y: bp.y,
    z: bp.z,
    heading: Math.atan2(bp.tx, bp.tz),
  });
  car.vx = bp.tx * 25;
  car.vz = bp.tz * 25;
  car.speed = 25;
  car.nitro = 50;

  stepCarPhysics(car, { throttle: 1, brake: 0, steer: 0, handbrake: false, boost: false }, spline, 1 / 60, 1000, 3, 0);
  assert.equal(car.onBoostPad, true, 'Expected car to detect boost pad');
  assert.equal(car.boosting, true, 'Boost pad should trigger boosting state');
  assert.ok(car.nitro > 50, 'Boost pad should add turbo energy');
});

test('alpine uphill climbs slower than downhill descent under identical throttle', () => {
  const spline = buildTrackSpline(TRACKS.alpine, 240);
  let climbIdx = 0;
  let descendIdx = 0;
  spline.samples.forEach((s, idx) => {
    if (s.ty > spline.samples[climbIdx].ty) climbIdx = idx;
    if (s.ty < spline.samples[descendIdx].ty) descendIdx = idx;
  });

  const cSample = spline.samples[climbIdx];
  const dSample = spline.samples[descendIdx];
  assert.ok(cSample.ty > 0.04 && dSample.ty < -0.04, 'Alpine track must have steep climb and descent');

  const climber = createInitialCarState('up', 'valkyrie', {
    x: cSample.x, y: cSample.y, z: cSample.z, heading: Math.atan2(cSample.tx, cSample.tz),
  }, climbIdx, cSample.t);
  const descender = createInitialCarState('down', 'valkyrie', {
    x: dSample.x, y: dSample.y, z: dSample.z, heading: Math.atan2(dSample.tx, dSample.tz),
  }, descendIdx, dSample.t);

  for (let i = 0; i < 45; i++) {
    stepCarPhysics(climber, { throttle: 0.7, brake: 0, steer: 0, handbrake: false, boost: false }, spline, 1 / 60, i * 16.6, 3, 0, i * 0.016);
    stepCarPhysics(descender, { throttle: 0.7, brake: 0, steer: 0, handbrake: false, boost: false }, spline, 1 / 60, i * 16.6, 3, 0, i * 0.016);
  }
  assert.ok(descender.speed > climber.speed + 0.6, `Downhill (${descender.speed.toFixed(2)}) must out-accelerate uphill (${climber.speed.toFixed(2)})`);
  assert.ok(climber.roadPitchAngle < -0.02, 'Uphill car nose should pitch upward');
  assert.ok(descender.roadPitchAngle > 0.02, 'Downhill car nose should pitch downward');
});

test('coast-to-wet grip profile yields higher lateral cornering retention on coastal vs twilight', () => {
  const drySpline = buildTrackSpline(TRACKS.coastal, 240);
  const wetSpline = buildTrackSpline(TRACKS.twilight, 240);
  const dryPose = getStartGridPose(drySpline, 0);
  const wetPose = getStartGridPose(wetSpline, 0);

  const dryCar = createInitialCarState('dry', 'stradale', dryPose);
  const wetCar = createInitialCarState('wet', 'stradale', wetPose);
  dryCar.vx = Math.sin(dryPose.heading) * 30 + (-Math.cos(dryPose.heading)) * 5;
  dryCar.vz = Math.cos(dryPose.heading) * 30 + Math.sin(dryPose.heading) * 5;
  wetCar.vx = Math.sin(wetPose.heading) * 30 + (-Math.cos(wetPose.heading)) * 5;
  wetCar.vz = Math.cos(wetPose.heading) * 30 + Math.sin(wetPose.heading) * 5;

  stepCarPhysics(dryCar, { throttle: 0.6, brake: 0, steer: 0, handbrake: false, boost: false }, drySpline, 1 / 60, 1000, 3, TRACKS.coastal.wetness);
  stepCarPhysics(wetCar, { throttle: 0.6, brake: 0, steer: 0, handbrake: false, boost: false }, wetSpline, 1 / 60, 1000, 3, TRACKS.twilight.wetness);

  // Higher grip damps unwanted lateral slide speed faster
  assert.ok(Math.abs(dryCar.lateralSpeed) < Math.abs(wetCar.lateralSpeed), 'Dry coastal asphalt must damp lateral slip more firmly than wet twilight asphalt');
});


