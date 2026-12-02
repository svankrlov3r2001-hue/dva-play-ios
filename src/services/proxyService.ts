import * as SecureStore from 'expo-secure-store';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { API_BASE_URL } from '../constants/config';

const PROXY_DRAFT_STORE_KEY = 'dvaios_custom_proxy_draft';
const SEAL_KEY = 'dva-ios-proxy-v1';
const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export interface ProxyPreset {
  id: string;
  proxy_id?: number;
  name: string;
  region: string;
  managed: boolean;
  updated_at?: string;
  sealed?: string;
}

export interface ProxyRuntimeConfig {
  enabled: boolean;
  mode: 'preset' | 'custom';
  presetId: string;
  presetName: string;
  customHost: string;
  customPort: string;
  customUsername: string;
  customPassword: string;
  revision: number;
}

export interface ResolvedProxyPresetResponse {
  success: boolean;
  preset_id: string;
  label: string;
  region: string;
  managed: boolean;
  sealed: string;
}

export interface ProxyTestResult {
  success: boolean;
  timedOut?: boolean;
  latency_ms: number;
  web_latency_ms?: number | null;
  label: string;
  managed: boolean;
  exit_ip?: string | null;
  error?: string | null;
}

export const PROXY_PROBE_TIMEOUT_MS = 3000;

export type ResolvePresetFetcher = (presetId: string) => Promise<ResolvedProxyPresetResponse>;

interface ResolvedProxyEndpoint {
  host: string;
  port: number;
  username: string;
  password: string;
}

interface DvaNativeProxyBridge {
  dvaIsProxySupported(): boolean;
  dvaSetProxy(host: string, port: number, username: string, password: string): Promise<boolean>;
  dvaClearProxy(): Promise<boolean>;
  dvaTestProxy(
    host: string,
    port: number,
    username: string,
    password: string,
    fallbackUrl: string
  ): Promise<string>;
}

const DEFAULT_PROXY_CONFIG: ProxyRuntimeConfig = {
  enabled: false,
  mode: 'preset',
  presetId: 'hanoi',
  presetName: 'Server Hà Nội',
  customHost: '',
  customPort: '',
  customUsername: '',
  customPassword: '',
  revision: 0,
};

let currentProxyConfig: ProxyRuntimeConfig = { ...DEFAULT_PROXY_CONFIG };
let activeNativeEndpoint: ResolvedProxyEndpoint | null = null;
const managedPresetCache = new Map<string, ResolvedProxyEndpoint>();
const listeners = new Set<(cfg: ProxyRuntimeConfig) => void>();

function getNativeProxyBridge(): DvaNativeProxyBridge | null {
  try {
    const mod = requireOptionalNativeModule<DvaNativeProxyBridge>('ExpoFetchModule');
    if (
      mod &&
      typeof mod.dvaIsProxySupported === 'function' &&
      typeof mod.dvaSetProxy === 'function' &&
      typeof mod.dvaClearProxy === 'function' &&
      typeof mod.dvaTestProxy === 'function'
    ) {
      return mod;
    }
  } catch {}
  return null;
}

export function isNativeProxySupported(): boolean {
  const bridge = getNativeProxyBridge();
  if (!bridge) return false;
  try {
    return Boolean(bridge.dvaIsProxySupported());
  } catch {
    return false;
  }
}

function notifyListeners(): void {
  const snapshot = { ...currentProxyConfig };
  listeners.forEach((cb) => {
    try {
      cb(snapshot);
    } catch {}
  });
}

async function persistDraft(cfg: ProxyRuntimeConfig): Promise<void> {
  try {
    const draft = {
      mode: cfg.mode,
      presetId: cfg.presetId,
      presetName: cfg.presetName,
      customHost: cfg.customHost,
      customPort: cfg.customPort,
      customUsername: cfg.customUsername,
      customPassword: cfg.customPassword,
    };
    await SecureStore.setItemAsync(PROXY_DRAFT_STORE_KEY, JSON.stringify(draft));
  } catch {}
}

