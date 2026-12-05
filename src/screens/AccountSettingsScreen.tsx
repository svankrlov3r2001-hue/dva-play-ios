import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  LayoutChangeEvent,
  Linking,
  ScrollView,
  StyleProp,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  ViewStyle,
} from 'react-native';
import { Feather, Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AmbientAppBackground } from '../components/AmbientAppBackground';
import { showAppAlert } from '../components/AppAlertModal';
import { AppResetModal } from '../components/AppResetModal';
import { AppUpdateModal } from '../components/AppUpdateModal';
import { BouncyButton } from '../components/BouncyButton';
import { GlassSurface } from '../components/GlassSurface';
import {
  APP_RELEASE_DATE,
  APP_VERSION,
  APP_VERSION_CODE,
  COLORS,
  GLASS_SHADOW,
  MAX_AUTO_DOWNLOAD_NEXT_COUNT,
  PORTAL_URL,
  RADII,
} from '../constants/config';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import {
  fetchChangelogHistoryApi,
  fetchPasskeyStatusApi,
  fetchProxyPresetsApi,
  requestPasskeyLinkTicketApi,
  resolveProxyPresetApi,
  unlinkPasskeyApi,
} from '../services/api';
import {
  isNativeAuthSessionSupported,
  openNativeAuthSession,
} from '../services/localMediaServer';
import {
  disableProxyAsync,
  enableProxyAsync,
  getProxyConfig,
  isNativeProxySupported,
  normalizeCustomProxyInput,
  PROXY_PROBE_TIMEOUT_MS,
  ProxyPreset,
  ProxyRuntimeConfig,
  ProxyTestResult,
  setProxyConfig,
  subscribeProxyConfig,
  syncProxyPresetsFromDbAsync,
  testProxyDirectAsync,
} from '../services/proxyService';
import {
  clearAllOfflineDownloads,
  enforceOfflineRetentionPolicy,
  formatBytes,
  loadOfflineDownloads,
  resumeBackgroundQueueIfNeeded,
  setOfflineRuntimePolicy,
  subscribeOfflineDownloads,
} from '../services/downloadService';
import {
  clearImageCacheWithStats,
  getImageCacheStats,
  ImageCacheStats,
  setImageCacheAutoDeleteDays,
  subscribeImageCacheStats,
} from '../services/imageCacheService';
import {
  clearPageCacheWithStats,
  getPageCacheStats,
  PageCacheStats,
  setPageCacheAutoDeleteDays,
  subscribePageCacheStats,
} from '../services/pageCacheService';
import {
  clearAllShortsPreloadWithStats,
  getShortsPreloadStats,
  ShortsPreloadStats,
  subscribeShortsPreload,
  updateShortsPreloadPolicy,
} from '../services/shortsPreloadService';
import {
  applyOtaReloadNow,
  checkAndFetchOtaCombinedAsync,
  getDirectInstallFallbackUrl,
} from '../services/otaService';
import {
  isNativeNotificationsSupported,
  openNativeAppNotificationSettings,
  requestNativeNotificationPermission,
  sendTestMovieNotification,
  stopSmartPushReminders,
  syncDeferredUpdateNotificationReminder,
  syncMovieNotificationsConfig,
  syncSmartPushReminders,
} from '../services/notificationService';
import {
  OfflineDownloadItem,
  FaceIdLockTimeoutSec,
  ShortsPreloadCountOption,
  ShortsStorageLimitGbOption,
  VersionHistoryEntry,
  VersionManifest,
} from '../types/models';

const SETTINGS_SECTION_TITLES = [
  { key: 'experience', label: 'Trải nghiệm xem phim' },
  { key: 'storage', label: 'Lưu trữ & Ngoại tuyến' },
  { key: 'shorts', label: 'Video ngắn (Shorts)' },
  { key: 'notifications', label: 'Thông báo' },
  { key: 'security', label: 'Bảo mật & Kết nối' },
  { key: 'app', label: 'Ứng dụng & Cập nhật' },
] as const;

type SettingsSectionKey = (typeof SETTINGS_SECTION_TITLES)[number]['key'];

const FACE_ID_TIMEOUT_OPTIONS: {
  sec: FaceIdLockTimeoutSec;
  label: string;
  shortDesc: string;
}[] = [
  {
    sec: -1,
    label: 'Chỉ khi mở lại app',
    shortDesc: 'Chỉ hỏi khi mở lại ứng dụng sau khi đóng hoàn toàn',
  },
  { sec: 0, label: 'Tức thì', shortDesc: 'Hỏi lại ngay mỗi khi rời ứng dụng' },
  { sec: 300, label: '5 phút', shortDesc: 'Hỏi lại sau 5 phút rời ứng dụng' },
  { sec: 600, label: '10 phút', shortDesc: 'Hỏi lại sau 10 phút rời ứng dụng' },
  { sec: 1800, label: '30 phút', shortDesc: 'Hỏi lại sau 30 phút rời ứng dụng' },
  { sec: 3600, label: '1 giờ', shortDesc: 'Hỏi lại sau 1 giờ rời ứng dụng' },
];

const QUALITY_OPTIONS: ('auto' | '1080p' | '720p' | '360p')[] = [
  'auto',
  '1080p',
  '720p',
  '360p',
];

const STORAGE_LIMIT_GB_OPTIONS = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];

function formatGbCompact(gb: number): string {
  return gb >= 10 ? String(Math.round(gb * 10) / 10).replace(/\.0$/, '') : gb.toFixed(1);
}

const AUTO_DELETE_DAY_OPTIONS: { days: number; label: string }[] = [
  { days: 3, label: '3 ngày' },
  { days: 7, label: '7 ngày' },
  { days: 14, label: '14 ngày' },
  { days: 30, label: '1 tháng' },
  { days: 60, label: '2 tháng' },
  { days: 90, label: '3 tháng' },
];

const IMAGE_CACHE_DAY_OPTIONS: { days: number; label: string }[] = [
  { days: 1, label: '1 ngày' },
  { days: 3, label: '3 ngày' },
  { days: 7, label: '7 ngày' },
  { days: 14, label: '14 ngày' },
  { days: 30, label: '1 tháng' },
];

const AUTO_DOWNLOAD_DELAY_OPTIONS: { min: 0 | 5 | 10 | 15; label: string }[] = [
  { min: 0, label: 'Tức thì' },
  { min: 5, label: 'Sau 5 phút' },
  { min: 10, label: 'Sau 10 phút' },
  { min: 15, label: 'Sau 15 phút' },
];

const THREAD_COUNT_OPTIONS = [1, 2, 3, 4, 5, 6];
const SHORTS_PRELOAD_COUNT_OPTIONS: ShortsPreloadCountOption[] = [5, 10, 15, 20];
const SHORTS_STORAGE_LIMIT_GB_OPTIONS: ShortsStorageLimitGbOption[] = [5, 10, 15, 20];

type PresetProbeStatus = 'testing' | 'ok' | 'timeout' | 'error';

interface PresetProbeState {
  status: PresetProbeStatus;
  latencyMs?: number;
  error?: string;
}

interface AccountSettingsScreenProps {
  visible: boolean;
  onClose: () => void;
  onOpenCast: () => void;
}

