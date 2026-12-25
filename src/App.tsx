/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GameEngine } from './game/GameEngine';
import {
  CAR_PRESETS,
  CarPreset,
  ChallengeSummary,
  GameMode,
  GameScreen,
  GameSettings,
  HudTelemetry,
  InputState,
  ModelLoadStatus,
  SILVIA_MODEL_URL,
  SILVIA_MODEL_VERSION,
  TrackMinimapData,
} from './game/types';
import { createInitialDiagnostics } from './game/AssetLoader';
import { AlertTriangle, Bug, CheckCircle2, Loader2, X } from 'lucide-react';
import { TitleScreen } from './components/TitleScreen';
import { GameHUD } from './components/GameHUD';
import { RotateOverlay } from './components/RotateOverlay';
import { AssetDiagnosticsPanel } from './components/AssetDiagnosticsPanel';
import {
  ChallengeCompleteModal,
  GarageModal,
  PauseModal,
  SettingsModal,
} from './components/Modals';

const DEFAULT_TELEMETRY: HudTelemetry = {
  speedKmh: 0,
  rpm: 900,
  maxRpm: 8400,
  gear: 1,
  totalScore: 0,
  currentDriftScore: 0,
  comboMultiplier: 1,
  comboTimerRatio: 0,
  driftAngleDeg: 0,
  isDrifting: false,
  bestScore: 0,
  lap: 1,
  totalLaps: 0,
  lapTimeSec: 0,
  bestLapSec: null,
  challengeTimeLeftSec: 120,
  challengeTargetScore: 12000,
  maxCombo: 1,
  lastBankedPopup: null,
  cameraMode: 'chase',
  offTrack: false,
  wrongWay: false,
  carNormX: 50,
  carNormY: 20,
  carYawRad: 0,
  brakeActive: false,
  handbrakeActive: false,
  steerAngleNorm: 0,
};

const STORAGE_KEY_SETTINGS = 'drift_racing_3d_settings_v1';

function loadInitialSettings(): GameSettings {
  const defaults: GameSettings = {
    graphicsQuality: 'medium',
    audioMuted: false,
    audioVolume: 0.7,
    touchControls: 'auto',
    steeringSensitivity: 1.0,
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SETTINGS);
    if (!raw) return defaults;
    return { ...defaults, ...JSON.parse(raw) };
  } catch {
    return defaults;
  }
}

