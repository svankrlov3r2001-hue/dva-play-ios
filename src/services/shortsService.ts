import * as FileSystem from 'expo-file-system/legacy';
import { API_BASE_URL } from '../constants/config';
import { getApiAuthToken } from './api';
import { encodeSubtitlePathUrl, parseVttCues } from './subtitleService';
import { normalizeIndexFallbackStreamUrl } from './trailerService';

export interface ShortClipItem {
  id: string;
  fileKey: string;
  baseCode: string;
  shortClipKey?: string;
  shortServerBaseUrl?: string;
  title: string;
  episodeLabel: string;
  isTvSeries: boolean;
  videoUrl: string;
  subVnUrl: string;
  subEnUrl: string;
  localVideoUri?: string;
  localSubVnUri?: string;
  localSubEnUri?: string;
  isPreTrimmedClip?: boolean;
  trimmedBaseSec?: number;
  trimmedDurationSec?: number;
  startSec: number;
  endSec: number;
  clipDurationSec: number;
  videosId: number;
  streamCode: string;
  posterUrl: string;
  description: string;
  inWishlist: boolean;
}

export interface ShortSubtitleCue {
  start: number;
  end: number;
  text: string;
}

const DEFAULT_CLIP_DURATION_SEC = 60;
const EDGE_MARGIN_SEC = 120;
const MAX_CONCURRENT_PREFETCH = 3;
const MAX_SUBTITLE_CACHE_ENTRIES = 100;

export const SHORTS_PREFETCH_AHEAD_COUNT = 2;

export interface ShortSubtitleAvailability {
  vn: boolean;
  en: boolean;
  checkedVn: boolean;
  checkedEn: boolean;
}

const SHORTS_CACHE_DIR = `${FileSystem.cacheDirectory ?? ''}dva_shorts_cache/`;

let cacheGeneration = 0;
let activePrefetchCount = 0;
const prefetchQueue: Array<() => void> = [];
const activeAbortControllers = new Set<AbortController>();

// Full parsed VTT cues keyed by `${fileKey}|${lang}` so re-rolled windows slice instantaneously
const subtitleCueCache = new Map<string, ShortSubtitleCue[]>();
const subtitleInFlight = new Map<string, Promise<ShortSubtitleCue[]>>();
const subtitleAvailabilityMap = new Map<string, ShortSubtitleAvailability>();

function recordSubtitleAvailability(fileKey: string, lang: 'vn' | 'en', available: boolean): void {
  const cur = subtitleAvailabilityMap.get(fileKey) ?? {
    vn: false,
    en: false,
    checkedVn: false,
    checkedEn: false,
  };
  if (lang === 'vn') {
    cur.vn = available;
    cur.checkedVn = true;
  } else {
    cur.en = available;
    cur.checkedEn = true;
  }
  subtitleAvailabilityMap.set(fileKey, cur);
}

export function getCachedSubtitleAvailability(fileKey: string): ShortSubtitleAvailability {
  return (
    subtitleAvailabilityMap.get(fileKey) ?? {
      vn: false,
      en: false,
      checkedVn: false,
      checkedEn: false,
    }
  );
}

function safeCacheHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function normalizeShortItem(raw: any): ShortClipItem | null {
  if (!raw || typeof raw !== 'object') return null;

  const fileKey = String(raw.fileKey ?? raw.server_file_key ?? '').trim();
  const videoUrl = normalizeIndexFallbackStreamUrl(String(raw.videoUrl ?? raw.video_url ?? ''));
  if (!fileKey || !videoUrl) return null;

  const clipDurationSec = Math.max(
    1,
    Number(raw.clipDurationSec ?? raw.clip_duration_sec ?? DEFAULT_CLIP_DURATION_SEC) ||
      DEFAULT_CLIP_DURATION_SEC
  );
  const startSec =
    typeof raw.startSec === 'number'
      ? Math.max(0, Math.floor(raw.startSec))
      : Math.max(0, Math.floor(Number(raw.start_min ?? raw.startMin ?? 2) * 60));
  const endSec =
    typeof raw.endSec === 'number' && raw.endSec > startSec
      ? Math.floor(raw.endSec)
      : startSec + clipDurationSec;

  const baseCode = String(raw.baseCode ?? raw.base_code ?? fileKey).trim();
  const id = String(raw.id ?? `${fileKey}|${Math.floor(startSec / 60)}`);
  const shortClipKeyRaw = String(raw.shortClipKey ?? raw.short_clip_key ?? '').trim();
  const shortClipKey = shortClipKeyRaw || `${fileKey}__s${startSec}_d${clipDurationSec}`;
  const shortServerBaseUrl =
    String(raw.shortServerBaseUrl ?? raw.short_server_base_url ?? '').trim() ||
    'https://balancing.dangvietanh.com';

  return {
    id,
    fileKey,
    baseCode,
    shortClipKey,
    shortServerBaseUrl,
    title: String(raw.title ?? baseCode.replace(/\.+/g, ' ')).trim() || fileKey,
    episodeLabel: String(raw.episodeLabel ?? raw.episode_label ?? '').trim(),
    isTvSeries: Boolean(raw.isTvSeries ?? raw.is_tvseries),
    videoUrl,
    subVnUrl: String(raw.subVnUrl ?? raw.sub_vn ?? '').trim(),
    subEnUrl: String(raw.subEnUrl ?? raw.sub_en ?? '').trim(),
    startSec,
    endSec,
    clipDurationSec,
    videosId: Math.max(0, Number(raw.videosId ?? raw.videos_id ?? 0) || 0),
    streamCode: String(raw.streamCode ?? raw.stream_code ?? '').trim(),
    posterUrl: String(raw.posterUrl ?? raw.poster_url ?? '').trim(),
    description: String(raw.description ?? '').trim(),
    inWishlist: Boolean(raw.inWishlist ?? raw.in_wishlist),
  };
}

