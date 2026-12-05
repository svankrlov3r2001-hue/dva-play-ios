import { API_BASE_URL } from '../constants/config';
import { getApiAuthToken } from './api';
import {
  ChatFriend,
  ChatMessage,
  MomentItem,
  MomentShareFriend,
  SocialPingResponse,
  VaConversation,
  VaMessage,
  VaModelOption,
  WatchPartyNotification,
  WatchPartyRoom,
  WatchPartySearchUser,
} from '../types/social';

const GIPHY_API_KEY = 'ESFUoI0gMBRaTzhyOZVZKV54iw2ynAiz';

async function socialRequest<T>(
  endpoint: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<T> {
  const { timeoutMs = 12000, ...fetchOpts } = options;
  const url = `${API_BASE_URL}/${endpoint}`;
  const token = getApiAuthToken();

  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...((fetchOpts.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
    headers['X-DVA-Token'] = token;
  }
  if (fetchOpts.body && typeof fetchOpts.body === 'string' && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  let ctrl: AbortController | null = null;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  if (!fetchOpts.signal) {
    ctrl = new AbortController();
    timerId = setTimeout(() => ctrl?.abort(), timeoutMs);
  }

  let res: Response;
  try {
    res = await fetch(url, {
      ...fetchOpts,
      headers,
      signal: fetchOpts.signal ?? ctrl?.signal,
    });
  } catch (err: any) {
    if (err?.name === 'AbortError' && ctrl) {
      throw new Error('Kết nối máy chủ quá thời gian chờ.');
    }
    throw err;
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }

  const rawText = await res.text();
  let json: any = null;
  try {
    json = rawText ? JSON.parse(rawText) : {};
  } catch {
    throw new Error(`Phản hồi không hợp lệ (${res.status})`);
  }

  if (!res.ok) {
    throw new Error(json?.error || json?.message || `Lỗi máy chủ (${res.status})`);
  }
  return json as T;
}

// =========================================================================
// 1. SINGLE BACKGROUND PING API
// =========================================================================
export function fetchSocialPingApi(
  options?: { signal?: AbortSignal; skipWatchParty?: boolean } | AbortSignal
): Promise<SocialPingResponse> {
  const isSignalOnly =
    options &&
    typeof (options as AbortSignal).aborted === 'boolean' &&
    !('skipWatchParty' in (options as object));
  const signal = isSignalOnly
    ? (options as AbortSignal)
    : (options as { signal?: AbortSignal } | undefined)?.signal;
  const skipWatchParty =
    !isSignalOnly && Boolean((options as { skipWatchParty?: boolean } | undefined)?.skipWatchParty);
  const endpoint = skipWatchParty ? 'social_ping.php?skip_wp=1' : 'social_ping.php';
  return socialRequest<SocialPingResponse>(endpoint, { signal, timeoutMs: 8000 });
}

// =========================================================================
// 2. NATIVE CHAT 1-1 APIs
// =========================================================================
export function fetchChatFriendsApi(): Promise<{
  success: boolean;
  my_chat_user_id: number;
  friends: ChatFriend[];
}> {
  return socialRequest('chat.php?action=get_friends');
}

export function searchChatUsersApi(query: string): Promise<{
  success: boolean;
  users: ChatFriend[];
}> {
  return socialRequest(`chat.php?action=search_users&query=${encodeURIComponent(query)}`);
}

export function fetchChatMessagesApi(
  partnerId: number,
  beforeId = 0
): Promise<{
  success: boolean;
  my_chat_user_id: number;
  messages: ChatMessage[];
  has_more: boolean;
}> {
  const qs = new URLSearchParams({ action: 'get_messages', partner_id: String(partnerId) });
  if (beforeId > 0) qs.append('before_id', String(beforeId));
  return socialRequest(`chat.php?${qs.toString()}`);
}

export function fetchNewChatMessagesApi(
  partnerId: number,
  lastMessageId: number
): Promise<{ success: boolean; messages: ChatMessage[] }> {
  const qs = new URLSearchParams({
    action: 'get_new_messages',
    partner_id: String(partnerId),
    last_message_id: String(lastMessageId),
  });
  return socialRequest(`chat.php?${qs.toString()}`);
}

export function sendChatMessageApi(payload: {
  receiver_id: number;
  content: string;
  reply_to_message_id?: number | null;
}): Promise<{ success: boolean; message_id: number; content: string; timestamp: string }> {
  return socialRequest('chat.php?action=send_message', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function editChatMessageApi(
  messageId: number,
  content: string
): Promise<{
  success: boolean;
  message_id: number;
  content: string;
  edit_count: number;
  edit_history: { time: string; content: string }[];
  error?: string;
}> {
  return socialRequest('chat.php?action=edit_message', {
    method: 'POST',
    body: JSON.stringify({ message_id: messageId, content }),
  });
}

export function deleteChatMessageApi(messageId: number): Promise<{
  success: boolean;
  deleted_count?: number;
  deleted_at_formatted?: string;
  error?: string;
}> {
  return socialRequest('chat.php?action=delete_message', {
    method: 'POST',
    body: JSON.stringify({ message_ids: [messageId] }),
  });
}

export function reactChatMessageApi(
  messageId: number,
  emoji: string
): Promise<{ success: boolean; reactions: Record<string, string> }> {
  return socialRequest('chat.php?action=react_message', {
    method: 'POST',
    body: JSON.stringify({ message_id: messageId, emoji }),
  });
}

export function fetchChatNicknamesApi(partnerId: number): Promise<{
  success: boolean;
  data: { mine: string; partner: string };
}> {
  return socialRequest(`chat.php?action=get_nicknames&partner_id=${partnerId}`);
}

export function setChatNicknameApi(payload: {
  target_id: number;
  chat_partner_id: number;
  nickname: string;
}): Promise<{ success: boolean; nickname: string }> {
  return socialRequest('chat.php?action=set_nickname', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function markChatNotifiedApi(messageId: number): Promise<{ success: boolean }> {
  return socialRequest('chat.php?action=mark_as_notified', {
    method: 'POST',
    body: JSON.stringify({ message_id: messageId }),
  });
}

export async function searchGiphyGifsApi(
  query: string,
  limit = 20
): Promise<{ id: string; url: string; previewUrl: string }[]> {
  const endpoint = query.trim()
    ? `https://api.giphy.com/v1/gifs/search?api_key=${GIPHY_API_KEY}&q=${encodeURIComponent(query.trim())}&limit=${limit}&rating=pg-13`
    : `https://api.giphy.com/v1/gifs/trending?api_key=${GIPHY_API_KEY}&limit=${limit}&rating=pg-13`;
  const res = await fetch(endpoint);
  if (!res.ok) return [];
  const json = await res.json();
  const list = Array.isArray(json?.data) ? json.data : [];
  return list
    .map((item: any) => ({
      id: String(item?.id || ''),
      url: String(item?.images?.fixed_height?.url || item?.images?.original?.url || ''),
      previewUrl: String(item?.images?.fixed_height_small?.url || item?.images?.fixed_height?.url || ''),
    }))
    .filter((g: any) => Boolean(g.url));
}

// =========================================================================
// 3. AI VA ASSISTANT BRIDGE APIs
// =========================================================================
export function fetchVaConversationsApi(): Promise<{
  status: string;
  conversations?: VaConversation[];
}> {
  return socialRequest('ai_chat_bridge.php', {
    method: 'POST',
    body: JSON.stringify({ action: 'get_va_conversations' }),
  });
}

export function fetchVaHistoryApi(conversationId = 0): Promise<{
  status: string;
  conversation_id?: number;
  messages?: VaMessage[];
}> {
  return socialRequest('ai_chat_bridge.php', {
    method: 'POST',
    body: JSON.stringify({ action: 'get_va_history', conversation_id: conversationId }),
  });
}

export function newVaConversationApi(): Promise<{
  status: string;
  conversation_id?: number;
}> {
  return socialRequest('ai_chat_bridge.php', {
    method: 'POST',
    body: JSON.stringify({ action: 'new_va_conversation' }),
  });
}

export function deleteVaConversationApi(conversationId: number): Promise<{ status: string }> {
  return socialRequest('ai_chat_bridge.php', {
    method: 'POST',
    body: JSON.stringify({ action: 'delete_va_conversation', conversation_id: conversationId }),
  });
}

export function clearVaHistoryApi(conversationId: number): Promise<{ status: string }> {
  return socialRequest('ai_chat_bridge.php', {
    method: 'POST',
    body: JSON.stringify({ action: 'clear_va_history', conversation_id: conversationId }),
  });
}

export function sendVaDirectApi(payload: {
  prompt: string;
  conversation_id: number;
  va_model: VaModelOption;
  enable_movie_mode: boolean;
  enable_suggestions?: boolean;
  movie_title?: string;
  movie_slug?: string;
  episode_title?: string;
  current_time?: number;
}): Promise<{ status: string; reply?: string; conversation_id?: number; message?: string }> {
  return socialRequest('ai_chat_bridge.php', {
    method: 'POST',
    timeoutMs: 45000,
    body: JSON.stringify({
      action: 'chat_direct',
      prompt: payload.prompt,
      conversation_id: payload.conversation_id,
      va_model: payload.va_model,
      enable_movie_mode: payload.enable_movie_mode,
      enable_suggestions: payload.enable_suggestions ?? true,
      enable_control: false,
      current_movie_title: payload.movie_title || '',
      current_movie_slug: payload.movie_slug || '',
      current_episode_title: payload.episode_title || '',
      current_time: payload.current_time ?? 0,
    }),
  });
}

export function sendVaMentionApi(payload: {
  prompt: string;
  partnerId: number;
  va_model?: VaModelOption;
  enable_movie_mode?: boolean;
  movie_title?: string;
  movie_slug?: string;
  current_time?: number;
}): Promise<{ status: string; reply?: string; message?: string }> {
  return socialRequest('ai_chat_bridge.php', {
    method: 'POST',
    timeoutMs: 45000,
    body: JSON.stringify({
      action: 'mention_va',
      prompt: payload.prompt,
      partnerId: payload.partnerId,
      va_model: payload.va_model ?? 'Pro Mở rộng',
      enable_movie_mode: payload.enable_movie_mode ?? true,
      enable_suggestions: false,
      enable_control: false,
      current_movie_title: payload.movie_title || '',
      current_movie_slug: payload.movie_slug || '',
      current_time: payload.current_time ?? 0,
    }),
  });
}

// =========================================================================
// 4. WATCH PARTY (XEM CHUNG) APIs
// =========================================================================
export interface WatchPartySyncTickResponse {
  success: boolean;
  status: string;
  my_xc_user_id: number;
  room: WatchPartyRoom | null;
  notifications?: WatchPartyNotification[];
  invite_notifications?: WatchPartyNotification[];
  server_time: number;
}

export function fetchWatchPartyStateApi(): Promise<{
  success: boolean;
  status: string;
  my_xc_user_id: number;
  room: WatchPartyRoom | null;
  server_time: number;
}> {
  return socialRequest('watch_party.php?action=get_room_state');
}

export function syncWatchPartyTickApi(payload: {
  current_time: number;
  player_state: string;
  movie_name: string;
  movie_slug?: string;
  current_server: string;
}): Promise<WatchPartySyncTickResponse> {
  return socialRequest<WatchPartySyncTickResponse>('watch_party.php?action=sync_tick', {
    method: 'POST',
    body: JSON.stringify(payload),
    timeoutMs: 9000,
  });
}

export function createWatchPartyRoomApi(
  movieSlug: string,
  movieName: string
): Promise<{ success: boolean; status: string; message: string; room_id?: number }> {
  return socialRequest('watch_party.php?action=create_room', {
    method: 'POST',
    body: JSON.stringify({ movie_slug: movieSlug, movie_name: movieName }),
  });
}

export function leaveWatchPartyRoomApi(): Promise<{ success: boolean; status: string; message: string }> {
  return socialRequest('watch_party.php?action=leave_room', { method: 'POST' });
}

export function updateWatchPartyMemberStateApi(payload: {
  current_time: number;
  player_state: string;
  movie_name: string;
  current_server: string;
}): Promise<{ success: boolean }> {
  return socialRequest('watch_party.php?action=update_member_state', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateWatchPartyRoomMovieApi(
  movieSlug: string,
  movieName: string
): Promise<{ success: boolean }> {
  return socialRequest('watch_party.php?action=update_room_state', {
    method: 'POST',
    body: JSON.stringify({ movie_slug: movieSlug, movie_name: movieName }),
  });
}

export function searchWatchPartyUsersApi(query: string): Promise<{
  success: boolean;
  users: WatchPartySearchUser[];
}> {
  return socialRequest(`watch_party.php?action=search_users&query=${encodeURIComponent(query)}`);
}

export function inviteWatchPartyUserApi(inviteeId: number): Promise<{
  success: boolean;
  status: string;
  message: string;
}> {
  return socialRequest('watch_party.php?action=invite_user', {
    method: 'POST',
    body: JSON.stringify({ invitee_id: inviteeId }),
  });
}

export function acceptWatchPartyInviteApi(invitationId: number): Promise<{
  success: boolean;
  status: string;
  message: string;
  room_id?: number;
}> {
  return socialRequest('watch_party.php?action=accept_invitation', {
    method: 'POST',
    body: JSON.stringify({ invitation_id: invitationId }),
  });
}

export function declineWatchPartyInviteApi(invitationId: number): Promise<{
  success: boolean;
  status: string;
}> {
  return socialRequest('watch_party.php?action=decline_invitation', {
    method: 'POST',
    body: JSON.stringify({ invitation_id: invitationId }),
  });
}

export function checkWatchPartyInviteStatusApi(): Promise<{
  success: boolean;
  notifications: WatchPartyNotification[];
}> {
  return socialRequest('watch_party.php?action=check_invitation_status');
}

export function toggleWatchPartySyncApi(
  memberId: number,
  syncStatus: 0 | 1
): Promise<{ success: boolean; message: string }> {
  return socialRequest('watch_party.php?action=toggle_sync', {
    method: 'POST',
    body: JSON.stringify({ member_id: memberId, sync_status: syncStatus }),
  });
}

export function rebootWatchPartyMemberApi(memberId: number): Promise<{
  success: boolean;
  message: string;
}> {
  return socialRequest('watch_party.php?action=trigger_reboot', {
    method: 'POST',
    body: JSON.stringify({ member_id: memberId }),
  });
}

export function changeWatchPartyMemberServerApi(
  memberId: number,
  serverId: string
): Promise<{ success: boolean; message: string }> {
  return socialRequest('watch_party.php?action=change_member_server', {
    method: 'POST',
    body: JSON.stringify({ member_id: memberId, server_id: serverId }),
  });
}

export function clearWatchPartyCommandApi(): Promise<{ success: boolean }> {
  return socialRequest('watch_party.php?action=clear_command', { method: 'POST' });
}

export function notifyWatchPartyHostApi(message: string): Promise<{ success: boolean }> {
  return socialRequest('watch_party.php?action=notify_host', {
    method: 'POST',
    body: JSON.stringify({ message }),
  });
}

export function kickWatchPartyMemberApi(memberId: number): Promise<{
  success: boolean;
  message: string;
}> {
  return socialRequest('watch_party.php?action=kick_member', {
    method: 'POST',
    body: JSON.stringify({ member_id: memberId }),
  });
}

export function setWatchPartySleepTimerApi(minutes: number): Promise<{
  success: boolean;
  message: string;
}> {
  return socialRequest('watch_party.php?action=set_sleep_timer', {
    method: 'POST',
    body: JSON.stringify({ minutes }),
  });
}

export function triggerWatchPartySleepCheckApi(
  targetUserId: number | 'all',
  questionNumber: number
): Promise<{ success: boolean; message: string }> {
  return socialRequest('watch_party.php?action=trigger_sleep_check', {
    method: 'POST',
    body: JSON.stringify({ target_user_id: targetUserId, number: questionNumber }),
  });
}

export function answerWatchPartySleepCheckApi(selectedNumber: number): Promise<{
  success: boolean;
  status: 'success' | 'wrong' | 'error';
  message: string;
}> {
  return socialRequest('watch_party.php?action=answer_sleep_check', {
    method: 'POST',
    body: JSON.stringify({ number: selectedNumber }),
  });
}

export function checkWatchPartyNotificationsApi(): Promise<{
  success: boolean;
  notifications: WatchPartyNotification[];
}> {
  return socialRequest('watch_party.php?action=check_notifications');
}

// =========================================================================
// 5. MOMENTS (KHOẢNH KHẮC) APIs
// =========================================================================
export function fetchMovieMomentsApi(slug: string): Promise<{
  success: boolean;
  status: string;
  data: { moments: MomentItem[] };
}> {
  return socialRequest(`moments.php?action=get_moments&slug=${encodeURIComponent(slug)}`);
}

export function fetchAllMomentsHistoryApi(
  page = 1,
  search = ''
): Promise<{
  success: boolean;
  status: string;
  data: { moments: MomentItem[]; has_more: boolean; next_page: number };
}> {
  const qs = new URLSearchParams({ action: 'get_all_moments', page: String(page) });
  if (search.trim()) qs.append('search', search.trim());
  return socialRequest(`moments.php?${qs.toString()}`);
}

export function saveMomentApi(payload: {
  slug: string;
  title: string;
  time: number;
}): Promise<{ success: boolean; status: string; message: string; data?: { id: number } }> {
  return socialRequest('moments.php?action=save_moment', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function deleteMomentApi(momentId: number): Promise<{
  success: boolean;
  status: string;
  message: string;
}> {
  return socialRequest('moments.php?action=delete_moment', {
    method: 'POST',
    body: JSON.stringify({ id: momentId }),
  });
}

export function updateMomentNoteApi(
  momentId: number,
  note: string
): Promise<{ success: boolean; status: string; message: string }> {
  return socialRequest('moments.php?action=update_moment_note', {
    method: 'POST',
    body: JSON.stringify({ id: momentId, note }),
  });
}

export function fetchMomentShareFriendsApi(): Promise<{
  success: boolean;
  status: string;
  data: { users: MomentShareFriend[] };
}> {
  return socialRequest('moments.php?action=get_chat_users');
}

export function shareMomentToFriendApi(
  momentId: number,
  receiverChatUserId: number
): Promise<{ success: boolean; status: string; message: string }> {
  return socialRequest('moments.php?action=share_moment', {
    method: 'POST',
    body: JSON.stringify({ moment_id: momentId, receiver_id: receiverChatUserId }),
  });
}
