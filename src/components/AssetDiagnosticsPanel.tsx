import { RefreshCw, Trash2, X } from 'lucide-react';
import { AssetDiagnostics } from '../game/types';

interface AssetDiagnosticsPanelProps {
  diagnostics: AssetDiagnostics;
  onRefreshModel: () => void;
  onClearCache: () => void;
  onClose: () => void;
}

function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return 'Unknown';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(2)} MB (${bytes.toLocaleString()} B)`;
  const kb = bytes / 1024;
  return `${kb.toFixed(1)} KB (${bytes.toLocaleString()} B)`;
}

function formatMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s (${ms} ms)`;
  return `${ms} ms`;
}

export function AssetDiagnosticsPanel({
  diagnostics,
  onRefreshModel,
  onClearCache,
  onClose,
}: AssetDiagnosticsPanelProps) {
  const cacheBadgeColor =
    diagnostics.cacheStatus === 'hit'
      ? 'text-emerald-400'
      : diagnostics.cacheStatus === 'corrupted'
      ? 'text-amber-400'
      : diagnostics.cacheStatus === 'unavailable'
      ? 'text-red-400'
      : 'text-slate-200';

  return (
    <div className="fixed bottom-3 right-3 z-50 w-[min(94vw,390px)] max-h-[80dvh] flex flex-col rounded-lg border border-white/20 bg-[#0b0d12]/96 text-white shadow-2xl overflow-hidden text-[11px]">
      <div className="flex items-center justify-between px-3 py-2 border-b border-white/15 bg-white/[0.04]">
        <div className="font-display font-bold tracking-wider uppercase text-xs text-red-400">
          3D Asset Diagnostics (Dev)
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-white/60 hover:text-white p-0.5 cursor-pointer"
          aria-label="Close diagnostics"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-3 overflow-y-auto space-y-2 font-mono leading-snug">
        <div className="grid grid-cols-[118px_1fr] gap-y-1.5 gap-x-2">
          <span className="text-white/50">Stage</span>
          <span className="font-semibold text-white">{diagnostics.stage}</span>

          <span className="text-white/50">Init Status</span>
          <span className="text-amber-300">{diagnostics.initStatus}</span>

          <span className="text-white/50">Cache</span>
          <span className={`uppercase font-semibold ${cacheBadgeColor}`}>
            {diagnostics.cacheStatus}
          </span>

          <span className="text-white/50">Downloaded</span>
          <span className="tabular-nums">{formatBytes(diagnostics.downloadedBytes)}</span>

          <span className="text-white/50">Expected</span>
          <span className="tabular-nums">
            {diagnostics.expectedBytes !== null
              ? formatBytes(diagnostics.expectedBytes)
              : 'Unknown (indeterminate)'}
          </span>

          <span className="text-white/50">Progress</span>
          <span className="tabular-nums">
            {diagnostics.progressPercent !== null
              ? `${diagnostics.progressPercent}%`
              : 'Indeterminate'}
          </span>

          <span className="text-white/50">Download Time</span>
          <span className="tabular-nums">{formatMs(diagnostics.downloadDurationMs)}</span>

          <span className="text-white/50">Parse Time</span>
          <span className="tabular-nums">{formatMs(diagnostics.parseDurationMs)}</span>

          <span className="text-white/50">Init Time</span>
          <span className="tabular-nums">{formatMs(diagnostics.initDurationMs)}</span>

          <span className="text-white/50">Attempt / Retries</span>
          <span className="tabular-nums">
            {diagnostics.attempt} / max {diagnostics.maxRetries} retries
          </span>

          <span className="text-white/50">Meshes / Mats</span>
          <span className="tabular-nums">
            {diagnostics.glbMeshCount ?? '—'} / {diagnostics.glbMaterialCount ?? '—'}
          </span>

          <span className="text-white/50">Low-Mem Mode</span>
          <span>{diagnostics.isLowMemoryDevice ? 'Yes (aniso capped)' : 'No'}</span>
        </div>

        <div className="pt-1.5 border-t border-white/10">
          <div className="text-white/50 mb-0.5">Asset URL (v{diagnostics.version})</div>
          <div className="break-all text-white/80 text-[10px]">{diagnostics.url}</div>
        </div>

        {diagnostics.validationMessage && (
          <div className="pt-1 border-t border-white/10 text-emerald-300 text-[10px]">
            {diagnostics.validationMessage}
          </div>
        )}

        {diagnostics.lastError && (
          <div className="pt-1 border-t border-white/10 text-red-300 text-[10px] break-words">
            Error: {diagnostics.lastError}
          </div>
        )}

        {diagnostics.errorHistory.length > 0 && (
          <div className="pt-1 border-t border-white/10">
            <div className="text-white/50 mb-0.5">Error History</div>
            <ul className="space-y-0.5 text-[10px] text-red-200/90 list-disc pl-3.5">
              {diagnostics.errorHistory.map((e, idx) => (
                <li key={idx} className="break-words">
                  {e}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 px-3 py-2 border-t border-white/15 bg-white/[0.03]">
        <button
          type="button"
          onClick={onRefreshModel}
          className="flex-1 flex items-center justify-center gap-1.5 bg-red-600 hover:bg-red-500 text-white font-display font-bold text-[10px] uppercase tracking-wider px-2.5 py-1.5 rounded cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh Model
        </button>
        <button
          type="button"
          onClick={onClearCache}
          className="flex-1 flex items-center justify-center gap-1.5 bg-white/10 hover:bg-white/20 text-white font-display font-semibold text-[10px] uppercase tracking-wider px-2.5 py-1.5 rounded cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Clear Cache
        </button>
      </div>
    </div>
  );
}
