import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  Easing,
  Image,
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleProp,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  ViewStyle,
} from 'react-native';
import { Feather, Ionicons } from '@expo/vector-icons';
import MaskedViewRaw from '@react-native-masked-view/masked-view';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';

const MaskedView = MaskedViewRaw as unknown as React.ComponentType<
  React.ComponentProps<typeof View> & {
    maskElement: React.ReactElement;
    androidRenderingMode?: 'software' | 'hardware';
    children?: React.ReactNode;
  }
>;
import { StatusBar } from 'expo-status-bar';
import { useVideoPlayer, VideoView } from 'expo-video';
import * as Haptics from 'expo-haptics';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BouncyButton } from '../components/BouncyButton';
import { CachedImage } from '../components/LazyImage';
import {
  AiGimbalIcon,
  CenterSeekButton,
  GlassSurface,
  JwSubtitleIcon,
  WaterDropPopupView,
} from '../components/GlassSurface';
import {
  SkeletonBox,
  SkeletonShimmerContainer,
  useShimmerProgress,
  useSkeletonMaskPass,
} from '../components/SkeletonLoaders';
import { COLORS, GLASS_SHADOW } from '../constants/config';
import { useAuth } from '../context/AuthContext';
import { toggleWishlistApi } from '../services/api';
import {
  buildLocalMp4ProxyUrl,
  getCachedOfflineMediaServerPort,
  isNativeMp4CodecProxySupported,
  setNativeVideoPlaybackActive,
} from '../services/localMediaServer';
import {
  clearShortsCache,
  fetchShortsBatch,
  getCachedSubtitleAvailability,
  loadShortSubtitles,
  pickNonOverlappingWindow,
  prefetchShortSegment,
  probeShortSubtitlesAvailability,
  ShortClipItem,
  SHORTS_PREFETCH_AHEAD_COUNT,
  ShortSubtitleAvailability,
  ShortSubtitleCue,
} from '../services/shortsService';
import {
  checkServerTrimmedShortFast,
  commitEvictedShortsOnModalClose,
  ensureShortsPreloadReady,
  getPreloadedShortSync,
  getShortsPlaybackDeck,
  getShortsPreloadStats,
  notifyShortsCursorMoved,
  ResolvedShortPlaybackSource,
  seedShortsDeckFromModal,
  setShortsOnlineStreamingActive,
  ShortsPreloadStats,
  subscribeShortsPreload,
} from '../services/shortsPreloadService';

export interface ShortsModalProps {
  visible: boolean;
  onClose: () => void;
  onOpenFullMovie: (params: {
    videosId: number;
    streamCode?: string;
    title: string;
    resumeSeconds?: number;
  }) => void;
}

type SubtitleLangMode = 'vn' | 'en' | 'off';

const INITIAL_BATCH_COUNT = 18;
const NEXT_BATCH_COUNT = 15;
const FETCH_MORE_THRESHOLD = 8;
const DOUBLE_TAP_DELAY_MS = 230;
const LANDSCAPE_HUD_HIDE_MS = 4000;
const LOCAL_PRIME_TIMEOUT_MS = 2200;
const REMOTE_PRIME_TIMEOUT_MS = 4000;
const SHORTS_SPEED_OPTIONS = [0.75, 1.0, 1.25, 1.5, 2.0];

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

function findActiveSubtitleText(cues: ShortSubtitleCue[], currentTime: number): string {
  if (!cues.length) return '';
  const activeLines: string[] = [];
  for (let i = 0; i < cues.length; i += 1) {
    const cue = cues[i];
    if (currentTime >= cue.start && currentTime <= cue.end) {
      if (cue.text) activeLines.push(cue.text);
    }
  }
  return activeLines.join('\n').trim();
}

function subLangLabel(mode: SubtitleLangMode): string {
  if (mode === 'vn') return 'VN';
  if (mode === 'en') return 'EN';
  return 'Tắt';
}

/**
 * Unified Liquid Glass surface for all Shorts buttons, pills, badges & popups:
 * background: rgba(16, 18, 24, 0.52), border-radius: 40px,
 * backdrop-filter: blur(36px) saturate(160%), box-shadow: 0 20px 50px rgba(0, 0, 0, 0.5).
 */
function ShortsGlass({
  children,
  style,
  contentStyle,
  borderOverlay,
  radius = 40,
  intensity = 36,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  borderOverlay?: React.ReactNode;
  radius?: number;
  intensity?: number;
}) {
  return (
    <View style={[styles.shortsGlassShadow, { borderRadius: radius }, style]}>
      <View style={[styles.shortsGlassClip, { borderRadius: radius }]}>
        <BlurView
          intensity={intensity}
          tint={Platform.OS === 'ios' ? 'systemChromeMaterialDark' : 'dark'}
          style={StyleSheet.absoluteFill}
        />
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: 'rgba(20, 20, 20, 0.2)', borderRadius: radius },
          ]}
        />
        <View style={[styles.shortsGlassContent, contentStyle]}>{children}</View>
      </View>
      {borderOverlay}
    </View>
  );
}

/**
 * Animated buffering play indicator with borderless Liquid Glass backdrop + Skeleton shimmer sweep & breathing pulse.
 */
function ShortsBufferingSkeletonButton() {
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
    outputRange: [-96, 96],
  });

  return (
    <Animated.View style={[styles.bufferSkShadowWrap, { transform: [{ scale: pulse }] }]}>
      <View style={styles.bufferSkBox}>
        <BlurView
          intensity={36}
          tint={Platform.OS === 'ios' ? 'systemChromeMaterialDark' : 'dark'}
          style={StyleSheet.absoluteFill}
        />
        <View pointerEvents="none" style={styles.bufferSkBg} />
        <Ionicons name="play" size={28} color="#FFFFFF" style={{ marginLeft: 3, opacity: 0.9 }} />
        <Animated.View
          pointerEvents="none"
          style={[
            styles.bufferSkSweep,
            { transform: [{ translateX: sweepX }, { rotate: '18deg' }] },
          ]}
        >
          <LinearGradient
            colors={[
              'transparent',
              'rgba(255,255,255,0.2)',
              'rgba(255,255,255,0.62)',
              'rgba(255,255,255,0.2)',
              'transparent',
            ]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      </View>
    </Animated.View>
  );
}

/**
 * Animated background preload counter pill shown under the top-right Shorts clock.
 * Shows active download animation + count (e.g. 7/10), turns green for 3s when complete,
 * fades out cleanly, and reappears immediately when replenishing after swipe.
 */
