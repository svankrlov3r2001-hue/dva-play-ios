import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  Easing,
  Image,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Feather, Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import {
  isPictureInPictureSupported,
  useVideoPlayer,
  VideoPlayer,
  VideoView,
} from 'expo-video';
import * as Haptics from 'expo-haptics';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  dismissCurrentAppAlert,
  showAppAlert,
  showNetworkRequiredAlert,
} from '../components/AppAlertModal';
import { BouncyButton } from '../components/BouncyButton';
import { CachedImage } from '../components/LazyImage';
import {
  CenterSeekButton,
  GlassSurface,
  JwSubtitleIcon,
  WaterDropPopupView,
} from '../components/GlassSurface';
import {
  DownloadSuggestTooltip,
  hasDismissedDownloadSuggestThisRun,
  markDownloadSuggestDismissedThisRun,
  // [TEMP_TEST_DOWNLOAD_SUGGEST_START]
  resetDownloadSuggestDismissedThisRun,
  // [TEMP_TEST_DOWNLOAD_SUGGEST_END]
} from '../components/DownloadSuggestTooltip';
import { NativeSubtitleOverlay } from '../components/NativeSubtitleOverlay';
import { OfflineDownloadSheet } from '../components/OfflineDownloadSheet';
import { PlayerEpisodeListModal } from '../components/PlayerEpisodeListModal';
import {
  GeneralSubView,
  PlayerGeneralSettingsModal,
  PreloadVisualState,
  SleepTimerSettingValue,
} from '../components/PlayerGeneralSettingsModal';
import {
  DEFAULT_AUDIO_AI_MODES,
  DEFAULT_AUDIO_PROFILES,
  sanitizeAudioAiModes,
} from '../constants/mediaEnhancePresets';
import { PlayerOverlayPanels, PlayerPanelType } from '../components/PlayerOverlayPanels';
import { PlayerProxyModal } from '../components/PlayerProxyModal';
import { PlayerServerPanelModal } from '../components/PlayerServerPanelModal';
import { PlayerSubtitleSettingsModal } from '../components/PlayerSubtitleSettingsModal';
import { PlayerLandscapeSkeleton, useShimmerProgress } from '../components/SkeletonLoaders';
import {
  WaterDropToastBanner,
  WaterDropToastIcon,
  WaterDropToastPayload,
} from '../components/WaterDropToastBanner';
import { PlayerSocialSideDock } from '../components/PlayerSocialSideDock';
import { ChatDockTab } from '../components/social/ChatDockTab';
import {
  ChatImageViewerModal,
  ChatImageViewerState,
} from '../components/social/ChatMediaOverlay';
import { MomentsDockTab } from '../components/social/MomentsDockTab';
import { WatchPartyDockTab } from '../components/social/WatchPartyDockTab';
import { WatchPartyModals } from '../components/social/WatchPartyModals';
import { useWatchPartySync } from '../hooks/useWatchPartySync';
import { CastModal, CastMoviePayload } from './CastModal';
import { COLORS, MAX_AUTO_DOWNLOAD_NEXT_COUNT } from '../constants/config';
import { setFaceIdPipBypass, useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import { fetchSocialPingApi, markChatNotifiedApi } from '../services/socialService';
import { SocialTabKey, WatchPartyInvite } from '../types/social';
import {
  getPlayerServerPrefSync,
  getPlayerStreamMetaSync,
  setPlayerServerPref,
  setPlayerStreamMeta,
} from '../services/pageCacheService';
import {
  getProxyConfig,
  ProxyRuntimeConfig,
  subscribeProxyConfig,
} from '../services/proxyService';
import {
  clearActivePlaybackSession,
  saveActivePlaybackSession,
} from '../services/activeSessionService';
import {
  fetchMovieDetailsApi,
  fetchWatchProgressApi,
  resolveStreamApi,
  saveWatchProgressApi,
  toggleWishlistApi,
} from '../services/api';
import {
  clearPendingFollowUpDownloads,
  enqueueEpisodeBatch,
  enqueueOfflineDownload,
  findCompletedOfflineItem,
  flushPendingOfflineProgressToServer,
  formatEpisodeDisplayTitle,
  getCurrentAndNextEpisodes,
  getOfflineDownloadsSnapshot,
  getOfflineRootDir,
  isCellularDownloadBlocked,
  loadOfflineDownloads,
  OfflineEnqueueParams,
  saveOfflineResumePosition,
  setOnlinePlaybackThrottleState,
  setPendingFollowUpDownloads,
  subscribeOfflineDownloads,
  syncOfflineItemProgressToServer,
  syncOnlineProgressToOffline,
} from '../services/downloadService';
import {
  ensureOfflineMediaServer,
  getCachedOfflineMediaServerPort,
  restartOfflineMediaServer,
  setNativePipSubtitleCues,
  setNativeVideoPlaybackActive,
} from '../services/localMediaServer';
import {
  probeConnectivity,
  startNetworkMonitor,
  subscribeNetworkStatus,
} from '../services/networkService';
import {
  applyCheckFileToServers,
  BackupServerId,
  buildInitialServerStates,
  buildOfflineServerUrl,
  checkAllBackupFileStatuses,
  CheckFileResult,
  checkGgdriverApi,
  checkServerFileStatus,
  isServerEligibleForWatchTime,
  isServerPlayable,
  measureAllServerPings,
  PREVIEW_10P_HARD_LIMIT_SEC,
  PREVIEW_30P_HARD_LIMIT_SEC,
  PREVIEW_30P_SAFE_LIMIT_SEC,
  probeVideoQualityLabel,
  selectOptimalServer,
  ServerCheckFileMap,
  ServerRuntimeState,
  triggerMissingBackupPrepares,
  triggerServerPrepare,
  wrapUrlForIosNativePlayer,
} from '../services/playerServerService';
import {
  buildSubtitleUrls,
  isWatermarkSubtitleText,
  loadDualSubtitles,
  ParsedVttCue,
  redistributeWatermarkCuesForDuration,
} from '../services/subtitleService';
import {
  AudioAiModeId,
  EpisodeItem,
  NativeAudioLiveState,
  OfflineDownloadItem,
  StreamResolvedData,
} from '../types/models';

const VALID_AUDIO_AI_MODE_SET = new Set<AudioAiModeId>(DEFAULT_AUDIO_AI_MODES);

export interface PlayerLaunchParams {
  videosId: number;
  streamCode: string;
  episodeId?: number;
  episodeNumber?: number;
  seasonId?: string;
  title: string;
  episodeTitle?: string;
  episodes?: EpisodeItem[];
  posterUrl?: string;
  thumbnailUrl?: string;
  initialResumeSec?: number;
  offlineOnlyMode?: boolean;
  offlineUri?: string;
  offlineItem?: OfflineDownloadItem;
  offlineEpisodes?: OfflineDownloadItem[];
}

interface PlayerModalProps {
  visible: boolean;
  params: PlayerLaunchParams | null;
  pipMinimized?: boolean;
  onMinimizeForPip?: () => void;
  onRestoreFromPip?: () => void;
  stopPipRef?: React.MutableRefObject<(() => void) | null>;
  onClose: () => void;
  onSwitchEpisode?: (ep: EpisodeItem, epIndex: number) => void;
  onSwitchStreamCode?: (streamCode: string, targetTimeSec?: number) => Promise<void>;
  onSwitchOfflineItem?: (item: OfflineDownloadItem) => void;
  onEnterOfflineMode?: () => void;
  onWatchProgressSaved?: () => void;
}

interface PreloadedNextPackage {
  streamCode: string;
  episode: EpisodeItem;
  episodeIndex: number;
  resolved: StreamResolvedData;
  vnCues: ParsedVttCue[];
  enCues: ParsedVttCue[];
  vnUrl: string;
  enUrl: string;
  serverId: BackupServerId;
  serverLabel: string;
  streamUrl: string;
  qualityLabel: string;
  skipIntroSec: number;
  endCreditsSec: number;
  subHighRaw: string;
  offlineItem: OfflineDownloadItem | null;
  servers: ServerRuntimeState[];
}

const SPEED_OPTIONS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0];

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function formatDurationShort(sec: number): string {
  const totalMins = Math.floor(Math.max(0, sec || 0) / 60);
  if (totalMins <= 0) return '';
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function resolveEpisodeMetaFromParams(
  episodes: EpisodeItem[],
  activeStreamCode: string,
  fallbackEpNum?: number,
  fallbackSeasonId?: string,
  episodeId?: number
) {
  let epNum = fallbackEpNum || 0;
  let sId = fallbackSeasonId ? String(fallbackSeasonId) : '';
  if (episodes.length > 0) {
    const idx = episodes.findIndex(
      (ep) =>
        (activeStreamCode && ep.stream_code === activeStreamCode) ||
        (episodeId && ep.episodes_id === episodeId)
    );
    if (idx >= 0) {
      const parseEpNum = (name?: string) => {
        const str = String(name || '');
        const mEp = str.match(/(?:tập|tap|episode|ep)\s*0*(\d+)/i);
        if (mEp) return parseInt(mEp[1], 10);
        const mAny = str.match(/0*(\d+)/);
        return mAny ? parseInt(mAny[1], 10) : null;
      };
      const parsedNameNum = parseEpNum(episodes[idx].episodes_name);
      if (parsedNameNum && parsedNameNum > 0) {
        epNum = parsedNameNum;
      } else if (epNum <= 0) {
        const firstN = parseEpNum(episodes[0].episodes_name);
        const lastN = parseEpNum(episodes[episodes.length - 1].episodes_name);
        const isDesc = firstN !== null && lastN !== null && firstN > lastN;
        epNum = isDesc ? episodes.length - idx : idx + 1;
      }
      if (!sId && episodes[idx].seasons_id) sId = String(episodes[idx].seasons_id);
    }
  }
  return { episodeNumber: epNum, seasonId: sId };
}

/**
 * Pure-RN Picture-in-Picture icon with open bottom-right rounded outer corner + mini pill.
 */
function JwPipIcon({ color = '#FFF' }: { color?: string }) {
  return (
    <View style={{ width: 22, height: 18, position: 'relative' }}>
      {/* Top arc of outer frame */}
      <View
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: 20,
          height: 9,
          overflow: 'hidden',
        }}
      >
        <View
          style={{
            width: 20,
            height: 15,
            borderRadius: 4,
            borderWidth: 2,
            borderColor: color,
          }}
        />
      </View>
      {/* Bottom-left arc of outer frame leaving bottom-right open */}
      <View
        style={{
          position: 'absolute',
          top: 9,
          left: 0,
          width: 9,
          height: 6,
          overflow: 'hidden',
        }}
      >
        <View
          style={{
            position: 'absolute',
            top: -9,
            left: 0,
            width: 20,
            height: 15,
            borderRadius: 4,
            borderWidth: 2,
            borderColor: color,
          }}
        />
      </View>
      {/* Bottom-right rounded mini inset window */}
      <View
        style={{
          position: 'absolute',
          right: 0,
          bottom: 0,
          width: 12,
          height: 9,
          borderRadius: 3,
          borderWidth: 2,
          borderColor: color,
        }}
      />
    </View>
  );
}

function computeSafeResumeSec(
  rawSec: number,
  dur: number,
  endCredits: number
): { sec: number; rewound: boolean } {
  if (dur <= 60 || rawSec <= 0) {
    return { sec: Math.max(0, rawSec), rewound: false };
  }
  const triggerSec = endCredits > 15 && dur > endCredits ? dur - endCredits : dur - 15;
  if (rawSec >= Math.max(10, triggerSec - 15)) {
    const rewoundSec = Math.max(0, triggerSec - 120);
    return { sec: rewoundSec, rewound: rewoundSec < rawSec - 10 };
  }
  return { sec: rawSec, rewound: false };
}

function buildPipCuesJsonFromData(
  viCues: ParsedVttCue[],
  enCues: ParsedVttCue[],
  cfg: {
    subShowVi: boolean;
    subShowEn: boolean;
    subReverse: boolean;
    subDelaySec: number;
    subExtendSec: number;
  },
  videoDurationSec?: number
): string {
  if (!cfg.subShowVi && !cfg.subShowEn) return '';
  const delay = cfg.subDelaySec || 0;
  const extend = cfg.subExtendSec || 0;
  const rawVi = cfg.subShowVi ? viCues : [];
  const vi =
    videoDurationSec && videoDurationSec > 30
      ? redistributeWatermarkCuesForDuration(rawVi, videoDurationSec)
      : rawVi;
  const en = cfg.subShowEn ? enCues : [];
  if (vi.length === 0 && en.length === 0) return '';
  const primary = cfg.subReverse && en.length > 0 ? en : vi.length > 0 ? vi : en;
  const secondary = primary === vi ? en : vi;
  const rows: { s: number; e: number; t: string; top?: number }[] = [];
  let secIdx = 0;
  for (let i = 0; i < primary.length; i++) {
    const c = primary[i];
    const isTop = Boolean(c.isTop || isWatermarkSubtitleText(c.text));
    const s = Math.max(0, Number((c.start + delay).toFixed(2)));
    const e = Math.max(s + 0.25, Number((c.end + delay + extend).toFixed(2)));
    let text = c.text.trim();
    if (!isTop && secondary.length > 0) {
      while (secIdx < secondary.length && secondary[secIdx].end < c.start - 0.6) {
        secIdx++;
      }
      if (secIdx < secondary.length) {
        const m = secondary[secIdx];
        if (!m.isTop && m.start <= c.end + 0.6 && m.end >= c.start - 0.6) {
          const secTxt = m.text.trim();
          if (secTxt && secTxt !== text) {
            text = `${text}\n${secTxt}`;
          }
        }
      }
    }
    if (text) {
      rows.push(isTop ? { s, e, t: text, top: 1 } : { s, e, t: text });
    }
  }
  if (rows.length === 0) return '';
  rows.sort((a, b) => a.s - b.s);
  try {
    return JSON.stringify(rows);
  } catch {
    return '';
  }
}

/**
 * Animated buffering play indicator with Skeleton shimmer sweep & breathing pulse (scale up/down).
 */
