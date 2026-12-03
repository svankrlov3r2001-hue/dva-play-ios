import * as FileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';
import { DEFAULT_SETTINGS } from '../context/SettingsContext';
import { clearActivePlaybackSession } from './activeSessionService';
import {
  clearAllOfflineDownloadsWithStats,
  formatBytes,
  refreshAllOfflineSubtitles,
  setOfflineRuntimePolicy,
} from './downloadService';
import {
  clearAllNativeCaches,
  clearNativePipSubtitleCaches,
  setNativePipSubtitleCues,
} from './localMediaServer';
import { syncMovieNotificationsConfig } from './notificationService';
import { resetProxyToFactoryAsync } from './proxyService';
import { clearShortsCache } from './shortsService';
import {
  clearAllShortsPreloadWithStats,
  updateShortsPreloadPolicy,
} from './shortsPreloadService';
import { clearImageCacheWithStats, setImageCacheAutoDeleteDays } from './imageCacheService';
import { clearPageCacheWithStats, setPageCacheAutoDeleteDays } from './pageCacheService';

export type AppResetMode = 'full_reset' | 'keep_offline' | 'subtitles_only';

export interface AppResetLogEntry {
  id: string;
  label: string;
  detail: string;
  tone: 'cleaned' | 'restored' | 'updated' | 'preserved';
}

export interface AppResetProgressSnapshot {
  percent: number;
  stageLabel: string;
  entries: AppResetLogEntry[];
}

export interface AppResetFinalResult {
  mode: AppResetMode;
  totalFreedBytes: number;
  entries: AppResetLogEntry[];
}

const DISMISSED_UPDATE_KEY = 'dva_dismissed_update_code';

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function measureDirectoryBytes(dirUri: string, maxDepth = 3): Promise<number> {
  if (!dirUri || maxDepth < 0) return 0;
  try {
    const info = await FileSystem.getInfoAsync(dirUri);
    if (!info.exists) return 0;
    if (!info.isDirectory) {
      return 'size' in info && typeof info.size === 'number' ? Math.max(0, info.size) : 0;
    }
    const cleanBase = dirUri.endsWith('/') ? dirUri : `${dirUri}/`;
    const children = await FileSystem.readDirectoryAsync(cleanBase).catch(() => [] as string[]);
    let sum = 0;
    for (const child of children) {
      if (!child) continue;
      const childUri = `${cleanBase}${child}`;
      const cInfo = await FileSystem.getInfoAsync(childUri).catch(() => null);
      if (!cInfo || !cInfo.exists) continue;
      if (cInfo.isDirectory) {
        sum += await measureDirectoryBytes(childUri, maxDepth - 1);
      } else if ('size' in cInfo && typeof cInfo.size === 'number') {
        sum += Math.max(0, cInfo.size);
      }
    }
    return sum;
  } catch {
    return 0;
  }
}

async function purgeCacheSubdirectory(relFolder: string): Promise<number> {
  const base = FileSystem.cacheDirectory;
  if (!base) return 0;
  const targetDir = `${base}${relFolder.replace(/^\/+|\/+$/g, '')}/`;
  const bytes = await measureDirectoryBytes(targetDir, 2);
  await FileSystem.deleteAsync(targetDir, { idempotent: true }).catch(() => {});
  return bytes;
}

async function sweepLooseTempFilesInCacheRoot(): Promise<number> {
  const base = FileSystem.cacheDirectory;
  if (!base) return 0;
  let freed = 0;
  try {
    const names = await FileSystem.readDirectoryAsync(base).catch(() => [] as string[]);
    for (const name of names) {
      if (!name) continue;
      if (/\.(vtt|srt|mp3|m4a|m3u8|ts|tmp)$/i.test(name) || name.startsWith('dva_')) {
        const uri = `${base}${name}`;
        const bytes = await measureDirectoryBytes(uri, 2);
        await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
        freed += bytes;
      }
    }
  } catch {}
  return freed;
}

function formatCleanedSizeBadge(bytes: number): string {
  if (!bytes || bytes <= 0) return 'Đã làm sạch';
  if (bytes < 1024 * 100) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return formatBytes(bytes);
}

