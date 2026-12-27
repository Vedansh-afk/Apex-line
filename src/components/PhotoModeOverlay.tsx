import { useRef, useState } from 'react';
import { Aperture, Camera, Download, Eye, EyeOff, Image as ImageIcon, X } from 'lucide-react';

export type PhotoPreset = 'hero' | 'wheel' | 'rear' | 'top' | 'profile';

interface CapturedShot {
  id: string;
  url: string;
  filterLabel: string;
  timestamp: string;
}

interface PhotoModeOverlayProps {
  onOrbit: (dx: number, dy: number, dz: number) => void;
  onPreset: (preset: PhotoPreset) => void;
  onParamsChange: (params: { dist?: number; height?: number; fov?: number; exposure?: number }) => void;
  onCapture: (cssFilter: string) => string;
  onClose: () => void;
}

const PRESETS: Array<{ id: PhotoPreset; label: string }> = [
  { id: 'hero', label: 'Hero 3/4' },
  { id: 'wheel', label: 'Low Wheel' },
  { id: 'rear', label: 'Rear Wing' },
  { id: 'top', label: 'Aero Top' },
  { id: 'profile', label: 'Side Profile' },
];

const FILTERS: Array<{ id: string; label: string; css: string }> = [
  { id: 'natural', label: 'Natural', css: 'none' },
  { id: 'vivid', label: 'Forza Vivid', css: 'contrast(1.12) saturate(1.24)' },
  { id: 'golden', label: 'Golden Hour', css: 'sepia(0.22) saturate(1.3) contrast(1.08) brightness(1.04)' },
  { id: 'cinema', label: 'Cinema Cool', css: 'contrast(1.16) saturate(0.92) hue-rotate(-6deg)' },
  { id: 'noir', label: 'Noir', css: 'grayscale(1) contrast(1.28) brightness(1.02)' },
];