export async function fetchShortsBatch(
  count: number = 15,
  excludeKeys: string[] = []
): Promise<ShortClipItem[]> {
  const safeCount = Math.max(1, Math.min(30, Math.floor(count || 15)));
  const url = `${API_BASE_URL}/shorts.php`;

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };

  const token = getApiAuthToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
    headers['X-DVA-Token'] = token;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        count: safeCount,
        exclude: Array.isArray(excludeKeys) ? excludeKeys : [],
      }),
      signal: controller.signal,
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error('Kết nối máy chủ Shorts quá thời gian chờ.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`Phản hồi Shorts không hợp lệ (${res.status})`);
  }

  if (!res.ok || json?.success === false) {
    throw new Error(json?.error || json?.message || `Lỗi máy chủ Shorts (${res.status})`);
  }

  const rawItems = Array.isArray(json?.items) ? json.items : [];
  const items: ShortClipItem[] = [];
  for (const raw of rawItems) {
    const normalized = normalizeShortItem(raw);
    if (normalized) {
      items.push(normalized);
    }
  }
  return items;
}

function windowsOverlap(
  aStart: number,
  aEnd: number,
  existing: Array<{ start: number; end: number }>
): boolean {
  for (let i = 0; i < existing.length; i++) {
    const w = existing[i];
    if (aStart < w.end && aEnd > w.start) {
      return true;
    }
  }
  return false;
}

function recordWindow(
  fileKey: string,
  startSec: number,
  endSec: number,
  usedWindows: Map<string, Array<{ start: number; end: number }>>
): { startSec: number; endSec: number } {
  const list = usedWindows.get(fileKey) ?? [];
  list.push({ start: startSec, end: endSec });
  usedWindows.set(fileKey, list);
  return { startSec, endSec };
}

/**
 * Picks a non-overlapping 30s/60s playback window for `fileKey` given real `durationSec`,
 * avoiding the first 120s and last 120s whenever `durationSec` allows, and records the chosen window.
 */
