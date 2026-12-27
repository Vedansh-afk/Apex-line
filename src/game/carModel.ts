import * as THREE from 'three';
import { CHASSIS_SPECS, type CarChassis, type CarCustomization, type WheelFinish } from './types';
import { createClearcoatFlakeMaterial, type FlakeShaderUniforms } from './shaders/clearcoatFlake';
import { createVolumetricShaftMaterial } from './shaders/volumetricLight';
import { getSharedCarMaps } from './carTextures';

export interface CarModelRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  wheelPivots: {
    fl: THREE.Group;
    fr: THREE.Group;
    rl: THREE.Group;
    rr: THREE.Group;
  };
  wheelSpinners: THREE.Group[];
  brakeLightsMat: THREE.MeshStandardMaterial;
  exhaustGlowMat: THREE.MeshBasicMaterial;
  headlightGlowMat: THREE.MeshStandardMaterial;
  paintMaterial: THREE.MeshPhysicalMaterial;
  flakeUniforms: FlakeShaderUniforms;
  glassMaterial: THREE.MeshPhysicalMaterial;
  rimMaterial: THREE.MeshStandardMaterial;
  caliperMaterial: THREE.MeshStandardMaterial;
  headlightBeamMeshes: THREE.Mesh[];
  rainLightMat: THREE.MeshStandardMaterial;
  underglowMat: THREE.ShaderMaterial;
  speedStreakMesh: THREE.Mesh;
  setActiveAero: (mode: 'NORMAL' | 'DRS' | 'AIRBRAKE', dt: number) => void;
  setGhostMode: (enabled: boolean) => void;
  applyCustomization: (custom: CarCustomization, flakesEnabled: boolean) => void;
  setEnvMap: (envMap: THREE.Texture | null) => void;
  dispose: () => void;
}

const WHEEL_FINISH_PARAMS: Record<WheelFinish, { color: string; metalness: number; roughness: number }> = {
  obsidian: { color: '#1b1f27', metalness: 0.86, roughness: 0.22 },
  platinum: { color: '#dfe3ea', metalness: 0.96, roughness: 0.13 },
  bronze: { color: '#a87b43', metalness: 0.92, roughness: 0.19 },
  gold: { color: '#dfb342', metalness: 0.95, roughness: 0.15 },
};

interface ChassisDims {
  halfLen: number;
  frontZ: number;
  rearZ: number;
  wheelR: number;
  rearWheelR: number;
  frontW: number;
  rearW: number;
  noseY: number;
  hoodFrontY: number;
  cowlY: number;
  deckY: number;
  tailY: number;
  canopyPeakY: number;
}

function getChassisDims(chassis: CarChassis): ChassisDims {
  const spec = CHASSIS_SPECS[chassis];
  const halfLen = spec.length * 0.5;
  if (chassis === 'prototype') {
    return {
      halfLen,
      frontZ: spec.length * 0.305,
      rearZ: -spec.length * 0.295,
      wheelR: 0.365,
      rearWheelR: 0.388,
      frontW: 0.30,
      rearW: 0.36,
      noseY: 0.33,
      hoodFrontY: 0.49,
      cowlY: 0.68,
      deckY: 0.75,
      tailY: 0.64,
      canopyPeakY: 1.05,
    };
  }
  if (chassis === 'stradale') {
    return {
      halfLen,
      frontZ: spec.length * 0.30,
      rearZ: -spec.length * 0.29,
      wheelR: 0.37,
      rearWheelR: 0.39,
      frontW: 0.295,
      rearW: 0.345,
      noseY: 0.43,
      hoodFrontY: 0.62,
      cowlY: 0.80,
      deckY: 0.85,
      tailY: 0.76,
      canopyPeakY: 1.19,
    };
  }
  if (chassis === 'monza') {
    return {
      halfLen,
      frontZ: spec.length * 0.31,
      rearZ: -spec.length * 0.285,
      wheelR: 0.37,
      rearWheelR: 0.39,
      frontW: 0.30,
      rearW: 0.35,
      noseY: 0.39,
      hoodFrontY: 0.59,
      cowlY: 0.77,
      deckY: 0.82,
      tailY: 0.69,
      canopyPeakY: 0.96,
    };
  }
  if (chassis === 'gt3') {
    return {
      halfLen,
      frontZ: spec.length * 0.295,
      rearZ: -spec.length * 0.29,
      wheelR: 0.37,
      rearWheelR: 0.395,
      frontW: 0.315,
      rearW: 0.375,
      noseY: 0.38,
      hoodFrontY: 0.58,
      cowlY: 0.79,
      deckY: 0.84,
      tailY: 0.74,
      canopyPeakY: 1.18,
    };
  }
  // Valkyrie GT mid-engine wedge hypercar
  return {
    halfLen,
    frontZ: spec.length * 0.30,
    rearZ: -spec.length * 0.29,
    wheelR: 0.365,
    rearWheelR: 0.39,
    frontW: 0.295,
    rearW: 0.345,
    noseY: 0.36,
    hoodFrontY: 0.54,
    cowlY: 0.72,
    deckY: 0.78,
    tailY: 0.67,
    canopyPeakY: 1.08,
  };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Shared exact parametric evaluator for the lofted hypercar body shell.
 * Used BOTH to generate the high-res monocoque mesh AND to seat aero parts,
 * headlights, vents, mirrors, liveries, and arch trims flush onto the skin!
 */
function evalShellPoint(
  dims: ChassisDims,
  halfWidth: number,
  chassis: CarChassis,
  u: number,
  theta: number
): THREE.Vector3 {
  const z = -dims.halfLen + 0.04 + u * (dims.halfLen * 2 - 0.06);

  // Planform teardrop taper
  const frontTaper = 1.0 - smoothstep(0.76, 1.0, u) * (chassis === 'stradale' ? 0.16 : 0.21);
  const rearTaper = 1.0 - smoothstep(0.11, 0.0, u) * 0.055;

  // Coke-bottle muscular fender haunches + pinched mid-door waist
  const dRear = (z - dims.rearZ) / 0.72;
  const dFront = (z - dims.frontZ) / 0.68;
  const rearHaunch = Math.exp(-dRear * dRear) * (chassis === 'stradale' ? 0.10 : 0.09);
  const frontHaunch = Math.exp(-dFront * dFront) * (chassis === 'prototype' ? 0.08 : 0.062);
  const waistPinch = Math.exp(-Math.pow((z - 0.04) / 0.62, 2)) * -0.068;

  const wMax = (halfWidth - 0.02) * frontTaper * rearTaper + rearHaunch + frontHaunch + waistPinch;

  // Baseline top & bottom profile along Z
  let topY = dims.deckY;
  if (z > 0.68) {
    const tHood = (z - 0.68) / (dims.halfLen - 0.70);
    topY = dims.cowlY - Math.pow(Math.max(0, tHood), 1.85) * (dims.cowlY - dims.noseY + 0.015);
  } else if (z < -1.08) {
    const tTail = (-1.08 - z) / (dims.halfLen - 1.12);
    topY = dims.deckY - tTail * (dims.deckY - dims.tailY);
  } else {
    topY = THREE.MathUtils.lerp(dims.deckY, dims.cowlY, (z + 1.08) / 1.76);
  }

  // Raised double-bubble supercar front/rear fender crowns
  const fArchLift =
    Math.exp(-Math.pow((z - dims.frontZ) / 0.48, 2)) *
    (chassis === 'prototype' ? 0.17 : chassis === 'stradale' ? 0.145 : 0.13);
  const rArchLift = Math.exp(-Math.pow((z - dims.rearZ) / 0.50, 2)) * 0.14;

  // Wheel arch cutouts
  const distF = Math.abs(z - dims.frontZ);
  const distR = Math.abs(z - dims.rearZ);
  const archCutRFront = dims.wheelR + 0.048;
  const archCutRRear = dims.rearWheelR + 0.048;

  let wheelArchBottom = 0.185;
  if (distF < archCutRFront) {
    const ay = dims.wheelR + Math.sqrt(Math.max(0, archCutRFront * archCutRFront - distF * distF)) * 0.85;
    wheelArchBottom = Math.max(wheelArchBottom, ay);
  }
  if (distR < archCutRRear) {
    const ay = dims.rearWheelR + Math.sqrt(Math.max(0, archCutRRear * archCutRRear - distR * distR)) * 0.85;
    wheelArchBottom = Math.max(wheelArchBottom, ay);
  }

  const baseBotY = 0.175 + smoothstep(0.92, 1.0, u) * 0.055 + smoothstep(0.08, 0.0, u) * 0.08;
  const sideHeightMid = (baseBotY + topY) * 0.50;

  // Sculpted side-door aero channel ahead of rear haunches
  const scallopZ = (z - (dims.rearZ + 0.82)) / 0.56;
  const sideScallop = Math.exp(-scallopZ * scallopZ) * 0.098;

  const s = Math.sin(theta);
  const c = Math.cos(theta);
  const absS = Math.abs(s);

  const isUpper = c >= 0;
  const waistFactor = isUpper ? Math.pow(absS, 0.71) : Math.pow(absS, 0.63);

  // Subtle hood center S-duct valley + twin sharp longitudinal fender crease ridges
  const hoodMask = smoothstep(0.62, 0.74, u) * (1.0 - smoothstep(0.94, 1.0, u));
  const hoodValley = isUpper ? -Math.exp(-Math.pow(absS / 0.28, 2)) * 0.042 * hoodMask : 0;
  const hoodSpine = isUpper ? Math.exp(-Math.pow(absS / 0.06, 2)) * 0.022 * hoodMask : 0;
  const fenderProfile = absS > 0.30 ? (fArchLift + rArchLift) * smoothstep(0.30, 0.80, absS) : 0;

  // Sharp shoulder beltline character crease running front-to-rear
  const shoulderCrease =
    isUpper && absS > 0.62 && absS < 0.90
      ? Math.exp(-Math.pow((absS - 0.76) / 0.06, 2)) * 0.022 * (1 - smoothstep(0.90, 1.0, u))
      : 0;

  const outerMask = smoothstep(0.49, 0.74, absS);
  const botY = THREE.MathUtils.lerp(baseBotY, wheelArchBottom, outerMask);
  const halfSpanY = Math.max(0.04, (topY + fenderProfile + hoodValley + hoodSpine - botY) * 0.5);
  const centerY = (topY + fenderProfile + hoodValley + hoodSpine + botY) * 0.5;

  let y = centerY + Math.sign(c) * Math.pow(Math.abs(c), isUpper ? 0.54 : 0.66) * halfSpanY + shoulderCrease;

  // Flank aero scallop carved smoothly into door panel
  const flankMask = Math.exp(-Math.pow((y - sideHeightMid) / 0.16, 2)) * smoothstep(0.60, 0.98, absS);
  // Crisp lower rocker tuck bevel
  const rockerRidge = !isUpper && absS > 0.78 ? 0.024 * Math.exp(-Math.pow((y - 0.26) / 0.06, 2)) : 0;
  const x = Math.sign(s) * Math.max(0.0, wMax * waistFactor - sideScallop * flankMask + rockerRidge);

  if (u <= 0.001 || u >= 0.999) {
    y = THREE.MathUtils.lerp(y, centerY, 0.30);
  }

  return new THREE.Vector3(x, y, z);
}

/**
 * High-resolution parametric lofted hypercar monocoque body shell (48 × 36)
 */
function buildSculptedShellGeometry(
  dims: ChassisDims,
  halfWidth: number,
  chassis: CarChassis
): THREE.BufferGeometry {
  const zStations = 48;
  const ringSegs = 36;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= zStations; i++) {
    const u = i / zStations;
    for (let j = 0; j <= ringSegs; j++) {
      const v = j / ringSegs;
      const theta = v * Math.PI * 2;
      const pt = evalShellPoint(dims, halfWidth, chassis, u, theta);
      positions.push(pt.x, pt.y, pt.z);
      uvs.push(u, v);
    }
  }

  for (let i = 0; i < zStations; i++) {
    for (let j = 0; j < ringSegs; j++) {
      const a = i * (ringSegs + 1) + j;
      const b = (i + 1) * (ringSegs + 1) + j;
      const c = (i + 1) * (ringSegs + 1) + (j + 1);
      const d = i * (ringSegs + 1) + (j + 1);
      // Outward CCW winding: (+Z) x (+X) = +Y
      indices.push(a, b, c);
      indices.push(a, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Conformed curved livery stripe mesh lifted +0.008m off the exact hood surface
 */
function buildConformedHoodLivery(
  dims: ChassisDims,
  halfWidth: number,
  chassis: CarChassis
): THREE.BufferGeometry {
  const zSegs = 18;
  const xSegs = 12;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const uStart = 0.69;
  const uEnd = 0.96;
  const tHalfSpan = 0.34;

  for (let i = 0; i <= zSegs; i++) {
    const fu = i / zSegs;
    const u = uStart + fu * (uEnd - uStart);
    for (let j = 0; j <= xSegs; j++) {
      const fv = j / xSegs;
      const theta = (fv * 2 - 1) * tHalfSpan;
      const p = evalShellPoint(dims, halfWidth, chassis, u, theta);
      positions.push(p.x, p.y + 0.009, p.z + 0.004);
      // Match canvas stripe orientation (u along X of canvas, v along Y of canvas)
      uvs.push(fu, fv);
    }
  }

  for (let i = 0; i < zSegs; i++) {
    for (let j = 0; j < xSegs; j++) {
      const a = i * (xSegs + 1) + j;
      const b = (i + 1) * (xSegs + 1) + j;
      const c = (i + 1) * (xSegs + 1) + (j + 1);
      const d = i * (xSegs + 1) + (j + 1);
      indices.push(a, b, c);
      indices.push(a, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Curved wrap-around teardrop glass canopy lofted cleanly into the cockpit shoulder
 */
function buildSculptedCanopyGeometry(dims: ChassisDims): THREE.BufferGeometry {
  const zSegs = 28;
  const xSegs = 20;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const zRear = -1.14;
  const zFront = 1.24;

  for (let i = 0; i <= zSegs; i++) {
    const u = i / zSegs;
    const z = zRear + u * (zFront - zRear);
    const lenArc = Math.sin(u * Math.PI);
    const widthCurve = Math.pow(Math.max(0, lenArc), 0.43) * 0.72;
    const baseY = THREE.MathUtils.lerp(dims.deckY - 0.035, dims.cowlY - 0.045, u);
    const heightPeak = Math.pow(Math.max(0, lenArc), 0.58) * (dims.canopyPeakY - baseY + 0.025);

    for (let j = 0; j <= xSegs; j++) {
      const v = j / xSegs;
      const s = v * 2 - 1;
      const dome = Math.sqrt(Math.max(0, 1 - s * s * 0.90));
      const x = s * widthCurve;
      const y = baseY + heightPeak * dome;
      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  for (let i = 0; i < zSegs; i++) {
    for (let j = 0; j < xSegs; j++) {
      const a = i * (xSegs + 1) + j;
      const b = (i + 1) * (xSegs + 1) + j;
      const c = (i + 1) * (xSegs + 1) + (j + 1);
      const d = i * (xSegs + 1) + (j + 1);
      indices.push(a, b, c);
      indices.push(a, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Sample a point on the sculpted canopy surface for pillars & wiper alignment
 */
function evalCanopyPoint(dims: ChassisDims, u: number, s: number): THREE.Vector3 {
  const zRear = -1.14;
  const zFront = 1.24;
  const z = zRear + u * (zFront - zRear);
  const lenArc = Math.sin(u * Math.PI);
  const widthCurve = Math.pow(Math.max(0, lenArc), 0.43) * 0.72;
  const baseY = THREE.MathUtils.lerp(dims.deckY - 0.035, dims.cowlY - 0.045, u);
  const heightPeak = Math.pow(Math.max(0, lenArc), 0.58) * (dims.canopyPeakY - baseY + 0.025);
  const dome = Math.sqrt(Math.max(0, 1 - s * s * 0.90));
  return new THREE.Vector3(s * widthCurve, baseY + heightPeak * dome, z);
}

/**
 * Contoured curved crescent front splitter using ExtrudeGeometry with crisp chamfered bevels
 */
function buildFrontSplitterGeometry(width: number): THREE.BufferGeometry {
  const hw = width * 0.49;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -0.28);
  shape.lineTo(-hw * 0.96, 0.14);
  shape.quadraticCurveTo(-hw * 0.58, 0.34, 0, 0.39);
  shape.quadraticCurveTo(hw * 0.58, 0.34, hw * 0.96, 0.14);
  shape.lineTo(hw, -0.28);
  shape.lineTo(hw * 0.72, -0.28);
  shape.lineTo(-hw * 0.72, -0.28);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.032,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 2,
    curveSegments: 16,
  });
  // Shape lies in XY with +Y forward; rotate so it lies flat in XZ with +Z forward
  geo.rotateX(Math.PI / 2);
  return geo;
}

/**
 * Sculpted cambered airfoil wing blade geometry extruded along X
 */
function buildAirfoilWingGeometry(span: number, chord: number, thickness: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  // Cambered inverted racing airfoil (rounded leading edge at +X, sharp trailing edge at -X)
  shape.moveTo(chord * 0.5, thickness * 0.18);
  shape.bezierCurveTo(chord * 0.36, thickness * 0.85, -chord * 0.08, thickness * 0.72, -chord * 0.5, thickness * 0.25);
  // Subtle trailing Gurney lip
  shape.lineTo(-chord * 0.5, thickness * 0.52);
  shape.lineTo(-chord * 0.48, -thickness * 0.05);
  // Lower high-downforce suction camber
  shape.bezierCurveTo(-chord * 0.06, -thickness * 0.42, chord * 0.34, -thickness * 0.55, chord * 0.5, thickness * 0.18);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: span,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.008,
    bevelSegments: 2,
    curveSegments: 14,
  });
  geo.translate(0, 0, -span * 0.5);
  // Rotate so chord runs along Z (+Z leading edge) and span runs along X
  geo.rotateY(-Math.PI / 2);
  return geo;
}

/**
 * Swept sculpted racing wing endplate (no giant flat square!)
 */
function buildWingEndplateGeometry(height: number, depth: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const h = height * 0.5;
  const d = depth * 0.5;
  shape.moveTo(-d * 0.92, -h * 0.72);
  shape.lineTo(d * 0.88, -h * 0.90);
  shape.quadraticCurveTo(d * 1.15, -h * 0.2, d * 0.98, h * 0.55);
  shape.lineTo(d * 0.45, h * 0.92);
  shape.lineTo(-d * 0.95, h * 0.98);
  shape.lineTo(-d * 1.08, h * 0.12);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.022,
    bevelEnabled: true,
    bevelThickness: 0.006,
    bevelSize: 0.006,
    bevelSegments: 2,
    curveSegments: 10,
  });
  geo.translate(0, 0, -0.011);
  // Orient shape along YZ plane (X thickness) with +Z forward
  geo.rotateY(Math.PI / 2);
  return geo;
}

/**
 * Curved swan-neck top-mounted wing pylon (Porsche GT3 RS / Valkyrie AMR Pro style)
 */
function buildSwanNeckPylonGeometry(height: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0.18, 0.0);
  shape.lineTo(0.06, 0.0);
  shape.bezierCurveTo(0.02, height * 0.45, -0.06, height * 0.82, -0.14, height + 0.06);
  shape.bezierCurveTo(-0.18, height + 0.14, -0.06, height + 0.15, 0.01, height + 0.08);
  shape.lineTo(0.08, height * 0.95);
  shape.bezierCurveTo(0.12, height * 0.65, 0.16, height * 0.32, 0.18, 0.0);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.032,
    bevelEnabled: true,
    bevelThickness: 0.006,
    bevelSize: 0.006,
    bevelSegments: 2,
    curveSegments: 12,
  });
  geo.translate(0, 0, -0.016);
  geo.rotateY(Math.PI / 2);
  return geo;
}

/**
 * Tall swept LMP endurance shark fin connecting roof snorkel to rear wing deck
 */
function buildLmpSharkFinGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0.75, 0.0);
  shape.lineTo(-0.68, 0.0);
  shape.lineTo(-0.66, 0.25);
  shape.bezierCurveTo(-0.35, 0.36, 0.18, 0.42, 0.72, 0.44);
  shape.quadraticCurveTo(0.84, 0.38, 0.75, 0.0);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.032,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.008,
    bevelSegments: 2,
    curveSegments: 12,
  });
  geo.translate(0, 0, -0.016);
  geo.rotateY(Math.PI / 2);
  return geo;
}

