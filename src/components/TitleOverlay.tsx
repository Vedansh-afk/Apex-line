import { TRACK_LIST } from '../game/tracks';
import type { TrackSpline } from '../game/trackMath';
import {
  GRAPHICS_PRESET_META,
  GRAPHICS_PRESETS,
  type GameMode,
  type GraphicsSettings,
  type TrackId,
} from '../game/types';
import { TrackMinimap3D } from './TrackMinimap3D';
import { PWAInstallButton } from './PWAInstallButton';

interface TitleOverlayProps {
  selectedTrack: TrackId;
  spline: TrackSpline | null;
  mode: GameMode;
  laps: number;
  botCount: number;
  graphics: GraphicsSettings;
  onSelectTrack: (id: TrackId) => void;
  onSelectMode: (mode: GameMode) => void;
  onChangeLaps: (laps: number) => void;
  onChangeBots: (count: number) => void;
  onChangeGraphics: (next: GraphicsSettings) => void;
  onStartRace: () => void;
  onOpenGarage: () => void;
  onOpenMultiplayer: () => void;
  onOpenSettings: () => void;
}

export function TitleOverlay({
  selectedTrack,
  spline,
  mode,
  laps,
  botCount,
  graphics,
  onSelectTrack,
  onSelectMode,
  onChangeLaps,
  onChangeBots,
  onChangeGraphics,
  onStartRace,
  onOpenGarage,
  onOpenMultiplayer,
  onOpenSettings,
}: TitleOverlayProps) {
  const activeTrack = TRACK_LIST.find((t) => t.id === selectedTrack) ?? TRACK_LIST[0];

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-4 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] sm:p-6 md:p-10 [@media(max-height:500px)]:py-2.5">
      {/* Left calm-negative-space scrim for crisp WCAG AA legibility over live 3D showcase */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-y-0 left-0 w-[62%] max-w-[660px] [@media(max-height:500px)]:w-[48%] [@media(max-height:500px)]:max-w-[390px]"
        style={{
          background:
            'linear-gradient(90deg, rgba(7,9,13,0.92) 0%, rgba(7,9,13,0.62) 64%, rgba(7,9,13,0) 100%)',
        }}
      />

      {/* Top row: Brand Lockup & Secondary Actions */}
      <div className="relative z-10 flex w-full max-w-[560px] flex-col gap-3 sm:gap-4 pt-1 sm:pt-3 [@media(max-height:500px)]:max-w-[345px] [@media(max-height:500px)]:gap-1.5 [@media(max-height:500px)]:pt-0">
        {/* Bespoke inline SVG title lockup */}
        <div className="[@media(max-height:500px)]:flex [@media(max-height:500px)]:items-baseline [@media(max-height:500px)]:gap-2">
          <svg
            viewBox="0 0 380 86"
            className="h-11 w-auto shrink-0 sm:h-16 md:h-20 [@media(max-height:500px)]:h-7"
            role="img"
            aria-label="Apex Line"
          >
            {/* Geometric racing apex chevron emblem */}
            <path d="M4 68 L34 14 L52 14 L22 68 Z" fill="#f59e0b" />
            <path d="M29 68 L53 24 L64 24 L40 68 Z" fill="#f3f5f8" fillOpacity="0.92" />
            <path d="M4 74 L374 74" stroke="rgba(245,158,11,0.55)" strokeWidth="1.5" />
            <text
              x="76"
              y="56"
              fill="#f8fafc"
              fontFamily="Chakra Petch, sans-serif"
              fontWeight="700"
              fontStyle="italic"
              fontSize="52"
              letterSpacing="2"
            >
              APEX LINE
            </text>
          </svg>
          <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-slate-300 [@media(max-height:500px)]:mt-0 [@media(max-height:500px)]:truncate [@media(max-height:500px)]:text-[10px]">
            {activeTrack.name} · {activeTrack.region} · {activeTrack.lengthLabel}
          </p>
        </div>

        {/* Mode segmented selector */}
        <div className="pointer-events-auto flex flex-col gap-2.5 sm:gap-3 [@media(max-height:500px)]:gap-1.5">
          <div>
            <span className="mb-1 block text-[10px] font-semibold tracking-[0.14em] text-slate-400 [@media(max-height:500px)]:hidden">
              MODE
            </span>
            <div className="inline-flex border border-white/15 bg-black/55 p-0.5 sm:p-1">
              {(
                [
                  { id: 'single', label: 'Solo vs Bots' },
                  { id: 'split2p', label: '2P Split' },
                  { id: 'online', label: 'Online Room' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onSelectMode(opt.id)}
                  className={`whitespace-nowrap px-2.5 py-1.5 text-[11px] font-semibold transition-colors sm:px-3.5 sm:py-2 sm:text-xs [@media(max-height:500px)]:px-2 [@media(max-height:500px)]:py-1 [@media(max-height:500px)]:text-[10px] ${
                    mode === opt.id
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Track quick switcher + live 3D isometric elevation preview */}
          <div>
            <span className="mb-1 block text-[10px] font-semibold tracking-[0.14em] text-slate-400 [@media(max-height:500px)]:hidden">
              CIRCUIT
            </span>
            <div className="flex items-stretch gap-2.5">
              <div className="grid max-w-md flex-1 grid-cols-2 gap-1 sm:gap-1.5 [@media(max-height:500px)]:max-w-[320px]">
                {TRACK_LIST.map((t) => {
                  const active = t.id === selectedTrack;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onSelectTrack(t.id)}
                      className={`flex flex-col items-start border px-2.5 py-1.5 text-left transition-colors sm:px-3 sm:py-2 [@media(max-height:500px)]:px-2 [@media(max-height:500px)]:py-1 ${
                        active
                          ? 'border-amber-500 bg-amber-500/20 text-white shadow-[0_4px_14px_rgba(245,158,11,0.22),inset_0_1px_0_rgba(255,255,255,0.22)]'
                          : 'border-white/14 bg-black/52 text-slate-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] hover:border-white/30 hover:text-white'
                      }`}
                    >
                      <span className="font-display text-xs font-semibold tracking-wide whitespace-nowrap sm:text-sm [@media(max-height:500px)]:text-[11px]">
                        {t.name}
                      </span>
                      <span className="text-[10px] text-slate-400 tabular-nums sm:text-[11px] [@media(max-height:500px)]:text-[9px]">
                        {t.difficulty} · {t.lengthLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
              {spline && (
                <div className="hidden shrink-0 sm:block [@media(max-height:500px)]:hidden">
                  <TrackMinimap3D spline={spline} dots={[]} trackId={selectedTrack} compactPreview />
                </div>
              )}
            </div>
          </div>

          {/* Compact Laps & Bots row */}
          {mode !== 'online' && (
            <div className="flex items-center gap-5 text-xs text-slate-300 [@media(max-height:500px)]:gap-4">
              <div className="flex items-center gap-1.5">
                <span className="text-slate-400">Laps</span>
                {[1, 2, 3, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => onChangeLaps(n)}
                    className={`h-7 w-7 border text-xs font-semibold tabular-nums transition-colors [@media(max-height:500px)]:h-6 [@media(max-height:500px)]:w-6 ${
                      laps === n
                        ? 'border-amber-500 bg-amber-500 text-slate-950'
                        : 'border-white/15 bg-black/45 text-slate-300 hover:border-white/40'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-400">Bots</span>
                {(mode === 'split2p' ? [0, 2, 4] : [0, 3, 5]).map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => onChangeBots(n)}
                    className={`h-7 w-7 border text-xs font-semibold tabular-nums transition-colors [@media(max-height:500px)]:h-6 [@media(max-height:500px)]:w-6 ${
                      botCount === n
                        ? 'border-amber-500 bg-amber-500 text-slate-950'
                        : 'border-white/15 bg-black/45 text-slate-300 hover:border-white/40'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Primary Action & Secondary Actions — kept cleanly on a single row */}
          <div className="mt-1 flex flex-nowrap items-center gap-1.5 sm:mt-1.5 sm:gap-2.5 [@media(max-height:500px)]:mt-0.5 [@media(max-height:500px)]:gap-1">
            <button
              type="button"
              data-start="true"
              onClick={mode === 'online' ? onOpenMultiplayer : onStartRace}
              className="font-display whitespace-nowrap bg-amber-500 px-4 py-2 text-xs font-bold tracking-wider text-slate-950 shadow-[0_6px_18px_rgba(245,158,11,0.34),inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-3px_0_rgba(120,53,15,0.55)] transition-transform hover:bg-amber-400 active:translate-y-0.5 active:scale-[0.98] sm:px-7 sm:py-2.5 sm:text-base [@media(max-height:500px)]:px-3 [@media(max-height:500px)]:py-1.5 [@media(max-height:500px)]:text-[11px]"
            >
              {mode === 'online' ? 'Open Lobby' : 'Race Now'}
            </button>
            <button
              type="button"
              onClick={onOpenGarage}
              className="font-display whitespace-nowrap border border-white/25 bg-black/60 px-3 py-2 text-xs font-semibold tracking-wider text-white transition-colors hover:border-white/60 hover:bg-white/10 sm:px-4 sm:py-2.5 sm:text-sm [@media(max-height:500px)]:px-2.5 [@media(max-height:500px)]:py-1.5 [@media(max-height:500px)]:text-[11px]"
            >
              Garage
            </button>
            {mode !== 'online' && (
              <button
                type="button"
                onClick={onOpenMultiplayer}
                className="font-display whitespace-nowrap border border-white/20 bg-black/45 px-2.5 py-2 text-xs font-semibold tracking-wider text-slate-200 transition-colors hover:border-white/50 hover:text-white sm:px-4 sm:py-2.5 sm:text-sm [@media(max-height:500px)]:px-2 [@media(max-height:500px)]:py-1.5 [@media(max-height:500px)]:text-[11px]"
              >
                Online
              </button>
            )}
            <button
              type="button"
              onClick={onOpenSettings}
              className="font-display whitespace-nowrap border border-cyan-400/40 bg-black/55 px-2.5 py-2 text-xs font-semibold tracking-wider text-cyan-300 transition-colors hover:border-cyan-400 hover:text-white sm:px-4 sm:py-2.5 sm:text-sm [@media(max-height:500px)]:px-2 [@media(max-height:500px)]:py-1.5 [@media(max-height:500px)]:text-[11px]"
            >
              Settings
            </button>
            <PWAInstallButton />
          </div>
        </div>
      </div>

      {/* Bottom control hint line & compact Quality switcher */}
      <div className="relative z-10 flex flex-wrap items-center justify-end lg:justify-between gap-2 text-xs text-slate-300/90">
        <span className="hidden hud-stroke lg:inline">
          {mode === 'split2p'
            ? 'P1: WASD Drive · Space Drift · N / Shift Turbo    |    P2: Arrows Drive · / Drift · T / Enter Turbo    |    Esc Pause'
            : 'WASD / Arrows Drive · Space / B Handbrake Drift · N / Shift Turbo · C Camera · M Mute · Esc Pause'}
        </span>

        <div className="pointer-events-auto flex max-w-full flex-wrap items-center justify-end gap-1 border border-white/15 bg-black/68 p-0.5 [@media(max-height:500px)]:flex-nowrap">
          <span className="hidden px-2 text-[10px] font-semibold tracking-wider text-slate-400 sm:inline">QUALITY</span>
          {GRAPHICS_PRESET_META.map((p) => {
            const active = graphics.preset === p.id;
            const isFast = p.id === 'fast';
            return (
              <button
                key={p.id}
                type="button"
                title={p.desc}
                onClick={() =>
                  onChangeGraphics(
                    isFast
                      ? { ...GRAPHICS_PRESETS.fast, sunlightStyle: graphics.sunlightStyle }
                      : {
                          ...GRAPHICS_PRESETS[p.id],
                          lightingEnabled: graphics.lightingEnabled,
                          sunlightStyle: graphics.sunlightStyle,
                        }
                  )
                }
                className={`whitespace-nowrap px-2 py-1 text-[10px] font-semibold transition-colors sm:px-2.5 sm:text-[11px] ${
                  active
                    ? isFast
                      ? 'bg-emerald-500 text-slate-950'
                      : 'bg-amber-500 text-slate-950'
                    : isFast
                    ? 'text-emerald-300 hover:bg-emerald-500/20 hover:text-emerald-200'
                    : 'text-slate-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                {p.shortLabel === 'Fast Mode' ? 'Fast' : p.shortLabel}
              </button>
            );
          })}
          <span className="mx-0.5 h-4 w-px bg-white/15" />
          <button
            type="button"
            aria-pressed={graphics.sunlightStyle === 'hard'}
            title="Switch between comfortable Soft Sunlight and dramatic high-contrast Hard Sunlight"
            onClick={() =>
              onChangeGraphics({
                ...graphics,
                sunlightStyle: graphics.sunlightStyle === 'hard' ? 'soft' : 'hard',
              })
            }
            className={`whitespace-nowrap px-2 py-1 text-[10px] font-semibold transition-colors sm:px-2.5 sm:text-[11px] ${
              graphics.sunlightStyle === 'hard'
                ? 'bg-amber-500/25 text-amber-300 hover:bg-amber-500/35'
                : 'bg-white/[0.06] text-slate-200 hover:bg-white/15'
            }`}
          >
            Sun: {graphics.sunlightStyle === 'hard' ? 'Hard' : 'Soft'}
          </button>
          <button
            type="button"
            aria-pressed={graphics.lightingEnabled}
            onClick={() =>
              onChangeGraphics({
                ...graphics,
                lightingEnabled: !graphics.lightingEnabled,
              })
            }
            className={`whitespace-nowrap px-2 py-1 text-[10px] font-semibold transition-colors sm:px-2.5 sm:text-[11px] ${
              graphics.lightingEnabled
                ? 'bg-cyan-500/20 text-cyan-300 hover:bg-cyan-500/30'
                : 'bg-slate-700/70 text-slate-300 hover:bg-slate-600/80'
            }`}
          >
            Lights: {graphics.lightingEnabled ? 'ON' : 'OFF'}
          </button>
        </div>
      </div>
    </div>
  );
}
