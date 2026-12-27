import type { TrackSpline } from './trackMath';
import type { HudState } from './types';

export interface Minimap3DConfig {
  width: number;
  height: number;
  pitchDeg?: number;
  yawRad?: number;
  followCar?: {
    x: number;
    y: number;
    z: number;
    heading: number;
  } | null;
  zoom?: number;
}

export interface ProjectedPoint3D {
  sx: number;
  sy: number;
  depth: number;
  worldY: number;
}

export interface Minimap3DGridLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface Minimap3DRoadSeg {
  depth: number;
  /** Under-road 3D skirt drop quad (left/right upper & ground points) */
  skirtPolygon: string;
  /** Crisp lower edge of 3D elevation skirt */
  skirtBottomLine: [number, number, number, number];
  /** Shaded skirt fill based on sun/view angle & elevation */
  skirtFill: string;
  /** Main asphalt road polygon */
  roadPolygon: string;
  roadFill: string;
  /** Center spline highlight & curb border edge */
  edgeLeftLine: [number, number, number, number];
  edgeRightLine: [number, number, number, number];
  centerDash: [number, number, number, number] | null;
  elevNorm: number;
}

export interface Minimap3DPillar {
  depth: number;
  x: number;
  yTop: number;
  yBot: number;
}

export interface Minimap3DGantry {
  depth: number;
  leftBase: [number, number];
  leftTop: [number, number];
  rightTop: [number, number];
  rightBase: [number, number];
}

export interface Minimap3DMarker {
  depth: number;
  sx: number;
  sy: number;
  baseSy: number;
  kind: 'boost' | 'puddle';
  rx: number;
  ry: number;
}

export interface Minimap3DCarPrism {
  id: string;
  depth: number;
  isP1: boolean;
  isP2: boolean;
  color: string;
  /** Ground shadow diamond */
  shadowPoly: string;
  /** 3D extruded chassis side hull */
  sidePoly: string;
  /** Top directional nose wedge */
  topPoly: string;
  sideFill: string;
  topFill: string;
  labelX: number;
  labelY: number;
}

export interface Minimap3DFrame {
  width: number;
  height: number;
  gridLines: Minimap3DGridLine[];
  pillars: Minimap3DPillar[];
  roadSegs: Minimap3DRoadSeg[];
  markers: Minimap3DMarker[];
  gantry: Minimap3DGantry | null;
  cars: Minimap3DCarPrism[];
  visionConePoly: string | null;
  northLabel: { x: number; y: number };
  minElev: number;
  maxElev: number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function fmtPt(x: number, y: number): string {
  return `${x.toFixed(1)},${y.toFixed(1)}`;
}

function polyStr(pts: Array<[number, number]>): string {
  return pts.map(([x, y]) => fmtPt(x, y)).join(' ');
}

/**
 * Pure 3D oblique-perspective projection from world space (x, y, z) to 2D radar viewport (sx, sy, depth).
 * Higher `depth` means closer to the viewer (for Painter's back-to-front sorting).
 */
export function projectWorldPointToMinimap3D(
  wx: number,
  wy: number,
  wz: number,
  center: { x: number; y: number; z: number },
  cosYaw: number,
  sinYaw: number,
  cosPitch: number,
  sinPitch: number,
  scale: number,
  perspStrength: number,
  cx: number,
  cy: number,
  yExaggeration: number
): ProjectedPoint3D {
  const dx = wx - center.x;
  const dy = (wy - center.y) * yExaggeration;
  const dz = wz - center.z;

  // Rotate around world Y axis by yaw so camera looks forward along rotated +Z
  const rx = dx * cosYaw - dz * sinYaw;
  const rz = dx * sinYaw + dz * cosYaw;

  // Tilt around camera X axis by pitch
  const viewY = dy * cosPitch - rz * sinPitch;
  const viewZ = dy * sinPitch + rz * cosPitch;

  // Gentle perspective foreshortening so closer corners scale up cleanly in 3D without clipping
  const pFactor = 1 / Math.max(0.42, 1 - viewZ * perspStrength);

  return {
    sx: cx + rx * scale * pFactor,
    sy: cy - viewY * scale * pFactor,
    depth: viewZ,
    worldY: wy,
  };
}

/**
 * Darkens or tints a hex color string by factor (0..1.5) for crisp 3D face shading.
 */
function shadeHex(hex: string, factor: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const r = Math.min(255, Math.max(0, Math.round(parseInt(clean.slice(0, 2), 16) * factor)));
  const g = Math.min(255, Math.max(0, Math.round(parseInt(clean.slice(2, 4), 16) * factor)));
  const b = Math.min(255, Math.max(0, Math.round(parseInt(clean.slice(4, 6), 16) * factor)));
  return `rgb(${r},${g},${b})`;
}

/**
 * Builds complete depth-sorted 3D vector geometry for the circuit minimap radar.
 */
export function buildMinimap3DFrame(
  spline: TrackSpline,
  dots: HudState['minimapDots'],
  puddles: ReadonlyArray<{ t: number; lateral: number }>,
  cfg: Minimap3DConfig
): Minimap3DFrame {
  const width = cfg.width;
  const height = cfg.height;
  const pitchRad = ((cfg.pitchDeg ?? 40) * Math.PI) / 180;
  const cosPitch = Math.cos(pitchRad);
  const sinPitch = Math.sin(pitchRad);

  const samples = spline.samples;
  const totalSamples = samples.length;

  // Compute elevation range across track samples
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < totalSamples; i++) {
    const sy = samples[i].y;
    if (sy < minY) minY = sy;
    if (sy > maxY) maxY = sy;
  }
  const elevSpan = Math.max(1, maxY - minY);
  const floorY = minY - Math.max(4.5, elevSpan * 0.25);