function ShortsPreloadBadge({
  stats,
  top,
  visible,
}: {
  stats: ShortsPreloadStats;
  top: number;
  visible: boolean;
}) {
  const isComplete = stats.targetCount > 0 && stats.readyCount >= stats.targetCount;
  const [rendered, setRendered] = useState<boolean>(false);
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(-6)).current;
  const arrowBob = useRef(new Animated.Value(0)).current;
  const pulseRing = useRef(new Animated.Value(0.35)).current;
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevCompleteRef = useRef<boolean | null>(null);

  const fadeInBadge = useCallback(() => {
    setRendered(true);
    opacity.stopAnimation();
    translateY.stopAnimation();
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [opacity, translateY]);

  const fadeOutBadge = useCallback(() => {
    opacity.stopAnimation();
    translateY.stopAnimation();
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 0,
        duration: 320,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: -6,
        duration: 320,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      if (finished) setRendered(false);
    });
  }, [opacity, translateY]);

  useEffect(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }

    if (!visible || !stats.enabled || stats.targetCount <= 0) {
      prevCompleteRef.current = null;
      fadeOutBadge();
      return;
    }

    if (!isComplete) {
      prevCompleteRef.current = false;
      fadeInBadge();
      return;
    }

    const wasAlreadyComplete = prevCompleteRef.current === true;
    prevCompleteRef.current = true;
    if (!wasAlreadyComplete) {
      fadeInBadge();
      hideTimerRef.current = setTimeout(() => {
        hideTimerRef.current = null;
        fadeOutBadge();
      }, 3000);
    }

    return () => {
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [visible, stats.enabled, stats.targetCount, isComplete, fadeInBadge, fadeOutBadge]);

  useEffect(() => {
    const activeAnim = rendered && visible && stats.enabled && !isComplete && stats.isDownloading;
    if (!activeAnim) {
      arrowBob.stopAnimation();
      pulseRing.stopAnimation();
      arrowBob.setValue(0);
      pulseRing.setValue(0.35);
      return;
    }
    const loop = Animated.loop(
      Animated.parallel([
        Animated.sequence([
          Animated.timing(arrowBob, {
            toValue: 2,
            duration: 480,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(arrowBob, {
            toValue: -1.5,
            duration: 480,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
        Animated.sequence([
          Animated.timing(pulseRing, {
            toValue: 0.95,
            duration: 480,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(pulseRing, {
            toValue: 0.3,
            duration: 480,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [rendered, visible, stats.enabled, isComplete, stats.isDownloading, arrowBob, pulseRing]);

  if (!rendered) return null;

  const isPausedWait =
    !isComplete &&
    !stats.isDownloading &&
    (stats.pauseReason === 'wifi_only' ||
      stats.pauseReason === 'no_network' ||
      stats.pauseReason === 'storage_limit');

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.preloadBadgeWrap,
        {
          top,
          opacity,
          transform: [{ translateY }],
        },
      ]}
    >
      <ShortsGlass radius={40} style={styles.preloadBadgeGlass} contentStyle={styles.preloadBadgeContent}>
        {isComplete ? (
          <Ionicons name="checkmark-circle" size={14} color="#30D158" />
        ) : (
          <View style={styles.preloadIconSlot}>
            <Animated.View
              style={[
                styles.preloadPulseGlow,
                {
                  opacity: stats.isDownloading ? pulseRing : 0.28,
                  backgroundColor: isPausedWait ? '#F59E0B' : '#38BDF8',
                },
              ]}
            />
            <Animated.View style={{ transform: [{ translateY: arrowBob }] }}>
              <Ionicons
                name={isPausedWait ? 'pause-circle-outline' : 'arrow-down'}
                size={12}
                color={isPausedWait ? '#FBBF24' : '#7DD3FC'}
              />
            </Animated.View>
          </View>
        )}
        <Text
          style={[
            styles.preloadBadgeText,
            isComplete && styles.preloadBadgeTextReady,
          ]}
        >
          {stats.readyCount}/{stats.targetCount}
        </Text>
      </ShortsGlass>
    </Animated.View>
  );
}

/**
 * Subtle Liquid Glass banner when active Shorts clip streams online,
 * smoothly fading in on online clips and fading out on preloaded offline clips.
 */
function ShortsOnlineWarningBanner({
  isOnline,
  preloadEnabled,
  top,
  isLandscape,
}: {
  isOnline: boolean;
  preloadEnabled: boolean;
  top: number;
  isLandscape: boolean;
}) {
  const [rendered, setRendered] = useState<boolean>(isOnline);
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(-6)).current;

  useEffect(() => {
    opacity.stopAnimation();
    translateY.stopAnimation();
    if (isOnline) {
      setRendered(true);
      Animated.parallel([
        Animated.timing(opacity, {
          toValue: 1,
          duration: 280,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(translateY, {
          toValue: 0,
          duration: 280,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start();
    } else {
      Animated.parallel([
        Animated.timing(opacity, {
          toValue: 0,
          duration: 260,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(translateY, {
          toValue: -6,
          duration: 260,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start(({ finished }) => {
        if (finished) setRendered(false);
      });
    }
  }, [isOnline, opacity, translateY]);

  if (!rendered) return null;

  const message = preloadEnabled
    ? 'Đang phát trực tuyến • Đang tải ngầm sẵn video tiếp theo để xem mượt hơn'
    : 'Đang phát trực tuyến • Bật tải ngầm Shorts trong Cài đặt để xem mượt hơn';

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.onlineWarnWrap,
        isLandscape ? styles.onlineWarnWrapLandscape : null,
        {
          top,
          opacity,
          transform: [{ translateY }],
        },
      ]}
    >
      <ShortsGlass radius={40} style={styles.onlineWarnPill} contentStyle={styles.onlineWarnContent}>
        <Ionicons name="cloud-outline" size={14} color="#FBBF24" style={{ flexShrink: 0 }} />
        <Text style={styles.onlineWarnText} numberOfLines={2}>
          {message}
        </Text>
      </ShortsGlass>
    </Animated.View>
  );
}

function ShortsLoadingSkeletonContent({ onClose }: { onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const isMask = useSkeletonMaskPass();

  return (
    <View style={StyleSheet.absoluteFill}>
      {/* Top Bar */}
      <View style={[styles.topBar, { top: Math.max(insets.top + 8, 16) }]}>
        {isMask ? (
          <View style={styles.topCircleBtnWrap} />
        ) : (
          <BouncyButton onPress={onClose} accessibilityLabel="Đóng Shorts" style={styles.topCircleBtnWrap}>
            <ShortsGlass radius={40} style={styles.topCircleBtn} contentStyle={styles.centeredFill}>
              <Ionicons name="close" size={22} color="#FFFFFF" />
            </ShortsGlass>
          </BouncyButton>
        )}

        <SkeletonBox width={96} height={34} radius={40} />
        <SkeletonBox width={92} height={34} radius={40} />
      </View>

      {/* Center Buffering Play Skeleton */}
      {!isMask ? (
        <View pointerEvents="none" style={styles.centerOverlay}>
          <ShortsBufferingSkeletonButton />
        </View>
      ) : null}

      {/* Right Action Column Skeleton */}
      <View style={[styles.rightActionColumn, { bottom: Math.max(insets.bottom + 42, 48) }]}>
        {[0, 1, 2, 3, 4, 5].map((idx) => (
          <View key={idx} style={styles.actionBtnItem}>
            <SkeletonBox
              width={idx === 0 ? 46 : 36}
              height={idx === 0 ? 46 : 36}
              radius={idx === 0 ? 23 : 12}
              style={{ marginBottom: 6 }}
            />
            <SkeletonBox width={42} height={10} radius={5} />
          </View>
        ))}
      </View>

      {/* Bottom-Left Info Skeleton */}
      <View style={[styles.bottomLeftInfo, { bottom: Math.max(insets.bottom + 44, 50) }]}>
        <View style={styles.metaPillsRow}>
          <SkeletonBox width={64} height={24} radius={40} />
          <SkeletonBox width={132} height={24} radius={40} />
        </View>
        <SkeletonBox width="82%" height={22} radius={10} style={{ marginBottom: 8 }} />
        <SkeletonBox width="64%" height={14} radius={7} style={{ marginBottom: 6 }} />
        <SkeletonBox width="48%" height={14} radius={7} />
      </View>

      {/* Bottom Seek Bar Skeleton */}
      <View style={[styles.portraitSeekWrap, { bottom: Math.max(insets.bottom + 8, 10) }]}>
        <SkeletonBox width="100%" height={7} radius={40} />
      </View>
    </View>
  );
}

/**
 * Full-screen shimmering Skeleton shown while the initial Shorts batch is loading.
 */
function ShortsLoadingSkeleton({ onClose }: { onClose: () => void }) {
  return (
    <View style={styles.skeletonRoot}>
      <SkeletonShimmerContainer active style={StyleSheet.absoluteFill}>
        <ShortsLoadingSkeletonContent onClose={onClose} />
      </SkeletonShimmerContainer>
    </View>
  );
}

interface ActiveShortTelemetry {
  itemId: string;
  displayedSec: number;
  windowStart: number;
  windowEnd: number;
  activeSubtitle: string;
  isManualPanned: boolean;
  lockPulseTick: number;
  isAiControlling: boolean;
  isAiActivelyPanning: boolean;
}

interface ActiveShortCardControl {
  itemId: string;
  seekTo: (sec: number) => void;
  recenterPan: (withFeedback?: boolean) => void;
}

interface ShortItemCardProps {
  item: ShortClipItem;
  index: number;
  totalCount: number;
  isActive: boolean;
  isNextUp: boolean;
  isPrevDown: boolean;
  scrollY: Animated.Value;
  appForegroundActive: boolean;
  subscribeFeedScrolling: (cb: (scrolling: boolean) => void) => () => void;
  shouldMountPlayer: boolean;
  itemWidth: number;
  itemHeight: number;
  isLandscape: boolean;
  landscapeFillMode: 'contain' | 'cover';
  isMuted: boolean;
  subLang: SubtitleLangMode;
  aiGimbalEnabled: boolean;
  usedWindowsRef: React.MutableRefObject<Map<string, Array<{ start: number; end: number }>>>;
  seenKeysRef: React.MutableRefObject<Set<string>>;
  activeCardControlRef: React.MutableRefObject<ActiveShortCardControl | null>;
  onActiveTelemetry: (telemetry: ActiveShortTelemetry) => void;
  onToggleMute: () => void;
  onSelectSubLang: (lang: SubtitleLangMode) => void;
  onToggleAiGimbal: () => void;
  onToggleLandscape: () => void;
  onToggleLandscapeFillMode: () => void;
  onManualPanLockChange: (locked: boolean) => void;
  onScreenLockChange: (locked: boolean) => void;
  onNavigateClip: (delta: -1 | 1) => void;
  onAutoAdvance: (fromIndex: number) => void;
  onClose: () => void;
  onOpenFullMovie: (item: ShortClipItem, currentTimeSec: number) => void;
  onWishlistChanged: (videosId: number, inWishlist: boolean) => void;
  onShowToast: (message: string) => void;
  onActiveSourceOnlineChange: (itemId: string, isOnline: boolean) => void;
}

const ShortItemCard = React.memo(function ShortItemCard({
  item,
  index,
  totalCount,
  isActive,
  isNextUp,
  isPrevDown,
  scrollY,
  appForegroundActive,
  subscribeFeedScrolling,
  shouldMountPlayer,
  itemWidth,
  itemHeight,
  isLandscape,
  landscapeFillMode,
  isMuted,
  subLang,
  aiGimbalEnabled,
  usedWindowsRef,
  seenKeysRef,
  activeCardControlRef,
  onActiveTelemetry,
  onToggleMute,
  onSelectSubLang,
  onToggleAiGimbal,
  onToggleLandscape,
  onToggleLandscapeFillMode,
  onManualPanLockChange,
  onScreenLockChange,
  onNavigateClip,
  onAutoAdvance,
  onClose,
  onOpenFullMovie,
  onWishlistChanged,
  onShowToast,
  onActiveSourceOnlineChange,
}: ShortItemCardProps) {
  const insets = useSafeAreaInsets();
  const [windowStart, setWindowStart] = useState<number>(item.trimmedBaseSec ?? item.startSec);
  const [windowEnd, setWindowEnd] = useState<number>(
    item.trimmedBaseSec !== undefined && item.trimmedDurationSec
      ? item.trimmedBaseSec + item.trimmedDurationSec
      : item.endSec
  );
  const windowStartRef = useRef<number>(item.trimmedBaseSec ?? item.startSec);
  const windowEndRef = useRef<number>(
    item.trimmedBaseSec !== undefined && item.trimmedDurationSec
      ? item.trimmedBaseSec + item.trimmedDurationSec
      : item.endSec
  );
  const windowValidatedRef = useRef<boolean>(false);

  const [currentTime, setCurrentTime] = useState<number>(item.trimmedBaseSec ?? item.startSec);
  const currentTimeRef = useRef<number>(item.trimmedBaseSec ?? item.startSec);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isBuffering, setIsBuffering] = useState<boolean>(true);
  const [firstFrameReady, setFirstFrameReady] = useState<boolean>(false);
  const [posterVeilVisible, setPosterVeilVisible] = useState<boolean>(true);
  const posterVeilOpacity = useRef(new Animated.Value(1)).current;
  const [userPaused, setUserPaused] = useState<boolean>(false);
  const [aiReadyAfterPlay, setAiReadyAfterPlay] = useState<boolean>(false);
  const [isCardFeedScrolling, setIsCardFeedScrolling] = useState<boolean>(false);
  const userPausedRef = useRef<boolean>(false);
  const autoAdvancedRef = useRef<boolean>(false);
  const initialSeekDoneRef = useRef<boolean>(false);

  const [cues, setCues] = useState<ShortSubtitleCue[]>([]);
  const cuesOwnerIdRef = useRef<string>(item.id);
  const subLoadSeqRef = useRef<number>(0);
  const [resolvedSubMeta, setResolvedSubMeta] = useState<{
    isOnline: boolean;
    localSubVnUri?: string;
    localSubEnUri?: string;
  }>(() => ({
    isOnline: !(item.localVideoUri && item.isPreTrimmedClip),
    localSubVnUri: item.localSubVnUri,
    localSubEnUri: item.localSubEnUri,
  }));
  const prevItemIdRef = useRef<string>(item.id);
  const [wishlistBusy, setWishlistBusy] = useState<boolean>(false);
  const [inWishlist, setInWishlist] = useState<boolean>(item.inWishlist);
  const [posterFailed, setPosterFailed] = useState<boolean>(false);

  // Landscape full-player interactive states (matching iOS PlayerModal HUD)
  const [playbackRate, setPlaybackRate] = useState<number>(1.0);
  const [contrastEnhance, setContrastEnhance] = useState<boolean>(false);
  const [speedMenuOpen, setSpeedMenuOpen] = useState<boolean>(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState<boolean>(false);
  const [isScreenLocked, setIsScreenLocked] = useState<boolean>(false);
  const [lockHintVisible, setLockHintVisible] = useState<boolean>(false);
  const lockHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Subtitle popup state
  const [subPopupVisible, setSubPopupVisible] = useState<boolean>(false);
  const [subChecking, setSubChecking] = useState<boolean>(false);
  const [subAvail, setSubAvail] = useState<ShortSubtitleAvailability>(() =>
    getCachedSubtitleAvailability(item.fileKey)
  );

  // Landscape HUD & scrubber state (shared for portrait interactive seek bar too)
  const [landscapeHudVisible, setLandscapeHudVisible] = useState<boolean>(true);
  const [isScrubbing, setIsScrubbing] = useState<boolean>(false);
  const isScrubbingRef = useRef<boolean>(false);
  const [scrubPreviewSec, setScrubPreviewSec] = useState<number>(item.startSec);
  const scrubTrackWidthRef = useRef<number>(1);
  const landscapeHudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Portrait 360-style horizontal pan & AI Gimbal state
  const videoWidth = useMemo(
    () => (isLandscape ? itemWidth : Math.max(itemWidth, itemHeight * (16 / 9))),
    [isLandscape, itemWidth, itemHeight]
  );
  const seamGradHeight = useMemo(
    () => Math.max(110, Math.round(itemHeight * 0.28)),
    [itemHeight]
  );
  const seamOpacity = useMemo(() => {
    const safeH = Math.max(120, itemHeight);
    const pageY = index * safeH;
    const edgeRamp = Math.min(64, Math.max(20, Math.round(safeH * 0.09)));
    return scrollY.interpolate({
      inputRange: [
        pageY - safeH,
        pageY - edgeRamp,
        pageY - 2,
        pageY,
        pageY + 2,
        pageY + edgeRamp,
        pageY + safeH,
      ],
      outputRange: [1, 1, 0, 0, 0, 1, 1],
      extrapolate: 'clamp',
    });
  }, [scrollY, index, itemHeight]);
  const maxPanX = useMemo(
    () => (isLandscape ? 0 : Math.max(0, (videoWidth - itemWidth) / 2)),
    [isLandscape, videoWidth, itemWidth]
  );

  const panX = useRef(new Animated.Value(0)).current;
  const panValRef = useRef<number>(0);
  const aiSmoothedPanRef = useRef<number>(0);
  const panStartOffsetRef = useRef<number>(0);
  const [isManualPanned, setIsManualPanned] = useState<boolean>(false);
  const isManualPannedRef = useRef<boolean>(false);
  isManualPannedRef.current = isManualPanned;
  const [aiFaceLocked, setAiFaceLocked] = useState<boolean>(false);
  const [aiMoveDir, setAiMoveDir] = useState<'idle' | 'left' | 'right'>('idle');
  const aiMoveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showAiInPill = aiGimbalEnabled && !isManualPanned;
  const isAiControlling = isActive && showAiInPill && (aiFaceLocked || aiMoveDir !== 'idle');
  const isAiActivelyPanning = isActive && showAiInPill && aiMoveDir !== 'idle';

  const itemWidthRef = useRef<number>(itemWidth);
  itemWidthRef.current = itemWidth;
  const itemHeightRef = useRef<number>(itemHeight);
  itemHeightRef.current = itemHeight;
  const videoWidthRef = useRef<number>(videoWidth);
  videoWidthRef.current = videoWidth;
  const maxPanXRef = useRef<number>(maxPanX);
  maxPanXRef.current = maxPanX;
  const isLandscapeRef = useRef<boolean>(isLandscape);
  isLandscapeRef.current = isLandscape;
  const isActiveRef = useRef<boolean>(isActive);
  isActiveRef.current = isActive;

  // Pulse notification counter for the fixed portrait lock banner when trying to swipe vertically while panned
  const [lockPulseTick, setLockPulseTick] = useState<number>(0);
  const lastLockAlertMsRef = useRef<number>(0);

  // Center play/pause & recenter feedback icon animation
  const [centerFeedbackIcon, setCenterFeedbackIcon] = useState<
    'play' | 'pause' | 'scan-outline' | null
  >(null);
  const centerFeedbackOpacity = useRef(new Animated.Value(0)).current;
  const centerFeedbackScale = useRef(new Animated.Value(0.75)).current;

  // Single vs double tap handling
  const lastTapTimeRef = useRef<number>(0);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Sync wishlist prop updates across duplicate clips of the same movie
  useEffect(() => {
    setInWishlist(item.inWishlist);
  }, [item.inWishlist]);

  // Reset per-clip state strictly if item.id changes on a reused card
  useEffect(() => {
    if (prevItemIdRef.current === item.id) return;
    prevItemIdRef.current = item.id;
    cuesOwnerIdRef.current = item.id;
    subLoadSeqRef.current += 1;
    setCues([]);
    const baseStart = item.trimmedBaseSec ?? item.startSec;
    const baseEnd =
      item.trimmedBaseSec !== undefined && item.trimmedDurationSec
        ? item.trimmedBaseSec + item.trimmedDurationSec
        : item.endSec;
    windowStartRef.current = baseStart;
    windowEndRef.current = baseEnd;
    windowValidatedRef.current = false;
    initialSeekDoneRef.current = false;
    currentTimeRef.current = baseStart;
    setWindowStart(baseStart);
    setWindowEnd(baseEnd);
    setCurrentTime(baseStart);
    setFirstFrameReady(false);
    setPosterVeilVisible(true);
    posterVeilOpacity.setValue(1);
    setPosterFailed(false);
    setResolvedSubMeta({
      isOnline: !(item.localVideoUri && item.isPreTrimmedClip),
      localSubVnUri: item.localSubVnUri,
      localSubEnUri: item.localSubEnUri,
    });
  }, [item]);

  // Subscribe to feed scroll ONLY for active card so scrolling never triggers FlatList re-renders
  useEffect(() => {
    if (!isActive) {
      setIsCardFeedScrolling(false);
      return;
    }
    return subscribeFeedScrolling((scrolling) => {
      setIsCardFeedScrolling(scrolling);
    });
  }, [isActive, subscribeFeedScrolling]);

  // Animate blurred poster veil smoothly away once video renders its first frame at target time
  useEffect(() => {
    if (!shouldMountPlayer || !firstFrameReady) {
      posterVeilOpacity.stopAnimation();
      posterVeilOpacity.setValue(1);
      setPosterVeilVisible(true);
      return;
    }
    posterVeilOpacity.stopAnimation();
    Animated.timing(posterVeilOpacity, {
      toValue: 0,
      duration: 180,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) {
        setPosterVeilVisible(false);
      }
    });
  }, [shouldMountPlayer, firstFrameReady, posterVeilOpacity]);

  // Reset manual pan & popups/screen-lock cleanly when leaving active card or changing orientation
  useEffect(() => {
    if (!isActive || !isLandscape) {
      setSpeedMenuOpen(false);
      setMoreMenuOpen(false);
      setIsScreenLocked(false);
      setLockHintVisible(false);
      if (lockHintTimerRef.current) {
        clearTimeout(lockHintTimerRef.current);
        lockHintTimerRef.current = null;
      }
      if (isActive) {
        onScreenLockChange(false);
      }
    }
    if (!isActive || isLandscape) {
      setSubPopupVisible(false);
      if (isManualPannedRef.current) {
        isManualPannedRef.current = false;
        setIsManualPanned(false);
        if (isActive) {
          onManualPanLockChange(false);
        }
      }
      setAiFaceLocked(false);
      setAiMoveDir('idle');
      if (aiMoveTimerRef.current) {
        clearTimeout(aiMoveTimerRef.current);
        aiMoveTimerRef.current = null;
      }
      panX.stopAnimation();
      panX.setValue(0);
      panValRef.current = 0;
      aiSmoothedPanRef.current = 0;
    }
  }, [isActive, isLandscape, itemWidth, itemHeight, panX, onManualPanLockChange, onScreenLockChange]);

  // Notify parent FlatList scroll lock state when active card's manual pan or landscape touch-lock changes
  useEffect(() => {
    if (isActive) {
      onManualPanLockChange(!isLandscape && isManualPanned);
    }
  }, [isActive, isLandscape, isManualPanned, onManualPanLockChange]);

  useEffect(() => {
    if (isActive) {
      onScreenLockChange(isLandscape && isScreenLocked);
    }
  }, [isActive, isLandscape, isScreenLocked, onScreenLockChange]);

  // Track Animated.Value for panValRef
  useEffect(() => {
    const id = panX.addListener(({ value }) => {
      panValRef.current = value;
    });
    return () => {
      panX.removeListener(id);
    };
  }, [panX]);

  // Pre-probe subtitle availability quietly after card settles (deferred to keep swipe transitions light)
  useEffect(() => {
    if (!isActive) return;
    let cancelled = false;
    const cached = getCachedSubtitleAvailability(item.fileKey);
    setSubAvail(cached);
    if (!cached.checkedVn || !cached.checkedEn) {
      const timer = setTimeout(() => {
        probeShortSubtitlesAvailability(item)
          .then((res) => {
            if (!cancelled) setSubAvail(res);
          })
          .catch(() => {});
      }, 220);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }
    return () => {
      cancelled = true;
    };
  }, [isActive, item]);

  const pulseLockBanner = useCallback(() => {
    const now = Date.now();
    if (now - lastLockAlertMsRef.current < 450) return;
    lastLockAlertMsRef.current = now;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    setLockPulseTick((c) => c + 1);
  }, []);

  const triggerCenterFeedback = useCallback(
    (icon: 'play' | 'pause' | 'scan-outline') => {
      setCenterFeedbackIcon(icon);
      centerFeedbackOpacity.stopAnimation();
      centerFeedbackScale.stopAnimation();
      centerFeedbackOpacity.setValue(0.95);
      centerFeedbackScale.setValue(0.78);
      Animated.parallel([
        Animated.spring(centerFeedbackScale, {
          toValue: 1.08,
          stiffness: 240,
          damping: 16,
          useNativeDriver: true,
        }),
        Animated.sequence([
          Animated.delay(340),
          Animated.timing(centerFeedbackOpacity, {
            toValue: 0,
            duration: 240,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
        ]),
      ]).start(({ finished }) => {
        if (finished) setCenterFeedbackIcon(null);
      });
    },
    [centerFeedbackOpacity, centerFeedbackScale]
  );

  const recenterPan = useCallback(
    (withFeedback = true) => {
      panX.stopAnimation();
      Animated.spring(panX, {
        toValue: 0,
        stiffness: 210,
        damping: 20,
        useNativeDriver: true,
      }).start();
      panValRef.current = 0;
      aiSmoothedPanRef.current = 0;
      isManualPannedRef.current = false;
      setIsManualPanned(false);
      onManualPanLockChange(false);
      if (withFeedback) {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        triggerCenterFeedback('scan-outline');
      }
    },
    [panX, triggerCenterFeedback, onManualPanLockChange]
  );

  // Handle native Apple Vision AI face/speaker/person tracking updates (smooth anti-jump gimbal)
  const handleAiFaceTrack = useCallback(
    (normalizedFaceX: number, mode?: string, aspect?: number, transition?: string) => {
      if (!isActiveRef.current || isLandscapeRef.current || isManualPannedRef.current) return;
      const limit = maxPanXRef.current;
      const itemH = Math.max(1, itemHeightRef.current);
      const aspectW = aspect && aspect > 0.2 ? itemH * aspect : 0;
      const fullW = Math.max(videoWidthRef.current, aspectW);
      const screenW = Math.max(1, itemWidthRef.current);
      if (limit <= 4 || fullW <= 0) return;

      // normalizedFaceX: 0 = left edge, 0.5 = center, 1 = right edge of original decoded frame
      // desiredPan shifts the zoomed canvas so normalizedFaceX lands dead-center on the portrait screen
      const desiredPan = (0.5 - normalizedFaceX) * fullW;
      const clamped = Math.max(-limit, Math.min(limit, desiredPan));
      const deltaPx = clamped - panValRef.current;
      const absDelta = Math.abs(deltaPx);

      setAiFaceLocked(true);
      void mode;

      const isSwitch = transition === 'switch';
      const isCut = transition === 'cut';

      // Far scene-cut jump (> 50% of portrait screen width): cut instantaneously to target without dizzy panning
      if (absDelta > screenW * 0.5) {
        setAiMoveDir('idle');
        if (aiMoveTimerRef.current) {
          clearTimeout(aiMoveTimerRef.current);
          aiMoveTimerRef.current = null;
        }
        aiSmoothedPanRef.current = clamped;
        panX.stopAnimation();
        panX.setValue(clamped);
        panValRef.current = clamped;
        return;
      }

      if (isSwitch || isCut) {
        aiSmoothedPanRef.current = clamped;
        if (absDelta > 10) {
          setAiMoveDir(deltaPx > 0 ? 'left' : 'right');
          if (aiMoveTimerRef.current) {
            clearTimeout(aiMoveTimerRef.current);
          }
          aiMoveTimerRef.current = setTimeout(() => {
            setAiMoveDir('idle');
            aiMoveTimerRef.current = null;
          }, 950);
        }
        // Smooth in-frame gimbal curve when target switches/re-acquires within viewport:
        // - Speaker switch within same shot: 900ms slow cinematic pan
        // - Moderate cut / re-acquisition: 320ms crisp acquisition
        const duration = isSwitch ? 900 : 320;
        const easing = isSwitch ? Easing.inOut(Easing.cubic) : Easing.out(Easing.cubic);
        Animated.timing(panX, {
          toValue: clamped,
          duration,
          easing,
          useNativeDriver: true,
        }).start();
        return;
      }

      // Continuous tracking: apply EMA low-pass smoothing + velocity-preserving critically damped spring
      const prevTarget = aiSmoothedPanRef.current;
      const nextTarget = prevTarget + (clamped - prevTarget) * 0.34;
      aiSmoothedPanRef.current = nextTarget;
      const smoothDelta = nextTarget - panValRef.current;
      if (Math.abs(smoothDelta) <= 2.5) {
        return;
      }

      if (Math.abs(smoothDelta) > 12) {
        setAiMoveDir(smoothDelta > 0 ? 'left' : 'right');
        if (aiMoveTimerRef.current) {
          clearTimeout(aiMoveTimerRef.current);
        }
        aiMoveTimerRef.current = setTimeout(() => {
          setAiMoveDir('idle');
          aiMoveTimerRef.current = null;
        }, 950);
      }

      Animated.spring(panX, {
        toValue: nextTarget,
        stiffness: 42,
        damping: 14,
        mass: 1,
        overshootClamping: true,
        restDisplacementThreshold: 0.5,
        restSpeedThreshold: 0.5,
        useNativeDriver: true,
      }).start();
    },
    [panX]
  );

  // When AI Gimbal is toggled OFF while not manually panned, smoothly return to center
  useEffect(() => {
    if (!aiGimbalEnabled && !isManualPanned && !isLandscape) {
      setAiFaceLocked(false);
      setAiMoveDir('idle');
      if (aiMoveTimerRef.current) {
        clearTimeout(aiMoveTimerRef.current);
        aiMoveTimerRef.current = null;
      }
      Animated.spring(panX, {
        toValue: 0,
        stiffness: 180,
        damping: 22,
        useNativeDriver: true,
      }).start();
    }
  }, [aiGimbalEnabled, isManualPanned, isLandscape, panX]);

  // Horizontal PanResponder:
  // - Captures horizontal pan in portrait
  // - When manually panned off-center, vertical swipe attempts alert the user to recenter first
  const panGestureModeRef = useRef<'none' | 'horizontal' | 'blocked_vertical'>('none');
  const horizontalPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_evt, gs) => {
        if (isLandscapeRef.current || maxPanXRef.current <= 4) return false;
        if (Math.abs(gs.dx) > Math.abs(gs.dy) && Math.abs(gs.dx) > 8) {
          panGestureModeRef.current = 'horizontal';
          return true;
        }
        if (
          isManualPannedRef.current &&
          Math.abs(gs.dy) > Math.abs(gs.dx) * 1.1 &&
          Math.abs(gs.dy) > 14
        ) {
          panGestureModeRef.current = 'blocked_vertical';
          return true;
        }
        return false;
      },
      onMoveShouldSetPanResponderCapture: (_evt, gs) => {
        if (isLandscapeRef.current || maxPanXRef.current <= 4) return false;
        if (Math.abs(gs.dx) > Math.abs(gs.dy) * 1.25 && Math.abs(gs.dx) > 10) {
          panGestureModeRef.current = 'horizontal';
          return true;
        }
        if (
          isManualPannedRef.current &&
          Math.abs(gs.dy) > Math.abs(gs.dx) * 1.2 &&
          Math.abs(gs.dy) > 16
        ) {
          panGestureModeRef.current = 'blocked_vertical';
          return true;
        }
        return false;
      },
      onPanResponderGrant: () => {
        if (panGestureModeRef.current === 'blocked_vertical') {
          pulseLockBanner();
          return;
        }
        panX.stopAnimation();
        panStartOffsetRef.current = panValRef.current;
      },
      onPanResponderMove: (_evt, gs) => {
        if (panGestureModeRef.current === 'blocked_vertical') {
          return;
        }
        const limit = maxPanXRef.current;
        const raw = panStartOffsetRef.current + gs.dx;
        const clamped = Math.max(-limit, Math.min(limit, raw));
        panX.setValue(clamped);
        panValRef.current = clamped;
      },
      onPanResponderRelease: (_evt, gs) => {
        if (panGestureModeRef.current === 'blocked_vertical') {
          panGestureModeRef.current = 'none';
          return;
        }
        panGestureModeRef.current = 'none';
        const limit = maxPanXRef.current;
        const projected = panValRef.current + gs.vx * 110;
        const clamped = Math.max(-limit, Math.min(limit, projected));
        Animated.spring(panX, {
          toValue: clamped,
          stiffness: 180,
          damping: 22,
          mass: 0.9,
          useNativeDriver: true,
        }).start();
        const offCenter = Math.abs(clamped) > 14;
        isManualPannedRef.current = offCenter;
        setIsManualPanned(offCenter);
        if (offCenter) {
          setAiFaceLocked(false);
        }
      },
      onPanResponderTerminate: () => {
        if (panGestureModeRef.current === 'blocked_vertical') {
          panGestureModeRef.current = 'none';
          return;
        }
        panGestureModeRef.current = 'none';
        const limit = maxPanXRef.current;
        const clamped = Math.max(-limit, Math.min(limit, panValRef.current));
        Animated.spring(panX, {
          toValue: clamped,
          stiffness: 180,
          damping: 22,
          useNativeDriver: true,
        }).start();
        const offCenter = Math.abs(clamped) > 14;
        isManualPannedRef.current = offCenter;
        setIsManualPanned(offCenter);
      },
    })
  ).current;

  // Load subtitles when mounted and subLang !== 'off'
  useEffect(() => {
    let cancelled = false;
    const mySeq = ++subLoadSeqRef.current;
    if (!shouldMountPlayer || subLang === 'off') {
      cuesOwnerIdRef.current = item.id;
      setCues([]);
      return;
    }
    const itemForSub: ShortClipItem = {
      ...item,
      localSubVnUri: resolvedSubMeta.localSubVnUri || item.localSubVnUri,
      localSubEnUri: resolvedSubMeta.localSubEnUri || item.localSubEnUri,
      startSec: windowStart,
      endSec: windowEnd,
    };
    loadShortSubtitles(itemForSub, subLang)
      .then((loaded) => {
        if (cancelled || subLoadSeqRef.current !== mySeq) return;
        cuesOwnerIdRef.current = item.id;
        setCues(loaded || []);
      })
      .catch(() => {
        if (cancelled || subLoadSeqRef.current !== mySeq) return;
        cuesOwnerIdRef.current = item.id;
        setCues([]);
      });
    return () => {
      cancelled = true;
    };
  }, [
    shouldMountPlayer,
    subLang,
    item,
    windowStart,
    windowEnd,
    resolvedSubMeta.localSubVnUri,
    resolvedSubMeta.localSubEnUri,
  ]);

  // Landscape HUD auto-hide timer
  const speedMenuOpenRef = useRef<boolean>(false);
  speedMenuOpenRef.current = speedMenuOpen;
  const moreMenuOpenRef = useRef<boolean>(false);
  moreMenuOpenRef.current = moreMenuOpen;
  const subPopupVisibleRef = useRef<boolean>(false);
  subPopupVisibleRef.current = subPopupVisible;

  const scheduleLandscapeHudHide = useCallback((delayMs: number = LANDSCAPE_HUD_HIDE_MS) => {
    if (landscapeHudTimerRef.current) {
      clearTimeout(landscapeHudTimerRef.current);
      landscapeHudTimerRef.current = null;
    }
    if (!isLandscapeRef.current) return;
    landscapeHudTimerRef.current = setTimeout(() => {
      if (
        !isScrubbingRef.current &&
        !userPausedRef.current &&
        !speedMenuOpenRef.current &&
        !moreMenuOpenRef.current &&
        !subPopupVisibleRef.current
      ) {
        setLandscapeHudVisible(false);
      }
    }, delayMs);
  }, []);

  const showLockHintWithTimer = useCallback((durationMs = 3500) => {
    setLockHintVisible(true);
    if (lockHintTimerRef.current) {
      clearTimeout(lockHintTimerRef.current);
      lockHintTimerRef.current = null;
    }
    lockHintTimerRef.current = setTimeout(() => {
      setLockHintVisible(false);
      lockHintTimerRef.current = null;
    }, durationMs);
  }, []);

  useEffect(() => {
    if (isLandscape) {
      setLandscapeHudVisible(true);
      scheduleLandscapeHudHide();
    } else if (landscapeHudTimerRef.current) {
      clearTimeout(landscapeHudTimerRef.current);
      landscapeHudTimerRef.current = null;
    }
    return () => {
      if (landscapeHudTimerRef.current) {
        clearTimeout(landscapeHudTimerRef.current);
        landscapeHudTimerRef.current = null;
      }
    };
  }, [isLandscape, scheduleLandscapeHudHide]);

  // Cleanup tap, lock & AI timers on unmount
  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      if (aiMoveTimerRef.current) {
        clearTimeout(aiMoveTimerRef.current);
        aiMoveTimerRef.current = null;
      }
      if (lockHintTimerRef.current) {
        clearTimeout(lockHintTimerRef.current);
        lockHintTimerRef.current = null;
      }
    };
  }, []);

  const activeSubtitle = useMemo(() => {
    if (!isActive || subLang === 'off') return '';
    if (cuesOwnerIdRef.current !== item.id) return '';
    return findActiveSubtitleText(cues, isScrubbing ? scrubPreviewSec : currentTime);
  }, [isActive, subLang, cues, item.id, isScrubbing, scrubPreviewSec, currentTime]);

  const handleOpenSubPopup = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setSpeedMenuOpen(false);
    setMoreMenuOpen(false);
    setSubPopupVisible((prev) => {
      const next = !prev;
      if (next) {
        const cached = getCachedSubtitleAvailability(item.fileKey);
        setSubAvail(cached);
        if (!cached.checkedVn || !cached.checkedEn) {
          setSubChecking(true);
          probeShortSubtitlesAvailability(item)
            .then((res) => {
              setSubAvail(res);
            })
            .catch(() => {})
            .finally(() => {
              setSubChecking(false);
            });
        }
      }
      return next;
    });
  }, [item]);

  const handleChooseSubLang = useCallback(
    (lang: SubtitleLangMode) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      onSelectSubLang(lang);
      setSubPopupVisible(false);
      if (isLandscapeRef.current) {
        scheduleLandscapeHudHide();
      }
    },
    [onSelectSubLang, scheduleLandscapeHudHide]
  );

  const handleWishlistPress = useCallback(async () => {
    if (item.videosId <= 0) {
      onShowToast('Phim này chưa có trong thư viện chính');
      return;
    }
    if (wishlistBusy) return;
    const prev = inWishlist;
    const optimistic = !prev;
    setInWishlist(optimistic);
    setWishlistBusy(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    try {
      const res = await toggleWishlistApi(item.videosId);
      if (res && typeof res.in_wishlist === 'boolean') {
        setInWishlist(res.in_wishlist);
        onWishlistChanged(item.videosId, res.in_wishlist);
        onShowToast(res.in_wishlist ? 'Đã thêm vào Tủ phim' : 'Đã xóa khỏi Tủ phim');
      } else {
        onWishlistChanged(item.videosId, optimistic);
      }
    } catch {
      setInWishlist(prev);
      onShowToast('Không thể cập nhật Tủ phim lúc này');
    } finally {
      setWishlistBusy(false);
    }
  }, [item.videosId, inWishlist, wishlistBusy, onWishlistChanged, onShowToast]);

  const handleOpenFullPress = useCallback(() => {
    if (item.videosId <= 0) {
      onShowToast('Phim này chưa hỗ trợ mở bản đầy đủ');
      return;
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    onOpenFullMovie(item, currentTimeRef.current);
  }, [item, onOpenFullMovie, onShowToast]);

  // Callback ref to control the mounted player from overlay buttons
  const playerControlRef = useRef<{
    togglePlayPause: () => void;
    seekTo: (sec: number) => void;
  } | null>(null);

  const handleViewportTap = useCallback(() => {
    if (isLandscape && isScreenLocked) {
      showLockHintWithTimer(3500);
      return;
    }
    if (subPopupVisible || speedMenuOpen || moreMenuOpen) {
      setSubPopupVisible(false);
      setSpeedMenuOpen(false);
      setMoreMenuOpen(false);
      if (isLandscape) scheduleLandscapeHudHide();
      return;
    }

    if (isLandscape) {
      setLandscapeHudVisible((prev) => {
        const next = !prev;
        if (next) scheduleLandscapeHudHide();
        return next;
      });
      return;
    }

    const now = Date.now();
    if (now - lastTapTimeRef.current < DOUBLE_TAP_DELAY_MS) {
      lastTapTimeRef.current = 0;
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      recenterPan(true);
      return;
    }

    lastTapTimeRef.current = now;
    if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
    singleTapTimerRef.current = setTimeout(() => {
      singleTapTimerRef.current = null;
      playerControlRef.current?.togglePlayPause();
    }, DOUBLE_TAP_DELAY_MS);
  }, [
    isLandscape,
    isScreenLocked,
    showLockHintWithTimer,
    subPopupVisible,
    speedMenuOpen,
    moreMenuOpen,
    recenterPan,
    scheduleLandscapeHudHide,
  ]);

  const handleScrubTrackLayout = useCallback((e: LayoutChangeEvent) => {
    scrubTrackWidthRef.current = Math.max(1, e.nativeEvent.layout.width);
  }, []);

  const computeScrubTimeFromX = useCallback((locationX: number) => {
    const w = scrubTrackWidthRef.current;
    const frac = Math.max(0, Math.min(1, locationX / w));
    const start = windowStartRef.current;
    const end = Math.max(start + 1, windowEndRef.current);
    return start + frac * (end - start);
  }, []);

  const handleScrubGrant = useCallback(
    (locationX: number) => {
      isScrubbingRef.current = true;
      setIsScrubbing(true);
      const t = computeScrubTimeFromX(locationX);
      setScrubPreviewSec(t);
      Haptics.selectionAsync().catch(() => {});
      if (landscapeHudTimerRef.current) {
        clearTimeout(landscapeHudTimerRef.current);
        landscapeHudTimerRef.current = null;
      }
    },
    [computeScrubTimeFromX]
  );

  const handleScrubMove = useCallback(
    (locationX: number) => {
      const t = computeScrubTimeFromX(locationX);
      setScrubPreviewSec(t);
    },
    [computeScrubTimeFromX]
  );

  const handleScrubRelease = useCallback(
    (locationX: number) => {
      const t = computeScrubTimeFromX(locationX);
      setScrubPreviewSec(t);
      currentTimeRef.current = t;
      setCurrentTime(t);
      isScrubbingRef.current = false;
      setIsScrubbing(false);
      playerControlRef.current?.seekTo(t);
      scheduleLandscapeHudHide();
    },
    [computeScrubTimeFromX, scheduleLandscapeHudHide]
  );

  const handleRelativeSeek = useCallback(
    (deltaSec: number) => {
      const start = windowStartRef.current;
      const end = Math.max(start + 1, windowEndRef.current);
      const target = Math.max(start, Math.min(end - 0.5, currentTimeRef.current + deltaSec));
      currentTimeRef.current = target;
      setCurrentTime(target);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      playerControlRef.current?.seekTo(target);
      scheduleLandscapeHudHide();
    },
    [scheduleLandscapeHudHide]
  );

  const displayedSec = isScrubbing ? scrubPreviewSec : currentTime;
  const clipSpan = Math.max(1, windowEnd - windowStart);
  const progressRatio = Math.max(0, Math.min(1, (displayedSec - windowStart) / clipSpan));
  const relativeElapsedSec = Math.max(0, Math.min(clipSpan, displayedSec - windowStart));
  const showAvatarImage = Boolean(item.posterUrl && !posterFailed);

  // Register imperative control methods for fixed portrait overlay while active
  useEffect(() => {
    if (!isActive) return;
    activeCardControlRef.current = {
      itemId: item.id,
      seekTo: (targetSec: number) => {
        const start = windowStartRef.current;
        const end = Math.max(start + 1, windowEndRef.current);
        const target = Math.max(start, Math.min(end - 0.5, targetSec));
        currentTimeRef.current = target;
        setCurrentTime(target);
        playerControlRef.current?.seekTo(target);
      },
      recenterPan,
    };
    return () => {
      if (activeCardControlRef.current?.itemId === item.id) {
        activeCardControlRef.current = null;
      }
    };
  }, [isActive, item.id, recenterPan, activeCardControlRef]);

  // Push live telemetry for fixed portrait overlay without re-rendering FlatList
  useEffect(() => {
    if (!isActive) return;
    onActiveTelemetry({
      itemId: item.id,
      displayedSec,
      windowStart,
      windowEnd,
      activeSubtitle,
      isManualPanned,
      lockPulseTick,
      isAiControlling,
      isAiActivelyPanning,
    });
  }, [
    isActive,
    item.id,
    displayedSec,
    windowStart,
    windowEnd,
    activeSubtitle,
    isManualPanned,
    lockPulseTick,
    isAiControlling,
    isAiActivelyPanning,
    onActiveTelemetry,
  ]);

  useEffect(() => {
    if (
      !isActive ||
      !appForegroundActive ||
      isLandscape ||
      isCardFeedScrolling ||
      isBuffering ||
      userPaused ||
      !isPlaying
    ) {
      setAiReadyAfterPlay(false);
      return;
    }
    const timer = setTimeout(() => {
      setAiReadyAfterPlay(true);
    }, 280);
    return () => clearTimeout(timer);
  }, [isActive, appForegroundActive, isLandscape, isCardFeedScrolling, isBuffering, userPaused, isPlaying]);

  const faceTrackActive =
    isActive &&
    appForegroundActive &&
    !isLandscape &&
    aiGimbalEnabled &&
    !isManualPanned &&
    !isCardFeedScrolling &&
    !isBuffering &&
    !userPaused &&
    isPlaying &&
    aiReadyAfterPlay;

  return (
    <View style={[styles.itemPage, { width: itemWidth, height: itemHeight }]}>
      {/* Video Viewport with horizontal 360-style pan & AI Gimbal in portrait */}
      <View
        style={[styles.videoViewport, { width: itemWidth, height: itemHeight }]}
        {...horizontalPanResponder.panHandlers}
      >
        <Pressable style={styles.videoPressFill} onPress={handleViewportTap}>
          <Animated.View
            style={[
              styles.videoCanvas,
              {
                width: videoWidth,
                height: itemHeight,
                transform: [{ translateX: panX }],
              },
            ]}
          >
            {shouldMountPlayer ? (
              <ShortItemPlayerSurface
                item={item}
                index={index}
                isActive={isActive}
                isNextUp={isNextUp}
                isPrevDown={isPrevDown}
                appForegroundActive={appForegroundActive}
                isMuted={isMuted}
                isLandscape={isLandscape}
                landscapeFillMode={landscapeFillMode}
                playbackRate={playbackRate}
                contrastEnhance={isLandscape && contrastEnhance}
                faceTrackingEnabled={faceTrackActive}
                subtitleSpeaking={Boolean(activeSubtitle)}
                onFaceTrack={handleAiFaceTrack}
                windowStartRef={windowStartRef}
                windowEndRef={windowEndRef}
                windowValidatedRef={windowValidatedRef}
                initialSeekDoneRef={initialSeekDoneRef}
                userPausedRef={userPausedRef}
                autoAdvancedRef={autoAdvancedRef}
                isScrubbingRef={isScrubbingRef}
                usedWindowsRef={usedWindowsRef}
                seenKeysRef={seenKeysRef}
                controlRef={playerControlRef}
                onWindowResolved={(s, e) => {
                  windowStartRef.current = s;
                  windowEndRef.current = e;
                  setWindowStart(s);
                  setWindowEnd(e);
                }}
                onTimeUpdate={(t) => {
                  currentTimeRef.current = t;
                  setCurrentTime(t);
                }}
                onPlayingChange={(playing) => setIsPlaying(playing)}
                onBufferingChange={(buffering) => setIsBuffering(buffering)}
                onFirstFrameReadyChange={(ready) => setFirstFrameReady(ready)}
                onResolvedSourceMeta={(meta) => {
                  setResolvedSubMeta((prev) =>
                    prev.isOnline === meta.isOnline &&
                    prev.localSubVnUri === meta.localSubVnUri &&
                    prev.localSubEnUri === meta.localSubEnUri
                      ? prev
                      : {
                          isOnline: meta.isOnline,
                          localSubVnUri: meta.localSubVnUri,
                          localSubEnUri: meta.localSubEnUri,
                        }
                  );
                  if (isActiveRef.current) {
                    onActiveSourceOnlineChange(item.id, meta.isOnline);
                  }
                }}
                onUserPausedChange={(paused, silent) => {
                  userPausedRef.current = paused;
                  setUserPaused(paused);
                  if (!silent) {
                    triggerCenterFeedback(paused ? 'pause' : 'play');
                  }
                }}
                onAutoAdvance={onAutoAdvance}
              />
            ) : null}

            {/* Blurred poster veil keeps transitions smooth & eliminates black flashes before first seeked frame renders */}
            {!shouldMountPlayer || posterVeilVisible ? (
              <Animated.View
                pointerEvents="none"
                style={[
                  StyleSheet.absoluteFill,
                  { opacity: shouldMountPlayer ? posterVeilOpacity : 1 },
                ]}
              >
                {item.posterUrl ? (
                  <CachedImage
                    source={{ uri: item.posterUrl }}
                    cacheKey={item.videosId > 0 ? `shorts_poster:${item.videosId}` : undefined}
                    style={StyleSheet.absoluteFill}
                    resizeMode="cover"
                    blurRadius={12}
                  />
                ) : (
                  <View style={[StyleSheet.absoluteFill, { backgroundColor: '#000000' }]} />
                )}
                <View
                  pointerEvents="none"
                  style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0, 0, 0, 0.28)' }]}
                />
              </Animated.View>
            ) : null}
          </Animated.View>
        </Pressable>
      </View>

      {/* Seam-blending top & bottom linear gradients shown strictly while dragging/scrolling between clips */}
      {index > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.seamTopGrad, { height: seamGradHeight, opacity: seamOpacity }]}
        >
          <LinearGradient
            colors={[
              'rgba(0, 0, 0, 1)',
              'rgba(0, 0, 0, 0.96)',
              'rgba(0, 0, 0, 0.72)',
              'rgba(0, 0, 0, 0.34)',
              'rgba(0, 0, 0, 0.1)',
              'rgba(0, 0, 0, 0)',
            ]}
            locations={[0, 0.22, 0.48, 0.72, 0.88, 1]}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      ) : null}
      {index < totalCount - 1 ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.seamBottomGrad, { height: seamGradHeight, opacity: seamOpacity }]}
        >
          <LinearGradient
            colors={[
              'rgba(0, 0, 0, 0)',
              'rgba(0, 0, 0, 0.1)',
              'rgba(0, 0, 0, 0.34)',
              'rgba(0, 0, 0, 0.72)',
              'rgba(0, 0, 0, 0.96)',
              'rgba(0, 0, 0, 1)',
            ]}
            locations={[0, 0.12, 0.28, 0.52, 0.78, 1]}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      ) : null}

      {/* Buffering Skeleton Play Indicator (matching iOS PlayerModal) */}
      {isActive && isBuffering && !userPaused && (!isLandscape || !landscapeHudVisible) ? (
        <View pointerEvents="none" style={styles.centerOverlay}>
          <ShortsBufferingSkeletonButton />
        </View>
      ) : null}

      {/* Center Play / Pause / Recenter Feedback */}
      {centerFeedbackIcon ? (
        <View pointerEvents="none" style={styles.centerOverlay}>
          <Animated.View
            style={{
              opacity: centerFeedbackOpacity,
              transform: [{ scale: centerFeedbackScale }],
            }}
          >
            <ShortsGlass radius={40} style={styles.centerFeedbackGlass} contentStyle={styles.centeredFill}>
              <Ionicons name={centerFeedbackIcon} size={32} color="#FFFFFF" />
            </ShortsGlass>
          </Animated.View>
        </View>
      ) : null}

      {/* Paused persistent indicator in portrait */}
      {!isLandscape && isActive && userPaused && !centerFeedbackIcon ? (
        <View pointerEvents="none" style={styles.centerOverlay}>
          <ShortsGlass radius={40} style={styles.pausedGlass} contentStyle={styles.centeredFill}>
            <Ionicons name="play" size={32} color="#FFFFFF" style={{ marginLeft: 3 }} />
          </ShortsGlass>
        </View>
      ) : null}

      {/* ===================== LANDSCAPE FULLSCREEN HUD (Portrait HUD is fixed at feed root) ===================== */}
      {isLandscape ? (
        <>
          {/* Landscape Subtitle (positioned cleanly above bottom controls without overlapping buttons) */}
          {isActive && activeSubtitle && !isScreenLocked ? (
            <View
              pointerEvents="none"
              style={[
                styles.landscapeSubtitleWrap,
                {
                  left: 72,
                  right: 72,
                  bottom: landscapeHudVisible ? 112 : 18,
                },
              ]}
            >
              <ShortsGlass radius={20} style={styles.subtitleGlass} contentStyle={styles.subtitleGlassContent}>
                <Text style={[styles.subtitleText, styles.landscapeSubtitleText]}>{activeSubtitle}</Text>
              </ShortsGlass>
            </View>
          ) : null}

          {landscapeHudVisible && !isScreenLocked ? (
            <View
              pointerEvents="box-none"
              style={[
                styles.lsHudOverlay,
                {
                  paddingLeft: 18,
                  paddingRight: 18,
                  paddingTop: 10,
                  paddingBottom: 14,
                },
              ]}
            >
              <LinearGradient
                pointerEvents="none"
                colors={['rgba(7, 9, 15, 0.72)', 'rgba(7, 9, 15, 0)']}
                style={styles.landscapeTopGrad}
              />
              <LinearGradient
                pointerEvents="none"
                colors={['rgba(7, 9, 15, 0)', 'rgba(7, 9, 15, 0.85)']}
                style={styles.landscapeBottomGrad}
              />

              {(speedMenuOpen || moreMenuOpen) ? (
                <Pressable
                  style={StyleSheet.absoluteFill}
                  onPress={() => {
                    setSpeedMenuOpen(false);
                    setMoreMenuOpen(false);
                    scheduleLandscapeHudHide();
                  }}
                />
              ) : null}

              {/* Top Bar matching PlayerModal Image 2 */}
              <View style={styles.lsTopBarRow} pointerEvents="box-none">
                <View style={styles.lsTopLeftGroup}>
                  <BouncyButton
                    activeOpacity={0.8}
                    pressScale={0.86}
                    onPress={onToggleLandscape}
                    accessibilityLabel="Quay lại màn hình dọc"
                  >
                    <GlassSurface variant="liquid" radius={22} intensity={28} style={styles.lsBackBtn}>
                      <Ionicons name="chevron-back" size={23} color="#FFF" />
                    </GlassSurface>
                  </BouncyButton>

                  <View style={styles.lsTitleMetaWrap}>
                    <Text style={styles.lsHudTitle} numberOfLines={1}>
                      {item.title}
                    </Text>
                    <Text style={styles.lsHudMeta} numberOfLines={1}>
                      {item.isTvSeries && item.episodeLabel ? `${item.episodeLabel} · ` : ''}
                      Đoạn {formatClock(windowStart)} – {formatClock(windowEnd)} · Vuốt dọc để đổi video
                    </Text>
                  </View>
                </View>

                {/* Top-right 3 separated Liquid Glass capsules */}
                <View style={styles.lsTopRightCapsulesRow}>
                  {/* Capsule 1: Bookmark, Audio, Subtitle */}
                  <GlassSurface variant="liquid" radius={40} intensity={28} style={styles.lsTopRightCapsule}>
                    <BouncyButton
                      pressScale={0.86}
                      style={styles.lsTopCapsuleBtn}
                      onPress={() => {
                        void handleWishlistPress();
                        scheduleLandscapeHudHide();
                      }}
                      accessibilityLabel={inWishlist ? 'Xóa khỏi Tủ phim' : 'Lưu vào Tủ phim'}
                    >
                      <Ionicons
                        name={inWishlist ? 'bookmark' : 'bookmark-outline'}
                        size={20}
                        color={inWishlist ? COLORS.accent : '#FFF'}
                      />
                    </BouncyButton>

                    <BouncyButton
                      pressScale={0.86}
                      style={styles.lsTopCapsuleBtn}
                      onPress={() => {
                        onToggleMute();
                        scheduleLandscapeHudHide();
                      }}
                      accessibilityLabel={isMuted ? 'Bật âm thanh' : 'Tắt tiếng'}
                    >
                      <Feather
                        name={isMuted ? 'volume-x' : 'volume-2'}
                        size={20}
                        color={isMuted ? '#FF453A' : '#FFF'}
                      />
                    </BouncyButton>

                    <BouncyButton
                      pressScale={0.86}
                      style={styles.lsTopCapsuleBtn}
                      onPress={() => {
                        handleOpenSubPopup();
                        scheduleLandscapeHudHide(6000);
                      }}
                      accessibilityLabel="Chọn phụ đề"
                    >
                      <JwSubtitleIcon size={21} color={subLang === 'off' ? COLORS.muted : '#FFF'} />
                    </BouncyButton>
                  </GlassSurface>

                  {/* Capsule 2: Open Full Movie & Return Portrait */}
                  <GlassSurface variant="liquid" radius={40} intensity={28} style={styles.lsTopRightCapsule}>
                    <BouncyButton
                      pressScale={0.86}
                      style={styles.lsTopCapsuleBtn}
                      onPress={handleOpenFullPress}
                      accessibilityLabel="Xem bản đầy đủ"
                    >
                      <Feather name="external-link" size={19} color="#FFF" />
                    </BouncyButton>

                    <BouncyButton
                      pressScale={0.86}
                      style={styles.lsTopCapsuleBtn}
                      onPress={onToggleLandscape}
                      accessibilityLabel="Quay lại màn hình dọc"
                    >
                      <Ionicons name="phone-portrait-outline" size={20} color="#FFF" />
                    </BouncyButton>
                  </GlassSurface>

                  {/* Capsule 3: Close Shorts */}
                  <GlassSurface variant="liquid" radius={25} intensity={28} style={styles.lsTopRightSingleCapsule}>
                    <BouncyButton
                      pressScale={0.86}
                      style={styles.lsTopCapsuleBtn}
                      onPress={onClose}
                      accessibilityLabel="Đóng Shorts"
                    >
                      <Ionicons name="close" size={21} color="#FFF" />
                    </BouncyButton>
                  </GlassSurface>
                </View>
              </View>

              {/* Right-Edge Vertical Liquid Glass Capsule (Prev, Next, Fill Mode) */}
              <GlassSurface
                variant="liquid"
                radius={40}
                intensity={28}
                style={[styles.lsRightSideCapsule, { right: 18 }]}
              >
                <BouncyButton
                  pressScale={0.86}
                  style={styles.lsSideBtn}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    onNavigateClip(-1);
                    scheduleLandscapeHudHide();
                  }}
                  accessibilityLabel="Video trước"
                >
                  <Ionicons
                    name="chevron-up"
                    size={21}
                    color={index > 0 ? '#FFFFFF' : 'rgba(255, 255, 255, 0.3)'}
                  />
                </BouncyButton>

                <BouncyButton
                  pressScale={0.86}
                  style={styles.lsSideBtn}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    onNavigateClip(1);
                    scheduleLandscapeHudHide();
                  }}
                  accessibilityLabel="Video tiếp theo"
                >
                  <Ionicons
                    name="chevron-down"
                    size={21}
                    color={index < totalCount - 1 ? '#FF3B4E' : 'rgba(255, 255, 255, 0.3)'}
                  />
                </BouncyButton>

                <BouncyButton
                  pressScale={0.86}
                  style={styles.lsSideBtn}
                  onPress={() => {
                    onToggleLandscapeFillMode();
                    scheduleLandscapeHudHide();
                  }}
                  accessibilityLabel="Chuyển chế độ tràn viền"
                >
                  <Ionicons
                    name={landscapeFillMode === 'cover' ? 'contract-outline' : 'scan-outline'}
                    size={19}
                    color={landscapeFillMode === 'cover' ? '#FF3B4E' : '#FFFFFF'}
                  />
                </BouncyButton>
              </GlassSurface>

              {/* Center Playback Controls (centered identically to PlayerModal) */}
              <View pointerEvents="box-none" style={styles.lsCenterControlsRow}>
                <CenterSeekButton direction="backward" onPress={() => handleRelativeSeek(-10)} />

                <BouncyButton
                  activeOpacity={0.8}
                  pressScale={0.86}
                  onPress={() => {
                    playerControlRef.current?.togglePlayPause();
                    scheduleLandscapeHudHide();
                  }}
                  accessibilityLabel={isPlaying ? 'Tạm dừng' : 'Phát'}
                >
                  {isBuffering && !userPaused && !isPlaying ? (
                    <ShortsBufferingSkeletonButton />
                  ) : (
                    <GlassSurface variant="liquid" radius={26} intensity={26} style={styles.lsCenterPlayBox}>
                      <Ionicons
                        name={isPlaying && !userPaused ? 'pause' : 'play'}
                        size={40}
                        color="#FFF"
                        style={isPlaying && !userPaused ? undefined : { marginLeft: 3 }}
                      />
                    </GlassSurface>
                  )}
                </BouncyButton>

                <CenterSeekButton direction="forward" onPress={() => handleRelativeSeek(10)} />
              </View>

              {/* Bottom Controls Block matching Image 2 */}
              <View style={styles.lsBottomBlock} pointerEvents="box-none">
                {/* Time Readout Row directly above scrub bar */}
                <View style={styles.lsTimeRow}>
                  <Text style={styles.lsTimeReadout}>
                    {formatClock(relativeElapsedSec)} / {formatClock(clipSpan)}
                  </Text>
                  <Text style={styles.lsSegmentReadout}>
                    Mốc phim: {formatClock(displayedSec)} / {formatClock(windowEnd)}
                    {Math.abs(playbackRate - 1.0) >= 0.01 ? ` · ${playbackRate}x` : ''}
                  </Text>
                </View>

                {/* Red Timeline Scrubber */}
                <View
                  style={styles.lsScrubberHit}
                  onLayout={handleScrubTrackLayout}
                  onStartShouldSetResponder={() => true}
                  onMoveShouldSetResponder={() => true}
                  onResponderTerminationRequest={() => false}
                  onResponderGrant={(e) => handleScrubGrant(e.nativeEvent.locationX)}
                  onResponderMove={(e) => handleScrubMove(e.nativeEvent.locationX)}
                  onResponderRelease={(e) => handleScrubRelease(e.nativeEvent.locationX)}
                >
                  {isScrubbing ? (
                    <View
                      pointerEvents="none"
                      style={[styles.lsScrubTooltipWrap, { left: `${progressRatio * 100}%` }]}
                    >
                      <GlassSurface variant="liquid" radius={16} intensity={28} style={styles.lsScrubTooltip}>
                        <Text style={styles.lsScrubTooltipTxt}>{formatClock(relativeElapsedSec)}</Text>
                      </GlassSurface>
                    </View>
                  ) : null}

                  <View pointerEvents="none" style={[styles.lsScrubberTrack, isScrubbing && { height: 7 }]}>
                    <View style={[styles.lsScrubberFill, { width: `${progressRatio * 100}%` }]} />
                  </View>
                  <View
                    pointerEvents="none"
                    style={[
                      styles.lsScrubberThumb,
                      { left: `${progressRatio * 100}%` },
                      isScrubbing && styles.lsScrubberThumbActive,
                    ]}
                  />
                </View>

                {/* Bottom Action Pills Row */}
                <View style={styles.lsBottomActionsRow} pointerEvents="box-none">
                  <View style={styles.lsBottomLeftRow}>
                    <BouncyButton activeOpacity={0.82} pressScale={0.86} onPress={handleOpenFullPress}>
                      <GlassSurface variant="liquid" radius={40} intensity={28} style={styles.lsAvatarPill}>
                        {showAvatarImage ? (
                          <CachedImage
                            source={{ uri: item.posterUrl }}
                            cacheKey={item.videosId > 0 ? `shorts_poster:${item.videosId}` : undefined}
                            style={styles.lsAvatarThumb}
                            resizeMode="cover"
                            onError={() => setPosterFailed(true)}
                          />
                        ) : (
                          <View style={[styles.lsAvatarThumb, styles.lsAvatarThumbFallback]}>
                            <Ionicons name="film-outline" size={14} color="#FFF" />
                          </View>
                        )}
                        <Text style={styles.lsAvatarPillTxt}>Xem Ngay</Text>
                        <Ionicons name="chevron-forward" size={16} color="#FFF" />
                      </GlassSurface>
                    </BouncyButton>

                    <BouncyButton
                      activeOpacity={0.82}
                      pressScale={0.86}
                      onPress={() => {
                        void handleWishlistPress();
                        scheduleLandscapeHudHide();
                      }}
                    >
                      <GlassSurface variant="liquid" radius={22} intensity={28} style={styles.lsCircleActionBtn}>
                        <Ionicons
                          name={inWishlist ? 'bookmark' : 'bookmark-outline'}
                          size={19}
                          color={inWishlist ? COLORS.accent : '#FFF'}
                        />
                      </GlassSurface>
                    </BouncyButton>

                    <BouncyButton
                      activeOpacity={0.82}
                      pressScale={0.86}
                      onPress={() => {
                        handleOpenSubPopup();
                        scheduleLandscapeHudHide(6000);
                      }}
                    >
                      <GlassSurface variant="liquid" radius={22} intensity={28} style={styles.lsCircleActionBtn}>
                        <JwSubtitleIcon size={18} color={subLang === 'off' ? COLORS.muted : '#FFF'} />
                      </GlassSurface>
                    </BouncyButton>

                    <BouncyButton
                      activeOpacity={0.82}
                      pressScale={0.86}
                      onPress={() => {
                        onToggleMute();
                        scheduleLandscapeHudHide();
                      }}
                    >
                      <GlassSurface variant="liquid" radius={22} intensity={28} style={styles.lsCircleActionBtn}>
                        <Ionicons
                          name={isMuted ? 'volume-mute-outline' : 'volume-high-outline'}
                          size={19}
                          color={isMuted ? '#FF453A' : '#FFF'}
                        />
                      </GlassSurface>
                    </BouncyButton>

                    <BouncyButton
                      activeOpacity={0.82}
                      pressScale={0.86}
                      onPress={() => {
                        Haptics.selectionAsync().catch(() => {});
                        setSpeedMenuOpen(false);
                        setMoreMenuOpen(false);
                        setSubPopupVisible(false);
                        setIsScreenLocked(true);
                        showLockHintWithTimer(3500);
                      }}
                      accessibilityLabel="Khóa màn hình chống chạm nhầm"
                    >
                      <GlassSurface variant="liquid" radius={22} intensity={28} style={styles.lsCircleActionBtn}>
                        <Ionicons name="lock-closed-outline" size={19} color="#FFF" />
                      </GlassSurface>
                    </BouncyButton>
                  </View>

                  <View style={styles.lsBottomRightCluster}>
                    <BouncyButton
                      activeOpacity={0.82}
                      pressScale={0.86}
                      onPress={() => {
                        Haptics.selectionAsync().catch(() => {});
                        setMoreMenuOpen(false);
                        setSubPopupVisible(false);
                        setSpeedMenuOpen((v) => !v);
                        scheduleLandscapeHudHide(6000);
                      }}
                    >
                      <GlassSurface variant="liquid" radius={40} intensity={28} style={styles.lsRightPillBtn}>
                        <Ionicons name="play" size={14} color="#FFF" />
                        <Text style={styles.lsRightPillTxt}>
                          {playbackRate.toFixed(playbackRate % 1 === 0 ? 1 : 2).replace(/\.00$/, '.0')}x
                        </Text>
                      </GlassSurface>
                    </BouncyButton>

                    <BouncyButton
                      activeOpacity={0.82}
                      pressScale={0.86}
                      onPress={() => {
                        Haptics.selectionAsync().catch(() => {});
                        setSpeedMenuOpen(false);
                        setSubPopupVisible(false);
                        setMoreMenuOpen((v) => !v);
                        scheduleLandscapeHudHide(6000);
                      }}
                    >
                      <GlassSurface variant="liquid" radius={40} intensity={28} style={styles.lsRightPillBtn}>
                        <Text style={styles.lsRightPillTxt}>Tùy chọn khác</Text>
                        <Ionicons name="chevron-down" size={15} color="#FFF" />
                      </GlassSurface>
                    </BouncyButton>
                  </View>

                  {/* Speed Popover */}
                  {speedMenuOpen ? (
                    <WaterDropPopupView from="bottom" style={styles.lsSpeedPopoverWrap}>
                      <GlassSurface variant="liquid" radius={30} intensity={34} style={styles.lsSpeedPopover}>
                        {SHORTS_SPEED_OPTIONS.map((rate) => {
                          const active = Math.abs(playbackRate - rate) < 0.01;
                          return (
                            <BouncyButton
                              key={rate}
                              bounciness="gentle"
                              style={[styles.lsPopoverItem, active && styles.lsPopoverItemActive]}
                              onPress={() => {
                                Haptics.selectionAsync().catch(() => {});
                                setPlaybackRate(rate);
                                setSpeedMenuOpen(false);
                                scheduleLandscapeHudHide();
                              }}
                            >
                              <Text style={styles.lsPopoverItemTxt}>
                                {rate.toFixed(rate % 1 === 0 ? 1 : 2).replace(/\.00$/, '.0')}x
                              </Text>
                              {active ? <Ionicons name="checkmark" size={16} color="#FFF" /> : null}
                            </BouncyButton>
                          );
                        })}
                      </GlassSurface>
                    </WaterDropPopupView>
                  ) : null}

                  {/* More Options Popover — Borderless Liquid Glass matching Image 2 */}
                  {moreMenuOpen ? (
                    <WaterDropPopupView from="bottom" style={styles.lsMorePopoverWrap}>
                      <GlassSurface variant="liquid" radius={40} intensity={24} style={styles.lsMorePopover}>
                        <BouncyButton
                          bounciness="gentle"
                          activeOpacity={0.75}
                          style={styles.lsMorePopoverRow}
                          onPress={() => {
                            Haptics.selectionAsync().catch(() => {});
                            setContrastEnhance((prev) => {
                              const next = !prev;
                              onShowToast(next ? 'Đã bật Tăng độ tương phản' : 'Tương phản: Mặc định');
                              return next;
                            });
                            setMoreMenuOpen(false);
                            scheduleLandscapeHudHide();
                          }}
                        >
                          <View style={styles.lsMorePopoverIconBadge}>
                            <Ionicons name="contrast" size={18} color={contrastEnhance ? '#30D158' : '#FFFFFF'} />
                          </View>
                          <Text style={styles.lsMorePopoverText}>Tăng độ tương phản</Text>
                          {contrastEnhance ? <View style={styles.lsMorePopoverActiveDot} /> : null}
                        </BouncyButton>

                        <BouncyButton
                          bounciness="gentle"
                          activeOpacity={0.75}
                          style={styles.lsMorePopoverRow}
                          onPress={() => {
                            onToggleLandscapeFillMode();
                            setMoreMenuOpen(false);
                            scheduleLandscapeHudHide();
                          }}
                        >
                          <View style={styles.lsMorePopoverIconBadge}>
                            <Ionicons
                              name={landscapeFillMode === 'cover' ? 'contract-outline' : 'scan-outline'}
                              size={18}
                              color="#FFFFFF"
                            />
                          </View>
                          <Text style={styles.lsMorePopoverText}>
                            {landscapeFillMode === 'cover' ? 'Về tỷ lệ khung gốc' : 'Phóng to tràn viền'}
                          </Text>
                        </BouncyButton>

                        {item.videosId > 0 ? (
                          <BouncyButton
                            bounciness="gentle"
                            activeOpacity={0.75}
                            style={styles.lsMorePopoverRow}
                            onPress={() => {
                              setMoreMenuOpen(false);
                              handleOpenFullPress();
                            }}
                          >
                            <View style={styles.lsMorePopoverIconBadge}>
                              <Feather name="film" size={18} color="#FFFFFF" />
                            </View>
                            <Text style={styles.lsMorePopoverText}>
                              Xem bản đầy đủ ({formatClock(displayedSec)})
                            </Text>
                          </BouncyButton>
                        ) : null}

                        <BouncyButton
                          bounciness="gentle"
                          activeOpacity={0.75}
                          style={styles.lsMorePopoverRow}
                          onPress={() => {
                            setMoreMenuOpen(false);
                            onToggleLandscape();
                          }}
                        >
                          <View style={styles.lsMorePopoverIconBadge}>
                            <Ionicons name="phone-portrait-outline" size={18} color="#FFFFFF" />
                          </View>
                          <Text style={styles.lsMorePopoverText}>Quay về màn hình dọc</Text>
                        </BouncyButton>

                        <BouncyButton
                          bounciness="gentle"
                          activeOpacity={0.75}
                          style={styles.lsMorePopoverRow}
                          onPress={() => {
                            setMoreMenuOpen(false);
                            onClose();
                          }}
                        >
                          <View style={styles.lsMorePopoverIconBadge}>
                            <Ionicons name="close-circle-outline" size={19} color="#FF453A" />
                          </View>
                          <Text style={styles.lsMorePopoverText}>Đóng Shorts</Text>
                        </BouncyButton>
                      </GlassSurface>
                    </WaterDropPopupView>
                  ) : null}
                </View>
              </View>
            </View>
          ) : null}

          {/* Screen Touch Lock Overlay in Landscape */}
          {isScreenLocked ? (
            <View style={styles.lsScreenLockOverlay}>
              <Pressable
                style={StyleSheet.absoluteFill}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  showLockHintWithTimer(3500);
                }}
              />
              {lockHintVisible ? (
                <View
                  pointerEvents="box-none"
                  style={[styles.lsScreenLockPillWrap, { top: 16 }]}
                >
                  <WaterDropPopupView from="top">
                    <BouncyButton
                      activeOpacity={0.85}
                      pressScale={0.94}
                      onPress={() => {
                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                        setIsScreenLocked(false);
                        setLockHintVisible(false);
                        setLandscapeHudVisible(true);
                        scheduleLandscapeHudHide();
                      }}
                    >
                      <GlassSurface variant="liquid" radius={40} intensity={24} style={styles.lsScreenLockPill}>
                        <View style={styles.lsScreenLockBadge}>
                          <Ionicons name="lock-closed" size={16} color="#FBBF24" />
                        </View>
                        <View style={styles.lsScreenLockTxtCol}>
                          <Text style={styles.lsScreenLockTitle}>Màn hình đang khóa</Text>
                          <Text style={styles.lsScreenLockSub}>Chạm vào đây để mở khóa cảm ứng</Text>
                        </View>
                      </GlassSurface>
                    </BouncyButton>
                  </WaterDropPopupView>
                </View>
              ) : null}
            </View>
          ) : null}
        </>
      ) : null}

      {/* ===================== SUBTITLE PICKER POPUP (LANDSCAPE) ===================== */}
      {isLandscape && isActive && subPopupVisible ? (
        <View style={styles.subPopupBackdrop} pointerEvents="box-none">
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setSubPopupVisible(false)}
          />
          <WaterDropPopupView
            visible={subPopupVisible}
            from="bottom"
            style={[
              styles.subPopupAnchor,
              isLandscape
                ? { right: Math.max(insets.right, 18), bottom: 72 }
                : { right: 80, bottom: Math.max(insets.bottom + 170, 180) },
            ]}
          >
            <ShortsGlass radius={28} style={styles.subPopupCard} contentStyle={styles.subPopupCardContent}>
              <Text style={styles.subPopupHeader}>Chọn phụ đề</Text>

              {subChecking ? (
                <Text style={styles.subPopupEmptyNote}>Đang kiểm tra phụ đề...</Text>
              ) : (
                <>
                  {subAvail.vn ? (
                    <BouncyButton
                      onPress={() => handleChooseSubLang('vn')}
                      style={[
                        styles.subPopupOption,
                        subLang === 'vn' && styles.subPopupOptionActive,
                      ]}
                    >
                      <Text style={styles.subPopupOptionText}>Tiếng Việt</Text>
                      {subLang === 'vn' ? (
                        <Ionicons name="checkmark-circle" size={18} color={COLORS.accent} />
                      ) : null}
                    </BouncyButton>
                  ) : null}

                  {subAvail.en ? (
                    <BouncyButton
                      onPress={() => handleChooseSubLang('en')}
                      style={[
                        styles.subPopupOption,
                        subLang === 'en' && styles.subPopupOptionActive,
                      ]}
                    >
                      <Text style={styles.subPopupOptionText}>Tiếng Anh</Text>
                      {subLang === 'en' ? (
                        <Ionicons name="checkmark-circle" size={18} color={COLORS.accent} />
                      ) : null}
                    </BouncyButton>
                  ) : null}

                  {!subAvail.vn && !subAvail.en ? (
                    <Text style={styles.subPopupEmptyNote}>Video này chưa có phụ đề</Text>
                  ) : null}

                  <BouncyButton
                    onPress={() => handleChooseSubLang('off')}
                    style={[
                      styles.subPopupOption,
                      subLang === 'off' && styles.subPopupOptionActive,
                    ]}
                  >
                    <Text style={styles.subPopupOptionText}>Tắt phụ đề</Text>
                    {subLang === 'off' ? (
                      <Ionicons name="checkmark-circle" size={18} color={COLORS.accent} />
                    ) : null}
                  </BouncyButton>
                </>
              )}
            </ShortsGlass>
          </WaterDropPopupView>
        </View>
      ) : null}
    </View>
  );
});

