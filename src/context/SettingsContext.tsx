import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import * as FileSystem from 'expo-file-system/legacy';
import { MAX_AUTO_DOWNLOAD_NEXT_COUNT } from '../constants/config';
import {
  cloneAudioProfile,
  cloneDefaultAudioProfiles,
  cloneDefaultVideoColorProfiles,
  DEFAULT_AUDIO_AI_MODES,
  DEFAULT_AUDIO_PROFILES,
  DEFAULT_VIDEO_COLOR_PROFILES,
  sanitizeAudioAiModes,
  sanitizeAudioProfile,
  sanitizeVideoColorProfile,
} from '../constants/mediaEnhancePresets';
import {
  AppSettings,
  AudioPresetId,
  AudioProfile,
  AutoDownloadDelayMinOption,
  ContrastLevelOption,
  FaceIdLockTimeoutSec,
  ShortsPreloadCountOption,
  ShortsStorageLimitGbOption,
  VideoColorProfile,
} from '../types/models';

const SETTINGS_FILE = `${FileSystem.documentDirectory ?? ''}dva_ios_settings.json`;

export const DEFAULT_SUBTITLE_SETTINGS: Pick<
  AppSettings,
  | 'subtitleEnabled'
  | 'subShowVi'
  | 'subShowEn'
  | 'subReverse'
  | 'subFont'
  | 'subColor'
  | 'subAutoLayout'
  | 'subFontSizeStep'
  | 'subPositionPct'
  | 'subOutline'
  | 'subDelaySec'
  | 'subExtendSec'
  | 'subTranslateLang'
  | 'subAiVoiceEnabled'
  | 'subAiVoiceMode'
  | 'subAiVoiceVolume'
> = {
  subtitleEnabled: true,
  subShowVi: true,
  subShowEn: false,
  subReverse: false,
  subFont: 'Arial,Helvetica,sans-serif',
  subColor: 'white',
  subAutoLayout: true,
  subFontSizeStep: 18,
  subPositionPct: 12,
  subOutline: 'uniform2',
  subDelaySec: 0,
  subExtendSec: 0,
  subTranslateLang: '',
  subAiVoiceEnabled: false,
  subAiVoiceMode: 'adaptive',
  subAiVoiceVolume: 80,
};

export const DEFAULT_SETTINGS: AppSettings = {
  preferredQuality: 'auto',
  autoPlayNext: true,
  autoSkipIntro: true,
  autoResumeOnCrash: true,
  pipEnabled: true,
  faceIdEnabled: false,
  faceIdLockTimeoutSec: -1,
  wifiOnlyDownload: true,
  subtitleFontSize: 17,
  subtitleBottomOffset: 34,
  subtitleBgOpacity: 0.55,
  highContrastMode: false,
  videoFillMode: 'contain',
  autoDownloadCurrentOnWatch: false,
  autoDownloadDelayMin: 15,
  autoDownloadNextCount: 2,
  autoDownloadNextCustomized: false,
  preferOfflineWhenOnline: true,
  offlineDownloadFormat: 'auto',
  offlineDownloadConcurrency: 6,
  offlineStorageLimitGb: 20,
  offlineAutoDeleteEnabled: false,
  offlineAutoDeleteDays: 7,
  imageCacheAutoDeleteDays: 14,
  offlineAntiStallEnabled: true,
  offlineThrottleWhileWatching: true,
  offlineDownloadNotifyEnabled: true,
  shortsPreloadEnabled: true,
  shortsPreloadCount: 20,
  shortsStorageLimitGb: 10,
  shortsAllowCellular: false,
  shortsV2DefaultsMigrated: true,
  shortsV3DefaultsMigrated: true,
  movieNotificationsEnabled: false,
  smartPushRemindersEnabled: true,
  v1082DefaultsMigrated: true,
  autoOptimalServer: true,
  autoDubNext: false,
  contrastLevel: 'Mặc định',
  videoColorProfiles: cloneDefaultVideoColorProfiles(),
  audioEnhanceEnabled: false,
  audioPreset: 'tiktok',
  audioAiEnabled: true,
  audioAiAuto: true,
  audioAiModes: [...DEFAULT_AUDIO_AI_MODES],
  audioAiStrength: 'medium',
  audioProfiles: cloneDefaultAudioProfiles(),
  resumeOnHome: true,
  seekWarningEnabled: true,
  playerDefaultsV2Migrated: true,
  holdSeekSpeed: 2,
  nextEpisodeDelaySec: 0,
  seamlessPreloadEnabled: true,
  transitionEffectEnabled: true,
  ...DEFAULT_SUBTITLE_SETTINGS,
};

