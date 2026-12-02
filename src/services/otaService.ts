import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { Linking } from 'react-native';
import {
  APP_RUNTIME_VERSION,
  APP_VERSION,
  APP_VERSION_CODE,
  EXPO_UPDATES_URL,
  PORTAL_URL,
} from '../constants/config';
import {
  checkOtaUpdateApi,
  fetchDirectInstallStatusApi,
  fetchDirectInstallUrlApi,
} from './api';
import {
  AppSigningInfo,
  getAppSigningInfo,
  scheduleNativeUpdateReminder,
} from './localMediaServer';
import { VersionManifest } from '../types/models';

type DirectInstallStatusPayload = {
  success?: boolean;
  signed_ipa_ready?: boolean;
  user_signed_ready?: boolean;
  custom_ipa_exists?: boolean;
  cert_enabled?: boolean;
  is_custom_ipa?: boolean;
  user_id?: number;
  direct_page_url?: string;
  versionName?: string;
  versionCode?: number;
  signed_bundle_id?: string;
  file_size?: number;
};

let cachedDirectPageUrl: string | null = null;

export interface OtaRuntimeState {
  isEnabled: boolean;
  isExpoGo: boolean;
  isEmbeddedLaunch: boolean;
  updateId: string | null;
  runtimeVersion: string;
  channel: string | null;
  createdAt: string | null;
  updatesUrl: string;
}

export interface CombinedUpdateCheckResult {
  otaSupported: boolean;
  otaUpdated: boolean;
  otaUpdateId: string | null;
  otaError?: string;
  ipaAvailable: boolean;
  canDirectInstall: boolean;
  directInstallReady: boolean;
  directPageUrl?: string | null;
  signingInfo: AppSigningInfo;
  manifest: VersionManifest | null;
}

export function isRunningInExpoGo(): boolean {
  try {
    return Constants.executionEnvironment === 'storeClient' || (Constants as any).appOwnership === 'expo';
  } catch {
    return false;
  }
}

export function getOtaRuntimeState(): OtaRuntimeState {
  const isExpoGo = isRunningInExpoGo();
  let isEnabled = false;
  let isEmbeddedLaunch = true;
  let updateId: string | null = null;
  let runtimeVersion = APP_RUNTIME_VERSION;
  let channel: string | null = null;
  let createdAt: string | null = null;

  try {
    isEnabled = Boolean(Updates.isEnabled) && !isExpoGo && !__DEV__;
    isEmbeddedLaunch = Updates.isEmbeddedLaunch;
    updateId = Updates.updateId ?? null;
    runtimeVersion = Updates.runtimeVersion || APP_RUNTIME_VERSION;
    channel = Updates.channel ?? null;
    createdAt = Updates.createdAt ? Updates.createdAt.toISOString() : null;
  } catch {
    isEnabled = false;
  }

  return {
    isEnabled,
    isExpoGo,
    isEmbeddedLaunch,
    updateId,
    runtimeVersion,
    channel,
    createdAt,
    updatesUrl: EXPO_UPDATES_URL,
  };
}

/**
 * Silent OTA bundle check on startup (only active in standalone .ipa builds).
 * Downloads new UI JS bundles in the background so next launch applies cleanly.
 */
export async function runSilentBackgroundOtaSync(): Promise<boolean> {
  const state = getOtaRuntimeState();
  if (!state.isEnabled) {
    return false;
  }
  try {
    const check = await Updates.checkForUpdateAsync();
    if (!check.isAvailable) {
      return false;
    }
    const fetched = await Updates.fetchUpdateAsync();
    return Boolean(fetched.isNew);
  } catch {
    return false;
  }
}

export function getDirectInstallFallbackUrl(
  manifest?: VersionManifest | null,
  explicitDirectPageUrl?: string | null
): string {
  const candidate = (explicitDirectPageUrl || cachedDirectPageUrl || '').trim();
  if (candidate && /^https?:\/\//i.test(candidate)) {
    return candidate;
  }
  if (manifest?.portalUrl && /^https?:\/\//i.test(manifest.portalUrl)) {
    return manifest.portalUrl;
  }
  return PORTAL_URL;
}