function decodeBase64Bytes(input: string): number[] {
  const clean = String(input || '').replace(/[^A-Za-z0-9+/=]/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c1 = B64_ALPHABET.indexOf(clean[i]);
    const c2 = B64_ALPHABET.indexOf(clean[i + 1]);
    const ch3 = clean[i + 2];
    const ch4 = clean[i + 3];
    if (c1 < 0 || c2 < 0) break;
    const c3 = ch3 === '=' ? -1 : B64_ALPHABET.indexOf(ch3);
    const c4 = ch4 === '=' ? -1 : B64_ALPHABET.indexOf(ch4);
    bytes.push((c1 << 2) | (c2 >> 4));
    if (c3 >= 0) {
      bytes.push(((c2 & 15) << 4) | (c3 >> 2));
    }
    if (c4 >= 0 && c3 >= 0) {
      bytes.push(((c3 & 3) << 6) | c4);
    }
  }
  return bytes;
}

export function unsealProxyPayload(sealed: string): ResolvedProxyEndpoint {
  const cipherBytes = decodeBase64Bytes(sealed);
  if (cipherBytes.length === 0) {
    throw new Error('Dữ liệu cấu hình Proxy không hợp lệ.');
  }
  let pct = '';
  for (let i = 0; i < cipherBytes.length; i++) {
    const plainByte = cipherBytes[i] ^ SEAL_KEY.charCodeAt(i % SEAL_KEY.length);
    pct += '%' + (plainByte & 0xff).toString(16).padStart(2, '0');
  }
  const parsed = JSON.parse(decodeURIComponent(pct));
  const portNum = Number(parsed?.port);
  const host = typeof parsed?.host === 'string' ? parsed.host.trim() : '';
  if (!host || !Number.isFinite(portNum) || portNum < 1 || portNum > 65535) {
    throw new Error('Thông số máy chủ Proxy không hợp lệ.');
  }
  return {
    host,
    port: Math.trunc(portNum),
    username: typeof parsed?.username === 'string' ? parsed.username : '',
    password: typeof parsed?.password === 'string' ? parsed.password : '',
  };
}

export function normalizeCustomProxyInput(
  hostRaw: string,
  portRaw: string
): { host: string; port: number } | null {
  let host = String(hostRaw || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '');
  let portStr = String(portRaw || '').trim();

  if (host.includes(':') && host.indexOf(':') === host.lastIndexOf(':')) {
    const [hPart, pPart] = host.split(':');
    host = hPart.trim();
    if (!portStr && /^\d+$/.test(pPart.trim())) {
      portStr = pPart.trim();
    }
  }

  const portNum = parseInt(portStr, 10);
  if (!host || !Number.isFinite(portNum) || portNum < 1 || portNum > 65535) {
    return null;
  }
  return { host, port: portNum };
}

async function applyNativeProxy(ep: ResolvedProxyEndpoint): Promise<void> {
  const bridge = getNativeProxyBridge();
  if (!bridge) {
    throw new Error('Cần cài đặt bản ứng dụng mới (v1.0.17) để bật Proxy trực tiếp.');
  }
  await bridge.dvaSetProxy(ep.host, ep.port, ep.username, ep.password);
  activeNativeEndpoint = { ...ep };
}

async function clearNativeProxy(): Promise<void> {
  activeNativeEndpoint = null;
  const bridge = getNativeProxyBridge();
  if (!bridge) return;
  try {
    await bridge.dvaClearProxy();
  } catch {}
}

async function getManagedPresetEndpoint(
  presetId: string,
  resolvePresetFn: ResolvePresetFetcher
): Promise<ResolvedProxyEndpoint> {
  const pid = (presetId || 'hanoi').trim() || 'hanoi';
  const cached = managedPresetCache.get(pid);
  if (cached) {
    return cached;
  }

  // Temporarily clear an active proxy while fetching preset info so dead proxies cannot block resolution
  const prevEndpoint = activeNativeEndpoint;
  if (prevEndpoint) {
    await clearNativeProxy();
  }

  try {
    const res = await resolvePresetFn(pid);
    if (!res?.success || !res?.sealed) {
      throw new Error('Không thể tải thông tin máy chủ Proxy.');
    }
    const endpoint = unsealProxyPayload(res.sealed);
    managedPresetCache.set(pid, endpoint);
    return endpoint;
  } finally {
    if (prevEndpoint) {
      await applyNativeProxy(prevEndpoint).catch(() => {});
    }
  }
}