/**
 * Hollow thin-walled titanium exhaust tip via LatheGeometry
 */
function buildExhaustTipGeometry(radius: number, length: number): THREE.BufferGeometry {
  const rIn = radius * 0.80;
  const pts = [
    new THREE.Vector2(rIn, 0),
    new THREE.Vector2(radius, 0),
    new THREE.Vector2(radius * 1.03, length * 0.88),
    new THREE.Vector2(radius, length),
    new THREE.Vector2(rIn * 1.02, length),
    new THREE.Vector2(rIn * 0.96, length * 0.84),
    new THREE.Vector2(rIn * 0.90, 0.02),
  ];
  const geo = new THREE.LatheGeometry(pts, 20);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

/**
 * Contoured side intake shroud housing (beveled scoop opening)
 */
function buildSideIntakeScoopGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.26, -0.10);
  shape.lineTo(0.24, -0.12);
  shape.quadraticCurveTo(0.32, 0.0, 0.24, 0.14);
  shape.lineTo(-0.22, 0.15);
  shape.quadraticCurveTo(-0.30, 0.02, -0.26, -0.10);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.08,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.016,
    bevelSegments: 2,
    curveSegments: 10,
  });
  geo.translate(0, 0, -0.04);
  geo.rotateY(Math.PI / 2);
  return geo;
}

/**
 * Curved tapered sculpted Y-spoke profile for forged alloy wheel
 */
function buildSculptedSpokeGeometry(radius: number): THREE.BufferGeometry {
  const len = radius * 0.59;
  const shape = new THREE.Shape();
  shape.moveTo(-0.019, 0);
  shape.lineTo(0.019, 0);
  shape.lineTo(0.011, len);
  shape.lineTo(-0.011, len);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.024,
    bevelEnabled: true,
    bevelThickness: 0.006,
    bevelSize: 0.005,
    bevelSegments: 2,
  });
  geo.translate(0, radius * 0.12, -0.012);
  geo.rotateY(Math.PI / 2);
  return geo;
}

/**
 * Curved multi-piston Brembo-style monoblock brake caliper housing
 */
function buildCaliperGeometry(rotorR: number, width: number): THREE.BufferGeometry {
  const inner = rotorR * 0.64;
  const outer = rotorR * 1.12;
  const a0 = -0.58;
  const a1 = 0.58;
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outer, a0, a1, false);
  shape.absarc(0, 0, inner, a1, a0, true);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width * 0.44,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.010,
    bevelSegments: 2,
    curveSegments: 14,
  });
  geo.translate(0, 0, -width * 0.22);
  geo.rotateY(Math.PI / 2);
  return geo;
}

/**
 * Forged BBS/HRE-style 5 twin Y-spoke deep-dish wheel with Lathed tire,
 * motorsport sidewall lettering, drilled carbon-ceramic rotor, and curved monoblock caliper!
 */
