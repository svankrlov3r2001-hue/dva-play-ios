import * as FileSystem from 'expo-file-system/legacy';
import { AppState } from 'react-native';
import {
  ShortsPreloadCountOption,
  ShortsStorageLimitGbOption,
} from '../types/models';
import {
  isOfflineDownloadBusy,
  isOnlinePlaybackStreamingNow,
  subscribeDownloadPriorityEvents,
} from './downloadService';
import {
  getNativeNetworkInfo,
  setNativeBackgroundDownloadChannelActive,
} from './localMediaServer';
import { isOnCellularNetwork, probeConnectivity } from './networkService';
import { fetchShortsBatch, ShortClipItem } from './shortsService';
import { encodeSubtitlePathUrl } from './subtitleService';

const SHORTS_PRELOAD_DIR = `${FileSystem.documentDirectory ?? ''}dva_shorts_preload/`;
const SHORTS_PRELOAD_INDEX = `${FileSystem.documentDirectory ?? ''}dva_shorts_preload_index.json`;
const DEFAULT_SHORT_SERVER_BASE = 'https://balancing.dangvietanh.com';

const KEEP_BEHIND_COUNT = 5;
const MIN_VALID_SHORT_MP4_BYTES = 128 * 1024;
const MAX_WATCHED_HISTORY_KEYS = 400;

export type ShortsPreloadPauseReason =
  | 'none'
  | 'disabled'
  | 'watching_online'
  | 'offline_priority'
  | 'shorts_streaming'
  | 'wifi_only'
  | 'no_network'
  | 'storage_limit'
  | 'completed';

export interface ShortsPreloadPolicy {
  enabled: boolean;
  preloadCount: ShortsPreloadCountOption;
  limitGb: ShortsStorageLimitGbOption;
  allowCellular: boolean;
}

export type PreloadedShortStatus =
  | 'queued'
  | 'preparing'
  | 'downloading'
  | 'ready'
  | 'failed';

export interface PreloadedShortRecord {
  id: string;
  clipKey: string;
  item: ShortClipItem;
  status: PreloadedShortStatus;
  localVideoUri?: string;
  localSubVnUri?: string;
  localSubEnUri?: string;
  actualStartSec: number;
  durationSec: number;
  sizeBytes: number;
  progress: number;
  createdAt: number;
  lastWatchedAt?: number;
  evicted?: boolean;
  error?: string;
}

interface PersistedPreloadManifest {
  version: number;
  cursorIndex: number;
  deck: PreloadedShortRecord[];
  watchedHistoryKeys: string[];
}

export interface ShortsPreloadStats {
  enabled: boolean;
  readyCount: number;
  activeDeckCount: number;
  targetCount: number;
  totalBytes: number;
  limitBytes: number;
  limitGb: number;
  isDownloading: boolean;
  currentTitle: string;
  currentProgress: number;
  pauseReason: ShortsPreloadPauseReason;
  readyRevision: number;
}

export interface ResolvedShortPlaybackSource {
  mode: 'local_trimmed' | 'server_trimmed' | 'remote_full';
  uri: string;
  actualStartSec: number;
  durationSec: number;
  localSubVnUri?: string;
  localSubEnUri?: string;
}

type StatsListener = (stats: ShortsPreloadStats) => void;

const listeners = new Set<StatsListener>();

let policy: ShortsPreloadPolicy = {
  enabled: true,
  preloadCount: 10,
  limitGb: 10,
  allowCellular: false,
};

let deck: PreloadedShortRecord[] = [];
let cursorIndex = 0;
let watchedHistoryKeys: string[] = [];

let initialized = false;
let initPromise: Promise<void> | null = null;
let saveQueuePromise: Promise<void> = Promise.resolve();
let workerRunning = false;
let currentAbortController: AbortController | null = null;
let currentDownloadResumable: FileSystem.DownloadResumable | null = null;
let shortsOnlineStreamingActive = false;
let lastPauseReason: ShortsPreloadPauseReason = 'none';
let currentDownloadingTitle = '';
let currentDownloadingProgress = 0;
let readyRevision = 0;
let batchFetchPromise: Promise<void> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
const transientRetryCounts = new Map<string, number>();
let priorityUnsubscribe: (() => void) | null = null;
let appStateSub: { remove: () => void } | null = null;
let lastGuardChannelActive = false;