export function PhotoModeOverlay({
  onOrbit,
  onPreset,
  onParamsChange,
  onCapture,
  onClose,
}: PhotoModeOverlayProps) {
  const draggingRef = useRef(false);
  const lastRef = useRef({ x: 0, y: 0 });
  const [preset, setPreset] = useState<PhotoPreset>('hero');
  const [filterId, setFilterId] = useState('natural');
  const [dist, setDist] = useState(5.8);
  const [height, setHeight] = useState(0.82);
  const [fov, setFov] = useState(40);
  const [exposure, setExposure] = useState(1.08);
  const [hideUi, setHideUi] = useState(false);
  const [flash, setFlash] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [shots, setShots] = useState<CapturedShot[]>([]);
  const [previewShot, setPreviewShot] = useState<CapturedShot | null>(null);

  const activeFilter = FILTERS.find((f) => f.id === filterId) || FILTERS[0];

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, input, label')) return;
    draggingRef.current = true;
    lastRef.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const dx = e.clientX - lastRef.current.x;
    const dy = e.clientY - lastRef.current.y;
    lastRef.current = { x: e.clientX, y: e.clientY };
    onOrbit(dx, dy, 0);
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const nextDist = Math.max(2.4, Math.min(15.0, dist + e.deltaY * 0.0045));
    setDist(nextDist);
    onOrbit(0, 0, e.deltaY);
  };

  const handleSelectPreset = (p: PhotoPreset) => {
    setPreset(p);
    onPreset(p);
    if (p === 'hero') { setDist(5.8); setHeight(0.82); setFov(40); }
    else if (p === 'wheel') { setDist(3.1); setHeight(0.45); setFov(36); }
    else if (p === 'rear') { setDist(5.1); setHeight(0.88); setFov(42); }
    else if (p === 'top') { setDist(7.4); setHeight(0.72); setFov(38); }
    else if (p === 'profile') { setDist(6.4); setHeight(0.78); setFov(34); }
  };

  const triggerSnap = () => {
    setFlash(true);
    window.setTimeout(() => setFlash(false), 180);
    const dataUrl = onCapture(activeFilter.css);
    const shot: CapturedShot = {
      id: `${Date.now()}`,
      url: dataUrl,
      filterLabel: activeFilter.label,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    };
    setShots((prev) => [shot, ...prev].slice(0, 12));

    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `apex-line-photo-${Date.now()}.png`;
    link.click();
  };

  return (
    <div
      className="fixed inset-0 z-40 cursor-grab select-none active:cursor-grabbing"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onWheel={handleWheel}
      style={activeFilter.css !== 'none' ? { boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.06)' } : undefined}
    >
      {/* Subtle shutter flash */}
      {flash && <div className="pointer-events-none fixed inset-0 z-50 bg-white/80 transition-opacity duration-150" />}

      {/* Viewfinder framing rule-of-thirds guides (hidden when UI hidden) */}
      {!hideUi && (
        <div className="pointer-events-none fixed inset-0">
          <div className="absolute inset-x-0 top-1/3 h-px bg-white/10" />
          <div className="absolute inset-x-0 top-2/3 h-px bg-white/10" />
          <div className="absolute inset-y-0 left-1/3 w-px bg-white/10" />
          <div className="absolute inset-y-0 left-2/3 w-px bg-white/10" />
        </div>
      )}

      {/* Top Bar */}
      <div className="pointer-events-none fixed inset-x-0 top-0 flex items-center justify-between p-5">
        {!hideUi ? (
          <div className="pointer-events-auto flex items-center gap-3 border border-white/15 bg-[#090b0f]/86 px-4 py-2">
            <Aperture className="h-4 w-4 text-amber-400" />
            <span className="font-display text-base font-bold tracking-wider text-white">PHOTO STUDIO</span>
            <span className="text-[11px] text-slate-400">Drag to orbit · Scroll to zoom</span>
          </div>
        ) : <div />}

        <div className="pointer-events-auto flex items-center gap-2">
          {shots.length > 0 && !hideUi && (
            <button
              type="button"
              onClick={() => setGalleryOpen((o) => !o)}
              className="flex h-9 items-center gap-1.5 border border-white/20 bg-[#090b0f]/86 px-3 text-xs font-semibold text-slate-200 hover:border-amber-500"
            >
              <ImageIcon className="h-3.5 w-3.5 text-amber-400" />
              Gallery ({shots.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => setHideUi((h) => !h)}
            title="Toggle UI"
            className="flex h-9 w-9 items-center justify-center border border-white/20 bg-[#090b0f]/86 text-slate-200 hover:border-amber-500"
          >
            {hideUi ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
          </button>
          <button
            type="button"
            aria-label="Exit photo mode"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center border border-white/20 bg-[#090b0f]/86 text-slate-200 hover:border-white/50 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Bottom Studio Control Dock */}
      {!hideUi && (
        <div className="pointer-events-auto fixed inset-x-0 bottom-5 mx-auto w-[min(920px,95vw)] border border-white/15 bg-[#090b0f]/90 p-4 text-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectPreset(p.id)}
                  className={`border px-3 py-1.5 text-xs font-semibold ${
                    preset === p.id
                      ? 'border-amber-500 bg-amber-500 text-slate-950'
                      : 'border-white/15 text-slate-300 hover:border-white/40'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={triggerSnap}
              className="flex items-center gap-2 bg-amber-500 px-5 py-2 text-xs font-bold tracking-wider text-slate-950 hover:bg-amber-400"
            >
              <Camera className="h-4 w-4" />
              SNAP PHOTO
            </button>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="grid grid-cols-2 gap-x-5 gap-y-2.5">
              <label className="flex flex-col gap-1 text-[11px] text-slate-300">
                <span className="flex justify-between">
                  <span>Zoom Distance</span>
                  <span className="font-mono tabular-nums">{dist.toFixed(1)}m</span>
                </span>
                <input
                  type="range"
                  min={2.4}
                  max={14}
                  step={0.1}
                  value={dist}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setDist(v);
                    onParamsChange({ dist: v });
                  }}
                  className="apex-slider w-full"
                />
              </label>

              <label className="flex flex-col gap-1 text-[11px] text-slate-300">
                <span className="flex justify-between">
                  <span>Target Height</span>
                  <span className="font-mono tabular-nums">{height.toFixed(2)}m</span>
                </span>
                <input
                  type="range"
                  min={0.35}
                  max={2.1}
                  step={0.05}
                  value={height}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setHeight(v);
                    onParamsChange({ height: v });
                  }}
                  className="apex-slider w-full"
                />
              </label>

              <label className="flex flex-col gap-1 text-[11px] text-slate-300">
                <span className="flex justify-between">
                  <span>Lens FOV</span>
                  <span className="font-mono tabular-nums">{fov}°</span>
                </span>
                <input
                  type="range"
                  min={24}
                  max={72}
                  step={1}
                  value={fov}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setFov(v);
                    onParamsChange({ fov: v });
                  }}
                  className="apex-slider w-full"
                />
              </label>

              <label className="flex flex-col gap-1 text-[11px] text-slate-300">
                <span className="flex justify-between">
                  <span>Exposure</span>
                  <span className="font-mono tabular-nums">{exposure.toFixed(2)}</span>
                </span>
                <input
                  type="range"
                  min={0.65}
                  max={1.65}
                  step={0.05}
                  value={exposure}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setExposure(v);
                    onParamsChange({ exposure: v });
                  }}
                  className="apex-slider w-full"
                />
              </label>
            </div>

            <div>
              <div className="mb-1.5 text-[11px] font-semibold tracking-wider text-slate-400">COLOR GRADE FILTER</div>
              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
                {FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilterId(f.id)}
                    className={`border px-2 py-2 text-[11px] font-semibold ${
                      filterId === f.id
                        ? 'border-amber-500 bg-amber-500/20 text-white'
                        : 'border-white/15 text-slate-300 hover:border-white/40'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              {galleryOpen && shots.length > 0 && (
                <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                  {shots.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setPreviewShot(s)}
                      className="group relative h-14 w-24 shrink-0 overflow-hidden border border-white/20 hover:border-amber-500"
                    >
                      <img src={s.url} alt={`Captured ${s.filterLabel}`} className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Photo Preview Modal */}
      {previewShot && (
        <div
          className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/88 p-6"
          onClick={() => setPreviewShot(null)}
        >
          <div className="max-w-4xl border border-white/20 bg-[#0d1118] p-3" onClick={(e) => e.stopPropagation()}>
            <img src={previewShot.url} alt="Photo preview" className="max-h-[75vh] w-auto object-contain" />
            <div className="mt-3 flex items-center justify-between text-xs text-slate-300">
              <span>{previewShot.filterLabel} · {previewShot.timestamp}</span>
              <div className="flex gap-2">
                <a
                  href={previewShot.url}
                  download={`apex-line-photo-${previewShot.id}.png`}
                  className="inline-flex items-center gap-1.5 bg-amber-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-amber-400"
                >
                  <Download className="h-3.5 w-3.5" /> Save PNG
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewShot(null)}
                  className="border border-white/20 px-3 py-1.5 hover:border-white/50"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
