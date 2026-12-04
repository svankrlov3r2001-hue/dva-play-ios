export interface User {
  user_id: number;
  name: string;
  username: string;
  email: string;
  role: string;
  CTV: string | number | null;
  avatar_url: string;
  lan_sync_key?: string;
  account_fp?: string;
}

export interface AuthCookies {
  _userid: string;
  email_key: string;
  email_val: string;
  pass_key: string;
  pass_val: string;
}

export type ServerEpisodeStatus = 'complete' | 'incomplete' | 'upcoming' | 'stopped' | 'available' | '';

export interface MovieItem {
  videos_id: number;
  title: string;
  title_primary?: string;
  title_dot?: string;
  subtitle?: string;
  slug?: string;
  description?: string;
  release?: string;
  year?: string;
  runtime?: string;
  video_quality?: string;
  imdb_rating?: string;
  is_tvseries: number;
  episode_badge?: string;
  season_label?: string;
  server_episodes_count?: number;
  total_episodes_count?: number;
  server_episode_status?: ServerEpisodeStatus;
  server_episode_label?: string;
  genres?: string[];
  countries?: string[];
  poster_url: string;
  thumb_url?: string;
  thumbnail_url: string;
  in_wishlist?: boolean;
  stream_code?: string;
  rank?: number;
  progress_percent?: number;
  viewed_rate?: string;
  time_remaining?: string;
  viewed_info?: string;
  resume_seconds?: number;
  url_trailer_fallback?: string;
  total_view?: number;
  total_rating?: number;
}

export type HomeSectionLayout =
  | 'watched'
  | 'top10'
  | 'landscape'
  | 'vertical'
  | 'theatrical'
  | 'anime_hero'
  | 'topics'
  | 'country_hub';

export interface TopicItem {
  id: string;
  title: string;
  subtitle: string;
  theme: 'blue' | 'orange' | 'green' | 'red' | 'pink' | 'purple' | 'cyan' | 'dark';
  target_section: string;
}

export interface CountryHubRow {
  id: string;
  title: string;
  gradient: 'purple' | 'orange' | 'cyan' | 'pink';
  items: MovieItem[];
}

export interface HomeSection {
  id: string;
  title: string;
  layout: HomeSectionLayout;
  items: MovieItem[];
  topics?: TopicItem[];
  hub_rows?: CountryHubRow[];
}

export interface FilterOption {
  id: number;
  name: string;
  slug: string;
}

export interface EpisodeItem {
  episodes_id: number;
  seasons_id: number;
  episodes_name: string;
  stream_code: string;
  player_url: string;
  full_url: string;
  order: number;
}

export interface SeasonItem {
  seasons_id: number;
  seasons_name: string;
  order: number;
  episodes: EpisodeItem[];
}

export interface SourceItem {
  video_file_id: number;
  stream_key: string;
  label: string;
  file_source: string;
  stream_code: string;
  player_url: string;
  full_url: string;
}

export interface StarItem {
  id: number;
  name: string;
  slug: string;
  star_type: string;
  image_url: string;
}

export interface WatchHistory {
  viewed_rate: string;
  progress_percent: number;
  time_remaining: string;
  viewed_information: string;
  resume_seconds: number;
  last_stream_code: string;
  last_episode_id: number;
}

export interface MovieEpisodeProgress {
  resume_seconds: number;
  duration_seconds: number;
  progress_percent: number;
}

export interface MovieDetail {
  videos_id: number;
  code: string;
  stream_code: string;
  title: string;
  slug: string;
  description: string;
  release: string;
  year: string;
  runtime: string;
  video_quality: string;
  imdb_rating: string;
  is_tvseries: number;
  server_episodes_count?: number;
  total_episodes_count?: number;
  server_episode_status?: ServerEpisodeStatus;
  server_episode_label?: string;
  total_rating: number;
  total_view: number;
  poster_url: string;
  thumbnail_url: string;
  genres: FilterOption[];
  countries: FilterOption[];
  director_list: StarItem[];
  writer_list: StarItem[];
  star_list: StarItem[];
  in_wishlist: boolean;
  watch_history: WatchHistory;
  episode_progress?: Record<string, MovieEpisodeProgress>;
  episodes: EpisodeItem[];
  seasons: SeasonItem[];
  sources: SourceItem[];
}

