import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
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
  SocialChatFriendsSkeleton,
  SocialChatGifSkeleton,
  SocialChatMessagesSkeleton,
  SocialLoadMoreBarSkeleton,
  SocialVaTypingSkeleton,
} from '../SkeletonLoaders';
import { WaterDropToastIcon, WaterDropToastPayload } from '../WaterDropToastBanner';
import { COLORS } from '../../constants/config';
import {
  deleteChatMessageApi,
  deleteVaConversationApi,
  editChatMessageApi,
  fetchChatFriendsApi,
  fetchChatMessagesApi,
  fetchChatNicknamesApi,
  fetchNewChatMessagesApi,
  fetchVaConversationsApi,
  fetchVaHistoryApi,
  newVaConversationApi,
  reactChatMessageApi,
  searchChatUsersApi,
  searchGiphyGifsApi,
  sendChatMessageApi,
  sendVaDirectApi,
  sendVaMentionApi,
  setChatNicknameApi,
} from '../../services/socialService';
import {
  ChatFriend,
  ChatMessage,
  MomentSharePayload,
  VaConversation,
  VaMessage,
  VaModelOption,
} from '../../types/social';
import { ChatImageViewerState, ChatVoiceBubble } from './ChatMediaOverlay';

interface ChatDockTabProps {
  currentStreamCode: string;
  currentMovieFullTitle: string;
  getCurrentTimeSec: () => number;
  onJumpToMoment: (streamCode: string, timeSec: number) => void | Promise<void>;
  onClearUnread: () => void;
  onCloseDock?: () => void;
  onOpenImageViewer: (
    viewer: ChatImageViewerState,
    quickReplyCallback: (msgId: number | undefined, text: string) => Promise<void>
  ) => void;
  onShowToast: (
    title: string,
    subtitle?: string,
    tone?: WaterDropToastPayload['tone'],
    icon?: WaterDropToastIcon,
    durationSec?: number
  ) => void;
}

const QUICK_EMOJIS = ['❤️', '😂', '😮', '😢', '😡', '👍'];
const POPULAR_EMOJIS = [
  '😀', '😂', '🥹', '😍', '🥰', '😘', '😎', '🤩', '🥳', '😭', '😡', '🤯',
  '👍', '👎', '👏', '🙏', '🔥', '❤️', '💔', '✨', '🎉', '🎬', '🍿', '💯',
];

