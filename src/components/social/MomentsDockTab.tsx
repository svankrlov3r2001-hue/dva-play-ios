import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { showAppAlert } from '../AppAlertModal';
import { BouncyButton } from '../BouncyButton';
import { CachedImage } from '../LazyImage';
import {
  SocialInlineRowsSkeleton,
  SocialLoadMoreBarSkeleton,
  SocialMomentsSkeleton,
} from '../SkeletonLoaders';
import { WaterDropToastIcon, WaterDropToastPayload } from '../WaterDropToastBanner';
import { COLORS } from '../../constants/config';
import {
  deleteMomentApi,
  fetchAllMomentsHistoryApi,
  fetchMomentShareFriendsApi,
  fetchMovieMomentsApi,
  saveMomentApi,
  shareMomentToFriendApi,
  updateMomentNoteApi,
} from '../../services/socialService';
import { MomentItem, MomentShareFriend } from '../../types/social';

interface MomentsDockTabProps {
  currentStreamCode: string;
  currentMovieFullTitle: string;
  getCurrentTimeSec: () => number;
  onJumpToMoment: (streamCode: string, timeSec: number) => void | Promise<void>;
  onCloseDock?: () => void;
  onShowToast: (
    title: string,
    subtitle?: string,
    tone?: WaterDropToastPayload['tone'],
    icon?: WaterDropToastIcon,
    durationSec?: number
  ) => void;
}

interface GroupedHistoryMovie {
  baseName: string;
  moments: MomentItem[];
  episodeCount: number;
  hasCurrentEpisode: boolean;
}

