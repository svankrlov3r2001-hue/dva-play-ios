import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { WaterDropToastIcon, WaterDropToastPayload } from '../components/WaterDropToastBanner';
import { BackupServerId } from '../services/playerServerService';
import {
  acceptWatchPartyInviteApi,
  clearWatchPartyCommandApi,
  declineWatchPartyInviteApi,
  fetchWatchPartyStateApi,
  notifyWatchPartyHostApi,
  syncWatchPartyTickApi,
  WatchPartySyncTickResponse,
} from '../services/socialService';
import { WatchPartyInvite, WatchPartyNotification, WatchPartyRoom } from '../types/social';

interface UseWatchPartySyncParams {
  enabled: boolean;
  watchPartyTabOpen: boolean;
  pingActiveRoomId: number;
  activeStreamCode: string;
  currentMovieFullTitle: string;
  activeServerId: BackupServerId | null;
  isPlaying: boolean;
  isBuffering: boolean;
  getCurrentTimeSec: () => number;
  getDurationSec: () => number;
  onSeekAndPlay: (targetSec: number) => void;
  onPausePlayback: () => void;
  onSwitchStreamCode: (streamCode: string) => void | Promise<void>;
  onReloadPlayer: () => void;
  onRemoteSwitchServer: (serverId: string) => Promise<boolean>;
  onShowToast: (
    title: string,
    subtitle?: string,
    tone?: WaterDropToastPayload['tone'],
    icon?: WaterDropToastIcon,
    durationSec?: number
  ) => void;
  onRoomIdChange?: (roomId: number) => void;
  onClearPendingInvite?: () => void;
}

export interface WatchPartySyncState {
  room: WatchPartyRoom | null;
  myXcUserId: number;
  loadingRoom: boolean;
  sleepRemainingSec: number | null;
  activeSleepCheck: {
    hostName: string;
    questionNumber: number;
    status: 'pending' | 'wrong';
    remainingSec: number;
  } | null;
  refreshRoomState: () => Promise<void>;
  pushMemberStateNow: () => Promise<void>;
  notifyPlaybackAction: () => void;
  acceptInvite: (invite: WatchPartyInvite) => Promise<void>;
  declineInvite: (invitationId: number) => Promise<void>;
}

function buildRoomSignature(room: WatchPartyRoom | null): string {
  if (!room) return 'null';
  const membersSig = room.members
    .map(
      (m) =>
        `${m.id}|${m.player_state}|${Math.round(m.current_time || 0)}|${m.sync_enabled ? 1 : 0}|${m.pending_command || ''}|${m.current_server || ''}|${m.is_online ? 1 : 0}|${m.sleep_check_status || ''}|${m.sleep_check_remaining || 0}`
    )
    .join(';');
  return `${room.id}|${room.host_user_id}|${room.movie_slug}|${room.movie_name}|${room.sleep_time}|${room.is_host ? 1 : 0}::${membersSig}`;
}

/**
 * Adaptive Watch Party sync engine.
 * - Zero network requests while not in a room AND Watch Party tab is closed.
 * - Single combined `sync_tick` call every 3s while active inside a room, plus debounced immediate push on playback actions.
 * - All external callbacks stored in refs so high-frequency 0.15s player renders NEVER restart effects or trigger loops.
 */
