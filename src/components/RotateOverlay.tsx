import { Maximize2, Smartphone } from 'lucide-react';

interface RotateOverlayProps {
  canFullscreen: boolean;
  onEnterLandscapeFullscreen: () => void;
}

export function RotateOverlay({ canFullscreen, onEnterLandscapeFullscreen }: RotateOverlayProps) {
  return (
    <div
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-[#0b0d10] px-6 text-center safe-viewport-pad"
      role="dialog"
      aria-modal="true"
      aria-label="Rotate your phone to landscape"
    >
      <div className="relative flex items-center justify-center w-28 h-28 rounded-2xl bg-white/[0.04] border border-white/10">
        <Smartphone className="w-14 h-14 text-red-500 animate-rotate-phone" strokeWidth={1.75} />
      </div>

      <h1 className="mt-6 font-display text-2xl sm:text-3xl font-extrabold italic tracking-wider text-white uppercase max-w-xs leading-tight">
        Rotate Your Phone To Landscape
      </h1>
      <p className="mt-2.5 text-sm text-white/65 max-w-xs leading-relaxed">
        DRIFT RACING 3D is designed for 16:9 widescreen gameplay with left/right steering and pedal controls.
      </p>

      {canFullscreen && (
        <button
          type="button"
          onClick={onEnterLandscapeFullscreen}
          className="mt-7 flex items-center gap-2.5 bg-red-600 hover:bg-red-500 active:scale-[0.98] text-white px-6 py-3.5 rounded-lg font-display text-sm font-bold tracking-wider uppercase cursor-pointer shadow-[0_6px_22px_rgba(220,38,38,0.4)]"
        >
          <Maximize2 className="w-4 h-4" />
          Landscape Fullscreen
        </button>
      )}
    </div>
  );
}
