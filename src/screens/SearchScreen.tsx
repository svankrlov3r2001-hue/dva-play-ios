import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Keyboard,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { showNetworkRequiredAlert } from '../components/AppAlertModal';
import { BouncyButton } from '../components/BouncyButton';
import { BouncyDiffItem, useListDiffTransition } from '../components/BouncyDiffMotion';
import { GlassSurface } from '../components/GlassSurface';
import { MovieCard } from '../components/MovieCard';
import { SkeletonCrossfade } from '../components/SkeletonCrossfade';
import { ExploreGridSkeleton } from '../components/SkeletonLoaders';
import { COLORS, RADII } from '../constants/config';
import { fetchMoviesCatalogApi, searchSuggestApi } from '../services/api';
import { isNetworkError, reportNetworkFailure } from '../services/networkService';
import {
  clearSearchHistory,
  getCachedPageSync,
  getSearchHistorySync,
  recordSearchKeyword,
  recordSearchMovie,
  removeSearchKeyword,
  removeSearchMovie,
  SearchHistoryData,
  setCachedPage,
} from '../services/pageCacheService';
import { MovieItem } from '../types/models';

const QUICK_TAGS = ['Hành động', 'Anime', 'Hàn Quốc', 'Kinh dị', 'Marvel', 'Viễn tưởng'];
const SEARCH_RECOMMENDED_KEY = 'search:recommended';
const RECOMMENDED_TTL_MS = 30 * 60 * 1000;

interface SearchScreenProps {
  onOpenPreview: (item: MovieItem) => void;
  onOpenDetail: (videosId: number) => void;
  isOffline?: boolean;
  networkRecoveryRev?: number;
}

