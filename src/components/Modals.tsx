import { Check, Home, Play, RotateCcw, Trophy, X } from 'lucide-react';
import {
  CAR_PRESETS,
  CarPreset,
  ChallengeSummary,
  GameSettings,
  GraphicsQuality,
  TouchControlsMode,
} from '../game/types';

/* ================= PAUSE MODAL ================= */
interface PauseModalProps {
  onResume: () => void;
  onRestart: () => void;
  onSettings: () => void;
  onMainMenu: () => void;
}

export function PauseModal({ onResume, onRestart, onSettings, onMainMenu }: PauseModalProps) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/65 p-3 safe-viewport-pad">
      <div className="hud-panel w-full max-w-sm rounded-xl p-5 sm:p-6 shadow-2xl max-h-[92dvh] overflow-y-auto">
        <h2 className="font-display text-2xl font-extrabold italic tracking-wider text-white uppercase">
          Paused
        </h2>
        <p className="text-xs text-white/60 mt-1">Session suspended · Esc to resume</p>
        <div className="mt-5 flex flex-col gap-2.5">
          <button
            type="button"
            onClick={onResume}
            className="w-full bg-red-600 hover:bg-red-500 text-white py-3 rounded-lg font-display font-bold tracking-wider flex items-center justify-center gap-2 cursor-pointer"
          >
            <Play className="w-4 h-4 fill-current" />
            Resume
          </button>
          <button
            type="button"
            onClick={onRestart}
            className="w-full bg-white/10 hover:bg-white/20 text-white py-2.5 rounded-lg font-display font-semibold tracking-wider flex items-center justify-center gap-2 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            Restart
          </button>
          <button
            type="button"
            onClick={onSettings}
            className="w-full bg-white/10 hover:bg-white/20 text-white py-2.5 rounded-lg font-display font-semibold tracking-wider cursor-pointer"
          >
            Settings
          </button>
          <button
            type="button"
            onClick={onMainMenu}
            className="w-full bg-transparent hover:bg-white/10 text-white/80 py-2.5 rounded-lg font-display font-semibold tracking-wider flex items-center justify-center gap-2 cursor-pointer"
          >
            <Home className="w-4 h-4" />
            Main Menu
          </button>
        </div>
      </div>
    </div>
  );
}

/* ================= VEHICLE GARAGE MODAL ================= */
interface GarageModalProps {
  selectedCarId: string;
  onSelectCar: (preset: CarPreset) => void;
  onClose: () => void;
}

function StatBar({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center gap-2 text-[11px]">
      <span className="w-20 text-white/60">{label}</span>
      <div className="flex-1 h-1.5 bg-white/10 rounded-full overflow-hidden">
        <div className="h-full bg-red-500 rounded-full" style={{ width: `${value}%` }} />
      </div>
      <span className="w-7 text-right font-display font-semibold text-white tabular-nums">{value}</span>
    </div>
  );
}

