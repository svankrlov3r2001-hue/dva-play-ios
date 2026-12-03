import * as FileSystem from 'expo-file-system/legacy';

const IMAGE_CACHE_DIR = `${FileSystem.documentDirectory ?? ''}dva_image_cache/`;
const IMAGE_CACHE_INDEX_FILE = `${FileSystem.documentDirectory ?? ''}dva_image_cache_index.json`;
const DEFAULT_RETENTION_DAYS = 14;
const REVALIDATE_INTERVAL_MS = 3 * 60 * 1000;
const USAGE_PERSIST_DEBOUNCE_MS = 1800;
const MAX_CONCURRENT_DOWNLOADS = 4;

export interface CachedImageEntry {
  url: string;
  fileName: string;
  localUri: string;
  cacheKey?: string;
  sizeBytes: number;
  etag?: string;
  lastModified?: string;
  contentLength?: string;
  lastUsedAt: number;
  lastCheckedAt: number;
  updatedAt: number;
}

export interface ImageCacheStats {
  count: number;
  totalBytes: number;
}

interface PersistedImageCacheIndex {
  version: number;
  entries: CachedImageEntry[];
}

const entriesByUrl = new Map<string, CachedImageEntry>();
const urlByCacheKey = new Map<string, string>();
const inFlightFetchByUrl = new Map<string, Promise<string>>();
const inFlightRevalidateByUrl = new Set<string>();
const uriListeners = new Map<string, Set<(localUri: string) => void>>();
const statsListeners = new Set<(stats: ImageCacheStats) => void>();

let initialized = false;
let initPromise: Promise<void> | null = null;
let dirEnsured = false;
let retentionDaysRuntime = DEFAULT_RETENTION_DAYS;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let lastSweepAt = 0;

let activeDownloadCount = 0;
const downloadWaiters: Array<() => void> = [];

function acquireDownloadSlot(): Promise<void> {
  if (activeDownloadCount < MAX_CONCURRENT_DOWNLOADS) {
    activeDownloadCount += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    downloadWaiters.push(() => {
      activeDownloadCount += 1;
      resolve();
    });
  });
}

function releaseDownloadSlot(): void {
  activeDownloadCount = Math.max(0, activeDownloadCount - 1);
  const next = downloadWaiters.shift();
  if (next) next();
}