function buildForgedWheel(
  radius: number,
  width: number,
  rimMat: THREE.MeshStandardMaterial,
  caliperMat: THREE.MeshStandardMaterial,
  tireMat: THREE.MeshStandardMaterial,
  tireSidewallMat: THREE.MeshStandardMaterial,
  rotorFaceMat: THREE.MeshStandardMaterial,
  innerBarrelMat: THREE.MeshStandardMaterial,
  centerNutMat: THREE.MeshStandardMaterial,
  isLeftSide: boolean
): { pivot: THREE.Group; spinner: THREE.Group } {
  const pivot = new THREE.Group();
  const spinner = new THREE.Group();
  const hw = width * 0.5;
  const rimR = radius * 0.725;

  // Lathed realistic motorsport low-profile tire carcass (crowned tread + curved shoulder + bead lip)
  const tirePts = [
    new THREE.Vector2(rimR * 0.99, -hw * 0.88),
    new THREE.Vector2(radius * 0.82, -hw * 0.98),
    new THREE.Vector2(radius * 0.955, -hw * 0.94),
    new THREE.Vector2(radius * 0.995, -hw * 0.74),
    new THREE.Vector2(radius, 0),
    new THREE.Vector2(radius * 0.995, hw * 0.74),
    new THREE.Vector2(radius * 0.955, hw * 0.94),
    new THREE.Vector2(radius * 0.82, hw * 0.98),
    new THREE.Vector2(rimR * 0.99, hw * 0.88),
  ];
  const tireGeo = new THREE.LatheGeometry(tirePts, 40);
  tireGeo.rotateZ(Math.PI / 2);
  const tire = new THREE.Mesh(tireGeo, tireMat);
  tire.castShadow = true;
  tire.receiveShadow = true;
  spinner.add(tire);

  // Subtle motorsport sidewall ring with curved "APEX CORSA / R-ZERO GT" lettering
  const swRingGeo = new THREE.RingGeometry(rimR * 1.03, radius * 0.96, 36);
  const swOuter = new THREE.Mesh(swRingGeo, tireSidewallMat);
  swOuter.position.x = (isLeftSide ? 1 : -1) * (hw * 0.97);
  swOuter.rotation.y = isLeftSide ? Math.PI / 2 : -Math.PI / 2;
  spinner.add(swOuter);

  // Deep-dish stepped forged alloy barrel (LatheGeometry)
  const barrelPts = [
    new THREE.Vector2(rimR * 0.96, -hw * 0.84),
    new THREE.Vector2(rimR * 0.96, hw * 0.72),
    new THREE.Vector2(rimR * 1.01, hw * 0.82),
    new THREE.Vector2(rimR * 1.035, hw * 0.91),
    new THREE.Vector2(rimR * 0.98, hw * 0.92),
  ];
  const barrelGeo = new THREE.LatheGeometry(barrelPts, 36);
  barrelGeo.rotateZ(Math.PI / 2);
  if (!isLeftSide) barrelGeo.rotateY(Math.PI);
  spinner.add(new THREE.Mesh(barrelGeo, innerBarrelMat));

  // Bright machined forged outer rim lip rings on both faces
  const lipGeo = new THREE.TorusGeometry(rimR * 0.995, radius * 0.032, 10, 36);
  lipGeo.rotateY(Math.PI / 2);
  for (const side of [-1, 1]) {
    const lip = new THREE.Mesh(lipGeo, rimMat);
    lip.position.x = side * (hw * 0.88);
    spinner.add(lip);
  }

  // 5 Twin Sculpted Tapered Forged Y-Spokes radiating cleanly from center-lock hub
  const spokeGeo = buildSculptedSpokeGeometry(radius);
  for (let i = 0; i < 5; i++) {
    const baseAngle = (i / 5) * Math.PI * 2;
    for (const splay of [-0.15, 0.15]) {
      for (const side of [-1, 1]) {
        const spokeHolder = new THREE.Group();
        spokeHolder.position.x = side * (width * 0.37);
        spokeHolder.rotation.x = baseAngle;
        const spoke = new THREE.Mesh(spokeGeo, rimMat);
        spoke.rotation.x = splay;
        // Aggressive concave motorsport dish angle
        spoke.rotation.z = side * -0.15;
        spokeHolder.add(spoke);
        spinner.add(spokeHolder);
      }
    }
  }

  // Cross-drilled & slotted carbon-ceramic brake rotor disc with floating bobbin hat
  const rotorR = radius * 0.56;
  const rotorDiscGeo = new THREE.CylinderGeometry(rotorR, rotorR, 0.038, 32);
  rotorDiscGeo.rotateZ(Math.PI / 2);
  spinner.add(new THREE.Mesh(rotorDiscGeo, innerBarrelMat));

  const rotorFaceGeo = new THREE.CircleGeometry(rotorR * 0.99, 32);
  for (const side of [-1, 1]) {
    const face = new THREE.Mesh(rotorFaceGeo, rotorFaceMat);
    face.position.x = side * 0.022;
    face.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    spinner.add(face);
  }

  // Precision machined hexagonal center-lock motorsport nut + red anodized lock ring
  const hubCollarGeo = new THREE.CylinderGeometry(radius * 0.155, radius * 0.175, width * 0.86, 16);
  hubCollarGeo.rotateZ(Math.PI / 2);
  spinner.add(new THREE.Mesh(hubCollarGeo, rimMat));

  const hexNutGeo = new THREE.CylinderGeometry(radius * 0.105, radius * 0.115, width * 0.93, 6);
  hexNutGeo.rotateZ(Math.PI / 2);
  spinner.add(new THREE.Mesh(hexNutGeo, centerNutMat));

  // Micro 5x forged wheel locking stud pins + anodized aluminum tire valve stem
  const lugPinGeo = new THREE.CylinderGeometry(0.008, 0.008, width * 0.88, 6);
  lugPinGeo.rotateZ(Math.PI / 2);
  for (let p = 0; p < 5; p++) {
    const pa = (p / 5) * Math.PI * 2 + 0.31;
    const pin = new THREE.Mesh(lugPinGeo, centerNutMat);
    pin.position.set(0, Math.cos(pa) * radius * 0.16, Math.sin(pa) * radius * 0.16);
    spinner.add(pin);
  }
  const valveGeo = new THREE.CylinderGeometry(0.006, 0.007, 0.028, 6);
  const valve = new THREE.Mesh(valveGeo, centerNutMat);
  valve.position.set((isLeftSide ? 1 : -1) * (hw * 0.78), rimR * 0.84, 0);
  valve.rotation.z = (isLeftSide ? -1 : 1) * 0.45;
  spinner.add(valve);

  // Vivid contoured 6-piston Brembo monoblock caliper hugging the rotor cleanly
  const caliperGeo = buildCaliperGeometry(rotorR, width);
  const caliper = new THREE.Mesh(caliperGeo, caliperMat);
  caliper.rotation.x = 0.25;
  pivot.add(caliper);

  pivot.add(spinner);
  return { pivot, spinner };
}

