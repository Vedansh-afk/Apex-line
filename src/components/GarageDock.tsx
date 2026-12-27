import { useState } from 'react';
import { Aperture, ChevronDown, ChevronUp, X } from 'lucide-react';
import {
  CHASSIS_SPECS,
  GRAPHICS_PRESET_META,
  GRAPHICS_PRESETS,
  PAINT_PRESETS,
  type CarChassis,
  type CarCustomization,
  type GraphicsSettings,
  type LiveryStyle,
  type ShadowQuality,
  type WheelFinish,
  type WingStyle,
} from '../game/types';

interface GarageDockProps {
  p1Car: CarCustomization;
  p2Car: CarCustomization;
  graphics: GraphicsSettings;
  showP2Tab: boolean;
  onChangeCar: (slot: 1 | 2, car: CarCustomization) => void;
  onChangeGraphics: (next: GraphicsSettings) => void;
  onClose: () => void;
  onStartRace: () => void;
  onOpenPhotoMode?: () => void;
}

type GarageTab = 'chassis' | 'paint' | 'aero' | 'shaders';

type ShaderBooleanKey =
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

const SHADER_TOGGLES: Array<{ key: ShaderBooleanKey; label: string; desc: string }> = [
  { key: 'ambientOcclusion', label: 'Ambient Occlusion', desc: 'Dual-ring SSAO contact shadows' },
  { key: 'emissiveBloom', label: 'Emissive Bloom', desc: 'HDR glow on lamps, brakes & neon' },
  { key: 'clearcoatFlakes', label: 'Clearcoat Flakes', desc: 'Micro-flake & pearlescent flip' },
  { key: 'dynamicReflections', label: 'Dynamic Reflections', desc: 'Live CubeCamera car reflections' },
  { key: 'parallaxOcclusion', label: 'Parallax Occlusion', desc: 'Ray-marched asphalt relief' },
  { key: 'leafTranslucency', label: 'Leaf & SSS Glow', desc: 'Backlit subsurface scattering' },
  { key: 'cascadedShadows', label: 'Cascaded Shadows', desc: 'Multi-split CSM shadow maps' },
  { key: 'rippleSimulation', label: 'Ripple Simulation', desc: 'Interactive tire-wake puddles' },
  { key: 'volumetricSmoke', label: 'Volumetric Smoke', desc: 'FBM drift plumes & spray' },
  { key: 'heatHaze', label: 'Heat Haze', desc: 'Exhaust & horizon shimmer' },
  { key: 'godRays', label: 'Volumetric Light', desc: 'Sun shafts & floodlight cones' },
  { key: 'motionBlur', label: 'Motion Blur', desc: 'Velocity blur & speed streaks' },
];