/**
 * Explicit OTA + .ipa + P12 direct overwrite install check.
 */
export async function checkAndFetchOtaCombinedAsync(): Promise<CombinedUpdateCheckResult> {
  const state = getOtaRuntimeState();
  const signingInfo = getAppSigningInfo();
  let canDirectInstall = Boolean(signingInfo.canDirectInstall || signingInfo.isP12Signed);

  let otaUpdated = false;
  let otaUpdateId: string | null = state.updateId;
  let otaError: string | undefined;

  if (state.isEnabled) {
    try {
      const check = await Updates.checkForUpdateAsync();
      if (check.isAvailable) {
        const fetched = await Updates.fetchUpdateAsync();
        if (fetched.isNew) {
          otaUpdated = true;
          otaUpdateId = fetched.manifest?.id ?? state.updateId;
        }
      }
    } catch (err: any) {
      otaError = err?.message || 'Không thể kiểm tra bản cập nhật.';
    }
  }

  let manifest: VersionManifest | null = null;
  let ipaAvailable = false;
  try {
    manifest = await checkOtaUpdateApi();
    ipaAvailable = (manifest?.versionCode || 0) > APP_VERSION_CODE ||
      (Boolean(manifest?.versionName) && manifest.versionName !== APP_VERSION && manifest.versionCode >= APP_VERSION_CODE);
  } catch {}

  let directInstallReady = false;
  let directPageUrl: string | null = cachedDirectPageUrl;
  if (ipaAvailable) {
    try {
      const status = (await fetchDirectInstallStatusApi()) as DirectInstallStatusPayload;
      if (status?.direct_page_url && /^https?:\/\//i.test(status.direct_page_url)) {
        cachedDirectPageUrl = status.direct_page_url;
        directPageUrl = status.direct_page_url;
      }
      const userSignedReady = Boolean(status?.user_signed_ready);
      const customIpaExists = Boolean(status?.custom_ipa_exists);
      const serverIpaReady = Boolean(
        status?.signed_ipa_ready || userSignedReady || customIpaExists
      );
      const installedBundle = (signingInfo.bundleId || '').trim().toLowerCase();
      const expectedSignedBundle = (status?.signed_bundle_id || '').trim().toLowerCase();
      const bundleMatchesUserIpa = Boolean(
        installedBundle &&
          expectedSignedBundle &&
          installedBundle === expectedSignedBundle
      );
      const isStandaloneSignedApp =
        !state.isExpoGo &&
        (Boolean(
          signingInfo.canDirectInstall ||
            signingInfo.isP12Signed ||
            signingInfo.hasEmbeddedProfile
        ) ||
          bundleMatchesUserIpa ||
          ((userSignedReady || customIpaExists) && signingInfo.ttlDays > 7));

      if (isStandaloneSignedApp && serverIpaReady) {
        canDirectInstall = true;
        directInstallReady = true;
      }
    } catch {
      directInstallReady = false;
    }
  } else if (manifest) {
    scheduleNativeUpdateReminder(false);
  }

  return {
    otaSupported: state.isEnabled,
    otaUpdated,
    otaUpdateId,
    otaError,
    ipaAvailable,
    canDirectInstall,
    directInstallReady,
    directPageUrl,
    signingInfo,
    manifest,
  };
}

export async function applyOtaReloadNow(): Promise<void> {
  const state = getOtaRuntimeState();
  if (!state.isEnabled) return;
  await Updates.reloadAsync();
}

export async function triggerDirectP12InstallNow(): Promise<void> {
  const res = await fetchDirectInstallUrlApi();
  if (!res?.success || !res?.itms_url || !res.itms_url.startsWith('itms-services://')) {
    throw new Error('Không thể khởi tạo liên kết cập nhật trực tiếp.');
  }
  try {
    await Linking.openURL(res.itms_url);
  } catch {
    throw new Error(
      'iPhone chưa mở được hộp thoại cài đặt trực tiếp. Vui lòng chọn Mở bằng Safari bên dưới để cài đặt.'
    );
  }
}
