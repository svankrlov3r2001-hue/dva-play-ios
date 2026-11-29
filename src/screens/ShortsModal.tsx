import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  AppState,
  Easing,
  FlatList,
  Image,
  LayoutChangeEvent,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import { useVideoPlayer, VideoView } from 'expo-video';
import * as Haptics from 'expo-haptics';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BouncyButton } from '../components/BouncyButton';
import { GlassSurface } from '../components/GlassSurface';
import { COLORS, RADII } from '../constants/config';
import { toggleWishlistApi } from '../services/api';
import { setNativeVideoPlaybackActive } from '../services/localMediaServer';
import {
  clearShortsCache,
  fetchShortsBatch,
  loadShortSubtitles,
  pickNonOverlappingWindow,
  prefetchShortSegment,
  ShortClipItem,
  ShortSubtitleCue,
} from '../services/shortsService';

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

const INITIAL_BATCH_COUNT = 15;
const NEXT_BATCH_COUNT = 12;
const FETCH_MORE_THRESHOLD = 4;
const DOUBLE_TAP_DELAY_MS = 230;
const LANDSCAPE_HUD_HIDE_MS = 4000;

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
    } else if (cue.start > currentTime + 1) {
      break;
    }
  }
  return activeLines.join('\n').trim();
}

function nextSubLang(cur: SubtitleLangMode): SubtitleLangMode {
  if (cur === 'vn') return 'en';
  if (cur === 'en') return 'off';
  return 'vn';
}

function subLangLabel(mode: SubtitleLangMode): string {
  if (mode === 'vn') return 'VN';
  if (mode === 'en') return 'EN';
  return 'Tắt';
}

interface ShortItemCardProps {
  item: ShortClipItem;
  index: number;
  isActive: boolean;
  shouldMountPlayer: boolean;
  itemWidth: number;
  itemHeight: number;
  isLandscape: boolean;
  isMuted: boolean;
  subLang: SubtitleLangMode;
  showPanHint: boolean;
  usedWindowsRef: React.MutableRefObject<Map<string, Array<{ start: number; end: number }>>>;
  seenKeysRef: React.MutableRefObject<Set<string>>;
  onToggleMute: () => void;
  onCycleSubLang: () => void;
  onToggleLandscape: () => void;
  onAutoAdvance: (fromIndex: number) => void;
  onClose: () => void;
  onOpenFullMovie: (item: ShortClipItem, currentTimeSec: number) => void;
  onWishlistChanged: (videosId: number, inWishlist: boolean) => void;
  onShowToast: (message: string) => void;
}