export function GarageDock({
  p1Car,
  p2Car,
  graphics,
  showP2Tab,
  onChangeCar,
  onChangeGraphics,
  onClose,
  onStartRace,
  onOpenPhotoMode,
}: GarageDockProps) {
  const [slot, setSlot] = useState<1 | 2>(1);
  const [tab, setTab] = useState<GarageTab>('paint');
  const [collapsed, setCollapsed] = useState(false);

  const car = slot === 1 ? p1Car : p2Car;
  const spec = CHASSIS_SPECS[car.chassis];

  const patch = (partial: Partial<CarCustomization>) => {
    onChangeCar(slot, { ...car, ...partial });
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-30 flex flex-col justify-between">
      {/* Compact top-left header */}
      <div className="pointer-events-auto flex items-center justify-between gap-2 p-2.5 sm:p-5">
        <div className="flex min-w-0 items-center gap-2 border border-white/15 bg-[#090b0f]/82 px-2.5 py-1.5 sm:gap-4 sm:px-4 sm:py-2.5">
          <span className="font-display text-sm font-bold tracking-wider text-white sm:text-lg">
            GARAGE
          </span>
          {showP2Tab && (
            <div className="flex border border-white/15">
              {([1, 2] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSlot(s)}
                  className={`px-2 py-0.5 text-[11px] font-semibold sm:px-3 sm:py-1 sm:text-xs ${
                    slot === s ? 'bg-amber-500 text-slate-950' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  P{s}
                </button>
              ))}
            </div>
          )}
          <span className="hidden truncate text-xs text-slate-400 sm:inline">
            {spec.name} · {spec.tagline}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {onOpenPhotoMode && (
            <button
              type="button"
              onClick={onOpenPhotoMode}
              title="Photo Mode [P]"
              className="flex h-8 items-center gap-1.5 border border-white/20 bg-[#090b0f]/82 px-2.5 text-[11px] font-semibold text-slate-200 hover:border-amber-500 hover:text-white sm:h-10 sm:px-3.5 sm:text-xs"
            >
              <Aperture className="h-3.5 w-3.5 text-amber-400 sm:h-4 sm:w-4" />
              <span className="hidden sm:inline">Photo</span>
            </button>
          )}
          <button
            type="button"
            data-start="true"
            onClick={onStartRace}
            className="font-display whitespace-nowrap bg-amber-500 px-3.5 py-1.5 text-xs font-bold tracking-wider text-slate-950 hover:bg-amber-400 sm:px-5 sm:py-2.5 sm:text-sm"
          >
            Race
          </button>
          <button
            type="button"
            aria-label="Close garage"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center border border-white/20 bg-[#090b0f]/82 text-slate-200 hover:border-white/50 hover:text-white sm:h-10 sm:w-10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Collapsible Bottom Dock — keeps center 3D hypercar unobstructed & scrolls on short mobile screens */}
      <div className="pointer-events-auto mx-auto mb-1.5 w-[min(940px,96vw)] sm:mb-5 [@media(max-height:500px)]:mb-1.5">
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="flex items-center gap-1.5 border border-b-0 border-white/15 bg-[#090b0f]/90 px-3 py-0.5 text-[10px] font-semibold tracking-wider text-slate-300 hover:text-white sm:px-4 sm:py-1 sm:text-[11px] [@media(max-height:500px)]:py-0.5 [@media(max-height:500px)]:text-[10px]"
          >
            {collapsed ? <ChevronUp className="h-3 w-3 sm:h-3.5 sm:w-3.5" /> : <ChevronDown className="h-3 w-3 sm:h-3.5 sm:w-3.5" />}
            {collapsed ? 'SHOW CONTROLS' : 'HIDE CONTROLS'}
          </button>
        </div>

        {!collapsed && (
          <div className="apex-scroll max-h-[40dvh] overflow-y-auto border border-white/15 bg-[#090b0f]/92 p-2 sm:p-4 [@media(max-height:500px)]:max-h-[34dvh] [@media(max-height:500px)]:p-2 [@media(min-height:501px)]:max-h-none">
            {/* Tabs row */}
            <div className="mb-2 flex items-center justify-between gap-2 overflow-x-auto border-b border-white/10 pb-1.5 sm:mb-4 sm:pb-2.5 [@media(max-height:500px)]:mb-1.5 [@media(max-height:500px)]:pb-1">
              <div className="flex gap-1">
                {(
                  [
                    { id: 'chassis', label: 'Chassis' },
                    { id: 'paint', label: 'Paint & Flakes' },
                    { id: 'aero', label: 'Aero & Wheels' },
                    { id: 'shaders', label: `Render FX (${SHADER_TOGGLES.length})` },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className={`whitespace-nowrap px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                      tab === t.id
                        ? 'bg-amber-500 text-slate-950'
                        : 'text-slate-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {/* Compact stat bars */}
              <div className="hidden items-center gap-4 text-[11px] md:flex">
                {(
                  [
                    ['SPD', spec.stats.speed],
                    ['GRP', spec.stats.grip],
                    ['ACC', spec.stats.accel],
                    ['AER', spec.stats.aero],
                  ] as const
                ).map(([lbl, val]) => (
                  <div key={lbl} className="flex items-center gap-1.5">
                    <span className="text-slate-400">{lbl}</span>
                    <div className="h-1.5 w-12 bg-white/15">
                      <div className="h-full bg-amber-500" style={{ width: `${val}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {tab === 'chassis' && (
              <div className="grid grid-cols-2 gap-2.5 md:grid-cols-5">
                {(['valkyrie', 'stradale', 'prototype', 'monza', 'gt3'] as CarChassis[]).map((id) => {
                  const s = CHASSIS_SPECS[id];
                  const active = car.chassis === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => patch({ chassis: id })}
                      className={`border p-3 text-left transition-colors ${
                        active
                          ? 'border-amber-500 bg-amber-500/15 text-white'
                          : 'border-white/12 bg-white/[0.03] text-slate-300 hover:border-white/35'
                      }`}
                    >
                      <div className="font-display text-base font-bold">{s.name}</div>
                      <div className="mt-0.5 text-xs text-slate-400">{s.tagline}</div>
                      <div className="mt-2.5 flex gap-3 text-[11px] font-mono text-slate-300 tabular-nums">
                        <span>{Math.round(s.maxSpeedMs * 3.6)} km/h</span>
                        <span>{s.mass} kg</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {tab === 'paint' && (
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                <div>
                  <div className="mb-2 text-[11px] font-semibold tracking-wider text-slate-400">
                    METALLIC CLEARCOAT SWATCHES
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {PAINT_PRESETS.map((p) => (
                      <button
                        key={p.name}
                        type="button"
                        aria-label={`Paint ${p.name}`}
                        onClick={() =>
                          patch({
                            paintColor: p.paintColor,
                            flakeColor: p.flakeColor,
                            pearlColor: p.pearlColor,
                            flakeIntensity: p.flakeIntensity,
                            pearlStrength: p.pearlStrength,
                          })
                        }
                        className={`flex items-center gap-2 border px-2 py-1.5 text-left text-[11px] transition-colors ${
                          car.paintColor === p.paintColor
                            ? 'border-amber-500 bg-white/10 text-white'
                            : 'border-white/12 text-slate-300 hover:border-white/40'
                        }`}
                      >
                        <span
                          className="h-4 w-4 shrink-0 border border-white/25"
                          style={{ background: p.paintColor }}
                        />
                        <span className="truncate">{p.name.split(' ')[1] || p.name}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-x-5 gap-y-3">
                  <label className="flex flex-col gap-1 text-[11px] text-slate-300">
                    <span className="flex justify-between">
                      <span>Metallic Flakes</span>
                      <span className="font-mono tabular-nums">{Math.round(car.flakeIntensity * 100)}%</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={car.flakeIntensity}
                      onChange={(e) => patch({ flakeIntensity: Number(e.target.value) })}
                      className="apex-slider w-full"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[11px] text-slate-300">
                    <span className="flex justify-between">
                      <span>Pearl Flip-Flop</span>
                      <span className="font-mono tabular-nums">{Math.round(car.pearlStrength * 100)}%</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={car.pearlStrength}
                      onChange={(e) => patch({ pearlStrength: Number(e.target.value) })}
                      className="apex-slider w-full"
                    />
                  </label>
                  <div className="flex items-center justify-between text-[11px] text-slate-300">
                    <span>Base Color</span>
                    <input
                      type="color"
                      aria-label="Custom base paint color"
                      value={car.paintColor}
                      onChange={(e) => patch({ paintColor: e.target.value })}
                      className="h-7 w-12 cursor-pointer border border-white/20 bg-transparent"
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-300">
                    <span>Flake Sparkle</span>
                    <input
                      type="color"
                      aria-label="Custom flake color"
                      value={car.flakeColor}
                      onChange={(e) => patch({ flakeColor: e.target.value })}
                      className="h-7 w-12 cursor-pointer border border-white/20 bg-transparent"
                    />
                  </div>
                </div>
              </div>
            )}

            {tab === 'aero' && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
                <div>
                  <div className="mb-1.5 text-[11px] font-semibold tracking-wider text-slate-400">
                    REAR WING
                  </div>
                  <div className="flex flex-col gap-1">
                    {(['street', 'gt', 'endurance'] as WingStyle[]).map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => patch({ wingStyle: w })}
                        className={`border px-3 py-1.5 text-left text-xs capitalize ${
                          car.wingStyle === w
                            ? 'border-amber-500 bg-amber-500/20 text-white'
                            : 'border-white/12 text-slate-300 hover:border-white/40'
                        }`}
                      >
                        {w === 'gt' ? 'GT Swan-Neck' : w === 'endurance' ? 'Endurance Spec' : 'Street Lip'}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 text-[11px] font-semibold tracking-wider text-slate-400">
                    WHEEL FINISH
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    {(['obsidian', 'platinum', 'bronze', 'gold'] as WheelFinish[]).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => patch({ wheelFinish: f })}
                        className={`border px-2.5 py-2 text-xs capitalize ${
                          car.wheelFinish === f
                            ? 'border-amber-500 bg-amber-500/20 text-white'
                            : 'border-white/12 text-slate-300 hover:border-white/40'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 text-[11px] font-semibold tracking-wider text-slate-400">
                    LIVERY STRIPE
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    {(['clean', 'center', 'twin', 'side'] as LiveryStyle[]).map((l) => (
                      <button
                        key={l}
                        type="button"
                        onClick={() => patch({ liveryStyle: l })}
                        className={`border px-2.5 py-2 text-xs capitalize ${
                          car.liveryStyle === l
                            ? 'border-amber-500 bg-amber-500/20 text-white'
                            : 'border-white/12 text-slate-300 hover:border-white/40'
                        }`}
                      >
                        {l}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <span>Caliper</span>
                    <input
                      type="color"
                      aria-label="Brake caliper color"
                      value={car.caliperColor}
                      onChange={(e) => patch({ caliperColor: e.target.value })}
                      className="h-8 w-14 cursor-pointer border border-white/20 bg-transparent"
                    />
                  </div>
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <span>Stripe</span>
                    <input
                      type="color"
                      aria-label="Livery stripe color"
                      value={car.liveryColor}
                      onChange={(e) => patch({ liveryColor: e.target.value })}
                      className="h-8 w-14 cursor-pointer border border-white/20 bg-transparent"
                    />
                  </div>
                </div>
              </div>
            )}

            {tab === 'shaders' && (
              <div className="flex flex-col gap-3">
                {/* Low-End PC Performance Presets & Scaling Row */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-[10px] font-semibold tracking-wider text-slate-400">
                      PRESET
                    </span>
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
                          className={`border px-3 py-1 text-[11px] font-semibold transition-colors ${
                            active
                              ? isFast
                                ? 'border-emerald-400 bg-emerald-500 text-slate-950'
                                : 'border-amber-500 bg-amber-500 text-slate-950'
                              : isFast
                              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:border-emerald-400'
                              : 'border-white/15 bg-white/[0.03] text-slate-300 hover:border-white/40'
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
                    <label className="flex items-center gap-2">
                      <span className="text-slate-400">Scale</span>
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
                        className="apex-slider w-20"
                      />
                      <span className="w-8 font-mono text-[10px] tabular-nums">
                        {Math.round(graphics.resolutionScale * 100)}%
                      </span>
                    </label>

                    <div className="flex items-center gap-1">
                      <span className="mr-0.5 text-slate-400">Shadows</span>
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
                          className={`border px-1.5 py-0.5 text-[10px] uppercase ${
                            graphics.shadowQuality === sq
                              ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                              : 'border-white/12 text-slate-400 hover:border-white/30'
                          }`}
                        >
                          {sq}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        onChangeGraphics({
                          ...graphics,
                          preset: 'custom',
                          postProcessing: !graphics.postProcessing,
                        })
                      }
                      className={`border px-2 py-0.5 text-[10px] font-semibold ${
                        graphics.postProcessing
                          ? 'border-amber-500/70 bg-amber-500/15 text-amber-300'
                          : 'border-white/15 text-slate-400'
                      }`}
                    >
                      Post-FX {graphics.postProcessing ? 'ON' : 'OFF'}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onChangeGraphics({
                          ...graphics,
                          preset: 'custom',
                          reducedParticles: !graphics.reducedParticles,
                        })
                      }
                      className={`border px-2 py-0.5 text-[10px] font-semibold ${
                        graphics.reducedParticles
                          ? 'border-emerald-500/70 bg-emerald-500/15 text-emerald-300'
                          : 'border-white/15 text-slate-400'
                      }`}
                    >
                      Light FX {graphics.reducedParticles ? 'ON' : 'OFF'}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onChangeGraphics({
                          ...graphics,
                          sunlightStyle: graphics.sunlightStyle === 'hard' ? 'soft' : 'hard',
                        })
                      }
                      className={`border px-2 py-0.5 text-[10px] font-semibold ${
                        graphics.sunlightStyle === 'hard'
                          ? 'border-amber-400/80 bg-amber-500/20 text-amber-200'
                          : 'border-white/15 bg-white/5 text-slate-300'
                      }`}
                    >
                      Sun: {graphics.sunlightStyle === 'hard' ? 'Hard' : 'Soft'}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onChangeGraphics({
                          ...graphics,
                          lightingEnabled: !graphics.lightingEnabled,
                        })
                      }
                      className={`border px-2 py-0.5 text-[10px] font-semibold ${
                        graphics.lightingEnabled
                          ? 'border-amber-500/70 bg-amber-500/15 text-amber-300'
                          : 'border-white/15 bg-white/5 text-slate-400'
                      }`}
                    >
                      Lighting {graphics.lightingEnabled ? 'ON' : 'OFF'}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onChangeGraphics({
                          ...graphics,
                          preset: 'custom',
                          atmosphericScattering: !graphics.atmosphericScattering,
                        })
                      }
                      className={`border px-2 py-0.5 text-[10px] font-semibold ${
                        graphics.atmosphericScattering
                          ? 'border-sky-400/70 bg-sky-500/15 text-sky-300'
                          : 'border-white/15 bg-white/5 text-slate-400'
                      }`}
                    >
                      Atmos {graphics.atmosphericScattering ? 'ON' : 'OFF'}
                    </button>

                    <button
                      type="button"
                      disabled={graphics.preset === 'ultra'}
                      onClick={() =>
                        onChangeGraphics({ ...graphics, autoOptimize: !graphics.autoOptimize })
                      }
                      className={`border px-2 py-0.5 text-[10px] font-semibold ${
                        graphics.preset === 'ultra'
                          ? 'cursor-default border-amber-500/50 bg-amber-500/10 text-amber-200'
                          : graphics.autoOptimize
                            ? 'border-cyan-500/70 bg-cyan-500/15 text-cyan-300'
                            : 'border-white/15 text-slate-400'
                      }`}
                    >
                      {graphics.preset === 'ultra' ? '4K LOCKED' : `Auto-Scale ${graphics.autoOptimize ? 'ON' : 'OFF'}`}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
                  {SHADER_TOGGLES.map((item) => {
                    const on = graphics[item.key];
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() =>
                          onChangeGraphics({
                            ...graphics,
                            preset: 'custom',
                            [item.key]: !on,
                          })
                        }
                        className={`flex flex-col items-start border p-2 text-left transition-colors ${
                          on
                            ? 'border-amber-500/80 bg-amber-500/15 text-white'
                            : 'border-white/12 bg-white/[0.02] text-slate-400 hover:border-white/30'
                        }`}
                      >
                        <div className="flex w-full items-center justify-between">
                          <span className="text-[11px] font-semibold">{item.label}</span>
                          <span className={`text-[10px] font-mono ${on ? 'text-amber-400' : 'text-slate-500'}`}>
                            {on ? 'ON' : 'OFF'}
                          </span>
                        </div>
                        <span className="mt-0.5 text-[10px] leading-tight text-slate-400">
                          {item.desc}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