  const b = spline.bounds;
  const spanX = Math.max(10, b.maxX - b.minX);
  const spanZ = Math.max(10, b.maxZ - b.minZ);
  const worldSpan = Math.max(spanX, spanZ);

  const follow = cfg.followCar ?? null;
  // In chase mode: rotate world so car heading points UP (+viewZ away from viewer -> cosYaw aligns forward)
  const yawRad = follow ? follow.heading + Math.PI : (cfg.yawRad ?? 0.55);
  const cosYaw = Math.cos(yawRad);
  const sinYaw = Math.sin(yawRad);

  const center = follow
    ? { x: follow.x, y: follow.y, z: follow.z }
    : { x: (b.minX + b.maxX) * 0.5, y: minY + elevSpan * 0.45, z: (b.minZ + b.maxZ) * 0.5 };

  const zoom = cfg.zoom ?? (follow ? 2.15 : 1.0);
  const baseScale = (Math.min(width, height) * 0.72 * zoom) / worldSpan;
  const perspStrength = (follow ? 0.0021 : 0.00115) * zoom;
  const yExaggeration = elevSpan < 6 ? 2.4 : 1.85;
  const cx = width * 0.5;
  const cy = height * (follow ? 0.62 : 0.54);

  const proj = (x: number, y: number, z: number) =>
    projectWorldPointToMinimap3D(
      x,
      y,
      z,
      center,
      cosYaw,
      sinYaw,
      cosPitch,
      sinPitch,
      baseScale,
      perspStrength,
      cx,
      cy,
      yExaggeration
    );

  // 1. Ground 3D Reference Contour Grid
  const gridLines: Minimap3DGridLine[] = [];
  const gridHalf = worldSpan * 0.65;
  const gridStep = gridHalf / 2.5;
  for (let gx = -gridHalf; gx <= gridHalf + 0.01; gx += gridStep) {
    const a = proj(center.x + gx, floorY, center.z - gridHalf);
    const bPt = proj(center.x + gx, floorY, center.z + gridHalf);
    gridLines.push({ x1: a.sx, y1: a.sy, x2: bPt.sx, y2: bPt.sy });
  }
  for (let gz = -gridHalf; gz <= gridHalf + 0.01; gz += gridStep) {
    const a = proj(center.x - gridHalf, floorY, center.z + gz);
    const bPt = proj(center.x + gridHalf, floorY, center.z + gz);
    gridLines.push({ x1: a.sx, y1: a.sy, x2: bPt.sx, y2: bPt.sy });
  }