const ShortItemCard = React.memo(function ShortItemCard({
  item,
  index,
  isActive,
  shouldMountPlayer,
  itemWidth,
  itemHeight,
  isLandscape,
  isMuted,
  subLang,
  showPanHint,
  usedWindowsRef,
  seenKeysRef,
  onToggleMute,
  onCycleSubLang,
  onToggleLandscape,
  onAutoAdvance,
  onClose,
  onOpenFullMovie,
  onWishlistChanged,
  onShowToast,
}: ShortItemCardProps) {
  const insets = useSafeAreaInsets();
  const [windowStart, setWindowStart] = useState<number>(item.startSec);
  const [windowEnd, setWindowEnd] = useState<number>(item.endSec);
  const windowStartRef = useRef<number>(item.startSec);
  const windowEndRef = useRef<number>(item.endSec);
  const windowValidatedRef = useRef<boolean>(false);

  const [currentTime, setCurrentTime] = useState<number>(item.startSec);
  const currentTimeRef = useRef<number>(item.startSec);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isBuffering, setIsBuffering] = useState<boolean>(true);
  const [userPaused, setUserPaused] = useState<boolean>(false);
  const userPausedRef = useRef<boolean>(false);
  const autoAdvancedRef = useRef<boolean>(false);
  const initialSeekDoneRef = useRef<boolean>(false);

  const [cues, setCues] = useState<ShortSubtitleCue[]>([]);
  const [wishlistBusy, setWishlistBusy] = useState<boolean>(false);
  const [inWishlist, setInWishlist] = useState<boolean>(item.inWishlist);

  // Landscape HUD & scrubber state
  const [landscapeHudVisible, setLandscapeHudVisible] = useState<boolean>(true);
  const [isScrubbing, setIsScrubbing] = useState<boolean>(false);
  const isScrubbingRef = useRef<boolean>(false);
  const [scrubPreviewSec, setScrubPreviewSec] = useState<number>(item.startSec);
  const scrubTrackWidthRef = useRef<number>(1);
  const landscapeHudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Portrait 360-style horizontal pan state
  const videoWidth = useMemo(
    () => (isLandscape ? itemWidth : Math.max(itemWidth, itemHeight * (16 / 9))),
    [isLandscape, itemWidth, itemHeight]
  );
  const maxPanX = useMemo(
    () => (isLandscape ? 0 : Math.max(0, (videoWidth - itemWidth) / 2)),
    [isLandscape, videoWidth, itemWidth]
  );

  const panX = useRef(new Animated.Value(0)).current;
  const panValRef = useRef<number>(0);
  const panStartOffsetRef = useRef<number>(0);
  const [isPannedOffCenter, setIsPannedOffCenter] = useState<boolean>(false);
  const maxPanXRef = useRef<number>(maxPanX);
  maxPanXRef.current = maxPanX;
  const isLandscapeRef = useRef<boolean>(isLandscape);
  isLandscapeRef.current = isLandscape;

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

  // Reset pan when switching to landscape or changing dimensions
  useEffect(() => {
    panX.stopAnimation();
    panX.setValue(0);
    panValRef.current = 0;
    setIsPannedOffCenter(false);
  }, [isLandscape, itemWidth, itemHeight, panX]);

  // Track Animated.Value for panValRef
  useEffect(() => {
    const id = panX.addListener(({ value }) => {
      panValRef.current = value;
    });
    return () => {
      panX.removeListener(id);
    };
  }, [panX]);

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
      setIsPannedOffCenter(false);
      if (withFeedback) {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        triggerCenterFeedback('scan-outline');
      }
    },
    [panX, triggerCenterFeedback]
  );

  // Horizontal PanResponder that NEVER blocks vertical FlatList swipes
  const horizontalPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_evt, gs) => {
        if (isLandscapeRef.current || maxPanXRef.current <= 4) return false;
        return Math.abs(gs.dx) > Math.abs(gs.dy) && Math.abs(gs.dx) > 8;
      },
      onMoveShouldSetPanResponderCapture: (_evt, gs) => {
        if (isLandscapeRef.current || maxPanXRef.current <= 4) return false;
        return Math.abs(gs.dx) > Math.abs(gs.dy) * 1.25 && Math.abs(gs.dx) > 10;
      },
      onPanResponderGrant: () => {
        panX.stopAnimation();
        panStartOffsetRef.current = panValRef.current;
      },
      onPanResponderMove: (_evt, gs) => {
        const limit = maxPanXRef.current;
        const raw = panStartOffsetRef.current + gs.dx;
        const clamped = Math.max(-limit, Math.min(limit, raw));
        panX.setValue(clamped);
        panValRef.current = clamped;
      },
      onPanResponderRelease: (_evt, gs) => {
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
        setIsPannedOffCenter(Math.abs(clamped) > 14);
      },
      onPanResponderTerminate: () => {
        const limit = maxPanXRef.current;
        const clamped = Math.max(-limit, Math.min(limit, panValRef.current));
        Animated.spring(panX, {
          toValue: clamped,
          stiffness: 180,
          damping: 22,
          useNativeDriver: true,
        }).start();
        setIsPannedOffCenter(Math.abs(clamped) > 14);
      },
    })
  ).current;

  // Load subtitles when mounted and subLang !== 'off'
  useEffect(() => {
    let cancelled = false;
    if (!shouldMountPlayer || subLang === 'off') {
      setCues([]);
      return;
    }
    const itemForSub: ShortClipItem = {
      ...item,
      startSec: windowStart,
      endSec: windowEnd,
    };
    loadShortSubtitles(itemForSub, subLang)
      .then((loaded) => {
        if (!cancelled) setCues(loaded || []);
      })
      .catch(() => {
        if (!cancelled) setCues([]);
      });
    return () => {
      cancelled = true;
    };
  }, [shouldMountPlayer, subLang, item, windowStart, windowEnd]);

  // Landscape HUD auto-hide timer
  const scheduleLandscapeHudHide = useCallback(() => {
    if (landscapeHudTimerRef.current) {
      clearTimeout(landscapeHudTimerRef.current);
      landscapeHudTimerRef.current = null;
    }
    if (!isLandscapeRef.current) return;
    landscapeHudTimerRef.current = setTimeout(() => {
      if (!isScrubbingRef.current && !userPausedRef.current) {
        setLandscapeHudVisible(false);
      }
    }, LANDSCAPE_HUD_HIDE_MS);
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

  // Cleanup tap timer on unmount
  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
    };
  }, []);

  const activeSubtitle = useMemo(() => {
    if (subLang === 'off') return '';
    return findActiveSubtitleText(cues, isScrubbing ? scrubPreviewSec : currentTime);
  }, [subLang, cues, isScrubbing, scrubPreviewSec, currentTime]);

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
  }, [isLandscape, recenterPan, scheduleLandscapeHudHide]);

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

  return (
    <View style={[styles.itemPage, { width: itemWidth, height: itemHeight }]}>
      {/* Video Viewport with horizontal 360-style pan in portrait */}
      <View
        style={[styles.videoViewport, { width: itemWidth, height: itemHeight }]}
        {...horizontalPanResponder.panHandlers}
      >
        <Pressable
          style={styles.videoPressFill}
          onPress={handleViewportTap}
        >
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
                isMuted={isMuted}
                isLandscape={isLandscape}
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
                onUserPausedChange={(paused) => {
                  userPausedRef.current = paused;
                  setUserPaused(paused);
                  triggerCenterFeedback(paused ? 'pause' : 'play');
                }}
                onAutoAdvance={onAutoAdvance}
              />
            ) : item.posterUrl ? (
              <Image
                source={{ uri: item.posterUrl }}
                style={StyleSheet.absoluteFill}
                resizeMode="cover"
                blurRadius={8}
              />
            ) : (
              <View style={[StyleSheet.absoluteFill, { backgroundColor: COLORS.bg }]} />
            )}
          </Animated.View>
        </Pressable>
      </View>

      {/* Buffering Indicator */}
      {isActive && isBuffering && !userPaused ? (
        <View pointerEvents="none" style={styles.centerOverlay}>
          <GlassSurface radius={RADII.pill} style={styles.bufferingPill} contentStyle={styles.bufferingInner}>
            <ActivityIndicator size="small" color="#FFFFFF" />
          </GlassSurface>
        </View>
      ) : null}

      {/* Center Play / Pause / Recenter Feedback */}
      {centerFeedbackIcon ? (
        <View pointerEvents="none" style={styles.centerOverlay}>
          <Animated.View
            style={[
              styles.centerFeedbackCircle,
              {
                opacity: centerFeedbackOpacity,
                transform: [{ scale: centerFeedbackScale }],
              },
            ]}
          >
            <Ionicons name={centerFeedbackIcon} size={34} color="#FFFFFF" />
          </Animated.View>
        </View>
      ) : null}

      {/* Paused persistent indicator in portrait */}
      {!isLandscape && isActive && userPaused && !centerFeedbackIcon ? (
        <View pointerEvents="none" style={styles.centerOverlay}>
          <View style={styles.pausedBadge}>
            <Ionicons name="play" size={34} color="#FFFFFF" style={{ marginLeft: 3 }} />
          </View>
        </View>
      ) : null}

      {/* ===================== PORTRAIT OVERLAY ===================== */}
      {!isLandscape ? (
        <>
          {/* Top & Bottom Scrim Gradients */}
          <LinearGradient
            pointerEvents="none"
            colors={['rgba(7, 9, 15, 0.72)', 'rgba(7, 9, 15, 0)']}
            style={[styles.topGradient, { height: insets.top + 88 }]}
          />
          <LinearGradient
            pointerEvents="none"
            colors={['rgba(7, 9, 15, 0)', 'rgba(7, 9, 15, 0.72)', 'rgba(7, 9, 15, 0.94)']}
            locations={[0, 0.55, 1]}
            style={[styles.bottomGradient, { height: Math.max(240, insets.bottom + 215) }]}
          />

          {/* Top Bar */}
          <View style={[styles.topBar, { top: Math.max(insets.top + 8, 16) }]}>
            <BouncyButton
              onPress={onClose}
              accessibilityLabel="Đóng Shorts"
              style={styles.topCircleBtnWrap}
            >
              <GlassSurface radius={22} intensity={26} style={styles.topCircleBtn} contentStyle={styles.centeredFill}>
                <Ionicons name="close" size={22} color="#FFFFFF" />
              </GlassSurface>
            </BouncyButton>

            <GlassSurface radius={RADII.pill} intensity={24} style={styles.shortsPill} contentStyle={styles.shortsPillContent}>
              <View style={styles.shortsLiveDot} />
              <Text style={styles.shortsPillText}>Shorts</Text>
            </GlassSurface>

            <GlassSurface radius={RADII.pill} intensity={24} style={styles.timeBadge} contentStyle={styles.timeBadgeContent}>
              <Text style={styles.timeBadgeText}>
                {formatClock(displayedSec)} / {formatClock(windowEnd)}
              </Text>
            </GlassSurface>
          </View>

          {/* Subtle Horizontal Pan Hint Pill (auto-fades after 3s on first entry) */}
          {isActive && showPanHint ? (
            <View pointerEvents="none" style={[styles.panHintWrap, { top: Math.max(insets.top + 64, 72) }]}>
              <GlassSurface radius={RADII.pill} intensity={24} style={styles.panHintPill} contentStyle={styles.panHintContent}>
                <Ionicons name="swap-horizontal-outline" size={14} color={COLORS.textSecondary} />
                <Text style={styles.panHintText}>Kéo ngang để lia góc nhìn</Text>
              </GlassSurface>
            </View>
          ) : null}

          {/* Recenter Button when user panned horizontally */}
          {isActive && isPannedOffCenter && !showPanHint ? (
            <View style={[styles.panHintWrap, { top: Math.max(insets.top + 64, 72) }]}>
              <BouncyButton onPress={() => recenterPan(true)}>
                <GlassSurface radius={RADII.pill} intensity={26} style={styles.recenterPill} contentStyle={styles.panHintContent}>
                  <Ionicons name="scan-outline" size={14} color="#FFFFFF" />
                  <Text style={styles.recenterText}>Căn giữa</Text>
                </GlassSurface>
              </BouncyButton>
            </View>
          ) : null}

          {/* Active Subtitle Cue (above bottom info) */}
          {isActive && activeSubtitle ? (
            <View
              pointerEvents="none"
              style={[
                styles.portraitSubtitleWrap,
                { bottom: Math.max(insets.bottom + 158, 172) },
              ]}
            >
              <View style={styles.subtitleBox}>
                <Text style={styles.subtitleText}>{activeSubtitle}</Text>
              </View>
            </View>
          ) : null}

          {/* Bottom-Left Movie Metadata */}
          <View
            pointerEvents="box-none"
            style={[
              styles.bottomLeftInfo,
              { bottom: Math.max(insets.bottom + 24, 30) },
            ]}
          >
            <View style={styles.metaPillsRow}>
              {item.isTvSeries && item.episodeLabel ? (
                <View style={styles.episodePill}>
                  <Text style={styles.episodePillText}>{item.episodeLabel}</Text>
                </View>
              ) : null}
              <View style={styles.windowPill}>
                <Ionicons name="time-outline" size={11} color="#E2E8F0" />
                <Text style={styles.windowPillText}>
                  Đoạn {formatClock(windowStart)} – {formatClock(windowEnd)}
                </Text>
              </View>
            </View>

            <Text style={styles.movieTitle} numberOfLines={2}>
              {item.title}
            </Text>

            {item.description ? (
              <Text style={styles.movieDesc} numberOfLines={2}>
                {item.description}
              </Text>
            ) : null}
          </View>

          {/* Right Vertical Action Column */}
          <View
            style={[
              styles.rightActionColumn,
              { bottom: Math.max(insets.bottom + 26, 32) },
            ]}
          >
            {/* 1. Xem đầy đủ */}
            <BouncyButton
              onPress={handleOpenFullPress}
              accessibilityLabel="Xem đầy đủ"
              style={styles.actionBtnItem}
            >
              <GlassSurface
                radius={24}
                intensity={28}
                style={[
                  styles.actionIconCircle,
                  item.videosId > 0 ? styles.actionIconAccent : styles.actionIconDisabled,
                ]}
                contentStyle={styles.centeredFill}
              >
                <Ionicons name="film-outline" size={22} color="#FFFFFF" />
              </GlassSurface>
              <Text style={styles.actionLabel}>Xem đầy đủ</Text>
            </BouncyButton>

            {/* 2. Tủ phim */}
            <BouncyButton
              onPress={handleWishlistPress}
              disabled={wishlistBusy}
              accessibilityLabel="Tủ phim"
              style={styles.actionBtnItem}
            >
              <GlassSurface
                radius={24}
                intensity={28}
                style={[
                  styles.actionIconCircle,
                  inWishlist ? styles.actionIconSaved : undefined,
                  item.videosId <= 0 ? styles.actionIconDisabled : undefined,
                ]}
                contentStyle={styles.centeredFill}
              >
                <Ionicons
                  name={inWishlist ? 'bookmark' : 'bookmark-outline'}
                  size={22}
                  color={inWishlist ? COLORS.accentGold : '#FFFFFF'}
                />
              </GlassSurface>
              <Text style={styles.actionLabel}>{inWishlist ? 'Đã lưu' : 'Tủ phim'}</Text>
            </BouncyButton>

            {/* 3. Phụ đề */}
            <BouncyButton
              onPress={onCycleSubLang}
              accessibilityLabel="Chuyển phụ đề"
              style={styles.actionBtnItem}
            >
              <GlassSurface
                radius={24}
                intensity={28}
                style={styles.actionIconCircle}
                contentStyle={styles.centeredFill}
              >
                <Ionicons
                  name="chatbox-ellipses-outline"
                  size={22}
                  color={subLang === 'off' ? COLORS.muted : '#FFFFFF'}
                />
                <View style={[styles.subMiniBadge, subLang === 'off' && styles.subMiniBadgeOff]}>
                  <Text style={styles.subMiniBadgeText}>{subLangLabel(subLang)}</Text>
                </View>
              </GlassSurface>
              <Text style={styles.actionLabel}>Phụ đề</Text>
            </BouncyButton>

            {/* 4. Xoay ngang */}
            <BouncyButton
              onPress={onToggleLandscape}
              accessibilityLabel="Xoay ngang toàn màn hình"
              style={styles.actionBtnItem}
            >
              <GlassSurface
                radius={24}
                intensity={28}
                style={styles.actionIconCircle}
                contentStyle={styles.centeredFill}
              >
                <Ionicons name="phone-landscape-outline" size={22} color="#FFFFFF" />
              </GlassSurface>
              <Text style={styles.actionLabel}>Xoay ngang</Text>
            </BouncyButton>

            {/* 5. Âm thanh */}
            <BouncyButton
              onPress={onToggleMute}
              accessibilityLabel={isMuted ? 'Bật âm thanh' : 'Tắt âm thanh'}
              style={styles.actionBtnItem}
            >
              <GlassSurface
                radius={24}
                intensity={28}
                style={styles.actionIconCircle}
                contentStyle={styles.centeredFill}
              >
                <Ionicons
                  name={isMuted ? 'volume-mute-outline' : 'volume-high-outline'}
                  size={22}
                  color={isMuted ? COLORS.danger : '#FFFFFF'}
                />
              </GlassSurface>
              <Text style={styles.actionLabel}>{isMuted ? 'Tắt tiếng' : 'Âm thanh'}</Text>
            </BouncyButton>
          </View>

          {/* Thin Progress Bar at Bottom Edge */}
          <View pointerEvents="none" style={[styles.portraitProgressTrack, { bottom: Math.max(insets.bottom + 6, 8) }]}>
            <View style={[styles.portraitProgressFill, { width: `${progressRatio * 100}%` }]} />
          </View>
        </>
      ) : (
        /* ===================== LANDSCAPE FULLSCREEN HUD ===================== */
        <>
          {/* Landscape Subtitle (positioned above bottom bar) */}
          {isActive && activeSubtitle ? (
            <View
              pointerEvents="none"
              style={[
                styles.landscapeSubtitleWrap,
                { bottom: landscapeHudVisible ? Math.max(insets.bottom + 94, 102) : Math.max(insets.bottom + 24, 30) },
              ]}
            >
              <View style={styles.subtitleBox}>
                <Text style={[styles.subtitleText, styles.landscapeSubtitleText]}>{activeSubtitle}</Text>
              </View>
            </View>
          ) : null}

          {landscapeHudVisible ? (
            <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
              <LinearGradient
                pointerEvents="none"
                colors={['rgba(7, 9, 15, 0.78)', 'rgba(7, 9, 15, 0)']}
                style={styles.landscapeTopGrad}
              />
              <LinearGradient
                pointerEvents="none"
                colors={['rgba(7, 9, 15, 0)', 'rgba(7, 9, 15, 0.88)']}
                style={styles.landscapeBottomGrad}
              />

              {/* Landscape Top Bar */}
              <View
                style={[
                  styles.landscapeTopBar,
                  {
                    paddingTop: Math.max(insets.top + 8, 14),
                    paddingLeft: Math.max(insets.left + 16, 22),
                    paddingRight: Math.max(insets.right + 16, 22),
                  },
                ]}
              >
                <View style={styles.landscapeTopLeft}>
                  <BouncyButton onPress={onToggleLandscape} accessibilityLabel="Quay lại dọc">
                    <GlassSurface radius={20} intensity={26} style={styles.landscapeIconBtn} contentStyle={styles.centeredFill}>
                      <Ionicons name="phone-portrait-outline" size={20} color="#FFFFFF" />
                    </GlassSurface>
                  </BouncyButton>

                  <View style={styles.landscapeTitleGroup}>
                    <Text style={styles.landscapeTitle} numberOfLines={1}>
                      {item.title}
                    </Text>
                    <Text style={styles.landscapeSubtitleMeta} numberOfLines={1}>
                      {item.isTvSeries && item.episodeLabel ? `${item.episodeLabel} • ` : ''}
                      Đoạn {formatClock(windowStart)} – {formatClock(windowEnd)}
                    </Text>
                  </View>
                </View>

                <View style={styles.landscapeTopRight}>
                  {item.videosId > 0 ? (
                    <BouncyButton onPress={handleOpenFullPress}>
                      <GlassSurface radius={RADII.pill} intensity={26} style={styles.landscapeFullBtn} contentStyle={styles.landscapeFullBtnContent}>
                        <Ionicons name="film-outline" size={16} color="#FFFFFF" />
                        <Text style={styles.landscapeFullBtnText}>Xem đầy đủ</Text>
                      </GlassSurface>
                    </BouncyButton>
                  ) : null}

                  <BouncyButton onPress={onClose} accessibilityLabel="Đóng Shorts">
                    <GlassSurface radius={20} intensity={26} style={styles.landscapeIconBtn} contentStyle={styles.centeredFill}>
                      <Ionicons name="close" size={20} color="#FFFFFF" />
                    </GlassSurface>
                  </BouncyButton>
                </View>
              </View>

              {/* Landscape Center Playback Controls */}
              <View pointerEvents="box-none" style={styles.landscapeCenterRow}>
                <BouncyButton onPress={() => handleRelativeSeek(-10)} accessibilityLabel="Tua lùi 10 giây">
                  <GlassSurface radius={26} intensity={26} style={styles.landscapeSeekBtn} contentStyle={styles.centeredFill}>
                    <Ionicons name="play-back" size={22} color="#FFFFFF" />
                    <Text style={styles.landscapeSeekTxt}>10s</Text>
                  </GlassSurface>
                </BouncyButton>

                <BouncyButton
                  onPress={() => {
                    playerControlRef.current?.togglePlayPause();
                    scheduleLandscapeHudHide();
                  }}
                  accessibilityLabel={isPlaying ? 'Tạm dừng' : 'Phát'}
                >
                  <GlassSurface radius={34} intensity={30} style={styles.landscapePlayBtn} contentStyle={styles.centeredFill}>
                    <Ionicons
                      name={isPlaying && !userPaused ? 'pause' : 'play'}
                      size={32}
                      color="#FFFFFF"
                      style={isPlaying && !userPaused ? undefined : { marginLeft: 3 }}
                    />
                  </GlassSurface>
                </BouncyButton>

                <BouncyButton onPress={() => handleRelativeSeek(10)} accessibilityLabel="Tua tới 10 giây">
                  <GlassSurface radius={26} intensity={26} style={styles.landscapeSeekBtn} contentStyle={styles.centeredFill}>
                    <Ionicons name="play-forward" size={22} color="#FFFFFF" />
                    <Text style={styles.landscapeSeekTxt}>10s</Text>
                  </GlassSurface>
                </BouncyButton>
              </View>

              {/* Landscape Bottom Scrubber & Quick Controls */}
              <View
                style={[
                  styles.landscapeBottomBar,
                  {
                    paddingBottom: Math.max(insets.bottom + 12, 16),
                    paddingLeft: Math.max(insets.left + 20, 24),
                    paddingRight: Math.max(insets.right + 20, 24),
                  },
                ]}
              >
                {/* Scrubber scoped to [windowStart, windowEnd] */}
                <View style={styles.scrubberRow}>
                  <Text style={styles.scrubberTimeText}>
                    {formatClock(relativeElapsedSec)}
                  </Text>

                  <View
                    style={styles.scrubberTouchArea}
                    onLayout={handleScrubTrackLayout}
                    onStartShouldSetResponder={() => true}
                    onMoveShouldSetResponder={() => true}
                    onResponderGrant={(e) => handleScrubGrant(e.nativeEvent.locationX)}
                    onResponderMove={(e) => handleScrubMove(e.nativeEvent.locationX)}
                    onResponderRelease={(e) => handleScrubRelease(e.nativeEvent.locationX)}
                  >
                    <View style={styles.scrubberTrackBg}>
                      <View style={[styles.scrubberTrackFill, { width: `${progressRatio * 100}%` }]} />
                    </View>
                    <View
                      style={[
                        styles.scrubberThumb,
                        { left: `${progressRatio * 100}%` },
                        isScrubbing && styles.scrubberThumbActive,
                      ]}
                    />
                  </View>

                  <Text style={styles.scrubberTimeText}>
                    {formatClock(clipSpan)}
                  </Text>
                </View>

                <View style={styles.landscapeBottomActions}>
                  <Text style={styles.landscapeExactRange}>
                    Mốc phim: {formatClock(displayedSec)} / {formatClock(windowEnd)}
                  </Text>

                  <View style={styles.landscapeBottomRightBtns}>
                    <BouncyButton onPress={onCycleSubLang}>
                      <GlassSurface radius={RADII.pill} intensity={24} style={styles.landscapePillBtn} contentStyle={styles.landscapePillContent}>
                        <Ionicons
                          name="chatbox-ellipses-outline"
                          size={16}
                          color={subLang === 'off' ? COLORS.muted : '#FFFFFF'}
                        />
                        <Text style={styles.landscapePillText}>Phụ đề: {subLangLabel(subLang)}</Text>
                      </GlassSurface>
                    </BouncyButton>

                    <BouncyButton onPress={onToggleMute}>
                      <GlassSurface radius={RADII.pill} intensity={24} style={styles.landscapePillBtn} contentStyle={styles.landscapePillContent}>
                        <Ionicons
                          name={isMuted ? 'volume-mute-outline' : 'volume-high-outline'}
                          size={16}
                          color={isMuted ? COLORS.danger : '#FFFFFF'}
                        />
                        <Text style={styles.landscapePillText}>{isMuted ? 'Tắt tiếng' : 'Âm thanh'}</Text>
                      </GlassSurface>
                    </BouncyButton>

                    <BouncyButton onPress={onToggleLandscape}>
                      <GlassSurface radius={RADII.pill} intensity={24} style={styles.landscapePillBtn} contentStyle={styles.landscapePillContent}>
                        <Ionicons name="phone-portrait-outline" size={16} color="#FFFFFF" />
                        <Text style={styles.landscapePillText}>Về dọc</Text>
                      </GlassSurface>
                    </BouncyButton>
                  </View>
                </View>
              </View>
            </View>
          ) : null}
        </>
      )}
    </View>
  );
});