export interface PopupInfo {
  messager: string;
  videos_id: number;
  title: string;
  title_dot: string;
  description: string;
  image_poster_image: string;
  image_video_thumb: string;
  image_name: string;
  imdb_rating: string;
  runtime: string;
  release: string;
  video_quality: string;
  is_tvseries: number;
  server_episodes_count?: number;
  total_episodes_count?: number;
  server_episode_status?: ServerEpisodeStatus;
  server_episode_label?: string;
  in_wishlist: boolean;
  videos_se: number | string;
  episode_id: number;
  movies_url_getlink: string;
  viewed_rate: string;
  time_remaining: string;
  viewed_information: string;
  url_trailer_hls: string;
  url_trailer_stream: string;
  url_trailer_fallback: string;
}

export interface StreamQuality {
  label: string;
  url: string;
  type: 'hls' | 'mp4';
}

export interface StreamSubtitle {
  label: string;
  url: string;
  lang: string;
}

export interface StreamMovieContext {
  videos_id: number;
  title: string;
  slug?: string;
  description?: string;
  year?: string;
  runtime?: string;
  video_quality?: string;
  imdb_rating?: string;
  is_tvseries?: number;
  server_episodes_count?: number;
  total_episodes_count?: number;
  server_episode_status?: ServerEpisodeStatus;
  server_episode_label?: string;
  poster_url?: string;
  thumbnail_url?: string;
  in_wishlist?: boolean;
}

export interface StreamMemberInfo {
  user_id: number;
  name: string;
  avatar_url?: string;
  points: number;
  rank: string;
  is_vip: boolean;
  days_left: number;
  join_date?: string;
  expiry_date?: string;
}

export interface NextEpisodeStreamMeta {
  stream_code: string;
  server_file_key?: string;
  server_movie_title?: string;
  server_tap_phim?: string;
  skip_intro_sec: number;
  end_credits_sec: number;
  font_size?: string;
  sub_high?: string;
  ggdriver_1?: boolean;
  ggdriver_2?: boolean;
  ggdriver_3?: boolean;
  hanquoc_url?: string;
}

export interface StreamResolvedData {
  success: boolean;
  stream_code: string;
  server_movie_title?: string;
  server_tap_phim?: string;
  server_file_key?: string;
  title?: string;
  episode_title?: string;
  can_play_native: boolean;
  primary_url: string;
  stream_type: 'hls' | 'mp4' | 'webview';
  download_mp4_url: string;
  qualities: StreamQuality[];
  subtitles: StreamSubtitle[];
  skip_intro_sec: number;
  end_credits_sec: number;
  font_size?: string;
  sub_high?: string;
  ggdriver_1?: boolean;
  ggdriver_2?: boolean;
  ggdriver_3?: boolean;
  hanquoc_url?: string;
  phien40_url?: string;
  next_episode_slug: string;
  next_episode_meta?: NextEpisodeStreamMeta | null;
  resume_seconds: number;
  webview_url: string;
  movie?: StreamMovieContext | null;
  sources?: SourceItem[];
  seasons?: SeasonItem[];
  episodes?: EpisodeItem[];
  next_episode?: (EpisodeItem & { index?: number }) | null;
  member?: StreamMemberInfo | null;
}

export interface OfflineSubtitleTrack {
  lang: string;
  label: string;
  local_uri: string;
  relative_path: string;
}

export type OfflineDownloadStatus =
  | 'queued'
  | 'preparing'
  | 'downloading'
  | 'paused'
  | 'completed'
  | 'failed';

export interface OfflineDownloadItem {
  id: string;
  videos_id: number;
  episode_id: number;
  episode_number?: number;
  stream_code: string;
  title: string;
  episode_title?: string;
  server_movie_title?: string;
  server_file_key?: string;
  media_format?: 'hls' | 'mp4';
  preferred_format?: 'auto' | 'hls' | 'mp4';
  poster_url: string;
  thumbnail_url: string;
  local_poster_uri?: string;
  local_uri: string;
  local_dir?: string;
  relative_entry?: string;
  remote_url: string;
  subtitles?: OfflineSubtitleTrack[];
  duration_sec?: number;
  skip_intro_sec?: number;
  end_credits_sec?: number;
  resume_sec?: number;
  resume_updated_at?: number;
  resume_sync_pending?: boolean;
  total_segments?: number;
  completed_segments?: number;
  size_bytes: number;
  progress: number;
  status: OfflineDownloadStatus;
  status_text?: string;
  error_message?: string;
  paused_by_user?: boolean;
  waiting_for_wifi?: boolean;
  created_at: string;
  updated_at?: string;
}