interface ShortItemPlayerSurfaceProps {
  item: ShortClipItem;
  index: number;
  isActive: boolean;
  isNextUp: boolean;
  isPrevDown: boolean;
  appForegroundActive: boolean;
  isMuted: boolean;
  isLandscape: boolean;
  landscapeFillMode: 'contain' | 'cover';
  playbackRate: number;
  contrastEnhance: boolean;
  faceTrackingEnabled: boolean;
  subtitleSpeaking: boolean;
  onFaceTrack: (normalizedX: number, mode?: string, aspect?: number, transition?: string) => void;
  windowStartRef: React.MutableRefObject<number>;
  windowEndRef: React.MutableRefObject<number>;
  windowValidatedRef: React.MutableRefObject<boolean>;
  initialSeekDoneRef: React.MutableRefObject<boolean>;
  userPausedRef: React.MutableRefObject<boolean>;
  autoAdvancedRef: React.MutableRefObject<boolean>;
  isScrubbingRef: React.MutableRefObject<boolean>;
  usedWindowsRef: React.MutableRefObject<Map<string, Array<{ start: number; end: number }>>>;
  seenKeysRef: React.MutableRefObject<Set<string>>;
  controlRef: React.MutableRefObject<{
    togglePlayPause: () => void;
    seekTo: (sec: number) => void;
  } | null>;
  onWindowResolved: (startSec: number, endSec: number) => void;
  onTimeUpdate: (currentTimeSec: number) => void;
  onPlayingChange: (playing: boolean) => void;
  onBufferingChange: (buffering: boolean) => void;
  onFirstFrameReadyChange: (ready: boolean) => void;
  onResolvedSourceMeta: (meta: {
    isOnline: boolean;
    localSubVnUri?: string;
    localSubEnUri?: string;
    actualStartSec: number;
    durationSec: number;
  }) => void;
  onUserPausedChange: (paused: boolean, silent?: boolean) => void;
  onAutoAdvance: (fromIndex: number) => void;
}