export function AccountSettingsScreen({
  visible,
  onClose,
  onOpenCast,
}: AccountSettingsScreenProps) {
  const insets = useSafeAreaInsets();
  const { user, logout, verifyBiometricsForEnable } = useAuth();
  const { settings, updateSetting } = useSettings();
  const [offlineItems, setOfflineItems] = useState<OfflineDownloadItem[]>([]);
  const [freeDiskBytes, setFreeDiskBytes] = useState<number | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [manifest, setManifest] = useState<VersionManifest | null>(null);
  const [changelogHistory, setChangelogHistory] = useState<VersionHistoryEntry[] | null>(null);
  const [loadingChangelog, setLoadingChangelog] = useState(false);
  const loadingChangelogRef = useRef(false);
  const [directUpdateOpen, setDirectUpdateOpen] = useState(false);
  const [directPageUrl, setDirectPageUrl] = useState<string | null>(null);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [proxyCfg, setProxyCfg] = useState<ProxyRuntimeConfig>(() => getProxyConfig());
  const [proxyPresets, setProxyPresets] = useState<ProxyPreset[]>([
    { id: 'hanoi', name: 'Server Hà Nội', region: 'Hà Nội, Việt Nam', managed: true },
  ]);
  const [showProxyPass, setShowProxyPass] = useState(false);
  const [applyingProxy, setApplyingProxy] = useState(false);
  const [reloadingPresets, setReloadingPresets] = useState(false);
  const [testingProxy, setTestingProxy] = useState(false);
  const [presetProbeMap, setPresetProbeMap] = useState<Record<string, PresetProbeState>>({});
  const [proxyStatusMsg, setProxyStatusMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const probeRunIdRef = useRef(0);
  const nativeProxyReady = isNativeProxySupported();
  const [passkeyLinked, setPasskeyLinked] = useState(false);
  const [passkeyCount, setPasskeyCount] = useState(0);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [testingMovieNotif, setTestingMovieNotif] = useState(false);
  const [imageCacheStats, setImageCacheStats] = useState<ImageCacheStats>({ count: 0, totalBytes: 0 });
  const [pageCacheStats, setPageCacheStats] = useState<PageCacheStats>({ count: 0, totalBytes: 0 });
  const [shortsPreloadStats, setShortsPreloadStats] = useState<ShortsPreloadStats>(() =>
    getShortsPreloadStats()
  );
  const [expAdvancedOpen, setExpAdvancedOpen] = useState(false);
  const [storageRetentionOpen, setStorageRetentionOpen] = useState(false);
  const [shortsPreloadOpen, setShortsPreloadOpen] = useState(false);
  const [storageAdvancedOpen, setStorageAdvancedOpen] = useState(false);
  const [proxyConfigOpen, setProxyConfigOpen] = useState(false);
  const [displayedHeaderLabel, setDisplayedHeaderLabel] = useState<string | null>(null);
  const enterAnim = useRef(new Animated.Value(0)).current;
  const headerTitleOpacity = useRef(new Animated.Value(1)).current;
  const headerTitleTranslateY = useRef(new Animated.Value(0)).current;
  const headerAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const targetHeaderLabelRef = useRef<string | null>(null);
  const sectionYsRef = useRef<Partial<Record<SettingsSectionKey, number>>>({});
  const lastScrollYRef = useRef(0);

  const animateHeaderLabel = useCallback(
    (nextLabel: string | null) => {
      if (targetHeaderLabelRef.current === nextLabel) return;
      targetHeaderLabelRef.current = nextLabel;
      if (headerAnimRef.current) {
        headerAnimRef.current.stop();
        headerAnimRef.current = null;
      }
      const fadeOut = Animated.parallel([
        Animated.timing(headerTitleOpacity, {
          toValue: 0,
          duration: 85,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(headerTitleTranslateY, {
          toValue: nextLabel ? -5 : 5,
          duration: 85,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
      ]);
      headerAnimRef.current = fadeOut;
      fadeOut.start(({ finished }) => {
        if (!finished || targetHeaderLabelRef.current !== nextLabel) return;
        setDisplayedHeaderLabel(nextLabel);
        headerTitleTranslateY.setValue(nextLabel ? 5 : -5);
        const fadeIn = Animated.parallel([
          Animated.timing(headerTitleOpacity, {
            toValue: 1,
            duration: 135,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(headerTitleTranslateY, {
            toValue: 0,
            duration: 135,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
        ]);
        headerAnimRef.current = fadeIn;
        fadeIn.start();
      });
    },
    [headerTitleOpacity, headerTitleTranslateY]
  );

  const evaluateActiveSectionHeader = useCallback(
    (scrollY: number) => {
      const firstY = sectionYsRef.current.experience;
      if (typeof firstY !== 'number' || scrollY < firstY - 14) {
        animateHeaderLabel(null);
        return;
      }
      let matchedLabel: string | null = SETTINGS_SECTION_TITLES[0].label;
      for (const sec of SETTINGS_SECTION_TITLES) {
        const y = sectionYsRef.current[sec.key];
        if (typeof y === 'number' && scrollY >= y - 22) {
          matchedLabel = sec.label;
        }
      }
      animateHeaderLabel(matchedLabel);
    },
    [animateHeaderLabel]
  );

  const handleSectionHeaderLayout = useCallback(
    (key: SettingsSectionKey, y: number) => {
      sectionYsRef.current[key] = y;
      evaluateActiveSectionHeader(lastScrollYRef.current);
    },
    [evaluateActiveSectionHeader]
  );

  const ensureNotificationPermission = useCallback(async (): Promise<boolean> => {
    if (!isNativeNotificationsSupported()) {
      showAppAlert(
        'Cần cập nhật ứng dụng',
        'Tính năng thông báo trên iPhone yêu cầu cài đặt bản ứng dụng iOS mới nhất.'
      );
      return false;
    }
    const status = await requestNativeNotificationPermission();
    if (status === 'granted') {
      return true;
    }
    showAppAlert(
      'Chưa cấp quyền Thông báo',
      'Bạn đã tắt quyền Thông báo cho ứng dụng Đặng Việt Anh. Vui lòng bật lại trong Cài đặt iPhone để nhận thông báo ngoài màn hình khóa.',
      [
        { text: 'Để sau', style: 'cancel' },
        {
          text: 'Mở Cài đặt',
          onPress: () => {
            openNativeAppNotificationSettings();
          },
        },
      ]
    );
    return false;
  }, []);

  const handleToggleDownloadNotify = async (nextVal: boolean) => {
    if (nextVal) {
      const ok = await ensureNotificationPermission();
      if (!ok) return;
    }
    setOfflineRuntimePolicy({ downloadNotifyEnabled: nextVal });
    await updateSetting('offlineDownloadNotifyEnabled', nextVal);
  };

  const handleToggleMovieNotif = async (nextVal: boolean) => {
    if (nextVal) {
      const ok = await ensureNotificationPermission();
      if (!ok) return;
    }
    await updateSetting('movieNotificationsEnabled', nextVal);
    await syncMovieNotificationsConfig(nextVal);
    if (nextVal) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
  };

  const handleToggleSmartPushReminders = async (nextVal: boolean) => {
    if (nextVal) {
      const ok = await ensureNotificationPermission();
      if (!ok) return;
    }
    await updateSetting('smartPushRemindersEnabled', nextVal);
    if (!nextVal) {
      stopSmartPushReminders();
    } else {
      syncSmartPushReminders({
        enabled: true,
        reason: 'data',
        offlineItems,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
  };

  const handleSendTestMovieNotif = async () => {
    if (testingMovieNotif) return;
    Haptics.selectionAsync();
    setTestingMovieNotif(true);
    try {
      const res = await sendTestMovieNotification();
      if (res.ok) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } else {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        showAppAlert('Không thể gửi thông báo', res.error || 'Vui lòng kiểm tra quyền Thông báo.');
      }
    } finally {
      setTestingMovieNotif(false);
    }
  };

  const refreshPasskeyStatus = useCallback(async () => {
    try {
      const res = await fetchPasskeyStatusApi();
      if (res?.success) {
        setPasskeyLinked(Boolean(res.linked));
        setPasskeyCount(Number(res.count || 0));
      }
    } catch {}
  }, []);

  const preloadChangelogHistory = useCallback(async () => {
    if (loadingChangelogRef.current) return;
    loadingChangelogRef.current = true;
    setLoadingChangelog(true);
    try {
      const res = await fetchChangelogHistoryApi();
      if (Array.isArray(res?.history) && res.history.length > 0) {
        setChangelogHistory(res.history);
      }
    } catch {} finally {
      loadingChangelogRef.current = false;
      setLoadingChangelog(false);
    }
  }, []);

  useEffect(() => {
    if (visible) {
      void refreshPasskeyStatus();
      void preloadChangelogHistory();
    }
  }, [visible, refreshPasskeyStatus, preloadChangelogHistory]);

  const handleLinkPasskey = async () => {
    if (passkeyBusy) return;
    if (!isNativeAuthSessionSupported()) {
      showAppAlert(
        'Cần cập nhật ứng dụng',
        'Liên kết Passkey / Face ID yêu cầu cài đặt bản ứng dụng iOS mới nhất.'
      );
      return;
    }
    setPasskeyBusy(true);
    try {
      const ticketRes = await requestPasskeyLinkTicketApi();
      if (!ticketRes?.success || !ticketRes?.url) {
        throw new Error('Không tạo được phiên liên kết Passkey.');
      }
      const cbUrl = await openNativeAuthSession(ticketRes.url, 'dvaplay');
      await refreshPasskeyStatus();
      if (cbUrl && cbUrl.includes('status=linked')) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showAppAlert(
          'Liên kết thành công',
          'Tài khoản của bạn đã liên kết Passkey / Face ID với iCloud Keychain (Apple ID). Bạn có thể dùng để đăng nhập nhanh một chạm.'
        );
      }
    } catch (err: any) {
      showAppAlert('Lỗi liên kết Passkey', err?.message || 'Không thể liên kết Passkey lúc này.');
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handlePasskeyPress = () => {
    Haptics.selectionAsync();
    if (!passkeyLinked) {
      void handleLinkPasskey();
      return;
    }
    showAppAlert(
      'Passkey / Face ID (Apple ID)',
      `Tài khoản đang liên kết ${passkeyCount} khóa truy cập Passkey trên Apple ID.`,
      [
        { text: 'Đóng', style: 'cancel' },
        { text: 'Thêm thiết bị mới', onPress: () => void handleLinkPasskey() },
        {
          text: 'Hủy liên kết',
          style: 'destructive',
          onPress: async () => {
            try {
              setPasskeyBusy(true);
              const res = await unlinkPasskeyApi();
              setPasskeyLinked(Boolean(res?.linked));
              setPasskeyCount(Number(res?.count || 0));
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            } catch (e: any) {
              showAppAlert('Lỗi', e?.message || 'Không thể hủy liên kết Passkey.');
            } finally {
              setPasskeyBusy(false);
            }
          },
        },
      ]
    );
  };

  useEffect(() => {
    const unsubImg = subscribeImageCacheStats(setImageCacheStats);
    const unsubPage = subscribePageCacheStats(setPageCacheStats);
    const unsubShorts = subscribeShortsPreload(setShortsPreloadStats);
    if (visible) {
      lastScrollYRef.current = 0;
      targetHeaderLabelRef.current = null;
      setDisplayedHeaderLabel(null);
      headerTitleOpacity.setValue(1);
      headerTitleTranslateY.setValue(0);
      getImageCacheStats().then(setImageCacheStats).catch(() => {});
      getPageCacheStats().then(setPageCacheStats).catch(() => {});
      setShortsPreloadStats(getShortsPreloadStats());
      enterAnim.setValue(0);
      Animated.timing(enterAnim, {
        toValue: 1,
        duration: 220,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    } else {
      if (headerAnimRef.current) {
        headerAnimRef.current.stop();
        headerAnimRef.current = null;
      }
      setDirectUpdateOpen(false);
      setResetModalOpen(false);
      enterAnim.stopAnimation();
      enterAnim.setValue(0);
    }
    return () => {
      unsubImg();
      unsubPage();
      unsubShorts();
    };
  }, [visible, enterAnim, headerTitleOpacity, headerTitleTranslateY]);

  useEffect(() => {
    loadOfflineDownloads()
      .then(setOfflineItems)
      .catch(() => setOfflineItems([]));
    return subscribeOfflineDownloads(setOfflineItems);
  }, []);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    (async () => {
      try {
        const freeBytes = await FileSystem.getFreeDiskStorageAsync();
        if (active && typeof freeBytes === 'number' && Number.isFinite(freeBytes) && freeBytes >= 0) {
          setFreeDiskBytes(freeBytes);
        }
      } catch {
        // ignore free disk lookup failure
      }
    })();
    return () => {
      active = false;
    };
  }, [visible, offlineItems]);

  useEffect(() => {
    return subscribeProxyConfig(setProxyCfg);
  }, []);

  const handleReloadPresets = useCallback(async (isManual: boolean = false) => {
    probeRunIdRef.current++;
    setTestingProxy(false);
    setPresetProbeMap({});
    setReloadingPresets(true);
    if (isManual) {
      Haptics.selectionAsync();
      setProxyStatusMsg(null);
    }
    try {
      const latest = await syncProxyPresetsFromDbAsync(fetchProxyPresetsApi);
      setProxyPresets(latest);
      if (isManual) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setProxyStatusMsg({
          ok: true,
          text:
            latest.length > 0
              ? `Đã cập nhật ${latest.length} máy chủ sẵn có mới nhất từ hệ thống.`
              : 'Hiện chưa có máy chủ sẵn có nào đang bật trên hệ thống.',
        });
      }
    } catch (err: any) {
      if (isManual) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        setProxyStatusMsg({
          ok: false,
          text: err?.message || 'Không thể tải danh sách máy chủ từ hệ thống.',
        });
      }
    } finally {
      setReloadingPresets(false);
    }
  }, []);

  useEffect(() => {
    if (!visible) {
      probeRunIdRef.current++;
      setTestingProxy(false);
      return;
    }
    handleReloadPresets(false);
  }, [visible, handleReloadPresets]);

  const applyProxyOverride = async (override: Partial<ProxyRuntimeConfig>) => {
    if (applyingProxy) return;
    if (proxyCfg.enabled && nativeProxyReady) {
      setApplyingProxy(true);
      try {
        await enableProxyAsync(resolveProxyPresetApi, override);
      } catch (err: any) {
        await disableProxyAsync().catch(() => {});
        setProxyStatusMsg({
          ok: false,
          text: err?.message || 'Không thể áp dụng kết nối Proxy.',
        });
      } finally {
        setApplyingProxy(false);
      }
    } else {
      setProxyConfig(override);
    }
  };

  const handleToggleProxy = async (nextVal: boolean) => {
    if (applyingProxy) return;
    setProxyStatusMsg(null);
    if (!nextVal) {
      Haptics.selectionAsync();
      setApplyingProxy(true);
      try {
        await disableProxyAsync();
      } finally {
        setApplyingProxy(false);
      }
      return;
    }

    if (!nativeProxyReady) {
      showAppAlert(
        'Cần cập nhật ứng dụng',
        'Tính năng kết nối Proxy trực tiếp trên iPhone yêu cầu cài đặt bản ứng dụng iOS mới nhất.'
      );
      return;
    }

    if (
      proxyCfg.mode === 'custom' &&
      !normalizeCustomProxyInput(proxyCfg.customHost, proxyCfg.customPort)
    ) {
      showAppAlert(
        'Thiếu thông tin Proxy',
        'Vui lòng nhập đầy đủ Địa chỉ IP/Host và Cổng (1 - 65535) trước khi bật Proxy tự cấu hình.'
      );
      return;
    }

    setApplyingProxy(true);
    setProxyConfigOpen(true);
    try {
      await enableProxyAsync(resolveProxyPresetApi);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err: any) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setProxyStatusMsg({
        ok: false,
        text: err?.message || 'Không thể bật kết nối Proxy.',
      });
    } finally {
      setApplyingProxy(false);
    }
  };

  const handleTestProxyConnection = async () => {
    if (testingProxy) return;
    setProxyStatusMsg(null);
    if (!nativeProxyReady) {
      setProxyStatusMsg({
        ok: false,
        text: 'Cần cài đặt bản ứng dụng iOS mới nhất để kiểm tra Proxy trực tiếp trên iPhone.',
      });
      return;
    }

    if (proxyCfg.mode === 'custom') {
      if (!normalizeCustomProxyInput(proxyCfg.customHost, proxyCfg.customPort)) {
        setProxyStatusMsg({
          ok: false,
          text: 'Vui lòng nhập đúng IP/Host và Cổng (1 - 65535).',
        });
        return;
      }

      setTestingProxy(true);
      try {
        const res = await testProxyDirectAsync(
          proxyCfg,
          resolveProxyPresetApi,
          PROXY_PROBE_TIMEOUT_MS
        );
        if (res.success) {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          const webSuffix = res.web_latency_ms ? ` • Web: ${res.web_latency_ms} ms` : '';
          const suffix = !res.managed && res.exit_ip ? ` • IP: ${res.exit_ip}` : '';
          setProxyStatusMsg({
            ok: true,
            text: `Đã kết nối ${res.label} • ${res.latency_ms} ms${webSuffix}${suffix}`,
          });
        } else {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          setProxyStatusMsg({
            ok: false,
            text: res.error || 'Không thể kết nối qua proxy này.',
          });
        }
      } catch (err: any) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        setProxyStatusMsg({
          ok: false,
          text: err?.message || 'Kiểm tra kết nối thất bại.',
        });
      } finally {
        setTestingProxy(false);
      }
      return;
    }

    const listToProbe = [...proxyPresets];
    if (listToProbe.length === 0) {
      setProxyStatusMsg({
        ok: false,
        text: 'Hiện chưa có máy chủ sẵn có nào đang bật để kiểm tra.',
      });
      return;
    }

    const runId = ++probeRunIdRef.current;
    setTestingProxy(true);
    setPresetProbeMap({});

    let okCount = 0;
    let timeoutCount = 0;
    let fastest: { name: string; latencyMs: number; webLatencyMs: number | null } | null = null;
    let firstErrorMsg = '';

    try {
      for (const preset of listToProbe) {
        if (probeRunIdRef.current !== runId) return;

        setPresetProbeMap((prev) => ({
          ...prev,
          [preset.id]: { status: 'testing' },
        }));

        let res: ProxyTestResult;
        try {
          res = await testProxyDirectAsync(
            {
              ...proxyCfg,
              mode: 'preset',
              presetId: preset.id,
              presetName: preset.name,
            },
            resolveProxyPresetApi,
            PROXY_PROBE_TIMEOUT_MS
          );
        } catch (err: any) {
          res = {
            success: false,
            timedOut: false,
            latency_ms: 0,
            label: preset.name,
            managed: true,
            exit_ip: null,
            error: err?.message || 'Kiểm tra kết nối thất bại.',
          };
        }

        if (probeRunIdRef.current !== runId) return;

        if (res.success) {
          okCount++;
          if (!fastest || res.latency_ms < fastest.latencyMs) {
            fastest = {
              name: preset.name,
              latencyMs: res.latency_ms,
              webLatencyMs: res.web_latency_ms ?? null,
            };
          }
          setPresetProbeMap((prev) => ({
            ...prev,
            [preset.id]: { status: 'ok', latencyMs: res.latency_ms },
          }));
        } else if (res.timedOut) {
          timeoutCount++;
          if (!firstErrorMsg) {
            firstErrorMsg = res.error || 'Quá thời gian chờ (3s).';
          }
          setPresetProbeMap((prev) => ({
            ...prev,
            [preset.id]: { status: 'timeout', error: res.error || undefined },
          }));
        } else {
          if (!firstErrorMsg) {
            firstErrorMsg = res.error || 'Không thể kết nối qua proxy này.';
          }
          setPresetProbeMap((prev) => ({
            ...prev,
            [preset.id]: { status: 'error', error: res.error || undefined },
          }));
        }
      }

      if (probeRunIdRef.current !== runId) return;

      if (okCount > 0 && fastest) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        const fastestWeb = fastest.webLatencyMs ? ` • Web: ${fastest.webLatencyMs} ms` : '';
        setProxyStatusMsg({
          ok: true,
          text: `Đã kiểm tra ${listToProbe.length} máy chủ (${okCount} hoạt động) • Nhanh nhất: ${fastest.name} (${fastest.latencyMs} ms${fastestWeb})`,
        });
      } else {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        setProxyStatusMsg({
          ok: false,
          text:
            timeoutCount === listToProbe.length
              ? `Tất cả ${listToProbe.length} máy chủ đều quá thời gian chờ (${Math.round(
                  PROXY_PROBE_TIMEOUT_MS / 1000
                )}s).`
              : firstErrorMsg || 'Không thể kết nối qua các máy chủ sẵn có.',
        });
      }
    } finally {
      if (probeRunIdRef.current === runId) {
        setTestingProxy(false);
      }
    }
  };

  const safeAutoNextCount = Math.max(
    0,
    Math.min(MAX_AUTO_DOWNLOAD_NEXT_COUNT, settings.autoDownloadNextCount ?? 2)
  );
  const totalBytes = offlineItems.reduce((acc, i) => acc + (i.size_bytes || 0), 0);
  const storageLimitGb = Math.max(10, Math.min(100, settings.offlineStorageLimitGb || 20));
  const storageLimitBytes = storageLimitGb * 1024 * 1024 * 1024;
  const freeDiskGb =
    freeDiskBytes !== null && freeDiskBytes >= 0 ? freeDiskBytes / (1024 * 1024 * 1024) : null;
  const isLimitExceedingFree = freeDiskGb !== null && storageLimitGb > freeDiskGb;
  const storageUsedPct = Math.min(
    100,
    totalBytes > 0 ? Math.max(2, Math.round((totalBytes / storageLimitBytes) * 100)) : 0
  );

  const roleLabel =
    user?.role?.toLowerCase() === 'admin'
      ? 'Quản trị viên'
      : Number(user?.CTV) === 1
      ? 'Cộng tác viên'
      : 'Thành viên VIP';

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const res = await checkAndFetchOtaCombinedAsync();
      if (res.manifest) {
        setManifest(res.manifest);
      }
      setDirectPageUrl(res.directPageUrl || null);

      if (res.canDirectInstall && res.ipaAvailable && res.directInstallReady && res.manifest) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setDirectUpdateOpen(true);
      } else if (res.otaUpdated) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showAppAlert(
          'Đã tải bản cập nhật mới!',
          'Giao diện và tính năng xem phim mới đã sẵn sàng ngay trên iPhone của bạn.',
          [
            { text: 'Để lần sau', style: 'cancel' },
            {
              text: 'Áp dụng ngay',
              onPress: () => applyOtaReloadNow().catch(() => {}),
            },
          ]
        );
      } else if (res.ipaAvailable && res.manifest) {
        const fallbackUrl = getDirectInstallFallbackUrl(res.manifest, res.directPageUrl);
        showAppAlert(
          `Có phiên bản mới v${res.manifest.versionName}`,
          res.manifest.changelog || 'Phiên bản ứng dụng mới đã sẵn sàng trên trang Tải Ứng Dụng.',
          [
            { text: 'Để sau', style: 'cancel' },
            {
              text: 'Mở trang Tải Ứng Dụng',
              onPress: () => Linking.openURL(fallbackUrl || PORTAL_URL),
            },
          ]
        );
      } else {
        showAppAlert(
          'Đã là phiên bản mới nhất',
          `Phiên bản hiện tại: v${APP_VERSION} • Phát hành ${APP_RELEASE_DATE}`
        );
      }
    } catch {
      showAppAlert('Lỗi', 'Không thể kiểm tra cập nhật lúc này.');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleClearOffline = () => {
    if (offlineItems.length === 0) return;
    showAppAlert('Xóa toàn bộ phim ngoại tuyến?', 'Tất cả phim đã tải để xem ngoại tuyến trên iPhone sẽ bị xóa.', [
      { text: 'Hủy', style: 'cancel' },
      {
        text: 'Xóa hết',
        style: 'destructive',
        onPress: () => clearAllOfflineDownloads(),
      },
    ]);
  };

  const totalCacheBytes = imageCacheStats.totalBytes + pageCacheStats.totalBytes;
  const hasAnyCache =
    imageCacheStats.count > 0 || pageCacheStats.count > 0 || totalCacheBytes > 0;

  const handleClearImageCache = () => {
    if (!hasAnyCache) return;
    const sizeText = formatBytes(totalCacheBytes);
    showAppAlert(
      'Dọn sạch bộ nhớ đệm?',
      `Toàn bộ ${imageCacheStats.count} ảnh bìa và ${pageCacheStats.count} dữ liệu trang (${sizeText}) đã lưu tạm sẽ bị xóa để giải phóng dung lượng. Nội dung mới sẽ tự động lưu lại khi bạn lướt xem phim.`,
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Dọn sạch',
          style: 'destructive',
          onPress: () => {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            Promise.all([
              clearImageCacheWithStats().catch(() => {}),
              clearPageCacheWithStats().catch(() => {}),
            ])
              .then(() => {
                setImageCacheStats({ count: 0, totalBytes: 0 });
                setPageCacheStats({ count: 0, totalBytes: 0 });
              })
              .catch(() => {});
          },
        },
      ]
    );
  };

  const hasAnyShortsPreload =
    shortsPreloadStats.readyCount > 0 || shortsPreloadStats.totalBytes > 0;

  const handleClearShortsPreload = () => {
    if (!hasAnyShortsPreload) return;
    const sizeText = formatBytes(shortsPreloadStats.totalBytes);
    showAppAlert(
      'Dọn sạch video Shorts tải trước?',
      `Toàn bộ ${shortsPreloadStats.readyCount} video ngắn tải ngầm (${sizeText}) sẽ bị xóa khỏi bộ nhớ máy. Hệ thống sẽ tự động chuẩn bị lại danh sách mới khi rảnh.`,
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Dọn sạch',
          style: 'destructive',
          onPress: () => {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            clearAllShortsPreloadWithStats().catch(() => {});
          },
        },
      ]
    );
  };

  const handleLogout = () => {
    showAppAlert('Đăng xuất?', 'Bạn muốn đăng xuất tài khoản khỏi iPhone?', [
      { text: 'Hủy', style: 'cancel' },
      { text: 'Đăng xuất', style: 'destructive', onPress: logout },
    ]);
  };

  const updateOfflinePolicyAndEnforce = (patch: {
    offlineStorageLimitGb?: number;
    offlineAutoDeleteEnabled?: boolean;
    offlineAutoDeleteDays?: number;
    offlineAntiStallEnabled?: boolean;
  }) => {
    const nextPolicy = {
      storageLimitGb: patch.offlineStorageLimitGb ?? storageLimitGb,
      autoDeleteEnabled:
        patch.offlineAutoDeleteEnabled ?? settings.offlineAutoDeleteEnabled,
      autoDeleteDays:
        patch.offlineAutoDeleteDays ?? (settings.offlineAutoDeleteDays || 7),
      antiStallEnabled:
        patch.offlineAntiStallEnabled ?? settings.offlineAntiStallEnabled,
    };
    setOfflineRuntimePolicy(nextPolicy);
    if (patch.offlineStorageLimitGb !== undefined) {
      void updateSetting('offlineStorageLimitGb', patch.offlineStorageLimitGb);
    }
    if (patch.offlineAutoDeleteEnabled !== undefined) {
      void updateSetting('offlineAutoDeleteEnabled', patch.offlineAutoDeleteEnabled);
    }
    if (patch.offlineAutoDeleteDays !== undefined) {
      void updateSetting('offlineAutoDeleteDays', patch.offlineAutoDeleteDays);
    }
    if (patch.offlineAntiStallEnabled !== undefined) {
      void updateSetting('offlineAntiStallEnabled', patch.offlineAntiStallEnabled);
    }
    void enforceOfflineRetentionPolicy(nextPolicy);
  };

  if (!visible) {
    return null;
  }

  const translateY = enterAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [44, 0],
  });

  const activeFaceIdTimeoutOpt =
    FACE_ID_TIMEOUT_OPTIONS.find((o) => o.sec === (settings.faceIdLockTimeoutSec ?? -1)) ||
    FACE_ID_TIMEOUT_OPTIONS[0];

  const autoDeleteDayLabel =
    AUTO_DELETE_DAY_OPTIONS.find((d) => d.days === settings.offlineAutoDeleteDays)?.label ||
    `${settings.offlineAutoDeleteDays} ngày`;
  const cacheAutoDeleteDayLabel =
    IMAGE_CACHE_DAY_OPTIONS.find((d) => d.days === (settings.imageCacheAutoDeleteDays || 14))
      ?.label || `${settings.imageCacheAutoDeleteDays || 14} ngày`;

  const expAdvancedSummary = `Tương phản: ${
    settings.highContrastMode ? 'Bật' : 'Tắt'
  } • Quay lại phim: ${settings.autoResumeOnCrash ? 'Bật' : 'Tắt'}`;

  const storageRetentionSummary = `Giới hạn ${storageLimitGb} GB • Phim cũ: ${
    settings.offlineAutoDeleteEnabled ? autoDeleteDayLabel : 'Tắt'
  } • Dọn đệm: ${cacheAutoDeleteDayLabel}`;

  const storageAdvancedSummary = `${settings.offlineDownloadConcurrency || 6} luồng • ${
    settings.preferOfflineWhenOnline ? 'Ưu tiên phát từ máy' : 'Phát trực tuyến'
  } • ${settings.wifiOnlyDownload ? 'Chỉ Wi-Fi' : 'Cả di động'}`;

  const shortsPreloadCount = settings.shortsPreloadCount || 10;
  const shortsStorageLimitGb = settings.shortsStorageLimitGb || 10;
  const shortsPreloadPct = Math.min(
    100,
    Math.round(
      (shortsPreloadStats.totalBytes / Math.max(1, shortsStorageLimitGb * 1024 * 1024 * 1024)) *
        100
    )
  );
  const shortsPreloadStatusText = !settings.shortsPreloadEnabled
    ? 'Đang tắt tự động tải ngầm'
    : shortsPreloadStats.isDownloading
    ? `Đang tải ngầm (${shortsPreloadStats.currentProgress}%)`
    : shortsPreloadStats.pauseReason === 'watching_online'
    ? 'Tạm chờ khi bạn đang xem phim'
    : shortsPreloadStats.pauseReason === 'offline_priority'
    ? 'Nhường ưu tiên tải phim ngoại tuyến'
    : shortsPreloadStats.pauseReason === 'wifi_only'
    ? 'Đang chờ Wi-Fi'
    : shortsPreloadStats.pauseReason === 'storage_limit'
    ? 'Đã chạm trần dung lượng'
    : shortsPreloadStats.pauseReason === 'completed'
    ? 'Đã chuẩn bị đủ lô video'
    : 'Sẵn sàng tải khi máy rảnh';
  const shortsPreloadSummary = settings.shortsPreloadEnabled
    ? `${shortsPreloadCount} video • Giới hạn ${shortsStorageLimitGb} GB • ${
        settings.shortsAllowCellular ? 'Cả di động' : 'Chỉ Wi-Fi'
      }`
    : 'Đang tắt';

  const activePresetName =
    proxyPresets.find((p) => p.id === proxyCfg.presetId)?.name ||
    proxyCfg.presetName ||
    'Máy chủ sẵn có';
  const proxyConfigSummary =
    proxyCfg.mode === 'custom'
      ? proxyCfg.customHost
        ? `${proxyCfg.customHost}:${proxyCfg.customPort || '8080'}`
        : 'Proxy tự cấu hình'
      : activePresetName;

  return (
    <Animated.View
      style={[
        styles.overlayRoot,
        { opacity: enterAnim, transform: [{ translateY }] },
      ]}
    >
      <AmbientAppBackground />

      {/* iOS Navigation Bar Header */}
      <View style={[styles.navBar, { paddingTop: insets.top + 8 }]}>
        <BouncyButton
          activeOpacity={0.78}
          style={styles.navBackBtn}
          onPress={() => {
            Haptics.selectionAsync();
            onClose();
          }}
        >
          <Ionicons name="chevron-back" size={20} color="#FFFFFF" />
        </BouncyButton>
        <View style={styles.navTitleCenter}>
          <Animated.Text
            style={[
              styles.navTitle,
              {
                opacity: headerTitleOpacity,
                transform: [{ translateY: headerTitleTranslateY }],
              },
            ]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.78}
            ellipsizeMode="tail"
          >
            {displayedHeaderLabel || 'Cài đặt'}
          </Animated.Text>
        </View>
        <View style={styles.navRightSpacer} />
      </View>

      <ScrollView
        style={styles.container}
        contentContainerStyle={{
          paddingTop: 8,
          paddingHorizontal: 16,
          paddingBottom: Math.max(36, insets.bottom + 28),
        }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={(e) => {
          const y = e.nativeEvent.contentOffset.y;
          lastScrollYRef.current = y;
          evaluateActiveSectionHeader(y);
        }}
      >
        {/* Apple Account Profile Card */}
        <GlassSurface variant="liquid" intensity={28} radius={40} style={styles.profileCard}>
          <View style={styles.profileRow}>
            <View style={styles.avatarRing}>
              <Image
                source={{ uri: user?.avatar_url || 'https://dangvietanh.com/uploads/user.jpg' }}
                style={styles.avatar}
                resizeMode="cover"
              />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={styles.nameRow}>
                <Text style={styles.userName} numberOfLines={1}>
                  {user?.name || user?.username || 'Thành viên'}
                </Text>
                <View style={styles.verifiedBadge}>
                  <Ionicons name="checkmark" size={10} color="#FFFFFF" />
                </View>
              </View>
              <Text style={styles.userEmail} numberOfLines={1}>
                {user?.email || 'Thành viên Đặng Việt Anh'}
              </Text>
              <View style={styles.tierPill}>
                <Ionicons name="star" size={11} color={COLORS.accentGold} />
                <Text style={styles.tierText}>{roleLabel} • Đồng bộ dangvietanh.com</Text>
              </View>
            </View>
          </View>
        </GlassSurface>

        {/* Section 1: Playback & Experience */}
        <Text
          style={styles.sectionHeader}
          onLayout={(e) => handleSectionHeaderLayout('experience', e.nativeEvent.layout.y)}
        >
          TRẢI NGHIỆM XEM PHIM
        </Text>
        <GlassSurface variant="liquid" radius={40} intensity={28} style={styles.insetGroup}>

          <View style={styles.groupedColumnRow}>
            <View style={styles.rowHeaderTop}>
              <View style={[styles.iosBadge, { backgroundColor: '#5E5CE6' }]}>
                <Ionicons name="videocam" size={16} color="#FFFFFF" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.settingLabel}>Chất lượng phát ưu tiên</Text>
                <Text style={styles.settingDesc}>Độ phân giải mặc định khi mở phim</Text>
              </View>
            </View>
            <View style={styles.segmentedControlRow}>
              {QUALITY_OPTIONS.map((q) => {
                const active = settings.preferredQuality === q;
                return (
                  <BouncyButton
                    key={q}
                    activeOpacity={0.8}
                    style={[styles.segmentOption, active && styles.segmentOptionActive]}
                    onPress={() => {
                      Haptics.selectionAsync();
                      void updateSetting('preferredQuality', q);
                    }}
                  >
                    <Text style={[styles.segmentOptionTxt, active && styles.segmentOptionTxtActive]}>
                      {q === 'auto' ? 'Tự động' : q}
                    </Text>
                  </BouncyButton>
                );
              })}
            </View>
          </View>

          <View style={styles.insetDivider} />
          <IosSwitchRow
            icon="play-skip-forward"
            badgeColor="#E50914"
            label="Tự động phát tập tiếp theo"
            desc="Chuyển sang tập kế tiếp khi phim bộ kết thúc"
            value={settings.autoPlayNext}
            onChange={(v) => void updateSetting('autoPlayNext', v)}
          />

          <View style={styles.insetDivider} />
          <IosSwitchRow
            icon="flash"
            badgeColor="#FF9F0A"
            label="Bỏ qua đoạn giới thiệu"
            desc="Tự động tua nhanh phần mở đầu mỗi tập phim"
            value={settings.autoSkipIntro}
            onChange={(v) => void updateSetting('autoSkipIntro', v)}
          />

          <View style={styles.insetDivider} />
          <IosSwitchRow
            icon="albums"
            badgeColor="#0A84FF"
            label="Thu nhỏ khung hình phim"
            desc="Xem nổi khi thoát ra màn hình chính iPhone"
            value={settings.pipEnabled}
            onChange={(v) => void updateSetting('pipEnabled', v)}
          />

          <View style={styles.insetDivider} />
          <CollapsibleSettingsGroup
            icon="options"
            badgeColor="#BF5AF2"
            title="Hình ảnh & Khôi phục phiên xem"
            summary={expAdvancedSummary}
            expanded={expAdvancedOpen}
            onToggle={() => setExpAdvancedOpen((v) => !v)}
          >
            <IosSwitchRow
              icon="contrast"
              badgeColor="#BF5AF2"
              label="Tăng cường tương phản hình ảnh"
              desc="Tăng chiều sâu vùng tối và độ sắc nét khung hình"
              value={settings.highContrastMode}
              onChange={(v) => void updateSetting('highContrastMode', v)}
            />

            <View style={styles.insetDivider} />
            <IosSwitchRow
              icon="arrow-undo"
              badgeColor="#30D158"
              label="Tự động quay lại phim"
              desc="Mở lại ngay bộ phim đang phát khi ứng dụng bị thoát đột ngột"
              value={settings.autoResumeOnCrash}
              onChange={(v) => void updateSetting('autoResumeOnCrash', v)}
            />
          </CollapsibleSettingsGroup>
        </GlassSurface>

        {/* Section 2: Offline Storage & Retention (Item 8) */}
        <Text
          style={styles.sectionHeader}
          onLayout={(e) => handleSectionHeaderLayout('storage', e.nativeEvent.layout.y)}
        >
          LƯU TRỮ &amp; NGOẠI TUYẾN
        </Text>
        <GlassSurface variant="liquid" radius={40} intensity={28} style={styles.insetGroup}>

          {/* Storage Usage Bar */}
          <View style={styles.groupedColumnRow}>
            <View style={styles.storageTopRow}>
              <View style={[styles.iosBadge, { backgroundColor: '#32ADE6' }]}>
                <Ionicons name="folder-open" size={16} color="#FFFFFF" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.settingLabel}>Dung lượng bộ nhớ ngoại tuyến</Text>
                <Text style={styles.settingDesc}>
                  {offlineItems.length} phim • Đã dùng {formatBytes(totalBytes)} / {storageLimitGb} GB
                </Text>
              </View>
              <BouncyButton
                style={[styles.cleanPillBtn, offlineItems.length === 0 && { opacity: 0.45 }]}
                onPress={handleClearOffline}
                disabled={offlineItems.length === 0}
              >
                <Text style={styles.cleanPillTxt}>Dọn sạch</Text>
              </BouncyButton>
            </View>
            <View style={styles.storageTrack}>
              <LinearGradient
                colors={['#32ADE6', '#0A84FF']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={[styles.storageFill, { width: `${storageUsedPct}%` }]}
              />
            </View>
          </View>

          <View style={styles.insetDivider} />
          <View style={styles.groupedColumnRow}>
            <View style={styles.storageTopRow}>
              <View style={[styles.iosBadge, { backgroundColor: '#EC4899' }]}>
                <Ionicons name="layers" size={16} color="#FFFFFF" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.settingLabel}>Bộ nhớ đệm</Text>
                <Text style={styles.settingDesc}>
                  {hasAnyCache
                    ? `${imageCacheStats.count} ảnh • ${pageCacheStats.count} dữ liệu trang • Đã dùng ${formatBytes(totalCacheBytes)}`
                    : 'Chưa có dữ liệu lưu tạm • Tự động lưu ảnh & nội dung khi lướt xem'}
                </Text>
              </View>
              <BouncyButton
                style={[
                  styles.cleanPillBtn,
                  !hasAnyCache && { opacity: 0.45 },
                ]}
                onPress={handleClearImageCache}
                disabled={!hasAnyCache}
              >
                <Text style={styles.cleanPillTxt}>Dọn sạch</Text>
              </BouncyButton>
            </View>
          </View>

          <View style={styles.insetDivider} />
          <View style={styles.groupedColumnRow}>
            <View style={styles.switchRowInner}>
              <View style={[styles.iosBadge, { backgroundColor: '#0EA5E9' }]}>
                <Ionicons name="download" size={15} color="#FFFFFF" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.settingLabel}>Tự động tải tập đang xem</Text>
                <Text style={styles.settingDesc}>
                  {!settings.autoDownloadCurrentOnWatch
                    ? 'Lưu tập đang phát để xem lại không cần mạng'
                    : (settings.autoDownloadDelayMin ?? 15) === 0
                      ? 'Hệ thống sẽ tự động tải tập đang xem ngay khi mở'
                      : `Hệ thống sẽ tự động tải tập đang xem sau ${settings.autoDownloadDelayMin ?? 15} phút`}
                </Text>
              </View>
              <Switch
                value={settings.autoDownloadCurrentOnWatch}
                onValueChange={(v) => {
                  Haptics.selectionAsync();
                  void updateSetting('autoDownloadCurrentOnWatch', v);
                }}
                trackColor={{ false: 'rgba(255,255,255,0.2)', true: COLORS.accent }}
                thumbColor="#FFFFFF"
              />
            </View>
            {settings.autoDownloadCurrentOnWatch ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.horizontalChipsScroll}
              >
                {AUTO_DOWNLOAD_DELAY_OPTIONS.map((opt) => {
                  const active = (settings.autoDownloadDelayMin ?? 15) === opt.min;
                  return (
                    <BouncyButton
                      key={opt.min}
                      activeOpacity={0.78}
                      style={[styles.chipPill, active && styles.chipPillActive]}
                      onPress={() => {
                        Haptics.selectionAsync();
                        void updateSetting('autoDownloadDelayMin', opt.min);
                      }}
                    >
                      <Text style={[styles.chipPillTxt, active && styles.chipPillTxtActive]}>
                        {opt.label}
                      </Text>
                    </BouncyButton>
                  );
                })}
              </ScrollView>
            ) : null}
          </View>

          <View style={styles.insetDivider} />
          <View style={styles.switchRow}>
            <View style={[styles.iosBadge, { backgroundColor: '#EC4899' }]}>
              <Ionicons name="layers" size={15} color="#FFFFFF" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.settingLabel}>Tải thêm tập tiếp theo</Text>
              <Text style={styles.settingDesc}>
                {safeAutoNextCount > 0
                  ? `Tự động tải trước ${safeAutoNextCount} tập tiếp theo (tối đa ${MAX_AUTO_DOWNLOAD_NEXT_COUNT} tập)`
                  : `Đang tắt tải trước • Tối đa ${MAX_AUTO_DOWNLOAD_NEXT_COUNT} tập`}
              </Text>
            </View>
            <View style={styles.offlineStepperRow}>
              <BouncyButton
                disabled={safeAutoNextCount <= 0}
                style={[styles.offlineStepBtn, safeAutoNextCount <= 0 && styles.offlineStepBtnDisabled]}
                onPress={() => {
                  Haptics.selectionAsync();
                  void updateSetting(
                    'autoDownloadNextCount',
                    Math.max(0, safeAutoNextCount - 1)
                  );
                }}
              >
                <Ionicons name="remove" size={15} color="#FFFFFF" />
              </BouncyButton>
              <Text style={styles.offlineStepVal}>{safeAutoNextCount}</Text>
              <BouncyButton
                disabled={safeAutoNextCount >= MAX_AUTO_DOWNLOAD_NEXT_COUNT}
                style={[
                  styles.offlineStepBtn,
                  safeAutoNextCount >= MAX_AUTO_DOWNLOAD_NEXT_COUNT && styles.offlineStepBtnDisabled,
                ]}
                onPress={() => {
                  Haptics.selectionAsync();
                  void updateSetting(
                    'autoDownloadNextCount',
                    Math.min(MAX_AUTO_DOWNLOAD_NEXT_COUNT, safeAutoNextCount + 1)
                  );
                }}
              >
                <Ionicons name="add" size={15} color="#FFFFFF" />
              </BouncyButton>
            </View>
          </View>

          <View style={styles.insetDivider} />
          <CollapsibleSettingsGroup
            icon="pie-chart"
            badgeColor="#30D158"
            title="Quản lý dung lượng & Tự động dọn"
            summary={storageRetentionSummary}
            expanded={storageRetentionOpen}
            onToggle={() => setStorageRetentionOpen((v) => !v)}
          >
            <View style={styles.groupedColumnRow}>
              <View style={styles.rowHeaderTop}>
                <View style={[styles.iosBadge, { backgroundColor: '#30D158' }]}>
                  <Ionicons name="pie-chart" size={15} color="#FFFFFF" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.settingLabel}>Giới hạn dung lượng tối đa</Text>
                  <Text style={styles.settingDesc}>
                    {freeDiskGb !== null
                      ? `${storageLimitGb} GB / ${formatGbCompact(freeDiskGb)} GB (Còn khả dụng) • Tự dọn phim cũ nhất khi vượt giới hạn`
                      : `Tự dọn phim xem cũ nhất khi vượt quá ${storageLimitGb} GB`}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.rightValuePill,
                    isLimitExceedingFree && styles.rightValuePillWarning,
                  ]}
                >
                  {freeDiskGb !== null
                    ? `${storageLimitGb} GB / ${formatGbCompact(freeDiskGb)} GB`
                    : `${storageLimitGb} GB`}
                </Text>
              </View>
              {isLimitExceedingFree && freeDiskGb !== null ? (
                <View style={styles.storageWarningBox}>
                  <Ionicons name="warning-outline" size={16} color="#FDE68A" />
                  <Text style={styles.storageWarningTxt}>
                    {`Cảnh báo: Mức ${storageLimitGb} GB cao hơn dung lượng còn khả dụng trên máy (${formatGbCompact(freeDiskGb)} GB). Hãy giảm giới hạn hoặc giải phóng bộ nhớ.`}
                  </Text>
                </View>
              ) : null}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.horizontalChipsScroll}
              >
                {STORAGE_LIMIT_GB_OPTIONS.map((gb) => {
                  const active = storageLimitGb === gb;
                  return (
                    <BouncyButton
                      key={gb}
                      activeOpacity={0.78}
                      style={[styles.chipPill, active && styles.chipPillActive]}
                      onPress={() => {
                        if (freeDiskGb !== null && gb > freeDiskGb) {
                          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
                          showAppAlert(
                            'Dung lượng khả dụng không đủ',
                            `Bạn đang chọn giới hạn ${gb} GB nhưng bộ nhớ máy chỉ còn khả dụng ${formatGbCompact(freeDiskGb)} GB. Tải quá mức khả dụng có thể gây lỗi lưu phim.`,
                            [
                              { text: 'Hủy', style: 'cancel' },
                              {
                                text: `Vẫn đặt ${gb} GB`,
                                style: 'destructive',
                                onPress: () => updateOfflinePolicyAndEnforce({ offlineStorageLimitGb: gb }),
                              },
                            ]
                          );
                          return;
                        }
                        Haptics.selectionAsync();
                        updateOfflinePolicyAndEnforce({ offlineStorageLimitGb: gb });
                      }}
                    >
                      <Text style={[styles.chipPillTxt, active && styles.chipPillTxtActive]}>
                        {gb} GB
                      </Text>
                    </BouncyButton>
                  );
                })}
              </ScrollView>
            </View>

            <View style={styles.insetDivider} />
            <View style={styles.groupedColumnRow}>
              <View style={styles.switchRowInner}>
                <View style={[styles.iosBadge, { backgroundColor: '#FF453A' }]}>
                  <Ionicons name="trash-bin" size={15} color="#FFFFFF" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.settingLabel}>Tự động xóa phim cũ theo thời gian</Text>
                  <Text style={styles.settingDesc}>
                    {settings.offlineAutoDeleteEnabled
                      ? `Tự xóa phim đã tải sau ${autoDeleteDayLabel}`
                      : 'Giữ lại phim ngoại tuyến không giới hạn thời gian'}
                  </Text>
                </View>
                <Switch
                  value={settings.offlineAutoDeleteEnabled}
                  onValueChange={(v) => {
                    Haptics.selectionAsync();
                    updateOfflinePolicyAndEnforce({ offlineAutoDeleteEnabled: v });
                  }}
                  trackColor={{ false: 'rgba(255,255,255,0.2)', true: COLORS.accent }}
                  thumbColor="#FFFFFF"
                />
              </View>
              {settings.offlineAutoDeleteEnabled ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.horizontalChipsScroll}
                >
                  {AUTO_DELETE_DAY_OPTIONS.map((opt) => {
                    const active = (settings.offlineAutoDeleteDays || 7) === opt.days;
                    return (
                      <BouncyButton
                        key={opt.days}
                        activeOpacity={0.78}
                        style={[styles.chipPill, active && styles.chipPillActive]}
                        onPress={() => {
                          Haptics.selectionAsync();
                          updateOfflinePolicyAndEnforce({ offlineAutoDeleteDays: opt.days });
                        }}
                      >
                        <Text style={[styles.chipPillTxt, active && styles.chipPillTxtActive]}>
                          {opt.label}
                        </Text>
                      </BouncyButton>
                    );
                  })}
                </ScrollView>
              ) : null}
            </View>

            <View style={styles.insetDivider} />
            <View style={styles.groupedColumnRow}>
              <View style={styles.rowHeaderTop}>
                <View style={[styles.iosBadge, { backgroundColor: '#FF9F0A' }]}>
                  <Ionicons name="time" size={15} color="#FFFFFF" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.settingLabel}>Tự động dọn bộ nhớ đệm</Text>
                  <Text style={styles.settingDesc}>
                    {`Tự động xóa ảnh & dữ liệu sau ${cacheAutoDeleteDayLabel} không dùng để nhường chỗ cho nội dung mới`}
                  </Text>
                </View>
                <Text style={styles.rightValuePill}>{cacheAutoDeleteDayLabel}</Text>
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.horizontalChipsScroll}
              >
                {IMAGE_CACHE_DAY_OPTIONS.map((opt) => {
                  const active = (settings.imageCacheAutoDeleteDays || 14) === opt.days;
                  return (
                    <BouncyButton
                      key={opt.days}
                      activeOpacity={0.78}
                      style={[styles.chipPill, active && styles.chipPillActive]}
                      onPress={() => {
                        Haptics.selectionAsync();
                        void updateSetting('imageCacheAutoDeleteDays', opt.days);
                        void setImageCacheAutoDeleteDays(opt.days);
                        void setPageCacheAutoDeleteDays(opt.days);
                      }}
                    >
                      <Text style={[styles.chipPillTxt, active && styles.chipPillTxtActive]}>
                        {opt.label}
                      </Text>
                    </BouncyButton>
                  );
                })}
              </ScrollView>
            </View>
          </CollapsibleSettingsGroup>

          <View style={styles.insetDivider} />
          <CollapsibleSettingsGroup
            icon="construct"
            badgeColor="#6366F1"
            title="Tùy chọn tải & phát nâng cao"
            summary={storageAdvancedSummary}
            expanded={storageAdvancedOpen}
            onToggle={() => setStorageAdvancedOpen((v) => !v)}
          >
            <IosSwitchRow
              icon="phone-portrait"
              badgeColor="#14B8A6"
              label="Ưu tiên phát từ máy khi có mạng"
              desc="Dùng ngay bản ngoại tuyến đã tải để mở tức thì"
              value={settings.preferOfflineWhenOnline}
              onChange={(v) => void updateSetting('preferOfflineWhenOnline', v)}
            />

            <View style={styles.insetDivider} />
            <View style={styles.groupedColumnRow}>
              <View style={styles.rowHeaderTop}>
                <View style={[styles.iosBadge, { backgroundColor: '#6366F1' }]}>
                  <Ionicons name="git-branch" size={16} color="#FFFFFF" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.settingLabel}>Số luồng tải song song</Text>
                  <Text style={styles.settingDesc}>Tăng tốc độ lưu phim ngoại tuyến</Text>
                </View>
                <Text style={styles.rightValuePill}>{settings.offlineDownloadConcurrency || 6} luồng</Text>
              </View>
              <View style={styles.segmentedControlRow}>
                {THREAD_COUNT_OPTIONS.map((n) => {
                  const active = (settings.offlineDownloadConcurrency || 6) === n;
                  return (
                    <BouncyButton
                      key={n}
                      activeOpacity={0.78}
                      style={[styles.segmentOption, active && styles.segmentOptionActive]}
                      onPress={() => {
                        Haptics.selectionAsync();
                        void updateSetting('offlineDownloadConcurrency', n);
                      }}
                    >
                      <Text style={[styles.segmentOptionTxt, active && styles.segmentOptionTxtActive]}>
                        {n}
                      </Text>
                    </BouncyButton>
                  );
                })}
              </View>
            </View>

            <View style={styles.insetDivider} />
            <IosSwitchRow
              icon="shield-checkmark"
              badgeColor="#10B981"
              label="Chống treo & tự đổi liên kết tải chậm"
              desc="Tự khởi động lại tiến trình khi tải bị đứng hoặc tốc độ thấp"
              value={settings.offlineAntiStallEnabled}
              onChange={(v) => updateOfflinePolicyAndEnforce({ offlineAntiStallEnabled: v })}
            />

            <View style={styles.insetDivider} />
            <IosSwitchRow
              icon="cellular"
              badgeColor="#F59E0B"
              label="Tải bằng dữ liệu di động"
              desc="Tắt để chỉ tải qua Wi-Fi và tiết kiệm dung lượng 4G/5G"
              value={!settings.wifiOnlyDownload}
              onChange={(allowCellular) => {
                const nextWifiOnly = !allowCellular;
                setOfflineRuntimePolicy({ wifiOnlyDownload: nextWifiOnly });
                void updateSetting('wifiOnlyDownload', nextWifiOnly);
                if (allowCellular) {
                  void resumeBackgroundQueueIfNeeded(true).catch(() => {});
                }
              }}
            />

            <View style={styles.insetDivider} />
            <IosSwitchRow
              icon="speedometer"
              badgeColor="#8B5CF6"
              label="Ưu tiên băng thông khi đang xem"
              desc="Giảm ~50% tốc độ tải khi đang phát trực tuyến để tránh giật hình; tự tăng tối đa khi phát từ máy"
              value={settings.offlineThrottleWhileWatching}
              onChange={(v) => {
                setOfflineRuntimePolicy({ throttleWhileWatching: v });
                void updateSetting('offlineThrottleWhileWatching', v);
              }}
            />
          </CollapsibleSettingsGroup>
        </GlassSurface>

        {/* Section 2.2: Video ngắn (Shorts) */}
        <Text
          style={styles.sectionHeader}
          onLayout={(e) => handleSectionHeaderLayout('shorts', e.nativeEvent.layout.y)}
        >
          VIDEO NGẮN (SHORTS)
        </Text>
        <GlassSurface variant="liquid" radius={40} intensity={28} style={styles.insetGroup}>
          <View style={styles.groupedColumnRow}>
            <View style={styles.storageTopRow}>
              <View style={[styles.iosBadge, { backgroundColor: '#FF2D55' }]}>
                <Ionicons name="film" size={16} color="#FFFFFF" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.settingLabel}>Video ngắn tải trước (Shorts)</Text>
                <Text style={styles.settingDesc}>
                  {`${shortsPreloadStats.readyCount}/${shortsPreloadCount} video • Đã dùng ${formatBytes(shortsPreloadStats.totalBytes)} / ${shortsStorageLimitGb} GB • ${shortsPreloadStatusText}`}
                </Text>
              </View>
              <BouncyButton
                style={[styles.cleanPillBtn, !hasAnyShortsPreload && { opacity: 0.45 }]}
                onPress={handleClearShortsPreload}
                disabled={!hasAnyShortsPreload}
              >
                <Text style={styles.cleanPillTxt}>Dọn sạch</Text>
              </BouncyButton>
            </View>
            <View style={styles.storageTrack}>
              <LinearGradient
                colors={['#FF2D55', '#FF6482']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={[styles.storageFill, { width: `${shortsPreloadPct}%` }]}
              />
            </View>
          </View>

          <View style={styles.insetDivider} />
          <CollapsibleSettingsGroup
            icon="flash"
            badgeColor="#FF2D55"
            title="Tải ngầm Video ngắn (Shorts)"
            summary={shortsPreloadSummary}
            expanded={shortsPreloadOpen}
            onToggle={() => setShortsPreloadOpen((v) => !v)}
          >
            <IosSwitchRow
              icon="play-circle"
              badgeColor="#FF2D55"
              label="Tự động tải ngầm Shorts"
              desc="Chuẩn bị sẵn video ngắn 30 giây – 1 phút khi rảnh để lướt mượt tức thì"
              value={settings.shortsPreloadEnabled}
              onChange={(v) => {
                updateShortsPreloadPolicy({ enabled: v });
                void updateSetting('shortsPreloadEnabled', v);
              }}
            />

            <View style={styles.insetDivider} />
            <View style={styles.groupedColumnRow}>
              <View style={styles.rowHeaderTop}>
                <View style={[styles.iosBadge, { backgroundColor: '#FF9F0A' }]}>
                  <Ionicons name="albums" size={15} color="#FFFFFF" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.settingLabel}>Số lượng tải trước</Text>
                  <Text style={styles.settingDesc}>
                    Giữ sẵn {shortsPreloadCount} video phía trước và tự dọn dần khi lướt qua
                  </Text>
                </View>
                <Text style={styles.rightValuePill}>{shortsPreloadCount} video</Text>
              </View>
              <View style={styles.segmentedControlRow}>
                {SHORTS_PRELOAD_COUNT_OPTIONS.map((cnt) => {
                  const active = shortsPreloadCount === cnt;
                  return (
                    <BouncyButton
                      key={cnt}
                      activeOpacity={0.78}
                      style={[styles.segmentOption, active && styles.segmentOptionActive]}
                      onPress={() => {
                        Haptics.selectionAsync();
                        updateShortsPreloadPolicy({ preloadCount: cnt });
                        void updateSetting('shortsPreloadCount', cnt);
                      }}
                    >
                      <Text style={[styles.segmentOptionTxt, active && styles.segmentOptionTxtActive]}>
                        {cnt}
                      </Text>
                    </BouncyButton>
                  );
                })}
              </View>
            </View>

            <View style={styles.insetDivider} />
            <View style={styles.groupedColumnRow}>
              <View style={styles.rowHeaderTop}>
                <View style={[styles.iosBadge, { backgroundColor: '#30D158' }]}>
                  <Ionicons name="server" size={15} color="#FFFFFF" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.settingLabel}>Giới hạn dung lượng tối đa</Text>
                  <Text style={styles.settingDesc}>
                    Tách riêng với Kho phim ngoại tuyến • Trần hiện tại {shortsStorageLimitGb} GB
                  </Text>
                </View>
                <Text style={styles.rightValuePill}>{shortsStorageLimitGb} GB</Text>
              </View>
              <View style={styles.segmentedControlRow}>
                {SHORTS_STORAGE_LIMIT_GB_OPTIONS.map((gb) => {
                  const active = shortsStorageLimitGb === gb;
                  return (
                    <BouncyButton
                      key={gb}
                      activeOpacity={0.78}
                      style={[styles.segmentOption, active && styles.segmentOptionActive]}
                      onPress={() => {
                        Haptics.selectionAsync();
                        updateShortsPreloadPolicy({ limitGb: gb });
                        void updateSetting('shortsStorageLimitGb', gb);
                      }}
                    >
                      <Text style={[styles.segmentOptionTxt, active && styles.segmentOptionTxtActive]}>
                        {gb} GB
                      </Text>
                    </BouncyButton>
                  );
                })}
              </View>
            </View>

            <View style={styles.insetDivider} />
            <IosSwitchRow
              icon="cellular"
              badgeColor="#F59E0B"
              label="Tải bằng dữ liệu di động"
              desc="Tắt để chỉ tải ngầm qua Wi-Fi và tiết kiệm dung lượng 4G/5G"
              value={settings.shortsAllowCellular}
              onChange={(v) => {
                updateShortsPreloadPolicy({ allowCellular: v });
                void updateSetting('shortsAllowCellular', v);
              }}
            />
          </CollapsibleSettingsGroup>
        </GlassSurface>

        {/* Section 2.5: Notifications */}
        <Text
          style={styles.sectionHeader}
          onLayout={(e) => handleSectionHeaderLayout('notifications', e.nativeEvent.layout.y)}
        >
          THÔNG BÁO
        </Text>
        <GlassSurface variant="liquid" radius={40} intensity={28} style={styles.insetGroup}>
          <IosSwitchRow
            icon="cloud-done"
            badgeColor="#30D158"
            label="Thông báo khi tải xong ngoại tuyến"
            desc="Báo ngay trên màn hình khóa khi tải xong tập phim lúc bạn đang ở ngoài ứng dụng"
            value={settings.offlineDownloadNotifyEnabled}
            onChange={(v) => void handleToggleDownloadNotify(v)}
          />

          <View style={styles.insetDivider} />
          <IosSwitchRow
            icon="sparkles"
            badgeColor="#AF52DE"
            label="Gợi ý phim mới & Nhắc xem tiếp"
            desc="Tự động nhắc bạn khám phá phim mới nổi bật và tiếp tục các bộ phim đang xem dở sau khi rời ứng dụng"
            value={settings.smartPushRemindersEnabled !== false}
            onChange={(v) => void handleToggleSmartPushReminders(v)}
          />

          <View style={styles.insetDivider} />
          <View style={styles.groupedColumnRow}>
            <View style={styles.switchRowInner}>
              <View style={[styles.iosBadge, { backgroundColor: '#FF2D55' }]}>
                <Ionicons name="notifications" size={15} color="#FFFFFF" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.settingLabel}>Thông báo Phim mới &amp; Tập mới</Text>
                <Text style={styles.settingDesc}>
                  Nhận thông báo khi hệ thống cập nhật phim chiếu rạp hoặc tập mới (chạm để mở thẳng trang phim)
                </Text>
              </View>
              <Switch
                value={settings.movieNotificationsEnabled}
                onValueChange={(v) => {
                  Haptics.selectionAsync();
                  void handleToggleMovieNotif(v);
                }}
                trackColor={{ false: 'rgba(255,255,255,0.2)', true: COLORS.accent }}
                thumbColor="#FFFFFF"
              />
            </View>
            {settings.movieNotificationsEnabled ? (
              <View style={styles.proxyFooterRow}>
                <BouncyButton
                  bounciness="gentle"
                  style={styles.testProxyBtn}
                  onPress={() => void handleSendTestMovieNotif()}
                  disabled={testingMovieNotif}
                >
                  {testingMovieNotif ? (
                    <>
                      <ActivityIndicator size="small" color="#FFFFFF" />
                      <Text style={styles.testProxyBtnTxt}>Đang gửi thử thông báo...</Text>
                    </>
                  ) : (
                    <>
                      <Ionicons name="paper-plane-outline" size={15} color="#FFFFFF" />
                      <Text style={styles.testProxyBtnTxt}>Gửi thử thông báo phim mới</Text>
                    </>
                  )}
                </BouncyButton>
              </View>
            ) : null}
          </View>
        </GlassSurface>

        {/* Section 3: Security, Proxy & TV Cast */}
        <Text
          style={styles.sectionHeader}
          onLayout={(e) => handleSectionHeaderLayout('security', e.nativeEvent.layout.y)}
        >
          BẢO MẬT &amp; KẾT NỐI
        </Text>
        <GlassSurface variant="liquid" radius={40} intensity={28} style={styles.insetGroup}>

          <View style={styles.groupedColumnRow}>
            <View style={styles.switchRowInner}>
              <View style={[styles.iosBadge, { backgroundColor: '#30D158' }]}>
                <Ionicons name="scan" size={15} color="#FFFFFF" />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.settingLabel}>Khóa bằng Face ID / Touch ID</Text>
                <Text style={styles.settingDesc}>
                  {settings.faceIdEnabled
                    ? activeFaceIdTimeoutOpt.shortDesc
                    : 'Yêu cầu xác thực sinh trắc học khi mở ứng dụng'}
                </Text>
              </View>
              <Switch
                value={settings.faceIdEnabled}
                onValueChange={async (v) => {
                  Haptics.selectionAsync();
                  if (!v) {
                    await updateSetting('faceIdEnabled', false);
                    return;
                  }
                  const res = await verifyBiometricsForEnable();
                  if (res.ok) {
                    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                    await updateSetting('faceIdEnabled', true);
                  } else {
                    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
                    showAppAlert(
                      'Không thể bật khóa Face ID',
                      res.reason || 'Vui lòng kiểm tra quyền Face ID hoặc mật mã trong Cài đặt iPhone.'
                    );
                  }
                }}
                trackColor={{ false: 'rgba(255,255,255,0.2)', true: COLORS.accent }}
                thumbColor="#FFFFFF"
              />
            </View>
            {settings.faceIdEnabled ? (
              <>
                <View style={styles.faceIdSubHeader}>
                  <Text style={styles.faceIdSubLabel}>Hỏi lại sau khi rời ứng dụng</Text>
                  <Text style={styles.rightValuePill}>{activeFaceIdTimeoutOpt.label}</Text>
                </View>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.horizontalChipsScroll}
                >
                  {FACE_ID_TIMEOUT_OPTIONS.map((opt) => {
                    const active = (settings.faceIdLockTimeoutSec ?? -1) === opt.sec;
                    return (
                      <BouncyButton
                        key={String(opt.sec)}
                        activeOpacity={0.78}
                        style={[styles.chipPill, active && styles.chipPillActive]}
                        onPress={() => {
                          Haptics.selectionAsync();
                          void updateSetting('faceIdLockTimeoutSec', opt.sec);
                        }}
                      >
                        <Text style={[styles.chipPillTxt, active && styles.chipPillTxtActive]}>
                          {opt.label}
                        </Text>
                      </BouncyButton>
                    );
                  })}
                </ScrollView>
              </>
            ) : null}
          </View>

          <View style={styles.insetDivider} />
          <BouncyButton
            bounciness="gentle"
            activeOpacity={0.78}
            style={styles.navRow}
            disabled={passkeyBusy}
            onPress={handlePasskeyPress}
          >
            <View style={[styles.iosBadge, { backgroundColor: '#38BDF8' }]}>
              <Ionicons name="finger-print" size={16} color="#FFFFFF" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.settingLabel}>Liên kết Passkey / Face ID (Apple ID)</Text>
              <Text style={styles.settingDesc}>
                {passkeyLinked
                  ? `Đã liên kết (${passkeyCount} khóa truy cập) • Dùng đăng nhập nhanh không cần mật khẩu`
                  : 'Chưa liên kết • Chạm để liên kết với iCloud Keychain trên Apple ID'}
              </Text>
            </View>
            {passkeyBusy ? (
              <ActivityIndicator size="small" color="#38BDF8" />
            ) : (
              <Feather name="chevron-right" size={17} color="rgba(255,255,255,0.38)" />
            )}
          </BouncyButton>

          <View style={styles.insetDivider} />
          <BouncyButton
            bounciness="gentle"
            activeOpacity={0.78}
            style={styles.navRow}
            onPress={() => {
              Haptics.selectionAsync();
              onOpenCast();
            }}
          >
            <View style={[styles.iosBadge, { backgroundColor: '#00C7BE' }]}>
              <Ionicons name="tv" size={15} color="#FFFFFF" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.settingLabel}>Chiếu lên TV (DVA Cast)</Text>
              <Text style={styles.settingDesc}>Quét mã QR để điều khiển trên màn hình TV</Text>
            </View>
            <Feather name="chevron-right" size={17} color="rgba(255,255,255,0.38)" />
          </BouncyButton>

          <View style={styles.insetDivider} />
          <View style={styles.groupedColumnRow}>
            <View style={styles.proxyHeaderRow}>
              <View style={[styles.iosBadge, { backgroundColor: '#0A84FF' }]}>
                <Ionicons name="globe" size={16} color="#FFFFFF" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.settingLabel}>Kết nối Proxy</Text>
                <Text style={styles.settingDesc}>Tự động tắt mỗi khi thoát ứng dụng</Text>
              </View>
              <Switch
                value={proxyCfg.enabled}
                onValueChange={handleToggleProxy}
                disabled={applyingProxy}
                trackColor={{ false: 'rgba(255,255,255,0.2)', true: COLORS.accent }}
                thumbColor="#FFFFFF"
              />
            </View>

            {!proxyCfg.enabled ? (
              <BouncyButton
                bounciness="gentle"
                activeOpacity={0.78}
                style={styles.proxySubToggleRow}
                onPress={() => {
                  Haptics.selectionAsync();
                  setProxyConfigOpen((v) => !v);
                }}
              >
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text style={styles.proxySubToggleTitle}>Cấu hình máy chủ Proxy</Text>
                  <Text style={styles.proxySubToggleSummary} numberOfLines={1}>
                    {proxyConfigSummary}
                  </Text>
                </View>
                <Ionicons
                  name={proxyConfigOpen ? 'chevron-up' : 'chevron-down'}
                  size={16}
                  color="rgba(255,255,255,0.52)"
                />
              </BouncyButton>
            ) : null}

            <LiquidCollapsiblePanel
              expanded={proxyConfigOpen || proxyCfg.enabled}
              keepMounted={false}
              innerStyle={styles.inlineSubPanelWrap}
            >
              {!nativeProxyReady ? (
                  <View style={styles.proxyNoticeBanner}>
                    <Ionicons name="information-circle-outline" size={16} color="#FDE68A" />
                    <Text style={styles.proxyNoticeTxt}>
                      Cần cài đặt bản ứng dụng iOS mới nhất để bật kết nối Proxy trực tiếp trên iPhone.
                    </Text>
                  </View>
                ) : null}

                <View style={styles.proxyModeRow}>
                  <BouncyButton
                    style={[
                      styles.segmentOption,
                      proxyCfg.mode === 'preset' && styles.segmentOptionActive,
                    ]}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setProxyStatusMsg(null);
                      void applyProxyOverride({ mode: 'preset' });
                    }}
                  >
                    <Text
                      style={[
                        styles.segmentOptionTxt,
                        proxyCfg.mode === 'preset' && styles.segmentOptionTxtActive,
                      ]}
                    >
                      Máy chủ sẵn có
                    </Text>
                  </BouncyButton>
                  <BouncyButton
                    style={[
                      styles.segmentOption,
                      proxyCfg.mode === 'custom' && styles.segmentOptionActive,
                    ]}
                    onPress={async () => {
                      Haptics.selectionAsync();
                      setProxyStatusMsg(null);
                      const validCustom = Boolean(
                        normalizeCustomProxyInput(proxyCfg.customHost, proxyCfg.customPort)
                      );
                      if (proxyCfg.enabled && validCustom) {
                        await applyProxyOverride({ mode: 'custom' });
                      } else {
                        if (proxyCfg.enabled && !validCustom) {
                          await disableProxyAsync().catch(() => {});
                        }
                        setProxyConfig({ mode: 'custom', enabled: false });
                      }
                    }}
                  >
                    <Text
                      style={[
                        styles.segmentOptionTxt,
                        proxyCfg.mode === 'custom' && styles.segmentOptionTxtActive,
                      ]}
                    >
                      Proxy tự cấu hình
                    </Text>
                  </BouncyButton>

                  <BouncyButton
                    style={styles.reloadProxyIconBtn}
                    onPress={() => handleReloadPresets(true)}
                    disabled={reloadingPresets || applyingProxy}
                    activeOpacity={0.78}
                  >
                    {reloadingPresets ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Ionicons name="refresh" size={16} color="#FFFFFF" />
                    )}
                  </BouncyButton>
                </View>

                {proxyCfg.mode === 'preset' ? (
                  <View style={styles.presetList}>
                    {proxyPresets.length === 0 ? (
                      <View style={styles.presetEmptyBox}>
                        <Text style={styles.presetEmptyTxt}>
                          Chưa có máy chủ sẵn có nào. Nhấn làm mới hoặc chọn Proxy tự cấu hình.
                        </Text>
                      </View>
                    ) : (
                      proxyPresets.map((preset) => {
                        const selected = proxyCfg.presetId === preset.id;
                        const probe = presetProbeMap[preset.id];
                        return (
                          <BouncyButton
                            key={preset.id}
                            bounciness="gentle"
                            activeOpacity={0.85}
                            style={[styles.presetCard, selected && styles.presetCardActive]}
                            onPress={() => {
                              Haptics.selectionAsync();
                              setProxyStatusMsg(null);
                              void applyProxyOverride({
                                mode: 'preset',
                                presetId: preset.id,
                                presetName: preset.name,
                              });
                            }}
                          >
                            <View style={{ flex: 1, paddingRight: 8 }}>
                              <Text style={styles.presetName} numberOfLines={1}>
                                {preset.name}
                              </Text>
                              <Text style={styles.presetRegion} numberOfLines={1}>
                                {preset.region}
                              </Text>
                            </View>
                            <View style={styles.presetRightWrap}>
                              {probe ? (
                                <View
                                  style={[
                                    styles.presetLatencyPill,
                                    probe.status === 'testing'
                                      ? styles.presetLatencyTesting
                                      : probe.status === 'ok'
                                      ? styles.presetLatencyOk
                                      : probe.status === 'timeout'
                                      ? styles.presetLatencyTimeout
                                      : styles.presetLatencyErr,
                                  ]}
                                >
                                  {probe.status === 'testing' ? (
                                    <>
                                      <ActivityIndicator
                                        size="small"
                                        color="#93C5FD"
                                        style={styles.presetLatencySpinner}
                                      />
                                      <Text style={[styles.presetLatencyTxt, { color: '#BFDBFE' }]}>
                                        Đang đo
                                      </Text>
                                    </>
                                  ) : probe.status === 'ok' ? (
                                    <>
                                      <View
                                        style={[
                                          styles.presetLatencyDot,
                                          { backgroundColor: '#30D158' },
                                        ]}
                                      />
                                      <Text style={[styles.presetLatencyTxt, { color: '#4ADE80' }]}>
                                        {probe.latencyMs} ms
                                      </Text>
                                    </>
                                  ) : probe.status === 'timeout' ? (
                                    <>
                                      <View
                                        style={[
                                          styles.presetLatencyDot,
                                          { backgroundColor: '#F59E0B' },
                                        ]}
                                      />
                                      <Text style={[styles.presetLatencyTxt, { color: '#FDE68A' }]}>
                                        Quá 3s
                                      </Text>
                                    </>
                                  ) : (
                                    <>
                                      <View
                                        style={[
                                          styles.presetLatencyDot,
                                          { backgroundColor: '#EF4444' },
                                        ]}
                                      />
                                      <Text style={[styles.presetLatencyTxt, { color: '#FCA5A5' }]}>
                                        Lỗi
                                      </Text>
                                    </>
                                  )}
                                </View>
                              ) : null}
                              <Ionicons
                                name={selected ? 'checkmark-circle' : 'ellipse-outline'}
                                size={20}
                                color={selected ? COLORS.accent : COLORS.muted}
                              />
                            </View>
                          </BouncyButton>
                        );
                      })
                    )}
                  </View>
                ) : (
                  <View style={styles.customProxyForm}>
                    <View style={styles.customRowPair}>
                      <View style={{ flex: 2 }}>
                        <Text style={styles.inputLabel}>Địa chỉ IP / Host</Text>
                        <TextInput
                          style={styles.proxyInput}
                          value={proxyCfg.customHost}
                          onChangeText={(txt) =>
                            setProxyConfig({ customHost: txt.trim(), enabled: false })
                          }
                          placeholder="Ví dụ: 203.0.113.10"
                          placeholderTextColor="rgba(255,255,255,0.36)"
                          autoCapitalize="none"
                          autoCorrect={false}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.inputLabel}>Cổng (Port)</Text>
                        <TextInput
                          style={styles.proxyInput}
                          value={proxyCfg.customPort}
                          onChangeText={(txt) =>
                            setProxyConfig({
                              customPort: txt.replace(/[^0-9]/g, ''),
                              enabled: false,
                            })
                          }
                          placeholder="8080"
                          placeholderTextColor="rgba(255,255,255,0.36)"
                          keyboardType="number-pad"
                          maxLength={5}
                        />
                      </View>
                    </View>

                    <View style={styles.customRowPair}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.inputLabel}>Tài khoản (TK)</Text>
                        <TextInput
                          style={styles.proxyInput}
                          value={proxyCfg.customUsername}
                          onChangeText={(txt) =>
                            setProxyConfig({ customUsername: txt, enabled: false })
                          }
                          placeholder="Không bắt buộc"
                          placeholderTextColor="rgba(255,255,255,0.36)"
                          autoCapitalize="none"
                          autoCorrect={false}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.inputLabel}>Mật khẩu (MK)</Text>
                        <View style={styles.passwordInputWrap}>
                          <TextInput
                            style={styles.passwordInputField}
                            value={proxyCfg.customPassword}
                            onChangeText={(txt) =>
                              setProxyConfig({ customPassword: txt, enabled: false })
                            }
                            placeholder="Không bắt buộc"
                            placeholderTextColor="rgba(255,255,255,0.36)"
                            secureTextEntry={!showProxyPass}
                            autoCapitalize="none"
                            autoCorrect={false}
                          />
                          <BouncyButton
                            onPress={() => setShowProxyPass((v) => !v)}
                            hitSlop={8}
                            style={{ paddingLeft: 6 }}
                          >
                            <Ionicons
                              name={showProxyPass ? 'eye-outline' : 'eye-off-outline'}
                              size={17}
                              color={COLORS.muted}
                            />
                          </BouncyButton>
                        </View>
                      </View>
                    </View>
                  </View>
                )}

                <View style={styles.proxyFooterRow}>
                  <BouncyButton
                    bounciness="gentle"
                    style={styles.testProxyBtn}
                    onPress={handleTestProxyConnection}
                    disabled={testingProxy}
                  >
                    {testingProxy ? (
                      <>
                        <ActivityIndicator size="small" color="#FFFFFF" />
                        <Text style={styles.testProxyBtnTxt}>Đang kiểm tra...</Text>
                      </>
                    ) : (
                      <>
                        <Ionicons name="pulse-outline" size={16} color="#FFFFFF" />
                        <Text style={styles.testProxyBtnTxt}>Kiểm tra kết nối</Text>
                      </>
                    )}
                  </BouncyButton>

                  {proxyStatusMsg ? (
                    <View
                      style={[
                        styles.proxyStatusPill,
                        proxyStatusMsg.ok ? styles.proxyStatusOk : styles.proxyStatusErr,
                      ]}
                    >
                      <Ionicons
                        name={proxyStatusMsg.ok ? 'checkmark-circle' : 'alert-circle'}
                        size={14}
                        color={proxyStatusMsg.ok ? '#30D158' : '#FCA5A5'}
                      />
                      <Text
                        style={[
                          styles.proxyStatusTxt,
                          { color: proxyStatusMsg.ok ? '#D8FFE2' : '#FECACA' },
                        ]}
                        numberOfLines={2}
                      >
                        {proxyStatusMsg.text}
                      </Text>
                    </View>
                  ) : null}
                </View>
            </LiquidCollapsiblePanel>
          </View>
        </GlassSurface>

        {/* Section 4: App & Updates */}
        <Text
          style={styles.sectionHeader}
          onLayout={(e) => handleSectionHeaderLayout('app', e.nativeEvent.layout.y)}
        >
          ỨNG DỤNG &amp; CẬP NHẬT
        </Text>
        <GlassSurface variant="liquid" radius={40} intensity={28} style={styles.insetGroup}>

          <View style={styles.navRow}>
            <View style={[styles.iosBadge, { backgroundColor: '#5856D6' }]}>
              <Ionicons name="cloud-download" size={15} color="#FFFFFF" />
            </View>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={styles.settingLabel}>Phiên bản &amp; Cập nhật</Text>
              <Text style={styles.settingDesc}>
                Phiên bản v{APP_VERSION} • Phát hành {APP_RELEASE_DATE}
              </Text>
            </View>
            <BouncyButton
              style={styles.updateCheckBtn}
              onPress={handleCheckUpdate}
              disabled={checkingUpdate}
            >
              {checkingUpdate ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.updateCheckTxt}>Kiểm tra</Text>
              )}
            </BouncyButton>
          </View>

          <View style={styles.insetDivider} />
          <BouncyButton
            bounciness="gentle"
            activeOpacity={0.78}
            style={styles.navRow}
            onPress={() => {
              Haptics.selectionAsync();
              const next = !changelogOpen;
              setChangelogOpen(next);
              if (next && (!changelogHistory || changelogHistory.length === 0)) {
                void preloadChangelogHistory();
              }
            }}
          >
            <View style={[styles.iosBadge, { backgroundColor: '#FF2D55' }]}>
              <Ionicons name="sparkles" size={15} color="#FFFFFF" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.settingLabel}>Có gì mới</Text>
              <Text style={styles.settingDesc}>Chi tiết tính năng trong các bản phát hành</Text>
            </View>
            <Ionicons
              name={changelogOpen ? 'chevron-up' : 'chevron-down'}
              size={17}
              color="rgba(255,255,255,0.42)"
            />
          </BouncyButton>

          <LiquidCollapsiblePanel expanded={changelogOpen} keepMounted={false}>
            <View style={styles.changelogWrap}>
              {loadingChangelog && (!changelogHistory || changelogHistory.length === 0) ? (
                <View style={styles.changelogLoadingRow}>
                  <ActivityIndicator size="small" color="rgba(255,255,255,0.72)" />
                  <Text style={styles.historyLine}>Đang tải thông tin cập nhật...</Text>
                </View>
              ) : (
                (changelogHistory && changelogHistory.length > 0
                  ? changelogHistory
                  : Array.isArray(manifest?.history) && manifest.history.length > 0
                    ? manifest.history
                    : [
                        {
                          versionCode: APP_VERSION_CODE,
                          versionName: APP_VERSION,
                          date: APP_RELEASE_DATE,
                          title: 'Phiên bản hiện tại',
                          changes: [
                            'Không thể tải đầy đủ lịch sử bản cập nhật từ máy chủ. Vui lòng kiểm tra kết nối mạng và mở lại mục này.',
                          ],
                        },
                      ]
                ).map((h: any, hIdx: number) => {
                  const changeLines: string[] = Array.isArray(h?.changes)
                    ? h.changes.filter((c: unknown) => typeof c === 'string' && c.trim().length > 0)
                    : typeof h?.changelog === 'string' && h.changelog.trim()
                      ? [h.changelog.trim()]
                      : typeof h?.notes === 'string' && h.notes.trim()
                        ? [h.notes.trim()]
                        : [];
                  const verTitle = h?.title || h?.date || h?.releaseDate || 'Bản cập nhật';
                  return (
                    <View key={`${h?.versionCode ?? hIdx}_${hIdx}`} style={styles.historyBox}>
                      <Text style={styles.historyTitle}>
                        v{h?.versionName || APP_VERSION} — {verTitle}
                      </Text>
                      {changeLines.map((c, idx) => (
                        <Text key={idx} style={styles.historyLine}>
                          • {c}
                        </Text>
                      ))}
                    </View>
                  );
                })
              )}
            </View>
          </LiquidCollapsiblePanel>

          <View style={styles.insetDivider} />
          <BouncyButton
            bounciness="gentle"
            activeOpacity={0.78}
            style={styles.navRow}
            onPress={() => {
              Haptics.selectionAsync();
              setResetModalOpen(true);
            }}
          >
            <View style={[styles.iosBadge, { backgroundColor: '#FF9F0A' }]}>
              <Ionicons name="refresh-circle" size={17} color="#FFFFFF" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.settingLabel}>Đặt lại ứng dụng Đặng Việt Anh</Text>
              <Text style={styles.settingDesc}>
                Dọn sạch bộ nhớ đệm, làm mới phụ đề ngoại tuyến • Giữ nguyên đăng nhập
              </Text>
            </View>
            <Feather name="chevron-right" size={17} color="rgba(255,255,255,0.38)" />
          </BouncyButton>
        </GlassSurface>

        {/* Sign Out Action Card */}
        <GlassSurface variant="liquid" radius={40} intensity={28} style={styles.logoutCardShell}>
          <BouncyButton bounciness="gentle" activeOpacity={0.82} style={styles.logoutCard} onPress={handleLogout}>
            <Ionicons name="log-out-outline" size={19} color="#FF6B6B" />
            <Text style={styles.logoutTxt}>Đăng xuất tài khoản</Text>
          </BouncyButton>
        </GlassSurface>
      </ScrollView>

      <AppUpdateModal
        visible={directUpdateOpen}
        manifest={manifest}
        directPageUrl={directPageUrl}
        canDirectInstall
        onDismiss={() => {
          setDirectUpdateOpen(false);
          if (manifest) {
            syncDeferredUpdateNotificationReminder({
              enabled: true,
              versionName: manifest.versionName,
              changelog: manifest.changelog,
              url: getDirectInstallFallbackUrl(manifest, directPageUrl),
            });
          }
        }}
      />

      <AppResetModal
        visible={resetModalOpen}
        offlineCount={offlineItems.length}
        offlineBytes={totalBytes}
        accountName={user?.name || user?.email || undefined}
        onClose={() => setResetModalOpen(false)}
        onResetCompleted={() => {
          setProxyStatusMsg(null);
          loadOfflineDownloads()
            .then(setOfflineItems)
            .catch(() => {});
          FileSystem.getFreeDiskStorageAsync()
            .then((freeBytes) => {
              if (typeof freeBytes === 'number' && Number.isFinite(freeBytes) && freeBytes >= 0) {
                setFreeDiskBytes(freeBytes);
              }
            })
            .catch(() => {});
        }}
      />
    </Animated.View>
  );
}