export interface OfflineLocalStarItem extends StarItem {
  local_image_uri?: string;
}

export interface OfflineLocalEpisodeProgress {
  resume_sec: number;
  duration_sec: number;
  progress_percent: number;
  updated_at?: number;
}

export interface OfflineMovieMeta {
  videos_id: number;
  title: string;
  description: string;
  year: string;
  runtime: string;
  video_quality: string;
  imdb_rating: string;
  is_tvseries: number;
  server_episode_label?: string;
  server_episode_status?: ServerEpisodeStatus;
  genres: FilterOption[];
  poster_url: string;
  thumbnail_url: string;
  local_poster_uri?: string;
  local_backdrop_uri?: string;
  seasons: SeasonItem[];
  episodes: EpisodeItem[];
  star_list: OfflineLocalStarItem[];
  director_list: OfflineLocalStarItem[];
  writer_list: OfflineLocalStarItem[];
  episode_progress?: Record<string, OfflineLocalEpisodeProgress>;
  updated_at: string;
}

export type ContrastLevelOption = 'Thấp' | 'Mặc định' | 'Cao' | 'Rất cao';
export type HoldSeekSpeedOption = 0.5 | 1 | 1.25 | 1.5 | 2;
export type SubtitleFontOption =
  | 'Arial,Helvetica,sans-serif'
  | 'Noto Sans'
  | 'Roboto'
  | 'Inter'
  | 'Literata';
export type SubtitleColorOption = 'white' | 'beige' | 'lightblue' | 'red' | 'yellow' | 'pink';
export type SubtitleOutlineOption = 'raise' | 'lower' | 'uniform' | 'uniform2' | 'shadow' | 'none';
export type SubtitleAiVoiceMode = 'adaptive' | 'hoaimy' | 'namminh' | 'google';

export interface VideoColorProfile {
  brightness: number; // -50..+50
  shadows: number;    // -50..+50
  contrast: number;   // -50..+50
  vibrance: number;   // -50..+50
  warmth: number;     // -50..+50
  sharpness: number;  // 0..100
}

export type AudioPresetId = 'default' | 'tiktok' | 'cinema' | 'vocal' | 'bass' | 'night';
export type AudioAiModeId = 'dialogue' | 'reverb' | 'bass' | 'loudness' | 'balanced';
export type AudioAiStrength = 'light' | 'medium' | 'strong';
export type AudioEqBands = [number, number, number, number, number, number, number, number, number];

export interface AudioProfile {
  clarity: number;
  ambience: number;
  surround: number;
  dynamicBoost: number;
  bassBoost: number;
  eq: AudioEqBands;
}

export interface NativeAudioLiveState {
  active: boolean;
  engineMode: 'mp4_tap' | 'hls_engine' | 'hls_preparing' | 'fallback' | 'bypass';
  route: 'speaker' | 'headphones' | 'airplay';
  aiScene: 'dialogue' | 'action' | 'quiet' | 'balanced';
  aiActiveModes: AudioAiModeId[];
  gainBoostDb: number;
}

export type FaceIdLockTimeoutSec = 0 | 300 | 600 | 1800 | 3600 | -1;
export type ShortsPreloadCountOption = 5 | 10 | 15 | 20;
export type ShortsStorageLimitGbOption = 5 | 10 | 15 | 20;