export function GarageModal({ selectedCarId, onSelectCar, onClose }: GarageModalProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 safe-viewport-pad">
      <div className="hud-panel w-full max-w-2xl rounded-xl p-4 sm:p-6 shadow-2xl max-h-[92dvh] overflow-y-auto">
        <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-3">
          <div>
            <h2 className="font-display text-2xl font-extrabold italic tracking-wider text-white uppercase">
              Vehicle Selection
            </h2>
            <p className="text-xs text-white/60 mt-0.5">Choose your rear-wheel-drive drift coupe</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-white/70 hover:text-white p-2 rounded-lg hover:bg-white/10 cursor-pointer"
            aria-label="Close garage"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
          {CAR_PRESETS.map((car) => {
            const active = car.id === selectedCarId;
            return (
              <button
                key={car.id}
                type="button"
                onClick={() => onSelectCar(car)}
                className={`text-left rounded-lg p-4 transition-all cursor-pointer border ${
                  active
                    ? 'bg-red-950/35 border-red-500'
                    : 'bg-white/[0.04] border-white/10 hover:border-white/30'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="w-4 h-4 rounded-sm border border-white/30 shrink-0"
                      style={{ backgroundColor: car.bodyColor }}
                    />
                    <span className="font-display text-lg font-bold text-white tracking-wide">
                      {car.name}
                    </span>
                  </div>
                  {active && <Check className="w-4 h-4 text-red-400 shrink-0" />}
                </div>
                <div className="text-[11px] text-white/60 mt-1">{car.subtitle}</div>
                <div className="mt-3 flex flex-col gap-1.5">
                  <StatBar label="Power" value={car.power} />
                  <StatBar label="Handling" value={car.handling} />
                  <StatBar label="Drift Angle" value={car.driftBalance} />
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="bg-red-600 hover:bg-red-500 text-white px-6 py-2.5 rounded-lg font-display font-bold tracking-wider cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

/* ================= SETTINGS MODAL ================= */
interface SettingsModalProps {
  settings: GameSettings;
  onChange: (next: GameSettings) => void;
  onClose: () => void;
}

export function SettingsModal({ settings, onChange, onClose }: SettingsModalProps) {
  const qualities: GraphicsQuality[] = ['low', 'medium', 'high'];
  const touchModes: Array<{ id: TouchControlsMode; label: string }> = [
    { id: 'auto', label: 'Auto' },
    { id: 'on', label: 'Always On' },
    { id: 'off', label: 'Hidden' },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 safe-viewport-pad">
      <div className="hud-panel w-full max-w-md rounded-xl p-4 sm:p-6 shadow-2xl max-h-[92dvh] overflow-y-auto">
        <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-3">
          <h2 className="font-display text-2xl font-extrabold italic tracking-wider text-white uppercase">
            Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-white/70 hover:text-white p-2 rounded-lg hover:bg-white/10 cursor-pointer"
            aria-label="Close settings"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="mt-4 flex flex-col gap-5">
          {/* Graphics Quality */}
          <div>
            <label className="text-xs font-semibold uppercase tracking-wider text-white/70">
              Graphics Quality
            </label>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {qualities.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => onChange({ ...settings, graphicsQuality: q })}
                  className={`py-2 rounded-md text-xs font-display font-bold uppercase tracking-wider cursor-pointer border ${
                    settings.graphicsQuality === q
                      ? 'bg-red-600 border-red-400 text-white'
                      : 'bg-white/5 border-white/10 text-white/75 hover:bg-white/10'
                  }`}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          {/* Mobile Touch Controls */}
          <div>
            <label className="text-xs font-semibold uppercase tracking-wider text-white/70">
              On-Screen Touch Controls
            </label>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {touchModes.map((tm) => (
                <button
                  key={tm.id}
                  type="button"
                  onClick={() => onChange({ ...settings, touchControls: tm.id })}
                  className={`py-2 rounded-md text-xs font-display font-bold uppercase tracking-wider cursor-pointer border ${
                    settings.touchControls === tm.id
                      ? 'bg-red-600 border-red-400 text-white'
                      : 'bg-white/5 border-white/10 text-white/75 hover:bg-white/10'
                  }`}
                >
                  {tm.label}
                </button>
              ))}
            </div>
          </div>

          {/* Steering Sensitivity */}
          <div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold uppercase tracking-wider text-white/70">
                Steering Sensitivity
              </span>
              <span className="font-display font-bold text-white tabular-nums">
                {settings.steeringSensitivity.toFixed(1)}×
              </span>
            </div>
            <input
              type="range"
              min="0.6"
              max="1.5"
              step="0.1"
              value={settings.steeringSensitivity}
              onChange={(e) =>
                onChange({ ...settings, steeringSensitivity: parseFloat(e.target.value) })
              }
              className="mt-2 w-full accent-red-500 cursor-pointer"
            />
          </div>

          {/* Audio Volume & Mute */}
          <div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold uppercase tracking-wider text-white/70">
                Audio Volume
              </span>
              <button
                type="button"
                onClick={() => onChange({ ...settings, audioMuted: !settings.audioMuted })}
                className="text-xs font-display font-semibold text-red-400 hover:text-red-300 cursor-pointer"
              >
                {settings.audioMuted ? 'Unmute' : 'Mute'}
              </button>
            </div>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={settings.audioMuted ? 0 : settings.audioVolume}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                onChange({ ...settings, audioVolume: v, audioMuted: v === 0 });
              }}
              className="mt-2 w-full accent-red-500 cursor-pointer"
            />
          </div>
        </div>

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="bg-red-600 hover:bg-red-500 text-white px-6 py-2.5 rounded-lg font-display font-bold tracking-wider cursor-pointer"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

/* ================= DRIFT CHALLENGE SUMMARY MODAL ================= */
interface ChallengeCompleteModalProps {
  summary: ChallengeSummary;
  onRetry: () => void;
  onMainMenu: () => void;
}

export function ChallengeCompleteModal({
  summary,
  onRetry,
  onMainMenu,
}: ChallengeCompleteModalProps) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/72 p-3 safe-viewport-pad">
      <div className="hud-panel-accent w-full max-w-md rounded-xl p-5 sm:p-6 shadow-2xl text-center max-h-[92dvh] overflow-y-auto">
        <div className="flex justify-center">
          <div className="w-16 h-16 rounded-full bg-red-600/20 border-2 border-red-500 flex items-center justify-center font-display text-4xl font-extrabold text-white">
            {summary.rank}
          </div>
        </div>
        <h2 className="mt-3 font-display text-2xl font-extrabold italic tracking-wider text-white uppercase">
          {summary.passed ? 'Challenge Complete' : 'Run Finished'}
        </h2>
        <p className="text-xs text-white/65 mt-0.5 flex items-center justify-center gap-1.5">
          {summary.isNewBest && (
            <>
              <Trophy className="w-3.5 h-3.5 text-amber-400" />
              <span className="text-amber-400 font-semibold">New Best Score</span>
            </>
          )}
          {!summary.isNewBest && 'Keep chaining drifts for Rank S'}
        </p>

        <div className="mt-5 grid grid-cols-2 gap-3 text-left">
          <div className="bg-white/5 rounded-lg p-3">
            <div className="text-[10px] uppercase tracking-widest text-white/55">Total Score</div>
            <div className="font-display text-2xl font-bold text-white tabular-nums mt-0.5">
              {summary.totalScore.toLocaleString()}
            </div>
          </div>
          <div className="bg-white/5 rounded-lg p-3">
            <div className="text-[10px] uppercase tracking-widest text-white/55">Best Score</div>
            <div className="font-display text-2xl font-bold text-amber-400 tabular-nums mt-0.5">
              {summary.bestScore.toLocaleString()}
            </div>
          </div>
          <div className="bg-white/5 rounded-lg p-3">
            <div className="text-[10px] uppercase tracking-widest text-white/55">Max Combo</div>
            <div className="font-display text-xl font-bold text-red-400 tabular-nums mt-0.5">
              ×{summary.maxCombo}
            </div>
          </div>
          <div className="bg-white/5 rounded-lg p-3">
            <div className="text-[10px] uppercase tracking-widest text-white/55">Best Lap</div>
            <div className="font-display text-xl font-bold text-white tabular-nums mt-0.5">
              {summary.bestLapSec ? `${summary.bestLapSec.toFixed(1)}s` : '—'}
            </div>
          </div>
        </div>

        <div className="mt-6 flex gap-2.5">
          <button
            type="button"
            onClick={onRetry}
            className="flex-1 bg-red-600 hover:bg-red-500 text-white py-3 rounded-lg font-display font-bold tracking-wider flex items-center justify-center gap-2 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            Retry
          </button>
          <button
            type="button"
            onClick={onMainMenu}
            className="flex-1 bg-white/10 hover:bg-white/20 text-white py-3 rounded-lg font-display font-semibold tracking-wider flex items-center justify-center gap-2 cursor-pointer"
          >
            <Home className="w-4 h-4" />
            Menu
          </button>
        </div>
      </div>
    </div>
  );
}
