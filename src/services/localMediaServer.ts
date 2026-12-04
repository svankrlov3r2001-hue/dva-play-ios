import { requireOptionalNativeModule } from 'expo-modules-core';

interface DvaNativeMediaServerBridge {
  dvaStartOfflineMediaServer(rootDirPath: string): Promise<number>;
  dvaRestartOfflineMediaServer?: (rootDirPath: string) => Promise<number>;
  dvaGetOfflineMediaServerPort(): Promise<number>;
  dvaStopOfflineMediaServer(): Promise<boolean>;
  dvaHasPipSubtitleProxy?: () => boolean;
  dvaHasMp4CodecProxy?: () => boolean;
  dvaSetPipSubtitleCues?: (cuesJson: string) => boolean;
  dvaSetPipSubtitleCuesForUrl?: (url: string, cuesJson: string) => boolean;
  dvaGetSigningInfo?: () => string;
  dvaSetBackgroundDownloadActive?: (active: boolean) => boolean;
  dvaSetBackgroundDownloadChannelActive?: (channel: string, active: boolean) => boolean;
  dvaSetVideoPlaybackActive?: (active: boolean) => boolean;
  dvaIsBackgroundDownloadActive?: () => boolean;
  dvaMergeFiles?: (chunkPaths: string[], destPath: string, deleteChunks: boolean) => Promise<number>;
  dvaGetNetworkInfo?: () => string;
  dvaOpenAuthSession?: (url: string, callbackScheme: string) => Promise<string>;
  dvaRequestNotificationPermission?: () => Promise<string>;
  dvaGetNotificationPermission?: () => Promise<string>;
  dvaPostLocalNotification?: (payloadJson: string) => boolean;
  dvaConfigureMovieNotifications?: (enabled: boolean, apiUrl: string, lastId: number) => boolean;
  dvaGetMovieNotificationLastId?: () => number;
  dvaConsumePendingNotificationTap?: () => string;
  dvaOpenAppNotificationSettings?: () => boolean;
  dvaScheduleUpdateReminder?: (
    enabled: boolean,
    versionName: string,
    body: string,
    url: string
  ) => boolean;
  dvaSyncSmartReminders?: (payloadJson: string) => boolean;
  dvaClearPipSubtitleCaches?: () => number;
  dvaClearNativeCaches?: () => Promise<number>;
  dvaLanSignRequest?: (key: string, message: string) => string;
  dvaLanStart?: (configJson: string) => string;
  dvaLanStop?: () => boolean;
  dvaLanTriggerBroadcast?: () => boolean;
  dvaLanGetPeers?: () => string;
  dvaLanGetLocalIps?: () => string;
  dvaLanUpdateCatalog?: (catalogJson: string) => boolean;
  dvaLanConsumePendingTriggers?: () => string;
  dvaLanUploadFile?: (
    filePath: string,
    targetUrl: string,
    headersJson: string,
    offset: number,
    taskId: string
  ) => Promise<number>;
  dvaLanDownloadFile?: (
    sourceUrl: string,
    destPath: string,
    headersJson: string,
    resumeOffset: number,
    taskId: string
  ) => Promise<number>;
  dvaLanGetTransferProgress?: (taskId: string) => string;
  dvaLanCancelTransfer?: (taskId: string) => boolean;
}

export interface NativeNetworkInfo {
  type: 'wifi' | 'cellular' | 'ethernet' | 'other' | 'none' | 'unknown';
  isWifi: boolean;
  isCellular: boolean;
  isExpensive: boolean;
  isConstrained: boolean;
  isConnected: boolean;
}

export interface AppSigningInfo {
  isP12Signed: boolean;
  canDirectInstall: boolean;
  hasEmbeddedProfile?: boolean;
  notExpired?: boolean;
  bundleId: string;
  teamId: string;
  teamName: string;
  expiresAt: string;
  ttlDays: number;
}

let cachedPort = 0;
let cachedRootDir = '';
let serverOpPromise: Promise<number> | null = null;