function isGiphyUrl(str: string): boolean {
  return /^https?:\/\/.*giphy\.com\//i.test(str.trim());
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

function mergeUniqueMessages(existing: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const map = new Map<number, ChatMessage>();
  for (const m of existing) {
    if (m && typeof m.id === 'number') map.set(m.id, m);
  }
  for (const m of incoming) {
    if (m && typeof m.id === 'number') map.set(m.id, m);
  }
  return Array.from(map.values()).sort((a, b) => a.id - b.id);
}

function tryParseMomentShare(content: string): MomentSharePayload | null {
  if (!content || content[0] !== '{') return null;
  try {
    const parsed = JSON.parse(content);
    if (parsed && parsed.type === 'moment_share' && parsed.video_slug) {
      return parsed as MomentSharePayload;
    }
  } catch {}
  return null;
}

function formatMessageShortTime(ts: string): string {
  if (!ts) return '';
  const d = new Date(ts.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function parseVaHtmlResponse(raw: string): { text: string; suggestions: string[] } {
  const suggestions: string[] = [];
  let cleaned = raw || '';

  const sugBlockMatch = cleaned.match(/<div[^>]*class=["']va-suggested-questions["'][^>]*>([\s\S]*?)<\/div>/i);
  if (sugBlockMatch) {
    const inner = sugBlockMatch[1];
    const btnMatches = inner.matchAll(/<(?:button|a|span|div)[^>]*>([\s\S]*?)<\/(?:button|a|span|div)>/gi);
    for (const m of btnMatches) {
      const txt = m[1].replace(/<[^>]+>/g, '').trim();
      if (txt) suggestions.push(txt);
    }
    cleaned = cleaned.replace(sugBlockMatch[0], '');
  }

  cleaned = cleaned
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { text: cleaned, suggestions };
}

export const ChatDockTab = React.memo(function ChatDockTab({
  currentStreamCode,
  currentMovieFullTitle,
  getCurrentTimeSec,
  onJumpToMoment,
  onClearUnread,
  onCloseDock,
  onOpenImageViewer,
  onShowToast,
}: ChatDockTabProps) {
  const callbacksRef = useRef({
    getCurrentTimeSec,
    onJumpToMoment,
    onClearUnread,
    onCloseDock,
    onOpenImageViewer,
    onShowToast,
  });
  callbacksRef.current = {
    getCurrentTimeSec,
    onJumpToMoment,
    onClearUnread,
    onCloseDock,
    onOpenImageViewer,
    onShowToast,
  };

  const [myChatUserId, setMyChatUserId] = useState<number>(0);
  const [friends, setFriends] = useState<ChatFriend[]>([]);
  const [loadingFriends, setLoadingFriends] = useState(false);

  // Search/Add user
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<ChatFriend[]>([]);
  const [searchingUsers, setSearchingUsers] = useState(false);

  // Active partner ('va_bot' or friend object)
  const [activePartner, setActivePartner] = useState<ChatFriend | 'va_bot' | null>(null);
  const [nicknames, setNicknames] = useState<{ mine: string; partner: string }>({
    mine: '',
    partner: '',
  });
  const [nicknameModalOpen, setNicknameModalOpen] = useState(false);
  const [nickMineDraft, setNickMineDraft] = useState('');
  const [nickPartnerDraft, setNickPartnerDraft] = useState('');

  // 1-1 Messages
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [composerText, setComposerText] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const [replyTarget, setReplyTarget] = useState<ChatMessage | null>(null);
  const [editingTarget, setEditingTarget] = useState<ChatMessage | null>(null);
  const [actionSheetMsg, setActionSheetMsg] = useState<ChatMessage | null>(null);
  const [expandedEditHistoryIds, setExpandedEditHistoryIds] = useState<Record<number, boolean>>({});
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  // Emoji / GIF Picker
  const [pickerMode, setPickerMode] = useState<'none' | 'emoji' | 'gif'>('none');
  const [gifQuery, setGifQuery] = useState('');
  const [gifList, setGifList] = useState<{ id: string; url: string; previewUrl: string }[]>([]);
  const [loadingGifs, setLoadingGifs] = useState(false);

  // VA Assistant state
  const [vaConversations, setVaConversations] = useState<VaConversation[]>([]);
  const [vaConvId, setVaConvId] = useState<number>(0);
  const [vaMessages, setVaMessages] = useState<VaMessage[]>([]);
  const [vaModel, setVaModel] = useState<VaModelOption>('Pro Mở rộng');
  const [vaMovieMode, setVaMovieMode] = useState(true);
  const [vaSending, setVaSending] = useState(false);
  const [vaShowConvs, setVaShowConvs] = useState(false);

  const flatListRef = useRef<FlatList<ChatMessage> | null>(null);
  const isAtBottomRef = useRef(true);
  const latestMsgIdRef = useRef(0);
  latestMsgIdRef.current = messages.length > 0 ? messages[messages.length - 1].id : 0;
  const friendsCountRef = useRef(0);
  friendsCountRef.current = friends.length;

  // 1. Load friends list on mount
  const loadFriends = useCallback(async () => {
    if (friendsCountRef.current === 0) setLoadingFriends(true);
    try {
      const res = await fetchChatFriendsApi();
      if (res?.success) {
        setMyChatUserId(res.my_chat_user_id || 0);
        setFriends(dedupeById(res.friends || []));
      }
    } catch {}
    finally {
      setLoadingFriends(false);
    }
  }, []);

  useEffect(() => {
    void loadFriends();
  }, [loadFriends]);

  // Debounced user search
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    const t = setTimeout(async () => {
      setSearchingUsers(true);
      try {
        const res = await searchChatUsersApi(q);
        setSearchResults(dedupeById(res?.users || []));
      } catch {
        setSearchResults([]);
      } finally {
        setSearchingUsers(false);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

  // 2. Load 1-1 conversation + 3s poll ONLY when viewing a 1-1 conversation
  const openPartnerChat = useCallback(async (friend: ChatFriend) => {
    Haptics.selectionAsync();
    setActivePartner(friend);
    setMessages([]);
    setReplyTarget(null);
    setEditingTarget(null);
    setPickerMode('none');
    setLoadingMessages(true);
    isAtBottomRef.current = true;
    setShowScrollBottom(false);
    callbacksRef.current.onClearUnread();
    try {
      const [msgRes, nickRes] = await Promise.all([
        fetchChatMessagesApi(friend.id),
        fetchChatNicknamesApi(friend.id).catch(() => null),
      ]);
      if (msgRes?.success) {
        if (msgRes.my_chat_user_id) setMyChatUserId(msgRes.my_chat_user_id);
        setMessages(mergeUniqueMessages([], msgRes.messages || []));
        setHasMoreMessages(Boolean(msgRes.has_more));
        setTimeout(() => {
          flatListRef.current?.scrollToEnd({ animated: false });
        }, 80);
      }
      if (nickRes?.data) {
        setNicknames(nickRes.data);
      } else {
        setNicknames({ mine: '', partner: friend.nickname || '' });
      }
    } catch (e: any) {
      callbacksRef.current.onShowToast('Chat', e?.message || 'Không thể tải tin nhắn.', 'warning');
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  // Active 3s poll ONLY while a 1-1 conversation is open (in-flight lock + AppState guard)
  const activePartnerId = activePartner && activePartner !== 'va_bot' ? activePartner.id : 0;
  useEffect(() => {
    if (!activePartnerId) return;
    let active = true;
    let inFlightPoll = false;

    const iv = setInterval(async () => {
      if (!active || inFlightPoll || AppState.currentState !== 'active') return;
      inFlightPoll = true;
      try {
        const res = await fetchNewChatMessagesApi(activePartnerId, latestMsgIdRef.current);
        if (!active || !res?.success || !Array.isArray(res.messages) || res.messages.length === 0) {
          return;
        }
        let hasIncoming = false;
        setMessages((prev) => {
          const map = new Map<number, ChatMessage>();
          prev.forEach((m) => map.set(m.id, m));
          res.messages.forEach((incoming) => {
            if (!map.has(incoming.id) && incoming.sender_id !== myChatUserId) {
              hasIncoming = true;
            }
            map.set(incoming.id, incoming);
          });
          return Array.from(map.values()).sort((a, b) => a.id - b.id);
        });
        if (hasIncoming) {
          callbacksRef.current.onClearUnread();
          if (isAtBottomRef.current) {
            setTimeout(() => flatListRef.current?.scrollToEnd({ animated: true }), 80);
          } else {
            setShowScrollBottom(true);
          }
        }
      } catch {} finally {
        inFlightPoll = false;
      }
    }, 3000);

    return () => {
      active = false;
      clearInterval(iv);
    };
  }, [activePartnerId, myChatUserId]);

  const loadOlderMessages = async () => {
    if (!activePartner || activePartner === 'va_bot' || loadingOlder || !hasMoreMessages || messages.length === 0) {
      return;
    }
    setLoadingOlder(true);
    try {
      const oldestId = messages[0].id;
      const res = await fetchChatMessagesApi(activePartner.id, oldestId);
      if (res?.success) {
        const older = res.messages || [];
        setHasMoreMessages(Boolean(res.has_more));
        if (older.length > 0) {
          setMessages((prev) => mergeUniqueMessages(older, prev));
        }
      }
    } finally {
      setLoadingOlder(false);
    }
  };

  // Load GIFs when GIF drawer opens or query changes
  useEffect(() => {
    if (pickerMode !== 'gif') return;
    let active = true;
    const t = setTimeout(async () => {
      setLoadingGifs(true);
      try {
        const list = await searchGiphyGifsApi(gifQuery, 18);
        if (active) setGifList(list);
      } catch {
        if (active) setGifList([]);
      } finally {
        if (active) setLoadingGifs(false);
      }
    }, 300);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [pickerMode, gifQuery]);

  // Open VA Assistant view
  const openVaAssistant = async () => {
    Haptics.selectionAsync();
    setActivePartner('va_bot');
    setPickerMode('none');
    try {
      const [convRes, histRes] = await Promise.all([
        fetchVaConversationsApi(),
        fetchVaHistoryApi(vaConvId),
      ]);
      if (convRes?.conversations) setVaConversations(dedupeById(convRes.conversations));
      if (histRes?.conversation_id) setVaConvId(histRes.conversation_id);
      if (histRes?.messages) setVaMessages(histRes.messages);
    } catch {}
  };

  const handleSend1to1 = async (overrideText?: string, overrideReplyId?: number) => {
    if (!activePartner || activePartner === 'va_bot' || sendingMsg) return;
    const rawText = (overrideText !== undefined ? overrideText : composerText).trim();
    if (!rawText) return;

    if (editingTarget && overrideText === undefined) {
      setSendingMsg(true);
      try {
        const res = await editChatMessageApi(editingTarget.id, rawText);
        if (res?.success) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === editingTarget.id
                ? {
                    ...m,
                    content: res.content,
                    is_edited: true,
                    edit_count: res.edit_count,
                    edit_history: res.edit_history,
                  }
                : m
            )
          );
          setEditingTarget(null);
          setComposerText('');
        } else {
          onShowToast('Không thể sửa', res?.error || 'Quá giới hạn sửa tin nhắn.', 'warning');
        }
      } catch (e: any) {
        onShowToast('Lỗi sửa tin nhắn', e?.message || 'Thử lại sau.', 'warning');
      } finally {
        setSendingMsg(false);
      }
      return;
    }

    const partnerId = activePartner.id;
    const repId = overrideReplyId ?? replyTarget?.id ?? null;
    if (overrideText === undefined) {
      setComposerText('');
      setReplyTarget(null);
    }
    setSendingMsg(true);

    try {
      const res = await sendChatMessageApi({
        receiver_id: partnerId,
        content: rawText,
        reply_to_message_id: repId,
      });
      if (res?.success) {
        const appended: ChatMessage = {
          id: res.message_id,
          sender_id: myChatUserId,
          sender_name: 'Bạn',
          content: res.content,
          timestamp: res.timestamp,
          is_deleted: false,
          reply_to_message_id: repId,
          replied_content: replyTarget?.content || null,
          replied_sender_id: replyTarget?.sender_id || null,
          replied_sender_name: replyTarget?.sender_name || null,
          reactions: null,
          is_edited: false,
          edit_count: 0,
          edit_history: [],
        };
        setMessages((prev) => mergeUniqueMessages(prev, [appended]));
        setTimeout(() => flatListRef.current?.scrollToEnd({ animated: true }), 80);

        // If user typed @va mention inside 1-1 chat, forward to VA AI bridge and post reply
        if (/@va\b/i.test(rawText)) {
          try {
            const vaRes = await sendVaMentionApi({
              prompt: rawText,
              partnerId,
              va_model: vaModel,
              enable_movie_mode: true,
              movie_title: currentMovieFullTitle,
              movie_slug: currentStreamCode,
              current_time: Math.floor(getCurrentTimeSec() || 0),
            });
            if (vaRes?.status === 'success' && vaRes.reply) {
              const parsed = parseVaHtmlResponse(vaRes.reply);
              const vaFormatted = `🤖 **[Trợ lý VA trả lời]:**\n${parsed.text}`;
              const postedVa = await sendChatMessageApi({
                receiver_id: partnerId,
                content: vaFormatted,
                reply_to_message_id: res.message_id,
              });
              if (postedVa?.success) {
                setMessages((prev) =>
                  mergeUniqueMessages(prev, [
                    {
                      id: postedVa.message_id,
                      sender_id: myChatUserId,
                      sender_name: 'Trợ lý VA',
                      content: vaFormatted,
                      timestamp: postedVa.timestamp,
                      is_deleted: false,
                      reply_to_message_id: res.message_id,
                      replied_content: rawText,
                      replied_sender_id: myChatUserId,
                      replied_sender_name: 'Bạn',
                      reactions: null,
                      is_edited: false,
                      edit_count: 0,
                      edit_history: [],
                    },
                  ])
                );
              }
            }
          } catch {}
        }
      }
    } catch (e: any) {
      onShowToast('Gửi tin nhắn thất bại', e?.message || 'Lỗi kết nối.', 'warning');
    } finally {
      setSendingMsg(false);
    }
  };

  const handleReactMessage = async (msg: ChatMessage, emoji: string) => {
    Haptics.selectionAsync();
    setActionSheetMsg(null);
    try {
      const res = await reactChatMessageApi(msg.id, emoji);
      if (res?.success) {
        setMessages((prev) =>
          prev.map((m) => (m.id === msg.id ? { ...m, reactions: res.reactions } : m))
        );
      }
    } catch {}
  };

  const handleDeleteMessage = (msg: ChatMessage) => {
    setActionSheetMsg(null);
    showAppAlert('Thu hồi tin nhắn?', 'Tin nhắn này sẽ bị thu hồi với mọi người.', [
      { text: 'Hủy', style: 'cancel' },
      {
        text: 'Thu hồi',
        style: 'destructive',
        onPress: async () => {
          try {
            const res = await deleteChatMessageApi(msg.id);
            if (res?.success) {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === msg.id
                    ? {
                        ...m,
                        is_deleted: true,
                        content: res.deleted_at_formatted || 'Tin nhắn đã được thu hồi',
                      }
                    : m
                )
              );
            }
          } catch {}
        },
      },
    ]);
  };

  const handleSaveNicknames = async () => {
    if (!activePartner || activePartner === 'va_bot') return;
    try {
      if (nickPartnerDraft !== nicknames.partner) {
        await setChatNicknameApi({
          target_id: activePartner.id,
          chat_partner_id: activePartner.id,
          nickname: nickPartnerDraft.trim(),
        });
      }
      if (nickMineDraft !== nicknames.mine && myChatUserId > 0) {
        await setChatNicknameApi({
          target_id: myChatUserId,
          chat_partner_id: activePartner.id,
          nickname: nickMineDraft.trim(),
        });
      }
      setNicknames({
        mine: nickMineDraft.trim(),
        partner: nickPartnerDraft.trim(),
      });
      setNicknameModalOpen(false);
      onShowToast('Đã cập nhật biệt danh', undefined, 'success');
    } catch (e: any) {
      onShowToast('Lỗi biệt danh', e?.message || 'Thử lại sau.', 'warning');
    }
  };

  const handleSendVaPrompt = async (promptOverride?: string) => {
    const clean = (promptOverride !== undefined ? promptOverride : composerText).trim();
    if (!clean || vaSending) return;
    if (promptOverride === undefined) setComposerText('');

    const optimisticUser: VaMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: clean,
    };
    setVaMessages((prev) => [...prev, optimisticUser]);
    setVaSending(true);

    try {
      const res = await sendVaDirectApi({
        prompt: clean,
        conversation_id: vaConvId,
        va_model: vaModel,
        enable_movie_mode: vaMovieMode,
        enable_suggestions: true,
        movie_title: currentMovieFullTitle,
        movie_slug: currentStreamCode,
        current_time: Math.floor(getCurrentTimeSec() || 0),
      });
      if (res?.status === 'success' && res.reply) {
        if (res.conversation_id) setVaConvId(res.conversation_id);
        setVaMessages((prev) => [
          ...prev,
          { id: `m_${Date.now()}`, role: 'model', content: res.reply! },
        ]);
      } else {
        onShowToast('Trợ lý VA', res?.message || 'AI đang bận, thử lại sau.', 'warning');
      }
    } catch (e: any) {
      onShowToast('Trợ lý VA', e?.message || 'Không thể kết nối AI.', 'warning');
    } finally {
      setVaSending(false);
    }
  };

  const displayedPartnerName = useMemo(() => {
    if (!activePartner) return '';
    if (activePartner === 'va_bot') return 'Trợ lý VA';
    return nicknames.partner || activePartner.nickname || activePartner.name;
  }, [activePartner, nicknames.partner]);

  // =========================================================================
  // RENDER VIEW 1: FRIENDS LIST + VA PINNED
  // =========================================================================
  if (!activePartner) {
    const listToShow = searchQuery.trim() ? searchResults : friends;
    return (
      <View style={styles.root}>
        <View style={styles.friendsTopRow}>
          <View style={styles.searchBar}>
            <Ionicons name="search" size={14} color={COLORS.muted} />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Tìm bạn..."
              placeholderTextColor="rgba(255,255,255,0.4)"
              style={styles.searchInput}
            />
            {searchQuery ? (
              <BouncyButton accessibilityLabel="Xóa tìm kiếm" onPress={() => setSearchQuery('')}>
                <Ionicons name="close-circle" size={14} color={COLORS.muted} />
              </BouncyButton>
            ) : null}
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

        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.friendsListContent}>
          {!searchQuery.trim() ? (
            <BouncyButton pressScale={0.97} style={styles.vaFriendCard} onPress={() => void openVaAssistant()}>
              <View style={styles.vaBadgeAvatar}>
                <Ionicons name="sparkles" size={16} color="#FFFFFF" />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.vaName}>Trợ lý AI VA</Text>
                <Text style={styles.friendPreview} numberOfLines={1}>
                  Hỏi đáp thông minh theo phim đang xem
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={14} color="rgba(255,255,255,0.5)" />
            </BouncyButton>
          ) : null}

          {loadingFriends || searchingUsers ? (
            <SocialChatFriendsSkeleton />
          ) : listToShow.length === 0 ? (
            <View style={styles.centerBox}>
              <Text style={styles.emptyTxt}>
                {searchQuery.trim() ? 'Không tìm thấy người dùng nào.' : 'Chưa có cuộc trò chuyện nào.'}
              </Text>
            </View>
          ) : (
            listToShow.map((f) => (
              <BouncyButton
                key={f.id}
                pressScale={0.97}
                style={styles.friendRow}
                onPress={() => {
                  setSearchQuery('');
                  void openPartnerChat(f);
                }}
              >
                <CachedImage source={{ uri: f.avatar_url }} style={styles.friendAvatar} resizeMode="cover" />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.friendName} numberOfLines={1}>
                    {f.nickname || f.name}
                    {f.is_suggestion ? ' • Gợi ý' : ''}
                  </Text>
                  {f.last_message_preview ? (
                    <Text style={styles.friendPreview} numberOfLines={1}>
                      {f.last_message_preview}
                    </Text>
                  ) : null}
                </View>
                {f.unread_count > 0 ? (
                  <View style={styles.friendUnreadBadge}>
                    <Text style={styles.friendUnreadTxt}>{f.unread_count}</Text>
                  </View>
                ) : null}
              </BouncyButton>
            ))
          )}
        </ScrollView>
      </View>
    );
  }

  // =========================================================================
  // RENDER VIEW 3: VA ASSISTANT CONVERSATION
  // =========================================================================
  if (activePartner === 'va_bot') {
    return (
      <View style={styles.root}>
        <View style={[styles.chatHeader, { gap: 4 }]}>
          <BouncyButton
            pressScale={0.88}
            hitSlop={4}
            style={styles.headerIconBtn}
            accessibilityLabel="Quay lại"
            onPress={() => setActivePartner(null)}
          >
            <Ionicons name="chevron-back" size={15} color="#FFF" />
          </BouncyButton>
          <View style={styles.vaBadgeAvatarSmall}>
            <Ionicons name="sparkles" size={12} color="#FFF" />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.headerName} numberOfLines={1}>
              Trợ lý VA
            </Text>
          </View>
          <BouncyButton
            pressScale={0.88}
            hitSlop={4}
            style={styles.headerIconBtn}
            accessibilityLabel="Lịch sử hội thoại"
            onPress={() => setVaShowConvs((v) => !v)}
          >
            <Ionicons name="albums-outline" size={13} color="#FFF" />
          </BouncyButton>
          <BouncyButton
            pressScale={0.88}
            hitSlop={4}
            style={styles.headerIconBtn}
            accessibilityLabel="Hội thoại mới"
            onPress={async () => {
              const created = await newVaConversationApi().catch(() => null);
              if (created?.conversation_id) {
                setVaConvId(created.conversation_id);
                setVaMessages([]);
                const listRes = await fetchVaConversationsApi().catch(() => null);
                if (listRes?.conversations) setVaConversations(dedupeById(listRes.conversations));
              }
            }}
          >
            <Ionicons name="add" size={15} color="#FFF" />
          </BouncyButton>
          <BouncyButton
            pressScale={0.86}
            hitSlop={4}
            style={styles.headerIconBtn}
            accessibilityLabel="Đóng"
            onPress={() => {
              Haptics.selectionAsync();
              Keyboard.dismiss();
              callbacksRef.current.onCloseDock?.();
            }}
          >
            <Ionicons name="close" size={15} color="#FFF" />
          </BouncyButton>
        </View>

        {/* Model + Movie Context pills */}
        <View style={styles.vaToolsRow}>
          <BouncyButton
            pressScale={0.94}
            style={styles.vaToolPill}
            accessibilityLabel="Chuyển mô hình AI"
            onPress={() => {
              Haptics.selectionAsync();
              setVaModel((m) => (m === 'Pro Mở rộng' ? 'Flash Nhanh' : 'Pro Mở rộng'));
            }}
          >
            <Ionicons name="flash-outline" size={12} color="#FBBF24" />
            <Text style={styles.vaToolTxt}>{vaModel === 'Pro Mở rộng' ? 'Pro' : 'Flash'}</Text>
          </BouncyButton>

          <BouncyButton
            pressScale={0.94}
            style={[styles.vaToolIconPill, vaMovieMode && styles.vaToolPillActive]}
            accessibilityLabel="Ngữ cảnh phim đang xem"
            onPress={() => {
              Haptics.selectionAsync();
              setVaMovieMode((v) => !v);
            }}
          >
            <Ionicons name="film-outline" size={13} color={vaMovieMode ? '#FFF' : COLORS.muted} />
          </BouncyButton>
        </View>

        {vaShowConvs ? (
          <ScrollView style={styles.vaConvDrawer} contentContainerStyle={{ gap: 4, padding: 6 }}>
            {vaConversations.map((c) => (
              <View key={c.id} style={styles.vaConvRow}>
                <BouncyButton
                  style={{ flex: 1 }}
                  onPress={async () => {
                    setVaShowConvs(false);
                    setVaConvId(c.id);
                    const h = await fetchVaHistoryApi(c.id).catch(() => null);
                    if (h?.messages) setVaMessages(h.messages);
                  }}
                >
                  <Text
                    style={[styles.vaConvTitle, c.id === vaConvId && { color: '#F472B6' }]}
                    numberOfLines={1}
                  >
                    {c.title}
                  </Text>
                </BouncyButton>
                <BouncyButton
                  onPress={async () => {
                    await deleteVaConversationApi(c.id).catch(() => {});
                    setVaConversations((prev) => prev.filter((x) => x.id !== c.id));
                    if (c.id === vaConvId) {
                      setVaConvId(0);
                      setVaMessages([]);
                    }
                  }}
                >
                  <Ionicons name="trash-outline" size={13} color="#FCA5A5" />
                </BouncyButton>
              </View>
            ))}
          </ScrollView>
        ) : null}

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingVertical: 8, gap: 8 }}
          showsVerticalScrollIndicator={false}
        >
          {vaMessages.length === 0 ? (
            <View style={styles.centerBox}>
              <Text style={styles.emptyTxt}>
                Chào bạn! Hãy hỏi VA về nội dung tập phim đang xem hoặc bất kỳ câu hỏi nào.
              </Text>
            </View>
          ) : (
            vaMessages.map((vm, idx) => {
              const isUser = vm.role === 'user';
              const parsed = isUser ? { text: vm.content, suggestions: [] } : parseVaHtmlResponse(vm.content);
              return (
                <View key={`${vm.id}_${idx}`} style={isUser ? styles.msgMineAlign : styles.msgOtherAlign}>
                  <View style={[styles.bubble, isUser ? styles.bubbleMine : styles.bubbleOther]}>
                    <Text style={styles.bubbleText}>{parsed.text}</Text>
                    {parsed.suggestions.length > 0 ? (
                      <View style={styles.vaSugWrap}>
                        {parsed.suggestions.map((sug, sIdx) => (
                          <BouncyButton
                            key={sIdx}
                            style={styles.vaSugChip}
                            onPress={() => void handleSendVaPrompt(sug)}
                          >
                            <Text style={styles.vaSugTxt}>{sug}</Text>
                          </BouncyButton>
                        ))}
                      </View>
                    ) : null}
                  </View>
                </View>
              );
            })
          )}
          {vaSending ? (
            <View style={styles.msgOtherAlign}>
              <View style={[styles.bubble, styles.bubbleOther]}>
                <SocialVaTypingSkeleton />
              </View>
            </View>
          ) : null}
        </ScrollView>

        <View style={styles.composerRow}>
          <TextInput
            value={composerText}
            onChangeText={setComposerText}
            placeholder="Hỏi Trợ lý VA..."
            placeholderTextColor="rgba(255,255,255,0.4)"
            style={styles.composerInput}
            returnKeyType="send"
            onSubmitEditing={() => void handleSendVaPrompt()}
          />
          <BouncyButton
            pressScale={0.9}
            disabled={!composerText.trim() || vaSending}
            style={styles.sendBtn}
            onPress={() => void handleSendVaPrompt()}
          >
            <Ionicons name="arrow-up" size={16} color="#FFF" />
          </BouncyButton>
        </View>
      </View>
    );
  }

  // =========================================================================
  // RENDER VIEW 2: 1-TO-1 CONVERSATION
  // =========================================================================
  const renderChatMessageItem = ({ item: msg }: { item: ChatMessage }) => {
    const isMine = msg.sender_id === myChatUserId;
    const content = msg.content || '';

    if (content.startsWith('[SYSTEM_NICKNAME]')) {
      const parts = content.replace('[SYSTEM_NICKNAME]', '').split('|');
      const newNick = parts[2] || '';
      return (
        <Text style={styles.systemNotice}>
          {newNick ? `Đã đặt biệt danh mới: "${newNick}"` : 'Đã xóa biệt danh'}
        </Text>
      );
    }

    const momentData = tryParseMomentShare(content);
    const reactionValues = msg.reactions ? Object.values(msg.reactions) : [];
    const showHistory = Boolean(expandedEditHistoryIds[msg.id]);

    // Extract [IMAGE] tokens
    const imgUrls: string[] = [];
    let textWithoutImgs = content.replace(/\[IMAGE\](\S+)/g, (_, u) => {
      imgUrls.push(u);
      return '';
    }).trim();

    return (
      <View style={isMine ? styles.msgMineAlign : styles.msgOtherAlign}>
        <BouncyButton
          pressScale={0.97}
          delayLongPress={260}
          onLongPress={() => {
            if (!msg.is_deleted) {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              setActionSheetMsg(msg);
            }
          }}
          style={[
            styles.bubble,
            isMine ? styles.bubbleMine : styles.bubbleOther,
            msg.is_deleted && styles.bubbleDeleted,
          ]}
        >
          {/* Reply snippet */}
          {msg.reply_to_message_id && msg.replied_content ? (
            <BouncyButton
              style={styles.replyQuote}
              onPress={() => {
                const idx = messages.findIndex((m) => m.id === msg.reply_to_message_id);
                if (idx >= 0) flatListRef.current?.scrollToIndex({ index: idx, animated: true });
              }}
            >
              <Text style={styles.replyQuoteAuthor} numberOfLines={1}>
                Trả lời {msg.replied_sender_name || ''}
              </Text>
              <Text style={styles.replyQuoteTxt} numberOfLines={1}>
                {tryParseMomentShare(msg.replied_content)
                  ? `[Khoảnh khắc] ${tryParseMomentShare(msg.replied_content)?.video_title}`
                  : msg.replied_content}
              </Text>
            </BouncyButton>
          ) : null}

          {msg.is_deleted ? (
            <Text style={styles.deletedTxt}>{content}</Text>
          ) : momentData ? (
            <View style={styles.momentShareCard}>
              <Text style={styles.momentShareTitle}>✨ Khoảnh khắc được chia sẻ</Text>
              <Text style={styles.momentShareMeta} numberOfLines={2}>
                {momentData.video_title} • {momentData.formatted_time}
              </Text>
              {momentData.note ? (
                <Text style={styles.momentShareNote} numberOfLines={2}>
                  📝 {momentData.note}
                </Text>
              ) : null}
              <BouncyButton
                pressScale={0.94}
                style={styles.momentShareBtn}
                onPress={() => void onJumpToMoment(momentData.video_slug, momentData.moment_time)}
              >
                <Ionicons name="play" size={12} color="#FFF" />
                <Text style={styles.momentShareBtnTxt}>Xem khoảnh khắc</Text>
              </BouncyButton>
            </View>
          ) : content.startsWith('[VOICE]') ? (
            <ChatVoiceBubble uri={content.replace('[VOICE]', '').trim()} isMine={isMine} />
          ) : isGiphyUrl(content) ? (
            <CachedImage source={{ uri: content.trim() }} style={styles.gifImg} resizeMode="cover" />
          ) : (
            <View style={{ gap: 4 }}>
              {textWithoutImgs ? <Text style={styles.bubbleText}>{textWithoutImgs}</Text> : null}
              {imgUrls.map((uri, idx) => (
                <BouncyButton
                  key={idx}
                  onPress={() =>
                    onOpenImageViewer({ uri, messageId: msg.id }, async (mId, replyTxt) => {
                      await handleSend1to1(replyTxt, mId);
                    })
                  }
                >
                  <CachedImage source={{ uri }} style={styles.msgImage} resizeMode="cover" />
                </BouncyButton>
              ))}
            </View>
          )}

          {/* Footer: Time + Edited + Reactions */}
          <View style={styles.msgFooterRow}>
            <Text style={styles.msgTime}>{formatMessageShortTime(msg.timestamp)}</Text>
            {msg.is_edited && !msg.is_deleted ? (
              <BouncyButton
                onPress={() =>
                  setExpandedEditHistoryIds((prev) => ({
                    ...prev,
                    [msg.id]: !prev[msg.id],
                  }))
                }
              >
                <Text style={styles.editedTag}>
                  {showHistory ? 'Ẩn lịch sử' : 'Đã chỉnh sửa'}
                </Text>
              </BouncyButton>
            ) : null}
            {reactionValues.length > 0 ? (
              <View style={styles.reactionPill}>
                <Text style={styles.reactionTxt}>
                  {Array.from(new Set(reactionValues)).join('')}
                  {reactionValues.length > 1 ? ` ${reactionValues.length}` : ''}
                </Text>
              </View>
            ) : null}
          </View>

          {showHistory && msg.edit_history?.length > 0 ? (
            <View style={styles.editHistoryBox}>
              {msg.edit_history.map((h, i) => (
                <View key={i} style={styles.editHistRow}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={styles.editHistTime}>{h.time}</Text>
                    {isMine && msg.edit_count < 3 ? (
                      <BouncyButton
                        onPress={() => {
                          showAppAlert('Khôi phục tin nhắn?', 'Khôi phục về phiên bản này?', [
                            { text: 'Hủy', style: 'cancel' },
                            {
                              text: 'Khôi phục',
                              onPress: async () => {
                                try {
                                  const res = await editChatMessageApi(msg.id, h.content);
                                  if (res?.success) {
                                    setMessages((prev) =>
                                      prev.map((m) =>
                                        m.id === msg.id
                                          ? {
                                              ...m,
                                              content: res.content,
                                              is_edited: true,
                                              edit_count: res.edit_count,
                                              edit_history: res.edit_history,
                                            }
                                          : m
                                      )
                                    );
                                  }
                                } catch {}
                              },
                            },
                          ]);
                        }}
                      >
                        <Text style={styles.editedTag}>Khôi phục</Text>
                      </BouncyButton>
                    ) : null}
                  </View>
                  <Text style={styles.editHistContent}>{h.content}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </BouncyButton>
      </View>
    );
  };

  return (
    <View style={styles.root}>
      {/* Chat Top Bar */}
      <View style={styles.chatHeader}>
        <BouncyButton
          pressScale={0.88}
          hitSlop={4}
          style={styles.headerIconBtn}
          accessibilityLabel="Quay lại"
          onPress={() => setActivePartner(null)}
        >
          <Ionicons name="chevron-back" size={15} color="#FFF" />
        </BouncyButton>
        <CachedImage
          source={{ uri: activePartner.avatar_url }}
          style={styles.headerAvatar}
          resizeMode="cover"
        />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.headerName} numberOfLines={1}>
            {displayedPartnerName}
          </Text>
        </View>
        <BouncyButton
          pressScale={0.88}
          hitSlop={4}
          style={styles.headerIconBtn}
          accessibilityLabel="Đặt biệt danh"
          onPress={() => {
            setNickMineDraft(nicknames.mine);
            setNickPartnerDraft(nicknames.partner);
            setNicknameModalOpen(true);
          }}
        >
          <Ionicons name="pencil" size={13} color="#CBD5E1" />
        </BouncyButton>
        <BouncyButton
          pressScale={0.86}
          hitSlop={4}
          style={styles.headerIconBtn}
          accessibilityLabel="Đóng"
          onPress={() => {
            Haptics.selectionAsync();
            Keyboard.dismiss();
            callbacksRef.current.onCloseDock?.();
          }}
        >
          <Ionicons name="close" size={15} color="#FFF" />
        </BouncyButton>
      </View>

      {/* Messages List */}
      <View style={{ flex: 1 }}>
        {loadingMessages ? (
          <SocialChatMessagesSkeleton />
        ) : (
          <FlatList
            ref={flatListRef}
            data={messages}
            keyExtractor={(m) => String(m.id)}
            renderItem={renderChatMessageItem}
            removeClippedSubviews
            maxToRenderPerBatch={12}
            windowSize={7}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.msgListContent}
            onScroll={(e) => {
              const { layoutMeasurement, contentOffset, contentSize } = e.nativeEvent;
              const atBottom =
                contentSize.height - (contentOffset.y + layoutMeasurement.height) < 35;
              isAtBottomRef.current = atBottom;
              if (atBottom && showScrollBottom) setShowScrollBottom(false);
              if (contentOffset.y < 30 && hasMoreMessages && !loadingOlder) {
                void loadOlderMessages();
              }
            }}
            scrollEventThrottle={150}
            ListHeaderComponent={
              loadingOlder ? <SocialLoadMoreBarSkeleton /> : undefined
            }
          />
        )}

        {showScrollBottom ? (
          <BouncyButton
            style={styles.scrollBottomBtn}
            accessibilityLabel="Cuộn xuống tin mới"
            onPress={() => {
              setShowScrollBottom(false);
              flatListRef.current?.scrollToEnd({ animated: true });
            }}
          >
            <Ionicons name="arrow-down" size={14} color="#FFF" />
          </BouncyButton>
        ) : null}
      </View>

      {/* Reply or Edit Status Banner */}
      {replyTarget || editingTarget ? (
        <View style={styles.replyBanner}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.replyBannerTitle} numberOfLines={1}>
              {editingTarget
                ? 'Đang chỉnh sửa tin nhắn'
                : `Trả lời ${replyTarget?.sender_name || ''}`}
            </Text>
            <Text style={styles.replyBannerSub} numberOfLines={1}>
              {editingTarget ? editingTarget.content : replyTarget?.content}
            </Text>
          </View>
          <BouncyButton
            onPress={() => {
              setReplyTarget(null);
              if (editingTarget) {
                setEditingTarget(null);
                setComposerText('');
              }
            }}
          >
            <Ionicons name="close" size={15} color="#FFF" />
          </BouncyButton>
        </View>
      ) : null}

      {/* Compact Emoji / GIF Drawer */}
      {pickerMode !== 'none' ? (
        <View style={styles.pickerDrawer}>
          <View style={styles.pickerTabBar}>
            <BouncyButton
              style={[styles.pickerTab, pickerMode === 'emoji' && styles.pickerTabActive]}
              accessibilityLabel="Emoji"
              onPress={() => setPickerMode('emoji')}
            >
              <Ionicons name="happy-outline" size={15} color="#FFF" />
            </BouncyButton>
            <BouncyButton
              style={[styles.pickerTab, pickerMode === 'gif' && styles.pickerTabActive]}
              accessibilityLabel="GIF"
              onPress={() => setPickerMode('gif')}
            >
              <Ionicons name="images-outline" size={15} color="#FFF" />
            </BouncyButton>
            <BouncyButton
              style={{ marginLeft: 'auto' }}
              accessibilityLabel="Đóng"
              onPress={() => setPickerMode('none')}
            >
              <Ionicons name="close" size={16} color="#FFF" />
            </BouncyButton>
          </View>

          {pickerMode === 'emoji' ? (
            <View style={styles.emojiGrid}>
              {POPULAR_EMOJIS.map((em) => (
                <BouncyButton
                  key={em}
                  style={styles.emojiCell}
                  onPress={() => setComposerText((t) => t + em)}
                >
                  <Text style={styles.emojiTxt}>{em}</Text>
                </BouncyButton>
              ))}
            </View>
          ) : (
            <View style={{ gap: 6 }}>
              <TextInput
                value={gifQuery}
                onChangeText={setGifQuery}
                placeholder="Tìm GIF..."
                placeholderTextColor="rgba(255,255,255,0.4)"
                style={styles.gifSearchInput}
              />
              {loadingGifs ? (
                <SocialChatGifSkeleton />
              ) : (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                  {gifList.map((g) => (
                    <BouncyButton
                      key={g.id}
                      onPress={() => {
                        setPickerMode('none');
                        void handleSend1to1(g.url);
                      }}
                    >
                      <CachedImage
                        source={{ uri: g.previewUrl }}
                        style={styles.gifThumb}
                        resizeMode="cover"
                      />
                    </BouncyButton>
                  ))}
                </ScrollView>
              )}
            </View>
          )}
        </View>
      ) : null}

      {/* Composer */}
      <View style={styles.composerRow}>
        <BouncyButton
          pressScale={0.88}
          style={styles.emojiToggleBtn}
          onPress={() =>
            setPickerMode((p) => (p === 'none' ? 'emoji' : 'none'))
          }
        >
          <Ionicons
            name="happy-outline"
            size={18}
            color={pickerMode !== 'none' ? COLORS.accentGold : '#CBD5E1'}
          />
        </BouncyButton>
        <TextInput
          value={composerText}
          onChangeText={setComposerText}
          placeholder="Nhắn tin (@va)..."
          placeholderTextColor="rgba(255,255,255,0.4)"
          style={styles.composerInput}
          returnKeyType="send"
          onSubmitEditing={() => void handleSend1to1()}
        />
        <BouncyButton
          pressScale={0.9}
          disabled={!composerText.trim() || sendingMsg}
          style={styles.sendBtn}
          onPress={() => void handleSend1to1()}
        >
          {sendingMsg ? (
            <ActivityIndicator size="small" color="#FFF" />
          ) : (
            <Ionicons name="arrow-up" size={16} color="#FFF" />
          )}
        </BouncyButton>
      </View>

      {/* Long-press Message Action Bar */}
      {actionSheetMsg ? (
        <View style={styles.dockOverlay}>
          <View style={styles.actionModalCard}>
            <View style={styles.reactRow}>
              {QUICK_EMOJIS.map((em) => (
                <BouncyButton
                  key={em}
                  pressScale={0.85}
                  style={styles.reactBtn}
                  onPress={() => void handleReactMessage(actionSheetMsg, em)}
                >
                  <Text style={styles.reactEmoji}>{em}</Text>
                </BouncyButton>
              ))}
            </View>
            <BouncyButton
              style={styles.actionRowBtn}
              onPress={() => {
                setReplyTarget(actionSheetMsg);
                setEditingTarget(null);
                setActionSheetMsg(null);
              }}
            >
              <Ionicons name="arrow-undo-outline" size={15} color="#FFF" />
              <Text style={styles.actionRowTxt}>Trả lời</Text>
            </BouncyButton>

            {actionSheetMsg.sender_id === myChatUserId &&
            actionSheetMsg.edit_count < 3 &&
            !actionSheetMsg.content.startsWith('[IMAGE]') &&
            !actionSheetMsg.content.startsWith('[VOICE]') &&
            !tryParseMomentShare(actionSheetMsg.content) ? (
              <BouncyButton
                style={styles.actionRowBtn}
                onPress={() => {
                  setEditingTarget(actionSheetMsg);
                  setReplyTarget(null);
                  setComposerText(actionSheetMsg.content);
                  setActionSheetMsg(null);
                }}
              >
                <Ionicons name="create-outline" size={15} color="#FFF" />
                <Text style={styles.actionRowTxt}>Chỉnh sửa</Text>
              </BouncyButton>
            ) : null}

            {actionSheetMsg.sender_id === myChatUserId ? (
              <BouncyButton
                style={styles.actionRowBtn}
                onPress={() => handleDeleteMessage(actionSheetMsg)}
              >
                <Ionicons name="trash-outline" size={15} color="#FCA5A5" />
                <Text style={[styles.actionRowTxt, { color: '#FCA5A5' }]}>Thu hồi tin nhắn</Text>
              </BouncyButton>
            ) : null}

            <BouncyButton
              style={styles.actionCancelBtn}
              onPress={() => setActionSheetMsg(null)}
            >
              <Text style={styles.actionRowTxt}>Đóng</Text>
            </BouncyButton>
          </View>
        </View>
      ) : null}

      {/* Nickname Editor Overlay */}
      {nicknameModalOpen ? (
        <View style={styles.dockOverlay}>
          <View style={styles.actionModalCard}>
            <Text style={styles.nickModalTitle}>Đặt biệt danh</Text>
            <Text style={styles.nickLabel}>Biệt danh của {activePartner.name}</Text>
            <TextInput
              value={nickPartnerDraft}
              onChangeText={setNickPartnerDraft}
              placeholder="Nhập biệt danh..."
              placeholderTextColor="rgba(255,255,255,0.4)"
              style={styles.nickInput}
            />
            <Text style={styles.nickLabel}>Biệt danh của bạn</Text>
            <TextInput
              value={nickMineDraft}
              onChangeText={setNickMineDraft}
              placeholder="Nhập biệt danh..."
              placeholderTextColor="rgba(255,255,255,0.4)"
              style={styles.nickInput}
            />
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
              <BouncyButton
                style={styles.dockCancelBtn}
                onPress={() => setNicknameModalOpen(false)}
              >
                <Text style={styles.actionRowTxt}>Hủy</Text>
              </BouncyButton>
              <BouncyButton style={styles.dockPrimaryBtn} onPress={() => void handleSaveNicknames()}>
                <Text style={styles.actionRowTxt}>Lưu</Text>
              </BouncyButton>
            </View>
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
    gap: 6,
  },
  friendsTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  closeDockBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 16,
    paddingHorizontal: 10,
    height: 32,
  },
  searchInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 12,
    paddingVertical: 0,
  },
  friendsListContent: {
    gap: 6,
    paddingBottom: 10,
  },
  vaFriendCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    padding: 9,
    borderRadius: 16,
    backgroundColor: 'rgba(236, 72, 153, 0.16)',
  },
  vaBadgeAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#EC4899',
    alignItems: 'center',
    justifyContent: 'center',
  },
  vaBadgeAvatarSmall: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#EC4899',
    alignItems: 'center',
    justifyContent: 'center',
  },
  vaName: {
    color: '#F9A8D4',
    fontSize: 13,
    fontWeight: '700',
  },
  friendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    padding: 8,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  friendAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
  },
  friendName: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  friendPreview: {
    color: COLORS.muted,
    fontSize: 11,
    marginTop: 1,
  },
  friendUnreadBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  friendUnreadTxt: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
  },
  chatHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingBottom: 4,
  },
  headerIconBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerAvatar: {
    width: 24,
    height: 24,
    borderRadius: 12,
  },
  headerName: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  vaToolsRow: {
    flexDirection: 'row',
    gap: 6,
  },
  vaToolPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  vaToolIconPill: {
    width: 28,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  vaToolPillActive: {
    backgroundColor: 'rgba(236, 72, 153, 0.72)',
  },
  vaToolTxt: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  vaConvDrawer: {
    maxHeight: 110,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderRadius: 12,
  },
  vaConvRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  vaConvTitle: {
    color: '#FFFFFF',
    fontSize: 11,
  },
  vaSugWrap: {
    marginTop: 6,
    gap: 4,
  },
  vaSugChip: {
    backgroundColor: 'rgba(236, 72, 153, 0.24)',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  vaSugTxt: {
    color: '#FBCFE8',
    fontSize: 11,
    fontWeight: '600',
  },
  msgListContent: {
    paddingVertical: 6,
    gap: 6,
  },
  msgMineAlign: {
    alignItems: 'flex-end',
  },
  msgOtherAlign: {
    alignItems: 'flex-start',
  },
  bubble: {
    maxWidth: '88%',
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 4,
  },
  bubbleMine: {
    backgroundColor: 'rgba(229, 9, 20, 0.72)',
    borderBottomRightRadius: 4,
  },
  bubbleOther: {
    backgroundColor: 'rgba(255,255,255,0.11)',
    borderBottomLeftRadius: 4,
  },
  bubbleDeleted: {
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  bubbleText: {
    color: '#FFFFFF',
    fontSize: 12,
    lineHeight: 16,
  },
  deletedTxt: {
    color: COLORS.muted,
    fontSize: 11,
    fontStyle: 'italic',
  },
  systemNotice: {
    textAlign: 'center',
    color: COLORS.muted,
    fontSize: 10,
    marginVertical: 4,
  },
  replyQuote: {
    borderLeftWidth: 2,
    borderLeftColor: 'rgba(255,255,255,0.5)',
    paddingLeft: 6,
    marginBottom: 2,
  },
  replyQuoteAuthor: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: 10,
    fontWeight: '700',
  },
  replyQuoteTxt: {
    color: 'rgba(255,255,255,0.68)',
    fontSize: 10,
  },
  momentShareCard: {
    backgroundColor: 'rgba(0,0,0,0.28)',
    borderRadius: 10,
    padding: 8,
    gap: 4,
  },
  momentShareTitle: {
    color: '#FDE68A',
    fontSize: 11,
    fontWeight: '700',
  },
  momentShareMeta: {
    color: '#FFFFFF',
    fontSize: 11,
  },
  momentShareNote: {
    color: '#CBD5E1',
    fontSize: 10,
  },
  momentShareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: COLORS.accent,
    borderRadius: 8,
    paddingVertical: 5,
    marginTop: 2,
  },
  momentShareBtnTxt: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  msgImage: {
    width: 155,
    height: 115,
    borderRadius: 10,
  },
  gifImg: {
    width: 150,
    height: 110,
    borderRadius: 10,
  },
  msgFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  msgTime: {
    color: 'rgba(255,255,255,0.58)',
    fontSize: 9,
  },
  editedTag: {
    color: '#BAE6FD',
    fontSize: 9,
    textDecorationLine: 'underline',
  },
  reactionPill: {
    backgroundColor: 'rgba(0,0,0,0.38)',
    borderRadius: 10,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  reactionTxt: {
    fontSize: 11,
    color: '#FFF',
  },
  editHistoryBox: {
    marginTop: 4,
    paddingTop: 4,
    gap: 3,
  },
  editHistRow: {
    gap: 1,
  },
  editHistTime: {
    color: COLORS.muted,
    fontSize: 9,
  },
  editHistContent: {
    color: 'rgba(255,255,255,0.8)',
    fontSize: 10,
  },
  scrollBottomBtn: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(229, 9, 20, 0.9)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  replyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  replyBannerTitle: {
    color: '#FBBF24',
    fontSize: 10,
    fontWeight: '700',
  },
  replyBannerSub: {
    color: COLORS.textSecondary,
    fontSize: 10,
  },
  pickerDrawer: {
    backgroundColor: 'rgba(18, 22, 34, 0.96)',
    borderRadius: 14,
    padding: 8,
    gap: 6,
  },
  pickerTabBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pickerTab: {
    width: 34,
    height: 26,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickerTabActive: {
    backgroundColor: COLORS.accent,
  },
  emojiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
  },
  emojiCell: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emojiTxt: {
    fontSize: 18,
  },
  gifSearchInput: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 8,
    paddingHorizontal: 8,
    height: 28,
    color: '#FFF',
    fontSize: 11,
  },
  gifThumb: {
    width: 72,
    height: 54,
    borderRadius: 8,
  },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  emojiToggleBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  composerInput: {
    flex: 1,
    minHeight: 34,
    maxHeight: 68,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.1)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    color: '#FFFFFF',
    fontSize: 12,
  },
  sendBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 18,
  },
  emptyTxt: {
    color: COLORS.muted,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 16,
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
    zIndex: 25,
  },
  actionModalCard: {
    width: '100%',
    backgroundColor: '#131824',
    borderRadius: 20,
    padding: 10,
    gap: 6,
  },
  reactRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingVertical: 4,
  },
  reactBtn: {
    padding: 4,
  },
  reactEmoji: {
    fontSize: 19,
  },
  actionRowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 7,
    paddingHorizontal: 8,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  actionRowTxt: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  actionCancelBtn: {
    alignItems: 'center',
    paddingVertical: 6,
  },
  nickModalTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  nickLabel: {
    color: COLORS.muted,
    fontSize: 11,
  },
  nickInput: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 10,
    paddingHorizontal: 10,
    height: 32,
    color: '#FFF',
    fontSize: 12,
  },
  dockCancelBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  dockPrimaryBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: COLORS.accent,
  },
});
