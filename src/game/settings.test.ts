import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampNum,
  shortestAngleDeltaDeg,
  computeLandscapeTilt,
  applyGyroDeadzoneAndSmooth,
  getDefaultGraphicsForDevice,
  computeTargetPixelRatio,
} from './settings.ts';
import { resolveWsUrl } from './netClient.ts';
import { TRACK_LIST, getLightingProfile } from './tracks.ts';
import { getAtmosphereProfile, rayleighPhase, henyeyGreensteinPhase } from './shaders/atmosphere.ts';
import { GRAPHICS_PRESETS } from './types.ts';

describe('settings pure math', () => {
  it('clampNum clamps values and handles non-finite input', () => {
    assert.equal(clampNum(5, 0, 10), 5);
    assert.equal(clampNum(-2, 0, 10), 0);
    assert.equal(clampNum(15, 0, 10), 10);
    assert.equal(clampNum(Number.NaN, 0.3, 2.5), 0.3);
    assert.equal(clampNum(Number.POSITIVE_INFINITY, 0.3, 2.5), 0.3);
  });

  it('shortestAngleDeltaDeg wraps cleanly across ±180 degrees', () => {
    assert.equal(shortestAngleDeltaDeg(10, 0), 10);
    assert.equal(shortestAngleDeltaDeg(-179, 179), 2);
    assert.equal(shortestAngleDeltaDeg(179, -179), -2);
    assert.equal(shortestAngleDeltaDeg(350, 10), -20);
    assert.equal(shortestAngleDeltaDeg(0, 0), 0);
  });

  it('computeLandscapeTilt maps landscape-left (90°), landscape-right (270°), and portrait (0°)', () => {
    const left = computeLandscapeTilt(15, -20, 90);
    assert.deepEqual(left, { rollDeg: 15, pitchDeg: 20 });

    const right = computeLandscapeTilt(15, -20, 270);
    assert.deepEqual(right, { rollDeg: -15, pitchDeg: -20 });

    // Negative -90 normalizes to 270 (landscape-right)
    const rightNeg = computeLandscapeTilt(12, 8, -90);
    assert.deepEqual(rightNeg, { rollDeg: -12, pitchDeg: 8 });

    const portrait = computeLandscapeTilt(10, 25, 0);
    assert.deepEqual(portrait, { rollDeg: 25, pitchDeg: 10 });
  });

  it('applyGyroDeadzoneAndSmooth ignores stationary jitter inside deadzone and clamps output', () => {
    // Inside deadzone from rest -> exact 0
    const dead = applyGyroDeadzoneAndSmooth({
      prevValue: 0,
      rawDeltaDeg: 1.8,
      deadzoneDeg: 2.2,
      maxRangeDeg: 24,
      sensitivity: 1.15,
      alpha: 0.25,
    });
    assert.equal(dead, 0);

    // Progressive smoothing on positive tilt
    const s1 = applyGyroDeadzoneAndSmooth({
      prevValue: 0,
      rawDeltaDeg: 14,
      deadzoneDeg: 2,
      maxRangeDeg: 24,
      sensitivity: 1.0,
      alpha: 0.35,
    });
    assert.ok(s1 > 0 && s1 < 1, `expected smoothed tilt in (0, 1), got ${s1}`);

    const s2 = applyGyroDeadzoneAndSmooth({
      prevValue: s1,
      rawDeltaDeg: 14,
      deadzoneDeg: 2,
      maxRangeDeg: 24,
      sensitivity: 1.0,
      alpha: 0.35,
    });
    assert.ok(s2 > s1 && s2 <= 1, `expected progressive rise, got ${s1} -> ${s2}`);

    // Negative extreme clamps cleanly at >= -1
    const negMax = applyGyroDeadzoneAndSmooth({
      prevValue: -0.9,
      rawDeltaDeg: -90,
      deadzoneDeg: 2,
      maxRangeDeg: 20,
      sensitivity: 2.5,
      alpha: 1.0,
    });
    assert.equal(negMax, -1);

    // Tiny residual snaps to 0 when target returns to 0
    const settled = applyGyroDeadzoneAndSmooth({
      prevValue: 0.005,
      rawDeltaDeg: 0.5,
      deadzoneDeg: 2,
      maxRangeDeg: 24,
      sensitivity: 1.0,
      alpha: 0.5,
    });
    assert.equal(settled, 0);
  });
});

describe('sunlight profile', () => {
  it('hard sunlight yields brighter sun, crisper shadows, and less roll-off than soft sunlight on every track', () => {
    for (const track of TRACK_LIST) {
      const soft = getLightingProfile(track, 'soft');
      const hard = getLightingProfile(track, 'hard');
      assert.ok(hard.sunIntensity > soft.sunIntensity, `${track.id} hard sun should be brighter`);
      assert.ok(hard.exposure > soft.exposure, `${track.id} hard exposure should be higher`);
      assert.ok(hard.godRayStrength > soft.godRayStrength, `${track.id} hard god rays should be stronger`);
      assert.ok(hard.shadowRadiusHigh < soft.shadowRadiusHigh, `${track.id} hard shadows should be crisper`);
      assert.ok(hard.highlightRolloff < soft.highlightRolloff, `${track.id} hard roll-off should be tighter`);
    }
  });
});