const NativeVideoView = VideoView as React.ComponentType<any>;

function ShortItemPlayerSurface({
  item,
  index,
  isActive,
  isNextUp,
  isPrevDown,
  appForegroundActive,
  isMuted,
  isLandscape,
  landscapeFillMode,
  playbackRate,
  contrastEnhance,
  faceTrackingEnabled,
  subtitleSpeaking,
  onFaceTrack,
  windowStartRef,
  windowEndRef,
  windowValidatedRef,
  initialSeekDoneRef,
  userPausedRef,
  autoAdvancedRef,
  isScrubbingRef,
  usedWindowsRef,
  seenKeysRef,
  controlRef,
  onWindowResolved,
  onTimeUpdate,
  onPlayingChange,
  onBufferingChange,
  onFirstFrameReadyChange,
  onResolvedSourceMeta,
  onUserPausedChange,
  onAutoAdvance,
}: ShortItemPlayerSurfaceProps) {
  const isActiveRef = useRef<boolean>(isActive);
  isActiveRef.current = isActive;
  const isNextUpRef = useRef<boolean>(isNextUp);
  isNextUpRef.current = isNextUp;
  const isPrevDownRef = useRef<boolean>(isPrevDown);
  isPrevDownRef.current = isPrevDown;
  const shouldWarmupFrame = !isActive && (isNextUp || isPrevDown);
  const shouldWarmupFrameRef = useRef<boolean>(shouldWarmupFrame);
  shouldWarmupFrameRef.current = shouldWarmupFrame;
  const appForegroundActiveRef = useRef<boolean>(appForegroundActive);
  appForegroundActiveRef.current = appForegroundActive;
  const isMutedRef = useRef<boolean>(isMuted);
  isMutedRef.current = isMuted;
  const onWindowResolvedRef = useRef(onWindowResolved);
  onWindowResolvedRef.current = onWindowResolved;
  const onTimeUpdateRef = useRef(onTimeUpdate);
  onTimeUpdateRef.current = onTimeUpdate;
  const onPlayingChangeRef = useRef(onPlayingChange);
  onPlayingChangeRef.current = onPlayingChange;
  const onBufferingChangeRef = useRef(onBufferingChange);
  onBufferingChangeRef.current = onBufferingChange;
  const onFirstFrameReadyChangeRef = useRef(onFirstFrameReadyChange);
  onFirstFrameReadyChangeRef.current = onFirstFrameReadyChange;
  const onResolvedSourceMetaRef = useRef(onResolvedSourceMeta);
  onResolvedSourceMetaRef.current = onResolvedSourceMeta;
  const onUserPausedChangeRef = useRef(onUserPausedChange);
  onUserPausedChangeRef.current = onUserPausedChange;
  const onAutoAdvanceRef = useRef(onAutoAdvance);
  onAutoAdvanceRef.current = onAutoAdvance;

  const directFallbackTriedRef = useRef(false);
  const pendingSeekRef = useRef<{ targetSec: number; expiresAt: number } | null>(null);
  const firstFrameReportedRef = useRef(false);
  const isPrimingRef = useRef(false);
  const hasPrimedKeyRef = useRef<string>('');
  const primeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const primeStaggerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const primePostSeekBaselineRef = useRef<number | null>(null);
  const initialLocalSource = useMemo(() => getPreloadedShortSync(item), [item]);
  const [resolvedSource, setResolvedSource] = useState<ResolvedShortPlaybackSource>(() => {
    if (initialLocalSource) return initialLocalSource;
    return {
      mode: 'remote_full',
      uri: item.videoUrl,
      actualStartSec: item.startSec,
      durationSec: item.clipDurationSec || 60,
    };
  });

  const prevSurfaceItemIdRef = useRef<string>(item.id);
  useEffect(() => {
    const isNewItem = prevSurfaceItemIdRef.current !== item.id;
    prevSurfaceItemIdRef.current = item.id;
    const localSync = getPreloadedShortSync(item);

    if (isNewItem) {
      directFallbackTriedRef.current = false;
      pendingSeekRef.current = null;
      firstFrameReportedRef.current = false;
      isPrimingRef.current = false;
      hasPrimedKeyRef.current = '';
      primePostSeekBaselineRef.current = null;
      if (primeTimerRef.current) {
        clearTimeout(primeTimerRef.current);
        primeTimerRef.current = null;
      }
      if (primeStaggerTimerRef.current) {
        clearTimeout(primeStaggerTimerRef.current);
        primeStaggerTimerRef.current = null;
      }
      onFirstFrameReadyChangeRef.current(false);
      if (localSync) {
        setResolvedSource(localSync);
        return;
      }
      setResolvedSource({
        mode: 'remote_full',
        uri: item.videoUrl,
        actualStartSec: item.startSec,
        durationSec: item.clipDurationSec || 60,
      });
      return;
    }

    // Same clip upgraded in-place to newly completed offline file before playback starts
    if (localSync) {
      setResolvedSource((prev) =>
        prev.mode === localSync.mode && prev.uri === localSync.uri ? prev : localSync
      );
    }
  }, [item]);

  // Tier-2 instant check against balancing.dangvietanh.com/uploads_short/ for active AND next-up clips
  useEffect(() => {
    if ((!isActive && !isNextUp) || resolvedSource.mode !== 'remote_full') return;
    let cancelled = false;
    checkServerTrimmedShortFast(item, 1200)
      .then((srvRes) => {
        if (!cancelled && srvRes && srvRes.mode === 'server_trimmed') {
          setResolvedSource((prev) => (prev.mode === 'local_trimmed' ? prev : srvRes));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isActive, isNextUp, item, resolvedSource.mode]);

  // Committed source refs only update AFTER AVPlayer actually finishes loading/replacing the source
  const isTrimmedRef = useRef<boolean>(resolvedSource.mode !== 'remote_full');
  const trimmedBaseSecRef = useRef<number>(resolvedSource.actualStartSec);
  const trimmedDurationRef = useRef<number>(resolvedSource.durationSec);
  const sourceGenRef = useRef<number>(1);
  const replacingGenRef = useRef<number>(0);

  useEffect(() => {
    onResolvedSourceMetaRef.current({
      isOnline: resolvedSource.mode !== 'local_trimmed',
      localSubVnUri: resolvedSource.localSubVnUri,
      localSubEnUri: resolvedSource.localSubEnUri,
      actualStartSec: resolvedSource.actualStartSec,
      durationSec: resolvedSource.durationSec,
    });
  }, [resolvedSource]);

  useEffect(() => {
    if (!isActive) return;
    const isNetworkStream = resolvedSource.mode !== 'local_trimmed';
    setShortsOnlineStreamingActive(isNetworkStream);
    return () => {
      setShortsOnlineStreamingActive(false);
    };
  }, [isActive, resolvedSource.mode]);

  const source = useMemo(() => {
    if (resolvedSource.mode === 'local_trimmed') {
      return {
        uri: resolvedSource.uri,
        contentType: 'progressive' as const,
      };
    }
    const localPort = getCachedOfflineMediaServerPort();
    const proxied =
      localPort > 0 && isNativeMp4CodecProxySupported()
        ? buildLocalMp4ProxyUrl(resolvedSource.uri, localPort)
        : null;
    return {
      uri: proxied || resolvedSource.uri,
      contentType: 'progressive' as const,
    };
  }, [resolvedSource]);

  const player = useVideoPlayer(source, (p) => {
    p.timeUpdateEventInterval = 0.1;
    p.keepScreenOnWhilePlaying = true;
    p.staysActiveInBackground = false;
    p.showNowPlayingNotification = false;
    p.loop = false;
    p.muted = true;
    p.volume = 0;
    p.bufferOptions = {
      preferredForwardBufferDuration: 6,
      waitsToMinimizeStalling: false,
    };
  });

  const handlePlayerReadyToPlayRef = useRef<() => void>(() => {});
  const prevSourceKeyRef = useRef<string>(`${resolvedSource.mode}|${source.uri}`);
  const activatedAtRef = useRef<number>(Date.now());
  useEffect(() => {
    const nextKey = `${resolvedSource.mode}|${source.uri}`;
    if (prevSourceKeyRef.current === nextKey) return;
    prevSourceKeyRef.current = nextKey;

    const gen = ++sourceGenRef.current;
    replacingGenRef.current = gen;
    activatedAtRef.current = Date.now();
    initialSeekDoneRef.current = false;
    windowValidatedRef.current = false;
    firstFrameReportedRef.current = false;
    isPrimingRef.current = false;
    hasPrimedKeyRef.current = '';
    primePostSeekBaselineRef.current = null;
    if (primeTimerRef.current) {
      clearTimeout(primeTimerRef.current);
      primeTimerRef.current = null;
    }
    if (primeStaggerTimerRef.current) {
      clearTimeout(primeStaggerTimerRef.current);
      primeStaggerTimerRef.current = null;
    }
    pendingSeekRef.current = null;
    onFirstFrameReadyChangeRef.current(false);

    player
      .replaceAsync(source)
      .then(() => {
        if (sourceGenRef.current !== gen) return;
        replacingGenRef.current = 0;
        isTrimmedRef.current = resolvedSource.mode !== 'remote_full';
        trimmedBaseSecRef.current = resolvedSource.actualStartSec;
        trimmedDurationRef.current = resolvedSource.durationSec;
        if (player.status === 'readyToPlay') {
          handlePlayerReadyToPlayRef.current();
        }
      })
      .catch(() => {
        if (sourceGenRef.current === gen) {
          replacingGenRef.current = 0;
        }
      });
  }, [player, source, resolvedSource]);

  const canPlayNow = useCallback(
    () =>
      isActiveRef.current &&
      appForegroundActiveRef.current &&
      AppState.currentState === 'active' &&
      !userPausedRef.current,
    [userPausedRef]
  );

  const pausePlayerImmediately = useCallback(() => {
    if (primeTimerRef.current) {
      clearTimeout(primeTimerRef.current);
      primeTimerRef.current = null;
    }
    if (primeStaggerTimerRef.current) {
      clearTimeout(primeStaggerTimerRef.current);
      primeStaggerTimerRef.current = null;
    }
    isPrimingRef.current = false;
    primePostSeekBaselineRef.current = null;
    try {
      player.staysActiveInBackground = false;
      player.showNowPlayingNotification = false;
      player.pause();
      player.muted = true;
      player.volume = 0;
    } catch {}
    onPlayingChangeRef.current(false);
    onBufferingChangeRef.current(false);
  }, [player]);

  const markFirstFrameReady = useCallback(() => {
    if (!firstFrameReportedRef.current) {
      firstFrameReportedRef.current = true;
      onFirstFrameReadyChangeRef.current(true);
    }
  }, []);

  const finishMicroPrime = useCallback(
    (pauseAfterPrime: boolean, frameConfirmed: boolean) => {
      if (primeTimerRef.current) {
        clearTimeout(primeTimerRef.current);
        primeTimerRef.current = null;
      }
      if (primeStaggerTimerRef.current) {
        clearTimeout(primeStaggerTimerRef.current);
        primeStaggerTimerRef.current = null;
      }
      if (!isPrimingRef.current) return;
      isPrimingRef.current = false;
      primePostSeekBaselineRef.current = null;
      if (frameConfirmed) {
        hasPrimedKeyRef.current = prevSourceKeyRef.current;
        if (isTrimmedRef.current || !pendingSeekRef.current) {
          markFirstFrameReady();
        }
      }
      if (pauseAfterPrime && !isActiveRef.current) {
        try {
          player.pause();
          player.muted = true;
          player.volume = 0;
        } catch {}
      }
    },
    [player, markFirstFrameReady]
  );

  const executeMicroPrimeNow = useCallback(() => {
    if (
      isActiveRef.current ||
      !shouldWarmupFrameRef.current ||
      !appForegroundActiveRef.current ||
      AppState.currentState !== 'active' ||
      replacingGenRef.current !== 0 ||
      isPrimingRef.current ||
      firstFrameReportedRef.current ||
      hasPrimedKeyRef.current === prevSourceKeyRef.current
    ) {
      return;
    }
    isPrimingRef.current = true;
    primePostSeekBaselineRef.current = null;
    try {
      player.staysActiveInBackground = false;
      player.showNowPlayingNotification = false;
      player.muted = true;
      player.volume = 0;
      player.play();
      if (primeTimerRef.current) {
        clearTimeout(primeTimerRef.current);
      }
      const timeoutMs = isTrimmedRef.current ? LOCAL_PRIME_TIMEOUT_MS : REMOTE_PRIME_TIMEOUT_MS;
      primeTimerRef.current = setTimeout(() => {
        finishMicroPrime(true, false);
      }, timeoutMs);
    } catch {
      isPrimingRef.current = false;
    }
  }, [player, finishMicroPrime]);

  const startMicroPrimeIfEligible = useCallback(() => {
    if (
      isActiveRef.current ||
      !shouldWarmupFrameRef.current ||
      !appForegroundActiveRef.current ||
      AppState.currentState !== 'active' ||
      replacingGenRef.current !== 0 ||
      isPrimingRef.current ||
      firstFrameReportedRef.current ||
      hasPrimedKeyRef.current === prevSourceKeyRef.current
    ) {
      return;
    }
    if (isPrevDownRef.current && !isNextUpRef.current) {
      if (primeStaggerTimerRef.current) {
        clearTimeout(primeStaggerTimerRef.current);
      }
      primeStaggerTimerRef.current = setTimeout(() => {
        primeStaggerTimerRef.current = null;
        executeMicroPrimeNow();
      }, 180);
      return;
    }
    executeMicroPrimeNow();
  }, [executeMicroPrimeNow]);

  const handleNativeFirstFrameRender = useCallback(() => {
    if (replacingGenRef.current !== 0) return;
    if (isTrimmedRef.current || !pendingSeekRef.current) {
      markFirstFrameReady();
      if (isPrimingRef.current && !isActiveRef.current) {
        finishMicroPrime(true, true);
      }
    }
  }, [markFirstFrameReady, finishMicroPrime]);

  // Expose imperative play/pause & seek controls to parent card
  useEffect(() => {
    controlRef.current = {
      togglePlayPause: () => {
        if (!isActiveRef.current) return;
        const nextPaused = !userPausedRef.current;
        onUserPausedChangeRef.current(nextPaused);
        try {
          if (nextPaused || !appForegroundActiveRef.current || AppState.currentState !== 'active') {
            pausePlayerImmediately();
          } else {
            player.staysActiveInBackground = false;
            player.showNowPlayingNotification = false;
            player.muted = isMutedRef.current;
            player.volume = isMutedRef.current ? 0 : 1;
            player.play();
          }
        } catch {}
      },
      seekTo: (targetSec: number) => {
        const clamped = Math.max(
          windowStartRef.current,
          Math.min(windowEndRef.current - 0.5, targetSec)
        );
        if (clamped < windowEndRef.current - 1) {
          autoAdvancedRef.current = false;
        }
        pendingSeekRef.current = { targetSec: clamped, expiresAt: Date.now() + 5500 };
        try {
          const nativeTargetSec = isTrimmedRef.current
            ? Math.max(0, clamped - trimmedBaseSecRef.current)
            : clamped;
          player.currentTime = nativeTargetSec;
          onTimeUpdateRef.current(clamped);
          if (canPlayNow()) {
            player.staysActiveInBackground = false;
            player.showNowPlayingNotification = false;
            player.play();
          }
        } catch {}
      },
    };
    return () => {
      controlRef.current = null;
    };
  }, [
    player,
    controlRef,
    userPausedRef,
    windowStartRef,
    windowEndRef,
    autoAdvancedRef,
    canPlayNow,
    pausePlayerImmediately,
  ]);

  const handlePlayerReadyToPlay = useCallback(() => {
    if (replacingGenRef.current !== 0) return;
    onBufferingChangeRef.current(false);

    if (isTrimmedRef.current) {
      const rawDur = Number(player.duration || 0);
      if (!windowValidatedRef.current) {
        windowValidatedRef.current = true;
        const maxSaneTrimDur = Math.max(90, trimmedDurationRef.current + 30);
        const resolvedDur =
          rawDur > 5 && rawDur <= maxSaneTrimDur ? rawDur : trimmedDurationRef.current;
        const base = trimmedBaseSecRef.current;
        onWindowResolvedRef.current(base, base + resolvedDur);
        seenKeysRef.current.add(item.id);
      }

      if (!initialSeekDoneRef.current) {
        initialSeekDoneRef.current = true;
        try {
          player.currentTime = 0;
          onTimeUpdateRef.current(trimmedBaseSecRef.current);
        } catch {}
      }
    } else {
      // Validate 30s/60s window against actual video duration
      const dur = Number(player.duration || 0);
      if (dur > 0 && !windowValidatedRef.current) {
        windowValidatedRef.current = true;
        const validated = pickNonOverlappingWindow(
          item.fileKey,
          dur,
          item.startSec,
          usedWindowsRef.current,
          item.clipDurationSec || 60
        );
        onWindowResolvedRef.current(validated.startSec, validated.endSec);
        seenKeysRef.current.add(
          `${item.fileKey}|${validated.startSec}|${Math.max(20, Math.round(validated.endSec - validated.startSec))}`
        );
      }

      // Initial seek into the start of the window for instant playback
      if (!initialSeekDoneRef.current) {
        initialSeekDoneRef.current = true;
        const targetStart = windowStartRef.current;
        pendingSeekRef.current = { targetSec: targetStart, expiresAt: Date.now() + 4500 };
        try {
          player.currentTime = targetStart;
          onTimeUpdateRef.current(targetStart);
        } catch {}
      }
    }

    try {
      if (canPlayNow()) {
        player.staysActiveInBackground = false;
        player.showNowPlayingNotification = false;
        player.muted = isMutedRef.current;
        player.volume = isMutedRef.current ? 0 : 1;
        player.play();
      } else {
        pausePlayerImmediately();
        startMicroPrimeIfEligible();
      }
    } catch {}
  }, [
    player,
    item.id,
    item.fileKey,
    item.startSec,
    item.clipDurationSec,
    windowStartRef,
    windowValidatedRef,
    initialSeekDoneRef,
    usedWindowsRef,
    seenKeysRef,
    canPlayNow,
    pausePlayerImmediately,
    startMicroPrimeIfEligible,
  ]);
  handlePlayerReadyToPlayRef.current = handlePlayerReadyToPlay;

  // Listen to AVPlayer status, playing state, and time updates
  useEffect(() => {
    const statusSub = player.addListener('statusChange', (ev) => {
      if (replacingGenRef.current !== 0) return;

      if (ev.status === 'loading') {
        onBufferingChangeRef.current(true);
      } else if (ev.status === 'readyToPlay') {
        handlePlayerReadyToPlay();
      } else if (ev.status === 'error') {
        if (isTrimmedRef.current && item.videoUrl) {
          isTrimmedRef.current = false;
          initialSeekDoneRef.current = false;
          windowValidatedRef.current = false;
          firstFrameReportedRef.current = false;
          onFirstFrameReadyChangeRef.current(false);
          setResolvedSource({
            mode: 'remote_full',
            uri: item.videoUrl,
            actualStartSec: item.startSec,
            durationSec: item.clipDurationSec || 60,
          });
          return;
        }
        if (!directFallbackTriedRef.current && item.videoUrl) {
          directFallbackTriedRef.current = true;
          const gen = ++sourceGenRef.current;
          replacingGenRef.current = gen;
          player
            .replaceAsync({
              uri: item.videoUrl,
              contentType: 'progressive',
            })
            .then(() => {
              if (sourceGenRef.current === gen) {
                replacingGenRef.current = 0;
                if (player.status === 'readyToPlay') {
                  handlePlayerReadyToPlayRef.current();
                }
              }
            })
            .catch(() => {
              if (sourceGenRef.current === gen) {
                replacingGenRef.current = 0;
              }
              onBufferingChangeRef.current(false);
            });
          return;
        }
        onBufferingChangeRef.current(false);
      }
    });

    const playingSub = player.addListener('playingChange', (ev) => {
      if (replacingGenRef.current !== 0) return;
      const playing = Boolean(ev.isPlaying);
      if (isPrimingRef.current && !isActiveRef.current) {
        return;
      }
      if (playing && (!isActiveRef.current || !appForegroundActiveRef.current || AppState.currentState !== 'active')) {
        pausePlayerImmediately();
        return;
      }
      onPlayingChangeRef.current(playing);
      if (playing) {
        onBufferingChangeRef.current(false);
      }
    });

    const timeSub = player.addListener('timeUpdate', (ev) => {
      if (replacingGenRef.current !== 0) return;
      const rawT = Number(ev.currentTime || 0);
      const t = isTrimmedRef.current ? trimmedBaseSecRef.current + rawT : rawT;

      if (isPrimingRef.current && !isActiveRef.current) {
        const pendingSeek = pendingSeekRef.current;
        if (pendingSeek !== null) {
          if (Math.abs(t - pendingSeek.targetSec) <= 2.2 || Date.now() > pendingSeek.expiresAt) {
            pendingSeekRef.current = null;
            if (!isTrimmedRef.current) {
              primePostSeekBaselineRef.current = t;
            }
          }
          return;
        }
        if (isTrimmedRef.current) {
          if (rawT >= 0.04) {
            markFirstFrameReady();
            finishMicroPrime(true, true);
          }
        } else {
          if (primePostSeekBaselineRef.current === null) {
            primePostSeekBaselineRef.current = t;
          } else if (t - primePostSeekBaselineRef.current >= 0.05) {
            markFirstFrameReady();
            finishMicroPrime(true, true);
          }
        }
        return;
      }

      const pendingSeek = pendingSeekRef.current;
      if (pendingSeek !== null) {
        if (Math.abs(t - pendingSeek.targetSec) <= 2.2 || Date.now() > pendingSeek.expiresAt) {
          pendingSeekRef.current = null;
          markFirstFrameReady();
        } else {
          // Skip stale pre-seek ticks so the Shorts scrubber stays at the newly scrubbed position while buffering
          return;
        }
      } else if (isActiveRef.current && rawT > 0.15) {
        // Fallback safety net if native onFirstFrameRender was missed during an in-place seek
        markFirstFrameReady();
      }
      if (!isScrubbingRef.current) {
        onTimeUpdateRef.current(t);
      }
      const minElapsedAfterActivate = Date.now() - activatedAtRef.current >= 1500;
      const reachedTrimmedEnd = isTrimmedRef.current
        ? rawT >= 5 && rawT >= Math.max(5, windowEndRef.current - trimmedBaseSecRef.current - 0.35)
        : t >= windowEndRef.current;
      if (
        isActiveRef.current &&
        minElapsedAfterActivate &&
        !isScrubbingRef.current &&
        !autoAdvancedRef.current &&
        windowEndRef.current > windowStartRef.current &&
        reachedTrimmedEnd
      ) {
        autoAdvancedRef.current = true;
        try {
          player.pause();
        } catch {}
        onAutoAdvanceRef.current(index);
      }
    });

    const playToEndSub = player.addListener('playToEnd', () => {
      if (replacingGenRef.current !== 0) return;
      if (
        isActiveRef.current &&
        Date.now() - activatedAtRef.current >= 1500 &&
        !isScrubbingRef.current &&
        !autoAdvancedRef.current
      ) {
        autoAdvancedRef.current = true;
        try {
          player.pause();
        } catch {}
        onAutoAdvanceRef.current(index);
      }
    });

    if (replacingGenRef.current === 0 && player.status === 'readyToPlay' && !initialSeekDoneRef.current) {
      handlePlayerReadyToPlay();
    }

    return () => {
      statusSub.remove();
      playingSub.remove();
      timeSub.remove();
      playToEndSub.remove();
    };
  }, [
    player,
    index,
    item.videoUrl,
    item.startSec,
    item.clipDurationSec,
    windowStartRef,
    windowEndRef,
    windowValidatedRef,
    initialSeekDoneRef,
    autoAdvancedRef,
    isScrubbingRef,
    handlePlayerReadyToPlay,
    pausePlayerImmediately,
    markFirstFrameReady,
    finishMicroPrime,
  ]);

  // Silent micro-prime when card is positioned immediately next (+1) or previous (-1) in vertical deck
  useEffect(() => {
    if (!isActive && (isNextUp || isPrevDown) && appForegroundActive && player.status === 'readyToPlay') {
      startMicroPrimeIfEligible();
    }
    return () => {
      if (!isActiveRef.current && !shouldWarmupFrameRef.current) {
        finishMicroPrime(true, false);
      }
    };
  }, [isActive, isNextUp, isPrevDown, appForegroundActive, player, startMicroPrimeIfEligible, finishMicroPrime]);

  // Sync active/inactive & foreground transitions immediately without rewinding on mute toggles
  useEffect(() => {
    try {
      if (!isActive) {
        pausePlayerImmediately();
        userPausedRef.current = false;
        autoAdvancedRef.current = false;
        return;
      }
      if (!appForegroundActive || AppState.currentState !== 'active') {
        pausePlayerImmediately();
        return;
      }
      if (primeTimerRef.current) {
        clearTimeout(primeTimerRef.current);
        primeTimerRef.current = null;
      }
      if (primeStaggerTimerRef.current) {
        clearTimeout(primeStaggerTimerRef.current);
        primeStaggerTimerRef.current = null;
      }
      if (isPrimingRef.current) {
        isPrimingRef.current = false;
        hasPrimedKeyRef.current = prevSourceKeyRef.current;
      }
      activatedAtRef.current = Date.now();
      autoAdvancedRef.current = false;
      if (replacingGenRef.current === 0) {
        const rawCur = Number(player.currentTime || 0);
        const logicalCur = isTrimmedRef.current ? trimmedBaseSecRef.current + rawCur : rawCur;
        const needsSeekToWindow =
          !initialSeekDoneRef.current ||
          logicalCur < windowStartRef.current - 2.2 ||
          logicalCur >= windowEndRef.current - 0.8;
        if (needsSeekToWindow && player.status === 'readyToPlay') {
          initialSeekDoneRef.current = true;
          if (isTrimmedRef.current) {
            player.currentTime = 0;
            onTimeUpdateRef.current(trimmedBaseSecRef.current);
          } else {
            const targetStart = windowStartRef.current;
            pendingSeekRef.current = { targetSec: targetStart, expiresAt: Date.now() + 4500 };
            player.currentTime = targetStart;
            onTimeUpdateRef.current(targetStart);
          }
        }
      }
      player.staysActiveInBackground = false;
      player.showNowPlayingNotification = false;
      player.muted = isMutedRef.current;
      player.volume = isMutedRef.current ? 0 : 1;
      if (!userPausedRef.current) {
        player.play();
      }
    } catch {}
  }, [
    isActive,
    appForegroundActive,
    player,
    windowStartRef,
    windowEndRef,
    initialSeekDoneRef,
    userPausedRef,
    autoAdvancedRef,
    pausePlayerImmediately,
  ]);

  // Sync mute state cleanly in isolation so toggling audio never restarts/rewinds playback
  useEffect(() => {
    if (!isActive || isPrimingRef.current) return;
    try {
      player.muted = isMuted;
      player.volume = isMuted ? 0 : 1;
    } catch {}
  }, [isActive, isMuted, player]);

  // Pause immediately when locking device, pulling switcher, or returning to Home Screen
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        pausePlayerImmediately();
        if (isActiveRef.current && nextState === 'background') {
          onUserPausedChangeRef.current(true, true);
        }
      } else if (
        isActiveRef.current &&
        appForegroundActiveRef.current &&
        !userPausedRef.current
      ) {
        try {
          player.staysActiveInBackground = false;
          player.showNowPlayingNotification = false;
          player.muted = isMutedRef.current;
          player.volume = isMutedRef.current ? 0 : 1;
          player.play();
        } catch {}
      }
    });
    return () => sub.remove();
  }, [player, userPausedRef, pausePlayerImmediately]);

  // Direct VideoPlayer class JSI AI Gimbal control + polling
  // (Subtitle state is sent via a separate method so subtitle cue transitions NEVER reset Vision tracking!)
  const lastFaceSeqRef = useRef<number>(0);
  useEffect(() => {
    const pAny = player as any;
    if (Platform.OS !== 'ios' || typeof pAny?.setDvaFaceTracking !== 'function') return;
    if (isActive) {
      try {
        if (typeof pAny.getDvaFaceTrackState === 'function') {
          const cur = pAny.getDvaFaceTrackState();
          lastFaceSeqRef.current = Number(cur?.seq || 0);
        }
        pAny.setDvaFaceTracking(Boolean(faceTrackingEnabled));
      } catch {}
    }
    return () => {
      if (isActive) {
        try {
          pAny.setDvaFaceTracking(false);
        } catch {}
      }
    };
  }, [player, isActive, faceTrackingEnabled]);

  useEffect(() => {
    const pAny = player as any;
    if (!isActive || Platform.OS !== 'ios' || typeof pAny?.setDvaSubtitleSpeaking !== 'function') {
      return;
    }
    try {
      pAny.setDvaSubtitleSpeaking(Boolean(subtitleSpeaking));
    } catch {}
  }, [player, isActive, subtitleSpeaking]);

  useEffect(() => {
    const pAny = player as any;
    if (
      Platform.OS !== 'ios' ||
      !isActive ||
      !faceTrackingEnabled ||
      typeof pAny?.getDvaFaceTrackState !== 'function'
    ) {
      return;
    }
    const timer = setInterval(() => {
      try {
        const st = pAny.getDvaFaceTrackState();
        if (!st || typeof st !== 'object') return;
        const seq = Number(st.seq || 0);
        const stage = typeof st.stage === 'string' ? st.stage : '';
        const x = Number(st.x);
        const mode = typeof st.mode === 'string' ? st.mode : undefined;
        const aspect = Number(st.aspect);
        const transition = typeof st.transition === 'string' ? st.transition : undefined;
        if (
          stage === 'locked' &&
          seq > 0 &&
          seq !== lastFaceSeqRef.current &&
          Number.isFinite(x)
        ) {
          lastFaceSeqRef.current = seq;
          onFaceTrack(
            x,
            mode,
            Number.isFinite(aspect) && aspect > 0.2 ? aspect : undefined,
            transition
          );
        }
      } catch {}
    }, 60);
    return () => clearInterval(timer);
  }, [player, isActive, faceTrackingEnabled, onFaceTrack]);

  // Apply playback rate changes smoothly
  useEffect(() => {
    try {
      player.playbackRate = playbackRate;
    } catch {}
  }, [player, playbackRate]);

  // Pause on unmount to release audio cleanly
  useEffect(() => {
    return () => {
      if (primeTimerRef.current) {
        clearTimeout(primeTimerRef.current);
        primeTimerRef.current = null;
      }
      if (primeStaggerTimerRef.current) {
        clearTimeout(primeStaggerTimerRef.current);
        primeStaggerTimerRef.current = null;
      }
      isPrimingRef.current = false;
      try {
        (player as any)?.setDvaFaceTracking?.(false);
        player.pause();
        player.muted = true;
      } catch {}
    };
  }, [player]);

  return (
    <NativeVideoView
      player={player}
      style={StyleSheet.absoluteFill}
      contentFit={isLandscape ? landscapeFillMode : 'cover'}
      contrastEnhance={contrastEnhance}
      nativeControls={false}
      allowsPictureInPicture={false}
      allowsVideoFrameAnalysis={false}
      onFirstFrameRender={handleNativeFirstFrameRender}
    />
  );
}

