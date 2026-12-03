import * as FileSystem from 'expo-file-system/legacy';
import { MovieItem, StreamResolvedData } from '../types/models';

const PAGE_CACHE_DIR = `${FileSystem.documentDirectory ?? ''}dva_api_cache/`;
const PAGE_CACHE_INDEX_FILE = `${FileSystem.documentDirectory ?? ''}dva_api_cache_index.json`;
const DEFAULT_RETENTION_DAYS = 14;
const INDEX_PERSIST_DEBOUNCE_MS = 1200;

export interface PageCacheStats {
  count: number;
  totalBytes: number;
}

export interface SearchHistoryData {
  keywords: string[];
  movies: MovieItem[];
}

interface PersistedPageIndexEntry {
  key: string;
  fileName: string;
  sizeBytes: number;
  updatedAt: number;
  lastUsedAt: number;
  userScoped: boolean;
}

interface PersistedPageCacheIndex {
  version: number;
  entries: PersistedPageIndexEntry[];
}

interface MemoryCacheRecord<T = unknown> {
  meta: PersistedPageIndexEntry;
  data: T;
}

const memoryByKey = new Map<string, MemoryCacheRecord>();
const statsListeners = new Set<(stats: PageCacheStats) => void>();

let initialized = false;
let initPromise: Promise<void> | null = null;
let dirEnsured = false;
let retentionDaysRuntime = DEFAULT_RETENTION_DAYS;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let lastSweepAt = 0;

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

function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

async function ensureCacheDirReady(): Promise<boolean> {
  if (!FileSystem.documentDirectory) return false;
  if (dirEnsured) return true;
  try {
    const info = await FileSystem.getInfoAsync(PAGE_CACHE_DIR);
    if (!info.exists) {
      await FileSystem.makeDirectoryAsync(PAGE_CACHE_DIR, { intermediates: true });
    }
    dirEnsured = true;
    return true;
  } catch {
    return false;
  }
}

function computeStatsSnapshot(): PageCacheStats {
  let totalBytes = 0;
  for (const rec of memoryByKey.values()) {
    if (rec.meta.sizeBytes > 0) totalBytes += rec.meta.sizeBytes;
  }
  return { count: memoryByKey.size, totalBytes };
}

function emitStatsSnapshot(): void {
  const snap = computeStatsSnapshot();
  statsListeners.forEach((cb) => {
    try {
      cb(snap);
    } catch {}
  });
}

function schedulePersistIndex(): void {
  if (!FileSystem.documentDirectory) return;
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void writeIndexNow();
  }, INDEX_PERSIST_DEBOUNCE_MS);
}

async function writeIndexNow(): Promise<void> {
  if (!FileSystem.documentDirectory) return;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  try {
    const payload: PersistedPageCacheIndex = {
      version: 1,
      entries: Array.from(memoryByKey.values()).map((r) => r.meta),
    };
    const tmpFile = `${PAGE_CACHE_INDEX_FILE}.tmp`;
    await FileSystem.writeAsStringAsync(tmpFile, JSON.stringify(payload));
    await FileSystem.deleteAsync(PAGE_CACHE_INDEX_FILE, { idempotent: true }).catch(() => {});
    await FileSystem.moveAsync({ from: tmpFile, to: PAGE_CACHE_INDEX_FILE });
  } catch {}
}

async function removeEntryInternal(key: string): Promise<number> {
  const existing = memoryByKey.get(key);
  if (!existing) return 0;
  memoryByKey.delete(key);
  if (FileSystem.documentDirectory) {
    await FileSystem.deleteAsync(`${PAGE_CACHE_DIR}${existing.meta.fileName}`, {
      idempotent: true,
    }).catch(() => {});
  }
  return existing.meta.sizeBytes || 0;
}

async function sweepOrphanFiles(): Promise<void> {
  if (!FileSystem.documentDirectory) return;
  try {
    const ok = await ensureCacheDirReady();
    if (!ok) return;
    const files = await FileSystem.readDirectoryAsync(PAGE_CACHE_DIR).catch(() => [] as string[]);
    if (files.length === 0) return;
    const tracked = new Set<string>();
    for (const rec of memoryByKey.values()) {
      tracked.add(rec.meta.fileName);
    }
    for (const f of files) {
      if (!f || tracked.has(f)) continue;
      await FileSystem.deleteAsync(`${PAGE_CACHE_DIR}${f}`, { idempotent: true }).catch(() => {});
    }
  } catch {}
}

