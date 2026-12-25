import { AssetDiagnostics, CacheLookupStatus } from './types';

export interface GlbValidationResult {
  valid: boolean;
  reason?: string;
  declaredLength?: number;
  meshCount?: number;
  materialCount?: number;
}

export interface DownloadOptions {
  url: string;
  version: string;
  forceRefresh?: boolean;
  signal?: AbortSignal;
  maxRetries?: number; // default 3
  baseBackoffMs?: number; // default 1200
  connectTimeoutMs?: number; // default 20000
  stallTimeoutMs?: number; // default 15000 (resets on every received chunk)
  totalTimeoutMs?: number; // default 90000
  onProgress?: (info: {
    downloadedBytes: number;
    expectedBytes: number | null;
    progressPercent: number | null;
  }) => void;
  onAttempt?: (attempt: number, maxRetries: number, reason?: string) => void;
  onCacheStatus?: (status: CacheLookupStatus) => void;
}

export interface DownloadResult {
  buffer: ArrayBuffer;
  fromCache: boolean;
  cacheStatus: CacheLookupStatus;
  downloadedBytes: number;
  expectedBytes: number | null;
  downloadDurationMs: number;
  validation: GlbValidationResult;
  attemptsUsed: number;
  errorHistory: string[];
}

const DB_NAME = 'drift_racing_3d_assets';
const DB_VERSION = 1;
const STORE_NAME = 'glb_models';

const GLB_MAGIC = 0x46546c67; // 'glTF' little-endian
const GLB_CHUNK_JSON = 0x4e4f534a; // 'JSON' little-endian
const GLB_CHUNK_BIN = 0x004e4942; // 'BIN\0' little-endian
const MIN_GLB_BYTES = 20; // 12-byte header + 8-byte first chunk header

interface CachedGlbRecord {
  key: string;
  url: string;
  version: string;
  byteLength: number;
  buffer: ArrayBuffer;
  savedAt: number;
}

export function buildCacheKey(url: string, version: string): string {
  return `${url}::v=${version}`;
}

export function detectLowMemoryDevice(): boolean {
  try {
    const nav = navigator as Navigator & { deviceMemory?: number };
    if (typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 3) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function createInitialDiagnostics(url: string, version: string): AssetDiagnostics {
  return {
    url,
    version,
    cacheKey: buildCacheKey(url, version),
    stage: 'IDLE',
    cacheStatus: 'pending',
    downloadedBytes: 0,
    expectedBytes: null,
    progressPercent: null,
    downloadDurationMs: null,
    parseDurationMs: null,
    initDurationMs: null,
    attempt: 0,
    maxRetries: 3,
    lastError: null,
    errorHistory: [],
    validationMessage: null,
    initStatus: 'fallback_active',
    isLowMemoryDevice: detectLowMemoryDevice(),
    glbMeshCount: null,
    glbMaterialCount: null,
    updatedAt: Date.now(),
  };
}

/**
 * Yields briefly to the browser so UI stage labels & progress updates paint
 * smoothly before synchronous validation/parsing runs on the main thread.
 */
export function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => window.setTimeout(resolve, 0));
    } else {
      window.setTimeout(resolve, 0);
    }
  });
}

/**
 * Validates GLB v2 binary magic bytes, header length, chunk framing, and JSON chunk integrity.
 * Detects truncated, corrupted, HTML error pages, or mismatched transfers.
 */
