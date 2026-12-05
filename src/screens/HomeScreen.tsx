import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  FlatList,
  Image,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { showAppAlert, showNetworkRequiredAlert } from '../components/AppAlertModal';
import { BouncyButton } from '../components/BouncyButton';
import { GlassSurface, WaterDropPopupView } from '../components/GlassSurface';
import { Hero3DCarousel } from '../components/Hero3DCarousel';
import { CachedImage } from '../components/LazyImage';
import {
  AnimeHeroSection,
  CountryHubBoxSection,
  TopicGridSection,
} from '../components/HomeHubSections';
import { SkeletonCrossfade } from '../components/SkeletonCrossfade';
import { HomeHubSkeleton } from '../components/SkeletonLoaders';
import { MovieCard } from '../components/MovieCard';
import { BouncyDiffItem, useListDiffTransition } from '../components/BouncyDiffMotion';
import { COLORS } from '../constants/config';
import { BRAND_LOGO_SOURCE } from '../constants/brandLogoAsset';
import { useAuth } from '../context/AuthContext';
import {
  deleteWatchedMovieApi,
  fetchHomeHubApi,
  fetchNotificationsApi,
  toggleWishlistApi,
} from '../services/api';
import { isNetworkError, reportNetworkFailure } from '../services/networkService';
import { getCachedPageSync, setCachedPage } from '../services/pageCacheService';
import { FilterOption, HomeSection, MovieItem } from '../types/models';

interface HomeHubCachePayload {
  hero: MovieItem[];
  sections: HomeSection[];
  genres: FilterOption[];
}

function homeCacheKey(mode: string, genreId: string): string {
  return `home:${mode || 'home'}:${genreId || 'all'}`;
}

function sanitizeGenres(list?: FilterOption[] | null): FilterOption[] {
  if (!Array.isArray(list)) return [];
  return list.filter((g) => Boolean(g && typeof g.name === 'string' && g.name.trim().length > 0));
}

function buildHeroContentSig(list: MovieItem[]): string {
  return list
    .map(
      (m) =>
        `${m.videos_id}:${m.title_primary || m.title || ''}:${(m.description || '').slice(0, 48)}:${m.video_quality || ''}`
    )
    .join('|');
}

const STEP_X_BY_LAYOUT: Record<string, number> = {
  watched: 282,
  theatrical: 326,
  landscape: 256,
  top10: 190,
  vertical: 160,
};

function AnimatedHomeSectionList({
  section,
  isWideLayout,
  overflowStyle,
  carouselPadStyle,
  onOpenPreview,
  onRemoveWatched,
}: {
  section: HomeSection;
  isWideLayout: boolean;
  overflowStyle: any;
  carouselPadStyle: any;
  onOpenPreview: (item: MovieItem) => void;
  onRemoveWatched?: (item: MovieItem) => void;
}) {
  const diff = useListDiffTransition(
    section.items.map((it) => String(it.videos_id)),
    section.id
  );
  const stepX = STEP_X_BY_LAYOUT[section.layout] ?? 160;

  return (
    <FlatList
      data={section.items}
      horizontal
      showsHorizontalScrollIndicator={false}
      style={overflowStyle}
      contentContainerStyle={carouselPadStyle}
      initialNumToRender={isWideLayout ? 2 : 3}
      maxToRenderPerBatch={2}
      windowSize={3}
      removeClippedSubviews={false}
      keyExtractor={(item) => `${section.id}_${item.videos_id}`}
      renderItem={({ item, index }) => (
        <BouncyDiffItem
          itemId={String(item.videos_id)}
          diff={diff}
          stepX={stepX}
          numColumns={1}
          index={index}
        >
          <MovieCard
            item={item}
            layout={section.layout as any}
            onPress={onOpenPreview}
            onRemoveWatched={onRemoveWatched}
          />
        </BouncyDiffItem>
      )}
    />
  );
}

const HEADER_TABS = [
  { key: 'home', label: 'Trang chủ' },
  { key: 'genres', label: 'Thể loại' },
  { key: 'tvseries', label: 'Phim Bộ' },
  { key: 'movie', label: 'Phim lẻ' },
  { key: 'tvshow', label: 'TV Show' },
  { key: 'anime', label: 'Anime' },
  { key: 'kids', label: 'Thiếu nhi' },
];

const PLACEHOLDER_HEIGHT_BY_LAYOUT: Record<HomeSection['layout'], number> = {
  topics: 100,
  watched: 216,
  landscape: 192,
  theatrical: 200,
  top10: 328,
  vertical: 268,
  anime_hero: 440,
  country_hub: 700,
};

function SectionPlaceholderBlock({ layout }: { layout: HomeSection['layout'] }) {
  const height = PLACEHOLDER_HEIGHT_BY_LAYOUT[layout] ?? 240;
  return (
    <View style={[styles.sectionPlaceholder, { height }]}>
      <View style={styles.sectionPlaceholderCard} />
      <View style={styles.sectionPlaceholderCard} />
    </View>
  );
}

