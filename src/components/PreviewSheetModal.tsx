import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Image,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useVideoPlayer, VideoView } from 'expo-video';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { COLORS } from '../constants/config';
import { fetchPopupInfoApi, toggleWishlistApi } from '../services/api';
import { loadOfflineMovieMeta } from '../services/downloadService';
import { isNetworkError, reportNetworkFailure } from '../services/networkService';
import { getCachedPageSync, setCachedPage } from '../services/pageCacheService';
import { resolvePlayableTrailer } from '../services/trailerService';
import {
  MovieDetail,
  MovieItem,
  OfflineMovieMeta,
  PopupInfo,
  ServerEpisodeStatus,
} from '../types/models';
import { AmbientAppBackground } from './AmbientAppBackground';
import { showNetworkRequiredAlert, showUnavailableMovieAlert } from './AppAlertModal';
import { BouncyButton } from './BouncyButton';
import { AnimatedProgressBar } from './BouncyDiffMotion';
import { GlassSurface } from './GlassSurface';
import { CachedImage } from './LazyImage';
import { normalizeServerEpisodeBadge } from './MovieCard';
import { SkeletonCrossfade } from './SkeletonCrossfade';
import { PreviewSheetSkeleton } from './SkeletonLoaders';

function getServerEpisodeBadgeStyle(status?: ServerEpisodeStatus) {
  if (status === 'incomplete') {
    return {
      box: styles.epStatusIncomplete,
      text: styles.epStatusTextLight,
    };
  }
  if (status === 'upcoming') {
    return {
      box: styles.epStatusUpcoming,
      text: styles.epStatusTextDark,
    };
  }
  if (status === 'stopped') {
    return {
      box: styles.epStatusStopped,
      text: styles.epStatusTextLight,
    };
  }
  return {
    box: styles.epStatusComplete,
    text: styles.epStatusTextLight,
  };
}

function popupFromDetail(d: MovieDetail): PopupInfo {
  const firstCode =
    d.watch_history?.last_stream_code ||
    d.episodes?.[0]?.stream_code ||
    d.sources?.[0]?.stream_code ||
    d.stream_code ||
    '';
  const epId = d.watch_history?.last_episode_id || d.episodes?.[0]?.episodes_id || 0;
  return {
    messager: 'success',
    videos_id: d.videos_id,
    title: d.title,
    title_dot: d.title.replace(/\s+/g, '.'),
    description: d.description || '',
    image_poster_image: d.poster_url || '',
    image_video_thumb: d.thumbnail_url || '',
    image_name: '',
    imdb_rating: d.imdb_rating || '',
    runtime: d.runtime || '',
    release: d.year || d.release || '',
    video_quality: d.video_quality || 'Full HD',
    is_tvseries: d.is_tvseries,
    server_episodes_count: d.server_episodes_count,
    total_episodes_count: d.total_episodes_count,
    server_episode_status: d.server_episode_status,
    server_episode_label: d.server_episode_label,
    in_wishlist: Boolean(d.in_wishlist),
    videos_se: 0,
    episode_id: epId,
    movies_url_getlink: firstCode,
    viewed_rate: d.watch_history?.viewed_rate || '',
    time_remaining: d.watch_history?.time_remaining || '',
    viewed_information: d.watch_history?.viewed_information || '',
    url_trailer_hls: '',
    url_trailer_stream: '',
    url_trailer_fallback: '',
  };
}

function popupFromOfflineMeta(meta: OfflineMovieMeta): PopupInfo {
  const firstEp = meta.episodes?.[0];
  return {
    messager: 'success',
    videos_id: meta.videos_id,
    title: meta.title,
    title_dot: meta.title.replace(/\s+/g, '.'),
    description: meta.description || '',
    image_poster_image: meta.local_backdrop_uri || meta.local_poster_uri || meta.poster_url || '',
    image_video_thumb: meta.local_poster_uri || meta.thumbnail_url || meta.poster_url || '',
    image_name: '',
    imdb_rating: meta.imdb_rating || '',
    runtime: meta.runtime || '',
    release: meta.year || '',
    video_quality: meta.video_quality || 'Full HD',
    is_tvseries: meta.is_tvseries,
    server_episode_status: meta.server_episode_status,
    server_episode_label: meta.server_episode_label,
    in_wishlist: false,
    videos_se: 0,
    episode_id: firstEp?.episodes_id || 0,
    movies_url_getlink: firstEp?.stream_code || '',
    viewed_rate: '',
    time_remaining: '',
    viewed_information: '',
    url_trailer_hls: '',
    url_trailer_stream: '',
    url_trailer_fallback: '',
  };
}

interface PreviewSheetModalProps {
  visible: boolean;
  videosId: number | null;
  initialMovie?: MovieItem | null;
  obscuredByPlayer?: boolean;
  isOffline?: boolean;
  networkRecoveryRev?: number;
  onClose: () => void;
  onPlay: (params: {
    videosId: number;
    streamCode: string;
    episodeId?: number;
    title: string;
    posterUrl?: string;
    thumbnailUrl?: string;
  }) => void;
  onOpenDetail: (videosId: number, options?: { instant?: boolean }) => void;
}

