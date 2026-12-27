import { useState } from 'react';
import { Download, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => {
          install().catch(() => {});
        }}
        className={`flex items-center gap-1.5 whitespace-nowrap border border-emerald-400/60 bg-emerald-500/20 font-display font-semibold tracking-wider text-emerald-200 transition-colors hover:border-emerald-300 hover:bg-emerald-500 hover:text-slate-950 ${
          compact ? 'px-2.5 py-1 text-[10px] sm:text-[11px]' : 'px-3 py-2 text-xs sm:px-4 sm:py-2.5 sm:text-sm'
        }`}
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span>Install</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`flex items-center gap-1.5 whitespace-nowrap border border-emerald-400/50 bg-black/55 font-display font-semibold tracking-wider text-emerald-200 transition-colors hover:border-emerald-300 hover:text-white ${
            compact ? 'px-2.5 py-1 text-[10px] sm:text-[11px]' : 'px-3 py-2 text-xs sm:px-4 sm:py-2.5 sm:text-sm'
          }`}
        >
          <Download className="h-3.5 w-3.5 shrink-0" />
          <span>Install</span>
        </button>

        {showIOSGuide && (
          <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
            <div className="w-full max-w-sm border border-white/20 bg-[#0d1118] p-5 text-left">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold tracking-wider text-white">
                  INSTALL ON IPHONE / IPAD
                </h3>
                <button
                  type="button"
                  aria-label="Close install guide"
                  onClick={() => setShowIOSGuide(false)}
                  className="flex h-7 w-7 items-center justify-center border border-white/15 text-slate-300 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-slate-300">
                1. Tap the <strong className="text-white">Share</strong> button in Safari.<br />
                2. Scroll down and tap <strong className="text-white">Add to Home Screen</strong>.<br />
                3. Launch Apex Line fullscreen from your home screen.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 w-full bg-amber-500 py-2 font-display text-xs font-bold tracking-wider text-slate-950 hover:bg-amber-400"
              >
                Got It
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