function fnv1aHex(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  let h2 = 1469598103;
  for (let i = input.length - 1; i >= 0; i--) {
    h2 ^= input.charCodeAt(i);
    h2 = Math.imul(h2, 16777619) >>> 0;
  }
  return `${h.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function inferImageExtension(url: string): string {
  const clean = url.split(/[?#]/)[0] || '';
  const match = clean.match(/\.([a-zA-Z0-9]{2,5})$/);
  if (match) {
    const ext = match[1].toLowerCase();
    if (ext === 'jpg' || ext === 'jpeg' || ext === 'png' || ext === 'webp' || ext === 'gif' || ext === 'avif') {
      return ext === 'jpeg' ? 'jpg' : ext;
    }
  }
  return 'jpg';
}

export function isRemoteHttpImageUri(uri?: string | null): boolean {
  if (!uri || typeof uri !== 'string') return false;
  return /^https?:\/\//i.test(uri.trim());
}

function sanitizeHeaderValue(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function extractHeader(headers: Record<string, string> | undefined, targetKey: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined;
  const lowerTarget = targetKey.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lowerTarget) {
      return sanitizeHeaderValue(v);
    }
  }
  return undefined;
}

async function ensureCacheDirReady(): Promise<boolean> {
  if (!FileSystem.documentDirectory) return false;
  if (dirEnsured) return true;
  try {
    const info = await FileSystem.getInfoAsync(IMAGE_CACHE_DIR);
    if (!info.exists) {
      await FileSystem.makeDirectoryAsync(IMAGE_CACHE_DIR, { intermediates: true });
    }
    dirEnsured = true;
    return true;
  } catch {
    return false;
  }
}

function computeStatsSnapshot(): ImageCacheStats {
  let totalBytes = 0;
  for (const entry of entriesByUrl.values()) {
    if (entry.sizeBytes > 0) totalBytes += entry.sizeBytes;
  }
  return { count: entriesByUrl.size, totalBytes };
}

function emitStatsSnapshot(): void {
  const snap = computeStatsSnapshot();
  statsListeners.forEach((cb) => {
    try {
      cb(snap);
    } catch {}
  });
}

function emitUriUpdated(remoteUrl: string, localUri: string): void {
  const subs = uriListeners.get(remoteUrl);
  if (!subs || subs.size === 0) return;
  subs.forEach((cb) => {
    try {
      cb(localUri);
    } catch {}
  });
}

function schedulePersistIndex(): void {
  if (!FileSystem.documentDirectory) return;
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void writeIndexNow();
  }, USAGE_PERSIST_DEBOUNCE_MS);
}

async function writeIndexNow(): Promise<void> {
  if (!FileSystem.documentDirectory) return;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  try {
    const payload: PersistedImageCacheIndex = {
      version: 1,
      entries: Array.from(entriesByUrl.values()),
    };
    await FileSystem.writeAsStringAsync(IMAGE_CACHE_INDEX_FILE, JSON.stringify(payload));
  } catch {}
}

async function removeEntryInternal(url: string): Promise<number> {
  const entry = entriesByUrl.get(url);
  if (!entry) return 0;
  entriesByUrl.delete(url);
  if (entry.cacheKey && urlByCacheKey.get(entry.cacheKey) === url) {
    urlByCacheKey.delete(entry.cacheKey);
  }
  await FileSystem.deleteAsync(entry.localUri, { idempotent: true }).catch(() => {});
  return entry.sizeBytes || 0;
}

async function sweepOrphanFiles(): Promise<void> {
  if (!FileSystem.documentDirectory) return;
  try {
    const ok = await ensureCacheDirReady();
    if (!ok) return;
    const files = await FileSystem.readDirectoryAsync(IMAGE_CACHE_DIR).catch(() => [] as string[]);
    if (files.length === 0) return;
    const trackedNames = new Set<string>();
    for (const entry of entriesByUrl.values()) {
      trackedNames.add(entry.fileName);
    }
    for (const name of files) {
      if (!name || trackedNames.has(name)) continue;
      await FileSystem.deleteAsync(`${IMAGE_CACHE_DIR}${name}`, { idempotent: true }).catch(() => {});
    }
  } catch {}
}

async function pruneExpiredEntriesInternal(maxUnusedDays: number): Promise<{
  deletedCount: number;
  freedBytes: number;
}> {
  const clampedDays = Math.max(1, Math.min(90, Math.round(maxUnusedDays || DEFAULT_RETENTION_DAYS)));
  const cutoffMs = Date.now() - clampedDays * 24 * 60 * 60 * 1000;
  const expiredUrls: string[] = [];
  for (const [url, entry] of entriesByUrl.entries()) {
    if ((entry.lastUsedAt || entry.updatedAt || 0) < cutoffMs) {
      expiredUrls.push(url);
    }
  }
  let freedBytes = 0;
  let deletedCount = 0;
  for (const url of expiredUrls) {
    freedBytes += await removeEntryInternal(url);
    deletedCount += 1;
  }
  await sweepOrphanFiles();
  if (deletedCount > 0) {
    await writeIndexNow();
    emitStatsSnapshot();
  }
  lastSweepAt = Date.now();
  return { deletedCount, freedBytes };
}

/**
 * Loads the persisted image cache index once and prunes unused entries.
 */
export async function ensureImageCacheInitialized(): Promise<void> {
  if (initialized) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      await ensureCacheDirReady();
      if (FileSystem.documentDirectory) {
        const info = await FileSystem.getInfoAsync(IMAGE_CACHE_INDEX_FILE);
        if (info.exists) {
          const raw = await FileSystem.readAsStringAsync(IMAGE_CACHE_INDEX_FILE);
          const parsed = JSON.parse(raw) as Partial<PersistedImageCacheIndex>;
          if (parsed && Array.isArray(parsed.entries)) {
            for (const row of parsed.entries) {
              if (!row || typeof row.url !== 'string' || typeof row.fileName !== 'string') continue;
              const canonicalLocalUri = `${IMAGE_CACHE_DIR}${row.fileName}`;
              const fInfo = await FileSystem.getInfoAsync(canonicalLocalUri).catch(() => null);
              if (!fInfo || !fInfo.exists || ('size' in fInfo && typeof fInfo.size === 'number' && fInfo.size <= 0)) {
                if (fInfo?.exists) {
                  await FileSystem.deleteAsync(canonicalLocalUri, { idempotent: true }).catch(() => {});
                }
                continue;
              }
              const actualSize =
                'size' in fInfo && typeof fInfo.size === 'number' && fInfo.size > 0
                  ? fInfo.size
                  : Number(row.sizeBytes) || 0;
              const normalized: CachedImageEntry = {
                url: row.url,
                fileName: row.fileName,
                localUri: canonicalLocalUri,
                cacheKey: typeof row.cacheKey === 'string' && row.cacheKey ? row.cacheKey : undefined,
                sizeBytes: actualSize,
                etag: typeof row.etag === 'string' ? row.etag : undefined,
                lastModified: typeof row.lastModified === 'string' ? row.lastModified : undefined,
                contentLength: typeof row.contentLength === 'string' ? row.contentLength : undefined,
                lastUsedAt: Number(row.lastUsedAt) || Date.now(),
                lastCheckedAt: Number(row.lastCheckedAt) || 0,
                updatedAt: Number(row.updatedAt) || Date.now(),
              };
              entriesByUrl.set(normalized.url, normalized);
              if (normalized.cacheKey) {
                urlByCacheKey.set(normalized.cacheKey, normalized.url);
              }
            }
          }
        }
      }
      initialized = true;
      await pruneExpiredEntriesInternal(retentionDaysRuntime);
      emitStatsSnapshot();
    } catch {
      initialized = true;
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

/**
 * Updates active unused-retention days and immediately cleans expired entries.
 */
export async function setImageCacheAutoDeleteDays(days: number): Promise<{
  deletedCount: number;
  freedBytes: number;
}> {
  const clamped = Math.max(1, Math.min(90, Math.round(days || DEFAULT_RETENTION_DAYS)));
  retentionDaysRuntime = clamped;
  await ensureImageCacheInitialized();
  return pruneExpiredEntriesInternal(clamped);
}

/**
 * Synchronous fast-path check for an already indexed local file URI.
 */
export function getCachedImageUriSync(remoteUrl?: string | null, cacheKey?: string): string {
  const raw = (remoteUrl || '').trim();
  if (!raw || !isRemoteHttpImageUri(raw)) return raw;

  if (cacheKey) {
    const prevUrl = urlByCacheKey.get(cacheKey);
    if (prevUrl && prevUrl !== raw) {
      // Same movie image slot changed URL -> invalidate stale image in background
      void invalidateCacheSlotOnUrlChange(cacheKey, prevUrl, raw);
      return raw;
    }
  }

  const hit = entriesByUrl.get(raw);
  if (hit && hit.localUri) {
    hit.lastUsedAt = Date.now();
    if (cacheKey && hit.cacheKey !== cacheKey) {
      hit.cacheKey = cacheKey;
      urlByCacheKey.set(cacheKey, raw);
    }
    schedulePersistIndex();
    return hit.localUri;
  }
  return raw;
}

async function invalidateCacheSlotOnUrlChange(
  cacheKey: string,
  oldUrl: string,
  newUrl: string
): Promise<void> {
  await ensureImageCacheInitialized();
  if (urlByCacheKey.get(cacheKey) !== oldUrl || oldUrl === newUrl) return;
  const freed = await removeEntryInternal(oldUrl);
  urlByCacheKey.delete(cacheKey);
  if (freed > 0) {
    await writeIndexNow();
    emitStatsSnapshot();
  }
}

async function downloadAndStoreImage(
  remoteUrl: string,
  cacheKey?: string,
  existingRevisionSeed?: number
): Promise<CachedImageEntry | null> {
  if (!FileSystem.documentDirectory || !isRemoteHttpImageUri(remoteUrl)) return null;
  const dirOk = await ensureCacheDirReady();
  if (!dirOk) return null;

  await acquireDownloadSlot();
  try {
    const ext = inferImageExtension(remoteUrl);
    const revSuffix = existingRevisionSeed ? `_${existingRevisionSeed}` : '';
    const fileName = `${fnv1aHex(remoteUrl)}${revSuffix}.${ext}`;
    const targetUri = `${IMAGE_CACHE_DIR}${fileName}`;
    const tmpUri = `${targetUri}.tmp`;

    await FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => {});
    const res = await FileSystem.downloadAsync(remoteUrl, tmpUri);
    if (!res || res.status < 200 || res.status >= 400) {
      await FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => {});
      return null;
    }

    const info = await FileSystem.getInfoAsync(tmpUri).catch(() => null);
    const sizeBytes =
      info && info.exists && 'size' in info && typeof info.size === 'number' ? info.size : 0;
    if (!info || !info.exists || sizeBytes < 64) {
      await FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => {});
      return null;
    }

    const oldEntry = entriesByUrl.get(remoteUrl);
    await FileSystem.deleteAsync(targetUri, { idempotent: true }).catch(() => {});
    await FileSystem.moveAsync({ from: tmpUri, to: targetUri });

    if (oldEntry && oldEntry.localUri !== targetUri) {
      await FileSystem.deleteAsync(oldEntry.localUri, { idempotent: true }).catch(() => {});
    }

    const now = Date.now();
    const resHeaders = (res.headers || {}) as Record<string, string>;
    const entry: CachedImageEntry = {
      url: remoteUrl,
      fileName,
      localUri: targetUri,
      cacheKey: cacheKey || oldEntry?.cacheKey,
      sizeBytes,
      etag: extractHeader(resHeaders, 'etag'),
      lastModified: extractHeader(resHeaders, 'last-modified'),
      contentLength: extractHeader(resHeaders, 'content-length') || String(sizeBytes),
      lastUsedAt: now,
      lastCheckedAt: now,
      updatedAt: now,
    };

    entriesByUrl.set(remoteUrl, entry);
    if (entry.cacheKey) {
      urlByCacheKey.set(entry.cacheKey, remoteUrl);
    }
    await writeIndexNow();
    emitStatsSnapshot();
    return entry;
  } catch {
    return null;
  } finally {
    releaseDownloadSlot();
  }
}

async function revalidateExistingEntry(entry: CachedImageEntry): Promise<void> {
  if (!entry.url || inFlightRevalidateByUrl.has(entry.url)) return;
  const now = Date.now();
  if (now - (entry.lastCheckedAt || 0) < REVALIDATE_INTERVAL_MS) return;

  inFlightRevalidateByUrl.add(entry.url);
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 5500) : null;

  try {
    const reqHeaders: Record<string, string> = {};
    if (entry.etag) {
      reqHeaders['If-None-Match'] = entry.etag;
    }
    const resp = await fetch(entry.url, {
      method: 'HEAD',
      headers: reqHeaders,
      signal: controller?.signal,
    });

    entry.lastCheckedAt = Date.now();

    if (resp.status === 304) {
      schedulePersistIndex();
      return;
    }
    if (!resp.ok) {
      schedulePersistIndex();
      return;
    }

    const remoteEtag = sanitizeHeaderValue(resp.headers.get('etag'));
    const remoteLastMod = sanitizeHeaderValue(resp.headers.get('last-modified'));
    const remoteLen = sanitizeHeaderValue(resp.headers.get('content-length'));

    const etagChanged = Boolean(remoteEtag && entry.etag && remoteEtag !== entry.etag);
    const lastModChanged = Boolean(remoteLastMod && entry.lastModified && remoteLastMod !== entry.lastModified);
    const lenChanged = Boolean(
      !etagChanged &&
        !lastModChanged &&
        remoteLen &&
        entry.contentLength &&
        remoteLen !== entry.contentLength
    );

    if (!etagChanged && !lastModChanged && !lenChanged) {
      // Populate headers if previously missing
      if (!entry.etag && remoteEtag) entry.etag = remoteEtag;
      if (!entry.lastModified && remoteLastMod) entry.lastModified = remoteLastMod;
      if (!entry.contentLength && remoteLen) entry.contentLength = remoteLen;
      schedulePersistIndex();
      return;
    }

    // Remote image file changed on server -> download fresh revision & replace old file
    const updated = await downloadAndStoreImage(entry.url, entry.cacheKey, Date.now());
    if (updated) {
      emitUriUpdated(entry.url, updated.localUri);
    }
  } catch {
    // Offline or timeout: keep cached image silently
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    inFlightRevalidateByUrl.delete(entry.url);
  }
}

/**
 * Ensures the given image URL is cached on disk, returns local `file://` URI
 * immediately if available, detects movie URL/header updates, and touches usage timestamp.
 */
export async function resolveOrFetchCachedImageUri(
  remoteUrl?: string | null,
  cacheKey?: string
): Promise<string> {
  const raw = (remoteUrl || '').trim();
  if (!raw || !isRemoteHttpImageUri(raw)) return raw;

  await ensureImageCacheInitialized();

  // Periodic background sweep if app stays open for hours
  if (Date.now() - lastSweepAt > 15 * 60 * 1000) {
    void pruneExpiredEntriesInternal(retentionDaysRuntime);
  }

  // If logical movie slot switched to a new image URL, purge old cached file first
  if (cacheKey) {
    const prevUrl = urlByCacheKey.get(cacheKey);
    if (prevUrl && prevUrl !== raw) {
      await invalidateCacheSlotOnUrlChange(cacheKey, prevUrl, raw);
    }
  }

  const existing = entriesByUrl.get(raw);
  if (existing) {
    const fInfo = await FileSystem.getInfoAsync(existing.localUri).catch(() => null);
    if (fInfo && fInfo.exists) {
      existing.lastUsedAt = Date.now();
      if (cacheKey && existing.cacheKey !== cacheKey) {
        existing.cacheKey = cacheKey;
        urlByCacheKey.set(cacheKey, raw);
      }
      schedulePersistIndex();
      void revalidateExistingEntry(existing);
      return existing.localUri;
    }
    await removeEntryInternal(raw);
  }

  const inflight = inFlightFetchByUrl.get(raw);
  if (inflight) {
    return inflight;
  }

  const job = (async () => {
    const stored = await downloadAndStoreImage(raw, cacheKey);
    if (stored) {
      emitUriUpdated(raw, stored.localUri);
      return stored.localUri;
    }
    return raw;
  })().finally(() => {
    if (inFlightFetchByUrl.get(raw) === job) {
      inFlightFetchByUrl.delete(raw);
    }
  });

  inFlightFetchByUrl.set(raw, job);
  return job;
}

/**
 * Subscribes a live image view to background revalidation updates for a remote URL.
 */
export function subscribeImageCacheKey(
  remoteUrl: string,
  cb: (localUri: string) => void
): () => void {
  if (!remoteUrl || !isRemoteHttpImageUri(remoteUrl)) return () => {};
  let set = uriListeners.get(remoteUrl);
  if (!set) {
    set = new Set();
    uriListeners.set(remoteUrl, set);
  }
  set.add(cb);
  return () => {
    const cur = uriListeners.get(remoteUrl);
    if (!cur) return;
    cur.delete(cb);
    if (cur.size === 0) {
      uriListeners.delete(remoteUrl);
    }
  };
}

/**
 * Returns total cached image count and byte size on disk.
 */
export async function getImageCacheStats(): Promise<ImageCacheStats> {
  await ensureImageCacheInitialized();
  return computeStatsSnapshot();
}

/**
 * Subscribes to live image cache size/count updates.
 */
export function subscribeImageCacheStats(cb: (stats: ImageCacheStats) => void): () => void {
  statsListeners.add(cb);
  if (initialized) {
    try {
      cb(computeStatsSnapshot());
    } catch {}
  } else {
    void ensureImageCacheInitialized().then(() => {
      try {
        cb(computeStatsSnapshot());
      } catch {}
    });
  }
  return () => {
    statsListeners.delete(cb);
  };
}

/**
 * Runs expiration cleanup immediately using the provided (or current runtime) day threshold.
 */
export async function enforceImageCacheRetention(
  maxUnusedDays?: number
): Promise<{ deletedCount: number; freedBytes: number }> {
  await ensureImageCacheInitialized();
  return pruneExpiredEntriesInternal(maxUnusedDays ?? retentionDaysRuntime);
}

/**
 * Deletes every cached movie image file and clears the index.
 */
export async function clearImageCacheWithStats(): Promise<{
  deletedCount: number;
  freedBytes: number;
}> {
  await ensureImageCacheInitialized();
  const prevStats = computeStatsSnapshot();
  entriesByUrl.clear();
  urlByCacheKey.clear();
  inFlightRevalidateByUrl.clear();

  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }

  let actualDirBytes = 0;
  try {
    if (FileSystem.documentDirectory) {
      const files = await FileSystem.readDirectoryAsync(IMAGE_CACHE_DIR).catch(() => [] as string[]);
      for (const f of files) {
        const uri = `${IMAGE_CACHE_DIR}${f}`;
        const fInfo = await FileSystem.getInfoAsync(uri).catch(() => null);
        if (fInfo && fInfo.exists && 'size' in fInfo && typeof fInfo.size === 'number') {
          actualDirBytes += fInfo.size;
        }
      }
      await FileSystem.deleteAsync(IMAGE_CACHE_DIR, { idempotent: true }).catch(() => {});
      dirEnsured = false;
      await ensureCacheDirReady();
    }
  } catch {}

  await FileSystem.deleteAsync(IMAGE_CACHE_INDEX_FILE, { idempotent: true }).catch(() => {});
  emitStatsSnapshot();
  return {
    deletedCount: prevStats.count,
    freedBytes: Math.max(prevStats.totalBytes, actualDirBytes),
  };
}
