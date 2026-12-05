import { AppState } from 'react-native';
import { API_BASE_URL } from '../constants/config';
import { HomeSection, MovieItem, OfflineDownloadItem } from '../types/models';
import { getCachedImageUriSync } from './imageCacheService';
import {
  configureNativeMovieNotifications,
  consumeNativePendingNotificationTap,
  getNativeMovieNotificationLastId,
  getNativeNotificationPermission,
  isNativeNotificationsSupported,
  NativeNotificationPermission,
  openNativeAppNotificationSettings,
  postNativeLocalNotification,
  requestNativeNotificationPermission,
  scheduleNativeUpdateReminder,
  syncNativeSmartReminders,
} from './localMediaServer';
import { getCachedPageSync } from './pageCacheService';

export const NOTIFICATIONS_API_URL = `${API_BASE_URL}/notifications.php`;

let offlineDownloadsSnapshotProvider: (() => OfflineDownloadItem[]) | null = null;

export function registerOfflineDownloadsSnapshotProvider(
  provider: () => OfflineDownloadItem[]
): void {
  offlineDownloadsSnapshotProvider = provider;
}

export interface NotificationTapPayload {
  kind: 'download' | 'movie' | 'test' | 'update' | 'info' | 'smart_new' | 'smart_resume';
  videosId: number;
  title: string;
  url: string;
  streamCode?: string;
  resumeSec?: number;
}

interface ServerMovieNotificationItem {
  id: number;
  videos_id: number;
  vtype: string;
  title: string;
  body: string;
  image_url: string;
  url: string;
}

let requestedDownloadPermissionOnce = false;
let moviePollInFlight = false;
let lastPollTimestamp = 0;

export {
  isNativeNotificationsSupported,
  getNativeNotificationPermission,
  requestNativeNotificationPermission,
  openNativeAppNotificationSettings,
};

export type { NativeNotificationPermission };

export async function ensureDownloadNotificationPermissionOnce(): Promise<void> {
  if (requestedDownloadPermissionOnce || !isNativeNotificationsSupported()) {
    return;
  }
  requestedDownloadPermissionOnce = true;
  try {
    const status = await getNativeNotificationPermission();
    if (status === 'notDetermined') {
      await requestNativeNotificationPermission();
    }
  } catch {}
}

export function notifyDownloadCompletedInBackground(
  item: OfflineDownloadItem,
  remainingInQueue: number
): boolean {
  if (!isNativeNotificationsSupported()) {
    return false;
  }
  // Only alert when user has left the app (home screen, another app, or lock screen)
  if (AppState.currentState === 'active') {
    return false;
  }

  const cleanTitle = String(item.title || 'Phim ngoại tuyến').trim();
  const epTitle = String(item.episode_title || '').trim();
  const title = `Đã tải xong • ${cleanTitle}`;
  const remainSuffix =
    remainingInQueue > 0 ? ` • Còn ${remainingInQueue} tập đang tải tiếp` : '';
  const body = epTitle
    ? `${epTitle} đã sẵn sàng xem ngoại tuyến${remainSuffix}.`
    : `Bộ phim đã sẵn sàng xem ngoại tuyến${remainSuffix}.`;

  return postNativeLocalNotification({
    id: `dva-dl-${item.id}-${Date.now()}`,
    title,
    body,
    imageUrl: item.local_poster_uri || item.poster_url || item.thumbnail_url || '',
    kind: 'download',
    videosId: Number(item.videos_id || 0),
    onlyWhenBackground: true,
    timeSensitive: true,
  });
}

export async function syncMovieNotificationsConfig(enabled: boolean): Promise<void> {
  if (!isNativeNotificationsSupported()) {
    return;
  }
  let lastId = getNativeMovieNotificationLastId();
  if (enabled && lastId <= 0) {
    try {
      const resp = await fetch(`${NOTIFICATIONS_API_URL}?action=poll&since_id=0&_=${Date.now()}`, {
        method: 'GET',
      });
      if (resp.ok) {
        const json = await resp.json();
        const latest = Number(json?.latest_id || 0);
        if (latest > 0) {
          lastId = latest;
        }
      }
    } catch {}
  }
  configureNativeMovieNotifications(enabled, NOTIFICATIONS_API_URL, lastId);
}

