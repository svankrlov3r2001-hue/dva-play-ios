export type SocialTabKey = 'chat' | 'watch_party' | 'moments';

export interface SocialLatestChatMessage {
  id: number;
  sender_id: number;
  sender_external_id: string;
  sender_name: string;
  sender_avatar_url: string;
  content: string;
  timestamp: string;
}

export interface WatchPartyInvite {
  id: number;
  room_id: number;
  movie_name: string;
  movie_slug: string;
  inviter_name: string;
  inviter_avatar_url: string;
}

export interface SocialPingResponse {
  success: boolean;
  chat_unread_count: number;
  latest_chat_message: SocialLatestChatMessage | null;
  pending_invite: WatchPartyInvite | null;
  active_room_id: number;
  server_time: number;
}

export interface ChatFriend {
  id: number;
  external_user_id: string;
  name: string;
  nickname: string;
  avatar_url: string;
  last_seen?: string;
  unread_count: number;
  last_message_preview: string;
  last_message_time: string;
  is_suggestion?: boolean;
}

export interface ChatEditHistoryEntry {
  time: string;
  content: string;
}

export interface ChatMessage {
  id: number;
  sender_id: number;
  sender_name: string;
  content: string;
  timestamp: string;
  is_deleted: boolean;
  reply_to_message_id: number | null;
  replied_content: string | null;
  replied_sender_id: number | null;
  replied_sender_name: string | null;
  reactions: Record<string, string> | null;
  is_edited: boolean;
  edit_count: number;
  edit_history: ChatEditHistoryEntry[];
}

export interface MomentSharePayload {
  type: 'moment_share';
  sharer_name: string;
  video_title: string;
  video_slug: string;
  moment_time: number;
  formatted_time: string;
  note?: string;
}

export type VaModelOption = 'Pro Mở rộng' | 'Flash Nhanh';

export interface VaConversation {
  id: number;
  title: string;
  updated_at?: string;
}

export interface VaMessage {
  id: number | string;
  role: 'user' | 'model';
  content: string;
  created_at?: string;
}

export interface WatchPartyMember {
  id: number;
  name: string;
  external_user_id: string;
  avatar_url: string;
  current_time: number;
  player_state: 'playing' | 'paused' | 'buffering' | 'idle' | 'reboot' | 'error' | string;
  sync_enabled: boolean;
  pending_command: string | null;
  current_movie_name: string | null;
  current_server: string | null;
  sleep_check_number: number | null;
  sleep_check_status: 'pending' | 'wrong' | 'correct' | 'timeout' | null;
  sleep_check_remaining: number;
  is_online: boolean;
  is_realtime_online?: boolean;
  time_in_room_seconds: number;
}

export interface WatchPartyRoom {
  id: number;
  host_user_id: number;
  host_name: string;
  movie_slug: string;
  movie_name: string;
  sleep_time: number;
  is_host: boolean;
  members: WatchPartyMember[];
}

export interface WatchPartySearchUser {
  id: number;
  name: string;
  external_user_id: string;
  avatar_url: string;
}

export interface WatchPartyNotification {
  id?: number;
  type: string;
  message: string;
  invitee_id?: number;
}

export interface MomentItem {
  id: number;
  video_slug: string;
  video_title: string;
  moment_time: number;
  note: string | null;
  created_at: string;
}

export interface MomentShareFriend {
  id: number;
  external_user_id: string;
  name: string;
  nickname?: string;
  avatar_url: string;
  last_seen?: string;
}