function LiquidCollapsiblePanel({
  expanded,
  innerStyle,
  children,
}: {
  expanded: boolean;
  keepMounted?: boolean;
  outerStyle?: StyleProp<ViewStyle>;
  innerStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const [rendered, setRendered] = useState<boolean>(expanded);
  const [settledOpen, setSettledOpen] = useState<boolean>(expanded);
  const [measuredHeight, setMeasuredHeight] = useState<number>(0);

  const progress = useRef(new Animated.Value(expanded ? 1 : 0)).current;
  const contentHeightRef = useRef<number>(0);
  const expandedRef = useRef<boolean>(expanded);
  const animStateRef = useRef<
    'closed' | 'pending_open' | 'animating_open' | 'open' | 'animating_close'
  >(expanded ? 'open' : 'closed');
  const activeAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const pendingExpandRafRef = useRef<number | null>(null);
  const pendingCollapseRafRef = useRef<number | null>(null);

  expandedRef.current = expanded;

  const clearPendingRafs = useCallback(() => {
    if (pendingExpandRafRef.current !== null) {
      cancelAnimationFrame(pendingExpandRafRef.current);
      pendingExpandRafRef.current = null;
    }
    if (pendingCollapseRafRef.current !== null) {
      cancelAnimationFrame(pendingCollapseRafRef.current);
      pendingCollapseRafRef.current = null;
    }
  }, []);

  const stopAnim = useCallback(() => {
    clearPendingRafs();
    if (activeAnimRef.current) {
      activeAnimRef.current.stop();
      activeAnimRef.current = null;
    }
    progress.stopAnimation();
  }, [clearPendingRafs, progress]);

  const startExpandFromHeight = useCallback(() => {
    if (activeAnimRef.current) {
      activeAnimRef.current.stop();
      activeAnimRef.current = null;
    }
    progress.stopAnimation();
    setSettledOpen(false);
    animStateRef.current = 'animating_open';
    const anim = Animated.timing(progress, {
      toValue: 1,
      duration: 680,
      easing: Easing.bezier(0.22, 0.85, 0.32, 1),
      useNativeDriver: false,
    });
    activeAnimRef.current = anim;
    anim.start(({ finished }) => {
      activeAnimRef.current = null;
      if (finished && expandedRef.current) {
        animStateRef.current = 'open';
        setSettledOpen(true);
      }
    });
  }, [progress]);

  const startCollapse = useCallback(() => {
    if (activeAnimRef.current) {
      activeAnimRef.current.stop();
      activeAnimRef.current = null;
    }
    progress.stopAnimation();
    animStateRef.current = 'animating_close';
    const anim = Animated.timing(progress, {
      toValue: 0,
      duration: 520,
      easing: Easing.inOut(Easing.cubic),
      useNativeDriver: false,
    });
    activeAnimRef.current = anim;
    anim.start(({ finished }) => {
      activeAnimRef.current = null;
      if (finished && !expandedRef.current) {
        animStateRef.current = 'closed';
        setRendered(false);
      }
    });
  }, [progress]);

  useEffect(() => {
    if (expanded) {
      if (
        animStateRef.current === 'open' ||
        animStateRef.current === 'animating_open' ||
        animStateRef.current === 'pending_open'
      ) {
        return;
      }
      const wasClosed = animStateRef.current === 'closed';
      stopAnim();
      if (wasClosed) {
        progress.setValue(0);
      }
      setRendered(true);
      setSettledOpen(false);
      animStateRef.current = 'pending_open';
      return;
    }

    if (animStateRef.current === 'closed' || animStateRef.current === 'animating_close') {
      return;
    }
    stopAnim();
    setSettledOpen(false);
    animStateRef.current = 'animating_close';
    pendingCollapseRafRef.current = requestAnimationFrame(() => {
      pendingCollapseRafRef.current = null;
      if (!expandedRef.current) {
        startCollapse();
      }
    });
  }, [expanded, progress, startCollapse, stopAnim]);

  useEffect(() => {
    if (
      !rendered ||
      !expanded ||
      measuredHeight <= 0 ||
      animStateRef.current !== 'pending_open'
    ) {
      return;
    }
    if (pendingExpandRafRef.current !== null) {
      cancelAnimationFrame(pendingExpandRafRef.current);
    }
    pendingExpandRafRef.current = requestAnimationFrame(() => {
      pendingExpandRafRef.current = null;
      if (expandedRef.current && animStateRef.current === 'pending_open') {
        startExpandFromHeight();
      }
    });
  }, [rendered, expanded, measuredHeight, startExpandFromHeight]);

  useEffect(() => {
    return () => {
      stopAnim();
    };
  }, [stopAnim]);

  const handleMeasureLayout = useCallback((e: LayoutChangeEvent) => {
    const h = Math.ceil(e.nativeEvent.layout.height);
    if (h <= 0) return;
    if (Math.abs(h - contentHeightRef.current) > 1) {
      contentHeightRef.current = h;
      setMeasuredHeight(h);
    }
  }, []);

  if (!rendered) {
    return null;
  }

  const isSettledOpen = settledOpen && expanded;
  const animatedHeight = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, Math.max(1, measuredHeight)],
  });
  const contentOpacity = progress.interpolate({
    inputRange: [0, 0.18, 1],
    outputRange: [0.35, 0.88, 1],
  });
  const curtainOpacity = progress.interpolate({
    inputRange: [0, 0.08, 0.82, 1],
    outputRange: [0, 1, 0.9, 0],
  });

  return (
    <Animated.View
      pointerEvents={expanded ? 'auto' : 'none'}
      style={[
        styles.collapsibleRevealClip,
        isSettledOpen ? null : { height: animatedHeight },
      ]}
    >
      <Animated.View
        onLayout={handleMeasureLayout}
        style={[
          !isSettledOpen && styles.collapsibleInnerAbsolute,
          innerStyle,
          { opacity: contentOpacity },
        ]}
      >
        {children}
      </Animated.View>

      {!isSettledOpen ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.collapsibleBottomCurtain, { opacity: curtainOpacity }]}
        >
          <LinearGradient
            colors={[
              'rgba(10, 12, 18, 0)',
              'rgba(10, 12, 18, 0.56)',
              'rgba(10, 12, 18, 0.94)',
            ]}
            locations={[0, 0.48, 1]}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