async function resolveEndpointForConfig(
  cfg: ProxyRuntimeConfig,
  resolvePresetFn: ResolvePresetFetcher
): Promise<{ endpoint: ResolvedProxyEndpoint; label: string; managed: boolean }> {
  if (cfg.mode === 'preset') {
    const ep = await getManagedPresetEndpoint(cfg.presetId, resolvePresetFn);
    return {
      endpoint: ep,
      label: cfg.presetName || 'Server Hà Nội',
      managed: true,
    };
  }

  const normalized = normalizeCustomProxyInput(cfg.customHost, cfg.customPort);
  if (!normalized) {
    throw new Error('Vui lòng nhập đầy đủ Địa chỉ IP/Host và Cổng (1 - 65535).');
  }
  return {
    endpoint: {
      host: normalized.host,
      port: normalized.port,
      username: cfg.customUsername || '',
      password: cfg.customPassword || '',
    },
    label: `${normalized.host}:${normalized.port}`,
    managed: false,
  };
}

export async function warmManagedPresetAsync(
  presetId: string,
  resolvePresetFn: ResolvePresetFetcher
): Promise<void> {
  if (!isNativeProxySupported()) return;
  try {
    await getManagedPresetEndpoint(presetId, resolvePresetFn);
  } catch {}
}

export async function syncProxyPresetsFromDbAsync(
  fetchPresetsFn: () => Promise<{ success: boolean; presets: ProxyPreset[] }>
): Promise<ProxyPreset[]> {
  let res: { success: boolean; presets: ProxyPreset[] } | null = null;
  try {
    res = await fetchPresetsFn();
  } catch (err) {
    // If active proxy is unreachable/outdated in DB, temporarily bypass it to pull latest DB presets
    const prevEndpoint = activeNativeEndpoint;
    if (prevEndpoint) {
      await clearNativeProxy();
      try {
        res = await fetchPresetsFn();
      } finally {
        if (activeNativeEndpoint === null) {
          await applyNativeProxy(prevEndpoint).catch(() => {});
        }
      }
    } else {
      throw err;
    }
  }

  if (!res?.success || !Array.isArray(res.presets)) {
    throw new Error('Không thể đồng bộ danh sách máy chủ Proxy từ CSDL.');
  }

  managedPresetCache.clear();
  const cleanPresets: ProxyPreset[] = [];

  for (const rawPreset of res.presets) {
    if (!rawPreset || !rawPreset.id) continue;
    if (typeof rawPreset.sealed === 'string' && rawPreset.sealed.length > 0) {
      try {
        const ep = unsealProxyPayload(rawPreset.sealed);
        managedPresetCache.set(rawPreset.id, ep);
        if (rawPreset.proxy_id) {
          managedPresetCache.set(String(rawPreset.proxy_id), ep);
          managedPresetCache.set(`proxy_${rawPreset.proxy_id}`, ep);
        }
      } catch {}
    }
    cleanPresets.push({
      id: String(rawPreset.id),
      proxy_id: rawPreset.proxy_id ? Number(rawPreset.proxy_id) : undefined,
      name: String(rawPreset.name || 'Máy chủ Proxy'),
      region: String(rawPreset.region || 'Việt Nam'),
      managed: true,
      updated_at: rawPreset.updated_at,
    });
  }

  if (cleanPresets.length > 0) {
    const currentId = currentProxyConfig.presetId;
    const matched =
      cleanPresets.find(
        (p) =>
          p.id === currentId ||
          (p.proxy_id && (`proxy_${p.proxy_id}` === currentId || String(p.proxy_id) === currentId))
      ) || cleanPresets[0];

    const configChanged =
      currentProxyConfig.presetId !== matched.id || currentProxyConfig.presetName !== matched.name;

    if (configChanged) {
      currentProxyConfig = {
        ...currentProxyConfig,
        presetId: matched.id,
        presetName: matched.name,
      };
      persistDraft(currentProxyConfig).catch(() => {});
      notifyListeners();
    }

    // If preset proxy is currently ON, immediately apply the latest IP/Port/TK/MK from DB
    if (
      currentProxyConfig.enabled &&
      currentProxyConfig.mode === 'preset' &&
      isNativeProxySupported()
    ) {
      const latestEp = managedPresetCache.get(matched.id);
      if (latestEp) {
        const epChanged =
          !activeNativeEndpoint ||
          activeNativeEndpoint.host !== latestEp.host ||
          activeNativeEndpoint.port !== latestEp.port ||
          activeNativeEndpoint.username !== latestEp.username ||
          activeNativeEndpoint.password !== latestEp.password;
        if (epChanged) {
          await applyNativeProxy(latestEp);
          currentProxyConfig = {
            ...currentProxyConfig,
            revision: currentProxyConfig.revision + 1,
          };
          notifyListeners();
        }
      }
    }
  } else if (currentProxyConfig.enabled && currentProxyConfig.mode === 'preset') {
    await disableProxyAsync();
  }

  return cleanPresets;
}