interface ShortsPortraitHudOverlayProps {
  activeItem: ShortClipItem;
  swipeDirection: 1 | -1;
  subscribeActiveTelemetry: (cb: (telemetry: ActiveShortTelemetry) => void) => () => void;
  initialTelemetry: ActiveShortTelemetry | null;
  activeCardControlRef: React.MutableRefObject<ActiveShortCardControl | null>;
  isMuted: boolean;
  subLang: SubtitleLangMode;
  aiGimbalEnabled: boolean;
  showPanHint: boolean;
  onClose: () => void;
  onToggleMute: () => void;
  onSelectSubLang: (lang: SubtitleLangMode) => void;
  onToggleAiGimbal: () => void;
  onToggleLandscape: () => void;
  onOpenFullMovie: (item: ShortClipItem, currentTimeSec: number) => void;
  onWishlistChanged: (videosId: number, inWishlist: boolean) => void;
  onShowToast: (message: string) => void;
}

const ShortsPortraitHudOverlay = React.memo(function ShortsPortraitHudOverlay({
  activeItem,
  swipeDirection,
  subscribeActiveTelemetry,
  initialTelemetry,
  activeCardControlRef,
  isMuted,
  subLang,
  aiGimbalEnabled,
  showPanHint,
  onClose,
  onToggleMute,
  onSelectSubLang,
  onToggleAiGimbal,
  onToggleLandscape,
  onOpenFullMovie,
  onWishlistChanged,
  onShowToast,
}: ShortsPortraitHudOverlayProps) {
  const insets = useSafeAreaInsets();
  const [telemetry, setTelemetry] = useState<ActiveShortTelemetry | null>(() => initialTelemetry);
  const [posterFailedId, setPosterFailedId] = useState<string | null>(null);
  const [wishlistBusy, setWishlistBusy] = useState<boolean>(false);
  const [optimisticWishlist, setOptimisticWishlist] = useState<{ itemId: string; val: boolean } | null>(null);
  const [subPopupVisible, setSubPopupVisible] = useState<boolean>(false);
  const [subChecking, setSubChecking] = useState<boolean>(false);
  const [subAvail, setSubAvail] = useState<ShortSubtitleAvailability>(() =>
    getCachedSubtitleAvailability(activeItem.fileKey)
  );
  const [isScrubbing, setIsScrubbing] = useState<boolean>(false);
  const [scrubPreviewSec, setScrubPreviewSec] = useState<number>(activeItem.startSec);
  const scrubTrackWidthRef = useRef<number>(1);
  const lockBannerScale = useRef(new Animated.Value(1)).current;
  const prevLockPulseTickRef = useRef<number>(0);

  const infoSlideAnim = useRef(new Animated.Value(0)).current;
  const infoFadeAnim = useRef(new Animated.Value(1)).current;
  const avatarScaleAnim = useRef(new Animated.Value(1)).current;
  const avatarFadeAnim = useRef(new Animated.Value(1)).current;
  const prevClipIdRef = useRef<string>(activeItem.id);

  useEffect(() => {
    return subscribeActiveTelemetry((next) => {
      setTelemetry(next);
    });
  }, [subscribeActiveTelemetry]);

  const fallbackStart = activeItem.trimmedBaseSec ?? activeItem.startSec;
  const fallbackEnd =
    activeItem.trimmedBaseSec !== undefined && activeItem.trimmedDurationSec
      ? activeItem.trimmedBaseSec + activeItem.trimmedDurationSec
      : activeItem.endSec;

  const hasMatchedTelemetry = telemetry?.itemId === activeItem.id;
  const windowStart = hasMatchedTelemetry ? telemetry.windowStart : fallbackStart;
  const windowEnd = hasMatchedTelemetry ? telemetry.windowEnd : fallbackEnd;
  const currentTime = hasMatchedTelemetry ? telemetry.displayedSec : fallbackStart;
  const activeSubtitle = hasMatchedTelemetry ? telemetry.activeSubtitle : '';
  const isManualPanned = hasMatchedTelemetry ? telemetry.isManualPanned : false;
  const isAiControlling = hasMatchedTelemetry ? telemetry.isAiControlling : false;
  const isAiActivelyPanning = hasMatchedTelemetry ? telemetry.isAiActivelyPanning : false;
  const lockPulseTick = hasMatchedTelemetry ? telemetry.lockPulseTick : 0;

  const currentTimeRef = useRef<number>(currentTime);
  currentTimeRef.current = currentTime;
  const windowStartRef = useRef<number>(windowStart);
  windowStartRef.current = windowStart;
  const windowEndRef = useRef<number>(windowEnd);
  windowEndRef.current = windowEnd;

  const showAiInPill = aiGimbalEnabled && !isManualPanned;
  const aiExpandAnim = useRef(new Animated.Value(showAiInPill ? 1 : 0)).current;
  const aiBorderPulseAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(aiExpandAnim, {
      toValue: showAiInPill ? 1 : 0,
      duration: 320,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [showAiInPill, aiExpandAnim]);

  useEffect(() => {
    if (!showAiInPill) {
      aiBorderPulseAnim.stopAnimation();
      aiBorderPulseAnim.setValue(0);
      return;
    }
    if (!isAiControlling) {
      aiBorderPulseAnim.stopAnimation();
      Animated.timing(aiBorderPulseAnim, {
        toValue: 0.35,
        duration: 220,
        useNativeDriver: true,
      }).start();
      return;
    }
    const halfPeriodMs = isAiActivelyPanning ? 260 : 560;
    aiBorderPulseAnim.stopAnimation();
    aiBorderPulseAnim.setValue(0.22);
    const pulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(aiBorderPulseAnim, {
          toValue: 1,
          duration: halfPeriodMs,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(aiBorderPulseAnim, {
          toValue: 0.18,
          duration: halfPeriodMs,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    pulseLoop.start();
    return () => pulseLoop.stop();
  }, [showAiInPill, isAiControlling, isAiActivelyPanning, aiBorderPulseAnim]);

  useEffect(() => {
    if (lockPulseTick <= 0 || lockPulseTick === prevLockPulseTickRef.current) return;
    prevLockPulseTickRef.current = lockPulseTick;
    lockBannerScale.stopAnimation();
    lockBannerScale.setValue(1);
    Animated.sequence([
      Animated.timing(lockBannerScale, {
        toValue: 1.07,
        duration: 110,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.spring(lockBannerScale, {
        toValue: 1,
        stiffness: 260,
        damping: 12,
        useNativeDriver: true,
      }),
    ]).start();
  }, [lockPulseTick, lockBannerScale]);

  // Animate dynamic bottom metadata + Xem Ngay avatar inside stationary portrait zones on swipe
  useEffect(() => {
    if (prevClipIdRef.current === activeItem.id) return;
    prevClipIdRef.current = activeItem.id;
    prevLockPulseTickRef.current = 0;
    setIsScrubbing(false);
    setSubPopupVisible(false);
    setWishlistBusy(false);

    infoSlideAnim.stopAnimation();
    infoFadeAnim.stopAnimation();
    infoSlideAnim.setValue(swipeDirection * 24);
    infoFadeAnim.setValue(0.08);

    avatarScaleAnim.stopAnimation();
    avatarFadeAnim.stopAnimation();
    avatarScaleAnim.setValue(0.76);
    avatarFadeAnim.setValue(0.32);

    Animated.parallel([
      Animated.timing(infoSlideAnim, {
        toValue: 0,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(infoFadeAnim, {
        toValue: 1,
        duration: 210,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.spring(avatarScaleAnim, {
        toValue: 1,
        friction: 6,
        tension: 190,
        useNativeDriver: true,
      }),
      Animated.timing(avatarFadeAnim, {
        toValue: 1,
        duration: 200,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start();
  }, [
    activeItem.id,
    swipeDirection,
    infoSlideAnim,
    infoFadeAnim,
    avatarScaleAnim,
    avatarFadeAnim,
  ]);

  // Clear optimistic override when prop matches
  useEffect(() => {
    setOptimisticWishlist(null);
  }, [activeItem.id, activeItem.inWishlist]);

  // Deferred subtitle availability check after swipe settles
  useEffect(() => {
    let cancelled = false;
    const cached = getCachedSubtitleAvailability(activeItem.fileKey);
    setSubAvail(cached);
    setSubChecking(false);
    if (!cached.checkedVn || !cached.checkedEn) {
      const timer = setTimeout(() => {
        probeShortSubtitlesAvailability(activeItem)
          .then((res) => {
            if (!cancelled) setSubAvail(res);
          })
          .catch(() => {});
      }, 220);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }
    return () => {
      cancelled = true;
    };
  }, [activeItem]);

  const inWishlist =
    optimisticWishlist && optimisticWishlist.itemId === activeItem.id
      ? optimisticWishlist.val
      : activeItem.inWishlist;

  const handleOpenFullPress = useCallback(() => {
    if (activeItem.videosId <= 0) {
      onShowToast('Phim này chưa hỗ trợ mở bản đầy đủ');
      return;
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    onOpenFullMovie(activeItem, currentTimeRef.current);
  }, [activeItem, onOpenFullMovie, onShowToast]);

  const handleWishlistPress = useCallback(async () => {
    if (activeItem.videosId <= 0) {
      onShowToast('Phim này chưa có trong thư viện chính');
      return;
    }
    if (wishlistBusy) return;
    const prev = inWishlist;
    const nextVal = !prev;
    setOptimisticWishlist({ itemId: activeItem.id, val: nextVal });
    setWishlistBusy(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    try {
      const res = await toggleWishlistApi(activeItem.videosId);
      if (res && typeof res.in_wishlist === 'boolean') {
        setOptimisticWishlist({ itemId: activeItem.id, val: res.in_wishlist });
        onWishlistChanged(activeItem.videosId, res.in_wishlist);
        onShowToast(res.in_wishlist ? 'Đã thêm vào Tủ phim' : 'Đã xóa khỏi Tủ phim');
      } else {
        onWishlistChanged(activeItem.videosId, nextVal);
      }
    } catch {
      setOptimisticWishlist({ itemId: activeItem.id, val: prev });
      onShowToast('Không thể cập nhật Tủ phim lúc này');
    } finally {
      setWishlistBusy(false);
    }
  }, [activeItem.id, activeItem.videosId, inWishlist, wishlistBusy, onWishlistChanged, onShowToast]);

  const handleOpenSubPopup = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setSubPopupVisible((prev) => {
      const next = !prev;
      if (next) {
        const cached = getCachedSubtitleAvailability(activeItem.fileKey);
        setSubAvail(cached);
        if (!cached.checkedVn || !cached.checkedEn) {
          setSubChecking(true);
          probeShortSubtitlesAvailability(activeItem)
            .then((res) => {
              setSubAvail(res);
            })
            .catch(() => {})
            .finally(() => {
              setSubChecking(false);
            });
        }
      }
      return next;
    });
  }, [activeItem]);

  const handleChooseSubLang = useCallback(
    (lang: SubtitleLangMode) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      onSelectSubLang(lang);
      setSubPopupVisible(false);
    },
    [onSelectSubLang]
  );

  const handleScrubTrackLayout = useCallback((e: LayoutChangeEvent) => {
    scrubTrackWidthRef.current = Math.max(1, e.nativeEvent.layout.width);
  }, []);

  const computeScrubTimeFromX = useCallback((locationX: number) => {
    const w = scrubTrackWidthRef.current;
    const frac = Math.max(0, Math.min(1, locationX / w));
    const start = windowStartRef.current;
    const end = Math.max(start + 1, windowEndRef.current);
    return start + frac * (end - start);
  }, []);

  const handleScrubGrant = useCallback(
    (locationX: number) => {
      setIsScrubbing(true);
      const t = computeScrubTimeFromX(locationX);
      setScrubPreviewSec(t);
      Haptics.selectionAsync().catch(() => {});
    },
    [computeScrubTimeFromX]
  );

  const handleScrubMove = useCallback(
    (locationX: number) => {
      const t = computeScrubTimeFromX(locationX);
      setScrubPreviewSec(t);
    },
    [computeScrubTimeFromX]
  );

  const handleScrubRelease = useCallback(
    (locationX: number) => {
      const t = computeScrubTimeFromX(locationX);
      setScrubPreviewSec(t);
      setIsScrubbing(false);
      activeCardControlRef.current?.seekTo(t);
    },
    [computeScrubTimeFromX, activeCardControlRef]
  );

  const displayedSec = isScrubbing ? scrubPreviewSec : currentTime;
  const clipSpan = Math.max(1, windowEnd - windowStart);
  const progressRatio = Math.max(0, Math.min(1, (displayedSec - windowStart) / clipSpan));
  const showAvatarImage = Boolean(activeItem.posterUrl && posterFailedId !== activeItem.id);

  return (
    <View
      pointerEvents="box-none"
      style={[StyleSheet.absoluteFill, { zIndex: subPopupVisible ? 28 : 9 }]}
    >
      {/* Fixed Top & Bottom Scrim Gradients */}
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(7, 9, 15, 0.72)', 'rgba(7, 9, 15, 0)']}
        style={[styles.topGradient, { height: insets.top + 96 }]}
      />
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(7, 9, 15, 0)', 'rgba(7, 9, 15, 0.72)', 'rgba(7, 9, 15, 0.94)']}
        locations={[0, 0.52, 1]}
        style={[styles.bottomGradient, { height: Math.max(264, insets.bottom + 240) }]}
      />

      {/* Fixed Top Bar */}
      <View pointerEvents="box-none" style={[styles.topBar, { top: Math.max(insets.top + 8, 16) }]}>
        <BouncyButton
          onPress={onClose}
          accessibilityLabel="Đóng Shorts"
          style={styles.topCircleBtnWrap}
        >
          <ShortsGlass radius={40} style={styles.topCircleBtn} contentStyle={styles.centeredFill}>
            <Ionicons name="close" size={22} color="#FFFFFF" />
          </ShortsGlass>
        </BouncyButton>

        <ShortsGlass
          radius={40}
          style={styles.shortsPill}
          contentStyle={styles.shortsPillContent}
          borderOverlay={
            <Animated.View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                styles.shortsPillAiBorder,
                { opacity: aiBorderPulseAnim },
              ]}
            />
          }
        >
          <View style={styles.shortsLiveDot} />
          <Text style={styles.shortsPillText}>Shorts</Text>
          <Animated.View
            style={{
              overflow: 'hidden',
              maxWidth: aiExpandAnim.interpolate({ inputRange: [0, 1], outputRange: [0, 60] }),
              opacity: aiExpandAnim.interpolate({ inputRange: [0, 0.28, 1], outputRange: [0, 0, 1] }),
              marginLeft: aiExpandAnim.interpolate({ inputRange: [0, 1], outputRange: [0, 7] }),
            }}
          >
            <View style={styles.aiLiveTag}>
              <AiGimbalIcon size={12} color="#34D399" active={isAiControlling} />
              <Text style={styles.aiLiveTagText} numberOfLines={1}>
                AI
              </Text>
            </View>
          </Animated.View>
        </ShortsGlass>

        <ShortsGlass radius={40} style={styles.timeBadge} contentStyle={styles.timeBadgeContent}>
          <Text style={styles.timeBadgeText}>
            {formatClock(displayedSec)} / {formatClock(windowEnd)}
          </Text>
        </ShortsGlass>
      </View>

      {/* Fixed Manual Off-Center Pan Lock Notice / Pan Hint */}
      {isManualPanned ? (
        <View pointerEvents="box-none" style={[styles.panHintWrap, { top: Math.max(insets.top + 62, 70) }]}>
          <Animated.View style={{ transform: [{ scale: lockBannerScale }] }}>
            <BouncyButton onPress={() => activeCardControlRef.current?.recenterPan(true)}>
              <ShortsGlass
                radius={40}
                style={styles.lockNoticePill}
                contentStyle={styles.lockNoticeContent}
              >
                <Ionicons name="lock-closed-outline" size={14} color="#FBBF24" />
                <Text style={styles.lockNoticeText} numberOfLines={1}>
                  Đang giữ góc nhìn — Chạm
                </Text>
                <View style={styles.lockRecenterChip}>
                  <Ionicons name="scan-outline" size={12} color="#FFFFFF" />
                  <Text style={styles.lockRecenterChipText}>Căn giữa</Text>
                </View>
              </ShortsGlass>
            </BouncyButton>
          </Animated.View>
        </View>
      ) : !aiGimbalEnabled && showPanHint ? (
        <View pointerEvents="none" style={[styles.panHintWrap, { top: Math.max(insets.top + 62, 70) }]}>
          <ShortsGlass radius={40} style={styles.panHintPill} contentStyle={styles.panHintContent}>
            <Ionicons name="swap-horizontal-outline" size={14} color="#E2E8F0" />
            <Text style={styles.panHintText}>Kéo ngang để lia góc nhìn</Text>
          </ShortsGlass>
        </View>
      ) : null}

      {/* Fixed Active Subtitle Cue (above bottom info) */}
      {activeSubtitle ? (
        <View
          pointerEvents="none"
          style={[
            styles.portraitSubtitleWrap,
            { bottom: Math.max(insets.bottom + 178, 192) },
          ]}
        >
          <ShortsGlass radius={20} style={styles.subtitleGlass} contentStyle={styles.subtitleGlassContent}>
            <Text style={styles.subtitleText}>{activeSubtitle}</Text>
          </ShortsGlass>
        </View>
      ) : null}

      {/* Fixed Bottom-Left Metadata Slot with MaskedView & Vertical Swipe Slide */}
      <View
        pointerEvents="none"
        style={[
          styles.bottomLeftInfo,
          { bottom: Math.max(insets.bottom + 40, 46) },
        ]}
      >
        <MaskedView
          style={styles.bottomInfoMaskWrap}
          maskElement={
            <LinearGradient
              pointerEvents="none"
              colors={['transparent', '#000000', '#000000', 'transparent']}
              locations={[0, 0.08, 0.92, 1]}
              style={StyleSheet.absoluteFill}
            />
          }
        >
          <Animated.View
            style={[
              styles.bottomInfoAnimatedInner,
              {
                opacity: infoFadeAnim,
                transform: [{ translateY: infoSlideAnim }],
              },
            ]}
          >
            <View style={styles.metaPillsRow}>
              {activeItem.isTvSeries && activeItem.episodeLabel ? (
                <View style={styles.episodePill}>
                  <Text style={styles.episodePillText}>{activeItem.episodeLabel}</Text>
                </View>
              ) : null}
              <ShortsGlass radius={40} style={styles.windowPillGlass} contentStyle={styles.windowPillContent}>
                <Ionicons name="time-outline" size={12} color="#E2E8F0" />
                <Text style={styles.windowPillText}>
                  Đoạn {formatClock(windowStart)} – {formatClock(windowEnd)}
                </Text>
              </ShortsGlass>
            </View>

            <Text style={styles.movieTitle} numberOfLines={2}>
              {activeItem.title}
            </Text>

            {activeItem.description ? (
              <Text style={styles.movieDesc} numberOfLines={2}>
                {activeItem.description}
              </Text>
            ) : null}
          </Animated.View>
        </MaskedView>
      </View>

      {/* Fixed Right Vertical Action Column */}
      <View
        pointerEvents="box-none"
        style={[
          styles.rightActionColumn,
          { bottom: Math.max(insets.bottom + 46, 52) },
        ]}
      >
        {/* 1. Xem Ngay (Movie Poster Avatar with spring switch animation) */}
        <BouncyButton
          onPress={handleOpenFullPress}
          accessibilityLabel="Xem Ngay"
          style={styles.actionBtnItem}
        >
          <Animated.View
            style={{
              opacity: avatarFadeAnim,
              transform: [{ scale: avatarScaleAnim }],
            }}
          >
            <View
              style={[
                showAvatarImage ? styles.actionAvatarWrap : styles.actionBareIconWrap,
                activeItem.videosId <= 0 ? styles.actionIconDisabled : undefined,
              ]}
            >
              {showAvatarImage ? (
                <CachedImage
                  source={{ uri: activeItem.posterUrl }}
                  cacheKey={activeItem.videosId > 0 ? `shorts_poster:${activeItem.videosId}` : undefined}
                  style={styles.actionAvatarImg}
                  resizeMode="cover"
                  onError={() => setPosterFailedId(activeItem.id)}
                />
              ) : (
                <Ionicons
                  name="film-outline"
                  size={32}
                  color="#FFFFFF"
                  style={styles.actionBareIconShadow}
                />
              )}
            </View>
          </Animated.View>
          <View
            pointerEvents="none"
            style={[
              styles.avatarPlayDot,
              showAvatarImage ? styles.avatarPlayDotCentered : styles.avatarPlayDotIconFallback,
            ]}
          >
            <Ionicons name="play" size={9} color="#FFFFFF" style={{ marginLeft: 1 }} />
          </View>
          <Text style={[styles.actionLabel, showAvatarImage && styles.actionAvatarLabel]}>
            Xem Ngay
          </Text>
        </BouncyButton>

        {/* 2. Tủ phim */}
        <BouncyButton
          onPress={handleWishlistPress}
          disabled={wishlistBusy}
          accessibilityLabel="Tủ phim"
          style={styles.actionBtnItem}
        >
          <View
            style={[
              styles.actionBareIconWrap,
              activeItem.videosId <= 0 ? styles.actionIconDisabled : undefined,
            ]}
          >
            <Ionicons
              name="bookmark"
              size={32}
              color={inWishlist ? COLORS.accentGold : '#FFFFFF'}
              style={styles.actionBareIconShadow}
            />
          </View>
          <Text style={styles.actionLabel}>{inWishlist ? 'Đã lưu' : 'Tủ phim'}</Text>
        </BouncyButton>

        {/* 3. Phụ đề */}
        <BouncyButton
          onPress={handleOpenSubPopup}
          accessibilityLabel="Chọn phụ đề"
          style={styles.actionBtnItem}
        >
          <View style={styles.actionBareIconWrap}>
            <Ionicons
              name="chatbox-ellipses"
              size={32}
              color={subLang === 'off' ? 'rgba(255, 255, 255, 0.55)' : '#FFFFFF'}
              style={styles.actionBareIconShadow}
            />
            <View style={[styles.subMiniBadge, subLang === 'off' && styles.subMiniBadgeOff]}>
              <Text style={styles.subMiniBadgeText}>{subLangLabel(subLang)}</Text>
            </View>
          </View>
          <Text style={styles.actionLabel}>Phụ đề</Text>
        </BouncyButton>

        {/* 4. AI Gimbal */}
        <BouncyButton
          onPress={() => {
            if (isManualPanned) {
              activeCardControlRef.current?.recenterPan(false);
            }
            onToggleAiGimbal();
          }}
          accessibilityLabel="Bật hoặc tắt AI Gimbal bám khuôn mặt"
          style={styles.actionBtnItem}
        >
          <View style={styles.actionBareIconWrap}>
            <AiGimbalIcon
              size={30}
              color={aiGimbalEnabled ? '#34D399' : '#FFFFFF'}
              active={aiGimbalEnabled}
              shadowed
            />
          </View>
          <Text style={styles.actionLabel}>{aiGimbalEnabled ? 'AI Bật' : 'AI Tắt'}</Text>
        </BouncyButton>

        {/* 5. Xoay ngang */}
        <BouncyButton
          onPress={onToggleLandscape}
          accessibilityLabel="Xoay ngang toàn màn hình"
          style={styles.actionBtnItem}
        >
          <View style={styles.actionBareIconWrap}>
            <Ionicons
              name="phone-landscape-outline"
              size={30}
              color="#FFFFFF"
              style={styles.actionBareIconShadow}
            />
          </View>
          <Text style={styles.actionLabel}>Xoay ngang</Text>
        </BouncyButton>

        {/* 6. Âm thanh */}
        <BouncyButton
          onPress={onToggleMute}
          accessibilityLabel={isMuted ? 'Bật âm thanh' : 'Tắt âm thanh'}
          style={styles.actionBtnItem}
        >
          <View style={styles.actionBareIconWrap}>
            <Ionicons
              name={isMuted ? 'volume-mute' : 'volume-high'}
              size={32}
              color={isMuted ? COLORS.danger : '#FFFFFF'}
              style={styles.actionBareIconShadow}
            />
          </View>
          <Text style={styles.actionLabel}>{isMuted ? 'Tắt tiếng' : 'Âm thanh'}</Text>
        </BouncyButton>
      </View>

      {/* Fixed Interactive Larger Portrait Seek Bar */}
      <View
        pointerEvents="box-none"
        style={[
          styles.portraitSeekWrap,
          { bottom: Math.max(insets.bottom + 6, 8) },
        ]}
      >
        {isScrubbing ? (
          <View pointerEvents="none" style={styles.portraitScrubBubbleWrap}>
            <ShortsGlass radius={40} style={styles.portraitScrubBubble} contentStyle={styles.centeredFill}>
              <Text style={styles.portraitScrubBubbleText}>
                {formatClock(scrubPreviewSec)} / {formatClock(windowEnd)}
              </Text>
            </ShortsGlass>
          </View>
        ) : null}

        <View
          style={styles.portraitSeekTouchArea}
          onLayout={handleScrubTrackLayout}
          onStartShouldSetResponder={() => true}
          onMoveShouldSetResponder={() => true}
          onResponderTerminationRequest={() => false}
          onResponderGrant={(e) => handleScrubGrant(e.nativeEvent.locationX)}
          onResponderMove={(e) => handleScrubMove(e.nativeEvent.locationX)}
          onResponderRelease={(e) => handleScrubRelease(e.nativeEvent.locationX)}
        >
          <View
            style={[
              styles.portraitSeekTrackBg,
              isScrubbing && styles.portraitSeekTrackBgActive,
            ]}
          >
            <View
              style={[
                styles.portraitSeekTrackFill,
                { width: `${progressRatio * 100}%` },
              ]}
            />
          </View>
          <View
            style={[
              styles.portraitSeekThumb,
              { left: `${progressRatio * 100}%` },
              isScrubbing && styles.portraitSeekThumbActive,
            ]}
          />
        </View>
      </View>

      {/* Portrait Subtitle Picker Popup */}
      {subPopupVisible ? (
        <View style={styles.subPopupBackdrop} pointerEvents="box-none">
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setSubPopupVisible(false)}
          />
          <WaterDropPopupView
            visible={subPopupVisible}
            from="bottom"
            style={[
              styles.subPopupAnchor,
              { right: 80, bottom: Math.max(insets.bottom + 170, 180) },
            ]}
          >
            <ShortsGlass radius={28} style={styles.subPopupCard} contentStyle={styles.subPopupCardContent}>
              <Text style={styles.subPopupHeader}>Chọn phụ đề</Text>

              {subChecking ? (
                <Text style={styles.subPopupEmptyNote}>Đang kiểm tra phụ đề...</Text>
              ) : (
                <>
                  {subAvail.vn ? (
                    <BouncyButton
                      onPress={() => handleChooseSubLang('vn')}
                      style={[
                        styles.subPopupOption,
                        subLang === 'vn' && styles.subPopupOptionActive,
                      ]}
                    >
                      <Text style={styles.subPopupOptionText}>Tiếng Việt</Text>
                      {subLang === 'vn' ? (
                        <Ionicons name="checkmark-circle" size={18} color={COLORS.accent} />
                      ) : null}
                    </BouncyButton>
                  ) : null}

                  {subAvail.en ? (
                    <BouncyButton
                      onPress={() => handleChooseSubLang('en')}
                      style={[
                        styles.subPopupOption,
                        subLang === 'en' && styles.subPopupOptionActive,
                      ]}
                    >
                      <Text style={styles.subPopupOptionText}>Tiếng Anh</Text>
                      {subLang === 'en' ? (
                        <Ionicons name="checkmark-circle" size={18} color={COLORS.accent} />
                      ) : null}
                    </BouncyButton>
                  ) : null}

                  {!subAvail.vn && !subAvail.en ? (
                    <Text style={styles.subPopupEmptyNote}>Video này chưa có phụ đề</Text>
                  ) : null}

                  <BouncyButton
                    onPress={() => handleChooseSubLang('off')}
                    style={[
                      styles.subPopupOption,
                      subLang === 'off' && styles.subPopupOptionActive,
                    ]}
                  >
                    <Text style={styles.subPopupOptionText}>Tắt phụ đề</Text>
                    {subLang === 'off' ? (
                      <Ionicons name="checkmark-circle" size={18} color={COLORS.accent} />
                    ) : null}
                  </BouncyButton>
                </>
              )}
            </ShortsGlass>
          </WaterDropPopupView>
        </View>
      ) : null}
    </View>
  );
});

interface ShortsFeedContentProps {
  onClose: () => void;
  onOpenFullMovie: ShortsModalProps['onOpenFullMovie'];
}

function ShortsFeedContent({ onClose, onOpenFullMovie }: ShortsFeedContentProps) {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { isLocked: isAppLocked } = useAuth();
  const [appState, setAppState] = useState<string>(AppState.currentState || 'active');
  const appForegroundActive = appState === 'active' && !isAppLocked;

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      setAppState(nextState);
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    setNativeVideoPlaybackActive(appForegroundActive);
    return () => {
      setNativeVideoPlaybackActive(false);
    };
  }, [appForegroundActive]);

  const [items, setItems] = useState<ShortClipItem[]>([]);
  const [loadingInitial, setLoadingInitial] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string>('');
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [isLandscape, setIsLandscape] = useState<boolean>(false);
  const [landscapeFillMode, setLandscapeFillMode] = useState<'contain' | 'cover'>('cover');
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [subLang, setSubLang] = useState<SubtitleLangMode>('vn');
  const [aiGimbalEnabled, setAiGimbalEnabled] = useState<boolean>(true);
  const [isManualPanLocked, setIsManualPanLocked] = useState<boolean>(false);
  const [isLandscapeScreenLocked, setIsLandscapeScreenLocked] = useState<boolean>(false);
  const [showPanHint, setShowPanHint] = useState<boolean>(true);
  const [toastText, setToastText] = useState<string>('');
  const [preloadStats, setPreloadStats] = useState<ShortsPreloadStats>(() =>
    getShortsPreloadStats()
  );
  const [activeOnlineNotice, setActiveOnlineNotice] = useState<boolean>(false);

  const scrollViewRef = useRef<React.ComponentRef<typeof Animated.ScrollView> | null>(null);
  const scrollY = useRef(new Animated.Value(0)).current;
  const handleNativeScroll = useMemo(
    () =>
      Animated.event(
        [{ nativeEvent: { contentOffset: { y: scrollY } } }],
        { useNativeDriver: true }
      ),
    [scrollY]
  );
  const activeIndexRef = useRef<number>(0);
  activeIndexRef.current = activeIndex;
  const itemsRef = useRef<ShortClipItem[]>(items);
  itemsRef.current = items;
  const isFeedScrollingRef = useRef<boolean>(false);
  const feedScrollListenersRef = useRef<Set<(scrolling: boolean) => void>>(new Set());
  const isRotatingRef = useRef<boolean>(false);
  const lockedRotationIndexRef = useRef<number | null>(null);
  const prevScreenHeightRef = useRef<number>(screenHeight);
  const rotateUnlockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rotateSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rotateStageOpacity = useRef(new Animated.Value(1)).current;
  const pendingOrientationTargetRef = useRef<'landscape' | 'portrait' | null>(null);
  const rotationRevealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rotationFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fetchingMoreRef = useRef<boolean>(false);
  const seenKeysRef = useRef<Set<string>>(new Set());
  const usedWindowsRef = useRef<Map<string, Array<{ start: number; end: number }>>>(new Map());
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swipeDirectionRef = useRef<1 | -1>(1);
  const programmaticIndexTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeCardControlRef = useRef<ActiveShortCardControl | null>(null);
  const activeTelemetryRef = useRef<ActiveShortTelemetry | null>(null);
  const telemetryListenersRef = useRef<Set<(telemetry: ActiveShortTelemetry) => void>>(new Set());

  const emitActiveTelemetry = useCallback((nextTelemetry: ActiveShortTelemetry) => {
    activeTelemetryRef.current = nextTelemetry;
    for (const cb of Array.from(telemetryListenersRef.current)) {
      try {
        cb(nextTelemetry);
      } catch {}
    }
  }, []);

  const subscribeActiveTelemetry = useCallback(
    (cb: (telemetry: ActiveShortTelemetry) => void) => {
      telemetryListenersRef.current.add(cb);
      if (activeTelemetryRef.current) {
        try {
          cb(activeTelemetryRef.current);
        } catch {}
      }
      return () => {
        telemetryListenersRef.current.delete(cb);
      };
    },
    []
  );

  const commitActiveIndex = useCallback((nextIdx: number) => {
    const listLen = itemsRef.current.length;
    if (nextIdx < 0 || nextIdx >= listLen) return;
    const prevIdx = activeIndexRef.current;
    if (nextIdx !== prevIdx) {
      swipeDirectionRef.current = nextIdx > prevIdx ? 1 : -1;
    }
    setActiveIndex(nextIdx);
  }, []);

  const subscribeFeedScrolling = useCallback((cb: (scrolling: boolean) => void) => {
    feedScrollListenersRef.current.add(cb);
    return () => {
      feedScrollListenersRef.current.delete(cb);
    };
  }, []);

  const setFeedScrollingImperative = useCallback((next: boolean) => {
    if (isFeedScrollingRef.current === next) return;
    isFeedScrollingRef.current = next;
    for (const cb of Array.from(feedScrollListenersRef.current)) {
      try {
        cb(next);
      } catch {}
    }
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastText(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastText('');
    }, 2200);
  }, []);

  const markFeedScrolling = useCallback(
    (settleMs = 950) => {
      setFeedScrollingImperative(true);
      if (scrollSettleTimerRef.current) {
        clearTimeout(scrollSettleTimerRef.current);
      }
      scrollSettleTimerRef.current = setTimeout(() => {
        scrollSettleTimerRef.current = null;
        setFeedScrollingImperative(false);
      }, settleMs);
    },
    [setFeedScrollingImperative]
  );

  const settleFeedScrollingSoon = useCallback(
    (delayMs = 140) => {
      if (scrollSettleTimerRef.current) {
        clearTimeout(scrollSettleTimerRef.current);
      }
      scrollSettleTimerRef.current = setTimeout(() => {
        scrollSettleTimerRef.current = null;
        setFeedScrollingImperative(false);
      }, delayMs);
    },
    [setFeedScrollingImperative]
  );

  useEffect(() => {
    return subscribeShortsPreload((nextStats) => {
      setPreloadStats(nextStats);
    });
  }, []);

  // Live-upgrade upcoming cards (> activeIndex) when background preload completes
  useEffect(() => {
    if (preloadStats.readyRevision <= 0) return;
    setItems((prev) => {
      if (!prev.length) return prev;
      const curActive = activeIndexRef.current;
      let changed = false;
      const next = prev.map((it, idx) => {
        if (idx <= curActive || it.localVideoUri) return it;
        const ready = getPreloadedShortSync(it);
        if (!ready || ready.mode !== 'local_trimmed') return it;
        changed = true;
        return {
          ...it,
          localVideoUri: ready.uri,
          localSubVnUri: ready.localSubVnUri ?? it.localSubVnUri,
          localSubEnUri: ready.localSubEnUri ?? it.localSubEnUri,
          isPreTrimmedClip: true,
          trimmedBaseSec: ready.actualStartSec,
          trimmedDurationSec: ready.durationSec,
        };
      });
      return changed ? next : prev;
    });
  }, [preloadStats.readyRevision]);

  // Immediately evaluate online/offline warning state on activeIndex or item availability change
  useEffect(() => {
    if (!items.length) {
      setActiveOnlineNotice(false);
      return;
    }
    const cur = items[activeIndex];
    if (!cur) {
      setActiveOnlineNotice(false);
      return;
    }
    const isOfflineReady = Boolean(
      (cur.localVideoUri && cur.isPreTrimmedClip) || getPreloadedShortSync(cur)
    );
    setActiveOnlineNotice(!isOfflineReady);
  }, [activeIndex, items]);

  const handleActiveSourceOnlineChange = useCallback((itemId: string, isOnline: boolean) => {
    const cur = itemsRef.current[activeIndexRef.current];
    if (cur && cur.id === itemId) {
      setActiveOnlineNotice(isOnline);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (rotateUnlockTimerRef.current) clearTimeout(rotateUnlockTimerRef.current);
      if (rotateSettleTimerRef.current) clearTimeout(rotateSettleTimerRef.current);
      if (rotationRevealTimerRef.current) clearTimeout(rotationRevealTimerRef.current);
      if (rotationFallbackTimerRef.current) clearTimeout(rotationFallbackTimerRef.current);
      if (scrollSettleTimerRef.current) clearTimeout(scrollSettleTimerRef.current);
      if (programmaticIndexTimerRef.current) clearTimeout(programmaticIndexTimerRef.current);
    };
  }, []);

  // Fade out portrait horizontal pan hint after 3.2 seconds
  useEffect(() => {
    const t = setTimeout(() => {
      setShowPanHint(false);
    }, 3200);
    return () => clearTimeout(t);
  }, []);

  const loadBatch = useCallback(async (isInitial: boolean) => {
    if (fetchingMoreRef.current) return;
    fetchingMoreRef.current = true;
    if (isInitial) {
      setLoadingInitial(true);
      setLoadError('');
    }
    try {
      if (isInitial) {
        await ensureShortsPreloadReady();
        const preloadedDeck = getShortsPlaybackDeck(INITIAL_BATCH_COUNT);
        if (preloadedDeck.length > 0) {
          preloadedDeck.forEach((clip) => {
            seenKeysRef.current.add(clip.id);
          });
          setItems(preloadedDeck);
          setLoadingInitial(false);
          if (preloadedDeck.length >= 6) {
            return;
          }
        }
      }
      const excludeKeys = Array.from(seenKeysRef.current);
      const count = isInitial ? INITIAL_BATCH_COUNT : NEXT_BATCH_COUNT;
      const batch = await fetchShortsBatch(count, excludeKeys);
      if (batch && batch.length > 0) {
        batch.forEach((clip) => {
          seenKeysRef.current.add(clip.id);
        });
        seedShortsDeckFromModal(batch);
        setItems((prev) => {
          const existingIds = new Set(prev.map((x) => x.id));
          const unique = batch.filter((x) => !existingIds.has(x.id));
          if (isInitial && prev.length === 0) return unique;
          return [...prev, ...unique];
        });
      } else if (isInitial) {
        setItems((prev) => {
          if (prev.length === 0) {
            setLoadError('Không tìm thấy video ngắn nào khả dụng lúc này.');
          }
          return prev;
        });
      }
    } catch {
      if (isInitial) {
        setItems((prev) => {
          if (prev.length === 0) {
            setLoadError('Không thể tải danh sách Shorts. Vui lòng thử lại.');
          }
          return prev;
        });
      }
    } finally {
      fetchingMoreRef.current = false;
      if (isInitial) setLoadingInitial(false);
    }
  }, []);

  // Initial fetch on mount
  useEffect(() => {
    void loadBatch(true);
  }, [loadBatch]);

  // 2-Tier Prefetch + Sliding Window cursor update (deferred after scroll settle so frame transition stays 60fps)
  useEffect(() => {
    if (!items.length) return;
    const currentItem = items[activeIndex];
    const timer = setTimeout(() => {
      notifyShortsCursorMoved(activeIndex, currentItem);

      for (let offset = 1; offset <= SHORTS_PREFETCH_AHEAD_COUNT; offset += 1) {
        const target = items[activeIndex + offset];
        if (target && !target.localVideoUri && !getPreloadedShortSync(target)) {
          prefetchShortSegment(target).catch(() => {});
        }
      }

      if (items.length - 1 - activeIndex <= FETCH_MORE_THRESHOLD) {
        void loadBatch(false);
      }
    }, 160);
    return () => clearTimeout(timer);
  }, [activeIndex, items, loadBatch]);

  const lockRotationAtCurrentIndex = useCallback((durationMs = 1200) => {
    if (lockedRotationIndexRef.current === null) {
      lockedRotationIndexRef.current = activeIndexRef.current;
    }
    isRotatingRef.current = true;
    if (rotateUnlockTimerRef.current) clearTimeout(rotateUnlockTimerRef.current);
    rotateUnlockTimerRef.current = setTimeout(() => {
      isRotatingRef.current = false;
      lockedRotationIndexRef.current = null;
    }, durationMs);
  }, []);

  const snapListToLockedIndex = useCallback(
    (heightOverride?: number) => {
      const targetIdx =
        lockedRotationIndexRef.current !== null
          ? lockedRotationIndexRef.current
          : activeIndexRef.current;
      if (!items.length || !scrollViewRef.current) return;
      const pageH = heightOverride && heightOverride > 0 ? heightOverride : screenHeight;
      if (pageH <= 0) return;
      const idx = Math.max(0, Math.min(items.length - 1, targetIdx));
      const targetOffset = idx * pageH;
      try {
        scrollViewRef.current.scrollTo({ y: targetOffset, animated: false });
        scrollY.setValue(targetOffset);
      } catch {}
    },
    [items.length, screenHeight, scrollY]
  );

  // Detect screenHeight orientation transitions before paint and keep ScrollView pinned to activeIndex
  useLayoutEffect(() => {
    if (Math.abs(screenHeight - prevScreenHeightRef.current) > 2) {
      prevScreenHeightRef.current = screenHeight;
      lockRotationAtCurrentIndex(1200);
      snapListToLockedIndex(screenHeight);
    }
  }, [screenHeight, lockRotationAtCurrentIndex, snapListToLockedIndex]);

  useEffect(() => {
    if (!items.length || !scrollViewRef.current || screenHeight <= 0) return;
    if (lockedRotationIndexRef.current === null && !isRotatingRef.current) return;
    snapListToLockedIndex(screenHeight);
    const rafId = requestAnimationFrame(() => {
      snapListToLockedIndex(screenHeight);
    });
    if (rotateSettleTimerRef.current) clearTimeout(rotateSettleTimerRef.current);
    rotateSettleTimerRef.current = setTimeout(() => {
      snapListToLockedIndex(screenHeight);
    }, 140);
    return () => {
      cancelAnimationFrame(rafId);
      if (rotateSettleTimerRef.current) {
        clearTimeout(rotateSettleTimerRef.current);
        rotateSettleTimerRef.current = null;
      }
    };
  }, [screenHeight, screenWidth, isLandscape, items.length, snapListToLockedIndex]);

  useEffect(() => {
    if (isLandscape) {
      setLandscapeFillMode('cover');
    }
  }, [isLandscape]);

  const completeOrientationReveal = useCallback(
    (targetLandscape: boolean) => {
      if (rotationRevealTimerRef.current) {
        clearTimeout(rotationRevealTimerRef.current);
        rotationRevealTimerRef.current = null;
      }
      if (rotationFallbackTimerRef.current) {
        clearTimeout(rotationFallbackTimerRef.current);
        rotationFallbackTimerRef.current = null;
      }
      if (pendingOrientationTargetRef.current === null) return;
      pendingOrientationTargetRef.current = null;
      setIsLandscape(targetLandscape);
      snapListToLockedIndex(screenHeight);
      rotateStageOpacity.stopAnimation();
      Animated.timing(rotateStageOpacity, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    },
    [rotateStageOpacity, screenHeight, snapListToLockedIndex]
  );
  const completeOrientationRevealRef = useRef(completeOrientationReveal);
  completeOrientationRevealRef.current = completeOrientationReveal;

  useEffect(() => {
    const pending = pendingOrientationTargetRef.current;
    if (!pending) return;
    const matched =
      pending === 'landscape' ? screenWidth > screenHeight : screenHeight > screenWidth;
    if (!matched) return;
    const targetLandscape = pending === 'landscape';
    snapListToLockedIndex(screenHeight);
    if (rotationFallbackTimerRef.current) {
      clearTimeout(rotationFallbackTimerRef.current);
      rotationFallbackTimerRef.current = null;
    }
    if (rotationRevealTimerRef.current) {
      clearTimeout(rotationRevealTimerRef.current);
    }
    rotationRevealTimerRef.current = setTimeout(() => {
      rotationRevealTimerRef.current = null;
      snapListToLockedIndex(screenHeight);
      completeOrientationRevealRef.current(targetLandscape);
    }, 130);
  }, [screenWidth, screenHeight, snapListToLockedIndex]);

  const handleToggleLandscape = useCallback(() => {
    if (pendingOrientationTargetRef.current !== null) return;
    const targetLandscape = !isLandscape;
    pendingOrientationTargetRef.current = targetLandscape ? 'landscape' : 'portrait';
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setIsManualPanLocked(false);
    setIsLandscapeScreenLocked(false);
    // Lock activeIndex changes while orientation dimensions transition so AVPlayer never remounts
    lockRotationAtCurrentIndex(1600);

    if (rotationRevealTimerRef.current) {
      clearTimeout(rotationRevealTimerRef.current);
      rotationRevealTimerRef.current = null;
    }
    if (rotationFallbackTimerRef.current) {
      clearTimeout(rotationFallbackTimerRef.current);
      rotationFallbackTimerRef.current = null;
    }

    rotateStageOpacity.stopAnimation();
    Animated.timing(rotateStageOpacity, {
      toValue: 0,
      duration: 150,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(() => {
      if (pendingOrientationTargetRef.current !== (targetLandscape ? 'landscape' : 'portrait')) {
        return;
      }
      setIsLandscape(targetLandscape);
      ScreenOrientation.lockAsync(
        targetLandscape
          ? ScreenOrientation.OrientationLock.LANDSCAPE_RIGHT
          : ScreenOrientation.OrientationLock.PORTRAIT_UP
      ).catch(() => {});
      rotationFallbackTimerRef.current = setTimeout(() => {
        rotationFallbackTimerRef.current = null;
        completeOrientationRevealRef.current(targetLandscape);
      }, 720);
    });
  }, [isLandscape, lockRotationAtCurrentIndex, rotateStageOpacity]);

  const handleToggleLandscapeFillMode = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setLandscapeFillMode((prev) => {
      const next = prev === 'contain' ? 'cover' : 'contain';
      showToast(next === 'cover' ? 'Tràn viền màn hình' : 'Tỷ lệ màn hình gốc');
      return next;
    });
  }, [showToast]);

  const handleToggleMute = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setIsMuted((prev) => !prev);
  }, []);

  const handleSelectSubLang = useCallback(
    (lang: SubtitleLangMode) => {
      setSubLang(lang);
      showToast(
        lang === 'vn'
          ? 'Phụ đề: Tiếng Việt'
          : lang === 'en'
          ? 'Phụ đề: Tiếng Anh'
          : 'Đã tắt phụ đề'
      );
    },
    [showToast]
  );

  const handleToggleAiGimbal = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setAiGimbalEnabled((prev) => {
      const next = !prev;
      showToast(next ? 'Đã bật AI Gimbal bám khuôn mặt' : 'Đã tắt AI Gimbal');
      return next;
    });
  }, [showToast]);

  const handleManualPanLockChange = useCallback((locked: boolean) => {
    setIsManualPanLocked(locked);
  }, []);

  const handleScreenLockChange = useCallback((locked: boolean) => {
    setIsLandscapeScreenLocked(locked);
  }, []);

  const handleNavigateClip = useCallback(
    (delta: -1 | 1) => {
      const targetIdx = activeIndexRef.current + delta;
      if (targetIdx < 0 || targetIdx >= items.length) {
        showToast(delta < 0 ? 'Đây là video đầu tiên' : 'Đang tải thêm video...');
        return;
      }
      swipeDirectionRef.current = delta > 0 ? 1 : -1;
      setIsManualPanLocked(false);
      setIsLandscapeScreenLocked(false);
      markFeedScrolling(520);
      try {
        scrollViewRef.current?.scrollTo({ y: targetIdx * screenHeight, animated: true });
        if (programmaticIndexTimerRef.current) {
          clearTimeout(programmaticIndexTimerRef.current);
        }
        programmaticIndexTimerRef.current = setTimeout(() => {
          programmaticIndexTimerRef.current = null;
          commitActiveIndex(targetIdx);
        }, 320);
      } catch {
        commitActiveIndex(targetIdx);
      }
    },
    [items.length, screenHeight, showToast, markFeedScrolling, commitActiveIndex]
  );

  const handleAutoAdvance = useCallback(
    (fromIndex: number) => {
      if (fromIndex !== activeIndexRef.current) return;
      const nextIndex = fromIndex + 1;
      if (nextIndex < items.length) {
        swipeDirectionRef.current = 1;
        setIsManualPanLocked(false);
        markFeedScrolling(520);
        try {
          scrollViewRef.current?.scrollTo({ y: nextIndex * screenHeight, animated: true });
          if (programmaticIndexTimerRef.current) {
            clearTimeout(programmaticIndexTimerRef.current);
          }
          programmaticIndexTimerRef.current = setTimeout(() => {
            programmaticIndexTimerRef.current = null;
            commitActiveIndex(nextIndex);
          }, 320);
        } catch {
          commitActiveIndex(nextIndex);
        }
      }
    },
    [items.length, screenHeight, markFeedScrolling, commitActiveIndex]
  );

  const handleCloseClean = useCallback(() => {
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    setShortsOnlineStreamingActive(false);
    commitEvictedShortsOnModalClose();
    clearShortsCache().catch(() => {});
    onClose();
  }, [onClose]);

  const handleOpenFullMovieClean = useCallback(
    (clip: ShortClipItem, currentTimeSec: number) => {
      // Only restore portrait if opening MovieDetailScreen (no streamCode);
      // PlayerModal is strictly landscape-only so never force PORTRAIT_UP before handing off.
      if (!clip.streamCode) {
        ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
      }
      setShortsOnlineStreamingActive(false);
      commitEvictedShortsOnModalClose();
      clearShortsCache().catch(() => {});
      onOpenFullMovie({
        videosId: clip.videosId,
        streamCode: clip.streamCode || undefined,
        title: clip.title,
        resumeSeconds: Math.max(0, Math.floor(currentTimeSec)),
      });
    },
    [onOpenFullMovie]
  );

  const handleWishlistChanged = useCallback((videosId: number, inWishlist: boolean) => {
    setItems((prev) =>
      prev.map((it) => (it.videosId === videosId ? { ...it, inWishlist } : it))
    );
  }, []);

  const handleMomentumScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (programmaticIndexTimerRef.current) {
        clearTimeout(programmaticIndexTimerRef.current);
        programmaticIndexTimerRef.current = null;
      }
      settleFeedScrollingSoon(140);
      if (
        isRotatingRef.current ||
        lockedRotationIndexRef.current !== null ||
        screenHeight <= 0
      ) {
        return;
      }
      const idx = Math.round(e.nativeEvent.contentOffset.y / screenHeight);
      commitActiveIndex(idx);
    },
    [screenHeight, commitActiveIndex, settleFeedScrollingSoon]
  );

  const handleFlatListScrollBeginDrag = useCallback(() => {
    if (programmaticIndexTimerRef.current) {
      clearTimeout(programmaticIndexTimerRef.current);
      programmaticIndexTimerRef.current = null;
    }
    markFeedScrolling(950);
    isRotatingRef.current = false;
    lockedRotationIndexRef.current = null;
    if (rotateUnlockTimerRef.current) {
      clearTimeout(rotateUnlockTimerRef.current);
      rotateUnlockTimerRef.current = null;
    }
  }, [markFeedScrolling]);

  const handleFlatListScrollEndDrag = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const vy = Math.abs(e.nativeEvent?.velocity?.y ?? 0);
      if (vy < 0.05) {
        settleFeedScrollingSoon(140);
        if (
          !isRotatingRef.current &&
          lockedRotationIndexRef.current === null &&
          screenHeight > 0 &&
          typeof e.nativeEvent?.contentOffset?.y === 'number'
        ) {
          const idx = Math.round(e.nativeEvent.contentOffset.y / screenHeight);
          commitActiveIndex(idx);
        }
      }
    },
    [screenHeight, commitActiveIndex, settleFeedScrollingSoon]
  );

  const handleFlatListLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const h = e.nativeEvent.layout.height;
      if ((isRotatingRef.current || lockedRotationIndexRef.current !== null) && h > 0) {
        snapListToLockedIndex(h);
      }
    },
    [snapListToLockedIndex]
  );

  const handleFlatListContentSizeChange = useCallback(() => {
    if (isRotatingRef.current || lockedRotationIndexRef.current !== null) {
      snapListToLockedIndex(screenHeight);
    }
  }, [snapListToLockedIndex, screenHeight]);

  const windowStartIdx = Math.max(0, activeIndex - 2);
  const windowEndIdx = items.length > 0 ? Math.min(items.length - 1, activeIndex + 2) : -1;
  const topSpacerHeight = windowStartIdx * screenHeight;
  const bottomSpacerHeight =
    windowEndIdx >= 0 ? Math.max(0, items.length - 1 - windowEndIdx) * screenHeight : 0;

  return (
    <View style={styles.rootContainer}>
      <StatusBar style="light" hidden={isLandscape} />

      <Animated.View style={[styles.rotateStageWrap, { opacity: rotateStageOpacity }]}>
      {loadingInitial ? (
        <ShortsLoadingSkeleton onClose={handleCloseClean} />
      ) : loadError && items.length === 0 ? (
        <View style={styles.loadingState}>
          <View style={[styles.topBar, { top: Math.max(insets.top + 8, 16) }]}>
            <BouncyButton onPress={handleCloseClean} accessibilityLabel="Đóng Shorts">
              <ShortsGlass radius={40} style={styles.topCircleBtn} contentStyle={styles.centeredFill}>
                <Ionicons name="close" size={22} color="#FFFFFF" />
              </ShortsGlass>
            </BouncyButton>
            <View style={{ width: 44 }} />
          </View>
          <ShortsGlass radius={32} style={styles.loadingCard} contentStyle={styles.loadingCardContent}>
            <Ionicons name="film-outline" size={38} color={COLORS.muted} />
            <Text style={styles.loadingTitle}>{loadError}</Text>
            <BouncyButton onPress={() => void loadBatch(true)} style={styles.retryBtn}>
              <Text style={styles.retryBtnText}>Thử lại</Text>
            </BouncyButton>
          </ShortsGlass>
        </View>
      ) : (
        <Animated.ScrollView
          ref={scrollViewRef}
          style={styles.feedScrollView}
          contentContainerStyle={styles.feedScrollContent}
          pagingEnabled
          decelerationRate="fast"
          showsVerticalScrollIndicator={false}
          scrollEnabled={!isManualPanLocked && !isLandscapeScreenLocked}
          scrollEventThrottle={16}
          onScroll={handleNativeScroll}
          onLayout={handleFlatListLayout}
          onContentSizeChange={handleFlatListContentSizeChange}
          onScrollBeginDrag={handleFlatListScrollBeginDrag}
          onScrollEndDrag={handleFlatListScrollEndDrag}
          onMomentumScrollEnd={handleMomentumScrollEnd}
        >
          <View
            key="__shorts_top_spacer__"
            style={{ width: screenWidth, height: topSpacerHeight, backgroundColor: '#000000' }}
          />
          {windowEndIdx >= windowStartIdx
            ? items.slice(windowStartIdx, windowEndIdx + 1).map((item, offset) => {
                const index = windowStartIdx + offset;
                return (
                  <ShortItemCard
                    key={item.id}
                    item={item}
                    index={index}
                    totalCount={items.length}
                    isActive={index === activeIndex}
                    isNextUp={index === activeIndex + 1}
                    isPrevDown={index === activeIndex - 1}
                    scrollY={scrollY}
                    appForegroundActive={appForegroundActive}
                    subscribeFeedScrolling={subscribeFeedScrolling}
                    shouldMountPlayer={index >= activeIndex - 1 && index <= activeIndex + 1}
                    itemWidth={screenWidth}
                    itemHeight={screenHeight}
                    isLandscape={isLandscape}
                    landscapeFillMode={landscapeFillMode}
                    isMuted={isMuted}
                    subLang={subLang}
                    aiGimbalEnabled={aiGimbalEnabled}
                    usedWindowsRef={usedWindowsRef}
                    seenKeysRef={seenKeysRef}
                    activeCardControlRef={activeCardControlRef}
                    onActiveTelemetry={emitActiveTelemetry}
                    onToggleMute={handleToggleMute}
                    onSelectSubLang={handleSelectSubLang}
                    onToggleAiGimbal={handleToggleAiGimbal}
                    onToggleLandscape={handleToggleLandscape}
                    onToggleLandscapeFillMode={handleToggleLandscapeFillMode}
                    onManualPanLockChange={handleManualPanLockChange}
                    onScreenLockChange={handleScreenLockChange}
                    onNavigateClip={handleNavigateClip}
                    onAutoAdvance={handleAutoAdvance}
                    onClose={handleCloseClean}
                    onOpenFullMovie={handleOpenFullMovieClean}
                    onWishlistChanged={handleWishlistChanged}
                    onShowToast={showToast}
                    onActiveSourceOnlineChange={handleActiveSourceOnlineChange}
                  />
                );
              })
            : null}
          <View
            key="__shorts_bottom_spacer__"
            style={{ width: screenWidth, height: bottomSpacerHeight, backgroundColor: '#000000' }}
          />
        </Animated.ScrollView>
      )}

      {/* Fixed Portrait HUD Overlay (Top Bar, Right Column, MaskedView Bottom Info + Seek Bar) */}
      {!loadingInitial && items.length > 0 && !isLandscape && items[activeIndex] ? (
        <ShortsPortraitHudOverlay
          activeItem={items[activeIndex]}
          swipeDirection={swipeDirectionRef.current}
          subscribeActiveTelemetry={subscribeActiveTelemetry}
          initialTelemetry={activeTelemetryRef.current}
          activeCardControlRef={activeCardControlRef}
          isMuted={isMuted}
          subLang={subLang}
          aiGimbalEnabled={aiGimbalEnabled}
          showPanHint={showPanHint}
          onClose={handleCloseClean}
          onToggleMute={handleToggleMute}
          onSelectSubLang={handleSelectSubLang}
          onToggleAiGimbal={handleToggleAiGimbal}
          onToggleLandscape={handleToggleLandscape}
          onOpenFullMovie={handleOpenFullMovieClean}
          onWishlistChanged={handleWishlistChanged}
          onShowToast={showToast}
        />
      ) : null}

      {/* Top-right Shorts preload counter under clock (Portrait) */}
      {!loadingInitial && items.length > 0 ? (
        <ShortsPreloadBadge
          stats={preloadStats}
          top={Math.max(insets.top + 54, 62)}
          visible={!isLandscape}
        />
      ) : null}

      {/* Smooth fade-in/out notice when current Shorts clip is streaming online */}
      {!loadingInitial && items.length > 0 ? (
        <ShortsOnlineWarningBanner
          isOnline={activeOnlineNotice}
          preloadEnabled={preloadStats.enabled}
          top={isLandscape ? 64 : Math.max(insets.top + 92, 100)}
          isLandscape={isLandscape}
        />
      ) : null}

      {/* Floating Toast Pill */}
      {toastText ? (
        <View
          pointerEvents="none"
          style={[
            styles.toastWrap,
            { top: isLandscape ? 66 : Math.max(insets.top + 62, 68) },
          ]}
        >
          <ShortsGlass radius={40} style={styles.toastPill} contentStyle={styles.toastContent}>
            <Text style={styles.toastText}>{toastText}</Text>
          </ShortsGlass>
        </View>
      ) : null}
      </Animated.View>
    </View>
  );
}

