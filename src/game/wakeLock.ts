/**
 * Safe Screen Wake Lock manager to keep mobile screens awake during active racing.
 * Automatically re-acquires after tab/app visibility returns and silently no-ops where unsupported.
 */
interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener: (type: 'release', listener: () => void) => void;
}

let sentinel: WakeLockSentinelLike | null = null;
let wanted = false;

async function requestLock(): Promise<void> {
  if (!wanted || typeof navigator === 'undefined') return;
  const wakeLock = (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> } }).wakeLock;
  if (!wakeLock || (sentinel && !sentinel.released)) return;
  try {
    const next = await wakeLock.request('screen');
    sentinel = next;
    next.addEventListener('release', () => {
      if (sentinel === next) sentinel = null;
    });
  } catch {
    // Expected if battery saver is active or browser denies wake lock
  }
}

export function setWakeLockWanted(active: boolean): void {
  wanted = active;
  if (active) {
    requestLock().catch(() => {});
  } else if (sentinel) {
    const current = sentinel;
    sentinel = null;
    current.release().catch(() => {});
  }
}

export function bindWakeLockVisibility(): () => void {
  if (typeof document === 'undefined') return () => {};
  const onVis = () => {
    if (!document.hidden && wanted) {
      requestLock().catch(() => {});
    }
  };
  document.addEventListener('visibilitychange', onVis);
  return () => {
    document.removeEventListener('visibilitychange', onVis);
    setWakeLockWanted(false);
  };
}
