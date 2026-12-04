import * as FileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import {
  LanCatalogEntry,
  LanPeerDevice,
  LanSyncDirection,
  LanSyncProgressState,
  LanSyncTaskItem,
  OfflineDownloadItem,
  User,
} from '../types/models';
import {
  extractEpisodeNumberFromName,
  formatBytes,
  getOfflineDownloadsSnapshot,
  getOfflineRootDir,
  importSyncedOfflineItem,
  loadOfflineMovieMeta,
  mergeSyncedResumePosition,
  normalizeOfflineMatchKey,
  subscribeOfflineDownloads,
} from './downloadService';
import {
  cancelNativeLanTransfer,
  consumeNativeLanTriggers,
  getNativeLanLocalIps,
  getNativeLanPeers,
  getNativeLanTransferProgress,
  getNativeNetworkInfo,
  isNativeLanSyncSupported,
  postNativeLocalNotification,
  setNativeBackgroundDownloadChannelActive,
  signNativeLanRequest,
  startNativeLanDownload,
  startNativeLanSync,
  startNativeLanUpload,
  stopNativeLanSync,
  triggerNativeLanBroadcast,
  updateNativeLanCatalog,
} from './localMediaServer';

const KEY_DEVICE_ID = 'dvaios_lan_device_id';
const KEY_LAN_AUTH = 'dvaios_lan_auth_cache';
const KEY_MANUAL_PEERS = 'dvaios_lan_manual_peers';