export interface AppSettings {
  preferredQuality: 'auto' | '1080p' | '720p' | '360p';
  autoPlayNext: boolean;
  autoSkipIntro: boolean;
  autoResumeOnCrash: boolean;
  pipEnabled: boolean;
  faceIdEnabled: boolean;
  faceIdLockTimeoutSec: FaceIdLockTimeoutSec;
  wifiOnlyDownload: boolean;
  subtitleEnabled: boolean;
  subtitleFontSize: number;
  subtitleBottomOffset: number;
  subtitleBgOpacity: number;
  highContrastMode: boolean;
  videoFillMode: 'contain' | 'cover';
  autoDownloadCurrentOnWatch: boolean;
  autoDownloadNextCount: number;
  autoDownloadNextCustomized?: boolean;
  preferOfflineWhenOnline: boolean;
  offlineDownloadFormat: 'auto' | 'hls' | 'mp4';
  offlineDownloadConcurrency: number;
  offlineStorageLimitGb: number;
  offlineAutoDeleteEnabled: boolean;
  offlineAutoDeleteDays: number;
  imageCacheAutoDeleteDays: number;
  offlineAntiStallEnabled: boolean;
  offlineThrottleWhileWatching: boolean;
  offlineDownloadNotifyEnabled: boolean;
  shortsPreloadEnabled: boolean;
  shortsPreloadCount: ShortsPreloadCountOption;
  shortsStorageLimitGb: ShortsStorageLimitGbOption;
  shortsAllowCellular: boolean;
  shortsV2DefaultsMigrated?: boolean;
  lanSyncEnabled?: boolean;
  lanAutoSyncEnabled?: boolean;
  movieNotificationsEnabled: boolean;
  smartPushRemindersEnabled: boolean;
  v1082DefaultsMigrated?: boolean;
  // General player settings (ported from setting_ST)
  autoOptimalServer: boolean;
  autoDubNext: boolean;
  contrastLevel: ContrastLevelOption;
  videoColorProfiles: Record<ContrastLevelOption, VideoColorProfile>;
  audioEnhanceEnabled: boolean;
  audioPreset: AudioPresetId;
  audioAiEnabled: boolean;
  audioAiAuto: boolean;
  audioAiModes: AudioAiModeId[];
  audioAiStrength: AudioAiStrength;
  audioProfiles: Record<AudioPresetId, AudioProfile>;
  resumeOnHome: boolean;
  seekWarningEnabled: boolean;
  playerDefaultsV2Migrated?: boolean;
  holdSeekSpeed: HoldSeekSpeedOption;
  nextEpisodeDelaySec: number;
  seamlessPreloadEnabled: boolean;
  transitionEffectEnabled: boolean;
  // Subtitle settings (ported from subtitleST & subtitleUI)
  subShowVi: boolean;
  subShowEn: boolean;
  subReverse: boolean;
  subFont: SubtitleFontOption;
  subColor: SubtitleColorOption;
  subAutoLayout: boolean;
  subFontSizeStep: number;
  subPositionPct: number;
  subOutline: SubtitleOutlineOption;
  subDelaySec: number;
  subExtendSec: number;
  subTranslateLang: string;
  subAiVoiceEnabled: boolean;
  subAiVoiceMode: SubtitleAiVoiceMode;
  subAiVoiceVolume: number;
}

export interface VersionHistoryEntry {
  versionCode: number;
  versionName: string;
  date: string;
  title: string;
  changes: string[];
}

export interface VersionManifest {
  versionCode: number;
  versionName: string;
  releaseDate: string;
  ipaUrl?: string;
  portalUrl?: string;
  signedBundleId?: string;
  directInstallEndpoint?: string;
  changelog: string;
  history: VersionHistoryEntry[];
}

export interface ChangelogResponse {
  success?: boolean;
  versionCode: number;
  versionName: string;
  releaseDate: string;
  changelog: string;
  history: VersionHistoryEntry[];
}

export interface LanPeerDevice {
  deviceId: string;
  deviceName: string;
  platform: 'windows' | 'ios' | string;
  ip: string;
  httpPort: number;
  accountFp: string;
  itemCount: number;
  totalBytes: number;
  lastSeenSec?: number;
  manual?: boolean;
}

export interface LanCatalogEntry extends OfflineDownloadItem {
  files: { rel: string; size: number }[];
  movie_meta?: OfflineMovieMeta | null;
}

export type LanSyncDirection = 'ios_to_desktop' | 'desktop_to_ios';

export interface LanSyncTaskItem {
  id: string;
  title: string;
  episode_title?: string;
  size_bytes: number;
  status: 'pending' | 'syncing' | 'done' | 'failed';
}

export interface LanSyncProgressState {
  active: boolean;
  direction: LanSyncDirection | null;
  peerId: string;
  peerName: string;
  currentIndex: number;
  totalItems: number;
  currentTitle: string;
  currentEpisode: string;
  currentFileName: string;
  itemBytesDone: number;
  itemBytesTotal: number;
  totalBytesDone: number;
  totalBytesExpected: number;
  speedBps: number;
  etaSec: number;
  queue: LanSyncTaskItem[];
  statusText: string;
  error?: string;
}