export function SearchScreen({
  onOpenPreview,
  isOffline = false,
  networkRecoveryRev = 0,
}: SearchScreenProps) {
  const insets = useSafeAreaInsets();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const portraitWidth = Math.min(winWidth, winHeight);
  const gridCardWidth = Math.floor((portraitWidth - 32 - 20) / 3);
  const gridStepY = Math.round(gridCardWidth * 1.48) + 56;

  const initialRecCache = getCachedPageSync<MovieItem[]>(SEARCH_RECOMMENDED_KEY);
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<MovieItem[]>([]);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [results, setResults] = useState<MovieItem[]>([]);
  const [recommended, setRecommended] = useState<MovieItem[]>(() => initialRecCache?.data || []);
  const [loadingRecommended, setLoadingRecommended] = useState(!initialRecCache);
  const [searching, setSearching] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [history, setHistory] = useState<SearchHistoryData>(() => getSearchHistorySync());

  const recSeqRef = useRef(0);
  const suggestSeqRef = useRef(0);
  const searchSeqRef = useRef(0);
  const lastRecoveryRevRef = useRef(networkRecoveryRev);
  const submittedRef = useRef(submitted);
  submittedRef.current = submitted;
  const queryRef = useRef(query);
  queryRef.current = query;

  const recDiff = useListDiffTransition(
    recommended.map((m) => String(m.videos_id)),
    'search_rec'
  );
  const suggestDiff = useListDiffTransition(
    suggestions.map((m) => String(m.videos_id)),
    `sug_${query.trim().toLowerCase()}`
  );
  const resultDiff = useListDiffTransition(
    results.map((m) => String(m.videos_id)),
    `res_${query.trim().toLowerCase()}`
  );
  const historyMoviesDiff = useListDiffTransition(
    history.movies.map((m) => String(m.videos_id)),
    'search_hist_movies'
  );

  const loadRecommended = useCallback(async (forceRefresh = false) => {
    if (forceRefresh && isOffline) {
      showNetworkRequiredAlert('feature', 'Đổi gợi ý phim');
      return;
    }
    const cached = getCachedPageSync<MovieItem[]>(SEARCH_RECOMMENDED_KEY);
    if (!forceRefresh && cached?.data && cached.data.length > 0) {
      setRecommended(cached.data);
      setLoadingRecommended(false);
      if (Date.now() - cached.updatedAt < RECOMMENDED_TTL_MS) {
        return;
      }
    }

    const seq = ++recSeqRef.current;
    if (!cached?.data?.length) {
      setLoadingRecommended(true);
    }
    try {
      const res = await fetchMoviesCatalogApi({
        page: 1,
        limit: 12,
        sort: 'random',
      });
      if (seq === recSeqRef.current) {
        const list = res.data || [];
        setRecommended(list);
        void setCachedPage(SEARCH_RECOMMENDED_KEY, list, { userScoped: false });
      }
    } catch (err) {
      if (isNetworkError(err)) {
        void reportNetworkFailure();
      }
    } finally {
      if (seq === recSeqRef.current) {
        setLoadingRecommended(false);
      }
    }
  }, [isOffline]);

  useEffect(() => {
    setHistory(getSearchHistorySync());
    void loadRecommended(false);
  }, [loadRecommended]);

  useEffect(() => {
    if (networkRecoveryRev === lastRecoveryRevRef.current) return;
    lastRecoveryRevRef.current = networkRecoveryRev;
    void loadRecommended(false);
    const activeQ = queryRef.current.trim();
    if (submittedRef.current && activeQ.length > 0) {
      void fetchMoviesCatalogApi({ q: activeQ, limit: 36, page: 1 })
        .then((res) => {
          const list = res.data || [];
          setResults(list);
          void setCachedPage(`search:query:${activeQ.toLowerCase()}`, list, { userScoped: false });
        })
        .catch(() => {});
    }
  }, [networkRecoveryRev, loadRecommended]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      suggestSeqRef.current += 1;
      setSuggestions([]);
      setSuggestLoading(false);
      if (q.length === 0) {
        setResults([]);
        setSubmitted(false);
      }
      return;
    }

    if (submitted) return;

    const suggestKey = `search:suggest:${q.toLowerCase()}`;
    const cached = getCachedPageSync<MovieItem[]>(suggestKey);
    if (cached?.data) {
      setSuggestions(cached.data);
      setSuggestLoading(false);
    } else {
      setSuggestLoading(true);
    }

    const seq = ++suggestSeqRef.current;
    const timer = setTimeout(async () => {
      try {
        let list: MovieItem[] = [];
        try {
          const catalogRes = await fetchMoviesCatalogApi({ q, limit: 18, page: 1 });
          list = catalogRes.data || [];
        } catch {
          const fallbackRes = await searchSuggestApi(q);
          list = fallbackRes.suggestions || [];
        }
        if (seq !== suggestSeqRef.current) return;
        setSuggestions(list);
        void setCachedPage(suggestKey, list, { userScoped: false });
      } catch {
        // Keep cached suggestions silently
      } finally {
        if (seq === suggestSeqRef.current) {
          setSuggestLoading(false);
        }
      }
    }, 220);

    return () => clearTimeout(timer);
  }, [query, submitted]);

  const runFullSearch = async (keyword?: string) => {
    const q = (keyword ?? query).trim();
    if (!q) return;
    Keyboard.dismiss();

    const queryKey = `search:query:${q.toLowerCase()}`;
    const cached = getCachedPageSync<MovieItem[]>(queryKey);
    if (isOffline && !cached?.data) {
      showNetworkRequiredAlert('info', `từ khóa "${q}"`);
      return;
    }

    if (keyword) setQuery(keyword);
    setSubmitted(true);
    void recordSearchKeyword(q).then(setHistory).catch(() => {});

    if (cached?.data) {
      setResults(cached.data);
      setSearching(false);
    } else {
      setSearching(true);
    }

    const seq = ++searchSeqRef.current;
    try {
      const res = await fetchMoviesCatalogApi({ q, limit: 36, page: 1 });
      if (seq !== searchSeqRef.current) return;
      const list = res.data || [];
      setResults(list);
      void setCachedPage(queryKey, list, { userScoped: false });
    } catch (err) {
      if (isNetworkError(err)) {
        void reportNetworkFailure();
        if (!cached?.data && seq === searchSeqRef.current) {
          setSubmitted(false);
          showNetworkRequiredAlert('info', `từ khóa "${q}"`);
        }
      }
    } finally {
      if (seq === searchSeqRef.current) {
        setSearching(false);
      }
    }
  };

  const handleOpenSearchedMovie = useCallback(
    (item: MovieItem, saveCurrentQuery = false) => {
      Keyboard.dismiss();
      if (saveCurrentQuery && query.trim().length >= 2) {
        void recordSearchKeyword(query.trim()).then(setHistory).catch(() => {});
      }
      void recordSearchMovie(item).then(setHistory).catch(() => {});
      onOpenPreview(item);
    },
    [query, onOpenPreview]
  );

  const showIdleRecommendations = !submitted && query.trim().length < 2;
  const hasSearchHistory = history.keywords.length > 0 || history.movies.length > 0;

  return (
    <View style={[styles.container, { paddingTop: insets.top + 8 }]}>
      <Text style={styles.title}>Tìm kiếm</Text>

      <View style={styles.searchBoxWrap}>
        <GlassSurface intensity={28} radius={RADII.md} style={styles.searchBar}>
          <Ionicons name="search" size={19} color={COLORS.muted} />
          <TextInput
            style={styles.input}
            placeholder="Nhập tên phim, diễn viên, từ khóa..."
            placeholderTextColor={COLORS.muted}
            value={query}
            onChangeText={(txt) => {
              setQuery(txt);
              setSubmitted(false);
            }}
            returnKeyType="search"
            onSubmitEditing={() => runFullSearch()}
          />
          {query.length > 0 ? (
            <BouncyButton
              onPress={() => {
                setQuery('');
                setSuggestions([]);
                setSuggestLoading(false);
                setResults([]);
                setSubmitted(false);
              }}
            >
              <Ionicons name="close-circle" size={19} color={COLORS.muted} />
            </BouncyButton>
          ) : null}
        </GlassSurface>
      </View>

      {submitted ? (
        <SkeletonCrossfade
          loading={searching}
          backgroundColor="transparent"
          skeleton={<ExploreGridSkeleton cardWidth={gridCardWidth} active={searching} />}
        >
          <FlatList
            key="search-results-grid"
            data={results}
            numColumns={3}
            initialNumToRender={9}
            maxToRenderPerBatch={6}
            windowSize={5}
            removeClippedSubviews={false}
            keyExtractor={(item, idx) => `res_${item.videos_id}_${idx}`}
            columnWrapperStyle={styles.gridRowPadded}
            contentContainerStyle={{
              paddingTop: 12,
              paddingBottom: insets.bottom + 110,
            }}
            renderItem={({ item, index }) => (
              <BouncyDiffItem
                itemId={String(item.videos_id)}
                diff={resultDiff}
                numColumns={3}
                stepX={gridCardWidth + 10}
                stepY={gridStepY}
                index={index}
                style={{ marginBottom: 16 }}
              >
                <MovieCard
                  item={item}
                  layout="grid"
                  width={gridCardWidth}
                  onPress={(m) => handleOpenSearchedMovie(m, true)}
                />
              </BouncyDiffItem>
            )}
            ListEmptyComponent={
              <Text style={styles.emptyText}>Không tìm thấy kết quả cho "{query}".</Text>
            }
          />
        </SkeletonCrossfade>
      ) : showIdleRecommendations ? (
        <FlatList
          key="search-recommended-grid"
          data={recommended}
          numColumns={3}
          initialNumToRender={9}
          maxToRenderPerBatch={6}
          windowSize={5}
          removeClippedSubviews={false}
          keyboardShouldPersistTaps="handled"
          keyExtractor={(item, idx) => `rec_${item.videos_id}_${idx}`}
          columnWrapperStyle={styles.gridRowPadded}
          contentContainerStyle={{
            paddingBottom: insets.bottom + 110,
          }}
          ListHeaderComponent={
            <View style={styles.quickSection}>
              {hasSearchHistory ? (
                <View style={styles.historyBlock}>
                  <View style={styles.recHeaderRowCompact}>
                    <View style={styles.recTitleLeft}>
                      <Ionicons name="time-outline" size={16} color={COLORS.textSecondary} />
                      <Text style={styles.subTitleInline}>Tìm kiếm gần đây</Text>
                    </View>
                    <BouncyButton
                      activeOpacity={0.8}
                      style={styles.clearHistBtn}
                      onPress={() => {
                        Haptics.selectionAsync();
                        void clearSearchHistory().then(setHistory).catch(() => {});
                      }}
                    >
                      <Text style={styles.clearHistText}>Xóa tất cả</Text>
                    </BouncyButton>
                  </View>

                  {history.keywords.length > 0 ? (
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.historyChipsRow}
                      style={{ marginHorizontal: -16, marginBottom: history.movies.length > 0 ? 12 : 14 }}
                    >
                      {history.keywords.map((kw) => (
                        <View key={kw} style={styles.historyChip}>
                          <BouncyButton
                            style={styles.historyChipMain}
                            onPress={() => {
                              Haptics.selectionAsync();
                              void runFullSearch(kw);
                            }}
                          >
                            <Ionicons name="search-outline" size={13} color={COLORS.muted} />
                            <Text style={styles.historyChipText} numberOfLines={1}>
                              {kw}
                            </Text>
                          </BouncyButton>
                          <BouncyButton
                            hitSlop={6}
                            onPress={() => {
                              Haptics.selectionAsync();
                              void removeSearchKeyword(kw).then(setHistory).catch(() => {});
                            }}
                          >
                            <Ionicons name="close" size={14} color={COLORS.muted} />
                          </BouncyButton>
                        </View>
                      ))}
                    </ScrollView>
                  ) : null}

                  {history.movies.length > 0 ? (
                    <FlatList
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      data={history.movies}
                      keyExtractor={(it) => `hist_mv_${it.videos_id}`}
                      style={{ marginHorizontal: -16, marginBottom: 14 }}
                      contentContainerStyle={{ paddingHorizontal: 16 }}
                      renderItem={({ item, index }) => (
                        <BouncyDiffItem
                          itemId={String(item.videos_id)}
                          diff={historyMoviesDiff}
                          stepX={128}
                          numColumns={1}
                          index={index}
                        >
                          <View style={styles.historyMovieWrap}>
                            <MovieCard
                              item={item}
                              layout="vertical"
                              width={116}
                              onPress={(m) => handleOpenSearchedMovie(m, false)}
                            />
                            <BouncyButton
                              hitSlop={6}
                              style={styles.historyMovieRemoveBtn}
                              onPress={() => {
                                Haptics.selectionAsync();
                                void removeSearchMovie(item.videos_id)
                                  .then(setHistory)
                                  .catch(() => {});
                              }}
                            >
                              <Ionicons name="close" size={12} color="#FFF" />
                            </BouncyButton>
                          </View>
                        </BouncyDiffItem>
                      )}
                    />
                  ) : null}
                </View>
              ) : null}

              <Text style={styles.subTitle}>Từ khóa gợi ý</Text>
              <View style={styles.tagWrap}>
                {QUICK_TAGS.map((tag) => (
                  <BouncyButton
                    key={tag}
                    style={styles.tagChip}
                    onPress={() => {
                      Haptics.selectionAsync();
                      runFullSearch(tag);
                    }}
                  >
                    <Ionicons name="trending-up" size={14} color={COLORS.accent} />
                    <Text style={styles.tagText}>{tag}</Text>
                  </BouncyButton>
                ))}
              </View>

              <View style={styles.recHeaderRow}>
                <View style={styles.recTitleLeft}>
                  <Ionicons name="sparkles" size={16} color={COLORS.accent} />
                  <Text style={styles.recHeading}>Đề xuất cho bạn</Text>
                </View>
                <BouncyButton
                  activeOpacity={0.8}
                  style={styles.refreshRecBtn}
                  onPress={() => {
                    Haptics.selectionAsync();
                    void loadRecommended(true);
                  }}
                >
                  <Ionicons name="shuffle-outline" size={15} color={COLORS.textSecondary} />
                  <Text style={styles.refreshRecText}>Đổi gợi ý</Text>
                </BouncyButton>
              </View>
            </View>
          }
          renderItem={({ item, index }) => (
            <BouncyDiffItem
              itemId={String(item.videos_id)}
              diff={recDiff}
              numColumns={3}
              stepX={gridCardWidth + 10}
              stepY={gridStepY}
              index={index}
              style={{ marginBottom: 16 }}
            >
              <MovieCard
                item={item}
                layout="grid"
                width={gridCardWidth}
                onPress={(m) => handleOpenSearchedMovie(m, false)}
              />
            </BouncyDiffItem>
          )}
          ListEmptyComponent={
            loadingRecommended ? (
              <ExploreGridSkeleton cardWidth={gridCardWidth} active={loadingRecommended} />
            ) : (
              <Text style={styles.emptyText}>Chưa tải được danh sách đề xuất.</Text>
            )
          }
        />
      ) : (
        <SkeletonCrossfade
          loading={suggestLoading}
          backgroundColor="transparent"
          skeleton={<ExploreGridSkeleton cardWidth={gridCardWidth} active={suggestLoading} />}
        >
          <FlatList
            key="search-suggestions-grid"
            data={suggestions}
            numColumns={3}
            initialNumToRender={9}
            maxToRenderPerBatch={6}
            windowSize={5}
            removeClippedSubviews={false}
            keyboardShouldPersistTaps="handled"
            keyExtractor={(item, idx) => `sug_${item.videos_id}_${idx}`}
            columnWrapperStyle={styles.gridRowPadded}
            contentContainerStyle={{
              paddingTop: 12,
              paddingBottom: insets.bottom + 110,
            }}
            renderItem={({ item, index }) => (
              <BouncyDiffItem
                itemId={String(item.videos_id)}
                diff={suggestDiff}
                numColumns={3}
                stepX={gridCardWidth + 10}
                stepY={gridStepY}
                index={index}
                style={{ marginBottom: 16 }}
              >
                <MovieCard
                  item={item}
                  layout="grid"
                  width={gridCardWidth}
                  onPress={(m) => handleOpenSearchedMovie(m, true)}
                />
              </BouncyDiffItem>
            )}
            ListEmptyComponent={
              <Text style={styles.emptyText}>Không có gợi ý phù hợp cho "{query}".</Text>
            }
          />
        </SkeletonCrossfade>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  title: {
    color: '#FFF',
    fontSize: 22,
    fontWeight: '800',
    paddingHorizontal: 16,
    marginBottom: 12,
  },
  searchBoxWrap: {
    paddingHorizontal: 16,
    marginBottom: 8,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    height: 48,
  },
  input: {
    flex: 1,
    color: '#FFF',
    fontSize: 15,
    letterSpacing: 0,
    paddingVertical: 0,
  },
  quickSection: {
    paddingHorizontal: 16,
    marginTop: 12,
  },
  historyBlock: {
    marginBottom: 6,
  },
  recHeaderRowCompact: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  subTitleInline: {
    color: COLORS.textSecondary,
    fontSize: 14,
    fontWeight: '700',
  },
  clearHistBtn: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  clearHistText: {
    color: '#FCA5A5',
    fontSize: 11.5,
    fontWeight: '600',
  },
  historyChipsRow: {
    paddingHorizontal: 16,
    gap: 8,
    alignItems: 'center',
  },
  historyChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.14)',
    paddingLeft: 11,
    paddingRight: 9,
    paddingVertical: 7,
    borderRadius: 999,
    maxWidth: 200,
  },
  historyChipMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 1,
  },
  historyChipText: {
    color: '#FFF',
    fontSize: 12.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  historyMovieWrap: {
    position: 'relative',
  },
  historyMovieRemoveBtn: {
    position: 'absolute',
    top: 6,
    right: 18,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.68)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 6,
  },
  subTitle: {
    color: COLORS.textSecondary,
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 10,
  },
  tagWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  tagChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
  },
  tagText: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '600',
  },
  recHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 22,
    marginBottom: 12,
  },
  recTitleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  recHeading: {
    color: '#FFF',
    fontSize: 16.5,
    fontWeight: '800',
  },
  refreshRecBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  refreshRecText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  gridRowPadded: {
    paddingHorizontal: 16,
    justifyContent: 'flex-start',
    gap: 10,
  },
  emptyText: {
    color: COLORS.muted,
    textAlign: 'center',
    marginTop: 48,
    paddingHorizontal: 24,
    fontSize: 14,
  },
});