  // 2. Road ribbon quads + 3D vertical under-road elevation skirts
  const step = Math.max(1, Math.floor(totalSamples / 88));
  const roadHalfW = Math.max(spline.halfWidth * (follow ? 1.15 : 1.45), worldSpan * 0.017);
  const roadThick = Math.max(1.8, elevSpan * 0.14);

  interface RingVertex {
    lTop: ProjectedPoint3D;
    rTop: ProjectedPoint3D;
    lBot: ProjectedPoint3D;
    rBot: ProjectedPoint3D;
    cTop: ProjectedPoint3D;
    cFloor: ProjectedPoint3D;
    elevNorm: number;
  }

  const ring: RingVertex[] = [];
  for (let i = 0; i < totalSamples; i += step) {
    const sp = samples[i];
    const bankSin = Math.sin(sp.bankAngle);
    const lx = sp.x - sp.nx * roadHalfW;
    const ly = sp.y - roadHalfW * bankSin * 0.6;
    const lz = sp.z - sp.nz * roadHalfW;
    const rx = sp.x + sp.nx * roadHalfW;
    const ry = sp.y + roadHalfW * bankSin * 0.6;
    const rz = sp.z + sp.nz * roadHalfW;

    ring.push({
      lTop: proj(lx, ly, lz),
      rTop: proj(rx, ry, rz),
      lBot: proj(lx, Math.max(floorY, ly - roadThick), lz),
      rBot: proj(rx, Math.max(floorY, ry - roadThick), rz),
      cTop: proj(sp.x, sp.y + 0.15, sp.z),
      cFloor: proj(sp.x, floorY, sp.z),
      elevNorm: clamp01((sp.y - minY) / elevSpan),
    });
  }

  const roadSegs: Minimap3DRoadSeg[] = [];
  const pillars: Minimap3DPillar[] = [];
  const rCount = ring.length;

  for (let i = 0; i < rCount; i++) {
    const a = ring[i];
    const bPt = ring[(i + 1) % rCount];
    const avgDepth = (a.lTop.depth + a.rTop.depth + bPt.lTop.depth + bPt.rTop.depth) * 0.25;
    const avgElev = (a.elevNorm + bPt.elevNorm) * 0.5;

    // Pick outer/front skirt wall (whichever side faces nearer camera: compare midpoints of left vs right bot edges)
    const leftSideDepth = (a.lTop.depth + bPt.lTop.depth) * 0.5;
    const rightSideDepth = (a.rTop.depth + bPt.rTop.depth) * 0.5;
    const useLeftSkirt = leftSideDepth >= rightSideDepth;

    const skirtPoly = useLeftSkirt
      ? polyStr([
          [a.lTop.sx, a.lTop.sy],
          [bPt.lTop.sx, bPt.lTop.sy],
          [bPt.lBot.sx, bPt.lBot.sy],
          [a.lBot.sx, a.lBot.sy],
        ])
      : polyStr([
          [a.rTop.sx, a.rTop.sy],
          [bPt.rTop.sx, bPt.rTop.sy],
          [bPt.rBot.sx, bPt.rBot.sy],
          [a.rBot.sx, a.rBot.sy],
        ]);

    const skirtBottomLine: [number, number, number, number] = useLeftSkirt
      ? [a.lBot.sx, a.lBot.sy, bPt.lBot.sx, bPt.lBot.sy]
      : [a.rBot.sx, a.rBot.sy, bPt.rBot.sx, bPt.rBot.sy];

    const roadPoly = polyStr([
      [a.lTop.sx, a.lTop.sy],
      [a.rTop.sx, a.rTop.sy],
      [bPt.rTop.sx, bPt.rTop.sy],
      [bPt.lTop.sx, bPt.lTop.sy],
    ]);

    // Subtle elevation-graded slate-to-amber lighting across asphalt surface + crisp visible slate skirt
    const shadeR = Math.round(30 + avgElev * 26);
    const shadeG = Math.round(36 + avgElev * 26);
    const shadeB = Math.round(48 + avgElev * 28);

    const skirtR = Math.round(24 + avgElev * 24);
    const skirtG = Math.round(34 + avgElev * 28);
    const skirtB = Math.round(52 + avgElev * 36);

    roadSegs.push({
      depth: avgDepth,
      skirtPolygon: skirtPoly,
      skirtBottomLine,
      skirtFill: `rgba(${skirtR},${skirtG},${skirtB},0.96)`,
      roadPolygon: roadPoly,
      roadFill: `rgb(${shadeR},${shadeG},${shadeB})`,
      edgeLeftLine: [a.lTop.sx, a.lTop.sy, bPt.lTop.sx, bPt.lTop.sy],
      edgeRightLine: [a.rTop.sx, a.rTop.sy, bPt.rTop.sx, bPt.rTop.sy],
      centerDash: i % 2 === 0 ? [a.cTop.sx, a.cTop.sy, bPt.cTop.sx, bPt.cTop.sy] : null,
      elevNorm: avgElev,
    });

    // Elevation support piers under raised segments every few stations so height reads clearly in 3D
    if (i % 4 === 0 && a.elevNorm > 0.14) {
      pillars.push({
        depth: a.cTop.depth - 0.5,
        x: a.cTop.sx,
        yTop: a.cTop.sy,
        yBot: a.cFloor.sy,
      });
    }
  }

