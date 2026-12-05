import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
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
import { SocialInlineRowsSkeleton, SocialWatchPartySkeleton } from '../SkeletonLoaders';
import { WaterDropToastIcon, WaterDropToastPayload } from '../WaterDropToastBanner';
import { COLORS } from '../../constants/config';
import {
  createWatchPartyRoomApi,
  inviteWatchPartyUserApi,
  kickWatchPartyMemberApi,
  leaveWatchPartyRoomApi,
  rebootWatchPartyMemberApi,
  searchWatchPartyUsersApi,
  toggleWatchPartySyncApi,
} from '../../services/socialService';
import {
  WatchPartyInvite,
  WatchPartyMember,
  WatchPartyRoom,
  WatchPartySearchUser,
} from '../../types/social';

interface WatchPartyDockTabProps {
  room: WatchPartyRoom | null;
  myXcUserId: number;
  loadingRoom: boolean;
  sleepRemainingSec: number | null;
  pendingInvite: WatchPartyInvite | null;
  currentStreamCode: string;
  currentMovieFullTitle: string;
  onRefreshRoom: () => Promise<void>;
  onAcceptInvite: (inv: WatchPartyInvite) => Promise<void>;
  onDeclineInvite: (invitationId: number) => Promise<void>;
  onOpenSleepTimerModal: () => void;
  onOpenServerModal: (memberId: number, memberName: string) => void;
  onOpenSleepCheckSetup: (targetId: number | 'all', targetName: string) => void;
  onCloseDock?: () => void;
  onShowToast: (
    title: string,
    subtitle?: string,
    tone?: WaterDropToastPayload['tone'],
    icon?: WaterDropToastIcon,
    durationSec?: number
  ) => void;
}

