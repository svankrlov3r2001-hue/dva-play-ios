import { AppState } from 'react-native';
import { API_BASE_URL } from '../constants/config';
import { OfflineDownloadItem } from '../types/models';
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
} from './localMediaServer';

export const NOTIFICATIONS_API_URL = `${API_BASE_URL}/notifications.php`;

export interface NotificationTapPayload {
  kind: 'download' | 'movie' | 'test' | 'update' | 'info';
  videosId: number;
  title: string;
  url: string;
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
      parsed?.kind === 'update'
        ? parsed.kind
        : 'info';
    return {
      kind,
      videosId: Math.max(0, Math.trunc(Number(parsed?.videosId) || 0)),
      title: String(parsed?.title || ''),
      url: String(parsed?.url || ''),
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