export function pickNonOverlappingWindow(
  fileKey: string,
  durationSec: number,
  preferredStartSec: number,
  usedWindows: Map<string, Array<{ start: number; end: number }>>,
  desiredDurationSec: number = DEFAULT_CLIP_DURATION_SEC
): { startSec: number; endSec: number } {
  const clipTargetSec = Math.max(
    20,
    Math.min(300, Math.floor(desiredDurationSec || DEFAULT_CLIP_DURATION_SEC))
  );
  const minFullMarginSec = clipTargetSec + EDGE_MARGIN_SEC * 2;
  const existing = usedWindows.get(fileKey) ?? [];
  const pref = Number.isFinite(preferredStartSec) ? Math.max(0, Math.floor(preferredStartSec)) : EDGE_MARGIN_SEC;

  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    let candidate = Math.max(EDGE_MARGIN_SEC, pref);
    for (let step = 0; step < 30; step++) {
      if (!windowsOverlap(candidate, candidate + clipTargetSec, existing)) {
        break;
      }
      candidate += Math.max(60, clipTargetSec);
    }
    return recordWindow(fileKey, candidate, candidate + clipTargetSec, usedWindows);
  }

  const totalDur = Math.floor(durationSec);

  // Full-margin case: strictly enforce [120, totalDur - 120] with clipTargetSec
  if (totalDur >= minFullMarginSec) {
    const minStart = EDGE_MARGIN_SEC;
    const maxStart = Math.max(minStart, totalDur - EDGE_MARGIN_SEC - clipTargetSec);

    const clampedPref = Math.max(minStart, Math.min(maxStart, pref));
    if (!windowsOverlap(clampedPref, clampedPref + clipTargetSec, existing)) {
      return recordWindow(
        fileKey,
        clampedPref,
        clampedPref + clipTargetSec,
        usedWindows
      );
    }

    // Try minute-aligned non-overlapping candidates first, then 30s, then 15s
    for (const stepSec of [60, 30, 15]) {
      const candidates: number[] = [];
      for (let s = minStart; s <= maxStart; s += stepSec) {
        if (!windowsOverlap(s, s + clipTargetSec, existing)) {
          candidates.push(s);
        }
      }
      if (candidates.length > 0) {
        const picked = candidates[Math.floor(Math.random() * candidates.length)];
        return recordWindow(fileKey, picked, picked + clipTargetSec, usedWindows);
      }
    }

    // Check exact gaps between sorted existing windows
    const sorted = [...existing].sort((a, b) => a.start - b.start);
    let cursor = minStart;
    for (const w of sorted) {
      if (w.start - cursor >= clipTargetSec && cursor <= maxStart) {
        return recordWindow(fileKey, cursor, cursor + clipTargetSec, usedWindows);
      }
      if (w.end > cursor) {
        cursor = Math.max(cursor, Math.ceil(w.end));
      }
    }
    if (cursor <= maxStart) {
      return recordWindow(fileKey, cursor, cursor + clipTargetSec, usedWindows);
    }

    // All non-overlapping slots exhausted for this file; pick random within safe bounds
    const fallbackStart =
      minStart + Math.floor(Math.random() * Math.max(1, maxStart - minStart + 1));
    return recordWindow(
      fileKey,
      fallbackStart,
      fallbackStart + clipTargetSec,
      usedWindows
    );
  }

  // Shorter video (< minFullMarginSec): compute safe middle window
  if (totalDur <= 20) {
    return recordWindow(fileKey, 0, Math.max(1, totalDur), usedWindows);
  }

  let clipLen: number;
  let minStart: number;
  let maxStart: number;

  if (totalDur > clipTargetSec) {
    clipLen = clipTargetSec;
    const symmetricMargin = Math.floor((totalDur - clipLen) / 2);
    // Keep at least half the symmetric margin on each side so we still have room to avoid overlaps
    const edgeGuard = Math.min(EDGE_MARGIN_SEC, Math.max(10, Math.floor(symmetricMargin * 0.5)));
    minStart = edgeGuard;
    maxStart = Math.max(minStart, totalDur - edgeGuard - clipLen);
  } else {
    const trim = Math.min(20, Math.floor(totalDur * 0.1));
    minStart = trim;
    clipLen = Math.max(10, totalDur - trim * 2);
    maxStart = minStart;
  }

  const clampedPref = Math.max(minStart, Math.min(maxStart, pref));
  if (!windowsOverlap(clampedPref, clampedPref + clipLen, existing)) {
    return recordWindow(fileKey, clampedPref, clampedPref + clipLen, usedWindows);
  }

  const candidates: number[] = [];
  for (let s = minStart; s <= maxStart; s += 15) {
    if (!windowsOverlap(s, s + clipLen, existing)) {
      candidates.push(s);
    }
  }
  const chosenStart =
    candidates.length > 0
      ? candidates[Math.floor(Math.random() * candidates.length)]
      : clampedPref;

  return recordWindow(fileKey, chosenStart, chosenStart + clipLen, usedWindows);
}

async function ensureShortsCacheDir(): Promise<boolean> {
  if (!FileSystem.cacheDirectory) return false;
  try {
    await FileSystem.makeDirectoryAsync(SHORTS_CACHE_DIR, { intermediates: true });
    return true;
  } catch {
    return false;
  }
}

function acquirePrefetchSlot(): Promise<void> {
  if (activePrefetchCount < MAX_CONCURRENT_PREFETCH) {
    activePrefetchCount++;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    prefetchQueue.push(() => {
      activePrefetchCount++;
      resolve();
    });
  });
}