  // Sort back-to-front by camera view depth
  roadSegs.sort((a, bPt) => a.depth - bPt.depth);
  pillars.sort((a, bPt) => a.depth - bPt.depth);

  // 3. 3D Start/Finish Overhead Gantry Arch
  let gantry: Minimap3DGantry | null = null;
  if (totalSamples > 0) {
    const s0 = samples[0];
    const gSpan = roadHalfW * 1.18;
    const gH = Math.max(4.5, elevSpan * 0.25);
    const lb = proj(s0.x - s0.nx * gSpan, s0.y, s0.z - s0.nz * gSpan);
    const lt = proj(s0.x - s0.nx * gSpan, s0.y + gH, s0.z - s0.nz * gSpan);
    const rt = proj(s0.x + s0.nx * gSpan, s0.y + gH, s0.z + s0.nz * gSpan);
    const rb = proj(s0.x + s0.nx * gSpan, s0.y, s0.z + s0.nz * gSpan);
    gantry = {
      depth: (lb.depth + rb.depth) * 0.5 + 1.5,
      leftBase: [lb.sx, lb.sy],
      leftTop: [lt.sx, lt.sy],
      rightTop: [rt.sx, rt.sy],
      rightBase: [rb.sx, rb.sy],
    };
  }

  // 4. Boost pads & Puddles projected onto 3D surface
  const markers: Minimap3DMarker[] = [];
  for (const pd of puddles) {
    const sp = samples[Math.floor(pd.t * totalSamples) % totalSamples];
    if (!sp) continue;
    const wx = sp.x + sp.nx * pd.lateral * spline.halfWidth;
    const wz = sp.z + sp.nz * pd.lateral * spline.halfWidth;
    const pTop = proj(wx, sp.y + 0.35, wz);
    const pBase = proj(wx, sp.y, wz);
    markers.push({
      depth: pTop.depth + 0.6,
      sx: pTop.sx,
      sy: pTop.sy,
      baseSy: pBase.sy,
      kind: 'puddle',
      rx: Math.max(2.2, baseScale * 4.4),
      ry: Math.max(1.3, baseScale * 2.5),
    });
  }
  for (const bp of spline.boostPadsWorld) {
    const pTop = proj(bp.x, bp.y + 0.45, bp.z);
    const pBase = proj(bp.x, bp.y, bp.z);
    markers.push({
      depth: pTop.depth + 0.8,
      sx: pTop.sx,
      sy: pTop.sy,
      baseSy: pBase.sy,
      kind: 'boost',
      rx: Math.max(2.4, baseScale * 4.0),
      ry: Math.max(1.4, baseScale * 2.3),
    });
  }
  markers.sort((a, bPt) => a.depth - bPt.depth);

