import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceSectorTelemetry,
  computeAeroMode,
  createSectorTracker,
  getTrackSectorIndex,
  sampleGhostPose,
  stepTireTemperature,
} from './telemetry';

test('track sector index partitions normalized arc length cleanly into S1, S2, S3', () => {
  assert.equal(getTrackSectorIndex(0.0), 0);
  assert.equal(getTrackSectorIndex(0.32), 0);
  assert.equal(getTrackSectorIndex(0.34), 1);
  assert.equal(getTrackSectorIndex(0.66), 1);
  assert.equal(getTrackSectorIndex(0.68), 2);
  assert.equal(getTrackSectorIndex(0.99), 2);
});

test('sector telemetry records purple, green, and amber sector splits across laps', () => {
  const sessionBest: [number | null, number | null, number | null] = [null, null, null];
  const tracker = createSectorTracker(0);

  // Lap 1 completes S1 in 12.0s, S2 in 14.0s, S3 in 11.0s
  advanceSectorTelemetry(tracker, 0.32, 0.35, false, 12000, sessionBest);
  assert.equal(tracker.currentSectorsMs[0], 12000);
  assert.equal(tracker.statuses[0], 'purple');
  assert.equal(sessionBest[0], 12000);

  advanceSectorTelemetry(tracker, 0.65, 0.68, false, 26000, sessionBest);
  assert.equal(tracker.currentSectorsMs[1], 14000);
  assert.equal(tracker.statuses[1], 'purple');

  advanceSectorTelemetry(tracker, 0.98, 0.02, true, 37000, sessionBest);
  assert.equal(tracker.currentSectorsMs[2], 11000);
  assert.equal(tracker.statuses[2], 'purple');

  // Lap 2 S1 slower (+500ms amber)
  advanceSectorTelemetry(tracker, 0.32, 0.35, false, 49500, sessionBest);
  assert.equal(tracker.currentSectorsMs[0], 12500);
  assert.equal(tracker.statuses[0], 'amber');
  assert.equal(tracker.lastDeltaMs, 500);

  // Lap 2 S2 faster than session best (-1200ms purple)
  advanceSectorTelemetry(tracker, 0.65, 0.68, false, 62300, sessionBest);
  assert.equal(tracker.currentSectorsMs[1], 12800);
  assert.equal(tracker.statuses[1], 'purple');
  assert.equal(tracker.lastDeltaMs, -1200);
});

test('computeAeroMode activates DRS on fast straights/boost and AIRBRAKE under braking', () => {
  assert.equal(computeAeroMode(25, false, false), 'NORMAL');
  assert.equal(computeAeroMode(54, false, false), 'DRS');
  assert.equal(computeAeroMode(30, false, true), 'DRS');
  assert.equal(computeAeroMode(38, true, true), 'AIRBRAKE');
});

test('stepTireTemperature heats on drift and cools in wet puddles', () => {
  let temp = 60;
  for (let i = 0; i < 60; i++) {
    temp = stepTireTemperature(temp, { speedMs: 55, drifting: true, surface: 'asphalt', brakeLight: false, dt: 0.1 });
  }
  assert.ok(temp > 82, `Expected drifting to warm tires above 82C, got ${temp}`);

  const beforeWet = temp;
  for (let i = 0; i < 40; i++) {
    temp = stepTireTemperature(temp, { speedMs: 25, drifting: false, surface: 'wet', brakeLight: false, dt: 0.1 });
  }
  assert.ok(temp < beforeWet - 6, 'Wet puddle must cool tire temperature');
});

test('sampleGhostPose smoothly interpolates position and wrapped heading across angles', () => {
  const frames = [
    { tMs: 0, x: 0, y: 0, z: 0, heading: Math.PI - 0.1, roadPitch: 0, roadRoll: 0, steerAngle: 0 },
    { tMs: 100, x: 10, y: 2, z: 20, heading: -Math.PI + 0.1, roadPitch: 0.1, roadRoll: -0.1, steerAngle: 0.2 },
  ];
  const mid = sampleGhostPose(frames, 50);
  assert.ok(mid !== null);
  assert.equal(mid.x, 5);
  assert.equal(mid.z, 10);
  // Shortest angle halfway between (PI - 0.1) and (-PI + 0.1) wraps cleanly near PI/-PI, not 0
  assert.ok(Math.abs(Math.abs(mid.heading) - Math.PI) < 0.01, `Expected wrapped heading near PI, got ${mid.heading}`);
});