async function pruneExpiredEntriesInternal(maxUnusedDays: number): Promise<{
  deletedCount: number;
  freedBytes: number;
}> {
  const clampedDays = Math.max(1, Math.min(90, Math.round(maxUnusedDays || DEFAULT_RETENTION_DAYS)));
  const cutoffMs = Date.now() - clampedDays * 24 * 60 * 60 * 1000;
  const expiredKeys: string[] = [];
  for (const [k, rec] of memoryByKey.entries()) {
    if ((rec.meta.lastUsedAt || rec.meta.updatedAt || 0) < cutoffMs) {
      expiredKeys.push(k);
    }
  }
  let freedBytes = 0;
  let deletedCount = 0;
  for (const k of expiredKeys) {
    freedBytes += await removeEntryInternal(k);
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
 * Loads the persisted page API cache index and preloads cached JSON payloads into RAM
 * so synchronous screen reads work immediately even after a cold restart.
 */
export async function ensurePageCacheInitialized(): Promise<void> {
  if (initialized) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      await ensureCacheDirReady();
      if (FileSystem.documentDirectory) {
        const info = await FileSystem.getInfoAsync(PAGE_CACHE_INDEX_FILE);
        if (info.exists) {
          const raw = await FileSystem.readAsStringAsync(PAGE_CACHE_INDEX_FILE);
          const parsed = JSON.parse(raw) as Partial<PersistedPageCacheIndex>;
          if (parsed && Array.isArray(parsed.entries)) {
            await Promise.all(
              parsed.entries.map(async (row) => {
                if (!row || typeof row.key !== 'string' || typeof row.fileName !== 'string') return;
                if (memoryByKey.has(row.key)) return;
                const fileUri = `${PAGE_CACHE_DIR}${row.fileName}`;
                try {
                  const fInfo = await FileSystem.getInfoAsync(fileUri);
                  if (!fInfo || !fInfo.exists) return;
                  const jsonRaw = await FileSystem.readAsStringAsync(fileUri);
                  if (!jsonRaw) return;
                  const data = JSON.parse(jsonRaw);
                  if (memoryByKey.has(row.key)) return;
                  const actualSize =
                    'size' in fInfo && typeof fInfo.size === 'number' && fInfo.size > 0
                      ? fInfo.size
                      : Number(row.sizeBytes) || utf8ByteLength(jsonRaw);
                  memoryByKey.set(row.key, {
                    meta: {
                      key: row.key,
                      fileName: row.fileName,
                      sizeBytes: actualSize,
                      updatedAt: Number(row.updatedAt) || Date.now(),
                      lastUsedAt: Number(row.lastUsedAt) || Date.now(),
                      userScoped: Boolean(row.userScoped),
                    },
                    data,
                  });
                } catch {
                  await FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => {});
                }
              })
            );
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
 * Synchronous 0ms cache lookup from RAM.
 */
export function getCachedPageSync<T>(key: string): { data: T; updatedAt: number } | null {
  const hit = memoryByKey.get(key);
  if (!hit) return null;
  hit.meta.lastUsedAt = Date.now();
  schedulePersistIndex();
  if (initialized && Date.now() - lastSweepAt > 15 * 60 * 1000) {
    void pruneExpiredEntriesInternal(retentionDaysRuntime);
  }
  return {
    data: hit.data as T,
    updatedAt: hit.meta.updatedAt,
  };
}

/**
 * Stores a page API payload in RAM immediately and persists it atomically to disk.
 */
export async function setCachedPage<T>(
  key: string,
  data: T,
  opts?: { userScoped?: boolean }
): Promise<void> {
  if (!key) return;
  const now = Date.now();
  const fileName = `${fnv1aHex(key)}.json`;
  const userScoped = Boolean(opts?.userScoped);
  let serialized = '';
  try {
    serialized = JSON.stringify(data);
  } catch {
    return;
  }
  const sizeBytes = utf8ByteLength(serialized);
  const meta: PersistedPageIndexEntry = {
    key,
    fileName,
    sizeBytes,
    updatedAt: now,
    lastUsedAt: now,
    userScoped,
  };
  memoryByKey.set(key, { meta, data });
  emitStatsSnapshot();

  if (!FileSystem.documentDirectory) return;
  try {
    const ok = await ensureCacheDirReady();
    if (!ok) return;
    const targetUri = `${PAGE_CACHE_DIR}${fileName}`;
    const tmpUri = `${targetUri}.tmp`;
    await FileSystem.writeAsStringAsync(tmpUri, serialized);
    await FileSystem.deleteAsync(targetUri, { idempotent: true }).catch(() => {});
    await FileSystem.moveAsync({ from: tmpUri, to: targetUri });
    schedulePersistIndex();
  } catch {}
}

/**
 * Removes a single cached page entry from RAM and disk.
 */
export async function removeCachedPage(key: string): Promise<void> {
  if (!key) return;
  const freed = await removeEntryInternal(key);
  if (freed > 0) {
    await writeIndexNow();
    emitStatsSnapshot();
  }
}

/**
 * Updates unused retention days and prunes expired page caches immediately.
 */
export async function setPageCacheAutoDeleteDays(days: number): Promise<{
  deletedCount: number;
  freedBytes: number;
}> {
  const clamped = Math.max(1, Math.min(90, Math.round(days || DEFAULT_RETENTION_DAYS)));
  retentionDaysRuntime = clamped;
  await ensurePageCacheInitialized();
  return pruneExpiredEntriesInternal(clamped);
}

/**
 * Returns total cached page count and disk size.
 */
export async function getPageCacheStats(): Promise<PageCacheStats> {
  await ensurePageCacheInitialized();
  return computeStatsSnapshot();
}

/**
 * Subscribes to live page cache size/count updates.
 */
export function subscribePageCacheStats(cb: (stats: PageCacheStats) => void): () => void {
  statsListeners.add(cb);
  if (initialized) {
    try {
      cb(computeStatsSnapshot());
    } catch {}
  } else {
    void ensurePageCacheInitialized().then(() => {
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
 * Deletes every cached API page entry and clears the disk directory + index.
 */
export async function clearPageCacheWithStats(): Promise<{
  deletedCount: number;
  freedBytes: number;
}> {
  await ensurePageCacheInitialized();
  const prevStats = computeStatsSnapshot();
  memoryByKey.clear();
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }

  let actualDirBytes = 0;
  try {
    if (FileSystem.documentDirectory) {
      const files = await FileSystem.readDirectoryAsync(PAGE_CACHE_DIR).catch(() => [] as string[]);
      for (const f of files) {
        const uri = `${PAGE_CACHE_DIR}${f}`;
        const fInfo = await FileSystem.getInfoAsync(uri).catch(() => null);
        if (fInfo && fInfo.exists && 'size' in fInfo && typeof fInfo.size === 'number') {
          actualDirBytes += fInfo.size;
        }
      }
      await FileSystem.deleteAsync(PAGE_CACHE_DIR, { idempotent: true }).catch(() => {});
      dirEnsured = false;
      await ensureCacheDirReady();
    }
  } catch {}

  await FileSystem.deleteAsync(PAGE_CACHE_INDEX_FILE, { idempotent: true }).catch(() => {});
  emitStatsSnapshot();
  return {
    deletedCount: prevStats.count,
    freedBytes: Math.max(prevStats.totalBytes, actualDirBytes),
  };
}

/**
 * Removes all user-scoped cached pages (called on logout so another account never sees old user state).
 */
export async function clearUserScopedPageCache(): Promise<void> {
  await ensurePageCacheInitialized();
  const toDelete: string[] = [];
  for (const [k, rec] of memoryByKey.entries()) {
    if (rec.meta.userScoped) {
      toDelete.push(k);
    }
  }
  if (toDelete.length === 0) return;
  for (const k of toDelete) {
    await removeEntryInternal(k);
  }
  await writeIndexNow();
  emitStatsSnapshot();
}

// ── Search History Helpers ──

const SEARCH_HISTORY_KEY = 'search:history';
const MAX_SEARCH_HISTORY_ITEMS = 12;

export function getSearchHistorySync(): SearchHistoryData {
  const hit = getCachedPageSync<SearchHistoryData>(SEARCH_HISTORY_KEY);
  if (!hit?.data) return { keywords: [], movies: [] };
  return {
    keywords: Array.isArray(hit.data.keywords) ? hit.data.keywords : [],
    movies: Array.isArray(hit.data.movies) ? hit.data.movies : [],
  };
}

export async function recordSearchKeyword(keyword: string): Promise<SearchHistoryData> {
  const clean = keyword.trim();
  if (!clean) return getSearchHistorySync();
  const prev = getSearchHistorySync();
  const lower = clean.toLowerCase();
  const nextKeywords = [
    clean,
    ...prev.keywords.filter((k) => k.trim().toLowerCase() !== lower),
  ].slice(0, MAX_SEARCH_HISTORY_ITEMS);
  const next: SearchHistoryData = { keywords: nextKeywords, movies: prev.movies };
  await setCachedPage(SEARCH_HISTORY_KEY, next, { userScoped: true });
  return next;
}

export async function recordSearchMovie(movie: MovieItem): Promise<SearchHistoryData> {
  if (!movie || !movie.videos_id) return getSearchHistorySync();
  const prev = getSearchHistorySync();
  const nextMovies = [
    movie,
    ...prev.movies.filter((m) => m.videos_id !== movie.videos_id),
  ].slice(0, MAX_SEARCH_HISTORY_ITEMS);
  const next: SearchHistoryData = { keywords: prev.keywords, movies: nextMovies };
  await setCachedPage(SEARCH_HISTORY_KEY, next, { userScoped: true });
  return next;
}

export async function removeSearchKeyword(keyword: string): Promise<SearchHistoryData> {
  const lower = keyword.trim().toLowerCase();
  const prev = getSearchHistorySync();
  const next: SearchHistoryData = {
    keywords: prev.keywords.filter((k) => k.trim().toLowerCase() !== lower),
    movies: prev.movies,
  };
  await setCachedPage(SEARCH_HISTORY_KEY, next, { userScoped: true });
  return next;
}

export async function removeSearchMovie(videosId: number): Promise<SearchHistoryData> {
  const prev = getSearchHistorySync();
  const next: SearchHistoryData = {
    keywords: prev.keywords,
    movies: prev.movies.filter((m) => m.videos_id !== videosId),
  };
  await setCachedPage(SEARCH_HISTORY_KEY, next, { userScoped: true });
  return next;
}

export async function clearSearchHistory(): Promise<SearchHistoryData> {
  const empty: SearchHistoryData = { keywords: [], movies: [] };
  await removeCachedPage(SEARCH_HISTORY_KEY);
  return empty;
}

// ── Player Server Preference & Stream Metadata Cache ──

function playerSrvPrefKey(videosId: number, streamCode: string): string {
  return `player_srv_pref:${videosId || 0}:${streamCode}`;
}

function playerStreamMetaKey(videosId: number, streamCode: string): string {
  return `player_stream_meta:${videosId || 0}:${streamCode}`;
}

export function getPlayerServerPrefSync(videosId: number, streamCode: string): string | null {
  if (!streamCode) return null;
  const hit = getCachedPageSync<string>(playerSrvPrefKey(videosId, streamCode));
  return typeof hit?.data === 'string' && hit.data ? hit.data : null;
}

export async function setPlayerServerPref(
  videosId: number,
  streamCode: string,
  serverId: string
): Promise<void> {
  if (!streamCode || !serverId) return;
  await setCachedPage(playerSrvPrefKey(videosId, streamCode), serverId, { userScoped: true });
}

export function getPlayerStreamMetaSync(
  videosId: number,
  streamCode: string
): StreamResolvedData | null {
  if (!streamCode) return null;
  const hit = getCachedPageSync<StreamResolvedData>(playerStreamMetaKey(videosId, streamCode));
  return hit?.data || null;
}

export async function setPlayerStreamMeta(
  videosId: number,
  streamCode: string,
  meta: StreamResolvedData
): Promise<void> {
  if (!streamCode || !meta) return;
  await setCachedPage(playerStreamMetaKey(videosId, streamCode), meta, { userScoped: true });
}