function getNativeMediaBridge(): DvaNativeMediaServerBridge | null {
  try {
    const mod = requireOptionalNativeModule<DvaNativeMediaServerBridge>('ExpoFetchModule');
    if (
      mod &&
      typeof mod.dvaStartOfflineMediaServer === 'function' &&
      typeof mod.dvaGetOfflineMediaServerPort === 'function'
    ) {
      return mod;
    }
  } catch {}
  return null;
}

export function isOfflineMediaServerSupported(): boolean {
  return getNativeMediaBridge() !== null;
}

export function isNativePipProxySupported(): boolean {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaHasPipSubtitleProxy !== 'function') {
    return false;
  }
  try {
    return Boolean(bridge.dvaHasPipSubtitleProxy());
  } catch {
    return false;
  }
}

export function isNativeMp4CodecProxySupported(): boolean {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaHasMp4CodecProxy !== 'function') {
    return false;
  }
  try {
    return Boolean(bridge.dvaHasMp4CodecProxy());
  } catch {
    return false;
  }
}

export function buildLocalMp4ProxyUrl(remoteUrl: string, port?: number): string | null {
  const cleanUrl = String(remoteUrl || '').trim();
  const activePort = port && port > 0 ? port : cachedPort;
  if (!cleanUrl || !activePort || activePort <= 0) return null;
  if (!/^https?:\/\//i.test(cleanUrl) || cleanUrl.startsWith('http://127.0.0.1:')) {
    return cleanUrl;
  }
  return `http://127.0.0.1:${activePort}/mp4-proxy?src=${encodeURIComponent(cleanUrl)}`;
}

export function setNativePipSubtitleCues(
  cuesJson: string,
  mediaUrl?: string,
  onlyForUrl = false
): boolean {
  const bridge = getNativeMediaBridge();
  if (!bridge) {
    return false;
  }
  const safeJson = String(cuesJson || '');
  try {
    let ok = false;
    if (!onlyForUrl && typeof bridge.dvaSetPipSubtitleCues === 'function') {
      ok = Boolean(bridge.dvaSetPipSubtitleCues(safeJson));
    }
    if (mediaUrl && typeof bridge.dvaSetPipSubtitleCuesForUrl === 'function') {
      const perUrlOk = Boolean(bridge.dvaSetPipSubtitleCuesForUrl(String(mediaUrl), safeJson));
      ok = ok || perUrlOk;
    }
    return ok;
  } catch {
    return false;
  }
}

const DEFAULT_SIGNING_INFO: AppSigningInfo = {
  isP12Signed: false,
  canDirectInstall: false,
  hasEmbeddedProfile: false,
  notExpired: false,
  bundleId: '',
  teamId: '',
  teamName: '',
  expiresAt: '',
  ttlDays: 0,
};

export function getAppSigningInfo(): AppSigningInfo {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaGetSigningInfo !== 'function') {
    return DEFAULT_SIGNING_INFO;
  }
  try {
    const raw = bridge.dvaGetSigningInfo();
    if (!raw || typeof raw !== 'string') return DEFAULT_SIGNING_INFO;
    const parsed = JSON.parse(raw);
    return {
      isP12Signed: Boolean(parsed?.isP12Signed),
      canDirectInstall: Boolean(parsed?.canDirectInstall ?? parsed?.isP12Signed),
      hasEmbeddedProfile: Boolean(parsed?.hasEmbeddedProfile),
      notExpired: Boolean(parsed?.notExpired),
      bundleId: String(parsed?.bundleId || ''),
      teamId: String(parsed?.teamId || ''),
      teamName: String(parsed?.teamName || ''),
      expiresAt: String(parsed?.expiresAt || ''),
      ttlDays: Number(parsed?.ttlDays || 0),
    };
  } catch {
    return DEFAULT_SIGNING_INFO;
  }
}

export function isNativeBackgroundDownloadSupported(): boolean {
  const bridge = getNativeMediaBridge();
  return Boolean(bridge && typeof bridge.dvaSetBackgroundDownloadActive === 'function');
}

export function setNativeBackgroundDownloadActive(active: boolean): boolean {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaSetBackgroundDownloadActive !== 'function') {
    return false;
  }
  try {
    return Boolean(bridge.dvaSetBackgroundDownloadActive(Boolean(active)));
  } catch {
    return false;
  }
}