function BufferingSkeletonCenterButton() {
  const shimmer = useShimmerProgress(true);
  const pulse = useRef(new Animated.Value(0.9)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1.13,
          duration: 620,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.87,
          duration: 620,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  const sweepX = shimmer.interpolate({
    inputRange: [0, 1],
    outputRange: [-78, 78],
  });

  return (
    <Animated.View style={{ transform: [{ scale: pulse }] }}>
      <GlassSurface
        variant="liquid"
        radius={26}
        intensity={28}
        style={[playerSkStyles.centerSkeletonBox]}
      >
        <View style={playerSkStyles.skeletonCircleInner}>
          <Animated.View
            pointerEvents="none"
            style={[playerSkStyles.skeletonShimmerWrap, { transform: [{ translateX: sweepX }] }]}
          >
            <LinearGradient
              colors={['transparent', 'rgba(255,255,255,0.42)', 'transparent']}
              start={{ x: 0, y: 0.2 }}
              end={{ x: 1, y: 0.8 }}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>
          <Ionicons name="play" size={26} color="rgba(255,255,255,0.55)" style={{ marginLeft: 3 }} />
        </View>
      </GlassSurface>
    </Animated.View>
  );
}

/**
 * Animated download button icon showing continuous downward drop motion into tray + glowing pulse.
 */
function DownloadingIconAnim() {
  const arrowY = useRef(new Animated.Value(-4)).current;
  const ringScale = useRef(new Animated.Value(0.88)).current;
  const ringOpacity = useRef(new Animated.Value(0.7)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.parallel([
        Animated.sequence([
          Animated.timing(arrowY, {
            toValue: 3.5,
            duration: 650,
            easing: Easing.inOut(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.timing(arrowY, {
            toValue: -4,
            duration: 500,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
        ]),
        Animated.sequence([
          Animated.timing(ringScale, {
            toValue: 1.15,
            duration: 700,
            easing: Easing.out(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(ringScale, {
            toValue: 0.88,
            duration: 450,
            useNativeDriver: true,
          }),
        ]),
        Animated.sequence([
          Animated.timing(ringOpacity, {
            toValue: 0.25,
            duration: 700,
            useNativeDriver: true,
          }),
          Animated.timing(ringOpacity, {
            toValue: 0.75,
            duration: 450,
            useNativeDriver: true,
          }),
        ]),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [arrowY, ringScale, ringOpacity]);

  return (
    <View style={playerSkStyles.dlAnimWrap}>
      <Animated.View
        pointerEvents="none"
        style={[
          playerSkStyles.dlHaloRing,
          { opacity: ringOpacity, transform: [{ scale: ringScale }] },
        ]}
      />
      <Animated.View style={{ transform: [{ translateY: arrowY }] }}>
        <Feather name="arrow-down" size={16} color="#30D158" />
      </Animated.View>
      <View style={playerSkStyles.dlTrayBar} />
    </View>
  );
}

const playerSkStyles = StyleSheet.create({
  centerSkeletonBox: {
    width: 78,
    height: 78,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skeletonCircleInner: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  skeletonShimmerWrap: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 56,
  },
  dlAnimWrap: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dlHaloRing: {
    position: 'absolute',
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1.5,
    borderColor: '#30D158',
  },
  dlTrayBar: {
    position: 'absolute',
    bottom: 2,
    width: 14,
    height: 2,
    borderRadius: 1,
    backgroundColor: '#30D158',
  },
});

interface PlayerModalSessionProps extends PlayerModalProps {
  recoverySeekSec: number | null;
  onConsumeRecoverySeek: () => void;
  onRecreatePlayerEngine: (resumeSec: number) => void;
}

export function PlayerModal(props: PlayerModalProps) {
  const [engineEpoch, setEngineEpoch] = useState(0);
  const recoverySeekRef = useRef<number | null>(null);
  const lastEngineRecreateAtRef = useRef(0);

  useEffect(() => {
    if (!props.visible || !props.params) {
      recoverySeekRef.current = null;
      lastEngineRecreateAtRef.current = 0;
    }
  }, [props.visible, props.params]);

  const handleConsumeRecoverySeek = useCallback(() => {
    recoverySeekRef.current = null;
  }, []);

  const handleRecreatePlayerEngine = useCallback((resumeSec: number) => {
    const now = Date.now();
    if (now - lastEngineRecreateAtRef.current < 3500) {
      return;
    }
    lastEngineRecreateAtRef.current = now;
    recoverySeekRef.current = resumeSec > 0 ? resumeSec : null;
    setEngineEpoch((e) => e + 1);
  }, []);

  if (!props.visible || !props.params) {
    return null;
  }

  return (
    <PlayerModalSession
      key={`dva-player-engine-${engineEpoch}`}
      {...props}
      recoverySeekSec={recoverySeekRef.current}
      onConsumeRecoverySeek={handleConsumeRecoverySeek}
      onRecreatePlayerEngine={handleRecreatePlayerEngine}
    />
  );
}

function PlayerModalSession({
  visible,
  params,
  pipMinimized = false,
  onMinimizeForPip,
  onRestoreFromPip,
  stopPipRef,
  onClose,
  onSwitchEpisode,
  onSwitchStreamCode,
  onSwitchOfflineItem,
  onEnterOfflineMode,
  onWatchProgressSaved,
  recoverySeekSec,
  onConsumeRecoverySeek,
  onRecreatePlayerEngine,
}: PlayerModalSessionProps) {
  const insets = useSafeAreaInsets();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const { user, isLocked, verifyBiometricsForAction } = useAuth();
  const { settings, updateSetting } = useSettings();

  // Mount two AVPlayers unconditionally for zero-glitch 2-layer ping-pong transitions
  const playerA = useVideoPlayer(null, (p) => {
    p.allowsExternalPlayback = true;
    p.timeUpdateEventInterval = 0.15;
    p.keepScreenOnWhilePlaying = true;
    p.staysActiveInBackground = Boolean(settings.pipEnabled);
    p.showNowPlayingNotification = true;
  });
  const playerB = useVideoPlayer(null, (p) => {
    p.allowsExternalPlayback = true;
    p.timeUpdateEventInterval = 0.15;
    p.keepScreenOnWhilePlaying = true;
    p.staysActiveInBackground = false;
    p.showNowPlayingNotification = false;
  });

  const viewARef = useRef<VideoView | null>(null);
  const viewBRef = useRef<VideoView | null>(null);
  const layerAOpacity = useRef(new Animated.Value(1)).current;
  const layerBOpacity = useRef(new Animated.Value(0)).current;
  const layerAScale = useRef(new Animated.Value(1)).current;
  const layerBScale = useRef(new Animated.Value(1)).current;
  const transitionVeilOpacity = useRef(new Animated.Value(0)).current;
  const [transitionTopLayer, setTransitionTopLayer] = useState<'A' | 'B' | null>(null);
  const crossfadeSeqRef = useRef(0);
  const crossfadePreRollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const crossfadeAudioIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [activeLayer, setActiveLayer] = useState<'A' | 'B'>('A');
  const activeLayerRef = useRef<'A' | 'B'>('A');
  activeLayerRef.current = activeLayer;

  const getActivePlayer = useCallback((): VideoPlayer => {
    return activeLayerRef.current === 'A' ? playerA : playerB;
  }, [playerA, playerB]);

  const getInactivePlayer = useCallback((): VideoPlayer => {
    return activeLayerRef.current === 'A' ? playerB : playerA;
  }, [playerA, playerB]);

  const cancelEpisodeCrossfade = useCallback(
    (opts?: { keepInactiveRunning?: boolean }) => {
      crossfadeSeqRef.current += 1;
      if (crossfadePreRollTimerRef.current) {
        clearTimeout(crossfadePreRollTimerRef.current);
        crossfadePreRollTimerRef.current = null;
      }
      if (crossfadeAudioIntervalRef.current) {
        clearInterval(crossfadeAudioIntervalRef.current);
        crossfadeAudioIntervalRef.current = null;
      }
      layerAOpacity.stopAnimation();
      layerBOpacity.stopAnimation();
      layerAScale.stopAnimation();
      layerBScale.stopAnimation();
      transitionVeilOpacity.stopAnimation();
      layerAScale.setValue(1);
      layerBScale.setValue(1);
      transitionVeilOpacity.setValue(0);
      setTransitionTopLayer(null);

      const curActive = activeLayerRef.current;
      const activeOp = curActive === 'A' ? layerAOpacity : layerBOpacity;
      const inactiveOp = curActive === 'A' ? layerBOpacity : layerAOpacity;
      activeOp.setValue(1);
      inactiveOp.setValue(0);

      const activeP = curActive === 'A' ? playerA : playerB;
      const inactiveP = curActive === 'A' ? playerB : playerA;
      try {
        activeP.volume = 1;
        activeP.muted = false;
      } catch {}
      if (!opts?.keepInactiveRunning) {
        try {
          inactiveP.volume = 0;
          inactiveP.muted = true;
          inactiveP.pause();
        } catch {}
      }
    },
    [layerAOpacity, layerBOpacity, layerAScale, layerBScale, transitionVeilOpacity, playerA, playerB]
  );

  useEffect(() => {
    return () => {
      cancelEpisodeCrossfade();
    };
  }, [cancelEpisodeCrossfade]);

  // Core player UI states
  const [localServerPort, setLocalServerPort] = useState<number>(() =>
    getCachedOfflineMediaServerPort()
  );
  const localServerPortRef = useRef<number>(localServerPort);
  localServerPortRef.current = localServerPort;
  const offlineRetryAttemptedRef = useRef(false);
  const [offlineItems, setOfflineItems] = useState<OfflineDownloadItem[]>(() =>
    getOfflineDownloadsSnapshot()
  );
  const [resolved, setResolved] = useState<StreamResolvedData | null>(null);
  const [detailEpisodes, setDetailEpisodes] = useState<EpisodeItem[]>([]);
  const [moviePosterMeta, setMoviePosterMeta] = useState<{ poster: string; thumb: string }>({
    poster: '',
    thumb: '',
  });
  const [activeStreamCode, setActiveStreamCode] = useState('');
  const [activeEpTitle, setActiveEpTitle] = useState('');
  const [qualityBadge, setQualityBadge] = useState('1080pHD');
  const [inWishlist, setInWishlist] = useState(false);
  const [reaction, setReaction] = useState<'like' | 'dislike' | null>(null);

  // Server orchestration states
  const [servers, setServers] = useState<ServerRuntimeState[]>([]);
  const serversRef = useRef<ServerRuntimeState[]>([]);
  serversRef.current = servers;
  const [activeServerId, setActiveServerId] = useState<BackupServerId | null>(null);
  const activeServerIdRef = useRef<BackupServerId | null>(null);
  activeServerIdRef.current = activeServerId;
  const manualLockedServerRef = useRef<BackupServerId | null>(null);
  const [isManualServerLocked, setIsManualServerLocked] = useState(false);
  const lastAutoFollowUpParentIdRef = useRef<string | null>(null);
  const erroredServersRef = useRef<Set<BackupServerId>>(new Set());
  const pipProxyBrokenRef = useRef(false);
  const mp4ProxyBrokenRef = useRef(false);
  const engineSelfHealedOnceRef = useRef(false);
  const recoverySeekRefLocal = useRef<number | null>(recoverySeekSec);
  recoverySeekRefLocal.current = recoverySeekSec;
  const activeMediaUrlRef = useRef('');
  const activeRawStreamUrlRef = useRef('');
  const activeLoadedPreviewTagRef = useRef<'' | '10p' | '30p'>('');
  const [pingRefreshing, setPingRefreshing] = useState(false);

  // Playback & timeline states
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [firstFrameReady, setFirstFrameReady] = useState(() => recoverySeekSec !== null);
  const [renderSkeleton, setRenderSkeleton] = useState(() => recoverySeekSec === null);
  const skeletonOpacity = useRef(new Animated.Value(0)).current;
  const playerRevealOpacity = useRef(new Animated.Value(recoverySeekSec !== null ? 1 : 0)).current;
  const skeletonShownAtRef = useRef(0);

  const [currentTime, setCurrentTime] = useState(0);
  const currentTimeRef = useRef(0);
  currentTimeRef.current = currentTime;
  const [duration, setDuration] = useState(0);
  const durationRef = useRef(0);
  durationRef.current = duration;
  const [bufferedPos, setBufferedPos] = useState(0);
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const [barWidth, setBarWidth] = useState(400);
  const barWidthRef = useRef(400);
  barWidthRef.current = barWidth;

  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [holdBoostActive, setHoldBoostActive] = useState(false);
  const savedRateBeforeHoldRef = useRef(1.0);
  const [isInPip, setIsInPip] = useState(false);
  const [pipBackdropDismissing, setPipBackdropDismissing] = useState(false);
  const [pipSubHoldAfterStop, setPipSubHoldAfterStop] = useState(false);
  const isInPipRef = useRef(false);
  isInPipRef.current = isInPip;
  const manualUserSeekedRef = useRef(false);
  const lastPipStopAtRef = useRef<number>(0);
  const lastPipRestoreAtRef = useRef<number>(0);
  const sessionUnmountedRef = useRef(false);
  const pipMinimizedRef = useRef(Boolean(pipMinimized));
  pipMinimizedRef.current = Boolean(pipMinimized);
  const onMinimizeForPipRef = useRef(onMinimizeForPip);
  onMinimizeForPipRef.current = onMinimizeForPip;
  const onRestoreFromPipRef = useRef(onRestoreFromPip);
  onRestoreFromPipRef.current = onRestoreFromPip;
  const pipMinimizedRequestedRef = useRef(false);
  const pipRestoreRequestedRef = useRef(false);
  const pipStartedConfirmedRef = useRef(false);
  const pipStartGuardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pipForegroundMinimizeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pipSubHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleCloseRef = useRef<() => void>(() => {});
  const isClosingRef = useRef(false);
  const closeFadeAnim = useRef(new Animated.Value(1)).current;
  const lastSentAudioDspARef = useRef<string | null>(null);
  const lastSentAudioDspBRef = useRef<string | null>(null);
  const audioDspConfigJsonRef = useRef<string>('{"enabled":false,"preattach":true}');
  const lastActiveContrastPresetRef = useRef<'high' | 'very_high' | 'low'>('high');

  // Subtitles & Preload states
  const [vnCues, setVnCues] = useState<ParsedVttCue[]>([]);
  const [enCues, setEnCues] = useState<ParsedVttCue[]>([]);
  const [vnSubUrl, setVnSubUrl] = useState('');
  const [enSubUrl, setEnSubUrl] = useState('');
  const [subReloadNonce, setSubReloadNonce] = useState(0);
  const [isReloadingSubtitles, setIsReloadingSubtitles] = useState(false);
  const [preloadState, setPreloadState] = useState<PreloadVisualState>('idle');
  const preloadStateRef = useRef<PreloadVisualState>('idle');
  preloadStateRef.current = preloadState;
  const preloadedNextRef = useRef<PreloadedNextPackage | null>(null);
  const nextAutoSwitchTriggeredRef = useRef(false);
  const [nextCountdownSec, setNextCountdownSec] = useState<number | null>(null);

  // Seek warning & water-drop banner toast
  const [seekReturnSec, setSeekReturnSec] = useState<number | null>(null);
  const seekReturnTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [toastPayload, setToastPayload] = useState<WaterDropToastPayload | null>(null);
  const toastIdRef = useRef(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // HUD & Popovers & Modals
  const [hudVisible, setHudVisible] = useState(true);
  const hudVisibleRef = useRef(true);
  hudVisibleRef.current = hudVisible;
  const hudHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasAutoHiddenInitialHudRef = useRef(false);
  const userInteractedHudRef = useRef(false);

  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [serverModalOpen, setServerModalOpen] = useState(false);
  const [proxyModalOpen, setProxyModalOpen] = useState(false);
  const [proxyConfig, setProxyConfig] = useState<ProxyRuntimeConfig>(() => getProxyConfig());
  const [episodeModalOpen, setEpisodeModalOpen] = useState(false);
  const [subSettingsOpen, setSubSettingsOpen] = useState(false);
  const [subLivePreviewMode, setSubLivePreviewMode] = useState<'layout' | 'timing' | null>(null);
  const [generalSettingsOpen, setGeneralSettingsOpen] = useState(false);
  const [generalSettingsInitialSubView, setGeneralSettingsInitialSubView] =
    useState<GeneralSubView>('main');
  const [liveAudioState, setLiveAudioState] = useState<NativeAudioLiveState>({
    active: false,
    engineMode: 'bypass',
    route: 'speaker',
    aiScene: 'balanced',
    aiActiveModes: [],
    gainBoostDb: 0,
  });
  const [offlineSheetOpen, setOfflineSheetOpen] = useState(false);
  const [activeSocialTab, setActiveSocialTab] = useState<SocialTabKey | null>(null);
  const activeSocialTabRef = useRef<SocialTabKey | null>(null);
  activeSocialTabRef.current = activeSocialTab;
  const splitProgress = useRef(new Animated.Value(0)).current;
  const [chatUnreadCount, setChatUnreadCount] = useState(0);
  const [chatImageViewer, setChatImageViewer] = useState<ChatImageViewerState | null>(null);
  const chatImageReplyRef = useRef<((msgId: number | undefined, text: string) => Promise<void>) | undefined>(undefined);
  const [pendingWatchPartyInvite, setPendingWatchPartyInvite] = useState<WatchPartyInvite | null>(null);
  const [watchPartyActiveRoomId, setWatchPartyActiveRoomId] = useState(0);
  const watchPartyActiveRoomIdRef = useRef(0);
  watchPartyActiveRoomIdRef.current = watchPartyActiveRoomId;
  const wpNotifyActionRef = useRef<(() => void) | null>(null);
  const [wpSleepTimerOpen, setWpSleepTimerOpen] = useState(false);
  const [wpServerModalTarget, setWpServerModalTarget] = useState<{
    memberId: number;
    memberName: string;
  } | null>(null);
  const [wpSleepCheckSetupTarget, setWpSleepCheckSetupTarget] = useState<{
    targetId: number | 'all';
    targetName: string;
  } | null>(null);
  const [wpInvitePopup, setWpInvitePopup] = useState<WatchPartyInvite | null>(null);
  const lastNotifiedChatMsgIdRef = useRef(0);
  const lastPromptedInviteIdRef = useRef(0);
  const [downloadSuggestVisible, setDownloadSuggestVisible] = useState(false);
  const downloadSuggestVisibleRef = useRef(false);
  downloadSuggestVisibleRef.current = downloadSuggestVisible;
  // [TEMP_TEST_DOWNLOAD_SUGGEST_START]
  const [downloadSuggestTestMode, setDownloadSuggestTestMode] = useState(false);
  // [TEMP_TEST_DOWNLOAD_SUGGEST_END]
  const [autoDownloadDelaySatisfied, setAutoDownloadDelaySatisfied] = useState(false);
  const autoDownloadDelaySatisfiedRef = useRef(false);
  autoDownloadDelaySatisfiedRef.current = autoDownloadDelaySatisfied;
  const activeMovieWatchSecRef = useRef(0);
  const activeMovieWatchVideosIdRef = useRef<number>(0);
  const confirmedAutoDownloadVideosRef = useRef<Set<number>>(new Set());
  const isDownloadedNowRef = useRef(false);
  const isDownloadingNowRef = useRef(false);
  const [castPopupOpen, setCastPopupOpen] = useState(false);
  const [infoPanel, setInfoPanel] = useState<PlayerPanelType>(null);

  // Screen lock (anti-accidental touch) with Face ID / Touch ID unlock
  const [screenLocked, setScreenLocked] = useState(false);
  const screenLockedRef = useRef(false);
  screenLockedRef.current = screenLocked;
  const [lockHintVisible, setLockHintVisible] = useState(false);
  const [unlockingScreen, setUnlockingScreen] = useState(false);
  const unlockingScreenRef = useRef(false);
  unlockingScreenRef.current = unlockingScreen;
  const lockHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Sleep timer
  const [sleepTimerValue, setSleepTimerValue] = useState<SleepTimerSettingValue>(null);
  const [sleepSecondsLeft, setSleepSecondsLeft] = useState<number | null>(null);

  // Lifecycle guards & refs
  const isLockedRef = useRef(isLocked);
  isLockedRef.current = isLocked;
  const prevLockedRef = useRef(isLocked);
  const wasPlayingBeforeLockRef = useRef(false);
  const preBackgroundPlayingRef = useRef<boolean | null>(null);
  const didEnterBackgroundRef = useRef(false);
  const winDimsRef = useRef({ width: winWidth, height: winHeight });
  winDimsRef.current = { width: winWidth, height: winHeight };
  const pipRestoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const initialSeekPendingRef = useRef<{ sec: number; done: boolean }>({ sec: 0, done: true });
  const initialResumeUsedForCodeRef = useRef<string>('');
  const skipNextReloadCodeRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);
  const checkFilePollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastServerProgressPushRef = useRef(0);
  const lastActiveSessionWriteRef = useRef(0);
  const lastAutoQueuedSigRef = useRef('');
  const detailEpisodesVideosIdRef = useRef<number>(0);
  const lastLoadedVideosIdRef = useRef<number>(0);
  const userExplicitlyPausedRef = useRef(false);
  const pendingAutoPlayAfterReplaceRef = useRef(false);
  const pendingSeekRef = useRef<{ targetSec: number; expiresAt: number } | null>(null);
  const replaceSeqRef = useRef(0);
  const fgStallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeStreamCodeRef = useRef('');
  activeStreamCodeRef.current = activeStreamCode;
  const vnSubUrlRef = useRef('');
  vnSubUrlRef.current = vnSubUrl;
  const enSubUrlRef = useRef('');
  enSubUrlRef.current = enSubUrl;
  const rewoundToastPendingRef = useRef(false);
  const lastTapStageRef = useRef<{ time: number; side: 'left' | 'right' | 'center' }>({
    time: 0,
    side: 'center',
  });
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekComboRef = useRef<{
    side: 'left' | 'right' | null;
    totalSec: number;
    lastTapAt: number;
    hideTimer: ReturnType<typeof setTimeout> | null;
  }>({ side: null, totalSec: 0, lastTapAt: 0, hideTimer: null });
  const [seekRipple, setSeekRipple] = useState<{
    side: 'left' | 'right';
    totalSec: number;
    pulseId: number;
  } | null>(null);
  const seekRippleOpacity = useRef(new Animated.Value(0)).current;
  const seekRippleScaleX = useRef(new Animated.Value(0.74)).current;
  const seekRippleScaleY = useRef(new Animated.Value(1.18)).current;
  const seekRippleTranslateY = useRef(new Animated.Value(-12)).current;
  const seekRippleVisibleSideRef = useRef<'left' | 'right' | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdActivatedRef = useRef(false);

  const loadedEpisodeKeyRef = useRef('');
  const lastAutoServerSwitchAtRef = useRef(0);
  const AUTO_SWITCH_COOLDOWN_MS = 45000;
  const BUFFERING_STALL_AUTO_SWITCH_MS = 8000;

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const pipSubCuesJsonRef = useRef('');
  const syncPipSubtitleCues = useCallback(
    (
      nextVnCues: ParsedVttCue[],
      nextEnCues: ParsedVttCue[],
      mediaUrl?: string,
      onlyForUrl = false,
      fallbackDurationSec = 0
    ): string => {
      const json = buildPipCuesJsonFromData(
        nextVnCues,
        nextEnCues,
        {
          subShowVi: settingsRef.current.subShowVi,
          subShowEn: settingsRef.current.subShowEn,
          subReverse: settingsRef.current.subReverse,
          subDelaySec: settingsRef.current.subDelaySec || 0,
          subExtendSec: settingsRef.current.subExtendSec || 0,
        },
        fallbackDurationSec
      );
      if (!onlyForUrl) {
        pipSubCuesJsonRef.current = json;
      }
      if (!onlyForUrl || json) {
        setNativePipSubtitleCues(json, mediaUrl ?? (activeMediaUrlRef.current || undefined), onlyForUrl);
      }
      return json;
    },
    []
  );
  const resolvedRef = useRef<StreamResolvedData | null>(resolved);
  resolvedRef.current = resolved;
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const playbackRateRef = useRef(playbackRate);
  playbackRateRef.current = playbackRate;
  const isBufferingRef = useRef(isBuffering);
  isBufferingRef.current = isBuffering;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const firstFrameReadyRef = useRef(firstFrameReady);
  firstFrameReadyRef.current = firstFrameReady;
  const lastTimeAdvanceRef = useRef<{ layer: 'A' | 'B'; pos: number; at: number } | null>(null);
  const onEnterOfflineModeRef = useRef(onEnterOfflineMode);
  onEnterOfflineModeRef.current = onEnterOfflineMode;
  const onWatchProgressSavedRef = useRef(onWatchProgressSaved);
  onWatchProgressSavedRef.current = onWatchProgressSaved;
  const onSwitchStreamCodeRef = useRef(onSwitchStreamCode);
  onSwitchStreamCodeRef.current = onSwitchStreamCode;
  const handleActivePlayerErrorRef = useRef<() => Promise<void>>(async () => {});

  const isOfflineOnlyMode = Boolean(params?.offlineOnlyMode);

  const ensureLiveLocalPort = useCallback(async (forceRestart = false): Promise<number> => {
    const rootDir = getOfflineRootDir();
    const port = forceRestart
      ? await restartOfflineMediaServer(rootDir)
      : await ensureOfflineMediaServer(rootDir);
    if (port > 0) {
      localServerPortRef.current = port;
      setLocalServerPort(port);
    }
    return port;
  }, []);

  const showToast = useCallback(
    (
      title: string,
      subtitle?: string,
      tone: WaterDropToastPayload['tone'] = 'default',
      icon?: WaterDropToastIcon,
      durationSec = 3
    ) => {
      let resolvedTitle = 'Đặng Việt Anh';
      let resolvedSub = subtitle;
      if (resolvedSub && resolvedSub !== 'Đặng Việt Anh') {
        resolvedTitle = title;
      } else {
        resolvedSub = title;
      }
      const nextId = ++toastIdRef.current;
      setToastPayload({
        id: nextId,
        title: resolvedTitle,
        subtitle: resolvedSub,
        tone,
        durationSec,
        icon,
      });
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      toastTimerRef.current = setTimeout(() => setToastPayload(null), Math.max(1000, durationSec * 1000));
    },
    []
  );

  const clearHudTimer = useCallback(() => {
    if (hudHideTimerRef.current) {
      clearTimeout(hudHideTimerRef.current);
      hudHideTimerRef.current = null;
    }
  }, []);

  const scheduleHudAutoHide = useCallback(
    (delayMs = 3600) => {
      clearHudTimer();
      hudHideTimerRef.current = setTimeout(() => {
        setSpeedMenuOpen(false);
        setMoreMenuOpen(false);
        setHudVisible(false);
      }, delayMs);
    },
    [clearHudTimer]
  );

  const clearLockHintTimer = useCallback(() => {
    if (lockHintTimerRef.current) {
      clearTimeout(lockHintTimerRef.current);
      lockHintTimerRef.current = null;
    }
  }, []);

  const showLockHintWithTimer = useCallback(
    (delayMs = 3500) => {
      setLockHintVisible(true);
      clearLockHintTimer();
      lockHintTimerRef.current = setTimeout(() => {
        lockHintTimerRef.current = null;
        setLockHintVisible(false);
      }, delayMs);
    },
    [clearLockHintTimer]
  );

  const showHudWithTimer = useCallback(
    (delayMs = 3600) => {
      if (screenLockedRef.current) return;
      setHudVisible(true);
      scheduleHudAutoHide(delayMs);
    },
    [scheduleHudAutoHide]
  );
  const showHudWithTimerRef = useRef(showHudWithTimer);
  showHudWithTimerRef.current = showHudWithTimer;

  const clearPipRestoreTimer = useCallback(() => {
    if (pipRestoreTimerRef.current) {
      clearTimeout(pipRestoreTimerRef.current);
      pipRestoreTimerRef.current = null;
    }
  }, []);

  const clearPipTimers = useCallback(() => {
    clearPipRestoreTimer();
    if (pipStartGuardTimerRef.current) {
      clearTimeout(pipStartGuardTimerRef.current);
      pipStartGuardTimerRef.current = null;
    }
    if (pipForegroundMinimizeTimerRef.current) {
      clearTimeout(pipForegroundMinimizeTimerRef.current);
      pipForegroundMinimizeTimerRef.current = null;
    }
    if (pipSubHoldTimerRef.current) {
      clearTimeout(pipSubHoldTimerRef.current);
      pipSubHoldTimerRef.current = null;
    }
  }, [clearPipRestoreTimer]);

  const scheduleLandscapeRestoreAfterPip = useCallback(() => {
    clearPipRestoreTimer();
    pipRestoreTimerRef.current = setTimeout(() => {
      pipRestoreTimerRef.current = null;
      if (
        visible &&
        !isInPipRef.current &&
        !pipMinimizedRef.current &&
        AppState.currentState === 'active' &&
        winDimsRef.current.width < winDimsRef.current.height
      ) {
        ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
      }
    }, 140);
  }, [visible, clearPipRestoreTimer]);

  // Subscriptions: offline store + proxy config + loopback server
  useEffect(() => {
    loadOfflineDownloads().then(setOfflineItems).catch(() => {});
    const unsubDl = subscribeOfflineDownloads(setOfflineItems);
    const unsubProxy = subscribeProxyConfig(setProxyConfig);
    return () => {
      unsubDl();
      unsubProxy();
      clearLockHintTimer();
      if (pipSubHoldTimerRef.current) {
        clearTimeout(pipSubHoldTimerRef.current);
        pipSubHoldTimerRef.current = null;
      }
    };
  }, [clearLockHintTimer]);

  useEffect(() => {
    if (!visible) return;
    ensureOfflineMediaServer(getOfflineRootDir())
      .then((port) => {
        if (port > 0) setLocalServerPort(port);
      })
      .catch(() => {});
  }, [visible]);

  // Keep staysActiveInBackground & Now Playing synced exclusively on the active player layer
  useEffect(() => {
    const pipOn = Boolean(visible && settings.pipEnabled);
    const activeIsA = activeLayer === 'A';
    try {
      playerA.staysActiveInBackground = pipOn && activeIsA;
      playerA.showNowPlayingNotification = Boolean(visible && activeIsA);
      playerB.staysActiveInBackground = pipOn && !activeIsA;
      playerB.showNowPlayingNotification = Boolean(visible && !activeIsA);
    } catch {}
  }, [visible, activeLayer, playerA, playerB, settings.pipEnabled]);

  // Derive current episode list & next episode seamlessly
  const effectiveEpisodes: EpisodeItem[] = useMemo(() => {
    const buildOfflineEps = (): EpisodeItem[] => {
      const vid = params?.videosId || 0;
      const pool =
        params?.offlineEpisodes && params.offlineEpisodes.length > 0
          ? params.offlineEpisodes
          : vid > 0
            ? offlineItems
                .filter((it) => it.status === 'completed' && it.videos_id === vid)
                .sort((a, b) => (a.episode_number || 0) - (b.episode_number || 0))
            : [];
      return pool.map((it, idx) => ({
        episodes_id: it.episode_id || idx + 1,
        seasons_id: 0,
        episodes_name: it.episode_title || `Tập ${it.episode_number || idx + 1}`,
        stream_code: it.stream_code,
        player_url: '',
        full_url: '',
        order: it.episode_number || idx + 1,
      }));
    };

    if (resolved?.episodes && resolved.episodes.length > 0) return resolved.episodes;
    if (detailEpisodes.length > 0) return detailEpisodes;
    if (params?.episodes && params.episodes.length > 0) return params.episodes;
    return buildOfflineEps();
  }, [resolved?.episodes, detailEpisodes, params?.episodes, params?.offlineEpisodes, params?.videosId, offlineItems]);

  const currentNextEpisode = useMemo(() => {
    if (resolved?.next_episode && resolved.next_episode.stream_code !== activeStreamCode) {
      return {
        ep: resolved.next_episode,
        index: resolved.next_episode.index ?? 0,
      };
    }
    if (effectiveEpisodes.length > 1 && activeStreamCode) {
      const idx = effectiveEpisodes.findIndex((e) => e.stream_code === activeStreamCode);
      if (idx >= 0) {
        const parseEpNum = (n?: string) => {
          const m = String(n || '').match(/(\d+(?:\.\d+)?)/);
          return m ? parseFloat(m[1]) : null;
        };
        const firstN = parseEpNum(effectiveEpisodes[0]?.episodes_name);
        const lastN = parseEpNum(effectiveEpisodes[effectiveEpisodes.length - 1]?.episodes_name);
        const isDesc = firstN !== null && lastN !== null && firstN > lastN;
        const nextIdx = isDesc ? idx - 1 : idx + 1;
        if (nextIdx >= 0 && nextIdx < effectiveEpisodes.length) {
          return { ep: effectiveEpisodes[nextIdx], index: nextIdx };
        }
      }
    }
    return null;
  }, [resolved?.next_episode, effectiveEpisodes, activeStreamCode]);

  const matchedOfflineItem = useMemo(() => {
    if (
      params?.offlineItem &&
      params.offlineItem.stream_code === activeStreamCode &&
      (!params.videosId || !params.offlineItem.videos_id || params.offlineItem.videos_id === params.videosId) &&
      (isOfflineOnlyMode ||
        offlineItems.some((i) => i.id === params.offlineItem!.id && i.status === 'completed'))
    ) {
      return params.offlineItem;
    }
    return findCompletedOfflineItem({
      streamCode: activeStreamCode,
      videosId: params?.videosId,
      episodeId: params?.episodeId,
    });
  }, [params?.offlineItem, params?.videosId, params?.episodeId, activeStreamCode, isOfflineOnlyMode, offlineItems]);

  const downloadingOfflineItem = useMemo(() => {
    return (
      offlineItems.find(
        (i) =>
          (activeStreamCode &&
            i.stream_code === activeStreamCode &&
            (!params?.videosId || !i.videos_id || i.videos_id === params.videosId)) ||
          (params?.videosId &&
            params.episodeId &&
            i.videos_id === params.videosId &&
            i.episode_id === params.episodeId) ||
          (params?.videosId &&
            !params.episodeId &&
            !activeStreamCode &&
            i.videos_id === params.videosId &&
            !i.episode_title)
      ) || null
    );
  }, [offlineItems, activeStreamCode, params?.videosId, params?.episodeId]);

  // Persist current watch progress to backend + bidirectional offline sync (returns Promise)
  const persistCurrentProgress = useCallback(
    async (forceFlush = false): Promise<void> => {
      if (!params || !activeStreamCode) return;
      const pos = Math.floor(currentTimeRef.current || 0);
      const dur = Math.floor(durationRef.current || 0);
      if (pos < 3) return;

      const shouldSyncHomeResume = settingsRef.current.resumeOnHome;
      const jobs: Promise<unknown>[] = [];

      if (matchedOfflineItem?.id) {
        const offId = matchedOfflineItem.id;
        jobs.push(
          saveOfflineResumePosition(offId, pos, dur, {
            flushDisk: forceFlush,
          })
            .then(() => {
              if (forceFlush && shouldSyncHomeResume) {
                return syncOfflineItemProgressToServer(offId);
              }
              return undefined;
            })
            .catch(() => {})
        );
      }

      if (!isOfflineOnlyMode && params.videosId > 0) {
        const curCode = activeStreamCodeRef.current || activeStreamCode;
        const resolvedVid = resolvedRef.current?.movie?.videos_id;
        const matchesResolvedMovie = !resolvedVid || resolvedVid === params.videosId;
        const codeBelongsToCurrentMovie =
          Boolean(curCode) &&
          (curCode === params.streamCode ||
            effectiveEpisodes.some((ep) => ep.stream_code === curCode));

        const { episodeNumber, seasonId } = resolveEpisodeMetaFromParams(
          effectiveEpisodes,
          curCode,
          params.episodeNumber,
          params.seasonId,
          params.episodeId
        );
        if (shouldSyncHomeResume && matchesResolvedMovie && codeBelongsToCurrentMovie) {
          jobs.push(
            saveWatchProgressApi({
              videos_id: params.videosId,
              stream_code: curCode,
              position_sec: pos,
              duration_sec: dur,
              episode_number: episodeNumber,
              season_id: seasonId,
              title: params.title,
            }).catch(() => {})
          );
        }
        jobs.push(
          syncOnlineProgressToOffline({
            streamCode: curCode,
            videosId: params.videosId,
            episodeId: params.episodeId,
            positionSec: pos,
            durationSec: dur,
            flushDisk: forceFlush,
          }).catch(() => {})
        );
      }

      await Promise.all(jobs);
    },
    [params, activeStreamCode, matchedOfflineItem?.id, isOfflineOnlyMode, effectiveEpisodes]
  );

  const flushActivePlaybackSessionNow = useCallback(
    (forceSave = false) => {
      if (
        !visible ||
        !params ||
        !activeStreamCodeRef.current ||
        !settingsRef.current.autoResumeOnCrash ||
        userExplicitlyPausedRef.current
      ) {
        return;
      }
      const now = Date.now();
      if (!forceSave && now - lastActiveSessionWriteRef.current < 1800) {
        return;
      }
      lastActiveSessionWriteRef.current = now;
      const { episodeNumber, seasonId } = resolveEpisodeMetaFromParams(
        effectiveEpisodes,
        activeStreamCodeRef.current,
        params.episodeNumber,
        params.seasonId,
        params.episodeId
      );
      void saveActivePlaybackSession({
        active: true,
        updatedAt: now,
        videosId: params.videosId,
        streamCode: activeStreamCodeRef.current,
        episodeId: params.episodeId,
        episodeNumber,
        seasonId,
        title: resolvedRef.current?.title || params.title,
        episodeTitle: formatEpisodeDisplayTitle(
          activeEpTitle || resolvedRef.current?.episode_title || params.episodeTitle
        ),
        posterUrl: moviePosterMeta.poster || params.posterUrl,
        thumbnailUrl: moviePosterMeta.thumb || params.thumbnailUrl,
        positionSec: Math.max(0, Math.floor(currentTimeRef.current || 0)),
        durationSec: Math.max(0, Math.floor(durationRef.current || 0)),
        wasOfflineMode: isOfflineOnlyMode,
        offlineItemId: matchedOfflineItem?.id,
      });
    },
    [
      visible,
      params,
      effectiveEpisodes,
      activeEpTitle,
      moviePosterMeta,
      isOfflineOnlyMode,
      matchedOfflineItem?.id,
    ]
  );

  // Periodic watch progress save every 10s
  useEffect(() => {
    if (!visible || !activeStreamCode) return;
    const iv = setInterval(() => {
      if (isPlaying && !isLockedRef.current && currentTimeRef.current > 3) {
        const now = Date.now();
        if (now - lastServerProgressPushRef.current >= 9500) {
          lastServerProgressPushRef.current = now;
          void persistCurrentProgress(false);
        }
      }
    }, 5000);
    return () => clearInterval(iv);
  }, [visible, activeStreamCode, isPlaying, persistCurrentProgress]);

  // Notify native background download guard while video modal is active so AVAudioSession isn't deactivated
  useEffect(() => {
    setNativeVideoPlaybackActive(Boolean(visible));
    return () => {
      setNativeVideoPlaybackActive(false);
    };
  }, [visible]);

  // Throttle HLS offline download bandwidth to ~50% while actively streaming online
  const isPlayingFromLocalOffline = Boolean(
    activeServerId === '99' ||
      (!activeServerId &&
        matchedOfflineItem?.status === 'completed' &&
        (params?.offlineUri || settings.preferOfflineWhenOnline))
  );
  useEffect(() => {
    const activeOnlineStreaming = Boolean(
      visible && isPlaying && !isOfflineOnlyMode && !isPlayingFromLocalOffline
    );
    setOnlinePlaybackThrottleState({
      activeOnlineStreaming,
      videosId: params?.videosId,
      streamCode: activeStreamCode,
    });
    return () => {
      setOnlinePlaybackThrottleState({ activeOnlineStreaming: false });
    };
  }, [visible, isPlaying, isOfflineOnlyMode, isPlayingFromLocalOffline, params?.videosId, activeStreamCode]);

  // Load media URL into active AVPlayer
  const playServerOnActiveLayer = useCallback(
    async (
      srv: ServerRuntimeState,
      opts: {
        seekToSec?: number;
        serverFileKey: string;
        vnUrl: string;
        enUrl: string;
        title: string;
        autoResume?: boolean;
      }
    ) => {
      cancelEpisodeCrossfade();
      const player = getActivePlayer();
      const inactive = getInactivePlayer();
      try {
        inactive.volume = 0;
        inactive.muted = true;
        inactive.pause();
      } catch {}

      let livePort = localServerPortRef.current;
      if (livePort <= 0 || srv.id === '99') {
        const verifiedPort = await ensureLiveLocalPort(false);
        if (verifiedPort > 0) livePort = verifiedPort;
      }

      let resolvedSrvUrl = srv.streamUrl;
      if (srv.id === '99' && livePort > 0 && /^https?:\/\/127\.0\.0\.1:\d+/i.test(resolvedSrvUrl)) {
        resolvedSrvUrl = resolvedSrvUrl.replace(
          /^https?:\/\/127\.0\.0\.1:\d+/i,
          `http://127.0.0.1:${livePort}`
        );
      }

      const wrapped = wrapUrlForIosNativePlayer({
        rawUrl: resolvedSrvUrl,
        format: srv.format,
        serverId: srv.id,
        vnSubUrl: opts.vnUrl,
        enSubUrl: opts.enUrl,
        localServerPort: livePort,
        pipEnabled: settingsRef.current.pipEnabled,
        pipProxyBroken: pipProxyBrokenRef.current,
        mp4ProxyBroken: mp4ProxyBrokenRef.current,
      });

      if (!wrapped.uri) return;
      const myReplaceSeq = ++replaceSeqRef.current;
      activeMediaUrlRef.current = wrapped.uri;
      activeRawStreamUrlRef.current = srv.streamUrl;
      activeLoadedPreviewTagRef.current = srv.previewTag;
      setActiveServerId(srv.id);
      activeServerIdRef.current = srv.id;
      if (srv.id === '99' && activeStreamCodeRef.current) {
        void setPlayerServerPref(
          paramsRef.current?.videosId || 0,
          activeStreamCodeRef.current,
          '99'
        );
      }
      lastTimeAdvanceRef.current = null;
      setIsBuffering(true);

      const shouldAutoResume =
        opts.autoResume !== undefined
          ? opts.autoResume
          : !userExplicitlyPausedRef.current && !isLockedRef.current;
      pendingAutoPlayAfterReplaceRef.current = shouldAutoResume;

      if (opts.seekToSec && opts.seekToSec > 0) {
        initialSeekPendingRef.current = { sec: opts.seekToSec, done: false };
        pendingSeekRef.current = { targetSec: opts.seekToSec, expiresAt: Date.now() + 7000 };
        currentTimeRef.current = opts.seekToSec;
        setCurrentTime(opts.seekToSec);
      } else {
        initialSeekPendingRef.current = { sec: 0, done: true };
        pendingSeekRef.current = null;
      }

      try {
        if (pipSubCuesJsonRef.current) {
          setNativePipSubtitleCues(pipSubCuesJsonRef.current, wrapped.uri);
        }
        await player.replaceAsync({
          uri: wrapped.uri,
          contentType: wrapped.contentType,
          metadata: { title: opts.title, artist: 'Đặng Việt Anh' },
        });
        if (replaceSeqRef.current !== myReplaceSeq) {
          return;
        }
        player.volume = 1;
        player.muted = false;
        player.playbackRate = playbackRateRef.current;
        if (shouldAutoResume && !isLockedRef.current && !userExplicitlyPausedRef.current) {
          player.play();
        }
        if (player === getActivePlayer()) {
          if (player.playing) {
            if (initialSeekPendingRef.current.done) {
              pendingAutoPlayAfterReplaceRef.current = false;
            }
            setIsPlaying(true);
            setIsBuffering(false);
            setFirstFrameReady(true);
          } else if (player.status === 'readyToPlay') {
            if (
              pendingAutoPlayAfterReplaceRef.current &&
              !userExplicitlyPausedRef.current &&
              !isLockedRef.current
            ) {
              try {
                player.play();
              } catch {}
            }
            if (initialSeekPendingRef.current.done) {
              pendingAutoPlayAfterReplaceRef.current = false;
            }
            if (!shouldAutoResume || userExplicitlyPausedRef.current || isLockedRef.current) {
              setIsBuffering(false);
            } else {
              setIsBuffering(!player.playing);
            }
            setFirstFrameReady(true);
          } else if (player.status === 'idle' && (!shouldAutoResume || userExplicitlyPausedRef.current)) {
            pendingAutoPlayAfterReplaceRef.current = false;
            setIsBuffering(false);
          } else if (player.status === 'error') {
            pendingAutoPlayAfterReplaceRef.current = false;
            void handleActivePlayerErrorRef.current();
          }
        }
      } catch {
        if (replaceSeqRef.current === myReplaceSeq) {
          pendingAutoPlayAfterReplaceRef.current = false;
          void handleActivePlayerErrorRef.current();
        }
      }
    },
    [cancelEpisodeCrossfade, ensureLiveLocalPort, getActivePlayer, getInactivePlayer]
  );

  // When current episode finishes downloading offline while playing online, sync & auto-switch to '99'
  useEffect(() => {
    if (!visible || isOfflineOnlyMode || !matchedOfflineItem || matchedOfflineItem.status !== 'completed') {
      return;
    }
    if (!activeStreamCode || matchedOfflineItem.stream_code !== activeStreamCode) {
      return;
    }
    if (params?.videosId && matchedOfflineItem.videos_id && matchedOfflineItem.videos_id !== params.videosId) {
      return;
    }
    let cancelled = false;
    void (async () => {
      const livePort = await ensureLiveLocalPort(false);
      if (cancelled) return;
      const offMedia = buildOfflineServerUrl(matchedOfflineItem, livePort);
      if (!offMedia.url) return;

      const localSrvObj: ServerRuntimeState = {
        id: '99',
        codeName: 'Phiên 99',
        label: 'Phát từ máy',
        subtitle: 'Tệp ngoại tuyến đã lưu',
        supported: true,
        status: erroredServersRef.current.has('99') ? 'error' : 'ready',
        progress: 100,
        progressLabel: 'Sẵn sàng',
        etaText: '',
        format: offMedia.format,
        preview10pReady: false,
        preview30pReady: false,
        totalSeconds: matchedOfflineItem.duration_sec || 0,
        pingMs: 1,
        pingFailed: false,
        streamUrl: offMedia.url,
        previewTag: '',
        errored: erroredServersRef.current.has('99'),
      };

      const prevList = serversRef.current;
      const has99 = prevList.some((s) => s.id === '99');
      const nextList = has99
        ? prevList.map((s) => (s.id === '99' ? localSrvObj : s))
        : [localSrvObj, ...prevList];
      serversRef.current = nextList;
      setServers(nextList);

      if (
        settingsRef.current.autoOptimalServer &&
        settingsRef.current.preferOfflineWhenOnline &&
        !manualLockedServerRef.current &&
        !erroredServersRef.current.has('99') &&
        activeServerIdRef.current &&
        activeServerIdRef.current !== '99'
      ) {
        const shouldResumeOnOfflineSwitch =
          !userExplicitlyPausedRef.current && !isLockedRef.current;
        lastAutoServerSwitchAtRef.current = Date.now();
        await playServerOnActiveLayer(localSrvObj, {
          seekToSec: currentTimeRef.current,
          serverFileKey: resolvedRef.current?.server_file_key || matchedOfflineItem.server_file_key || '',
          vnUrl: vnSubUrlRef.current,
          enUrl: enSubUrlRef.current,
          title: resolvedRef.current?.title || paramsRef.current?.title || matchedOfflineItem.title,
          autoResume: shouldResumeOnOfflineSwitch,
        });
        showToast('Đã chuyển sang Phát từ máy', 'Tệp ngoại tuyến đã sẵn sàng (1 ms)', 'success', {
          family: 'ionicons',
          name: 'phone-portrait-outline',
          color: '#34D399',
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    visible,
    isOfflineOnlyMode,
    activeStreamCode,
    matchedOfflineItem?.id,
    matchedOfflineItem?.status,
    matchedOfflineItem?.local_uri,
    ensureLiveLocalPort,
    playServerOnActiveLayer,
    showToast,
  ]);

  // If the user deletes the currently-playing offline episode while online, remove Phiên 99 & fail over cleanly
  useEffect(() => {
    if (!visible || isOfflineOnlyMode || matchedOfflineItem) return;
    if (!serversRef.current.some((s) => s.id === '99')) return;
    const without99 = serversRef.current.filter((s) => s.id !== '99');
    serversRef.current = without99;
    setServers(without99);
    if (activeServerIdRef.current === '99') {
      const nextSrv = selectOptimalServer(without99, {
        preferOffline: false,
        watchPosSec: currentTimeRef.current,
      });
      if (nextSrv) {
        void playServerOnActiveLayer(nextSrv, {
          seekToSec: currentTimeRef.current,
          serverFileKey: resolvedRef.current?.server_file_key || '',
          vnUrl: vnSubUrlRef.current,
          enUrl: enSubUrlRef.current,
          title: resolvedRef.current?.title || paramsRef.current?.title || '',
        });
      }
    }
  }, [visible, isOfflineOnlyMode, matchedOfflineItem, playServerOnActiveLayer]);

  const refreshQualityBadge = useCallback(
    (
      sfk: string,
      serverId: BackupServerId,
      mySeq: number,
      fallbackQuality?: string,
      requireActiveServer = false
    ) => {
      if (!sfk || serverId === '99') return;
      probeVideoQualityLabel(
        sfk,
        serverId,
        fallbackQuality ?? resolvedRef.current?.movie?.video_quality
      )
        .then((badge) => {
          if (
            loadSeqRef.current === mySeq &&
            (!requireActiveServer || activeServerIdRef.current === serverId)
          ) {
            setQualityBadge(badge);
          }
        })
        .catch(() => {});
    },
    []
  );

  // Start or restart polling for Phiên 11 / Phiên 36 readiness
  const startCheckFilePolling = useCallback(
    (pollOpts: {
      mySeq: number;
      sfk: string;
      targetStartSec: number;
      hasGgdDirect: boolean;
      vnUrl: string;
      enUrl: string;
      movieTitle: string;
      initialCheckMap?: ServerCheckFileMap;
    }) => {
      const { mySeq, sfk, targetStartSec, hasGgdDirect, vnUrl, enUrl, movieTitle, initialCheckMap } = pollOpts;
      if (!sfk) return;
      if (checkFilePollRef.current) {
        clearInterval(checkFilePollRef.current);
        checkFilePollRef.current = null;
      }

      let res11: CheckFileResult | undefined = initialCheckMap?.['11'];
      let res36: CheckFileResult | undefined = initialCheckMap?.['36'];
      let errStreak11 = 0;
      let errStreak36 = 0;

      const isErrResult = (r: CheckFileResult) =>
        !r.ok || r.status === 'error' || r.status === 'error_disk_quota';

      const needsPollFor = (
        cur: CheckFileResult | undefined,
        errStreak: number,
        id: '11' | '36'
      ): boolean => {
        if (cur?.status === 'success') return false;
        if (
          errStreak >= 6 &&
          activeServerIdRef.current !== id &&
          manualLockedServerRef.current !== id
        ) {
          return false;
        }
        return true;
      };

      const refreshQualityAsync = (serverId: BackupServerId) =>
        refreshQualityBadge(sfk, serverId, mySeq, undefined, true);

      checkFilePollRef.current = setInterval(async () => {
        if (loadSeqRef.current !== mySeq) return;
        const poll11Now = needsPollFor(res11, errStreak11, '11');
        const poll36Now = needsPollFor(res36, errStreak36, '36');
        const [next11, next36] = await Promise.all([
          poll11Now ? checkServerFileStatus(sfk, '11') : Promise.resolve(res11!),
          poll36Now ? checkServerFileStatus(sfk, '36') : Promise.resolve(res36!),
        ]);
        if (loadSeqRef.current !== mySeq) return;

        if (poll11Now) {
          res11 = next11;
          errStreak11 = isErrResult(next11) ? errStreak11 + 1 : 0;
        }
        if (poll36Now) {
          res36 = next36;
          errStreak36 = isErrResult(next36) ? errStreak36 + 1 : 0;
        }

        const pollMap: ServerCheckFileMap = {
          ...(res11 ? { '11': res11 } : {}),
          ...(res36 ? { '36': res36 } : {}),
        };
        const updated = applyCheckFileToServers(serversRef.current, sfk, pollMap, durationRef.current);
        serversRef.current = updated;
        setServers(updated);

        if (!needsPollFor(res11, errStreak11, '11') && !needsPollFor(res36, errStreak36, '36')) {
          if (checkFilePollRef.current) {
            clearInterval(checkFilePollRef.current);
            checkFilePollRef.current = null;
          }
        }

        const curId = activeServerIdRef.current;
        const lockedId = manualLockedServerRef.current;
        const curSrv = updated.find((s) => s.id === curId);
        const loadedTag = activeLoadedPreviewTagRef.current;
        const loadedRawUrl = activeRawStreamUrlRef.current;
        const effectiveWatchPos = initialSeekPendingRef.current.done
          ? currentTimeRef.current
          : Math.max(targetStartSec, currentTimeRef.current);

        // If user manually tapped Phiên 11/36 while it was preparing, switch as soon as eligible
        if ((lockedId === '11' || lockedId === '36') && curId !== lockedId) {
          const lockedSrv = updated.find((s) => s.id === lockedId);
          if (lockedSrv && isServerEligibleForWatchTime(lockedSrv, effectiveWatchPos)) {
            lastAutoServerSwitchAtRef.current = Date.now();
            await playServerOnActiveLayer(lockedSrv, {
              seekToSec: currentTimeRef.current,
              serverFileKey: sfk,
              vnUrl,
              enUrl,
              title: movieTitle,
            });
            refreshQualityAsync(lockedSrv.id);
            showToast(
              `Đã chuyển sang ${lockedSrv.label}`,
              lockedSrv.previewTag
                ? `Xem trước ${lockedSrv.previewTag === '30p' ? '30 phút' : '10 phút'}`
                : 'Máy chủ đã sẵn sàng phát toàn thời lượng',
              lockedSrv.previewTag ? 'info' : 'success',
              {
                family: 'ionicons',
                name: 'server-outline',
                color: lockedSrv.previewTag ? '#38BDF8' : '#34D399',
              }
            );
            return;
          }
        }

        if (!curId || !curSrv || !isServerPlayable(curSrv)) {
          const firstPlayable = selectOptimalServer(updated, {
            preferOffline: settingsRef.current.preferOfflineWhenOnline,
            hasGgdDirect,
            watchPosSec: effectiveWatchPos,
          });
          if (firstPlayable) {
            lastAutoServerSwitchAtRef.current = Date.now();
            await playServerOnActiveLayer(firstPlayable, {
              seekToSec: effectiveWatchPos,
              serverFileKey: sfk,
              vnUrl,
              enUrl,
              title: movieTitle,
            });
            refreshQualityAsync(firstPlayable.id);
          }
          return;
        }

        const curPollRes = curId === '36' ? res36 : res11;
        const effectiveTotalSec = Math.max(
          curPollRes?.total_seconds || 0,
          durationRef.current || 0,
          curSrv.totalSeconds || 0
        );
        if (curId === '11' || curId === '36') {
          if (
            curPollRes?.status === 'success' &&
            curSrv.status === 'ready' &&
            curSrv.streamUrl &&
            (loadedTag !== '' || (loadedRawUrl !== '' && curSrv.streamUrl !== loadedRawUrl))
          ) {
            const preferredTier1 =
              !lockedId && settingsRef.current.autoOptimalServer
                ? selectOptimalServer(
                    updated.filter((s) => s.id === '11' || s.id === '36'),
                    {
                      preferOffline: false,
                      hasGgdDirect,
                      watchPosSec: effectiveWatchPos,
                    }
                  ) || curSrv
                : curSrv;
            lastAutoServerSwitchAtRef.current = Date.now();
            await playServerOnActiveLayer(preferredTier1, {
              seekToSec: currentTimeRef.current,
              serverFileKey: sfk,
              vnUrl,
              enUrl,
              title: movieTitle,
            });
            refreshQualityAsync(preferredTier1.id);
            showToast(
              `Đã nâng cấp ${preferredTier1.label} lên bản đầy đủ`,
              'Phát toàn thời lượng không giới hạn',
              'success',
              {
                family: 'ionicons',
                name: 'server-outline',
                color: '#34D399',
              }
            );
          } else if (
            curPollRes?.preview_30p &&
            effectiveTotalSec >= 3600 &&
            curPollRes.format !== 'mp4' &&
            loadedTag === '10p' &&
            curSrv.previewTag === '30p' &&
            curSrv.streamUrl &&
            curSrv.streamUrl !== loadedRawUrl &&
            effectiveWatchPos < PREVIEW_30P_SAFE_LIMIT_SEC
          ) {
            lastAutoServerSwitchAtRef.current = Date.now();
            await playServerOnActiveLayer(curSrv, {
              seekToSec: currentTimeRef.current,
              serverFileKey: sfk,
              vnUrl,
              enUrl,
              title: movieTitle,
            });
            showToast(
              `${curSrv.label}: Đã mở rộng xem trước 30 phút`,
              'Đang tiếp tục hoàn tất liên kết đầy đủ',
              'info',
              {
                family: 'ionicons',
                name: 'server-outline',
                color: '#38BDF8',
              }
            );
          } else if (
            !lockedId &&
            settingsRef.current.autoOptimalServer &&
            ((loadedTag === '10p' && effectiveWatchPos >= PREVIEW_10P_HARD_LIMIT_SEC) ||
              (loadedTag === '30p' && effectiveWatchPos >= PREVIEW_30P_HARD_LIMIT_SEC))
          ) {
            const fallbackTier2 = selectOptimalServer(updated, {
              preferOffline: settingsRef.current.preferOfflineWhenOnline,
              hasGgdDirect,
              watchPosSec: effectiveWatchPos,
            });
            if (fallbackTier2 && fallbackTier2.id !== curId) {
              lastAutoServerSwitchAtRef.current = Date.now();
              await playServerOnActiveLayer(fallbackTier2, {
                seekToSec: currentTimeRef.current,
                serverFileKey: sfk,
                vnUrl,
                enUrl,
                title: movieTitle,
              });
              refreshQualityAsync(fallbackTier2.id);
              showToast(
                `Đã chuyển sang ${fallbackTier2.label}`,
                'Đoạn xem trước sắp hết, tạm chuyển trong khi chờ máy chủ hoàn tất',
                'info',
                { family: 'ionicons', name: 'server-outline', color: '#38BDF8' }
              );
            }
          }
        } else if (
          settingsRef.current.autoOptimalServer &&
          !lockedId &&
          curId !== '99'
        ) {
          // While running auto-selected Tier 2 (Phiên 40 / Hàn Quốc / fallback):
          // Auto-switch immediately to Phiên 11 / Phiên 36 (prioritizing 11 + ms) when server completes
          // or when _10p (< 8m) / _30p (< 28m) preview becomes eligible — even without buffering!
          const better = selectOptimalServer(updated, {
            preferOffline: settingsRef.current.preferOfflineWhenOnline,
            hasGgdDirect,
            watchPosSec: effectiveWatchPos,
          });
          if (better && (better.id === '99' || better.id === '11' || better.id === '36')) {
            const betterPollRes = better.id === '36' ? res36 : res11;
            lastAutoServerSwitchAtRef.current = Date.now();
            await playServerOnActiveLayer(better, {
              seekToSec: currentTimeRef.current,
              serverFileKey: sfk,
              vnUrl,
              enUrl,
              title: movieTitle,
            });
            refreshQualityAsync(better.id);
            if (better.id === '99') {
              showToast('Đã chuyển sang Phát từ máy', 'Tệp ngoại tuyến đã sẵn sàng', 'success', {
                family: 'ionicons',
                name: 'phone-portrait-outline',
                color: '#34D399',
              });
            } else if (betterPollRes?.status === 'success') {
              showToast(
                `Đã chuyển sang ${better.label}`,
                `Máy chủ tốc độ cao đã hoàn tất (${better.pingMs || 0} ms)`,
                'success',
                { family: 'ionicons', name: 'server-outline', color: '#34D399' }
              );
            } else {
              showToast(
                `Đã chuyển sang ${better.label}`,
                `Xem trước ${better.previewTag === '30p' ? '30 phút' : '10 phút'} (${better.pingMs || 0} ms)`,
                'info',
                { family: 'ionicons', name: 'server-outline', color: '#38BDF8' }
              );
            }
          }
        }
      }, 3200);
    },
    [playServerOnActiveLayer, showToast]
  );

  // Core episode loader (online + offline unified)
  const loadEpisodeByCode = useCallback(
    async (
      streamCodeToLoad: string,
      opts?: { episodeTitleHint?: string; offlineOverride?: OfflineDownloadItem | null }
    ) => {
      if (!params) return;
      let resolvedCode = String(streamCodeToLoad || '').trim();
      if (!resolvedCode && params.videosId > 0 && !isOfflineOnlyMode) {
        try {
          const det = await fetchMovieDetailsApi(params.videosId);
          resolvedCode = String(
            det?.movie?.watch_history?.last_stream_code ||
              det?.movie?.stream_code ||
              ''
          ).trim();
        } catch {}
      }
      if (!resolvedCode) {
        setFirstFrameReady(true);
        setIsBuffering(false);
        return;
      }
      streamCodeToLoad = resolvedCode;
      const mySeq = ++loadSeqRef.current;
      cancelEpisodeCrossfade();
      offlineRetryAttemptedRef.current = false;
      rewoundToastPendingRef.current = false;
      userExplicitlyPausedRef.current = false;
      manualUserSeekedRef.current = false;
      lastAutoServerSwitchAtRef.current = 0;

      if (checkFilePollRef.current) {
        clearInterval(checkFilePollRef.current);
        checkFilePollRef.current = null;
      }

      manualLockedServerRef.current = null;
      setIsManualServerLocked(false);
      erroredServersRef.current = new Set();
      pipProxyBrokenRef.current = false;
      mp4ProxyBrokenRef.current = false;
      engineSelfHealedOnceRef.current = false;
      activeMediaUrlRef.current = '';
      activeRawStreamUrlRef.current = '';
      activeLoadedPreviewTagRef.current = '';
      preloadedNextRef.current = null;
      nextAutoSwitchTriggeredRef.current = false;
      pendingSeekRef.current = null;
      const isSilentEngineRecovery = recoverySeekRefLocal.current !== null;
      setPreloadState('idle');
      setNextCountdownSec(null);
      setSeekReturnSec(null);
      if (isSilentEngineRecovery) {
        setFirstFrameReady(true);
        playerRevealOpacity.stopAnimation();
        playerRevealOpacity.setValue(1);
        setRenderSkeleton(false);
      } else {
        setFirstFrameReady(false);
        playerRevealOpacity.stopAnimation();
        playerRevealOpacity.setValue(0);
        setRenderSkeleton(true);
      }
      setIsPlaying(false);
      setIsBuffering(true);
      lastTimeAdvanceRef.current = null;
      pendingSeekRef.current = null;
      setCurrentTime(0);
      currentTimeRef.current = 0;
      if (!isSilentEngineRecovery) {
        setDuration(0);
        durationRef.current = 0;
      }
      setBufferedPos(0);
      resolvedRef.current = null;
      serversRef.current = [];
      activeStreamCodeRef.current = streamCodeToLoad;
      setActiveStreamCode(streamCodeToLoad);
      if (opts?.episodeTitleHint) setActiveEpTitle(formatEpisodeDisplayTitle(opts.episodeTitleHint));

      hasAutoHiddenInitialHudRef.current = false;
      userInteractedHudRef.current = false;
      setHudVisible(true);

      // Pause both layers cleanly before starting new episode
      try {
        playerA.pause();
        playerB.pause();
      } catch {}

      const validOverride =
        opts?.offlineOverride &&
        opts.offlineOverride.stream_code === streamCodeToLoad &&
        (!params.videosId ||
          !opts.offlineOverride.videos_id ||
          opts.offlineOverride.videos_id === params.videosId)
          ? opts.offlineOverride
          : null;
      const localOffline =
        validOverride ||
        findCompletedOfflineItem({
          streamCode: streamCodeToLoad,
          videosId: params.videosId,
          episodeId: streamCodeToLoad === params.streamCode ? params.episodeId : undefined,
        });

      // Offline-first branch when opened from Offline Library (resolves non-99 statuses accurately without hanging on "Đang kiểm tra")
      if (isOfflineOnlyMode && localOffline) {
        const offlinePool =
          params.offlineEpisodes && params.offlineEpisodes.length > 0
            ? params.offlineEpisodes
            : offlineItems
                .filter((i) => i.status === 'completed' && i.videos_id === localOffline.videos_id)
                .sort((a, b) => (a.episode_number || 0) - (b.episode_number || 0));
        const synthEps: EpisodeItem[] = offlinePool.map((it, idx) => ({
          episodes_id: it.episode_id || idx + 1,
          seasons_id: 0,
          episodes_name: it.episode_title || `Tập ${it.episode_number || idx + 1}`,
          stream_code: it.stream_code,
          player_url: '',
          full_url: '',
          order: it.episode_number || idx + 1,
        }));
        const offIdx = offlinePool.findIndex((i) => i.id === localOffline.id);
        const nextOff =
          offIdx >= 0 && offIdx + 1 < offlinePool.length ? offlinePool[offIdx + 1] : null;
        if (localOffline.local_poster_uri || localOffline.poster_url) {
          setMoviePosterMeta((prev) => ({
            poster: prev.poster || localOffline.local_poster_uri || localOffline.poster_url || '',
            thumb: prev.thumb || localOffline.local_poster_uri || localOffline.poster_url || '',
          }));
        }
        const synthResolved: StreamResolvedData = {
          success: true,
          stream_code: streamCodeToLoad,
          server_file_key: localOffline.server_file_key || '',
          server_movie_title: localOffline.server_movie_title || '',
          title: localOffline.title,
          episode_title: localOffline.episode_title || '',
          can_play_native: true,
          primary_url: localOffline.local_uri,
          stream_type: localOffline.media_format || 'mp4',
          download_mp4_url: '',
          qualities: [],
          subtitles: (localOffline.subtitles || []).map((s) => ({
            label: s.label,
            url: s.local_uri,
            lang: s.lang,
          })),
          skip_intro_sec: localOffline.skip_intro_sec || 0,
          end_credits_sec: localOffline.end_credits_sec || 0,
          next_episode_slug: nextOff?.stream_code || '',
          resume_seconds: localOffline.resume_sec || 0,
          webview_url: '',
          episodes: synthEps,
          next_episode: nextOff
            ? {
                episodes_id: nextOff.episode_id || 0,
                seasons_id: 0,
                episodes_name: nextOff.episode_title || 'Tập tiếp theo',
                stream_code: nextOff.stream_code,
                player_url: '',
                full_url: '',
                order: nextOff.episode_number || 0,
              }
            : null,
        };
        if (loadSeqRef.current !== mySeq) return;
        setResolved(synthResolved);
        setActiveEpTitle(formatEpisodeDisplayTitle(localOffline.episode_title || ''));
        setQualityBadge('1080pHD');
        if (localOffline.duration_sec) setDuration(localOffline.duration_sec);
        const livePort = await ensureLiveLocalPort(false);
        if (loadSeqRef.current !== mySeq) return;
        const srvList = buildInitialServerStates({
          serverFileKey: localOffline.server_file_key || '',
          offlineItem: localOffline,
          localServerPort: livePort,
          resolved: synthResolved,
        });
        setServers(srvList);

        const dual = await loadDualSubtitles({
          serverFileKey: localOffline.server_file_key,
          offlineItem: localOffline,
        });
        if (loadSeqRef.current !== mySeq) return;
        setVnCues(dual.vnCues);
        setEnCues(dual.enCues);
        setVnSubUrl(dual.vnUrl);
        setEnSubUrl(dual.enUrl);
        syncPipSubtitleCues(dual.vnCues, dual.enCues);

        const canUseInitialResume = Boolean(
          params.initialResumeSec &&
            params.initialResumeSec > 0 &&
            params.streamCode === streamCodeToLoad &&
            initialResumeUsedForCodeRef.current !== streamCodeToLoad
        );
        if (canUseInitialResume) {
          initialResumeUsedForCodeRef.current = streamCodeToLoad;
        }
        let initialPos = Math.max(
          localOffline.resume_sec || 0,
          canUseInitialResume ? params.initialResumeSec || 0 : 0,
          recoverySeekRefLocal.current || 0
        );
        if (recoverySeekRefLocal.current && recoverySeekRefLocal.current > 0) {
          onConsumeRecoverySeek();
        }
        if (localOffline.duration_sec && localOffline.duration_sec > 60) {
          const safe = computeSafeResumeSec(
            initialPos,
            localOffline.duration_sec,
            synthResolved.end_credits_sec || 0
          );
          if (safe.rewound) {
            initialPos = safe.sec;
            rewoundToastPendingRef.current = true;
            showToast(
              'Đã tự động lùi lại 2 phút',
              'Phát từ vị trí trước đoạn chuyển tập',
              'info',
              { family: 'ionicons', name: 'play-back-circle-outline', color: '#38BDF8' }
            );
          }
        }
        if (initialPos <= 2 && settingsRef.current.autoSkipIntro && synthResolved.skip_intro_sec > 0) {
          initialPos = synthResolved.skip_intro_sec;
          showToast('Đã bỏ qua đoạn giới thiệu', undefined, 'info', {
            family: 'ionicons',
            name: 'play-skip-forward-outline',
            color: '#38BDF8',
          });
        }
        const offSrv = srvList.find((s) => s.id === '99');
        if (offSrv) {
          await playServerOnActiveLayer(offSrv, {
            seekToSec: initialPos,
            serverFileKey: localOffline.server_file_key || '',
            vnUrl: dual.vnUrl,
            enUrl: dual.enUrl,
            title: localOffline.title,
          });
        }

        // Background status resolution so Phiên 11/36/40/3 never remain stuck on "Đang kiểm tra..."
        void (async () => {
          const isOnline = await probeConnectivity(2400);
          if (loadSeqRef.current !== mySeq) return;
          if (!isOnline) {
            setServers((prev) =>
              prev.map((s) =>
                s.id === '99'
                  ? s
                  : {
                      ...s,
                      status: 'error',
                      pingMs: null,
                      pingFailed: true,
                      progressLabel: 'Mất kết nối',
                    }
              )
            );
            return;
          }

          let sfkBg = localOffline.server_file_key || '';
          let onlineRes: StreamResolvedData | null = null;
          let detailRes: { movie?: any } | null = null;
          if (params.videosId > 0 && (!sfkBg || synthEps.length <= 1)) {
            const [sr, dr] = await Promise.all([
              !sfkBg || synthEps.length <= 1
                ? resolveStreamApi(streamCodeToLoad, params.videosId).catch(() => null)
                : Promise.resolve(null),
              synthEps.length <= 1
                ? fetchMovieDetailsApi(params.videosId).catch(() => null)
                : Promise.resolve(null),
            ]);
            onlineRes = sr;
            detailRes = dr;
            if (loadSeqRef.current !== mySeq) return;
            if (onlineRes?.server_file_key) {
              sfkBg = onlineRes.server_file_key;
            }
          }
          const detailEps: EpisodeItem[] = detailRes?.movie
            ? detailRes.movie.episodes && detailRes.movie.episodes.length > 0
              ? detailRes.movie.episodes
              : detailRes.movie.seasons?.[0]?.episodes || []
            : [];
          if (detailEps.length > 0) {
            detailEpisodesVideosIdRef.current = params.videosId;
            setDetailEpisodes(detailEps);
          }
          if (detailRes?.movie) {
            setInWishlist(Boolean(detailRes.movie.in_wishlist));
            setMoviePosterMeta((prev) => ({
              poster: prev.poster || detailRes?.movie?.poster_url || '',
              thumb: prev.thumb || detailRes?.movie?.thumbnail_url || '',
            }));
          }
          const [pings, cfRes, ggdRes] = await Promise.all([
            measureAllServerPings(true),
            sfkBg ? checkAllBackupFileStatuses(sfkBg) : Promise.resolve(null),
            sfkBg
              ? checkGgdriverApi(sfkBg, onlineRes?.server_movie_title || localOffline.server_movie_title)
              : Promise.resolve({ ggdriver_1: false, ggdriver_2: false, ggdriver_3: false }),
          ]);
          if (loadSeqRef.current !== mySeq) return;
          const combinedEpisodes =
            onlineRes?.episodes && onlineRes.episodes.length > 0
              ? onlineRes.episodes
              : detailEps.length > 0
                ? detailEps
                : synthEps;
          const mergedResolved: StreamResolvedData = {
            ...synthResolved,
            ...(onlineRes || {}),
            episodes: combinedEpisodes,
            next_episode: onlineRes?.next_episode ?? synthResolved.next_episode,
            server_file_key: sfkBg,
          };
          setResolved((prev) => (prev && prev.stream_code === streamCodeToLoad ? mergedResolved : prev));
          let updatedList = buildInitialServerStates({
            serverFileKey: sfkBg,
            offlineItem: localOffline,
            localServerPort: localServerPortRef.current || livePort,
            resolved: mergedResolved,
            ggd: ggdRes,
            pings,
            erroredIds: erroredServersRef.current,
          });
          if (cfRes && sfkBg) {
            updatedList = applyCheckFileToServers(
              updatedList,
              sfkBg,
              { '11': cfRes.check11, '36': cfRes.check36 },
              durationRef.current
            );
          }
          setServers(updatedList);
        })();
        return;
      }

      // Online mode: Instant Local-First Phiên 99 fast path (opens offline file immediately, then updates servers & syncs progress in background)
      const lastSrvPref = getPlayerServerPrefSync(params.videosId, streamCodeToLoad);
      const shouldFastStartOffline = Boolean(
        !isOfflineOnlyMode &&
          localOffline &&
          localOffline.status === 'completed' &&
          (lastSrvPref === '99' || settingsRef.current.preferOfflineWhenOnline)
      );

      if (shouldFastStartOffline && localOffline) {
        const fastStartOpenedAt = Date.now();
        const cachedMeta = getPlayerStreamMetaSync(params.videosId, streamCodeToLoad);
        const fastEpisodes =
          cachedMeta?.episodes && cachedMeta.episodes.length > 0
            ? cachedMeta.episodes
            : params.episodes && params.episodes.length > 0
              ? params.episodes
              : [];
        if (localOffline.local_poster_uri || localOffline.poster_url) {
          setMoviePosterMeta((prev) => ({
            poster: prev.poster || localOffline.local_poster_uri || localOffline.poster_url || '',
            thumb: prev.thumb || localOffline.local_poster_uri || localOffline.poster_url || '',
          }));
        }
        const sfkFast = cachedMeta?.server_file_key || localOffline.server_file_key || '';
        const synthResolved: StreamResolvedData = {
          ...(cachedMeta || {}),
          success: true,
          stream_code: streamCodeToLoad,
          server_file_key: sfkFast,
          server_movie_title: cachedMeta?.server_movie_title || localOffline.server_movie_title || '',
          title: cachedMeta?.title || localOffline.title || params.title,
          episode_title: cachedMeta?.episode_title || localOffline.episode_title || '',
          can_play_native: true,
          primary_url: localOffline.local_uri,
          stream_type: localOffline.media_format || 'mp4',
          download_mp4_url: cachedMeta?.download_mp4_url || '',
          qualities: cachedMeta?.qualities || [],
          subtitles:
            cachedMeta?.subtitles && cachedMeta.subtitles.length > 0
              ? cachedMeta.subtitles
              : (localOffline.subtitles || []).map((s) => ({
                  label: s.label,
                  url: s.local_uri,
                  lang: s.lang,
                })),
          skip_intro_sec: cachedMeta?.skip_intro_sec ?? localOffline.skip_intro_sec ?? 0,
          end_credits_sec: cachedMeta?.end_credits_sec ?? localOffline.end_credits_sec ?? 0,
          next_episode_slug: cachedMeta?.next_episode_slug || '',
          resume_seconds: localOffline.resume_sec || 0,
          webview_url: cachedMeta?.webview_url || '',
          episodes: fastEpisodes,
          next_episode: cachedMeta?.next_episode ?? null,
        };
        if (loadSeqRef.current !== mySeq) return;
        setResolved(synthResolved);
        if (synthResolved.episode_title) {
          setActiveEpTitle(formatEpisodeDisplayTitle(synthResolved.episode_title));
        }
        if (fastEpisodes.length > 0) {
          detailEpisodesVideosIdRef.current = params.videosId;
          setDetailEpisodes(fastEpisodes);
        }
        setQualityBadge('1080pHD');
        if (localOffline.duration_sec) setDuration(localOffline.duration_sec);

        const [livePort, dualLocal] = await Promise.all([
          ensureLiveLocalPort(false),
          loadDualSubtitles({
            serverFileKey: sfkFast,
            resolvedSubtitles: synthResolved.subtitles,
            offlineItem: localOffline,
          }),
        ]);
        if (loadSeqRef.current !== mySeq) return;

        setVnCues(dualLocal.vnCues);
        setEnCues(dualLocal.enCues);
        setVnSubUrl(dualLocal.vnUrl);
        setEnSubUrl(dualLocal.enUrl);
        syncPipSubtitleCues(dualLocal.vnCues, dualLocal.enCues);

        const initialSrvList = buildInitialServerStates({
          serverFileKey: sfkFast,
          offlineItem: localOffline,
          localServerPort: livePort,
          resolved: synthResolved,
          erroredIds: erroredServersRef.current,
        });
        serversRef.current = initialSrvList;
        setServers(initialSrvList);

        const canUseInitialResume = Boolean(
          params.initialResumeSec &&
            params.initialResumeSec > 0 &&
            params.streamCode === streamCodeToLoad &&
            initialResumeUsedForCodeRef.current !== streamCodeToLoad
        );
        if (canUseInitialResume) {
          initialResumeUsedForCodeRef.current = streamCodeToLoad;
        }
        let initialPos = Math.max(
          localOffline.resume_sec || 0,
          canUseInitialResume ? params.initialResumeSec || 0 : 0,
          recoverySeekRefLocal.current || 0
        );
        if (recoverySeekRefLocal.current && recoverySeekRefLocal.current > 0) {
          onConsumeRecoverySeek();
        }
        if (localOffline.duration_sec && localOffline.duration_sec > 60) {
          const safe = computeSafeResumeSec(
            initialPos,
            localOffline.duration_sec,
            synthResolved.end_credits_sec || 0
          );
          if (safe.rewound) {
            initialPos = safe.sec;
            rewoundToastPendingRef.current = true;
            showToast(
              'Đã tự động lùi lại 2 phút',
              'Phát từ vị trí trước đoạn chuyển tập',
              'info',
              { family: 'ionicons', name: 'play-back-circle-outline', color: '#38BDF8' }
            );
          }
        }
        if (initialPos <= 2 && settingsRef.current.autoSkipIntro && synthResolved.skip_intro_sec > 0) {
          initialPos = synthResolved.skip_intro_sec;
          showToast('Đã bỏ qua đoạn giới thiệu', undefined, 'info', {
            family: 'ionicons',
            name: 'play-skip-forward-outline',
            color: '#38BDF8',
          });
        }
        const offSrv = initialSrvList.find((s) => s.id === '99');
        if (offSrv) {
          await playServerOnActiveLayer(offSrv, {
            seekToSec: initialPos,
            serverFileKey: sfkFast,
            vnUrl: dualLocal.vnUrl,
            enUrl: dualLocal.enUrl,
            title: synthResolved.title || localOffline.title,
          });
        }

        // Background hydration of Phiên 11/36/40/Hàn Quốc & server progress sync
        void (async () => {
          try {
            const [resData, serverProgRes, pings] = await Promise.all([
              resolveStreamApi(streamCodeToLoad, params.videosId).catch(() => null),
              params.videosId > 0
                ? fetchWatchProgressApi(streamCodeToLoad, params.videosId).catch(() => null)
                : Promise.resolve(null),
              measureAllServerPings(true),
            ]);
            if (loadSeqRef.current !== mySeq) return;
            if (resData) {
              void setPlayerStreamMeta(params.videosId, streamCodeToLoad, resData);
            }
            const sfk = resData?.server_file_key || sfkFast;
            const mergedResolved: StreamResolvedData = {
              ...synthResolved,
              ...(resData || {}),
              server_file_key: sfk,
              episodes:
                resData?.episodes && resData.episodes.length > 0
                  ? resData.episodes
                  : synthResolved.episodes,
            };
            setResolved((prev) =>
              prev && prev.stream_code === streamCodeToLoad ? mergedResolved : prev
            );
            if (resData?.episode_title) {
              setActiveEpTitle(formatEpisodeDisplayTitle(resData.episode_title));
            }
            if (resData?.movie?.in_wishlist !== undefined) {
              setInWishlist(Boolean(resData.movie.in_wishlist));
            }
            if (resData?.movie?.poster_url || resData?.movie?.thumbnail_url) {
              setMoviePosterMeta({
                poster: resData.movie?.poster_url || params.posterUrl || '',
                thumb: resData.movie?.thumbnail_url || params.thumbnailUrl || '',
              });
            }
            if (resData?.episodes && resData.episodes.length > 0) {
              detailEpisodesVideosIdRef.current = resData.movie?.videos_id || params.videosId;
              setDetailEpisodes(resData.episodes);
            }

            const [checkFileRes, apiGgd] = await Promise.all([
              sfk ? checkAllBackupFileStatuses(sfk) : Promise.resolve(null),
              sfk &&
              !resData?.ggdriver_1 &&
              !resData?.ggdriver_2 &&
              !resData?.ggdriver_3
                ? checkGgdriverApi(sfk, resData?.server_movie_title || localOffline.server_movie_title)
                : Promise.resolve({
                    ggdriver_1: Boolean(resData?.ggdriver_1),
                    ggdriver_2: Boolean(resData?.ggdriver_2),
                    ggdriver_3: Boolean(resData?.ggdriver_3),
                  }),
            ]);
            if (loadSeqRef.current !== mySeq) return;

            let bgServers = buildInitialServerStates({
              serverFileKey: sfk,
              offlineItem: localOffline,
              localServerPort: localServerPortRef.current || livePort,
              resolved: mergedResolved,
              ggd: apiGgd,
              pings,
              erroredIds: erroredServersRef.current,
            });
            if (checkFileRes && sfk) {
              const checkMap: ServerCheckFileMap = {
                '11': checkFileRes.check11,
                '36': checkFileRes.check36,
              };
              bgServers = applyCheckFileToServers(bgServers, sfk, checkMap, durationRef.current);
              triggerMissingBackupPrepares(sfk, checkMap);
              if (
                checkFileRes.check11.status !== 'success' ||
                checkFileRes.check36.status !== 'success'
              ) {
                startCheckFilePolling({
                  mySeq,
                  sfk,
                  targetStartSec: currentTimeRef.current,
                  hasGgdDirect: Boolean(
                    apiGgd.ggdriver_1 || apiGgd.ggdriver_2 || apiGgd.ggdriver_3
                  ),
                  vnUrl: vnSubUrlRef.current,
                  enUrl: enSubUrlRef.current,
                  movieTitle: mergedResolved.title || params.title,
                  initialCheckMap: checkMap,
                });
              }
            }
            serversRef.current = bgServers;
            setServers(bgServers);

            // Load online subtitles if local subtitles were missing
            if (sfk && (!dualLocal.vnCues.length || !dualLocal.enCues.length)) {
              const { vnUrl: autoVnUrl, enUrl: autoEnUrl } = buildSubtitleUrls(sfk);
              const effVn = autoVnUrl || resData?.subtitles?.find((s) => s.lang === 'vi')?.url || '';
              const effEn = autoEnUrl || resData?.subtitles?.find((s) => s.lang === 'en')?.url || '';
              const dualOnline = await loadDualSubtitles({
                serverFileKey: sfk,
                resolvedSubtitles: resData?.subtitles,
                offlineItem: localOffline,
              });
              if (loadSeqRef.current !== mySeq) return;
              if (dualOnline.vnCues.length > dualLocal.vnCues.length) {
                setVnCues(dualOnline.vnCues);
                setVnSubUrl(effVn);
              }
              if (dualOnline.enCues.length > dualLocal.enCues.length) {
                setEnCues(dualOnline.enCues);
                setEnSubUrl(effEn);
              }
              if (
                dualOnline.vnCues.length > dualLocal.vnCues.length ||
                dualOnline.enCues.length > dualLocal.enCues.length
              ) {
                syncPipSubtitleCues(
                  dualOnline.vnCues.length > dualLocal.vnCues.length
                    ? dualOnline.vnCues
                    : dualLocal.vnCues,
                  dualOnline.enCues.length > dualLocal.enCues.length
                    ? dualOnline.enCues
                    : dualLocal.enCues
                );
              }
            }

            // Auto-sync server resume position within first 5.5s if user hasn't manually seeked
            const serverResumeSec = Math.max(
              serverProgRes?.resume_seconds || 0,
              resData?.resume_seconds || 0
            );
            if (
              Date.now() - fastStartOpenedAt <= 5500 &&
              !manualUserSeekedRef.current &&
              serverResumeSec > currentTimeRef.current + 8
            ) {
              const durNow = durationRef.current || localOffline.duration_sec || 0;
              const creditsSec = mergedResolved.end_credits_sec || 0;
              const safe =
                durNow > 60
                  ? computeSafeResumeSec(serverResumeSec, durNow, creditsSec)
                  : { sec: serverResumeSec, rewound: false };
              if (safe.sec > currentTimeRef.current + 6) {
                const activeP = getActivePlayer();
                try {
                  activeP.currentTime = safe.sec;
                  currentTimeRef.current = safe.sec;
                  setCurrentTime(safe.sec);
                  showToast('Đã đồng bộ vị trí từ máy chủ', undefined, 'info', {
                    family: 'ionicons',
                    name: 'sync-outline',
                    color: '#38BDF8',
                  });
                } catch {}
              }
            }
          } catch {}
        })();
        return;
      }

      // Online mode (with Local-First Phiên 99 support + full 11/36/40/3 engine)
      try {
        const [resData, serverProgRes, livePort] = await Promise.all([
          resolveStreamApi(streamCodeToLoad, params.videosId),
          params.videosId > 0
            ? fetchWatchProgressApi(streamCodeToLoad, params.videosId).catch(() => null)
            : Promise.resolve(null),
          ensureLiveLocalPort(false),
        ]);
        if (loadSeqRef.current !== mySeq) return;

        void setPlayerStreamMeta(params.videosId, streamCodeToLoad, resData);
        setResolved(resData);
        if (resData.episode_title) setActiveEpTitle(formatEpisodeDisplayTitle(resData.episode_title));
        if (resData.movie?.in_wishlist !== undefined) {
          setInWishlist(Boolean(resData.movie.in_wishlist));
        }
        if (resData.movie?.poster_url || resData.movie?.thumbnail_url) {
          setMoviePosterMeta({
            poster: resData.movie?.poster_url || params.posterUrl || '',
            thumb: resData.movie?.thumbnail_url || params.thumbnailUrl || '',
          });
        }
        if (resData.episodes && resData.episodes.length > 0) {
          detailEpisodesVideosIdRef.current = resData.movie?.videos_id || params.videosId;
          setDetailEpisodes(resData.episodes);
        }

        const sfk = resData.server_file_key || localOffline?.server_file_key || '';
        const { vnUrl: autoVnUrl, enUrl: autoEnUrl } = buildSubtitleUrls(sfk);
        const effectiveVnUrl = autoVnUrl || resData.subtitles.find((s) => s.lang === 'vi')?.url || '';
        const effectiveEnUrl = autoEnUrl || resData.subtitles.find((s) => s.lang === 'en')?.url || '';

        // Load subtitles, measure pings, check GGD & Phiên 11/36 in parallel
        const [dualSubs, pings, checkFileRes, apiGgd] = await Promise.all([
          loadDualSubtitles({
            serverFileKey: sfk,
            resolvedSubtitles: resData.subtitles,
            offlineItem: localOffline,
          }),
          measureAllServerPings(Boolean(localOffline)),
          sfk ? checkAllBackupFileStatuses(sfk) : Promise.resolve(null),
          sfk &&
          !resData.ggdriver_1 &&
          !resData.ggdriver_2 &&
          !resData.ggdriver_3
            ? checkGgdriverApi(sfk, resData.server_movie_title)
            : Promise.resolve({
                ggdriver_1: Boolean(resData.ggdriver_1),
                ggdriver_2: Boolean(resData.ggdriver_2),
                ggdriver_3: Boolean(resData.ggdriver_3),
              }),
        ]);
        if (loadSeqRef.current !== mySeq) return;

        setVnCues(dualSubs.vnCues);
        setEnCues(dualSubs.enCues);
        setVnSubUrl(effectiveVnUrl);
        setEnSubUrl(effectiveEnUrl);
        syncPipSubtitleCues(dualSubs.vnCues, dualSubs.enCues);

        let initialServers = buildInitialServerStates({
          serverFileKey: sfk,
          offlineItem: localOffline,
          localServerPort: livePort,
          resolved: resData,
          ggd: apiGgd,
          pings,
          erroredIds: erroredServersRef.current,
        });

        const serverResumeSec =
          serverProgRes &&
          serverProgRes.resume_seconds > (resData.resume_seconds || 0)
            ? serverProgRes.resume_seconds
            : resData.resume_seconds || 0;
        const offlineResumeSec = localOffline?.resume_sec || 0;
        const canUseInitialResume = Boolean(
          params.initialResumeSec &&
            params.initialResumeSec > 0 &&
            params.streamCode === streamCodeToLoad &&
            initialResumeUsedForCodeRef.current !== streamCodeToLoad
        );
        if (canUseInitialResume) {
          initialResumeUsedForCodeRef.current = streamCodeToLoad;
        }
        let targetStartSec = Math.max(
          serverResumeSec,
          offlineResumeSec,
          canUseInitialResume ? params.initialResumeSec || 0 : 0,
          recoverySeekRefLocal.current || 0
        );
        if (recoverySeekRefLocal.current && recoverySeekRefLocal.current > 0) {
          onConsumeRecoverySeek();
        }
        if (
          targetStartSec <= 3 &&
          settingsRef.current.autoSkipIntro &&
          resData.skip_intro_sec > 0
        ) {
          targetStartSec = resData.skip_intro_sec;
          showToast('Đã bỏ qua đoạn giới thiệu', undefined, 'info', {
            family: 'ionicons',
            name: 'play-skip-forward-outline',
            color: '#38BDF8',
          });
        }

        if (checkFileRes) {
          const checkMap: ServerCheckFileMap = {
            '11': checkFileRes.check11,
            '36': checkFileRes.check36,
          };
          initialServers = applyCheckFileToServers(initialServers, sfk, checkMap, durationRef.current);
          triggerMissingBackupPrepares(sfk, checkMap);
        }
        serversRef.current = initialServers;
        setServers(initialServers);

        const hasGgdDirect = Boolean(
          apiGgd.ggdriver_1 || apiGgd.ggdriver_2 || apiGgd.ggdriver_3
        );
        const chosen = selectOptimalServer(initialServers, {
          preferOffline: settingsRef.current.preferOfflineWhenOnline,
          hasGgdDirect,
          watchPosSec: targetStartSec,
        });

        if (chosen) {
          await playServerOnActiveLayer(chosen, {
            seekToSec: targetStartSec,
            serverFileKey: sfk,
            vnUrl: effectiveVnUrl,
            enUrl: effectiveEnUrl,
            title: resData.title || params.title,
          });
          refreshQualityBadge(sfk, chosen.id, mySeq, resData.movie?.video_quality);
        } else {
          setFirstFrameReady(true);
          setIsBuffering(false);
        }

        // Poll Phiên 11 / Phiên 36 progress while preparing so user sees live % & auto-upgrades to 100%
        if (
          sfk &&
          (!checkFileRes ||
            checkFileRes.check11.status !== 'success' ||
            checkFileRes.check36.status !== 'success')
        ) {
          startCheckFilePolling({
            mySeq,
            sfk,
            targetStartSec,
            hasGgdDirect,
            vnUrl: effectiveVnUrl,
            enUrl: effectiveEnUrl,
            movieTitle: resData.title || params.title,
            initialCheckMap: checkFileRes
              ? { '11': checkFileRes.check11, '36': checkFileRes.check36 }
              : undefined,
          });
        }
      } catch {
        setFirstFrameReady(true);
        setIsBuffering(false);
        const offFallback = serversRef.current.find(
          (s) => s.id === '99' && Boolean(s.streamUrl)
        );
        if (offFallback) {
          const prevResolved = resolvedRef.current as {
            server_file_key?: string;
            title?: string;
          } | null;
          void playServerOnActiveLayer(offFallback, {
            seekToSec: currentTimeRef.current,
            serverFileKey: prevResolved?.server_file_key || '',
            vnUrl: vnSubUrlRef.current || '',
            enUrl: enSubUrlRef.current || '',
            title: prevResolved?.title || params.title || '',
          });
          showToast('Mất kết nối', 'Đang phát từ bộ nhớ máy', 'warning', {
            family: 'ionicons',
            name: 'cloud-offline-outline',
            color: '#FBBF24',
          });
          return;
        }
        handleCloseRef.current();
        showNetworkRequiredAlert('playback', params.title);
      }
    },
    [
      params,
      isOfflineOnlyMode,
      ensureLiveLocalPort,
      cancelEpisodeCrossfade,
      playerA,
      playerB,
      playServerOnActiveLayer,
      startCheckFilePolling,
      showToast,
    ]
  );

  const loadEpisodeByCodeRef = useRef(loadEpisodeByCode);
  loadEpisodeByCodeRef.current = loadEpisodeByCode;

  // Preload next episode silently into inactive AVPlayer layer at T - outro - 120s
  const preloadNextEpisodeToInactiveLayer = useCallback(async () => {
    if (!currentNextEpisode || preloadStateRef.current !== 'idle') return;
    setPreloadState('loading');
    preloadStateRef.current = 'loading';

    const targetEp = currentNextEpisode.ep;
    const sfkHint = resolvedRef.current?.next_episode_meta?.server_file_key || '';

    try {
      const localNextOff = findCompletedOfflineItem({
        streamCode: targetEp.stream_code,
        videosId: params?.videosId,
        episodeId: targetEp.episodes_id,
      });

      const nextResolved = await resolveStreamApi(targetEp.stream_code, params?.videosId).catch(
        () => null
      );

      const livePort = await ensureLiveLocalPort(false);

      if (
        localNextOff &&
        localNextOff.local_uri &&
        (isOfflineOnlyMode || settingsRef.current.preferOfflineWhenOnline)
      ) {
        const offUrl = buildOfflineServerUrl(localNextOff, livePort);
        const nextSfk = sfkHint || nextResolved?.server_file_key || localNextOff.server_file_key || '';
        const [dual, pings, cfRes, ggdRes] = await Promise.all([
          loadDualSubtitles({
            serverFileKey: nextSfk,
            resolvedSubtitles: nextResolved?.subtitles,
            offlineItem: localNextOff,
          }),
          isOfflineOnlyMode
            ? Promise.resolve({ ping99: 1, ping11: null, ping36: null, ping40: null, ping3: null })
            : measureAllServerPings(true),
          !isOfflineOnlyMode && nextSfk ? checkAllBackupFileStatuses(nextSfk) : Promise.resolve(null),
          !isOfflineOnlyMode &&
          nextSfk &&
          !nextResolved?.ggdriver_1 &&
          !nextResolved?.ggdriver_2 &&
          !nextResolved?.ggdriver_3
            ? checkGgdriverApi(nextSfk, nextResolved?.server_movie_title || localNextOff.server_movie_title)
            : Promise.resolve({
                ggdriver_1: Boolean(nextResolved?.ggdriver_1),
                ggdriver_2: Boolean(nextResolved?.ggdriver_2),
                ggdriver_3: Boolean(nextResolved?.ggdriver_3),
              }),
        ]);
        const offlineNextCheckMap: ServerCheckFileMap | null = cfRes
          ? { '11': cfRes.check11, '36': cfRes.check36 }
          : null;
        if (!isOfflineOnlyMode && nextSfk && offlineNextCheckMap) {
          triggerMissingBackupPrepares(nextSfk, offlineNextCheckMap);
        }
        let nextServers = buildInitialServerStates({
          serverFileKey: nextSfk,
          offlineItem: localNextOff,
          localServerPort: livePort,
          resolved: nextResolved || undefined,
          ggd: ggdRes,
          pings,
        });
        if (isOfflineOnlyMode) {
          nextServers = nextServers.map((s) =>
            s.id === '99'
              ? s
              : {
                  ...s,
                  status: 'error',
                  pingFailed: true,
                  progressLabel: 'Chế độ ngoại tuyến',
                }
          );
        } else if (offlineNextCheckMap && nextSfk) {
          nextServers = applyCheckFileToServers(
            nextServers,
            nextSfk,
            offlineNextCheckMap,
            nextResolved?.skip_intro_sec || localNextOff.skip_intro_sec || 0
          );
        }
        const nextSkip =
          nextResolved?.skip_intro_sec ??
          resolvedRef.current?.next_episode_meta?.skip_intro_sec ??
          localNextOff.skip_intro_sec ??
          0;
        const nextEndCredits =
          nextResolved?.end_credits_sec ??
          resolvedRef.current?.next_episode_meta?.end_credits_sec ??
          localNextOff.end_credits_sec ??
          0;
        const pkg: PreloadedNextPackage = {
          streamCode: targetEp.stream_code,
          episode: targetEp,
          episodeIndex: currentNextEpisode.index,
          resolved: nextResolved || {
            success: true,
            stream_code: targetEp.stream_code,
            can_play_native: true,
            primary_url: offUrl.url,
            stream_type: offUrl.format,
            download_mp4_url: '',
            qualities: [],
            subtitles: [],
            skip_intro_sec: nextSkip,
            end_credits_sec: nextEndCredits,
            next_episode_slug: '',
            resume_seconds: 0,
            webview_url: '',
          },
          vnCues: dual.vnCues,
          enCues: dual.enCues,
          vnUrl: dual.vnUrl,
          enUrl: dual.enUrl,
          serverId: '99',
          serverLabel: 'Phát từ máy',
          streamUrl: offUrl.url,
          qualityLabel: '1080pHD',
          skipIntroSec: nextSkip,
          endCreditsSec: nextEndCredits,
          subHighRaw: nextResolved?.sub_high || '',
          offlineItem: localNextOff,
          servers: nextServers,
        };
        preloadedNextRef.current = pkg;
        const inactive = getInactivePlayer();
        inactive.muted = true;
        inactive.volume = 0;
        await inactive.replaceAsync({
          uri: offUrl.url,
          contentType: offUrl.format === 'hls' ? 'hls' : 'progressive',
        });
        return;
      }

      if (!nextResolved) {
        setPreloadState('failed');
        return;
      }

      const nextSfk = nextResolved.server_file_key || sfkHint;
      const [dual, pings, cfRes, ggdRes] = await Promise.all([
        loadDualSubtitles({
          serverFileKey: nextSfk,
          resolvedSubtitles: nextResolved.subtitles,
        }),
        measureAllServerPings(false),
        nextSfk ? checkAllBackupFileStatuses(nextSfk) : Promise.resolve(null),
        nextSfk && !nextResolved.ggdriver_1 && !nextResolved.ggdriver_2 && !nextResolved.ggdriver_3
          ? checkGgdriverApi(nextSfk, nextResolved.server_movie_title)
          : Promise.resolve({
              ggdriver_1: Boolean(nextResolved.ggdriver_1),
              ggdriver_2: Boolean(nextResolved.ggdriver_2),
              ggdriver_3: Boolean(nextResolved.ggdriver_3),
            }),
      ]);

      const onlineNextCheckMap: ServerCheckFileMap | null = cfRes
        ? { '11': cfRes.check11, '36': cfRes.check36 }
        : null;
      if (nextSfk && onlineNextCheckMap) {
        triggerMissingBackupPrepares(nextSfk, onlineNextCheckMap);
      }

      let nextServers = buildInitialServerStates({
        serverFileKey: nextSfk,
        localServerPort: livePort,
        resolved: nextResolved,
        ggd: ggdRes,
        pings,
      });
      if (onlineNextCheckMap) {
        nextServers = applyCheckFileToServers(
          nextServers,
          nextSfk,
          onlineNextCheckMap,
          nextResolved.skip_intro_sec || 0
        );
      }

      const best = selectOptimalServer(nextServers, {
        preferOffline: settingsRef.current.preferOfflineWhenOnline,
        hasGgdDirect: Boolean(ggdRes.ggdriver_1 || ggdRes.ggdriver_2 || ggdRes.ggdriver_3),
        watchPosSec: nextResolved.skip_intro_sec || 0,
      });

      if (!best || !best.streamUrl) {
        setPreloadState('failed');
        return;
      }

      const wrapped = wrapUrlForIosNativePlayer({
        rawUrl: best.streamUrl,
        format: best.format,
        serverId: best.id,
        vnSubUrl: dual.vnUrl,
        enSubUrl: dual.enUrl,
        localServerPort: livePort,
        pipEnabled: settingsRef.current.pipEnabled,
        pipProxyBroken: pipProxyBrokenRef.current,
        mp4ProxyBroken: mp4ProxyBrokenRef.current,
      });

      const pkg: PreloadedNextPackage = {
        streamCode: targetEp.stream_code,
        episode: targetEp,
        episodeIndex: currentNextEpisode.index,
        resolved: nextResolved,
        vnCues: dual.vnCues,
        enCues: dual.enCues,
        vnUrl: dual.vnUrl,
        enUrl: dual.enUrl,
        serverId: best.id,
        serverLabel: best.label,
        streamUrl: wrapped.uri,
        qualityLabel: qualityBadge,
        skipIntroSec: nextResolved.skip_intro_sec || 0,
        endCreditsSec: nextResolved.end_credits_sec || 0,
        subHighRaw: nextResolved.sub_high || '',
        offlineItem: null,
        servers: nextServers,
      };
      preloadedNextRef.current = pkg;

      syncPipSubtitleCues(
        dual.vnCues,
        dual.enCues,
        wrapped.uri,
        true,
        nextResolved.end_credits_sec > 30 ? nextResolved.end_credits_sec + 120 : 0
      );

      const inactive = getInactivePlayer();
      inactive.muted = true;
      inactive.volume = 0;
      await inactive.replaceAsync({
        uri: wrapped.uri,
        contentType: wrapped.contentType,
        metadata: { title: nextResolved.title || params?.title || '', artist: 'Đặng Việt Anh' },
      });
    } catch {
      setPreloadState('failed');
    }
  }, [currentNextEpisode, isOfflineOnlyMode, params?.videosId, params?.title, ensureLiveLocalPort, qualityBadge, getInactivePlayer]);

  // Execute seamless 2-layer crossfade switch when preloaded next episode is ready
  const triggerSwitchToNextEpisode = useCallback(() => {
    if (!currentNextEpisode) return;
    persistCurrentProgress(true);
    setNextCountdownSec(null);

    if (settingsRef.current.autoDubNext && !settingsRef.current.subAiVoiceEnabled) {
      void updateSetting('subAiVoiceEnabled', true);
    }

    const pkg = preloadedNextRef.current;
    if (
      pkg &&
      pkg.streamCode === currentNextEpisode.ep.stream_code &&
      preloadStateRef.current === 'ready'
    ) {
      if (checkFilePollRef.current) {
        clearInterval(checkFilePollRef.current);
        checkFilePollRef.current = null;
      }

      cancelEpisodeCrossfade({ keepInactiveRunning: true });
      const myFadeSeq = ++crossfadeSeqRef.current;

      const oldLayer = activeLayerRef.current;
      const newLayer: 'A' | 'B' = oldLayer === 'A' ? 'B' : 'A';
      const oldPlayer = oldLayer === 'A' ? playerA : playerB;
      const promotedPlayer = newLayer === 'A' ? playerA : playerB;
      const oldOpacity = oldLayer === 'A' ? layerAOpacity : layerBOpacity;
      const newOpacity = newLayer === 'A' ? layerAOpacity : layerBOpacity;
      const oldScale = oldLayer === 'A' ? layerAScale : layerBScale;
      const newScale = newLayer === 'A' ? layerAScale : layerBScale;
      const useSmoothTransition = Boolean(settingsRef.current.transitionEffectEnabled);

      if (!useSmoothTransition) {
        try {
          if (pkg.skipIntroSec > 0 && promotedPlayer.currentTime < pkg.skipIntroSec) {
            promotedPlayer.currentTime = pkg.skipIntroSec;
          }
          promotedPlayer.playbackRate = playbackRateRef.current;
          promotedPlayer.volume = 1;
          promotedPlayer.muted = false;
          if (!isLockedRef.current) {
            if (settingsRef.current.audioEnhanceEnabled && pkg.resolved?.stream_type !== 'hls') {
              try {
                const preRollAudioJson = audioDspConfigJsonRef.current;
                (promotedPlayer as any)?.setDvaAudioConfig?.(preRollAudioJson);
                if (newLayer === 'A') {
                  lastSentAudioDspARef.current = preRollAudioJson;
                } else {
                  lastSentAudioDspBRef.current = preRollAudioJson;
                }
              } catch {}
            }
            promotedPlayer.play();
          }
        } catch {}

        newOpacity.setValue(1);
        oldOpacity.setValue(0);
        oldScale.setValue(1);
        newScale.setValue(1);
        transitionVeilOpacity.setValue(0);
        setTransitionTopLayer(null);
        try {
          oldPlayer.volume = 0;
          oldPlayer.muted = true;
          oldPlayer.pause();
        } catch {}
      } else {
        // Phase 1 — Silent Pre-Roll (220ms): prepare incoming layer seamlessly underneath old episode
        setTransitionTopLayer(oldLayer);
        oldOpacity.setValue(1);
        oldScale.setValue(1);
        newOpacity.setValue(1);
        newScale.setValue(1.03);
        transitionVeilOpacity.setValue(0);

        try {
          if (pkg.skipIntroSec > 0 && promotedPlayer.currentTime < pkg.skipIntroSec) {
            promotedPlayer.currentTime = pkg.skipIntroSec;
          }
          promotedPlayer.playbackRate = playbackRateRef.current;
          promotedPlayer.volume = 0;
          promotedPlayer.muted = false;
          if (!isLockedRef.current) {
            if (settingsRef.current.audioEnhanceEnabled && pkg.resolved?.stream_type !== 'hls') {
              try {
                const preRollAudioJson = audioDspConfigJsonRef.current;
                (promotedPlayer as any)?.setDvaAudioConfig?.(preRollAudioJson);
                if (newLayer === 'A') {
                  lastSentAudioDspARef.current = preRollAudioJson;
                } else {
                  lastSentAudioDspBRef.current = preRollAudioJson;
                }
              } catch {}
            }
            promotedPlayer.play();
          }
        } catch {}

        const VISUAL_DISSOLVE_MS = 2600;
        const AUDIO_CROSSFADE_MS = 2800;

        crossfadePreRollTimerRef.current = setTimeout(() => {
          crossfadePreRollTimerRef.current = null;
          if (crossfadeSeqRef.current !== myFadeSeq) return;

          // Phase 2 — Optical Cinema Dissolve (2600ms) + Cinema Shadow Breath + Subtle Scale Drift
          Animated.parallel([
            Animated.timing(oldOpacity, {
              toValue: 0,
              duration: VISUAL_DISSOLVE_MS,
              easing: Easing.inOut(Easing.sin),
              useNativeDriver: true,
            }),
            Animated.timing(oldScale, {
              toValue: 1.035,
              duration: VISUAL_DISSOLVE_MS,
              easing: Easing.inOut(Easing.sin),
              useNativeDriver: true,
            }),
            Animated.timing(newScale, {
              toValue: 1,
              duration: VISUAL_DISSOLVE_MS,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
            Animated.sequence([
              Animated.timing(transitionVeilOpacity, {
                toValue: 0.34,
                duration: 1150,
                easing: Easing.inOut(Easing.sin),
                useNativeDriver: true,
              }),
              Animated.timing(transitionVeilOpacity, {
                toValue: 0,
                duration: 1450,
                easing: Easing.out(Easing.sin),
                useNativeDriver: true,
              }),
            ]),
          ]).start(() => {
            if (crossfadeSeqRef.current !== myFadeSeq) return;
            setTransitionTopLayer(null);
            oldScale.setValue(1);
            newScale.setValue(1);
            transitionVeilOpacity.setValue(0);
          });

          // Asymmetric L-Cut Audio Crossfade (2800ms) preserving mood between episodes
          const startOldVol =
            typeof oldPlayer.volume === 'number' && oldPlayer.volume > 0 ? oldPlayer.volume : 1;
          const audioStartAt = Date.now();
          let oldPausedSilently = false;

          crossfadeAudioIntervalRef.current = setInterval(() => {
            if (crossfadeSeqRef.current !== myFadeSeq) {
              if (crossfadeAudioIntervalRef.current) {
                clearInterval(crossfadeAudioIntervalRef.current);
                crossfadeAudioIntervalRef.current = null;
              }
              return;
            }

            const t = Math.min(1, (Date.now() - audioStartAt) / AUDIO_CROSSFADE_MS);
            const oldProgress = Math.min(1, t / 0.72);
            const oldVol =
              oldProgress >= 1
                ? 0
                : Number((startOldVol * Math.pow(Math.cos(oldProgress * (Math.PI / 2)), 1.35)).toFixed(3));
            const newProgress = t <= 0.26 ? 0 : Math.min(1, (t - 0.26) / 0.74);
            const newVol =
              newProgress <= 0
                ? 0
                : Number(Math.pow(Math.sin(newProgress * (Math.PI / 2)), 1.2).toFixed(3));

            try {
              oldPlayer.volume = oldVol;
              promotedPlayer.volume = newVol;
            } catch {}

            if (oldVol <= 0.002 && !oldPausedSilently) {
              oldPausedSilently = true;
              try {
                oldPlayer.volume = 0;
                oldPlayer.muted = true;
                oldPlayer.pause();
              } catch {}
            }

            if (t >= 1) {
              if (crossfadeAudioIntervalRef.current) {
                clearInterval(crossfadeAudioIntervalRef.current);
                crossfadeAudioIntervalRef.current = null;
              }
              try {
                promotedPlayer.volume = 1;
                promotedPlayer.muted = false;
                if (!oldPausedSilently) {
                  oldPlayer.volume = 0;
                  oldPlayer.muted = true;
                  oldPlayer.pause();
                }
              } catch {}
            }
          }, 33);
        }, 220);
      }

      activeLayerRef.current = newLayer;
      setActiveLayer(newLayer);
      manualLockedServerRef.current = null;
      setIsManualServerLocked(false);
      erroredServersRef.current = new Set();
      resolvedRef.current = pkg.resolved;
      serversRef.current = pkg.servers;
      activeStreamCodeRef.current = pkg.streamCode;
      vnSubUrlRef.current = pkg.vnUrl;
      enSubUrlRef.current = pkg.enUrl;
      activeRawStreamUrlRef.current = pkg.streamUrl;
      activeLoadedPreviewTagRef.current = '';
      setResolved(pkg.resolved);
      setActiveStreamCode(pkg.streamCode);
      setActiveEpTitle(formatEpisodeDisplayTitle(pkg.episode.episodes_name));
      setVnCues(pkg.vnCues);
      setEnCues(pkg.enCues);
      setVnSubUrl(pkg.vnUrl);
      setEnSubUrl(pkg.enUrl);
      syncPipSubtitleCues(pkg.vnCues, pkg.enCues, pkg.streamUrl);
      setServers(pkg.servers);
      setActiveServerId(pkg.serverId);
      activeServerIdRef.current = pkg.serverId;
      activeMediaUrlRef.current = pkg.streamUrl;
      preloadedNextRef.current = null;
      nextAutoSwitchTriggeredRef.current = false;
      userExplicitlyPausedRef.current = false;
      setPreloadState('idle');
      setCurrentTime(pkg.skipIntroSec || 0);
      currentTimeRef.current = pkg.skipIntroSec || 0;
      pendingSeekRef.current =
        pkg.skipIntroSec && pkg.skipIntroSec > 0
          ? { targetSec: pkg.skipIntroSec, expiresAt: Date.now() + 5500 }
          : null;
      lastTimeAdvanceRef.current = null;
      setDuration(promotedPlayer.duration || 0);
      setFirstFrameReady(true);
      setIsBuffering(false);
      setIsPlaying(Boolean(promotedPlayer.playing));

      const nextSfk = pkg.resolved?.server_file_key || '';
      const needsPoll = pkg.servers.some(
        (s) => (s.id === '11' || s.id === '36') && s.status !== 'ready'
      );
      if (!isOfflineOnlyMode && nextSfk && needsPoll) {
        startCheckFilePolling({
          mySeq: loadSeqRef.current,
          sfk: nextSfk,
          targetStartSec: pkg.skipIntroSec || 0,
          hasGgdDirect: Boolean(
            pkg.resolved?.ggdriver_1 || pkg.resolved?.ggdriver_2 || pkg.resolved?.ggdriver_3
          ),
          vnUrl: pkg.vnUrl,
          enUrl: pkg.enUrl,
          movieTitle: pkg.resolved?.title || paramsRef.current?.title || '',
        });
      }

      skipNextReloadCodeRef.current = pkg.streamCode;
      if (isOfflineOnlyMode && pkg.offlineItem && onSwitchOfflineItem) {
        onSwitchOfflineItem(pkg.offlineItem);
      } else if (onSwitchEpisode) {
        onSwitchEpisode(pkg.episode, pkg.episodeIndex);
      }
      if (!useSmoothTransition) {
        showToast(`Đang phát ${pkg.episode.episodes_name}`, undefined, 'info', {
          family: 'ionicons',
          name: 'film-outline',
          color: '#FF4D57',
        });
      }
      return;
    }

    // Standard switch if not yet preloaded into Layer 2
    if (isOfflineOnlyMode && pkg?.offlineItem && onSwitchOfflineItem) {
      onSwitchOfflineItem(pkg.offlineItem);
    } else if (onSwitchEpisode) {
      onSwitchEpisode(currentNextEpisode.ep, currentNextEpisode.index);
    } else {
      void loadEpisodeByCode(currentNextEpisode.ep.stream_code, {
        episodeTitleHint: currentNextEpisode.ep.episodes_name,
      });
    }
  }, [
    currentNextEpisode,
    isOfflineOnlyMode,
    persistCurrentProgress,
    cancelEpisodeCrossfade,
    startCheckFilePolling,
    updateSetting,
    playerA,
    playerB,
    layerAOpacity,
    layerBOpacity,
    layerAScale,
    layerBScale,
    transitionVeilOpacity,
    onSwitchOfflineItem,
    onSwitchEpisode,
    loadEpisodeByCode,
    showToast,
  ]);

  // Helper attaching listeners for Layer A and Layer B cleanly
  const handleLayerTimeUpdate = useCallback(
    (layer: 'A' | 'B', pos: number, buf: number) => {
      if (activeLayerRef.current !== layer) return;
      setBufferedPos(buf);

      const pendingSeek = pendingSeekRef.current;
      if (pendingSeek !== null) {
        const withinTarget = Math.abs(pos - pendingSeek.targetSec) <= 2.2;
        if (withinTarget || Date.now() > pendingSeek.expiresAt) {
          pendingSeekRef.current = null;
        } else {
          // Ignore stale pre-seek AVPlayer ticks so the scrubber stays locked at the new seek target while buffering
          return;
        }
      }

      setCurrentTime(pos);
      currentTimeRef.current = pos;

      const activeP = layer === 'A' ? playerA : playerB;
      const prevTick = lastTimeAdvanceRef.current;
      const nowMs = Date.now();
      const delta = prevTick && prevTick.layer === layer ? pos - prevTick.pos : 0;
      const dtMs = prevTick && prevTick.layer === layer ? nowMs - prevTick.at : 0;
      const isAdvancing = delta > 0.04 && delta < 6.0 && dtMs > 40 && dtMs < 4000;
      lastTimeAdvanceRef.current = { layer, pos, at: nowMs };

      if (activeP.playing || (isAdvancing && !userExplicitlyPausedRef.current && !isLockedRef.current)) {
        if (isBufferingRef.current) setIsBuffering(false);
        if (!firstFrameReadyRef.current) setFirstFrameReady(true);
        if (!isPlayingRef.current) setIsPlaying(true);
      }

      if (pos > 2 && !userExplicitlyPausedRef.current) {
        flushActivePlaybackSessionNow(false);
      }

      const dur = durationRef.current;
      if (dur <= 0 || !initialSeekPendingRef.current.done) return;
      const curActiveSrv = serversRef.current.find((s) => s.id === activeServerIdRef.current);
      if (curActiveSrv?.previewTag) return;
      const endCredits = resolvedRef.current?.end_credits_sec || 0;

      // Trigger Layer 2 preload at T - endCredits - 120s
      if (
        settingsRef.current.seamlessPreloadEnabled &&
        currentNextEpisode &&
        preloadStateRef.current === 'idle' &&
        pos >= Math.max(5, dur - endCredits - 120)
      ) {
        void preloadNextEpisodeToInactiveLayer();
      }

      // Trigger outro auto-next at T - endCredits (if endCredits > 15s and next ep exists)
      if (
        settingsRef.current.autoPlayNext &&
        currentNextEpisode &&
        !nextAutoSwitchTriggeredRef.current &&
        endCredits > 15 &&
        pos >= dur - endCredits &&
        pos < dur - 2
      ) {
        nextAutoSwitchTriggeredRef.current = true;
        const delaySec = settingsRef.current.nextEpisodeDelaySec || 0;
        if (delaySec <= 0) {
          triggerSwitchToNextEpisode();
        } else {
          setNextCountdownSec(delaySec);
        }
      }
    },
    [
      playerA,
      playerB,
      currentNextEpisode,
      flushActivePlaybackSessionNow,
      preloadNextEpisodeToInactiveLayer,
      triggerSwitchToNextEpisode,
    ]
  );

  // Shared failure recovery for both Player A & Player B (eliminates duplication & self-heals offline socket)
  const handleActivePlayerError = useCallback(async () => {
    // 0. If the underlying native AVPlayer instance itself entered terminal .failed status
    // (e.g. iOS hardware/Metal pipeline reset during screen lock), recreate AVPlayer immediately
    // without falsely marking any playback server as errored.
    const activeP = getActivePlayer() as any;
    const isNativeEngineDead =
      typeof activeP?.isDvaPlayerFailed === 'function' ? Boolean(activeP.isDvaPlayerFailed()) : false;
    if (isNativeEngineDead && !engineSelfHealedOnceRef.current) {
      engineSelfHealedOnceRef.current = true;
      onRecreatePlayerEngine(currentTimeRef.current);
      return;
    }

    // 1. If native HLS PiP proxy failed on an online source, verify local port or retry direct URL first
    if (
      activeServerIdRef.current !== '99' &&
      activeMediaUrlRef.current.includes('/hls-pip/master.m3u8') &&
      !pipProxyBrokenRef.current
    ) {
      const oldPortMatch = activeMediaUrlRef.current.match(/^https?:\/\/127\.0\.0\.1:(\d+)/i);
      const oldPort = oldPortMatch ? parseInt(oldPortMatch[1], 10) : 0;
      const freshPort = await ensureLiveLocalPort(false);
      if (freshPort <= 0 || freshPort === oldPort) {
        pipProxyBrokenRef.current = true;
      }
      const curSrv = serversRef.current.find((s) => s.id === activeServerIdRef.current);
      if (curSrv) {
        await playServerOnActiveLayer(curSrv, {
          seekToSec: currentTimeRef.current,
          serverFileKey: resolvedRef.current?.server_file_key || '',
          vnUrl: vnSubUrl,
          enUrl: enSubUrl,
          title: params?.title || '',
        });
        return;
      }
    }

    // 1b. If online MP4 codec proxy (/mp4-proxy) failed, bypass loopback proxy and play direct HTTPS URL
    if (
      activeServerIdRef.current !== '99' &&
      activeMediaUrlRef.current.includes('/mp4-proxy') &&
      !mp4ProxyBrokenRef.current
    ) {
      mp4ProxyBrokenRef.current = true;
      const curSrv = serversRef.current.find((s) => s.id === activeServerIdRef.current);
      if (curSrv) {
        await playServerOnActiveLayer(curSrv, {
          seekToSec: currentTimeRef.current,
          serverFileKey: resolvedRef.current?.server_file_key || '',
          vnUrl: vnSubUrl,
          enUrl: enSubUrl,
          title: params?.title || '',
        });
        return;
      }
    }

    // 2. If offline server ('99') errored, heal local socket and fall back to direct file:// URI for MP4
    if (activeServerIdRef.current === '99' && !offlineRetryAttemptedRef.current) {
      offlineRetryAttemptedRef.current = true;
      const freshPort = await ensureLiveLocalPort(false);
      const offlineTarget =
        matchedOfflineItem ||
        findCompletedOfflineItem({
          streamCode: activeStreamCode,
          videosId: params?.videosId,
          episodeId: params?.episodeId,
        });
      const curSrv = serversRef.current.find((s) => s.id === '99');
      if (curSrv && (freshPort > 0 || offlineTarget?.local_uri)) {
        const rebuilt = offlineTarget
          ? buildOfflineServerUrl(offlineTarget, freshPort, true)
          : {
              url:
                freshPort > 0
                  ? curSrv.streamUrl.replace(
                      /^https?:\/\/127\.0\.0\.1:\d+/i,
                      `http://127.0.0.1:${freshPort}`
                    )
                  : curSrv.streamUrl,
              format: curSrv.format,
            };
        const healedSrv: ServerRuntimeState = {
          ...curSrv,
          streamUrl: rebuilt.url,
          format: rebuilt.format,
          status: 'ready',
          errored: false,
        };
        setServers((prev) => prev.map((s) => (s.id === '99' ? healedSrv : s)));
        await playServerOnActiveLayer(healedSrv, {
          seekToSec: currentTimeRef.current,
          serverFileKey: resolvedRef.current?.server_file_key || '',
          vnUrl: vnSubUrl,
          enUrl: enSubUrl,
          title: params?.title || '',
        });
        return;
      }
    }

    // 3. Otherwise mark server errored & failover automatically
    if (activeServerIdRef.current) {
      erroredServersRef.current.add(activeServerIdRef.current);
      const nextServers = serversRef.current.map((s) =>
        s.id === activeServerIdRef.current ? { ...s, errored: true, status: 'error' as const } : s
      );
      serversRef.current = nextServers;
      setServers(nextServers);
      const failover = selectOptimalServer(nextServers, {
        preferOffline: settingsRef.current.preferOfflineWhenOnline,
        hasGgdDirect: Boolean(
          resolvedRef.current?.ggdriver_1 ||
            resolvedRef.current?.ggdriver_2 ||
            resolvedRef.current?.ggdriver_3
        ),
        watchPosSec: currentTimeRef.current,
      });
      if (failover) {
        showToast(
          `Chuyển sang ${failover.label}`,
          'Đang tự động khôi phục nguồn phát',
          'warning',
          { family: 'ionicons', name: 'server-outline', color: '#FBBF24' }
        );
        await playServerOnActiveLayer(failover, {
          seekToSec: currentTimeRef.current,
          serverFileKey: resolvedRef.current?.server_file_key || '',
          vnUrl: vnSubUrl,
          enUrl: enSubUrl,
          title: params?.title || '',
        });
        return;
      }
      // If every server failed simultaneously (e.g. transient AVPlayer engine invalidation), recreate engine once
      if (!engineSelfHealedOnceRef.current) {
        engineSelfHealedOnceRef.current = true;
        onRecreatePlayerEngine(currentTimeRef.current);
        return;
      }
    }
    setIsBuffering(false);
    setFirstFrameReady(true);
  }, [
    activeStreamCode,
    ensureLiveLocalPort,
    getActivePlayer,
    matchedOfflineItem,
    onRecreatePlayerEngine,
    params?.episodeId,
    params?.title,
    params?.videosId,
    playServerOnActiveLayer,
    showToast,
    vnSubUrl,
    enSubUrl,
  ]);
  handleActivePlayerErrorRef.current = handleActivePlayerError;

  const handleReloadSubtitles = useCallback(async () => {
    if (isReloadingSubtitles) return;
    setIsReloadingSubtitles(true);
    try {
      const sfk = resolvedRef.current?.server_file_key || matchedOfflineItem?.server_file_key || '';
      const dual = await loadDualSubtitles({
        serverFileKey: sfk,
        resolvedSubtitles: resolvedRef.current?.subtitles,
        offlineItem: matchedOfflineItem,
        bustCache: true,
      });
      setVnCues(dual.vnCues);
      setEnCues(dual.enCues);
      setVnSubUrl(dual.vnUrl);
      setEnSubUrl(dual.enUrl);
      syncPipSubtitleCues(dual.vnCues, dual.enCues);
      showToast(
        'Đã nạp lại phụ đề & thuyết minh',
        'Phụ đề và giọng đọc đã được đồng bộ lại',
        'success',
        {
          family: 'ionicons',
          name: 'chatbox-ellipses-outline',
          color: '#34D399',
        }
      );
    } catch {
      showToast('Đã khởi động lại thuyết minh', 'Chưa thể tải thêm phụ đề mới từ máy chủ', 'warning', {
        family: 'ionicons',
        name: 'headset-outline',
        color: '#FBBF24',
      });
    } finally {
      // Always bump reloadNonce so Thuyết Minh & AudioPlayer reliably restart even offline
      setSubReloadNonce((n) => n + 1);
      setIsReloadingSubtitles(false);
    }
  }, [
    isReloadingSubtitles,
    matchedOfflineItem,
    showToast,
  ]);

  const refreshServerListState = useCallback(async (): Promise<ServerRuntimeState[]> => {
    const sfk = resolvedRef.current?.server_file_key || '';
    const online = await probeConnectivity(2000).catch(() => false);
    const [p, checkRes, ggdRes] = await Promise.all([
      measureAllServerPings(Boolean(matchedOfflineItem)),
      online && sfk ? checkAllBackupFileStatuses(sfk) : Promise.resolve(null),
      online && sfk
        ? checkGgdriverApi(sfk, resolvedRef.current?.server_movie_title)
        : Promise.resolve(null),
    ]);
    const hasAnyGgd = Boolean(
      ggdRes && (ggdRes.ggdriver_1 || ggdRes.ggdriver_2 || ggdRes.ggdriver_3)
    );
    let next = serversRef.current.map((s) => {
      if (s.id === '99') return { ...s, pingMs: p.ping99, pingFailed: false };
      if (s.id === '11') return { ...s, pingMs: p.ping11, pingFailed: p.ping11 === null };
      if (s.id === '36') return { ...s, pingMs: p.ping36, pingFailed: p.ping36 === null };
      if (s.id === '40') {
        const readyNow = online && (hasAnyGgd || Boolean(s.streamUrl));
        return {
          ...s,
          pingMs: p.ping40,
          pingFailed: !online,
          status:
            !online && s.status === 'checking'
              ? ('error' as const)
              : readyNow && s.status === 'checking'
                ? ('ready' as const)
                : s.status,
          progressLabel:
            !online && s.status === 'checking'
              ? 'Mất kết nối'
              : readyNow && s.status === 'checking'
                ? 'Sẵn sàng'
                : s.progressLabel,
        };
      }
      if (s.id === '3') {
        const readyNow = online && Boolean(s.streamUrl);
        return {
          ...s,
          pingMs: p.ping3,
          pingFailed: !online,
          status:
            !online && s.status === 'checking'
              ? ('error' as const)
              : readyNow && s.status === 'checking'
                ? ('ready' as const)
                : s.status,
          progressLabel:
            !online && s.status === 'checking'
              ? 'Mất kết nối'
              : readyNow && s.status === 'checking'
                ? 'Sẵn sàng'
                : s.progressLabel,
        };
      }
      return s;
    });
    if (checkRes) {
      next = applyCheckFileToServers(
        next,
        sfk,
        { '11': checkRes.check11, '36': checkRes.check36 },
        durationRef.current
      );
    } else if (!online) {
      next = next.map((s) =>
        s.id !== '99' && s.status === 'checking'
          ? { ...s, status: 'error' as const, progressLabel: 'Mất kết nối' }
          : s
      );
    }
    serversRef.current = next;
    setServers(next);
    return next;
  }, [matchedOfflineItem]);

  const handleActiveLayerPlayToEnd = useCallback(() => {
    const curSrv = serversRef.current.find((s) => s.id === activeServerIdRef.current);
    if (curSrv?.previewTag) {
      if (!manualLockedServerRef.current && settingsRef.current.autoOptimalServer) {
        const candidates = serversRef.current.filter((s) => s.id !== curSrv.id);
        const fallbackTier2 = selectOptimalServer(candidates, {
          preferOffline: settingsRef.current.preferOfflineWhenOnline,
          watchPosSec: currentTimeRef.current,
        });
        if (fallbackTier2) {
          lastAutoServerSwitchAtRef.current = Date.now();
          void playServerOnActiveLayer(fallbackTier2, {
            seekToSec: currentTimeRef.current,
            serverFileKey: resolvedRef.current?.server_file_key || '',
            vnUrl: vnSubUrlRef.current,
            enUrl: enSubUrlRef.current,
            title: resolvedRef.current?.title || paramsRef.current?.title || '',
          });
          showToast(
            `Đã chuyển sang ${fallbackTier2.label}`,
            'Đoạn xem trước vừa kết thúc, đang tiếp tục phát trên máy chủ dự phòng',
            'info',
            { family: 'ionicons', name: 'server-outline', color: '#38BDF8' }
          );
          return;
        }
      }
      userExplicitlyPausedRef.current = true;
      return;
    }

    if (sleepTimerValue === 'end_of_episode') {
      userExplicitlyPausedRef.current = true;
      void clearActivePlaybackSession();
      setSleepTimerValue(null);
      setSleepSecondsLeft(null);
      showAppAlert('Hẹn giờ ngủ', 'Đã phát hết tập phim và tự động dừng.');
      return;
    }
    if (settingsRef.current.autoPlayNext && currentNextEpisode) {
      triggerSwitchToNextEpisode();
    } else {
      userExplicitlyPausedRef.current = true;
      void clearActivePlaybackSession();
    }
  }, [
    sleepTimerValue,
    currentNextEpisode,
    triggerSwitchToNextEpisode,
    playServerOnActiveLayer,
    showToast,
  ]);

  // Unified listeners for Layer A and Layer B
  useEffect(() => {
    const bindLayerListeners = (layer: 'A' | 'B', player: VideoPlayer) => {
      const sSub = player.addListener('statusChange', (ev) => {
        const st = ev.status;
        if (activeLayerRef.current !== layer) {
          // Inactive layer finishing preload
          if (st === 'readyToPlay' && preloadStateRef.current === 'loading') {
            try {
              const pkg = preloadedNextRef.current;
              player.muted = true;
              if (pkg && pkg.skipIntroSec > 0) {
                player.currentTime = pkg.skipIntroSec;
              }
              player.pause();
              setPreloadState('ready');
            } catch {}
          } else if (st === 'error' && preloadStateRef.current === 'loading') {
            setPreloadState('failed');
          }
          return;
        }

        if (st === 'loading') {
          if (!player.playing && !userExplicitlyPausedRef.current) {
            setIsBuffering(true);
          }
        } else if (st === 'readyToPlay') {
          setFirstFrameReady(true);
          const dur = player.duration || 0;
          if (dur > 0) setDuration(dur);
          let performedSeek = false;
          if (!initialSeekPendingRef.current.done && initialSeekPendingRef.current.sec > 0) {
            const endCreds = resolvedRef.current?.end_credits_sec || 0;
            const safe = computeSafeResumeSec(initialSeekPendingRef.current.sec, dur, endCreds);
            initialSeekPendingRef.current.done = true;
            performedSeek = true;
            pendingSeekRef.current = { targetSec: safe.sec, expiresAt: Date.now() + 5500 };
            currentTimeRef.current = safe.sec;
            setCurrentTime(safe.sec);
            try {
              player.currentTime = safe.sec;
            } catch {}
            if (safe.rewound && !rewoundToastPendingRef.current) {
              rewoundToastPendingRef.current = true;
              showToast(
                'Đã tự động lùi lại 2 phút',
                'Phát từ vị trí trước đoạn chuyển tập',
                'info',
                { family: 'ionicons', name: 'play-back-circle-outline', color: '#38BDF8' }
              );
            }
          }
          if (
            (pendingAutoPlayAfterReplaceRef.current || performedSeek) &&
            !userExplicitlyPausedRef.current &&
            !isLockedRef.current
          ) {
            pendingAutoPlayAfterReplaceRef.current = false;
            try {
              player.play();
            } catch {}
          } else if (pendingAutoPlayAfterReplaceRef.current) {
            pendingAutoPlayAfterReplaceRef.current = false;
          }
          if (userExplicitlyPausedRef.current || isLockedRef.current) {
            setIsBuffering(false);
          } else {
            setIsBuffering(!player.playing && performedSeek ? false : !player.playing);
          }
          if (player.playing) {
            setIsBuffering(false);
            if (!isPlayingRef.current) setIsPlaying(true);
          }
        } else if (st === 'idle') {
          setIsBuffering(false);
        } else if (st === 'error') {
          void handleActivePlayerError();
        }
      });

      const pSub = player.addListener('playingChange', (ev) => {
        if (activeLayerRef.current !== layer) return;
        setIsPlaying(ev.isPlaying);
        if (ev.isPlaying) {
          userExplicitlyPausedRef.current = false;
          setIsBuffering(false);
          setFirstFrameReady(true);
          flushActivePlaybackSessionNow(true);
          if (!hasAutoHiddenInitialHudRef.current && !userInteractedHudRef.current) {
            hasAutoHiddenInitialHudRef.current = true;
            scheduleHudAutoHide(450);
          }
        } else if (userExplicitlyPausedRef.current || isLockedRef.current) {
          setIsBuffering(false);
        } else if (
          player.status === 'loading' &&
          !(durationRef.current > 0 && currentTimeRef.current >= durationRef.current - 0.8)
        ) {
          setIsBuffering(true);
        }
      });

      const tSub = player.addListener('timeUpdate', (ev) => {
        if (player.duration > 0 && activeLayerRef.current === layer) {
          setDuration(player.duration);
        }
        handleLayerTimeUpdate(layer, ev.currentTime, Math.max(0, ev.bufferedPosition || 0));
      });

      const eSub = player.addListener('playToEnd', () => {
        if (activeLayerRef.current !== layer) return;
        setIsBuffering(false);
        handleActiveLayerPlayToEnd();
      });

      return () => {
        sSub.remove();
        pSub.remove();
        tSub.remove();
        eSub.remove();
      };
    };

    const unbindA = bindLayerListeners('A', playerA);
    const unbindB = bindLayerListeners('B', playerB);
    return () => {
      unbindA();
      unbindB();
    };
  }, [
    playerA,
    playerB,
    handleActiveLayerPlayToEnd,
    handleActivePlayerError,
    handleLayerTimeUpdate,
    flushActivePlaybackSessionNow,
    scheduleHudAutoHide,
    showToast,
  ]);

  // Active buffering reconciler: ensures BufferingSkeletonCenterButton never stays stuck after server switch or seek
  useEffect(() => {
    if (!visible || !isBuffering) return;
    let lastObservedPos = Number(getActivePlayer().currentTime || 0);
    const iv = setInterval(() => {
      if (!visible || !isBufferingRef.current) return;
      const p = getActivePlayer();
      const rawPos = Number(p.currentTime || 0);
      const advanced = Math.abs(rawPos - lastObservedPos) >= 0.04;
      lastObservedPos = rawPos;

      if (userExplicitlyPausedRef.current || isLockedRef.current) {
        if (p.status === 'readyToPlay' || p.status === 'idle') {
          setIsBuffering(false);
        }
        return;
      }

      if (p.status === 'error') {
        void handleActivePlayerErrorRef.current();
        return;
      }

      if (p.playing && (p.status === 'readyToPlay' || advanced)) {
        pendingAutoPlayAfterReplaceRef.current = false;
        setIsBuffering(false);
        if (!isPlayingRef.current) setIsPlaying(true);
        if (!firstFrameReadyRef.current) setFirstFrameReady(true);
        return;
      }

      if (p.status === 'readyToPlay' && initialSeekPendingRef.current.done) {
        if (!p.playing) {
          try {
            p.play();
          } catch {}
        } else {
          setIsBuffering(false);
          if (!isPlayingRef.current) setIsPlaying(true);
        }
      }
    }, 350);
    return () => clearInterval(iv);
  }, [visible, isBuffering, getActivePlayer]);

  // Countdown tick for Next Episode Delay > 0s
  useEffect(() => {
    if (nextCountdownSec === null) return;
    if (nextCountdownSec <= 0) {
      triggerSwitchToNextEpisode();
      return;
    }
    const t = setTimeout(() => {
      setNextCountdownSec((c) => (c !== null ? Math.max(0, c - 1) : null));
    }, 1000);
    return () => clearTimeout(t);
  }, [nextCountdownSec, triggerSwitchToNextEpisode]);

  // Sleep timer countdown (numeric minutes)
  useEffect(() => {
    if (typeof sleepTimerValue !== 'number') {
      setSleepSecondsLeft(null);
      return;
    }
    if (sleepSecondsLeft === null) {
      setSleepSecondsLeft(sleepTimerValue * 60);
      return;
    }
    if (sleepSecondsLeft <= 0) {
      userExplicitlyPausedRef.current = true;
      void clearActivePlaybackSession();
      try {
        getActivePlayer().pause();
      } catch {}
      setIsPlaying(false);
      setIsBuffering(false);
      setSleepTimerValue(null);
      setSleepSecondsLeft(null);
      showAppAlert('Hẹn giờ ngủ', 'Đã hết thời gian hẹn giờ, phim đã được tạm dừng.');
      return;
    }
    const iv = setInterval(() => {
      setSleepSecondsLeft((prev) => (prev !== null ? Math.max(0, prev - 1) : null));
    }, 1000);
    return () => clearInterval(iv);
  }, [sleepTimerValue, sleepSecondsLeft, getActivePlayer]);

  // Background -> Foreground loopback socket health check & stall recovery watchdog
  const recoverForegroundPlaybackIfNeeded = useCallback(
    async (forceReload = false, allowWhenPipErrored = false) => {
      if (!visible || isLockedRef.current) return;
      const p = getActivePlayer();
      if (isInPipRef.current && !(allowWhenPipErrored && p.status === 'error')) return;
      const pAny = p as any;
      if (
        typeof pAny?.isDvaPlayerFailed === 'function' &&
        Boolean(pAny.isDvaPlayerFailed()) &&
        !engineSelfHealedOnceRef.current
      ) {
        engineSelfHealedOnceRef.current = true;
        onRecreatePlayerEngine(currentTimeRef.current);
        return;
      }

      const curId = activeServerIdRef.current;
      const curUrl = activeMediaUrlRef.current;
      const playerErrored = p.status === 'error';
      const usesLoopback =
        curId === '99' || /^https?:\/\/127\.0\.0\.1:\d+/i.test(curUrl);

      if (usesLoopback) {
        const oldPortMatch = curUrl.match(/^https?:\/\/127\.0\.0\.1:(\d+)/i);
        const oldPort = oldPortMatch ? parseInt(oldPortMatch[1], 10) : 0;
        const freshPort = await ensureLiveLocalPort(false);
        const portChanged = oldPort > 0 && freshPort > 0 && freshPort !== oldPort;
        const needsReload = forceReload || playerErrored || portChanged || (oldPort > 0 && freshPort <= 0);

        if (needsReload) {
          const curSrv = serversRef.current.find((s) => s.id === curId);
          if (curSrv) {
            const offlineTarget =
              curId === '99'
                ? matchedOfflineItem ||
                  findCompletedOfflineItem({
                    streamCode: activeStreamCodeRef.current,
                    videosId: params?.videosId,
                    episodeId: params?.episodeId,
                  })
                : null;
            const rebuilt =
              curId === '99' && offlineTarget
                ? buildOfflineServerUrl(offlineTarget, freshPort, freshPort <= 0)
                : {
                    url:
                      freshPort > 0
                        ? curSrv.streamUrl.replace(
                            /^https?:\/\/127\.0\.0\.1:\d+/i,
                            `http://127.0.0.1:${freshPort}`
                          )
                        : curSrv.streamUrl,
                    format: curSrv.format,
                  };
            const healedSrv: ServerRuntimeState = {
              ...curSrv,
              streamUrl: rebuilt.url,
              format: rebuilt.format,
              status: 'ready',
              errored: false,
            };
            erroredServersRef.current.delete(healedSrv.id);
            setServers((prev) => prev.map((s) => (s.id === healedSrv.id ? healedSrv : s)));
            await playServerOnActiveLayer(healedSrv, {
              seekToSec: currentTimeRef.current,
              serverFileKey: resolvedRef.current?.server_file_key || '',
              vnUrl: vnSubUrlRef.current,
              enUrl: enSubUrlRef.current,
              title: resolvedRef.current?.title || params?.title || '',
            });
            return;
          }
        }
      } else if ((forceReload || playerErrored) && curId) {
        const curSrv = serversRef.current.find((s) => s.id === curId);
        if (curSrv) {
          erroredServersRef.current.delete(curSrv.id);
          await playServerOnActiveLayer(curSrv, {
            seekToSec: currentTimeRef.current,
            serverFileKey: resolvedRef.current?.server_file_key || '',
            vnUrl: vnSubUrlRef.current,
            enUrl: enSubUrlRef.current,
            title: resolvedRef.current?.title || params?.title || '',
          });
          return;
        }
      }

      if (!p.playing && !userExplicitlyPausedRef.current) {
        try {
          p.play();
        } catch {}
      }
    },
    [
      visible,
      getActivePlayer,
      onRecreatePlayerEngine,
      ensureLiveLocalPort,
      matchedOfflineItem,
      params?.videosId,
      params?.episodeId,
      params?.title,
      playServerOnActiveLayer,
    ]
  );

  // Pause & resume cleanly across Face ID lock and App backgrounding (keeping PiP alive)
  useEffect(() => {
    const wasLocked = prevLockedRef.current;
    prevLockedRef.current = isLocked;
    if (!visible) return;
    const p = getActivePlayer();

    if (isLocked) {
      if (!wasLocked) {
        wasPlayingBeforeLockRef.current = Boolean(p.playing) && !userExplicitlyPausedRef.current;
      }
      if (!isInPipRef.current) {
        try {
          p.pause();
        } catch {}
      }
    } else if (wasLocked) {
      const shouldResume = wasPlayingBeforeLockRef.current;
      wasPlayingBeforeLockRef.current = false;
      if (shouldResume || !userExplicitlyPausedRef.current) {
        void recoverForegroundPlaybackIfNeeded(false);
      }
    }
  }, [visible, isLocked, getActivePlayer, recoverForegroundPlaybackIfNeeded]);

  useEffect(() => {
    if (!visible) return;
    const sub = AppState.addEventListener('change', (nextState) => {
      const p = getActivePlayer();
      if (nextState === 'background' || nextState === 'inactive') {
        if (nextState === 'background') {
          didEnterBackgroundRef.current = true;
        }
        if (fgStallTimerRef.current) {
          clearTimeout(fgStallTimerRef.current);
          fgStallTimerRef.current = null;
        }
        if (preBackgroundPlayingRef.current === null) {
          preBackgroundPlayingRef.current = Boolean(p.playing) && !userExplicitlyPausedRef.current;
        }
        if (!userExplicitlyPausedRef.current && nextState === 'background') {
          flushActivePlaybackSessionNow(true);
          void persistCurrentProgress(true);
        }
      } else if (nextState === 'active') {
        const prevPlay = preBackgroundPlayingRef.current;
        const cameFromRealBackground = didEnterBackgroundRef.current;
        preBackgroundPlayingRef.current = null;
        didEnterBackgroundRef.current = false;
        if (isLockedRef.current || unlockingScreenRef.current) return;
        if (isInPipRef.current) {
          // Do NOT call stopPictureInPicture() when returning from Home Screen (avoids AVKit conflict/freeze).
          // If the user tapped the App Icon rather than the PiP expand button, smoothly minimize into portrait app browsing.
          if (!pipMinimizedRef.current && !pipRestoreRequestedRef.current) {
            if (pipForegroundMinimizeTimerRef.current) {
              clearTimeout(pipForegroundMinimizeTimerRef.current);
            }
            pipForegroundMinimizeTimerRef.current = setTimeout(() => {
              pipForegroundMinimizeTimerRef.current = null;
              if (
                visible &&
                AppState.currentState === 'active' &&
                isInPipRef.current &&
                !pipMinimizedRef.current &&
                !pipRestoreRequestedRef.current
              ) {
                pipMinimizedRequestedRef.current = true;
                void persistCurrentProgress(false);
                if (settingsRef.current.resumeOnHome) {
                  onWatchProgressSavedRef.current?.();
                }
                onMinimizeForPipRef.current?.();
              }
            }, 280);
          }
          if (p.status === 'error') {
            void recoverForegroundPlaybackIfNeeded(false, true);
          }
          return;
        }

        if (
          pipMinimizedRef.current &&
          !pipRestoreRequestedRef.current &&
          Date.now() - lastPipRestoreAtRef.current > 1500
        ) {
          // PiP was dismissed while app was backgrounded: close cleanly while staying on portrait screen
          handleCloseRef.current();
          return;
        }

        // Transient system overlays (Control Center, Notification Center, Face ID prompt) only trigger
        // 'inactive' -> 'active'. Keep live playback pipeline completely untouched to prevent any stutter.
        if (!cameFromRealBackground) {
          if (p.status === 'error') {
            void recoverForegroundPlaybackIfNeeded(false);
          } else if (prevPlay && !userExplicitlyPausedRef.current && !p.playing) {
            try {
              p.play();
            } catch {}
          }
          return;
        }

        const withinPipRestoreGrace = Date.now() - lastPipStopAtRef.current < 1600;
        if (withinPipRestoreGrace && p.status !== 'error') {
          if (!userExplicitlyPausedRef.current && !p.playing) {
            try {
              p.play();
            } catch {}
          }
          return;
        }

        void recoverForegroundPlaybackIfNeeded(false);
        if (prevPlay || !userExplicitlyPausedRef.current) {
          const snapshotPos = currentTimeRef.current;
          if (fgStallTimerRef.current) clearTimeout(fgStallTimerRef.current);
          fgStallTimerRef.current = setTimeout(() => {
            fgStallTimerRef.current = null;
            if (
              !visible ||
              isLockedRef.current ||
              userExplicitlyPausedRef.current ||
              isInPipRef.current ||
              unlockingScreenRef.current
            ) {
              return;
            }
            const advanced = Math.abs(currentTimeRef.current - snapshotPos);
            if (advanced < 0.35 && p.status === 'error') {
              void recoverForegroundPlaybackIfNeeded(true);
            } else if (advanced < 0.35 && !p.playing) {
              try {
                p.play();
              } catch {}
            }
          }, 4200);
        }
      }
    });
    return () => {
      sub.remove();
      if (fgStallTimerRef.current) {
        clearTimeout(fgStallTimerRef.current);
        fgStallTimerRef.current = null;
      }
    };
  }, [
    visible,
    getActivePlayer,
    flushActivePlaybackSessionNow,
    persistCurrentProgress,
    recoverForegroundPlaybackIfNeeded,
  ]);

  // Network loss inside Player (Item 4):
  // - If active server is '99' (offline file): show toast "Mất kết nối" and keep playing.
  // - If episode has downloaded offline copy: seamlessly switch to server '99' at current position.
  // - Otherwise: prompt user in-player to Wait for reconnect or Close back to cached UI (never jump away).
  useEffect(() => {
    if (!visible) return;
    let wasOfflineDuringPlayback = false;
    const stopMon = startNetworkMonitor(3500);
    const unsub = subscribeNetworkStatus((online) => {
      if (online) {
        if (wasOfflineDuringPlayback) {
          wasOfflineDuringPlayback = false;
          dismissCurrentAppAlert();
          showToast('Đã kết nối mạng trở lại', undefined, 'success', {
            family: 'ionicons',
            name: 'wifi',
            color: '#30D158',
          });
          if (!userExplicitlyPausedRef.current) {
            void recoverForegroundPlaybackIfNeeded(false, true);
          }
          if (!resolvedRef.current && activeStreamCodeRef.current) {
            void loadEpisodeByCodeRef.current(activeStreamCodeRef.current);
          }
        }
        return;
      }
      wasOfflineDuringPlayback = true;
      setServers((prev) =>
        prev.map((s) =>
          s.id === '99'
            ? s
            : {
                ...s,
                status: 'error',
                pingMs: null,
                pingFailed: true,
                progressLabel: 'Mất kết nối',
              }
        )
      );
      if (activeServerIdRef.current === '99') {
        showToast('Mất kết nối', 'Đang tiếp tục phát từ bộ nhớ máy', 'warning', {
          family: 'ionicons',
          name: 'cloud-offline-outline',
          color: '#FBBF24',
        });
        return;
      }
      const offSrv = serversRef.current.find(
        (s) => s.id === '99' && Boolean(s.streamUrl)
      );
      if (offSrv) {
        void playServerOnActiveLayer(offSrv, {
          seekToSec: currentTimeRef.current,
          serverFileKey: resolvedRef.current?.server_file_key || '',
          vnUrl: vnSubUrlRef.current || '',
          enUrl: enSubUrlRef.current || '',
          title: resolvedRef.current?.title || params?.title || '',
        });
        showToast('Mất kết nối', 'Đã chuyển sang phát từ máy', 'warning', {
          family: 'ionicons',
          name: 'cloud-offline-outline',
          color: '#FBBF24',
        });
        return;
      }
      showAppAlert(
        'Mất kết nối mạng',
        'Kết nối Internet vừa bị gián đoạn nên không thể tải tiếp luồng phát trực tuyến.',
        [
          { text: 'Chờ kết nối lại', style: 'cancel' },
          {
            text: 'Đóng trình phát',
            style: 'destructive',
            onPress: () => handleCloseRef.current(),
          },
        ],
        { tone: 'warning', icon: 'cloud-offline-outline' }
      );
    });
    return () => {
      stopMon();
      unsub();
    };
  }, [visible, params?.title, playServerOnActiveLayer, recoverForegroundPlaybackIfNeeded, showToast]);

  const clearSeekInteractionTimers = useCallback(() => {
    if (singleTapTimerRef.current) {
      clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = null;
    }
    if (seekComboRef.current.hideTimer) {
      clearTimeout(seekComboRef.current.hideTimer);
      seekComboRef.current.hideTimer = null;
    }
    seekComboRef.current.side = null;
    seekComboRef.current.totalSec = 0;
    seekComboRef.current.lastTapAt = 0;
    seekRippleVisibleSideRef.current = null;
    seekRippleOpacity.stopAnimation();
    seekRippleOpacity.setValue(0);
    seekRippleScaleX.stopAnimation();
    seekRippleScaleX.setValue(0.74);
    seekRippleScaleY.stopAnimation();
    seekRippleScaleY.setValue(1.18);
    seekRippleTranslateY.stopAnimation();
    seekRippleTranslateY.setValue(-12);
    setSeekRipple(null);
  }, [seekRippleOpacity, seekRippleScaleX, seekRippleScaleY, seekRippleTranslateY]);

  useEffect(() => {
    return () => clearSeekInteractionTimers();
  }, [clearSeekInteractionTimers]);

  // Launch / episode-change effect with full teardown on close or movie switch
  const resetPlayerStateCleanly = useCallback(
    (preservePosterForParams?: PlayerLaunchParams | null) => {
      loadSeqRef.current += 1;
      cancelEpisodeCrossfade();
      clearSeekInteractionTimers();
      if (checkFilePollRef.current) {
        clearInterval(checkFilePollRef.current);
        checkFilePollRef.current = null;
      }
      if (fgStallTimerRef.current) {
        clearTimeout(fgStallTimerRef.current);
        fgStallTimerRef.current = null;
      }
      try {
        (playerA as any)?.stopDvaAudioEngine?.();
        (playerB as any)?.stopDvaAudioEngine?.();
        playerA.volume = 1;
        playerB.volume = 1;
        playerA.pause();
        playerB.pause();
      } catch {}
      playerA.replaceAsync(null).catch(() => {});
      playerB.replaceAsync(null).catch(() => {});

      manualLockedServerRef.current = null;
      setIsManualServerLocked(false);
      erroredServersRef.current = new Set();
      pipProxyBrokenRef.current = false;
      mp4ProxyBrokenRef.current = false;
      engineSelfHealedOnceRef.current = false;
      activeMediaUrlRef.current = '';
      activeRawStreamUrlRef.current = '';
      activeLoadedPreviewTagRef.current = '';
      preloadedNextRef.current = null;
      nextAutoSwitchTriggeredRef.current = false;
      skipNextReloadCodeRef.current = null;
      lastAutoQueuedSigRef.current = '';
      detailEpisodesVideosIdRef.current = 0;
      userExplicitlyPausedRef.current = false;

      activeLayerRef.current = 'A';
      setActiveLayer('A');
      layerAOpacity.setValue(1);
      layerBOpacity.setValue(0);

      resolvedRef.current = null;
      setResolved(null);
      setDetailEpisodes([]);
      serversRef.current = [];
      setServers([]);
      setActiveServerId(null);
      activeServerIdRef.current = null;
      activeStreamCodeRef.current = '';
      setActiveStreamCode('');
      setActiveEpTitle('');
      setVnCues([]);
      setEnCues([]);
      setVnSubUrl('');
      setEnSubUrl('');
      setMoviePosterMeta({
        poster: preservePosterForParams?.posterUrl || '',
        thumb: preservePosterForParams?.thumbnailUrl || '',
      });
      setFirstFrameReady(false);
      setIsPlaying(false);
      setIsBuffering(true);
      isInPipRef.current = false;
      setIsInPip(false);
      pipMinimizedRequestedRef.current = false;
      pipRestoreRequestedRef.current = false;
      pipStartedConfirmedRef.current = false;
      lastPipRestoreAtRef.current = 0;
      lastSentAudioDspARef.current = null;
      lastSentAudioDspBRef.current = null;
      isClosingRef.current = false;
      closeFadeAnim.stopAnimation();
      closeFadeAnim.setValue(1);
      clearPipTimers();
      lastTimeAdvanceRef.current = null;
      pendingSeekRef.current = null;
      setCurrentTime(0);
      currentTimeRef.current = 0;
      setDuration(0);
      durationRef.current = 0;
      setBufferedPos(0);
    },
    [cancelEpisodeCrossfade, clearSeekInteractionTimers, clearPipTimers, playerA, playerB, layerAOpacity, layerBOpacity]
  );

  useEffect(() => {
    if (!visible || !params) {
      loadedEpisodeKeyRef.current = '';
      initialResumeUsedForCodeRef.current = '';
      lastLoadedVideosIdRef.current = 0;
      resetPlayerStateCleanly(null);
      setServerModalOpen(false);
      setProxyModalOpen(false);
      setEpisodeModalOpen(false);
      setSubSettingsOpen(false);
      setSubLivePreviewMode(null);
      setGeneralSettingsOpen(false);
      setOfflineSheetOpen(false);
      setCastPopupOpen(false);
      setInfoPanel(null);
      setSpeedMenuOpen(false);
      setMoreMenuOpen(false);
      setScreenLocked(false);
      setLockHintVisible(false);
      clearLockHintTimer();
      isInPipRef.current = false;
      setIsInPip(false);
      pipMinimizedRequestedRef.current = false;
      pipRestoreRequestedRef.current = false;
      pipStartedConfirmedRef.current = false;
      lastPipRestoreAtRef.current = 0;
      clearPipTimers();
      return;
    }

    if (skipNextReloadCodeRef.current === params.streamCode) {
      skipNextReloadCodeRef.current = null;
      isClosingRef.current = false;
      closeFadeAnim.stopAnimation();
      closeFadeAnim.setValue(1);
      loadedEpisodeKeyRef.current = `${params.videosId}|${params.streamCode}|${params.offlineItem?.id || ''}|${isOfflineOnlyMode ? 'off' : 'on'}`;
      return;
    }
    isClosingRef.current = false;
    closeFadeAnim.stopAnimation();
    closeFadeAnim.setValue(1);

    const loadKey = `${params.videosId}|${params.streamCode}|${params.offlineItem?.id || ''}|${isOfflineOnlyMode ? 'off' : 'on'}`;
    if (loadedEpisodeKeyRef.current === loadKey) {
      return;
    }
    loadedEpisodeKeyRef.current = loadKey;

    const switchingDifferentMovie =
      lastLoadedVideosIdRef.current !== 0 && lastLoadedVideosIdRef.current !== params.videosId;
    if (switchingDifferentMovie) {
      resetPlayerStateCleanly(params);
    }
    lastLoadedVideosIdRef.current = params.videosId;

    if (!isOfflineOnlyMode) {
      void flushPendingOfflineProgressToServer();
    }

    setMoviePosterMeta({
      poster: params.posterUrl || '',
      thumb: params.thumbnailUrl || '',
    });
    const targetVideosId = params.videosId;
    if (params.episodes && params.episodes.length > 0) {
      detailEpisodesVideosIdRef.current = targetVideosId;
      setDetailEpisodes(params.episodes);
    } else if (!isOfflineOnlyMode && targetVideosId > 0) {
      fetchMovieDetailsApi(targetVideosId)
        .then((res) => {
          if (!res?.movie || res.movie.videos_id !== targetVideosId || lastLoadedVideosIdRef.current !== targetVideosId) {
            return;
          }
          const allEps =
            res.movie.episodes && res.movie.episodes.length > 0
              ? res.movie.episodes
              : res.movie.seasons?.[0]?.episodes || [];
          detailEpisodesVideosIdRef.current = res.movie.videos_id;
          setDetailEpisodes(allEps);
          setMoviePosterMeta({
            poster: res.movie.poster_url || params.posterUrl || '',
            thumb: res.movie.thumbnail_url || params.thumbnailUrl || '',
          });
          setInWishlist(Boolean(res.movie.in_wishlist));
        })
        .catch(() => {});
    }

    void loadEpisodeByCodeRef.current(params.streamCode, {
      episodeTitleHint: params.episodeTitle,
      offlineOverride: params.offlineItem || null,
    });
  }, [
    visible,
    params?.streamCode,
    params?.videosId,
    params?.offlineItem?.id,
    isOfflineOnlyMode,
    clearPipTimers,
    resetPlayerStateCleanly,
  ]);

  // Reset split-screen dock when player closes
  useEffect(() => {
    if (!visible) {
      setActiveSocialTab(null);
    }
  }, [visible]);

  const isDockShown =
    visible &&
    activeSocialTab !== null &&
    !isInPip &&
    !screenLocked &&
    !isOfflineOnlyMode;

  useEffect(() => {
    Animated.spring(splitProgress, {
      toValue: isDockShown ? 1 : 0,
      stiffness: 210,
      damping: 16.5,
      mass: 0.92,
      useNativeDriver: true,
    }).start();
  }, [isDockShown, splitProgress]);

  const handleToggleSocialTab = useCallback(
    (tab: SocialTabKey) => {
      Haptics.selectionAsync();
      userInteractedHudRef.current = true;
      const next = activeSocialTabRef.current === tab ? null : tab;
      activeSocialTabRef.current = next;
      setActiveSocialTab(next);
      if (next !== null) {
        clearHudTimer();
        setHudVisible(false);
        setSpeedMenuOpen(false);
        setMoreMenuOpen(false);
      } else {
        showHudWithTimerRef.current();
      }
    },
    [clearHudTimer]
  );

  const handleSelectSocialTab = useCallback((tab: SocialTabKey) => {
    activeSocialTabRef.current = tab;
    setActiveSocialTab(tab);
  }, []);

  // [TEMP_TEST_DOWNLOAD_SUGGEST_START]
  const handleTestDownloadSuggest = useCallback(() => {
    resetDownloadSuggestDismissedThisRun();
    setOfflineSheetOpen(false);
    showHudWithTimerRef.current(14000);
    setDownloadSuggestTestMode(true);
    setDownloadSuggestVisible(true);
  }, []);
  // [TEMP_TEST_DOWNLOAD_SUGGEST_END]

  const handleCloseSocialDock = useCallback(() => {
    activeSocialTabRef.current = null;
    setActiveSocialTab(null);
    showHudWithTimerRef.current();
  }, []);

  const handleClearChatUnread = useCallback(() => {
    setChatUnreadCount(0);
  }, []);

  const handleOpenChatImageViewer = useCallback(
    (
      viewer: ChatImageViewerState,
      replyCb: (msgId: number | undefined, text: string) => Promise<void>
    ) => {
      chatImageReplyRef.current = replyCb;
      setChatImageViewer(viewer);
    },
    []
  );

  const handleOpenWpSleepTimer = useCallback(() => {
    setWpSleepTimerOpen(true);
  }, []);

  const handleOpenWpServerModal = useCallback((memberId: number, memberName: string) => {
    setWpServerModalTarget({ memberId, memberName });
  }, []);

  const handleOpenWpSleepCheckSetup = useCallback(
    (targetId: number | 'all', targetName: string) => {
      setWpSleepCheckSetupTarget({ targetId, targetName });
    },
    []
  );

  const handleJumpToMoment = useCallback(
    async (streamCode: string, timeSec: number) => {
      const targetCode = String(streamCode || '').trim();
      const safeSec = Math.max(0, Number(timeSec) || 0);
      if (!targetCode) return;

      if (targetCode === activeStreamCodeRef.current) {
        try {
          const p = getActivePlayer();
          p.currentTime = safeSec;
          p.play();
          setCurrentTime(safeSec);
          currentTimeRef.current = safeSec;
          userExplicitlyPausedRef.current = false;
          setIsPlaying(true);
          showToast('Đã chuyển tới khoảnh khắc', undefined, 'success', {
            family: 'ionicons',
            name: 'sparkles',
            color: '#FBBF24',
          });
        } catch {}
        return;
      }

      initialResumeUsedForCodeRef.current = '';
      await persistCurrentProgress(true);
      await onSwitchStreamCodeRef.current?.(targetCode, safeSec);
    },
    [getActivePlayer, persistCurrentProgress, showToast]
  );

  // Single ultra-lightweight background ping API (runs only after first frame ready + 4s delay)
  useEffect(() => {
    if (!visible || !firstFrameReady || isOfflineOnlyMode) return;
    let active = true;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let startDelayTimer: ReturnType<typeof setTimeout> | null = null;

    const runPing = async () => {
      if (!active || AppState.currentState !== 'active') return;
      try {
        const skipWp = watchPartyActiveRoomIdRef.current > 0;
        const res = await fetchSocialPingApi({ skipWatchParty: skipWp });
        if (!active || !res?.success) return;
        setChatUnreadCount(Math.max(0, Number(res.chat_unread_count || 0)));
        if (!skipWp) {
          if (typeof res.active_room_id === 'number') {
            setWatchPartyActiveRoomId(res.active_room_id);
          }
          if (res.pending_invite && res.pending_invite.id) {
            setPendingWatchPartyInvite(res.pending_invite);
            if (lastPromptedInviteIdRef.current !== res.pending_invite.id && activeSocialTabRef.current !== 'watch_party') {
              lastPromptedInviteIdRef.current = res.pending_invite.id;
              setWpInvitePopup(res.pending_invite);
            }
          } else {
            setPendingWatchPartyInvite(null);
          }
        }

        const latest = res.latest_chat_message;
        if (
          latest &&
          latest.id > 0 &&
          latest.id !== lastNotifiedChatMsgIdRef.current &&
          activeSocialTabRef.current !== 'chat'
        ) {
          lastNotifiedChatMsgIdRef.current = latest.id;
          let preview = latest.content || 'Tin nhắn mới';
          if (preview.startsWith('[VOICE]')) preview = 'Đã gửi tin nhắn thoại';
          else if (preview.includes('[IMAGE]')) preview = 'Đã gửi hình ảnh';
          else if (preview.startsWith('{') && preview.includes('moment_share')) preview = 'Đã chia sẻ một khoảnh khắc';
          else if (preview.length > 70) preview = `${preview.slice(0, 67)}...`;
          showToast(
            latest.sender_name || 'Tin nhắn mới',
            preview,
            'info',
            { family: 'ionicons', name: 'chatbubble-ellipses', color: '#60A5FA' },
            4
          );
          void markChatNotifiedApi(latest.id).catch(() => {});
        }
      } catch {}
    };

    startDelayTimer = setTimeout(() => {
      if (!active) return;
      void runPing();
      pollTimer = setInterval(() => {
        if (activeSocialTabRef.current !== 'chat') {
          void runPing();
        }
      }, 12000);
    }, 4000);

    return () => {
      active = false;
      if (startDelayTimer) clearTimeout(startDelayTimer);
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [visible, firstFrameReady, isOfflineOnlyMode, showToast]);

  // Reset real watch timer whenever player closes or switches to a different movie
  useEffect(() => {
    const curVid = params?.videosId || 0;
    if (!visible || !curVid) {
      activeMovieWatchSecRef.current = 0;
      activeMovieWatchVideosIdRef.current = 0;
      setAutoDownloadDelaySatisfied(false);
      setDownloadSuggestVisible(false);
      setDownloadSuggestTestMode(false);
      return;
    }
    if (activeMovieWatchVideosIdRef.current !== curVid) {
      activeMovieWatchVideosIdRef.current = curVid;
      activeMovieWatchSecRef.current = 0;
      setAutoDownloadDelaySatisfied(confirmedAutoDownloadVideosRef.current.has(curVid));
    }
  }, [visible, params?.videosId]);

  // Real playback watch timer (only ticks while video is actively playing & not buffering)
  useEffect(() => {
    if (!visible || isOfflineOnlyMode || !params?.videosId || !isPlaying || isBuffering) return;
    const vid = params.videosId;
    const iv = setInterval(() => {
      if (activeMovieWatchVideosIdRef.current !== vid) {
        activeMovieWatchVideosIdRef.current = vid;
        activeMovieWatchSecRef.current = 0;
      }
      activeMovieWatchSecRef.current += 1;
      const watchedSec = activeMovieWatchSecRef.current;

      const curSettings = settingsRef.current;
      const delaySec = Math.max(0, (curSettings.autoDownloadDelayMin ?? 15) * 60);
      if (
        curSettings.autoDownloadCurrentOnWatch &&
        delaySec > 0 &&
        watchedSec >= delaySec &&
        !autoDownloadDelaySatisfiedRef.current
      ) {
        confirmedAutoDownloadVideosRef.current.add(vid);
        setAutoDownloadDelaySatisfied(true);
      }

      if (
        !curSettings.autoDownloadCurrentOnWatch &&
        watchedSec >= 600 &&
        !downloadSuggestVisibleRef.current &&
        !hasDismissedDownloadSuggestThisRun() &&
        !isDownloadedNowRef.current &&
        !isDownloadingNowRef.current
      ) {
        setDownloadSuggestVisible(true);
        showHudWithTimerRef.current(14000);
      }
    }, 1000);
    return () => clearInterval(iv);
  }, [visible, isOfflineOnlyMode, params?.videosId, isPlaying, isBuffering]);

  // Auto-download current / next episodes when enabled in settings
  // Strictly gated: next episodes never download until current episode finishes (Item 4)
  useEffect(() => {
    if (!visible || isOfflineOnlyMode || !params?.videosId || !activeStreamCode) return;
    if (!resolved || resolved.stream_code !== activeStreamCode || activeStreamCode !== params.streamCode) {
      return;
    }
    if (resolved.movie?.videos_id && resolved.movie.videos_id !== params.videosId) {
      return;
    }
    if (isCellularDownloadBlocked()) {
      return;
    }
    const wantCurrent = settings.autoDownloadCurrentOnWatch;
    const delayMin = settings.autoDownloadDelayMin ?? 15;
    const hasAnyCompletedForMovie = offlineItems.some(
      (i) => i.videos_id === params.videosId && i.status === 'completed'
    );
    const delaySatisfiedForCurrent =
      delayMin === 0 ||
      hasAnyCompletedForMovie ||
      confirmedAutoDownloadVideosRef.current.has(params.videosId) ||
      autoDownloadDelaySatisfied;
    const canStartAutoCurrent = wantCurrent && delaySatisfiedForCurrent;
    const rawNextCount = Math.max(
      0,
      Math.min(MAX_AUTO_DOWNLOAD_NEXT_COUNT, settings.autoDownloadNextCount ?? 2)
    );
    if (!wantCurrent && rawNextCount === 0) {
      if (lastAutoFollowUpParentIdRef.current) {
        clearPendingFollowUpDownloads(lastAutoFollowUpParentIdRef.current);
        lastAutoFollowUpParentIdRef.current = null;
      }
      return;
    }

    const trustedEpisodes =
      resolved.episodes && resolved.episodes.length > 0
        ? resolved.episodes
        : detailEpisodesVideosIdRef.current === params.videosId
          ? detailEpisodes
          : params.episodes || [];

    const isSeriesMovie =
      resolved.movie?.is_tvseries === 1 || trustedEpisodes.length > 1;
    const nextCount = isSeriesMovie ? rawNextCount : 0;

    const isCurrentCompleted = Boolean(matchedOfflineItem?.status === 'completed');
    const isCurrentActive = Boolean(
      downloadingOfflineItem &&
        (downloadingOfflineItem.status === 'downloading' ||
          downloadingOfflineItem.status === 'preparing' ||
          downloadingOfflineItem.status === 'queued')
    );
    const currentDlState = isCurrentCompleted ? 'done' : isCurrentActive ? 'active' : 'none';

    const sig = `${params.videosId}|${activeStreamCode}|${wantCurrent ? 1 : 0}|${canStartAutoCurrent ? 1 : 0}|${delayMin}|${nextCount}|${trustedEpisodes.length}|${currentDlState}`;
    if (lastAutoQueuedSigRef.current === sig) return;
    lastAutoQueuedSigRef.current = sig;

    const targets =
      trustedEpisodes.length > 0 && isSeriesMovie
        ? getCurrentAndNextEpisodes(trustedEpisodes, activeStreamCode, nextCount)
        : [
            {
              episodes_id: params.episodeId || 0,
              seasons_id: Number(params.seasonId || 0) || 0,
              episodes_name: activeEpTitle || params.episodeTitle || '',
              stream_code: activeStreamCode,
              player_url: '',
              full_url: '',
              order: 1,
            },
          ];

    const bestPoster =
      moviePosterMeta.poster || resolved.movie?.poster_url || params.posterUrl || moviePosterMeta.thumb || '';
    const bestThumb =
      moviePosterMeta.thumb || resolved.movie?.thumbnail_url || params.thumbnailUrl || bestPoster;

    const toReq = (ep: EpisodeItem): OfflineEnqueueParams => {
      const isCur = ep.stream_code === activeStreamCode;
      return {
        videos_id: params.videosId,
        episode_id: ep.episodes_id || 0,
        stream_code: ep.stream_code,
        title: resolved.title || params.title,
        episode_title: isSeriesMovie
          ? formatEpisodeDisplayTitle(ep.episodes_name || (isCur ? activeEpTitle : undefined)) || undefined
          : undefined,
        server_movie_title: resolved.server_movie_title || undefined,
        server_file_key: isCur ? resolved.server_file_key || undefined : undefined,
        poster_url: bestPoster,
        thumbnail_url: bestThumb,
        preferred_format: settings.offlineDownloadFormat,
        concurrency: settings.offlineDownloadConcurrency,
      };
    };

    const currentEpObj = targets.find((t) => t.stream_code === activeStreamCode) || targets[0];
    const currentReq = currentEpObj ? toReq(currentEpObj) : null;
    const nextOnlyReqs =
      isSeriesMovie && nextCount > 0
        ? targets.filter((t) => t.stream_code !== activeStreamCode).map(toReq)
        : [];

    void (async () => {
      if (isCurrentCompleted) {
        if (lastAutoFollowUpParentIdRef.current) {
          clearPendingFollowUpDownloads(lastAutoFollowUpParentIdRef.current);
          lastAutoFollowUpParentIdRef.current = null;
        }
        if (nextOnlyReqs.length > 0) {
          await enqueueEpisodeBatch(nextOnlyReqs);
        }
        return;
      }

      if (isCurrentActive && downloadingOfflineItem) {
        if (
          lastAutoFollowUpParentIdRef.current &&
          lastAutoFollowUpParentIdRef.current !== downloadingOfflineItem.id
        ) {
          clearPendingFollowUpDownloads(lastAutoFollowUpParentIdRef.current);
        }
        if (nextOnlyReqs.length > 0) {
          lastAutoFollowUpParentIdRef.current = downloadingOfflineItem.id;
          await setPendingFollowUpDownloads(downloadingOfflineItem.id, nextOnlyReqs);
        } else {
          clearPendingFollowUpDownloads(downloadingOfflineItem.id);
          lastAutoFollowUpParentIdRef.current = null;
        }
        return;
      }

      if (canStartAutoCurrent && currentReq) {
        confirmedAutoDownloadVideosRef.current.add(params.videosId);
        const curItem = await enqueueOfflineDownload(currentReq);
        if (
          lastAutoFollowUpParentIdRef.current &&
          lastAutoFollowUpParentIdRef.current !== curItem.id
        ) {
          clearPendingFollowUpDownloads(lastAutoFollowUpParentIdRef.current);
        }
        if (nextOnlyReqs.length > 0) {
          lastAutoFollowUpParentIdRef.current = curItem.id;
          await setPendingFollowUpDownloads(curItem.id, nextOnlyReqs);
        } else {
          clearPendingFollowUpDownloads(curItem.id);
          lastAutoFollowUpParentIdRef.current = null;
        }
      } else if (lastAutoFollowUpParentIdRef.current) {
        clearPendingFollowUpDownloads(lastAutoFollowUpParentIdRef.current);
        lastAutoFollowUpParentIdRef.current = null;
      }
    })();
  }, [
    visible,
    isOfflineOnlyMode,
    params,
    activeStreamCode,
    activeEpTitle,
    resolved,
    detailEpisodes,
    moviePosterMeta,
    matchedOfflineItem?.status,
    downloadingOfflineItem?.id,
    downloadingOfflineItem?.status,
    settings.autoDownloadCurrentOnWatch,
    settings.autoDownloadDelayMin,
    settings.autoDownloadNextCount,
    settings.offlineDownloadFormat,
    settings.offlineDownloadConcurrency,
    autoDownloadDelaySatisfied,
    offlineItems,
  ]);

  // Skeleton fade animation: black screen -> rotated -> fade in Skeleton -> crossfade Skeleton out & reveal Player
  const showPlayerSkeleton = visible && !firstFrameReady;
  useEffect(() => {
    if (!visible) {
      skeletonOpacity.stopAnimation();
      skeletonOpacity.setValue(0);
      playerRevealOpacity.stopAnimation();
      playerRevealOpacity.setValue(0);
      skeletonShownAtRef.current = 0;
      setRenderSkeleton(true);
      return;
    }
    if (showPlayerSkeleton) {
      let active = true;
      playerRevealOpacity.stopAnimation();
      playerRevealOpacity.setValue(0);
      if (skeletonShownAtRef.current === 0) {
        skeletonShownAtRef.current = Date.now();
        skeletonOpacity.stopAnimation();
        skeletonOpacity.setValue(0);
      }
      setRenderSkeleton(true);
      const fadeInAnim = Animated.timing(skeletonOpacity, {
        toValue: 1,
        duration: 180,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      });
      fadeInAnim.start();
      const safetyTimer = setTimeout(() => {
        if (active) setFirstFrameReady(true);
      }, 4500);
      return () => {
        active = false;
        clearTimeout(safetyTimer);
        fadeInAnim.stop();
        skeletonOpacity.stopAnimation();
      };
    }

    let cancelled = false;
    let fadeOutAnim: Animated.CompositeAnimation | null = null;
    const elapsed = skeletonShownAtRef.current > 0 ? Date.now() - skeletonShownAtRef.current : 320;
    const waitMs = Math.max(0, 320 - elapsed);

    const finishHide = () => {
      if (cancelled) return;
      skeletonShownAtRef.current = 0;
      skeletonOpacity.stopAnimation();
      skeletonOpacity.setValue(0);
      playerRevealOpacity.stopAnimation();
      playerRevealOpacity.setValue(1);
      setRenderSkeleton(false);
    };

    const timer = setTimeout(() => {
      if (cancelled) return;
      skeletonOpacity.stopAnimation();
      playerRevealOpacity.stopAnimation();
      fadeOutAnim = Animated.parallel([
        Animated.timing(skeletonOpacity, {
          toValue: 0,
          duration: 320,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(playerRevealOpacity, {
          toValue: 1,
          duration: 320,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]);
      fadeOutAnim.start(() => {
        finishHide();
      });
    }, waitMs);

    const hardHideTimer = setTimeout(finishHide, waitMs + 420);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(hardHideTimer);
      if (fadeOutAnim) fadeOutAnim.stop();
      skeletonOpacity.stopAnimation();
      playerRevealOpacity.stopAnimation();
    };
  }, [visible, showPlayerSkeleton, skeletonOpacity, playerRevealOpacity]);

  // Close cleanup
  const handleToggleWishlist = useCallback(async () => {
    userInteractedHudRef.current = true;
    Haptics.selectionAsync();
    const prev = inWishlist;
    setInWishlist(!prev);
    const vid = params?.videosId ?? 0;
    if (vid > 0) {
      try {
        const r = await toggleWishlistApi(vid);
        setInWishlist(Boolean(r.in_wishlist));
      } catch {}
    }
    showToast(
      !prev ? 'Đã thêm vào danh sách của tôi' : 'Đã xóa khỏi danh sách',
      undefined,
      !prev ? 'success' : 'info',
      {
        family: 'ionicons',
        name: !prev ? 'bookmark' : 'bookmark-outline',
        color: '#F43F5E',
      }
    );
    showHudWithTimer();
  }, [inWishlist, params?.videosId, showToast, showHudWithTimer]);

  const handleClose = useCallback(() => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    const wasMinimized = pipMinimizedRef.current;
    void (async () => {
      clearPipTimers();
      setFaceIdPipBypass(false, 0);
      setPipBackdropDismissing(false);
      setPipSubHoldAfterStop(false);
      pipMinimizedRequestedRef.current = false;
      pipRestoreRequestedRef.current = false;
      pipStartedConfirmedRef.current = false;
      cancelEpisodeCrossfade();
      userExplicitlyPausedRef.current = true;
      void clearActivePlaybackSession();
      clearHudTimer();
      if (checkFilePollRef.current) {
        clearInterval(checkFilePollRef.current);
        checkFilePollRef.current = null;
      }
      if (seekReturnTimerRef.current) clearTimeout(seekReturnTimerRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (isInPipRef.current) {
        const activeViewRef = activeLayerRef.current === 'A' ? viewARef.current : viewBRef.current;
        try {
          activeViewRef?.stopPictureInPicture();
        } catch {}
        isInPipRef.current = false;
        setIsInPip(false);
      }
      try {
        playerA.pause();
        playerB.pause();
      } catch {}
      setServerModalOpen(false);
      setProxyModalOpen(false);
      setEpisodeModalOpen(false);
      setSubSettingsOpen(false);
      setSubLivePreviewMode(null);
      setGeneralSettingsOpen(false);
      setOfflineSheetOpen(false);
      setCastPopupOpen(false);
      setInfoPanel(null);
      setScreenLocked(false);
      setLockHintVisible(false);
      clearLockHintTimer();
      const fadeOutPromise = wasMinimized
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              resolve();
            };
            const guard = setTimeout(finish, 260);
            closeFadeAnim.stopAnimation();
            Animated.timing(closeFadeAnim, {
              toValue: 0,
              duration: 220,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }).start(() => {
              clearTimeout(guard);
              finish();
            });
          });
      try {
        await Promise.all([
          fadeOutPromise,
          Promise.race([
            persistCurrentProgress(true),
            new Promise<void>((r) => setTimeout(r, 900)),
          ]),
        ]);
      } catch {}
      if (!sessionUnmountedRef.current) {
        if (settingsRef.current.resumeOnHome) {
          onWatchProgressSavedRef.current?.();
        }
        onClose();
      } else {
        isClosingRef.current = false;
      }
    })();
  }, [clearPipTimers, cancelEpisodeCrossfade, persistCurrentProgress, clearHudTimer, clearLockHintTimer, playerA, playerB, closeFadeAnim, onClose]);
  handleCloseRef.current = handleClose;

  useEffect(() => {
    if (!stopPipRef) return;
    stopPipRef.current = () => {
      clearPipTimers();
      setFaceIdPipBypass(false, 0);
      setPipBackdropDismissing(false);
      setPipSubHoldAfterStop(false);
      pipMinimizedRequestedRef.current = false;
      pipRestoreRequestedRef.current = false;
      pipStartedConfirmedRef.current = false;
      userExplicitlyPausedRef.current = true;
      try {
        playerA.pause();
        playerB.pause();
      } catch {}
      const activeViewRef = activeLayerRef.current === 'A' ? viewARef.current : viewBRef.current;
      try {
        activeViewRef?.stopPictureInPicture();
      } catch {}
      isInPipRef.current = false;
      setIsInPip(false);
      void persistCurrentProgress(true);
    };
    return () => {
      stopPipRef.current = null;
    };
  }, [stopPipRef, clearPipTimers, playerA, playerB, persistCurrentProgress]);

  useEffect(() => {
    if (!pipMinimized) return;
    clearHudTimer();
    setHudVisible(false);
    setSpeedMenuOpen(false);
    setMoreMenuOpen(false);
    setServerModalOpen(false);
    setProxyModalOpen(false);
    setEpisodeModalOpen(false);
    setSubSettingsOpen(false);
    setSubLivePreviewMode(null);
    setGeneralSettingsOpen(false);
    setOfflineSheetOpen(false);
    setCastPopupOpen(false);
    setInfoPanel(null);
  }, [pipMinimized, clearHudTimer]);

  const handlePipWillStart = useCallback(
    (layer: 'A' | 'B') => {
      if (activeLayerRef.current !== layer) return;
      if (fgStallTimerRef.current) {
        clearTimeout(fgStallTimerRef.current);
        fgStallTimerRef.current = null;
      }
      if (pipForegroundMinimizeTimerRef.current) {
        clearTimeout(pipForegroundMinimizeTimerRef.current);
        pipForegroundMinimizeTimerRef.current = null;
      }
      clearPipRestoreTimer();
      if (pipSubHoldTimerRef.current) {
        clearTimeout(pipSubHoldTimerRef.current);
        pipSubHoldTimerRef.current = null;
      }
      setFaceIdPipBypass(true);
      setPipBackdropDismissing(false);
      setPipSubHoldAfterStop(false);
      pipRestoreRequestedRef.current = false;
      pipStartedConfirmedRef.current = false;
      lastPipRestoreAtRef.current = 0;
      isInPipRef.current = true;
      setIsInPip(true);
      setHudVisible(false);
      setSpeedMenuOpen(false);
      setMoreMenuOpen(false);
      if (pipStartGuardTimerRef.current) {
        clearTimeout(pipStartGuardTimerRef.current);
      }
      pipStartGuardTimerRef.current = setTimeout(() => {
        pipStartGuardTimerRef.current = null;
        if (!pipStartedConfirmedRef.current && isInPipRef.current) {
          isInPipRef.current = false;
          setIsInPip(false);
          pipMinimizedRequestedRef.current = false;
        }
      }, 1800);
    },
    [clearPipRestoreTimer]
  );

  const handlePipStart = useCallback(
    (layer: 'A' | 'B') => {
      if (activeLayerRef.current !== layer) return;
      if (fgStallTimerRef.current) {
        clearTimeout(fgStallTimerRef.current);
        fgStallTimerRef.current = null;
      }
      if (pipForegroundMinimizeTimerRef.current) {
        clearTimeout(pipForegroundMinimizeTimerRef.current);
        pipForegroundMinimizeTimerRef.current = null;
      }
      if (pipStartGuardTimerRef.current) {
        clearTimeout(pipStartGuardTimerRef.current);
        pipStartGuardTimerRef.current = null;
      }
      pipStartedConfirmedRef.current = true;
      pipRestoreRequestedRef.current = false;
      lastPipRestoreAtRef.current = 0;
      isInPipRef.current = true;
      setIsInPip(true);
      clearPipRestoreTimer();
      setFaceIdPipBypass(true);
      if (pipMinimizedRequestedRef.current || AppState.currentState === 'active') {
        pipMinimizedRequestedRef.current = false;
        void persistCurrentProgress(false);
        if (settingsRef.current.resumeOnHome) {
          onWatchProgressSavedRef.current?.();
        }
        onMinimizeForPipRef.current?.();
      }
    },
    [clearPipRestoreTimer, persistCurrentProgress]
  );

  const handlePipWillStop = useCallback((layer: 'A' | 'B') => {
    if (activeLayerRef.current !== layer) return;
    setPipBackdropDismissing(true);
    if (pipForegroundMinimizeTimerRef.current) {
      clearTimeout(pipForegroundMinimizeTimerRef.current);
      pipForegroundMinimizeTimerRef.current = null;
    }
  }, []);

  const handlePipRestore = useCallback((layer: 'A' | 'B') => {
    if (activeLayerRef.current !== layer) return;
    setPipBackdropDismissing(true);
    if (pipForegroundMinimizeTimerRef.current) {
      clearTimeout(pipForegroundMinimizeTimerRef.current);
      pipForegroundMinimizeTimerRef.current = null;
    }
    pipRestoreRequestedRef.current = true;
    pipMinimizedRequestedRef.current = false;
    pipMinimizedRef.current = false;
    lastPipRestoreAtRef.current = Date.now();
    onRestoreFromPipRef.current?.();
  }, []);

  const handlePipStop = useCallback(
    (layer: 'A' | 'B') => {
      if (activeLayerRef.current !== layer) return;
      const targetPlayer = layer === 'A' ? playerA : playerB;
      if (pipStartGuardTimerRef.current) {
        clearTimeout(pipStartGuardTimerRef.current);
        pipStartGuardTimerRef.current = null;
      }
      if (pipForegroundMinimizeTimerRef.current) {
        clearTimeout(pipForegroundMinimizeTimerRef.current);
        pipForegroundMinimizeTimerRef.current = null;
      }
      lastPipStopAtRef.current = Date.now();
      pipStartedConfirmedRef.current = false;
      isInPipRef.current = false;
      setIsInPip(false);
      setPipBackdropDismissing(false);
      setFaceIdPipBypass(false, 1800);

      const wasRestoreRequested = pipRestoreRequestedRef.current;
      const wasMinimized = pipMinimizedRef.current;
      pipRestoreRequestedRef.current = false;
      pipMinimizedRequestedRef.current = false;
      if (wasRestoreRequested) {
        pipMinimizedRef.current = false;
        lastPipRestoreAtRef.current = Date.now();
      }

      if (AppState.currentState !== 'active' && !wasRestoreRequested) {
        // Dismissed via X in background: pause cleanly so decoder stops spinning headless
        userExplicitlyPausedRef.current = true;
        setIsPlaying(false);
        setIsBuffering(false);
        try {
          targetPlayer.pause();
        } catch {}
        void persistCurrentProgress(true);
        return;
      }

      if (wasMinimized && !wasRestoreRequested) {
        // User tapped X on the floating PiP while browsing inside the app:
        // pause cleanly, persist progress, and close PlayerModal while keeping portrait screen intact
        handleCloseRef.current();
        return;
      }

      // Restoring to fullscreen landscape (via PiP Expand button or inline backdrop)
      if (pipSubHoldTimerRef.current) {
        clearTimeout(pipSubHoldTimerRef.current);
      }
      setPipSubHoldAfterStop(true);
      pipSubHoldTimerRef.current = setTimeout(() => {
        pipSubHoldTimerRef.current = null;
        setPipSubHoldAfterStop(false);
      }, 280);
      if (wasMinimized) {
        onRestoreFromPipRef.current?.();
      }
      setFirstFrameReady(true);
      playerRevealOpacity.setValue(1);
      setRenderSkeleton(false);
      setIsBuffering(false);
      if (targetPlayer.status === 'error') {
        void recoverForegroundPlaybackIfNeeded(false, true);
      } else if (!userExplicitlyPausedRef.current && !targetPlayer.playing) {
        try {
          targetPlayer.play();
        } catch {}
      }
      scheduleLandscapeRestoreAfterPip();
    },
    [
      playerA,
      playerB,
      persistCurrentProgress,
      playerRevealOpacity,
      recoverForegroundPlaybackIfNeeded,
      scheduleLandscapeRestoreAfterPip,
    ]
  );

  // Buffering-only Auto-Optimal Server Switch with Cooldown (Item 3)
  useEffect(() => {
    if (!visible || !isBuffering || !firstFrameReady || isOfflineOnlyMode) return;
    if (!settingsRef.current.autoOptimalServer) return;
    if (manualLockedServerRef.current) return;
    const curId = activeServerIdRef.current;
    if (!curId || curId === '99') return;

    const stallStartPos = currentTimeRef.current;
    const mySeq = loadSeqRef.current;

    const timer = setTimeout(() => {
      void (async () => {
        if (loadSeqRef.current !== mySeq) return;
        if (!isBufferingRef.current || userExplicitlyPausedRef.current || isLockedRef.current) return;
        if (!settingsRef.current.autoOptimalServer || manualLockedServerRef.current) return;
        const activeIdNow = activeServerIdRef.current;
        if (!activeIdNow || activeIdNow === '99') return;

        // Only switch when playback has actually stalled during buffering
        if (Math.abs(currentTimeRef.current - stallStartPos) >= 1.0) return;

        const now = Date.now();
        if (now - lastAutoServerSwitchAtRef.current < AUTO_SWITCH_COOLDOWN_MS) return;

        try {
          const online = await probeConnectivity(2000).catch(() => false);
          if (!online || loadSeqRef.current !== mySeq || !isBufferingRef.current) return;

          const p = await measureAllServerPings(Boolean(matchedOfflineItem));
          if (loadSeqRef.current !== mySeq || !isBufferingRef.current) return;

          const latestList = serversRef.current.map((s) => {
            if (s.id === '99') return { ...s, pingMs: p.ping99, pingFailed: false };
            if (s.id === '11') return { ...s, pingMs: p.ping11, pingFailed: p.ping11 === null };
            if (s.id === '36') return { ...s, pingMs: p.ping36, pingFailed: p.ping36 === null };
            if (s.id === '40') return { ...s, pingMs: p.ping40, pingFailed: false };
            if (s.id === '3') return { ...s, pingMs: p.ping3, pingFailed: false };
            return s;
          });
          setServers(latestList);

          const candidates = latestList.filter((s) => s.id !== activeIdNow && isServerPlayable(s));
          const hasGgdDirect = Boolean(
            resolvedRef.current?.ggdriver_1 ||
              resolvedRef.current?.ggdriver_2 ||
              resolvedRef.current?.ggdriver_3
          );
          const better = selectOptimalServer(candidates, {
            preferOffline: settingsRef.current.preferOfflineWhenOnline,
            hasGgdDirect,
            watchPosSec: currentTimeRef.current,
          });
          if (better && better.id !== activeIdNow) {
            lastAutoServerSwitchAtRef.current = Date.now();
            await playServerOnActiveLayer(better, {
              seekToSec: currentTimeRef.current,
              serverFileKey: resolvedRef.current?.server_file_key || '',
              vnUrl: vnSubUrlRef.current,
              enUrl: enSubUrlRef.current,
              title: resolvedRef.current?.title || paramsRef.current?.title || '',
            });
            showToast(
              `Đã chuyển sang ${better.label}`,
              `Tự động tối ưu do tải chậm (${better.pingMs || 0} ms)`,
              'info',
              { family: 'ionicons', name: 'server-outline', color: '#38BDF8' }
            );
          }
        } catch {}
      })();
    }, BUFFERING_STALL_AUTO_SWITCH_MS);

    return () => clearTimeout(timer);
  }, [
    visible,
    isBuffering,
    firstFrameReady,
    isOfflineOnlyMode,
    matchedOfflineItem,
    playServerOnActiveLayer,
    showToast,
  ]);

  const seekToWithWarning = useCallback(
    (targetSec: number) => {
      manualUserSeekedRef.current = true;
      const dur = durationRef.current;
      const curSrv = serversRef.current.find((s) => s.id === activeServerIdRef.current);
      const isPreviewClip = Boolean(curSrv?.previewTag);
      const effectiveMaxDur = isPreviewClip
        ? Math.max(dur, curSrv?.totalSeconds || 0)
        : dur;
      const clamped =
        effectiveMaxDur > 0
          ? Math.max(0, Math.min(effectiveMaxDur, targetSec))
          : Math.max(0, targetSec);
      const prevSec = currentTimeRef.current;
      if (
        settingsRef.current.seekWarningEnabled &&
        Math.abs(clamped - prevSec) > 60
      ) {
        setSeekReturnSec(prevSec);
        if (seekReturnTimerRef.current) clearTimeout(seekReturnTimerRef.current);
        seekReturnTimerRef.current = setTimeout(() => setSeekReturnSec(null), 9000);
      }

      if (
        curSrv &&
        ((curSrv.previewTag === '10p' && clamped >= PREVIEW_10P_HARD_LIMIT_SEC) ||
          (curSrv.previewTag === '30p' && clamped >= PREVIEW_30P_HARD_LIMIT_SEC)) &&
        !manualLockedServerRef.current &&
        settingsRef.current.autoOptimalServer
      ) {
        const candidates = serversRef.current.filter((s) => s.id !== curSrv.id);
        const fallbackTier2 = selectOptimalServer(candidates, {
          preferOffline: settingsRef.current.preferOfflineWhenOnline,
          watchPosSec: clamped,
        });
        if (fallbackTier2) {
          lastAutoServerSwitchAtRef.current = Date.now();
          void playServerOnActiveLayer(fallbackTier2, {
            seekToSec: clamped,
            serverFileKey: resolvedRef.current?.server_file_key || '',
            vnUrl: vnSubUrlRef.current,
            enUrl: enSubUrlRef.current,
            title: resolvedRef.current?.title || paramsRef.current?.title || '',
          });
          showToast(
            `Đã chuyển sang ${fallbackTier2.label}`,
            'Vị trí tua vượt quá đoạn xem trước, đang phát trên máy chủ dự phòng',
            'info',
            { family: 'ionicons', name: 'server-outline', color: '#38BDF8' }
          );
          return;
        }
      }

      lastTimeAdvanceRef.current = null;
      pendingSeekRef.current = { targetSec: clamped, expiresAt: Date.now() + 6500 };
      currentTimeRef.current = clamped;
      setCurrentTime(clamped);
      try {
        getActivePlayer().currentTime = clamped;
      } catch {}
      wpNotifyActionRef.current?.();
    },
    [getActivePlayer, playServerOnActiveLayer, showToast]
  );

  const toggleHudImmediate = useCallback(() => {
    if (screenLockedRef.current) return;
    if (hudVisibleRef.current) {
      clearHudTimer();
      setHudVisible(false);
    } else {
      showHudWithTimer(activeSocialTabRef.current !== null ? 3000 : 3600);
    }
  }, [clearHudTimer, showHudWithTimer]);

  const handleLockPlayerScreen = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (holdActivatedRef.current) {
      holdActivatedRef.current = false;
      setHoldBoostActive(false);
      try {
        getActivePlayer().playbackRate = savedRateBeforeHoldRef.current || playbackRateRef.current;
      } catch {}
    }
    if (singleTapTimerRef.current) {
      clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = null;
    }
    clearHudTimer();
    setSpeedMenuOpen(false);
    setMoreMenuOpen(false);
    setHudVisible(false);
    setScreenLocked(true);
    showLockHintWithTimer(3400);
  }, [clearHudTimer, getActivePlayer, showLockHintWithTimer]);

  const handleUnlockPlayerScreen = useCallback(async () => {
    if (unlockingScreenRef.current) return;
    Haptics.selectionAsync();
    clearLockHintTimer();
    const wasPlaying =
      Boolean(getActivePlayer().playing || isPlayingRef.current) && !userExplicitlyPausedRef.current;
    setUnlockingScreen(true);
    unlockingScreenRef.current = true;
    try {
      const res = await verifyBiometricsForAction(
        'Xác thực Face ID / Touch ID để mở khóa màn hình'
      );
      if (res.ok) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setScreenLocked(false);
        screenLockedRef.current = false;
        setLockHintVisible(false);
        showHudWithTimer(3600);
        showToast(
          'Đã mở khóa màn hình',
          `Xác thực ${res.biometricLabel} thành công`,
          'success',
          { family: 'ionicons', name: 'lock-open-outline', color: '#30D158' }
        );
        if (wasPlaying && !userExplicitlyPausedRef.current && !isLockedRef.current) {
          void recoverForegroundPlaybackIfNeeded(false);
        }
      } else if (res.notConfigured) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        setScreenLocked(false);
        screenLockedRef.current = false;
        setLockHintVisible(false);
        showHudWithTimer(3600);
        showToast(
          'Đã mở khóa màn hình',
          res.reason || 'Thiết bị chưa thiết lập Face ID / Touch ID hoặc mật mã',
          'warning',
          { family: 'ionicons', name: 'lock-open-outline', color: '#FBBF24' }
        );
        if (wasPlaying && !userExplicitlyPausedRef.current && !isLockedRef.current) {
          void recoverForegroundPlaybackIfNeeded(false);
        }
      } else {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        showLockHintWithTimer(3500);
        showToast(
          'Chưa mở khóa màn hình',
          res.reason || 'Vui lòng xác thực lại để mở khóa',
          'warning',
          { family: 'ionicons', name: 'lock-closed-outline', color: '#F59E0B' }
        );
        if (wasPlaying && !userExplicitlyPausedRef.current && !isLockedRef.current) {
          void recoverForegroundPlaybackIfNeeded(false);
        }
      }
    } finally {
      setUnlockingScreen(false);
      unlockingScreenRef.current = false;
    }
  }, [
    clearLockHintTimer,
    getActivePlayer,
    recoverForegroundPlaybackIfNeeded,
    showHudWithTimer,
    showLockHintWithTimer,
    showToast,
    verifyBiometricsForAction,
  ]);

  const triggerSeekCombo = useCallback(
    (side: 'left' | 'right') => {
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      if (seekComboRef.current.hideTimer) {
        clearTimeout(seekComboRef.current.hideTimer);
        seekComboRef.current.hideTimer = null;
      }
      const now = Date.now();
      const isAlreadyVisibleSameSide = seekRippleVisibleSideRef.current === side;
      const isContinuing =
        seekComboRef.current.side === side && now - seekComboRef.current.lastTapAt < 1050;
      const nextTotal = isContinuing ? seekComboRef.current.totalSec + 10 : 10;
      seekComboRef.current.side = side;
      seekComboRef.current.totalSec = nextTotal;
      seekComboRef.current.lastTapAt = now;
      seekRippleVisibleSideRef.current = side;

      const delta = side === 'left' ? -10 : 10;
      seekToWithWarning(currentTimeRef.current + delta);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

      setSeekRipple({ side, totalSec: nextTotal, pulseId: now });
      seekRippleOpacity.stopAnimation();
      seekRippleScaleX.stopAnimation();
      seekRippleScaleY.stopAnimation();
      seekRippleTranslateY.stopAnimation();

      if (isAlreadyVisibleSameSide) {
        // Already sitting on screen: keep vertical position stable & bounce elastically in place
        Animated.parallel([
          Animated.timing(seekRippleOpacity, {
            toValue: 1,
            duration: 75,
            useNativeDriver: true,
          }),
          Animated.spring(seekRippleTranslateY, {
            toValue: 0,
            stiffness: 280,
            damping: 22,
            mass: 0.85,
            useNativeDriver: true,
          }),
          Animated.sequence([
            Animated.timing(seekRippleScaleX, {
              toValue: 1.14,
              duration: 85,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
            Animated.spring(seekRippleScaleX, {
              toValue: 1,
              stiffness: 245,
              damping: 7.2,
              mass: 0.86,
              useNativeDriver: true,
            }),
          ]),
          Animated.sequence([
            Animated.timing(seekRippleScaleY, {
              toValue: 0.88,
              duration: 85,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
            Animated.spring(seekRippleScaleY, {
              toValue: 1,
              stiffness: 245,
              damping: 7.2,
              mass: 0.86,
              useNativeDriver: true,
            }),
          ]),
        ]).start();
      } else {
        // First appearance: drop in smoothly from above with soft jelly bounce
        seekRippleOpacity.setValue(0);
        seekRippleScaleX.setValue(0.7);
        seekRippleScaleY.setValue(1.22);
        seekRippleTranslateY.setValue(-16);
        Animated.parallel([
          Animated.timing(seekRippleOpacity, {
            toValue: 1,
            duration: 155,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.spring(seekRippleTranslateY, {
            toValue: 0,
            stiffness: 190,
            damping: 11,
            mass: 1.0,
            useNativeDriver: true,
          }),
          Animated.sequence([
            Animated.timing(seekRippleScaleX, {
              toValue: 1.12,
              duration: 120,
              easing: Easing.bezier(0.34, 1.56, 0.64, 1),
              useNativeDriver: true,
            }),
            Animated.spring(seekRippleScaleX, {
              toValue: 1,
              stiffness: 205,
              damping: 7.4,
              mass: 0.96,
              useNativeDriver: true,
            }),
          ]),
          Animated.sequence([
            Animated.timing(seekRippleScaleY, {
              toValue: 0.89,
              duration: 120,
              easing: Easing.bezier(0.34, 1.56, 0.64, 1),
              useNativeDriver: true,
            }),
            Animated.spring(seekRippleScaleY, {
              toValue: 1,
              stiffness: 205,
              damping: 7.4,
              mass: 0.96,
              useNativeDriver: true,
            }),
          ]),
        ]).start();
      }

      seekComboRef.current.hideTimer = setTimeout(() => {
        seekComboRef.current.hideTimer = null;
        seekComboRef.current.side = null;
        seekComboRef.current.totalSec = 0;
        Animated.parallel([
          Animated.timing(seekRippleOpacity, {
            toValue: 0,
            duration: 220,
            useNativeDriver: true,
          }),
          Animated.timing(seekRippleScaleX, {
            toValue: 0.86,
            duration: 220,
            easing: Easing.in(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(seekRippleScaleY, {
            toValue: 1.08,
            duration: 220,
            easing: Easing.in(Easing.cubic),
            useNativeDriver: true,
          }),
        ]).start(({ finished }) => {
          if (finished && seekComboRef.current.side === null) {
            seekRippleVisibleSideRef.current = null;
            setSeekRipple(null);
          }
        });
      }, 820);
    },
    [
      seekToWithWarning,
      seekRippleOpacity,
      seekRippleScaleX,
      seekRippleScaleY,
      seekRippleTranslateY,
    ]
  );

  // Progress bar PanResponder
  const scrubberPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (e) => {
          userInteractedHudRef.current = true;
          clearHudTimer();
          pendingSeekRef.current = null;
          const bw = barWidthRef.current;
          if (bw <= 0 || durationRef.current <= 0) return;
          setDragRatio(Math.max(0, Math.min(1, e.nativeEvent.locationX / bw)));
        },
        onPanResponderMove: (e) => {
          const bw = barWidthRef.current;
          if (bw <= 0 || durationRef.current <= 0) return;
          setDragRatio(Math.max(0, Math.min(1, e.nativeEvent.locationX / bw)));
        },
        onPanResponderRelease: (e) => {
          const bw = barWidthRef.current;
          const dur = durationRef.current;
          if (bw > 0 && dur > 0) {
            const r = Math.max(0, Math.min(1, e.nativeEvent.locationX / bw));
            seekToWithWarning(r * dur);
          }
          setDragRatio(null);
          showHudWithTimer(activeSocialTabRef.current !== null ? 3000 : 3600);
        },
        onPanResponderTerminate: () => {
          setDragRatio(null);
          showHudWithTimer(activeSocialTabRef.current !== null ? 3000 : 3600);
        },
      }),
    [clearHudTimer, seekToWithWarning, showHudWithTimer]
  );

  const effectiveVnCues = useMemo(
    () => redistributeWatermarkCuesForDuration(vnCues, duration),
    [vnCues, duration]
  );

  const pipSubCuesJson = useMemo(() => {
    return buildPipCuesJsonFromData(
      effectiveVnCues,
      enCues,
      {
        subShowVi: settings.subShowVi,
        subShowEn: settings.subShowEn,
        subReverse: settings.subReverse,
        subDelaySec: settings.subDelaySec || 0,
        subExtendSec: settings.subExtendSec || 0,
      },
      duration
    );
  }, [
    settings.subShowVi,
    settings.subShowEn,
    settings.subReverse,
    settings.subDelaySec,
    settings.subExtendSec,
    effectiveVnCues,
    enCues,
    duration,
  ]);
  pipSubCuesJsonRef.current = pipSubCuesJson;

  useEffect(() => {
    if (!visible) {
      setNativePipSubtitleCues('');
      return;
    }
    if (pipSubCuesJson) {
      setNativePipSubtitleCues(pipSubCuesJson, activeMediaUrlRef.current || undefined);
    } else if (!settings.subShowVi && !settings.subShowEn) {
      setNativePipSubtitleCues('', activeMediaUrlRef.current || undefined);
    }
  }, [visible, pipSubCuesJson, settings.subShowVi, settings.subShowEn]);

  useEffect(() => {
    return () => {
      setNativePipSubtitleCues('');
    };
  }, []);

  const baseAudioProfile = DEFAULT_AUDIO_PROFILES.tiktok;
  const subtitleSpeaking = useMemo(() => {
    if (
      !visible ||
      !settings.audioEnhanceEnabled ||
      !settings.audioAiEnabled ||
      !settings.subtitleEnabled
    ) {
      return false;
    }
    const effectiveTime = currentTime + (settings.subDelaySec || 0);
    const extendSec = settings.subExtendSec || 0;
    const hasActiveCue = (cues: ParsedVttCue[]): boolean => {
      for (let i = 0; i < cues.length; i++) {
        const c = cues[i];
        if (!c) continue;
        if (c.start > effectiveTime) break;
        if (!c.isTop && !isWatermarkSubtitleText(c.text) && effectiveTime <= c.end + extendSec) {
          return true;
        }
      }
      return false;
    };
    return hasActiveCue(effectiveVnCues) || hasActiveCue(enCues);
  }, [
    visible,
    settings.audioEnhanceEnabled,
    settings.audioAiEnabled,
    settings.subtitleEnabled,
    settings.subDelaySec,
    settings.subExtendSec,
    currentTime,
    effectiveVnCues,
    enCues,
  ]);
  const resolvedAiAuto = settings.audioAiAuto !== false;
  const resolvedAiModes = useMemo(
    () => (resolvedAiAuto ? DEFAULT_AUDIO_AI_MODES : sanitizeAudioAiModes(settings.audioAiModes)),
    [resolvedAiAuto, settings.audioAiModes]
  );
  const audioDspConfigJson = useMemo(
    () =>
      JSON.stringify({
        enabled: Boolean(settings.audioEnhanceEnabled),
        preattach: true,
        aiEnabled: Boolean(settings.audioAiEnabled),
        aiAuto: resolvedAiAuto,
        aiModes: resolvedAiModes,
        aiStrength: settings.audioAiStrength || 'medium',
        subtitleSpeaking,
        clarity: baseAudioProfile.clarity,
        ambience: baseAudioProfile.ambience,
        surround: baseAudioProfile.surround,
        dynamicBoost: baseAudioProfile.dynamicBoost,
        bassBoost: baseAudioProfile.bassBoost,
        eq: baseAudioProfile.eq,
      }),
    [
      settings.audioEnhanceEnabled,
      settings.audioAiEnabled,
      resolvedAiAuto,
      resolvedAiModes,
      settings.audioAiStrength,
      subtitleSpeaking,
      baseAudioProfile,
    ]
  );
  audioDspConfigJsonRef.current = audioDspConfigJson;

  // Sync native Audio DSP & AI Auto-Balance identically to Metal contrast:
  // pre-attach on both layers and keep outgoing transitionTopLayer active across crossfade.
  useEffect(() => {
    const pA = playerA as any;
    const pB = playerB as any;
    if (!visible) {
      lastSentAudioDspARef.current = null;
      lastSentAudioDspBRef.current = null;
      try {
        pA?.stopDvaAudioEngine?.();
        pB?.stopDvaAudioEngine?.();
      } catch {}
      return;
    }

    const offPreattachJson = '{"enabled":false,"preattach":true}';
    const enableA = Boolean(settings.audioEnhanceEnabled) && (activeLayer === 'A' || transitionTopLayer === 'A');
    const enableB = Boolean(settings.audioEnhanceEnabled) && (activeLayer === 'B' || transitionTopLayer === 'B');
    const targetA = enableA ? audioDspConfigJson : offPreattachJson;
    const targetB = enableB ? audioDspConfigJson : offPreattachJson;

    try {
      if (lastSentAudioDspARef.current !== targetA && typeof pA?.setDvaAudioConfig === 'function') {
        pA.setDvaAudioConfig(targetA);
        lastSentAudioDspARef.current = targetA;
      }
      if (lastSentAudioDspBRef.current !== targetB && typeof pB?.setDvaAudioConfig === 'function') {
        pB.setDvaAudioConfig(targetB);
        lastSentAudioDspBRef.current = targetB;
      }
    } catch {}
  }, [visible, activeLayer, transitionTopLayer, settings.audioEnhanceEnabled, audioDspConfigJson, playerA, playerB]);

  useEffect(() => {
    sessionUnmountedRef.current = false;
    return () => {
      sessionUnmountedRef.current = true;
      if (checkFilePollRef.current) {
        clearInterval(checkFilePollRef.current);
        checkFilePollRef.current = null;
      }
      if (hudHideTimerRef.current) {
        clearTimeout(hudHideTimerRef.current);
        hudHideTimerRef.current = null;
      }
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      if (seekReturnTimerRef.current) {
        clearTimeout(seekReturnTimerRef.current);
        seekReturnTimerRef.current = null;
      }
      if (holdTimerRef.current) {
        clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      clearPipTimers();
      setFaceIdPipBypass(false, 0);
      try {
        (playerA as any)?.stopDvaAudioEngine?.();
        (playerB as any)?.stopDvaAudioEngine?.();
      } catch {}
    };
  }, [playerA, playerB, clearPipTimers]);

  // Poll live native Audio AI/Route telemetry ONLY while settings sheet is open
  useEffect(() => {
    if (!visible || !generalSettingsOpen) return;
    const readTelemetry = () => {
      try {
        const activeP = (activeLayerRef.current === 'A' ? playerA : playerB) as any;
        if (typeof activeP?.getDvaAudioState === 'function') {
          const st = activeP.getDvaAudioState();
          if (st && typeof st === 'object') {
            const rawModes: unknown[] = Array.isArray(st.aiActiveModes) ? st.aiActiveModes : [];
            const aiActiveModes = rawModes.filter(
              (m): m is AudioAiModeId =>
                typeof m === 'string' && VALID_AUDIO_AI_MODE_SET.has(m as AudioAiModeId)
            );
            setLiveAudioState({
              active: Boolean(st.active),
              engineMode: (st.engineMode || 'bypass') as NativeAudioLiveState['engineMode'],
              route: (st.route || 'speaker') as NativeAudioLiveState['route'],
              aiScene: (st.aiScene || 'balanced') as NativeAudioLiveState['aiScene'],
              aiActiveModes,
              gainBoostDb: Number(st.gainBoostDb) || 0,
            });
          }
        }
      } catch {}
    };
    readTelemetry();
    const iv = setInterval(readTelemetry, 300);
    return () => clearInterval(iv);
  }, [visible, generalSettingsOpen, playerA, playerB]);

  const handleRemoteSwitchServer = useCallback(
    async (rawServerId: string): Promise<boolean> => {
      const targetId = rawServerId === '9' ? '11' : rawServerId;
      const target = serversRef.current.find((s) => s.id === targetId);
      if (!target || !target.streamUrl) return false;
      try {
        userExplicitlyPausedRef.current = false;
        manualLockedServerRef.current = target.id;
        setIsManualServerLocked(true);
        lastAutoServerSwitchAtRef.current = Date.now();
        erroredServersRef.current.delete(target.id);
        await playServerOnActiveLayer(target, {
          seekToSec: currentTimeRef.current,
          serverFileKey: resolvedRef.current?.server_file_key || '',
          vnUrl: vnSubUrlRef.current,
          enUrl: enSubUrlRef.current,
          title: resolvedRef.current?.title || params?.title || '',
          autoResume: true,
        });
        return true;
      } catch {
        return false;
      }
    },
    [params?.title, playServerOnActiveLayer]
  );

  const safeFullMovieTitle = useMemo(() => {
    const baseTitle = resolved?.title || params?.title || '';
    const epPart = formatEpisodeDisplayTitle(
      activeEpTitle || resolved?.episode_title || params?.episodeTitle || ''
    );
    return epPart ? `${baseTitle} ${epPart}` : baseTitle;
  }, [resolved?.title, params?.title, activeEpTitle, resolved?.episode_title, params?.episodeTitle]);

  const safeDockMovieFullTitle = safeFullMovieTitle || 'Đang phát phim';

  const getCurrentTimeSecStable = useCallback(() => currentTimeRef.current, []);
  const getDurationSecStable = useCallback(() => durationRef.current, []);

  const handleWpSeekAndPlay = useCallback(
    (targetSec: number) => {
      try {
        const p = getActivePlayer();
        p.currentTime = targetSec;
        p.play();
        setCurrentTime(targetSec);
        currentTimeRef.current = targetSec;
        userExplicitlyPausedRef.current = false;
        setIsPlaying(true);
      } catch {}
    },
    [getActivePlayer]
  );

  const handleWpPausePlayback = useCallback(() => {
    try {
      userExplicitlyPausedRef.current = true;
      getActivePlayer().pause();
      setIsPlaying(false);
    } catch {}
  }, [getActivePlayer]);

  const handleWpSwitchStreamCode = useCallback((code: string) => {
    initialResumeUsedForCodeRef.current = '';
    return onSwitchStreamCodeRef.current?.(code);
  }, []);

  const handleWpReloadPlayer = useCallback(() => {
    void persistCurrentProgress(true);
    loadedEpisodeKeyRef.current = '';
    void loadEpisodeByCodeRef.current(activeStreamCodeRef.current, {
      episodeTitleHint: activeEpTitle,
      offlineOverride: matchedOfflineItem,
    });
  }, [activeEpTitle, matchedOfflineItem, persistCurrentProgress]);

  const handleWpRoomIdChange = useCallback((rid: number) => {
    watchPartyActiveRoomIdRef.current = rid;
    setWatchPartyActiveRoomId(rid);
  }, []);

  const handleWpClearPendingInvite = useCallback(() => {
    setPendingWatchPartyInvite(null);
    setWpInvitePopup(null);
  }, []);

  const watchPartySync = useWatchPartySync({
    enabled: Boolean(visible && !isOfflineOnlyMode),
    watchPartyTabOpen: activeSocialTab === 'watch_party',
    pingActiveRoomId: watchPartyActiveRoomId,
    activeStreamCode,
    currentMovieFullTitle: safeFullMovieTitle,
    activeServerId,
    isPlaying,
    isBuffering,
    getCurrentTimeSec: getCurrentTimeSecStable,
    getDurationSec: getDurationSecStable,
    onSeekAndPlay: handleWpSeekAndPlay,
    onPausePlayback: handleWpPausePlayback,
    onSwitchStreamCode: handleWpSwitchStreamCode,
    onReloadPlayer: handleWpReloadPlayer,
    onRemoteSwitchServer: handleRemoteSwitchServer,
    onShowToast: showToast,
    onRoomIdChange: handleWpRoomIdChange,
    onClearPendingInvite: handleWpClearPendingInvite,
  });
  wpNotifyActionRef.current = watchPartySync.notifyPlaybackAction;

  const renderChatTabStable = useCallback(
    () => (
      <ChatDockTab
        currentStreamCode={activeStreamCode}
        currentMovieFullTitle={safeDockMovieFullTitle}
        getCurrentTimeSec={getCurrentTimeSecStable}
        onJumpToMoment={handleJumpToMoment}
        onClearUnread={handleClearChatUnread}
        onCloseDock={handleCloseSocialDock}
        onOpenImageViewer={handleOpenChatImageViewer}
        onShowToast={showToast}
      />
    ),
    [
      activeStreamCode,
      safeDockMovieFullTitle,
      getCurrentTimeSecStable,
      handleJumpToMoment,
      handleClearChatUnread,
      handleCloseSocialDock,
      handleOpenChatImageViewer,
      showToast,
    ]
  );

  const renderWatchPartyTabStable = useCallback(
    () => (
      <WatchPartyDockTab
        room={watchPartySync.room}
        myXcUserId={watchPartySync.myXcUserId}
        loadingRoom={watchPartySync.loadingRoom}
        sleepRemainingSec={watchPartySync.sleepRemainingSec}
        pendingInvite={pendingWatchPartyInvite}
        currentStreamCode={activeStreamCode}
        currentMovieFullTitle={safeDockMovieFullTitle}
        onRefreshRoom={watchPartySync.refreshRoomState}
        onAcceptInvite={watchPartySync.acceptInvite}
        onDeclineInvite={watchPartySync.declineInvite}
        onOpenSleepTimerModal={handleOpenWpSleepTimer}
        onOpenServerModal={handleOpenWpServerModal}
        onOpenSleepCheckSetup={handleOpenWpSleepCheckSetup}
        onCloseDock={handleCloseSocialDock}
        onShowToast={showToast}
      />
    ),
    [
      watchPartySync.room,
      watchPartySync.myXcUserId,
      watchPartySync.loadingRoom,
      watchPartySync.sleepRemainingSec,
      pendingWatchPartyInvite,
      activeStreamCode,
      safeDockMovieFullTitle,
      watchPartySync.refreshRoomState,
      watchPartySync.acceptInvite,
      watchPartySync.declineInvite,
      handleOpenWpSleepTimer,
      handleOpenWpServerModal,
      handleOpenWpSleepCheckSetup,
      handleCloseSocialDock,
      showToast,
    ]
  );

  const renderMomentsTabStable = useCallback(
    () => (
      <MomentsDockTab
        currentStreamCode={activeStreamCode}
        currentMovieFullTitle={safeDockMovieFullTitle}
        getCurrentTimeSec={getCurrentTimeSecStable}
        onJumpToMoment={handleJumpToMoment}
        onCloseDock={handleCloseSocialDock}
        onShowToast={showToast}
      />
    ),
    [
      activeStreamCode,
      safeDockMovieFullTitle,
      getCurrentTimeSecStable,
      handleJumpToMoment,
      handleCloseSocialDock,
      showToast,
    ]
  );

  if (!visible || !params) {
    return null;
  }

  const skipIntroSec = resolved?.skip_intro_sec || 0;
  const endCreditsSec = resolved?.end_credits_sec || 0;
  const effectiveRatio =
    dragRatio !== null
      ? dragRatio
      : duration > 0
        ? Math.min(1, Math.max(0, currentTime / duration))
        : 0;
  const progressPct = effectiveRatio * 100;
  const bufferPct = duration > 0 ? Math.min(100, Math.max(0, (bufferedPos / duration) * 100)) : 0;
  const shownClockSec = dragRatio !== null ? dragRatio * duration : currentTime;

  const activeSrvObj = servers.find((s) => s.id === activeServerId);
  const serverBadgeLabel = activeSrvObj?.label || (isOfflineOnlyMode ? 'Phát từ máy' : 'Đang kết nối');
  const durationBadge = duration > 0 ? formatDurationShort(duration) : '';
  const topMetaLine = [durationBadge, qualityBadge, serverBadgeLabel].filter(Boolean).join(' · ');

  const displayTitle =
    resolved?.title || params.title || 'Đang phát phim';
  const epDisplay = formatEpisodeDisplayTitle(
    activeEpTitle || resolved?.episode_title || params.episodeTitle || ''
  );
  const fullHeaderTitle = epDisplay ? `${displayTitle} · ${epDisplay}` : displayTitle;

  if (settings.contrastLevel === 'Rất cao') {
    lastActiveContrastPresetRef.current = 'very_high';
  } else if (settings.contrastLevel === 'Cao') {
    lastActiveContrastPresetRef.current = 'high';
  }
  const isContrastActive =
    settings.contrastLevel === 'Cao' || settings.contrastLevel === 'Rất cao';
  const contrastPresetProp = lastActiveContrastPresetRef.current;

  const isDownloadedNow = Boolean(
    matchedOfflineItem?.status === 'completed' || downloadingOfflineItem?.status === 'completed'
  );
  const isDownloadingNow = Boolean(
    downloadingOfflineItem &&
      (downloadingOfflineItem.status === 'downloading' ||
        downloadingOfflineItem.status === 'preparing' ||
        downloadingOfflineItem.status === 'queued')
  );
  isDownloadedNowRef.current = isDownloadedNow;
  isDownloadingNowRef.current = isDownloadingNow;
  const serverPreparing = servers.some(
    (s) => (s.id === '11' || s.id === '36') && s.status === 'downloading'
  );

  const showSkipIntroButton =
    skipIntroSec > 5 && currentTime >= 1 && currentTime < skipIntroSec - 2;

  const introPct =
    duration > 0 && skipIntroSec > 0 ? Math.min(98, (skipIntroSec / duration) * 100) : null;
  const outroPct =
    duration > 0 && endCreditsSec > 0 && duration > endCreditsSec
      ? Math.max(2, ((duration - endCreditsSec) / duration) * 100)
      : null;
  const seamlessTriggerSec =
    duration > 0 && settings.seamlessPreloadEnabled && currentNextEpisode
      ? Math.max(5, duration - endCreditsSec - 120)
      : null;
  const seamlessPct =
    seamlessTriggerSec !== null && duration > 0
      ? Math.min(98, Math.max(2, (seamlessTriggerSec / duration) * 100))
      : null;
  const seamlessDotColor =
    preloadState === 'ready'
      ? '#30D158'
      : preloadState === 'failed'
        ? '#FF453A'
        : '#FFD60A';

  const prevPosPct =
    seekReturnSec !== null && duration > 0
      ? Math.min(98, Math.max(2, (seekReturnSec / duration) * 100))
      : null;

  const castPayload: CastMoviePayload = {
    videosId: params.videosId,
    streamCode: activeStreamCode,
    title: displayTitle,
    episode: epDisplay,
    poster: moviePosterMeta.poster || params.posterUrl || '',
    streamUrl: activeSrvObj?.streamUrl || '',
    position: Math.floor(currentTime),
    paused: !isPlaying,
    subHigh: resolved?.sub_high || '',
    subVn: vnSubUrl,
    subEn: enSubUrl,
  };

  const pipSubLangProp =
    !settings.subShowVi && !settings.subShowEn
      ? 'off'
      : !settings.subShowVi && settings.subShowEn
        ? 'en'
        : 'vi';

  const nextOfflineMatch = currentNextEpisode
    ? offlineItems.find(
        (o) =>
          o.status === 'completed' &&
          (o.stream_code === currentNextEpisode.ep.stream_code ||
            (params.videosId > 0 &&
              o.videos_id === params.videosId &&
              currentNextEpisode.ep.episodes_id > 0 &&
              o.episode_id === currentNextEpisode.ep.episodes_id))
      )
    : null;
  const nextEpThumbUri =
    nextOfflineMatch?.local_poster_uri ||
    nextOfflineMatch?.poster_url ||
    matchedOfflineItem?.local_poster_uri ||
    matchedOfflineItem?.poster_url ||
    moviePosterMeta.thumb ||
    moviePosterMeta.poster ||
    params.thumbnailUrl ||
    params.posterUrl ||
    '';

  const holdToastPayload: WaterDropToastPayload | null = holdBoostActive
    ? {
        id: -1,
        title: `Đang tua nhanh ${settings.holdSeekSpeed}x`,
        subtitle: 'Thả tay để trở lại tốc độ phát bình thường',
        tone: 'info',
        durationSec: 0,
        icon: { family: 'ionicons', name: 'flash', color: '#FBBF24' },
      }
    : toastPayload;

  const dockWidth = Math.max(200, Math.min(340, Math.round(winWidth * 0.30)));
  const splitTargetScale = 0.675;
  const splitLeftMargin = Math.max(8, Math.round(insets.left * 0.3));
  const stageTranslateX = splitProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, splitLeftMargin - (winWidth * (1 - splitTargetScale)) / 2],
  });
  const stageScale = splitProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [1, splitTargetScale],
  });

  return (
    <View
      pointerEvents={pipMinimized ? 'none' : 'auto'}
      style={[styles.playerRoot, pipMinimized && styles.playerRootMinimized]}
    >
      <Animated.View style={[styles.playerCloseFadeWrap, { opacity: closeFadeAnim }]}>
      <View style={styles.stage}>
        <Animated.View
          pointerEvents="box-none"
          style={[
            styles.stageSplitWrap,
            isDockShown && styles.stageSplitWrapRounded,
            {
              transform: [{ translateX: stageTranslateX }, { scale: stageScale }],
            },
          ]}
        >
        <Animated.View
          pointerEvents={showPlayerSkeleton ? 'none' : 'box-none'}
          style={[styles.stageRevealWrap, { opacity: playerRevealOpacity }]}
        >
        {/* Layer A */}
        <Animated.View
          pointerEvents={activeLayer === 'A' ? 'auto' : 'none'}
          style={[
            styles.layerFill,
            {
              zIndex: transitionTopLayer ? (transitionTopLayer === 'A' ? 2 : 1) : (activeLayer === 'A' ? 2 : 1),
              opacity: layerAOpacity,
              transform: [{ scale: layerAScale }],
            },
          ]}
        >
          <VideoView
            ref={viewARef}
            player={playerA}
            style={StyleSheet.absoluteFill}
            contentFit={settings.videoFillMode || 'contain'}
            nativeControls={false}
            allowsPictureInPicture={activeLayer === 'A' && settings.pipEnabled}
            startsPictureInPictureAutomatically={activeLayer === 'A' && settings.pipEnabled}
            {...({
              contrastEnhance:
                isContrastActive && (activeLayer === 'A' || transitionTopLayer === 'A'),
              contrastPrewarm:
                isContrastActive &&
                activeLayer !== 'A' &&
                transitionTopLayer === null &&
                preloadState === 'ready',
              contrastLowFps:
                isContrastActive && transitionTopLayer === 'A' && activeLayer !== 'A',
              contrastPreset: contrastPresetProp,
              pipSubLang: pipSubLangProp,
              pipSubCuesJson,
              pipMinimized: Boolean(pipMinimized),
              onPictureInPictureWillStart: () => handlePipWillStart('A'),
              onPictureInPictureWillStop: () => handlePipWillStop('A'),
              onPictureInPictureRestore: () => handlePipRestore('A'),
            } as any)}
            onPictureInPictureStart={() => handlePipStart('A')}
            onPictureInPictureStop={() => handlePipStop('A')}
          />
        </Animated.View>

        {/* Layer B */}
        <Animated.View
          pointerEvents={activeLayer === 'B' ? 'auto' : 'none'}
          style={[
            styles.layerFill,
            {
              zIndex: transitionTopLayer ? (transitionTopLayer === 'B' ? 2 : 1) : (activeLayer === 'B' ? 2 : 1),
              opacity: layerBOpacity,
              transform: [{ scale: layerBScale }],
            },
          ]}
        >
          <VideoView
            ref={viewBRef}
            player={playerB}
            style={StyleSheet.absoluteFill}
            contentFit={settings.videoFillMode || 'contain'}
            nativeControls={false}
            allowsPictureInPicture={activeLayer === 'B' && settings.pipEnabled}
            startsPictureInPictureAutomatically={activeLayer === 'B' && settings.pipEnabled}
            {...({
              contrastEnhance:
                isContrastActive && (activeLayer === 'B' || transitionTopLayer === 'B'),
              contrastPrewarm:
                isContrastActive &&
                activeLayer !== 'B' &&
                transitionTopLayer === null &&
                preloadState === 'ready',
              contrastLowFps:
                isContrastActive && transitionTopLayer === 'B' && activeLayer !== 'B',
              contrastPreset: contrastPresetProp,
              pipSubLang: pipSubLangProp,
              pipSubCuesJson,
              pipMinimized: Boolean(pipMinimized),
              onPictureInPictureWillStart: () => handlePipWillStart('B'),
              onPictureInPictureWillStop: () => handlePipWillStop('B'),
              onPictureInPictureRestore: () => handlePipRestore('B'),
            } as any)}
            onPictureInPictureStart={() => handlePipStart('B')}
            onPictureInPictureStop={() => handlePipStop('B')}
          />
        </Animated.View>

        {/* Cinema breath veil softening visual mood shift between episodes */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.layerFill,
            {
              zIndex: 3,
              backgroundColor: '#05070C',
              opacity: transitionVeilOpacity,
            },
          ]}
        />

        {/* Low contrast softening scrim when contrastLevel === 'Thấp' */}
        {settings.contrastLevel === 'Thấp' ? (
          <View pointerEvents="none" style={styles.lowContrastScrim} />
        ) : null}

        {/* Interactive video touch surface (tap toggle HUD, double-tap seek, press & hold fast forward) */}
        <Pressable
          style={[StyleSheet.absoluteFill, { zIndex: 5 }]}
          onPressIn={() => {
            if (screenLockedRef.current) return;
            holdActivatedRef.current = false;
            if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
            holdTimerRef.current = setTimeout(() => {
              if (screenLockedRef.current) return;
              holdActivatedRef.current = true;
              const p = getActivePlayer();
              savedRateBeforeHoldRef.current = p.playbackRate || playbackRate;
              const boostSpeed = settingsRef.current.holdSeekSpeed || 2;
              p.playbackRate = boostSpeed;
              setHoldBoostActive(true);
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            }, 380);
          }}
          onPressOut={() => {
            if (holdTimerRef.current) {
              clearTimeout(holdTimerRef.current);
              holdTimerRef.current = null;
            }
            if (holdActivatedRef.current) {
              holdActivatedRef.current = false;
              setHoldBoostActive(false);
              try {
                getActivePlayer().playbackRate = savedRateBeforeHoldRef.current || playbackRate;
              } catch {}
            }
          }}
          onPress={(e) => {
            if (screenLockedRef.current || holdActivatedRef.current) return;
            userInteractedHudRef.current = true;
            if (speedMenuOpen || moreMenuOpen) {
              setSpeedMenuOpen(false);
              setMoreMenuOpen(false);
              return;
            }
            const x = e.nativeEvent.locationX;
            const stageW = Math.max(winWidth, 1);
            const side: 'left' | 'right' | 'center' =
              x < stageW * 0.34 ? 'left' : x > stageW * 0.66 ? 'right' : 'center';
            const now = Date.now();

            // 1. Continue active seek combo seamlessly on 3rd, 4th, 5th+ taps without toggling HUD or top toast spam
            if (
              side !== 'center' &&
              seekComboRef.current.side === side &&
              now - seekComboRef.current.lastTapAt < 950
            ) {
              lastTapStageRef.current = { time: 0, side: 'center' };
              triggerSeekCombo(side);
              return;
            }

            // 2. Second tap inside double-tap window cancels pending HUD toggle immediately
            if (
              side !== 'center' &&
              lastTapStageRef.current.side === side &&
              now - lastTapStageRef.current.time < 280
            ) {
              if (singleTapTimerRef.current) {
                clearTimeout(singleTapTimerRef.current);
                singleTapTimerRef.current = null;
              }
              lastTapStageRef.current = { time: 0, side: 'center' };
              triggerSeekCombo(side);
              return;
            }

            // 3. Center tap toggles HUD right away; edge single-tap waits briefly to distinguish double-tap seek
            if (side === 'center') {
              if (singleTapTimerRef.current) {
                clearTimeout(singleTapTimerRef.current);
                singleTapTimerRef.current = null;
              }
              lastTapStageRef.current = { time: 0, side: 'center' };
              toggleHudImmediate();
              return;
            }

            lastTapStageRef.current = { time: now, side };
            if (singleTapTimerRef.current) {
              clearTimeout(singleTapTimerRef.current);
              singleTapTimerRef.current = null;
            }
            singleTapTimerRef.current = setTimeout(() => {
              singleTapTimerRef.current = null;
              toggleHudImmediate();
            }, 250);
          }}
        />

        {/* Continuous side double-tap seek ripple overlay */}
        {seekRipple ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.seekRippleZone,
              seekRipple.side === 'left' ? styles.seekRippleLeft : styles.seekRippleRight,
              { opacity: seekRippleOpacity },
            ]}
          >
            <Animated.View
              style={{
                transform: [
                  { translateY: seekRippleTranslateY },
                  { scaleX: seekRippleScaleX },
                  { scaleY: seekRippleScaleY },
                ],
              }}
            >
              <GlassSurface
                variant="liquid"
                radius={40}
                intensity={24}
                style={styles.seekRipplePill}
              >
                <Ionicons
                  name={seekRipple.side === 'left' ? 'play-back' : 'play-forward'}
                  size={22}
                  color="#FFF"
                />
                <Text style={styles.seekRippleText}>
                  {seekRipple.side === 'left'
                    ? `-${seekRipple.totalSec} giây`
                    : `+${seekRipple.totalSec} giây`}
                </Text>
              </GlassSurface>
            </Animated.View>
          </Animated.View>
        ) : null}

        {/* Native Dual Subtitle & AI Voice Engine matching subtitleUI.php */}
        <NativeSubtitleOverlay
          vnCues={effectiveVnCues}
          enCues={enCues}
          currentTime={currentTime}
          isPlaying={isPlaying}
          isInPip={isInPip || pipSubHoldAfterStop}
          playbackRate={playbackRate}
          subHighRaw={resolved?.sub_high}
          settings={settings}
          episodeSignature={`${params.videosId}|${activeStreamCode}`}
          reloadNonce={subReloadNonce}
          previewSampleWhenIdle={subLivePreviewMode === 'layout'}
        />

        {/* Water-drop dynamic notification banner */}
        <WaterDropToastBanner
          toast={holdToastPayload}
          topOffset={Math.max(insets.top, 8) + 8}
          maxWidth={Math.min(winWidth - 40, 480)}
        />

        {/* Floating Next-Episode Countdown Pill */}
        {nextCountdownSec !== null && currentNextEpisode && !screenLocked && !isInPip ? (
          <View style={styles.countdownOverlay}>
            <WaterDropPopupView from="bottom">
              <GlassSurface variant="liquid" radius={40} intensity={34} style={styles.countdownCard}>
                <Text style={styles.countdownTitle}>
                  Chuyển sang {currentNextEpisode.ep.episodes_name} sau {nextCountdownSec}s
                </Text>
                <View style={styles.countdownBtns}>
                  <BouncyButton
                    style={styles.countdownCancelBtn}
                    onPress={() => setNextCountdownSec(null)}
                  >
                    <Text style={styles.countdownBtnTxt}>Hủy</Text>
                  </BouncyButton>
                  <BouncyButton
                    style={styles.countdownNowBtn}
                    onPress={triggerSwitchToNextEpisode}
                  >
                    <Text style={styles.countdownBtnTxt}>Xem ngay</Text>
                  </BouncyButton>
                </View>
              </GlassSurface>
            </WaterDropPopupView>
          </View>
        ) : null}

        {/* OLED Black PiP Backdrop with Liquid Glass 40px card (hides immediately on restore) */}
        {isInPip && !pipBackdropDismissing ? (
          <View style={styles.pipBackdropOverlay}>
            <View style={styles.pipBackdropCard}>
              <BlurView
                intensity={36}
                tint="systemChromeMaterialDark"
                style={StyleSheet.absoluteFill}
              />
              <View pointerEvents="none" style={styles.pipBackdropTintLayer} />
              <View style={styles.pipBackdropCardInner}>
                <View style={styles.pipBackdropIconWrap}>
                  <JwPipIcon color="#FFFFFF" />
                </View>
                <Text style={styles.pipBackdropTitle}>
                  Đang phát ở chế độ Thu nhỏ khung hình
                </Text>
                <Text style={styles.pipBackdropSubtitle} numberOfLines={2}>
                  {fullHeaderTitle}
                </Text>
                <View style={styles.pipBackdropBtnsRow}>
                  <BouncyButton
                    activeOpacity={0.85}
                    pressScale={0.94}
                    style={styles.pipBackdropPrimaryBtn}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setPipBackdropDismissing(true);
                      pipRestoreRequestedRef.current = true;
                      pipMinimizedRequestedRef.current = false;
                      pipMinimizedRef.current = false;
                      lastPipRestoreAtRef.current = Date.now();
                      const activeViewRef =
                        activeLayerRef.current === 'A' ? viewARef.current : viewBRef.current;
                      try {
                        activeViewRef?.stopPictureInPicture();
                      } catch {}
                      onRestoreFromPipRef.current?.();
                    }}
                  >
                    <Ionicons name="expand-outline" size={16} color="#FFFFFF" />
                    <Text style={styles.pipBackdropBtnTxt}>Mở rộng khung hình</Text>
                  </BouncyButton>

                  <BouncyButton
                    activeOpacity={0.85}
                    pressScale={0.94}
                    style={styles.pipBackdropSecondaryBtn}
                    onPress={() => {
                      Haptics.selectionAsync();
                      pipMinimizedRequestedRef.current = true;
                      pipRestoreRequestedRef.current = false;
                      onMinimizeForPipRef.current?.();
                    }}
                  >
                    <Ionicons name="apps-outline" size={16} color="#FFFFFF" />
                    <Text style={styles.pipBackdropBtnTxt}>Lướt ứng dụng</Text>
                  </BouncyButton>
                </View>
              </View>
            </View>
          </View>
        ) : null}

        {/* Image 1 Liquid Glass HUD Layer */}
        {hudVisible && !screenLocked && !subLivePreviewMode && !isInPip ? (
          <View
            pointerEvents="box-none"
            style={[
              styles.hudOverlay,
              {
                paddingLeft: 18,
                paddingRight: 18,
                paddingTop: 12,
                paddingBottom: 14,
              },
            ]}
          >
            {/* Top Bar */}
            <View style={styles.topBarRow} pointerEvents="box-none">
              <View style={styles.topLeftGroup}>
                <BouncyButton activeOpacity={0.8} pressScale={0.86} onPress={handleClose}>
                  <GlassSurface variant="liquid" radius={22} intensity={28} style={styles.backBtn}>
                    <Ionicons name="chevron-back" size={23} color="#FFF" />
                  </GlassSurface>
                </BouncyButton>
                <View style={styles.titleMetaWrap}>
                  <Text style={styles.hudTitle} numberOfLines={1}>
                    {fullHeaderTitle}
                  </Text>
                  <Text style={styles.hudMeta} numberOfLines={1}>
                    {topMetaLine}
                  </Text>
                </View>
              </View>

              {/* Top-right 3 separated Liquid Glass capsules */}
              <View style={styles.topRightCapsulesRow}>
                {/* Capsule 1: Server, Download & Subtitle */}
                <GlassSurface variant="liquid" radius={40} intensity={28} style={styles.topRightCapsule}>
                  <BouncyButton
                    pressScale={0.86}
                    style={styles.topCapsuleBtn}
                    onPress={() => {
                      Haptics.selectionAsync();
                      clearHudTimer();
                      setServerModalOpen(true);
                    }}
                  >
                    <Feather name="server" size={21} color="#FFF" />
                    {serverPreparing ? <View style={styles.prepDot} /> : null}
                  </BouncyButton>

                  {!isOfflineOnlyMode ? (
                    <BouncyButton
                      pressScale={0.86}
                      style={[
                        styles.topCapsuleBtn,
                        isDownloadedNow && styles.topBtnGreen,
                      ]}
                      onPress={() => {
                        Haptics.selectionAsync();
                        clearHudTimer();
                        if (downloadSuggestVisible) {
                          markDownloadSuggestDismissedThisRun();
                          setDownloadSuggestVisible(false);
                        }
                        setDownloadSuggestTestMode(false);
                        setOfflineSheetOpen(true);
                      }}
                    >
                      {isDownloadingNow ? (
                        <DownloadingIconAnim />
                      ) : (
                        <Feather
                          name="download"
                          size={21}
                          color={isDownloadedNow ? '#30D158' : '#FFF'}
                        />
                      )}
                    </BouncyButton>
                  ) : null}

                  <BouncyButton
                    pressScale={0.86}
                    style={styles.topCapsuleBtn}
                    onPress={() => {
                      Haptics.selectionAsync();
                      clearHudTimer();
                      setSubSettingsOpen(true);
                    }}
                  >
                    <JwSubtitleIcon size={22} color="#FFF" />
                  </BouncyButton>
                </GlassSurface>

                {/* Capsule 2: PiP & DVA Cast */}
                <GlassSurface variant="liquid" radius={40} intensity={28} style={styles.topRightCapsule}>
                  {settings.pipEnabled ? (
                    <BouncyButton
                      pressScale={0.86}
                      style={styles.topCapsuleBtn}
                      onPress={async () => {
                        Haptics.selectionAsync();
                        try {
                          if (
                            typeof isPictureInPictureSupported === 'function' &&
                            !isPictureInPictureSupported()
                          ) {
                            showToast('Thiết bị chưa hỗ trợ thu nhỏ khung hình', undefined, 'warning', {
                              family: 'ionicons',
                              name: 'albums-outline',
                              color: '#FBBF24',
                            });
                            return;
                          }
                          const viewRef =
                            activeLayerRef.current === 'A' ? viewARef.current : viewBRef.current;
                          pipMinimizedRequestedRef.current = true;
                          pipRestoreRequestedRef.current = false;
                          clearHudTimer();
                          setHudVisible(false);
                          setSpeedMenuOpen(false);
                          setMoreMenuOpen(false);
                          await viewRef?.startPictureInPicture();
                        } catch {
                          pipMinimizedRequestedRef.current = false;
                          setIsInPip(false);
                          showToast('Không thể mở thu nhỏ khung hình lúc này', undefined, 'warning', {
                            family: 'ionicons',
                            name: 'albums-outline',
                            color: '#FBBF24',
                          });
                        }
                      }}
                    >
                      <JwPipIcon color="#FFF" />
                    </BouncyButton>
                  ) : null}

                  <BouncyButton
                    pressScale={0.86}
                    style={styles.topCapsuleBtn}
                    onPress={() => {
                      Haptics.selectionAsync();
                      clearHudTimer();
                      setCastPopupOpen(true);
                    }}
                  >
                    <Feather name="cast" size={21} color="#FFF" />
                  </BouncyButton>
                </GlassSurface>

                {/* Capsule 3: Player Settings */}
                <GlassSurface variant="liquid" radius={25} intensity={28} style={styles.topRightSingleCapsule}>
                  <BouncyButton
                    pressScale={0.86}
                    style={styles.topCapsuleBtn}
                    onPress={() => {
                      Haptics.selectionAsync();
                      clearHudTimer();
                      setGeneralSettingsInitialSubView('main');
                      setGeneralSettingsOpen(true);
                    }}
                  >
                    <Feather name="settings" size={21} color="#FFF" />
                  </BouncyButton>
                </GlassSurface>
              </View>
            </View>

            {!isOfflineOnlyMode ? (
              <DownloadSuggestTooltip
                visible={
                  downloadSuggestVisible &&
                  (downloadSuggestTestMode || (!isDownloadedNow && !isDownloadingNow))
                }
                onDismiss={() => {
                  setDownloadSuggestTestMode(false);
                  setDownloadSuggestVisible(false);
                }}
                anchorRightOffset={settings.pipEnabled ? 256 : 210}
                anchorTopOffset={64}
              />
            ) : null}

            {/* Right-Edge Vertical Liquid Glass Capsule */}
            <GlassSurface
              variant="liquid"
              radius={40}
              intensity={28}
              style={[styles.rightSideCapsule, { right: 14 }]}
            >
              <BouncyButton
                pressScale={0.86}
                style={styles.sideBtn}
                onPress={() => {
                  Haptics.selectionAsync();
                  const next = isContrastActive ? 'Mặc định' : 'Cao';
                  void updateSetting('contrastLevel', next);
                  showToast(
                    isContrastActive ? 'Tương phản: Mặc định' : 'Đã bật Tăng độ tương phản',
                    undefined,
                    'info',
                    { family: 'ionicons', name: 'contrast', color: '#F472B6' }
                  );
                  showHudWithTimer();
                }}
              >
                <Ionicons
                  name="contrast"
                  size={20}
                  color={isContrastActive ? '#FF3B4E' : '#FFFFFF'}
                />
              </BouncyButton>

              <BouncyButton
                pressScale={0.86}
                style={styles.sideBtn}
                onPress={() => {
                  Haptics.selectionAsync();
                  clearHudTimer();
                  setGeneralSettingsInitialSubView('audio');
                  setGeneralSettingsOpen(true);
                }}
                onLongPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                  const next = !settings.audioEnhanceEnabled;
                  void updateSetting('audioEnhanceEnabled', next);
                  showToast(
                    next ? 'Đã bật Hiệu ứng âm thanh' : 'Đã tắt Hiệu ứng âm thanh',
                    undefined,
                    'info',
                    { family: 'ionicons', name: 'musical-notes', color: '#FF3B4E' }
                  );
                  showHudWithTimer();
                }}
              >
                <Ionicons
                  name="musical-notes"
                  size={19}
                  color={settings.audioEnhanceEnabled ? '#FF3B4E' : '#FFFFFF'}
                />
              </BouncyButton>

              <BouncyButton
                pressScale={0.86}
                style={styles.sideBtn}
                onPress={() => {
                  Haptics.selectionAsync();
                  const next = !settings.autoPlayNext;
                  void updateSetting('autoPlayNext', next);
                  showToast(
                    next ? 'Đã bật Tự động chuyển tập' : 'Đã tắt Tự động chuyển tập',
                    undefined,
                    'info',
                    { family: 'ionicons', name: 'play-skip-forward', color: '#34D399' }
                  );
                  showHudWithTimer();
                }}
              >
                <Ionicons
                  name="play-skip-forward"
                  size={19}
                  color={settings.autoPlayNext ? '#FF3B4E' : '#FFFFFF'}
                />
              </BouncyButton>

              <BouncyButton
                pressScale={0.86}
                style={styles.sideBtn}
                onPress={() => {
                  Haptics.selectionAsync();
                  const nextMode = settings.videoFillMode === 'cover' ? 'contain' : 'cover';
                  void updateSetting('videoFillMode', nextMode);
                  showToast(
                    nextMode === 'cover' ? 'Tràn viền màn hình' : 'Tỷ lệ màn hình gốc',
                    undefined,
                    'info',
                    {
                      family: 'ionicons',
                      name: nextMode === 'cover' ? 'scan-outline' : 'contract-outline',
                      color: '#60A5FA',
                    }
                  );
                  showHudWithTimer();
                }}
              >
                <Ionicons
                  name="scan-outline"
                  size={19}
                  color={settings.videoFillMode === 'cover' ? '#FF3B4E' : '#FFFFFF'}
                />
              </BouncyButton>
            </GlassSurface>

            {/* Center Playback Controls matching Image 1 */}
            <View style={styles.centerControlsRow} pointerEvents="box-none">
              <CenterSeekButton
                direction="backward"
                onPress={() => {
                  userInteractedHudRef.current = true;
                  Haptics.selectionAsync();
                  seekToWithWarning(currentTimeRef.current - 10);
                  showHudWithTimer();
                }}
              />

              <BouncyButton
                activeOpacity={0.8}
                pressScale={0.86}
                onPress={() => {
                  userInteractedHudRef.current = true;
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  const p = getActivePlayer();
                  if (p.playing || isPlayingRef.current) {
                    cancelEpisodeCrossfade();
                    userExplicitlyPausedRef.current = true;
                    void clearActivePlaybackSession();
                    p.pause();
                    setIsPlaying(false);
                    setIsBuffering(false);
                  } else {
                    userExplicitlyPausedRef.current = false;
                    p.play();
                    if (p.playing) {
                      setIsPlaying(true);
                      setIsBuffering(false);
                    }
                  }
                  showHudWithTimer();
                }}
              >
                {isBuffering && !isPlaying ? (
                  <BufferingSkeletonCenterButton />
                ) : (
                  <GlassSurface
                    variant="liquid"
                    radius={26}
                    intensity={26}
                    style={styles.centerPlayBox}
                  >
                    <Ionicons
                      name={isPlaying ? 'pause' : 'play'}
                      size={40}
                      color="#FFF"
                      style={!isPlaying ? { marginLeft: 3 } : undefined}
                    />
                  </GlassSurface>
                )}
              </BouncyButton>

              <CenterSeekButton
                direction="forward"
                onPress={() => {
                  userInteractedHudRef.current = true;
                  Haptics.selectionAsync();
                  seekToWithWarning(currentTimeRef.current + 10);
                  showHudWithTimer();
                }}
              />
            </View>

            {/* Bottom Control Section matching Image 1 */}
            <View style={styles.bottomBlock} pointerEvents="box-none">
              {/* Quick Contextual Floating Action Chips above timeline */}
              <View style={styles.floatingChipsRow} pointerEvents="box-none">
                {showSkipIntroButton ? (
                  <BouncyButton
                    activeOpacity={0.85}
                    pressScale={0.88}
                    onPress={() => {
                      Haptics.selectionAsync();
                      seekToWithWarning(skipIntroSec);
                      showToast('Đã bỏ qua giới thiệu', undefined, 'info', {
                        family: 'ionicons',
                        name: 'play-skip-forward-outline',
                        color: '#38BDF8',
                      });
                    }}
                  >
                    <GlassSurface variant="liquid" radius={40} intensity={28} style={styles.quickChip}>
                      <Ionicons name="play-skip-forward" size={14} color="#FFF" />
                      <Text style={styles.quickChipTxt}>Bỏ qua giới thiệu</Text>
                    </GlassSurface>
                  </BouncyButton>
                ) : null}

                {seekReturnSec !== null ? (
                  <BouncyButton
                    activeOpacity={0.85}
                    pressScale={0.88}
                    onPress={() => {
                      const backSec = seekReturnSec;
                      setSeekReturnSec(null);
                      if (backSec !== null) {
                        seekToWithWarning(backSec);
                      }
                    }}
                  >
                    <GlassSurface variant="liquid" radius={40} intensity={28} style={styles.quickChip}>
                      <Ionicons name="return-up-back" size={14} color="#00FFD9" />
                      <Text style={styles.quickChipTxt}>
                        Quay lại vị trí cũ ({formatClock(seekReturnSec)})
                      </Text>
                    </GlassSurface>
                  </BouncyButton>
                ) : null}
              </View>

              {/* Time display row */}
              <View style={styles.timeRow}>
                <Text style={styles.timeReadout}>
                  {formatClock(shownClockSec)} / {formatClock(duration)}
                </Text>
                {sleepTimerValue !== null ? (
                  <Text style={styles.sleepBadge}>
                    Hẹn tắt:{' '}
                    {sleepTimerValue === 'end_of_episode'
                      ? 'Hết tập'
                      : sleepSecondsLeft !== null
                        ? `${Math.ceil(sleepSecondsLeft / 60)}p`
                        : `${sleepTimerValue}p`}
                  </Text>
                ) : null}
              </View>

              {/* Timeline Scrubber with Intro / Seamless / Outro / PrevPos Note Markers */}
              <View
                style={styles.scrubberHit}
                onLayout={(e) => setBarWidth(e.nativeEvent.layout.width || 400)}
                {...scrubberPanResponder.panHandlers}
              >
                {dragRatio !== null ? (() => {
                  const scrubSec = dragRatio * duration;
                  const threshold = Math.max(8, duration * 0.015);
                  let scrubNote = '';
                  if (prevPosPct !== null && seekReturnSec !== null && Math.abs(scrubSec - seekReturnSec) <= threshold) {
                    scrubNote = 'Vị trí đã xem trước đó';
                  } else if (introPct !== null && Math.abs(scrubSec - skipIntroSec) <= threshold) {
                    scrubNote = 'Mở đầu bộ phim';
                  } else if (outroPct !== null && Math.abs(scrubSec - (duration - endCreditsSec)) <= threshold) {
                    scrubNote = 'Kết thúc bộ phim';
                  } else if (seamlessTriggerSec !== null && Math.abs(scrubSec - seamlessTriggerSec) <= threshold) {
                    scrubNote = 'Xem liền mạch';
                  }
                  return (
                    <View
                      pointerEvents="none"
                      style={[styles.scrubTooltipWrap, { left: `${progressPct}%` }]}
                    >
                      <GlassSurface variant="liquid" radius={16} intensity={28} style={styles.scrubTooltip}>
                        <Text style={styles.scrubTooltipTxt}>
                          {scrubNote ? `${formatClock(scrubSec)} · ${scrubNote}` : formatClock(scrubSec)}
                        </Text>
                      </GlassSurface>
                    </View>
                  );
                })() : null}

                <View style={styles.scrubberTrack}>
                  <View style={[styles.scrubberBuffer, { width: `${bufferPct}%` }]} />
                  <View style={[styles.scrubberFill, { width: `${progressPct}%` }]} />
                </View>

                {introPct !== null ? (
                  <View
                    pointerEvents="none"
                    style={[styles.cueMarkerPill, { left: `${introPct}%` }]}
                  />
                ) : null}
                {outroPct !== null ? (
                  <View
                    pointerEvents="none"
                    style={[styles.cueMarkerPill, { left: `${outroPct}%` }]}
                  />
                ) : null}
                {seamlessPct !== null ? (
                  <View
                    pointerEvents="none"
                    style={[
                      styles.seamlessDotMarker,
                      {
                        left: `${seamlessPct}%`,
                        backgroundColor: seamlessDotColor,
                        shadowColor: seamlessDotColor,
                      },
                    ]}
                  />
                ) : null}
                {prevPosPct !== null ? (
                  <View
                    pointerEvents="none"
                    style={[
                      styles.cueMarkerPill,
                      { left: `${prevPosPct}%`, backgroundColor: '#00FFD9' },
                    ]}
                  />
                ) : null}

                <View style={[styles.scrubberThumb, { left: `${progressPct}%` }]} />
              </View>

              {/* Bottom Action Pills Row */}
              <View style={styles.bottomActionsRow}>
                <View style={styles.bottomLeftRow}>
                  {currentNextEpisode ? (
                    <BouncyButton
                      activeOpacity={0.82}
                      pressScale={0.86}
                      onPress={() => {
                        userInteractedHudRef.current = true;
                        Haptics.selectionAsync();
                        triggerSwitchToNextEpisode();
                      }}
                    >
                      <GlassSurface variant="liquid" radius={40} intensity={28} style={styles.nextEpPill}>
                        {nextEpThumbUri ? (
                          <CachedImage
                            source={{ uri: nextEpThumbUri }}
                            style={styles.nextEpThumb}
                            resizeMode="cover"
                          />
                        ) : (
                          <View style={[styles.nextEpThumb, styles.nextEpThumbFallback]}>
                            <Ionicons name="play-skip-forward" size={13} color="#FFF" />
                          </View>
                        )}
                        <Ionicons name="chevron-forward" size={16} color="#FFF" />
                      </GlassSurface>
                    </BouncyButton>
                  ) : null}

                  <BouncyButton
                    activeOpacity={0.82}
                    pressScale={0.86}
                    onPress={() => {
                      void handleToggleWishlist();
                    }}
                  >
                    <GlassSurface variant="liquid" radius={22} intensity={28} style={styles.circleActionBtn}>
                      <Ionicons
                        name={inWishlist ? 'bookmark' : 'bookmark-outline'}
                        size={19}
                        color={inWishlist ? COLORS.accent : '#FFF'}
                      />
                    </GlassSurface>
                  </BouncyButton>

                  {effectiveEpisodes.length > 0 ||
                  (resolved?.seasons && resolved.seasons.length > 0) ||
                  Boolean(resolved?.server_movie_title) ? (
                    <BouncyButton
                      activeOpacity={0.82}
                      pressScale={0.86}
                      onPress={() => {
                        Haptics.selectionAsync();
                        clearHudTimer();
                        setEpisodeModalOpen(true);
                      }}
                    >
                      <GlassSurface variant="liquid" radius={22} intensity={28} style={styles.circleActionBtn}>
                        <Ionicons name="list" size={20} color="#FFF" />
                      </GlassSurface>
                    </BouncyButton>
                  ) : null}

                  <BouncyButton
                    activeOpacity={0.82}
                    pressScale={0.86}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setReaction((r) => (r === 'like' ? null : 'like'));
                      showHudWithTimer();
                    }}
                  >
                    <GlassSurface variant="liquid" radius={22} intensity={28} style={styles.circleActionBtn}>
                      <Ionicons
                        name={reaction === 'like' ? 'thumbs-up' : 'thumbs-up-outline'}
                        size={19}
                        color={reaction === 'like' ? '#30D158' : '#FFF'}
                      />
                    </GlassSurface>
                  </BouncyButton>

                  <BouncyButton
                    activeOpacity={0.82}
                    pressScale={0.86}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setReaction((r) => (r === 'dislike' ? null : 'dislike'));
                      showHudWithTimer();
                    }}
                  >
                    <GlassSurface variant="liquid" radius={22} intensity={28} style={styles.circleActionBtn}>
                      <Ionicons
                        name={reaction === 'dislike' ? 'thumbs-down' : 'thumbs-down-outline'}
                        size={19}
                        color={reaction === 'dislike' ? '#FF453A' : '#FFF'}
                      />
                    </GlassSurface>
                  </BouncyButton>

                  <BouncyButton
                    activeOpacity={0.82}
                    pressScale={0.86}
                    onPress={handleLockPlayerScreen}
                  >
                    <GlassSurface variant="liquid" radius={22} intensity={28} style={styles.circleActionBtn}>
                      <Ionicons name="lock-closed-outline" size={19} color="#FFF" />
                    </GlassSurface>
                  </BouncyButton>
                </View>

                {/* Center Social Capsule (Image 5 target zone: Watch Party · Chat · Moments) */}
                {!isOfflineOnlyMode ? (
                  <GlassSurface variant="liquid" radius={40} intensity={28} style={styles.socialCenterCapsule}>
                    <BouncyButton
                      activeOpacity={0.82}
                      pressScale={0.86}
                      style={[
                        styles.socialCenterBtn,
                        activeSocialTab === 'watch_party' && styles.socialCenterBtnActive,
                      ]}
                      onPress={() => handleToggleSocialTab('watch_party')}
                    >
                      <Ionicons
                        name={activeSocialTab === 'watch_party' ? 'people' : 'people-outline'}
                        size={17}
                        color="#FFF"
                      />
                      {watchPartyActiveRoomId > 0 || pendingWatchPartyInvite ? (
                        <View
                          style={[
                            styles.socialCenterDot,
                            { backgroundColor: watchPartyActiveRoomId > 0 ? '#30D158' : '#FBBF24' },
                          ]}
                        />
                      ) : null}
                    </BouncyButton>

                    <BouncyButton
                      activeOpacity={0.82}
                      pressScale={0.86}
                      style={[
                        styles.socialCenterBtn,
                        activeSocialTab === 'chat' && styles.socialCenterBtnActive,
                      ]}
                      onPress={() => handleToggleSocialTab('chat')}
                    >
                      <Ionicons
                        name={activeSocialTab === 'chat' ? 'chatbubble-ellipses' : 'chatbubble-ellipses-outline'}
                        size={17}
                        color="#FFF"
                      />
                      {chatUnreadCount > 0 ? (
                        <View style={styles.socialUnreadBadge}>
                          <Text style={styles.socialUnreadTxt}>
                            {chatUnreadCount > 99 ? '99+' : chatUnreadCount}
                          </Text>
                        </View>
                      ) : null}
                    </BouncyButton>

                    <BouncyButton
                      activeOpacity={0.82}
                      pressScale={0.86}
                      style={[
                        styles.socialCenterBtn,
                        activeSocialTab === 'moments' && styles.socialCenterBtnActive,
                      ]}
                      onPress={() => handleToggleSocialTab('moments')}
                    >
                      <Ionicons
                        name={activeSocialTab === 'moments' ? 'sparkles' : 'sparkles-outline'}
                        size={17}
                        color="#FFF"
                      />
                    </BouncyButton>
                  </GlassSurface>
                ) : null}

                <View style={styles.bottomRightCluster}>
                  <BouncyButton
                    activeOpacity={0.82}
                    pressScale={0.86}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setMoreMenuOpen(false);
                      setSpeedMenuOpen((v) => !v);
                      showHudWithTimer(6000);
                    }}
                  >
                    <GlassSurface variant="liquid" radius={40} intensity={28} style={styles.rightPillBtn}>
                      <Ionicons name="play" size={14} color="#FFF" />
                      <Text style={styles.rightPillTxt}>{playbackRate.toFixed(playbackRate % 1 === 0 ? 1 : 2).replace(/\.00$/, '.0')}x</Text>
                    </GlassSurface>
                  </BouncyButton>

                  <BouncyButton
                    activeOpacity={0.82}
                    pressScale={0.86}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setSpeedMenuOpen(false);
                      setMoreMenuOpen((v) => !v);
                      showHudWithTimer(6000);
                    }}
                  >
                    <GlassSurface variant="liquid" radius={40} intensity={28} style={styles.rightPillBtn}>
                      <Text style={styles.rightPillTxt}>Tùy chọn khác</Text>
                      <Ionicons name="chevron-down" size={15} color="#FFF" />
                    </GlassSurface>
                  </BouncyButton>
                </View>

                {/* Speed Popover */}
                {speedMenuOpen ? (
                  <WaterDropPopupView from="bottom" style={styles.speedPopoverWrap}>
                    <GlassSurface variant="liquid" radius={30} intensity={34} style={styles.speedPopover}>
                      {SPEED_OPTIONS.map((rate) => {
                        const active = Math.abs(playbackRate - rate) < 0.01;
                        return (
                          <BouncyButton
                            key={rate}
                            bounciness="gentle"
                            style={[styles.popoverItem, active && styles.popoverItemActive]}
                            onPress={() => {
                              Haptics.selectionAsync();
                              setPlaybackRate(rate);
                              try {
                                getActivePlayer().playbackRate = rate;
                              } catch {}
                              setSpeedMenuOpen(false);
                              showHudWithTimer();
                            }}
                          >
                            <Text style={styles.popoverItemTxt}>
                              {rate.toFixed(rate % 1 === 0 ? 1 : 2).replace(/\.00$/, '.0')}x
                            </Text>
                            {active ? <Ionicons name="checkmark" size={16} color="#FFF" /> : null}
                          </BouncyButton>
                        );
                      })}
                    </GlassSurface>
                  </WaterDropPopupView>
                ) : null}

                {/* More Options Popover — Borderless Liquid Glass */}
                {moreMenuOpen ? (
                  <WaterDropPopupView from="bottom" style={styles.morePopoverWrap}>
                    <GlassSurface variant="liquid" radius={40} intensity={24} style={styles.morePopover}>
                      {!isOfflineOnlyMode ? (
                        <BouncyButton
                          bounciness="gentle"
                          activeOpacity={0.75}
                          style={styles.morePopoverRow}
                          onPress={() => {
                            setMoreMenuOpen(false);
                            setOfflineSheetOpen(true);
                          }}
                        >
                          <View style={styles.morePopoverIconBadge}>
                            <Feather name="download" size={18} color="#FFFFFF" />
                          </View>
                          <Text style={styles.morePopoverText}>Tải phim ngoại tuyến</Text>
                        </BouncyButton>
                      ) : null}

                      <BouncyButton
                        bounciness="gentle"
                        activeOpacity={0.75}
                        style={styles.morePopoverRow}
                        onPress={() => {
                          setMoreMenuOpen(false);
                          setInfoPanel('info');
                        }}
                      >
                        <View style={styles.morePopoverIconBadge}>
                          <Feather name="info" size={18} color="#FFFFFF" />
                        </View>
                        <Text style={styles.morePopoverText}>Thông tin phim & Thành viên</Text>
                      </BouncyButton>

                      <BouncyButton
                        bounciness="gentle"
                        activeOpacity={0.75}
                        style={styles.morePopoverRow}
                        onPress={() => {
                          setMoreMenuOpen(false);
                          setCastPopupOpen(true);
                        }}
                      >
                        <View style={styles.morePopoverIconBadge}>
                          <Feather name="tv" size={18} color="#FFFFFF" />
                        </View>
                        <Text style={styles.morePopoverText}>Chiếu lên TV</Text>
                      </BouncyButton>

                      <BouncyButton
                        bounciness="gentle"
                        activeOpacity={0.75}
                        style={styles.morePopoverRow}
                        onPress={() => {
                          Haptics.selectionAsync();
                          setMoreMenuOpen(false);
                          clearHudTimer();
                          setProxyModalOpen(true);
                        }}
                      >
                        <View style={styles.morePopoverIconBadge}>
                          <Ionicons
                            name="globe-outline"
                            size={18}
                            color={proxyConfig.enabled ? '#30D158' : '#FFFFFF'}
                          />
                        </View>
                        <Text style={styles.morePopoverText}>Kết nối proxy</Text>
                        {proxyConfig.enabled ? <View style={styles.morePopoverActiveDot} /> : null}
                      </BouncyButton>
                    </GlassSurface>
                  </WaterDropPopupView>
                ) : null}
              </View>
            </View>
          </View>
        ) : null}

        {/* Screen Lock Anti-Accidental Touch Overlay (Unlock via Face ID / Touch ID) */}
        {screenLocked ? (
          <View style={styles.screenLockOverlay}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => {
                Haptics.selectionAsync();
                showLockHintWithTimer(3500);
              }}
            />
            {lockHintVisible ? (
              <View
                pointerEvents="box-none"
                style={[
                  styles.screenLockPillWrap,
                  {
                    top: holdToastPayload
                      ? Math.max(insets.top, 8) + 72
                      : Math.max(insets.top, 12) + 4,
                  },
                ]}
              >
                <WaterDropPopupView from="top">
                  <BouncyButton
                    activeOpacity={0.85}
                    pressScale={0.94}
                    disabled={unlockingScreen}
                    onPress={() => void handleUnlockPlayerScreen()}
                  >
                    <GlassSurface variant="liquid" radius={40} intensity={24} style={styles.screenLockPill}>
                      <View style={styles.screenLockBadge}>
                        <Ionicons name="lock-closed" size={16} color="#FBBF24" />
                      </View>
                      <View style={styles.screenLockTxtCol}>
                        <Text style={styles.screenLockTitle}>Màn hình đang khóa</Text>
                        <Text style={styles.screenLockSub}>
                          {unlockingScreen
                            ? 'Đang xác thực Face ID / Touch ID...'
                            : 'Chạm để mở khóa bằng Face ID / Touch ID'}
                        </Text>
                      </View>
                      <Ionicons name="scan-outline" size={20} color="#FFFFFF" />
                    </GlassSurface>
                  </BouncyButton>
                </WaterDropPopupView>
              </View>
            ) : null}
          </View>
        ) : null}
        </Animated.View>
        </Animated.View>

        {!isOfflineOnlyMode ? (
          <PlayerSocialSideDock
            visible={isDockShown}
            activeTab={activeSocialTab}
            dockWidth={dockWidth}
            onSelectTab={handleSelectSocialTab}
            onClose={handleCloseSocialDock}
            chatUnreadCount={chatUnreadCount}
            onClearChatUnread={handleClearChatUnread}
            currentStreamCode={activeStreamCode}
            currentMovieFullTitle={safeDockMovieFullTitle}
            getCurrentTimeSec={getCurrentTimeSecStable}
            onJumpToMoment={handleJumpToMoment}
            onShowToast={showToast}
            watchPartyRoom={watchPartySync.room}
            watchPartyMyUserId={watchPartySync.myXcUserId}
            watchPartyInRoom={Boolean(watchPartySync.room) || watchPartyActiveRoomId > 0}
            watchPartyPendingInvite={pendingWatchPartyInvite}
            renderChatTab={renderChatTabStable}
            renderWatchPartyTab={renderWatchPartyTabStable}
            renderMomentsTab={renderMomentsTabStable}
          />
        ) : null}

        <ChatImageViewerModal
          viewer={chatImageViewer}
          onClose={() => setChatImageViewer(null)}
          onQuickReply={chatImageReplyRef.current}
        />

        {!isOfflineOnlyMode ? (
          <WatchPartyModals
            inviteModalInvite={wpInvitePopup}
            onAcceptInvite={async (inv) => {
              await watchPartySync.acceptInvite(inv);
              setWpInvitePopup(null);
            }}
            onDeclineInvite={async (invId) => {
              await watchPartySync.declineInvite(invId);
              setWpInvitePopup(null);
            }}
            sleepTimerOpen={wpSleepTimerOpen}
            onCloseSleepTimer={() => setWpSleepTimerOpen(false)}
            hasActiveSleepTimer={Boolean(watchPartySync.room?.sleep_time)}
            durationRemainingSec={
              wpSleepTimerOpen && duration > 0
                ? Math.max(0, Math.round(duration - currentTime - (resolved?.end_credits_sec || 0) - 30))
                : 0
            }
            serverModalTarget={wpServerModalTarget}
            onCloseServerModal={() => setWpServerModalTarget(null)}
            sleepCheckSetupTarget={wpSleepCheckSetupTarget}
            onCloseSleepCheckSetup={() => setWpSleepCheckSetupTarget(null)}
            activeSleepCheck={watchPartySync.activeSleepCheck}
            onRefreshRoom={watchPartySync.refreshRoomState}
            onShowToast={showToast}
          />
        ) : null}

        {/* Native iOS Modals (ALL 100% Liquid Glass radius 40, NO border) */}
        <PlayerServerPanelModal
          visible={serverModalOpen}
          onClose={() => {
            setServerModalOpen(false);
            showHudWithTimer();
          }}
          servers={servers}
          activeServerId={activeServerId}
          autoOptimal={settings.autoOptimalServer}
          manualLocked={isManualServerLocked}
          onToggleAutoOptimal={(next) => {
            void updateSetting('autoOptimalServer', next);
            if (!next && activeServerId) {
              manualLockedServerRef.current = activeServerId;
              setIsManualServerLocked(true);
            } else {
              manualLockedServerRef.current = null;
              setIsManualServerLocked(false);
              void (async () => {
                setPingRefreshing(true);
                try {
                  const latest = await refreshServerListState();
                  const best = selectOptimalServer(latest, {
                    preferOffline: settingsRef.current.preferOfflineWhenOnline,
                    hasGgdDirect: Boolean(
                      resolvedRef.current?.ggdriver_1 ||
                        resolvedRef.current?.ggdriver_2 ||
                        resolvedRef.current?.ggdriver_3
                    ),
                    watchPosSec: currentTimeRef.current,
                  });
                  if (best && best.id !== activeServerIdRef.current) {
                    lastAutoServerSwitchAtRef.current = Date.now();
                    setServerModalOpen(false);
                    await playServerOnActiveLayer(best, {
                      seekToSec: currentTimeRef.current,
                      serverFileKey: resolvedRef.current?.server_file_key || '',
                      vnUrl: vnSubUrlRef.current,
                      enUrl: enSubUrlRef.current,
                      title: displayTitle,
                    });
                    showToast(
                      `Đã chuyển sang ${best.label}`,
                      best.id === '99'
                        ? 'Phát ngoại tuyến (1 ms)'
                        : `Máy chủ tối ưu (${best.pingMs || 0} ms)`,
                      'success',
                      { family: 'ionicons', name: 'server-outline', color: '#34D399' }
                    );
                  }
                } finally {
                  setPingRefreshing(false);
                }
              })();
            }
          }}
          onSelectServer={(id) => {
            void (async () => {
              const target = servers.find((s) => s.id === id);
              if (!target) return;
              userExplicitlyPausedRef.current = false;
              manualLockedServerRef.current = id;
              setIsManualServerLocked(true);
              if (activeStreamCode) {
                void setPlayerServerPref(params.videosId, activeStreamCode, id);
              }
              lastAutoServerSwitchAtRef.current = Date.now();
              erroredServersRef.current.delete(id);
              const sfk = resolved?.server_file_key || '';

              if (id === '99') {
                offlineRetryAttemptedRef.current = false;
                const freshPort = await ensureLiveLocalPort(false);
                const offlineTarget =
                  matchedOfflineItem ||
                  findCompletedOfflineItem({
                    streamCode: activeStreamCode,
                    videosId: params.videosId,
                    episodeId: params.episodeId,
                  });
                const rebuilt = offlineTarget
                  ? buildOfflineServerUrl(offlineTarget, freshPort)
                  : {
                      url: target.streamUrl.replace(
                        /^https?:\/\/127\.0\.0\.1:\d+/i,
                        `http://127.0.0.1:${freshPort}`
                      ),
                      format: target.format,
                    };
                const refreshedSrv: ServerRuntimeState = {
                  ...target,
                  streamUrl: rebuilt.url,
                  format: rebuilt.format,
                  status: 'ready',
                  errored: false,
                };
                setServers((prev) => prev.map((s) => (s.id === '99' ? refreshedSrv : s)));
                setServerModalOpen(false);
                showHudWithTimer(4000);
                if (refreshedSrv.streamUrl) {
                  await playServerOnActiveLayer(refreshedSrv, {
                    seekToSec: currentTimeRef.current,
                    serverFileKey: sfk,
                    vnUrl: vnSubUrl,
                    enUrl: enSubUrl,
                    title: displayTitle,
                    autoResume: true,
                  });
                  showToast(`Đã chọn ${target.label}`, 'Đang phát từ bộ nhớ thiết bị', 'success', {
                    family: 'ionicons',
                    name: 'phone-portrait-outline',
                    color: '#34D399',
                  });
                }
                return;
              }

              if ((id === '11' || id === '36') && sfk && !target.streamUrl) {
                setServers((prev) =>
                  prev.map((s) =>
                    s.id === id
                      ? {
                          ...s,
                          status: 'downloading',
                          progressLabel: 'Đang chuẩn bị...',
                          errored: false,
                        }
                      : s
                  )
                );
                void triggerServerPrepare(sfk, id);
                startCheckFilePolling({
                  mySeq: loadSeqRef.current,
                  sfk,
                  targetStartSec: currentTimeRef.current,
                  hasGgdDirect: Boolean(
                    resolvedRef.current?.ggdriver_1 ||
                      resolvedRef.current?.ggdriver_2 ||
                      resolvedRef.current?.ggdriver_3
                  ),
                  vnUrl: vnSubUrl,
                  enUrl: enSubUrl,
                  movieTitle: displayTitle,
                });
                showToast(`Đang chuẩn bị ${target.label}...`, undefined, 'info', {
                  family: 'ionicons',
                  name: 'cloud-download-outline',
                  color: '#38BDF8',
                });
                setServerModalOpen(false);
                showHudWithTimer(4000);
                return;
              }
              if (target.streamUrl) {
                const clearedSrv: ServerRuntimeState = {
                  ...target,
                  errored: false,
                  status: target.status === 'error' ? 'ready' : target.status,
                };
                setServers((prev) => prev.map((s) => (s.id === id ? clearedSrv : s)));
                setServerModalOpen(false);
                showHudWithTimer(4000);
                await playServerOnActiveLayer(clearedSrv, {
                  seekToSec: currentTimeRef.current,
                  serverFileKey: sfk,
                  vnUrl: vnSubUrl,
                  enUrl: enSubUrl,
                  title: displayTitle,
                  autoResume: true,
                });
                refreshQualityBadge(sfk, id, loadSeqRef.current, undefined, true);
                showToast(`Đã chọn ${target.label}`, undefined, 'info', {
                  family: 'ionicons',
                  name: 'server-outline',
                  color: '#60A5FA',
                });
              }
            })();
          }}
          onRefreshPings={async () => {
            setPingRefreshing(true);
            try {
              await refreshServerListState();
            } finally {
              setPingRefreshing(false);
            }
          }}
          pingRefreshing={pingRefreshing}
          posterUrl={moviePosterMeta.poster || params.posterUrl}
        />

        <PlayerProxyModal
          visible={proxyModalOpen}
          onClose={() => {
            setProxyModalOpen(false);
            showHudWithTimer();
          }}
          onProxyApplied={(cfg) => {
            const label =
              cfg.mode === 'preset'
                ? cfg.presetName || 'Máy chủ sẵn có'
                : cfg.customHost && cfg.customPort
                  ? `${cfg.customHost}:${cfg.customPort}`
                  : 'Proxy tự cấu hình';
            showToast(
              cfg.enabled ? 'Đã bật kết nối Proxy' : 'Đã tắt kết nối Proxy',
              cfg.enabled ? `Đang dùng: ${label}` : 'Đã trở về kết nối trực tiếp',
              cfg.enabled ? 'success' : 'info',
              {
                family: 'ionicons',
                name: 'globe-outline',
                color: cfg.enabled ? '#30D158' : '#60A5FA',
              }
            );
            if (!isOfflineOnlyMode && activeServerIdRef.current && activeServerIdRef.current !== '99') {
              const curSrv = serversRef.current.find((s) => s.id === activeServerIdRef.current);
              if (curSrv?.streamUrl) {
                void playServerOnActiveLayer(curSrv, {
                  seekToSec: currentTimeRef.current,
                  serverFileKey: resolvedRef.current?.server_file_key || '',
                  vnUrl: vnSubUrlRef.current,
                  enUrl: enSubUrlRef.current,
                  title: displayTitle,
                  autoResume: !userExplicitlyPausedRef.current && !isLockedRef.current,
                });
              }
              void refreshServerListState().catch(() => {});
            }
          }}
        />

        <PlayerEpisodeListModal
          visible={episodeModalOpen}
          onClose={() => {
            setEpisodeModalOpen(false);
            showHudWithTimer();
          }}
          userId={user?.user_id || 0}
          movieTitle={displayTitle}
          serverMovieTitle={resolved?.server_movie_title}
          serverTapPhim={resolved?.server_tap_phim}
          currentStreamCode={activeStreamCode}
          posterUrl={moviePosterMeta.poster || params.posterUrl}
          fallbackSeasons={resolved?.seasons}
          fallbackEpisodes={effectiveEpisodes}
          offlineItems={offlineItems}
          onSelectEpisode={(sc, epName, epIndex, seasonId) => {
            persistCurrentProgress(true);
            cancelEpisodeCrossfade();
            skipNextReloadCodeRef.current = null;
            loadedEpisodeKeyRef.current = '';
            const matchedEp = effectiveEpisodes.find((e) => e.stream_code === sc) || {
              episodes_id: 0,
              seasons_id: Number(seasonId || 0) || 0,
              episodes_name: epName,
              stream_code: sc,
              player_url: '',
              full_url: '',
              order: epIndex + 1,
            };
            const offMatch = offlineItems.find(
              (o) =>
                o.status === 'completed' &&
                o.stream_code === sc &&
                (!params.videosId || !o.videos_id || o.videos_id === params.videosId)
            );
            if (isOfflineOnlyMode && offMatch && onSwitchOfflineItem) {
              onSwitchOfflineItem(offMatch);
            } else if (sc === params.streamCode) {
              void loadEpisodeByCode(sc, { episodeTitleHint: epName, offlineOverride: offMatch || null });
            } else if (onSwitchEpisode) {
              onSwitchEpisode(matchedEp, epIndex);
            } else {
              void loadEpisodeByCode(sc, { episodeTitleHint: epName, offlineOverride: offMatch || null });
            }
          }}
        />

        <PlayerSubtitleSettingsModal
          visible={subSettingsOpen}
          onClose={() => {
            setSubSettingsOpen(false);
            setSubLivePreviewMode(null);
            showHudWithTimer();
          }}
          subHighRaw={resolved?.sub_high}
          onReloadSubtitles={handleReloadSubtitles}
          isReloadingSubtitles={isReloadingSubtitles}
          onLivePreviewModeChange={setSubLivePreviewMode}
        />

        <PlayerGeneralSettingsModal
          visible={generalSettingsOpen}
          initialSubView={generalSettingsInitialSubView}
          onClose={() => {
            setGeneralSettingsOpen(false);
            setGeneralSettingsInitialSubView('main');
            showHudWithTimer();
          }}
          preloadState={currentNextEpisode ? preloadState : 'no_data'}
          sleepTimerValue={sleepTimerValue}
          sleepSecondsLeft={sleepSecondsLeft}
          liveAudioState={liveAudioState}
          onSelectSleepTimer={(val) => {
            setSleepTimerValue(val);
            const sleepIcon: WaterDropToastIcon = {
              family: 'ionicons',
              name: 'moon-outline',
              color: '#A78BFA',
            };
            if (typeof val === 'number') {
              setSleepSecondsLeft(val * 60);
              showToast(`Hẹn tắt sau ${val} phút`, undefined, 'info', sleepIcon);
            } else if (val === 'end_of_episode') {
              setSleepSecondsLeft(null);
              showToast('Hẹn tắt khi hết tập phim', undefined, 'info', sleepIcon);
            } else {
              setSleepSecondsLeft(null);
              showToast('Đã tắt hẹn giờ ngủ', undefined, 'info', sleepIcon);
            }
          }}
          onReloadPlayer={() => {
            persistCurrentProgress(true);
            loadedEpisodeKeyRef.current = '';
            void loadEpisodeByCodeRef.current(activeStreamCode, {
              episodeTitleHint: epDisplay,
              offlineOverride: matchedOfflineItem,
            });
          }}
          onOpenCast={() => setCastPopupOpen(true)}
        />

        <OfflineDownloadSheet
          visible={offlineSheetOpen}
          inline
          onClose={() => {
            setOfflineSheetOpen(false);
            showHudWithTimer();
          }}
          videosId={params.videosId}
          title={displayTitle}
          posterUrl={moviePosterMeta.poster || params.posterUrl || ''}
          thumbnailUrl={moviePosterMeta.thumb || params.thumbnailUrl || ''}
          serverMovieTitle={resolved?.server_movie_title}
          currentStreamCode={activeStreamCode}
          currentEpisodeTitle={epDisplay}
          currentEpisodeId={params.episodeId}
          currentServerFileKey={resolved?.server_file_key}
          episodes={effectiveEpisodes}
          onTestDownloadSuggest={handleTestDownloadSuggest}
        />

        <CastModal
          visible={castPopupOpen}
          inlinePopup
          movieToCast={castPayload}
          onCastStarted={() => {
            try {
              getActivePlayer().pause();
            } catch {}
          }}
          onClose={() => {
            setCastPopupOpen(false);
            showHudWithTimer();
          }}
        />

        <PlayerOverlayPanels
          activePanel={infoPanel}
          onClose={() => {
            setInfoPanel(null);
            showHudWithTimer();
          }}
          onSwitchPanel={setInfoPanel}
          title={displayTitle}
          episodeTitle={epDisplay}
          currentStreamCode={activeStreamCode}
          resolved={resolved}
          activeQuality={null}
          onSelectQuality={() => {}}
          onSelectSourceServer={() => {}}
          episodes={effectiveEpisodes}
          seasons={resolved?.seasons || []}
          onSelectEpisode={() => {}}
          activeSubIndex={0}
          onSelectSubtitleIndex={() => {}}
          playbackRate={playbackRate}
          onSelectRate={(rate) => {
            setPlaybackRate(rate);
            try {
              getActivePlayer().playbackRate = rate;
            } catch {}
          }}
          settings={settings}
          onUpdateSetting={(key, val) => updateSetting(key, val)}
          sleepMinutesLeft={
            typeof sleepTimerValue === 'number' ? sleepTimerValue : null
          }
          onSelectSleepTimer={(m) => setSleepTimerValue(m)}
          inWishlist={inWishlist}
          onToggleWishlist={() => {
            void handleToggleWishlist();
          }}
          offlineItem={matchedOfflineItem}
          onDownloadOffline={() => setOfflineSheetOpen(true)}
          onOpenWebPlayer={() => {}}
          onOpenCast={() => setCastPopupOpen(true)}
          user={user}
        />

        {/* Smooth loading skeleton transition */}
        {renderSkeleton || showPlayerSkeleton ? (
          <Animated.View
            pointerEvents={showPlayerSkeleton ? 'auto' : 'none'}
            style={[styles.skeletonOverlay, { opacity: skeletonOpacity }]}
          >
            <PlayerLandscapeSkeleton
              leftInset={18}
              rightInset={18}
              active={visible && (renderSkeleton || showPlayerSkeleton)}
              onBack={handleClose}
            />
          </Animated.View>
        ) : null}
      </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  playerRoot: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 9000,
    backgroundColor: '#000000',
  },
  playerCloseFadeWrap: {
    flex: 1,
    backgroundColor: '#000000',
  },
  playerRootMinimized: {
    zIndex: -1,
    elevation: -1,
    opacity: 0.01,
  },
  pipBackdropOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 25,
    elevation: 25,
    backgroundColor: '#000000',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  pipBackdropCard: {
    maxWidth: 430,
    width: '100%',
    borderRadius: 40,
    borderCurve: 'continuous',
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  pipBackdropTintLayer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(16, 18, 24, 0.52)',
  },
  pipBackdropCardInner: {
    paddingHorizontal: 24,
    paddingVertical: 22,
    alignItems: 'center',
    gap: 10,
  },
  pipBackdropIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  pipBackdropTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.2,
    textAlign: 'center',
  },
  pipBackdropSubtitle: {
    color: 'rgba(255, 255, 255, 0.74)',
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  pipBackdropBtnsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginTop: 6,
  },
  pipBackdropPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: COLORS.accent,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 22,
  },
  pipBackdropSecondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 22,
  },
  pipBackdropBtnTxt: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  stage: {
    flex: 1,
    backgroundColor: '#000000',
  },
  stageSplitWrap: {
    flex: 1,
    backgroundColor: '#000000',
  },
  stageSplitWrapRounded: {
    borderRadius: 24,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  stageRevealWrap: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  layerFill: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: '#000000',
  },
  lowContrastScrim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.14)',
    zIndex: 3,
  },
  skeletonOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 60,
    backgroundColor: 'transparent',
  },
  countdownOverlay: {
    position: 'absolute',
    right: 24,
    bottom: 108,
    zIndex: 32,
  },
  countdownCard: {
    paddingHorizontal: 18,
    paddingVertical: 14,
    gap: 10,
    maxWidth: 270,
  },
  countdownTitle: {
    color: '#FFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  countdownBtns: {
    flexDirection: 'row',
    gap: 8,
  },
  countdownCancelBtn: {
    flex: 1,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  countdownNowBtn: {
    flex: 1.3,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countdownBtnTxt: {
    color: '#FFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  hudOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 18,
    backgroundColor: 'rgba(0, 0, 0, 0.24)',
    justifyContent: 'space-between',
  },
  topBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  topLeftGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minWidth: 0,
  },
  backBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleMetaWrap: {
    flex: 1,
    minWidth: 0,
  },
  hudTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    textShadowColor: 'rgba(0, 0, 0, 0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  hudMeta: {
    color: 'rgba(255, 255, 255, 0.72)',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
    textShadowColor: 'rgba(0, 0, 0, 0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  topRightCapsulesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  topRightCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 5,
    gap: 6,
  },
  topRightSingleCapsule: {
    width: 50,
    height: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topCapsuleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  topBtnGreen: {
    backgroundColor: 'rgba(48, 209, 88, 0.24)',
  },
  prepDot: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#FFD60A',
  },
  rightSideCapsule: {
    position: 'absolute',
    top: '24%',
    paddingVertical: 6,
    paddingHorizontal: 5,
    gap: 6,
    alignItems: 'center',
    zIndex: 20,
  },
  sideBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerControlsRow: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '50%',
    transform: [{ translateY: -39 }],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 44,
    zIndex: 16,
  },
  centerPlayBox: {
    width: 78,
    height: 78,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomBlock: {
    gap: 6,
  },
  floatingChipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 0,
  },
  quickChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  quickChipTxt: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '700',
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  timeReadout: {
    color: 'rgba(255, 255, 255, 0.92)',
    fontSize: 13.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    textShadowColor: 'rgba(0, 0, 0, 0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  sleepBadge: {
    color: COLORS.accentGold,
    fontSize: 12,
    fontWeight: '700',
  },
  scrubberHit: {
    height: 24,
    justifyContent: 'center',
    position: 'relative',
  },
  scrubberTrack: {
    height: 5,
    borderRadius: 2.5,
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
    overflow: 'hidden',
  },
  scrubberBuffer: {
    position: 'absolute',
    top: 0,
    left: 0,
    bottom: 0,
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
  },
  scrubberFill: {
    height: '100%',
    backgroundColor: '#E50914',
  },
  scrubberThumb: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderRadius: 7,
    marginLeft: -7,
    backgroundColor: '#E50914',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.45,
    shadowRadius: 3,
  },
  scrubTooltipWrap: {
    position: 'absolute',
    bottom: 26,
    marginLeft: -32,
  },
  scrubTooltip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  scrubTooltipTxt: {
    color: '#FFF',
    fontSize: 11.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  cueMarkerPill: {
    position: 'absolute',
    width: 4,
    height: 12,
    borderRadius: 2,
    marginLeft: -2,
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: 3,
  },
  seamlessDotMarker: {
    position: 'absolute',
    width: 8,
    height: 8,
    borderRadius: 4,
    marginLeft: -4,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.9,
    shadowRadius: 6,
  },
  bottomActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    position: 'relative',
  },
  bottomLeftRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'transparent',
  },
  nextEpPill: {
    height: 42,
    paddingLeft: 8,
    paddingRight: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  nextEpThumb: {
    width: 26,
    height: 26,
    borderRadius: 13,
  },
  nextEpThumbFallback: {
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  seekRippleZone: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: '36%',
    zIndex: 8,
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  seekRippleLeft: {
    left: 0,
  },
  seekRippleRight: {
    right: 0,
  },
  seekRipplePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 22,
    paddingVertical: 13,
  },
  seekRippleText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  circleActionBtn: {
    width: 42,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  socialCenterCapsule: {
    height: 42,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    gap: 4,
    flexShrink: 0,
  },
  socialCenterBtn: {
    width: 34,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  socialCenterBtnActive: {
    backgroundColor: 'rgba(229, 9, 20, 0.85)',
  },
  socialCenterDot: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  socialUnreadBadge: {
    position: 'absolute',
    top: 1,
    right: 0,
    minWidth: 14,
    height: 14,
    borderRadius: 7,
    paddingHorizontal: 3,
    backgroundColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center',
  },
  socialUnreadTxt: {
    color: '#FFFFFF',
    fontSize: 8.5,
    fontWeight: '800',
  },
  bottomRightCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  rightPillBtn: {
    height: 42,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rightPillTxt: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
  },
  speedPopoverWrap: {
    position: 'absolute',
    right: 128,
    bottom: 50,
    zIndex: 35,
  },
  speedPopover: {
    padding: 8,
    gap: 4,
    minWidth: 112,
  },
  morePopoverWrap: {
    position: 'absolute',
    right: 0,
    bottom: 52,
    zIndex: 35,
  },
  morePopover: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    gap: 2,
    minWidth: 256,
    borderRadius: 40,
    elevation: 18,
  },
  morePopoverRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 13,
    paddingVertical: 7,
    paddingHorizontal: 6,
    borderRadius: 16,
  },
  morePopoverIconBadge: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  morePopoverText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'left',
    flexShrink: 1,
  },
  morePopoverActiveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#30D158',
    marginLeft: 'auto',
  },
  screenLockOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 45,
    backgroundColor: 'transparent',
  },
  screenLockPillWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignItems: 'center',
  },
  screenLockPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 40,
    maxWidth: 370,
  },
  screenLockBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(251, 191, 36, 0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  screenLockTxtCol: {
    flexShrink: 1,
  },
  screenLockTitle: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  screenLockSub: {
    color: 'rgba(255, 255, 255, 0.72)',
    fontSize: 11.5,
    fontWeight: '500',
  },
  popoverItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 16,
  },
  popoverItemActive: {
    backgroundColor: 'rgba(229, 9, 20, 0.78)',
  },
  popoverItemTxt: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
  },
});