// Minimal pure-TS SHA-256 + HMAC-SHA256 fallback (for Expo Go when native Swift module is absent)
function utf8Bytes(str: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const c2 = str.charCodeAt(++i);
      const cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
      out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  return new Uint8Array(out);
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Bytes(msg: Uint8Array): Uint8Array {
  const l = msg.length;
  const bitLen = l * 8;
  const padLen = ((l + 9 + 63) >> 6) << 6;
  const padded = new Uint8Array(padLen);
  padded.set(msg);
  padded[l] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
  dv.setUint32(padLen - 4, bitLen >>> 0, false);

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  for (let off = 0; off < padLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  const out = new Uint8Array(32);
  const outDv = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outDv.setUint32(i * 4, h[i], false);
  return out;
}

function hmacSha256HexFallback(key: string, message: string): string {
  let keyBytes = utf8Bytes(key);
  if (keyBytes.length > 64) keyBytes = sha256Bytes(keyBytes);
  const ipad = new Uint8Array(64);
  const opad = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    const kb = i < keyBytes.length ? keyBytes[i] : 0;
    ipad[i] = kb ^ 0x36;
    opad[i] = kb ^ 0x5c;
  }
  const msgBytes = utf8Bytes(message);
  const inner = new Uint8Array(64 + msgBytes.length);
  inner.set(ipad);
  inner.set(msgBytes, 64);
  const innerHash = sha256Bytes(inner);
  const outer = new Uint8Array(64 + 32);
  outer.set(opad);
  outer.set(innerHash, 64);
  const finalHash = sha256Bytes(outer);
  return Array.from(finalHash)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

interface LanAuthCache {
  user_id: number;
  lan_sync_key: string;
  account_fp: string;
}

let cachedAuth: LanAuthCache | null = null;
let cachedDeviceId = '';
let cachedDeviceName = `iPhone (${Platform.OS === 'ios' ? 'iOS' : Platform.OS})`;
let lanHttpPort = 0;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let unsubOfflineCatalog: (() => void) | null = null;
let manualPeers: LanPeerDevice[] = [];
let discoveredPeers: LanPeerDevice[] = [];
let autoSyncEnabled = false;
let lanEnabled = true;
const autoSyncSeenIds = new Set<string>();
const checkedPendingPullPeers = new Set<string>();
let activeCancelFlag = false;
let activeTransferTaskId: string | null = null;

const peerListeners = new Set<(peers: LanPeerDevice[]) => void>();
const progressListeners = new Set<(state: LanSyncProgressState) => void>();

let currentProgress: LanSyncProgressState = {
  active: false,
  direction: null,
  peerId: '',
  peerName: '',
  currentIndex: 0,
  totalItems: 0,
  currentTitle: '',
  currentEpisode: '',
  currentFileName: '',
  itemBytesDone: 0,
  itemBytesTotal: 0,
  totalBytesDone: 0,
  totalBytesExpected: 0,
  speedBps: 0,
  etaSec: 0,
  queue: [],
  statusText: 'Sẵn sàng đồng bộ qua mạng LAN',
  error: '',
};

function emitPeers() {
  const combined = getDiscoveredLanPeers();
  peerListeners.forEach((fn) => {
    try { fn(combined); } catch {}
  });
}

function emitProgress(patch: Partial<LanSyncProgressState>) {
  currentProgress = { ...currentProgress, ...patch };
  const snap = { ...currentProgress };
  progressListeners.forEach((fn) => {
    try { fn(snap); } catch {}
  });
}

export function getLanSyncProgressSnapshot(): LanSyncProgressState {
  return { ...currentProgress };
}

export function subscribeLanSyncProgress(fn: (s: LanSyncProgressState) => void): () => void {
  progressListeners.add(fn);
  fn({ ...currentProgress });
  return () => progressListeners.delete(fn);
}

export function subscribeLanPeers(fn: (peers: LanPeerDevice[]) => void): () => void {
  peerListeners.add(fn);
  fn(getDiscoveredLanPeers());
  return () => peerListeners.delete(fn);
}

export function getDiscoveredLanPeers(): LanPeerDevice[] {
  const map = new Map<string, LanPeerDevice>();
  for (const p of discoveredPeers) map.set(p.deviceId, p);
  for (const mp of manualPeers) {
    if (!map.has(mp.deviceId)) map.set(mp.deviceId, mp);
  }
  return Array.from(map.values());
}

export function getLanStatusSummary(): {
  supported: boolean;
  running: boolean;
  port: number;
  ips: string[];
  deviceId: string;
  deviceName: string;
  accountFp: string;
} {
  return {
    supported: isNativeLanSyncSupported(),
    running: lanHttpPort > 0,
    port: lanHttpPort,
    ips: getNativeLanLocalIps(),
    deviceId: cachedDeviceId,
    deviceName: cachedDeviceName,
    accountFp: cachedAuth?.account_fp || '',
  };
}

async function ensureDeviceIdentity(): Promise<string> {
  if (cachedDeviceId) return cachedDeviceId;
  try {
    const saved = await SecureStore.getItemAsync(KEY_DEVICE_ID);
    if (saved) {
      cachedDeviceId = saved;
      return saved;
    }
  } catch {}
  const gen = `ios_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
  cachedDeviceId = gen;
  await SecureStore.setItemAsync(KEY_DEVICE_ID, gen).catch(() => {});
  return gen;
}

function buildSignedHeaders(method: string, urlPath: string): Record<string, string> {
  const key = cachedAuth?.lan_sync_key || '';
  const ts = Math.floor(Date.now() / 1000);
  const canonical = `${method.toUpperCase()}\n${urlPath}\n${ts}\n${cachedDeviceId}`;
  const nativeSig = signNativeLanRequest(key, canonical);
  const sig = nativeSig || hmacSha256HexFallback(key, canonical);
  return {
    'x-dva-lan-ts': String(ts),
    'x-dva-lan-dev': cachedDeviceId,
    'x-dva-lan-sig': sig,
  };
}

async function lanFetchJson(
  peer: { ip: string; httpPort: number },
  method: string,
  pathWithQuery: string,
  body?: any,
  timeoutMs = 7000
): Promise<any> {
  const urlPath = pathWithQuery.split('?')[0];
  const headers: Record<string, string> = {
    ...buildSignedHeaders(method, urlPath),
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`http://${peer.ip}:${peer.httpPort}${pathWithQuery}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    const text = await res.text();
    const parsed = text ? JSON.parse(text) : {};
    if (!res.ok) {
      throw new Error(parsed?.error || `HTTP_${res.status}`);
    }
    return parsed;
  } finally {
    clearTimeout(t);
  }
}

async function buildCatalogSnapshotPayload(): Promise<string> {
  const completed = getOfflineDownloadsSnapshot().filter((it) => it.status === 'completed');
  const rootDir = getOfflineRootDir();
  const entries: LanCatalogEntry[] = [];

  for (const it of completed) {
    const itemDir = `${rootDir}${it.id}/`;
    const files: { rel: string; size: number }[] = [];
    try {
      const names = await FileSystem.readDirectoryAsync(itemDir);
      for (const name of names) {
        if (!name || name.endsWith('.tmp') || name.endsWith('.merging')) continue;
        const info = await FileSystem.getInfoAsync(`${itemDir}${name}`).catch(() => ({ exists: false }));
        const sz = info.exists && 'size' in info ? Number(info.size || 0) : 0;
        if (info.exists && sz >= 0) {
          files.push({ rel: name, size: sz });
        }
      }
    } catch {}
    const movieMeta = it.videos_id > 0 ? await loadOfflineMovieMeta(it.videos_id).catch(() => null) : null;
    entries.push({
      ...it,
      files,
      movie_meta: movieMeta,
    });
  }

  return JSON.stringify({
    ok: true,
    device_id: cachedDeviceId,
    account_fp: cachedAuth?.account_fp || '',
    items: entries,
  });
}

async function pushCatalogSnapshotToNative() {
  if (!isNativeLanSyncSupported()) return;
  try {
    const json = await buildCatalogSnapshotPayload();
    updateNativeLanCatalog(json);
  } catch {}
}

export async function startLanSyncLifecycle(
  user: User | null,
  options: { enabled: boolean; autoSync: boolean }
): Promise<void> {
  lanEnabled = options.enabled;
  autoSyncEnabled = options.autoSync;

  if (!options.enabled) {
    stopLanSyncLifecycle();
    return;
  }

  await ensureDeviceIdentity();

  if (user && user.user_id && user.lan_sync_key && user.account_fp) {
    cachedAuth = {
      user_id: user.user_id,
      lan_sync_key: user.lan_sync_key,
      account_fp: user.account_fp,
    };
    await SecureStore.setItemAsync(KEY_LAN_AUTH, JSON.stringify(cachedAuth)).catch(() => {});
  } else if (!cachedAuth) {
    try {
      const savedAuth = await SecureStore.getItemAsync(KEY_LAN_AUTH);
      if (savedAuth) {
        const parsed = JSON.parse(savedAuth);
        if (parsed?.user_id && parsed?.lan_sync_key && parsed?.account_fp) {
          cachedAuth = parsed;
        }
      }
    } catch {}
  }

  try {
    const savedManual = await SecureStore.getItemAsync(KEY_MANUAL_PEERS);
    if (savedManual) {
      const arr = JSON.parse(savedManual);
      if (Array.isArray(arr)) manualPeers = arr;
    }
  } catch {}

  if (!cachedAuth || !cachedAuth.lan_sync_key) return;

  if (isNativeLanSyncSupported()) {
    const res = startNativeLanSync({
      rootDirPath: getOfflineRootDir(),
      deviceId: cachedDeviceId,
      deviceName: cachedDeviceName,
      accountFp: cachedAuth.account_fp,
      lanSyncKey: cachedAuth.lan_sync_key,
      preferredPort: 45922,
    });
    lanHttpPort = res.httpPort || 0;
    await pushCatalogSnapshotToNative();
    if (!unsubOfflineCatalog) {
      unsubOfflineCatalog = subscribeOfflineDownloads(() => {
        void pushCatalogSnapshotToNative();
      });
    }
  }

  if (!pollTimer) {
    pollTimer = setInterval(() => {
      void tickLanDiscoveryAndTriggers();
    }, 2200);
  }
  void tickLanDiscoveryAndTriggers();
}

export function stopLanSyncLifecycle(clearCredentials = false): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (unsubOfflineCatalog) {
    unsubOfflineCatalog();
    unsubOfflineCatalog = null;
  }
  stopNativeLanSync();
  lanHttpPort = 0;
  discoveredPeers = [];
  if (clearCredentials) {
    cachedAuth = null;
    manualPeers = [];
    void SecureStore.deleteItemAsync(KEY_LAN_AUTH).catch(() => {});
  }
  emitPeers();
}

