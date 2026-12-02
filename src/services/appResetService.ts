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
    emit(8, 'Đang xoá bộ nhớ đệm phụ đề & giọng đọc thuyết minh...');
    await sleepMs(180);

    setNativePipSubtitleCues('');
    const nativeSubBytes = clearNativePipSubtitleCaches();
    const ttsBytes = await purgeCacheSubdirectory('dva_tts');
    const subMemBytes = nativeSubBytes + ttsBytes;
    totalFreedBytes += subMemBytes;

    entries.push({
      id: 'sub_runtime_cache',
      label: 'Bộ nhớ đệm phụ đề & thuyết minh tạm thời',
      detail: `${formatCleanedSizeBadge(subMemBytes)} • Đã dọn sạch dữ liệu phụ đề & âm thanh tạm`,
      tone: 'cleaned',
    });

    emit(28, 'Đang dọn phụ đề ngoại tuyến cũ trong máy...');
    await sleepMs(160);

    let deleteLogged = false;
    const refreshStats = await refreshAllOfflineSubtitles((prog) => {
      if (prog.phase === 'deleting') {
        const pct = 28 + Math.round((prog.current / Math.max(1, prog.total)) * 22);
        emit(pct, `Đang xoá tệp phụ đề cũ (${prog.current}/${prog.total})...`);
      } else {
        if (!deleteLogged) {
          deleteLogged = true;
        }
        const pct = 52 + Math.round((prog.current / Math.max(1, prog.total)) * 42);
        const suffix = prog.itemTitle ? `: ${prog.itemTitle}` : '';
        emit(
          pct,
          `Đang cập nhật phụ đề mới (${prog.current}/${prog.total})${suffix}`
        );
      }
    });

    totalFreedBytes += refreshStats.freedBytes;

    entries.push({
      id: 'offline_sub_purged',
      label: 'Tệp phụ đề ngoại tuyến cũ',
      detail:
        refreshStats.deletedSubtitleFiles > 0
          ? `Đã xoá ${refreshStats.deletedSubtitleFiles} tệp (${formatCleanedSizeBadge(refreshStats.freedBytes)})`
          : 'Không có tệp phụ đề cũ tồn đọng',
      tone: 'cleaned',
    });

    if (refreshStats.totalOfflineItems === 0) {
      entries.push({
        id: 'offline_sub_update',
        label: 'Đồng bộ phụ đề ngoại tuyến mới',
        detail: 'Hiện chưa có tập phim nào lưu ngoại tuyến trong máy',
        tone: 'updated',
      });
    } else if (refreshStats.skippedOfflineNoNetwork) {
      entries.push({
        id: 'offline_sub_update',
        label: 'Đồng bộ phụ đề ngoại tuyến mới',
        detail: `Đang ngoại tuyến • Phụ đề của ${refreshStats.totalOfflineItems} tập phim sẽ tự tải mới khi có mạng`,
        tone: 'updated',
      });
    } else {
      entries.push({
        id: 'offline_sub_update',
        label: 'Cập nhật phụ đề mới từ máy chủ',
        detail: `Đã tải mới ${refreshStats.downloadedSubtitleFiles} bản phụ đề cho ${refreshStats.updatedItems}/${refreshStats.totalOfflineItems} tập phim`,
        tone: 'updated',
      });
    }

    entries.push({
      id: 'account_preserved',
      label: 'Tài khoản đăng nhập & Cài đặt cá nhân',
      detail: 'Được bảo toàn nguyên vẹn • Không cần đăng nhập lại',
      tone: 'preserved',
    });

    emit(100, 'Hoàn tất làm mới bộ nhớ đệm phụ đề ngoại tuyến!');
    await sleepMs(160);
    return { mode, totalFreedBytes, entries };
  }

  // Modes 1 & 2 ('full_reset' | 'keep_offline')
  emit(6, 'Đang dọn bộ nhớ đệm hình ảnh, trình phát & dữ liệu tạm...');
  await sleepMs(180);

  setNativePipSubtitleCues('');
  const shortsBytes = await measureDirectoryBytes(
    `${FileSystem.cacheDirectory ?? ''}dva_shorts_cache/`,
    2
  );
  await clearShortsCache().catch(() => {});
  const ttsBytes = await purgeCacheSubdirectory('dva_tts');
  const nativeBytes = await clearAllNativeCaches();
  const looseBytes = await sweepLooseTempFilesInCacheRoot();
  const systemCacheFreed = shortsBytes + ttsBytes + nativeBytes + looseBytes;
  totalFreedBytes += systemCacheFreed;

  entries.push({
    id: 'system_cache',
    label: 'Bộ nhớ đệm trình phát, hình ảnh & xem nhanh',
    detail: `${formatCleanedSizeBadge(systemCacheFreed)} • Đã xoá toàn bộ dữ liệu đệm tạm thời`,
    tone: 'cleaned',
  });

  emit(28, 'Đang xoá phiên phát dở dang & cấu hình kết nối tạm...');
  await sleepMs(180);

  await clearActivePlaybackSession().catch(() => {});
  await resetProxyToFactoryAsync().catch(() => {});
  await SecureStore.deleteItemAsync(DISMISSED_UPDATE_KEY).catch(() => {});

  entries.push({
    id: 'session_and_proxy',
    label: 'Phiên xem dở dang & cấu hình mạng phụ trợ',
    detail: 'Đã xoá lịch sử phiên tạm và đưa kết nối về trạng thái tiêu chuẩn',
    tone: 'cleaned',
  });

  if (mode === 'full_reset') {
    emit(52, 'Đang xoá toàn bộ kho phim & tệp ngoại tuyến...');
    await sleepMs(200);

    const dlStats = await clearAllOfflineDownloadsWithStats();
    totalFreedBytes += dlStats.freedBytes;

    entries.push({
      id: 'offline_movies_wiped',
      label: 'Kho phim & phụ đề ngoại tuyến trên thiết bị',
      detail:
        dlStats.deletedItems > 0
          ? `Đã xoá ${dlStats.deletedItems} mục tải về (${formatCleanedSizeBadge(dlStats.freedBytes)})`
          : 'Kho ngoại tuyến đã trống sẵn',
      tone: 'cleaned',
    });
  } else {
    emit(46, 'Đang giữ nguyên phim ngoại tuyến & xoá phụ đề cũ...');
    await sleepMs(160);

    const refreshStats = await refreshAllOfflineSubtitles((prog) => {
      if (prog.phase === 'deleting') {
        const pct = 46 + Math.round((prog.current / Math.max(1, prog.total)) * 14);
        emit(pct, `Đang dọn tệp phụ đề cũ (${prog.current}/${prog.total})...`);
      } else {
        const pct = 60 + Math.round((prog.current / Math.max(1, prog.total)) * 22);
        const suffix = prog.itemTitle ? `: ${prog.itemTitle}` : '';
        emit(
          pct,
          `Đang tải lại phụ đề mới (${prog.current}/${prog.total})${suffix}`
        );
      }
    });

    totalFreedBytes += refreshStats.freedBytes;

    entries.push({
      id: 'offline_movies_kept',
      label: 'Tệp video ngoại tuyến đã tải',
      detail:
        refreshStats.totalOfflineItems > 0
          ? `Giữ nguyên an toàn ${refreshStats.totalOfflineItems} tập phim trong máy`
          : 'Chưa có tập phim ngoại tuyến nào trong máy',
      tone: 'preserved',
    });

    entries.push({
      id: 'offline_sub_refreshed',
      label: 'Làm mới phụ đề ngoại tuyến',
      detail:
        refreshStats.totalOfflineItems === 0
          ? `Đã xoá ${refreshStats.deletedSubtitleFiles} tệp phụ đề tồn đọng`
          : refreshStats.skippedOfflineNoNetwork
            ? `Đã xoá ${refreshStats.deletedSubtitleFiles} phụ đề cũ • Sẽ tự cập nhật mới khi có kết nối mạng`
            : `Đã xoá ${refreshStats.deletedSubtitleFiles} tệp cũ & cập nhật mới ${refreshStats.downloadedSubtitleFiles} phụ đề (${refreshStats.updatedItems}/${refreshStats.totalOfflineItems} tập)`,
      tone: 'updated',
    });
  }

  emit(86, 'Đang khôi phục tuỳ chỉnh ứng dụng về mặc định ban đầu...');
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
  syncMovieNotificationsConfig(DEFAULT_SETTINGS.movieNotificationsEnabled);

  entries.push({
    id: 'settings_factory',
    label: 'Tuỳ chỉnh giao diện, âm thanh, hình ảnh & phụ đề',
    detail: 'Đã khôi phục về thiết lập mặc định như mới cài đặt',
    tone: 'restored',
  });

  entries.push({
    id: 'account_kept',
    label: 'Tài khoản đăng nhập hiện tại',
    detail: 'Được giữ nguyên an toàn • Không cần đăng nhập lại',
    tone: 'preserved',
  });

  emit(100, 'Hoàn tất đặt lại ứng dụng Đặng Việt Anh!');
  await sleepMs(180);

  return { mode, totalFreedBytes, entries };
}
