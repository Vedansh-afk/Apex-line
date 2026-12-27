import {
  GRAPHICS_PRESET_META,
  GRAPHICS_PRESETS,
  type GraphicsSettings,
  type RaceResultEntry,
} from '../game/types';

function formatResultTime(ms: number): string {
  const safe = Math.max(0, Math.floor(ms));
  const mins = Math.floor(safe / 60000);
  const secs = Math.floor((safe % 60000) / 1000);
  const tenths = Math.floor((safe % 1000) / 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

interface PauseModalProps {
  graphics: GraphicsSettings;
  onChangeGraphics: (next: GraphicsSettings) => void;
  onResume: () => void;
  onRestart: () => void;
  onOpenSettings: () => void;
  onTitle: () => void;
}

type PauseShaderKey =
  | 'clearcoatFlakes'
  | 'dynamicReflections'
  | 'parallaxOcclusion'
  | 'leafTranslucency'
  | 'cascadedShadows'
  | 'rippleSimulation'
  | 'volumetricSmoke'
  | 'heatHaze'
  | 'godRays'
  | 'motionBlur'
  | 'ambientOcclusion'
  | 'emissiveBloom';

const FX_KEYS: Array<{ key: PauseShaderKey; label: string }> = [
  { key: 'ambientOcclusion', label: 'SSAO' },
  { key: 'emissiveBloom', label: 'Bloom' },
  { key: 'clearcoatFlakes', label: 'Flakes' },
  { key: 'dynamicReflections', label: 'Reflections' },
  { key: 'parallaxOcclusion', label: 'POM Road' },
  { key: 'leafTranslucency', label: 'SSS' },
  { key: 'cascadedShadows', label: 'CSM' },
  { key: 'rippleSimulation', label: 'Ripples' },
  { key: 'volumetricSmoke', label: 'Smoke' },
  { key: 'heatHaze', label: 'Heat Haze' },
  { key: 'godRays', label: 'Vol. Light' },
  { key: 'motionBlur', label: 'Motion Blur' },
];

export function PauseModal({
  graphics,
  onChangeGraphics,
  onResume,
  onRestart,
  onOpenSettings,
  onTitle,
}: PauseModalProps) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-3">
      <div className="apex-scroll max-h-[94dvh] w-full max-w-md overflow-y-auto border border-white/20 bg-[#0d1118] p-4 sm:p-6">
        <h2 className="font-display text-2xl font-bold tracking-wider text-white sm:text-3xl">PAUSED</h2>
        <p className="mt-1 text-xs text-slate-400">Pick a performance mode or tune shaders live.</p>

        {/* Quick Low-End PC & Fast Mode Optimization Preset Bar */}
        <div className="mt-4 grid grid-cols-4 gap-1.5">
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
                className={`border py-2 text-[11px] font-semibold transition-colors ${
                  active
                    ? isFast
                      ? 'border-emerald-400 bg-emerald-500 text-slate-950'
                      : 'border-amber-500 bg-amber-500 text-slate-950'
                    : isFast
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:border-emerald-400'
                    : 'border-white/15 bg-white/[0.03] text-slate-300 hover:border-white/40'
                }`}
              >
                {p.shortLabel}
              </button>
            );
          })}
        </div>

        <label className="mt-3 flex items-center justify-between gap-3 border border-white/10 bg-black/35 px-3 py-2 text-xs text-slate-300">
          <span>Render Scale</span>
          <input
            type="range"
            min={0.5}
            max={1}
            step={0.05}
            value={graphics.resolutionScale}
            onChange={(e) =>
              onChangeGraphics({
                ...graphics,
                preset: 'custom',
                resolutionScale: Number(e.target.value),
              })
            }
            className="apex-slider w-36"
          />
          <span className="w-9 text-right font-mono text-[11px] tabular-nums">
            {Math.round(graphics.resolutionScale * 100)}%
          </span>
        </label>

        <div className="mt-2 grid grid-cols-3 gap-1.5">
          <button
            type="button"
            aria-pressed={graphics.lightingEnabled}
            onClick={() =>
              onChangeGraphics({ ...graphics, lightingEnabled: !graphics.lightingEnabled })
            }
            className={`flex items-center justify-between border px-2.5 py-2 text-xs font-semibold transition-colors ${
              graphics.lightingEnabled
                ? 'border-cyan-500/70 bg-cyan-500/15 text-white'
                : 'border-white/15 bg-white/[0.03] text-slate-400 hover:border-white/35'
            }`}
          >
            <span>Light</span>
            <span className="font-mono text-[11px]">
              {graphics.lightingEnabled ? 'ON' : 'OFF'}
            </span>
          </button>

          <button
            type="button"
            aria-pressed={graphics.sunlightStyle === 'hard'}
            onClick={() =>
              onChangeGraphics({
                ...graphics,
                sunlightStyle: graphics.sunlightStyle === 'hard' ? 'soft' : 'hard',
              })
            }
            className={`flex items-center justify-between border px-2.5 py-2 text-xs font-semibold transition-colors ${
              graphics.sunlightStyle === 'hard'
                ? 'border-amber-400/80 bg-amber-500/20 text-amber-200'
                : 'border-white/15 bg-white/[0.03] text-slate-300 hover:border-white/35'
            }`}
          >
            <span>Sun</span>
            <span className="font-mono text-[11px]">
              {graphics.sunlightStyle === 'hard' ? 'HARD' : 'SOFT'}
            </span>
          </button>

          <button
            type="button"
            aria-pressed={graphics.atmosphericScattering}
            onClick={() =>
              onChangeGraphics({
                ...graphics,
                preset: 'custom',
                atmosphericScattering: !graphics.atmosphericScattering,
              })
            }
            className={`flex items-center justify-between border px-2.5 py-2 text-xs font-semibold transition-colors ${
              graphics.atmosphericScattering
                ? 'border-sky-400/70 bg-sky-500/15 text-sky-200'
                : 'border-white/15 bg-white/[0.03] text-slate-400 hover:border-white/35'
            }`}
          >
            <span>Atmos</span>
            <span className="font-mono text-[11px]">
              {graphics.atmosphericScattering ? 'ON' : 'OFF'}
            </span>
          </button>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-1.5">
          {FX_KEYS.map((f) => {
            const on = graphics[f.key];
            return (
              <button
                key={f.key}
                type="button"
                onClick={() =>
                  onChangeGraphics({ ...graphics, preset: 'custom', [f.key]: !on })
                }
                className={`flex items-center justify-between border px-2.5 py-1.5 text-xs ${
                  on
                    ? 'border-amber-500/70 bg-amber-500/15 text-white'
                    : 'border-white/10 text-slate-400'
                }`}
              >
                <span>{f.label}</span>
                <span className="font-mono text-[10px]">{on ? 'ON' : 'OFF'}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-6 flex flex-col gap-2">
          <button
            type="button"
            onClick={onResume}
            className="font-display w-full bg-amber-500 py-2.5 text-sm font-bold tracking-wider text-slate-950 hover:bg-amber-400"
          >
            Resume Race
          </button>
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={onOpenSettings}
              className="border border-cyan-500/50 bg-cyan-500/12 py-2 text-xs font-semibold text-cyan-300 hover:border-cyan-400 hover:text-white"
            >
              Settings
            </button>
            <button
              type="button"
              onClick={onRestart}
              className="border border-white/20 bg-white/5 py-2 text-xs font-semibold text-white hover:border-white/50"
            >
              Restart
            </button>
            <button
              type="button"
              onClick={onTitle}
              className="border border-white/20 bg-white/5 py-2 text-xs font-semibold text-slate-300 hover:border-white/50 hover:text-white"
            >
              Main Menu
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface ResultsModalProps {
  results: RaceResultEntry[];
  onPlayAgain: () => void;
  onNextTrack: () => void;
  onOpenGarage: () => void;
  onTitle: () => void;
}

export function ResultsModal({
  results,
  onPlayAgain,
  onNextTrack,
  onOpenGarage,
  onTitle,
}: ResultsModalProps) {
  const playerRes = results.find((r) => r.isPlayer) || results[0];
  const won = playerRes?.position === 1;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-3">
      <div className="apex-scroll max-h-[94dvh] w-full max-w-lg overflow-y-auto border border-white/20 bg-[#0d1118] p-4 sm:p-6">
        <div className="flex items-baseline justify-between border-b border-white/10 pb-3">
          <h2 className="font-display text-3xl font-bold italic tracking-wider text-white">
            {won ? 'VICTORY' : `FINISHED P${playerRes?.position ?? '-'}`}
          </h2>
          {playerRes && (
            <span className="font-mono text-sm font-bold text-amber-400 tabular-nums">
              {formatResultTime(playerRes.totalTimeMs)}
            </span>
          )}
        </div>

        {playerRes && (
          <div className="mt-4 grid grid-cols-3 gap-2 border-b border-white/10 pb-4 text-center">
            <div className="border border-white/10 bg-white/[0.03] p-2.5">
              <div className="text-[10px] tracking-wider text-slate-400">TOP SPEED</div>
              <div className="font-display text-xl font-bold text-white tabular-nums">
                {playerRes.maxSpeedKmh} <span className="text-xs text-slate-400">km/h</span>
              </div>
            </div>
            <div className="border border-white/10 bg-white/[0.03] p-2.5">
              <div className="text-[10px] tracking-wider text-slate-400">BEST LAP</div>
              <div className="font-mono text-lg font-bold text-white tabular-nums">
                {playerRes.bestLapMs ? formatResultTime(playerRes.bestLapMs) : '--:--.-'}
              </div>
            </div>
            <div className="border border-white/10 bg-white/[0.03] p-2.5">
              <div className="text-[10px] tracking-wider text-slate-400">DRIFT SCORE</div>
              <div className="font-display text-xl font-bold text-amber-400 tabular-nums">
                {playerRes.driftScore}
              </div>
            </div>
          </div>
        )}

        <div className="mt-4 flex flex-col gap-1">
          {results.map((r) => (
            <div
              key={r.id}
              className={`flex items-center justify-between border px-3 py-2 text-xs ${
                r.isPlayer
                  ? 'border-amber-500/50 bg-amber-500/12 text-white'
                  : 'border-white/10 bg-black/35 text-slate-300'
              }`}
            >
              <div className="flex items-center gap-3">
                <span className="w-5 font-mono font-bold text-amber-400 tabular-nums">P{r.position}</span>
                <span className="h-3 w-3 border border-white/25" style={{ backgroundColor: r.color }} />
                <span className="font-semibold">{r.label}</span>
              </div>
              <span className="font-mono tabular-nums">{formatResultTime(r.totalTimeMs)}</span>
            </div>
          ))}
        </div>

        <div className="mt-5 grid grid-cols-2 gap-2">
          <button
            type="button"
            data-start="true"
            onClick={onPlayAgain}
            className="font-display bg-amber-500 py-2.5 text-sm font-bold tracking-wider text-slate-950 hover:bg-amber-400"
          >
            Race Again
          </button>
          <button
            type="button"
            onClick={onNextTrack}
            className="font-display border border-white/25 bg-white/10 py-2.5 text-sm font-bold tracking-wider text-white hover:bg-white/20"
          >
            Next Circuit
          </button>
          <button
            type="button"
            onClick={onOpenGarage}
            className="border border-white/15 py-2 text-xs font-semibold text-slate-300 hover:border-white/40 hover:text-white"
          >
            Garage
          </button>
          <button
            type="button"
            onClick={onTitle}
            className="border border-white/15 py-2 text-xs font-semibold text-slate-300 hover:border-white/40 hover:text-white"
          >
            Main Menu
          </button>
        </div>
      </div>
    </div>
  );
}