describe('graphics quality lock', () => {
  it('disables automatic resolution downgrading across all presets and keeps Ultra crisp', () => {
    for (const [id, preset] of Object.entries(GRAPHICS_PRESETS)) {
      assert.equal(preset.autoOptimize, false, `${id} should not auto-downgrade resolution`);
    }
    assert.equal(GRAPHICS_PRESETS.ultra.resolutionScale, 1.0);
    assert.equal(GRAPHICS_PRESETS.ultra.heatHaze, false);
    assert.equal(GRAPHICS_PRESETS.ultra.motionBlur, false);
  });
});

describe('mobile optimization helpers', () => {
  it('getDefaultGraphicsForDevice chooses cool balanced defaults for mobile and Ultra for desktop', () => {
    const mobile = getDefaultGraphicsForDevice(true);
    assert.equal(mobile.preset, 'balanced');
    assert.equal(mobile.dynamicReflections, false);
    assert.equal(mobile.godRays, false);
    assert.equal(mobile.ambientOcclusion, true);
    assert.equal(mobile.emissiveBloom, true);
    assert.equal(mobile.autoOptimize, true);
    assert.ok(mobile.resolutionScale < 1);

    const desktop = getDefaultGraphicsForDevice(false);
    assert.equal(desktop.preset, 'ultra');
    assert.equal(desktop.ambientOcclusion, true);
    assert.equal(desktop.emissiveBloom, true);
    assert.equal(desktop.resolutionScale, 1.0);
    assert.equal(desktop.autoOptimize, false);
  });

  it('computeTargetPixelRatio caps mobile fillrate while keeping desktop Ultra high-res', () => {
    const sw = computeTargetPixelRatio({
      isSoftwareGl: true,
      isMobile: true,
      width: 844,
      height: 390,
      devicePixelRatio: 3,
      preset: 'ultra',
      resolutionScale: 1,
      activeResScale: 1,
    });
    assert.equal(sw, 1);

    const mobBalanced = computeTargetPixelRatio({
      isSoftwareGl: false,
      isMobile: true,
      width: 844,
      height: 390,
      devicePixelRatio: 3,
      preset: 'balanced',
      resolutionScale: 0.85,
      activeResScale: 0.85,
    });
    assert.ok(mobBalanced <= 1.5 * 0.85 + 0.001, `expected capped mobile DPR, got ${mobBalanced}`);

    const mobUltra = computeTargetPixelRatio({
      isSoftwareGl: false,
      isMobile: true,
      width: 844,
      height: 390,
      devicePixelRatio: 3,
      preset: 'ultra',
      resolutionScale: 1,
      activeResScale: 1,
    });
    assert.equal(mobUltra, 2.0);
  });

  it('resolveWsUrl prefers explicit VITE_WS_URL and otherwise uses current host protocol', () => {
    assert.equal(
      resolveWsUrl('localhost', 'https:', 'wss://apex-api.example.com/ws'),
      'wss://apex-api.example.com/ws'
    );
    assert.equal(resolveWsUrl('apex.example.com', 'https:', ''), 'wss://apex.example.com/ws');
    assert.equal(resolveWsUrl('localhost:3000', 'http:', undefined), 'ws://localhost:3000/ws');
  });
});

describe('atmospheric scattering math', () => {
  it('rayleighPhase is symmetric and peaks along forward/back axes', () => {
    const fwd = rayleighPhase(1);
    const back = rayleighPhase(-1);
    const ortho = rayleighPhase(0);
    assert.ok(Math.abs(fwd - back) < 1e-6);
    assert.ok(fwd > ortho * 1.9);
  });

  it('henyeyGreensteinPhase strongly favors forward scatter toward the sun', () => {
    const fwd = henyeyGreensteinPhase(1, 0.78);
    const side = henyeyGreensteinPhase(0, 0.78);
    const back = henyeyGreensteinPhase(-1, 0.78);
    assert.ok(fwd > side * 5, 'expected strong Mie forward lobe');
    assert.ok(side > back);
  });

  it('every track defines bounded physical atmosphere parameters with desert higher turbidity than alpine', () => {
    for (const track of TRACK_LIST) {
      const p = getAtmosphereProfile(track.id);
      assert.ok(p.mieG > 0.5 && p.mieG < 0.95);
      assert.ok(p.rayleighStrength > 0.5);
      assert.ok(p.aerialStrength > 0 && p.aerialStrength < 1);
    }
    assert.ok(getAtmosphereProfile('canyon').turbidity > getAtmosphereProfile('alpine').turbidity);
    assert.ok(getAtmosphereProfile('twilight').ozoneStrength > getAtmosphereProfile('coastal').ozoneStrength);
  });
});
