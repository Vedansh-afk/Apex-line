import { useState } from 'react';
import { RotateCcw, SlidersHorizontal, Smartphone, X } from 'lucide-react';
import {
  DEFAULT_CONTROL_SETTINGS,
  type ControlSettings,
  type GyroMode,
  type MobileControlsVisibility,
  type MobileLayoutPreset,
} from '../game/settings';
import {
  GRAPHICS_PRESETS,
  type GraphicsSettings,
  type ShadowQuality,
} from '../game/types';
import type { GyroOutput } from '../game/gyro';
import { PWAInstallButton } from './PWAInstallButton';

interface SettingsModalProps {
  graphics: GraphicsSettings;
  controls: ControlSettings;
  gyroState: GyroOutput;
  onChangeGraphics: (next: GraphicsSettings) => void;
  onChangeControls: (next: ControlSettings) => void;
  onToggleGyro: (enabled: boolean) => void;
  onCalibrateGyro: () => void;
  onResetGyro: () => void;
  onResetAll: () => void;
  onClose: () => void;
}

type SettingsTab = 'controls' | 'gyro' | 'graphics';

export function SettingsModal({
  graphics,
  controls,
  gyroState,
  onChangeGraphics,
  onChangeControls,
  onToggleGyro,
  onCalibrateGyro,
  onResetGyro,
  onResetAll,
  onClose,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>('controls');

  const patchControls = (partial: Partial<ControlSettings>) => {
    onChangeControls({ ...controls, ...partial });
  };

  const qualityLabel =
    graphics.preset === 'ultra'
      ? 'high'
      : graphics.preset === 'balanced'
        ? 'medium'
        : graphics.preset === 'low'
          ? 'low'
          : graphics.preset === 'fast'
            ? 'fast'
            : 'custom';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3">
      <div className="flex max-h-[94dvh] w-full max-w-2xl flex-col border border-white/20 bg-[#0d1118]">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-2.5 [@media(max-height:500px)]:py-2">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="h-4 w-4 text-amber-400" />
            <h2 className="font-display text-lg font-bold tracking-wider text-white sm:text-xl">SETTINGS</h2>
          </div>
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: 'controls', label: 'Controls' },
                { id: 'gyro', label: 'Gyroscope' },
                { id: 'graphics', label: 'Graphics' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3 py-1 text-xs font-semibold transition-colors ${
                  tab === t.id
                    ? 'bg-amber-500 text-slate-950'
                    : 'border border-white/12 bg-white/[0.03] text-slate-300 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
            <button
              type="button"
              aria-label="Close settings"
              onClick={onClose}
              className="ml-1 flex h-8 w-8 items-center justify-center border border-white/18 bg-white/5 text-slate-200 hover:border-white/50 hover:text-white [@media(max-height:500px)]:h-7 [@media(max-height:500px)]:w-7"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content (fits landscape phones comfortably) */}
        <div className="apex-scroll flex-1 overflow-y-auto px-4 py-3 [@media(max-height:500px)]:py-2">
          {tab === 'controls' && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="border border-white/10 bg-black/30 p-3">
                <div className="mb-2 text-[11px] font-semibold tracking-wider text-slate-400">
                  MOBILE TOUCH CONTROLS
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'auto', label: 'Auto' },
                      { id: 'always', label: 'Always On' },
                      { id: 'off', label: 'Off' },
                    ] as Array<{ id: MobileControlsVisibility; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => patchControls({ mobileControls: opt.id })}
                      className={`border py-1.5 text-[11px] font-semibold ${
                        controls.mobileControls === opt.id
                          ? 'border-amber-500 bg-amber-500 text-slate-950'
                          : 'border-white/15 bg-white/[0.03] text-slate-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="mt-3 flex flex-col gap-2.5 text-xs text-slate-300">
                  <label className="flex flex-col gap-1">
                    <span className="flex justify-between">
                      <span>Touch Sensitivity</span>
                      <span className="font-mono text-[11px] text-amber-300 tabular-nums">
                        {Math.round(controls.touchSensitivity * 100)}%
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0.4}
                      max={2.2}
                      step={0.05}
                      value={controls.touchSensitivity}
                      onChange={(e) => patchControls({ touchSensitivity: Number(e.target.value) })}
                      className="apex-slider w-full"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="flex justify-between">
                      <span>Button Size</span>
                      <span className="font-mono text-[11px] text-amber-300 tabular-nums">
                        {Math.round(controls.buttonSize * 100)}%
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0.75}
                      max={1.4}
                      step={0.05}
                      value={controls.buttonSize}
                      onChange={(e) => patchControls({ buttonSize: Number(e.target.value) })}
                      className="apex-slider w-full"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="flex justify-between">
                      <span>Button Opacity</span>
                      <span className="font-mono text-[11px] text-amber-300 tabular-nums">
                        {Math.round(controls.buttonOpacity * 100)}%
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0.25}
                      max={1.0}
                      step={0.05}
                      value={controls.buttonOpacity}
                      onChange={(e) => patchControls({ buttonOpacity: Number(e.target.value) })}
                      className="apex-slider w-full"
                    />
                  </label>
                </div>
              </div>

              <div className="border border-white/10 bg-black/30 p-3">
                <div className="mb-2 text-[11px] font-semibold tracking-wider text-slate-400">
                  CONTROL CUSTOMIZATION
                </div>
                <div className="mb-2 text-[11px] text-slate-400">Layout Preset</div>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'compact', label: 'Compact' },
                      { id: 'standard', label: 'Standard' },
                      { id: 'wide', label: 'Wide Thumb' },
                    ] as Array<{ id: MobileLayoutPreset; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => patchControls({ layoutPreset: opt.id })}
                      className={`border py-1.5 text-[11px] font-semibold ${
                        controls.layoutPreset === opt.id
                          ? 'border-amber-500 bg-amber-500 text-slate-950'
                          : 'border-white/15 bg-white/[0.03] text-slate-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="mt-3 flex flex-col gap-2">
                  <button
                    type="button"
                    aria-pressed={controls.swapPedals}
                    onClick={() => patchControls({ swapPedals: !controls.swapPedals })}
                    className={`flex items-center justify-between border px-3 py-2 text-xs font-semibold ${
                      controls.swapPedals
                        ? 'border-amber-500/70 bg-amber-500/15 text-white'
                        : 'border-white/12 bg-white/[0.02] text-slate-300'
                    }`}
                  >
                    <span>Swap Gas &amp; Brake Pedals</span>
                    <span className="font-mono text-[10px]">{controls.swapPedals ? 'ON' : 'OFF'}</span>
                  </button>

                  <button
                    type="button"
                    aria-pressed={controls.invertTouchY}
                    onClick={() => patchControls({ invertTouchY: !controls.invertTouchY })}
                    className={`flex items-center justify-between border px-3 py-2 text-xs font-semibold ${
                      controls.invertTouchY
                        ? 'border-amber-500/70 bg-amber-500/15 text-white'
                        : 'border-white/12 bg-white/[0.02] text-slate-300'
                    }`}
                  >
                    <span>Invert Camera Touch Y</span>
                    <span className="font-mono text-[10px]">{controls.invertTouchY ? 'ON' : 'OFF'}</span>
                  </button>

                  <button
                    type="button"
                    aria-pressed={controls.haptics}
                    onClick={() => patchControls({ haptics: !controls.haptics })}
                    className={`flex items-center justify-between border px-3 py-2 text-xs font-semibold ${
                      controls.haptics
                        ? 'border-emerald-500/70 bg-emerald-500/15 text-white'
                        : 'border-white/12 bg-white/[0.02] text-slate-300'
                    }`}
                  >
                    <span>Haptic Vibration</span>
                    <span className="font-mono text-[10px]">{controls.haptics ? 'ON' : 'OFF'}</span>
                  </button>
                </div>

                <p className="mt-2.5 text-[11px] leading-snug text-slate-400">
                  Drag on the open right side during a race to look around; camera auto-recenters on release.
                </p>
              </div>
            </div>
          )}

          {tab === 'gyro' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="border border-white/10 bg-black/30 p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-400">
                    <Smartphone className="h-3.5 w-3.5 text-cyan-400" />
                    GYROSCOPE CONTROL
                  </span>
                  <span
                    className={`font-mono text-[10px] font-semibold ${
                      gyroState.permissionState === 'denied'
                        ? 'text-red-400'
                        : !gyroState.supported
                          ? 'text-slate-500'
                          : controls.gyroEnabled
                            ? 'text-emerald-300'
                            : 'text-slate-400'
                    }`}
                  >
                    {gyroState.permissionState === 'denied'
                      ? 'DENIED'
                      : !gyroState.supported
                        ? 'NO SENSOR'
                        : controls.gyroEnabled
                          ? 'ACTIVE'
                          : 'OFF'}
                  </span>
                </div>

                <button
                  type="button"
                  aria-pressed={controls.gyroEnabled}
                  onClick={() => onToggleGyro(!controls.gyroEnabled)}
                  className={`flex w-full items-center justify-between border px-3 py-2.5 text-xs font-bold transition-colors ${
                    controls.gyroEnabled
                      ? 'border-cyan-400 bg-cyan-500/20 text-white'
                      : 'border-white/15 bg-white/[0.03] text-slate-300 hover:border-white/35'
                  }`}
                >
                  <span>Gyroscope Mode</span>
                  <span className="font-mono text-[11px]">{controls.gyroEnabled ? 'ON' : 'OFF'}</span>
                </button>

                <div className="mt-3">
                  <div className="mb-1 text-[11px] text-slate-400">Tilt Target</div>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'camera', label: 'Camera' },
                        { id: 'steer', label: 'Steering' },
                        { id: 'both', label: 'Both' },
                      ] as Array<{ id: GyroMode; label: string }>
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => patchControls({ gyroMode: m.id })}
                        className={`border py-1.5 text-[11px] font-semibold ${
                          controls.gyroMode === m.id
                            ? 'border-cyan-400 bg-cyan-400 text-slate-950'
                            : 'border-white/15 bg-white/[0.03] text-slate-300'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={onCalibrateGyro}
                    className="flex-1 border border-white/20 bg-white/5 py-1.5 text-xs font-semibold text-white hover:border-cyan-400"
                  >
                    Calibrate Center
                  </button>
                  <button
                    type="button"
                    onClick={onResetGyro}
                    className="border border-white/15 bg-white/[0.02] px-3 py-1.5 text-xs font-semibold text-slate-300 hover:border-white/40"
                  >
                    Reset
                  </button>
                </div>
              </div>

              <div className="border border-white/10 bg-black/30 p-3">
                <div className="mb-2 text-[11px] font-semibold tracking-wider text-slate-400">
                  SENSITIVITY &amp; DEADZONE
                </div>

                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  <span className="flex justify-between">
                    <span>Gyroscope Sensitivity</span>
                    <span className="font-mono text-[11px] text-cyan-300 tabular-nums">
                      {Math.round(controls.gyroSensitivity * 100)}%
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0.3}
                    max={2.5}
                    step={0.05}
                    value={controls.gyroSensitivity}
                    onChange={(e) => patchControls({ gyroSensitivity: Number(e.target.value) })}
                    className="apex-slider w-full"
                  />
                </label>

                <label className="mt-3 flex flex-col gap-1 text-xs text-slate-300">
                  <span className="flex justify-between">
                    <span>Stationary Deadzone</span>
                    <span className="font-mono text-[11px] text-cyan-300 tabular-nums">
                      {controls.gyroDeadzoneDeg.toFixed(1)}°
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0.5}
                    max={8}
                    step={0.5}
                    value={controls.gyroDeadzoneDeg}
                    onChange={(e) => patchControls({ gyroDeadzoneDeg: Number(e.target.value) })}
                    className="apex-slider w-full"
                  />
                </label>

                {/* Live tilt preview bar */}
                <div className="mt-3 border border-white/10 bg-black/40 p-2">
                  <div className="mb-1 flex justify-between font-mono text-[10px] text-slate-400 tabular-nums">
                    <span>ROLL {gyroState.rawRollDeg.toFixed(1)}°</span>
                    <span>PITCH {gyroState.rawPitchDeg.toFixed(1)}°</span>
                  </div>
                  <div className="relative h-2 w-full bg-white/10">
                    <div className="absolute inset-y-0 left-1/2 w-px bg-white/40" />
                    <div
                      className="absolute top-0 h-2 w-3 -translate-x-1/2 bg-cyan-400 transition-transform"
                      style={{ left: `${50 + Math.max(-46, Math.min(46, gyroState.roll * 46))}%` }}
                    />
                  </div>
                </div>

                {gyroState.permissionState === 'denied' && (
                  <p className="mt-2 text-[10px] text-red-300">
                    Motion sensor permission was denied. Enable Motion &amp; Orientation Access in your browser settings to use gyroscope mode.
                  </p>
                )}
              </div>
            </div>
          )}

          {tab === 'graphics' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="border border-white/10 bg-black/30 p-3">
                <div className="mb-2 text-[11px] font-semibold tracking-wider text-slate-400">
                  GRAPHICS QUALITY
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {(
                    [
                      { id: 'low', preset: 'low', label: 'Low' },
                      { id: 'medium', preset: 'balanced', label: 'Medium' },
                      { id: 'high', preset: 'ultra', label: 'High' },
                      { id: 'fast', preset: 'fast', label: 'Fast' },
                    ] as const
                  ).map((opt) => {
                    const active = qualityLabel === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          onChangeGraphics(
                            opt.id === 'fast'
                              ? { ...GRAPHICS_PRESETS.fast, sunlightStyle: graphics.sunlightStyle }
                              : {
                                  ...GRAPHICS_PRESETS[opt.preset],
                                  lightingEnabled: graphics.lightingEnabled,
                                  sunlightStyle: graphics.sunlightStyle,
                                }
                          )
                        }
                        className={`border py-2 text-xs font-semibold ${
                          active
                            ? opt.id === 'fast'
                              ? 'border-emerald-400 bg-emerald-500 text-slate-950'
                              : 'border-amber-500 bg-amber-500 text-slate-950'
                            : 'border-white/15 bg-white/[0.03] text-slate-300 hover:border-white/35'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-3">
                  <div className="mb-1 text-[11px] text-slate-400">Shadow Quality</div>
                  <div className="grid grid-cols-3 gap-1">
                    {(['off', 'medium', 'high'] as ShadowQuality[]).map((sq) => (
                      <button
                        key={sq}
                        type="button"
                        onClick={() =>
                          onChangeGraphics({
                            ...graphics,
                            preset: 'custom',
                            shadowQuality: sq,
                            cascadedShadows: sq !== 'off',
                          })
                        }
                        className={`border py-1.5 text-[11px] font-semibold uppercase ${
                          graphics.shadowQuality === sq
                            ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                            : 'border-white/15 bg-white/[0.03] text-slate-300'
                        }`}
                      >
                        {sq}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mt-3">
                  <div className="mb-1 text-[11px] text-slate-400">Sunlight Style</div>
                  <div className="grid grid-cols-2 gap-1">
                    {(
                      [
                        { id: 'soft', label: 'Soft Sunlight' },
                        { id: 'hard', label: 'Hard Sunlight' },
                      ] as const
                    ).map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        aria-pressed={graphics.sunlightStyle === s.id}
                        onClick={() => onChangeGraphics({ ...graphics, sunlightStyle: s.id })}
                        className={`border py-1.5 text-[11px] font-semibold transition-colors ${
                          graphics.sunlightStyle === s.id
                            ? 'border-amber-400 bg-amber-500 text-slate-950'
                            : 'border-white/15 bg-white/[0.03] text-slate-300 hover:border-white/35'
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="border border-white/10 bg-black/30 p-3">
                <div className="mb-2 text-[11px] font-semibold tracking-wider text-slate-400">
                  LIGHTING &amp; PERFORMANCE
                </div>

                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  <span className="flex justify-between">
                    <span>Render Scale</span>
                    <span className="font-mono text-[11px] text-amber-300 tabular-nums">
                      {Math.round(graphics.resolutionScale * 100)}%
                    </span>
                  </span>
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
                    className="apex-slider w-full"
                  />
                </label>

                <div className="mt-3 flex flex-col gap-2">
                  <button
                    type="button"
                    aria-pressed={graphics.lightingEnabled}
                    onClick={() =>
                      onChangeGraphics({ ...graphics, lightingEnabled: !graphics.lightingEnabled })
                    }
                    className={`flex items-center justify-between border px-3 py-2 text-xs font-semibold ${
                      graphics.lightingEnabled
                        ? 'border-cyan-500/70 bg-cyan-500/15 text-white'
                        : 'border-white/15 text-slate-400'
                    }`}
                  >
                    <span>Soft Lighting &amp; Glow</span>
                    <span className="font-mono text-[10px]">
                      {graphics.lightingEnabled ? 'ON' : 'OFF'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={graphics.preset === 'ultra'}
                    aria-pressed={graphics.preset !== 'ultra' && graphics.autoOptimize}
                    onClick={() =>
                      onChangeGraphics({ ...graphics, autoOptimize: !graphics.autoOptimize })
                    }
                    className={`flex items-center justify-between border px-3 py-2 text-xs font-semibold ${
                      graphics.preset === 'ultra'
                        ? 'cursor-default border-amber-500/50 bg-amber-500/10 text-amber-200'
                        : graphics.autoOptimize
                          ? 'border-emerald-500/70 bg-emerald-500/15 text-white'
                          : 'border-white/15 text-slate-400'
                    }`}
                  >
                    <span>Auto-Scale for Smooth FPS</span>
                    <span className="font-mono text-[10px]">
                      {graphics.preset === 'ultra' ? 'LOCKED 4K' : graphics.autoOptimize ? 'ON' : 'OFF'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between border-t border-white/10 px-4 py-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onChangeControls({ ...DEFAULT_CONTROL_SETTINGS });
                onResetAll();
              }}
              className="flex items-center gap-1.5 border border-white/15 bg-white/[0.03] px-3 py-1.5 text-xs font-semibold text-slate-300 hover:border-white/40 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Settings
            </button>
            <PWAInstallButton compact />
          </div>
          <button
            type="button"
            onClick={onClose}
            className="font-display bg-amber-500 px-6 py-1.5 text-xs font-bold tracking-wider text-slate-950 hover:bg-amber-400"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