function CollapsibleSettingsGroup({
  icon,
  badgeColor,
  title,
  summary,
  expanded,
  onToggle,
  children,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  badgeColor: string;
  title: string;
  summary: string;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const chevronAnim = useRef(new Animated.Value(expanded ? 1 : 0)).current;

  useEffect(() => {
    chevronAnim.stopAnimation();
    if (expanded) {
      Animated.timing(chevronAnim, {
        toValue: 1,
        duration: 560,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    } else {
      Animated.timing(chevronAnim, {
        toValue: 0,
        duration: 460,
        easing: Easing.inOut(Easing.cubic),
        useNativeDriver: true,
      }).start();
    }
  }, [expanded, chevronAnim]);

  const chevronRotate = chevronAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '180deg'],
  });

  return (
    <View>
      <BouncyButton
        bounciness="gentle"
        activeOpacity={0.78}
        style={styles.navRow}
        onPress={() => {
          Haptics.selectionAsync();
          onToggle();
        }}
      >
        <View style={[styles.iosBadge, { backgroundColor: badgeColor }]}>
          <Ionicons name={icon} size={15} color="#FFFFFF" />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.settingLabel}>{title}</Text>
          <Text style={styles.settingDesc} numberOfLines={1}>
            {summary}
          </Text>
        </View>
        <Animated.View style={{ transform: [{ rotate: chevronRotate }] }}>
          <Ionicons
            name="chevron-down"
            size={17}
            color="rgba(255,255,255,0.48)"
          />
        </Animated.View>
      </BouncyButton>

      <LiquidCollapsiblePanel expanded={expanded} keepMounted innerStyle={styles.collapsibleInnerPad}>
        <View style={styles.collapsibleInnerWrap}>{children}</View>
      </LiquidCollapsiblePanel>
    </View>
  );
}