export function ShortsModal({
  visible,
  onClose,
  onOpenFullMovie,
}: ShortsModalProps): React.JSX.Element | null {
  const wasVisibleRef = useRef<boolean>(false);
  const skipPortraitRestoreRef = useRef<boolean>(false);

  const handleOpenFullMovieWrapped = useCallback(
    (params: {
      videosId: number;
      streamCode?: string;
      title: string;
      resumeSeconds?: number;
    }) => {
      if (params.streamCode) {
        skipPortraitRestoreRef.current = true;
      }
      onOpenFullMovie(params);
    },
    [onOpenFullMovie]
  );

  useEffect(() => {
    if (visible) {
      wasVisibleRef.current = true;
      skipPortraitRestoreRef.current = false;
    } else if (wasVisibleRef.current) {
      wasVisibleRef.current = false;
      setNativeVideoPlaybackActive(false);
      setShortsOnlineStreamingActive(false);
      commitEvictedShortsOnModalClose();
      if (!skipPortraitRestoreRef.current) {
        ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
      }
      clearShortsCache().catch(() => {});
    }
  }, [visible]);

  useEffect(() => {
    return () => {
      if (wasVisibleRef.current) {
        wasVisibleRef.current = false;
        setNativeVideoPlaybackActive(false);
        setShortsOnlineStreamingActive(false);
        commitEvictedShortsOnModalClose();
        if (!skipPortraitRestoreRef.current) {
          ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
        }
        clearShortsCache().catch(() => {});
      }
    };
  }, []);

  if (!visible) return null;

  return (
    <View style={styles.inlineModalHost}>
      <ShortsFeedContent onClose={onClose} onOpenFullMovie={handleOpenFullMovieWrapped} />
    </View>
  );
}

