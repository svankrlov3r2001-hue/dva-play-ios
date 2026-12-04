import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AmbientAppBackground } from '../components/AmbientAppBackground';
import {
  showAppAlert,
  showNetworkRequiredAlert,
  showUnavailableMovieAlert,
} from '../components/AppAlertModal';
import { BouncyButton } from '../components/BouncyButton';
import {
  AnimatedProgressBar,
  BouncyDiffItem,
  BouncyPulseHighlight,
  useListDiffTransition,
} from '../components/BouncyDiffMotion';
import { GlassSurface } from '../components/GlassSurface';
import { CachedImage } from '../components/LazyImage';
import { MovieCard, normalizeServerEpisodeBadge } from '../components/MovieCard';
import { OfflineDownloadSheet } from '../components/OfflineDownloadSheet';
import { SkeletonCrossfade } from '../components/SkeletonCrossfade';
import { MovieDetailSkeleton } from '../components/SkeletonLoaders';
import { COLORS, GLASS_SHADOW, RADII } from '../constants/config';
import {
  fetchMovieDetailsApi,
  toggleWishlistApi,
} from '../services/api';
import {
  getOfflineDownloadsSnapshot,
  loadOfflineDownloads,
  loadOfflineMovieMeta,
  mergeServerEpisodeProgressToMeta,
  subscribeOfflineDownloads,
  syncOnlineProgressToOffline,
} from '../services/downloadService';
import { isNetworkError, reportNetworkFailure } from '../services/networkService';
import { getCachedPageSync, setCachedPage } from '../services/pageCacheService';
import {
  EpisodeItem,
  MovieDetail,
  MovieEpisodeProgress,
  MovieItem,
  OfflineDownloadItem,
  OfflineMovieMeta,
  ServerEpisodeStatus,
  SourceItem,
} from '../types/models';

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

function parseEpisodeNumberForFirst(name?: string): number | null {
  const str = String(name || '').trim();
  if (!str) return null;
  const mEp = str.match(/(?:tập|tap|episode|ep)\s*0*(\d+(?:\.\d+)?)/i);
  if (mEp) return parseFloat(mEp[1]);
  const mAny = str.match(/0*(\d+(?:\.\d+)?)/);
  return mAny ? parseFloat(mAny[1]) : null;
}