function IosSwitchRow({
  icon,
  badgeColor,
  label,
  desc,
  value,
  onChange,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  badgeColor: string;
  label: string;
  desc: string;
  value: boolean;
  onChange: (val: boolean) => void;
}) {
  return (
    <View style={styles.switchRow}>
      <View style={[styles.iosBadge, { backgroundColor: badgeColor }]}>
        <Ionicons name={icon} size={15} color="#FFFFFF" />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.settingLabel}>{label}</Text>
        <Text style={styles.settingDesc}>{desc}</Text>
      </View>
      <Switch
        value={value}
        onValueChange={(v) => {
          Haptics.selectionAsync();
          onChange(v);
        }}
        trackColor={{ false: 'rgba(255,255,255,0.2)', true: COLORS.accent }}
        thumbColor="#FFFFFF"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  overlayRoot: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 550,
    backgroundColor: COLORS.bg,
  },
  navBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  navBackBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  navTitleCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  navTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: -0.2,
    textAlign: 'center',
  },
  collapsibleRevealClip: {
    position: 'relative',
    overflow: 'hidden',
  },
  collapsibleInnerAbsolute: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  collapsibleBottomCurtain: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 76,
  },
  collapsibleInnerPad: {
    overflow: 'visible',
  },
  inlineSubPanelWrap: {
    gap: 10,
    paddingTop: 4,
    overflow: 'visible',
  },
  collapsibleInnerWrap: {
    backgroundColor: 'rgba(255, 255, 255, 0.045)',
    borderRadius: 26,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    marginHorizontal: 12,
    marginTop: 8,
    marginBottom: 10,
    overflow: 'hidden',
  },
  faceIdSubHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginLeft: 42,
    gap: 8,
  },
  faceIdSubLabel: {
    color: 'rgba(255,255,255,0.68)',
    fontSize: 12.5,
    fontWeight: '600',
  },
  proxySubToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginLeft: 42,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.055)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  proxySubToggleTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  proxySubToggleSummary: {
    color: 'rgba(255,255,255,0.52)',
    fontSize: 11.5,
    marginTop: 1,
  },
  navRightSpacer: {
    width: 36,
  },
  container: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  profileCard: {
    paddingVertical: 18,
    paddingHorizontal: 20,
    marginBottom: 16,
  },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  avatarRing: {
    width: 64,
    height: 64,
    borderRadius: 32,
    padding: 2,
    borderWidth: 2,
    borderColor: COLORS.accent,
  },
  avatar: {
    width: '100%',
    height: '100%',
    borderRadius: 28,
    backgroundColor: COLORS.cardPlaceholder,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  userName: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  verifiedBadge: {
    width: 17,
    height: 17,
    borderRadius: 8.5,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  userEmail: {
    color: 'rgba(255,255,255,0.62)',
    fontSize: 12.5,
    marginTop: 2,
  },
  tierPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 5,
  },
  tierText: {
    color: COLORS.accentGold,
    fontSize: 12,
    fontWeight: '700',
  },
  sectionHeader: {
    color: 'rgba(255,255,255,0.52)',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginLeft: 12,
    marginBottom: 7,
    marginTop: 4,
  },
  insetGroup: {
    borderRadius: 40,
    paddingVertical: 10,
    paddingHorizontal: 4,
    marginBottom: 18,
  },
  insetDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255,255,255,0.1)',
    marginLeft: 56,
  },
  iosBadge: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 12,
  },
  switchRowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
  },
  groupedColumnRow: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  rowHeaderTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  storageTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  settingLabel: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '600',
  },
  settingDesc: {
    color: 'rgba(255,255,255,0.52)',
    fontSize: 12,
    marginTop: 1.5,
  },
  rightValuePill: {
    color: '#93C5FD',
    fontSize: 12.5,
    fontWeight: '700',
    backgroundColor: 'rgba(59, 130, 246, 0.16)',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 99,
    overflow: 'hidden',
  },
  rightValuePillWarning: {
    color: '#FDE68A',
    backgroundColor: 'rgba(245, 158, 11, 0.24)',
  },
  storageWarningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginLeft: 42,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.35)',
  },
  storageWarningTxt: {
    flex: 1,
    color: '#FDE68A',
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
  },
  cleanPillBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: 'rgba(255, 69, 58, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(255, 69, 58, 0.35)',
  },
  cleanPillTxt: {
    color: '#FCA5A5',
    fontSize: 12,
    fontWeight: '700',
  },
  storageTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.12)',
    overflow: 'hidden',
    marginLeft: 42,
  },
  storageFill: {
    height: '100%',
    borderRadius: 3,
  },
  segmentedControlRow: {
    flexDirection: 'row',
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderRadius: 12,
    padding: 3,
    gap: 4,
    marginLeft: 42,
  },
  segmentOption: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentOptionActive: {
    backgroundColor: COLORS.accent,
  },
  segmentOptionTxt: {
    color: 'rgba(255,255,255,0.68)',
    fontSize: 12.5,
    fontWeight: '600',
  },
  segmentOptionTxtActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  horizontalChipsScroll: {
    gap: 7,
    paddingLeft: 42,
    paddingRight: 4,
  },
  chipPill: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  chipPillActive: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  chipPillTxt: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: 12.5,
    fontWeight: '600',
  },
  chipPillTxtActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  offlineStepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 12,
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  offlineStepBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  offlineStepBtnDisabled: {
    opacity: 0.36,
  },
  offlineStepVal: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
    minWidth: 22,
    textAlign: 'center',
  },
  proxyHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  proxyNoticeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginLeft: 42,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(253, 230, 138, 0.3)',
  },
  proxyNoticeTxt: {
    flex: 1,
    color: '#FDE68A',
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
  },
  proxyModeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginLeft: 42,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderRadius: 12,
    padding: 3,
  },
  reloadProxyIconBtn: {
    width: 32,
    height: 32,
    borderRadius: 9,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetList: {
    marginLeft: 42,
    gap: 8,
  },
  presetEmptyBox: {
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
  },
  presetEmptyTxt: {
    color: COLORS.muted,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 17,
  },
  presetCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.09)',
  },
  presetCardActive: {
    backgroundColor: 'rgba(229, 9, 20, 0.14)',
    borderColor: 'rgba(229, 9, 20, 0.65)',
  },
  presetName: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  presetRegion: {
    color: COLORS.muted,
    fontSize: 11.5,
    marginTop: 2,
  },
  presetRightWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  presetLatencyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  presetLatencyTesting: {
    backgroundColor: 'rgba(59, 130, 246, 0.14)',
    borderColor: 'rgba(147, 197, 253, 0.28)',
  },
  presetLatencyOk: {
    backgroundColor: 'rgba(48, 209, 88, 0.14)',
    borderColor: 'rgba(48, 209, 88, 0.35)',
  },
  presetLatencyTimeout: {
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    borderColor: 'rgba(253, 230, 138, 0.32)',
  },
  presetLatencyErr: {
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    borderColor: 'rgba(239, 68, 68, 0.35)',
  },
  presetLatencyDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  presetLatencySpinner: {
    transform: [{ scale: 0.7 }],
    marginVertical: -2,
    marginHorizontal: -2,
  },
  presetLatencyTxt: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  customProxyForm: {
    marginLeft: 42,
    gap: 10,
  },
  customRowPair: {
    flexDirection: 'row',
    gap: 10,
  },
  inputLabel: {
    color: COLORS.textSecondary,
    fontSize: 11.5,
    fontWeight: '600',
    marginBottom: 4,
  },
  proxyInput: {
    height: 38,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    paddingHorizontal: 11,
    color: '#FFFFFF',
    fontSize: 13,
    letterSpacing: 0,
  },
  passwordInputWrap: {
    height: 38,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    paddingHorizontal: 11,
    flexDirection: 'row',
    alignItems: 'center',
  },
  passwordInputField: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13,
    paddingVertical: 0,
    letterSpacing: 0,
  },
  proxyFooterRow: {
    marginLeft: 42,
    gap: 8,
  },
  testProxyBtn: {
    height: 38,
    borderRadius: 11,
    backgroundColor: 'rgba(255, 255, 255, 0.11)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  testProxyBtnTxt: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  proxyStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 11,
    borderWidth: 1,
  },
  proxyStatusOk: {
    backgroundColor: 'rgba(48, 209, 88, 0.12)',
    borderColor: 'rgba(48, 209, 88, 0.35)',
  },
  proxyStatusErr: {
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    borderColor: 'rgba(239, 68, 68, 0.35)',
  },
  proxyStatusTxt: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
  },
  updateCheckBtn: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 99,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  updateCheckTxt: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  changelogWrap: {
    paddingHorizontal: 14,
    paddingBottom: 14,
    gap: 8,
  },
  changelogLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 6,
  },
  historyBox: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderRadius: 12,
    padding: 12,
    borderWidth: 0.5,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  historyTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 5,
  },
  historyLine: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: 12,
    lineHeight: 17.5,
  },
  logoutCardShell: {
    borderRadius: 40,
    marginTop: 4,
  },
  logoutCard: {
    height: 52,
    borderRadius: 40,
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  logoutTxt: {
    color: '#FF8A80',
    fontSize: 15,
    fontWeight: '700',
  },
});