const styles = StyleSheet.create({
  inlineModalHost: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 45,
    elevation: 45,
    backgroundColor: '#000000',
  },
  rootContainer: {
    flex: 1,
    backgroundColor: '#000000',
  },
  rotateStageWrap: {
    flex: 1,
    backgroundColor: '#000000',
  },
  feedScrollView: {
    flex: 1,
    backgroundColor: '#000000',
  },
  feedScrollContent: {
    backgroundColor: '#000000',
  },
  skeletonRoot: {
    flex: 1,
    backgroundColor: '#000000',
    position: 'relative',
  },
  /* Unified Liquid Glass surface */
  shortsGlassShadow: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 20 },
    shadowOpacity: 0.5,
    shadowRadius: 25,
    elevation: 16,
  },
  shortsGlassClip: {
    flex: 1,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  shortsGlassContent: {
    flex: 1,
  },
  itemPage: {
    backgroundColor: '#000000',
    overflow: 'hidden',
    position: 'relative',
  },
  videoViewport: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#000000',
  },
  videoPressFill: {
    flex: 1,
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoCanvas: {
    backgroundColor: '#000000',
    overflow: 'hidden',
  },
  seamTopGrad: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 6,
  },
  seamBottomGrad: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 6,
  },
  centerOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  /* Borderless Liquid Glass Buffering Skeleton Play Button */
  bufferSkShadowWrap: {
    width: 68,
    height: 68,
    borderRadius: 40,
    boxShadow: GLASS_SHADOW,
    shadowColor: '#000000',
    shadowOpacity: 0.5,
    shadowRadius: 25,
    shadowOffset: { width: 0, height: 20 },
    elevation: 16,
  },
  bufferSkBox: {
    flex: 1,
    borderRadius: 40,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 0,
  },
  bufferSkBg: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(16, 18, 24, 0.52)',
    borderRadius: 40,
  },
  bufferSkSweep: {
    position: 'absolute',
    top: -18,
    bottom: -18,
    width: 52,
  },
  preloadBadgeWrap: {
    position: 'absolute',
    right: 16,
    zIndex: 11,
  },
  preloadBadgeGlass: {
    height: 28,
    minWidth: 68,
  },
  preloadBadgeContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    gap: 5,
  },
  preloadIconSlot: {
    width: 16,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  preloadPulseGlow: {
    position: 'absolute',
    width: 16,
    height: 16,
    borderRadius: 8,
  },
  preloadBadgeText: {
    color: '#F1F5F9',
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  preloadBadgeTextReady: {
    color: '#30D158',
  },
  onlineWarnWrap: {
    position: 'absolute',
    left: 20,
    right: 20,
    alignItems: 'center',
    zIndex: 11,
  },
  onlineWarnWrapLandscape: {
    left: 96,
    right: 96,
  },
  onlineWarnPill: {
    maxWidth: 420,
  },
  onlineWarnContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 7,
    gap: 7,
  },
  onlineWarnText: {
    color: '#F8FAFC',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    textAlign: 'center',
    flexShrink: 1,
  },
  centerFeedbackGlass: {
    width: 74,
    height: 74,
  },
  pausedGlass: {
    width: 70,
    height: 70,
  },
  topGradient: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  bottomGradient: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
  },
  topBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 10,
  },
  topCircleBtnWrap: {
    width: 44,
    height: 44,
  },
  topCircleBtn: {
    width: 44,
    height: 44,
  },
  centeredFill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shortsPill: {
    height: 36,
    minWidth: 92,
  },
  shortsPillAiBorder: {
    borderRadius: 40,
    borderWidth: 1.75,
    borderColor: '#22C55E',
  },
  shortsPillContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  shortsLiveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: COLORS.accent,
    marginRight: 7,
  },
  shortsPillText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  aiLiveTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(34, 197, 94, 0.2)',
    borderRadius: 40,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
  },
  aiLiveTagText: {
    color: '#34D399',
    fontSize: 11,
    fontWeight: '800',
  },
  timeBadge: {
    height: 34,
    minWidth: 94,
  },
  timeBadgeContent: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  timeBadgeText: {
    color: '#F1F5F9',
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  panHintWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignItems: 'center',
    zIndex: 11,
  },
  panHintPill: {
    height: 34,
  },
  panHintContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    gap: 6,
  },
  panHintText: {
    color: '#E2E8F0',
    fontSize: 12,
    fontWeight: '600',
  },
  lockNoticePill: {
    height: 38,
    maxWidth: '100%',
  },
  lockNoticeContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    gap: 7,
  },
  lockNoticeText: {
    color: '#F8FAFC',
    fontSize: 12,
    fontWeight: '600',
  },
  lockRecenterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.accent,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 40,
  },
  lockRecenterChipText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  portraitSubtitleWrap: {
    position: 'absolute',
    left: 16,
    right: 84,
    alignItems: 'flex-start',
    zIndex: 8,
  },
  landscapeSubtitleWrap: {
    position: 'absolute',
    left: 48,
    right: 48,
    alignItems: 'center',
    zIndex: 8,
  },
  subtitleGlass: {
    maxWidth: '100%',
  },
  subtitleGlassContent: {
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  subtitleText: {
    color: '#FFFFFF',
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '600',
    textAlign: 'left',
    textShadowColor: 'rgba(0, 0, 0, 0.9)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  landscapeSubtitleText: {
    textAlign: 'center',
    fontSize: 17,
    lineHeight: 23,
  },
  bottomLeftInfo: {
    position: 'absolute',
    left: 16,
    right: 88,
    zIndex: 8,
  },
  metaPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  episodePill: {
    backgroundColor: 'rgba(229, 9, 20, 0.9)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 40,
  },
  episodePillText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  windowPillGlass: {
    height: 26,
  },
  windowPillContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
  },
  windowPillText: {
    color: '#E2E8F0',
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  movieTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '800',
    marginBottom: 5,
    textShadowColor: 'rgba(0, 0, 0, 0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  movieDesc: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '400',
  },
  rightActionColumn: {
    position: 'absolute',
    right: 10,
    alignItems: 'center',
    gap: 14,
    zIndex: 10,
  },
  actionBtnItem: {
    alignItems: 'center',
    width: 62,
    position: 'relative',
  },
  actionAvatarWrap: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    overflow: 'hidden',
    marginBottom: 4,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.55,
    shadowRadius: 5,
  },
  actionAvatarImg: {
    width: '100%',
    height: '100%',
    borderRadius: 23,
  },
  actionBareIconWrap: {
    width: 46,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
    position: 'relative',
  },
  actionBareIconShadow: {
    textShadowColor: 'rgba(0, 0, 0, 0.65)',
    textShadowOffset: { width: 0, height: 1.5 },
    textShadowRadius: 6,
  },
  avatarPlayDot: {
    position: 'absolute',
    width: 19,
    height: 19,
    borderRadius: 9.5,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  avatarPlayDotCentered: {
    top: 36,
    alignSelf: 'center',
  },
  avatarPlayDotIconFallback: {
    top: 24,
    right: 6,
  },
  actionAvatarLabel: {
    marginTop: 5,
  },
  actionIconDisabled: {
    opacity: 0.45,
  },
  actionLabel: {
    color: '#F8FAFC',
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
    textShadowColor: 'rgba(0, 0, 0, 0.85)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  subMiniBadge: {
    position: 'absolute',
    bottom: 0,
    right: 2,
    backgroundColor: COLORS.accent,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 40,
  },
  subMiniBadgeOff: {
    backgroundColor: 'rgba(100, 116, 139, 0.9)',
  },
  subMiniBadgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
  },
  /* Larger Interactive Portrait Seek Bar */
  portraitSeekWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 12,
  },
  portraitScrubBubbleWrap: {
    alignItems: 'center',
    marginBottom: 8,
  },
  portraitScrubBubble: {
    height: 30,
    minWidth: 116,
  },
  portraitScrubBubbleText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    paddingHorizontal: 12,
  },
  portraitSeekTouchArea: {
    height: 32,
    justifyContent: 'center',
    position: 'relative',
  },
  portraitSeekTrackBg: {
    height: 6,
    borderRadius: 40,
    backgroundColor: 'rgba(255, 255, 255, 0.28)',
    overflow: 'hidden',
  },
  portraitSeekTrackBgActive: {
    height: 9,
  },
  portraitSeekTrackFill: {
    height: '100%',
    backgroundColor: COLORS.accent,
    borderRadius: 40,
  },
  portraitSeekThumb: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: '#FFFFFF',
    marginLeft: -7,
    top: 9,
    shadowColor: '#000000',
    shadowOpacity: 0.55,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  portraitSeekThumbActive: {
    width: 18,
    height: 18,
    borderRadius: 9,
    marginLeft: -9,
    top: 7,
    backgroundColor: COLORS.accent,
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  /* Subtitle Picker Popup */
  subPopupBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 30,
  },
  subPopupAnchor: {
    position: 'absolute',
    width: 210,
  },
  subPopupCard: {
    width: 210,
  },
  subPopupCardContent: {
    padding: 12,
    gap: 6,
  },
  subPopupHeader: {
    color: '#E2E8F0',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 4,
    paddingHorizontal: 6,
  },
  subPopupOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 40,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  subPopupOptionActive: {
    backgroundColor: 'rgba(229, 9, 20, 0.22)',
    borderWidth: 1,
    borderColor: 'rgba(229, 9, 20, 0.55)',
  },
  subPopupOptionText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  subPopupEmptyNote: {
    color: COLORS.muted,
    fontSize: 12,
    fontWeight: '500',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  /* Landscape HUD styles matching Image 2 (PlayerModal Liquid Glass layout) */
  landscapeTopGrad: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 92,
  },
  landscapeBottomGrad: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 136,
  },
  lsHudOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 18,
    backgroundColor: 'rgba(0, 0, 0, 0.24)',
    justifyContent: 'space-between',
  },
  lsTopBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  lsTopLeftGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minWidth: 0,
  },
  lsBackBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lsTitleMetaWrap: {
    flex: 1,
    minWidth: 0,
  },
  lsHudTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    textShadowColor: 'rgba(0, 0, 0, 0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  lsHudMeta: {
    color: 'rgba(255, 255, 255, 0.72)',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
    fontVariant: ['tabular-nums'],
    textShadowColor: 'rgba(0, 0, 0, 0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  lsTopRightCapsulesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  lsTopRightCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 5,
    gap: 6,
  },
  lsTopRightSingleCapsule: {
    width: 50,
    height: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lsTopCapsuleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  lsRightSideCapsule: {
    position: 'absolute',
    top: '50%',
    transform: [{ translateY: -69 }],
    paddingVertical: 6,
    paddingHorizontal: 5,
    gap: 6,
    alignItems: 'center',
    zIndex: 20,
  },
  lsSideBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lsCenterControlsRow: {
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
  lsCenterPlayBox: {
    width: 78,
    height: 78,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lsBottomBlock: {
    gap: 6,
  },
  lsTimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  lsTimeReadout: {
    color: 'rgba(255, 255, 255, 0.92)',
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    textShadowColor: 'rgba(0, 0, 0, 0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  lsSegmentReadout: {
    color: 'rgba(255, 255, 255, 0.72)',
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    textShadowColor: 'rgba(0, 0, 0, 0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  lsScrubberHit: {
    height: 24,
    justifyContent: 'center',
    position: 'relative',
  },
  lsScrubberTrack: {
    height: 5,
    borderRadius: 2.5,
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
    overflow: 'hidden',
  },
  lsScrubberFill: {
    height: '100%',
    backgroundColor: '#E50914',
  },
  lsScrubberThumb: {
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
  lsScrubberThumbActive: {
    transform: [{ scale: 1.25 }],
    backgroundColor: '#E50914',
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  lsScrubTooltipWrap: {
    position: 'absolute',
    bottom: 26,
    marginLeft: -28,
  },
  lsScrubTooltip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  lsScrubTooltipTxt: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  lsBottomActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    position: 'relative',
  },
  lsBottomLeftRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'transparent',
  },
  lsAvatarPill: {
    height: 42,
    paddingLeft: 8,
    paddingRight: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  lsAvatarThumb: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: '#E50914',
  },
  lsAvatarThumbFallback: {
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lsAvatarPillTxt: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
  },
  lsCircleActionBtn: {
    width: 42,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lsBottomRightCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  lsRightPillBtn: {
    height: 42,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  lsRightPillTxt: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
  },
  lsSpeedPopoverWrap: {
    position: 'absolute',
    right: 128,
    bottom: 50,
    zIndex: 35,
  },
  lsSpeedPopover: {
    padding: 8,
    gap: 4,
    minWidth: 112,
  },
  lsPopoverItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 16,
  },
  lsPopoverItemActive: {
    backgroundColor: 'rgba(229, 9, 20, 0.78)',
  },
  lsPopoverItemTxt: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
  },
  lsMorePopoverWrap: {
    position: 'absolute',
    right: 0,
    bottom: 52,
    zIndex: 35,
  },
  lsMorePopover: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    gap: 2,
    minWidth: 256,
    borderRadius: 40,
    elevation: 18,
  },
  lsMorePopoverRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 13,
    paddingVertical: 7,
    paddingHorizontal: 6,
    borderRadius: 16,
  },
  lsMorePopoverIconBadge: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  lsMorePopoverText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'left',
    flexShrink: 1,
  },
  lsMorePopoverActiveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#30D158',
    marginLeft: 'auto',
  },
  lsScreenLockOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 45,
    backgroundColor: 'transparent',
  },
  lsScreenLockPillWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignItems: 'center',
  },
  lsScreenLockPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 40,
    maxWidth: 370,
  },
  lsScreenLockBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(251, 191, 36, 0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lsScreenLockTxtCol: {
    flexShrink: 1,
  },
  lsScreenLockTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  lsScreenLockSub: {
    color: 'rgba(255, 255, 255, 0.72)',
    fontSize: 12,
    fontWeight: '500',
  },
  /* Error state */
  loadingState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#000000',
    paddingHorizontal: 28,
  },
  loadingCard: {
    width: '100%',
    maxWidth: 320,
  },
  loadingCardContent: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 28,
    paddingHorizontal: 22,
    gap: 12,
  },
  loadingTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  retryBtn: {
    marginTop: 6,
    backgroundColor: COLORS.accent,
    paddingHorizontal: 24,
    paddingVertical: 11,
    borderRadius: 40,
  },
  retryBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  toastWrap: {
    position: 'absolute',
    left: 24,
    right: 24,
    alignItems: 'center',
    zIndex: 25,
  },
  toastPill: {
    minHeight: 36,
  },
  toastContent: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  toastText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  bottomInfoMaskWrap: {
    width: '100%',
  },
  bottomInfoAnimatedInner: {
    paddingVertical: 6,
  },
});