function dedupeById<T extends { id: number }>(list: T[]): T[] {
  const map = new Map<number, T>();
  for (const item of list) {
    if (item && typeof item.id === 'number') {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

function formatHms(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function getServerDisplayName(serverId: string | null): string {
  if (!serverId || !serverId.trim()) return 'Chưa chọn';
  if (serverId === '3') return 'Hàn Quốc';
  if (serverId === '9') return '10 Phút đầu';
  return `Phiên ${serverId}`;
}

function getStateBadge(state: string): { label: string; color: string } {
  switch (state) {
    case 'playing':
      return { label: 'Đang phát', color: '#4ADE80' };
    case 'paused':
      return { label: 'Tạm dừng', color: '#FBBF24' };
    case 'buffering':
      return { label: 'Đang tải', color: '#60A5FA' };
    case 'reboot':
      return { label: 'Khởi động lại', color: '#C084FC' };
    case 'error':
      return { label: 'Lỗi', color: '#F87171' };
    default:
      return { label: 'Đang chờ', color: COLORS.muted };
  }
}

export const WatchPartyDockTab = React.memo(function WatchPartyDockTab({
  room,
  myXcUserId,
  loadingRoom,
  sleepRemainingSec,
  pendingInvite,
  currentStreamCode,
  currentMovieFullTitle,
  onRefreshRoom,
  onAcceptInvite,
  onDeclineInvite,
  onOpenSleepTimerModal,
  onOpenServerModal,
  onOpenSleepCheckSetup,
  onCloseDock,
  onShowToast,
}: WatchPartyDockTabProps) {
  const [creating, setCreating] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteQuery, setInviteQuery] = useState('');
  const [inviteUsers, setInviteUsers] = useState<WatchPartySearchUser[]>([]);
  const [searching, setSearching] = useState(false);
  const [invitedIds, setInvitedIds] = useState<Record<number, boolean>>({});

  useEffect(() => {
    if (!inviteOpen) return;
    const q = inviteQuery.trim();
    if (q.length < 2) {
      setInviteUsers([]);
      return;
    }
    let active = true;
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await searchWatchPartyUsersApi(q);
        if (active) setInviteUsers(dedupeById(res?.users || []));
      } catch {
        if (active) setInviteUsers([]);
      } finally {
        if (active) setSearching(false);
      }
    }, 300);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [inviteOpen, inviteQuery]);

  const uniqueMembers = useMemo(
    () => dedupeById(room?.members || []),
    [room?.members]
  );

  const uniqueInviteUsers = useMemo(
    () => dedupeById(inviteUsers),
    [inviteUsers]
  );

  const handleClose = () => {
    Haptics.selectionAsync();
    Keyboard.dismiss();
    onCloseDock?.();
  };

  const handleCreateRoom = async () => {
    if (!currentStreamCode || creating) {
      onShowToast('Thông báo', 'Vui lòng phát một bộ phim trước khi tạo phòng.', 'warning');
      return;
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setCreating(true);
    try {
      const res = await createWatchPartyRoomApi(
        currentStreamCode,
        currentMovieFullTitle || 'Đặng Việt Anh'
      );
      if (res?.success || res?.status === 'success') {
        onShowToast('Đã tạo phòng Xem chung', 'Hãy mời bạn bè cùng tham gia!', 'success');
        await onRefreshRoom();
      } else {
        onShowToast('Lỗi tạo phòng', res?.message || 'Thử lại sau.', 'warning');
      }
    } catch (e: any) {
      onShowToast('Lỗi tạo phòng', e?.message || 'Lỗi kết nối.', 'warning');
    } finally {
      setCreating(false);
    }
  };

  const handleLeaveRoom = () => {
    if (!room) return;
    showAppAlert(
      room.is_host ? 'Giải tán phòng?' : 'Rời phòng Xem chung?',
      room.is_host
        ? 'Bạn là chủ phòng. Rời đi sẽ giải tán phòng với mọi người.'
        : 'Bạn có chắc muốn rời khỏi phòng này?',
      [
        { text: 'Ở lại', style: 'cancel' },
        {
          text: room.is_host ? 'Giải tán' : 'Rời phòng',
          style: 'destructive',
          onPress: async () => {
            await leaveWatchPartyRoomApi().catch(() => {});
            onShowToast('Xem chung', 'Đã rời khỏi phòng.', 'info');
            await onRefreshRoom();
          },
        },
      ]
    );
  };

  const handleKickMember = (m: WatchPartyMember) => {
    showAppAlert('Kích thành viên?', `Đưa "${m.name}" ra khỏi phòng Xem chung?`, [
      { text: 'Hủy', style: 'cancel' },
      {
        text: 'Kích',
        style: 'destructive',
        onPress: async () => {
          const res = await kickWatchPartyMemberApi(m.id).catch(() => null);
          if (res?.success) {
            onShowToast('Xem chung', `Đã kích ${m.name} khỏi phòng.`, 'info');
            await onRefreshRoom();
          }
        },
      },
    ]);
  };

  if (loadingRoom && !room) {
    return (
      <View style={styles.root}>
        <View style={styles.emptyHeaderBar}>
          <Ionicons name="people" size={14} color="#38BDF8" />
          <Text style={styles.emptyHeaderTitle} numberOfLines={1}>
            Xem chung
          </Text>
          <BouncyButton
            pressScale={0.86}
            style={styles.closeDockBtn}
            accessibilityLabel="Đóng"
            onPress={handleClose}
          >
            <Ionicons name="close" size={16} color="#FFFFFF" />
          </BouncyButton>
        </View>
        <SocialWatchPartySkeleton />
      </View>
    );
  }

  // Empty state (not in room)
  if (!room) {
    return (
      <View style={styles.root}>
        <View style={styles.emptyHeaderBar}>
          <Ionicons name="people" size={14} color="#38BDF8" />
          <Text style={styles.emptyHeaderTitle} numberOfLines={1}>
            Xem chung
          </Text>
          <BouncyButton
            pressScale={0.86}
            style={styles.closeDockBtn}
            accessibilityLabel="Đóng"
            onPress={handleClose}
          >
            <Ionicons name="close" size={16} color="#FFFFFF" />
          </BouncyButton>
        </View>

        {pendingInvite ? (
          <View style={styles.inviteCard}>
            <Text style={styles.inviteTitle}>📩 Lời mời từ {pendingInvite.inviter_name}</Text>
            <Text style={styles.inviteSub} numberOfLines={2}>
              Đang xem: {pendingInvite.movie_name}
            </Text>
            <View style={styles.inviteBtns}>
              <BouncyButton
                style={styles.declineBtn}
                accessibilityLabel="Từ chối"
                onPress={() => void onDeclineInvite(pendingInvite.id)}
              >
                <Ionicons name="close" size={16} color="#FCA5A5" />
              </BouncyButton>
              <BouncyButton
                style={styles.acceptBtn}
                accessibilityLabel="Tham gia"
                onPress={() => void onAcceptInvite(pendingInvite)}
              >
                <Ionicons name="checkmark" size={16} color="#FFFFFF" />
              </BouncyButton>
            </View>
          </View>
        ) : null}

        <View style={styles.centerState}>
          <View style={styles.heroIconWrap}>
            <Ionicons name="people" size={26} color="#38BDF8" />
          </View>
          <Text style={styles.heroTitle}>Xem phim chung</Text>
          <Text style={styles.heroDesc}>
            Tạo phòng để đồng bộ giây phát, chuyển tập và trò chuyện cùng bạn bè.
          </Text>
          <BouncyButton
            pressScale={0.95}
            disabled={creating}
            style={styles.createBtn}
            accessibilityLabel="Tạo phòng Xem chung"
            onPress={() => void handleCreateRoom()}
          >
            {creating ? (
              <ActivityIndicator size="small" color="#FFF" />
            ) : (
              <>
                <Ionicons name="add-circle" size={16} color="#FFF" />
                <Text style={styles.createBtnTxt}>Tạo phòng</Text>
              </>
            )}
          </BouncyButton>
        </View>
      </View>
    );
  }

  // Active Room View
  return (
    <View style={styles.root}>
      {/* Room Header Card */}
      <View style={styles.roomHeaderCard}>
        <View style={styles.roomHeaderTopRow}>
          <Text style={styles.roomHostTxt} numberOfLines={1}>
            Phòng của <Text style={{ color: '#38BDF8' }}>{room.host_name}</Text>
          </Text>
          {!room.is_host ? (
            <BouncyButton
              pressScale={0.88}
              style={styles.leaveIconBtn}
              accessibilityLabel="Rời phòng"
              onPress={handleLeaveRoom}
            >
              <Ionicons name="exit-outline" size={15} color="#FCA5A5" />
            </BouncyButton>
          ) : null}
          <BouncyButton
            pressScale={0.86}
            style={styles.closeDockBtn}
            accessibilityLabel="Đóng"
            onPress={handleClose}
          >
            <Ionicons name="close" size={16} color="#FFFFFF" />
          </BouncyButton>
        </View>

        <Text style={styles.roomMovieTxt} numberOfLines={1}>
          🎬 {room.movie_name || currentMovieFullTitle}
        </Text>

        {sleepRemainingSec !== null && sleepRemainingSec > 0 ? (
          <View style={styles.sleepBadgeRow}>
            <Ionicons name="moon" size={12} color="#C4B5FD" />
            <Text style={styles.sleepBadgeTxt}>
              {room.sleep_time === -1 ? 'Hết phim sau: ' : 'Hẹn tắt: '}
              {formatHms(sleepRemainingSec)}
            </Text>
          </View>
        ) : null}

        {room.is_host ? (
          <View style={styles.hostActionsBar}>
            <BouncyButton
              style={[styles.hostBarBtn, inviteOpen && styles.hostBarBtnActive]}
              accessibilityLabel="Mời bạn"
              onPress={() => {
                setInviteOpen((v) => !v);
                setInviteQuery('');
              }}
            >
              <Ionicons name="person-add-outline" size={15} color="#FFF" />
            </BouncyButton>

            <BouncyButton
              style={styles.hostBarBtn}
              accessibilityLabel="Hẹn giờ"
              onPress={onOpenSleepTimerModal}
            >
              <Ionicons name="time-outline" size={15} color="#FFF" />
            </BouncyButton>

            <BouncyButton
              style={styles.hostBarBtn}
              accessibilityLabel="Kiểm tra thức tỉnh"
              onPress={() => onOpenSleepCheckSetup('all', 'toàn bộ phòng')}
            >
              <Ionicons name="eye-outline" size={15} color="#FFF" />
            </BouncyButton>

            <BouncyButton
              style={[styles.hostBarBtn, styles.hostBarDissolveBtn]}
              accessibilityLabel="Giải tán phòng"
              onPress={handleLeaveRoom}
            >
              <Ionicons name="exit-outline" size={15} color="#FCA5A5" />
            </BouncyButton>
          </View>
        ) : null}
      </View>

      {/* Inline Invite Drawer (Host) */}
      {inviteOpen && room.is_host ? (
        <View style={styles.inviteDrawer}>
          <TextInput
            value={inviteQuery}
            onChangeText={setInviteQuery}
            placeholder="Nhập tên bạn (tối thiểu 2 ký tự)..."
            placeholderTextColor="rgba(255,255,255,0.4)"
            style={styles.inviteInput}
          />
          {searching ? (
            <SocialInlineRowsSkeleton rows={2} />
          ) : (
            <ScrollView style={{ maxHeight: 120 }} contentContainerStyle={{ gap: 5 }}>
              {uniqueInviteUsers.map((u) => {
                const already = Boolean(invitedIds[u.id]);
                return (
                  <View key={u.id} style={styles.inviteUserRow}>
                    <CachedImage source={{ uri: u.avatar_url }} style={styles.smallAvatar} resizeMode="cover" />
                    <Text style={styles.inviteUserName} numberOfLines={1}>
                      {u.name}
                    </Text>
                    <BouncyButton
                      disabled={already}
                      style={[styles.inviteSendBtn, already && { backgroundColor: '#22C55E' }]}
                      accessibilityLabel={already ? 'Đã mời' : 'Mời'}
                      onPress={async () => {
                        const res = await inviteWatchPartyUserApi(u.id).catch(() => null);
                        if (res?.success || res?.status === 'success') {
                          setInvitedIds((p) => ({ ...p, [u.id]: true }));
                          onShowToast('Đã gửi lời mời', u.name, 'success');
                        } else {
                          onShowToast('Không thể mời', res?.message || 'Thử lại sau.', 'warning');
                        }
                      }}
                    >
                      <Ionicons
                        name={already ? 'checkmark' : 'person-add-outline'}
                        size={13}
                        color="#FFF"
                      />
                    </BouncyButton>
                  </View>
                );
              })}
            </ScrollView>
          )}
        </View>
      ) : null}

      {/* Members List */}
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.memberListContent}>
        {uniqueMembers.map((m) => {
          const isHostMem = m.id === room.host_user_id;
          const isSelf = m.id === myXcUserId;
          const badge = getStateBadge(m.player_state);

          return (
            <View key={m.id} style={[styles.memberCard, !m.sync_enabled && styles.memberCardUnsynced]}>
              <View style={styles.memberTopRow}>
                <View style={styles.avatarWrap}>
                  <CachedImage source={{ uri: m.avatar_url }} style={styles.memberAvatar} resizeMode="cover" />
                  <View
                    style={[
                      styles.onlineDot,
                      { backgroundColor: m.is_online ? '#30D158' : '#64748B' },
                    ]}
                  />
                </View>

                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                    <Text style={styles.memberName} numberOfLines={1}>
                      {m.name}
                    </Text>
                    {isHostMem ? (
                      <View style={styles.hostTag}>
                        <Text style={styles.hostTagTxt}>Chủ phòng</Text>
                      </View>
                    ) : null}
                    {isSelf ? (
                      <View style={styles.selfTag}>
                        <Text style={styles.selfTagTxt}>Bạn</Text>
                      </View>
                    ) : null}
                    {!m.sync_enabled ? (
                      <View style={styles.unsyncTag}>
                        <Text style={styles.unsyncTagTxt}>Tắt đồng bộ</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.memberSubMovie} numberOfLines={1}>
                    {m.current_movie_name || 'Chưa chọn phim'}
                  </Text>
                </View>
              </View>

              <View style={styles.memberMetaGrid}>
                <Text style={[styles.metaChip, { color: badge.color }]}>● {badge.label}</Text>
                <Text style={styles.metaChip}>⏱ {formatHms(m.current_time)}</Text>
                <Text style={styles.metaChip}>🖥 {getServerDisplayName(m.current_server)}</Text>
              </View>

              {room.is_host && !isSelf ? (
                <View style={styles.hostControlRow}>
                  <BouncyButton
                    style={styles.ctrlBtn}
                    accessibilityLabel="Kiểm tra thức tỉnh"
                    onPress={() => onOpenSleepCheckSetup(m.id, m.name)}
                  >
                    <Ionicons name="eye-outline" size={13} color="#F9A8D4" />
                  </BouncyButton>

                  <BouncyButton
                    style={styles.ctrlBtn}
                    accessibilityLabel="Bật tắt đồng bộ"
                    onPress={async () => {
                      await toggleWatchPartySyncApi(m.id, m.sync_enabled ? 0 : 1).catch(() => {});
                      await onRefreshRoom();
                    }}
                  >
                    <Ionicons
                      name={m.sync_enabled ? 'sync' : 'sync-circle-outline'}
                      size={13}
                      color={m.sync_enabled ? '#4ADE80' : '#94A3B8'}
                    />
                  </BouncyButton>

                  <BouncyButton
                    style={styles.ctrlBtn}
                    accessibilityLabel="Tải lại trình phát"
                    onPress={async () => {
                      await rebootWatchPartyMemberApi(m.id).catch(() => {});
                      onShowToast('Xem chung', `Đã gửi lệnh tải lại cho ${m.name}`, 'info');
                    }}
                  >
                    <Ionicons name="refresh" size={13} color="#60A5FA" />
                  </BouncyButton>

                  <BouncyButton
                    style={styles.ctrlBtn}
                    accessibilityLabel="Đổi máy chủ"
                    onPress={() => onOpenServerModal(m.id, m.name)}
                  >
                    <Ionicons name="server-outline" size={13} color="#FBBF24" />
                  </BouncyButton>

                  <BouncyButton
                    style={styles.ctrlBtn}
                    accessibilityLabel="Kích thành viên"
                    onPress={() => handleKickMember(m)}
                  >
                    <Ionicons name="person-remove-outline" size={13} color="#FCA5A5" />
                  </BouncyButton>
                </View>
              ) : null}
            </View>
          );
        })}
      </ScrollView>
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
  emptyHeaderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  emptyHeaderTitle: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13,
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
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
    gap: 10,
  },
  heroIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: 'rgba(56, 189, 248, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
  },
  heroDesc: {
    color: COLORS.muted,
    fontSize: 11,
    textAlign: 'center',
    lineHeight: 16,
  },
  createBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.accent,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 16,
  },
  createBtnTxt: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  inviteCard: {
    backgroundColor: 'rgba(56, 189, 248, 0.15)',
    borderRadius: 18,
    padding: 10,
    gap: 6,
  },
  inviteTitle: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  inviteSub: {
    color: COLORS.textSecondary,
    fontSize: 11,
  },
  inviteBtns: {
    flexDirection: 'row',
    gap: 8,
  },
  declineBtn: {
    flex: 1,
    height: 30,
    borderRadius: 12,
    backgroundColor: 'rgba(239, 68, 68, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  acceptBtn: {
    flex: 1,
    height: 30,
    borderRadius: 12,
    backgroundColor: '#22C55E',
    alignItems: 'center',
    justifyContent: 'center',
  },
  roomHeaderCard: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 20,
    padding: 10,
    gap: 6,
  },
  roomHeaderTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  roomHostTxt: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
    flex: 1,
  },
  leaveIconBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(239, 68, 68, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  roomMovieTxt: {
    color: COLORS.textSecondary,
    fontSize: 11,
  },
  sleepBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(139, 92, 246, 0.22)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    alignSelf: 'flex-start',
  },
  sleepBadgeTxt: {
    color: '#DDD6FE',
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  hostActionsBar: {
    flexDirection: 'row',
    gap: 6,
  },
  hostBarBtn: {
    flex: 1,
    height: 30,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  hostBarBtnActive: {
    backgroundColor: COLORS.accent,
  },
  hostBarDissolveBtn: {
    backgroundColor: 'rgba(239, 68, 68, 0.22)',
  },
  inviteDrawer: {
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderRadius: 14,
    padding: 8,
    gap: 6,
  },
  inviteInput: {
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderRadius: 10,
    paddingHorizontal: 9,
    height: 30,
    color: '#FFF',
    fontSize: 11,
  },
  inviteUserRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  smallAvatar: {
    width: 24,
    height: 24,
    borderRadius: 12,
  },
  inviteUserName: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
  },
  inviteSendBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  memberListContent: {
    gap: 6,
    paddingBottom: 10,
  },
  memberCard: {
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderRadius: 16,
    padding: 9,
    gap: 6,
  },
  memberCardUnsynced: {
    backgroundColor: 'rgba(251, 191, 36, 0.12)',
  },
  memberTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  avatarWrap: {
    position: 'relative',
  },
  memberAvatar: {
    width: 30,
    height: 30,
    borderRadius: 15,
  },
  onlineDot: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  memberName: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  hostTag: {
    backgroundColor: 'rgba(56, 189, 248, 0.22)',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
  },
  hostTagTxt: {
    color: '#7DD3FC',
    fontSize: 9,
    fontWeight: '700',
  },
  selfTag: {
    backgroundColor: 'rgba(34, 197, 94, 0.22)',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
  },
  selfTagTxt: {
    color: '#86EFAC',
    fontSize: 9,
    fontWeight: '700',
  },
  unsyncTag: {
    backgroundColor: 'rgba(251, 191, 36, 0.22)',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
  },
  unsyncTagTxt: {
    color: '#FDE68A',
    fontSize: 9,
    fontWeight: '700',
  },
  memberSubMovie: {
    color: COLORS.muted,
    fontSize: 10,
    marginTop: 1,
  },
  memberMetaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  metaChip: {
    color: COLORS.textSecondary,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
  },
  hostControlRow: {
    flexDirection: 'row',
    gap: 5,
    paddingTop: 4,
  },
  ctrlBtn: {
    flex: 1,
    height: 26,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.09)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