interface ShortItemPlayerSurfaceProps {
  item: ShortClipItem;
  index: number;
  isActive: boolean;
  isMuted: boolean;
  isLandscape: boolean;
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
  onUserPausedChange: (paused: boolean) => void;
  onAutoAdvance: (fromIndex: number) => void;
}

function ShortItemPlayerSurface({
  item,
  index,
  isActive,
  isMuted,
  isLandscape,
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
  onUserPausedChange,
  onAutoAdvance,
}: ShortItemPlayerSurfaceProps) {
  const isActiveRef = useRef<boolean>(isActive);
  isActiveRef.current = isActive;
  const isMutedRef = useRef<boolean>(isMuted);
  isMutedRef.current = isMuted;

  const source = useMemo(
    () => ({
      uri: item.videoUrl,
      contentType: 'progressive' as const,
      metadata: {
        title: item.title,
        artist: 'Đặng Việt Anh',
      },
    }),
    [item.videoUrl, item.title]
  );

  const player = useVideoPlayer(source, (p) => {
    p.timeUpdateEventInterval = 0.2;
    p.keepScreenOnWhilePlaying = true;
    p.loop = false;
    p.muted = true;
    p.volume = 0;
  });

  // Expose imperative play/pause & seek controls to parent card
  useEffect(() => {
    controlRef.current = {
      togglePlayPause: () => {
        if (!isActiveRef.current) return;
        const nextPaused = !userPausedRef.current;
        onUserPausedChange(nextPaused);
        try {
          if (nextPaused) {
            player.pause();
          } else {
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
        try {
          player.currentTime = clamped;
          onTimeUpdate(clamped);
          if (isActiveRef.current && !userPausedRef.current) {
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
    onUserPausedChange,
    onTimeUpdate,
    userPausedRef,
    windowStartRef,
    windowEndRef,
    autoAdvancedRef,
  ]);

  // Listen to AVPlayer status, playing state, and time updates
  useEffect(() => {
    const statusSub = player.addListener('statusChange', (ev) => {
      if (ev.status === 'loading') {
        onBufferingChange(true);
      } else if (ev.status === 'readyToPlay') {
        onBufferingChange(false);

        // Validate 5-minute window against actual video duration
        const dur = Number(player.duration || 0);
        if (dur > 0 && !windowValidatedRef.current) {
          windowValidatedRef.current = true;
          const validated = pickNonOverlappingWindow(
            item.fileKey,
            dur,
            item.startSec,
            usedWindowsRef.current
          );
          onWindowResolved(validated.startSec, validated.endSec);
          seenKeysRef.current.add(
            `${item.fileKey}|${Math.floor(validated.startSec / 60)}`
          );
        }

        // Initial seek into the start of the 5-minute window for instant playback
        if (!initialSeekDoneRef.current) {
          initialSeekDoneRef.current = true;
          try {
            player.currentTime = windowStartRef.current;
            onTimeUpdate(windowStartRef.current);
          } catch {}
        }

        try {
          if (isActiveRef.current && !userPausedRef.current) {
            player.muted = isMutedRef.current;
            player.volume = isMutedRef.current ? 0 : 1;
            player.play();
          } else {
            player.muted = true;
            player.volume = 0;
            player.pause();
          }
        } catch {}
      } else if (ev.status === 'error') {
        onBufferingChange(false);
      }
    });

    const playingSub = player.addListener('playingChange', (ev) => {
      onPlayingChange(Boolean(ev.isPlaying));
      if (ev.isPlaying) {
        onBufferingChange(false);
      }
    });

    const timeSub = player.addListener('timeUpdate', (ev) => {
      const t = Number(ev.currentTime || 0);
      if (!isScrubbingRef.current) {
        onTimeUpdate(t);
      }
      if (
        isActiveRef.current &&
        !isScrubbingRef.current &&
        !autoAdvancedRef.current &&
        windowEndRef.current > windowStartRef.current &&
        t >= windowEndRef.current
      ) {
        autoAdvancedRef.current = true;
        try {
          player.pause();
        } catch {}
        onAutoAdvance(index);
      }
    });

    return () => {
      statusSub.remove();
      playingSub.remove();
      timeSub.remove();
    };
  }, [
    player,
    index,
    item.fileKey,
    item.startSec,
    windowStartRef,
    windowEndRef,
    windowValidatedRef,
    initialSeekDoneRef,
    userPausedRef,
    autoAdvancedRef,
    isScrubbingRef,
    usedWindowsRef,
    seenKeysRef,
    onWindowResolved,
    onTimeUpdate,
    onPlayingChange,
    onBufferingChange,
    onAutoAdvance,
  ]);

  // Sync active/inactive & mute transitions immediately
  useEffect(() => {
    try {
      if (isActive) {
        autoAdvancedRef.current = false;
        const cur = Number(player.currentTime || 0);
        if (
          initialSeekDoneRef.current &&
          (cur < windowStartRef.current - 2 || cur >= windowEndRef.current - 1)
        ) {
          player.currentTime = windowStartRef.current;
          onTimeUpdate(windowStartRef.current);
        }
        player.muted = isMuted;
        player.volume = isMuted ? 0 : 1;
        if (!userPausedRef.current) {
          player.play();
        }
      } else {
        player.pause();
        player.muted = true;
        player.volume = 0;
        userPausedRef.current = false;
        autoAdvancedRef.current = false;
      }
    } catch {}
  }, [
    isActive,
    isMuted,
    player,
    windowStartRef,
    windowEndRef,
    initialSeekDoneRef,
    userPausedRef,
    autoAdvancedRef,
    onTimeUpdate,
  ]);

  // Pause when app enters background
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        try {
          player.pause();
        } catch {}
      } else if (isActiveRef.current && !userPausedRef.current) {
        try {
          player.play();
        } catch {}
      }
    });
    return () => sub.remove();
  }, [player, userPausedRef]);

  // Pause on unmount to release audio cleanly
  useEffect(() => {
    return () => {
      try {
        player.pause();
        player.muted = true;
      } catch {}
    };
  }, [player]);

  return (
    <VideoView
      player={player}
      style={StyleSheet.absoluteFill}
      contentFit={isLandscape ? 'contain' : 'cover'}
      nativeControls={false}
      allowsPictureInPicture={false}
    />
  );
}

interface ShortsFeedContentProps {
  onClose: () => void;
  onOpenFullMovie: ShortsModalProps['onOpenFullMovie'];
}

function ShortsFeedContent({ onClose, onOpenFullMovie }: ShortsFeedContentProps) {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const [items, setItems] = useState<ShortClipItem[]>([]);
  const [loadingInitial, setLoadingInitial] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string>('');
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [isLandscape, setIsLandscape] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [subLang, setSubLang] = useState<SubtitleLangMode>('vn');
  const [showPanHint, setShowPanHint] = useState<boolean>(true);
  const [toastText, setToastText] = useState<string>('');

  const flatListRef = useRef<FlatList<ShortClipItem> | null>(null);
  const activeIndexRef = useRef<number>(0);
  activeIndexRef.current = activeIndex;
  const fetchingMoreRef = useRef<boolean>(false);
  const seenKeysRef = useRef<Set<string>>(new Set());
  const usedWindowsRef = useRef<Map<string, Array<{ start: number; end: number }>>>(new Map());
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastText(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastText('');
    }, 2200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Fade out portrait horizontal pan hint after 3 seconds
  useEffect(() => {
    const t = setTimeout(() => {
      setShowPanHint(false);
    }, 3000);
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
      const excludeKeys = Array.from(seenKeysRef.current);
      const count = isInitial ? INITIAL_BATCH_COUNT : NEXT_BATCH_COUNT;
      const batch = await fetchShortsBatch(count, excludeKeys);
      if (batch && batch.length > 0) {
        batch.forEach((clip) => {
          seenKeysRef.current.add(
            `${clip.fileKey}|${Math.floor(clip.startSec / 60)}`
          );
        });
        setItems((prev) => {
          const existingIds = new Set(prev.map((x) => x.id));
          const unique = batch.filter((x) => !existingIds.has(x.id));
          return isInitial ? unique : [...prev, ...unique];
        });
      } else if (isInitial) {
        setLoadError('Không tìm thấy video ngắn nào khả dụng lúc này.');
      }
    } catch {
      if (isInitial) {
        setLoadError('Không thể tải danh sách Shorts. Vui lòng thử lại.');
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

  // Prefetch next 2 items + trigger infinite scroll batch fetch
  useEffect(() => {
    if (!items.length) return;
    const next1 = items[activeIndex + 1];
    const next2 = items[activeIndex + 2];
    if (next1) prefetchShortSegment(next1).catch(() => {});
    if (next2) prefetchShortSegment(next2).catch(() => {});

    if (items.length - 1 - activeIndex <= FETCH_MORE_THRESHOLD) {
      void loadBatch(false);
    }
  }, [activeIndex, items, loadBatch]);

  // Keep FlatList locked to activeIndex when orientation / screenHeight changes
  useEffect(() => {
    if (!items.length || !flatListRef.current) return;
    const idx = Math.max(0, Math.min(items.length - 1, activeIndexRef.current));
    const t = setTimeout(() => {
      try {
        flatListRef.current?.scrollToIndex({ index: idx, animated: false });
      } catch {}
    }, 40);
    return () => clearTimeout(t);
  }, [screenHeight, screenWidth, items.length]);

  const handleToggleLandscape = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setIsLandscape((prev) => {
      const next = !prev;
      if (next) {
        ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE_RIGHT).catch(
          () => {}
        );
      } else {
        ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
      }
      return next;
    });
  }, []);

  const handleToggleMute = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setIsMuted((prev) => !prev);
  }, []);

  const handleCycleSubLang = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setSubLang((prev) => {
      const next = nextSubLang(prev);
      showToast(
        next === 'vn'
          ? 'Phụ đề: Tiếng Việt'
          : next === 'en'
          ? 'Phụ đề: Tiếng Anh'
          : 'Đã tắt phụ đề'
      );
      return next;
    });
  }, [showToast]);

  const handleAutoAdvance = useCallback(
    (fromIndex: number) => {
      if (fromIndex !== activeIndexRef.current) return;
      const nextIndex = fromIndex + 1;
      if (nextIndex < items.length) {
        if (isLandscape) {
          // In landscape, switch index directly and keep viewing
          setActiveIndex(nextIndex);
          try {
            flatListRef.current?.scrollToIndex({ index: nextIndex, animated: false });
          } catch {}
        } else {
          try {
            flatListRef.current?.scrollToIndex({ index: nextIndex, animated: true });
          } catch {
            setActiveIndex(nextIndex);
          }
        }
      }
    },
    [items.length, isLandscape]
  );

  const handleCloseClean = useCallback(() => {
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    clearShortsCache().catch(() => {});
    onClose();
  }, [onClose]);

  const handleOpenFullMovieClean = useCallback(
    (clip: ShortClipItem, currentTimeSec: number) => {
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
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

  const viewabilityConfig = useRef({
    itemVisiblePercentThreshold: 60,
  }).current;

  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: Array<{ index?: number | null }> }) => {
      if (!viewableItems || !viewableItems.length) return;
      const primary = viewableItems[0];
      if (typeof primary.index === 'number' && primary.index >= 0) {
        setActiveIndex(primary.index);
      }
    }
  ).current;

  const handleMomentumScrollEnd = useCallback(
    (e: { nativeEvent: { contentOffset: { y: number } } }) => {
      if (screenHeight <= 0) return;
      const idx = Math.round(e.nativeEvent.contentOffset.y / screenHeight);
      if (idx >= 0 && idx < items.length) {
        setActiveIndex(idx);
      }
    },
    [screenHeight, items.length]
  );

  const getItemLayout = useCallback(
    (_data: ArrayLike<ShortClipItem> | null | undefined, index: number) => ({
      length: screenHeight,
      offset: screenHeight * index,
      index,
    }),
    [screenHeight]
  );

  const renderItem = useCallback(
    ({ item, index }: { item: ShortClipItem; index: number }) => (
      <ShortItemCard
        item={item}
        index={index}
        isActive={index === activeIndex}
        shouldMountPlayer={Math.abs(index - activeIndex) <= 1}
        itemWidth={screenWidth}
        itemHeight={screenHeight}
        isLandscape={isLandscape}
        isMuted={isMuted}
        subLang={subLang}
        showPanHint={showPanHint}
        usedWindowsRef={usedWindowsRef}
        seenKeysRef={seenKeysRef}
        onToggleMute={handleToggleMute}
        onCycleSubLang={handleCycleSubLang}
        onToggleLandscape={handleToggleLandscape}
        onAutoAdvance={handleAutoAdvance}
        onClose={handleCloseClean}
        onOpenFullMovie={handleOpenFullMovieClean}
        onWishlistChanged={handleWishlistChanged}
        onShowToast={showToast}
      />
    ),
    [
      activeIndex,
      screenWidth,
      screenHeight,
      isLandscape,
      isMuted,
      subLang,
      showPanHint,
      handleToggleMute,
      handleCycleSubLang,
      handleToggleLandscape,
      handleAutoAdvance,
      handleCloseClean,
      handleOpenFullMovieClean,
      handleWishlistChanged,
      showToast,
    ]
  );

  return (
    <View style={styles.rootContainer}>
      <StatusBar style="light" hidden={isLandscape} />

      {loadingInitial ? (
        <View style={styles.loadingState}>
          <View style={[styles.topBar, { top: Math.max(insets.top + 8, 16) }]}>
            <BouncyButton onPress={handleCloseClean} accessibilityLabel="Đóng Shorts">
              <GlassSurface radius={22} intensity={26} style={styles.topCircleBtn} contentStyle={styles.centeredFill}>
                <Ionicons name="close" size={22} color="#FFFFFF" />
              </GlassSurface>
            </BouncyButton>
            <GlassSurface radius={RADII.pill} intensity={24} style={styles.shortsPill} contentStyle={styles.shortsPillContent}>
              <View style={styles.shortsLiveDot} />
              <Text style={styles.shortsPillText}>Shorts</Text>
            </GlassSurface>
            <View style={{ width: 44 }} />
          </View>
          <GlassSurface radius={RADII.lg} intensity={26} style={styles.loadingCard} contentStyle={styles.loadingCardContent}>
            <ActivityIndicator size="large" color={COLORS.accent} />
            <Text style={styles.loadingTitle}>Đang chuẩn bị thước phim ngắn...</Text>
            <Text style={styles.loadingSub}>Tự động chọn phân đoạn hay nhất cho bạn</Text>
          </GlassSurface>
        </View>
      ) : loadError && items.length === 0 ? (
        <View style={styles.loadingState}>
          <View style={[styles.topBar, { top: Math.max(insets.top + 8, 16) }]}>
            <BouncyButton onPress={handleCloseClean} accessibilityLabel="Đóng Shorts">
              <GlassSurface radius={22} intensity={26} style={styles.topCircleBtn} contentStyle={styles.centeredFill}>
                <Ionicons name="close" size={22} color="#FFFFFF" />
              </GlassSurface>
            </BouncyButton>
            <View style={{ width: 44 }} />
          </View>
          <GlassSurface radius={RADII.lg} intensity={26} style={styles.loadingCard} contentStyle={styles.loadingCardContent}>
            <Ionicons name="film-outline" size={38} color={COLORS.muted} />
            <Text style={styles.loadingTitle}>{loadError}</Text>
            <BouncyButton onPress={() => void loadBatch(true)} style={styles.retryBtn}>
              <Text style={styles.retryBtnText}>Thử lại</Text>
            </BouncyButton>
          </GlassSurface>
        </View>
      ) : (
        <FlatList
          ref={flatListRef}
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          pagingEnabled
          snapToInterval={screenHeight}
          snapToAlignment="start"
          decelerationRate="fast"
          showsVerticalScrollIndicator={false}
          scrollEnabled={!isLandscape}
          windowSize={3}
          initialNumToRender={2}
          maxToRenderPerBatch={2}
          removeClippedSubviews={false}
          getItemLayout={getItemLayout}
          onMomentumScrollEnd={handleMomentumScrollEnd}
          onViewableItemsChanged={onViewableItemsChanged}
          viewabilityConfig={viewabilityConfig}
          onScrollToIndexFailed={() => {}}
          extraData={`${activeIndex}-${isLandscape}-${isMuted}-${subLang}-${showPanHint}`}
        />
      )}

      {/* Floating Toast Pill */}
      {toastText ? (
        <View
          pointerEvents="none"
          style={[styles.toastWrap, { top: Math.max(insets.top + 62, 68) }]}
        >
          <GlassSurface radius={RADII.pill} intensity={30} style={styles.toastPill} contentStyle={styles.toastContent}>
            <Text style={styles.toastText}>{toastText}</Text>
          </GlassSurface>
        </View>
      ) : null}
    </View>
  );
}