export async function loadProxyDraft(): Promise<ProxyRuntimeConfig> {
  managedPresetCache.clear();
  clearNativeProxy().catch(() => {});
  try {
    const raw = await SecureStore.getItemAsync(PROXY_DRAFT_STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        currentProxyConfig = {
          ...currentProxyConfig,
          mode: parsed.mode === 'custom' ? 'custom' : 'preset',
          presetId:
            typeof parsed.presetId === 'string' && parsed.presetId ? parsed.presetId : 'hanoi',
          presetName:
            typeof parsed.presetName === 'string' && parsed.presetName
              ? parsed.presetName
              : 'Server Hà Nội',
          customHost: typeof parsed.customHost === 'string' ? parsed.customHost : '',
          customPort: typeof parsed.customPort === 'string' ? parsed.customPort : '',
          customUsername: typeof parsed.customUsername === 'string' ? parsed.customUsername : '',
          customPassword: typeof parsed.customPassword === 'string' ? parsed.customPassword : '',
          // Always OFF on cold start
          enabled: false,
          revision: currentProxyConfig.revision + 1,
        };
        notifyListeners();
      }
    }
  } catch {}
  return { ...currentProxyConfig };
}

export function getProxyConfig(): ProxyRuntimeConfig {
  return { ...currentProxyConfig };
}

export function setProxyConfig(partial: Partial<ProxyRuntimeConfig>): ProxyRuntimeConfig {
  const turningOff = partial.enabled === false && (currentProxyConfig.enabled || activeNativeEndpoint !== null);
  currentProxyConfig = {
    ...currentProxyConfig,
    ...partial,
    ...(turningOff ? { revision: currentProxyConfig.revision + 1 } : {}),
  };
  if (turningOff) {
    clearNativeProxy().catch(() => {});
  }
  persistDraft(currentProxyConfig).catch(() => {});
  notifyListeners();
  return { ...currentProxyConfig };
}

export async function resetProxySession(): Promise<ProxyRuntimeConfig> {
  managedPresetCache.clear();
  await clearNativeProxy();
  currentProxyConfig = {
    ...currentProxyConfig,
    enabled: false,
    revision: currentProxyConfig.revision + 1,
  };
  notifyListeners();
  return { ...currentProxyConfig };
}

export async function disableProxyAsync(): Promise<ProxyRuntimeConfig> {
  await clearNativeProxy();
  currentProxyConfig = {
    ...currentProxyConfig,
    enabled: false,
    revision: currentProxyConfig.revision + 1,
  };
  persistDraft(currentProxyConfig).catch(() => {});
  notifyListeners();
  return { ...currentProxyConfig };
}