function pickFirstEpisodeInList(eps?: EpisodeItem[] | null): EpisodeItem | undefined {
  if (!eps || eps.length === 0) return undefined;
  if (eps.length === 1) return eps[0];
  const firstN = parseEpisodeNumberForFirst(eps[0]?.episodes_name);
  const lastN = parseEpisodeNumberForFirst(eps[eps.length - 1]?.episodes_name);
  if (firstN !== null && lastN !== null && firstN > lastN) {
    return eps[eps.length - 1];
  }
  return eps[0];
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

function buildDetailFromOfflineMeta(meta: OfflineMovieMeta): MovieDetail {
  const downloadedForMovie = getOfflineDownloadsSnapshot().filter(
    (it) => it.status === 'completed' && it.videos_id === meta.videos_id
  );
  const firstEp = meta.episodes?.[0];
  const latestItem = [...downloadedForMovie].sort(
    (a, b) => (b.resume_updated_at || 0) - (a.resume_updated_at || 0)
  )[0];
  const defaultCode =
    latestItem?.stream_code || firstEp?.stream_code || '';
  const defaultEpId =
    latestItem?.episode_id || firstEp?.episodes_id || 0;
  const epProgress: Record<string, MovieEpisodeProgress> = {};
  if (meta.episode_progress) {
    for (const [k, v] of Object.entries(meta.episode_progress)) {
      epProgress[k] = {
        resume_seconds: v.resume_sec || 0,
        duration_seconds: v.duration_sec || 0,
        progress_percent: v.progress_percent || 0,
      };
    }
  }
  const activeProg = defaultCode ? epProgress[defaultCode] : undefined;
  return {
    videos_id: meta.videos_id,
    code: String(meta.videos_id),
    stream_code: defaultCode,
    title: meta.title,
    slug: '',
    description: meta.description || '',
    release: meta.year || '',
    year: meta.year || '',
    runtime: meta.runtime || '',
    video_quality: meta.video_quality || 'Full HD',
    imdb_rating: meta.imdb_rating || '',
    is_tvseries: meta.is_tvseries,
    server_episode_label: meta.server_episode_label,
    server_episode_status: meta.server_episode_status,
    total_rating: 0,
    total_view: 0,
    poster_url: meta.local_backdrop_uri || meta.local_poster_uri || meta.poster_url || '',
    thumbnail_url: meta.local_poster_uri || meta.thumbnail_url || meta.poster_url || '',
    genres: meta.genres || [],
    countries: [],
    director_list: meta.director_list || [],
    writer_list: meta.writer_list || [],
    star_list: meta.star_list || [],
    in_wishlist: false,
    watch_history: {
      viewed_rate: activeProg ? `${activeProg.progress_percent}%` : '',
      progress_percent: activeProg?.progress_percent || 0,
      time_remaining: '',
      viewed_information: latestItem?.episode_title
        ? `Đang xem ${latestItem.episode_title}`
        : '',
      resume_seconds: activeProg?.resume_seconds || latestItem?.resume_sec || 0,
      last_stream_code: defaultCode,
      last_episode_id: defaultEpId,
    },
    episode_progress: epProgress,
    episodes: meta.episodes || [],
    seasons: meta.seasons || [],
    sources: [],
  };
}

interface MovieDetailScreenProps {
  visible: boolean;
  videosId: number | null;
  onClose: () => void;
  onPlay: (params: {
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
  }) => void;
  onOpenCastWithMovie: (params: {
    videosId: number;
    streamCode: string;
    title: string;
  }) => void;
  onSelectRelated: (videosId: number) => void;
  obscuredByPlayer?: boolean;
  instantEnter?: boolean;
  isOffline?: boolean;
  networkRecoveryRev?: number;
  watchProgressRevision?: number;
}

export function MovieDetailScreen({
  visible,
  videosId,
  onClose,
  onPlay,
  onOpenCastWithMovie,
  onSelectRelated,
  obscuredByPlayer = false,
  instantEnter = false,
  isOffline = false,
  networkRecoveryRev = 0,
  watchProgressRevision = 0,
}: MovieDetailScreenProps) {
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [movie, setMovie] = useState<MovieDetail | null>(null);
  const [related, setRelated] = useState<MovieItem[]>([]);
  const [selectedSeasonIdx, setSelectedSeasonIdx] = useState(0);
  const [activeTab, setActiveTab] = useState<'episodes' | 'cast' | 'related'>('episodes');
  const [inWishlist, setInWishlist] = useState(false);
  const [offlineItems, setOfflineItems] = useState<OfflineDownloadItem[]>([]);
  const [offlineSheetOpen, setOfflineSheetOpen] = useState(false);
  const enterAnim = useRef(new Animated.Value(0)).current;
  const detailReqSeqRef = useRef(0);
  const lastWatchRevRef = useRef(watchProgressRevision);
  const lastRecoveryRevRef = useRef(networkRecoveryRev);
  const isOfflineRef = useRef(isOffline);
  isOfflineRef.current = isOffline;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const instantEnterRef = useRef(instantEnter);
  instantEnterRef.current = instantEnter;

  useEffect(() => {
    if (visible) {
      enterAnim.stopAnimation();
      if (instantEnterRef.current) {
        enterAnim.setValue(1);
        return;
      }
      enterAnim.setValue(0);
      Animated.timing(enterAnim, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    } else {
      enterAnim.stopAnimation();
      enterAnim.setValue(0);
    }
  }, [visible, enterAnim]);

  const loadDetails = useCallback(async (id: number, silent = false) => {
    const seq = ++detailReqSeqRef.current;
    const detailKey = `detail:${id}`;
    const cached = !silent
      ? getCachedPageSync<{ movie: MovieDetail; related: MovieItem[] }>(detailKey)
      : null;

    let hasOfflineFallback = Boolean(cached?.data?.movie);
    if (cached?.data?.movie) {
      setLoadError(null);
      setMovie(cached.data.movie);
      setRelated(cached.data.related || []);
      setInWishlist(Boolean(cached.data.movie.in_wishlist));
      setLoading(false);
    } else if (!silent) {
      setLoading(true);
      setLoadError(null);
      setMovie(null);
      setSelectedSeasonIdx(0);
      setActiveTab('episodes');

      if (isOfflineRef.current) {
        const offlineMeta = await loadOfflineMovieMeta(id);
        if (detailReqSeqRef.current !== seq) return;
        if (offlineMeta) {
          hasOfflineFallback = true;
          setMovie(buildDetailFromOfflineMeta(offlineMeta));
          setRelated([]);
          setLoading(false);
        } else {
          setLoading(false);
          onCloseRef.current();
          showNetworkRequiredAlert('info');
          return;
        }
      }
    }

    const effectiveSilent = silent || hasOfflineFallback;

    try {
      const fetchWithRetry = async () => {
        try {
          return await fetchMovieDetailsApi(id);
        } catch (firstErr) {
          if (detailReqSeqRef.current !== seq || effectiveSilent) throw firstErr;
          await new Promise((resolve) => setTimeout(resolve, 800));
          if (detailReqSeqRef.current !== seq) throw firstErr;
          return await fetchMovieDetailsApi(id);
        }
      };
      const res = await fetchWithRetry();
      if (detailReqSeqRef.current !== seq) return;
      if (!res?.movie) {
        throw new Error('Không tìm thấy thông tin phim.');
      }
      setLoadError(null);
      setMovie(res.movie);
      setRelated(res.related || []);
      setInWishlist(Boolean(res.movie?.in_wishlist));
      void setCachedPage(
        detailKey,
        { movie: res.movie, related: res.related || [] },
        { userScoped: true }
      );
      if (res.movie?.videos_id && res.movie?.episode_progress) {
        void mergeServerEpisodeProgressToMeta(res.movie.videos_id, res.movie.episode_progress);
      }
      if (
        res.movie?.watch_history?.resume_seconds > 2 &&
        res.movie.watch_history.last_stream_code
      ) {
        void syncOnlineProgressToOffline({
          streamCode: res.movie.watch_history.last_stream_code,
          videosId: res.movie.videos_id,
          episodeId: res.movie.watch_history.last_episode_id,
          positionSec: res.movie.watch_history.resume_seconds,
          flushDisk: true,
        });
      }
    } catch (err: any) {
      if (detailReqSeqRef.current !== seq) return;
      if (!effectiveSilent && isNetworkError(err)) {
        const offlineMeta = await loadOfflineMovieMeta(id);
        if (detailReqSeqRef.current !== seq) return;
        if (offlineMeta) {
          setMovie(buildDetailFromOfflineMeta(offlineMeta));
          setRelated([]);
          setLoadError(null);
        } else {
          onCloseRef.current();
          showNetworkRequiredAlert('info');
        }
        void reportNetworkFailure();
      } else if (!effectiveSilent) {
        setLoadError(err?.message || 'Không thể tải chi tiết phim.');
      }
    } finally {
      if (detailReqSeqRef.current === seq) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOfflineDownloads().then(setOfflineItems);
    return subscribeOfflineDownloads(setOfflineItems);
  }, []);

  useEffect(() => {
    if (visible && videosId) {
      setSelectedSeasonIdx(0);
      setActiveTab('episodes');
      void loadDetails(videosId, false);
    } else if (!visible) {
      detailReqSeqRef.current += 1;
      setMovie(null);
      setLoadError(null);
      setLoading(true);
    }
  }, [visible, videosId, loadDetails]);

  useEffect(() => {
    if (watchProgressRevision === lastWatchRevRef.current) return;
    lastWatchRevRef.current = watchProgressRevision;
    if (visible && videosId) {
      void loadDetails(videosId, true);
    }
  }, [watchProgressRevision, visible, videosId, loadDetails]);

  useEffect(() => {
    if (networkRecoveryRev === lastRecoveryRevRef.current) return;
    lastRecoveryRevRef.current = networkRecoveryRev;
    if (visible && videosId) {
      void loadDetails(videosId, true);
    }
  }, [networkRecoveryRev, visible, videosId, loadDetails]);

  const handleWishlist = async () => {
    if (!movie) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const res = await toggleWishlistApi(movie.videos_id);
      setInWishlist(res.in_wishlist);
      setMovie((prev) => {
        if (!prev) return prev;
        const nextMovie = { ...prev, in_wishlist: res.in_wishlist };
        void setCachedPage(
          `detail:${prev.videos_id}`,
          { movie: nextMovie, related },
          { userScoped: true }
        );
        return nextMovie;
      });
    } catch {}
  };

  const currentSeason = movie?.seasons?.[selectedSeasonIdx];
  const seasonEpisodes = currentSeason?.episodes || movie?.episodes || [];
  const episodeDiff = useListDiffTransition(
    seasonEpisodes.map((e) => String(e.episodes_id)),
    `${videosId || 0}_${currentSeason?.seasons_id || 0}`
  );

  const handleOpenOfflineSheet = () => {
    if (!movie) return;
    Haptics.selectionAsync();
    setOfflineSheetOpen(true);
  };

  const handlePlayPrimary = () => {
    if (!movie || movie.videos_id !== videosId) return;
    const normEp = normalizeServerEpisodeBadge(movie);
    if (showUnavailableMovieAlert(movie.title, normEp.status)) return;
    const hist = movie.watch_history;
    const defaultSeasonEps = movie.seasons?.[0]?.episodes?.length ? movie.seasons[0].episodes : movie.episodes;
    const firstEp = pickFirstEpisodeInList(defaultSeasonEps);
    const targetCode = hist?.last_stream_code || firstEp?.stream_code || movie.stream_code;
    const targetEpId = hist?.last_episode_id || firstEp?.episodes_id || 0;
    const matchedEpIdx = movie.episodes.findIndex((e) => e.stream_code === targetCode);

    onPlay({
      videosId: movie.videos_id,
      streamCode: targetCode,
      episodeId: targetEpId,
      episodeNumber: matchedEpIdx >= 0 ? matchedEpIdx + 1 : 1,
      seasonId: currentSeason ? String(currentSeason.seasons_id) : '',
      title: movie.title,
      episodeTitle: matchedEpIdx >= 0 ? movie.episodes[matchedEpIdx].episodes_name : undefined,
      episodes: movie.episodes,
      posterUrl: movie.poster_url,
      thumbnailUrl: movie.thumbnail_url,
    });
  };

  const offlineStatusForMovie = offlineItems.find(
    (o) => movie && o.videos_id === movie.videos_id
  );

  const castGroups = movie
    ? [
        { title: 'Diễn viên', items: movie.star_list || [] },
        { title: 'Đạo diễn', items: movie.director_list || [] },
        { title: 'Biên kịch', items: movie.writer_list || [] },
      ].filter((g) => g.items.length > 0)
    : [];

  if (!visible) {
    return null;
  }

  const translateY = enterAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [48, 0],
  });

  return (
    <Animated.View
      style={[
        styles.overlayRoot,
        { opacity: enterAnim, transform: [{ translateY }] },
      ]}
    >
      <AmbientAppBackground />
      <View style={styles.container}>
        <SkeletonCrossfade
          loading={loading}
          backgroundColor="transparent"
          skeleton={
            <View style={{ flex: 1 }}>
              <MovieDetailSkeleton topInset={insets.top} active={visible && loading} />
              <BouncyButton
                onPress={onClose}
                style={[styles.floatingBack, { top: insets.top + 8, zIndex: 20 }]}
              >
                <Ionicons name="arrow-back" size={21} color="#FFF" />
              </BouncyButton>
            </View>
          }
        >
          {movie ? (
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingBottom: insets.bottom + 36 }}
          >
            {/* Backdrop Banner */}
            <View style={styles.heroBox}>
              <CachedImage
                source={{ uri: movie.poster_url || movie.thumbnail_url }}
                cacheKey={movie.poster_url ? `poster:${movie.videos_id}` : `thumb:${movie.videos_id}`}
                style={styles.heroImg}
                resizeMode="cover"
              />
              <LinearGradient
                colors={['rgba(7,9,15,0.45)', 'rgba(7,9,15,0.2)', 'rgba(10,11,18,0.88)']}
                locations={[0, 0.4, 1]}
                style={StyleSheet.absoluteFill}
              />

              <View style={[styles.topBar, { top: insets.top + 8 }]}>
                <BouncyButton style={styles.roundGlassBtn} onPress={onClose}>
                  <Ionicons name="arrow-back" size={21} color="#FFF" />
                </BouncyButton>
              </View>

              <View style={styles.posterSummary}>
                <CachedImage
                  source={{ uri: movie.thumbnail_url || movie.poster_url }}
                  cacheKey={movie.thumbnail_url ? `thumb:${movie.videos_id}` : `poster:${movie.videos_id}`}
                  style={styles.miniPoster}
                  resizeMode="cover"
                />
                <View style={{ flex: 1 }}>
                  <Text style={styles.movieTitle}>{movie.title}</Text>
                  <View style={styles.badgeRow}>
                    {movie.imdb_rating ? (
                      <View style={styles.imdbPill}>
                        <Ionicons name="star" size={12} color={COLORS.accentGold} />
                        <Text style={styles.imdbText}>{movie.imdb_rating}</Text>
                      </View>
                    ) : null}
                    {movie.year ? <Text style={styles.metaSmall}>{movie.year}</Text> : null}
                    {movie.runtime ? <Text style={styles.metaSmall}>{movie.runtime}</Text> : null}
                    <View style={styles.qualPill}>
                      <Text style={styles.qualText}>{movie.video_quality || 'HD'}</Text>
                    </View>
                    {(() => {
                      const normEp = normalizeServerEpisodeBadge(movie);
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
                  {movie.genres.length > 0 ? (
                    <Text style={styles.genreLine} numberOfLines={2}>
                      {movie.genres.map((g) => g.name).join(' • ')}
                    </Text>
                  ) : null}
                </View>
              </View>
            </View>

            {/* Watch Progress */}
            {movie.watch_history && movie.watch_history.progress_percent > 0 ? (
              <View style={styles.progressBox}>
                <View style={styles.progressRow}>
                  <Text style={styles.progressTxt}>
                    {formatCompactResumeText(movie.watch_history.viewed_information)}
                  </Text>
                  <Text style={styles.progressRemain}>
                    {movie.watch_history.time_remaining || `${movie.watch_history.progress_percent}%`}
                  </Text>
                </View>
                <AnimatedProgressBar
                  percent={movie.watch_history.progress_percent}
                  trackStyle={styles.progressTrack}
                  fillStyle={styles.progressFill}
                />
              </View>
            ) : null}

            {/* Primary Actions */}
            <View style={styles.actionsSection}>
              <BouncyButton
                bounciness="gentle"
                activeOpacity={0.86}
                style={styles.playBtn}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                  handlePlayPrimary();
                }}
              >
                <Ionicons name="play" size={20} color="#FFF" />
                <Text
                  style={styles.playBtnText}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.8}
                >
                  {formatCompactResumeText(movie.watch_history?.viewed_information) || 'Xem ngay'}
                </Text>
              </BouncyButton>

              <View style={styles.quickActionRow}>
                <BouncyButton style={styles.quickBtn} onPress={handleWishlist}>
                  <Ionicons
                    name={inWishlist ? 'bookmark' : 'bookmark-outline'}
                    size={21}
                    color={inWishlist ? COLORS.accent : '#FFF'}
                  />
                  <Text style={styles.quickBtnLabel}>
                    {inWishlist ? 'Đã lưu' : 'Yêu thích'}
                  </Text>
                </BouncyButton>

                <BouncyButton
                  style={styles.quickBtn}
                  onPress={handleOpenOfflineSheet}
                >
                  <Ionicons
                    name={
                      offlineStatusForMovie?.status === 'completed'
                        ? 'checkmark-circle'
                        : offlineStatusForMovie?.status === 'downloading' ||
                            offlineStatusForMovie?.status === 'preparing' ||
                            offlineStatusForMovie?.status === 'queued'
                          ? 'cloud-download'
                          : 'cloud-download-outline'
                    }
                    size={21}
                    color={
                      offlineStatusForMovie?.status === 'completed'
                        ? COLORS.success
                        : offlineStatusForMovie?.status === 'downloading'
                          ? '#5AC8FA'
                          : '#FFF'
                    }
                  />
                  <Text style={styles.quickBtnLabel}>
                    {offlineStatusForMovie?.status === 'downloading' ||
                    offlineStatusForMovie?.status === 'preparing'
                      ? `${offlineStatusForMovie.progress}%`
                      : offlineStatusForMovie?.status === 'queued'
                        ? 'Chờ tải'
                        : offlineStatusForMovie?.status === 'completed'
                          ? 'Đã tải'
                          : 'Tải ngoại tuyến'}
                  </Text>
                </BouncyButton>

                <BouncyButton
                  style={styles.quickBtn}
                  onPress={() => {
                    Haptics.selectionAsync();
                    onOpenCastWithMovie({
                      videosId: movie.videos_id,
                      streamCode: movie.stream_code,
                      title: movie.title,
                    });
                  }}
                >
                  <Ionicons name="tv-outline" size={21} color="#FFF" />
                  <Text style={styles.quickBtnLabel}>DVA Cast</Text>
                </BouncyButton>
              </View>
            </View>

            {/* Detail Tabs */}
            <View style={styles.tabsRow}>
              {(
                [
                  {
                    key: 'episodes',
                    label: movie.is_tvseries === 1 ? 'Tập phim & Nội dung' : 'Nội dung & Server',
                  },
                  { key: 'cast', label: 'Diễn viên' },
                  { key: 'related', label: 'Liên quan' },
                ] as const
              ).map((t) => (
                <BouncyButton
                  key={t.key}
                  style={[styles.tabPill, activeTab === t.key && styles.tabPillActive]}
                  onPress={() => {
                    Haptics.selectionAsync();
                    setActiveTab(t.key);
                  }}
                >
                  <Text style={[styles.tabTxt, activeTab === t.key && styles.tabTxtActive]}>
                    {t.label}
                  </Text>
                </BouncyButton>
              ))}
            </View>

            {activeTab === 'episodes' ? (
              <View style={styles.tabBody}>
                <Text style={styles.descText}>
                  {movie.description || 'Chưa có mô tả cho bộ phim này.'}
                </Text>

                {movie.is_tvseries === 1 && movie.seasons.length > 0 ? (
                  <View style={styles.episodesWrap}>
                    {movie.seasons.length > 1 ? (
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        style={{ overflow: 'visible' }}
                        contentContainerStyle={[styles.seasonRow, { overflow: 'visible' }]}
                      >
                        {movie.seasons.map((s, idx) => (
                          <BouncyButton
                            key={s.seasons_id}
                            style={[
                              styles.seasonChip,
                              selectedSeasonIdx === idx && styles.seasonChipActive,
                            ]}
                            onPress={() => setSelectedSeasonIdx(idx)}
                          >
                            <Text
                              style={[
                                styles.seasonTxt,
                                selectedSeasonIdx === idx && styles.seasonTxtActive,
                              ]}
                            >
                              {s.seasons_name}
                            </Text>
                          </BouncyButton>
                        ))}
                      </ScrollView>
                    ) : null}

                    <View style={styles.epHeadingRow}>
                      <Text style={[styles.subHeading, { marginBottom: 0 }]}>
                        Danh sách tập ({seasonEpisodes.length})
                      </Text>
                      {(() => {
                        const normEp = normalizeServerEpisodeBadge(movie);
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
                    <View style={styles.epGrid}>
                      {seasonEpisodes.map((ep, idx) => {
                        const isActive = movie.watch_history?.last_stream_code === ep.stream_code;
                        const epProg = ep.stream_code
                          ? movie.episode_progress?.[ep.stream_code]?.progress_percent || 0
                          : 0;
                        const dlMatch = offlineItems.find(
                          (o) =>
                            o.status === 'completed' &&
                            o.videos_id === movie.videos_id &&
                            o.stream_code === ep.stream_code
                        );
                        const localPct =
                          dlMatch && dlMatch.duration_sec && dlMatch.duration_sec > 0 && dlMatch.resume_sec
                            ? Math.min(100, Math.round((dlMatch.resume_sec / dlMatch.duration_sec) * 100))
                            : 0;
                        const finalPct = Math.max(epProg, localPct);
                        return (
                          <BouncyDiffItem
                            key={ep.episodes_id}
                            itemId={String(ep.episodes_id)}
                            diff={episodeDiff}
                            numColumns={4}
                            stepX={82}
                            stepY={48}
                            index={idx}
                          >
                            <BouncyPulseHighlight
                              triggerKey={isActive ? `active:${ep.stream_code}:${finalPct}` : 'idle'}
                            >
                              <BouncyButton
                                style={[styles.epBtn, isActive && styles.epBtnActive]}
                                onPress={() => {
                                  const normEp = normalizeServerEpisodeBadge(movie);
                                  if (showUnavailableMovieAlert(movie.title, normEp.status)) {
                                    return;
                                  }
                                  Haptics.selectionAsync();
                                  onPlay({
                                    videosId: movie.videos_id,
                                    streamCode: ep.stream_code,
                                    episodeId: ep.episodes_id,
                                    episodeNumber: idx + 1,
                                    seasonId: String(ep.seasons_id),
                                    title: movie.title,
                                    episodeTitle: ep.episodes_name,
                                    episodes: movie.episodes,
                                    posterUrl: movie.poster_url,
                                    thumbnailUrl: movie.thumbnail_url,
                                  });
                                }}
                              >
                                <Text style={[styles.epTxt, isActive && { color: '#FFF' }]} numberOfLines={1}>
                                  {ep.episodes_name}
                                </Text>
                                {finalPct > 0 ? (
                                  <AnimatedProgressBar
                                    percent={finalPct}
                                    trackStyle={styles.epProgTrack}
                                    fillStyle={[
                                      styles.epProgFill,
                                      isActive && { backgroundColor: '#FFFFFF' },
                                    ]}
                                  />
                                ) : null}
                              </BouncyButton>
                            </BouncyPulseHighlight>
                          </BouncyDiffItem>
                        );
                      })}
                    </View>
                  </View>
                ) : movie.sources.length > 0 ? (
                  <View style={styles.episodesWrap}>
                    <Text style={styles.subHeading}>Chọn máy chủ phát</Text>
                    <View style={styles.epGrid}>
                      {movie.sources.map((src: SourceItem) => (
                        <BouncyButton
                          key={src.video_file_id}
                          style={styles.epBtn}
                          onPress={() => {
                            const normEp = normalizeServerEpisodeBadge(movie);
                            if (showUnavailableMovieAlert(movie.title, normEp.status)) {
                              return;
                            }
                            Haptics.selectionAsync();
                            onPlay({
                              videosId: movie.videos_id,
                              streamCode: src.stream_code,
                              title: movie.title,
                              posterUrl: movie.poster_url,
                              thumbnailUrl: movie.thumbnail_url,
                            });
                          }}
                        >
                          <Text style={styles.epTxt} numberOfLines={1}>
                            {src.label}
                          </Text>
                        </BouncyButton>
                      ))}
                    </View>
                  </View>
                ) : null}
              </View>
            ) : null}

            {activeTab === 'cast' ? (
              <View style={styles.tabBody}>
                {castGroups.length === 0 ? (
                  <Text style={styles.emptySmall}>Chưa có thông tin diễn viên / đạo diễn.</Text>
                ) : (
                  castGroups.map((grp) => (
                    <View key={grp.title} style={{ marginBottom: 18 }}>
                      <Text style={styles.subHeading}>{grp.title}</Text>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        style={{ overflow: 'visible' }}
                        contentContainerStyle={{ overflow: 'visible' }}
                      >
                        {grp.items.map((star, idx) => (
                          <GlassSurface
                            key={`${grp.title}_${star.id}_${idx}`}
                            intensity={26}
                            radius={18}
                            style={styles.starCard}
                          >
                            <CachedImage
                              source={{ uri: star.image_url }}
                              cacheKey={star.id ? `star:${star.id}` : undefined}
                              style={styles.starAvatar}
                              resizeMode="cover"
                            />
                            <Text style={styles.starName} numberOfLines={2}>
                              {star.name}
                            </Text>
                            <Text style={styles.starRole}>{grp.title}</Text>
                          </GlassSurface>
                        ))}
                      </ScrollView>
                    </View>
                  ))
                )}
              </View>
            ) : null}

            {activeTab === 'related' ? (
              <View style={styles.tabBody}>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={{ overflow: 'visible' }}
                  contentContainerStyle={{ overflow: 'visible' }}
                >
                  {related.map((rel) => (
                    <MovieCard
                      key={rel.videos_id}
                      item={rel}
                      layout="vertical"
                      onPress={(it) => onSelectRelated(it.videos_id)}
                    />
                  ))}
                </ScrollView>
              </View>
            ) : null}
          </ScrollView>
          ) : (
            <View style={styles.errorStateWrap}>
              <View style={[styles.topBar, { top: insets.top + 8 }]}>
                <BouncyButton style={styles.roundGlassBtn} onPress={onClose}>
                  <Ionicons name="arrow-back" size={21} color="#FFF" />
                </BouncyButton>
              </View>
              <Ionicons name="cloud-offline-outline" size={44} color={COLORS.muted} />
              <Text style={styles.errorTitle}>Không thể tải thông tin phim</Text>
              <Text style={styles.errorDesc}>
                {loadError || 'Vui lòng kiểm tra kết nối mạng và thử lại.'}
              </Text>
              <View style={styles.errorActions}>
                <BouncyButton
                  style={styles.retryBtn}
                  onPress={() => {
                    Haptics.selectionAsync();
                    if (videosId) void loadDetails(videosId, false);
                  }}
                >
                  <Ionicons name="refresh" size={17} color="#FFF" />
                  <Text style={styles.retryBtnText}>Thử lại</Text>
                </BouncyButton>
                <BouncyButton style={styles.errorBackBtn} onPress={onClose}>
                  <Text style={styles.errorBackBtnText}>Quay lại</Text>
                </BouncyButton>
              </View>
            </View>
          )}
        </SkeletonCrossfade>
        {obscuredByPlayer ? <View style={styles.playerLaunchVeil} /> : null}
        {movie ? (() => {
          const firstSheetEp = pickFirstEpisodeInList(seasonEpisodes);
          const watchedEp = movie.watch_history?.last_stream_code
            ? seasonEpisodes.find((e) => e.stream_code === movie.watch_history?.last_stream_code)
            : undefined;
          const activeSheetEp = watchedEp || firstSheetEp;
          return (
            <OfflineDownloadSheet
              visible={offlineSheetOpen}
              onClose={() => setOfflineSheetOpen(false)}
              videosId={movie.videos_id}
              title={movie.title}
              posterUrl={movie.poster_url}
              thumbnailUrl={movie.thumbnail_url}
              currentStreamCode={
                movie.watch_history?.last_stream_code ||
                activeSheetEp?.stream_code ||
                movie.stream_code
              }
              currentEpisodeTitle={activeSheetEp?.episodes_name}
              currentEpisodeId={activeSheetEp?.episodes_id}
              episodes={seasonEpisodes}
            />
          );
        })() : null}
      </View>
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
    zIndex: 500,
    backgroundColor: COLORS.bg,
  },
  container: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  playerLaunchVeil: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: '#000000',
    zIndex: 999,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorStateWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    gap: 10,
  },
  errorTitle: {
    color: '#FFF',
    fontSize: 17,
    fontWeight: '700',
    textAlign: 'center',
    marginTop: 6,
  },
  errorDesc: {
    color: COLORS.muted,
    fontSize: 13.5,
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 6,
  },
  errorActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.accent,
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: RADII.pill,
  },
  retryBtnText: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '700',
  },
  errorBackBtn: {
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: RADII.pill,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  errorBackBtnText: {
    color: COLORS.textSecondary,
    fontSize: 14,
    fontWeight: '600',
  },
  floatingBack: {
    position: 'absolute',
    left: 16,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroBox: {
    height: 360,
    position: 'relative',
    justifyContent: 'flex-end',
  },
  heroImg: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  topBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    zIndex: 10,
  },
  roundGlassBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(20, 22, 28, 0.42)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: GLASS_SHADOW,
  },
  posterSummary: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 14,
    paddingHorizontal: 16,
    paddingBottom: 14,
  },
  miniPoster: {
    width: 102,
    height: 150,
    borderRadius: 18,
    backgroundColor: COLORS.cardPlaceholder,
  },
  movieTitle: {
    color: '#FFF',
    fontSize: 21,
    fontWeight: '800',
    marginBottom: 8,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  imdbPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(251,191,36,0.18)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  imdbText: {
    color: COLORS.accentGold,
    fontSize: 12,
    fontWeight: '700',
  },
  metaSmall: {
    color: COLORS.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  qualPill: {
    backgroundColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 7,
  },
  qualText: {
    color: '#FFF',
    fontSize: 11,
    fontWeight: '700',
  },
  genreLine: {
    color: COLORS.muted,
    fontSize: 12,
  },
  progressBox: {
    marginHorizontal: 16,
    marginBottom: 14,
  },
  progressRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  progressTxt: {
    color: COLORS.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  progressRemain: {
    color: COLORS.muted,
    fontSize: 12,
  },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.14)',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: COLORS.accent,
  },
  actionsSection: {
    paddingHorizontal: 16,
    gap: 12,
    marginBottom: 18,
  },
  playBtn: {
    height: 50,
    paddingHorizontal: 14,
    borderRadius: RADII.md,
    backgroundColor: COLORS.accent,
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  playBtnText: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '700',
    flexShrink: 1,
  },
  quickActionRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: RADII.md,
    paddingVertical: 10,
  },
  quickBtn: {
    alignItems: 'center',
    gap: 4,
    minWidth: 80,
  },
  quickBtnLabel: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  tabsRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    gap: 8,
    marginBottom: 12,
  },
  tabPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.07)',
  },
  tabPillActive: {
    backgroundColor: COLORS.accent,
  },
  tabTxt: {
    color: COLORS.muted,
    fontSize: 13,
    fontWeight: '600',
  },
  tabTxtActive: {
    color: '#FFF',
    fontWeight: '700',
  },
  tabBody: {
    paddingHorizontal: 16,
  },
  descText: {
    color: COLORS.textSecondary,
    fontSize: 14,
    lineHeight: 21,
    marginBottom: 18,
  },
  episodesWrap: {
    gap: 10,
  },
  seasonRow: {
    gap: 8,
    marginBottom: 4,
  },
  seasonChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  seasonChipActive: {
    backgroundColor: '#FFF',
  },
  seasonTxt: {
    color: COLORS.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  seasonTxtActive: {
    color: '#07090F',
    fontWeight: '700',
  },
  subHeading: {
    color: '#FFF',
    fontSize: 15.5,
    fontWeight: '700',
    marginBottom: 10,
  },
  epHeadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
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
  epGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  epBtn: {
    minWidth: '22%',
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  epProgTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 3,
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  epProgFill: {
    height: '100%',
    backgroundColor: COLORS.accent,
  },
  epBtnActive: {
    backgroundColor: COLORS.accent,
  },
  epTxt: {
    color: COLORS.textSecondary,
    fontSize: 13,
    fontWeight: '700',
  },
  emptySmall: {
    color: COLORS.muted,
    fontSize: 13.5,
  },
  starCard: {
    width: 104,
    padding: 10,
    alignItems: 'center',
    marginRight: 10,
  },
  starAvatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: COLORS.cardPlaceholder,
    marginBottom: 8,
  },
  starName: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  starRole: {
    color: COLORS.muted,
    fontSize: 10.5,
    marginTop: 2,
  },
});