export async function pollMovieNotificationsNow(onlyWhenBackground = false): Promise<number> {
  if (!isNativeNotificationsSupported() || moviePollInFlight) {
    return 0;
  }
  const now = Date.now();
  if (now - lastPollTimestamp < 15_000) {
    return 0;
  }
  moviePollInFlight = true;
  lastPollTimestamp = now;

  try {
    const lastId = getNativeMovieNotificationLastId();
    const resp = await fetch(
      `${NOTIFICATIONS_API_URL}?action=poll&since_id=${lastId}&limit=3&_=${now}`,
      { method: 'GET' }
    );
    if (!resp.ok) {
      return 0;
    }
    const json = await resp.json();
    if (!json?.success) {
      return 0;
    }
    const latestId = Number(json.latest_id || 0);
    if (latestId > lastId) {
      configureNativeMovieNotifications(true, NOTIFICATIONS_API_URL, latestId);
    }
    const items: ServerMovieNotificationItem[] = Array.isArray(json.items) ? json.items : [];
    if (lastId <= 0 || items.length === 0) {
      return 0;
    }

    let posted = 0;
    for (const item of items) {
      const ok = postNativeLocalNotification({
        id: `dva-movie-${item.id || Date.now()}`,
        title: String(item.title || 'Phim mới cập nhật'),
        body: String(item.body || 'Vừa có phim mới cập nhật trên Đặng Việt Anh!'),
        imageUrl: String(item.image_url || ''),
        kind: 'movie',
        videosId: Number(item.videos_id || 0),
        url: String(item.url || ''),
        onlyWhenBackground,
        timeSensitive: false,
      });
      if (ok) posted++;
    }
    return posted;
  } catch {
    return 0;
  } finally {
    moviePollInFlight = false;
  }
}

export async function sendTestMovieNotification(): Promise<{
  ok: boolean;
  title?: string;
  error?: string;
}> {
  if (!isNativeNotificationsSupported()) {
    return {
      ok: false,
      error: 'Tính năng thông báo yêu cầu cài đặt bản ứng dụng iOS mới nhất.',
    };
  }
  const perm = await requestNativeNotificationPermission();
  if (perm !== 'granted') {
    return {
      ok: false,
      error: 'Bạn chưa cấp quyền Thông báo cho ứng dụng trong Cài đặt iPhone.',
    };
  }
  try {
    const resp = await fetch(`${NOTIFICATIONS_API_URL}?action=test&_=${Date.now()}`, {
      method: 'GET',
    });
    const json = await resp.json();
    const item = json?.item;
    if (!json?.success || !item) {
      return { ok: false, error: 'Không lấy được dữ liệu phim mới từ máy chủ.' };
    }
    const posted = postNativeLocalNotification({
      id: `dva-test-${Date.now()}`,
      title: String(item.title || 'Đặng Việt Anh • Phim mới cập nhật'),
      body: String(item.body || 'Thông báo Phim mới & Tập mới đã hoạt động trên iPhone của bạn!'),
      imageUrl: String(item.image_url || ''),
      kind: 'test',
      videosId: Number(item.videos_id || 0),
      url: String(item.url || ''),
      onlyWhenBackground: false,
      timeSensitive: false,
    });
    if (!posted) {
      return { ok: false, error: 'Không thể hiển thị thông báo trên thiết bị lúc này.' };
    }
    return { ok: true, title: String(item.title || 'Phim mới cập nhật') };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Lỗi kết nối máy chủ thông báo.' };
  }
}

export function consumePendingNotificationTap(): NotificationTapPayload | null {
  const raw = consumeNativePendingNotificationTap();
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    const kind =
      parsed?.kind === 'download' ||
      parsed?.kind === 'movie' ||
      parsed?.kind === 'test' ||
      parsed?.kind === 'update' ||
      parsed?.kind === 'smart_new' ||
      parsed?.kind === 'smart_resume'
        ? parsed.kind
        : 'info';
    return {
      kind,
      videosId: Math.max(0, Math.trunc(Number(parsed?.videosId) || 0)),
      title: String(parsed?.title || ''),
      url: String(parsed?.url || ''),
      streamCode: String(parsed?.streamCode || ''),
      resumeSec: Math.max(0, Number(parsed?.resumeSec) || 0),
    };
  } catch {
    return null;
  }
}

export function syncDeferredUpdateNotificationReminder(opts: {
  enabled: boolean;
  versionName?: string;
  changelog?: string;
  url?: string;
}): void {
  scheduleNativeUpdateReminder(
    Boolean(opts.enabled),
    opts.versionName || '',
    opts.changelog || '',
    opts.url || ''
  );
}

const SMART_NEW_DELAY_MINUTES = [10, 20, 30, 60, 120];
const SMART_RESUME_DELAY_MINUTES = [60, 120, 180, 240, 300];
const MIN_SMART_SEPARATION_MINUTES = 30;