export async function enableProxyAsync(
  resolvePresetFn: ResolvePresetFetcher,
  overridePartial?: Partial<ProxyRuntimeConfig>
): Promise<ProxyRuntimeConfig> {
  if (!isNativeProxySupported()) {
    throw new Error('Tính năng Proxy trực tiếp cần phiên bản ứng dụng mới nhất (v1.0.17) trên iOS 17+.');
  }
  const candidate: ProxyRuntimeConfig = {
    ...currentProxyConfig,
    ...overridePartial,
  };
  const { endpoint } = await resolveEndpointForConfig(candidate, resolvePresetFn);
  await applyNativeProxy(endpoint);
  currentProxyConfig = {
    ...candidate,
    enabled: true,
    revision: currentProxyConfig.revision + 1,
  };
  persistDraft(currentProxyConfig).catch(() => {});
  notifyListeners();
  return { ...currentProxyConfig };
}

export async function testProxyDirectAsync(
  cfg: ProxyRuntimeConfig,
  resolvePresetFn: ResolvePresetFetcher,
  timeoutMs: number = PROXY_PROBE_TIMEOUT_MS
): Promise<ProxyTestResult> {
  const bridge = getNativeProxyBridge();
  if (!bridge || !isNativeProxySupported()) {
    return {
      success: false,
      timedOut: false,
      latency_ms: 0,
      label: cfg.mode === 'preset' ? cfg.presetName : `${cfg.customHost}:${cfg.customPort}`,
      managed: cfg.mode === 'preset',
      exit_ip: null,
      error: 'Cần cài đặt phiên bản iOS mới nhất (v1.0.17+) để kiểm tra Proxy trực tiếp trên iPhone.',
    };
  }

  const { endpoint, label, managed } = await resolveEndpointForConfig(cfg, resolvePresetFn);
  const effectiveTimeout = Math.max(1500, timeoutMs);
  let timerId: ReturnType<typeof setTimeout> | null = null;
  const rawJson = await Promise.race<string>([
    bridge.dvaTestProxy(
      endpoint.host,
      endpoint.port,
      endpoint.username,
      endpoint.password,
      `${API_BASE_URL}/auth.php?action=status`
    ),
    new Promise<string>((resolve) => {
      timerId = setTimeout(() => {
        resolve(
          JSON.stringify({
            success: false,
            timed_out: true,
            latency_ms: effectiveTimeout,
            error: `Quá thời gian chờ (${Math.round(effectiveTimeout / 1000)}s).`,
          })
        );
      }, effectiveTimeout);
    }),
  ]);
  if (timerId !== null) {
    clearTimeout(timerId);
  }

  let parsed: any = null;
  try {
    parsed = rawJson ? JSON.parse(rawJson) : null;
  } catch {
    parsed = null;
  }

  if (!parsed || !parsed.success) {
    const errText = String(parsed?.error || 'Không thể kết nối qua proxy này.');
    const isTimeout =
      Boolean(parsed?.timed_out) ||
      /timed?\s*out|quá thời gian/i.test(errText);
    return {
      success: false,
      timedOut: isTimeout,
      latency_ms: Number(parsed?.latency_ms) || 0,
      label,
      managed,
      exit_ip: null,
      error: errText,
    };
  }

  return {
    success: true,
    timedOut: false,
    latency_ms: Math.max(1, Number(parsed.latency_ms) || 1),
    web_latency_ms: Number(parsed.web_latency_ms) > 0 ? Number(parsed.web_latency_ms) : null,
    label,
    managed,
    // Keep managed preset server IP hidden from UI
    exit_ip: managed ? null : parsed.exit_ip ? String(parsed.exit_ip) : null,
    error: null,
  };
}

export function subscribeProxyConfig(listener: (cfg: ProxyRuntimeConfig) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isProxyActiveForConfig(cfg: ProxyRuntimeConfig = currentProxyConfig): boolean {
  if (!cfg.enabled) return false;
  if (cfg.mode === 'preset') {
    return Boolean(cfg.presetId);
  }
  return Boolean(normalizeCustomProxyInput(cfg.customHost, cfg.customPort));
}

export async function resetProxyToFactoryAsync(): Promise<void> {
  await clearNativeProxy();
  managedPresetCache.clear();
  currentProxyConfig = {
    ...DEFAULT_PROXY_CONFIG,
    revision: currentProxyConfig.revision + 1,
  };
  await SecureStore.deleteItemAsync(PROXY_DRAFT_STORE_KEY).catch(() => {});
  notifyListeners();
}