async function tickLanDiscoveryAndTriggers(): Promise<void> {
  if (!lanEnabled || !cachedAuth) return;

  const nativePeers = getNativeLanPeers();
  if (Array.isArray(nativePeers)) {
    discoveredPeers = nativePeers.map((p) => ({
      deviceId: String(p.deviceId || ''),
      deviceName: String(p.deviceName || 'DVA Play Desktop'),
      platform: String(p.platform || 'windows'),
      ip: String(p.ip || ''),
      httpPort: Number(p.httpPort || 45921),
      accountFp: String(p.accountFp || ''),
      itemCount: Number(p.itemCount || 0),
      totalBytes: Number(p.totalBytes || 0),
      lastSeenSec: Number(p.lastSeenSec || 0),
    }));
    emitPeers();
  }

  // Check triggers pushed directly from Desktop via POST /api/lan/trigger-pull
  const triggers = consumeNativeLanTriggers();
  if (triggers.length > 0 && !currentProgress.active) {
    const t = triggers[triggers.length - 1];
    const sourceIps: string[] = Array.isArray(t?.sourceIps) ? t.sourceIps : [];
    const sourcePort = Number(t?.sourcePort || 45921);
    const itemIds: string[] = Array.isArray(t?.itemIds) ? t.itemIds : [];
    if (sourceIps.length > 0 && itemIds.length > 0) {
      const targetPeer =
        getDiscoveredLanPeers().find((p) => p.deviceId === t.sourceDeviceId) || {
          deviceId: String(t.sourceDeviceId || `${sourceIps[0]}:${sourcePort}`),
          deviceName: String(t.sourceDeviceName || 'DVA Play Desktop'),
          platform: 'windows',
          ip: sourceIps[0],
          httpPort: sourcePort,
          accountFp: cachedAuth.account_fp,
          itemCount: itemIds.length,
          totalBytes: 0,
        };
      void scheduleSyncFromDesktop(targetPeer, itemIds);
      return;
    }
  }

  // Check pending pull queue on newly visible Desktop peers (when Desktop queued while iPhone was locked/closed)
  if (!currentProgress.active) {
    for (const peer of getDiscoveredLanPeers()) {
      if (!checkedPendingPullPeers.has(peer.deviceId)) {
        checkedPendingPullPeers.add(peer.deviceId);
        try {
          const pending = await lanFetchJson(peer, 'GET', '/api/lan/pending-pull', undefined, 4000);
          if (pending?.ok && Array.isArray(pending.items) && pending.items.length > 0) {
            const ids = pending.items.map((x: any) => x.id).filter(Boolean);
            await lanFetchJson(peer, 'POST', '/api/lan/pending-pull/ack', { itemIds: ids }, 4000).catch(() => {});
            void scheduleSyncFromDesktop(peer, ids);
            return;
          }
        } catch {}
      }
      if (autoSyncEnabled && !autoSyncSeenIds.has(peer.deviceId)) {
        autoSyncSeenIds.add(peer.deviceId);
        void runAutoBidirectionalSync(peer);
        return;
      }
    }
  }
}