function SectionRevealFade({
  immediate = false,
  children,
}: {
  immediate?: boolean;
  children: React.ReactNode;
}) {
  const opacity = useRef(new Animated.Value(immediate ? 1 : 0.2)).current;

  useEffect(() => {
    if (immediate) {
      opacity.setValue(1);
      return;
    }
    Animated.timing(opacity, {
      toValue: 1,
      duration: 200,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [immediate, opacity]);

  return <Animated.View style={{ opacity }}>{children}</Animated.View>;
}

interface HomeScreenProps {
  onOpenPreview: (item: MovieItem) => void;
  onOpenDetail: (videosId: number) => void;
  onPlayDirect: (item: MovieItem) => void;
  onOpenUnifiedQrCast: () => void;
  onOpenShorts: () => void;
  onOpenAccount: () => void;
  onNavigateExplore?: () => void;
  isFocused?: boolean;
  isOffline?: boolean;
  networkRecoveryRev?: number;
  watchProgressRevision?: number;
}

export function HomeScreen({
  onOpenPreview,
  onOpenDetail,
  onPlayDirect,
  onOpenUnifiedQrCast,
  onOpenShorts,
  onOpenAccount,
  onNavigateExplore,
  isFocused = true,
  isOffline = false,
  networkRecoveryRev = 0,
  watchProgressRevision = 0,
}: HomeScreenProps) {
  const insets = useSafeAreaInsets();
  const { width: winWidth } = useWindowDimensions();
  const notifGridGap = 10;
  const notifInnerW = Math.max(240, winWidth - 64);
  const notifCardW = Math.floor((notifInnerW - notifGridGap * 2) / 3);
  const notifPosterH = Math.round(notifCardW * 1.48);
  const { user } = useAuth();
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [mode, setMode] = useState('home');
  const [selectedGenreId, setSelectedGenreId] = useState('');
  const [selectedGenreName, setSelectedGenreName] = useState('');
  const [genresList, setGenresList] = useState<FilterOption[]>(() =>
    sanitizeGenres(getCachedPageSync<HomeHubCachePayload>(homeCacheKey('home', ''))?.data.genres)
  );
  const genresListRef = useRef<FilterOption[]>(genresList);
  genresListRef.current = genresList;
  const [genreSheetOpen, setGenreSheetOpen] = useState(false);

  const initialCache = getCachedPageSync<HomeHubCachePayload>(homeCacheKey('home', ''));
  const [loading, setLoading] = useState(!initialCache);
  const [refreshing, setRefreshing] = useState(false);
  const [heroList, setHeroList] = useState<MovieItem[]>(() => initialCache?.data.hero || []);
  const heroListRef = useRef<MovieItem[]>(heroList);
  heroListRef.current = heroList;
  const [heroApiUpdateSeq, setHeroApiUpdateSeq] = useState(0);
  const [sections, setSections] = useState<HomeSection[]>(() => initialCache?.data.sections || []);
  const [revealedSectionIds, setRevealedSectionIds] = useState<Record<string, boolean>>(() => {
    const firstId = initialCache?.data.sections?.[0]?.id;
    return firstId ? { [firstId]: true } : {};
  });
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<
    { videos_id: number; title: string; subtitle: string; thumbnail_url: string }[]
  >([]);

  const scrollViewRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const sectionOffsetsRef = useRef<Record<string, number>>({});
  const sectionsRef = useRef<HomeSection[]>([]);
  sectionsRef.current = sections;
  const scrollYRef = useRef(0);
  const viewportHeightRef = useRef(0);
  const revealRafRef = useRef<number | null>(null);
  const requestSeqRef = useRef(0);
  const lastWatchRevRef = useRef(watchProgressRevision);
  const lastRecoveryRevRef = useRef(networkRecoveryRev);
  const wasOfflineBannerRef = useRef(isOffline);
  const [reconnectBannerVisible, setReconnectBannerVisible] = useState(false);
  const netBannerOpacity = useRef(new Animated.Value(isOffline ? 1 : 0)).current;
  const isOfflineRef = useRef(isOffline);
  isOfflineRef.current = isOffline;

  const revealVisibleSections = useCallback((scrollY: number, viewportH: number) => {
    if (viewportH <= 0) return;
    const thresholdY = scrollY + viewportH + 180;
    const list = sectionsRef.current;
    if (!list || list.length === 0) return;

    setRevealedSectionIds((prev) => {
      let changed = false;
      let next: Record<string, boolean> | null = null;
      for (const sec of list) {
        if (prev[sec.id]) continue;
        const y = sectionOffsetsRef.current[sec.id];
        if (typeof y === 'number' && y <= thresholdY) {
          if (!next) next = { ...prev };
          next[sec.id] = true;
          changed = true;
        }
      }
      return changed && next ? next : prev;
    });
  }, []);

  const scheduleRevealCheck = useCallback(() => {
    if (revealRafRef.current !== null) return;
    revealRafRef.current = requestAnimationFrame(() => {
      revealRafRef.current = null;
      revealVisibleSections(scrollYRef.current, viewportHeightRef.current);
    });
  }, [revealVisibleSections]);

  useEffect(() => {
    return () => {
      if (revealRafRef.current !== null) {
        cancelAnimationFrame(revealRafRef.current);
        revealRafRef.current = null;
      }
    };
  }, []);

  const loadData = useCallback(
    async (targetMode: string, genreId: string = '', isRefresh = false, silent = false) => {
      const reqId = ++requestSeqRef.current;
      const startedAt = Date.now();
      const cacheKey = homeCacheKey(targetMode, genreId);
      const cached = !isRefresh && !silent ? getCachedPageSync<HomeHubCachePayload>(cacheKey) : null;
      const hasCachedImmediate = Boolean(cached && (cached.data.sections?.length || cached.data.hero?.length));
      const isFilteredTarget = targetMode !== 'home' || genreId !== '';
      const homeFallback =
        !isRefresh && !silent && !hasCachedImmediate && isFilteredTarget
          ? getCachedPageSync<HomeHubCachePayload>(homeCacheKey('home', ''))
          : null;
      const hasHomeFallback = Boolean(
        homeFallback && (homeFallback.data.sections?.length || homeFallback.data.hero?.length)
      );

      if (hasCachedImmediate && cached) {
        sectionOffsetsRef.current = {};
        scrollYRef.current = 0;
        const cachedSections = cached.data.sections || [];
        const initialRevealed: Record<string, boolean> = {};
        if (cachedSections[0]?.id) {
          initialRevealed[cachedSections[0].id] = true;
        }
        if (cachedSections[1]?.id) {
          initialRevealed[cachedSections[1].id] = true;
        }
        setRevealedSectionIds(initialRevealed);
        setHeroList(cached.data.hero || []);
        setSections(cachedSections);
        const cleanCachedGenres = sanitizeGenres(cached.data.genres);
        if (cleanCachedGenres.length > 0) {
          setGenresList(cleanCachedGenres);
        }
        setLoading(false);
        setRefreshing(false);
      } else if (hasHomeFallback && homeFallback) {
        sectionOffsetsRef.current = {};
        scrollYRef.current = 0;
        const fbSections = homeFallback.data.sections || [];
        const initialRevealed: Record<string, boolean> = {};
        if (fbSections[0]?.id) {
          initialRevealed[fbSections[0].id] = true;
        }
        if (fbSections[1]?.id) {
          initialRevealed[fbSections[1].id] = true;
        }
        setRevealedSectionIds(initialRevealed);
        setHeroList(homeFallback.data.hero || []);
        setSections(fbSections);
        const cleanFbGenres = sanitizeGenres(homeFallback.data.genres);
        if (cleanFbGenres.length > 0) {
          setGenresList(cleanFbGenres);
        }
        setLoading(false);
        setRefreshing(false);
      } else if (!silent) {
        if (isRefresh) setRefreshing(true);
        else setLoading(true);
      }

      const effectiveSilent = silent || hasCachedImmediate || hasHomeFallback;

      try {
        const res = await fetchHomeHubApi(targetMode, genreId);
        if (reqId !== requestSeqRef.current) return;
        const nextSections = res.sections || [];
        const prevSecSig = sectionsRef.current.map((s) => s.id).join('|');
        const nextSecSig = nextSections.map((s) => s.id).join('|');
        if (!effectiveSilent || prevSecSig !== nextSecSig) {
          sectionOffsetsRef.current = {};
          if (!effectiveSilent) {
            scrollYRef.current = 0;
          }
          const initialRevealed: Record<string, boolean> = {};
          if (nextSections[0]?.id) {
            initialRevealed[nextSections[0].id] = true;
          }
          if (nextSections[1]?.id) {
            initialRevealed[nextSections[1].id] = true;
          }
          setRevealedSectionIds(initialRevealed);
          requestAnimationFrame(() => {
            if (reqId === requestSeqRef.current) {
              scheduleRevealCheck();
            }
          });
        }
        const nextHero = res.hero || [];
        const hadVisibleHero = heroListRef.current.length > 0;
        const heroChangedByApi =
          hadVisibleHero &&
          nextHero.length > 0 &&
          buildHeroContentSig(heroListRef.current) !== buildHeroContentSig(nextHero);
        setHeroList(nextHero);
        if (heroChangedByApi) {
          setHeroApiUpdateSeq((seq) => seq + 1);
        }
        setSections(nextSections);
        const cleanResGenres = sanitizeGenres(res.genres);
        const nextGenres = cleanResGenres.length > 0 ? cleanResGenres : genresListRef.current;
        if (cleanResGenres.length > 0) {
          setGenresList(cleanResGenres);
        }
        void setCachedPage<HomeHubCachePayload>(
          cacheKey,
          {
            hero: nextHero,
            sections: nextSections,
            genres: nextGenres,
          },
          { userScoped: true }
        );
      } catch (err: any) {
        if (reqId !== requestSeqRef.current) return;
        if (isNetworkError(err)) {
          void reportNetworkFailure();
        } else if (!isRefresh && !effectiveSilent) {
          showAppAlert('Lỗi kết nối', err?.message || 'Không thể tải trang chủ.');
        }
      } finally {
        if (reqId !== requestSeqRef.current) return;
        if (effectiveSilent) {
          setLoading(false);
          setRefreshing(false);
        } else if (isRefresh) {
          setRefreshing(false);
          setLoading(false);
        } else {
          const remaining = Math.max(0, 380 - (Date.now() - startedAt));
          if (remaining > 0) {
            await new Promise((resolve) => setTimeout(resolve, remaining));
          }
          if (reqId !== requestSeqRef.current) return;
          requestAnimationFrame(() => {
            if (reqId === requestSeqRef.current) {
              setLoading(false);
            }
          });
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const handleSelectCategory = useCallback(
    (nextMode: string, nextGenreId = '', nextGenreName = '') => {
      const changed = nextMode !== mode || nextGenreId !== selectedGenreId;
      setGenreSheetOpen(false);
      if (changed) {
        const nextCached = getCachedPageSync<HomeHubCachePayload>(
          homeCacheKey(nextMode, nextGenreId)
        );
        if (!nextCached && isOfflineRef.current) {
          const catLabel =
            nextGenreName ||
            HEADER_TABS.find((t) => t.key === nextMode)?.label ||
            'danh mục này';
          showNetworkRequiredAlert('info', catLabel);
          return;
        }
        const homeFallback =
          !nextCached && (nextMode !== 'home' || nextGenreId !== '')
            ? getCachedPageSync<HomeHubCachePayload>(homeCacheKey('home', ''))
            : null;
        const hasHomeFallback = Boolean(
          homeFallback && (homeFallback.data.sections?.length || homeFallback.data.hero?.length)
        );
        if (!nextCached && !hasHomeFallback) {
          setLoading(true);
        }
      }
      setSelectedGenreId(nextGenreId);
      setSelectedGenreName(nextGenreName);
      setMode(nextMode);
      scrollViewRef.current?.scrollTo({ y: 0, animated: !changed });
    },
    [mode, selectedGenreId]
  );

  useEffect(() => {
    if (loading && !refreshing) {
      scrollViewRef.current?.scrollTo({ y: 0, animated: false });
    }
  }, [loading, refreshing]);

  useEffect(() => {
    setAvatarFailed(false);
  }, [user?.avatar_url]);

  useEffect(() => {
    loadData(mode, selectedGenreId);
  }, [mode, selectedGenreId, loadData]);

  useEffect(() => {
    if (watchProgressRevision === lastWatchRevRef.current) return;
    lastWatchRevRef.current = watchProgressRevision;
    void loadData(mode, selectedGenreId, false, true);
  }, [watchProgressRevision, mode, selectedGenreId, loadData]);

  useEffect(() => {
    if (networkRecoveryRev === lastRecoveryRevRef.current) return;
    lastRecoveryRevRef.current = networkRecoveryRev;
    void loadData(mode, selectedGenreId, false, true);
  }, [networkRecoveryRev, mode, selectedGenreId, loadData]);

  useEffect(() => {
    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    if (isOffline) {
      wasOfflineBannerRef.current = true;
      setReconnectBannerVisible(false);
      netBannerOpacity.stopAnimation();
      Animated.timing(netBannerOpacity, {
        toValue: 1,
        duration: 220,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    } else if (wasOfflineBannerRef.current) {
      wasOfflineBannerRef.current = false;
      setReconnectBannerVisible(true);
      netBannerOpacity.stopAnimation();
      netBannerOpacity.setValue(1);
      hideTimer = setTimeout(() => {
        Animated.timing(netBannerOpacity, {
          toValue: 0,
          duration: 260,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }).start(({ finished }) => {
          if (finished) setReconnectBannerVisible(false);
        });
      }, 1600);
    } else {
      netBannerOpacity.setValue(0);
      setReconnectBannerVisible(false);
    }
    return () => {
      if (hideTimer) clearTimeout(hideTimer);
    };
  }, [isOffline, netBannerOpacity]);

  const handleToggleWishlist = async (item: MovieItem) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const res = await toggleWishlistApi(item.videos_id);
      const nextHero = heroList.map((h) =>
        h.videos_id === item.videos_id ? { ...h, in_wishlist: res.in_wishlist } : h
      );
      const nextSections = sections.map((sec) => ({
        ...sec,
        items: sec.items.map((m) =>
          m.videos_id === item.videos_id ? { ...m, in_wishlist: res.in_wishlist } : m
        ),
      }));
      setHeroList(nextHero);
      setSections(nextSections);
      void setCachedPage<HomeHubCachePayload>(
        homeCacheKey(mode, selectedGenreId),
        { hero: nextHero, sections: nextSections, genres: genresList },
        { userScoped: true }
      );
    } catch {}
  };

  const handleRemoveWatched = (item: MovieItem) => {
    showAppAlert(
      'Xóa khỏi Đang xem?',
      `Bạn muốn ẩn "${item.title_primary || item.title}" khỏi danh sách Đang xem?`,
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Xóa',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteWatchedMovieApi(item.videos_id);
              setSections((prev) => {
                const nextSections = prev
                  .map((s) =>
                    s.id === 'watched'
                      ? { ...s, items: s.items.filter((i) => i.videos_id !== item.videos_id) }
                      : s
                  )
                  .filter((s) => s.items.length > 0 || s.layout === 'topics' || s.layout === 'country_hub');
                void setCachedPage<HomeHubCachePayload>(
                  homeCacheKey(mode, selectedGenreId),
                  { hero: heroList, sections: nextSections, genres: genresList },
                  { userScoped: true }
                );
                return nextSections;
              });
            } catch {}
          },
        },
      ]
    );
  };

  const openNotifications = async () => {
    Haptics.selectionAsync();
    const cachedNotifs = getCachedPageSync<
      { videos_id: number; title: string; subtitle: string; thumbnail_url: string }[]
    >('home_notifs');
    if (cachedNotifs?.data && cachedNotifs.data.length > 0) {
      setNotifications(cachedNotifs.data);
    }
    setNotifOpen(true);
    try {
      const res = await fetchNotificationsApi();
      const nextList = res.notifications || [];
      setNotifications(nextList);
      void setCachedPage('home_notifs', nextList, { userScoped: true });
    } catch {}
  };

  const scrollToSectionId = (targetId: string) => {
    setRevealedSectionIds((prev) => (prev[targetId] ? prev : { ...prev, [targetId]: true }));
    const y = sectionOffsetsRef.current[targetId];
    if (typeof y === 'number') {
      scrollViewRef.current?.scrollTo({
        y: Math.max(0, y - (insets.top + 104)),
        animated: true,
      });
    }
  };

  const handleScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = e.nativeEvent.contentOffset.y;
      const h = e.nativeEvent.layoutMeasurement?.height;
      scrollYRef.current = y;
      if (typeof h === 'number' && h > 0) {
        viewportHeightRef.current = h;
      }
      revealVisibleSections(y, viewportHeightRef.current);
    },
    [revealVisibleSections]
  );

  return (
    <View style={styles.container}>
      {/* Floating Apple Glass Header matching dva_play/templates/header.php */}
      <View style={[styles.floatingHeader, { top: insets.top + 8 }]}>
        <GlassSurface noShadow intensity={28} radius={26} style={styles.headerCapsule}>
          <View style={styles.headerRow}>
            <BouncyButton
              bounciness="gentle"
              activeOpacity={0.85}
              onPress={() => {
                Haptics.selectionAsync();
                handleSelectCategory('home', '', '');
              }}
              style={styles.brandGroup}
            >
              <Image
                source={BRAND_LOGO_SOURCE}
                fadeDuration={0}
                style={styles.headerLogo}
                resizeMode="contain"
              />
              <Text style={styles.brandText}>Đặng Việt Anh</Text>
            </BouncyButton>

            <View style={styles.headerActions}>
              <BouncyButton
                style={styles.iconCircle}
                accessibilityLabel="Quét QR & Chiếu lên TV"
                onPress={() => {
                  Haptics.selectionAsync();
                  onOpenUnifiedQrCast();
                }}
              >
                <Ionicons name="scan-outline" size={18} color="#FFF" />
              </BouncyButton>
              <BouncyButton
                style={[styles.iconCircle, styles.shortsIconCircle]}
                accessibilityLabel="Shorts - Video ngắn"
                onPress={() => {
                  Haptics.selectionAsync();
                  onOpenShorts();
                }}
              >
                <Ionicons name="play-circle-outline" size={19} color="#FF4D79" />
              </BouncyButton>
              <BouncyButton style={styles.iconCircle} onPress={openNotifications}>
                <Ionicons name="notifications-outline" size={18} color="#FFF" />
              </BouncyButton>
              <BouncyButton
                activeOpacity={0.85}
                style={styles.avatarCircleBtn}
                onPress={() => {
                  Haptics.selectionAsync();
                  onOpenAccount();
                }}
              >
                {user?.avatar_url && !avatarFailed ? (
                  <CachedImage
                    source={{ uri: user.avatar_url }}
                    cacheKey={user.user_id ? `avatar:${user.user_id}` : undefined}
                    style={styles.avatarCircleImg}
                    resizeMode="cover"
                    onError={() => setAvatarFailed(true)}
                  />
                ) : (
                  <Ionicons name="person" size={17} color="#FFF" />
                )}
              </BouncyButton>
            </View>
          </View>
        </GlassSurface>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.overflowVisible}
          contentContainerStyle={[styles.modeChipsRow, styles.overflowVisible]}
        >
          {HEADER_TABS.map((tab) => {
            const isGenreBtn = tab.key === 'genres';
            const active = isGenreBtn
              ? Boolean(selectedGenreId)
              : !selectedGenreId && mode === tab.key;
            const label = isGenreBtn && selectedGenreName ? selectedGenreName : tab.label;

            return (
              <BouncyButton
                key={tab.key}
                activeOpacity={0.82}
                onPress={() => {
                  Haptics.selectionAsync();
                  if (isGenreBtn) {
                    setGenreSheetOpen(true);
                  } else {
                    handleSelectCategory(tab.key, '', '');
                  }
                }}
              >
                <GlassSurface
                  noShadow
                  intensity={active ? 32 : 26}
                  radius={20}
                  style={[styles.modeChip, active && styles.modeChipActive]}
                >
                  <View style={styles.modeChipInner}>
                    <Text style={[styles.modeChipText, active && styles.modeChipTextActive]}>
                      {label}
                    </Text>
                    {isGenreBtn ? (
                      <Ionicons
                        name="chevron-down"
                        size={12}
                        color={active ? '#FFF' : COLORS.textSecondary}
                      />
                    ) : null}
                  </View>
                </GlassSurface>
              </BouncyButton>
            );
          })}
        </ScrollView>

        {isOffline || reconnectBannerVisible ? (
          <Animated.View
            pointerEvents="none"
            style={[styles.netStatusBannerWrap, { opacity: netBannerOpacity }]}
          >
            <GlassSurface
              intensity={30}
              radius={18}
              style={[
                styles.netStatusBanner,
                isOffline ? styles.netStatusBannerOffline : styles.netStatusBannerOnline,
              ]}
            >
              <Ionicons
                name={isOffline ? 'cloud-offline-outline' : 'checkmark-circle'}
                size={16}
                color={isOffline ? '#FBBF24' : '#30D158'}
              />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.netStatusTitle} numberOfLines={1}>
                  {isOffline ? 'Không có kết nối mạng' : 'Đã kết nối mạng trở lại'}
                </Text>
                <Text style={styles.netStatusSub} numberOfLines={1}>
                  {isOffline
                    ? 'Đang dùng nội dung lưu tạm • Tự động cập nhật khi có mạng'
                    : 'Đang tự động cập nhật nội dung mới nhất...'}
                </Text>
              </View>
            </GlassSurface>
          </Animated.View>
        ) : null}
      </View>

      <SkeletonCrossfade
        loading={loading && !refreshing}
        backgroundColor="transparent"
        skeleton={<HomeHubSkeleton topInset={insets.top} active={loading && !refreshing} />}
      >
        <ScrollView
          ref={scrollViewRef}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: insets.bottom + 115 }}
          scrollEventThrottle={32}
          onScroll={handleScroll}
          onLayout={(e) => {
            viewportHeightRef.current = e.nativeEvent.layout.height;
            scheduleRevealCheck();
          }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => loadData(mode, selectedGenreId, true)}
              tintColor={COLORS.accent}
              progressViewOffset={insets.top + 96}
            />
          }
        >
          {/* 3D Perspective Hero Carousel matching dva_play/index.php */}
          {heroList.length > 0 ? (
            <>
              <Hero3DCarousel
                items={heroList}
                topInset={insets.top}
                isActive={Boolean(isFocused)}
                apiUpdateSeq={heroApiUpdateSeq}
                onPlay={onPlayDirect}
                onToggleWishlist={handleToggleWishlist}
                onOpenDetail={onOpenDetail}
              />
              <LinearGradient
                colors={[COLORS.bg, 'rgba(7,9,15,0.68)', 'rgba(7,9,15,0)']}
                locations={[0, 0.42, 1]}
                style={styles.heroBottomBridge}
                pointerEvents="none"
              />
            </>
          ) : (
            <View style={{ height: insets.top + 112 }} />
          )}

          {/* Full Home Hub Sections with viewport progressive rendering */}
          {sections.map((section, idx) => {
            const isRevealed = idx === 0 || Boolean(revealedSectionIds[section.id]);
            const isWideLayout =
              section.layout === 'watched' ||
              section.layout === 'landscape' ||
              section.layout === 'theatrical';

            return (
              <View
                key={section.id}
                style={[
                  styles.sectionBlock,
                  idx === 0 && heroList.length > 0 && styles.firstSectionBlock,
                ]}
                onLayout={(e) => {
                  sectionOffsetsRef.current[section.id] = e.nativeEvent.layout.y;
                  scheduleRevealCheck();
                }}
              >
                {section.title ? (
                  <View style={styles.sectionHeaderRow}>
                    <Text style={styles.sectionTitle}>{section.title}</Text>
                  </View>
                ) : null}

                {!isRevealed ? (
                  <SectionPlaceholderBlock layout={section.layout} />
                ) : (
                  <SectionRevealFade immediate={idx === 0}>
                    {section.layout === 'topics' && section.topics ? (
                      <TopicGridSection
                        topics={section.topics}
                        onSelectTopic={scrollToSectionId}
                      />
                    ) : section.layout === 'anime_hero' ? (
                      <AnimeHeroSection
                        items={section.items}
                        onPlay={onPlayDirect}
                        onToggleWishlist={handleToggleWishlist}
                        onOpenDetail={(m) => onOpenPreview(m)}
                      />
                    ) : section.layout === 'country_hub' && section.hub_rows ? (
                      <CountryHubBoxSection
                        rows={section.hub_rows}
                        onPressMovie={onOpenPreview}
                        onPressMore={() => {
                          if (onNavigateExplore) onNavigateExplore();
                        }}
                      />
                    ) : (
                      <AnimatedHomeSectionList
                        section={section}
                        isWideLayout={isWideLayout}
                        overflowStyle={styles.overflowVisible}
                        carouselPadStyle={[styles.carouselPad, styles.overflowVisible]}
                        onOpenPreview={onOpenPreview}
                        onRemoveWatched={
                          section.layout === 'watched' ? handleRemoveWatched : undefined
                        }
                      />
                    )}
                  </SectionRevealFade>
                )}
              </View>
            );
          })}
        </ScrollView>
      </SkeletonCrossfade>

      {/* Thể loại Filter In-Tree Overlay matching header dropdown */}
      {genreSheetOpen ? (
        <View style={styles.inTreeOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setGenreSheetOpen(false)}
          />
          <WaterDropPopupView from="top" style={{ marginTop: insets.top + 96 }}>
            <GlassSurface
              intensity={34}
              radius={30}
              style={styles.genreCard}
            >
              <View style={styles.notifHead}>
                <Text style={styles.notifTitle}>Chọn Thể loại</Text>
                <BouncyButton onPress={() => setGenreSheetOpen(false)}>
                  <Ionicons name="close" size={20} color="#FFF" />
                </BouncyButton>
              </View>
              <ScrollView
                style={{ maxHeight: 360, marginHorizontal: -10 }}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ paddingHorizontal: 10, paddingVertical: 6 }}
              >
                <View style={styles.genreGrid}>
                  <BouncyButton
                    onPress={() => {
                      Haptics.selectionAsync();
                      handleSelectCategory('home', '', '');
                    }}
                    style={[styles.genreItem, !selectedGenreId && styles.genreItemActive]}
                  >
                    <Text
                      style={[
                        styles.genreItemText,
                        !selectedGenreId && styles.genreItemTextActive,
                      ]}
                    >
                      Tất cả thể loại
                    </Text>
                  </BouncyButton>
                  {sanitizeGenres(genresList).map((g) => {
                    const isSel = selectedGenreId === String(g.id);
                    return (
                      <BouncyButton
                        key={g.id}
                        onPress={() => {
                          Haptics.selectionAsync();
                          handleSelectCategory('home', String(g.id), g.name);
                        }}
                        style={[styles.genreItem, isSel && styles.genreItemActive]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[styles.genreItemText, isSel && styles.genreItemTextActive]}
                        >
                          {g.name}
                        </Text>
                      </BouncyButton>
                    );
                  })}
                </View>
              </ScrollView>
            </GlassSurface>
          </WaterDropPopupView>
        </View>
      ) : null}

      {/* Notifications Popover In-Tree Overlay */}
      {notifOpen ? (
        <View style={styles.inTreeOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setNotifOpen(false)}
          />
          <WaterDropPopupView from="top" style={{ marginTop: insets.top + 66 }}>
            <GlassSurface
              intensity={34}
              radius={28}
              style={styles.notifCard}
            >
              <View style={styles.notifHead}>
                <Text style={styles.notifTitle}>Phim mới cập nhật</Text>
                <BouncyButton onPress={() => setNotifOpen(false)}>
                  <Ionicons name="close" size={20} color="#FFF" />
                </BouncyButton>
              </View>
              <ScrollView
                style={{ maxHeight: 430, marginHorizontal: -10 }}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ paddingHorizontal: 10, paddingVertical: 6 }}
              >
                {notifications.length === 0 ? (
                  <Text style={styles.notifEmpty}>Đang tải thông báo...</Text>
                ) : (
                  <View style={styles.notifGrid}>
                    {notifications.map((n) => {
                      const subParts = (n.subtitle || '')
                        .split('•')
                        .map((s) => s.trim())
                        .filter(Boolean);
                      const typeLabel = subParts[0] || '';
                      const qualityLabel = subParts[1] || '';
                      return (
                        <BouncyButton
                          key={n.videos_id}
                          bounciness="gentle"
                          style={[styles.notifPosterCard, { width: notifCardW }]}
                          onPress={() => {
                            setNotifOpen(false);
                            onOpenDetail(n.videos_id);
                          }}
                        >
                          <View
                            style={[
                              styles.notifPosterFrame,
                              { width: notifCardW, height: notifPosterH },
                            ]}
                          >
                            <CachedImage
                              source={{ uri: n.thumbnail_url }}
                              cacheKey={`thumb:${n.videos_id}`}
                              style={StyleSheet.absoluteFill}
                              resizeMode="cover"
                            />
                            <LinearGradient
                              colors={['transparent', 'rgba(0,0,0,0.72)']}
                              style={styles.notifPosterGrad}
                            />
                            {qualityLabel ? (
                              <View style={styles.notifQualityBadge}>
                                <Text style={styles.notifQualityTxt} numberOfLines={1}>
                                  {qualityLabel}
                                </Text>
                              </View>
                            ) : null}
                          </View>
                          <Text style={styles.notifPosterTitle} numberOfLines={2}>
                            {n.title}
                          </Text>
                          {typeLabel ? (
                            <Text style={styles.notifPosterSub} numberOfLines={1}>
                              {typeLabel}
                            </Text>
                          ) : null}
                        </BouncyButton>
                      );
                    })}
                  </View>
                )}
              </ScrollView>
            </GlassSurface>
          </WaterDropPopupView>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  floatingHeader: {
    position: 'absolute',
    left: 14,
    right: 14,
    zIndex: 50,
  },
  headerCapsule: {
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerLogo: {
    width: 28,
    height: 28,
    borderRadius: 8,
  },
  brandText: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  headerActions: {
    flexDirection: 'row',
    gap: 8,
  },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shortsIconCircle: {
    backgroundColor: 'rgba(229, 9, 20, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 121, 0.32)',
  },
  avatarCircleBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.28)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarCircleImg: {
    width: '100%',
    height: '100%',
  },
  modeChipsRow: {
    paddingTop: 10,
    gap: 8,
  },
  modeChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  modeChipActive: {
    borderColor: COLORS.accent,
    backgroundColor: 'rgba(229, 9, 20, 0.24)',
  },
  modeChipInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  modeChipText: {
    color: COLORS.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  modeChipTextActive: {
    color: '#FFF',
    fontWeight: '700',
  },
  netStatusBannerWrap: {
    marginTop: 8,
  },
  netStatusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 13,
    paddingVertical: 8.5,
  },
  netStatusBannerOffline: {
    backgroundColor: 'rgba(18, 16, 12, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.35)',
  },
  netStatusBannerOnline: {
    backgroundColor: 'rgba(10, 24, 18, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(48, 209, 88, 0.42)',
  },
  netStatusTitle: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  netStatusSub: {
    color: 'rgba(255, 255, 255, 0.68)',
    fontSize: 11,
    marginTop: 1,
  },
  centerLoader: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loaderLabel: {
    color: COLORS.muted,
    marginTop: 12,
    fontSize: 13.5,
  },
  heroBottomBridge: {
    height: 64,
    marginBottom: -64,
  },
  sectionBlock: {
    marginTop: 22,
  },
  firstSectionBlock: {
    marginTop: 8,
  },
  sectionHeaderRow: {
    paddingHorizontal: 16,
    marginBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitle: {
    color: COLORS.text,
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  overflowVisible: {
    overflow: 'visible',
  },
  carouselPad: {
    paddingHorizontal: 16,
  },
  sectionPlaceholder: {
    paddingHorizontal: 16,
    flexDirection: 'row',
    gap: 12,
    overflow: 'hidden',
  },
  sectionPlaceholderCard: {
    flex: 1,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.05)',
  },
  inTreeOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(0,0,0,0.58)',
    paddingHorizontal: 16,
    zIndex: 80,
  },
  genreCard: {
    padding: 18,
  },
  genreGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  genreItem: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  genreItemActive: {
    backgroundColor: 'rgba(229, 9, 20, 0.35)',
    borderColor: COLORS.accent,
  },
  genreItemText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  genreItemTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  notifCard: {
    padding: 16,
  },
  notifHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  notifTitle: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '800',
  },
  notifEmpty: {
    color: COLORS.muted,
    textAlign: 'center',
    paddingVertical: 20,
  },
  notifGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    paddingBottom: 4,
  },
  notifPosterCard: {
    gap: 5,
    marginBottom: 4,
  },
  notifPosterFrame: {
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: COLORS.cardPlaceholder,
    position: 'relative',
  },
  notifPosterGrad: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '45%',
  },
  notifQualityBadge: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    backgroundColor: 'rgba(229, 9, 20, 0.88)',
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  notifQualityTxt: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '800',
  },
  notifPosterTitle: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 15.5,
  },
  notifPosterSub: {
    color: COLORS.muted,
    fontSize: 10.5,
    fontWeight: '600',
  },
});
