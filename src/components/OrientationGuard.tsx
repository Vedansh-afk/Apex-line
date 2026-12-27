import { useEffect, useState } from 'react';
import { RotateCw } from 'lucide-react';
import { detectMobileDevice, tryLockLandscape } from '../game/settings';

/**
 * Prompts mobile users held in portrait orientation to rotate to landscape.
 * Attempts Screen Orientation Lock + Fullscreen on button tap where supported,
 * while providing a dismiss option so browsers that restrict lock remain playable.
 */
export function OrientationGuard() {
  const [isPortraitMobile, setIsPortraitMobile] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const check = () => {
      const mobile = detectMobileDevice() || window.innerWidth <= 560;
      const portrait = window.innerHeight > window.innerWidth * 1.05;
      setIsPortraitMobile(mobile && portrait);
      if (!portrait) {
        setDismissed(false);
      }
    };
    check();
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', check);
    return () => {
      window.removeEventListener('resize', check);
      window.removeEventListener('orientationchange', check);
    };
  }, []);

  if (!isPortraitMobile || dismissed) return null;

  return (
    <div
      role="dialog"
      aria-label="Rotate device to landscape"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#090b0f] p-6 text-center"
      style={{
        backgroundImage:
          'radial-gradient(circle at 50% 42%, rgba(245,158,11,0.12) 0%, rgba(9,11,15,0) 60%)',
      }}
    >
      <div className="mb-4 flex h-16 w-16 items-center justify-center border border-amber-500/60 bg-amber-500/12 text-amber-400">
        <RotateCw className="h-8 w-8 animate-spin" style={{ animationDuration: '3.2s' }} />
      </div>
      <h2 className="font-display text-2xl font-bold tracking-wider text-white">
        ROTATE TO LANDSCAPE
      </h2>
      <p className="mt-2 max-w-xs text-xs leading-relaxed text-slate-300">
        Apex Line is built for landscape racing with wider sightlines, steering joystick, and comfortable thumb controls.
      </p>
      <div className="mt-5 flex flex-col gap-2">
        <button
          type="button"
          onClick={async () => {
            await tryLockLandscape(true);
          }}
          className="font-display bg-amber-500 px-6 py-2.5 text-xs font-bold tracking-wider text-slate-950 hover:bg-amber-400"
        >
          Switch to Landscape
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          className="border border-white/15 px-5 py-2 text-[11px] font-semibold text-slate-400 hover:text-white"
        >
          Continue in Portrait
        </button>
      </div>
    </div>
  );
}