export function setNativeBackgroundDownloadChannelActive(
  channel: 'offline' | 'shorts' | 'lan_sync',
  active: boolean
): boolean {
  const bridge = getNativeMediaBridge();
  if (!bridge) return false;
  try {
    if (typeof bridge.dvaSetBackgroundDownloadChannelActive === 'function') {
      return Boolean(bridge.dvaSetBackgroundDownloadChannelActive(channel, Boolean(active)));
    }
    if (channel === 'offline' && typeof bridge.dvaSetBackgroundDownloadActive === 'function') {
      return Boolean(bridge.dvaSetBackgroundDownloadActive(Boolean(active)));
    }
  } catch {}
  return false;
}

export function isNativeFileMergeSupported(): boolean {
  const bridge = getNativeMediaBridge();
  return Boolean(bridge && typeof bridge.dvaMergeFiles === 'function');
}

export async function mergeNativeFiles(
  chunkUris: string[],
  destUri: string,
  deleteChunks = true
): Promise<number> {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaMergeFiles !== 'function') {
    throw new Error('Native file merge helper unavailable.');
  }
  const toNativePath = (uri: string): string => {
    const clean = String(uri || '').trim();
    if (clean.startsWith('file://')) {
      try {
        return decodeURIComponent(clean.replace(/^file:\/\//i, ''));
      } catch {
        return clean.replace(/^file:\/\//i, '');
      }
    }
    return clean;
  };
  const totalBytes = await bridge.dvaMergeFiles(
    chunkUris.map(toNativePath),
    toNativePath(destUri),
    Boolean(deleteChunks)
  );
  return Number(totalBytes || 0);
}

export function setNativeVideoPlaybackActive(active: boolean): boolean {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaSetVideoPlaybackActive !== 'function') {
    return false;
  }
  try {
    return Boolean(bridge.dvaSetVideoPlaybackActive(Boolean(active)));
  } catch {
    return false;
  }
}

export function getNativeNetworkInfo(): NativeNetworkInfo | null {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaGetNetworkInfo !== 'function') {
    return null;
  }
  try {
    const raw = bridge.dvaGetNetworkInfo();
    if (!raw || typeof raw !== 'string') return null;
    const parsed = JSON.parse(raw);
    return {
      type: parsed?.type || 'unknown',
      isWifi: Boolean(parsed?.isWifi),
      isCellular: Boolean(parsed?.isCellular),
      isExpensive: Boolean(parsed?.isExpensive),
      isConstrained: Boolean(parsed?.isConstrained),
      isConnected: Boolean(parsed?.isConnected ?? true),
    };
  } catch {
    return null;
  }
}

export function isNativeAuthSessionSupported(): boolean {
  const bridge = getNativeMediaBridge();
  return Boolean(bridge && typeof bridge.dvaOpenAuthSession === 'function');
}

export async function openNativeAuthSession(
  url: string,
  callbackScheme = 'dvaplay'
): Promise<string | null> {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaOpenAuthSession !== 'function') {
    throw new Error('Tính năng Passkey / Face ID yêu cầu cài đặt bản ứng dụng iOS mới nhất.');
  }
  const res = await bridge.dvaOpenAuthSession(url, callbackScheme);
  return res ? String(res) : null;
}

export type NativeNotificationPermission = 'granted' | 'denied' | 'notDetermined' | 'unsupported';

export function isNativeNotificationsSupported(): boolean {
  const bridge = getNativeMediaBridge();
  return Boolean(bridge && typeof bridge.dvaPostLocalNotification === 'function');
}

export async function requestNativeNotificationPermission(): Promise<NativeNotificationPermission> {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaRequestNotificationPermission !== 'function') {
    return 'unsupported';
  }
  try {
    const res = await bridge.dvaRequestNotificationPermission();
    if (res === 'granted' || res === 'denied' || res === 'notDetermined') {
      return res;
    }
    return 'unsupported';
  } catch {
    return 'unsupported';
  }
}