function buildLiveryTexture(custom: CarCustomization): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 256);

  if (custom.liveryStyle === 'center') {
    ctx.fillStyle = custom.liveryColor;
    ctx.fillRect(0, 96, 512, 64);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 88, 512, 5);
    ctx.fillRect(0, 163, 512, 5);
  } else if (custom.liveryStyle === 'twin') {
    ctx.fillStyle = custom.liveryColor;
    ctx.fillRect(0, 74, 512, 36);
    ctx.fillRect(0, 146, 512, 36);
  } else if (custom.liveryStyle === 'side') {
    ctx.fillStyle = custom.liveryColor;
    ctx.beginPath();
    ctx.moveTo(40, 0);
    ctx.lineTo(190, 0);
    ctx.lineTo(380, 256);
    ctx.lineTo(230, 256);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildNumberRoundelTexture(num: string, accentHex: string): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  // Subtle rounded racing plate with diagonal top accent bar
  const pad = 20;
  const w = size - pad * 2;
  const h = size - pad * 2;
  const r = 34;
  ctx.beginPath();
  ctx.moveTo(pad + r, pad);
  ctx.lineTo(pad + w - r, pad);
  ctx.quadraticCurveTo(pad + w, pad, pad + w, pad + r);
  ctx.lineTo(pad + w, pad + h - r);
  ctx.quadraticCurveTo(pad + w, pad + h, pad + w - r, pad + h);
  ctx.lineTo(pad + r, pad + h);
  ctx.quadraticCurveTo(pad, pad + h, pad, pad + h - r);
  ctx.lineTo(pad, pad + r);
  ctx.quadraticCurveTo(pad, pad, pad + r, pad);
  ctx.closePath();
  ctx.fillStyle = '#f8fafc';
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#0f172a';
  ctx.stroke();

  // Top motorsport color header bar
  ctx.fillStyle = accentHex;
  ctx.fillRect(pad + 6, pad + 6, w - 12, 34);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 20px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('APEX GT', size * 0.5, pad + 24);

  // Crisp race number
  ctx.fillStyle = '#090d16';
  ctx.font = 'italic 900 124px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText((num || '07').slice(0, 2), size * 0.5, size * 0.58);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createCarModel(
  initialCustom: CarCustomization,
  carbonTexture: THREE.Texture,
  contactShadowTex: THREE.Texture,
  flakesEnabled: boolean,
  headlightConeTex?: THREE.Texture
): CarModelRig {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const shared = getSharedCarMaps();

  // Soft radial contact shadow grounded tight beneath chassis
  const shadowGeo = new THREE.PlaneGeometry(3.25, 5.55);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: contactShadowTex,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const shadowDisc = new THREE.Mesh(shadowGeo, shadowMat);
  shadowDisc.position.y = 0.025;
  root.add(shadowDisc);

  // Emissive neon ground underglow halo (shifts cyan on turbo, amber-magenta on drift!)
  const underglowGeo = new THREE.PlaneGeometry(3.5, 5.7);
  underglowGeo.rotateX(-Math.PI / 2);
  const underglowMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color('#06b6d4') },
      uIntensity: { value: 0.28 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uIntensity;
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p * vec2(1.05, 0.96));
        // Soft skirt ring peaking right outside the chassis footprint
        float glow = exp(-pow(r - 0.52, 2.0) * 6.0) * smoothstep(1.05, 0.45, r);
        float a = glow * uIntensity;
        if (a < 0.01) discard;
        gl_FragColor = vec4(uColor * (1.2 + uIntensity * 0.9), a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const underglowMesh = new THREE.Mesh(underglowGeo, underglowMat);
  underglowMesh.position.y = 0.032;
  root.add(underglowMesh);

  // Rich candy clearcoat flake paint with sharp specular ribbon reflections
  const { material: paintMaterial, uniforms: flakeUniforms } = createClearcoatFlakeMaterial({
    paintColor: initialCustom.paintColor,
    flakeColor: initialCustom.flakeColor,
    pearlColor: initialCustom.pearlColor,
    flakeIntensity: initialCustom.flakeIntensity,
    pearlStrength: initialCustom.pearlStrength,
    enabled: flakesEnabled,
    envMapIntensity: 0.72,
  });

  // High-detail 2x2 twill clear-coated carbon fiber
  const carbonMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: shared.carbonAlbedo || carbonTexture,
    normalMap: shared.carbonNormal,
    normalScale: new THREE.Vector2(0.42, 0.42),
    roughnessMap: shared.carbonRoughness,
    roughness: 0.34,
    metalness: 0.32,
    clearcoat: 0.72,
    clearcoatRoughness: 0.14,
  });

  // Honeycomb aero intake mesh material
  const grilleMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: shared.grilleMesh,
    roughness: 0.65,
    metalness: 0.45,
    side: THREE.DoubleSide,
  });

  const radiatorMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: shared.radiatorCore,
    roughness: 0.5,
    metalness: 0.75,
  });

  const matteVoidMat = new THREE.MeshStandardMaterial({
    color: '#050609',
    roughness: 0.96,
    metalness: 0.02,
  });

  const innerBarrelMat = new THREE.MeshStandardMaterial({
    color: '#12151b',
    roughness: 0.52,
    metalness: 0.6,
    side: THREE.DoubleSide,
  });

  const trimBlackMat = new THREE.MeshStandardMaterial({
    color: '#111419',
    roughness: 0.34,
    metalness: 0.38,
  });

  const glassMaterial = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#040810'),
    metalness: 0.08,
    roughness: 0.025,
    clearcoat: 1.0,
    clearcoatRoughness: 0.025,
    ior: 1.52,
    transparent: true,
    opacity: 0.90,
    envMapIntensity: 1.05,
    side: THREE.DoubleSide,
  });

  const mirrorLensMat = new THREE.MeshStandardMaterial({
    color: '#dbeafe',
    metalness: 1.0,
    roughness: 0.05,
  });

  const wheelSpec = WHEEL_FINISH_PARAMS[initialCustom.wheelFinish];
  const rimMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color(wheelSpec.color),
    metalness: wheelSpec.metalness,
    roughness: wheelSpec.roughness,
    envMapIntensity: 0.85,
  });

  const caliperMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color(initialCustom.caliperColor),
    metalness: 0.35,
    roughness: 0.24,
  });

  const centerNutMat = new THREE.MeshStandardMaterial({
    color: '#dc2626',
    metalness: 0.82,
    roughness: 0.24,
  });

  const tireMat = new THREE.MeshStandardMaterial({
    color: '#121418',
    normalMap: shared.tireTreadNormal,
    normalScale: new THREE.Vector2(0.42, 0.42),
    roughness: 0.82,
    metalness: 0.02,
  });

  const tireSidewallMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: shared.tireSidewall,
    roughness: 0.80,
    metalness: 0.02,
  });

  const rotorFaceMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: shared.rotorAlbedo,
    normalMap: shared.rotorNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    metalness: 0.78,
    roughness: 0.34,
  });

  const headlightGlowMat = new THREE.MeshStandardMaterial({
    color: '#f8fafc',
    emissive: '#e0f2fe',
    emissiveIntensity: 3.4,
    roughness: 0.08,
  });

  const lensGlassMat = new THREE.MeshPhysicalMaterial({
    color: '#dbeafe',
    metalness: 0.1,
    roughness: 0.04,
    transparent: true,
    opacity: 0.36,
    clearcoat: 1.0,
    depthWrite: false,
  });

  const brakeLightsMat = new THREE.MeshPhysicalMaterial({
    color: '#991b1b',
    emissive: '#ff1f1f',
    emissiveIntensity: 2.2,
    roughness: 0.08,
    metalness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    sheen: 0.45,
    sheenColor: new THREE.Color('#fb923c'),
  });

  const rainLightMat = new THREE.MeshStandardMaterial({
    color: '#7f1d1d',
    emissive: '#ef4444',
    emissiveIntensity: 2.4,
    roughness: 0.18,
  });

  const exhaustGlowMat = new THREE.MeshBasicMaterial({
    color: '#f97316',
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const harnessMat = new THREE.MeshStandardMaterial({
    color: '#dc2626',
    roughness: 0.72,
    metalness: 0.05,
  });

  const burntTiMat = new THREE.MeshStandardMaterial({
    color: '#6366f1',
    metalness: 0.96,
    roughness: 0.16,
    emissive: '#1e1b4b',
    emissiveIntensity: 0.28,
    side: THREE.DoubleSide,
  });

  const exhaustBoreMat = new THREE.MeshStandardMaterial({
    color: '#090a0d',
    roughness: 0.95,
    metalness: 0.1,
  });

  const engineGlowMat = new THREE.MeshStandardMaterial({
    color: '#c2410c',
    emissive: '#b45309',
    emissiveIntensity: 0.45,
    metalness: 0.75,
    roughness: 0.26,
  });

  const machinedAlloyMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    metalness: 0.92,
    roughness: 0.22,
  });

  const dashScreenMat = new THREE.MeshBasicMaterial({
    map: shared.dashDisplay,
  });

  const headlightBeamMeshes: THREE.Mesh[] = [];
  if (headlightConeTex) {
    const beamMat = new THREE.MeshBasicMaterial({
      map: headlightConeTex,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const beamGeo = new THREE.PlaneGeometry(1.8, 9.5);
    beamGeo.rotateX(-Math.PI / 2);
    const volConeGeo = new THREE.ConeGeometry(1.35, 8.2, 12, 1, true);
    volConeGeo.rotateX(-Math.PI / 2);
    const volShaft = createVolumetricShaftMaterial({
      color: '#e0f2fe',
      opacity: 0.16,
      falloff: 2.1,
      enabled: true,
    });
    for (const side of [-1, 1]) {
      const bm = new THREE.Mesh(beamGeo, beamMat);
      bm.position.set(side * 0.72, 0.09, 6.8);
      bm.visible = false;
      root.add(bm);
      headlightBeamMeshes.push(bm);

      const cone = new THREE.Mesh(volConeGeo, volShaft.material);
      cone.position.set(side * 0.72, 0.56, 6.2);
      cone.rotation.x = 0.08;
      cone.visible = false;
      root.add(cone);
      headlightBeamMeshes.push(cone);
    }
  }

  const chassisGroup = new THREE.Group();
  bodyPivot.add(chassisGroup);

  let liveryTex = buildLiveryTexture(initialCustom);
  const liveryMat = new THREE.MeshPhysicalMaterial({
    map: liveryTex,
    transparent: true,
    roughness: 0.20,
    metalness: 0.22,
    clearcoat: 0.92,
    clearcoatRoughness: 0.08,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    depthWrite: false,
  });

  const interiorMat = new THREE.MeshStandardMaterial({
    color: '#13161c',
    roughness: 0.85,
    metalness: 0.05,
  });

  const titaniumMat = new THREE.MeshStandardMaterial({
    color: '#b8c0cc',
    metalness: 0.95,
    roughness: 0.20,
  });

  const accentStripeMat = new THREE.MeshStandardMaterial({
    color: '#f8fafc',
    roughness: 0.30,
    metalness: 0.15,
  });

  const amberMarkerMat = new THREE.MeshStandardMaterial({
    color: '#fb923c',
    emissive: '#f59e0b',
    emissiveIntensity: 1.8,
    roughness: 0.2,
  });

  const reverseLedMat = new THREE.MeshStandardMaterial({
    color: '#e2e8f0',
    emissive: '#f8fafc',
    emissiveIntensity: 1.4,
    roughness: 0.15,
  });

  const heatShieldMat = new THREE.MeshStandardMaterial({
    color: '#94a3b8',
    metalness: 0.94,
    roughness: 0.32,
  });

  let numberTex = buildNumberRoundelTexture(initialCustom.number, initialCustom.paintColor);
  const numberDecalMat = new THREE.MeshPhysicalMaterial({
    map: numberTex,
    transparent: true,
    roughness: 0.24,
    metalness: 0.08,
    clearcoat: 0.85,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    depthWrite: false,
  });

  // Per-car speed streak ribbon
  const streakGeo = new THREE.PlaneGeometry(2.1, 7.5);
  streakGeo.rotateX(-Math.PI / 2);
  const streakMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(initialCustom.paintColor) },
      uIntensity: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uIntensity;
      varying vec2 vUv;
      void main() {
        float along = smoothstep(0.0, 0.85, vUv.y);
        float edge = sin(vUv.x * 3.14159);
        float streaks = 0.55 + 0.45 * sin(vUv.x * 28.0);
        float alpha = along * pow(edge, 2.0) * streaks * uIntensity * 0.28;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(mix(uColor, vec3(1.0), 0.35), alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const speedStreakMesh = new THREE.Mesh(streakGeo, streakMat);
  speedStreakMesh.position.set(0, 0.55, -5.2);
  root.add(speedStreakMesh);

  let activeWingFlap: THREE.Object3D | null = null;
  let activeWingFlapBaseRotX = 0.22;
  let activeWingFlapCurrentRotX = 0.22;
  let ghostModeEnabled = false;

  const ghostHoloMat = new THREE.MeshStandardMaterial({
    color: '#22d3ee',
    emissive: '#06b6d4',
    emissiveIntensity: 0.72,
    roughness: 0.2,
    metalness: 0.1,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });

  // Build forged motorsport wheels (left & right mirrored properly for sidewall lettering)
  const baseDims = getChassisDims(initialCustom.chassis);
  const fl = buildForgedWheel(baseDims.wheelR, baseDims.frontW, rimMaterial, caliperMaterial, tireMat, tireSidewallMat, rotorFaceMat, innerBarrelMat, centerNutMat, true);
  const fr = buildForgedWheel(baseDims.wheelR, baseDims.frontW, rimMaterial, caliperMaterial, tireMat, tireSidewallMat, rotorFaceMat, innerBarrelMat, centerNutMat, false);
  const rl = buildForgedWheel(baseDims.rearWheelR, baseDims.rearW, rimMaterial, caliperMaterial, tireMat, tireSidewallMat, rotorFaceMat, innerBarrelMat, centerNutMat, true);
  const rr = buildForgedWheel(baseDims.rearWheelR, baseDims.rearW, rimMaterial, caliperMaterial, tireMat, tireSidewallMat, rotorFaceMat, innerBarrelMat, centerNutMat, false);
  root.add(fl.pivot, fr.pivot, rl.pivot, rr.pivot);

  function rebuildChassisParts(custom: CarCustomization): void {
    while (chassisGroup.children.length > 0) {
      const child = chassisGroup.children[0];
      chassisGroup.remove(child);
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) {
          (obj as THREE.Mesh).geometry.dispose();
        }
      });
    }

    const spec = CHASSIS_SPECS[custom.chassis];
    const dims = getChassisDims(custom.chassis);
    const halfW = spec.width * 0.5;
    const frontTrack = halfW - dims.frontW * 0.5 - 0.005;
    const rearTrack = halfW - dims.rearW * 0.5 + 0.028;

    // 1. High-resolution Lofted Parametric Supercar Body Shell (48 × 36)
    const shellGeo = buildSculptedShellGeometry(dims, halfW, custom.chassis);
    const shellMesh = new THREE.Mesh(shellGeo, paintMaterial);
    shellMesh.castShadow = true;
    shellMesh.receiveShadow = true;
    chassisGroup.add(shellMesh);

    // 2. Sculpted Wheel-Well Inner Liners + Contoured Carbon Fender Arch Eyebrow Trims
    const archDefs: Array<[number, number, number, number, number, number]> = [
      [frontTrack - 0.14, dims.wheelR - 0.055, dims.frontZ, dims.wheelR - 0.008, 0.27, 1],
      [-frontTrack + 0.14, dims.wheelR - 0.055, dims.frontZ, dims.wheelR - 0.008, 0.27, -1],
      [rearTrack - 0.14, dims.rearWheelR - 0.045, dims.rearZ, dims.rearWheelR - 0.008, 0.31, 1],
      [-rearTrack + 0.14, dims.rearWheelR - 0.045, dims.rearZ, dims.rearWheelR - 0.008, 0.31, -1],
    ];
    for (const [lx, ly, lz, lr, lw, side] of archDefs) {
      const linerGeo = new THREE.CylinderGeometry(lr, lr, lw, 20, 1, false, 0, Math.PI * 0.96);
      linerGeo.rotateZ(Math.PI / 2);
      const liner = new THREE.Mesh(linerGeo, matteVoidMat);
      liner.position.set(lx, ly, lz);
      chassisGroup.add(liner);

      // Subtle carbon wheel-arch lip trim hugging the outer fender cutout
      const isRear = lz < 0;
      const trimR = (isRear ? dims.rearWheelR : dims.wheelR) + 0.048;
      const trimGeo = new THREE.TorusGeometry(trimR, 0.018, 6, 22, Math.PI * 0.92);
      trimGeo.rotateY(Math.PI / 2);
      const trim = new THREE.Mesh(trimGeo, carbonMat);
      trim.position.set(side * (halfW - (isRear ? 0.035 : 0.06)), isRear ? dims.rearWheelR : dims.wheelR, lz);
      trim.rotation.x = -0.04 * Math.PI;
      chassisGroup.add(trim);

      // Visible motorsport double-wishbone suspension arms & red coilover strut peek inside wheel well
      const suspGrp = new THREE.Group();
      suspGrp.position.set(lx + side * 0.08, ly + 0.06, lz);
      const upperArmF = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.28, 6), machinedAlloyMat);
      upperArmF.rotation.z = Math.PI / 2;
      upperArmF.rotation.y = 0.32;
      upperArmF.position.set(0, 0.09, 0.06);
      const upperArmR = upperArmF.clone();
      upperArmR.rotation.y = -0.32;
      upperArmR.position.z = -0.06;
      const coil = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.24, 8), harnessMat);
      coil.position.set(-side * 0.03, 0.08, 0);
      coil.rotation.z = side * 0.22;
      suspGrp.add(upperArmF, upperArmR, coil);
      chassisGroup.add(suspGrp);

      // DOT fender side reflector marker (amber front / red rear)
      const markerGeo = new THREE.BoxGeometry(0.016, 0.02, 0.11);
      const marker = new THREE.Mesh(markerGeo, isRear ? brakeLightsMat : amberMarkerMat);
      marker.position.set(
        side * (halfW - (isRear ? 0.025 : 0.055)),
        isRear ? 0.42 : 0.39,
        isRear ? lz - 0.36 : lz + 0.36
      );
      chassisGroup.add(marker);
    }

    // 3. Sculpted Hood S-Duct Extraction Vent & Front Fender Aero Louver Gills
    const sDuctPt = evalShellPoint(dims, halfW, custom.chassis, 0.80, 0);
    const sDuctBox = new THREE.Group();
    sDuctBox.position.set(0, sDuctPt.y - 0.01, sDuctPt.z);
    sDuctBox.rotation.x = 0.23;
    const sDuctRecess = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.038, 0.42), matteVoidMat);
    sDuctBox.add(sDuctRecess);
    const sDuctFrame = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.022, 0.46), carbonMat);
    sDuctFrame.position.y = -0.004;
    sDuctBox.add(sDuctFrame);
    for (const vx of [-0.14, 0, 0.14]) {
      const vane = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.032, 0.40), paintMaterial);
      vane.position.set(vx, 0.008, 0);
      sDuctBox.add(vane);
    }
    chassisGroup.add(sDuctBox);

    // Conformed Hood Livery Stripe hugging exact shell contour
    const liveryGeo = buildConformedHoodLivery(dims, halfW, custom.chassis);
    chassisGroup.add(new THREE.Mesh(liveryGeo, liveryMat));

    // Twin machined quick-release endurance hood pins & slope-aligned front nose race number plate
    const hBack = evalShellPoint(dims, halfW, custom.chassis, 0.84, 0);
    const hFront = evalShellPoint(dims, halfW, custom.chassis, 0.91, 0);
    const hoodSlope = Math.atan2(hBack.y - hFront.y, hBack.z - hFront.z);
    for (const px of [-0.28, 0.28]) {
      const pinPt = evalShellPoint(dims, halfW, custom.chassis, 0.90, px * 0.55);
      const pinBase = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.022, 0.010, 12), machinedAlloyMat);
      pinBase.position.set(pinPt.x, pinPt.y + 0.008, pinPt.z);
      pinBase.rotation.x = hoodSlope;
      const pinRing = new THREE.Mesh(new THREE.TorusGeometry(0.012, 0.0025, 6, 12), titaniumMat);
      pinRing.position.set(pinPt.x, pinPt.y + 0.014, pinPt.z);
      pinRing.rotation.x = Math.PI / 2 + hoodSlope;
      chassisGroup.add(pinBase, pinRing);
    }
    const hoodPlatePt = evalShellPoint(dims, halfW, custom.chassis, 0.865, 0);
    const hoodPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.26), numberDecalMat);
    hoodPlate.position.set(0, hoodPlatePt.y + 0.022, hoodPlatePt.z);
    hoodPlate.rotation.x = -Math.PI / 2 + hoodSlope;
    chassisGroup.add(hoodPlate);

    // GT3-RS Style Front Fender Extractor Louvers (4 angled carbon gill slats per crown)
    for (const side of [-1, 1]) {
      const fenderTop = evalShellPoint(dims, halfW, custom.chassis, 0.785, side * 0.76);
      const louverGrp = new THREE.Group();
      louverGrp.position.set(fenderTop.x, fenderTop.y - 0.018, fenderTop.z);
      louverGrp.rotation.x = 0.08;
      louverGrp.rotation.z = side * -0.18;
      const tray = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.018, 0.34), matteVoidMat);
      louverGrp.add(tray);
      for (let g = 0; g < 4; g++) {
        const slat = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.014, 0.034), carbonMat);
        slat.position.set(0, 0.01, 0.12 - g * 0.08);
        slat.rotation.x = -0.35;
        louverGrp.add(slat);
      }
      chassisGroup.add(louverGrp);
    }

    // 4. Sculpted Curved Crescent Front Splitter + Rods + Honeycomb Cooling Intakes + Dive Canards
    const splitterGeo = buildFrontSplitterGeometry(spec.width * 1.02);
    const splitter = new THREE.Mesh(splitterGeo, carbonMat);
    splitter.position.set(0, 0.17, dims.halfLen - 0.30);
    splitter.castShadow = true;
    chassisGroup.add(splitter);

    // Splitter vertical winglet endplates & brushed titanium support struts
    for (const side of [-1, 1]) {
      const spEnd = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.11, 0.28), carbonMat);
      spEnd.position.set(side * (spec.width * 0.48), 0.21, dims.halfLen - 0.32);
      chassisGroup.add(spEnd);

      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.14, 8), carbonMat);
      rod.position.set(side * 0.30, 0.225, dims.halfLen - 0.11);
      rod.rotation.x = -0.35;
      chassisGroup.add(rod);

      // Dual-element curved front bumper dive planes (canards)
      const canardLo = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.018, 0.28), carbonMat);
      canardLo.position.set(side * (halfW - 0.11), 0.29, dims.halfLen - 0.34);
      canardLo.rotation.x = 0.22;
      canardLo.rotation.y = side * -0.26;
      canardLo.rotation.z = side * -0.18;
      chassisGroup.add(canardLo);

      const canardHi = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.015, 0.21), carbonMat);
      canardHi.position.set(side * (halfW - 0.12), 0.38, dims.halfLen - 0.38);
      canardHi.rotation.x = 0.26;
      canardHi.rotation.y = side * -0.30;
      canardHi.rotation.z = side * -0.18;
      chassisGroup.add(canardHi);
    }

    // Center & Side Front Honeycomb Cooling Grilles with radiator depth + vertical aero fins + front tow hook
    const centerGrilleFrame = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.14, 0.08), matteVoidMat);
    centerGrilleFrame.position.set(0, 0.245, dims.halfLen - 0.09);
    const centerGrilleMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.11), grilleMat);
    centerGrilleMesh.position.set(0, 0.245, dims.halfLen - 0.048);
    const frontRadiator = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.10), radiatorMat);
    frontRadiator.position.set(0, 0.245, dims.halfLen - 0.075);
    const frontTowLoop = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.009, 6, 14), harnessMat);
    frontTowLoop.position.set(0.36, 0.21, dims.halfLen + 0.015);
    frontTowLoop.rotation.x = Math.PI / 2;
    chassisGroup.add(centerGrilleFrame, centerGrilleMesh, frontRadiator, frontTowLoop);
    for (const fx of [-0.22, 0, 0.22]) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.11, 0.16), carbonMat);
      fin.position.set(fx, 0.23, dims.halfLen - 0.08);
      chassisGroup.add(fin);
    }

    for (const side of [-1, 1]) {
      const sGrille = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.11), grilleMat);
      sGrille.position.set(side * 0.62, 0.26, dims.halfLen - 0.20);
      sGrille.rotation.y = side * -0.36;
      const sVane = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.02, 0.09), paintMaterial);
      sVane.position.set(side * 0.62, 0.265, dims.halfLen - 0.21);
      sVane.rotation.y = side * -0.36;
      chassisGroup.add(sGrille, sVane);
    }

    // 5. Recessed Sculpted Side Cooling Pod Intakes, Stepped Side Skirts, Door Seam & Fuel Cap
    for (const side of [-1, 1]) {
      // Exact position on mid-door flank ahead of rear arch
      const intakePt = evalShellPoint(dims, halfW, custom.chassis, 0.34, side * Math.PI * 0.44);
      const scoopGrp = new THREE.Group();
      scoopGrp.position.set(intakePt.x * 0.99, intakePt.y + 0.02, intakePt.z);
      scoopGrp.rotation.y = side * -0.06;

      const shroudGeo = buildSideIntakeScoopGeometry();
      const shroud = new THREE.Mesh(shroudGeo, carbonMat);
      scoopGrp.add(shroud);

      const core = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.22, 0.44), matteVoidMat);
      core.position.x = side * 0.022;
      scoopGrp.add(core);

      const rad = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.18), radiatorMat);
      rad.position.set(side * 0.056, 0, -0.02);
      rad.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      scoopGrp.add(rad);

      // Horizontal body-color aero splitter blade cutting across intake mouth
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.028, 0.46), paintMaterial);
      blade.position.set(side * 0.028, 0.02, 0);
      scoopGrp.add(blade);
      chassisGroup.add(scoopGrp);

      // Stepped contoured carbon lower side skirt + tall rear bargeboard aero winglet
      const skirtLen = dims.frontZ - dims.rearZ - dims.wheelR - dims.rearWheelR - 0.10;
      const skirtZ = (dims.frontZ + dims.rearZ) * 0.5;
      const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.036, skirtLen), carbonMat);
      skirt.position.set(side * (halfW - 0.09), 0.165, skirtZ);
      chassisGroup.add(skirt);

      const barge = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.18, 0.34), carbonMat);
      barge.position.set(side * (halfW - 0.01), 0.24, dims.rearZ + dims.rearWheelR + 0.18);
      barge.rotation.x = -0.18;
      chassisGroup.add(barge);

      // Side skirt carbon vortex generator strakes with slim machined edge highlight (3 per side)
      for (const sz of [-0.42, 0.02, 0.44]) {
        const strake = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.046, 0.16), carbonMat);
        strake.position.set(side * (halfW - 0.016), 0.186, skirtZ + sz);
        strake.rotation.y = side * 0.14;
        const strakeLip = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.007, 0.155), titaniumMat);
        strakeLip.position.set(side * (halfW - 0.008), 0.168, skirtZ + sz);
        strakeLip.rotation.y = side * 0.14;
        chassisGroup.add(strake, strakeLip);
      }

      // Race door number roundel decal centered cleanly on door flank behind mirror stalk
      const doorDecalPt = evalShellPoint(dims, halfW, custom.chassis, 0.455, side * 1.44);
      const doorDecal = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.32), numberDecalMat);
      doorDecal.position.set(doorDecalPt.x + side * 0.015, doorDecalPt.y + 0.015, doorDecalPt.z);
      doorDecal.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      doorDecal.rotation.x = -0.05;
      chassisGroup.add(doorDecal);

      // Subtle door panel seam line & flush recessed aero door handle
      const seamPt = evalShellPoint(dims, halfW, custom.chassis, 0.58, side * 1.32);
      const doorSeam = new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.32, 0.012), matteVoidMat);
      doorSeam.position.set(seamPt.x + side * 0.004, seamPt.y, seamPt.z);
      doorSeam.rotation.z = side * -0.15;
      chassisGroup.add(doorSeam);

      const handlePt = evalShellPoint(dims, halfW, custom.chassis, 0.46, side * 1.04);
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.024, 0.14), trimBlackMat);
      handle.position.set(handlePt.x + side * 0.002, handlePt.y, handlePt.z);
      chassisGroup.add(handle);

      // Machined endurance aluminum quick-fill fuel cap on left rear shoulder
      if (side === 1) {
        const capPt = evalShellPoint(dims, halfW, custom.chassis, 0.24, side * 0.78);
        const capRing = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.058, 0.018, 16), machinedAlloyMat);
        capRing.position.set(capPt.x, capPt.y + 0.006, capPt.z);
        capRing.rotation.z = side * -0.45;
        const capInner = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.022, 12), trimBlackMat);
        capInner.position.set(capPt.x, capPt.y + 0.008, capPt.z);
        capInner.rotation.z = side * -0.45;
        chassisGroup.add(capRing, capInner);
      }
    }

    // 6. Flush Surface-Aligned Recessed LED Headlight Pods (DRL blades + twin projectors + clear lenses!)
    for (const side of [-1, 1]) {
      const hOuter = evalShellPoint(dims, halfW, custom.chassis, 0.895, side * 0.78);
      const hMid = evalShellPoint(dims, halfW, custom.chassis, 0.915, side * 0.62);
      const hInner = evalShellPoint(dims, halfW, custom.chassis, 0.935, side * 0.46);
      const hFwd = evalShellPoint(dims, halfW, custom.chassis, 0.955, side * 0.62);
      const hAft = evalShellPoint(dims, halfW, custom.chassis, 0.875, side * 0.62);

      const podCenter = new THREE.Vector3().addVectors(hOuter, hInner).multiplyScalar(0.5);
      const slopeX = Math.atan2(hAft.y - hFwd.y, Math.max(0.01, hFwd.z - hAft.z));
      const podGrp = new THREE.Group();
      // Recessed flush inside the curved front fender nose slope so zero edges protrude
      podGrp.position.set(podCenter.x * 0.985, podCenter.y - 0.022, podCenter.z - 0.032);
      podGrp.rotation.y = side * -0.28;
      podGrp.rotation.x = slopeX * 0.82;
      podGrp.rotation.z = side * -0.18;

      // Dark smoked interior housing bucket + slim recessed eyebrow seal
      const bucket = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.044, 0.092), matteVoidMat);
      podGrp.add(bucket);
      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.008, 0.096), carbonMat);
      brow.position.set(0, 0.022, 0.002);
      podGrp.add(brow);

      // Swept aggressive LED DRL signature bar (outer L-blade)
      const drlMain = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.012, 0.028), headlightGlowMat);
      drlMain.position.set(0, 0.012, 0.034);
      podGrp.add(drlMain);

      const drlHook = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.012, 0.068), headlightGlowMat);
      drlHook.position.set(side * 0.116, 0.012, 0.010);
      podGrp.add(drlHook);

      // Subtle amber corner daytime marker
      const amberTip = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.014, 0.024), amberMarkerMat);
      amberTip.position.set(side * 0.125, -0.004, 0.036);
      podGrp.add(amberTip);

      // Twin faceted projector LED optics inside smoked bucket
      for (const px of [-0.056, 0.032]) {
        const bezel = new THREE.Mesh(new THREE.TorusGeometry(0.018, 0.004, 8, 14), titaniumMat);
        bezel.position.set(px, 0.001, 0.040);
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.015, 10, 8), headlightGlowMat);
        bulb.position.set(px, 0.001, 0.038);
        podGrp.add(bezel, bulb);
      }

      // Glossy curved polycarbonate outer headlight cover lens
      const cover = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.046, 0.016), lensGlassMat);
      cover.position.set(0, 0.002, 0.046);
      podGrp.add(cover);

      chassisGroup.add(podGrp);
      void hMid;
    }

    // 7. Curved Teardrop Canopy OR Open-Cockpit Speedster Aero Screen + Twin Humps (Monza SP2!)
    if (custom.chassis === 'monza') {
      // Sculpted low curved virtual wind deflector blade across front cowl
      const visorGeo = new THREE.CylinderGeometry(0.66, 0.72, 0.20, 22, 1, true, -0.95, 1.9);
      const visor = new THREE.Mesh(visorGeo, glassMaterial);
      visor.position.set(0, dims.cowlY + 0.06, 0.34);
      visor.rotation.x = -0.35;
      chassisGroup.add(visor);

      // Painted twin speedster fairings (sculpted headrest humps sweeping rearward behind seats!)
      for (const sx of [-0.30, 0.30]) {
        const humpCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(sx, dims.cowlY + 0.14, -0.18),
          new THREE.Vector3(sx, dims.cowlY + 0.20, -0.45),
          new THREE.Vector3(sx, dims.deckY + 0.06, -0.95),
          new THREE.Vector3(sx, dims.deckY - 0.02, -1.42),
        ]);
        const hump = new THREE.Mesh(new THREE.TubeGeometry(humpCurve, 16, 0.18, 12, false), paintMaterial);
        hump.scale.set(1.05, 0.78, 1.0);
        hump.castShadow = true;
        chassisGroup.add(hump);

        const barHoop = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.022, 8, 16, Math.PI), titaniumMat);
        barHoop.position.set(sx, dims.cowlY + 0.08, -0.16);
        chassisGroup.add(barHoop);
      }
      // Sculpted center cockpit bridge divider separating driver & passenger bays
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.20, 1.05), carbonMat);
      bridge.position.set(0, dims.cowlY + 0.04, 0.18);
      chassisGroup.add(bridge);
    } else {
      const canopyGeo = buildSculptedCanopyGeometry(dims);
      chassisGroup.add(new THREE.Mesh(canopyGeo, glassMaterial));

      // Curved A-pillars & B-pillar roof window frame hugging exact canopy contour
      for (const side of [-1, 1]) {
        const pillarPts: THREE.Vector3[] = [];
        for (let k = 0; k <= 10; k++) {
          const u = 0.90 - k * 0.07; // from front cowl up over roofline to rear shoulder
          const p = evalCanopyPoint(dims, u, side * 0.96);
          pillarPts.push(p);
        }
        const pillarCurve = new THREE.CatmullRomCurve3(pillarPts);
        const pillarMesh = new THREE.Mesh(new THREE.TubeGeometry(pillarCurve, 20, 0.032, 8, false), trimBlackMat);
        chassisGroup.add(pillarMesh);

        // Painted exterior flying buttresses sweeping back from roof crown onto rear haunches
        const buttPts = [
          evalCanopyPoint(dims, 0.42, side * 0.68),
          evalCanopyPoint(dims, 0.24, side * 0.72),
          new THREE.Vector3(side * 0.56, dims.deckY + 0.06, -0.96),
          new THREE.Vector3(side * 0.64, dims.deckY + 0.01, -1.48),
        ];
        const buttCurve = new THREE.CatmullRomCurve3(buttPts);
        const buttMesh = new THREE.Mesh(new THREE.TubeGeometry(buttCurve, 18, 0.062, 10, false), paintMaterial);
        buttMesh.scale.set(0.85, 1.0, 1.0);
        buttMesh.castShadow = true;
        chassisGroup.add(buttMesh);
      }

      // Swept Roof Spine & Teardrop Hollow Air Scoop (extra tall race airbox on Corsa GT3!)
      const spineCurve = new THREE.CatmullRomCurve3([
        evalCanopyPoint(dims, 0.72, 0).add(new THREE.Vector3(0, 0.004, 0)),
        evalCanopyPoint(dims, 0.50, 0).add(new THREE.Vector3(0, 0.012, 0)),
        evalCanopyPoint(dims, 0.22, 0).add(new THREE.Vector3(0, 0.012, 0)),
      ]);
      const spineMesh = new THREE.Mesh(new THREE.TubeGeometry(spineCurve, 16, 0.095, 10, false), paintMaterial);
      spineMesh.scale.set(1.5, 0.28, 1.0);
      chassisGroup.add(spineMesh);

      const scoopShape = new THREE.Shape();
      scoopShape.moveTo(-0.24, 0);
      scoopShape.lineTo(0.24, 0);
      scoopShape.quadraticCurveTo(0.28, 0.06, 0.20, custom.chassis === 'gt3' ? 0.14 : 0.11);
      scoopShape.quadraticCurveTo(0.0, custom.chassis === 'gt3' ? 0.17 : 0.13, -0.22, 0.05);
      scoopShape.closePath();
      const roofScoopGeo = new THREE.ExtrudeGeometry(scoopShape, {
        depth: custom.chassis === 'gt3' ? 0.20 : 0.16,
        bevelEnabled: true,
        bevelThickness: 0.02,
        bevelSize: 0.016,
        bevelSegments: 2,
        curveSegments: 10,
      });
      roofScoopGeo.translate(0, 0, custom.chassis === 'gt3' ? -0.10 : -0.08);
      roofScoopGeo.rotateY(Math.PI / 2);
      const roofScoop = new THREE.Mesh(roofScoopGeo, carbonMat);
      roofScoop.position.set(0, dims.canopyPeakY + 0.002, -0.14);
      chassisGroup.add(roofScoop);
      const scoopHole = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.065, 0.03), matteVoidMat);
      scoopHole.position.set(0, dims.canopyPeakY + 0.062, 0.09);
      chassisGroup.add(scoopHole);

      // Endurance center-parked windshield wiper
      const wiperBase = evalCanopyPoint(dims, 0.90, 0);
      const wiperTop = evalCanopyPoint(dims, 0.66, 0.08);
      const wiperCurve = new THREE.CatmullRomCurve3([wiperBase, wiperTop.add(new THREE.Vector3(0, 0.015, 0))]);
      chassisGroup.add(new THREE.Mesh(new THREE.TubeGeometry(wiperCurve, 8, 0.009, 6, false), trimBlackMat));

      // Endurance roof GPS/telemetry micro shark-fin antenna + pit transponder pod + 4 aero vortex generator fins
      const finBase = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.042, 0.14), carbonMat);
      finBase.position.set(0, dims.canopyPeakY + 0.018, -0.46);
      finBase.rotation.x = -0.22;
      const antennaMast = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.007, 0.12, 6), titaniumMat);
      antennaMast.position.set(0, dims.canopyPeakY + 0.08, -0.50);
      antennaMast.rotation.x = -0.35;
      chassisGroup.add(finBase, antennaMast);
      for (const vx of [-0.26, -0.10, 0.10, 0.26]) {
        const vFin = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.028, 0.075), carbonMat);
        const vp = evalCanopyPoint(dims, 0.34, vx * 1.4);
        vFin.position.set(vx, vp.y + 0.012, vp.z);
        vFin.rotation.x = -0.18;
        chassisGroup.add(vFin);
      }

      // Race windshield sunstrip banner on Corsa GT3
      if (custom.chassis === 'gt3') {
        const banner = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.06, 0.14), accentStripeMat);
        const topW = evalCanopyPoint(dims, 0.72, 0);
        banner.position.set(0, topW.y - 0.01, topW.z + 0.04);
        banner.rotation.x = 0.62;
        chassisGroup.add(banner);
      }
    }

    // 8. Sculpted Swan-Neck Aero Wing Mirrors (curved stalk + teardrop pod + mirror lens + LED blinker)
    for (const side of [-1, 1]) {
      const mAnchor = evalShellPoint(dims, halfW, custom.chassis, 0.64, side * 1.18);
      const stalkCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(mAnchor.x - side * 0.02, mAnchor.y - 0.02, mAnchor.z),
        new THREE.Vector3(mAnchor.x + side * 0.14, mAnchor.y + 0.04, mAnchor.z + 0.02),
        new THREE.Vector3(mAnchor.x + side * 0.24, mAnchor.y + 0.10, mAnchor.z - 0.02),
      ]);
      chassisGroup.add(new THREE.Mesh(new THREE.TubeGeometry(stalkCurve, 10, 0.018, 6, false), carbonMat));

      const mirrorPod = new THREE.Group();
      mirrorPod.position.set(mAnchor.x + side * 0.26, mAnchor.y + 0.11, mAnchor.z - 0.03);
      mirrorPod.rotation.y = side * -0.18;

      const shellCap = new THREE.Mesh(new THREE.SphereGeometry(0.088, 12, 10), paintMaterial);
      shellCap.scale.set(1.15, 0.56, 0.85);
      mirrorPod.add(shellCap);

      const mirrorFace = new THREE.Mesh(new THREE.CircleGeometry(0.056, 12), mirrorLensMat);
      mirrorFace.scale.set(1.35, 0.65, 1);
      mirrorFace.position.set(0, 0, -0.068);
      mirrorFace.rotation.y = Math.PI;
      mirrorPod.add(mirrorFace);

      const ledBlink = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.012, 0.015), headlightGlowMat);
      ledBlink.position.set(side * 0.04, 0.0, 0.068);
      mirrorPod.add(ledBlink);

      chassisGroup.add(mirrorPod);
    }

    // 9. Detailed Cockpit Interior visible cleanly through canopy glass
    const dash = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.15, 0.28), interiorMat);
    dash.position.set(0, dims.cowlY + 0.05, 0.56);
    const consoleTunnel = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.18, 0.78), carbonMat);
    consoleTunnel.position.set(0, dims.cowlY - 0.02, 0.18);
    // Glowing digital race telemetry screen mounted on dashboard
    const dashScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.08), dashScreenMat);
    dashScreen.position.set(0.24, dims.cowlY + 0.10, 0.415);
    dashScreen.rotation.y = Math.PI;
    dashScreen.rotation.x = -0.15;
    // F1 butterfly steering wheel + titanium column + shift LED bar + paddle shifters + sequential shifter
    const steeringCol = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.03, 0.22, 10), titaniumMat);
    steeringCol.rotation.x = Math.PI / 2 - 0.28;
    steeringCol.position.set(0.24, dims.cowlY + 0.09, 0.40);
    const wheelRing = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.11, 0.026), carbonMat);
    wheelRing.position.set(0.24, dims.cowlY + 0.125, 0.31);
    const shiftLedBar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.012, 0.028), amberMarkerMat);
    shiftLedBar.position.set(0.24, dims.cowlY + 0.178, 0.31);
    const wheelGripL = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.11, 8), interiorMat);
    wheelGripL.position.set(0.135, dims.cowlY + 0.125, 0.31);
    const wheelGripR = wheelGripL.clone();
    wheelGripR.position.x = 0.345;
    const paddleL = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.07, 0.008), titaniumMat);
    paddleL.position.set(0.175, dims.cowlY + 0.13, 0.335);
    const paddleR = paddleL.clone();
    paddleR.position.x = 0.305;
    const shifterShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.18, 8), titaniumMat);
    shifterShaft.position.set(0, dims.cowlY + 0.10, 0.22);
    shifterShaft.rotation.x = -0.18;
    const shifterKnob = new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 8), carbonMat);
    shifterKnob.position.set(0, dims.cowlY + 0.19, 0.205);
    const interiorMirror = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.045, 0.025), carbonMat);
    interiorMirror.position.set(0, dims.canopyPeakY - 0.09, 0.42);
    // Tubular titanium roll-cage hoop
    const rollHoop = new THREE.Mesh(new THREE.TorusGeometry(0.40, 0.024, 8, 18, Math.PI), titaniumMat);
    rollHoop.position.set(0, dims.cowlY + 0.04, -0.34);
    chassisGroup.add(
      dash,
      consoleTunnel,
      dashScreen,
      steeringCol,
      wheelRing,
      shiftLedBar,
      wheelGripL,
      wheelGripR,
      paddleL,
      paddleR,
      shifterShaft,
      shifterKnob,
      interiorMirror,
      rollHoop
    );

    const seatBackGeo = new THREE.BoxGeometry(0.28, 0.28, 0.09);
    const bolsterGeo = new THREE.BoxGeometry(0.055, 0.24, 0.16);
    const headrestWingGeo = new THREE.BoxGeometry(0.045, 0.14, 0.13);
    const beltGeo = new THREE.BoxGeometry(0.045, 0.25, 0.024);
    for (const sx of [-0.26, 0.26]) {
      const seatBack = new THREE.Mesh(seatBackGeo, carbonMat);
      seatBack.position.set(sx, dims.cowlY + 0.04, -0.06);
      seatBack.rotation.x = -0.22;
      const bL = new THREE.Mesh(bolsterGeo, interiorMat);
      bL.position.set(sx - 0.13, dims.cowlY + 0.04, 0.02);
      const bR = new THREE.Mesh(bolsterGeo, interiorMat);
      bR.position.set(sx + 0.13, dims.cowlY + 0.04, 0.02);
      const hL = new THREE.Mesh(headrestWingGeo, carbonMat);
      hL.position.set(sx - 0.125, dims.cowlY + 0.19, -0.05);
      hL.rotation.y = 0.28;
      const hR = new THREE.Mesh(headrestWingGeo, carbonMat);
      hR.position.set(sx + 0.125, dims.cowlY + 0.19, -0.05);
      hR.rotation.y = -0.28;
      const beltL = new THREE.Mesh(beltGeo, harnessMat);
      beltL.position.set(sx - 0.06, dims.cowlY + 0.06, 0.04);
      beltL.rotation.x = -0.22;
      const beltR = new THREE.Mesh(beltGeo, harnessMat);
      beltR.position.set(sx + 0.06, dims.cowlY + 0.06, 0.04);
      beltR.rotation.x = -0.22;
      chassisGroup.add(seatBack, bL, bR, hL, hR, beltL, beltR);
    }

    // 10. Detailed Exposed Twin-Turbo V12 Engine Bay (plenums, valve covers, headers, X-brace) / LMP Shark Fin
    if (custom.chassis === 'prototype') {
      const fin = new THREE.Mesh(buildLmpSharkFinGeometry(), paintMaterial);
      fin.position.set(0, dims.deckY - 0.02, -1.10);
      fin.castShadow = true;
      chassisGroup.add(fin);
      const numberPlate = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.16, 0.28), accentStripeMat);
      numberPlate.position.set(0, dims.deckY + 0.20, -1.18);
      chassisGroup.add(numberPlate);
    } else {
      const bayRecess = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.04, 0.88), matteVoidMat);
      bayRecess.position.set(0, dims.deckY - 0.015, -0.98);
      chassisGroup.add(bayRecess);

      // Twin valve covers + machined intake plenums + 8 anodized red coil packs + twin turbo housings
      for (const ex of [-0.17, 0.17]) {
        const valveCover = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.075, 0.68), engineGlowMat);
        valveCover.position.set(ex, dims.deckY + 0.02, -0.98);
        const plenum = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.055, 0.62, 10), machinedAlloyMat);
        plenum.rotation.x = Math.PI / 2;
        plenum.position.set(ex * 0.72, dims.deckY + 0.055, -0.98);
        chassisGroup.add(valveCover, plenum);

        // 4 individual red coil packs / velocity stacks per cylinder bank
        for (let ci = 0; ci < 4; ci++) {
          const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.04, 8), harnessMat);
          stack.position.set(ex * 1.05, dims.deckY + 0.072, -0.76 - ci * 0.14);
          chassisGroup.add(stack);
        }

        // Twin turbocharger compressor snail housings flanking rear of V12 bay
        const turbo = new THREE.Mesh(new THREE.TorusGeometry(0.062, 0.028, 8, 16), machinedAlloyMat);
        turbo.position.set(ex * 1.55, dims.deckY + 0.035, -1.24);
        turbo.rotation.y = Math.PI / 2;
        chassisGroup.add(turbo);

        // Curved braided titanium exhaust manifold runner pipes
        const hCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(ex * 1.4, dims.deckY + 0.01, -0.78),
          new THREE.Vector3(ex * 1.75, dims.deckY + 0.06, -1.04),
          new THREE.Vector3(ex * 1.45, dims.deckY + 0.01, -1.32),
        ]);
        chassisGroup.add(new THREE.Mesh(new THREE.TubeGeometry(hCurve, 10, 0.018, 6, false), titaniumMat));
      }

      // Smoked glass engine bay viewport with chamfered carbon bezel frame
      const engGlass = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.014, 0.76), lensGlassMat);
      engGlass.position.set(0, dims.deckY + 0.098, -0.98);
      chassisGroup.add(engGlass);
      for (const fx of [-0.32, 0.32]) {
        const sideRail = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.024, 0.80), carbonMat);
        sideRail.position.set(fx, dims.deckY + 0.095, -0.98);
        chassisGroup.add(sideRail);
      }

      // Diagonal carbon/titanium engine bay X-brace strut bar
      for (const s of [-1, 1]) {
        const brace = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.024, 0.86), titaniumMat);
        brace.position.set(0, dims.deckY + 0.078, -0.98);
        brace.rotation.y = s * 0.58;
        chassisGroup.add(brace);
      }

      // Beveled rear deck aero louver slats flanking engine glass
      for (let i = 0; i < 4; i++) {
        const louver = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.018, 0.068), carbonMat);
        louver.position.set(0, dims.deckY + 0.055 - i * 0.026, -1.16 - i * 0.14);
        louver.rotation.x = -0.22;
        chassisGroup.add(louver);
      }
    }

    // 11. Rear Bumper Honeycomb Fascia, Sculpted OLED Taillight Blades, Venturi Diffuser & Hollow Quad Titanium Exhausts
    const rearFascia = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.86, 0.36, 0.12), matteVoidMat);
    rearFascia.position.set(0, 0.44, -dims.halfLen + 0.06);
    const rearMesh = new THREE.Mesh(new THREE.PlaneGeometry(spec.width * 0.80, 0.24), grilleMat);
    rearMesh.position.set(0, 0.44, -dims.halfLen - 0.002);
    rearMesh.rotation.y = Math.PI;
    chassisGroup.add(rearFascia, rearMesh);

    // Sculpted multi-strake venturi diffuser
    const diffBase = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.84, 0.16, 0.36), carbonMat);
    diffBase.position.set(0, 0.21, -dims.halfLen + 0.16);
    diffBase.rotation.x = -0.14;
    chassisGroup.add(diffBase);
    for (const dx of [-0.62, -0.40, -0.20, 0.20, 0.40, 0.62]) {
      const strake = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.19, 0.36), carbonMat);
      strake.position.set(dx, 0.21, -dims.halfLen + 0.08);
      strake.rotation.x = -0.10;
      const edgeTip = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.16, 0.08), titaniumMat);
      edgeTip.position.set(dx, 0.20, -dims.halfLen - 0.09);
      chassisGroup.add(strake, edgeTip);
    }

    // Full-width recessed OLED signature tailbar + segmented chevron optics + reverse LEDs + quarter vents
    const tailHousing = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.88, 0.098, 0.06), matteVoidMat);
    tailHousing.position.set(0, 0.60, -dims.halfLen + 0.025);
    const tailBladeMain = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.80, 0.02, 0.038), brakeLightsMat);
    tailBladeMain.position.set(0, 0.618, -dims.halfLen - 0.005);
    const tailBladeLower = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.70, 0.013, 0.034), brakeLightsMat);
    tailBladeLower.position.set(0, 0.576, -dims.halfLen - 0.005);
    // Segmented OLED taillight fin bars for crisp hypercar rear signature
    for (const side of [-1, 1]) {
      const cornerHook = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.115, 0.042), brakeLightsMat);
      cornerHook.position.set(side * (spec.width * 0.41), 0.585, -dims.halfLen - 0.003);
      chassisGroup.add(cornerHook);

      for (let seg = 0; seg < 4; seg++) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.028, 0.042), brakeLightsMat);
        fin.position.set(side * (0.28 + seg * 0.12), 0.597, -dims.halfLen - 0.006);
        fin.rotation.z = side * 0.16;
        chassisGroup.add(fin);
      }

      // Twin crisp white reverse LED bars flanking center emblem zone
      const revLed = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.012, 0.034), reverseLedMat);
      revLed.position.set(side * 0.16, 0.558, -dims.halfLen - 0.004);
      chassisGroup.add(revLed);

      // Aggressive sculpted rear quarter aero extractor vents with vertical carbon fins
      const qFrame = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.20, 0.06), matteVoidMat);
      qFrame.position.set(side * (spec.width * 0.36), 0.43, -dims.halfLen + 0.015);
      chassisGroup.add(qFrame);
      for (const vf of [-0.07, 0, 0.07]) {
        const qFin = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.18, 0.072), carbonMat);
        qFin.position.set(side * (spec.width * 0.36) + vf, 0.43, -dims.halfLen - 0.002);
        chassisGroup.add(qFin);
      }
    }
    const rainHousing = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.14, 0.05), matteVoidMat);
    rainHousing.position.set(0, 0.24, -dims.halfLen + 0.01);
    const rainLight = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.11, 0.035), rainLightMat);
    rainLight.position.set(0, 0.24, -dims.halfLen - 0.014);
    const towRing = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.01, 6, 14), harnessMat);
    towRing.position.set(-0.52, 0.34, -dims.halfLen - 0.03);
    towRing.rotation.x = Math.PI / 2;
    chassisGroup.add(tailHousing, tailBladeMain, tailBladeLower, rainHousing, rainLight, towRing);

    // Metallic titanium heat-shield surround plate framing quad exhausts
    const shieldPlate = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.16, 0.04), heatShieldMat);
    shieldPlate.position.set(0, 0.36, -dims.halfLen + 0.008);
    chassisGroup.add(shieldPlate);

    // Quad thin-walled hollow burnt-titanium exhaust tips (LatheGeometry) + inner bore + afterburners
    const tipGeo = buildExhaustTipGeometry(0.055, 0.22);
    for (const ox of [-0.42, -0.25, 0.25, 0.42]) {
      const tip = new THREE.Mesh(tipGeo, burntTiMat);
      tip.position.set(ox, 0.36, -dims.halfLen + 0.10);
      const bore = new THREE.Mesh(new THREE.CircleGeometry(0.043, 14), exhaustBoreMat);
      bore.position.set(ox, 0.36, -dims.halfLen - 0.08);
      bore.rotation.y = Math.PI;
      chassisGroup.add(tip, bore);

      const flameGeo = new THREE.ConeGeometry(0.058, 0.56, 8);
      flameGeo.rotateX(-Math.PI / 2);
      const flame = new THREE.Mesh(flameGeo, exhaustGlowMat);
      flame.position.set(ox, 0.36, -dims.halfLen - 0.19);
      chassisGroup.add(flame);
    }

    // 12. Swept Cambered Airfoil Rear Wing, Dual-Element DRS Flap, Titanium Actuator Pod & Louvered Endplates
    if (custom.wingStyle === 'street') {
      const lip = new THREE.Mesh(buildAirfoilWingGeometry(spec.width * 0.86, 0.24, 0.042), carbonMat);
      lip.position.set(0, dims.tailY + 0.09, -dims.halfLen + 0.16);
      activeWingFlapBaseRotX = 0.20;
      activeWingFlapCurrentRotX = 0.20;
      lip.rotation.x = 0.20;
      chassisGroup.add(lip);
      activeWingFlap = lip;
    } else {
      const wingH = custom.wingStyle === 'endurance' ? 1.13 : 1.03;
      const wingW = custom.wingStyle === 'endurance' ? spec.width * 1.05 : spec.width * 0.96;
      const wingChord = custom.wingStyle === 'endurance' ? 0.36 : 0.29;
      const wingZ = -dims.halfLen + 0.14;

      // Primary sculpted cambered racing airfoil
      const mainBlade = new THREE.Mesh(buildAirfoilWingGeometry(wingW, wingChord, 0.058), carbonMat);
      mainBlade.position.set(0, wingH, wingZ);
      mainBlade.rotation.x = 0.14;
      mainBlade.castShadow = true;
      chassisGroup.add(mainBlade);

      // Upper DRS flap hinged dynamically for active aero (flattens in DRS high speed, flares steep on Airbrake!)
      activeWingFlapBaseRotX = custom.wingStyle === 'endurance' ? 0.26 : 0.22;
      activeWingFlapCurrentRotX = activeWingFlapBaseRotX;
      const upperFlap = new THREE.Mesh(
        buildAirfoilWingGeometry(wingW * 0.985, wingChord * (custom.wingStyle === 'endurance' ? 0.58 : 0.42), 0.032),
        carbonMat
      );
      upperFlap.position.set(0, wingH + (custom.wingStyle === 'endurance' ? 0.105 : 0.072), wingZ - 0.09);
      upperFlap.rotation.x = activeWingFlapBaseRotX;
      chassisGroup.add(upperFlap);
      activeWingFlap = upperFlap;

      const drsPod = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.11, 0.075), titaniumMat);
      drsPod.position.set(0, wingH + 0.048, wingZ - 0.045);
      chassisGroup.add(drsPod);

      // Curved top-mounted swan-neck pylons + titanium wing-mount clevis brackets
      const pylonH = wingH - dims.tailY;
      const pylonGeo = buildSwanNeckPylonGeometry(pylonH);
      for (const side of [-1, 1]) {
        const pylon = new THREE.Mesh(pylonGeo, carbonMat);
        pylon.position.set(side * 0.34, dims.tailY - 0.02, -dims.halfLen + 0.24);
        pylon.castShadow = true;
        chassisGroup.add(pylon);

        const clevis = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.048, 0.12), titaniumMat);
        clevis.position.set(side * 0.34, wingH + 0.04, wingZ + 0.03);
        chassisGroup.add(clevis);

        // Swept sculpted beveled winglet endplate
        const epGeo = buildWingEndplateGeometry(custom.wingStyle === 'endurance' ? 0.34 : 0.26, wingChord + 0.22);
        const endplate = new THREE.Mesh(epGeo, paintMaterial);
        endplate.position.set(side * (wingW * 0.5 + 0.01), wingH + 0.01, wingZ);
        endplate.castShadow = true;
        chassisGroup.add(endplate);

        // Crisp white accent stripe + 3 louvered shark-gill endplate slots
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.018, wingChord * 0.92), accentStripeMat);
        stripe.position.set(side * (wingW * 0.5 + 0.01), wingH + 0.05, wingZ - 0.02);
        stripe.rotation.x = 0.14;
        chassisGroup.add(stripe);

        for (let g = 0; g < 3; g++) {
          const gill = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.014, 0.06), matteVoidMat);
          gill.position.set(side * (wingW * 0.5 + 0.01), wingH - 0.02 - g * 0.034, wingZ + 0.11 - g * 0.02);
          gill.rotation.x = 0.38;
          chassisGroup.add(gill);
        }
      }
    }

    // Position wheels flush inside sculpted arch cutouts
    fl.pivot.position.set(frontTrack, dims.wheelR, dims.frontZ);
    fr.pivot.position.set(-frontTrack, dims.wheelR, dims.frontZ);
    rl.pivot.position.set(rearTrack, dims.rearWheelR, dims.rearZ);
    rr.pivot.position.set(-rearTrack, dims.rearWheelR, dims.rearZ);
  }

  rebuildChassisParts(initialCustom);

  let currentChassis = initialCustom.chassis;
  let currentWing = initialCustom.wingStyle;
  let currentLiveryStyle = initialCustom.liveryStyle;
  let currentLiveryColor = initialCustom.liveryColor;
  let currentNumber = initialCustom.number;
  let currentPaintForNumber = initialCustom.paintColor;

  function applyCustomization(custom: CarCustomization, isFlakesOn: boolean): void {
    paintMaterial.color.set(custom.paintColor);
    flakeUniforms.uFlakeColor.value.set(custom.flakeColor);
    flakeUniforms.uPearlColor.value.set(custom.pearlColor);
    flakeUniforms.uFlakeIntensity.value = custom.flakeIntensity;
    flakeUniforms.uPearlStrength.value = custom.pearlStrength;
    flakeUniforms.uFlakeEnabled.value = isFlakesOn ? 1.0 : 0.0;
    (streakMat.uniforms.uColor.value as THREE.Color).set(custom.paintColor);

    const wf = WHEEL_FINISH_PARAMS[custom.wheelFinish];
    rimMaterial.color.set(wf.color);
    rimMaterial.metalness = wf.metalness;
    rimMaterial.roughness = wf.roughness;
    caliperMaterial.color.set(custom.caliperColor);

    if (currentLiveryStyle !== custom.liveryStyle || currentLiveryColor !== custom.liveryColor) {
      currentLiveryStyle = custom.liveryStyle;
      currentLiveryColor = custom.liveryColor;
      liveryTex.dispose();
      liveryTex = buildLiveryTexture(custom);
      liveryMat.map = liveryTex;
      liveryMat.needsUpdate = true;
    }

    if (currentNumber !== custom.number || currentPaintForNumber !== custom.paintColor) {
      currentNumber = custom.number;
      currentPaintForNumber = custom.paintColor;
      numberTex.dispose();
      numberTex = buildNumberRoundelTexture(custom.number, custom.paintColor);
      numberDecalMat.map = numberTex;
      numberDecalMat.needsUpdate = true;
    }

    if (currentChassis !== custom.chassis || currentWing !== custom.wingStyle) {
      currentChassis = custom.chassis;
      currentWing = custom.wingStyle;
      rebuildChassisParts(custom);
      if (ghostModeEnabled) {
        setGhostMode(true);
      }
    }
  }

  function setActiveAero(mode: 'NORMAL' | 'DRS' | 'AIRBRAKE', dt: number): void {
    if (!activeWingFlap) return;
    const targetRot =
      mode === 'DRS'
        ? Math.max(-0.04, activeWingFlapBaseRotX - 0.24)
        : mode === 'AIRBRAKE'
          ? activeWingFlapBaseRotX + 0.34
          : activeWingFlapBaseRotX;
    const k = Math.min(1, dt * 14);
    activeWingFlapCurrentRotX += (targetRot - activeWingFlapCurrentRotX) * k;
    activeWingFlap.rotation.x = activeWingFlapCurrentRotX;
  }

  function setGhostMode(enabled: boolean): void {
    ghostModeEnabled = enabled;
    shadowDisc.visible = !enabled;
    speedStreakMesh.visible = false;
    underglowMat.uniforms.uIntensity.value = enabled ? 0.55 : 0.28;
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      if (enabled && mesh !== shadowDisc && mesh !== speedStreakMesh && mesh.material !== underglowMat) {
        mesh.material = ghostHoloMat;
      }
    });
  }

  function setEnvMap(envMap: THREE.Texture | null): void {
    paintMaterial.envMap = envMap;
    glassMaterial.envMap = envMap;
    rimMaterial.envMap = envMap;
    carbonMat.envMap = envMap;
    paintMaterial.needsUpdate = true;
    glassMaterial.needsUpdate = true;
    carbonMat.needsUpdate = true;
  }

  function dispose(): void {
    paintMaterial.dispose();
    carbonMat.dispose();
    grilleMat.dispose();
    radiatorMat.dispose();
    matteVoidMat.dispose();
    innerBarrelMat.dispose();
    trimBlackMat.dispose();
    glassMaterial.dispose();
    mirrorLensMat.dispose();
    rimMaterial.dispose();
    caliperMaterial.dispose();
    centerNutMat.dispose();
    tireMat.dispose();
    tireSidewallMat.dispose();
    rotorFaceMat.dispose();
    headlightGlowMat.dispose();
    lensGlassMat.dispose();
    brakeLightsMat.dispose();
    rainLightMat.dispose();
    exhaustGlowMat.dispose();
    harnessMat.dispose();
    burntTiMat.dispose();
    exhaustBoreMat.dispose();
    engineGlowMat.dispose();
    machinedAlloyMat.dispose();
    dashScreenMat.dispose();
    liveryTex.dispose();
    liveryMat.dispose();
    interiorMat.dispose();
    titaniumMat.dispose();
    accentStripeMat.dispose();
    amberMarkerMat.dispose();
    reverseLedMat.dispose();
    heatShieldMat.dispose();
    ghostHoloMat.dispose();
    numberTex.dispose();
    numberDecalMat.dispose();
    shadowGeo.dispose();
    shadowMat.dispose();
    underglowGeo.dispose();
    underglowMat.dispose();
    streakGeo.dispose();
    streakMat.dispose();
    root.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) {
        (obj as THREE.Mesh).geometry.dispose();
      }
    });
  }

  return {
    root,
    bodyPivot,
    wheelPivots: { fl: fl.pivot, fr: fr.pivot, rl: rl.pivot, rr: rr.pivot },
    wheelSpinners: [fl.spinner, fr.spinner, rl.spinner, rr.spinner],
    brakeLightsMat,
    exhaustGlowMat,
    headlightGlowMat,
    paintMaterial,
    flakeUniforms,
    glassMaterial,
    rimMaterial,
    caliperMaterial,
    headlightBeamMeshes,
    rainLightMat,
    underglowMat,
    speedStreakMesh,
    setActiveAero,
    setGhostMode,
    applyCustomization,
    setEnvMap,
    dispose,
  };
}