interface SettingsContextValue {
  settings: AppSettings;
  loaded: boolean;
  updateSetting: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => Promise<void>;
  updateSettingsBatch: (patch: Partial<AppSettings>) => Promise<void>;
  resetSubtitleSettings: () => Promise<void>;
  updateVideoColorParam: (
    level: ContrastLevelOption,
    key: keyof VideoColorProfile,
    value: number
  ) => void;
  resetVideoColorPreset: (level: ContrastLevelOption) => Promise<void>;
  updateAudioEffectParam: (
    presetId: AudioPresetId,
    key: Exclude<keyof AudioProfile, 'eq'>,
    value: number
  ) => void;
  updateAudioEqBand: (presetId: AudioPresetId, bandIndex: number, dbValue: number) => void;
  resetAudioPreset: (presetId: AudioPresetId) => Promise<void>;
  resetAllSettings: () => Promise<void>;
}

const SettingsContext = createContext<SettingsContextValue>({
  settings: DEFAULT_SETTINGS,
  loaded: false,
  updateSetting: async () => {},
  updateSettingsBatch: async () => {},
  resetSubtitleSettings: async () => {},
  updateVideoColorParam: () => {},
  resetVideoColorPreset: async () => {},
  updateAudioEffectParam: () => {},
  updateAudioEqBand: () => {},
  resetAudioPreset: async () => {},
  resetAllSettings: async () => {},
});

const FAST_PLAYER_TOGGLE_KEYS = new Set<keyof AppSettings>([
  'contrastLevel',
  'highContrastMode',
  'audioEnhanceEnabled',
  'audioAiEnabled',
  'audioAiAuto',
  'audioAiModes',
  'audioAiStrength',
]);

