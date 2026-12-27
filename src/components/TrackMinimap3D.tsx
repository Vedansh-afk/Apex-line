import { useMemo, useState } from 'react';
import { buildMinimap3DFrame } from '../game/minimap3d';
import type { TrackSpline } from '../game/trackMath';
import { TRACKS } from '../game/tracks';
import type { HudState, TrackId } from '../game/types';

interface TrackMinimap3DProps {
  spline: TrackSpline;
  dots: HudState['minimapDots'];
  trackId: TrackId;
  /** Compact static oblique preview for Title/Circuit selector */
  compactPreview?: boolean;
}

export function TrackMinimap3D({
  spline,
  dots,
  trackId,
  compactPreview = false,
}: TrackMinimap3DProps) {
  const [chaseMode, setChaseMode] = useState(!compactPreview);

  const puddles = TRACKS[trackId]?.puddles ?? [];
  const accentHex = TRACKS[trackId]?.accentHex ?? '#f59e0b';
  const p1 = dots.find((d) => d.isP1) ?? null;

  const viewW = compactPreview ? 176 : 220;
  const viewH = compactPreview ? 112 : 148;

  const frame = useMemo(() => {
    return buildMinimap3DFrame(spline, dots, puddles, {
      width: viewW,
      height: viewH,
      pitchDeg: compactPreview ? 44 : chaseMode ? 39 : 46,
      yawRad: compactPreview ? 0.62 : 0.54,
      followCar: !compactPreview && chaseMode && p1 ? { x: p1.x, y: p1.y, z: p1.z, heading: p1.heading } : null,
      zoom: compactPreview ? 0.94 : chaseMode ? 2.05 : 1.0,
    });
  }, [chaseMode, compactPreview, dots, p1, puddles, spline, viewH, viewW]);

  const elevDelta = p1 ? Math.round(p1.y - frame.minElev) : frame.maxElev - frame.minElev;

  if (compactPreview) {
    return (
      <div className="flex h-full flex-col justify-between overflow-hidden border border-white/16 bg-[#070a10]/90 shadow-[0_6px_18px_rgba(0,0,0,0.68),inset_0_1px_0_rgba(255,255,255,0.12)]">
        <div className="flex items-center justify-between border-b border-white/10 bg-[#05080d] px-2 py-0.5 text-[8px] font-bold tracking-widest">
          <span className="text-amber-400">3D ELEV</span>
          <span className="font-mono text-slate-200 tabular-nums">+{frame.maxElev - frame.minElev}m</span>
        </div>
        <div className="flex flex-1 items-center justify-center p-1">
          <svg viewBox={`0 0 ${viewW} ${viewH}`} className="block h-[82px] w-36 sm:h-[90px] sm:w-40" aria-label="3D circuit preview">
            {/* 3D Terrain Contour Grid */}
            {frame.gridLines.map((gl, idx) => (
              <line
                key={`g-${idx}`}
                x1={gl.x1}
                y1={gl.y1}
                x2={gl.x2}
                y2={gl.y2}
                stroke="rgba(148,163,184,0.14)"
                strokeWidth={0.75}
              />
            ))}
            {/* Elevation Support Piers */}
            {frame.pillars.map((pl, idx) => (
              <line
                key={`pl-${idx}`}
                x1={pl.x}
                y1={pl.yTop}
                x2={pl.x}
                y2={pl.yBot}
                stroke="rgba(56,189,248,0.22)"
                strokeWidth={0.9}
                strokeDasharray="2 2"
              />
            ))}
            {/* 3D Road Ribbon + Under-Road Skirts */}
            {frame.roadSegs.map((seg, idx) => (
              <g key={`seg-${idx}`}>
                <polygon points={seg.skirtPolygon} fill={seg.skirtFill} />
                <line
                  x1={seg.skirtBottomLine[0]}
                  y1={seg.skirtBottomLine[1]}
                  x2={seg.skirtBottomLine[2]}
                  y2={seg.skirtBottomLine[3]}
                  stroke="rgba(148,163,184,0.28)"
                  strokeWidth={0.75}
                />
                <polygon points={seg.roadPolygon} fill={seg.roadFill} />
                <line
                  x1={seg.edgeLeftLine[0]}
                  y1={seg.edgeLeftLine[1]}
                  x2={seg.edgeLeftLine[2]}
                  y2={seg.edgeLeftLine[3]}
                  stroke={accentHex}
                  strokeOpacity={0.72}
                  strokeWidth={1.15}
                />
                <line
                  x1={seg.edgeRightLine[0]}
                  y1={seg.edgeRightLine[1]}
                  x2={seg.edgeRightLine[2]}
                  y2={seg.edgeRightLine[3]}
                  stroke="rgba(226,232,240,0.52)"
                  strokeWidth={0.95}
                />
              </g>
            ))}
            {/* Start/Finish 3D Gantry Arch */}
            {frame.gantry && (
              <polyline
                points={`${frame.gantry.leftBase[0]},${frame.gantry.leftBase[1]} ${frame.gantry.leftTop[0]},${frame.gantry.leftTop[1]} ${frame.gantry.rightTop[0]},${frame.gantry.rightTop[1]} ${frame.gantry.rightBase[0]},${frame.gantry.rightBase[1]}`}
                fill="none"
                stroke="#f8fafc"
                strokeWidth={1.7}
              />
            )}
          </svg>
        </div>
      </div>
    );
  }

  const sectorPins = useMemo(() => {
    const sLen = spline.samples.length;
    if (sLen < 12) return [];
    return [0.33, 0.66].map((frac, idx) => {
      const sp = spline.samples[Math.floor(frac * sLen)];
      const singleSampleSpline = {
        ...spline,
        samples: [sp],
        boostPadsWorld: [],
      };
      const f = buildMinimap3DFrame(
        singleSampleSpline,
        [{ id: `sec-${idx}`, x: sp.x, y: sp.y + 4, z: sp.z, heading: 0, color: '#94a3b8', isP1: false, isP2: false }],
        [],
        {
          width: viewW,
          height: viewH,
          pitchDeg: chaseMode ? 39 : 46,
          yawRad: 0.54,
          followCar: chaseMode && p1 ? { x: p1.x, y: p1.y, z: p1.z, heading: p1.heading } : null,
          zoom: chaseMode ? 2.05 : 1.0,
        }
      );
      const c = f.cars[0];
      return c ? { label: `S${idx + 1}`, x: c.labelX, y: c.labelY } : null;
    }).filter((v): v is { label: string; x: number; y: number } => Boolean(v));
  }, [chaseMode, p1, spline, viewH, viewW]);

  return (
    <button
      type="button"
      tabIndex={-1}
      title={chaseMode ? '3D Chase Radar — Click for Full 3D Circuit View' : '3D Circuit Overview — Click for 3D Chase Radar'}
      onClick={(e) => {
        e.currentTarget.blur();
        setChaseMode((v) => !v);
      }}
      className="group pointer-events-auto relative hidden overflow-hidden border border-white/18 bg-[#070a10]/88 text-left shadow-[0_8px_22px_rgba(0,0,0,0.7),inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors hover:border-amber-400/55 min-[680px]:block"
      aria-label="3D Track radar minimap"
    >
      {/* Dedicated Top Radar Telemetry Bar outside SVG plot area */}
      <div className="flex items-center justify-between border-b border-white/10 bg-[#05080d] px-2 py-0.5 text-[8px] font-bold tracking-widest">
        <span className="text-amber-400">{chaseMode ? '3D RADAR' : '3D MAP'}</span>
        <span className="font-mono text-cyan-300 tabular-nums">ALT +{elevDelta}m</span>
      </div>

      <svg
        viewBox={`0 0 ${viewW} ${viewH}`}
        className="block h-[76px] w-32 md:h-28 md:w-44 lg:h-32 lg:w-48"
      >
        <defs>
          <radialGradient id="radar3dVignette" cx="50%" cy="55%" r="60%">
            <stop offset="0%" stopColor="rgba(14, 116, 144, 0.16)" />
            <stop offset="100%" stopColor="rgba(7, 10, 16, 0)" />
          </radialGradient>
        </defs>
        <rect x={0} y={0} width={viewW} height={viewH} fill="url(#radar3dVignette)" />

        {/* 3D Tilted Terrain Reference Grid */}
        {frame.gridLines.map((gl, idx) => (
          <line
            key={`gl-${idx}`}
            x1={gl.x1}
            y1={gl.y1}
            x2={gl.x2}
            y2={gl.y2}
            stroke="rgba(148,163,184,0.14)"
            strokeWidth={0.8}
          />
        ))}

        {/* Vertical Terrain Elevation Piers */}
        {frame.pillars.map((pl, idx) => (
          <line
            key={`pl-${idx}`}
            x1={pl.x}
            y1={pl.yTop}
            x2={pl.x}
            y2={pl.yBot}
            stroke="rgba(56,189,248,0.22)"
            strokeWidth={1.0}
            strokeDasharray="2 2"
          />
        ))}

        {/* Painter-Sorted 3D Track Road Segments + Shaded Skirt Side-Walls */}
        {frame.roadSegs.map((seg, idx) => (
          <g key={`seg-${idx}`}>
            <polygon points={seg.skirtPolygon} fill={seg.skirtFill} />
            <line
              x1={seg.skirtBottomLine[0]}
              y1={seg.skirtBottomLine[1]}
              x2={seg.skirtBottomLine[2]}
              y2={seg.skirtBottomLine[3]}
              stroke="rgba(148,163,184,0.28)"
              strokeWidth={0.8}
            />
            <polygon points={seg.roadPolygon} fill={seg.roadFill} />
            <line
              x1={seg.edgeLeftLine[0]}
              y1={seg.edgeLeftLine[1]}
              x2={seg.edgeLeftLine[2]}
              y2={seg.edgeLeftLine[3]}
              stroke={accentHex}
              strokeOpacity={0.76}
              strokeWidth={1.25}
            />
            <line
              x1={seg.edgeRightLine[0]}
              y1={seg.edgeRightLine[1]}
              x2={seg.edgeRightLine[2]}
              y2={seg.edgeRightLine[3]}
              stroke="rgba(226,232,240,0.55)"
              strokeWidth={1.05}
            />
            {seg.centerDash && (
              <line
                x1={seg.centerDash[0]}
                y1={seg.centerDash[1]}
                x2={seg.centerDash[2]}
                y2={seg.centerDash[3]}
                stroke="rgba(245,158,11,0.45)"
                strokeWidth={0.95}
              />
            )}
          </g>
        ))}

        {/* P1 Directional Radar Scan Cone */}
        {frame.visionConePoly && (
          <polygon points={frame.visionConePoly} fill="rgba(245,158,11,0.14)" stroke="rgba(245,158,11,0.24)" strokeWidth={0.6} />
        )}

        {/* Elevated Boost Pads & Wet Puddles */}
        {frame.markers.map((mk, idx) => (
          <g key={`mk-${idx}`}>
            {mk.kind === 'boost' ? (
              <>
                <line x1={mk.sx} y1={mk.baseSy} x2={mk.sx} y2={mk.sy - 2} stroke="#22d3ee" strokeWidth={1.1} />
                <ellipse
                  cx={mk.sx}
                  cy={mk.sy}
                  rx={mk.rx}
                  ry={mk.ry}
                  fill="#22d3ee"
                  stroke="#083344"
                  strokeWidth={0.8}
                />
              </>
            ) : (
              <ellipse
                cx={mk.sx}
                cy={mk.sy}
                rx={mk.rx}
                ry={mk.ry}
                fill="rgba(56,189,248,0.55)"
                stroke="rgba(186,230,253,0.45)"
                strokeWidth={0.6}
              />
            )}
          </g>
        ))}

        {/* 3D Start/Finish Gantry Arch */}
        {frame.gantry && (
          <g>
            <polyline
              points={`${frame.gantry.leftBase[0]},${frame.gantry.leftBase[1]} ${frame.gantry.leftTop[0]},${frame.gantry.leftTop[1]} ${frame.gantry.rightTop[0]},${frame.gantry.rightTop[1]} ${frame.gantry.rightBase[0]},${frame.gantry.rightBase[1]}`}
              fill="none"
              stroke="#f8fafc"
              strokeWidth={2.0}
              strokeLinejoin="round"
            />
            <line
              x1={frame.gantry.leftTop[0]}
              y1={frame.gantry.leftTop[1]}
              x2={frame.gantry.rightTop[0]}
              y2={frame.gantry.rightTop[1]}
              stroke={accentHex}
              strokeWidth={1.2}
            />
          </g>
        )}

        {/* 3D Sector Split Indicators */}
        {!chaseMode && sectorPins.map((sp) => (
          <text
            key={sp.label}
            x={sp.x}
            y={sp.y}
            fill="rgba(226,232,240,0.72)"
            fontSize="7"
            fontFamily="JetBrains Mono, monospace"
            fontWeight="700"
            textAnchor="middle"
          >
            {sp.label}
          </text>
        ))}

        {/* 3D Extruded Vehicle Wedges */}
        {frame.cars.map((c) => (
          <g key={c.id}>
            <polygon points={c.shadowPoly} fill="rgba(0,0,0,0.68)" />
            <polygon points={c.sidePoly} fill={c.sideFill} stroke="#070a10" strokeWidth={0.7} strokeLinejoin="round" />
            <polygon
              points={c.topPoly}
              fill={c.topFill}
              stroke={c.isP1 || c.isP2 ? '#f8fafc' : '#090b0f'}
              strokeWidth={c.isP1 || c.isP2 ? 1.1 : 0.7}
              strokeLinejoin="round"
            />
          </g>
        ))}

        {/* 3D Projected North Compass Marker */}
        <text
          x={frame.northLabel.x}
          y={frame.northLabel.y}
          fill="rgba(148,163,184,0.8)"
          fontSize="8.5"
          fontFamily="JetBrains Mono, monospace"
          fontWeight="700"
          textAnchor="middle"
        >
          N
        </text>
      </svg>
    </button>
  );
}