export function validateGlbBuffer(
  buffer: ArrayBuffer,
  expectedBytes: number | null = null
): GlbValidationResult {
  if (!(buffer instanceof ArrayBuffer)) {
    return { valid: false, reason: 'Downloaded payload is not a valid ArrayBuffer.' };
  }
  if (buffer.byteLength < MIN_GLB_BYTES) {
    return {
      valid: false,
      reason: `File too small (${buffer.byteLength} bytes) to be a valid GLB model.`,
    };
  }
  if (expectedBytes !== null && expectedBytes > 0 && buffer.byteLength !== expectedBytes) {
    return {
      valid: false,
      reason: `Incomplete download: received ${buffer.byteLength} of ${expectedBytes} bytes.`,
    };
  }

  const view = new DataView(buffer);
  const magic = view.getUint32(0, true);
  if (magic !== GLB_MAGIC) {
    return {
      valid: false,
      reason: `Invalid GLB magic header (0x${magic.toString(16)}). Expected glTF binary.`,
    };
  }

  const version = view.getUint32(4, true);
  if (version !== 2) {
    return {
      valid: false,
      reason: `Unsupported GLB version ${version}. Expected version 2.`,
    };
  }

  const declaredLength = view.getUint32(8, true);
  if (declaredLength !== buffer.byteLength) {
    return {
      valid: false,
      reason: `GLB header length (${declaredLength} bytes) does not match downloaded size (${buffer.byteLength} bytes).`,
    };
  }

  // Validate chunk framing starting at byte 12
  let offset = 12;
  let hasJsonChunk = false;
  let meshCount = 0;
  let materialCount = 0;

  while (offset < buffer.byteLength) {
    if (offset + 8 > buffer.byteLength) {
      return { valid: false, reason: `Truncated GLB chunk header at offset ${offset}.` };
    }
    const chunkLength = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    offset += 8;

    if (chunkLength % 4 !== 0 || offset + chunkLength > buffer.byteLength) {
      return {
        valid: false,
        reason: `Corrupted or truncated GLB chunk (len=${chunkLength}) at offset ${offset - 8}.`,
      };
    }

    if (!hasJsonChunk) {
      if (chunkType !== GLB_CHUNK_JSON) {
        return { valid: false, reason: 'First GLB chunk is not a JSON descriptor.' };
      }
      hasJsonChunk = true;
      try {
        const jsonBytes = new Uint8Array(buffer, offset, chunkLength);
        const jsonText = new TextDecoder('utf-8').decode(jsonBytes);
        const parsed = JSON.parse(jsonText) as {
          asset?: { version?: string };
          meshes?: unknown[];
          materials?: unknown[];
          scenes?: unknown[];
        };
        if (!parsed.asset?.version) {
          return { valid: false, reason: 'GLB JSON is missing asset.version metadata.' };
        }
        meshCount = Array.isArray(parsed.meshes) ? parsed.meshes.length : 0;
        materialCount = Array.isArray(parsed.materials) ? parsed.materials.length : 0;
        if (meshCount === 0) {
          return { valid: false, reason: 'GLB descriptor contains zero meshes.' };
        }
      } catch (err) {
        return {
          valid: false,
          reason: `Failed to parse GLB JSON chunk: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    } else if (chunkType !== GLB_CHUNK_BIN && chunkType !== GLB_CHUNK_JSON) {
      // Unknown optional chunk type is technically permitted in glTF spec; bounds already verified
    }

    offset += chunkLength;
  }

  if (!hasJsonChunk) {
    return { valid: false, reason: 'GLB file is missing its required JSON chunk.' };
  }

  return { valid: true, declaredLength, meshCount, materialCount };
}

/**
 * Lightweight IndexedDB persistence layer for validated GLB ArrayBuffers.
 * Gracefully degrades when IndexedDB is unavailable or storage quota is exceeded.
 */
class GlbIndexedDbCache {
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  public isSupported(): boolean {
    try {
      return typeof indexedDB !== 'undefined' && indexedDB !== null;
    } catch {
      return false;
    }
  }

  private open(): Promise<IDBDatabase | null> {
    if (!this.isSupported()) return Promise.resolve(null);
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => {
            db.close();
            this.dbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => {
          this.dbPromise = null;
          resolve(null);
        };
        req.onblocked = () => {
          resolve(null);
        };
      } catch {
        this.dbPromise = null;
        resolve(null);
      }
    });
    return this.dbPromise;
  }

  public async get(key: string): Promise<CachedGlbRecord | null> {
    const db = await this.open();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () => {
          const val = req.result as CachedGlbRecord | undefined;
          resolve(val ?? null);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  public async set(record: CachedGlbRecord): Promise<boolean> {
    const db = await this.open();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const req = store.put(record);
        req.onsuccess = () => resolve(true);
        req.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  public async delete(key: string): Promise<void> {
    const db = await this.open();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const req = store.delete(key);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  public async clearAll(): Promise<void> {
    const db = await this.open();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const req = store.clear();
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
}

export const glbCache = new GlbIndexedDbCache();

function isNonRetryableHttpStatus(status: number): boolean {
  return status === 400 || status === 401 || status === 403 || status === 404 || status === 410;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// Deduplicate concurrent downloads for the exact same cache key
const inFlightDownloads = new Map<string, Promise<DownloadResult>>();

/**
 * Downloads a single attempt with connect timeout, per-chunk stall watchdog,
 * total timeout, and real streaming byte counting (never inventing percentages).
 */
async function performSingleDownloadAttempt(options: {
  url: string;
  signal?: AbortSignal;
  connectTimeoutMs: number;
  stallTimeoutMs: number;
  totalTimeoutMs: number;
  onProgress?: DownloadOptions['onProgress'];
}): Promise<{ buffer: ArrayBuffer; expectedBytes: number | null; downloadedBytes: number }> {
  const attemptController = new AbortController();
  let abortReason: 'external' | 'connect_timeout' | 'stall_timeout' | 'total_timeout' | null = null;

  const onExternalAbort = () => {
    abortReason = 'external';
    attemptController.abort();
  };
  options.signal?.addEventListener('abort', onExternalAbort, { once: true });

  const totalTimer = window.setTimeout(() => {
    abortReason = 'total_timeout';
    attemptController.abort();
  }, options.totalTimeoutMs);

  let connectTimer: number | null = window.setTimeout(() => {
    abortReason = 'connect_timeout';
    attemptController.abort();
  }, options.connectTimeoutMs);

  let stallTimer: number | null = null;
  const resetStallTimer = () => {
    if (stallTimer !== null) window.clearTimeout(stallTimer);
    stallTimer = window.setTimeout(() => {
      abortReason = 'stall_timeout';
      attemptController.abort();
    }, options.stallTimeoutMs);
  };

  const cleanupTimers = () => {
    window.clearTimeout(totalTimer);
    if (connectTimer !== null) {
      window.clearTimeout(connectTimer);
      connectTimer = null;
    }
    if (stallTimer !== null) {
      window.clearTimeout(stallTimer);
      stallTimer = null;
    }
    options.signal?.removeEventListener('abort', onExternalAbort);
  };

  try {
    const response = await fetch(options.url, {
      method: 'GET',
      signal: attemptController.signal,
      cache: 'no-store', // IndexedDB owns persistent caching; bypass stale partial HTTP cache
    });

    if (connectTimer !== null) {
      window.clearTimeout(connectTimer);
      connectTimer = null;
    }

    if (!response.ok) {
      const err = new Error(`HTTP ${response.status} ${response.statusText || ''}`.trim()) as Error & {
        httpStatus?: number;
      };
      err.httpStatus = response.status;
      throw err;
    }

    // Only trust Content-Length when the response is NOT content-encoded (compressed transfers
    // report compressed length while body.getReader() yields decompressed bytes).
    const contentEncoding = (response.headers.get('content-encoding') || '').toLowerCase().trim();
    const isCompressed =
      contentEncoding === 'gzip' || contentEncoding === 'br' || contentEncoding === 'deflate';
    const lenHeader = response.headers.get('content-length');
    const parsedLen = lenHeader ? Number.parseInt(lenHeader, 10) : NaN;
    const expectedBytes =
      !isCompressed && Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : null;

    let buffer: ArrayBuffer;
    let downloadedBytes = 0;

    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let lastEmitMs = 0;

      // Start initial stall watchdog
      resetStallTimer();
      options.onProgress?.({
        downloadedBytes: 0,
        expectedBytes,
        progressPercent: expectedBytes !== null ? 0 : null,
      });

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          resetStallTimer();
          chunks.push(value);
          downloadedBytes += value.byteLength;

          const now = performance.now();
          if (now - lastEmitMs >= 110) {
            lastEmitMs = now;
            const pct =
              expectedBytes !== null
                ? Math.min(100, Math.floor((downloadedBytes / expectedBytes) * 100))
                : null;
            options.onProgress?.({
              downloadedBytes,
              expectedBytes,
              progressPercent: pct,
            });
          }
        }
      }

      if (stallTimer !== null) {
        window.clearTimeout(stallTimer);
        stallTimer = null;
      }

      // Assemble single ArrayBuffer and immediately release chunk references for mobile GC
      const combined = new Uint8Array(downloadedBytes);
      let writeOffset = 0;
      for (let i = 0; i < chunks.length; i++) {
        combined.set(chunks[i], writeOffset);
        writeOffset += chunks[i].byteLength;
      }
      chunks.length = 0;
      buffer = combined.buffer;
    } else {
      resetStallTimer();
      options.onProgress?.({
        downloadedBytes: 0,
        expectedBytes,
        progressPercent: null,
      });
      buffer = await response.arrayBuffer();
      downloadedBytes = buffer.byteLength;
    }

    // Check incomplete byte transfer if exact uncompressed Content-Length was provided
    if (expectedBytes !== null && downloadedBytes !== expectedBytes) {
      throw new Error(
        `Incomplete download stream: received ${downloadedBytes} of ${expectedBytes} bytes.`
      );
    }

    options.onProgress?.({
      downloadedBytes,
      expectedBytes: expectedBytes ?? downloadedBytes,
      progressPercent: 100,
    });

    return { buffer, expectedBytes, downloadedBytes };
  } catch (err) {
    if (abortReason === 'external') {
      throw new DOMException('Download cancelled', 'AbortError');
    }
    if (abortReason === 'connect_timeout') {
      throw new Error(`Connection timed out after ${Math.round(options.connectTimeoutMs / 1000)}s.`);
    }
    if (abortReason === 'stall_timeout') {
      throw new Error(
        `Download stalled (no data received for ${Math.round(options.stallTimeoutMs / 1000)}s).`
      );
    }
    if (abortReason === 'total_timeout') {
      throw new Error(`Download timed out after ${Math.round(options.totalTimeoutMs / 1000)}s.`);
    }
    throw err;
  } finally {
    cleanupTimers();
  }
}

/**
 * Loads a GLB binary with:
 * 1) IndexedDB cache check + corruption validation (skipped when forceRefresh = true)
 * 2) Robust streaming fetch with stall watchdog, connect/total timeouts
 * 3) Up to 3 retries with exponential backoff
 * 4) Full GLB header/chunk binary validation before caching
 * 5) Concurrent in-flight request deduplication
 */
export async function fetchValidatedGlb(options: DownloadOptions): Promise<DownloadResult> {
  const cacheKey = buildCacheKey(options.url, options.version);
  const existing = inFlightDownloads.get(cacheKey);
  if (existing && !options.forceRefresh) {
    return existing;
  }

  const maxRetries = options.maxRetries ?? 3;
  const baseBackoffMs = options.baseBackoffMs ?? 1200;
  const connectTimeoutMs = options.connectTimeoutMs ?? 20000;
  const stallTimeoutMs = options.stallTimeoutMs ?? 15000;
  const totalTimeoutMs = options.totalTimeoutMs ?? 90000;

  const task = (async (): Promise<DownloadResult> => {
    const startTime = performance.now();
    const errorHistory: string[] = [];
    let cacheStatus: CacheLookupStatus = 'pending';

    // 1. Check IndexedDB persistent cache first unless explicitly refreshing
    if (options.forceRefresh) {
      cacheStatus = 'bypassed';
      options.onCacheStatus?.(cacheStatus);
    } else if (!glbCache.isSupported()) {
      cacheStatus = 'unavailable';
      options.onCacheStatus?.(cacheStatus);
    } else {
      const cached = await glbCache.get(cacheKey);
      if (cached && cached.version === options.version && cached.buffer) {
        const validation = validateGlbBuffer(cached.buffer, cached.byteLength);
        if (validation.valid) {
          cacheStatus = 'hit';
          options.onCacheStatus?.(cacheStatus);
          options.onProgress?.({
            downloadedBytes: cached.buffer.byteLength,
            expectedBytes: cached.buffer.byteLength,
            progressPercent: 100,
          });
          return {
            buffer: cached.buffer,
            fromCache: true,
            cacheStatus,
            downloadedBytes: cached.buffer.byteLength,
            expectedBytes: cached.buffer.byteLength,
            downloadDurationMs: Math.round(performance.now() - startTime),
            validation,
            attemptsUsed: 0,
            errorHistory,
          };
        } else {
          // Automatically purge corrupted cache entry and re-download
          cacheStatus = 'corrupted';
          options.onCacheStatus?.(cacheStatus);
          errorHistory.push(`Purged corrupted cache entry: ${validation.reason}`);
          await glbCache.delete(cacheKey);
        }
      } else {
        cacheStatus = 'miss';
        options.onCacheStatus?.(cacheStatus);
      }
    }

    // 2. Download from network with bounded retries & exponential backoff
    let lastError: Error = new Error('Unknown download error');
    const maxAttempts = maxRetries + 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (options.signal?.aborted) {
        throw new DOMException('Download cancelled', 'AbortError');
      }

      options.onAttempt?.(attempt, maxRetries);

      try {
        const dlStart = performance.now();
        const dl = await performSingleDownloadAttempt({
          url: options.url,
          signal: options.signal,
          connectTimeoutMs,
          stallTimeoutMs,
          totalTimeoutMs,
          onProgress: options.onProgress,
        });

        // Validate downloaded binary before ever storing or parsing
        const validation = validateGlbBuffer(dl.buffer, dl.expectedBytes);
        if (!validation.valid) {
          throw new Error(validation.reason || 'GLB binary validation failed.');
        }

        // Persist ONLY fully downloaded and validated assets to IndexedDB
        if (glbCache.isSupported()) {
          // Clone only if we still need buffer safety; structured clone in IDB copies internally
          void glbCache.set({
            key: cacheKey,
            url: options.url,
            version: options.version,
            byteLength: dl.buffer.byteLength,
            buffer: dl.buffer,
            savedAt: Date.now(),
          });
        }

        return {
          buffer: dl.buffer,
          fromCache: false,
          cacheStatus,
          downloadedBytes: dl.downloadedBytes,
          expectedBytes: dl.expectedBytes,
          downloadDurationMs: Math.round(performance.now() - dlStart),
          validation,
          attemptsUsed: attempt,
          errorHistory,
        };
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError' && options.signal?.aborted) {
          throw err;
        }
        const e = err instanceof Error ? err : new Error(String(err));
        lastError = e;
        const msg = `Attempt ${attempt}/${maxAttempts}: ${e.message}`;
        errorHistory.push(msg);

        const httpStatus = (e as Error & { httpStatus?: number }).httpStatus;
        if (httpStatus && isNonRetryableHttpStatus(httpStatus)) {
          break;
        }

        if (attempt < maxAttempts) {
          // Exponential backoff with small jitter (1.2s -> 2.4s -> 4.8s)
          const jitter = Math.floor(Math.random() * 250);
          const delayMs = baseBackoffMs * Math.pow(2, attempt - 1) + jitter;
          options.onAttempt?.(attempt, maxRetries, `Retrying in ${(delayMs / 1000).toFixed(1)}s`);
          await sleep(delayMs, options.signal);
        }
      }
    }

    const finalErr = new Error(lastError.message) as Error & { errorHistory?: string[] };
    finalErr.errorHistory = errorHistory;
    throw finalErr;
  })();

  if (!options.forceRefresh) {
    inFlightDownloads.set(cacheKey, task);
  }

  try {
    return await task;
  } finally {
    if (inFlightDownloads.get(cacheKey) === task) {
      inFlightDownloads.delete(cacheKey);
    }
  }
}