export async function runAppResetFlow(opts: {
  mode: AppResetMode;
  resetAllSettings: () => Promise<void>;
  onProgress?: (snapshot: AppResetProgressSnapshot) => void;
}): Promise<AppResetFinalResult> {
  const { mode, resetAllSettings, onProgress } = opts;
  const entries: AppResetLogEntry[] = [];
  let totalFreedBytes = 0;

  const emit = (percent: number, stageLabel: string) => {
    onProgress?.({
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      stageLabel,
      entries: [...entries],
    });
  };

  if (mode === 'subtitles_only') {
    emit(10, 'Đang dọn bộ nhớ đệm phụ đề...');
    await sleepMs(180);

    setNativePipSubtitleCues('');
    const nativeSubBytes = clearNativePipSubtitleCaches();
    const ttsBytes = await purgeCacheSubdirectory('dva_tts');
    const subMemBytes = nativeSubBytes + ttsBytes;
    totalFreedBytes += subMemBytes;

    entries.push({
      id: 'sub_runtime_cache',
      label: 'Đệm phụ đề & thuyết minh',
      detail: formatCleanedSizeBadge(subMemBytes),
      tone: 'cleaned',
    });

    emit(30, 'Đang xoá phụ đề cũ trong máy...');
    await sleepMs(160);

    const refreshStats = await refreshAllOfflineSubtitles((prog) => {
      if (prog.phase === 'deleting') {
        const pct = 30 + Math.round((prog.current / Math.max(1, prog.total)) * 22);
        emit(pct, `Đang xoá phụ đề cũ (${prog.current}/${prog.total})...`);
      } else {
        const pct = 54 + Math.round((prog.current / Math.max(1, prog.total)) * 40);
        const suffix = prog.itemTitle ? ` • ${prog.itemTitle}` : '';
        emit(pct, `Cập nhật phụ đề mới (${prog.current}/${prog.total})${suffix}`);
      }
    });

    totalFreedBytes += refreshStats.freedBytes;

    entries.push({
      id: 'offline_sub_purged',
      label: 'Phụ đề ngoại tuyến cũ',
      detail:
        refreshStats.deletedSubtitleFiles > 0
          ? `Đã xoá ${refreshStats.deletedSubtitleFiles} tệp (${formatCleanedSizeBadge(refreshStats.freedBytes)})`
          : 'Không có tệp phụ đề cũ',
      tone: 'cleaned',
    });

    if (refreshStats.totalOfflineItems === 0) {
      entries.push({
        id: 'offline_sub_update',
        label: 'Phụ đề ngoại tuyến mới',
        detail: 'Chưa có phim lưu ngoại tuyến',
        tone: 'updated',
      });
    } else if (refreshStats.skippedOfflineNoNetwork) {
      entries.push({
        id: 'offline_sub_update',
        label: 'Phụ đề ngoại tuyến mới',
        detail: `Chờ kết nối mạng để tải lại cho ${refreshStats.totalOfflineItems} tập`,
        tone: 'updated',
      });
    } else {
      entries.push({
        id: 'offline_sub_update',
        label: 'Phụ đề ngoại tuyến mới',
        detail: `Đã cập nhật ${refreshStats.downloadedSubtitleFiles} bản (${refreshStats.updatedItems}/${refreshStats.totalOfflineItems} tập)`,
        tone: 'updated',
      });
    }

    entries.push({
      id: 'account_preserved',
      label: 'Tài khoản & Cài đặt',
      detail: 'Giữ nguyên đăng nhập',
      tone: 'preserved',
    });

    emit(100, 'Hoàn tất làm mới phụ đề ngoại tuyến');
    await sleepMs(160);
    return { mode, totalFreedBytes, entries };
  }

  // Modes 1 & 2 ('full_reset' | 'keep_offline')
  emit(8, 'Đang dọn bộ nhớ đệm & dữ liệu tạm...');
  await sleepMs(180);

  setNativePipSubtitleCues('');
  const shortsBytes = await measureDirectoryBytes(
    `${FileSystem.cacheDirectory ?? ''}dva_shorts_cache/`,
    2
  );
  await clearShortsCache().catch(() => {});
  const imgCacheRes = await clearImageCacheWithStats().catch(() => ({ deletedCount: 0, freedBytes: 0 }));
  const pageCacheRes = await clearPageCacheWithStats().catch(() => ({ deletedCount: 0, freedBytes: 0 }));
  const ttsBytes = await purgeCacheSubdirectory('dva_tts');
  const nativeBytes = await clearAllNativeCaches();
  const looseBytes = await sweepLooseTempFilesInCacheRoot();
  const systemCacheFreed =
    shortsBytes + imgCacheRes.freedBytes + pageCacheRes.freedBytes + ttsBytes + nativeBytes + looseBytes;
  totalFreedBytes += systemCacheFreed;

  entries.push({
    id: 'system_cache',
    label: 'Bộ nhớ đệm ứng dụng & hình ảnh',
    detail: formatCleanedSizeBadge(systemCacheFreed),
    tone: 'cleaned',
  });

  emit(30, 'Đang xoá phiên phát & cấu hình tạm...');
  await sleepMs(180);

  await clearActivePlaybackSession().catch(() => {});
  await resetProxyToFactoryAsync().catch(() => {});
  await SecureStore.deleteItemAsync(DISMISSED_UPDATE_KEY).catch(() => {});

  entries.push({
    id: 'session_and_proxy',
    label: 'Phiên tạm & kết nối phụ trợ',
    detail: 'Đã đặt về tiêu chuẩn',
    tone: 'cleaned',
  });

  if (mode === 'full_reset') {
    emit(54, 'Đang xoá kho phim ngoại tuyến...');
    await sleepMs(200);

    const dlStats = await clearAllOfflineDownloadsWithStats();
    totalFreedBytes += dlStats.freedBytes;

    entries.push({
      id: 'offline_movies_wiped',
      label: 'Kho phim & phụ đề ngoại tuyến',
      detail:
        dlStats.deletedItems > 0
          ? `Đã xoá ${dlStats.deletedItems} mục (${formatCleanedSizeBadge(dlStats.freedBytes)})`
          : 'Kho ngoại tuyến trống',
      tone: 'cleaned',
    });

    const shortsPreloadStats = await clearAllShortsPreloadWithStats().catch(() => ({
      deletedCount: 0,
      freedBytes: 0,
    }));
    totalFreedBytes += shortsPreloadStats.freedBytes;

    entries.push({
      id: 'shorts_preload_wiped',
      label: 'Video ngắn (Shorts) tải trước',
      detail:
        shortsPreloadStats.deletedCount > 0
          ? `Đã xoá ${shortsPreloadStats.deletedCount} video (${formatCleanedSizeBadge(shortsPreloadStats.freedBytes)})`
          : 'Kho Shorts tải trước trống',
      tone: 'cleaned',
    });
  } else {
    emit(48, 'Đang xoá phụ đề ngoại tuyến cũ...');
    await sleepMs(160);

    const refreshStats = await refreshAllOfflineSubtitles((prog) => {
      if (prog.phase === 'deleting') {
        const pct = 48 + Math.round((prog.current / Math.max(1, prog.total)) * 14);
        emit(pct, `Đang xoá phụ đề cũ (${prog.current}/${prog.total})...`);
      } else {
        const pct = 62 + Math.round((prog.current / Math.max(1, prog.total)) * 22);
        const suffix = prog.itemTitle ? ` • ${prog.itemTitle}` : '';
        emit(pct, `Cập nhật phụ đề mới (${prog.current}/${prog.total})${suffix}`);
      }
    });

    totalFreedBytes += refreshStats.freedBytes;

    entries.push({
      id: 'offline_movies_kept',
      label: 'Phim ngoại tuyến đã tải',
      detail:
        refreshStats.totalOfflineItems > 0
          ? `Giữ nguyên ${refreshStats.totalOfflineItems} tập phim`
          : 'Chưa có phim lưu ngoại tuyến',
      tone: 'preserved',
    });

    entries.push({
      id: 'offline_sub_refreshed',
      label: 'Phụ đề ngoại tuyến mới',
      detail:
        refreshStats.totalOfflineItems === 0
          ? `Đã dọn ${refreshStats.deletedSubtitleFiles} tệp cũ`
          : refreshStats.skippedOfflineNoNetwork
            ? `Đã xoá ${refreshStats.deletedSubtitleFiles} tệp cũ • Chờ mạng để tải mới`
            : `Xoá ${refreshStats.deletedSubtitleFiles} cũ • Tải mới ${refreshStats.downloadedSubtitleFiles} bản`,
      tone: 'updated',
    });
  }

  emit(88, 'Đang khôi phục cài đặt mặc định...');
  await sleepMs(200);

  await resetAllSettings();
  setOfflineRuntimePolicy({
    storageLimitGb: DEFAULT_SETTINGS.offlineStorageLimitGb,
    autoDeleteEnabled: DEFAULT_SETTINGS.offlineAutoDeleteEnabled,
    autoDeleteDays: DEFAULT_SETTINGS.offlineAutoDeleteDays,
    antiStallEnabled: DEFAULT_SETTINGS.offlineAntiStallEnabled,
    throttleWhileWatching: DEFAULT_SETTINGS.offlineThrottleWhileWatching,
    wifiOnlyDownload: DEFAULT_SETTINGS.wifiOnlyDownload,
    downloadNotifyEnabled: DEFAULT_SETTINGS.offlineDownloadNotifyEnabled,
  });
  void setImageCacheAutoDeleteDays(DEFAULT_SETTINGS.imageCacheAutoDeleteDays);
  void setPageCacheAutoDeleteDays(DEFAULT_SETTINGS.imageCacheAutoDeleteDays);
  updateShortsPreloadPolicy({
    enabled: DEFAULT_SETTINGS.shortsPreloadEnabled,
    preloadCount: DEFAULT_SETTINGS.shortsPreloadCount,
    limitGb: DEFAULT_SETTINGS.shortsStorageLimitGb,
    allowCellular: DEFAULT_SETTINGS.shortsAllowCellular,
  });
  syncMovieNotificationsConfig(DEFAULT_SETTINGS.movieNotificationsEnabled);

  entries.push({
    id: 'settings_factory',
    label: 'Cài đặt ứng dụng',
    detail: 'Đã khôi phục mặc định',
    tone: 'restored',
  });

  entries.push({
    id: 'account_kept',
    label: 'Tài khoản đăng nhập',
    detail: 'Giữ nguyên không cần đăng nhập lại',
    tone: 'preserved',
  });

  emit(100, 'Hoàn tất đặt lại ứng dụng');
  await sleepMs(180);

  return { mode, totalFreedBytes, entries };
}