function hashShortKey(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function normalizeClipKey(item: ShortClipItem): string {
  if (item.shortClipKey && item.shortClipKey.trim()) {
    return item.shortClipKey.trim();
  }
  const start = Math.max(0, Math.floor(item.startSec || 0));
  const dur = Math.max(20, Math.min(600, Math.floor(item.clipDurationSec || 60)));
  return `${item.fileKey}__s${start}_d${dur}`;
}

function getShortServerBase(item: ShortClipItem): string {
  return (item.shortServerBaseUrl || DEFAULT_SHORT_SERVER_BASE).replace(/\/+$/, '');
}

async function ensurePreloadDir(): Promise<boolean> {
  if (!FileSystem.documentDirectory) return false;
  try {
    const info = await FileSystem.getInfoAsync(SHORTS_PRELOAD_DIR);
    if (!info.exists) {
      await FileSystem.makeDirectoryAsync(SHORTS_PRELOAD_DIR, { intermediates: true });
    }
    return true;
  } catch {
    return false;
  }
}

function getTotalPreloadBytes(): number {
  return deck.reduce((sum, rec) => {
    if (rec.evicted) return sum;
    return sum + Math.max(0, Number(rec.sizeBytes || 0));
  }, 0);
}

function getLimitBytes(): number {
  return Math.max(5, policy.limitGb) * 1024 * 1024 * 1024;
}

function syncShortsBgGuard(active: boolean): void {
  if (lastGuardChannelActive === active) return;
  lastGuardChannelActive = active;
  try {
    setNativeBackgroundDownloadChannelActive('shorts', active);
  } catch {}
}

function getAliveAheadSlice(maxCount: number): PreloadedShortRecord[] {
  const safeCursor = Math.max(0, Math.min(deck.length, cursorIndex));
  const result: PreloadedShortRecord[] = [];
  for (let i = safeCursor; i < deck.length && result.length < maxCount; i++) {
    const rec = deck[i];
    if (rec && !rec.evicted && rec.status !== 'failed') {
      result.push(rec);
    }
  }
  return result;
}

export function getShortsPreloadStats(): ShortsPreloadStats {
  const windowSlice = getAliveAheadSlice(policy.preloadCount);
  const readyInWindow = windowSlice.filter((r) => r.status === 'ready').length;
  const activeCount = deck.filter((r) => !r.evicted && r.status !== 'failed').length;

  return {
    enabled: policy.enabled,
    readyCount: readyInWindow,
    activeDeckCount: activeCount,
    targetCount: policy.preloadCount,
    totalBytes: getTotalPreloadBytes(),
    limitBytes: getLimitBytes(),
    limitGb: policy.limitGb,
    isDownloading: workerRunning,
    currentTitle: currentDownloadingTitle,
    currentProgress: currentDownloadingProgress,
    pauseReason: lastPauseReason,
    readyRevision,
  };
}

function notifyListeners(): void {
  const snapshot = getShortsPreloadStats();
  for (const cb of Array.from(listeners)) {
    try {
      cb(snapshot);
    } catch {}
  }
}

export function subscribeShortsPreload(listener: StatsListener): () => void {
  listeners.add(listener);
  try {
    listener(getShortsPreloadStats());
  } catch {}
  return () => {
    listeners.delete(listener);
  };
}

function persistManifest(): void {
  if (!FileSystem.documentDirectory) return;
  const snapshot: PersistedPreloadManifest = {
    version: 2,
    cursorIndex,
    deck: deck.map((r) => ({ ...r })),
    watchedHistoryKeys: watchedHistoryKeys.slice(-MAX_WATCHED_HISTORY_KEYS),
  };
  saveQueuePromise = saveQueuePromise
    .then(() =>
      FileSystem.writeAsStringAsync(SHORTS_PRELOAD_INDEX, JSON.stringify(snapshot)).catch(() => {})
    )
    .catch(() => {});
}

async function deleteRecordFiles(rec: PreloadedShortRecord): Promise<void> {
  const targets = [rec.localVideoUri, rec.localSubVnUri, rec.localSubEnUri].filter(
    (u): u is string => Boolean(u)
  );
  for (const uri of targets) {
    await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
  }
}

function isWifiBlockedNow(): boolean {
  if (policy.allowCellular) return false;
  const netInfo = getNativeNetworkInfo();
  if (netInfo) {
    if (!netInfo.isConnected) return false; // handled by no_network
    if (netInfo.isCellular || !netInfo.isWifi) return true;
  }
  return isOnCellularNetwork();
}

function abortActiveWork(): void {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  if (currentAbortController) {
    try {
      currentAbortController.abort();
    } catch {}
  }
  if (currentDownloadResumable) {
    try {
      currentDownloadResumable.cancelAsync().catch(() => {});
    } catch {}
  }
}

function computePriorityPauseReason(): ShortsPreloadPauseReason {
  if (!policy.enabled) return 'disabled';
  if (isOnlinePlaybackStreamingNow()) return 'watching_online';
  if (isOfflineDownloadBusy()) return 'offline_priority';
  const netInfo = getNativeNetworkInfo();
  if (netInfo && !netInfo.isConnected) return 'no_network';
  if (isWifiBlockedNow()) return 'wifi_only';
  return 'none';
}

function recordWatchedKey(id: string): void {
  if (!id) return;
  if (!watchedHistoryKeys.includes(id)) {
    watchedHistoryKeys.push(id);
    if (watchedHistoryKeys.length > MAX_WATCHED_HISTORY_KEYS) {
      watchedHistoryKeys = watchedHistoryKeys.slice(-MAX_WATCHED_HISTORY_KEYS);
    }
  }
}

async function ensureDeckFilled(): Promise<void> {
  if (!policy.enabled) return;
  if (batchFetchPromise) return batchFetchPromise;

  const activeAhead = deck
    .slice(Math.max(0, cursorIndex))
    .filter((r) => !r.evicted && r.status !== 'failed').length;
  const needed = policy.preloadCount - activeAhead;
  if (needed <= 0) return;

  batchFetchPromise = (async () => {
    try {
      const fetchCount = Math.max(10, Math.min(30, needed + 5));
      const existingKeys = new Set<string>([
        ...watchedHistoryKeys,
        ...deck.map((d) => d.id),
      ]);
      const batch = await fetchShortsBatch(fetchCount, Array.from(existingKeys));
      if (!batch || batch.length === 0) return;

      const knownIds = new Set(deck.map((d) => d.id));
      let added = 0;
      for (const clip of batch) {
        if (knownIds.has(clip.id)) continue;
        knownIds.add(clip.id);
        const clipKey = normalizeClipKey(clip);
        deck.push({
          id: clip.id,
          clipKey,
          item: {
            ...clip,
            shortClipKey: clipKey,
            shortServerBaseUrl: getShortServerBase(clip),
          },
          status: 'queued',
          actualStartSec: clip.startSec,
          durationSec: clip.clipDurationSec || 60,
          sizeBytes: 0,
          progress: 0,
          createdAt: Date.now(),
        });
        added++;
      }
      if (added > 0) {
        persistManifest();
        notifyListeners();
      }
    } catch {
    } finally {
      batchFetchPromise = null;
    }
  })();

  return batchFetchPromise;
}

async function reclaimStorageIfOverLimit(reservedNextBytes = 35 * 1024 * 1024): Promise<boolean> {
  const limitBytes = getLimitBytes();
  let curBytes = getTotalPreloadBytes();
  if (curBytes + reservedNextBytes <= limitBytes) {
    return true;
  }

  // First try evicting already-watched clips before cursorIndex (oldest first)
  const watchedCandidates = deck
    .map((rec, idx) => ({ rec, idx }))
    .filter(
      ({ rec, idx }) =>
        !rec.evicted && idx < cursorIndex && rec.localVideoUri && rec.sizeBytes > 0
    )
    .sort((a, b) => (a.rec.lastWatchedAt || a.rec.createdAt) - (b.rec.lastWatchedAt || b.rec.createdAt));

  for (const { rec } of watchedCandidates) {
    if (curBytes + reservedNextBytes <= limitBytes) break;
    curBytes = Math.max(0, curBytes - rec.sizeBytes);
    rec.evicted = true;
    rec.sizeBytes = 0;
    await deleteRecordFiles(rec);
    rec.localVideoUri = undefined;
    rec.localSubVnUri = undefined;
    rec.localSubEnUri = undefined;
  }

  if (curBytes > limitBytes) {
    // Hard enforce if user lowered storage limit (e.g. from 50GB to 10GB): trim furthest-ahead items first
    const tailCandidates = deck
      .map((rec, idx) => ({ rec, idx }))
      .filter(({ rec, idx }) => !rec.evicted && idx > cursorIndex && rec.sizeBytes > 0)
      .sort((a, b) => b.idx - a.idx);

    for (const { rec } of tailCandidates) {
      if (curBytes <= limitBytes) break;
      curBytes = Math.max(0, curBytes - rec.sizeBytes);
      rec.status = 'queued';
      rec.progress = 0;
      rec.sizeBytes = 0;
      await deleteRecordFiles(rec);
      rec.localVideoUri = undefined;
      rec.localSubVnUri = undefined;
      rec.localSubEnUri = undefined;
    }
  }

  persistManifest();
  notifyListeners();
  return getTotalPreloadBytes() + reservedNextBytes <= limitBytes;
}

async function fetchJsonWithSignal(
  url: string,
  timeoutMs: number,
  signal: AbortSignal
): Promise<any> {
  if (signal.aborted) throw new Error('ABORTED');
  const reqCtrl = new AbortController();
  const onAbort = () => reqCtrl.abort();
  signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => reqCtrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: reqCtrl.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP_${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

async function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted || ms <= 0) return;
  await new Promise<void>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function downloadPreloadSubtitle(
  rawUrl: string,
  destUri: string,
  signal: AbortSignal
): Promise<string | undefined> {
  const cleanUrl = encodeSubtitlePathUrl(rawUrl);
  if (!cleanUrl || signal.aborted) return undefined;
  const reqCtrl = new AbortController();
  const onAbort = () => reqCtrl.abort();
  signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => reqCtrl.abort(), 8000);
  try {
    const res = await fetch(cleanUrl, { signal: reqCtrl.signal });
    if (!res.ok) return undefined;
    const text = await res.text();
    if (!text || (!text.includes('WEBVTT') && !text.includes('-->'))) {
      return undefined;
    }
    await FileSystem.writeAsStringAsync(destUri, text);
    return destUri;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

async function processOneShortRecord(
  rec: PreloadedShortRecord,
  signal: AbortSignal
): Promise<void> {
  const dirReady = await ensurePreloadDir();
  if (!dirReady) {
    throw new Error('NO_PRELOAD_DIR');
  }

  const baseUrl = getShortServerBase(rec.item);
  const clipKey = rec.clipKey || normalizeClipKey(rec.item);
  const startSec = Math.max(0, Math.floor(rec.item.startSec || 0));
  const durationSec = Math.max(20, Math.min(600, Math.floor(rec.item.clipDurationSec || 60)));

  rec.status = 'preparing';
  rec.progress = 0;
  currentDownloadingTitle = rec.item.title || rec.item.fileKey;
  currentDownloadingProgress = 0;
  notifyListeners();

  // 1. Trigger 5-minute server trim on V:\public_html\ (balancing.dangvietanh.com)
  const triggerUrl =
    `${baseUrl}/download_file_gdrive_short` +
    `?name_movies=${encodeURIComponent(rec.item.fileKey)}` +
    `&start_sec=${startSec}&duration=${durationSec}`;

  let serverComplete: any = null;
  for (let busyAttempt = 0; busyAttempt < 10; busyAttempt++) {
    if (signal.aborted) throw new Error('ABORTED');
    const trigJson = await fetchJsonWithSignal(triggerUrl, 12000, signal);
    if (trigJson?.status === 'complete' && trigJson?.url) {
      serverComplete = trigJson;
      break;
    }
    if (trigJson?.status === 'busy') {
      await abortableSleep(3200, signal);
      continue;
    }
    if (trigJson?.status === 'out_of_range' || trigJson?.status === 'error') {
      throw new Error(`PERMANENT_${trigJson.status}`);
    }
    break;
  }

  // 2. Poll check_file_short until MP4 5m clip is ready
  const checkUrl =
    `${baseUrl}/check_file_short` +
    `?clip_key=${encodeURIComponent(clipKey)}` +
    `&name_movies=${encodeURIComponent(rec.item.fileKey)}` +
    `&start_sec=${startSec}&duration=${durationSec}`;

  if (!serverComplete) {
    for (let poll = 0; poll < 30; poll++) {
      if (signal.aborted) throw new Error('ABORTED');
      await abortableSleep(1800, signal);
      if (signal.aborted) throw new Error('ABORTED');

      const chkJson = await fetchJsonWithSignal(checkUrl, 8000, signal);
      if (chkJson?.status === 'complete' && chkJson?.url) {
        serverComplete = chkJson;
        break;
      }
      if (chkJson?.status === 'error') {
        throw new Error(`SERVER_CUT_ERROR_${chkJson.http_error || ''}`);
      }
      if (chkJson?.status === 'not_found') {
        throw new Error('SERVER_NOT_FOUND');
      }
      if (typeof chkJson?.progress === 'number') {
        const p = Math.max(0, Math.min(25, Math.round(chkJson.progress * 0.25)));
        rec.progress = p;
        currentDownloadingProgress = p;
        notifyListeners();
      }
    }
  }

  if (!serverComplete || !serverComplete.url) {
    throw new Error('SERVER_CUT_TIMEOUT');
  }

  const expectedServerBytes = Math.max(0, Number(serverComplete.size_bytes || 0));
  const actualStartSec = Number.isFinite(Number(serverComplete.actual_start_sec))
    ? Math.max(0, Number(serverComplete.actual_start_sec))
    : startSec;
  const actualDurationSec = Number.isFinite(Number(serverComplete.duration_sec))
    ? Math.max(10, Number(serverComplete.duration_sec))
    : durationSec;

  const hasRoom = await reclaimStorageIfOverLimit(
    expectedServerBytes > 0 ? expectedServerBytes : 35 * 1024 * 1024
  );
  if (!hasRoom) {
    throw new Error('STORAGE_LIMIT_REACHED');
  }

  if (signal.aborted) throw new Error('ABORTED');

  const safeSlug = hashShortKey(clipKey);
  const localVideoUri = `${SHORTS_PRELOAD_DIR}short_${safeSlug}.mp4`;
  const subVnUri = `${SHORTS_PRELOAD_DIR}short_${safeSlug}_vi.vtt`;
  const subEnUri = `${SHORTS_PRELOAD_DIR}short_${safeSlug}_en.vtt`;

  rec.status = 'downloading';
  rec.progress = 25;
  currentDownloadingProgress = 25;
  notifyListeners();

  // 3. Download full trimmed 5-minute MP4 directly from uploads_short/ (single stream)
  const task = FileSystem.createDownloadResumable(
    String(serverComplete.url),
    localVideoUri,
    { sessionType: FileSystem.FileSystemSessionType.FOREGROUND },
    (dp) => {
      if (signal.aborted || rec.evicted) return;
      if (dp.totalBytesExpectedToWrite > 0) {
        const dlPct = Math.round((dp.totalBytesWritten / dp.totalBytesExpectedToWrite) * 75);
        const totalPct = Math.min(99, 25 + dlPct);
        if (totalPct !== rec.progress) {
          rec.progress = totalPct;
          currentDownloadingProgress = totalPct;
          notifyListeners();
        }
      }
    }
  );
  currentDownloadResumable = task;
  const onAbort = () => {
    task.cancelAsync().catch(() => {});
  };
  signal.addEventListener('abort', onAbort, { once: true });

  let downloadedSize = 0;
  try {
    const dlRes = await task.downloadAsync();
    signal.removeEventListener('abort', onAbort);
    currentDownloadResumable = null;

    if (signal.aborted || rec.evicted) {
      await FileSystem.deleteAsync(localVideoUri, { idempotent: true }).catch(() => {});
      throw new Error('ABORTED');
    }
    if (!dlRes || dlRes.status >= 400) {
      await FileSystem.deleteAsync(localVideoUri, { idempotent: true }).catch(() => {});
      throw new Error(`HTTP_${dlRes?.status || 0}`);
    }

    const info = await FileSystem.getInfoAsync(localVideoUri);
    downloadedSize = info.exists && 'size' in info ? Number(info.size || 0) : 0;
    if (!info.exists || downloadedSize < MIN_VALID_SHORT_MP4_BYTES) {
      await FileSystem.deleteAsync(localVideoUri, { idempotent: true }).catch(() => {});
      throw new Error(`INVALID_SIZE_${downloadedSize}`);
    }
  } catch (err) {
    signal.removeEventListener('abort', onAbort);
    currentDownloadResumable = null;
    throw err;
  }

  // 4. Download optional VN/EN VTT subtitles so local Shorts playback works 100% offline
  const [savedVn, savedEn] = await Promise.all([
    rec.item.subVnUrl ? downloadPreloadSubtitle(rec.item.subVnUrl, subVnUri, signal) : Promise.resolve(undefined),
    rec.item.subEnUrl ? downloadPreloadSubtitle(rec.item.subEnUrl, subEnUri, signal) : Promise.resolve(undefined),
  ]);

  if (rec.evicted) {
    await FileSystem.deleteAsync(localVideoUri, { idempotent: true }).catch(() => {});
    if (savedVn) await FileSystem.deleteAsync(savedVn, { idempotent: true }).catch(() => {});
    if (savedEn) await FileSystem.deleteAsync(savedEn, { idempotent: true }).catch(() => {});
    return;
  }

  rec.status = 'ready';
  rec.localVideoUri = localVideoUri;
  rec.localSubVnUri = savedVn;
  rec.localSubEnUri = savedEn;
  rec.actualStartSec = actualStartSec;
  rec.durationSec = actualDurationSec;
  rec.sizeBytes = downloadedSize;
  rec.progress = 100;
  rec.error = undefined;
  readyRevision++;

  persistManifest();
  notifyListeners();
}

async function runPreloadWorkerLoop(): Promise<void> {
  if (workerRunning) return;
  workerRunning = true;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }

  try {
    while (true) {
      const pauseReason = computePriorityPauseReason();
      if (pauseReason !== 'none') {
        lastPauseReason = pauseReason;
        syncShortsBgGuard(false);
        break;
      }

      if (!(await probeConnectivity())) {
        lastPauseReason = 'no_network';
        syncShortsBgGuard(false);
        break;
      }

      await ensureDeckFilled();

      const windowSlice = getAliveAheadSlice(policy.preloadCount);
      const isPending = (r: PreloadedShortRecord) =>
        r.status === 'queued' || r.status === 'preparing' || r.status === 'downloading';
      const nextTarget =
        shortsOnlineStreamingActive && windowSlice.length > 1
          ? (windowSlice.slice(1).find(isPending) ?? windowSlice.find(isPending))
          : windowSlice.find(isPending);

      if (!nextTarget) {
        lastPauseReason = 'completed';
        syncShortsBgGuard(false);
        break;
      }

      if (!(await reclaimStorageIfOverLimit())) {
        lastPauseReason = 'storage_limit';
        syncShortsBgGuard(false);
        break;
      }

      lastPauseReason = 'none';
      syncShortsBgGuard(true);

      const ctrl = new AbortController();
      currentAbortController = ctrl;
      try {
        await processOneShortRecord(nextTarget, ctrl.signal);
        transientRetryCounts.delete(nextTarget.id);
      } catch (err: any) {
        const msg = String(err?.message || '');
        if (msg === 'ABORTED' || ctrl.signal.aborted) {
          if (nextTarget.status !== 'ready' && !nextTarget.evicted) {
            nextTarget.status = 'queued';
            nextTarget.progress = 0;
          }
          const newPause = computePriorityPauseReason();
          if (newPause !== 'none') {
            lastPauseReason = newPause;
            syncShortsBgGuard(false);
            break;
          }
        } else if (msg === 'STORAGE_LIMIT_REACHED') {
          nextTarget.status = 'queued';
          lastPauseReason = 'storage_limit';
          syncShortsBgGuard(false);
          break;
        } else {
          const isPermanent =
            msg.startsWith('PERMANENT_') ||
            msg === 'SERVER_NOT_FOUND' ||
            msg === 'HTTP_404' ||
            msg === 'HTTP_410' ||
            msg === 'NO_PRELOAD_DIR';
          const attempts = (transientRetryCounts.get(nextTarget.id) || 0) + 1;
          if (isPermanent || attempts >= 3) {
            // Permanent/out_of_range failure (or max transient retries reached) -> remove from deck & replace
            transientRetryCounts.delete(nextTarget.id);
            recordWatchedKey(nextTarget.id);
            await deleteRecordFiles(nextTarget);
            const rmIdx = deck.indexOf(nextTarget);
            if (rmIdx >= 0) {
              deck.splice(rmIdx, 1);
              if (rmIdx < cursorIndex) {
                cursorIndex = Math.max(0, cursorIndex - 1);
              }
            }
            persistManifest();
            notifyListeners();
          } else {
            // Transient error (e.g. SERVER_CUT_TIMEOUT, 5xx, network drop): keep queued and retry after backoff
            transientRetryCounts.set(nextTarget.id, attempts);
            nextTarget.status = 'queued';
            nextTarget.progress = 0;
            nextTarget.error = msg || 'TRANSIENT_ERROR';
            syncShortsBgGuard(false);
            persistManifest();
            notifyListeners();
            const delayMs = Math.min(12000, 2500 * attempts);
            if (retryTimer) {
              clearTimeout(retryTimer);
            }
            retryTimer = setTimeout(() => {
              retryTimer = null;
              triggerShortsPreloadEvaluation();
            }, delayMs);
            break;
          }
        }
      } finally {
        if (currentAbortController === ctrl) {
          currentAbortController = null;
        }
        currentDownloadingTitle = '';
        currentDownloadingProgress = 0;
      }
    }
  } finally {
    workerRunning = false;
    currentDownloadingTitle = '';
    currentDownloadingProgress = 0;
    if (lastPauseReason === 'none') {
      syncShortsBgGuard(false);
    }
    notifyListeners();
  }
}

export function triggerShortsPreloadEvaluation(): void {
  if (!initialized) return;
  const reason = computePriorityPauseReason();
  if (reason !== 'none') {
    lastPauseReason = reason;
    if (reason !== 'completed') {
      abortActiveWork();
      syncShortsBgGuard(false);
    }
    notifyListeners();
    return;
  }
  if (!workerRunning) {
    void runPreloadWorkerLoop();
  }
}

export async function initShortsPreloadService(initialPolicy: ShortsPreloadPolicy): Promise<void> {
  policy = { ...initialPolicy };
  if (initPromise) return initPromise;

  initPromise = (async () => {
    await ensurePreloadDir();
    try {
      const info = await FileSystem.getInfoAsync(SHORTS_PRELOAD_INDEX);
      if (info.exists && !info.isDirectory) {
        const raw = await FileSystem.readAsStringAsync(SHORTS_PRELOAD_INDEX);
        const parsed = JSON.parse(raw) as Partial<PersistedPreloadManifest>;
        const manifestVersion = Number(parsed?.version || 1);
        let migratedLegacyClips = manifestVersion < 2;
        if (parsed && Array.isArray(parsed.deck)) {
          const validRecords: PreloadedShortRecord[] = [];
          for (const rec of parsed.deck) {
            if (!rec || !rec.id || !rec.item || rec.evicted || rec.status === 'failed') continue;
            const isLegacy5MinClip =
              manifestVersion < 2 ||
              Number(rec.durationSec || 0) > 90 ||
              Number(rec.item?.clipDurationSec || 0) > 90 ||
              String(rec.clipKey || '').endsWith('_d300');
            if (isLegacy5MinClip) {
              migratedLegacyClips = true;
              await deleteRecordFiles(rec);
              continue;
            }
            if (rec.status === 'ready' && rec.localVideoUri) {
              const fInfo = await FileSystem.getInfoAsync(rec.localVideoUri).catch(() => null);
              const fSize = fInfo && fInfo.exists && 'size' in fInfo ? Number(fInfo.size || 0) : 0;
              if (!fInfo || !fInfo.exists || fSize < MIN_VALID_SHORT_MP4_BYTES) {
                await deleteRecordFiles(rec);
                rec.status = 'queued';
                rec.localVideoUri = undefined;
                rec.sizeBytes = 0;
                rec.progress = 0;
              } else {
                rec.sizeBytes = fSize;
              }
            } else if (rec.status === 'preparing' || rec.status === 'downloading') {
              rec.status = 'queued';
              rec.progress = 0;
            }
            validRecords.push(rec);
          }
          deck = validRecords;
          cursorIndex = migratedLegacyClips
            ? 0
            : Math.max(0, Math.min(deck.length, Number(parsed.cursorIndex) || 0));
          watchedHistoryKeys = migratedLegacyClips
            ? []
            : Array.isArray(parsed.watchedHistoryKeys)
              ? parsed.watchedHistoryKeys.slice(-MAX_WATCHED_HISTORY_KEYS)
              : [];
          if (migratedLegacyClips) {
            if (deck.length === 0) {
              await FileSystem.deleteAsync(SHORTS_PRELOAD_DIR, { idempotent: true }).catch(() => {});
              await ensurePreloadDir();
            }
            persistManifest();
          }
        }
      }
    } catch {
      deck = [];
      cursorIndex = 0;
      watchedHistoryKeys = [];
    }

    if (!priorityUnsubscribe) {
      priorityUnsubscribe = subscribeDownloadPriorityEvents(() => {
        triggerShortsPreloadEvaluation();
      });
    }
    if (!appStateSub) {
      appStateSub = AppState.addEventListener('change', (nextState) => {
        if (nextState === 'active') {
          triggerShortsPreloadEvaluation();
        }
      });
    }

    initialized = true;
    notifyListeners();
    triggerShortsPreloadEvaluation();
  })();

  return initPromise;
}

export function updateShortsPreloadPolicy(nextPolicy: Partial<ShortsPreloadPolicy>): void {
  policy = {
    ...policy,
    ...nextPolicy,
  };
  if (!policy.enabled) {
    abortActiveWork();
    lastPauseReason = 'disabled';
    syncShortsBgGuard(false);
    notifyListeners();
    return;
  }
  void reclaimStorageIfOverLimit(0).then(() => {
    triggerShortsPreloadEvaluation();
  });
}

export function setShortsOnlineStreamingActive(active: boolean): void {
  const next = Boolean(active);
  if (shortsOnlineStreamingActive === next) return;
  shortsOnlineStreamingActive = next;
  triggerShortsPreloadEvaluation();
}

export async function ensureShortsPreloadReady(): Promise<void> {
  if (initialized) return;
  if (initPromise) {
    await initPromise.catch(() => {});
  }
}

export function seedShortsDeckFromModal(clips: ShortClipItem[]): void {
  if (!initialized || !policy.enabled || !Array.isArray(clips) || clips.length === 0) return;
  const knownIds = new Set(deck.map((d) => d.id));
  const activeAhead = deck
    .slice(Math.max(0, cursorIndex))
    .filter((r) => !r.evicted && r.status !== 'failed').length;
  let room = Math.max(0, policy.preloadCount - activeAhead);
  if (room <= 0) return;

  let added = 0;
  for (const clip of clips) {
    if (room <= 0) break;
    if (!clip || !clip.id || knownIds.has(clip.id) || clip.localVideoUri) continue;
    knownIds.add(clip.id);
    const clipKey = normalizeClipKey(clip);
    deck.push({
      id: clip.id,
      clipKey,
      item: {
        ...clip,
        shortClipKey: clipKey,
        shortServerBaseUrl: getShortServerBase(clip),
      },
      status: 'queued',
      actualStartSec: clip.startSec,
      durationSec: clip.clipDurationSec || 60,
      sizeBytes: 0,
      progress: 0,
      createdAt: Date.now(),
    });
    added++;
    room--;
  }
  if (added > 0) {
    persistManifest();
    notifyListeners();
    triggerShortsPreloadEvaluation();
  }
}

/**
 * Return scheduled Shorts items ordered cleanly from current cursorIndex (prioritizing ready offline items first).
 * Reorders `deck` in-place from `safeCursor` onward so FlatList indices remain 1-1 synchronized with Sliding Window.
 */
export function getShortsPlaybackDeck(maxCount = 20): ShortClipItem[] {
  const safeCursor = Math.max(0, Math.min(deck.length, cursorIndex));
  const head = deck.slice(0, safeCursor);
  const tailAlive = deck.slice(safeCursor).filter((r) => !r.evicted && r.status !== 'failed');

  const readyTail: PreloadedShortRecord[] = [];
  const pendingTail: PreloadedShortRecord[] = [];
  for (const rec of tailAlive) {
    if (rec.status === 'ready' && rec.localVideoUri) {
      readyTail.push(rec);
    } else {
      pendingTail.push(rec);
    }
  }
  const sortedTail = [...readyTail, ...pendingTail];
  if (sortedTail.length > 0) {
    deck = [...head, ...sortedTail];
    persistManifest();
  }

  return sortedTail.slice(0, Math.max(10, maxCount)).map((rec) =>
    rec.status === 'ready' && rec.localVideoUri
      ? {
          ...rec.item,
          localVideoUri: rec.localVideoUri,
          localSubVnUri: rec.localSubVnUri,
          localSubEnUri: rec.localSubEnUri,
          isPreTrimmedClip: true,
          trimmedBaseSec: rec.actualStartSec,
          trimmedDurationSec: rec.durationSec,
        }
      : {
          ...rec.item,
          shortClipKey: rec.clipKey,
          shortServerBaseUrl: getShortServerBase(rec.item),
        }
  );
}

export function getPreloadedShortSync(item: ShortClipItem): ResolvedShortPlaybackSource | null {
  if (item.localVideoUri && item.isPreTrimmedClip) {
    return {
      mode: 'local_trimmed',
      uri: item.localVideoUri,
      actualStartSec: item.trimmedBaseSec ?? item.startSec,
      durationSec: item.trimmedDurationSec ?? item.clipDurationSec ?? 60,
      localSubVnUri: item.localSubVnUri,
      localSubEnUri: item.localSubEnUri,
    };
  }
  const found = deck.find((r) => !r.evicted && r.status === 'ready' && r.localVideoUri && r.id === item.id);
  if (found && found.localVideoUri) {
    return {
      mode: 'local_trimmed',
      uri: found.localVideoUri,
      actualStartSec: found.actualStartSec,
      durationSec: found.durationSec,
      localSubVnUri: found.localSubVnUri,
      localSubEnUri: found.localSubEnUri,
    };
  }
  return null;
}

export async function checkServerTrimmedShortFast(
  item: ShortClipItem,
  timeoutMs = 1200
): Promise<ResolvedShortPlaybackSource | null> {
  const baseUrl = getShortServerBase(item);
  const clipKey = normalizeClipKey(item);
  const startSec = Math.max(0, Math.floor(item.startSec || 0));
  const dur = Math.max(20, Math.min(600, Math.floor(item.clipDurationSec || 60)));
  const url =
    `${baseUrl}/check_file_short` +
    `?clip_key=${encodeURIComponent(clipKey)}` +
    `&name_movies=${encodeURIComponent(item.fileKey)}` +
    `&start_sec=${startSec}&duration=${dur}`;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const json = await res.json();
    if (json?.status === 'complete' && json?.url) {
      const actualStartSec = Number.isFinite(Number(json.actual_start_sec))
        ? Math.max(0, Number(json.actual_start_sec))
        : startSec;
      const durationSec = Number.isFinite(Number(json.duration_sec))
        ? Math.max(10, Number(json.duration_sec))
        : dur;
      return {
        mode: 'server_trimmed',
        uri: String(json.url),
        actualStartSec,
        durationSec,
      };
    }
  } catch {
  } finally {
    clearTimeout(timer);
  }
  return null;
}

/**
 * Sliding Window: Keep 5 watched videos behind current position.
 * Moving onto the 6th video (idx = 5) evicts and deletes the 1st video (idx = 0)
 * and schedules video #21 into the queue; moving to 7th deletes 2nd and schedules #22, etc.
 */
export function notifyShortsCursorMoved(activeIndex: number, activeItem?: ShortClipItem): void {
  let targetDeckIdx = -1;
  if (activeItem) {
    targetDeckIdx = deck.findIndex((r) => !r.evicted && r.id === activeItem.id);
    recordWatchedKey(activeItem.id);
  }
  if (targetDeckIdx < 0 && Number.isFinite(activeIndex)) {
    const nonEvicted = deck.filter((r) => !r.evicted);
    const matched = nonEvicted[Math.max(0, Math.min(nonEvicted.length - 1, activeIndex))];
    if (matched) {
      targetDeckIdx = deck.indexOf(matched);
      recordWatchedKey(matched.id);
    }
  }
  if (targetDeckIdx < 0) return;

  cursorIndex = Math.max(0, targetDeckIdx);
  deck[targetDeckIdx].lastWatchedAt = Date.now();

  // Delete physical MP4/VTT files for items where i <= targetDeckIdx - KEEP_BEHIND_COUNT
  const evictUpTo = targetDeckIdx - KEEP_BEHIND_COUNT;
  let evictedAny = false;
  for (let i = 0; i <= evictUpTo; i++) {
    const rec = deck[i];
    if (rec && !rec.evicted) {
      rec.evicted = true;
      rec.sizeBytes = 0;
      evictedAny = true;
      void deleteRecordFiles(rec).catch(() => {});
      rec.localVideoUri = undefined;
      rec.localSubVnUri = undefined;
      rec.localSubEnUri = undefined;
    }
  }

  if (evictedAny) {
    persistManifest();
    notifyListeners();
  }
  triggerShortsPreloadEvaluation();
}

/**
 * Safely compact evicted items out of `deck` after ShortsModal closes so FlatList scroll never jumps while swiping.
 */
export function commitEvictedShortsOnModalClose(): void {
  const firstAlive = deck.findIndex((r) => !r.evicted);
  if (firstAlive > 0) {
    deck = deck.slice(firstAlive);
    cursorIndex = Math.max(0, cursorIndex - firstAlive);
    persistManifest();
    notifyListeners();
  } else if (firstAlive === -1 && deck.length > 0 && deck.every((r) => r.evicted)) {
    deck = [];
    cursorIndex = 0;
    persistManifest();
    notifyListeners();
  }
  triggerShortsPreloadEvaluation();
}

export async function clearAllShortsPreloadWithStats(): Promise<{
  deletedCount: number;
  freedBytes: number;
}> {
  abortActiveWork();
  syncShortsBgGuard(false);

  const freedBytes = getTotalPreloadBytes();
  const deletedCount = deck.filter((r) => !r.evicted && (r.sizeBytes > 0 || r.localVideoUri)).length;

  deck = [];
  cursorIndex = 0;
  watchedHistoryKeys = [];
  transientRetryCounts.clear();
  readyRevision++;
  lastPauseReason = policy.enabled ? 'none' : 'disabled';

  await FileSystem.deleteAsync(SHORTS_PRELOAD_DIR, { idempotent: true }).catch(() => {});
  await FileSystem.deleteAsync(SHORTS_PRELOAD_INDEX, { idempotent: true }).catch(() => {});
  await ensurePreloadDir();

  persistManifest();
  notifyListeners();
  if (policy.enabled) {
    setTimeout(() => {
      triggerShortsPreloadEvaluation();
    }, 300);
  }
  return { deletedCount, freedBytes };
}
