import { CarFront, Maximize2, Minimize2, Play, Settings, Trophy, Zap } from 'lucide-react';
import { CarPreset, GameMode } from '../game/types';

interface TitleScreenProps {
  selectedCar: CarPreset;
  carLabelOverride?: string;
  bestScore: number;
  isFullscreen: boolean;
  canFullscreen: boolean;
  onToggleFullscreen: () => void;
  onStartMode: (mode: GameMode) => void;
  onOpenGarage: () => void;
  onOpenSettings: () => void;
}

export function TitleScreen({
  selectedCar,
  carLabelOverride,
  bestScore,
  isFullscreen,
  canFullscreen,
  onToggleFullscreen,
  onStartMode,
  onOpenGarage,
  onOpenSettings,
}: TitleScreenProps) {
  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between safe-title-pad overflow-hidden">
      {/* Top Row: Bespoke SVG Motorsport Title Lockup + Best Score & Fullscreen */}
      <div className="flex items-start justify-between gap-3">
        <div className="pointer-events-auto max-w-md hud-scale-compact origin-top-left">
          <div className="inline-block">
            <svg
              viewBox="0 0 430 112"
              className="w-[230px] sm:w-[320px] lg:w-[410px] h-auto drop-shadow-[0_6px_18px_rgba(0,0,0,0.65)]"
              role="img"
              aria-label="DRIFT RACING 3D"
            >
              <polygon points="18,8 424,8 400,76 4,76" fill="#0b0d12" fillOpacity="0.9" />
              <polygon points="18,8 56,8 32,76 4,76" fill="#dc2626" />
              <g fill="#f8fafc">
                <rect x="24" y="14" width="9" height="9" transform="skewX(-18)" />
                <rect x="42" y="14" width="9" height="9" transform="skewX(-18)" />
                <rect x="33" y="25" width="9" height="9" transform="skewX(-18)" />
                <rect x="24" y="36" width="9" height="9" transform="skewX(-18)" />
                <rect x="42" y="36" width="9" height="9" transform="skewX(-18)" />
                <rect x="33" y="47" width="9" height="9" transform="skewX(-18)" />
                <rect x="24" y="58" width="9" height="9" transform="skewX(-18)" />
              </g>
              <text
                x="68"
                y="54"
                fill="#ffffff"
                fontFamily="Oxanium, sans-serif"
                fontWeight="800"
                fontStyle="italic"
                fontSize="44"
                letterSpacing="1.5"
              >
                DRIFT RACING
              </text>
              <polygon points="62,79 276,79 268,104 54,104" fill="#dc2626" />
              <text
                x="82"
                y="97"
                fill="#ffffff"
                fontFamily="Oxanium, sans-serif"
                fontWeight="700"
                fontStyle="italic"
                fontSize="16"
                letterSpacing="3.5"
              >
                3D CIRCUIT SIM
              </text>
            </svg>
          </div>
          <p className="mt-1 text-xs sm:text-sm font-medium text-white/90 drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]">
            {carLabelOverride || selectedCar.name} · Technical 1.2 km Circuit
          </p>
        </div>

        <div className="pointer-events-auto flex items-start gap-2 shrink-0 hud-scale-compact origin-top-right">
          {bestScore > 0 && (
            <div className="hud-panel px-3 py-1.5 sm:px-4 sm:py-2 rounded-lg text-right">
              <div className="text-[9px] sm:text-[10px] font-semibold uppercase tracking-widest text-white/60">
                Best Drift
              </div>
              <div className="font-display text-lg sm:text-2xl font-bold text-amber-400 tabular-nums leading-tight">
                {bestScore.toLocaleString()}
              </div>
            </div>
          )}

          {canFullscreen && (
            <button
              type="button"
              onClick={onToggleFullscreen}
              title={isFullscreen ? 'Exit Fullscreen' : 'Landscape Fullscreen'}
              className="touch-control-btn hud-panel hover:border-white/40 text-white h-10 w-10 sm:h-11 sm:w-11 rounded-lg flex items-center justify-center cursor-pointer"
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter landscape fullscreen'}
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4 sm:w-5 sm:h-5" /> : <Maximize2 className="w-4 h-4 sm:w-5 sm:h-5" />}
            </button>
          )}
        </div>
      </div>

      {/* Bottom Row: Primary Menu Actions + single flat control hint */}
      <div className="flex flex-col gap-2.5 sm:gap-3.5 hud-scale-compact origin-bottom-left">
        <div className="pointer-events-auto flex flex-wrap items-center gap-2 sm:gap-2.5">
          <button
            type="button"
            onClick={() => onStartMode('challenge')}
            className="touch-control-btn racing-slant group flex items-center justify-center gap-2 bg-red-600 hover:bg-red-500 active:scale-[0.98] text-white px-6 py-2.5 sm:px-7 sm:py-3.5 rounded-md font-display text-sm sm:text-lg font-bold tracking-wider transition-all shadow-[0_6px_22px_rgba(220,38,38,0.45)] cursor-pointer whitespace-nowrap shrink-0"
          >
            <span className="racing-unslant flex items-center gap-2">
              <Play className="w-4 h-4 sm:w-5 sm:h-5 fill-current" />
              PLAY
            </span>
          </button>

          <button
            type="button"
            onClick={() => onStartMode('free')}
            className="touch-control-btn hud-panel hover:border-white/35 active:scale-[0.98] text-white px-4 py-2.5 sm:px-5 sm:py-3.5 rounded-md font-display text-xs sm:text-base font-semibold tracking-wider transition-all cursor-pointer flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0"
          >
            <Zap className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-400" />
            Free Drive
          </button>

          <button
            type="button"
            onClick={() => onStartMode('challenge')}
            className="touch-control-btn hud-panel hover:border-red-400/60 active:scale-[0.98] text-white px-4 py-2.5 sm:px-5 sm:py-3.5 rounded-md font-display text-xs sm:text-base font-semibold tracking-wider transition-all cursor-pointer flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0"
          >
            <Trophy className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-red-400" />
            Drift Challenge
          </button>

          <button
            type="button"
            onClick={onOpenGarage}
            className="touch-control-btn hud-panel hover:border-white/35 active:scale-[0.98] text-white px-4 py-2.5 sm:px-5 sm:py-3.5 rounded-md font-display text-xs sm:text-base font-semibold tracking-wider transition-all cursor-pointer flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0"
          >
            <CarFront className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-white/80" />
            Vehicles
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            className="touch-control-btn hud-panel hover:border-white/35 active:scale-[0.98] text-white px-3.5 py-2.5 sm:px-4 sm:py-3.5 rounded-md font-display text-xs sm:text-base font-semibold tracking-wider transition-all cursor-pointer flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0"
          >
            <Settings className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-white/80" />
            Settings
          </button>
        </div>

        <div className="text-[10px] sm:text-xs text-white/80 font-medium tracking-wide drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]">
          WASD / Arrows Drive · Space Handbrake · C Camera · R Reset · Esc Pause · Landscape Touch Ready
        </div>
      </div>
    </div>
  );
}