function formatCompactResumeText(raw?: string): string {
  const txt = String(raw || '').trim();
  if (!txt) return '';
  if (!/giờ|phút|giây/i.test(txt)) return txt;
  const hMatch = txt.match(/(\d+)\s*giờ/i);
  const mMatch = txt.match(/(\d+)\s*phút/i);
  const sMatch = txt.match(/(\d+)\s*giây/i);
  const h = hMatch ? parseInt(hMatch[1], 10) : 0;
  const m = mMatch ? parseInt(mMatch[1], 10) : 0;
  const s = sMatch ? parseInt(sMatch[1], 10) : 0;
  const pad = (n: number) => String(Math.max(0, n)).padStart(2, '0');
  const formatted = h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  return txt
    .replace(/(?:\d+\s*giờ\s*|\d+\s*phút\s*|\d+\s*giây\s*)+/gi, formatted)
    .replace(/\s+/g, ' ')
    .trim();
}

export function PreviewSheetModal({
  visible,
  videosId,
  initialMovie = null,
  obscuredByPlayer = false,
  isOffline = false,
  networkRecoveryRev = 0,
  onClose,
  onPlay,
  onOpenDetail,
}: PreviewSheetModalProps) {
  const insets = useSafeAreaInsets();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const fullHeight = Math.max(winHeight, 480);
  const maxSheetHeight = Math.round(Math.max(winWidth, winHeight) * 0.84);
  const bottomPad = Math.max(24, insets.bottom + 14);
  const defaultEstimatedBodyH = Math.min(maxSheetHeight, 480 + bottomPad);
  const initialBaseTop = Math.max(80, fullHeight - defaultEstimatedBodyH);

  const [loading, setLoading] = useState(false);
  const [info, setInfo] = useState<PopupInfo | null>(null);
  const [inWishlist, setInWishlist] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [trailerActive, setTrailerActive] = useState(false);
  const [handingOverToDetail, setHandingOverToDetail] = useState(false);

  const isOpen = visible && !obscuredByPlayer;
  const backdropOpacity = useRef(new Animated.Value(0)).current;
  const handoverOpacity = useRef(new Animated.Value(1)).current;
  const openTranslateY = useRef(new Animated.Value(260)).current;
  const baseTopAnim = useRef(new Animated.Value(initialBaseTop)).current;
  const panOffsetY = useRef(new Animated.Value(0)).current;
  const expandProgress = useRef(new Animated.Value(0)).current;
  const sheetScaleX = useRef(new Animated.Value(0.95)).current;
  const sheetScaleY = useRef(new Animated.Value(1.04)).current;
  const trailerOpacity = useRef(new Animated.Value(0)).current;

  const isMutedRef = useRef(isMuted);
  isMutedRef.current = isMuted;
  const activeTokenRef = useRef(0);
  const targetStartSecRef = useRef(200);
  const seekAppliedRef = useRef(false);
  const revealedRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onOpenDetailRef = useRef(onOpenDetail);
  onOpenDetailRef.current = onOpenDetail;
  const videosIdRef = useRef<number | null>(videosId);
  videosIdRef.current = videosId;
  const initialWishlistRef = useRef(Boolean(initialMovie?.in_wishlist));
  initialWishlistRef.current = Boolean(initialMovie?.in_wishlist);
  const initialTitleRef = useRef(initialMovie?.title_primary || initialMovie?.title || '');
  initialTitleRef.current = initialMovie?.title_primary || initialMovie?.title || '';
  const isOfflineRef = useRef(isOffline);
  isOfflineRef.current = isOffline;
  const lastRecoveryRevRef = useRef(networkRecoveryRev);
  const loadedVideosIdRef = useRef<number | null>(null);
  const trailerLoadedSigRef = useRef<string>('');

  const fullHeightRef = useRef(fullHeight);
  fullHeightRef.current = fullHeight;
  const maxSheetHeightRef = useRef(maxSheetHeight);
  maxSheetHeightRef.current = maxSheetHeight;
  const hasMeasuredBodyRef = useRef(false);
  const liveBaseTopRef = useRef(initialBaseTop);
  const liveExpandProgRef = useRef(0);
  const dragAnchorRestTopRef = useRef(initialBaseTop);
  const isDraggingRef = useRef(false);
  const expandingToDetailRef = useRef(false);
  const handoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handoverAnimRef = useRef<Animated.CompositeAnimation | null>(null);

  useEffect(() => {
    const subTop = baseTopAnim.addListener(({ value }) => {
      liveBaseTopRef.current = value;
    });
    const subProg = expandProgress.addListener(({ value }) => {
      liveExpandProgRef.current = value;
    });
    return () => {
      baseTopAnim.removeListener(subTop);
      expandProgress.removeListener(subProg);
    };
  }, [baseTopAnim, expandProgress]);

  const sheetTranslateY = useRef(
    Animated.add(baseTopAnim, Animated.add(panOffsetY, openTranslateY))
  ).current;

  const previewContentOpacity = useRef(
    expandProgress.interpolate({
      inputRange: [0, 0.25, 0.85, 1],
      outputRange: [1, 0.8, 0.08, 0],
      extrapolate: 'clamp',
    })
  ).current;

  const handleBarOpacity = useRef(
    expandProgress.interpolate({
      inputRange: [0, 0.88, 1],
      outputRange: [1, 0.72, 0],
      extrapolate: 'clamp',
    })
  ).current;

  const solidDetailVeilOpacity = useRef(
    expandProgress.interpolate({
      inputRange: [0, 0.65, 1],
      outputRange: [0, 0.68, 1],
      extrapolate: 'clamp',
    })
  ).current;

  const player = useVideoPlayer(null, (p) => {
    p.loop = true;
    p.muted = true;
    p.staysActiveInBackground = false;
    p.showNowPlayingNotification = false;
    p.timeUpdateEventInterval = 0.25;
  });
  const playerRef = useRef(player);
  playerRef.current = player;

  const triggerPullToDetail = useCallback(() => {
    if (expandingToDetailRef.current) return;
    const targetId = videosIdRef.current;
    if (!targetId) return;
    expandingToDetailRef.current = true;
    isDraggingRef.current = false;
    setHandingOverToDetail(true);

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      playerRef.current.pause();
    } catch {}

    const targetUpOffset = -Math.max(40, dragAnchorRestTopRef.current);
    const remaining = Math.max(0, Math.min(1, 1 - liveExpandProgRef.current));
    const finishDuration = remaining <= 0.08 ? 45 : Math.max(95, Math.round(185 * remaining));

    panOffsetY.stopAnimation();
    expandProgress.stopAnimation();
    openTranslateY.stopAnimation();

    if (handoverAnimRef.current) {
      handoverAnimRef.current.stop();
      handoverAnimRef.current = null;
    }

    // Start mounting & fetching MovieDetailScreen right away under the top veil
    onOpenDetailRef.current(targetId, { instant: true });

    const expandAnim = Animated.parallel([
      Animated.timing(panOffsetY, {
        toValue: targetUpOffset,
        duration: finishDuration,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(expandProgress, {
        toValue: 1,
        duration: finishDuration,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(backdropOpacity, {
        toValue: 1,
        duration: Math.min(140, finishDuration),
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]);
    handoverAnimRef.current = expandAnim;

    expandAnim.start(({ finished }) => {
      if (!finished || !expandingToDetailRef.current) return;
      handoverTimerRef.current = setTimeout(() => {
        handoverTimerRef.current = null;
        const fadeAnim = Animated.timing(handoverOpacity, {
          toValue: 0,
          duration: 165,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        });
        handoverAnimRef.current = fadeAnim;
        fadeAnim.start(() => {
          handoverAnimRef.current = null;
          onCloseRef.current();
        });
      }, 45);
    });
  }, [backdropOpacity, expandProgress, handoverOpacity, openTranslateY, panOffsetY]);

  const triggerPullToDetailRef = useRef(triggerPullToDetail);
  triggerPullToDetailRef.current = triggerPullToDetail;

  const handlePanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => !expandingToDetailRef.current,
      onMoveShouldSetPanResponder: (_, g) =>
        !expandingToDetailRef.current &&
        Math.abs(g.dy) > Math.abs(g.dx) &&
        Math.abs(g.dy) > 4,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        if (expandingToDetailRef.current) return;
        isDraggingRef.current = true;
        baseTopAnim.stopAnimation((val) => {
          dragAnchorRestTopRef.current = Math.max(40, val || liveBaseTopRef.current);
        });
        panOffsetY.stopAnimation();
        expandProgress.stopAnimation();
      },
      onPanResponderMove: (_, g) => {
        if (expandingToDetailRef.current) return;
        const restTop = Math.max(40, dragAnchorRestTopRef.current);
        if (g.dy < 0) {
          const clampedUp = Math.min(restTop, -g.dy);
          const prog = Math.min(1, clampedUp / restTop);
          panOffsetY.setValue(-clampedUp);
          expandProgress.setValue(prog);
          if (prog >= 0.96) {
            triggerPullToDetailRef.current();
          }
        } else {
          panOffsetY.setValue(Math.min(280, g.dy));
          expandProgress.setValue(0);
        }
      },
      onPanResponderRelease: (_, g) => {
        if (expandingToDetailRef.current) return;
        isDraggingRef.current = false;
        const restTop = Math.max(40, dragAnchorRestTopRef.current);
        const pullUpRatio = g.dy < 0 ? Math.min(1, -g.dy / restTop) : 0;

        if (pullUpRatio >= 0.32 || g.vy < -0.45) {
          triggerPullToDetailRef.current();
          return;
        }
        if (g.dy > 64 || g.vy > 0.55) {
          Haptics.selectionAsync();
          onCloseRef.current();
          return;
        }
        Animated.parallel([
          Animated.spring(panOffsetY, {
            toValue: 0,
            stiffness: 240,
            damping: 22,
            useNativeDriver: true,
          }),
          Animated.timing(expandProgress, {
            toValue: 0,
            duration: 180,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
        ]).start();
      },
      onPanResponderTerminate: () => {
        if (expandingToDetailRef.current) return;
        isDraggingRef.current = false;
        Animated.parallel([
          Animated.spring(panOffsetY, {
            toValue: 0,
            stiffness: 240,
            damping: 22,
            useNativeDriver: true,
          }),
          Animated.timing(expandProgress, {
            toValue: 0,
            duration: 180,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
        ]).start();
      },
    })
  ).current;

  useEffect(() => {
    const sSub = player.addListener('statusChange', (ev) => {
      if (ev.status === 'readyToPlay') {
        const dur = player.duration || 0;
        const startSec = dur > 15 && dur <= 205 ? Math.floor(dur * 0.25) : 200;
        targetStartSecRef.current = startSec;
        if (!seekAppliedRef.current) {
          seekAppliedRef.current = true;
          try {
            player.currentTime = startSec;
          } catch {}
        }
        try {
          player.muted = isMutedRef.current;
          player.play();
        } catch {}
      }
    });

    const tSub = player.addListener('timeUpdate', (ev) => {
      if (revealedRef.current) return;
      const minExpected = Math.max(0, targetStartSecRef.current - 8);
      if (ev.currentTime >= minExpected) {
        revealedRef.current = true;
        setTrailerActive(true);
        Animated.timing(trailerOpacity, {
          toValue: 1,
          duration: 320,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }).start();
      }
    });

    return () => {
      sSub.remove();
      tSub.remove();
    };
  }, [player, trailerOpacity]);

  useEffect(() => {
    if (handoverTimerRef.current) {
      clearTimeout(handoverTimerRef.current);
      handoverTimerRef.current = null;
    }
    if (handoverAnimRef.current) {
      handoverAnimRef.current.stop();
      handoverAnimRef.current = null;
    }
    if (isOpen) {
      hasMeasuredBodyRef.current = false;
      isDraggingRef.current = false;
      expandingToDetailRef.current = false;
      setHandingOverToDetail(false);
      backdropOpacity.stopAnimation();
      handoverOpacity.stopAnimation();
      openTranslateY.stopAnimation();
      baseTopAnim.stopAnimation();
      panOffsetY.stopAnimation();
      expandProgress.stopAnimation();
      sheetScaleX.stopAnimation();
      sheetScaleY.stopAnimation();

      const freshDefaultTop = Math.max(
        80,
        fullHeightRef.current -
          Math.min(maxSheetHeightRef.current, 480 + Math.max(24, insets.bottom + 14))
      );
      liveBaseTopRef.current = freshDefaultTop;
      liveExpandProgRef.current = 0;
      dragAnchorRestTopRef.current = freshDefaultTop;
      baseTopAnim.setValue(freshDefaultTop);
      panOffsetY.setValue(0);
      expandProgress.setValue(0);
      handoverOpacity.setValue(1);
      backdropOpacity.setValue(0);
      openTranslateY.setValue(240);
      sheetScaleX.setValue(0.95);
      sheetScaleY.setValue(1.04);

      Animated.parallel([
        Animated.timing(backdropOpacity, {
          toValue: 1,
          duration: 210,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.spring(openTranslateY, {
          toValue: 0,
          stiffness: 175,
          damping: 14,
          mass: 1.05,
          useNativeDriver: true,
        }),
        Animated.sequence([
          Animated.timing(sheetScaleX, {
            toValue: 1.018,
            duration: 175,
            easing: Easing.bezier(0.34, 1.56, 0.64, 1),
            useNativeDriver: true,
          }),
          Animated.spring(sheetScaleX, {
            toValue: 1,
            stiffness: 190,
            damping: 9.5,
            mass: 1.05,
            useNativeDriver: true,
          }),
        ]),
        Animated.sequence([
          Animated.timing(sheetScaleY, {
            toValue: 0.982,
            duration: 175,
            easing: Easing.bezier(0.34, 1.56, 0.64, 1),
            useNativeDriver: true,
          }),
          Animated.spring(sheetScaleY, {
            toValue: 1,
            stiffness: 190,
            damping: 9.5,
            mass: 1.05,
            useNativeDriver: true,
          }),
        ]),
      ]).start();
    } else {
      hasMeasuredBodyRef.current = false;
      isDraggingRef.current = false;
      expandingToDetailRef.current = false;
      setHandingOverToDetail(false);
      backdropOpacity.stopAnimation();
      handoverOpacity.stopAnimation();
      openTranslateY.stopAnimation();
      baseTopAnim.stopAnimation();
      panOffsetY.stopAnimation();
      expandProgress.stopAnimation();
      sheetScaleX.stopAnimation();
      sheetScaleY.stopAnimation();
      liveExpandProgRef.current = 0;
      backdropOpacity.setValue(0);
      handoverOpacity.setValue(1);
      openTranslateY.setValue(240);
      panOffsetY.setValue(0);
      expandProgress.setValue(0);
      sheetScaleX.setValue(0.95);
      sheetScaleY.setValue(1.04);
      setTrailerActive(false);
      trailerOpacity.setValue(0);
      seekAppliedRef.current = false;
      revealedRef.current = false;
      try {
        player.pause();
      } catch {}
      player.replaceAsync(null).catch(() => {});
    }
    return () => {
      if (handoverTimerRef.current) {
        clearTimeout(handoverTimerRef.current);
        handoverTimerRef.current = null;
      }
      if (handoverAnimRef.current) {
        handoverAnimRef.current.stop();
        handoverAnimRef.current = null;
      }
    };
  }, [
    isOpen,
    videosId,
    insets.bottom,
    backdropOpacity,
    handoverOpacity,
    openTranslateY,
    baseTopAnim,
    panOffsetY,
    expandProgress,
    sheetScaleX,
    sheetScaleY,
    player,
    trailerOpacity,
  ]);

  useEffect(() => {
    player.muted = isMuted;
  }, [isMuted, player]);

  // Phase 1: Load movie metadata ONLY (never blocked by trailer check or video buffering)
  useEffect(() => {
    if (!visible || !videosId) {
      loadedVideosIdRef.current = null;
      trailerLoadedSigRef.current = '';
      activeTokenRef.current += 1;
      setLoading(false);
      setInfo(null);
      setTrailerActive(false);
      trailerOpacity.setValue(0);
      seekAppliedRef.current = false;
      revealedRef.current = false;
      try {
        player.pause();
      } catch {}
      player.replaceAsync(null).catch(() => {});
      return;
    }

    if (loadedVideosIdRef.current === videosId) {
      return;
    }
    loadedVideosIdRef.current = videosId;

    let cancelled = false;
    const popupKey = `popup:${videosId}`;
    const cached = getCachedPageSync<PopupInfo>(popupKey);
    const cachedDetail = !cached?.data
      ? getCachedPageSync<{ movie: MovieDetail }>(`detail:${videosId}`)
      : null;
    const initialDisplay = cached?.data || (cachedDetail?.data?.movie ? popupFromDetail(cachedDetail.data.movie) : null);

    if (initialDisplay) {
      setInfo(initialDisplay);
      setInWishlist(Boolean(initialDisplay.in_wishlist));
      setLoading(false);
    } else {
      setLoading(true);
      setInfo(null);
      setInWishlist(initialWishlistRef.current);
    }

    setTrailerActive(false);
    trailerOpacity.setValue(0);
    seekAppliedRef.current = false;
    revealedRef.current = false;
    setIsMuted(true);

    (async () => {
      let hasOfflineFallback = Boolean(initialDisplay);
      if (!initialDisplay && isOfflineRef.current) {
        const offlineMeta = await loadOfflineMovieMeta(videosId);
        if (cancelled) return;
        if (offlineMeta) {
          hasOfflineFallback = true;
          setInfo(popupFromOfflineMeta(offlineMeta));
          setLoading(false);
        } else {
          setLoading(false);
          onCloseRef.current();
          showNetworkRequiredAlert('info', initialTitleRef.current);
          return;
        }
      }

      try {
        const res = await fetchPopupInfoApi(videosId);
        if (cancelled) return;
        setInfo(res);
        setInWishlist(Boolean(res.in_wishlist));
        void setCachedPage(popupKey, res, { userScoped: true });
      } catch (err) {
        if (!cancelled && !hasOfflineFallback && isNetworkError(err)) {
          const offlineMeta = await loadOfflineMovieMeta(videosId);
          if (cancelled) return;
          if (offlineMeta) {
            setInfo(popupFromOfflineMeta(offlineMeta));
          } else {
            onCloseRef.current();
            showNetworkRequiredAlert('info', initialTitleRef.current);
          }
          void reportNetworkFailure();
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [visible, videosId, player, trailerOpacity]);

  useEffect(() => {
    if (networkRecoveryRev === lastRecoveryRevRef.current) return;
    lastRecoveryRevRef.current = networkRecoveryRev;
    if (!visible || !videosId) return;
    let cancelled = false;
    void fetchPopupInfoApi(videosId)
      .then((res) => {
        if (cancelled || !res) return;
        setInfo(res);
        setInWishlist(Boolean(res.in_wishlist));
        void setCachedPage(`popup:${videosId}`, res, { userScoped: true });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [networkRecoveryRev, visible, videosId]);

  // Phase 2: Load & seek trailer >= 200s asynchronously after movie metadata is ready
  const trailerInfoSig =
    isOpen && videosId && info && info.videos_id === videosId
      ? `${videosId}|${info.url_trailer_hls || ''}|${info.url_trailer_stream || ''}|${info.url_trailer_fallback || ''}|${info.server_episode_status || ''}`
      : '';

  useEffect(() => {
    if (!trailerInfoSig || !videosId || !info || info.videos_id !== videosId) {
      if (!isOpen || !videosId) {
        trailerLoadedSigRef.current = '';
      }
      return;
    }
    if (trailerLoadedSigRef.current === trailerInfoSig) {
      return;
    }
    trailerLoadedSigRef.current = trailerInfoSig;

    const token = ++activeTokenRef.current;
    let cancelled = false;
    const controller = new AbortController();

    seekAppliedRef.current = false;
    revealedRef.current = false;
    setTrailerActive(false);
    trailerOpacity.setValue(0);

    (async () => {
      const normEp = normalizeServerEpisodeBadge(info);
      const resolvedTrailer = await resolvePlayableTrailer({
        titleDot: info.title_dot,
        isTvSeries: info.is_tvseries,
        hlsUrl: info.url_trailer_hls,
        streamUrl: info.url_trailer_stream,
        fallbackUrl: info.url_trailer_fallback,
        serverEpisodeStatus: normEp.status,
        signal: controller.signal,
        timeoutMs: 3500,
      });

      if (cancelled || activeTokenRef.current !== token || !resolvedTrailer) return;

      try {
        await player.replaceAsync({
          uri: resolvedTrailer.uri,
          contentType: resolvedTrailer.contentType,
        });
      } catch {
        // Keep image backdrop cleanly
      }
    })();

    return () => {
      cancelled = true;
      activeTokenRef.current += 1;
      controller.abort();
      try {
        player.pause();
      } catch {}
    };
  }, [trailerInfoSig, isOpen, videosId, info, player, trailerOpacity]);

  const handleToggleWishlist = async () => {
    if (!videosId) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const res = await toggleWishlistApi(videosId);
      setInWishlist(res.in_wishlist);
      setInfo((prev) => {
        if (!prev) return prev;
        const next = { ...prev, in_wishlist: res.in_wishlist };
        void setCachedPage(`popup:${videosId}`, next, { userScoped: true });
        return next;
      });
    } catch {}
  };

  const progressPct = parseInt(String(info?.viewed_rate || '0').replace('%', ''), 10) || 0;
  const imdbVal = parseFloat(String(info?.imdb_rating || '0')) || 0;
  const starCount = Math.max(0, Math.min(5, Math.round(imdbVal / 2)));
  const previewBackdropUri =
    info?.image_poster_image || initialMovie?.poster_url || initialMovie?.thumbnail_url || '';

  const handleBodyLayout = useCallback(
    (event: { nativeEvent: { layout: { height: number } } }) => {
      const measuredH = Math.ceil(event.nativeEvent.layout.height || 0);
      if (measuredH <= 0 || isDraggingRef.current || expandingToDetailRef.current) {
        return;
      }
      const cappedH = Math.min(maxSheetHeight, measuredH);
      const nextRestTop = Math.max(40, fullHeight - cappedH);
      dragAnchorRestTopRef.current = nextRestTop;

      if (!hasMeasuredBodyRef.current) {
        hasMeasuredBodyRef.current = true;
        liveBaseTopRef.current = nextRestTop;
        baseTopAnim.setValue(nextRestTop);
        return;
      }

      if (Math.abs(liveBaseTopRef.current - nextRestTop) > 1.5) {
        Animated.timing(baseTopAnim, {
          toValue: nextRestTop,
          duration: 190,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }).start();
      }
    },
    [baseTopAnim, fullHeight, maxSheetHeight]
  );

  if (!isOpen) {
    return null;
  }

  return (
    <Animated.View
      pointerEvents={handingOverToDetail ? 'none' : 'auto'}
      style={[styles.overlayRoot, { opacity: handoverOpacity }]}
    >
      <Animated.View style={[styles.backdrop, { opacity: backdropOpacity }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <Animated.View
          style={[
            styles.sheetAnimWrap,
            {
              height: fullHeight,
              transform: [
                { translateY: sheetTranslateY },
                { scaleX: sheetScaleX },
                { scaleY: sheetScaleY },
              ],
            },
          ]}
        >
          <GlassSurface
            intensity={34}
            radius={34}
            style={[styles.sheet, { height: fullHeight }]}
          >
            <Animated.View
              pointerEvents="none"
              style={[styles.solidDetailVeil, { opacity: solidDetailVeilOpacity }]}
            />
            <View pointerEvents="none" style={styles.sheetAmbientWrap}>
              <AmbientAppBackground />
            </View>

            <View
              onLayout={handleBodyLayout}
              style={[
                styles.sheetPreviewBody,
                { maxHeight: maxSheetHeight, paddingBottom: bottomPad },
              ]}
            >
              {/* Backdrop / Live Trailer Header with seamless ::before-style bottom fade */}
              <View style={styles.mediaBox}>
                <Animated.View
                  style={[StyleSheet.absoluteFill, { opacity: previewContentOpacity }]}
                >
                  {previewBackdropUri ? (
                    <CachedImage
                      source={{ uri: previewBackdropUri }}
                      cacheKey={info?.videos_id ? `poster:${info.videos_id}` : undefined}
                      style={StyleSheet.absoluteFill}
                      resizeMode="cover"
                    />
                  ) : null}

                  {trailerActive ? (
                    <Animated.View style={[StyleSheet.absoluteFill, { opacity: trailerOpacity }]}>
                      <VideoView
                        player={player}
                        style={StyleSheet.absoluteFill}
                        contentFit="cover"
                        nativeControls={false}
                      />
                    </Animated.View>
                  ) : null}

                  <LinearGradient
                    colors={[
                      'rgba(7,9,15,0.16)',
                      'rgba(7,9,15,0)',
                      'rgba(7,9,15,0.40)',
                      'rgba(7,9,15,0.82)',
                      COLORS.bg,
                    ]}
                    locations={[0, 0.34, 0.54, 0.82, 1]}
                    style={StyleSheet.absoluteFill}
                    pointerEvents="none"
                  />

                  <BouncyButton
                    style={styles.closeBtn}
                    onPress={() => {
                      Haptics.selectionAsync();
                      onClose();
                    }}
                  >
                    <Ionicons name="close" size={20} color="#FFF" />
                  </BouncyButton>

                  {trailerActive ? (
                    <BouncyButton
                      style={styles.muteBtn}
                      onPress={() => {
                        Haptics.selectionAsync();
                        setIsMuted((m) => !m);
                      }}
                    >
                      <Ionicons
                        name={isMuted ? 'volume-mute' : 'volume-high'}
                        size={18}
                        color="#FFF"
                      />
                    </BouncyButton>
                  ) : null}
                </Animated.View>

                <View
                  style={styles.handleGrabZone}
                  accessibilityLabel="Kéo lên để xem thông tin chi tiết phim"
                  {...handlePanResponder.panHandlers}
                >
                  <Animated.View style={[styles.handleBar, { opacity: handleBarOpacity }]} />
                </View>
              </View>

              <Animated.View
                style={[styles.previewBodyFadeWrap, { opacity: previewContentOpacity }]}
              >
                <LinearGradient
                  colors={[COLORS.bg, 'rgba(7,9,15,0.68)', 'rgba(7,9,15,0)']}
                  locations={[0, 0.42, 1]}
                  style={styles.mediaBottomBridge}
                  pointerEvents="none"
                />

                <SkeletonCrossfade
                  loading={loading || !info}
                  intrinsicHeight
                  style={styles.previewScrollMax}
                  backgroundColor="transparent"
                  skeleton={<PreviewSheetSkeleton active={isOpen && (loading || !info)} />}
                >
                  {info ? (
                    <ScrollView
                      bounces={false}
                      showsVerticalScrollIndicator={false}
                      style={styles.previewScrollMax}
                      contentContainerStyle={styles.content}
                    >
                      {info.image_name && info.image_name !== 'false' ? (
                        <CachedImage
                          source={{ uri: info.image_name }}
                          cacheKey={info.videos_id ? `logo:${info.videos_id}` : undefined}
                          style={styles.logoTitleImg}
                          resizeMode="contain"
                        />
                      ) : (
                        <Text style={styles.titleText}>{info.title}</Text>
                      )}

                      <View style={styles.metaRow}>
                        <View style={styles.starsRow}>
                          {[0, 1, 2, 3, 4].map((idx) => (
                            <Ionicons
                              key={idx}
                              name={idx < starCount ? 'star' : 'star-outline'}
                              size={15}
                              color={COLORS.accentGold}
                            />
                          ))}
                          {imdbVal > 0 ? (
                            <Text style={styles.imdbText}>{imdbVal.toFixed(1)}</Text>
                          ) : null}
                        </View>
                        {info.release ? (
                          <Text style={styles.metaText}>{info.release.slice(0, 4)}</Text>
                        ) : null}
                        {info.runtime ? <Text style={styles.metaText}>{info.runtime}</Text> : null}
                        <View style={styles.qualityPill}>
                          <Text style={styles.qualityText}>{info.video_quality || 'HD'}</Text>
                        </View>
                        {(() => {
                          const normEp = normalizeServerEpisodeBadge(info);
                          if (!normEp.label) return null;
                          const epBadge = getServerEpisodeBadgeStyle(normEp.status);
                          return (
                            <View style={[styles.epStatusPill, epBadge.box]}>
                              <Text style={[styles.epStatusText, epBadge.text]}>
                                {normEp.label}
                              </Text>
                            </View>
                          );
                        })()}
                      </View>

                      {progressPct > 0 || info.time_remaining ? (
                        <View style={styles.progressSection}>
                          <View style={styles.progressHeader}>
                            <Text style={styles.progressLabel}>Tiến độ xem</Text>
                            <Text style={styles.progressRemain}>
                              {info.time_remaining || `${progressPct}%`}
                            </Text>
                          </View>
                          <AnimatedProgressBar
                            percent={progressPct}
                            trackStyle={styles.progressBarBg}
                            fillStyle={styles.progressBarFill}
                          />
                        </View>
                      ) : null}

                      <Text style={styles.descText} numberOfLines={4}>
                        {info.description || 'Thưởng thức nội dung chất lượng cao trên Đặng Việt Anh.'}
                      </Text>

                      <View style={styles.actionRow}>
                        <BouncyButton
                          bounciness="gentle"
                          activeOpacity={0.88}
                          style={styles.playBtn}
                          onPress={() => {
                            if (!info || info.videos_id !== videosId) return;
                            const normEp = normalizeServerEpisodeBadge(info);
                            if (showUnavailableMovieAlert(info.title, normEp.status)) {
                              return;
                            }
                            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                            try {
                              player.pause();
                            } catch {}
                            onClose();
                            if (!info.movies_url_getlink) {
                              onOpenDetail(info.videos_id);
                              return;
                            }
                            onPlay({
                              videosId: info.videos_id,
                              streamCode: info.movies_url_getlink,
                              episodeId: info.episode_id,
                              title: info.title,
                              posterUrl: info.image_poster_image || initialMovie?.poster_url || '',
                              thumbnailUrl: info.image_video_thumb || initialMovie?.thumbnail_url || '',
                            });
                          }}
                        >
                          <Ionicons name="play" size={20} color="#FFF" />
                          <Text
                            style={styles.playBtnText}
                            numberOfLines={1}
                            adjustsFontSizeToFit
                            minimumFontScale={0.78}
                          >
                            {formatCompactResumeText(info.viewed_information) || 'Xem ngay'}
                          </Text>
                        </BouncyButton>

                        <BouncyButton
                          style={styles.iconActionBtn}
                          onPress={handleToggleWishlist}
                        >
                          <Ionicons
                            name={inWishlist ? 'bookmark' : 'bookmark-outline'}
                            size={20}
                            color={inWishlist ? COLORS.accent : '#FFF'}
                          />
                        </BouncyButton>

                        <BouncyButton
                          style={styles.detailBtn}
                          onPress={() => {
                            Haptics.selectionAsync();
                            onClose();
                            onOpenDetail(info.videos_id);
                          }}
                        >
                          <Ionicons name="information-circle-outline" size={20} color="#FFF" />
                          <Text style={styles.detailBtnText}>Chi tiết</Text>
                        </BouncyButton>
                      </View>
                    </ScrollView>
                  ) : null}
                </SkeletonCrossfade>
              </Animated.View>
            </View>
          </GlassSurface>
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlayRoot: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 600,
    overflow: 'hidden',
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.62)',
  },
  sheetAnimWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  sheet: {
    backgroundColor: 'rgba(13, 10, 16, 0.72)',
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
  },
  solidDetailVeil: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: COLORS.bg,
    borderTopLeftRadius: 34,
    borderTopRightRadius: 34,
  },
  sheetAmbientWrap: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderTopLeftRadius: 34,
    borderTopRightRadius: 34,
    overflow: 'hidden',
    opacity: 0.72,
  },
  sheetPreviewBody: {
    width: '100%',
    flexShrink: 1,
  },
  previewBodyFadeWrap: {
    width: '100%',
    flexShrink: 1,
  },
  previewScrollMax: {
    flexShrink: 1,
  },
  handleGrabZone: {
    position: 'absolute',
    top: 0,
    left: 52,
    right: 52,
    height: 64,
    alignItems: 'center',
    paddingTop: 10,
    zIndex: 12,
  },
  handleBar: {
    width: 44,
    height: 4.5,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.52)',
  },
  mediaBox: {
    width: '100%',
    height: 225,
    backgroundColor: 'transparent',
    borderTopLeftRadius: 34,
    borderTopRightRadius: 34,
    position: 'relative',
    overflow: 'hidden',
  },
  mediaBottomBridge: {
    height: 36,
    marginBottom: -36,
  },
  closeBtn: {
    position: 'absolute',
    top: 12,
    right: 14,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 5,
  },
  muteBtn: {
    position: 'absolute',
    bottom: 14,
    right: 14,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 5,
  },
  content: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 10,
  },
  logoTitleImg: {
    width: 210,
    height: 54,
    alignSelf: 'flex-start',
    marginBottom: 8,
  },
  titleText: {
    color: '#FFF',
    fontSize: 22,
    fontWeight: '800',
    marginBottom: 8,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
  },
  starsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  imdbText: {
    color: COLORS.accentGold,
    fontSize: 13,
    fontWeight: '700',
    marginLeft: 4,
  },
  metaText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    fontWeight: '500',
  },
  qualityPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  qualityText: {
    color: '#FFF',
    fontSize: 11,
    fontWeight: '700',
  },
  epStatusPill: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  epStatusIncomplete: {
    backgroundColor: 'rgba(220, 38, 38, 0.88)',
    borderColor: 'rgba(255, 130, 130, 0.45)',
  },
  epStatusComplete: {
    backgroundColor: 'rgba(0, 0, 0, 0.62)',
    borderColor: 'rgba(255, 255, 255, 0.24)',
  },
  epStatusUpcoming: {
    backgroundColor: 'rgba(250, 204, 21, 0.94)',
    borderColor: 'rgba(254, 240, 138, 0.78)',
  },
  epStatusStopped: {
    backgroundColor: 'rgba(71, 85, 105, 0.92)',
    borderColor: 'rgba(148, 163, 184, 0.52)',
  },
  epStatusText: {
    fontSize: 11,
    fontWeight: '700',
  },
  epStatusTextLight: {
    color: '#FFFFFF',
  },
  epStatusTextDark: {
    color: '#18181B',
  },
  progressSection: {
    marginBottom: 12,
  },
  progressHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 5,
  },
  progressLabel: {
    color: COLORS.muted,
    fontSize: 12,
  },
  progressRemain: {
    color: '#F8FAFC',
    fontSize: 12,
    fontWeight: '600',
  },
  progressBarBg: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.15)',
    overflow: 'hidden',
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: COLORS.accent,
  },
  descText: {
    color: COLORS.textSecondary,
    fontSize: 13.5,
    lineHeight: 20,
    marginBottom: 18,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  playBtn: {
    flex: 1,
    minWidth: 0,
    height: 48,
    paddingHorizontal: 14,
    borderRadius: 16,
    backgroundColor: COLORS.accent,
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  playBtnText: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
    flexShrink: 1,
  },
  iconActionBtn: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.10)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailBtn: {
    height: 48,
    paddingHorizontal: 14,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.10)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  detailBtnText: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '600',
  },
});