export async function getNativeNotificationPermission(): Promise<NativeNotificationPermission> {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaGetNotificationPermission !== 'function') {
    return 'unsupported';
  }
  try {
    const res = await bridge.dvaGetNotificationPermission();
    if (res === 'granted' || res === 'denied' || res === 'notDetermined') {
      return res;
    }
    return 'unsupported';
  } catch {
    return 'unsupported';
  }
}

export function postNativeLocalNotification(payload: {
  id: string;
  title: string;
  body: string;
  imageUrl?: string;
  kind?: 'download' | 'movie' | 'test' | 'info';
  videosId?: number;
  url?: string;
  onlyWhenBackground?: boolean;
  timeSensitive?: boolean;
}): boolean {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaPostLocalNotification !== 'function') {
    return false;
  }
  try {
    return Boolean(bridge.dvaPostLocalNotification(JSON.stringify(payload)));
  } catch {
    return false;
  }
}

export function configureNativeMovieNotifications(
  enabled: boolean,
  apiUrl: string,
  lastId: number
): boolean {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaConfigureMovieNotifications !== 'function') {
    return false;
  }
  try {
    return Boolean(
      bridge.dvaConfigureMovieNotifications(Boolean(enabled), String(apiUrl || ''), Math.max(0, Math.trunc(lastId || 0)))
    );
  } catch {
    return false;
  }
}

export function getNativeMovieNotificationLastId(): number {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaGetMovieNotificationLastId !== 'function') {
    return 0;
  }
  try {
    return Math.max(0, Math.trunc(Number(bridge.dvaGetMovieNotificationLastId()) || 0));
  } catch {
    return 0;
  }
}

export function consumeNativePendingNotificationTap(): string {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaConsumePendingNotificationTap !== 'function') {
    return '';
  }
  try {
    return String(bridge.dvaConsumePendingNotificationTap() || '');
  } catch {
    return '';
  }
}

export function openNativeAppNotificationSettings(): boolean {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaOpenAppNotificationSettings !== 'function') {
    return false;
  }
  try {
    return Boolean(bridge.dvaOpenAppNotificationSettings());
  } catch {
    return false;
  }
}

export function scheduleNativeUpdateReminder(
  enabled: boolean,
  versionName = '',
  body = '',
  url = ''
): boolean {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaScheduleUpdateReminder !== 'function') {
    return false;
  }
  try {
    return Boolean(
      bridge.dvaScheduleUpdateReminder(
        Boolean(enabled),
        String(versionName || ''),
        String(body || ''),
        String(url || '')
      )
    );
  } catch {
    return false;
  }
}

export function syncNativeSmartReminders(payloadJson: string): boolean {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaSyncSmartReminders !== 'function') {
    return false;
  }
  try {
    return Boolean(bridge.dvaSyncSmartReminders(String(payloadJson || '')));
  } catch {
    return false;
  }
}

export function clearNativePipSubtitleCaches(): number {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaClearPipSubtitleCaches !== 'function') {
    return 0;
  }
  try {
    return Math.max(0, Number(bridge.dvaClearPipSubtitleCaches()) || 0);
  } catch {
    return 0;
  }
}

export async function clearAllNativeCaches(): Promise<number> {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaClearNativeCaches !== 'function') {
    return clearNativePipSubtitleCaches();
  }
  try {
    const freed = await bridge.dvaClearNativeCaches();
    return Math.max(0, Number(freed) || 0);
  } catch {
    return clearNativePipSubtitleCaches();
  }
}

export function getCachedOfflineMediaServerPort(): number {
  return cachedPort;
}

function enqueueServerOp(task: () => Promise<number>): Promise<number> {
  const prev = serverOpPromise ?? Promise.resolve(0);
  const next = prev.catch(() => 0).then(task);
  serverOpPromise = next.finally(() => {
    if (serverOpPromise === next) {
      serverOpPromise = null;
    }
  });
  return next;
}