function dedupeMomentsById(list: MomentItem[]): MomentItem[] {
  const map = new Map<number, MomentItem>();
  for (const item of list) {
    if (item && typeof item.id === 'number') {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

function dedupeShareFriendsById(list: MomentShareFriend[]): MomentShareFriend[] {
  const map = new Map<number, MomentShareFriend>();
  for (const item of list) {
    if (item && typeof item.id === 'number') {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

function formatHms(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatShortDate(rawDate: string): string {
  if (!rawDate) return '';
  const d = new Date(rawDate.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return rawDate.slice(0, 10);
  return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
}

function extractMovieBaseName(videoTitle: string): string {
  if (!videoTitle) return 'Không rõ tên phim';
  return videoTitle.replace(/\s*(Tập|Tap|Episode|EP)[\s.]*\d+\s*$/i, '').trim() || videoTitle;
}

function extractEpisodeNumber(videoTitle: string): string | null {
  if (!videoTitle) return null;
  const m = videoTitle.match(/(?:Tập|Tap|Episode|EP)[\s.]*(\d+)\s*$/i);
  return m ? m[1] : null;
}

export const MomentsDockTab = React.memo(function MomentsDockTab({
  currentStreamCode,
  currentMovieFullTitle,
  getCurrentTimeSec,
  onJumpToMoment,
  onCloseDock,
  onShowToast,
}: MomentsDockTabProps) {
  const callbacksRef = useRef({
    getCurrentTimeSec,
    onJumpToMoment,
    onCloseDock,
    onShowToast,
  });
  callbacksRef.current = {
    getCurrentTimeSec,
    onJumpToMoment,
    onCloseDock,
    onShowToast,
  };

  const [subTab, setSubTab] = useState<'current' | 'history'>('current');
  const [liveSec, setLiveSec] = useState(() => Math.floor(getCurrentTimeSec() || 0));

  // Current video moments
  const [currentMoments, setCurrentMoments] = useState<MomentItem[]>([]);
  const [loadingCurrent, setLoadingCurrent] = useState(false);
  const [savingMoment, setSavingMoment] = useState(false);

  // History moments
  const [historyMoments, setHistoryMoments] = useState<MomentItem[]>([]);
  const [, setHistoryPage] = useState(1);
  const [, setHistoryHasMore] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historySearchInput, setHistorySearchInput] = useState('');
  const [historySearchTerm, setHistorySearchTerm] = useState('');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const historyFetchedOnceRef = useRef(false);

  const loadingHistoryRef = useRef(false);
  const historyPageRef = useRef(1);
  const historyHasMoreRef = useRef(false);
  const historySearchTermRef = useRef('');
  const historyReqSeqRef = useRef(0);

  // Note editor overlay (scoped inside dock)
  const [noteTarget, setNoteTarget] = useState<MomentItem | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  // Share picker overlay (scoped inside dock)
  const [shareTargetId, setShareTargetId] = useState<number | null>(null);
  const [shareFriends, setShareFriends] = useState<MomentShareFriend[]>([]);
  const [loadingShareFriends, setLoadingShareFriends] = useState(false);
  const [shareFilter, setShareFilter] = useState('');
  const [sendingShareToId, setSendingShareToId] = useState<number | null>(null);

  // Live clock 1s tick inside active Moments tab only
  useEffect(() => {
    setLiveSec(Math.floor(callbacksRef.current.getCurrentTimeSec() || 0));
    const iv = setInterval(() => {
      setLiveSec(Math.floor(callbacksRef.current.getCurrentTimeSec() || 0));
    }, 1000);
    return () => clearInterval(iv);
  }, [currentStreamCode]);

  const loadCurrentMoments = useCallback(async () => {
    if (!currentStreamCode) {
      setCurrentMoments([]);
      return;
    }
    setLoadingCurrent(true);
    try {
      const res = await fetchMovieMomentsApi(currentStreamCode);
      setCurrentMoments(dedupeMomentsById(res?.data?.moments || []));
    } catch (e: any) {
      callbacksRef.current.onShowToast(
        'Khoảnh khắc',
        e?.message || 'Không thể tải khoảnh khắc.',
        'warning'
      );
    } finally {
      setLoadingCurrent(false);
    }
  }, [currentStreamCode]);

  useEffect(() => {
    void loadCurrentMoments();
  }, [loadCurrentMoments]);

  const loadHistoryPage = useCallback(async (reset = false, searchOverride?: string) => {
    const query =
      searchOverride !== undefined ? searchOverride : historySearchTermRef.current;

    if (!reset && (loadingHistoryRef.current || !historyHasMoreRef.current)) {
      return;
    }

    if (reset) {
      historyReqSeqRef.current += 1;
      historySearchTermRef.current = query;
      historyPageRef.current = 1;
    }
    const reqSeq = historyReqSeqRef.current;
    const targetPage = reset ? 1 : historyPageRef.current;

    loadingHistoryRef.current = true;
    setLoadingHistory(true);
    try {
      const res = await fetchAllMomentsHistoryApi(targetPage, query);
      if (reqSeq !== historyReqSeqRef.current) return;

      const list = dedupeMomentsById(res?.data?.moments || []);
      const nextHasMore = Boolean(res?.data?.has_more);
      const nextPage = targetPage + 1;

      setHistoryMoments((prev) => dedupeMomentsById(reset ? list : [...prev, ...list]));
      historyHasMoreRef.current = nextHasMore;
      setHistoryHasMore(nextHasMore);
      historyPageRef.current = nextPage;
      setHistoryPage(nextPage);
    } catch (e: any) {
      if (reqSeq !== historyReqSeqRef.current) return;
      callbacksRef.current.onShowToast(
        'Lịch sử khoảnh khắc',
        e?.message || 'Không thể tải lịch sử.',
        'warning'
      );
    } finally {
      if (reqSeq === historyReqSeqRef.current) {
        loadingHistoryRef.current = false;
        setLoadingHistory(false);
      }
    }
  }, []);

  // Lazy load history only when switching to History sub-tab
  useEffect(() => {
    if (subTab === 'history' && !historyFetchedOnceRef.current) {
      historyFetchedOnceRef.current = true;
      void loadHistoryPage(true, historySearchTermRef.current);
    }
  }, [subTab, loadHistoryPage]);

  // Debounce history search (400ms matching web)
  useEffect(() => {
    if (!historyFetchedOnceRef.current) return;
    const t = setTimeout(() => {
      if (historySearchInput !== historySearchTermRef.current) {
        historySearchTermRef.current = historySearchInput;
        setHistorySearchTerm(historySearchInput);
        void loadHistoryPage(true, historySearchInput);
      }
    }, 400);
    return () => clearTimeout(t);
  }, [historySearchInput, loadHistoryPage]);

  const groupedHistory = useMemo<GroupedHistoryMovie[]>(() => {
    const map = new Map<string, MomentItem[]>();
    for (const m of historyMoments) {
      const base = extractMovieBaseName(m.video_title);
      const arr = map.get(base);
      if (arr) arr.push(m);
      else map.set(base, [m]);
    }
    const result: GroupedHistoryMovie[] = [];
    map.forEach((items, baseName) => {
      const uniqueItems = dedupeMomentsById(items);
      const epSet = new Set<string>();
      let hasCur = false;
      uniqueItems.forEach((it) => {
        if (it.video_slug === currentStreamCode) hasCur = true;
        epSet.add(extractEpisodeNumber(it.video_title) || it.video_title);
      });
      result.push({
        baseName,
        moments: uniqueItems,
        episodeCount: epSet.size,
        hasCurrentEpisode: hasCur,
      });
    });
    return result;
  }, [historyMoments, currentStreamCode]);

  const handleSaveMoment = async () => {
    if (!currentStreamCode || savingMoment || currentMoments.length >= 5) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setSavingMoment(true);
    try {
      const timeNow = Math.max(0, Math.floor(callbacksRef.current.getCurrentTimeSec() || 0));
      const res = await saveMomentApi({
        slug: currentStreamCode,
        title: currentMovieFullTitle || 'Đặng Việt Anh',
        time: timeNow,
      });
      if (res.status === 'success' || res.success) {
        callbacksRef.current.onShowToast('Đã lưu khoảnh khắc', `Mốc ${formatHms(timeNow)}`, 'success', {
          family: 'ionicons',
          name: 'sparkles',
          color: '#34D399',
        });
        await loadCurrentMoments();
        if (historyFetchedOnceRef.current) {
          void loadHistoryPage(true);
        }
      } else {
        callbacksRef.current.onShowToast('Không thể lưu', res.message || 'Vui lòng thử lại.', 'warning');
      }
    } catch (e: any) {
      callbacksRef.current.onShowToast('Không thể lưu', e?.message || 'Lỗi máy chủ.', 'warning');
    } finally {
      setSavingMoment(false);
    }
  };

  const handleDeleteMoment = (moment: MomentItem) => {
    showAppAlert(
      'Xóa khoảnh khắc?',
      `Xóa mốc ${formatHms(moment.moment_time)} của "${moment.video_title}"?`,
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Xóa',
          style: 'destructive',
          onPress: async () => {
            try {
              const res = await deleteMomentApi(moment.id);
              if (res.status === 'success' || res.success) {
                callbacksRef.current.onShowToast('Đã xóa khoảnh khắc', undefined, 'info');
                setCurrentMoments((prev) => prev.filter((m) => m.id !== moment.id));
                setHistoryMoments((prev) => prev.filter((m) => m.id !== moment.id));
              }
            } catch (e: any) {
              callbacksRef.current.onShowToast('Lỗi xóa', e?.message || 'Không thể xóa khoảnh khắc.', 'warning');
            }
          },
        },
      ]
    );
  };

  const handleSaveNote = async () => {
    if (!noteTarget || savingNote) return;
    setSavingNote(true);
    try {
      const res = await updateMomentNoteApi(noteTarget.id, noteDraft);
      if (res.status === 'success' || res.success) {
        callbacksRef.current.onShowToast('Đã cập nhật ghi chú', undefined, 'success');
        const updatedNote = noteDraft;
        setCurrentMoments((prev) =>
          prev.map((m) => (m.id === noteTarget.id ? { ...m, note: updatedNote } : m))
        );
        setHistoryMoments((prev) =>
          prev.map((m) => (m.id === noteTarget.id ? { ...m, note: updatedNote } : m))
        );
        setNoteTarget(null);
      } else {
        callbacksRef.current.onShowToast('Lỗi lưu ghi chú', res.message || 'Thử lại sau.', 'warning');
      }
    } catch (e: any) {
      callbacksRef.current.onShowToast('Lỗi lưu ghi chú', e?.message || 'Không thể kết nối.', 'warning');
    } finally {
      setSavingNote(false);
    }
  };

  const openSharePicker = async (momentId: number) => {
    Haptics.selectionAsync();
    setShareTargetId(momentId);
    setShareFilter('');
    if (shareFriends.length === 0) {
      setLoadingShareFriends(true);
      try {
        const res = await fetchMomentShareFriendsApi();
        setShareFriends(dedupeShareFriendsById(res?.data?.users || []));
      } catch {
        setShareFriends([]);
      } finally {
        setLoadingShareFriends(false);
      }
    }
  };

  const handleSendShare = async (friend: MomentShareFriend) => {
    if (!shareTargetId || sendingShareToId !== null) return;
    setSendingShareToId(friend.id);
    try {
      const res = await shareMomentToFriendApi(shareTargetId, friend.id);
      if (res.status === 'success' || res.success) {
        callbacksRef.current.onShowToast(
          'Đã chia sẻ khoảnh khắc',
          `Đã gửi tới ${friend.nickname || friend.name}`,
          'success'
        );
        setShareTargetId(null);
      } else {
        callbacksRef.current.onShowToast('Chia sẻ thất bại', res.message || 'Vui lòng thử lại.', 'warning');
      }
    } catch (e: any) {
      callbacksRef.current.onShowToast('Chia sẻ thất bại', e?.message || 'Lỗi máy chủ.', 'warning');
    } finally {
      setSendingShareToId(null);
    }
  };

  const renderMomentRow = (moment: MomentItem, isHistoryItem: boolean) => {
    const isCurrentEp = moment.video_slug === currentStreamCode;
    const epTag = isHistoryItem ? extractEpisodeNumber(moment.video_title) : null;

    return (
      <View
        key={moment.id}
        style={[styles.momentCard, isCurrentEp && isHistoryItem && styles.momentCardActive]}
      >
        <BouncyButton
          pressScale={0.9}
          style={styles.playThumbBtn}
          accessibilityLabel="Phát từ khoảnh khắc này"
          onPress={() => {
            Haptics.selectionAsync();
            void callbacksRef.current.onJumpToMoment(moment.video_slug, moment.moment_time);
          }}
        >
          <Ionicons name="play" size={14} color="#FFFFFF" />
        </BouncyButton>

        <BouncyButton
          pressScale={0.96}
          style={styles.momentInfoCol}
          onPress={() => {
            Haptics.selectionAsync();
            setNoteTarget(moment);
            setNoteDraft(moment.note || '');
          }}
        >
          <View style={styles.momentTopLine}>
            {epTag ? (
              <View style={styles.epBadge}>
                <Text style={styles.epBadgeTxt}>Tập {epTag}</Text>
              </View>
            ) : null}
            <Text style={styles.momentTime}>{formatHms(moment.moment_time)}</Text>
            {isCurrentEp && isHistoryItem ? (
              <View style={styles.liveTag}>
                <View style={styles.liveDot} />
                <Text style={styles.liveTagTxt}>Đang phát</Text>
              </View>
            ) : null}
          </View>
          <Text style={styles.momentDate} numberOfLines={1}>
            Lưu {formatShortDate(moment.created_at)}
            {moment.note ? '' : ' • Chạm ghi chú'}
          </Text>
          {moment.note ? (
            <Text style={styles.momentNoteTxt} numberOfLines={2}>
              📝 {moment.note}
            </Text>
          ) : null}
        </BouncyButton>

        <View style={styles.momentActions}>
          <BouncyButton
            pressScale={0.86}
            style={styles.actionIconBtn}
            accessibilityLabel="Chia sẻ khoảnh khắc"
            onPress={() => void openSharePicker(moment.id)}
          >
            <Ionicons name="share-social-outline" size={14} color="#CBD5E1" />
          </BouncyButton>
          <BouncyButton
            pressScale={0.86}
            style={styles.actionIconBtn}
            accessibilityLabel="Xóa khoảnh khắc"
            onPress={() => handleDeleteMoment(moment)}
          >
            <Ionicons name="trash-outline" size={14} color="#FCA5A5" />
          </BouncyButton>
        </View>
      </View>
    );
  };

  const filteredShareFriends = useMemo(() => {
    const q = shareFilter.trim().toLowerCase();
    if (!q) return shareFriends;
    return shareFriends.filter((f) =>
      `${f.name} ${f.nickname || ''}`.toLowerCase().includes(q)
    );
  }, [shareFriends, shareFilter]);

  return (
    <View style={styles.root}>
      {/* Sub-tab bar + Inline Close Button */}
      <View style={styles.topBarRow}>
        <View style={styles.subTabRow}>
          <BouncyButton
            pressScale={0.94}
            style={[styles.subTabBtn, subTab === 'current' && styles.subTabBtnActive]}
            onPress={() => {
              Haptics.selectionAsync();
              setSubTab('current');
            }}
          >
            <Text style={[styles.subTabTxt, subTab === 'current' && styles.subTabTxtActive]} numberOfLines={1}>
              Phim ({currentMoments.length}/5)
            </Text>
          </BouncyButton>

          <BouncyButton
            pressScale={0.94}
            style={[styles.subTabBtn, subTab === 'history' && styles.subTabBtnActive]}
            onPress={() => {
              Haptics.selectionAsync();
              setSubTab('history');
            }}
          >
            <Text style={[styles.subTabTxt, subTab === 'history' && styles.subTabTxtActive]} numberOfLines={1}>
              Lịch sử
            </Text>
          </BouncyButton>
        </View>

        <BouncyButton
          pressScale={0.86}
          style={styles.closeDockBtn}
          accessibilityLabel="Đóng"
          onPress={() => {
            Haptics.selectionAsync();
            Keyboard.dismiss();
            callbacksRef.current.onCloseDock?.();
          }}
        >
          <Ionicons name="close" size={16} color="#FFFFFF" />
        </BouncyButton>
      </View>

      {subTab === 'current' ? (
        <View style={styles.content}>
          {/* Save Moment Hero Box */}
          <View style={styles.saveBox}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.saveMovieTitle} numberOfLines={1}>
                {currentMovieFullTitle || 'Đang phát'}
              </Text>
              <Text style={styles.saveClock}>{formatHms(liveSec)}</Text>
            </View>
            <BouncyButton
              pressScale={0.9}
              disabled={!currentStreamCode || savingMoment || currentMoments.length >= 5}
              style={[
                styles.saveCtaBtn,
                (!currentStreamCode || currentMoments.length >= 5) && styles.saveCtaDisabled,
              ]}
              accessibilityLabel="Lưu khoảnh khắc"
              onPress={() => void handleSaveMoment()}
            >
              {savingMoment ? (
                <ActivityIndicator size="small" color="#FFF" />
              ) : (
                <Ionicons name="bookmark" size={16} color="#FFF" />
              )}
            </BouncyButton>
          </View>

          {loadingCurrent && currentMoments.length === 0 ? (
            <SocialMomentsSkeleton />
          ) : currentMoments.length === 0 ? (
            <View style={styles.centerState}>
              <Ionicons name="sparkles-outline" size={26} color={COLORS.muted} />
              <Text style={styles.emptyTxt}>
                Chưa có khoảnh khắc nào cho tập này. Chạm biểu tượng đánh dấu phía trên để lưu cảnh ấn tượng.
              </Text>
            </View>
          ) : (
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.listContent}
            >
              {currentMoments.map((m) => renderMomentRow(m, false))}
            </ScrollView>
          )}
        </View>
      ) : (
        <View style={styles.content}>
          <View style={styles.searchBar}>
            <Ionicons name="search" size={14} color={COLORS.muted} />
            <TextInput
              value={historySearchInput}
              onChangeText={setHistorySearchInput}
              placeholder="Tìm tên phim..."
              placeholderTextColor="rgba(255,255,255,0.4)"
              style={styles.searchInput}
              returnKeyType="search"
            />
            {historySearchInput ? (
              <BouncyButton
                accessibilityLabel="Xóa tìm kiếm"
                onPress={() => {
                  setHistorySearchInput('');
                  historySearchTermRef.current = '';
                  setHistorySearchTerm('');
                  void loadHistoryPage(true, '');
                }}
              >
                <Ionicons name="close-circle" size={15} color={COLORS.muted} />
              </BouncyButton>
            ) : null}
          </View>

          <FlatList
            data={groupedHistory}
            keyExtractor={(item) => item.baseName}
            removeClippedSubviews
            maxToRenderPerBatch={10}
            windowSize={7}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.listContent}
            onEndReached={() => {
              if (historyMoments.length > 0 && historyHasMoreRef.current && !loadingHistoryRef.current) {
                void loadHistoryPage(false);
              }
            }}
            onEndReachedThreshold={0.3}
            ListEmptyComponent={
              loadingHistory ? (
                <SocialMomentsSkeleton />
              ) : (
                <View style={styles.centerState}>
                  <Text style={styles.emptyTxt}>
                    {historySearchTerm
                      ? 'Không tìm thấy khoảnh khắc nào khớp.'
                      : 'Lịch sử khoảnh khắc trống.'}
                  </Text>
                </View>
              )
            }
            ListFooterComponent={
              loadingHistory && historyMoments.length > 0 ? <SocialLoadMoreBarSkeleton /> : undefined
            }
            renderItem={({ item: group }) => {
              const isExpanded =
                expandedGroups[group.baseName] ?? group.hasCurrentEpisode;
              return (
                <View
                  style={[
                    styles.groupCard,
                    group.hasCurrentEpisode && styles.groupCardActive,
                  ]}
                >
                  <BouncyButton
                    pressScale={0.97}
                    style={styles.groupHeader}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setExpandedGroups((prev) => ({
                        ...prev,
                        [group.baseName]: !isExpanded,
                      }));
                    }}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.groupTitle} numberOfLines={1}>
                        {group.baseName}
                      </Text>
                      <Text style={styles.groupMeta}>
                        {group.episodeCount > 1 ? `${group.episodeCount} tập • ` : ''}
                        {group.moments.length} khoảnh khắc
                        {group.hasCurrentEpisode ? ' • Đang xem' : ''}
                      </Text>
                    </View>
                    <Ionicons
                      name={isExpanded ? 'chevron-up' : 'chevron-down'}
                      size={16}
                      color="#CBD5E1"
                    />
                  </BouncyButton>
                  {isExpanded ? (
                    <View style={styles.groupBody}>
                      {group.moments.map((m) => renderMomentRow(m, true))}
                    </View>
                  ) : null}
                </View>
              );
            }}
          />
        </View>
      )}

      {/* Inline Note Editor Overlay inside dock */}
      {noteTarget ? (
        <View style={styles.dockOverlay}>
          <View style={styles.dockModalCard}>
            <Text style={styles.dockModalTitle}>Ghi chú ({formatHms(noteTarget.moment_time)})</Text>
            <TextInput
              value={noteDraft}
              onChangeText={setNoteDraft}
              placeholder="Nhập ghi chú kỷ niệm..."
              placeholderTextColor="rgba(255,255,255,0.4)"
              multiline
              style={styles.noteInput}
              autoFocus
            />
            <View style={styles.dockModalBtns}>
              <BouncyButton style={styles.dockCancelBtn} onPress={() => setNoteTarget(null)}>
                <Text style={styles.dockBtnTxt}>Hủy</Text>
              </BouncyButton>
              <BouncyButton
                style={styles.dockPrimaryBtn}
                disabled={savingNote}
                onPress={() => void handleSaveNote()}
              >
                <Text style={styles.dockBtnTxt}>{savingNote ? '...' : 'Lưu'}</Text>
              </BouncyButton>
            </View>
          </View>
        </View>
      ) : null}

      {/* Inline Share Picker Overlay inside dock */}
      {shareTargetId !== null ? (
        <View style={styles.dockOverlay}>
          <View style={[styles.dockModalCard, { maxHeight: '88%' }]}>
            <View style={styles.shareHeader}>
              <Text style={styles.dockModalTitle}>Chia sẻ tới Chat</Text>
              <BouncyButton accessibilityLabel="Đóng" onPress={() => setShareTargetId(null)}>
                <Ionicons name="close" size={18} color="#FFF" />
              </BouncyButton>
            </View>
            <TextInput
              value={shareFilter}
              onChangeText={setShareFilter}
              placeholder="Tìm bạn bè..."
              placeholderTextColor="rgba(255,255,255,0.4)"
              style={styles.shareSearchInput}
            />
            {loadingShareFriends ? (
              <SocialInlineRowsSkeleton rows={3} />
            ) : (
              <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 190 }}>
                {filteredShareFriends.length === 0 ? (
                  <Text style={styles.emptyTxt}>Chưa có cuộc trò chuyện nào.</Text>
                ) : (
                  filteredShareFriends.map((f) => (
                    <View key={f.id} style={styles.shareFriendRow}>
                      <CachedImage
                        source={{ uri: f.avatar_url }}
                        style={styles.shareAvatar}
                        resizeMode="cover"
                      />
                      <Text style={styles.shareName} numberOfLines={1}>
                        {f.nickname || f.name}
                      </Text>
                      <BouncyButton
                        disabled={sendingShareToId === f.id}
                        style={styles.shareSendBtn}
                        accessibilityLabel="Gửi"
                        onPress={() => void handleSendShare(f)}
                      >
                        {sendingShareToId === f.id ? (
                          <ActivityIndicator size="small" color="#FFF" />
                        ) : (
                          <Ionicons name="send" size={13} color="#FFF" />
                        )}
                      </BouncyButton>
                    </View>
                  ))
                )}
              </ScrollView>
            )}
          </View>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 12,
    gap: 8,
  },
  topBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  subTabRow: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 15,
    padding: 3,
    gap: 3,
  },
  subTabBtn: {
    flex: 1,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  subTabBtnActive: {
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  subTabTxt: {
    color: 'rgba(255,255,255,0.68)',
    fontSize: 11,
    fontWeight: '600',
  },
  subTabTxtActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  closeDockBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    flex: 1,
    gap: 8,
  },
  saveBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  saveMovieTitle: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  saveClock: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    marginTop: 1,
  },
  saveCtaBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveCtaDisabled: {
    opacity: 0.45,
  },
  listContent: {
    gap: 6,
    paddingBottom: 10,
  },
  momentCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderRadius: 14,
    padding: 8,
  },
  momentCardActive: {
    backgroundColor: 'rgba(48, 209, 88, 0.14)',
  },
  playThumbBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(229, 9, 20, 0.85)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  momentInfoCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  momentTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  epBadge: {
    backgroundColor: 'rgba(56, 189, 248, 0.2)',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
  },
  epBadgeTxt: {
    color: '#7DD3FC',
    fontSize: 10,
    fontWeight: '700',
  },
  momentTime: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  liveTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#30D158',
  },
  liveTagTxt: {
    color: '#4ADE80',
    fontSize: 10,
    fontWeight: '700',
  },
  momentDate: {
    color: COLORS.muted,
    fontSize: 10,
  },
  momentNoteTxt: {
    color: '#FDE68A',
    fontSize: 11,
    lineHeight: 14,
  },
  momentActions: {
    flexDirection: 'row',
    gap: 4,
  },
  actionIconBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(255,255,255,0.09)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 14,
    paddingHorizontal: 10,
    height: 32,
  },
  searchInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 12,
    paddingVertical: 0,
  },
  groupCard: {
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: 16,
    overflow: 'hidden',
  },
  groupCardActive: {
    backgroundColor: 'rgba(229, 9, 20, 0.14)',
  },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  groupTitle: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  groupMeta: {
    color: COLORS.muted,
    fontSize: 10,
    marginTop: 1,
  },
  groupBody: {
    paddingHorizontal: 8,
    paddingBottom: 8,
    gap: 6,
  },
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    gap: 8,
  },
  emptyTxt: {
    color: COLORS.muted,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 17,
  },
  dockOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(5, 7, 12, 0.84)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
    zIndex: 20,
  },
  dockModalCard: {
    width: '100%',
    backgroundColor: '#131824',
    borderRadius: 20,
    padding: 12,
    gap: 10,
  },
  dockModalTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  noteInput: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 12,
    padding: 10,
    color: '#FFFFFF',
    fontSize: 12,
    minHeight: 70,
    textAlignVertical: 'top',
  },
  dockModalBtns: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
  },
  dockCancelBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  dockPrimaryBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: COLORS.accent,
  },
  dockBtnTxt: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  shareHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  shareSearchInput: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 12,
    paddingHorizontal: 10,
    height: 32,
    color: '#FFFFFF',
    fontSize: 12,
  },
  shareFriendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
  },
  shareAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
  },
  shareName: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  shareSendBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