function releasePrefetchSlot(): void {
  activePrefetchCount = Math.max(0, activePrefetchCount - 1);
  const next = prefetchQueue.shift();
  if (next) {
    next();
  }
}

function setSubtitleCacheEntry(key: string, cues: ShortSubtitleCue[]): void {
  if (subtitleCueCache.has(key)) {
    subtitleCueCache.delete(key);
  }
  subtitleCueCache.set(key, cues);
  if (subtitleCueCache.size > MAX_SUBTITLE_CACHE_ENTRIES) {
    const oldestKey = subtitleCueCache.keys().next().value;
    if (oldestKey !== undefined) {
      subtitleCueCache.delete(oldestKey);
    }
  }
}

async function fetchAndCacheFullSubtitles(
  fileKey: string,
  lang: 'vn' | 'en',
  rawUrl: string,
  localPreloadUri?: string
): Promise<ShortSubtitleCue[]> {
  const cacheKey = `${fileKey}|${lang}`;
  const cached = subtitleCueCache.get(cacheKey);
  if (cached && cached.length > 0) {
    return cached;
  }

  if (localPreloadUri) {
    try {
      const preInfo = await FileSystem.getInfoAsync(localPreloadUri);
      if (preInfo.exists && !preInfo.isDirectory) {
        const preText = await FileSystem.readAsStringAsync(localPreloadUri);
        if (preText && (preText.includes('WEBVTT') || preText.includes('-->'))) {
          const parsedPre = parseVttCues(preText).map((c) => ({
            start: c.start,
            end: c.end,
            text: c.text,
          }));
          if (parsedPre.length > 0) {
            setSubtitleCacheEntry(cacheKey, parsedPre);
            recordSubtitleAvailability(fileKey, lang, true);
            return parsedPre;
          }
        }
      }
    } catch {}
  }

  // Return confirmed empty cache (e.g. HTTP 404 or valid empty VTT) after localPreloadUri check
  if (cached !== undefined) {
    return cached;
  }

  const existingPromise = subtitleInFlight.get(cacheKey);
  if (existingPromise) {
    return existingPromise;
  }

  const encodedUrl = encodeSubtitlePathUrl(rawUrl);
  if (!encodedUrl) {
    return [];
  }

  const genAtStart = cacheGeneration;
  const subFileUri = `${SHORTS_CACHE_DIR}sub_${safeCacheHash(cacheKey)}_${lang}.vtt`;

  const task = (async (): Promise<ShortSubtitleCue[]> => {
    try {
      // Check disk cache first if present and valid VTT
      if (FileSystem.cacheDirectory) {
        try {
          const info = await FileSystem.getInfoAsync(subFileUri);
          if (info.exists && !info.isDirectory) {
            const diskText = await FileSystem.readAsStringAsync(subFileUri);
            if (diskText && (diskText.includes('WEBVTT') || diskText.includes('-->'))) {
              const parsedDisk = parseVttCues(diskText).map((c) => ({
                start: c.start,
                end: c.end,
                text: c.text,
              }));
              if (parsedDisk.length > 0) {
                if (genAtStart === cacheGeneration) {
                  setSubtitleCacheEntry(cacheKey, parsedDisk);
                  recordSubtitleAvailability(fileKey, lang, true);
                }
                return parsedDisk;
              }
            }
            await FileSystem.deleteAsync(subFileUri, { idempotent: true }).catch(() => {});
          }
        } catch {
          // Fallback to network fetch
        }
      }

      const controller = new AbortController();
      activeAbortControllers.add(controller);
      const timer = setTimeout(() => controller.abort(), 7000);

      let vttText = '';
      let isPermanentNoSub = false;
      let isTransientFailure = false;
      try {
        const res = await fetch(encodedUrl, { signal: controller.signal });
        if (res.status === 404 || res.status === 410) {
          isPermanentNoSub = true;
        } else if (!res.ok) {
          isTransientFailure = true;
        } else {
          vttText = await res.text();
        }
      } catch {
        isTransientFailure = true;
      } finally {
        clearTimeout(timer);
        activeAbortControllers.delete(controller);
      }

      if (genAtStart !== cacheGeneration) {
        return [];
      }

      if (isPermanentNoSub) {
        setSubtitleCacheEntry(cacheKey, []);
        recordSubtitleAvailability(fileKey, lang, false);
        return [];
      }

      if (isTransientFailure) {
        // Do not poison subtitleCueCache with [] on temporary network errors/timeouts
        return [];
      }

      const looksLikeVtt = Boolean(vttText && (vttText.includes('WEBVTT') || vttText.includes('-->')));
      if (!looksLikeVtt) {
        const isHtml = Boolean(vttText && /<html|<body|<!doctype/i.test(vttText));
        if (!isHtml) {
          setSubtitleCacheEntry(cacheKey, []);
          recordSubtitleAvailability(fileKey, lang, false);
        }
        return [];
      }

      const cues: ShortSubtitleCue[] = parseVttCues(vttText).map((c) => ({
        start: c.start,
        end: c.end,
        text: c.text,
      }));

      setSubtitleCacheEntry(cacheKey, cues);
      recordSubtitleAvailability(fileKey, lang, cues.length > 0);
      if (cues.length > 0 && (await ensureShortsCacheDir())) {
        await FileSystem.writeAsStringAsync(subFileUri, vttText).catch(() => {});
      }

      return cues;
    } catch {
      return [];
    } finally {
      subtitleInFlight.delete(cacheKey);
    }
  })();

  subtitleInFlight.set(cacheKey, task);
  return task;
}

