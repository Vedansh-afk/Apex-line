import { Aperture, Camera, Compass, Pause, RotateCcw, Settings, Volume2, VolumeX } from 'lucide-react';
import type { CarHudSnapshot, GameMode, HudState, InputState, TrackId } from '../game/types';
import type { TrackSpline } from '../game/trackMath';
import type { ControlSettings } from '../game/settings';
import { MobileControls } from './MobileControls';
import { TrackMinimap3D } from './TrackMinimap3D';

interface RaceHudProps {
  hud: HudState;
  mode: GameMode;
  trackId: TrackId;
  spline: TrackSpline | null;
  muted: boolean;
  showMobileControls: boolean;
  controlSettings: ControlSettings;
  gyroActive: boolean;
  onToggleMute: () => void;
  onCycleCamera: () => void;
  onOpenPhotoMode: () => void;
  onOpenSettings: () => void;
  onResetCar: () => void;
  onTouchInput: (partial: Partial<InputState>) => void;
  onCameraDragState: (active: boolean) => void;
  onCameraLook: (deltaYaw: number, deltaPitch: number) => void;
  onCalibrateGyro: () => void;
  onPause: () => void;
  onRestart: () => void;
}

function formatMs(ms: number): string {
  const safe = Math.max(0, Math.floor(ms));
  const mins = Math.floor(safe / 60000);
  const secs = Math.floor((safe % 60000) / 1000);
  const tenths = Math.floor((safe % 1000) / 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

function formatSectorDelta(deltaMs: number): string {
  const sign = deltaMs <= 0 ? '-' : '+';
  const absSec = Math.abs(deltaMs) / 1000;
  return `${sign}${absSec.toFixed(2)}s`;
}

function SpeedCluster({ car, compact = false, accentColor = '#f59e0b' }: { car: CarHudSnapshot; compact?: boolean; accentColor?: string }) {
  const rpmSegments = 12;
  const filledSegs = Math.round(car.rpmNorm * rpmSegments);
  const driftMult = car.driftCombo >= 450 ? 4 : car.driftCombo >= 220 ? 3 : car.driftCombo >= 80 ? 2 : 1;
  const hasActiveTag =
    car.boosting ||
    car.drifting ||
    car.drafting ||
    car.handbraking ||
    car.aeroMode === 'DRS' ||
    car.aeroMode === 'AIRBRAKE';

  const tireColor =
    car.tireTempC > 95
      ? 'text-amber-300'
      : car.tireTempC >= 65
        ? 'text-emerald-300'
        : 'text-sky-300';
  const surfaceLabel =
    car.surface === 'wet'
      ? 'WET'
      : car.surface === 'curb'
        ? 'CURB'
        : car.surface === 'offroad'
          ? 'OFFROAD'
          : 'ASPHALT';

  return (
    <div className="flex max-w-[148px] flex-col items-end gap-1 border border-white/18 bg-[#090b0f]/86 px-2.5 py-1.5 shadow-[0_8px_22px_rgba(0,0,0,0.72),inset_0_1px_0_rgba(255,255,255,0.16),inset_0_-2px_0_rgba(0,0,0,0.65)] sm:max-w-none sm:gap-1.5 sm:px-4 sm:py-2.5">
      {/* Live Action Status Strip */}
      {hasActiveTag && (
        <div className="flex max-w-full flex-wrap items-center justify-end gap-1 text-[9px] font-bold tracking-widest sm:flex-nowrap sm:gap-1.5 sm:text-[10px]">
          {car.aeroMode === 'DRS' && (
            <span className="border border-sky-400/70 bg-sky-400/20 px-1.5 py-0.5 text-sky-300">
              DRS
            </span>
          )}
          {car.aeroMode === 'AIRBRAKE' && (
            <span className="border border-rose-400/70 bg-rose-400/20 px-1.5 py-0.5 text-rose-300">
              AIRBRAKE
            </span>
          )}
          {car.boosting && (
            <span className="border border-cyan-400/70 bg-cyan-400/20 px-1.5 py-0.5 text-cyan-300">
              TURBO
            </span>
          )}
          {car.drafting && (
            <span className="border border-emerald-400/70 bg-emerald-400/20 px-1.5 py-0.5 text-emerald-300">
              DRAFT
            </span>
          )}
          {car.drifting && (
            <span className="border border-amber-400/70 bg-amber-400/20 px-1.5 py-0.5 text-amber-300">
              DRIFT {car.driftCombo > 0 ? `+${car.driftCombo}` : ''}
              {driftMult > 1 ? ` x${driftMult}` : ''}
            </span>
          )}
          {car.handbraking && !car.drifting && (
            <span className="border border-rose-400/70 bg-rose-400/20 px-1.5 py-0.5 text-rose-300">
              HANDBRAKE
            </span>
          )}
        </div>
      )}

      <div className="flex items-baseline gap-2 sm:gap-3">
        <div className="flex flex-col items-center">
          <span className="text-[9px] font-semibold tracking-widest text-slate-400 sm:text-[10px]">GEAR</span>
          <span
            className="font-mono text-xl font-bold leading-none tabular-nums sm:text-2xl"
            style={{ color: car.boosting ? '#22d3ee' : accentColor }}
          >
            {car.gear < 0 ? 'R' : car.gear}
          </span>
        </div>
        <div className="flex items-baseline gap-1 sm:gap-1.5">
          <span className={`font-display font-bold leading-none text-white tabular-nums hud-stroke ${compact ? 'text-3xl sm:text-4xl' : 'text-3xl sm:text-5xl'}`}>
            {car.speedKmh}
          </span>
          <span className="text-[9px] font-semibold tracking-wider text-slate-400 sm:text-[11px]">KM/H</span>
        </div>
      </div>

      {/* RPM Shift Bar (3D beveled LED segments) */}
      <div className="flex w-full gap-0.5">
        {Array.from({ length: rpmSegments }).map((_, i) => {
          const lit = i < filledSegs;
          const color = car.boosting ? '#22d3ee' : i >= 10 ? '#ef4444' : i >= 7 ? '#f59e0b' : '#f8fafc';
          return (
            <div
              key={i}
              className="h-2 flex-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.35),inset_0_-1px_0_rgba(0,0,0,0.45)]"
              style={{
                backgroundColor: lit ? color : 'rgba(255,255,255,0.12)',
                boxShadow: lit
                  ? `0 0 6px ${color}66, inset 0 1px 0 rgba(255,255,255,0.45), inset 0 -1px 0 rgba(0,0,0,0.4)`
                  : 'inset 0 1px 0 rgba(255,255,255,0.08)',
              }}
            />
          );
        })}
      </div>

      {/* Turbo / Nitro Boost Bar */}
      <div className="flex w-full items-center gap-2">
        <span className="text-[10px] font-semibold tracking-wider text-cyan-300">TRB</span>
        <div className="h-2 flex-1 bg-white/12 shadow-[inset_0_1px_2px_rgba(0,0,0,0.75)]">
          <div
            className="h-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.55),inset_0_1px_0_rgba(255,255,255,0.5)] transition-[width] duration-75"
            style={{ width: `${car.nitro}%` }}
          />
        </div>
        <span className="w-7 text-right font-mono text-[10px] text-slate-300 tabular-nums">
          {car.nitro}
        </span>
      </div>

      {/* Compact Surface Grip & Tire Temperature Telemetry */}
      <div className="flex w-full items-center justify-between border-t border-white/10 pt-0.5 font-mono text-[9px] tracking-wider tabular-nums sm:text-[10px]">
        <span className={car.surface === 'wet' ? 'text-cyan-300' : car.surface === 'offroad' ? 'text-amber-400' : 'text-slate-400'}>
          {surfaceLabel}
        </span>
        <span className={tireColor}>TIRE {car.tireTempC}°C</span>
      </div>
    </div>
  );
}

export function RaceHud({
  hud,
  mode,
  trackId,
  spline,
  muted,
  showMobileControls,
  controlSettings,
  gyroActive,
  onToggleMute,
  onCycleCamera,
  onOpenPhotoMode,
  onOpenSettings,
  onResetCar,
  onTouchInput,
  onCameraDragState,
  onCameraLook,
  onCalibrateGyro,
  onPause,
  onRestart,
}: RaceHudProps) {
  const isSplit = mode === 'split2p';

  return (
    <div className="pointer-events-none fixed inset-0 z-20">
      {/* Split-screen vertical hairline divider */}
      {isSplit && (
        <div
          aria-hidden="true"
          className="fixed inset-y-0 left-1/2 w-[2px] -translate-x-1/2 bg-white/40"
        />
      )}

      {/* Top utility icon buttons (right corner, uniform mobile & desktop sizing) */}
      <div className="pointer-events-auto fixed top-[max(0.75rem,env(safe-area-inset-top))] right-[max(0.75rem,env(safe-area-inset-right))] z-30 flex items-center gap-1 sm:top-4 sm:right-4 sm:gap-1.5">
        <button
          type="button"
          tabIndex={-1}
          title="Settings"
          aria-label="Open settings"
          onClick={(e) => {
            e.currentTarget.blur();
            onOpenSettings();
          }}
          className="flex h-8 w-8 items-center justify-center border border-white/18 bg-[#090b0f]/75 text-cyan-300 hover:border-cyan-400 hover:text-white sm:h-9 sm:w-9"
        >
          <Settings className="h-4 w-4" />
        </button>
        <button
          type="button"
          tabIndex={-1}
          title="Photo Mode [P]"
          aria-label="Open photo mode"
          onClick={(e) => {
            e.currentTarget.blur();
            onOpenPhotoMode();
          }}
          className="flex h-8 w-8 items-center justify-center border border-white/18 bg-[#090b0f]/75 text-amber-400 hover:border-amber-500 hover:text-amber-300 sm:h-9 sm:w-9"
        >
          <Aperture className="h-4 w-4" />
        </button>
        <button
          type="button"
          tabIndex={-1}
          title="Reset to Track [T]"
          aria-label="Reset car to track"
          onClick={(e) => {
            e.currentTarget.blur();
            onResetCar();
          }}
          className="flex h-8 w-8 items-center justify-center border border-white/18 bg-[#090b0f]/75 text-slate-200 hover:border-amber-500 hover:text-white sm:h-9 sm:w-9"
        >
          <Compass className="h-4 w-4" />
        </button>
        <button
          type="button"
          tabIndex={-1}
          title="Camera [C]"
          aria-label="Cycle camera angle"
          onClick={(e) => {
            e.currentTarget.blur();
            onCycleCamera();
          }}
          className="flex h-8 w-8 items-center justify-center border border-white/18 bg-[#090b0f]/75 text-slate-200 hover:border-amber-500 hover:text-white sm:h-9 sm:w-9"
        >
          <Camera className="h-4 w-4" />
        </button>
        <button
          type="button"
          tabIndex={-1}
          title="Mute [M]"
          aria-label={muted ? 'Unmute audio' : 'Mute audio'}
          onClick={(e) => {
            e.currentTarget.blur();
            onToggleMute();
          }}
          className="flex h-8 w-8 items-center justify-center border border-white/18 bg-[#090b0f]/75 text-slate-200 hover:border-amber-500 hover:text-white sm:h-9 sm:w-9"
        >
          {muted ? <VolumeX className="h-4 w-4 text-red-400" /> : <Volume2 className="h-4 w-4" />}
        </button>
        <button
          type="button"
          tabIndex={-1}
          title="Restart [R]"
          aria-label="Restart race"
          onClick={(e) => {
            e.currentTarget.blur();
            onRestart();
          }}
          className="flex h-8 w-8 items-center justify-center border border-white/18 bg-[#090b0f]/75 text-slate-200 hover:border-amber-500 hover:text-white sm:h-9 sm:w-9"
        >
          <RotateCcw className="h-4 w-4" />
        </button>
        <button
          type="button"
          tabIndex={-1}
          title="Pause [Esc]"
          aria-label="Pause race"
          onClick={(e) => {
            e.currentTarget.blur();
            onPause();
          }}
          className="flex h-8 w-8 items-center justify-center border border-white/18 bg-[#090b0f]/75 text-slate-200 hover:border-amber-500 hover:text-white sm:h-9 sm:w-9"
        >
          <Pause className="h-4 w-4" />
        </button>
      </div>

      {/* Countdown / GO Center Flash */}
      {(hud.countdown > 0 || hud.goFlash > 0.15) && (
        <div className="fixed inset-x-0 top-[24%] z-20 flex justify-center">
          <span
            className="font-display text-7xl font-bold italic tracking-widest hud-stroke"
            style={{ color: hud.countdown > 0 ? '#f59e0b' : '#22c55e' }}
          >
            {hud.countdown > 0 ? hud.countdown : 'GO!'}
          </span>
        </div>
      )}

      {!isSplit && hud.p1 && (
        <>
          {/* Top-Left Position, Lap, Time & 3D Track Radar */}
          <div className="fixed top-[max(0.75rem,env(safe-area-inset-top))] left-[max(0.75rem,env(safe-area-inset-left))] z-10 flex items-start gap-2 sm:top-4 sm:left-4 sm:gap-3">
            <div className="flex flex-col gap-0.5 border border-white/18 bg-[#090b0f]/84 px-2.5 py-1.5 shadow-[0_8px_22px_rgba(0,0,0,0.68),inset_0_1px_0_rgba(255,255,255,0.15),inset_0_-2px_0_rgba(0,0,0,0.6)] sm:gap-1 sm:px-4 sm:py-2.5">
              <div className="flex items-baseline gap-3 sm:gap-4">
                <div>
                  <span className="block text-[9px] font-semibold tracking-widest text-slate-400 sm:text-[10px]">POS</span>
                  <span className="font-display text-2xl font-bold leading-none text-amber-400 tabular-nums sm:text-3xl">
                    {hud.p1.position}
                    <span className="text-sm text-slate-400 sm:text-base">/{hud.p1.totalCars}</span>
                  </span>
                </div>
                <div>
                  <span className="block text-[9px] font-semibold tracking-widest text-slate-400 sm:text-[10px]">LAP</span>
                  <span className="font-display text-2xl font-bold leading-none text-white tabular-nums sm:text-3xl">
                    {hud.p1.lap}
                    <span className="text-sm text-slate-400 sm:text-base">/{hud.p1.totalLaps}</span>
                  </span>
                </div>
              </div>
              <div className="mt-0.5 flex items-center gap-2 border-t border-white/10 pt-0.5 font-mono text-[10px] text-slate-300 tabular-nums sm:mt-1 sm:gap-3 sm:pt-1 sm:text-xs">
                <span>{formatMs(hud.raceTimeMs)}</span>
                {hud.p1.bestLapMs !== null && (
                  <span className="hidden text-emerald-300 sm:inline">BEST {formatMs(hud.p1.bestLapMs)}</span>
                )}
                {hud.p1.driftScore > 0 && (
                  <span className="text-amber-300">DRIFT {hud.p1.driftScore}</span>
                )}
              </div>

              {/* 3-Sector Splits + Live Delta + Ghost Indicator */}
              <div className="mt-0.5 flex items-center gap-1 border-t border-white/10 pt-0.5 font-mono text-[9px] tabular-nums sm:gap-1.5 sm:pt-1 sm:text-[10px]">
                {([0, 1, 2] as const).map((idx) => {
                  const status = hud.p1!.sectorStatuses[idx];
                  const isActive = hud.p1!.activeSector === idx;
                  const sectorTime = hud.p1!.sectorTimesMs[idx];
                  const pillColor =
                    status === 'purple'
                      ? 'border-purple-400/80 bg-purple-500/25 text-purple-200'
                      : status === 'green'
                        ? 'border-emerald-400/80 bg-emerald-500/25 text-emerald-200'
                        : status === 'amber'
                          ? 'border-amber-400/80 bg-amber-500/20 text-amber-200'
                          : isActive
                            ? 'border-white/50 bg-white/12 text-white'
                            : 'border-white/15 bg-white/5 text-slate-500';
                  return (
                    <span
                      key={idx}
                      className={`border px-1 py-0.5 leading-none font-bold tracking-wider ${pillColor}`}
                      title={sectorTime !== null ? `Sector ${idx + 1}: ${(sectorTime / 1000).toFixed(2)}s` : `Sector ${idx + 1}`}
                    >
                      S{idx + 1}
                    </span>
                  );
                })}
                {hud.p1.lastSectorDeltaMs !== null && (
                  <span
                    className={`ml-0.5 font-bold ${hud.p1.lastSectorDeltaMs <= 0 ? 'text-emerald-300' : 'text-amber-300'}`}
                  >
                    {formatSectorDelta(hud.p1.lastSectorDeltaMs)}
                  </span>
                )}
                {hud.p1.ghostActive && (
                  <span className="ml-auto border border-cyan-400/60 bg-cyan-400/15 px-1 py-0.5 text-[8px] font-bold tracking-widest text-cyan-300 sm:text-[9px]">
                    GHOST
                  </span>
                )}
              </div>
            </div>
            {spline && <TrackMinimap3D spline={spline} dots={hud.minimapDots} trackId={trackId} />}
          </div>

          {/* Alerts */}
          {(hud.wrongWayP1 || hud.speedAlert) && (
            <div className="fixed inset-x-0 top-14 flex justify-center sm:top-16">
              <span
                className={`font-display text-base font-bold tracking-widest hud-stroke sm:text-lg ${
                  hud.wrongWayP1
                    ? 'text-red-400'
                    : hud.speedAlert === 'NEW BEST LAP!'
                      ? 'text-emerald-300'
                      : 'text-cyan-300'
                }`}
              >
                {hud.wrongWayP1 ? 'WRONG WAY' : hud.speedAlert}
              </span>
            </div>
          )}

          {/* Full Multi-Touch Mobile Controls (Left Virtual Joystick + Right Camera Pad + Ergonomic Pedals) */}
          {showMobileControls && (
            <MobileControls
              settings={controlSettings}
              gyroActive={gyroActive}
              onTouchInput={onTouchInput}
              onCameraDragState={onCameraDragState}
              onCameraLook={onCameraLook}
              onCycleCamera={onCycleCamera}
              onResetCar={onResetCar}
              onCalibrateGyro={onCalibrateGyro}
            />
          )}

          {/* Bottom-Right Speedometer Cluster */}
          <div className="fixed right-[max(0.75rem,env(safe-area-inset-right))] bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-10 sm:right-4 sm:bottom-4">
            <SpeedCluster car={hud.p1} />
          </div>
        </>
      )}

      {/* Split-Screen 2P Dual HUD */}
      {isSplit && (
        <>
          {hud.p1 && (
            <>
              <div className="fixed top-4 left-4 border border-white/12 bg-[#090b0f]/75 px-3 py-1.5 text-xs">
                <span className="font-bold text-amber-400">P1</span>
                <span className="mx-2 text-slate-500">·</span>
                <span className="font-mono font-bold text-white tabular-nums">
                  {hud.p1.position}/{hud.p1.totalCars}
                </span>
                <span className="mx-2 text-slate-500">·</span>
                <span className="font-mono text-slate-300 tabular-nums">
                  L{hud.p1.lap}/{hud.p1.totalLaps}
                </span>
              </div>
              <div className="fixed bottom-4 left-4">
                <SpeedCluster car={hud.p1} compact accentColor="#f59e0b" />
              </div>
            </>
          )}
          {hud.p2 && (
            <>
              <div className="fixed top-4 left-[calc(50%+16px)] border border-white/12 bg-[#090b0f]/75 px-3 py-1.5 text-xs">
                <span className="font-bold text-cyan-400">P2</span>
                <span className="mx-2 text-slate-500">·</span>
                <span className="font-mono font-bold text-white tabular-nums">
                  {hud.p2.position}/{hud.p2.totalCars}
                </span>
                <span className="mx-2 text-slate-500">·</span>
                <span className="font-mono text-slate-300 tabular-nums">
                  L{hud.p2.lap}/{hud.p2.totalLaps}
                </span>
              </div>
              <div className="fixed right-4 bottom-4">
                <SpeedCluster car={hud.p2} compact accentColor="#06b6d4" />
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
