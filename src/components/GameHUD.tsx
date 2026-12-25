import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Maximize2,
  Minimize2,
  Pause,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { GameMode, HudTelemetry, InputState, TrackMinimapData } from '../game/types';

interface GameHUDProps {
  telemetry: HudTelemetry;
  mode: GameMode;
  minimap: TrackMinimapData | null;
  audioMuted: boolean;
  isFullscreen: boolean;
  canFullscreen: boolean;
  showTouchControls: boolean;
  onPause: () => void;
  onReset: () => void;
  onCameraSwitch: () => void;
  onOrbitDrag: (deltaYawRad: number, deltaPitchRad: number) => void;
  onOrbitZoom: (deltaDist: number) => void;
  onResetCamera: () => void;
  onToggleMute: () => void;
  onToggleFullscreen: () => void;
  onTouchControl: (control: keyof InputState, pressed: boolean) => void;
}

function formatTime(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = Math.floor(s % 60);
  const tenths = Math.floor((s * 10) % 10);
  return `${mins}:${String(rem).padStart(2, '0')}.${tenths}`;
}

export function GameHUD({
  telemetry,
  mode,
  minimap,
  audioMuted,
  isFullscreen,
  canFullscreen,
  showTouchControls,
  onPause,
  onReset,
  onCameraSwitch,
  onOrbitDrag,
  onOrbitZoom,
  onResetCamera,
  onToggleMute,
  onToggleFullscreen,
  onTouchControl,
}: GameHUDProps) {
  const isOrbitMode = telemetry.cameraMode === 'orbit';
  const [handbrakeHeldLocal, setHandbrakeHeldLocal] = useState(false);

  // Multi-touch pointer tracking strictly isolated to the Free-Look gesture layer (z-10)
  const orbitPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const prevPinchDistRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isOrbitMode) {
      orbitPointersRef.current.clear();
      prevPinchDistRef.current = null;
    }
  }, [isOrbitMode]);

  useEffect(() => {
    const releaseLocal = () => setHandbrakeHeldLocal(false);
    const onVis = () => {
      if (document.hidden) {
        setHandbrakeHeldLocal(false);
        orbitPointersRef.current.clear();
        prevPinchDistRef.current = null;
      }
    };
    window.addEventListener('blur', releaseLocal);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('blur', releaseLocal);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  const getPinchDistance = (map: Map<number, { x: number; y: number }>): number | null => {
    if (map.size < 2) return null;
    const pts = Array.from(map.values());
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  };

  const handleOrbitPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isOrbitMode) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if unsupported
    }
    orbitPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    prevPinchDistRef.current = getPinchDistance(orbitPointersRef.current);
  };

  const handleOrbitPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isOrbitMode) return;
    const prev = orbitPointersRef.current.get(e.pointerId);
    if (!prev) return;
    e.preventDefault();
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    orbitPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (orbitPointersRef.current.size === 1) {
      onOrbitDrag(dx * 0.0065, dy * 0.0055);
    } else if (orbitPointersRef.current.size >= 2) {
      const nextDist = getPinchDistance(orbitPointersRef.current);
      if (nextDist !== null && prevPinchDistRef.current !== null) {
        onOrbitZoom((prevPinchDistRef.current - nextDist) * 0.028);
      }
      prevPinchDistRef.current = nextDist;
    }
  };

  const handleOrbitPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    orbitPointersRef.current.delete(e.pointerId);
    prevPinchDistRef.current = getPinchDistance(orbitPointersRef.current);
  };

  const handleOrbitWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!isOrbitMode) return;
    onOrbitZoom(e.deltaY * 0.006);
  };

  const rpmRatio = Math.min(1, Math.max(0, telemetry.rpm / telemetry.maxRpm));
  const isRedline = rpmRatio > 0.84;

  // Radial SVG tachometer arc math (240° sweep)
  const r = 48;
  const circ = 2 * Math.PI * r;
  const arcLen = circ * (240 / 360);
  const fillLen = arcLen * rpmRatio;

  const gearLabel = telemetry.gear === -1 ? 'R' : telemetry.gear === 0 ? 'N' : String(telemetry.gear);

  // Minimap SVG polyline path
  const polylinePoints = minimap
    ? minimap.points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
    : '';

  const bindTouch = (control: keyof InputState) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore if pointer capture unsupported
      }
      if (control === 'handbrake') setHandbrakeHeldLocal(true);
      onTouchControl(control, true);
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      if (control === 'handbrake') setHandbrakeHeldLocal(false);
      onTouchControl(control, false);
    },
    onPointerCancel: () => {
      if (control === 'handbrake') setHandbrakeHeldLocal(false);
      onTouchControl(control, false);
    },
    onLostPointerCapture: () => {
      if (control === 'handbrake') setHandbrakeHeldLocal(false);
      onTouchControl(control, false);
    },
    onContextMenu: (e: React.MouseEvent<HTMLButtonElement>) => e.preventDefault(),
  });

  const handbrakePressed = handbrakeHeldLocal || telemetry.handbrakeActive;
  const camLabel = isOrbitMode ? 'Free Look' : 'Chase';

  return (
    <>
      {/* Isolated Free-Look Orbit Gesture Layer (sits behind z-20 driving HUD so buttons never orbit) */}
      {isOrbitMode && (
        <div
          className="fixed inset-0 z-10 touch-none cursor-grab active:cursor-grabbing"
          onPointerDown={handleOrbitPointerDown}
          onPointerMove={handleOrbitPointerMove}
          onPointerUp={handleOrbitPointerEnd}
          onPointerCancel={handleOrbitPointerEnd}
          onLostPointerCapture={handleOrbitPointerEnd}
          onWheel={handleOrbitWheel}
          onContextMenu={(e) => e.preventDefault()}
          aria-label="Free Look Camera Drag Area"
        />
      )}

      <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between safe-viewport-pad overflow-hidden">
      {/* ================= TOP ROW: Score (left) | Warnings (center) | Lap & Controls (right) ================= */}
      <div className="relative flex items-start justify-between gap-2 w-full">
        {/* TOP LEFT: Score, Best Score & Active Drift Combo */}
        <div className="hud-scale-compact origin-top-left flex flex-col gap-1.5 min-w-[140px] sm:min-w-[185px]">
          <div className="hud-panel rounded-lg px-3 py-1.5 sm:px-3.5 sm:py-2">
            <div className="flex items-baseline justify-between gap-2.5">
              <span className="text-[9px] sm:text-[10px] font-semibold uppercase tracking-widest text-white/60">
                Score
              </span>
              <span className="text-[9px] sm:text-[10px] font-medium text-amber-400/90 tabular-nums">
                Best {telemetry.bestScore.toLocaleString()}
              </span>
            </div>
            <div className="font-display text-xl sm:text-3xl font-extrabold text-white tabular-nums leading-none mt-0.5">
              {telemetry.totalScore.toLocaleString()}
            </div>
            {mode === 'challenge' && (
              <div className="mt-1 flex items-center gap-2">
                <div className="h-1 flex-1 bg-white/15 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-red-500 transition-transform duration-150 origin-left"
                    style={{
                      transform: `scaleX(${Math.min(1, telemetry.totalScore / telemetry.challengeTargetScore)})`,
                    }}
                  />
                </div>
                <span className="text-[9px] font-display text-white/60 tabular-nums shrink-0">
                  {telemetry.challengeTargetScore.toLocaleString()}
                </span>
              </div>
            )}
          </div>

          {/* Active Unbanked Drift Slide Panel */}
          {telemetry.currentDriftScore > 0 && (
            <div className="hud-panel-accent rounded-lg px-2.5 py-1 sm:px-3 sm:py-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-display text-base sm:text-xl font-bold text-white tabular-nums leading-tight">
                  +{telemetry.currentDriftScore.toLocaleString()}
                </span>
                <span className="font-display text-base sm:text-lg font-extrabold text-red-500 tabular-nums leading-tight">
                  ×{telemetry.comboMultiplier}
                </span>
              </div>
              <div className="mt-0.5 flex items-center justify-between text-[9px] sm:text-[10px] text-white/75 font-medium">
                <span className="tabular-nums">{telemetry.driftAngleDeg}° angle</span>
                <span>{telemetry.isDrifting ? 'Drifting' : 'Chain'}</span>
              </div>
              <div className="mt-1 h-1 w-full bg-white/15 rounded-full overflow-hidden">
                <div
                  className="h-full bg-amber-400 origin-left"
                  style={{ transform: `scaleX(${telemetry.comboTimerRatio})` }}
                />
              </div>
            </div>
          )}

          {/* Banked or Lost Popup */}
          {telemetry.lastBankedPopup && (
            <div
              key={telemetry.lastBankedPopup.id}
              className={`text-[11px] font-display font-bold tracking-wider px-2.5 py-0.5 rounded inline-block w-fit tabular-nums ${
                telemetry.lastBankedPopup.lost
                  ? 'bg-red-950/90 text-red-300 border border-red-500/40'
                  : 'bg-emerald-950/90 text-emerald-300 border border-emerald-500/40'
              }`}
            >
              {telemetry.lastBankedPopup.lost
                ? `Lost ${telemetry.lastBankedPopup.amount.toLocaleString()}`
                : `+${telemetry.lastBankedPopup.amount.toLocaleString()} Banked`}
            </div>
          )}
        </div>

        {/* TOP CENTER WARNING: Wrong Way or Off Track */}
        <div className="absolute left-1/2 -translate-x-1/2 top-0.5 flex flex-col items-center gap-1">
          {telemetry.wrongWay && (
            <div className="bg-red-600/95 text-white font-display font-extrabold text-xs sm:text-base tracking-widest px-3.5 py-1 rounded uppercase shadow-lg whitespace-nowrap">
              Wrong Way
            </div>
          )}
          {!telemetry.wrongWay && telemetry.offTrack && (
            <div className="bg-amber-600/90 text-white font-display font-bold text-[10px] sm:text-xs tracking-widest px-3 py-0.5 rounded uppercase whitespace-nowrap">
              Off Track
            </div>
          )}
        </div>

        {/* TOP RIGHT: Quick Buttons (Fullscreen, Camera, Reset, Audio, Pause), Lap/Mode & Minimap */}
        <div className="hud-scale-compact origin-top-right flex flex-col items-end gap-1.5">
          <div className="flex items-center gap-1 sm:gap-1.5 pointer-events-auto">
            {canFullscreen && (
              <button
                type="button"
                onClick={onToggleFullscreen}
                title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Landscape'}
                className="touch-control-btn hud-panel hover:border-white/40 text-white h-9 w-9 sm:h-10 sm:w-10 rounded-md flex items-center justify-center cursor-pointer"
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              >
                {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            )}
            <button
              type="button"
              onClick={onCameraSwitch}
              title="Switch Camera: Chase / Free Look (C)"
              className={`touch-control-btn h-9 sm:h-10 px-2.5 rounded-md flex items-center gap-1.5 text-xs font-display font-semibold cursor-pointer whitespace-nowrap border ${
                isOrbitMode
                  ? 'bg-sky-600/85 border-sky-300/80 text-white'
                  : 'hud-panel hover:border-white/40 text-white'
              }`}
            >
              <Camera className="w-4 h-4" />
              <span className="hidden md:inline">{camLabel}</span>
            </button>
            {isOrbitMode && (
              <button
                type="button"
                onClick={onResetCamera}
                title="Reset Free-Look Camera"
                className="touch-control-btn hud-panel hover:border-sky-300/60 text-sky-200 h-9 sm:h-10 px-2 rounded-md flex items-center gap-1 text-[11px] font-display font-semibold cursor-pointer whitespace-nowrap"
                aria-label="Reset camera"
              >
                <Crosshair className="w-4 h-4" />
                <span className="hidden lg:inline">Reset Cam</span>
              </button>
            )}
            <button
              type="button"
              onClick={onReset}
              title="Reset Vehicle (R)"
              className="touch-control-btn hud-panel hover:border-white/40 text-white h-9 w-9 sm:h-10 sm:w-10 rounded-md flex items-center justify-center cursor-pointer"
              aria-label="Reset vehicle"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onToggleMute}
              title="Toggle Audio"
              className="touch-control-btn hud-panel hover:border-white/40 text-white h-9 w-9 sm:h-10 sm:w-10 rounded-md flex items-center justify-center cursor-pointer"
              aria-label="Toggle audio"
            >
              {audioMuted ? <VolumeX className="w-4 h-4 text-red-400" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onPause}
              title="Pause (Esc)"
              className="touch-control-btn hud-panel hover:border-red-400/60 text-white h-9 w-9 sm:h-10 sm:w-10 rounded-md flex items-center justify-center cursor-pointer"
              aria-label="Pause game"
            >
              <Pause className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-start gap-1.5">
            {minimap && (
              <div className="hud-panel rounded-lg p-1 hidden sm:block">
                <svg viewBox="0 0 100 100" className="w-[74px] h-[58px] lg:w-[106px] lg:h-[82px]">
                  <polygon
                    points={polylinePoints}
                    fill="none"
                    stroke="rgba(255,255,255,0.28)"
                    strokeWidth="6.5"
                    strokeLinejoin="round"
                  />
                  <polygon
                    points={polylinePoints}
                    fill="none"
                    stroke="rgba(255,255,255,0.85)"
                    strokeWidth="2.4"
                    strokeLinejoin="round"
                  />
                  <circle
                    cx={minimap.startPoint.x}
                    cy={minimap.startPoint.y}
                    r="3.2"
                    fill="#ffffff"
                    stroke="#dc2626"
                    strokeWidth="1.5"
                  />
                  <g
                    transform={`translate(${telemetry.carNormX.toFixed(1)}, ${telemetry.carNormY.toFixed(1)}) rotate(${((-telemetry.carYawRad * 180) / Math.PI + 180).toFixed(1)})`}
                  >
                    <polygon points="0,-5 3.6,4 0,2 -3.6,4" fill="#ef4444" stroke="#ffffff" strokeWidth="1" />
                  </g>
                </svg>
              </div>
            )}

            <div className="hud-panel rounded-lg px-3 py-1.5 text-right">
              <div className="text-[9px] sm:text-[10px] font-semibold uppercase tracking-widest text-red-400 whitespace-nowrap">
                {mode === 'challenge' ? 'Drift Challenge' : 'Free Drive'}
              </div>
              <div className="flex items-baseline justify-end gap-2.5 mt-0.5">
                <div className="whitespace-nowrap">
                  <span className="text-[9px] sm:text-[10px] text-white/55 mr-1">Lap</span>
                  <span className="font-display text-base sm:text-xl font-bold text-white tabular-nums">
                    {telemetry.totalLaps > 0
                      ? `${telemetry.lap}/${telemetry.totalLaps}`
                      : `${telemetry.lap}`}
                  </span>
                </div>
                <div className="font-display text-sm sm:text-base font-semibold text-white/90 tabular-nums whitespace-nowrap">
                  {mode === 'challenge'
                    ? formatTime(telemetry.challengeTimeLeftSec)
                    : formatTime(telemetry.lapTimeSec)}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ================= BOTTOM ROW: Steering (Left) | Speedometer (Center) | Pedals (Right) ================= */}
      <div className="relative flex items-end justify-between gap-2 w-full">
        {/* BOTTOM LEFT: Steering Touch Controls */}
        <div className="hud-scale-compact origin-bottom-left flex items-end">
          {showTouchControls ? (
            <div className="pointer-events-auto flex items-center gap-2 sm:gap-2.5">
              <button
                type="button"
                className="touch-control-btn hud-panel active:bg-white/25 active:border-white/50 text-white w-[64px] h-[64px] sm:w-[74px] sm:h-[74px] rounded-xl flex items-center justify-center cursor-pointer select-none"
                aria-label="Steer Left"
                {...bindTouch('left')}
              >
                <ChevronLeft className="w-9 h-9 sm:w-10 sm:h-10" />
              </button>
              <button
                type="button"
                className="touch-control-btn hud-panel active:bg-white/25 active:border-white/50 text-white w-[64px] h-[64px] sm:w-[74px] sm:h-[74px] rounded-xl flex items-center justify-center cursor-pointer select-none"
                aria-label="Steer Right"
                {...bindTouch('right')}
              >
                <ChevronRight className="w-9 h-9 sm:w-10 sm:h-10" />
              </button>
            </div>
          ) : (
            <div className="w-2" />
          )}
        </div>

        {/* BOTTOM CENTER: Speedometer, RPM Arc & Gear Indicator */}
        <div className="absolute left-1/2 -translate-x-1/2 bottom-0 hud-scale-compact origin-bottom">
          <div className="hud-panel rounded-xl px-2.5 py-1.5 sm:px-3.5 sm:py-2 flex items-center gap-2 sm:gap-3">
            {/* Compact RPM + Gear column (left) */}
            <div className="hidden min-[520px]:flex flex-col items-end min-w-[38px]">
              <span className="text-[8px] sm:text-[9px] uppercase tracking-widest text-white/50">RPM</span>
              <span className="font-display text-xs sm:text-sm font-bold text-white tabular-nums leading-tight">
                {(telemetry.rpm / 1000).toFixed(1)}k
              </span>
            </div>

            {/* Center Radial Tachometer + KM/H + Gear */}
            <div className="relative w-[78px] h-[72px] sm:w-[96px] sm:h-[88px] shrink-0">
              <svg viewBox="0 0 120 120" className="w-full h-full">
                <g transform="rotate(150 60 60)">
                  <circle
                    cx="60"
                    cy="60"
                    r={r}
                    fill="none"
                    stroke="rgba(255,255,255,0.14)"
                    strokeWidth="9"
                    strokeDasharray={`${arcLen} ${circ}`}
                    strokeLinecap="round"
                  />
                  <circle
                    cx="60"
                    cy="60"
                    r={r}
                    fill="none"
                    stroke="rgba(239,68,68,0.48)"
                    strokeWidth="9"
                    strokeDasharray={`${arcLen * 0.16} ${circ}`}
                    strokeDashoffset={-(arcLen * 0.84)}
                    strokeLinecap="butt"
                  />
                  <circle
                    cx="60"
                    cy="60"
                    r={r}
                    fill="none"
                    stroke={isRedline ? '#ef4444' : '#f8fafc'}
                    strokeWidth="9"
                    strokeDasharray={`${fillLen} ${circ}`}
                    strokeLinecap="round"
                  />
                </g>
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center pt-0.5">
                <span className="font-display text-2xl sm:text-[28px] font-extrabold text-white tabular-nums leading-none">
                  {telemetry.speedKmh}
                </span>
                <span className="text-[8px] sm:text-[9px] font-semibold uppercase tracking-widest text-white/55 mt-0.5">
                  KM/H
                </span>
              </div>
              <div
                className={`absolute -bottom-0.5 left-1/2 -translate-x-1/2 font-display text-[11px] font-extrabold px-2 py-0.5 rounded tabular-nums leading-none ${
                  isRedline ? 'bg-red-600 text-white' : 'bg-white/15 text-amber-400'
                }`}
              >
                {gearLabel}
              </div>
            </div>

            {/* Compact Drift Angle column (right) */}
            <div className="hidden min-[520px]:flex flex-col items-start min-w-[38px]">
              <span className="text-[8px] sm:text-[9px] uppercase tracking-widest text-white/50">Angle</span>
              <span
                className={`font-display text-xs sm:text-sm font-bold tabular-nums leading-tight ${
                  telemetry.isDrifting ? 'text-red-400' : 'text-white/75'
                }`}
              >
                {telemetry.driftAngleDeg}°
              </span>
            </div>
          </div>
        </div>

        {/* BOTTOM RIGHT: Handbrake, Brake, Accelerate Touch Pedals */}
        <div className="hud-scale-compact origin-bottom-right flex items-end">
          {showTouchControls ? (
            <div className="pointer-events-auto flex items-end gap-1.5 sm:gap-2">
              <button
                type="button"
                className={`touch-control-btn h-[54px] px-2.5 sm:px-3.5 sm:h-[60px] rounded-xl font-display text-[10px] sm:text-xs font-extrabold tracking-wider uppercase cursor-pointer select-none whitespace-nowrap border-2 transition-colors ${
                  handbrakePressed
                    ? 'bg-amber-500 border-amber-200 text-slate-950 shadow-[0_0_18px_rgba(245,158,11,0.65)] scale-[0.97]'
                    : 'bg-[#1a140a]/88 border-amber-400/70 text-amber-300 hover:border-amber-300'
                }`}
                aria-label="Hold Handbrake"
                aria-pressed={handbrakePressed}
                {...bindTouch('handbrake')}
              >
                HANDBRAKE
              </button>
              <button
                type="button"
                className="touch-control-btn hud-panel active:bg-red-600/85 active:border-red-300 text-red-400 active:text-white w-[56px] h-[64px] sm:w-[64px] sm:h-[72px] rounded-xl font-display text-[11px] sm:text-xs font-extrabold tracking-wider uppercase cursor-pointer select-none"
                aria-label="Brake or Reverse"
                {...bindTouch('brake')}
              >
                BRK
              </button>
              <button
                type="button"
                className="touch-control-btn bg-red-600/88 border border-red-400/70 active:bg-red-500 active:scale-[0.97] text-white w-[64px] h-[76px] sm:w-[74px] sm:h-[88px] rounded-xl font-display text-xs sm:text-sm font-extrabold tracking-wider uppercase shadow-[0_4px_16px_rgba(220,38,38,0.42)] cursor-pointer select-none"
                aria-label="Accelerate"
                {...bindTouch('throttle')}
              >
                GAS
              </button>
            </div>
          ) : (
            <div className="w-2" />
          )}
        </div>
      </div>
      </div>
    </>
  );
}