export async function probeShortSubtitlesAvailability(
  item: ShortClipItem
): Promise<ShortSubtitleAvailability> {
  const existing = getCachedSubtitleAvailability(item.fileKey);
  if (existing.checkedVn && existing.checkedEn) {
    return existing;
  }

  await Promise.allSettled([
    !existing.checkedVn && (item.subVnUrl || item.localSubVnUri)
      ? fetchAndCacheFullSubtitles(item.fileKey, 'vn', item.subVnUrl, item.localSubVnUri)
      : (() => {
          if (!existing.checkedVn) recordSubtitleAvailability(item.fileKey, 'vn', false);
          return Promise.resolve([]);
        })(),
    !existing.checkedEn && (item.subEnUrl || item.localSubEnUri)
      ? fetchAndCacheFullSubtitles(item.fileKey, 'en', item.subEnUrl, item.localSubEnUri)
      : (() => {
          if (!existing.checkedEn) recordSubtitleAvailability(item.fileKey, 'en', false);
          return Promise.resolve([]);
        })(),
  ]);

  return getCachedSubtitleAvailability(item.fileKey);
}

export async function loadShortSubtitles(
  item: ShortClipItem,
  lang: 'vn' | 'en'
): Promise<ShortSubtitleCue[]> {
  const url = lang === 'vn' ? item.subVnUrl : item.subEnUrl;
  const localUri = lang === 'vn' ? item.localSubVnUri : item.localSubEnUri;
  if (!url && !localUri) return [];

  const allCues = await fetchAndCacheFullSubtitles(item.fileKey, lang, url, localUri);
  if (!allCues.length) return [];

  const windowStart = Math.max(0, item.startSec - 20);
  const windowEnd = item.endSec + 20;

  return allCues.filter((cue) => cue.end >= windowStart && cue.start <= windowEnd);
}

export async function prefetchShortSegment(item: ShortClipItem): Promise<void> {
  if (!item || !item.fileKey) return;

  const genAtStart = cacheGeneration;
  await acquirePrefetchSlot();
  try {
    if (genAtStart !== cacheGeneration) return;

    await Promise.allSettled([
      item.subVnUrl
        ? fetchAndCacheFullSubtitles(item.fileKey, 'vn', item.subVnUrl, item.localSubVnUri)
        : Promise.resolve([]),
      item.subEnUrl
        ? fetchAndCacheFullSubtitles(item.fileKey, 'en', item.subEnUrl, item.localSubEnUri)
        : Promise.resolve([]),
    ]);
  } catch {
    // Swallow prefetch errors gracefully
  } finally {
    releasePrefetchSlot();
  }
}

export async function clearShortsCache(): Promise<void> {
  cacheGeneration++;

  // Abort all in-flight fetch requests
  for (const ctrl of Array.from(activeAbortControllers)) {
    try {
      ctrl.abort();
    } catch {
      // Ignore abort errors
    }
  }
  activeAbortControllers.clear();

  // Drain waiting prefetch queue so pending promises settle cleanly
  while (prefetchQueue.length > 0) {
    const resume = prefetchQueue.shift();
    if (resume) {
      resume();
    }
  }

  // Clear in-memory caches
  subtitleCueCache.clear();
  subtitleInFlight.clear();
  subtitleAvailabilityMap.clear();

  // Delete entire shorts cache directory on disk
  if (FileSystem.cacheDirectory) {
    try {
      await FileSystem.deleteAsync(SHORTS_CACHE_DIR, { idempotent: true });
    } catch {
      // Ignore deletion errors
    }
  }
}