type OrientationLockable = {
  lock?: (orientation: OrientationLockType) => Promise<void>;
  unlock?: () => void;
};

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);

  const [screen, setScreen] = useState<GameScreen>('title');
  const [mode, setMode] = useState<GameMode>('challenge');
  const [telemetry, setTelemetry] = useState<HudTelemetry>(DEFAULT_TELEMETRY);
  const [minimap, setMinimap] = useState<TrackMinimapData | null>(null);
  const [selectedCar, setSelectedCar] = useState<CarPreset>(CAR_PRESETS[0]);
  const [settings, setSettings] = useState<GameSettings>(() => loadInitialSettings());
  const [garageOpen, setGarageOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [challengeSummary, setChallengeSummary] = useState<ChallengeSummary | null>(null);
  const [isTouchDevice, setIsTouchDevice] = useState(false);
  const [isPortrait, setIsPortrait] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [canFullscreen, setCanFullscreen] = useState(false);
  const [modelStatus, setModelStatus] = useState<ModelLoadStatus>(() => {
    const diag = createInitialDiagnostics(SILVIA_MODEL_URL, SILVIA_MODEL_VERSION);
    return {
      state: 'loading',
      stage: 'DOWNLOADING MODEL',
      progressPercent: null,
      downloadedBytes: 0,
      expectedBytes: null,
      diagnostics: diag,
    };
  });
  const [modelErrorDismissed, setModelErrorDismissed] = useState(false);
  const [showReadyToast, setShowReadyToast] = useState(false);
  const [devDebugEnabled, setDevDebugEnabled] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const readyToastTimerRef = useRef<number | null>(null);

  // Detect touch device, orientation (portrait vs landscape), and fullscreen support
  useEffect(() => {
    const checkViewport = () => {
      const hasTouch =
        'ontouchstart' in window ||
        navigator.maxTouchPoints > 0 ||
        window.matchMedia('(pointer: coarse)').matches;
      setIsTouchDevice(hasTouch);

      const vw = window.visualViewport?.width || window.innerWidth;
      const vh = window.visualViewport?.height || window.innerHeight;
      setIsPortrait(vh > vw);

      setCanFullscreen(
        Boolean(
          document.fullscreenEnabled ||
            document.documentElement.requestFullscreen ||
            (document.documentElement as unknown as { webkitRequestFullscreen?: () => Promise<void> }).webkitRequestFullscreen
        )
      );
    };

    const onFullscreenChange = () => {
      const fsEl =
        document.fullscreenElement ||
        (document as unknown as { webkitFullscreenElement?: Element | null }).webkitFullscreenElement;
      setIsFullscreen(Boolean(fsEl));
    };

    checkViewport();
    onFullscreenChange();

    window.addEventListener('resize', checkViewport);
    window.addEventListener('orientationchange', checkViewport);
    window.visualViewport?.addEventListener('resize', checkViewport);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);

    return () => {
      window.removeEventListener('resize', checkViewport);
      window.removeEventListener('orientationchange', checkViewport);
      window.visualViewport?.removeEventListener('resize', checkViewport);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', onFullscreenChange);
    };
  }, []);

  // Developer-only diagnostics gate (dev build, ?debug=1 query param, or F9 / Ctrl+Shift+D shortcut)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const queryDebug = params.get('debug') === '1' || params.get('debug') === 'true';
    const isDev = Boolean(import.meta.env.DEV) || queryDebug;
    setDevDebugEnabled(isDev);
    if (queryDebug) {
      setDiagnosticsOpen(true);
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F9' || (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'd')) {
        e.preventDefault();
        setDevDebugEnabled(true);
        setDiagnosticsOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Fullscreen toggle with graceful screen.orientation.lock('landscape')
  const handleToggleFullscreen = useCallback(async () => {
    const docEl = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void>;
    };
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void>;
    };
    const orientation = window.screen?.orientation as OrientationLockable | undefined;

    try {
      const activeFs = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
      if (!activeFs) {
        if (docEl.requestFullscreen) {
          await docEl.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
        } else if (docEl.webkitRequestFullscreen) {
          await docEl.webkitRequestFullscreen();
        }
        // Gracefully attempt landscape orientation lock after entering fullscreen
        if (orientation && typeof orientation.lock === 'function') {
          try {
            await orientation.lock('landscape');
          } catch {
            // Browser/device does not support orientation lock — continue gracefully
          }
        }
      } else {
        if (orientation && typeof orientation.unlock === 'function') {
          try {
            orientation.unlock();
          } catch {
            // ignore
          }
        }
        if (doc.exitFullscreen) {
          await doc.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      }
    } catch {
      // Fullscreen denied or unsupported — keep playing seamlessly
    }
  }, []);

  // Mount Three.js GameEngine exactly once inside isolated ref container
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    const engine = new GameEngine(el, settings, {
      onTelemetry: (t) => setTelemetry(t),
      onScreenChange: (s) => setScreen(s),
      onChallengeComplete: (summary) => setChallengeSummary(summary),
      onModelStatus: (status) => {
        setModelStatus(status);
        if (status.state !== 'error') {
          setModelErrorDismissed(false);
        }
        if (status.state === 'loaded') {
          setShowReadyToast(true);
          if (readyToastTimerRef.current !== null) {
            window.clearTimeout(readyToastTimerRef.current);
          }
          readyToastTimerRef.current = window.setTimeout(() => {
            readyToastTimerRef.current = null;
            setShowReadyToast(false);
          }, 2600);
        } else if (status.state === 'loading') {
          setShowReadyToast(false);
        }
      },
    });
    engineRef.current = engine;
    setMinimap(engine.getMinimapData());

    return () => {
      if (readyToastTimerRef.current !== null) {
        window.clearTimeout(readyToastTimerRef.current);
        readyToastTimerRef.current = null;
      }
      engine.dispose();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync settings updates into running engine and persist
  const handleSettingsChange = useCallback((next: GameSettings) => {
    setSettings(next);
    engineRef.current?.applySettings(next);
    try {
      localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const handleStartMode = useCallback((targetMode: GameMode) => {
    setMode(targetMode);
    setGarageOpen(false);
    setSettingsOpen(false);
    setChallengeSummary(null);
    engineRef.current?.startGame(targetMode);
  }, []);

  const handleSelectCar = useCallback((preset: CarPreset) => {
    setSelectedCar(preset);
    engineRef.current?.selectCar(preset);
  }, []);

  const handleTouchControl = useCallback((control: keyof InputState, pressed: boolean) => {
    engineRef.current?.setTouchControl(control, pressed);
  }, []);

  const showTouchControls = useMemo(() => {
    if (settings.touchControls === 'on') return true;
    if (settings.touchControls === 'off') return false;
    return isTouchDevice;
  }, [settings.touchControls, isTouchDevice]);

  return (
    <div className="fixed inset-0 w-[100dvw] h-[100dvh] overflow-hidden bg-[#0b0d10]">
      {/* Isolated Full-Viewport WebGL Canvas Container */}
      <div ref={mountRef} className="fixed inset-0 z-0 w-[100dvw] h-[100dvh]" />

      {/* Title Screen Overlay */}
      {screen === 'title' && !garageOpen && !settingsOpen && (
        <TitleScreen
          selectedCar={selectedCar}
          carLabelOverride={modelStatus.state === 'loaded' ? 'Nissan Silvia S15 Custom' : undefined}
          bestScore={telemetry.bestScore}
          isFullscreen={isFullscreen}
          canFullscreen={canFullscreen}
          onToggleFullscreen={handleToggleFullscreen}
          onStartMode={handleStartMode}
          onOpenGarage={() => setGarageOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}

      {/* Active Driving HUD */}
      {(screen === 'playing' || screen === 'paused') && (
        <GameHUD
          telemetry={telemetry}
          mode={mode}
          minimap={minimap}
          audioMuted={settings.audioMuted}
          isFullscreen={isFullscreen}
          canFullscreen={canFullscreen}
          showTouchControls={screen === 'playing' && showTouchControls}
          onPause={() => engineRef.current?.pause()}
          onReset={() => engineRef.current?.resetVehicle()}
          onCameraSwitch={() => engineRef.current?.cycleCamera()}
          onOrbitDrag={(dyaw, dpitch) => engineRef.current?.orbitDrag(dyaw, dpitch)}
          onOrbitZoom={(ddist) => engineRef.current?.orbitZoom(ddist)}
          onResetCamera={() => engineRef.current?.resetOrbitCamera()}
          onToggleMute={() => handleSettingsChange({ ...settings, audioMuted: !settings.audioMuted })}
          onToggleFullscreen={handleToggleFullscreen}
          onTouchControl={handleTouchControl}
        />
      )}

      {/* Pause Menu */}
      {screen === 'paused' && !settingsOpen && (
        <PauseModal
          onResume={() => engineRef.current?.resume()}
          onRestart={() => engineRef.current?.restart()}
          onSettings={() => setSettingsOpen(true)}
          onMainMenu={() => engineRef.current?.goToTitle()}
        />
      )}

      {/* Drift Challenge Summary */}
      {screen === 'challenge_complete' && challengeSummary && (
        <ChallengeCompleteModal
          summary={challengeSummary}
          onRetry={() => engineRef.current?.restart()}
          onMainMenu={() => engineRef.current?.goToTitle()}
        />
      )}

      {/* Garage / Vehicle Selection Modal */}
      {garageOpen && (
        <GarageModal
          selectedCarId={selectedCar.id}
          onSelectCar={handleSelectCar}
          onClose={() => setGarageOpen(false)}
        />
      )}

      {/* Settings Modal */}
      {settingsOpen && (
        <SettingsModal
          settings={settings}
          onChange={handleSettingsChange}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {/* Non-blocking Nissan Silvia S15 Explicit Stage Progress Indicator */}
      {modelStatus.state === 'loading' && (
        <div className="pointer-events-none fixed top-2.5 left-1/2 -translate-x-1/2 z-30 hud-panel rounded-lg px-3.5 py-2 min-w-[210px] sm:min-w-[250px] flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2 text-[10px] sm:text-[11px] font-display font-bold tracking-wider text-white/95">
            <span className="flex items-center gap-1.5 whitespace-nowrap">
              <Loader2 className="w-3.5 h-3.5 text-red-400 animate-spin shrink-0" />
              {modelStatus.stage}
            </span>
            <span className="tabular-nums text-white/75 whitespace-nowrap">
              {modelStatus.stage === 'DOWNLOADING MODEL'
                ? modelStatus.progressPercent !== null
                  ? `${modelStatus.progressPercent}%`
                  : modelStatus.downloadedBytes > 0
                  ? `${(modelStatus.downloadedBytes / (1024 * 1024)).toFixed(1)} MB`
                  : '...'
                : modelStatus.diagnostics.cacheStatus === 'hit' && modelStatus.stage === 'VALIDATING MODEL'
                ? 'CACHE'
                : ''}
            </span>
          </div>
          <div className="h-1.5 w-full bg-white/15 rounded-full overflow-hidden">
            {modelStatus.stage === 'DOWNLOADING MODEL' && modelStatus.progressPercent !== null ? (
              <div
                className="h-full bg-red-500 transition-[width] duration-150 ease-out"
                style={{ width: `${modelStatus.progressPercent}%` }}
              />
            ) : (
              <div className="h-full w-1/3 bg-red-500 rounded-full animate-indeterminate" />
            )}
          </div>
        </div>
      )}

      {/* Brief MODEL READY confirmation */}
      {modelStatus.state === 'loaded' && showReadyToast && (
        <div className="pointer-events-none fixed top-2.5 left-1/2 -translate-x-1/2 z-30 bg-[#0d1a14]/92 border border-emerald-500/50 rounded-lg px-3 py-1.5 flex items-center gap-1.5 text-[10px] sm:text-[11px] font-display font-bold tracking-wider text-emerald-300 shadow-lg">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span className="whitespace-nowrap">
            MODEL READY{modelStatus.diagnostics.cacheStatus === 'hit' ? ' · CACHED' : ''}
          </span>
        </div>
      )}

      {/* Clear Error Banner while retaining fallback vehicle */}
      {modelStatus.state === 'error' && !modelErrorDismissed && (
        <div className="fixed top-2.5 left-1/2 -translate-x-1/2 z-30 max-w-[92vw] bg-[#1a1114]/96 border border-red-500/60 rounded-lg px-3 py-2 flex items-center gap-2.5 text-[11px] sm:text-xs text-red-100 shadow-lg">
          <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
          <span className="font-medium leading-snug">{modelStatus.message}</span>
          <button
            type="button"
            onClick={() => {
              setModelErrorDismissed(false);
              engineRef.current?.retryLoadCarModel();
            }}
            className="touch-control-btn bg-red-600 hover:bg-red-500 text-white font-display font-bold px-2.5 py-1 rounded text-[10px] sm:text-[11px] uppercase tracking-wider cursor-pointer shrink-0"
          >
            Retry
          </button>
          <button
            type="button"
            onClick={() => setModelErrorDismissed(true)}
            className="text-red-300 hover:text-white p-0.5 cursor-pointer shrink-0"
            aria-label="Dismiss error"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Developer-only Diagnostics Panel Toggle (shown only in dev build, ?debug=1, or after F9/Ctrl+Shift+D) */}
      {devDebugEnabled && !diagnosticsOpen && (
        <button
          type="button"
          onClick={() => setDiagnosticsOpen(true)}
          title="Open 3D Asset Diagnostics (F9)"
          className={`fixed z-40 hud-panel hover:border-red-400/60 text-white/75 hover:text-white px-2 py-0.5 rounded text-[9px] font-mono uppercase tracking-wider flex items-center gap-1 cursor-pointer opacity-75 hover:opacity-100 ${
            screen === 'title' ? 'bottom-3 right-3' : 'top-12 left-1/2 -translate-x-1/2'
          }`}
        >
          <Bug className="w-3 h-3" />
          Asset Diag
        </button>
      )}

      {devDebugEnabled && diagnosticsOpen && (
        <AssetDiagnosticsPanel
          diagnostics={modelStatus.diagnostics}
          onRefreshModel={() => {
            setModelErrorDismissed(false);
            engineRef.current?.forceRefreshCarModel();
          }}
          onClearCache={() => {
            void engineRef.current?.clearCarModelCache();
          }}
          onClose={() => setDiagnosticsOpen(false)}
        />
      )}

      {/* Portrait Orientation Overlay */}
      {isPortrait && (
        <RotateOverlay
          canFullscreen={canFullscreen}
          onEnterLandscapeFullscreen={handleToggleFullscreen}
        />
      )}
    </div>
  );
}