export async function restartOfflineMediaServer(
  rootDirUri: string,
  forceHardRebind = false
): Promise<number> {
  if (!rootDirUri) return 0;
  const bridge = getNativeMediaBridge();
  if (!bridge) return 0;
  return enqueueServerOp(async () => {
    const previousRoot = cachedRootDir;
    cachedRootDir = rootDirUri;
    try {
      // Trust live native socket port first so concurrent/foreground callers never tear down an active socket
      if (!forceHardRebind && (!previousRoot || previousRoot === rootDirUri)) {
        try {
          const nativePort = await bridge.dvaGetOfflineMediaServerPort();
          if (typeof nativePort === 'number' && nativePort > 0 && nativePort <= 65535) {
            cachedPort = Math.trunc(nativePort);
            return cachedPort;
          }
        } catch {}
      }

      let port = 0;
      if (typeof bridge.dvaRestartOfflineMediaServer === 'function') {
        port = await bridge.dvaRestartOfflineMediaServer(rootDirUri);
      } else {
        try {
          await bridge.dvaStopOfflineMediaServer();
        } catch {}
        port = await bridge.dvaStartOfflineMediaServer(rootDirUri);
      }
      if (typeof port === 'number' && port > 0 && port <= 65535) {
        cachedPort = Math.trunc(port);
        return cachedPort;
      }
      cachedPort = 0;
      return 0;
    } catch {
      cachedPort = 0;
      return 0;
    }
  });
}

export async function ensureOfflineMediaServer(rootDirUri: string): Promise<number> {
  if (!rootDirUri) return 0;
  const bridge = getNativeMediaBridge();
  if (!bridge) {
    return 0;
  }
  return enqueueServerOp(async () => {
    const previousRoot = cachedRootDir;
    cachedRootDir = rootDirUri;
    try {
      // If native bridge already reports a live healthy socket port, trust it directly
      // without running fetch ping or triggering destructive restarts on foreground wake.
      if (!previousRoot || previousRoot === rootDirUri) {
        try {
          const nativePort = await bridge.dvaGetOfflineMediaServerPort();
          if (typeof nativePort === 'number' && nativePort > 0 && nativePort <= 65535) {
            cachedPort = Math.trunc(nativePort);
            return cachedPort;
          }
        } catch {}
      }

      const port = await bridge.dvaStartOfflineMediaServer(rootDirUri);
      if (typeof port === 'number' && port > 0 && port <= 65535) {
        cachedPort = Math.trunc(port);
        return cachedPort;
      }
      cachedPort = 0;
      return 0;
    } catch {
      return cachedPort > 0 ? cachedPort : 0;
    }
  });
}

export async function refreshOfflineMediaServerPort(): Promise<number> {
  const bridge = getNativeMediaBridge();
  if (!bridge) return 0;
  try {
    const port = await bridge.dvaGetOfflineMediaServerPort();
    if (typeof port === 'number' && port > 0 && port <= 65535) {
      cachedPort = Math.trunc(port);
      return cachedPort;
    }
  } catch {}
  return 0;
}

export async function stopOfflineMediaServer(): Promise<void> {
  cachedPort = 0;
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaStopOfflineMediaServer !== 'function') return;
  try {
    await bridge.dvaStopOfflineMediaServer();
  } catch {}
}

/**
 * Builds a clean http://127.0.0.1:<port>/offline/<encodedPath> URL for native AVPlayer and WKWebView.
 */
export function buildLocalOfflineUrl(relativePath: string, port?: number): string | null {
  const activePort = port && port > 0 ? port : cachedPort;
  if (!activePort || activePort <= 0 || !relativePath) return null;
  const cleanRel = relativePath.replace(/^\/+/, '');
  if (!cleanRel || cleanRel.includes('..')) return null;
  const encodedPath = cleanRel
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  if (!encodedPath) return null;
  return `http://127.0.0.1:${activePort}/offline/${encodedPath}`;
}

export interface NativeLanStartResult {
  ok: boolean;
  httpPort: number;
  ips: string[];
}

export interface NativeLanTransferProgress {
  taskId: string;
  bytesDone: number;
  totalBytes: number;
  speedBps: number;
  state: 'running' | 'completed' | 'failed' | 'cancelled' | 'unknown';
  error: string;
}