export function useWatchPartySync({
  enabled,
  watchPartyTabOpen,
  pingActiveRoomId,
  activeStreamCode,
  currentMovieFullTitle,
  activeServerId,
  isPlaying,
  isBuffering,
  getCurrentTimeSec,
  getDurationSec,
  onSeekAndPlay,
  onPausePlayback,
  onSwitchStreamCode,
  onReloadPlayer,
  onRemoteSwitchServer,
  onShowToast,
  onRoomIdChange,
  onClearPendingInvite,
}: UseWatchPartySyncParams): WatchPartySyncState {
  const [room, setRoom] = useState<WatchPartyRoom | null>(null);
  const [myXcUserId, setMyXcUserId] = useState(0);
  const [loadingRoom, setLoadingRoom] = useState(false);
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);

  // Store ALL parent callbacks in a single ref updated synchronously so hook deps stay minimal & stable
  const callbacksRef = useRef({
    getCurrentTimeSec,
    getDurationSec,
    onSeekAndPlay,
    onPausePlayback,
    onSwitchStreamCode,
    onReloadPlayer,
    onRemoteSwitchServer,
    onShowToast,
    onRoomIdChange,
    onClearPendingInvite,
  });
  callbacksRef.current = {
    getCurrentTimeSec,
    getDurationSec,
    onSeekAndPlay,
    onPausePlayback,
    onSwitchStreamCode,
    onReloadPlayer,
    onRemoteSwitchServer,
    onShowToast,
    onRoomIdChange,
    onClearPendingInvite,
  };

  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const roomRef = useRef<WatchPartyRoom | null>(null);
  roomRef.current = room;
  const serverClockOffsetRef = useRef(0);
  const lastMovieSwitchAtRef = useRef(0);
  const lastSeekSyncAtRef = useRef(0);
  const lastCommandHandledRef = useRef<{ sig: string; at: number }>({ sig: '', at: 0 });
  const sleepTriggeredSigRef = useRef<string>('');
  const prevSleepRemRef = useRef<number | null>(null);

  // Concurrency, diff & debounce guards
  const inFlightSyncRef = useRef(false);
  const pushDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRoomSigRef = useRef<string>('null');
  const lastReportedRoomIdRef = useRef<number>(-1);
  const lastImmediateActionSigRef = useRef<string>('');

  const activeStreamCodeRef = useRef(activeStreamCode);
  activeStreamCodeRef.current = activeStreamCode;
  const movieTitleRef = useRef(currentMovieFullTitle);
  movieTitleRef.current = currentMovieFullTitle;
  const activeServerIdRef = useRef(activeServerId);
  activeServerIdRef.current = activeServerId;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const isBufferingRef = useRef(isBuffering);
  isBufferingRef.current = isBuffering;
  const myXcUserIdRef = useRef(myXcUserId);
  myXcUserIdRef.current = myXcUserId;

  const applySynchronization = useCallback((nextRoom: WatchPartyRoom, selfId: number) => {
    const self = nextRoom.members.find((m) => m.id === selfId);
    if (!self) return;
    const cb = callbacksRef.current;

    // 1. Handle remote commands from Host
    if (self.pending_command) {
      const now = Date.now();
      const cmd = self.pending_command;
      if (lastCommandHandledRef.current.sig !== cmd || now - lastCommandHandledRef.current.at > 10000) {
        lastCommandHandledRef.current = { sig: cmd, at: now };
        if (cmd === 'reboot') {
          void clearWatchPartyCommandApi().catch(() => {});
          cb.onReloadPlayer();
        } else if (cmd.startsWith('change_server:')) {
          const srvId = cmd.split(':')[1] || '';
          void clearWatchPartyCommandApi().catch(() => {});
          if (srvId) {
            void cb.onRemoteSwitchServer(srvId).then((ok) => {
              void notifyWatchPartyHostApi(
                ok
                  ? `Thành viên ${self.name} đã kích hoạt máy chủ Phiên ${srvId} thành công.`
                  : `Thành viên ${self.name} kích hoạt máy chủ Phiên ${srvId} thất bại.`
              ).catch(() => {});
            });
          }
        }
      }
    }

    if (nextRoom.is_host || !self.sync_enabled || !nextRoom.movie_slug) {
      return;
    }

    const now = Date.now();
    // 2. Movie/episode mismatch sync
    if (nextRoom.movie_slug !== activeStreamCodeRef.current) {
      if (now - lastMovieSwitchAtRef.current > 4500) {
        lastMovieSwitchAtRef.current = now;
        cb.onShowToast(
          `Phòng của ${nextRoom.host_name}`,
          'Đang đồng bộ phim với Chủ phòng',
          'info',
          { family: 'ionicons', name: 'people', color: '#38BDF8' }
        );
        void cb.onSwitchStreamCode(nextRoom.movie_slug);
      }
      return;
    }

    // 3. Playback state & timestamp sync
    const hostMember = nextRoom.members.find((m) => m.id === nextRoom.host_user_id);
    if (!hostMember) return;

    const hostTime = Math.round(hostMember.current_time || 0);
    const localTime = Math.round(cb.getCurrentTimeSec() || 0);
    const diff = Math.abs(localTime - hostTime);

    if (hostMember.player_state === 'playing') {
      if ((!isPlayingRef.current || diff > 3.5) && hostTime >= 0) {
        if (now - lastSeekSyncAtRef.current > 3500) {
          lastSeekSyncAtRef.current = now;
          cb.onSeekAndPlay(hostTime);
          cb.onShowToast(
            `Phòng của ${nextRoom.host_name}`,
            'Đồng bộ thời gian phim với Chủ phòng',
            'info',
            { family: 'ionicons', name: 'sync-outline', color: '#34D399' }
          );
        }
      }
    } else if (hostMember.player_state === 'paused') {
      if (isPlayingRef.current) {
        cb.onPausePlayback();
        cb.onShowToast(
          `Phòng của ${nextRoom.host_name}`,
          'Chủ phòng đang tạm dừng phim',
          'info',
          { family: 'ionicons', name: 'pause-circle-outline', color: '#FBBF24' }
        );
      }
    }
  }, []);

  const applyRoomPayload = useCallback(
    (res: Partial<WatchPartySyncTickResponse> & { room?: WatchPartyRoom | null }) => {
      if (!res?.success) return;
      const cb = callbacksRef.current;

      if (res.server_time) {
        serverClockOffsetRef.current = res.server_time - Math.floor(Date.now() / 1000);
      }
      if (res.my_xc_user_id && res.my_xc_user_id !== myXcUserIdRef.current) {
        myXcUserIdRef.current = res.my_xc_user_id;
        setMyXcUserId(res.my_xc_user_id);
      }

      const nextRoom = res.room || null;
      const nextSig = buildRoomSignature(nextRoom);
      if (nextSig !== lastRoomSigRef.current) {
        lastRoomSigRef.current = nextSig;
        roomRef.current = nextRoom;
        setRoom(nextRoom);
      }

      const nextRoomId = nextRoom ? nextRoom.id : 0;
      if (nextRoomId !== lastReportedRoomIdRef.current) {
        lastReportedRoomIdRef.current = nextRoomId;
        cb.onRoomIdChange?.(nextRoomId);
      }

      if (nextRoom) {
        applySynchronization(nextRoom, res.my_xc_user_id || myXcUserIdRef.current);
      }

      const handleNotis = (list?: WatchPartyNotification[]) => {
        if (!Array.isArray(list) || list.length === 0) return;
        for (const n of list) {
          cb.onShowToast('Xem chung', n.message, n.type === 'kick' ? 'warning' : 'info', {
            family: 'ionicons',
            name: n.type === 'kick' ? 'exit-outline' : 'people',
            color: n.type === 'kick' ? '#FCA5A5' : '#38BDF8',
          });
          if (n.type === 'kick') {
            lastRoomSigRef.current = 'null';
            roomRef.current = null;
            setRoom(null);
            if (lastReportedRoomIdRef.current !== 0) {
              lastReportedRoomIdRef.current = 0;
              cb.onRoomIdChange?.(0);
            }
          }
        }
      };

      handleNotis(res.notifications);

      if (Array.isArray(res.invite_notifications) && res.invite_notifications.length > 0) {
        for (const invNoti of res.invite_notifications) {
          cb.onShowToast('Phản hồi lời mời', invNoti.message, 'info');
        }
      }
    },
    [applySynchronization]
  );

  const refreshRoomState = useCallback(async () => {
    if (!enabledRef.current) return;
    try {
      const res = await fetchWatchPartyStateApi();
      applyRoomPayload(res);
    } catch {}
  }, [applyRoomPayload]);

  const executeCombinedSyncTick = useCallback(async () => {
    if (!enabledRef.current || !roomRef.current || inFlightSyncRef.current) return;
    inFlightSyncRef.current = true;
    const pState = isBufferingRef.current
      ? 'buffering'
      : isPlayingRef.current
        ? 'playing'
        : 'paused';
    try {
      const res = await syncWatchPartyTickApi({
        current_time: Math.max(0, Math.round(callbacksRef.current.getCurrentTimeSec() || 0)),
        player_state: pState,
        movie_name: movieTitleRef.current || '',
        movie_slug: activeStreamCodeRef.current || '',
        current_server: activeServerIdRef.current || '',
      });
      applyRoomPayload(res);
    } catch {} finally {
      inFlightSyncRef.current = false;
    }
  }, [applyRoomPayload]);

  const pushMemberStateNow = useCallback(async () => {
    if (!enabledRef.current || !roomRef.current) return;
    await executeCombinedSyncTick();
  }, [executeCombinedSyncTick]);

  const notifyPlaybackAction = useCallback(() => {
    if (!enabledRef.current || !roomRef.current) return;
    if (pushDebounceTimerRef.current) {
      clearTimeout(pushDebounceTimerRef.current);
      pushDebounceTimerRef.current = null;
    }
    pushDebounceTimerRef.current = setTimeout(() => {
      pushDebounceTimerRef.current = null;
      void executeCombinedSyncTick();
    }, 350);
  }, [executeCombinedSyncTick]);

  // Clear pending debounce timer on unmount
  useEffect(() => {
    return () => {
      if (pushDebounceTimerRef.current) {
        clearTimeout(pushDebounceTimerRef.current);
        pushDebounceTimerRef.current = null;
      }
    };
  }, []);

  // Trigger initial load ONLY when tab opens or ping says we are already in a room
  useEffect(() => {
    if (!enabled) {
      lastRoomSigRef.current = 'null';
      lastReportedRoomIdRef.current = -1;
      lastImmediateActionSigRef.current = '';
      inFlightSyncRef.current = false;
      roomRef.current = null;
      setRoom(null);
      setSleepRemainingSec(null);
      return;
    }
    if (watchPartyTabOpen || pingActiveRoomId > 0) {
      if (!roomRef.current) setLoadingRoom(true);
      void refreshRoomState().finally(() => setLoadingRoom(false));
    }
  }, [enabled, watchPartyTabOpen, pingActiveRoomId, refreshRoomState]);

  // Single combined 3s room polling loop while inside a room (keeps running even if 30% dock is closed)
  const roomId = room?.id || 0;
  useEffect(() => {
    if (!enabled || roomId <= 0) return;
    let active = true;

    const iv = setInterval(() => {
      if (!active || AppState.currentState !== 'active') return;
      void executeCombinedSyncTick();
    }, 3000);

    return () => {
      active = false;
      clearInterval(iv);
    };
  }, [enabled, roomId, executeCombinedSyncTick]);

  // Debounced immediate push when host/member changes play/pause, stream, or server
  useEffect(() => {
    if (!enabled || roomId <= 0) {
      lastImmediateActionSigRef.current = '';
      return;
    }
    const sig = `${roomId}|${isPlaying ? 1 : 0}|${activeStreamCode}|${activeServerId || ''}`;
    if (!lastImmediateActionSigRef.current) {
      lastImmediateActionSigRef.current = sig;
      return;
    }
    if (lastImmediateActionSigRef.current !== sig) {
      lastImmediateActionSigRef.current = sig;
      notifyPlaybackAction();
    }
  }, [enabled, roomId, isPlaying, activeStreamCode, activeServerId, notifyPlaybackAction]);

  // Room Sleep Timer 1s countdown
  const roomSleepTime = room?.sleep_time ?? 0;
  useEffect(() => {
    if (!enabled || roomId <= 0 || roomSleepTime === 0) {
      setSleepRemainingSec(null);
      prevSleepRemRef.current = null;
      return;
    }

    const computeRem = () => {
      if (roomSleepTime === -1) {
        const dur = callbacksRef.current.getDurationSec() || 0;
        const cur = callbacksRef.current.getCurrentTimeSec() || 0;
        return dur > 0 ? Math.max(0, Math.round(dur - cur - 30)) : 0;
      }
      const nowServer = Math.floor(Date.now() / 1000) + serverClockOffsetRef.current;
      return roomSleepTime - nowServer;
    };

    const updateTimer = () => {
      const rem = computeRem();
      if (rem > 0) {
        setSleepRemainingSec(rem);
        prevSleepRemRef.current = rem;
      } else {
        setSleepRemainingSec(null);
        const sig = `${roomId}_${roomSleepTime}`;
        if (
          prevSleepRemRef.current !== null &&
          prevSleepRemRef.current > 0 &&
          sleepTriggeredSigRef.current !== sig
        ) {
          sleepTriggeredSigRef.current = sig;
          callbacksRef.current.onPausePlayback();
          callbacksRef.current.onShowToast(
            'Hẹn giờ đi ngủ',
            'Đã hết giờ xem chung — chúc bạn ngủ ngon!',
            'info',
            { family: 'ionicons', name: 'moon', color: '#A78BFA' },
            6
          );
        }
        prevSleepRemRef.current = rem;
      }
    };

    updateTimer();
    const iv = setInterval(updateTimer, 1000);
    return () => clearInterval(iv);
  }, [enabled, roomId, roomSleepTime]);

  const acceptInvite = useCallback(
    async (invite: WatchPartyInvite) => {
      const res = await acceptWatchPartyInviteApi(invite.id);
      if (res?.status === 'success' || res?.success) {
        callbacksRef.current.onClearPendingInvite?.();
        callbacksRef.current.onShowToast(
          'Đã vào phòng Xem chung',
          'Đang đồng bộ với chủ phòng...',
          'success'
        );
        await refreshRoomState();
      } else {
        callbacksRef.current.onShowToast(
          'Không thể tham gia',
          res?.message || 'Lời mời đã hết hạn.',
          'warning'
        );
      }
    },
    [refreshRoomState]
  );

  const declineInvite = useCallback(async (invitationId: number) => {
    await declineWatchPartyInviteApi(invitationId).catch(() => {});
    callbacksRef.current.onClearPendingInvite?.();
  }, []);

  const selfMember = room?.members.find((m) => m.id === myXcUserId) || null;
  const activeSleepCheck =
    selfMember &&
    (selfMember.sleep_check_status === 'pending' || selfMember.sleep_check_status === 'wrong') &&
    selfMember.sleep_check_remaining > 0
      ? {
          hostName: room?.host_name || 'Chủ phòng',
          questionNumber: selfMember.sleep_check_number || 1,
          status: selfMember.sleep_check_status as 'pending' | 'wrong',
          remainingSec: selfMember.sleep_check_remaining,
        }
      : null;

  return {
    room,
    myXcUserId,
    loadingRoom,
    sleepRemainingSec,
    activeSleepCheck,
    refreshRoomState,
    pushMemberStateNow,
    notifyPlaybackAction,
    acceptInvite,
    declineInvite,
  };
}
