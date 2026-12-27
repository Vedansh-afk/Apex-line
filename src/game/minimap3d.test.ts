import test from 'node:test';
import assert from 'node:assert/strict';
import { TRACK_LIST } from './tracks';
import { buildTrackSpline } from './trackMath';
import { buildMinimap3DFrame, projectWorldPointToMinimap3D } from './minimap3d';

test('3D projection lifts higher elevation points upward (smaller screen Y)', () => {
  const low = projectWorldPointToMinimap3D(0, 0, 0, { x: 0, y: 0, z: 0 }, 1, 0, Math.cos(0.7), Math.sin(0.7), 1, 0.001, 100, 100, 1.5);
  const high = projectWorldPointToMinimap3D(0, 20, 0, { x: 0, y: 0, z: 0 }, 1, 0, Math.cos(0.7), Math.sin(0.7), 1, 0.001, 100, 100, 1.5);
  assert.ok(high.sy < low.sy, `expected high point sy (${high.sy}) < low point sy (${low.sy})`);
});

test('all four tracks produce depth-sorted 3D minimap geometry with finite coords', () => {
  for (const cfg of TRACK_LIST) {
    const spline = buildTrackSpline(cfg);
    const s0 = spline.samples[0];
    const sHalf = spline.samples[Math.floor(spline.samples.length * 0.5)];
    const frame = buildMinimap3DFrame(
      spline,
      [
        { id: 'p1', x: s0.x, y: s0.y, z: s0.z, heading: 0, color: '#f59e0b', isP1: true, isP2: false },
        { id: 'bot1', x: sHalf.x, y: sHalf.y, z: sHalf.z, heading: 1.2, color: '#3b82f6', isP1: false, isP2: false },
      ],
      cfg.puddles,
      { width: 220, height: 150 }
    );

    assert.ok(frame.roadSegs.length > 20, `${cfg.id} should have road segments`);
    assert.ok(frame.gridLines.length >= 6, `${cfg.id} should include 3D terrain grid lines`);
    assert.ok(frame.gantry !== null, `${cfg.id} should project 3D start gantry`);
    assert.equal(frame.cars.length, 2, `${cfg.id} should project all cars as 3D prisms`);

    // Verify back-to-front depth sorting & crisp 3D skirt rim lines
    for (let i = 1; i < frame.roadSegs.length; i++) {
      assert.ok(
        frame.roadSegs[i].depth >= frame.roadSegs[i - 1].depth - 1e-6,
        `${cfg.id} road segments must be sorted back-to-front`
      );
      assert.equal(frame.roadSegs[i].skirtBottomLine.length, 4);
    }
    for (const c of frame.cars) {
      assert.ok(!c.topPoly.includes('NaN'), `${cfg.id} car 3D top poly must not contain NaN`);
      assert.ok(!c.sidePoly.includes('NaN'), `${cfg.id} car 3D side poly must not contain NaN`);
    }
  }
});

test('chase radar mode centers follow car horizontally near center X', () => {
  const alpine = TRACK_LIST.find((t) => t.id === 'alpine')!;
  const spline = buildTrackSpline(alpine);
  const sample = spline.samples[25];
  const heading = Math.atan2(sample.tx, sample.tz);
  const frame = buildMinimap3DFrame(
    spline,
    [{ id: 'p1', x: sample.x, y: sample.y, z: sample.z, heading, color: '#f59e0b', isP1: true, isP2: false }],
    alpine.puddles,
    {
      width: 220,
      height: 150,
      followCar: { x: sample.x, y: sample.y, z: sample.z, heading },
    }
  );
  assert.equal(frame.cars.length, 1);
  assert.ok(frame.visionConePoly && !frame.visionConePoly.includes('NaN'), 'chase mode should emit P1 radar vision cone');
  // Hero car nose/center sits near center horizontally (110 +/- 16)
  assert.ok(Math.abs(frame.cars[0].labelX - 110) < 16, `expected centered hero labelX, got ${frame.cars[0].labelX}`);
});