export function ShortsModal({
  visible,
  onClose,
  onOpenFullMovie,
}: ShortsModalProps): React.JSX.Element | null {
  const wasVisibleRef = useRef<boolean>(false);

  useEffect(() => {
    if (visible) {
      wasVisibleRef.current = true;
      setNativeVideoPlaybackActive(true);
    } else if (wasVisibleRef.current) {
      wasVisibleRef.current = false;
      setNativeVideoPlaybackActive(false);
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
      clearShortsCache().catch(() => {});
    }
  }, [visible]);

  useEffect(() => {
    return () => {
      if (wasVisibleRef.current) {
        wasVisibleRef.current = false;
        setNativeVideoPlaybackActive(false);
        ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
        clearShortsCache().catch(() => {});
      }
    };
  }, []);

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      animationType="fade"
      presentationStyle="fullScreen"
      statusBarTranslucent
      supportedOrientations={['portrait', 'landscape-left', 'landscape-right']}
      onRequestClose={onClose}
    >
      <ShortsFeedContent onClose={onClose} onOpenFullMovie={onOpenFullMovie} />
    </Modal>
  );
}

const styles = StyleSheet.create({
  rootContainer: {
    flex: 1,
    backgroundColor: COLORS.bg,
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
  centerOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bufferingPill: {
    width: 52,
    height: 52,
  },
  bufferingInner: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerFeedbackCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: 'rgba(10, 12, 20, 0.62)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pausedBadge: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: 'rgba(10, 12, 20, 0.56)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.24)',
    alignItems: 'center',
    justifyContent: 'center',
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
    height: 34,
    paddingHorizontal: 14,
  },
  shortsPillContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  shortsLiveDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: COLORS.accent,
  },
  shortsPillText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  timeBadge: {
    height: 32,
    paddingHorizontal: 11,
  },
  timeBadgeContent: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timeBadgeText: {
    color: '#F1F5F9',
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  panHintWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 9,
  },
  panHintPill: {
    height: 30,
    paddingHorizontal: 12,
  },
  recenterPill: {
    height: 32,
    paddingHorizontal: 13,
  },
  panHintContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  panHintText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  recenterText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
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
  subtitleBox: {
    backgroundColor: 'rgba(7, 9, 15, 0.68)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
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
    backgroundColor: 'rgba(229, 9, 20, 0.85)',
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: RADII.pill,
  },
  episodePillText: {
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '800',
  },
  windowPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: RADII.pill,
  },
  windowPillText: {
    color: '#E2E8F0',
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  movieTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    lineHeight: 23,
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
    right: 12,
    alignItems: 'center',
    gap: 14,
    zIndex: 10,
  },
  actionBtnItem: {
    alignItems: 'center',
    width: 60,
  },
  actionIconCircle: {
    width: 48,
    height: 48,
    marginBottom: 4,
  },
  actionIconAccent: {
    borderWidth: 1,
    borderColor: 'rgba(229, 9, 20, 0.55)',
  },
  actionIconSaved: {
    borderWidth: 1,
    borderColor: 'rgba(251, 191, 36, 0.55)',
  },
  actionIconDisabled: {
    opacity: 0.45,
  },
  actionLabel: {
    color: '#F8FAFC',
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'center',
    textShadowColor: 'rgba(0, 0, 0, 0.85)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  subMiniBadge: {
    position: 'absolute',
    bottom: 4,
    right: 4,
    backgroundColor: COLORS.accent,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 5,
  },
  subMiniBadgeOff: {
    backgroundColor: 'rgba(100, 116, 139, 0.85)',
  },
  subMiniBadgeText: {
    color: '#FFFFFF',
    fontSize: 8.5,
    fontWeight: '800',
  },
  portraitProgressTrack: {
    position: 'absolute',
    left: 16,
    right: 16,
    height: 2.5,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    overflow: 'hidden',
    zIndex: 9,
  },
  portraitProgressFill: {
    height: '100%',
    backgroundColor: COLORS.accent,
    borderRadius: 2,
  },
  /* Landscape HUD styles */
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
    height: 120,
  },
  landscapeTopBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  landscapeTopLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  landscapeTopRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  landscapeIconBtn: {
    width: 40,
    height: 40,
  },
  landscapeTitleGroup: {
    flex: 1,
  },
  landscapeTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  landscapeSubtitleMeta: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  landscapeFullBtn: {
    height: 36,
    paddingHorizontal: 14,
  },
  landscapeFullBtnContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  landscapeFullBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  landscapeCenterRow: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 34,
  },
  landscapeSeekBtn: {
    width: 52,
    height: 52,
  },
  landscapeSeekTxt: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
    marginTop: 1,
  },
  landscapePlayBtn: {
    width: 68,
    height: 68,
  },
  landscapeBottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
  },
  scrubberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 8,
  },
  scrubberTimeText: {
    color: '#F8FAFC',
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    minWidth: 42,
    textAlign: 'center',
  },
  scrubberTouchArea: {
    flex: 1,
    height: 28,
    justifyContent: 'center',
    position: 'relative',
  },
  scrubberTrackBg: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
    overflow: 'hidden',
  },
  scrubberTrackFill: {
    height: '100%',
    backgroundColor: COLORS.accent,
    borderRadius: 2,
  },
  scrubberThumb: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: '#FFFFFF',
    marginLeft: -7,
    top: 7,
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
  },
  scrubberThumbActive: {
    transform: [{ scale: 1.3 }],
    backgroundColor: COLORS.accent,
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  landscapeBottomActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  landscapeExactRange: {
    color: COLORS.muted,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  landscapeBottomRightBtns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  landscapePillBtn: {
    height: 32,
    paddingHorizontal: 12,
  },
  landscapePillContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  landscapePillText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  /* Loading & Error states */
  loadingState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.bg,
    paddingHorizontal: 28,
  },
  loadingCard: {
    width: '100%',
    maxWidth: 320,
    paddingVertical: 28,
    paddingHorizontal: 22,
  },
  loadingCardContent: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  loadingTitle: {
    color: '#FFFFFF',
    fontSize: 15.5,
    fontWeight: '700',
    textAlign: 'center',
  },
  loadingSub: {
    color: COLORS.muted,
    fontSize: 13,
    textAlign: 'center',
  },
  retryBtn: {
    marginTop: 6,
    backgroundColor: COLORS.accent,
    paddingHorizontal: 24,
    paddingVertical: 11,
    borderRadius: RADII.pill,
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
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  toastContent: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  toastText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
});