export function isNativeLanSyncSupported(): boolean {
  const bridge = getNativeMediaBridge();
  return Boolean(bridge && typeof bridge.dvaLanStart === 'function' && typeof bridge.dvaLanSignRequest === 'function');
}

export function signNativeLanRequest(key: string, message: string): string {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaLanSignRequest !== 'function') return '';
  try {
    return String(bridge.dvaLanSignRequest(key, message) || '');
  } catch {
    return '';
  }
}

export function startNativeLanSync(config: {
  rootDirPath: string;
  deviceId: string;
  deviceName: string;
  accountFp: string;
  lanSyncKey: string;
  preferredPort?: number;
}): NativeLanStartResult {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaLanStart !== 'function') {
    return { ok: false, httpPort: 0, ips: [] };
  }
  try {
    const raw = bridge.dvaLanStart(JSON.stringify(config));
    const parsed = JSON.parse(raw || '{}');
    return {
      ok: Boolean(parsed?.ok),
      httpPort: Number(parsed?.httpPort || 0),
      ips: Array.isArray(parsed?.ips) ? parsed.ips : [],
    };
  } catch {
    return { ok: false, httpPort: 0, ips: [] };
  }
}

export function stopNativeLanSync(): boolean {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaLanStop !== 'function') return false;
  try {
    return Boolean(bridge.dvaLanStop());
  } catch {
    return false;
  }
}

export function triggerNativeLanBroadcast(): boolean {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaLanTriggerBroadcast !== 'function') return false;
  try {
    return Boolean(bridge.dvaLanTriggerBroadcast());
  } catch {
    return false;
  }
}

export function getNativeLanPeers(): any[] {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaLanGetPeers !== 'function') return [];
  try {
    const raw = bridge.dvaLanGetPeers();
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function getNativeLanLocalIps(): string[] {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaLanGetLocalIps !== 'function') return [];
  try {
    const parsed = JSON.parse(bridge.dvaLanGetLocalIps() || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function updateNativeLanCatalog(catalogJson: string): boolean {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaLanUpdateCatalog !== 'function') return false;
  try {
    return Boolean(bridge.dvaLanUpdateCatalog(catalogJson));
  } catch {
    return false;
  }
}

export function consumeNativeLanTriggers(): any[] {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaLanConsumePendingTriggers !== 'function') return [];
  try {
    const parsed = JSON.parse(bridge.dvaLanConsumePendingTriggers() || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function startNativeLanUpload(params: {
  filePath: string;
  targetUrl: string;
  headers: Record<string, string>;
  offset: number;
  taskId: string;
}): Promise<number> {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaLanUploadFile !== 'function') {
    throw new Error('Native LAN upload unavailable');
  }
  return bridge.dvaLanUploadFile(
    params.filePath,
    params.targetUrl,
    JSON.stringify(params.headers || {}),
    params.offset || 0,
    params.taskId
  );
}

export async function startNativeLanDownload(params: {
  sourceUrl: string;
  destPath: string;
  headers: Record<string, string>;
  resumeOffset: number;
  taskId: string;
}): Promise<number> {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaLanDownloadFile !== 'function') {
    throw new Error('Native LAN download unavailable');
  }
  return bridge.dvaLanDownloadFile(
    params.sourceUrl,
    params.destPath,
    JSON.stringify(params.headers || {}),
    params.resumeOffset || 0,
    params.taskId
  );
}

export function getNativeLanTransferProgress(taskId: string): NativeLanTransferProgress | null {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaLanGetTransferProgress !== 'function') return null;
  try {
    const parsed = JSON.parse(bridge.dvaLanGetTransferProgress(taskId) || '{}');
    return parsed as NativeLanTransferProgress;
  } catch {
    return null;
  }
}

export function cancelNativeLanTransfer(taskId: string): boolean {
  const bridge = getNativeMediaBridge();
  if (!bridge || typeof bridge.dvaLanCancelTransfer !== 'function') return false;
  try {
    return Boolean(bridge.dvaLanCancelTransfer(taskId));
  } catch {
    return false;
  }
}