export async function scanLanPeersNow(): Promise<LanPeerDevice[]> {
  if (!cachedAuth) return [];
  const net = getNativeNetworkInfo();
  if (net && !net.isWifi && net.type !== 'ethernet' && net.type !== 'unknown') {
    return getDiscoveredLanPeers();
  }
  triggerNativeLanBroadcast();
  await new Promise((r) => setTimeout(r, 600));
  const nativePeers = getNativeLanPeers();
  if (Array.isArray(nativePeers) && nativePeers.length > 0) {
    discoveredPeers = nativePeers;
  }
  const combined = getDiscoveredLanPeers();
  emitPeers();
  return combined;
}

export async function connectManualLanPeer(ipOrQr: string, portInput?: number): Promise<LanPeerDevice> {
  if (!cachedAuth || !cachedAuth.lan_sync_key) {
    throw new Error('Vui lòng đăng nhập tài khoản trước khi kết nối LAN.');
  }
  await ensureDeviceIdentity();

  let ip = ipOrQr.trim();
  let port = portInput || 45921;
  if (ip.startsWith('dvaplay-lan://')) {
    const m = ip.match(/^dvaplay-lan:\/\/([^:/?#]+)(?::(\d+))?/i);
    if (m) {
      ip = m[1];
      if (m[2]) port = Number(m[2]);
    }
  } else if (ip.includes(':')) {
    const parts = ip.split(':');
    ip = parts[0].trim();
    if (parts[1]) port = Number(parts[1].trim()) || port;
  }

  if (!ip) throw new Error('Địa chỉ IP máy tính không hợp lệ.');

  const pingRes = await lanFetchJson({ ip, httpPort: port }, 'GET', '/api/lan/ping', undefined, 5000);
  if (!pingRes?.ok) {
    throw new Error('Không thể kết nối tới DVA Play Desktop.');
  }
  if (pingRes.account_fp !== cachedAuth.account_fp) {
    throw new Error('Máy tính đang đăng nhập khác tài khoản với iPhone.');
  }

  const peer: LanPeerDevice = {
    deviceId: String(pingRes.device_id || `${ip}:${port}`),
    deviceName: String(pingRes.device_name || `DVA Play (${ip})`),
    platform: String(pingRes.platform || 'windows'),
    ip,
    httpPort: Number(pingRes.http_port || port),
    accountFp: String(pingRes.account_fp),
    itemCount: Number(pingRes.item_count || 0),
    totalBytes: Number(pingRes.total_bytes || 0),
    manual: true,
  };
  manualPeers = [peer, ...manualPeers.filter((p) => p.deviceId !== peer.deviceId)];
  await SecureStore.setItemAsync(KEY_MANUAL_PEERS, JSON.stringify(manualPeers)).catch(() => {});
  emitPeers();
  return peer;
}

function buildLookupKeys(item: OfflineDownloadItem): string[] {
  const keys: string[] = [];
  if (item.id) keys.push(`id:${item.id}`);
  if (item.stream_code) keys.push(`sc:${item.stream_code}`);
  const matchSource =
    item.server_file_key ||
    (item.server_movie_title && item.episode_number
      ? `${item.server_movie_title}.Tập.${item.episode_number}`
      : '') ||
    item.title;
  const nk = normalizeOfflineMatchKey(matchSource);
  if (nk) keys.push(`nk:${nk}`);
  return keys;
}

export async function fetchPeerSyncDiff(peer: LanPeerDevice): Promise<{
  missingOnDesktop: OfflineDownloadItem[];
  missingOnPhone: LanCatalogEntry[];
  remoteItems: LanCatalogEntry[];
}> {
  const catRes = await lanFetchJson(peer, 'GET', '/api/lan/catalog', undefined, 8000);
  const remoteItems: LanCatalogEntry[] = Array.isArray(catRes?.items) ? catRes.items : [];
  const localCompleted = getOfflineDownloadsSnapshot().filter((i) => i.status === 'completed');

  const localMap = new Map<string, OfflineDownloadItem>();
  for (const it of localCompleted) {
    for (const k of buildLookupKeys(it)) {
      if (!localMap.has(k)) localMap.set(k, it);
    }
  }
  const remoteMap = new Map<string, LanCatalogEntry>();
  for (const it of remoteItems) {
    for (const k of buildLookupKeys(it)) {
      if (!remoteMap.has(k)) remoteMap.set(k, it);
    }
  }

  const missingOnDesktop: OfflineDownloadItem[] = [];
  const missingOnPhone: LanCatalogEntry[] = [];
  const resumeUpdatesForRemote: { id: string; resume_sec: number; resume_updated_at: number }[] = [];

  for (const lIt of localCompleted) {
    const match = buildLookupKeys(lIt).map((k) => remoteMap.get(k)).find(Boolean);
    if (!match) {
      missingOnDesktop.push(lIt);
    } else {
      const lTs = Number(lIt.resume_updated_at || 0);
      const rTs = Number(match.resume_updated_at || 0);
      if (lTs > rTs && (lIt.resume_sec || 0) !== (match.resume_sec || 0)) {
        resumeUpdatesForRemote.push({
          id: match.id,
          resume_sec: lIt.resume_sec || 0,
          resume_updated_at: lTs,
        });
      } else if (rTs > lTs && (match.resume_sec || 0) !== (lIt.resume_sec || 0)) {
        await mergeSyncedResumePosition(lIt.id, match.resume_sec || 0, rTs);
      }
    }
  }

  for (const rIt of remoteItems) {
    const match = buildLookupKeys(rIt).map((k) => localMap.get(k)).find(Boolean);
    if (!match) {
      missingOnPhone.push(rIt);
    }
  }

  if (resumeUpdatesForRemote.length > 0) {
    void lanFetchJson(peer, 'POST', '/api/lan/resume-sync', { updates: resumeUpdatesForRemote }, 4000).catch(() => {});
  }

  const sortByEpisode = <T extends { title: string; episode_number?: number; episode_title?: string }>(arr: T[]): T[] =>
    [...arr].sort((a, b) => {
      if (a.title !== b.title) return a.title.localeCompare(b.title);
      const na = a.episode_number || extractEpisodeNumberFromName(a.episode_title);
      const nb = b.episode_number || extractEpisodeNumberFromName(b.episode_title);
      return na - nb;
    });

  return {
    missingOnDesktop: sortByEpisode(missingOnDesktop),
    missingOnPhone: sortByEpisode(missingOnPhone),
    remoteItems,
  };
}

async function runAutoBidirectionalSync(peer: LanPeerDevice): Promise<void> {
  try {
    const diff = await fetchPeerSyncDiff(peer);
    if (diff.missingOnDesktop.length > 0) {
      await scheduleSyncToDesktop(peer, diff.missingOnDesktop);
    }
    if (diff.missingOnPhone.length > 0) {
      await scheduleSyncFromDesktop(peer, diff.missingOnPhone.map((x) => x.id));
    }
  } catch {}
}

function reportProgressToDesktop(peer: LanPeerDevice, state: LanSyncProgressState) {
  void lanFetchJson(
    peer,
    'POST',
    '/api/lan/sync-progress',
    {
      active: state.active,
      direction: state.direction,
      currentIndex: state.currentIndex,
      totalItems: state.totalItems,
      currentTitle: state.currentTitle,
      currentEpisode: state.currentEpisode,
      currentFileName: state.currentFileName,
      itemBytesDone: state.itemBytesDone,
      itemBytesTotal: state.itemBytesTotal,
      totalBytesDone: state.totalBytesDone,
      totalBytesExpected: state.totalBytesExpected,
      speedBps: state.speedBps,
      etaSec: state.etaSec,
      queue: state.queue,
      statusText: state.statusText,
    },
    3000
  ).catch(() => {});
}

export async function scheduleSyncToDesktop(
  peer: LanPeerDevice,
  itemsToPush: OfflineDownloadItem[]
): Promise<{ synced: number }> {
  if (currentProgress.active) {
    throw new Error('Đang có một phiên đồng bộ khác đang chạy.');
  }
  if (!cachedAuth || itemsToPush.length === 0) return { synced: 0 };

  activeCancelFlag = false;
  setNativeBackgroundDownloadChannelActive('lan_sync', true);

  const totalExpected = itemsToPush.reduce((acc, it) => acc + Math.max(0, Number(it.size_bytes || 0)), 0);
  const queueView: LanSyncTaskItem[] = itemsToPush.map((it) => ({
    id: it.id,
    title: it.title,
    episode_title: it.episode_title || '',
    size_bytes: it.size_bytes || 0,
    status: 'pending',
  }));

  let totalDoneAll = 0;
  let syncedCount = 0;
  const sessionStart = Date.now();
  let lastDesktopReportAt = 0;

  emitProgress({
    active: true,
    direction: 'ios_to_desktop',
    peerId: peer.deviceId,
    peerName: peer.deviceName,
    currentIndex: 0,
    totalItems: itemsToPush.length,
    totalBytesDone: 0,
    totalBytesExpected: totalExpected,
    queue: queueView,
    error: '',
    statusText: `Đang chuẩn bị đẩy ${itemsToPush.length} tập lên ${peer.deviceName}...`,
  });

  const rootDir = getOfflineRootDir();

  try {
    for (let idx = 0; idx < itemsToPush.length; idx++) {
      if (activeCancelFlag) break;
      const item = itemsToPush[idx];
      queueView[idx].status = 'syncing';
      const itemDir = `${rootDir}${item.id}/`;
      const names = await FileSystem.readDirectoryAsync(itemDir).catch(() => [] as string[]);
      const files: { rel: string; size: number }[] = [];
      for (const name of names) {
        if (!name || name.endsWith('.tmp') || name.endsWith('.merging')) continue;
        const info = await FileSystem.getInfoAsync(`${itemDir}${name}`).catch(() => ({ exists: false }));
        const sz = info.exists && 'size' in info ? Number(info.size || 0) : 0;
        if (info.exists) files.push({ rel: name, size: sz });
      }

      const movieMeta = item.videos_id > 0 ? await loadOfflineMovieMeta(item.videos_id).catch(() => null) : null;
      const initRes = await lanFetchJson(peer, 'POST', '/api/lan/upload/init', {
        uploadId: `${item.id}_${cachedDeviceId}`,
        item,
        movieMeta,
        files,
      });
      const uploadId = String(initRes.uploadId || `${item.id}_${cachedDeviceId}`);
      const existingMap: Record<string, number> = initRes.existing_bytes || {};
      const itemTotal = files.reduce((a, f) => a + f.size, 0) || item.size_bytes || 0;
      let itemDoneBase = 0;

      for (const f of files) {
        if (activeCancelFlag) break;
        const already = Number(existingMap[f.rel] || 0);
        if (f.size > 0 && already === f.size) {
          itemDoneBase += f.size;
          continue;
        }
        const taskId = `up_${item.id}_${f.rel}_${Date.now()}`;
        activeTransferTaskId = taskId;
        const putUrlPath = '/api/lan/upload/file';
        const putFullUrl = `http://${peer.ip}:${peer.httpPort}${putUrlPath}?uploadId=${encodeURIComponent(uploadId)}&rel=${encodeURIComponent(f.rel)}&offset=${already}`;
        const headers = buildSignedHeaders('PUT', putUrlPath);

        const tracker = setInterval(() => {
          const p = getNativeLanTransferProgress(taskId);
          if (!p) return;
          const curItemDone = itemDoneBase + p.bytesDone;
          const totalDoneNow = totalDoneAll + curItemDone;
          const elapsed = Math.max(0.25, (Date.now() - sessionStart) / 1000);
          const speedBps = p.speedBps > 0 ? p.speedBps : totalDoneNow / elapsed;
          const remain = Math.max(0, totalExpected - totalDoneNow);
          const etaSec = speedBps > 1024 ? Math.round(remain / speedBps) : 0;
          emitProgress({
            currentIndex: idx + 1,
            currentTitle: item.title,
            currentEpisode: item.episode_title || '',
            currentFileName: f.rel,
            itemBytesDone: curItemDone,
            itemBytesTotal: itemTotal,
            totalBytesDone: totalDoneNow,
            speedBps,
            etaSec,
            queue: [...queueView],
            statusText: `Đang gửi [${idx + 1}/${itemsToPush.length}] ${item.title}${item.episode_title ? ` • ${item.episode_title}` : ''}`,
          });
          if (Date.now() - lastDesktopReportAt >= 1000) {
            lastDesktopReportAt = Date.now();
            reportProgressToDesktop(peer, currentProgress);
          }
        }, 250);

        try {
          await startNativeLanUpload({
            filePath: `${itemDir}${f.rel}`,
            targetUrl: putFullUrl,
            headers,
            offset: already,
            taskId,
          });
        } finally {
          clearInterval(tracker);
          activeTransferTaskId = null;
        }
        itemDoneBase += f.size;
      }

      if (activeCancelFlag) break;
      await lanFetchJson(peer, 'POST', '/api/lan/upload/commit', { uploadId, item, movieMeta });
      totalDoneAll += itemTotal;
      queueView[idx].status = 'done';
      syncedCount++;
    }

    const doneText = activeCancelFlag
      ? 'Đã dừng đồng bộ mạng LAN.'
      : `Đã đồng bộ xong ${syncedCount}/${itemsToPush.length} tập (${formatBytes(totalDoneAll)}) lên ${peer.deviceName}.`;
    emitProgress({
      active: false,
      totalBytesDone: totalDoneAll,
      queue: [...queueView],
      statusText: doneText,
    });
    reportProgressToDesktop(peer, currentProgress);
    if (!activeCancelFlag && syncedCount > 0) {
      postNativeLocalNotification({
        id: `dva-lansync-done-${Date.now()}`,
        title: 'Đồng bộ mạng LAN hoàn tất',
        body: doneText,
        kind: 'info',
        onlyWhenBackground: true,
      });
    }
    return { synced: syncedCount };
  } catch (err: any) {
    emitProgress({
      active: false,
      error: err?.message || 'Lỗi đồng bộ LAN',
      statusText: `Lỗi đồng bộ: ${err?.message || 'Không xác định'}`,
    });
    throw err;
  } finally {
    setNativeBackgroundDownloadChannelActive('lan_sync', false);
  }
}

export async function scheduleSyncFromDesktop(
  peer: LanPeerDevice,
  selectedIds?: string[]
): Promise<{ synced: number }> {
  if (currentProgress.active) {
    throw new Error('Đang có một phiên đồng bộ khác đang chạy.');
  }
  if (!cachedAuth) return { synced: 0 };

  const diff = await fetchPeerSyncDiff(peer);
  const idSet = selectedIds && selectedIds.length > 0 ? new Set(selectedIds) : null;
  const toPull = diff.missingOnPhone.filter((it) => !idSet || idSet.has(it.id));
  if (toPull.length === 0) return { synced: 0 };

  activeCancelFlag = false;
  setNativeBackgroundDownloadChannelActive('lan_sync', true);

  const totalExpected = toPull.reduce((acc, it) => acc + Math.max(0, Number(it.size_bytes || 0)), 0);
  const queueView: LanSyncTaskItem[] = toPull.map((it) => ({
    id: it.id,
    title: it.title,
    episode_title: it.episode_title || '',
    size_bytes: it.size_bytes || 0,
    status: 'pending',
  }));

  let totalDoneAll = 0;
  let syncedCount = 0;
  const sessionStart = Date.now();
  let lastDesktopReportAt = 0;

  emitProgress({
    active: true,
    direction: 'desktop_to_ios',
    peerId: peer.deviceId,
    peerName: peer.deviceName,
    currentIndex: 0,
    totalItems: toPull.length,
    totalBytesDone: 0,
    totalBytesExpected: totalExpected,
    queue: queueView,
    error: '',
    statusText: `Đang chuẩn bị nhận ${toPull.length} tập từ ${peer.deviceName}...`,
  });

  const rootDir = getOfflineRootDir();

  try {
    for (let idx = 0; idx < toPull.length; idx++) {
      if (activeCancelFlag) break;
      const item = toPull[idx];
      queueView[idx].status = 'syncing';
      const itemDir = `${rootDir}${item.id}/`;
      await FileSystem.makeDirectoryAsync(itemDir, { intermediates: true }).catch(() => {});

      const files =
        Array.isArray(item.files) && item.files.length > 0
          ? item.files
          : [{ rel: item.media_format === 'hls' ? 'index.m3u8' : 'video.mp4', size: item.size_bytes || 0 }];
      const itemTotal = files.reduce((a, f) => a + Math.max(0, Number(f.size || 0)), 0) || item.size_bytes || 0;
      let itemDone = 0;

      const workerCount = item.media_format === 'hls' ? Math.min(4, files.length) : 1;
      let nextFileIdx = 0;
      const activeBytesMap = new Map<string, number>();

      const workers = Array.from({ length: workerCount }, async () => {
        while (nextFileIdx < files.length) {
          if (activeCancelFlag) break;
          const f = files[nextFileIdx++];
          const destUri = `${itemDir}${f.rel}`;
          const info = await FileSystem.getInfoAsync(destUri).catch(() => ({ exists: false }));
          const curSz = info.exists && 'size' in info ? Number(info.size || 0) : 0;
          if (f.size > 0 && curSz === f.size) {
            activeBytesMap.set(f.rel, f.size);
            continue;
          }

          const taskId = `dl_${item.id}_${f.rel}_${Date.now()}`;
          if (workerCount === 1) activeTransferTaskId = taskId;
          const filePathOnly = '/api/lan/file';
          const sourceUrl = `http://${peer.ip}:${peer.httpPort}${filePathOnly}?itemId=${encodeURIComponent(item.id)}&rel=${encodeURIComponent(f.rel)}`;
          const headers = buildSignedHeaders('GET', filePathOnly);

          const tracker = setInterval(() => {
            const p = getNativeLanTransferProgress(taskId);
            if (!p) return;
            activeBytesMap.set(f.rel, p.bytesDone);
            itemDone = 0;
            for (const v of activeBytesMap.values()) itemDone += v;
            const totalDoneNow = totalDoneAll + itemDone;
            const elapsed = Math.max(0.25, (Date.now() - sessionStart) / 1000);
            const speedBps = p.speedBps > 0 ? p.speedBps : totalDoneNow / elapsed;
            const remain = Math.max(0, totalExpected - totalDoneNow);
            const etaSec = speedBps > 1024 ? Math.round(remain / speedBps) : 0;
            emitProgress({
              currentIndex: idx + 1,
              currentTitle: item.title,
              currentEpisode: item.episode_title || '',
              currentFileName: f.rel,
              itemBytesDone: itemDone,
              itemBytesTotal: itemTotal,
              totalBytesDone: totalDoneNow,
              speedBps,
              etaSec,
              queue: [...queueView],
              statusText: `Đang nhận [${idx + 1}/${toPull.length}] ${item.title}${item.episode_title ? ` • ${item.episode_title}` : ''}`,
            });
            if (Date.now() - lastDesktopReportAt >= 1000) {
              lastDesktopReportAt = Date.now();
              reportProgressToDesktop(peer, currentProgress);
            }
          }, 250);

          try {
            await startNativeLanDownload({
              sourceUrl,
              destPath: destUri,
              headers,
              resumeOffset: curSz < f.size ? curSz : 0,
              taskId,
            });
            activeBytesMap.set(f.rel, f.size || curSz);
          } finally {
            clearInterval(tracker);
            if (activeTransferTaskId === taskId) activeTransferTaskId = null;
          }
        }
      });

      await Promise.all(workers);
      if (activeCancelFlag) break;

      await importSyncedOfflineItem(item, item.movie_meta || null);
      totalDoneAll += itemTotal;
      queueView[idx].status = 'done';
      syncedCount++;
    }

    const doneText = activeCancelFlag
      ? 'Đã dừng nhận phim qua mạng LAN.'
      : `Đã tải xong ${syncedCount}/${toPull.length} tập (${formatBytes(totalDoneAll)}) từ ${peer.deviceName}.`;
    emitProgress({
      active: false,
      totalBytesDone: totalDoneAll,
      queue: [...queueView],
      statusText: doneText,
    });
    reportProgressToDesktop(peer, currentProgress);
    if (!activeCancelFlag && syncedCount > 0) {
      postNativeLocalNotification({
        id: `dva-lansync-pull-${Date.now()}`,
        title: 'Đồng bộ từ máy tính hoàn tất',
        body: doneText,
        kind: 'info',
        onlyWhenBackground: true,
      });
    }
    return { synced: syncedCount };
  } catch (err: any) {
    emitProgress({
      active: false,
      error: err?.message || 'Lỗi nhận phim LAN',
      statusText: `Lỗi đồng bộ: ${err?.message || 'Không xác định'}`,
    });
    throw err;
  } finally {
    setNativeBackgroundDownloadChannelActive('lan_sync', false);
  }
}

export function cancelActiveLanSync(): void {
  activeCancelFlag = true;
  if (activeTransferTaskId) {
    cancelNativeLanTransfer(activeTransferTaskId);
    activeTransferTaskId = null;
  }
  setNativeBackgroundDownloadChannelActive('lan_sync', false);
  emitProgress({
    active: false,
    statusText: 'Đã hủy phiên đồng bộ LAN.',
  });
}
