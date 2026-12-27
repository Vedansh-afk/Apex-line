import { useEffect, useRef, useState } from 'react';
import { Camera, Compass, Flame, RotateCcw, Smartphone } from 'lucide-react';
import { triggerHaptic, type ControlSettings } from '../game/settings';
import type { InputState } from '../game/types';

interface MobileControlsProps {
  settings: ControlSettings;
  gyroActive: boolean;
  onTouchInput: (partial: Partial<InputState>) => void;
  onCameraDragState: (active: boolean) => void;
  onCameraLook: (deltaYaw: number, deltaPitch: number) => void;
  onCycleCamera: () => void;
  onResetCar: () => void;
  onCalibrateGyro: () => void;
}

/**
 * Multi-touch pointer-ID-tracked landscape mobile controls:
 * - Left virtual joystick for analog steering (+ subtle radial deadzone)
 * - Right-side touch area for free camera look (auto-recenters after release)
 * - Ergonomic Gas, Brake, Drift (Handbrake), Turbo (Nitro), Camera & Reset controls
 * - Customizable button size, opacity, layout preset, and pedal swap
 */
export function MobileControls({
  settings,
  gyroActive,
  onTouchInput,
  onCameraDragState,
  onCameraLook,
  onCycleCamera,
  onResetCar,
  onCalibrateGyro,
}: MobileControlsProps) {
  const scale = settings.buttonSize;
  const opacity = settings.buttonOpacity;

  const [vp, setVp] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 844,
    h: typeof window !== 'undefined' ? window.innerHeight : 390,
  }));

  useEffect(() => {
    const onResize = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  const isPortrait = vp.h > vp.w * 1.05;
  const isTightLandscape = !isPortrait && vp.w < 720;

  // Layout preset spacing adjustments for different thumb reaches & notched aspect ratios
  const padInset =
    settings.layoutPreset === 'compact'
      ? 'bottom-[max(0.6rem,env(safe-area-inset-bottom))] left-[max(0.75rem,env(safe-area-inset-left))] right-[max(0.75rem,env(safe-area-inset-right))]'
      : settings.layoutPreset === 'wide'
        ? 'bottom-[max(1.1rem,env(safe-area-inset-bottom))] left-[max(1.15rem,env(safe-area-inset-left))] right-[max(1.15rem,env(safe-area-inset-right))]'
        : 'bottom-[max(0.85rem,env(safe-area-inset-bottom))] left-[max(0.95rem,env(safe-area-inset-left))] right-[max(0.95rem,env(safe-area-inset-right))]';

  const baseJoy = settings.layoutPreset === 'compact' ? 100 : isTightLandscape ? 104 : 116;
  const joySize = Math.round(baseJoy * scale);
  const knobSize = Math.round(joySize * 0.42);
  const maxTravel = (joySize - knobSize) * 0.5;

  const joyPointerId = useRef<number | null>(null);
  const joyOrigin = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const [knobOffset, setKnobOffset] = useState({ x: 0, y: 0 });
  const [joyActive, setJoyActive] = useState(false);

  const camPointerId = useRef<number | null>(null);
  const camLast = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  // Track active pointer IDs per button so sliding/multi-touch never cancels another control
  const btnPointers = useRef<Record<string, number | null>>({
    throttle: null,
    brake: null,
    handbrake: null,
    boost: null,
  });
  const [pressed, setPressed] = useState<Record<string, boolean>>({});

  const updateButton = (key: 'throttle' | 'brake' | 'handbrake' | 'boost', active: boolean) => {
    setPressed((prev) => {
      if (prev[key] === active) return prev;
      if (active) {
        triggerHaptic(key === 'boost' ? 18 : 8, settings.haptics);
      }
      return { ...prev, [key]: active };
    });
    if (key === 'throttle' || key === 'brake') {
      onTouchInput({ [key]: active ? 1 : 0 });
    } else {
      onTouchInput({ [key]: active });
    }
  };

  // Release any held touch inputs if Android switches apps, receives a call, or loses focus
  useEffect(() => {
    const releaseAll = () => {
      joyPointerId.current = null;
      camPointerId.current = null;
      btnPointers.current = { throttle: null, brake: null, handbrake: null, boost: null };
      setJoyActive(false);
      setKnobOffset({ x: 0, y: 0 });
      setPressed({});
      onCameraDragState(false);
      onTouchInput({ throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false });
    };
    const onVis = () => {
      if (document.hidden) releaseAll();
    };
    window.addEventListener('blur', releaseAll);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('blur', releaseAll);
      document.removeEventListener('visibilitychange', onVis);
      releaseAll();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const makeBtnHandlers = (key: 'throttle' | 'brake' | 'handbrake' | 'boost') => ({
    onContextMenu: (e: React.MouseEvent<HTMLButtonElement>) => e.preventDefault(),
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      btnPointers.current[key] = e.pointerId;
      updateButton(key, true);
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (btnPointers.current[key] === e.pointerId) {
        btnPointers.current[key] = null;
        updateButton(key, false);
      }
    },
    onPointerCancel: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (btnPointers.current[key] === e.pointerId) {
        btnPointers.current[key] = null;
        updateButton(key, false);
      }
    },
  });

  const handleJoyDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPointerId.current !== null) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    joyPointerId.current = e.pointerId;
    joyOrigin.current = { x: rect.left + rect.width * 0.5, y: rect.top + rect.height * 0.5 };
    setJoyActive(true);
    applyJoyMove(e.clientX, e.clientY);
  };

  const applyJoyMove = (clientX: number, clientY: number) => {
    const dx = clientX - joyOrigin.current.x;
    const dy = clientY - joyOrigin.current.y;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, maxTravel);
    const nx = dist > 0.001 ? (dx / dist) * clamped : 0;
    const ny = dist > 0.001 ? (dy / dist) * clamped : 0;
    setKnobOffset({ x: nx, y: ny });

    const rawSteer = maxTravel > 0 ? nx / maxTravel : 0;
    const deadzone = 0.08;
    const mag = Math.abs(rawSteer);
    const shaped = mag > deadzone
      ? Math.sign(rawSteer) * Math.min(1, ((mag - deadzone) / (1 - deadzone)) * settings.touchSensitivity)
      : 0;
    onTouchInput({ steer: shaped });
  };

  const handleJoyMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPointerId.current !== e.pointerId) return;
    e.stopPropagation();
    applyJoyMove(e.clientX, e.clientY);
  };

  const handleJoyUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPointerId.current !== e.pointerId) return;
    e.stopPropagation();
    joyPointerId.current = null;
    setJoyActive(false);
    setKnobOffset({ x: 0, y: 0 });
    onTouchInput({ steer: 0 });
  };

  const handleCamDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (camPointerId.current !== null) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    camPointerId.current = e.pointerId;
    camLast.current = { x: e.clientX, y: e.clientY };
    onCameraDragState(true);
  };

  const handleCamMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (camPointerId.current !== e.pointerId) return;
    const dx = e.clientX - camLast.current.x;
    const dy = e.clientY - camLast.current.y;
    camLast.current = { x: e.clientX, y: e.clientY };
    const sens = 0.0052 * settings.touchSensitivity;
    const dirY = settings.invertTouchY ? -1 : 1;
    onCameraLook(dx * sens, dy * sens * dirY);
  };

  const handleCamUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (camPointerId.current !== e.pointerId) return;
    camPointerId.current = null;
    onCameraDragState(false);
  };

  const gasSize = Math.round(68 * scale);
  const brkSize = Math.round(58 * scale);
  const auxSize = Math.round(50 * scale);
  const miniSize = Math.max(40, Math.round(42 * scale));

  const gasBtn = (
    <button
      key="gas"
      type="button"
      aria-label="Accelerate"
      style={{ width: gasSize, height: gasSize }}
      {...makeBtnHandlers('throttle')}
      className={`touch-none-surface flex flex-col items-center justify-center rounded-full border-2 font-display text-xs font-bold tracking-wider transition-transform ${
        pressed.throttle
          ? 'scale-95 border-amber-300 bg-amber-500 text-slate-950'
          : 'border-amber-400/75 bg-[#090b0f]/75 text-amber-300'
      }`}
    >
      <span>GAS</span>
    </button>
  );

  const brkBtn = (
    <button
      key="brk"
      type="button"
      aria-label="Brake or Reverse"
      style={{ width: brkSize, height: brkSize }}
      {...makeBtnHandlers('brake')}
      className={`touch-none-surface flex flex-col items-center justify-center rounded-full border-2 font-display text-[11px] font-bold tracking-wider transition-transform ${
        pressed.brake
          ? 'scale-95 border-red-300 bg-red-500 text-white'
          : 'border-red-400/70 bg-[#090b0f]/75 text-red-300'
      }`}
    >
      <span>BRK</span>
    </button>
  );

  return (
    <div
      className="pointer-events-none fixed inset-0 z-25 select-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Right-side invisible touch camera look drag zone (sits cleanly behind buttons) */}
      <div
        aria-label="Camera look area"
        data-testid="touch-camera-pad"
        onPointerDown={handleCamDown}
        onPointerMove={handleCamMove}
        onPointerUp={handleCamUp}
        onPointerCancel={handleCamUp}
        className="touch-none-surface pointer-events-auto fixed top-14 right-0 bottom-0 left-[42%]"
      />

      {/* Active Controls Row */}
      <div
        className={`fixed ${padInset} flex items-end justify-between`}
        style={{ opacity }}
      >
        {/* Left: Virtual Steering Joystick + quick utility pills */}
        <div className="pointer-events-auto flex flex-col items-start gap-2">
          <div className="flex items-center gap-1.5">
            {gyroActive && (
              <button
                type="button"
                onClick={onCalibrateGyro}
                aria-label="Calibrate gyroscope center"
                className="flex items-center gap-1 border border-cyan-400/60 bg-[#090b0f]/80 px-2 py-1 text-[10px] font-semibold tracking-wider text-cyan-300 active:bg-cyan-500 active:text-slate-950"
              >
                <Smartphone className="h-3 w-3" />
                RECENTER
              </button>
            )}
            <button
              type="button"
              onClick={onResetCar}
              aria-label="Reset car to track"
              style={{ width: miniSize, height: miniSize }}
              className="flex items-center justify-center rounded-full border border-white/25 bg-[#090b0f]/75 text-slate-200 active:border-amber-400 active:text-white"
            >
              <Compass className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onCycleCamera}
              aria-label="Switch camera view"
              style={{ width: miniSize, height: miniSize }}
              className="flex items-center justify-center rounded-full border border-white/25 bg-[#090b0f]/75 text-slate-200 active:border-amber-400 active:text-white"
            >
              <Camera className="h-4 w-4" />
            </button>
          </div>

          <div
            data-testid="virtual-joystick"
            onPointerDown={handleJoyDown}
            onPointerMove={handleJoyMove}
            onPointerUp={handleJoyUp}
            onPointerCancel={handleJoyUp}
            style={{ width: joySize, height: joySize }}
            className={`touch-none-surface relative flex items-center justify-center rounded-full border-2 bg-[#090b0f]/58 transition-colors ${
              joyActive ? 'border-amber-400' : 'border-white/28'
            }`}
            aria-label="Virtual steering joystick"
          >
            {/* Subtle directional ticks */}
            <div className="pointer-events-none absolute left-2 text-[11px] font-bold text-white/40">‹</div>
            <div className="pointer-events-none absolute right-2 text-[11px] font-bold text-white/40">›</div>
            <div className="pointer-events-none h-10 w-10 rounded-full border border-dashed border-white/15" />
            {/* Movable thumb knob */}
            <div
              style={{
                width: knobSize,
                height: knobSize,
                transform: `translate(${knobOffset.x}px, ${knobOffset.y}px)`,
              }}
              className={`pointer-events-none rounded-full border-2 shadow-lg transition-colors ${
                joyActive
                  ? 'border-amber-200 bg-amber-500/85'
                  : 'border-white/50 bg-white/25'
              }`}
            />
          </div>
        </div>

        {/* Right: Ergonomic Action & Pedal Cluster (stacks above SpeedCluster in portrait, flanks left in landscape) */}
        <div
          className="pointer-events-auto flex flex-col items-end gap-1.5 sm:gap-2"
          style={
            isPortrait
              ? { marginBottom: '7.6rem', marginRight: 0 }
              : {
                  marginRight:
                    settings.layoutPreset === 'compact' || isTightLandscape ? '9.8rem' : '11.2rem',
                }
          }
        >
          {/* Secondary Action Row: Drift (Handbrake) & Turbo (Nitro) */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Handbrake Drift"
              style={{ width: auxSize, height: auxSize }}
              {...makeBtnHandlers('handbrake')}
              className={`touch-none-surface flex flex-col items-center justify-center rounded-full border-2 font-display text-[9px] font-bold tracking-wider transition-transform ${
                pressed.handbrake
                  ? 'scale-95 border-rose-300 bg-rose-500 text-white'
                  : 'border-rose-400/75 bg-[#090b0f]/75 text-rose-300'
              }`}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>DRIFT</span>
            </button>
            <button
              type="button"
              aria-label="Turbo Boost"
              style={{ width: auxSize, height: auxSize }}
              {...makeBtnHandlers('boost')}
              className={`touch-none-surface flex flex-col items-center justify-center rounded-full border-2 font-display text-[9px] font-bold tracking-wider transition-transform ${
                pressed.boost
                  ? 'scale-95 border-cyan-200 bg-cyan-400 text-slate-950'
                  : 'border-cyan-400/75 bg-[#090b0f]/75 text-cyan-300'
              }`}
            >
              <Flame className="h-3.5 w-3.5" />
              <span>TURBO</span>
            </button>
          </div>

          {/* Primary Pedal Row: Brake & Gas (swappable in Settings) */}
          <div className="flex items-end gap-2.5">
            {settings.swapPedals ? [gasBtn, brkBtn] : [brkBtn, gasBtn]}
          </div>
        </div>
      </div>
    </div>
  );
}
