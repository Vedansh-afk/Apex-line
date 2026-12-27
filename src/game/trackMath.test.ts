import test from 'node:test';
import assert from 'node:assert/strict';
import { TRACKS } from './tracks';
import {
  advanceLapProgress,
  buildTrackSpline,
  getStartGridPose,
  isHeadingWrongWay,
  projectPointToTrack,
  sortRaceStandings,
} from './trackMath';

test('buildTrackSpline produces uniform closed spline with valid tangents and normals', () => {
  const spline = buildTrackSpline(TRACKS.coastal, 240);
  assert.equal(spline.samples.length, 240);
  assert.ok(spline.totalLength > 800, 'Track should be > 800m');
  for (const s of spline.samples) {
    const tLen = Math.hypot(s.tx, s.ty, s.tz);
    const nLen = Math.hypot(s.nx, s.nz);
    assert.ok(Math.abs(tLen - 1) < 0.02, 'Tangent must be unit length');
    assert.ok(Math.abs(nLen - 1) < 0.02, 'Normal must be unit length');
  }
});

test('projectPointToTrack detects asphalt, curb, and offroad surfaces accurately', () => {
  const spline = buildTrackSpline(TRACKS.coastal, 240);
  const s0 = spline.samples[20];
  const centerProj = projectPointToTrack(spline, s0.x, s0.z);
  assert.equal(centerProj.surface, 'asphalt');
  assert.ok(Math.abs(centerProj.lateralOffset) < 0.5);

  const curbOffset = spline.halfWidth + 0.2;
  const curbProj = projectPointToTrack(spline, s0.x + s0.nx * curbOffset, s0.z + s0.nz * curbOffset);
  assert.equal(curbProj.surface, 'curb');

  const offOffset = spline.halfWidth + 3.0;
  const offProj = projectPointToTrack(spline, s0.x + s0.nx * offOffset, s0.z + s0.nz * offOffset);
  assert.equal(offProj.surface, 'offroad');
});

test('projectPointToTrack detects wet puddle zone', () => {
  const spline = buildTrackSpline(TRACKS.twilight, 240);
  const puddle = spline.puddlesWorld[0];
  const proj = projectPointToTrack(spline, puddle.x, puddle.z);
  assert.equal(proj.inPuddle, true);
  assert.equal(proj.surface, 'wet');
});

test('getStartGridPose places cars behind start line facing forward along tangent', () => {
  const spline = buildTrackSpline(TRACKS.canyon, 240);
  const p0 = getStartGridPose(spline, 0);
  const proj = projectPointToTrack(spline, p0.x, p0.z);
  assert.equal(isHeadingWrongWay(p0.heading, proj.sample.tx, proj.sample.tz), false);
  assert.ok(proj.t > 0.85, 'Start slot 0 should be just behind the finish line');
});

test('advanceLapProgress enforces checkpoint order and finishes race cleanly', () => {
  // Reverse crossing without checkpoints does not increment lap
  const cheat = advanceLapProgress(0.95, 0.05, 1, 0, 3);
  assert.equal(cheat.crossedFinish, false);
  assert.equal(cheat.lap, 1);

  // Legitimate sector sequence completes lap 1 -> 2
  let state = { lap: 1, checkpoint: 0 };
  state = advanceLapProgress(0.05, 0.3, state.lap, state.checkpoint, 2);
  assert.equal(state.checkpoint, 1);
  state = advanceLapProgress(0.3, 0.55, state.lap, state.checkpoint, 2);
  assert.equal(state.checkpoint, 2);
  state = advanceLapProgress(0.55, 0.85, state.lap, state.checkpoint, 2);
  assert.equal(state.checkpoint, 3);
  const lap2 = advanceLapProgress(0.9, 0.05, state.lap, state.checkpoint, 2);
  assert.equal(lap2.crossedFinish, true);
  assert.equal(lap2.lap, 2);
  assert.equal(lap2.finishedRace, false);

  const finish = advanceLapProgress(0.92, 0.04, 2, 3, 2);
  assert.equal(finish.finishedRace, true);
});

test('sortRaceStandings ranks finished cars by time ahead of unfinished cars by progress', () => {
  const ranked = sortRaceStandings([
    { id: 'c', finished: false, finishTimeMs: 0, totalProgress: 1.8 },
    { id: 'a', finished: true, finishTimeMs: 62000, totalProgress: 2.0 },
    { id: 'b', finished: true, finishTimeMs: 59000, totalProgress: 2.0 },
    { id: 'd', finished: false, finishTimeMs: 0, totalProgress: 1.2 },
  ]);
  assert.deepEqual(ranked.map((r) => r.id), ['b', 'a', 'c', 'd']);
});

test('buildTrackSpline computes smooth super-elevation bankAngle and sloped road projections', () => {
  for (const track of Object.values(TRACKS)) {
    const spline = buildTrackSpline(track, 240);
    assert.ok(spline.physics && spline.physics.asphaltGrip > 0, `${track.id} must define physics profile`);
    const maxBank = Math.max(...spline.samples.map((s) => Math.abs(s.bankAngle)));
    assert.ok(maxBank > 0.01 && maxBank <= 0.146, `${track.id} bank angle out of bounds: ${maxBank}`);
    assert.ok(Math.abs(spline.samples[0].bankAngle) < 0.02, `${track.id} start grid should be near-flat`);

    // Verify bank raises the +bankAngle side of the road
    const banked = spline.samples.find((s) => Math.abs(s.bankAngle) > 0.025)!;
    const rightProj = projectPointToTrack(
      spline,
      banked.x + banked.nx * 4.5,
      banked.z + banked.nz * 4.5,
      spline.samples.indexOf(banked)
    );
    const leftProj = projectPointToTrack(
      spline,
      banked.x - banked.nx * 4.5,
      banked.z - banked.nz * 4.5,
      spline.samples.indexOf(banked)
    );
    if (banked.bankAngle > 0) {
      assert.ok(rightProj.y > leftProj.y, 'Positive bankAngle should elevate right edge');
    } else {
      assert.ok(leftProj.y > rightProj.y, 'Negative bankAngle should elevate left edge');
    }
  }
});

