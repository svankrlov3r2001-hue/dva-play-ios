import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  Easing,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import {
  EdgeInsets,
  SafeAreaInsetsContext,
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { AmbientAppBackground } from './src/components/AmbientAppBackground';
import {
  AppAlertHost,
  showNetworkRequiredAlert,
  showUnavailableMovieAlert,
} from './src/components/AppAlertModal';
import { AppMenuBar, AppTabKey } from './src/components/AppMenuBar';
import { AppUpdateModal } from './src/components/AppUpdateModal';
import { GlassSurface } from './src/components/GlassSurface';
import { PreviewSheetModal } from './src/components/PreviewSheetModal';
import { SplashOverlay } from './src/components/SplashOverlay';
import {
  COLORS,
  SPLASH_MIN_DURATION_MS,
} from './src/constants/config';
import { AuthProvider, useAuth } from './src/context/AuthContext';
import { SettingsProvider, useSettings } from './src/context/SettingsContext';
import { AccountSettingsScreen } from './src/screens/AccountSettingsScreen';
import { ExploreScreen } from './src/screens/ExploreScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { LibraryScreen } from './src/screens/LibraryScreen';
import { LoginScreen } from './src/screens/LoginScreen';
import { MovieDetailScreen } from './src/screens/MovieDetailScreen';
import { OfflineMovieDetailScreen } from './src/screens/OfflineMovieDetailScreen';
import { PlayerLaunchParams, PlayerModal } from './src/screens/PlayerModal';
import { SearchScreen } from './src/screens/SearchScreen';
import { ShortsModal } from './src/screens/ShortsModal';
import { UnifiedQrCastModal, UnifiedQrTab } from './src/screens/UnifiedQrCastModal';
import {
  ActivePlaybackSession,
  clearActivePlaybackSession,
  loadActivePlaybackSession,
} from './src/services/activeSessionService';
import { checkAuthStatusApi, resolveStreamApi } from './src/services/api';
import {
  backfillMissingOfflineMovieMetas,
  enforceOfflineRetentionPolicy,
  findCompletedOfflineItem,
  flushPendingOfflineProgressToServer,
  getOfflineDownloadsSnapshot,
  getOfflineRootDir,
  loadOfflineDownloads,
  pauseDownloadsForWifiWait,
  pullOnlineProgressForOfflineItems,
  resumeBackgroundQueueIfNeeded,
  setOfflineRuntimePolicy,
  subscribeOfflineDownloads,
} from './src/services/downloadService';
import { ensureOfflineMediaServer } from './src/services/localMediaServer';
import {
  ensureImageCacheInitialized,
  setImageCacheAutoDeleteDays,
} from './src/services/imageCacheService';
import {
  ensurePageCacheInitialized,
  setPageCacheAutoDeleteDays,
  subscribePageCacheStats,
} from './src/services/pageCacheService';
import {
  initShortsPreloadService,
  triggerShortsPreloadEvaluation,
  updateShortsPreloadPolicy,
} from './src/services/shortsPreloadService';
import {
  getLastKnownOnline,
  probeConnectivity,
  startNetworkMonitor,
  subscribeConnectionType,
  subscribeNetworkStatus,
} from './src/services/networkService';
import {
  checkAndFetchOtaCombinedAsync,
  getDirectInstallFallbackUrl,
  runSilentBackgroundOtaSync,
} from './src/services/otaService';
import {
  consumePendingNotificationTap,
  pollMovieNotificationsNow,
  stopSmartPushReminders,
  syncDeferredUpdateNotificationReminder,
  syncMovieNotificationsConfig,
  syncSmartPushReminders,
} from './src/services/notificationService';
import {
  EpisodeItem,
  MovieItem,
  OfflineDownloadItem,
  VersionManifest,
} from './src/types/models';

type PlayerTransitionPhase = 'idle' | 'hiding' | 'rotating' | 'active' | 'closing';

function RootAppContent() {
  const insets = useSafeAreaInsets();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const winWidthRef = useRef(winWidth);
  const winHeightRef = useRef(winHeight);
  winWidthRef.current = winWidth;
  winHeightRef.current = winHeight;
  const portraitWidth = Math.min(winWidth, winHeight);
  const portraitHeight = Math.max(winWidth, winHeight);
  const [portraitInsets, setPortraitInsets] = useState<EdgeInsets>(insets);

  useEffect(() => {
    if (winWidth < winHeight) {
      setPortraitInsets((prev) =>
        prev.top === insets.top &&
        prev.bottom === insets.bottom &&
        prev.left === insets.left &&
        prev.right === insets.right
          ? prev
          : insets
      );
    }
  }, [winWidth, winHeight, insets]);

  const activePortraitInsets = winWidth < winHeight ? insets : portraitInsets;

  const { settings, loaded: settingsLoaded } = useSettings();
  const {
    user,
    bootstrapping,
    authTransition,
    isLocked,
    lockPromptVisible,
    lockSeq,
    unlockWithBiometrics,
    attemptAutoUnlockWithBiometrics,
    logout,
    refreshUser,
  } = useAuth();

  // Minimum 3s Startup Connection Splash state matching dva-play/src/main/splashManager.js
  const [splashVisible, setSplashVisible] = useState(true);
  const [splashDismissing, setSplashDismissing] = useState(false);
  const [splashMinDone, setSplashMinDone] = useState(false);
  const [serverReady, setServerReady] = useState(false);
  const [splashError, setSplashError] = useState(false);
  const [splashStatusText, setSplashStatusText] = useState('Đang kết nối...');
  const [offlineModeActive, setOfflineModeActive] = useState(false);
  const [isNetworkOffline, setIsNetworkOffline] = useState<boolean>(() => !getLastKnownOnline());
  const isNetworkOfflineRef = useRef(isNetworkOffline);
  isNetworkOfflineRef.current = isNetworkOffline;
  const wasNetworkOfflineRef = useRef(!getLastKnownOnline());
  const [networkRecoveryRev, setNetworkRecoveryRev] = useState(0);
  const [libraryForceOfflineSeq, setLibraryForceOfflineSeq] = useState(0);
  const [offlineItems, setOfflineItems] = useState<OfflineDownloadItem[]>([]);
  const offlineItemsRef = useRef<OfflineDownloadItem[]>([]);
  offlineItemsRef.current = offlineItems;
  const offlineModeActiveRef = useRef(false);
  offlineModeActiveRef.current = offlineModeActive;
  const [watchProgressRevision, setWatchProgressRevision] = useState(0);
  const bumpWatchProgressRevision = useCallback(() => {
    setWatchProgressRevision((v) => v + 1);
  }, []);
  const [biometricUnlockedEarly, setBiometricUnlockedEarly] = useState(false);
  const [pendingAutoResume, setPendingAutoResume] = useState<ActivePlaybackSession | null>(null);
  const [autoResumeChecked, setAutoResumeChecked] = useState(false);
  const autoResumeConsumedRef = useRef(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [activeTab, setActiveTab] = useState<AppTabKey>('home');
  const [accountOpen, setAccountOpen] = useState(false);
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [previewMovie, setPreviewMovie] = useState<MovieItem | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [detailInstant, setDetailInstant] = useState(false);
  const [offlineDetailId, setOfflineDetailId] = useState<number | null>(null);
  const [playerParams, setPlayerParams] = useState<PlayerLaunchParams | null>(null);
  const [playerPhase, setPlayerPhase] = useState<PlayerTransitionPhase>('idle');
  const playerPhaseRef = useRef<PlayerTransitionPhase>(playerPhase);
  playerPhaseRef.current = playerPhase;
  const [pipMinimized, setPipMinimized] = useState(false);
  const pipMinimizedRef = useRef(false);
  pipMinimizedRef.current = pipMinimized;
  const stopPipRef = useRef<(() => void) | null>(null);
  const splashVisibleRef = useRef(splashVisible);
  splashVisibleRef.current = splashVisible;
  const portraitOpacity = useRef(new Animated.Value(1)).current;
  const [portraitRevealingFromBlack, setPortraitRevealingFromBlack] = useState(false);
  const portraitRevealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queuedPlayerParamsRef = useRef<PlayerLaunchParams | null>(null);
  const pendingAfterRestoreRef = useRef<(() => void) | undefined>(undefined);
  const hidingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hidingRafRef = useRef<number | null>(null);
  const rotatingFallbackRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rotatingStableRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closingFallbackRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closingStableRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closingRafRef = useRef<number | null>(null);
  const [unifiedQrCastVisible, setUnifiedQrCastVisible] = useState(false);
  const [unifiedQrCastTab, setUnifiedQrCastTab] = useState<UnifiedQrTab>('login');
  const [shortsVisible, setShortsVisible] = useState(false);
  const [updateManifest, setUpdateManifest] = useState<VersionManifest | null>(null);
  const [updateDirectPageUrl, setUpdateDirectPageUrl] = useState<string | null>(null);
  const [updateCanDirectInstall, setUpdateCanDirectInstall] = useState(true);
  const [updateModalVisible, setUpdateModalVisible] = useState(false);
  const startupUpdateCheckedRef = useRef(false);
  const pendingUpdateAfterPlayerRef = useRef(false);
  const lastUpdateCheckAtRef = useRef(0);
  const [castMovie, setCastMovie] = useState<{
    videosId: number;
    streamCode: string;
    title: string;
  } | null>(null);

  const enterOfflineMode = useCallback(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    offlineModeActiveRef.current = true;
    setOfflineModeActive(true);
    setSplashError(false);
    setServerReady(true);
  }, []);

  const probeServerConnection = useCallback(async () => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    try {
      await checkAuthStatusApi();
      wasNetworkOfflineRef.current = false;
      setIsNetworkOffline(false);
      setSplashError(false);
      setSplashStatusText('Đang kết nối...');
      setServerReady(true);
    } catch {
      const reachable = await probeConnectivity(2000).catch(() => false);
      if (reachable) {
        wasNetworkOfflineRef.current = false;
        setIsNetworkOffline(false);
        setSplashError(false);
        setServerReady(true);
        return;
      }
      wasNetworkOfflineRef.current = true;
      setIsNetworkOffline(true);
      setSplashError(false);
      setServerReady(true);
    }
  }, []);

  useEffect(() => {
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    ensureImageCacheInitialized().catch(() => {});
    ensurePageCacheInitialized().catch(() => {});
    loadActivePlaybackSession()
      .then((s) => {
        setPendingAutoResume(s);
        setAutoResumeChecked(true);
      })
      .catch(() => {
        setAutoResumeChecked(true);
      });
    loadOfflineDownloads()
      .then((items) => {
        setOfflineItems(items);
        ensureOfflineMediaServer(getOfflineRootDir()).catch(() => {});
        return resumeBackgroundQueueIfNeeded();
      })
      .catch(() => {});
    const unsubDl = subscribeOfflineDownloads(setOfflineItems);
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        ensureOfflineMediaServer(getOfflineRootDir()).catch(() => {});
        resumeBackgroundQueueIfNeeded().catch(() => {});
      }
    });
    return () => {
      unsubDl();
      appStateSub.remove();
    };
  }, []);

  useEffect(() => {
    const stopMonitor = startNetworkMonitor(3500);
    const unsubNet = subscribeNetworkStatus((online) => {
      if (online) {
        const recovered = wasNetworkOfflineRef.current;
        wasNetworkOfflineRef.current = false;
        setIsNetworkOffline(false);
        ensureOfflineMediaServer(getOfflineRootDir()).catch(() => {});
        resumeBackgroundQueueIfNeeded(true).catch(() => {});
        triggerShortsPreloadEvaluation();
        if (recovered) {
          setNetworkRecoveryRev((v) => v + 1);
          refreshUser().catch(() => {});
          flushPendingOfflineProgressToServer()
            .then(() => pullOnlineProgressForOfflineItems())
            .catch(() => {});
        }
      } else {
        wasNetworkOfflineRef.current = true;
        setIsNetworkOffline(true);
      }
    });
    const unsubConn = subscribeConnectionType((kind) => {
      if (kind === 'cellular' && settings.wifiOnlyDownload) {
        void pauseDownloadsForWifiWait();
      } else if (kind === 'wifi' || kind === 'ethernet') {
        void resumeBackgroundQueueIfNeeded(true).catch(() => {});
      }
      triggerShortsPreloadEvaluation();
    });
    return () => {
      stopMonitor();
      unsubNet();
      unsubConn();
    };
  }, [refreshUser, settings.wifiOnlyDownload]);

  useEffect(() => {
    if (!settingsLoaded) return;
    const policy = {
      storageLimitGb: settings.offlineStorageLimitGb,
      autoDeleteEnabled: settings.offlineAutoDeleteEnabled,
      autoDeleteDays: settings.offlineAutoDeleteDays,
      antiStallEnabled: settings.offlineAntiStallEnabled,
      wifiOnlyDownload: settings.wifiOnlyDownload,
      throttleWhileWatching: settings.offlineThrottleWhileWatching,
      downloadNotifyEnabled: settings.offlineDownloadNotifyEnabled,
    };
    setOfflineRuntimePolicy(policy);
    enforceOfflineRetentionPolicy(policy).catch(() => {});
  }, [
    settingsLoaded,
    settings.offlineStorageLimitGb,
    settings.offlineAutoDeleteEnabled,
    settings.offlineAutoDeleteDays,
    settings.offlineAntiStallEnabled,
    settings.wifiOnlyDownload,
    settings.offlineThrottleWhileWatching,
    settings.offlineDownloadNotifyEnabled,
  ]);

  useEffect(() => {
    if (!settingsLoaded) return;
    void syncMovieNotificationsConfig(settings.movieNotificationsEnabled);
  }, [settingsLoaded, settings.movieNotificationsEnabled]);

  useEffect(() => {
    if (!settingsLoaded) return;
    const days = settings.imageCacheAutoDeleteDays || 14;
    void setImageCacheAutoDeleteDays(days);
    void setPageCacheAutoDeleteDays(days);
  }, [settingsLoaded, settings.imageCacheAutoDeleteDays]);

  useEffect(() => {
    if (!settingsLoaded) return;
    const policy = {
      enabled: settings.shortsPreloadEnabled !== false,
      preloadCount: settings.shortsPreloadCount || 10,
      limitGb: settings.shortsStorageLimitGb || 10,
      allowCellular: Boolean(settings.shortsAllowCellular),
    };
    const timer = setTimeout(() => {
      void initShortsPreloadService(policy);
      updateShortsPreloadPolicy(policy);
    }, 2500);
    return () => clearTimeout(timer);
  }, [
    settingsLoaded,
    settings.shortsPreloadEnabled,
    settings.shortsPreloadCount,
    settings.shortsStorageLimitGb,
    settings.shortsAllowCellular,
  ]);

  const checkAppUpdateOnEntry = useCallback(async (forceOpen = false) => {
    const now = Date.now();
    if (!forceOpen && now - lastUpdateCheckAtRef.current < 1500) return;
    lastUpdateCheckAtRef.current = now;
    try {
      const res = await checkAndFetchOtaCombinedAsync();
      if (!res.ipaAvailable || !res.manifest) {
        return;
      }
      setUpdateManifest(res.manifest);
      setUpdateDirectPageUrl(res.directPageUrl || null);
      setUpdateCanDirectInstall(Boolean(res.canDirectInstall && res.directInstallReady));
      if (playerPhaseRef.current === 'idle') {
        setUpdateModalVisible(true);
      } else {
        pendingUpdateAfterPlayerRef.current = true;
      }
    } catch {}
  }, []);

  const launchMovieOrRequireNetworkRef = useRef<
    ((nextParams: PlayerLaunchParams, allowAnyEpisodeFallback: boolean) => void) | null
  >(null);

  useEffect(() => {
    if (!user || isLocked) return;
    let wasBackground = false;
    const handleNotificationCheck = () => {
      const tap = consumePendingNotificationTap();
      if (tap) {
        if (tap.kind === 'update') {
          void checkAppUpdateOnEntry(true);
        } else if (tap.kind === 'smart_resume' && tap.videosId > 0) {
          setAccountOpen(false);
          setPreviewId(null);
          setOfflineDetailId(null);
          if (tap.streamCode && launchMovieOrRequireNetworkRef.current) {
            setDetailId(null);
            launchMovieOrRequireNetworkRef.current(
              {
                videosId: tap.videosId,
                streamCode: tap.streamCode,
                title: tap.title.replace(/^Tiếp tục xem\s*•\s*/i, ''),
                initialResumeSec: tap.resumeSec && tap.resumeSec > 0 ? tap.resumeSec : undefined,
              },
              true
            );
          } else {
            setDetailInstant(false);
            setDetailId(tap.videosId);
          }
        } else if (tap.videosId > 0) {
          setAccountOpen(false);
          setPreviewId(null);
          if (tap.kind === 'download') {
            setDetailId(null);
            setOfflineDetailId(tap.videosId);
          } else {
            setOfflineDetailId(null);
            setDetailInstant(false);
            setDetailId(tap.videosId);
          }
        }
      }
      if (settings.movieNotificationsEnabled && !offlineModeActiveRef.current) {
        void pollMovieNotificationsNow(false);
      }
    };
    handleNotificationCheck();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        wasBackground = true;
      } else if (state === 'active') {
        handleNotificationCheck();
        if (wasBackground && !offlineModeActiveRef.current && serverReady) {
          wasBackground = false;
          void checkAppUpdateOnEntry(false);
        }
        wasBackground = false;
      }
    });
    return () => {
      sub.remove();
    };
  }, [user, isLocked, serverReady, settings.movieNotificationsEnabled, checkAppUpdateOnEntry]);

  useEffect(() => {
    const enabled = Boolean(settingsLoaded && user && settings.smartPushRemindersEnabled !== false);
    if (!enabled) {
      stopSmartPushReminders();
      return;
    }

    syncSmartPushReminders({
      enabled: true,
      reason: 'data',
      offlineItems: offlineItemsRef.current,
    });

    let lastCacheResyncAt = Date.now();
    const unsubCache = subscribePageCacheStats(() => {
      const now = Date.now();
      if (now - lastCacheResyncAt < 4000) return;
      lastCacheResyncAt = now;
      if (AppState.currentState === 'active') {
        syncSmartPushReminders({
          enabled: true,
          reason: 'data',
          offlineItems: offlineItemsRef.current,
        });
      }
    });

    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        syncSmartPushReminders({
          enabled: true,
          reason: 'background',
          offlineItems: offlineItemsRef.current,
        });
      } else if (state === 'active') {
        syncSmartPushReminders({
          enabled: true,
          reason: 'active',
          offlineItems: offlineItemsRef.current,
        });
      }
    });

    return () => {
      unsubCache();
      appSub.remove();
    };
  }, [
    settingsLoaded,
    user,
    settings.smartPushRemindersEnabled,
    serverReady,
    watchProgressRevision,
    networkRecoveryRev,
  ]);

  useEffect(() => {
    if (!serverReady || !user || offlineModeActive) return;
    const runBidirectionalSync = () => {
      resumeBackgroundQueueIfNeeded(true).catch(() => {});
      backfillMissingOfflineMovieMetas().catch(() => {});
      flushPendingOfflineProgressToServer()
        .then(() => pullOnlineProgressForOfflineItems())
        .catch(() => {});
    };
    runBidirectionalSync();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        runBidirectionalSync();
      }
    });
    return () => sub.remove();
  }, [serverReady, user, offlineModeActive]);

  useEffect(() => {
    const minTimer = setTimeout(() => {
      setSplashMinDone(true);
    }, SPLASH_MIN_DURATION_MS);

    probeServerConnection();
    runSilentBackgroundOtaSync().catch(() => {});

    return () => {
      clearTimeout(minTimer);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
  }, [probeServerConnection]);

  useEffect(() => {
    if (
      bootstrapping ||
      !serverReady ||
      splashVisible ||
      splashDismissing ||
      !user ||
      offlineModeActive ||
      isLocked ||
      playerPhase !== 'idle'
    ) {
      return;
    }
    if (pendingUpdateAfterPlayerRef.current && updateManifest) {
      pendingUpdateAfterPlayerRef.current = false;
      setUpdateModalVisible(true);
      return;
    }
    if (startupUpdateCheckedRef.current) {
      return;
    }
    startupUpdateCheckedRef.current = true;
    void checkAppUpdateOnEntry(false);
  }, [
    bootstrapping,
    serverReady,
    splashVisible,
    splashDismissing,
    user,
    offlineModeActive,
    isLocked,
    playerPhase,
    updateManifest,
    checkAppUpdateOnEntry,
  ]);

  const prevAuthTransitionRef = useRef<'login' | 'logout' | null>(null);

  useEffect(() => {
    const fastAutoResumeReady = Boolean(
      settingsLoaded &&
        autoResumeChecked &&
        settings.autoResumeOnCrash &&
        pendingAutoResume?.active &&
        !autoResumeConsumedRef.current
    );
    const connectionReady = offlineModeActive || (serverReady && !bootstrapping);
    const waitRuleSatisfied =
      splashMinDone ||
      biometricUnlockedEarly ||
      fastAutoResumeReady ||
      offlineModeActive ||
      lockPromptVisible;
    if (
      splashVisible &&
      !splashDismissing &&
      !authTransition &&
      (!isLocked || lockPromptVisible) &&
      connectionReady &&
      waitRuleSatisfied
    ) {
      setSplashDismissing(true);
    }
  }, [
    splashVisible,
    splashDismissing,
    authTransition,
    splashMinDone,
    serverReady,
    bootstrapping,
    offlineModeActive,
    isLocked,
    lockPromptVisible,
    biometricUnlockedEarly,
    settingsLoaded,
    autoResumeChecked,
    settings.autoResumeOnCrash,
    pendingAutoResume,
  ]);

  const clearTransitionTimers = useCallback(() => {
    if (hidingRafRef.current !== null) {
      cancelAnimationFrame(hidingRafRef.current);
      hidingRafRef.current = null;
    }
    if (hidingTimerRef.current) {
      clearTimeout(hidingTimerRef.current);
      hidingTimerRef.current = null;
    }
    if (rotatingFallbackRef.current) {
      clearTimeout(rotatingFallbackRef.current);
      rotatingFallbackRef.current = null;
    }
    if (rotatingStableRef.current) {
      clearTimeout(rotatingStableRef.current);
      rotatingStableRef.current = null;
    }
    if (closingRafRef.current !== null) {
      cancelAnimationFrame(closingRafRef.current);
      closingRafRef.current = null;
    }
    if (closingFallbackRef.current) {
      clearTimeout(closingFallbackRef.current);
      closingFallbackRef.current = null;
    }
    if (closingStableRef.current) {
      clearTimeout(closingStableRef.current);
      closingStableRef.current = null;
    }
    if (portraitRevealTimerRef.current) {
      clearTimeout(portraitRevealTimerRef.current);
      portraitRevealTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (authTransition === 'login' || authTransition === 'logout') {
      setSplashError(false);
      setSplashStatusText(authTransition === 'login' ? 'Đang đăng nhập' : 'Đang đăng xuất');
      setSplashDismissing(false);
      setSplashVisible(true);
      if (authTransition === 'logout') {
        clearTransitionTimers();
        queuedPlayerParamsRef.current = null;
        pendingAfterRestoreRef.current = undefined;
        try {
          stopPipRef.current?.();
        } catch {}
        pipMinimizedRef.current = false;
        setPipMinimized(false);
        setPlayerParams(null);
        setPlayerPhase('idle');
        setPortraitRevealingFromBlack(false);
        portraitOpacity.setValue(1);
        setAccountOpen(false);
        setPreviewId(null);
        setPreviewMovie(null);
        setDetailId(null);
        setOfflineDetailId(null);
        setUnifiedQrCastVisible(false);
        setShortsVisible(false);
        setActiveTab('home');
      }
    } else if (prevAuthTransitionRef.current !== null && authTransition === null) {
      setSplashDismissing(true);
    }
    prevAuthTransitionRef.current = authTransition;
  }, [authTransition, clearTransitionTimers, portraitOpacity]);

  useEffect(() => {
    if (!splashDismissing || !splashVisible) return;
    const t = setTimeout(() => {
      setSplashVisible(false);
      setSplashDismissing(false);
    }, 440);
    return () => clearTimeout(t);
  }, [splashDismissing, splashVisible]);

  const lastAttemptedLockSeqRef = useRef(-1);

  useEffect(() => {
    if (!isLocked) {
      lastAttemptedLockSeqRef.current = -1;
      return;
    }
    if (!user) {
      return;
    }
    if (lastAttemptedLockSeqRef.current === lockSeq) {
      return;
    }

    const triggerScan = () => {
      if (lastAttemptedLockSeqRef.current === lockSeq) return;
      lastAttemptedLockSeqRef.current = lockSeq;
      attemptAutoUnlockWithBiometrics()
        .then((ok) => {
          if (ok && splashVisibleRef.current) {
            setBiometricUnlockedEarly(true);
          }
        })
        .catch(() => {});
    };

    if (AppState.currentState === 'background') {
      const sub = AppState.addEventListener('change', (state) => {
        if (state === 'active') {
          sub.remove();
          setTimeout(triggerScan, 80);
        }
      });
      return () => sub.remove();
    }

    const t = setTimeout(triggerScan, 80);
    return () => clearTimeout(t);
  }, [
    user,
    isLocked,
    lockSeq,
    attemptAutoUnlockWithBiometrics,
  ]);

  const handleOpenPreview = (item: MovieItem) => {
    Haptics.selectionAsync();
    setPreviewMovie(item);
    setPreviewId(item.videos_id);
  };

  const activateQueuedPlayer = useCallback(() => {
    if (rotatingFallbackRef.current) {
      clearTimeout(rotatingFallbackRef.current);
      rotatingFallbackRef.current = null;
    }
    if (rotatingStableRef.current) {
      clearTimeout(rotatingStableRef.current);
      rotatingStableRef.current = null;
    }
    const next = queuedPlayerParamsRef.current;
    queuedPlayerParamsRef.current = null;
    if (next) {
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
      setPlayerParams(next);
      setPlayerPhase('active');
    } else {
      portraitOpacity.setValue(1);
      setPlayerPhase('idle');
    }
  }, [portraitOpacity]);

  const finishClosingToPortrait = useCallback(() => {
    if (closingFallbackRef.current) {
      clearTimeout(closingFallbackRef.current);
      closingFallbackRef.current = null;
    }
    if (closingStableRef.current) {
      clearTimeout(closingStableRef.current);
      closingStableRef.current = null;
    }
    const afterCb = pendingAfterRestoreRef.current;
    pendingAfterRestoreRef.current = undefined;
    if (afterCb) afterCb();
    portraitOpacity.stopAnimation();
    portraitOpacity.setValue(0);
    setPlayerPhase('idle');
    if (portraitRevealTimerRef.current) {
      clearTimeout(portraitRevealTimerRef.current);
    }
    portraitRevealTimerRef.current = setTimeout(() => {
      portraitRevealTimerRef.current = null;
      setPortraitRevealingFromBlack(false);
    }, 420);
    requestAnimationFrame(() => {
      Animated.timing(portraitOpacity, {
        toValue: 1,
        duration: 300,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) {
          if (portraitRevealTimerRef.current) {
            clearTimeout(portraitRevealTimerRef.current);
            portraitRevealTimerRef.current = null;
          }
          setPortraitRevealingFromBlack(false);
        }
      });
    });
  }, [portraitOpacity]);

  const launchPlayerWithCurtain = useCallback(
    (nextParams: PlayerLaunchParams) => {
      clearTransitionTimers();
      setPortraitRevealingFromBlack(false);
      pendingAfterRestoreRef.current = undefined;
      queuedPlayerParamsRef.current = nextParams;
      if (pipMinimizedRef.current || playerPhaseRef.current !== 'idle') {
        try {
          stopPipRef.current?.();
        } catch {}
      }
      pipMinimizedRef.current = false;
      setPipMinimized(false);
      setPreviewId(null);
      setPreviewMovie(null);
      setPlayerParams(null);
      portraitOpacity.stopAnimation();
      portraitOpacity.setValue(0);
      setPlayerPhase('hiding');
    },
    [clearTransitionTimers, portraitOpacity]
  );

  const closePlayerWithCurtain = useCallback(
    (afterRestore?: () => void) => {
      clearTransitionTimers();
      queuedPlayerParamsRef.current = null;
      if (pipMinimizedRef.current) {
        pipMinimizedRef.current = false;
        setPipMinimized(false);
        setPortraitRevealingFromBlack(false);
        pendingAfterRestoreRef.current = undefined;
        setPlayerParams(null);
        portraitOpacity.stopAnimation();
        portraitOpacity.setValue(1);
        setPlayerPhase('idle');
        ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
        if (afterRestore) afterRestore();
        return;
      }
      setPortraitRevealingFromBlack(true);
      pendingAfterRestoreRef.current = afterRestore;
      setPlayerParams(null);
      portraitOpacity.stopAnimation();
      portraitOpacity.setValue(0);
      setPlayerPhase('closing');
      closingRafRef.current = requestAnimationFrame(() => {
        closingRafRef.current = null;
        ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
      });
    },
    [clearTransitionTimers, portraitOpacity]
  );

  const handleMinimizeForPip = useCallback(() => {
    if (playerPhaseRef.current !== 'active') return;
    clearTransitionTimers();
    if (pipMinimizedRef.current) return;
    pipMinimizedRef.current = true;
    setPipMinimized(true);
    portraitOpacity.stopAnimation();
    portraitOpacity.setValue(0);
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    requestAnimationFrame(() => {
      Animated.timing(portraitOpacity, {
        toValue: 1,
        duration: 180,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    });
  }, [clearTransitionTimers, portraitOpacity]);

  const handleRestoreFromPip = useCallback(() => {
    clearTransitionTimers();
    if (!pipMinimizedRef.current && playerPhaseRef.current === 'active') {
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
      return;
    }
    pipMinimizedRef.current = false;
    setPipMinimized(false);
    portraitOpacity.stopAnimation();
    portraitOpacity.setValue(1);
    if (playerPhaseRef.current !== 'active') {
      setPlayerPhase('active');
    }
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
  }, [clearTransitionTimers, portraitOpacity]);

  // Step 1 -> 2: Wait for display:none black frame to paint before locking LANDSCAPE
  useEffect(() => {
    if (playerPhase !== 'hiding') return;
    hidingRafRef.current = requestAnimationFrame(() => {
      hidingRafRef.current = null;
      hidingTimerRef.current = setTimeout(() => {
        hidingTimerRef.current = null;
        setPlayerPhase('rotating');
        ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
      }, 90);
    });
    return () => {
      if (hidingRafRef.current !== null) {
        cancelAnimationFrame(hidingRafRef.current);
        hidingRafRef.current = null;
      }
      if (hidingTimerRef.current) {
        clearTimeout(hidingTimerRef.current);
        hidingTimerRef.current = null;
      }
    };
  }, [playerPhase]);

  // Step 2 -> 3: Fallback guard while waiting for landscape dimensions
  useEffect(() => {
    if (playerPhase !== 'rotating') return;
    rotatingFallbackRef.current = setTimeout(() => {
      activateQueuedPlayer();
    }, 950);
    return () => {
      if (rotatingFallbackRef.current) {
        clearTimeout(rotatingFallbackRef.current);
        rotatingFallbackRef.current = null;
      }
    };
  }, [playerPhase, activateQueuedPlayer]);

  // Step 2 -> 3: Mount PlayerModal only after landscape rotation animation fully settles
  useEffect(() => {
    if (playerPhase !== 'rotating') return;
    if (winWidth > winHeight) {
      if (rotatingStableRef.current) clearTimeout(rotatingStableRef.current);
      rotatingStableRef.current = setTimeout(() => {
        activateQueuedPlayer();
      }, 340);
    }
    return () => {
      if (rotatingStableRef.current) {
        clearTimeout(rotatingStableRef.current);
        rotatingStableRef.current = null;
      }
    };
  }, [playerPhase, winWidth, winHeight, activateQueuedPlayer]);

  // Closing fallback guard while waiting for portrait dimensions
  useEffect(() => {
    if (playerPhase !== 'closing') return;
    closingFallbackRef.current = setTimeout(() => {
      finishClosingToPortrait();
    }, 520);
    return () => {
      if (closingFallbackRef.current) {
        clearTimeout(closingFallbackRef.current);
        closingFallbackRef.current = null;
      }
    };
  }, [playerPhase, finishClosingToPortrait]);

  // Closing -> idle: Reveal portrait stage only after portrait bounds settle
  useEffect(() => {
    if (playerPhase !== 'closing') return;
    if (winWidth < winHeight) {
      if (closingStableRef.current) clearTimeout(closingStableRef.current);
      closingStableRef.current = setTimeout(() => {
        finishClosingToPortrait();
      }, 80);
    }
    return () => {
      if (closingStableRef.current) {
        clearTimeout(closingStableRef.current);
        closingStableRef.current = null;
      }
    };
  }, [playerPhase, winWidth, winHeight, finishClosingToPortrait]);

  useEffect(() => {
    return () => {
      clearTransitionTimers();
    };
  }, [clearTransitionTimers]);

  const openOfflineLibraryTab = useCallback(() => {
    setPreviewId(null);
    setPreviewMovie(null);
    setDetailId(null);
    setAccountOpen(false);
    setActiveTab('library');
    setLibraryForceOfflineSeq((v) => v + 1);
  }, []);

  const findOfflineMatchForLaunch = useCallback(
    (
      opts: { videosId: number; streamCode?: string; episodeId?: number },
      allowAnyEpisodeFallback: boolean
    ): OfflineDownloadItem | null => {
      const exact = findCompletedOfflineItem({
        streamCode: opts.streamCode,
        videosId: opts.videosId,
        episodeId: opts.episodeId,
      });
      if (exact) return exact;
      if (allowAnyEpisodeFallback && opts.videosId > 0) {
        const movieCompleted = getOfflineDownloadsSnapshot().filter(
          (it) => it.status === 'completed' && it.videos_id === opts.videosId
        );
        if (movieCompleted.length === 0) return null;
        movieCompleted.sort((a, b) => {
          const ua = a.resume_updated_at || 0;
          const ub = b.resume_updated_at || 0;
          if (ua !== ub) return ub - ua;
          return (a.episode_number || 0) - (b.episode_number || 0);
        });
        return movieCompleted[0];
      }
      return null;
    },
    []
  );

  const launchMovieOrRequireNetwork = useCallback(
    (nextParams: PlayerLaunchParams, allowAnyEpisodeFallback: boolean) => {
      const completedAll = getOfflineDownloadsSnapshot().filter(
        (it) => it.status === 'completed'
      );
      const matched = findOfflineMatchForLaunch(
        {
          videosId: nextParams.videosId,
          streamCode: nextParams.streamCode,
          episodeId: nextParams.episodeId,
        },
        allowAnyEpisodeFallback
      );
      if (isNetworkOfflineRef.current && !matched) {
        showNetworkRequiredAlert(
          'playback',
          nextParams.title,
          completedAll.length > 0 ? openOfflineLibraryTab : undefined
        );
        return;
      }
      const seriesOfflineEpisodes =
        nextParams.videosId > 0
          ? completedAll
              .filter((it) => it.videos_id === nextParams.videosId)
              .sort((a, b) => (a.episode_number || 0) - (b.episode_number || 0))
          : [];
      launchPlayerWithCurtain({
        ...nextParams,
        ...(matched
          ? {
              streamCode: nextParams.streamCode || matched.stream_code,
              episodeId: nextParams.episodeId || matched.episode_id,
              episodeTitle: nextParams.episodeTitle || matched.episode_title,
              posterUrl:
                nextParams.posterUrl ||
                matched.local_poster_uri ||
                matched.poster_url ||
                '',
              thumbnailUrl:
                nextParams.thumbnailUrl ||
                matched.local_poster_uri ||
                matched.poster_url ||
                '',
              offlineUri: matched.local_uri,
              offlineItem: matched,
            }
          : {}),
        ...(seriesOfflineEpisodes.length > 0
          ? { offlineEpisodes: seriesOfflineEpisodes }
          : {}),
      });
    },
    [findOfflineMatchForLaunch, launchPlayerWithCurtain, openOfflineLibraryTab]
  );
  launchMovieOrRequireNetworkRef.current = launchMovieOrRequireNetwork;

  const handlePlayDirect = (item: MovieItem) => {
    if (showUnavailableMovieAlert(item.title_primary || item.title, item.server_episode_status)) {
      return;
    }
    if (item.stream_code) {
      launchMovieOrRequireNetwork(
        {
          videosId: item.videos_id,
          streamCode: item.stream_code,
          title: item.title,
          posterUrl: item.poster_url,
          thumbnailUrl: item.thumbnail_url,
        },
        true
      );
    } else if (isNetworkOfflineRef.current) {
      launchMovieOrRequireNetwork(
        {
          videosId: item.videos_id,
          streamCode: '',
          title: item.title,
          posterUrl: item.poster_url,
          thumbnailUrl: item.thumbnail_url,
        },
        true
      );
    } else {
      setDetailId(item.videos_id);
    }
  };

  useEffect(() => {
    if (!settingsLoaded || !autoResumeChecked || autoResumeConsumedRef.current) return;
    if (!settings.autoResumeOnCrash || !pendingAutoResume || !pendingAutoResume.active) {
      return;
    }
    const connectionReady = offlineModeActive || (serverReady && !bootstrapping && Boolean(user));
    if (!connectionReady || isLocked || playerPhase !== 'idle') {
      return;
    }

    autoResumeConsumedRef.current = true;
    const session = pendingAutoResume;
    setPendingAutoResume(null);

    const matchedOffline = findCompletedOfflineItem({
      streamCode: session.streamCode,
      videosId: session.videosId,
      episodeId: session.episodeId,
    });
    if (offlineModeActive && !matchedOffline) {
      void clearActivePlaybackSession();
      return;
    }

    const seriesOfflineEpisodes =
      session.videosId > 0
        ? getOfflineDownloadsSnapshot()
            .filter((it) => it.status === 'completed' && it.videos_id === session.videosId)
            .sort((a, b) => (a.episode_number || 0) - (b.episode_number || 0))
        : [];

    launchPlayerWithCurtain({
      videosId: session.videosId,
      streamCode: session.streamCode,
      episodeId: session.episodeId,
      episodeNumber: session.episodeNumber,
      seasonId: session.seasonId,
      title: session.title,
      episodeTitle: session.episodeTitle,
      posterUrl: session.posterUrl || matchedOffline?.local_poster_uri || matchedOffline?.poster_url || '',
      thumbnailUrl: session.thumbnailUrl || matchedOffline?.local_poster_uri || matchedOffline?.poster_url || '',
      initialResumeSec: session.positionSec,
      offlineOnlyMode: offlineModeActive,
      ...(matchedOffline
        ? { offlineUri: matchedOffline.local_uri, offlineItem: matchedOffline }
        : {}),
      ...(seriesOfflineEpisodes.length > 0 ? { offlineEpisodes: seriesOfflineEpisodes } : {}),
    });
    if (splashVisibleRef.current) {
      setSplashDismissing(true);
    }
  }, [
    settingsLoaded,
    autoResumeChecked,
    settings.autoResumeOnCrash,
    pendingAutoResume,
    offlineModeActive,
    serverReady,
    bootstrapping,
    user,
    isLocked,
    playerPhase,
    launchPlayerWithCurtain,
  ]);

  const handlePlayOffline = (
    offline: OfflineDownloadItem,
    seriesEpisodes?: OfflineDownloadItem[]
  ) => {
    const resolvedSeries =
      seriesEpisodes && seriesEpisodes.length > 0
        ? seriesEpisodes
        : offline.videos_id > 0
          ? getOfflineDownloadsSnapshot()
              .filter((it) => it.status === 'completed' && it.videos_id === offline.videos_id)
              .sort((a, b) => (a.episode_number || 0) - (b.episode_number || 0))
          : undefined;
    launchPlayerWithCurtain({
      videosId: offline.videos_id,
      streamCode: offline.stream_code,
      episodeId: offline.episode_id,
      title: offline.title,
      episodeTitle: offline.episode_title,
      posterUrl: offline.local_poster_uri || offline.poster_url || '',
      thumbnailUrl: offline.local_poster_uri || offline.poster_url || '',
      offlineOnlyMode: offlineModeActive,
      offlineUri: offline.local_uri,
      offlineItem: offline,
      offlineEpisodes: resolvedSeries,
    });
  };

  const handleSwitchOfflineItem = useCallback((offline: OfflineDownloadItem) => {
    setPlayerParams((prev) =>
      prev
        ? {
            ...prev,
            streamCode: offline.stream_code,
            episodeId: offline.episode_id,
            title: offline.title,
            episodeTitle: offline.episode_title,
            posterUrl: offline.local_poster_uri || offline.poster_url || prev.posterUrl || '',
            thumbnailUrl: offline.local_poster_uri || offline.poster_url || prev.thumbnailUrl || '',
            offlineUri: offline.local_uri,
            offlineItem: offline,
          }
        : null
    );
  }, []);

  const handleSwitchEpisode = useCallback((ep: EpisodeItem, epIndex: number) => {
    setPlayerParams((prev) => {
      if (!prev) return null;
      const matchedOffline = findCompletedOfflineItem({
        streamCode: ep.stream_code,
        videosId: prev.videosId,
        episodeId: ep.episodes_id,
      });
      return {
        ...prev,
        streamCode: ep.stream_code,
        episodeId: ep.episodes_id,
        episodeNumber: epIndex + 1,
        seasonId: String(ep.seasons_id),
        episodeTitle: ep.episodes_name,
        initialResumeSec: undefined,
        offlineUri: matchedOffline?.local_uri,
        offlineItem: matchedOffline || undefined,
      };
    });
  }, []);

  const handleSwitchStreamByCode = useCallback(
    async (streamCode: string, targetTimeSec?: number) => {
      const code = String(streamCode || '').trim();
      if (!code) return;
      try {
        const resolved = await resolveStreamApi(code);
        const episodes = resolved?.episodes || [];
        const matchedIdx = episodes.findIndex((e) => e.stream_code === code);
        const matchedEp = matchedIdx >= 0 ? episodes[matchedIdx] : undefined;
        const vid = resolved?.movie?.videos_id || 0;
        const matchedOffline = findCompletedOfflineItem({
          streamCode: code,
          videosId: vid || undefined,
          episodeId: matchedEp?.episodes_id,
        });
        setPlayerParams((prev) => ({
          videosId: vid || prev?.videosId || 0,
          streamCode: code,
          title: resolved?.movie?.title || resolved?.title || prev?.title || 'Đặng Việt Anh',
          episodeId: matchedEp?.episodes_id ?? (vid === prev?.videosId ? prev?.episodeId : undefined),
          episodeNumber: matchedIdx >= 0 ? matchedIdx + 1 : undefined,
          seasonId: matchedEp ? String(matchedEp.seasons_id) : undefined,
          episodeTitle: matchedEp?.episodes_name || resolved?.episode_title || undefined,
          episodes: episodes.length > 0 ? episodes : prev?.episodes,
          posterUrl: resolved?.movie?.poster_url || prev?.posterUrl,
          thumbnailUrl: resolved?.movie?.thumbnail_url || prev?.thumbnailUrl,
          initialResumeSec:
            targetTimeSec !== undefined && targetTimeSec >= 0 ? targetTimeSec : undefined,
          offlineUri: matchedOffline?.local_uri,
          offlineItem: matchedOffline || undefined,
        }));
      } catch {
        setPlayerParams((prev) =>
          prev
            ? {
                ...prev,
                streamCode: code,
                initialResumeSec:
                  targetTimeSec !== undefined && targetTimeSec >= 0 ? targetTimeSec : undefined,
              }
            : null
        );
      }
    },
    []
  );

  const handleClosePlayer = useCallback(() => {
    closePlayerWithCurtain();
  }, [closePlayerWithCurtain]);

  const handleCloseShorts = useCallback(() => {
    if (winWidthRef.current > winHeightRef.current) {
      clearTransitionTimers();
      queuedPlayerParamsRef.current = null;
      pendingAfterRestoreRef.current = undefined;
      setPortraitRevealingFromBlack(true);
      portraitOpacity.stopAnimation();
      portraitOpacity.setValue(0);
      setShortsVisible(false);
      setPlayerPhase('closing');
      closingRafRef.current = requestAnimationFrame(() => {
        closingRafRef.current = null;
        ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
      });
    } else {
      setShortsVisible(false);
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    }
  }, [clearTransitionTimers, portraitOpacity]);

  const handleEnterOfflineModeFromPlayer = useCallback(() => {
    closePlayerWithCurtain(() => enterOfflineMode());
  }, [closePlayerWithCurtain, enterOfflineMode]);

  const handleCloseDetail = useCallback(() => {
    setDetailId(null);
    setDetailInstant(false);
  }, []);

  const handleClosePreview = useCallback(() => {
    setPreviewId(null);
    setPreviewMovie(null);
  }, []);

  const renderLockOverlay = () => {
    if (!isLocked) return null;
    return (
      <View style={[styles.lockOverlay, !lockPromptVisible && styles.lockOverlayScanning]}>
        {lockPromptVisible ? (
          <>
            <AmbientAppBackground />
            <GlassSurface variant="liquid" intensity={85} radius={40} style={styles.lockCard}>
              <Ionicons name="lock-closed" size={42} color={COLORS.accent} />
              <Text style={styles.lockTitle}>Đã khóa bằng Face ID</Text>
              <Text style={styles.lockSub}>Xác thực để tiếp tục xem phim trên Đặng Việt Anh</Text>
              <TouchableOpacity style={styles.unlockBtn} onPress={unlockWithBiometrics}>
                <Ionicons name="scan-outline" size={20} color="#FFF" />
                <Text style={styles.unlockTxt}>Mở khóa ngay</Text>
              </TouchableOpacity>
              {!offlineModeActive ? (
                <TouchableOpacity
                  onPress={() => {
                    if (playerPhase !== 'idle' || playerParams !== null || pipMinimizedRef.current) {
                      clearTransitionTimers();
                      queuedPlayerParamsRef.current = null;
                      pendingAfterRestoreRef.current = undefined;
                      try {
                        stopPipRef.current?.();
                      } catch {}
                      pipMinimizedRef.current = false;
                      setPipMinimized(false);
                      setPlayerParams(null);
                      setPlayerPhase('idle');
                      portraitOpacity.setValue(1);
                      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
                    }
                    logout();
                  }}
                  style={{ marginTop: 14 }}
                >
                  <Text style={styles.logoutLink}>Đăng xuất tài khoản</Text>
                </TouchableOpacity>
              ) : null}
            </GlassSurface>
          </>
        ) : (
          <TouchableOpacity
            activeOpacity={1}
            style={StyleSheet.absoluteFill}
            onPress={() => {
              attemptAutoUnlockWithBiometrics().catch(() => {});
            }}
          />
        )}
      </View>
    );
  };

  const isFullscreenPlayer = playerPhase !== 'idle' && !pipMinimized;
  const usePureBlackRoot = isFullscreenPlayer || portraitRevealingFromBlack || shortsVisible;

  const renderMainContent = () => {
    const hidePortraitStage = isFullscreenPlayer || shortsVisible;

    if (offlineModeActive) {
      return (
        <View style={[styles.root, usePureBlackRoot && { backgroundColor: '#000000' }]}>
          <SafeAreaInsetsContext.Provider value={activePortraitInsets}>
            <Animated.View
              style={[
                styles.portraitStage,
                {
                  width: portraitWidth,
                  height: portraitHeight,
                  display: hidePortraitStage ? 'none' : 'flex',
                  opacity: portraitOpacity,
                  zIndex: 10,
                  elevation: 10,
                },
              ]}
              pointerEvents={hidePortraitStage ? 'none' : 'auto'}
            >
              <AmbientAppBackground />
              <View style={styles.screenArea}>
                <LibraryScreen
                  offlineOnlyMode
                  watchProgressRevision={watchProgressRevision}
                  onOpenPreview={() => {}}
                  onOpenOfflineDetail={(vid) => setOfflineDetailId(vid)}
                  onPlayOffline={handlePlayOffline}
                  onReconnectOnline={() => {
                    offlineModeActiveRef.current = false;
                    setOfflineModeActive(false);
                    setServerReady(false);
                    setSplashError(false);
                    setSplashStatusText('Đang kết nối lại...');
                    setSplashDismissing(false);
                    setSplashVisible(true);
                    probeServerConnection();
                    resumeBackgroundQueueIfNeeded(true).catch(() => {});
                    refreshUser().catch(() => {});
                  }}
                />
              </View>

              <OfflineMovieDetailScreen
                visible={offlineDetailId !== null}
                videosId={offlineDetailId}
                offlineOnlyMode
                watchProgressRevision={watchProgressRevision}
                onClose={() => setOfflineDetailId(null)}
                onPlayOffline={handlePlayOffline}
              />
            </Animated.View>
          </SafeAreaInsetsContext.Provider>

          <PlayerModal
            visible={playerPhase === 'active' && playerParams !== null}
            params={playerParams}
            pipMinimized={pipMinimized}
            onMinimizeForPip={handleMinimizeForPip}
            onRestoreFromPip={handleRestoreFromPip}
            stopPipRef={stopPipRef}
            onClose={handleClosePlayer}
            onSwitchOfflineItem={handleSwitchOfflineItem}
            onWatchProgressSaved={bumpWatchProgressRevision}
          />

          {renderLockOverlay()}
        </View>
      );
    }

    if (bootstrapping) {
      return (
        <View style={styles.root}>
          <AmbientAppBackground />
        </View>
      );
    }

    if (!user) {
      return <LoginScreen />;
    }

    return (
      <View style={[styles.root, usePureBlackRoot && { backgroundColor: '#000000' }]}>
        <SafeAreaInsetsContext.Provider value={activePortraitInsets}>
          <Animated.View
            style={[
              styles.portraitStage,
              {
                width: portraitWidth,
                height: portraitHeight,
                display: hidePortraitStage ? 'none' : 'flex',
                opacity: portraitOpacity,
                zIndex: 10,
                elevation: 10,
              },
            ]}
            pointerEvents={hidePortraitStage ? 'none' : 'auto'}
          >
            <AmbientAppBackground />
            <View style={styles.screenArea}>
              {activeTab === 'home' ? (
                <HomeScreen
                  isFocused={
                    activeTab === 'home' &&
                    (playerPhase === 'idle' || pipMinimized) &&
                    !detailId &&
                    !previewId &&
                    !accountOpen &&
                    !unifiedQrCastVisible &&
                    !shortsVisible &&
                    !isLocked &&
                    !splashVisible
                  }
                  isOffline={isNetworkOffline}
                  networkRecoveryRev={networkRecoveryRev}
                  watchProgressRevision={watchProgressRevision}
                  onOpenPreview={handleOpenPreview}
                  onOpenDetail={(id) => setDetailId(id)}
                  onPlayDirect={handlePlayDirect}
                  onOpenUnifiedQrCast={() => {
                    setCastMovie(null);
                    setUnifiedQrCastTab('login');
                    setUnifiedQrCastVisible(true);
                  }}
                  onOpenShorts={() => {
                    if (isNetworkOfflineRef.current) {
                      showNetworkRequiredAlert('feature', 'Shorts');
                      return;
                    }
                    if (pipMinimizedRef.current || playerParams !== null) {
                      clearTransitionTimers();
                      queuedPlayerParamsRef.current = null;
                      pendingAfterRestoreRef.current = undefined;
                      try {
                        stopPipRef.current?.();
                      } catch {}
                      pipMinimizedRef.current = false;
                      setPipMinimized(false);
                      setPlayerParams(null);
                      setPlayerPhase('idle');
                      portraitOpacity.setValue(1);
                    }
                    setShortsVisible(true);
                  }}
                  onOpenAccount={() => setAccountOpen(true)}
                  onNavigateExplore={() => setActiveTab('explore')}
                />
              ) : null}

              {activeTab === 'explore' ? (
                <ExploreScreen
                  isOffline={isNetworkOffline}
                  networkRecoveryRev={networkRecoveryRev}
                  onOpenPreview={handleOpenPreview}
                />
              ) : null}

              {activeTab === 'search' ? (
                <SearchScreen
                  isOffline={isNetworkOffline}
                  networkRecoveryRev={networkRecoveryRev}
                  onOpenPreview={handleOpenPreview}
                  onOpenDetail={(id) => setDetailId(id)}
                />
              ) : null}

              {activeTab === 'library' ? (
                <LibraryScreen
                  isOffline={isNetworkOffline}
                  networkRecoveryRev={networkRecoveryRev}
                  forceOfflineTabSeq={libraryForceOfflineSeq}
                  watchProgressRevision={watchProgressRevision}
                  onOpenPreview={handleOpenPreview}
                  onOpenOfflineDetail={(vid) => setOfflineDetailId(vid)}
                  onPlayOffline={handlePlayOffline}
                />
              ) : null}
            </View>

            {/* Bottom Liquid Glass Menu Bar ported from `_L8j7Tt_app_container` */}
            <AppMenuBar
              activeTab={activeTab}
              bottomInset={activePortraitInsets.bottom}
              onSelectTab={setActiveTab}
            />

            {/* Global In-Tree Overlays */}
            <OfflineMovieDetailScreen
              visible={offlineDetailId !== null}
              videosId={offlineDetailId}
              offlineOnlyMode={false}
              watchProgressRevision={watchProgressRevision}
              onClose={() => setOfflineDetailId(null)}
              onPlayOffline={handlePlayOffline}
            />
            <MovieDetailScreen
              visible={detailId !== null}
              videosId={detailId}
              obscuredByPlayer={hidePortraitStage}
              instantEnter={detailInstant}
              isOffline={isNetworkOffline}
              networkRecoveryRev={networkRecoveryRev}
              watchProgressRevision={watchProgressRevision}
              onClose={handleCloseDetail}
              onPlay={(p) => launchMovieOrRequireNetwork(p, false)}
              onOpenCastWithMovie={(m) => {
                setCastMovie(m);
                setUnifiedQrCastTab('cast');
                setUnifiedQrCastVisible(true);
              }}
              onSelectRelated={(newId) => {
                setDetailInstant(false);
                setDetailId(newId);
              }}
            />

            <PreviewSheetModal
              visible={previewId !== null}
              videosId={previewId}
              initialMovie={previewMovie}
              obscuredByPlayer={hidePortraitStage}
              isOffline={isNetworkOffline}
              networkRecoveryRev={networkRecoveryRev}
              onClose={handleClosePreview}
              onPlay={(p) =>
                launchMovieOrRequireNetwork(
                  {
                    videosId: p.videosId,
                    streamCode: p.streamCode,
                    episodeId: p.episodeId,
                    title: p.title,
                    posterUrl: p.posterUrl,
                    thumbnailUrl: p.thumbnailUrl,
                  },
                  true
                )
              }
              onOpenDetail={(id, opts) => {
                setDetailInstant(Boolean(opts?.instant));
                setDetailId(id);
              }}
            />

            <AccountSettingsScreen
              visible={accountOpen}
              onClose={() => setAccountOpen(false)}
              onOpenCast={() => {
                setCastMovie(null);
                setUnifiedQrCastTab('cast');
                setUnifiedQrCastVisible(true);
              }}
            />

            <UnifiedQrCastModal
              visible={unifiedQrCastVisible}
              initialTab={unifiedQrCastTab}
              movieToCast={castMovie}
              onClose={() => setUnifiedQrCastVisible(false)}
            />
          </Animated.View>
        </SafeAreaInsetsContext.Provider>

        <ShortsModal
          visible={shortsVisible}
          onClose={handleCloseShorts}
          onOpenFullMovie={({ videosId, streamCode, title, resumeSeconds }) => {
            setShortsVisible(false);
            if (streamCode) {
              ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
              launchPlayerWithCurtain({
                videosId,
                streamCode,
                title,
                initialResumeSec: resumeSeconds && resumeSeconds > 0 ? resumeSeconds : undefined,
              });
            } else if (videosId > 0) {
              ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
              setDetailInstant(false);
              setDetailId(videosId);
            }
          }}
        />

        <PlayerModal
          visible={playerPhase === 'active' && playerParams !== null}
          params={playerParams}
          pipMinimized={pipMinimized}
          onMinimizeForPip={handleMinimizeForPip}
          onRestoreFromPip={handleRestoreFromPip}
          stopPipRef={stopPipRef}
          onClose={handleClosePlayer}
          onSwitchEpisode={handleSwitchEpisode}
          onSwitchStreamCode={handleSwitchStreamByCode}
          onSwitchOfflineItem={handleSwitchOfflineItem}
          onWatchProgressSaved={bumpWatchProgressRevision}
        />

        {renderLockOverlay()}
      </View>
    );
  };

  const completedOfflineCount = offlineItems.filter((i) => i.status === 'completed').length;

  return (
    <View style={[styles.root, usePureBlackRoot && { backgroundColor: '#000000' }]}>
      <StatusBar hidden={isFullscreenPlayer} style="light" />
      {renderMainContent()}
      <AppUpdateModal
        visible={updateModalVisible && playerPhase === 'idle' && !isLocked && !splashVisible && !shortsVisible}
        manifest={updateManifest}
        directPageUrl={updateDirectPageUrl}
        canDirectInstall={updateCanDirectInstall}
        onDismiss={() => {
          setUpdateModalVisible(false);
          if (updateManifest) {
            syncDeferredUpdateNotificationReminder({
              enabled: true,
              versionName: updateManifest.versionName,
              changelog: updateManifest.changelog,
              url: getDirectInstallFallbackUrl(updateManifest, updateDirectPageUrl),
            });
          }
        }}
      />
      <SplashOverlay
        visible={splashVisible}
        dismissing={splashDismissing}
        statusText={splashStatusText}
        hasError={splashError}
        offlineCount={completedOfflineCount}
        onRetry={() => {
          setSplashError(false);
          setSplashStatusText('Đang kết nối lại...');
          probeServerConnection();
        }}
        onOpenOfflineMode={() => {
          if (retryTimerRef.current) {
            clearTimeout(retryTimerRef.current);
            retryTimerRef.current = null;
          }
          offlineModeActiveRef.current = true;
          setOfflineModeActive(true);
          setSplashError(false);
          setSplashDismissing(true);
        }}
      />
      <AppAlertHost />
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <SettingsProvider>
        <AuthProvider>
          <RootAppContent />
        </AuthProvider>
      </SettingsProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  portraitStage: {
    position: 'absolute',
    top: 0,
    left: 0,
    backgroundColor: COLORS.bg,
    overflow: 'hidden',
  },
  screenArea: {
    flex: 1,
  },
  lockOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 99999,
    elevation: 99999,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  lockOverlayScanning: {
    backgroundColor: 'transparent',
  },
  lockCard: {
    width: '100%',
    maxWidth: 380,
    padding: 28,
    alignItems: 'center',
    gap: 10,
  },
  lockTitle: {
    color: '#FFF',
    fontSize: 20,
    fontWeight: '800',
    marginTop: 6,
  },
  lockSub: {
    color: COLORS.muted,
    fontSize: 13.5,
    textAlign: 'center',
    marginBottom: 8,
  },
  unlockBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.accent,
    paddingHorizontal: 24,
    paddingVertical: 14,
    borderRadius: 18,
  },
  unlockTxt: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
  },
  logoutLink: {
    color: COLORS.muted,
    fontSize: 13.5,
    fontWeight: '600',
  },
});