  // 5. 3D Extruded Directional Car Wedges sorted by depth
  const cars: Minimap3DCarPrism[] = [];
  for (const d of dots) {
    const isHero = d.isP1 || d.isP2;
    const carLen = (isHero ? 1.0 : 0.72) * Math.max(8.0, worldSpan * 0.029);
    const carWid = carLen * 0.56;
    const carH = Math.max(3.2, elevSpan * 0.2);

    // Find closest sample y so car sits accurately on elevated track ribbon
    const carY = d.y ?? minY;
    const fwdX = Math.sin(d.heading);
    const fwdZ = Math.cos(d.heading);
    const rightX = Math.cos(d.heading);
    const rightZ = -Math.sin(d.heading);

    const noseW = { x: d.x + fwdX * carLen * 0.9, z: d.z + fwdZ * carLen * 0.9 };
    const tailLW = {
      x: d.x - fwdX * carLen * 0.55 - rightX * carWid,
      z: d.z - fwdZ * carLen * 0.55 - rightZ * carWid,
    };
    const tailRW = {
      x: d.x - fwdX * carLen * 0.55 + rightX * carWid,
      z: d.z - fwdZ * carLen * 0.55 + rightZ * carWid,
    };

    const sNose = proj(noseW.x, carY, noseW.z);
    const sTailL = proj(tailLW.x, carY, tailLW.z);
    const sTailR = proj(tailRW.x, carY, tailRW.z);

    const tNose = proj(noseW.x, carY + carH, noseW.z);
    const tTailL = proj(tailLW.x, carY + carH, tailLW.z);
    const tTailR = proj(tailRW.x, carY + carH, tailRW.z);

    const baseFill = d.isP1 ? '#f59e0b' : d.isP2 ? '#06b6d4' : d.color;
    const depthCenter = proj(d.x, carY + carH * 0.5, d.z).depth;

    cars.push({
      id: d.id,
      depth: depthCenter + (isHero ? 3.5 : 1.5),
      isP1: d.isP1,
      isP2: d.isP2,
      color: baseFill,
      shadowPoly: polyStr([
        [sNose.sx, sNose.sy + 1.5],
        [sTailR.sx, sTailR.sy + 1.5],
        [sTailL.sx, sTailL.sy + 1.5],
      ]),
      sidePoly: polyStr([
        [sNose.sx, sNose.sy],
        [sTailR.sx, sTailR.sy],
        [tTailR.sx, tTailR.sy],
        [tNose.sx, tNose.sy],
        [tTailL.sx, tTailL.sy],
        [sTailL.sx, sTailL.sy],
      ]),
      topPoly: polyStr([
        [tNose.sx, tNose.sy],
        [tTailR.sx, tTailR.sy],
        [tTailL.sx, tTailL.sy],
      ]),
      sideFill: shadeHex(baseFill, 0.55),
      topFill: baseFill,
      labelX: tNose.sx,
      labelY: Math.min(tNose.sy, tTailL.sy, tTailR.sy) - 3,
    });
  }
  cars.sort((a, bPt) => a.depth - bPt.depth);

  // 6. Subtle P1 forward radar scan cone in chase radar mode
  let visionConePoly: string | null = null;
  if (follow) {
    const fwdX = Math.sin(follow.heading);
    const fwdZ = Math.cos(follow.heading);
    const rightX = Math.cos(follow.heading);
    const rightZ = -Math.sin(follow.heading);
    const coneDist = worldSpan * 0.17;
    const coneHalfW = coneDist * 0.56;
    const pOrigin = proj(follow.x, follow.y + 0.5, follow.z);
    const pLeft = proj(
      follow.x + fwdX * coneDist - rightX * coneHalfW,
      follow.y + 0.5,
      follow.z + fwdZ * coneDist - rightZ * coneHalfW
    );
    const pRight = proj(
      follow.x + fwdX * coneDist + rightX * coneHalfW,
      follow.y + 0.5,
      follow.z + fwdZ * coneDist + rightZ * coneHalfW
    );
    visionConePoly = polyStr([
      [pOrigin.sx, pOrigin.sy],
      [pLeft.sx, pLeft.sy],
      [pRight.sx, pRight.sy],
    ]);
  }

  // 7. North compass pin projected in 3D ground perimeter
  const northWorld = proj(center.x, floorY, center.z - gridHalf * 0.92);

  return {
    width,
    height,
    gridLines,
    pillars,
    roadSegs,
    markers,
    gantry,
    cars,
    visionConePoly,
    northLabel: {
      x: Math.max(10, Math.min(width - 10, northWorld.sx)),
      y: Math.max(12, Math.min(height - 8, northWorld.sy)),
    },
    minElev: Math.round(minY),
    maxElev: Math.round(maxY),
  };
}