let smartRerollTimer: ReturnType<typeof setTimeout> | null = null;
let lastPickedNewMovieIds: number[] = [];
let lastPickedResumeMovieIds: number[] = [];
let lastSmartOfflineSnapshot: OfflineDownloadItem[] = [];

function clearSmartRerollTimer(): void {
  if (smartRerollTimer) {
    clearTimeout(smartRerollTimer);
    smartRerollTimer = null;
  }
}

function shuffleCopy<T>(list: readonly T[]): T[] {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function pickRandomMoviesAvoidingRecent<T extends { videosId: number }>(
  pool: T[],
  count: number,
  recentIds: number[]
): T[] {
  if (pool.length <= count) {
    return shuffleCopy(pool).slice(0, count);
  }
  const recentSet = new Set(recentIds);
  const fresh = shuffleCopy(pool.filter((item) => !recentSet.has(item.videosId)));
  const picked = fresh.slice(0, count);
  if (picked.length < count) {
    const pickedSet = new Set(picked.map((p) => p.videosId));
    const fallback = shuffleCopy(pool.filter((item) => !pickedSet.has(item.videosId)));
    for (const item of fallback) {
      if (picked.length >= count) break;
      picked.push(item);
    }
  }
  return picked;
}

function formatResumeClock(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad2 = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)}`;
  }
  return `${pad2(mins)}:${pad2(secs)}`;
}

function resolveNotificationPosterUri(remoteOrLocal?: string): string {
  const raw = String(remoteOrLocal || '').trim();
  if (!raw) return '';
  if (raw.startsWith('file://')) return raw;
  return getCachedImageUriSync(raw);
}

interface SmartNewCandidate {
  videosId: number;
  title: string;
  description: string;
  imageUrl: string;
}

interface SmartResumeCandidate {
  videosId: number;
  title: string;
  streamCode: string;
  resumeSec: number;
  isTvSeries: boolean;
  episodeLabel: string;
  imageUrl: string;
}

function collectLatestMoviesPool(limit = 20): SmartNewCandidate[] {
  const homeCache = getCachedPageSync<{
    hero?: MovieItem[];
    sections?: HomeSection[];
  }>('home:home:all');
  if (!homeCache?.data) return [];

  const seen = new Set<number>();
  const out: SmartNewCandidate[] = [];
  const pushMovie = (m: MovieItem | undefined) => {
    if (!m || !m.videos_id || seen.has(m.videos_id)) return;
    const st = String(m.server_episode_status || '').trim().toLowerCase();
    if (st === 'upcoming' || st === 'stopped') return;
    seen.add(m.videos_id);
    const title = String(m.title_primary || m.title || '').trim();
    if (!title) return;
    const desc = String(m.description || '').replace(/\s+/g, ' ').trim();
    const img = resolveNotificationPosterUri(m.poster_url || m.thumbnail_url || m.thumb_url);
    out.push({
      videosId: m.videos_id,
      title,
      description: desc,
      imageUrl: img,
    });
  };

  for (const h of homeCache.data.hero || []) {
    pushMovie(h);
    if (out.length >= limit) return out;
  }
  for (const sec of homeCache.data.sections || []) {
    if (sec.id === 'watched') continue;
    for (const item of sec.items || []) {
      pushMovie(item);
      if (out.length >= limit) return out;
    }
    for (const row of sec.hub_rows || []) {
      for (const item of row.items || []) {
        pushMovie(item);
        if (out.length >= limit) return out;
      }
    }
  }
  return out;
}

function extractEpisodeLabel(raw?: string): string {
  const clean = String(raw || '').trim();
  const match = clean.match(/(Tập\s*\d+)/i);
  if (match) return match[1].replace(/\s+/g, ' ');
  return '';
}

function collectResumeWatchingPool(offlineItems: OfflineDownloadItem[]): SmartResumeCandidate[] {
  const byVideoId = new Map<number, SmartResumeCandidate>();

  const upsertOnlineMovie = (m: MovieItem | undefined) => {
    if (!m || !m.videos_id) return;
    const resumeSec = Math.floor(Number(m.resume_seconds || 0));
    const pct = Number(m.progress_percent || 0);
    const streamCode = String(m.stream_code || '').trim();
    if (resumeSec < 60 || pct >= 95 || !streamCode) return;

    const title = String(m.title_primary || m.title || '').trim();
    if (!title) return;
    const isTv = Number(m.is_tvseries) === 1;
    const epLabel = isTv
      ? extractEpisodeLabel(m.viewed_info || m.episode_badge || m.server_episode_label) || 'Tập đang xem'
      : '';
    const img = resolveNotificationPosterUri(m.poster_url || m.thumbnail_url || m.thumb_url);
    if (!byVideoId.has(m.videos_id)) {
      byVideoId.set(m.videos_id, {
        videosId: m.videos_id,
        title,
        streamCode,
        resumeSec,
        isTvSeries: isTv,
        episodeLabel: epLabel,
        imageUrl: img,
      });
    }
  };

  const homeCache = getCachedPageSync<{ sections?: HomeSection[] }>('home:home:all');
  const watchedSection = homeCache?.data?.sections?.find((s) => s.id === 'watched');
  for (const item of watchedSection?.items || []) {
    upsertOnlineMovie(item);
  }

  const libCache = getCachedPageSync<{ watched?: MovieItem[] }>('library:main');
  for (const item of libCache?.data?.watched || []) {
    upsertOnlineMovie(item);
  }

  const fallbackOffline =
    offlineItems.length > 0
      ? offlineItems
      : offlineDownloadsSnapshotProvider
        ? offlineDownloadsSnapshotProvider()
        : [];
  const completedOffline = fallbackOffline
    .filter((it) => it.status === 'completed' && (it.resume_sec || 0) >= 60 && it.videos_id > 0)
    .sort((a, b) => (b.resume_updated_at || 0) - (a.resume_updated_at || 0));

  for (const off of completedOffline) {
    const resumeSec = Math.floor(Number(off.resume_sec || 0));
    const durSec = Math.floor(Number(off.duration_sec || 0));
    const pct = durSec > 0 ? (resumeSec / durSec) * 100 : 0;
    if (pct >= 95) continue;

    const existing = byVideoId.get(off.videos_id);
    if (existing && existing.resumeSec >= resumeSec) continue;

    const epLabel = off.episode_title
      ? extractEpisodeLabel(off.episode_title) || off.episode_title.trim()
      : off.episode_number && off.episode_number > 0
        ? `Tập ${off.episode_number}`
        : '';
    const img = resolveNotificationPosterUri(
      off.local_poster_uri || off.poster_url || off.thumbnail_url
    );
    byVideoId.set(off.videos_id, {
      videosId: off.videos_id,
      title: String(off.title || '').trim(),
      streamCode: String(off.stream_code || '').trim(),
      resumeSec,
      isTvSeries: Boolean(epLabel),
      episodeLabel: epLabel,
      imageUrl: img || existing?.imageUrl || '',
    });
  }

  return Array.from(byVideoId.values());
}

function buildNewMovieNotificationText(candidate: SmartNewCandidate, variantIdx: number): string {
  if (candidate.description) {
    const prefixes = ['', 'Mới cập nhật • ', 'Đáng xem hôm nay • '];
    const prefix = prefixes[variantIdx % prefixes.length];
    return `${prefix}${candidate.description}`;
  }
  return 'Phim mới vừa cập nhật trên Đặng Việt Anh — Chạm để khám phá ngay!';
}

function buildResumeNotificationCopy(
  candidate: SmartResumeCandidate,
  variantIdx: number
): { title: string; body: string } {
  const clock = formatResumeClock(candidate.resumeSec);
  const title = `Tiếp tục xem • ${candidate.title}`;
  if (candidate.isTvSeries && candidate.episodeLabel) {
    const body =
      variantIdx % 2 === 0
        ? `${candidate.episodeLabel} đang dừng ở ${clock} — Chạm để xem tiếp ngay từ đoạn đang dở.`
        : `Bạn còn dang dở ${candidate.episodeLabel} tại ${clock}. Quay lại theo dõi diễn biến tiếp theo nhé!`;
    return { title, body };
  }
  const body =
    variantIdx % 2 === 0
      ? `Đang dừng ở ${clock} — Chạm để tiếp tục thưởng thức bộ phim.`
      : `Bộ phim đang tạm dừng tại ${clock}. Bạn muốn xem tiếp ngay lúc này chứ?`;
  return { title, body };
}

export function stopSmartPushReminders(): void {
  clearSmartRerollTimer();
  if (!isNativeNotificationsSupported()) return;
  syncNativeSmartReminders(JSON.stringify({ enabled: false, items: [] }));
}

export function syncSmartPushReminders(opts: {
  enabled: boolean;
  reason?: 'active' | 'background' | 'data' | 'reroll';
  offlineItems?: OfflineDownloadItem[];
}): void {
  clearSmartRerollTimer();
  if (opts.offlineItems) {
    lastSmartOfflineSnapshot = opts.offlineItems;
  }

  if (!opts.enabled || !isNativeNotificationsSupported()) {
    syncNativeSmartReminders(JSON.stringify({ enabled: false, items: [] }));
    return;
  }

  const newPool = collectLatestMoviesPool(20);
  const resumePool = collectResumeWatchingPool(lastSmartOfflineSnapshot);

  const pickedNewMovies = pickRandomMoviesAvoidingRecent(newPool, 2, lastPickedNewMovieIds);
  lastPickedNewMovieIds = pickedNewMovies.map((m) => m.videosId);
  const pickedNewMins = shuffleCopy(SMART_NEW_DELAY_MINUTES)
    .slice(0, pickedNewMovies.length)
    .sort((a, b) => a - b);

  const pickedResumeMovies = pickRandomMoviesAvoidingRecent(
    resumePool,
    2,
    lastPickedResumeMovieIds
  );
  lastPickedResumeMovieIds = pickedResumeMovies.map((m) => m.videosId);

  const nonConflictingResumePool = SMART_RESUME_DELAY_MINUTES.filter((m) =>
    pickedNewMins.every((nm) => Math.abs(m - nm) >= MIN_SMART_SEPARATION_MINUTES)
  );
  const resumeMinCandidates = shuffleCopy(
    nonConflictingResumePool.length >= pickedResumeMovies.length
      ? nonConflictingResumePool
      : SMART_RESUME_DELAY_MINUTES
  );
  const pickedResumeMins: number[] = [];
  for (let i = 0; i < pickedResumeMovies.length; i++) {
    let candidateMin = resumeMinCandidates[i] ?? 180 + i * 60;
    while (
      pickedNewMins.some((nm) => Math.abs(candidateMin - nm) < MIN_SMART_SEPARATION_MINUTES) ||
      pickedResumeMins.some((rm) => Math.abs(candidateMin - rm) < MIN_SMART_SEPARATION_MINUTES)
    ) {
      candidateMin += 35;
    }
    pickedResumeMins.push(candidateMin);
  }
  pickedResumeMins.sort((a, b) => a - b);

  const scheduledItems: Array<{
    id: string;
    kind: 'smart_new' | 'smart_resume';
    title: string;
    body: string;
    imageUrl: string;
    videosId: number;
    streamCode: string;
    resumeSec: number;
    delaySec: number;
    url: string;
  }> = [];

  pickedNewMovies.forEach((m, idx) => {
    const delayMin = pickedNewMins[idx] ?? 20;
    scheduledItems.push({
      id: `dva-smart-new-${idx + 1}`,
      kind: 'smart_new',
      title: m.title,
      body: buildNewMovieNotificationText(m, idx + Math.floor(Math.random() * 3)),
      imageUrl: m.imageUrl,
      videosId: m.videosId,
      streamCode: '',
      resumeSec: 0,
      delaySec: delayMin * 60,
      url: '',
    });
  });

  pickedResumeMovies.forEach((m, idx) => {
    const delayMin = pickedResumeMins[idx] ?? 120;
    const copy = buildResumeNotificationCopy(m, idx + Math.floor(Math.random() * 2));
    scheduledItems.push({
      id: `dva-smart-resume-${idx + 1}`,
      kind: 'smart_resume',
      title: copy.title,
      body: copy.body,
      imageUrl: m.imageUrl,
      videosId: m.videosId,
      streamCode: m.streamCode,
      resumeSec: m.resumeSec,
      delaySec: delayMin * 60,
      url: '',
    });
  });

  if (scheduledItems.length === 0) {
    syncNativeSmartReminders(JSON.stringify({ enabled: false, items: [] }));
    return;
  }

  syncNativeSmartReminders(
    JSON.stringify({
      enabled: true,
      items: scheduledItems,
    })
  );

  // While user remains in-app, auto-reset & re-randomize before the earliest trigger fires
  // so fresh timers always remain pre-armed even if the app is later force-quit.
  if (opts.reason !== 'background' && AppState.currentState === 'active') {
    const earliestSec = Math.min(...scheduledItems.map((it) => it.delaySec));
    const rerollMs = Math.max(60_000, earliestSec * 1000 - 90_000);
    smartRerollTimer = setTimeout(() => {
      smartRerollTimer = null;
      if (AppState.currentState === 'active') {
        syncSmartPushReminders({
          enabled: true,
          reason: 'reroll',
          offlineItems: lastSmartOfflineSnapshot,
        });
      }
    }, rerollMs);
  }
}