function syncDerivedContrastFields(
  prev: AppSettings,
  patch: Partial<AppSettings>
): AppSettings {
  const next = { ...prev, ...patch };
  if ('contrastLevel' in patch && !('highContrastMode' in patch)) {
    next.highContrastMode =
      patch.contrastLevel === 'Cao' || patch.contrastLevel === 'Rất cao';
  } else if ('highContrastMode' in patch && !('contrastLevel' in patch)) {
    next.contrastLevel = patch.highContrastMode ? 'Cao' : 'Mặc định';
  }
  if ('audioAiModes' in patch) {
    next.audioAiModes = sanitizeAudioAiModes(patch.audioAiModes);
  }
  if ('subShowVi' in patch || 'subShowEn' in patch) {
    next.subtitleEnabled = Boolean(next.subShowVi || next.subShowEn);
  }
  if ('autoDownloadNextCount' in patch && !('autoDownloadNextCustomized' in patch)) {
    next.autoDownloadNextCustomized = true;
  }
  const rawNextCount = Number(next.autoDownloadNextCount);
  next.autoDownloadNextCount = Math.max(
    0,
    Math.min(
      MAX_AUTO_DOWNLOAD_NEXT_COUNT,
      Number.isFinite(rawNextCount) ? Math.round(rawNextCount) : 2
    )
  );
  return next;
}

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const settingsRef = useRef<AppSettings>(DEFAULT_SETTINGS);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        if (FileSystem.documentDirectory) {
          const info = await FileSystem.getInfoAsync(SETTINGS_FILE);
          if (info.exists) {
            const raw = await FileSystem.readAsStringAsync(SETTINGS_FILE);
            const parsed = JSON.parse(raw);
            if (active && parsed && typeof parsed === 'object') {
              const parsedCustomized = parsed.autoDownloadNextCustomized === true;
              const rawSavedNext = Number(parsed.autoDownloadNextCount);
              const hasExplicitPositive = Number.isFinite(rawSavedNext) && rawSavedNext > 0;
              const normalizedParsed = { ...parsed };
              if (!parsedCustomized && !hasExplicitPositive) {
                normalizedParsed.autoDownloadNextCount = 2;
                normalizedParsed.autoDownloadNextCustomized = false;
              } else {
                normalizedParsed.autoDownloadNextCustomized = true;
              }
              const needsPlayerDefaultsV2 = parsed.playerDefaultsV2Migrated !== true;
              if (needsPlayerDefaultsV2) {
                normalizedParsed.seekWarningEnabled = true;
                normalizedParsed.resumeOnHome = true;
                normalizedParsed.autoOptimalServer = true;
                normalizedParsed.playerDefaultsV2Migrated = true;
              }
              const needsV1082Defaults = parsed.v1082DefaultsMigrated !== true;
              if (needsV1082Defaults) {
                if (
                  parsed.offlineDownloadConcurrency === undefined ||
                  Number(parsed.offlineDownloadConcurrency) === 3
                ) {
                  normalizedParsed.offlineDownloadConcurrency = 6;
                }
                if (
                  parsed.imageCacheAutoDeleteDays === undefined ||
                  Number(parsed.imageCacheAutoDeleteDays) === 3
                ) {
                  normalizedParsed.imageCacheAutoDeleteDays = 14;
                }
                if (
                  parsed.faceIdLockTimeoutSec === undefined ||
                  Number(parsed.faceIdLockTimeoutSec) === 600
                ) {
                  normalizedParsed.faceIdLockTimeoutSec = -1;
                }
                normalizedParsed.v1082DefaultsMigrated = true;
              }
              const needsShortsV2Defaults = parsed.shortsV2DefaultsMigrated !== true;
              if (needsShortsV2Defaults) {
                normalizedParsed.shortsPreloadCount = 20;
                normalizedParsed.shortsStorageLimitGb = 10;
                normalizedParsed.shortsV2DefaultsMigrated = true;
              }
              const needsShortsV3Defaults = parsed.shortsV3DefaultsMigrated !== true;
              if (needsShortsV3Defaults) {
                if (
                  parsed.shortsPreloadCount === undefined ||
                  Number(parsed.shortsPreloadCount) === 10
                ) {
                  normalizedParsed.shortsPreloadCount = 20;
                }
                if (parsed.shortsStorageLimitGb === undefined) {
                  normalizedParsed.shortsStorageLimitGb = 10;
                }
                normalizedParsed.shortsV3DefaultsMigrated = true;
              }
              const merged = syncDerivedContrastFields(DEFAULT_SETTINGS, normalizedParsed);
              const rawColorMap =
                parsed.videoColorProfiles && typeof parsed.videoColorProfiles === 'object'
                  ? (parsed.videoColorProfiles as Record<string, unknown>)
                  : {};
              merged.videoColorProfiles = {
                'Thấp': sanitizeVideoColorProfile(rawColorMap['Thấp'], DEFAULT_VIDEO_COLOR_PROFILES['Thấp']),
                'Mặc định': sanitizeVideoColorProfile(rawColorMap['Mặc định'], DEFAULT_VIDEO_COLOR_PROFILES['Mặc định']),
                'Cao': sanitizeVideoColorProfile(rawColorMap['Cao'], DEFAULT_VIDEO_COLOR_PROFILES['Cao']),
                'Rất cao': sanitizeVideoColorProfile(rawColorMap['Rất cao'], DEFAULT_VIDEO_COLOR_PROFILES['Rất cao']),
              };
              const validAudioPresets: AudioPresetId[] = ['default', 'tiktok', 'cinema', 'vocal', 'bass', 'night'];
              if (!validAudioPresets.includes(merged.audioPreset)) {
                merged.audioPreset = 'tiktok';
              }
              merged.audioAiAuto = parsed.audioAiAuto !== false;
              merged.audioAiModes = sanitizeAudioAiModes(parsed.audioAiModes);
              if (merged.audioAiStrength !== 'light' && merged.audioAiStrength !== 'medium' && merged.audioAiStrength !== 'strong') {
                merged.audioAiStrength = 'medium';
              }
              const rawAudioMap =
                parsed.audioProfiles && typeof parsed.audioProfiles === 'object'
                  ? (parsed.audioProfiles as Record<string, unknown>)
                  : {};
              merged.audioProfiles = {
                default: sanitizeAudioProfile(rawAudioMap.default, DEFAULT_AUDIO_PROFILES.default),
                tiktok: sanitizeAudioProfile(rawAudioMap.tiktok, DEFAULT_AUDIO_PROFILES.tiktok),
                cinema: sanitizeAudioProfile(rawAudioMap.cinema, DEFAULT_AUDIO_PROFILES.cinema),
                vocal: sanitizeAudioProfile(rawAudioMap.vocal, DEFAULT_AUDIO_PROFILES.vocal),
                bass: sanitizeAudioProfile(rawAudioMap.bass, DEFAULT_AUDIO_PROFILES.bass),
                night: sanitizeAudioProfile(rawAudioMap.night, DEFAULT_AUDIO_PROFILES.night),
              };
              merged.subFontSizeStep = Math.max(
                1,
                Math.min(20, Math.round(Number(merged.subFontSizeStep) || 18))
              );
              merged.subPositionPct = Math.max(
                -10,
                Math.min(
                  40,
                  Number.isFinite(Number(merged.subPositionPct))
                    ? Math.round(Number(merged.subPositionPct))
                    : 12
                )
              );
              merged.offlineStorageLimitGb = Math.max(
                10,
                Math.min(100, Math.round((Number(merged.offlineStorageLimitGb) || 20) / 10) * 10)
              );
              merged.offlineAutoDeleteDays = Math.max(
                3,
                Math.min(90, Math.round(Number(merged.offlineAutoDeleteDays) || 7))
              );
              merged.offlineDownloadConcurrency = Math.max(
                1,
                Math.min(6, Math.round(Number(merged.offlineDownloadConcurrency) || 6))
              );
              merged.imageCacheAutoDeleteDays = Math.max(
                1,
                Math.min(90, Math.round(Number(merged.imageCacheAutoDeleteDays) || 14))
              );
              merged.shortsPreloadEnabled = parsed.shortsPreloadEnabled !== false;
              const validPreloadCounts: ShortsPreloadCountOption[] = [5, 10, 15, 20];
              const rawPreloadCount = Number(
                (needsShortsV2Defaults || needsShortsV3Defaults) &&
                  normalizedParsed.shortsPreloadCount !== undefined
                  ? normalizedParsed.shortsPreloadCount
                  : parsed.shortsPreloadCount
              );
              merged.shortsPreloadCount = validPreloadCounts.includes(
                rawPreloadCount as ShortsPreloadCountOption
              )
                ? (rawPreloadCount as ShortsPreloadCountOption)
                : 20;
              const validShortStorageGb: ShortsStorageLimitGbOption[] = [5, 10, 15, 20];
              const rawShortStorage = Number(
                needsShortsV2Defaults && normalizedParsed.shortsStorageLimitGb !== undefined
                  ? normalizedParsed.shortsStorageLimitGb
                  : parsed.shortsStorageLimitGb
              );
              merged.shortsStorageLimitGb = validShortStorageGb.includes(
                rawShortStorage as ShortsStorageLimitGbOption
              )
                ? (rawShortStorage as ShortsStorageLimitGbOption)
                : 10;
              merged.shortsAllowCellular = Boolean(parsed.shortsAllowCellular);
              const validFaceIdTimeouts: FaceIdLockTimeoutSec[] = [-1, 0, 300, 600, 1800, 3600];
              const rawTimeout =
                needsV1082Defaults && normalizedParsed.faceIdLockTimeoutSec !== undefined
                  ? normalizedParsed.faceIdLockTimeoutSec
                  : parsed.faceIdLockTimeoutSec;
              const parsedTimeout = Number(rawTimeout) as FaceIdLockTimeoutSec;
              merged.faceIdLockTimeoutSec =
                rawTimeout !== undefined && validFaceIdTimeouts.includes(parsedTimeout)
                  ? parsedTimeout
                  : -1;
              const validAutoDlDelays: AutoDownloadDelayMinOption[] = [0, 5, 10, 15];
              const parsedAutoDlDelay = Number(parsed.autoDownloadDelayMin) as AutoDownloadDelayMinOption;
              merged.autoDownloadDelayMin =
                parsed.autoDownloadDelayMin !== undefined && validAutoDlDelays.includes(parsedAutoDlDelay)
                  ? parsedAutoDlDelay
                  : 15;
              merged.smartPushRemindersEnabled = parsed.smartPushRemindersEnabled !== false;
              settingsRef.current = merged;
              setSettings(merged);
              if (
                (needsPlayerDefaultsV2 ||
                  needsV1082Defaults ||
                  needsShortsV2Defaults ||
                  needsShortsV3Defaults) &&
                FileSystem.documentDirectory
              ) {
                FileSystem.writeAsStringAsync(SETTINGS_FILE, JSON.stringify(merged)).catch(() => {});
              }
            }
          }
        }
      } catch {
        // Fallback to defaults
      } finally {
        if (active) setLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (persistTimerRef.current) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
    };
  }, []);

  const persistNext = useCallback(async (next: AppSettings) => {
    if (persistTimerRef.current) {
      clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    settingsRef.current = next;
    setSettings(next);
    if (FileSystem.documentDirectory) {
      try {
        await FileSystem.writeAsStringAsync(SETTINGS_FILE, JSON.stringify(next));
      } catch {}
    }
  }, []);

  const persistDebounced = useCallback((next: AppSettings) => {
    settingsRef.current = next;
    setSettings(next);
    if (persistTimerRef.current) {
      clearTimeout(persistTimerRef.current);
    }
    persistTimerRef.current = setTimeout(() => {
      persistTimerRef.current = null;
      if (FileSystem.documentDirectory) {
        FileSystem.writeAsStringAsync(SETTINGS_FILE, JSON.stringify(settingsRef.current)).catch(() => {});
      }
    }, 160);
  }, []);

  const updateSetting = useCallback(
    async <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
      const next = syncDerivedContrastFields(settingsRef.current, { [key]: value });
      if (FAST_PLAYER_TOGGLE_KEYS.has(key)) {
        persistDebounced(next);
        return;
      }
      await persistNext(next);
    },
    [persistDebounced, persistNext]
  );

  const updateSettingsBatch = useCallback(
    async (patch: Partial<AppSettings>) => {
      const next = syncDerivedContrastFields(settingsRef.current, patch);
      const patchKeys = Object.keys(patch) as (keyof AppSettings)[];
      if (patchKeys.length > 0 && patchKeys.every((k) => FAST_PLAYER_TOGGLE_KEYS.has(k))) {
        persistDebounced(next);
        return;
      }
      await persistNext(next);
    },
    [persistDebounced, persistNext]
  );

  const resetSubtitleSettings = useCallback(async () => {
    const next = syncDerivedContrastFields(settingsRef.current, DEFAULT_SUBTITLE_SETTINGS);
    await persistNext(next);
  }, [persistNext]);

  const updateVideoColorParam = useCallback(
    (level: ContrastLevelOption, key: keyof VideoColorProfile, value: number) => {
      const prev = settingsRef.current;
      const curProfile = prev.videoColorProfiles?.[level] ?? DEFAULT_VIDEO_COLOR_PROFILES[level];
      const clamped =
        key === 'sharpness'
          ? Math.max(0, Math.min(100, Math.round(value)))
          : Math.max(-50, Math.min(50, Math.round(value)));
      if (curProfile[key] === clamped) return;
      const nextProfiles: Record<ContrastLevelOption, VideoColorProfile> = {
        ...prev.videoColorProfiles,
        [level]: { ...curProfile, [key]: clamped },
      };
      const next = syncDerivedContrastFields(prev, { videoColorProfiles: nextProfiles });
      persistDebounced(next);
    },
    [persistDebounced]
  );

  const resetVideoColorPreset = useCallback(
    async (level: ContrastLevelOption) => {
      const prev = settingsRef.current;
      const nextProfiles: Record<ContrastLevelOption, VideoColorProfile> = {
        ...prev.videoColorProfiles,
        [level]: { ...DEFAULT_VIDEO_COLOR_PROFILES[level] },
      };
      const next = syncDerivedContrastFields(prev, { videoColorProfiles: nextProfiles });
      await persistNext(next);
    },
    [persistNext]
  );

  const updateAudioEffectParam = useCallback(
    (presetId: AudioPresetId, key: Exclude<keyof AudioProfile, 'eq'>, value: number) => {
      const prev = settingsRef.current;
      const curProfile = prev.audioProfiles?.[presetId] ?? DEFAULT_AUDIO_PROFILES[presetId];
      const clamped = Math.max(0, Math.min(100, Math.round(value)));
      if (curProfile[key] === clamped) return;
      const nextProfiles: Record<AudioPresetId, AudioProfile> = {
        ...prev.audioProfiles,
        [presetId]: { ...curProfile, [key]: clamped, eq: [...curProfile.eq] },
      };
      const next = syncDerivedContrastFields(prev, { audioProfiles: nextProfiles });
      persistDebounced(next);
    },
    [persistDebounced]
  );

  const updateAudioEqBand = useCallback(
    (presetId: AudioPresetId, bandIndex: number, dbValue: number) => {
      if (bandIndex < 0 || bandIndex >= 9) return;
      const prev = settingsRef.current;
      const curProfile = prev.audioProfiles?.[presetId] ?? DEFAULT_AUDIO_PROFILES[presetId];
      const clamped = Math.max(-12, Math.min(12, Math.round(dbValue * 2) / 2));
      if (Math.abs(curProfile.eq[bandIndex] - clamped) < 0.01) return;
      const nextEq = [...curProfile.eq] as AudioProfile['eq'];
      nextEq[bandIndex] = clamped;
      const nextProfiles: Record<AudioPresetId, AudioProfile> = {
        ...prev.audioProfiles,
        [presetId]: { ...curProfile, eq: nextEq },
      };
      const next = syncDerivedContrastFields(prev, { audioProfiles: nextProfiles });
      persistDebounced(next);
    },
    [persistDebounced]
  );

  const resetAudioPreset = useCallback(
    async (presetId: AudioPresetId) => {
      const prev = settingsRef.current;
      const nextProfiles: Record<AudioPresetId, AudioProfile> = {
        ...prev.audioProfiles,
        [presetId]: cloneAudioProfile(DEFAULT_AUDIO_PROFILES[presetId]),
      };
      const next = syncDerivedContrastFields(prev, { audioProfiles: nextProfiles });
      await persistNext(next);
    },
    [persistNext]
  );

  const resetAllSettings = useCallback(async () => {
    const freshDefaults: AppSettings = {
      ...DEFAULT_SETTINGS,
      videoColorProfiles: cloneDefaultVideoColorProfiles(),
      audioProfiles: cloneDefaultAudioProfiles(),
      audioAiModes: [...DEFAULT_AUDIO_AI_MODES],
    };
    await persistNext(freshDefaults);
  }, [persistNext]);

  return (
    <SettingsContext.Provider
      value={{
        settings,
        loaded,
        updateSetting,
        updateSettingsBatch,
        resetSubtitleSettings,
        updateVideoColorParam,
        resetVideoColorPreset,
        updateAudioEffectParam,
        updateAudioEqBand,
        resetAudioPreset,
        resetAllSettings,
      }}
    >
      {children}
    </SettingsContext.Provider>
  );
}

export function useSettings(): SettingsContextValue {
  return useContext(SettingsContext);
}
