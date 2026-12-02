import {
  AudioAiModeId,
  AudioAiStrength,
  AudioEqBands,
  AudioPresetId,
  AudioProfile,
  ContrastLevelOption,
  VideoColorProfile,
} from '../types/models';

export const VIDEO_COLOR_SLIDERS: {
  key: keyof VideoColorProfile;
  label: string;
  min: number;
  max: number;
  step: number;
  majorStep: number;
  accentColor: string;
}[] = [
  { key: 'brightness', label: 'Độ sáng', min: -50, max: 50, step: 1, majorStep: 10, accentColor: '#FBBF24' },
  { key: 'shadows', label: 'Vùng tối', min: -50, max: 50, step: 1, majorStep: 10, accentColor: '#818CF8' },
  { key: 'contrast', label: 'Tương phản', min: -50, max: 50, step: 1, majorStep: 10, accentColor: '#F472B6' },
  { key: 'vibrance', label: 'Độ tươi', min: -50, max: 50, step: 1, majorStep: 10, accentColor: '#34D399' },
  { key: 'warmth', label: 'Độ ấm', min: -50, max: 50, step: 1, majorStep: 10, accentColor: '#FB923C' },
  { key: 'sharpness', label: 'Độ nét', min: 0, max: 100, step: 1, majorStep: 20, accentColor: '#38BDF8' },
];

export const CONTRAST_PRESET_META: {
  value: ContrastLevelOption;
  shortLabel: string;
  desc: string;
}[] = [
  { value: 'Thấp', shortLabel: 'Thấp', desc: 'Dịu mắt khi xem ban đêm trong phòng tối' },
  { value: 'Mặc định', shortLabel: 'Mặc định', desc: 'Cân bằng màu sắc nguyên bản của bộ phim' },
  { value: 'Cao', shortLabel: 'Cao', desc: 'Tăng độ sắc nét và chiều sâu khung hình' },
  { value: 'Rất cao', shortLabel: 'Rất cao', desc: 'Tối đa độ nổi khối và chi tiết vùng tối' },
];

export const DEFAULT_VIDEO_COLOR_PROFILES: Record<ContrastLevelOption, VideoColorProfile> = {
  'Thấp': {
    brightness: -12,
    shadows: -6,
    contrast: -10,
    vibrance: -8,
    warmth: 14,
    sharpness: 0,
  },
  'Mặc định': {
    brightness: 0,
    shadows: 0,
    contrast: 0,
    vibrance: 0,
    warmth: 0,
    sharpness: 0,
  },
  'Cao': {
    brightness: 4,
    shadows: -6,
    contrast: 18,
    vibrance: 12,
    warmth: 0,
    sharpness: 36,
  },
  'Rất cao': {
    brightness: 8,
    shadows: 18,
    contrast: 30,
    vibrance: 22,
    warmth: 4,
    sharpness: 62,
  },
};

export function cloneDefaultVideoColorProfiles(): Record<ContrastLevelOption, VideoColorProfile> {
  return {
    'Thấp': { ...DEFAULT_VIDEO_COLOR_PROFILES['Thấp'] },
    'Mặc định': { ...DEFAULT_VIDEO_COLOR_PROFILES['Mặc định'] },
    'Cao': { ...DEFAULT_VIDEO_COLOR_PROFILES['Cao'] },
    'Rất cao': { ...DEFAULT_VIDEO_COLOR_PROFILES['Rất cao'] },
  };
}

export function isVideoColorProfileNeutral(profile: VideoColorProfile): boolean {
  return (
    Math.abs(profile.brightness) < 0.05 &&
    Math.abs(profile.shadows) < 0.05 &&
    Math.abs(profile.contrast) < 0.05 &&
    Math.abs(profile.vibrance) < 0.05 &&
    Math.abs(profile.warmth) < 0.05 &&
    profile.sharpness < 0.05
  );
}

export function isVideoColorProfileModified(
  level: ContrastLevelOption,
  profile: VideoColorProfile
): boolean {
  const def = DEFAULT_VIDEO_COLOR_PROFILES[level];
  return (
    profile.brightness !== def.brightness ||
    profile.shadows !== def.shadows ||
    profile.contrast !== def.contrast ||
    profile.vibrance !== def.vibrance ||
    profile.warmth !== def.warmth ||
    profile.sharpness !== def.sharpness
  );
}

export function sanitizeVideoColorProfile(
  raw: unknown,
  fallback: VideoColorProfile
): VideoColorProfile {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const clamp = (v: unknown, lo: number, hi: number, def: number): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return def;
    return Math.max(lo, Math.min(hi, Math.round(n)));
  };
  return {
    brightness: clamp(obj.brightness, -50, 50, fallback.brightness),
    shadows: clamp(obj.shadows, -50, 50, fallback.shadows),
    contrast: clamp(obj.contrast, -50, 50, fallback.contrast),
    vibrance: clamp(obj.vibrance, -50, 50, fallback.vibrance),
    warmth: clamp(obj.warmth, -50, 50, fallback.warmth),
    sharpness: clamp(obj.sharpness, 0, 100, fallback.sharpness),
  };
}

// MARK: - Audio FX (5 Effects) + 9-Band EQ + Presets

export const AUDIO_EFFECT_SLIDERS: {
  key: Exclude<keyof AudioProfile, 'eq'>;
  label: string;
  enLabel: string;
  desc: string;
  accentColor: string;
}[] = [
  {
    key: 'clarity',
    label: 'Trong trẻo',
    enLabel: 'Clarity',
    desc: 'Làm sáng chi tiết, rõ lời ca sĩ và giọng thoại nhân vật',
    accentColor: '#38BDF8',
  },
  {
    key: 'ambience',
    label: 'Môi trường xung quanh',
    enLabel: 'Ambience',
    desc: 'Tạo độ vang không gian ấm áp và chiều sâu tự nhiên',
    accentColor: '#A78BFA',
  },
  {
    key: 'surround',
    label: 'Âm thanh vòm',
    enLabel: 'Surround Sound',
    desc: 'Mở rộng âm trường 3D sống động quanh người nghe',
    accentColor: '#34D399',
  },
  {
    key: 'dynamicBoost',
    label: 'Tăng động',
    enLabel: 'Dynamic Boost',
    desc: 'Âm thanh to, chắc, đầm và đầy năng lượng mà không bị rè',
    accentColor: '#FB923C',
  },
  {
    key: 'bassBoost',
    label: 'Tăng âm trầm',
    enLabel: 'Bass Boost',
    desc: 'Tăng tiếng bass sâu, chắc và uy lực kể cả trên loa ngoài',
    accentColor: '#F43F5E',
  },
];

export const AUDIO_EQ_BANDS: {
  index: number;
  freqLabel: string;
  shortTitle: string;
  tooltip: string;
}[] = [
  {
    index: 0,
    freqLabel: '86Hz',
    shortTitle: 'Siêu trầm',
    tooltip: 'Dải siêu trầm. Tăng để có độ rung và lực đập mạnh hơn, giảm nếu cảm thấy quá ù nặng.',
  },
  {
    index: 1,
    freqLabel: '160Hz',
    shortTitle: 'Tâm âm trầm',
    tooltip: 'Trọng tâm của âm trầm. Tăng để dải trầm đầy đặn và chắc hơn, giảm nếu tiếng bass lấn át.',
  },
  {
    index: 2,
    freqLabel: '280Hz',
    shortTitle: 'Ấm giọng',
    tooltip: 'Phần trầm của dải trung. Tăng để giọng hát và lời thoại giàu cảm xúc, ấm áp hơn; giảm để bớt tiếng nhạc cụ ồn đục.',
  },
  {
    index: 3,
    freqLabel: '500Hz',
    shortTitle: 'Thân dải trung',
    tooltip: 'Điểm hội tụ dải trung trầm. Tăng để làm nổi nhạc cụ và âm lượng giọng nói; giảm để loại bỏ tiếng bí như trong hộp.',
  },
  {
    index: 4,
    freqLabel: '900Hz',
    shortTitle: 'Trung tâm',
    tooltip: 'Dải trung tâm. Tăng mạnh nhạc cụ giữ nhịp và tiếng trống lẫy; giảm để cắt bớt âm giọng bị nghẹt mũi.',
  },
  {
    index: 5,
    freqLabel: '1.8k',
    shortTitle: 'Trung cao',
    tooltip: 'Dải trung cao. Tăng để nghe thêm hài âm nhạc cụ rõ nét; giảm nếu tiếng trống gõ quá gắt hoặc nhạc cụ bị chói.',
  },
  {
    index: 6,
    freqLabel: '3.5k',
    shortTitle: 'Rõ lời thoại',
    tooltip: 'Phần đầu dải cao. Tăng để lời thoại và giọng ca sĩ rõ nét, tách bạch hơn; giảm để dịu bớt các âm "S" và "T" bị xì gắt.',
  },
  {
    index: 7,
    freqLabel: '7k',
    shortTitle: 'Thoáng rộng',
    tooltip: 'Dải cao cốt lõi. Tăng để âm thanh thoáng rộng như trong không gian lớn; giảm để hạn chế tiếng ồn phòng và vang thừa.',
  },
  {
    index: 8,
    freqLabel: '14k',
    shortTitle: 'Sắc nét',
    tooltip: 'Dải cao nhất tai người nghe rõ. Tăng để chất âm giòn, sắc nét và giàu âm bồi; giảm để khử tiếng xì nền hoặc âm chói tai.',
  },
];

export const AUDIO_PRESET_META: {
  id: AudioPresetId;
  label: string;
  desc: string;
}[] = [
  { id: 'default', label: 'Mặc định', desc: 'Cân bằng nguyên bản, giữ nguyên chất âm gốc của phim' },
  { id: 'tiktok', label: 'TikTok Sôi Động', desc: 'To, chắc, đầm, ấm, bass mạnh, vang nhẹ và cực rõ lời' },
  { id: 'cinema', label: 'Rạp chiếu phim', desc: 'Âm trường vòm 3D rộng rãi, bass sâu và vang điện ảnh' },
  { id: 'vocal', label: 'Rõ lời thoại', desc: 'Tách bạch giọng nhân vật và lời ca sĩ, dễ nghe rõ từng câu' },
  { id: 'bass', label: 'Bass mạnh', desc: 'Đẩy mạnh âm trầm uy lực, đầy đặn và sôi động' },
  { id: 'night', label: 'Ban đêm', desc: 'Cân bằng đều âm lượng, êm tai không giật mình cảnh lớn' },
];

export const DEFAULT_AUDIO_AI_MODES: AudioAiModeId[] = [
  'dialogue',
  'reverb',
  'bass',
  'loudness',
  'balanced',
];

export interface AudioAiModeMetaItem {
  id: AudioAiModeId;
  label: string;
  badge?: string;
  desc: string;
  color: string;
  icon: 'mic-outline' | 'radio-outline' | 'pulse-outline' | 'volume-high-outline' | 'options-outline';
}

export const AUDIO_AI_MODE_META: AudioAiModeMetaItem[] = [
  {
    id: 'dialogue',
    label: 'Tiếng nhân vật nói',
    badge: 'Ưu tiên',
    desc: 'Đẩy rõ lời thoại, tự dìm vang & bass lấn tiếng khi có người nói',
    color: '#38BDF8',
    icon: 'mic-outline',
  },
  {
    id: 'reverb',
    label: 'Tiếng vang',
    desc: 'Không gian rộng ấm và độ ngân tự nhiên',
    color: '#A78BFA',
    icon: 'radio-outline',
  },
  {
    id: 'bass',
    label: 'Sôi động - Bass',
    desc: 'Đẩy trầm chắc khỏe, giàu năng lượng theo cảnh',
    color: '#F43F5E',
    icon: 'pulse-outline',
  },
  {
    id: 'loudness',
    label: 'Bù âm lượng',
    desc: 'Nâng rõ đoạn nói thầm và âm thanh nhỏ',
    color: '#FBBF24',
    icon: 'volume-high-outline',
  },
  {
    id: 'balanced',
    label: 'Cân bằng',
    desc: 'Giữ tổng thể hài hòa, êm tai mọi dải tần',
    color: '#34D399',
    icon: 'options-outline',
  },
];

const VALID_AUDIO_AI_MODE_SET = new Set<AudioAiModeId>(DEFAULT_AUDIO_AI_MODES);

export function sanitizeAudioAiModes(raw: unknown): AudioAiModeId[] {
  if (!Array.isArray(raw)) {
    return [...DEFAULT_AUDIO_AI_MODES];
  }
  const picked = new Set<AudioAiModeId>();
  for (const item of raw) {
    if (typeof item === 'string' && VALID_AUDIO_AI_MODE_SET.has(item as AudioAiModeId)) {
      picked.add(item as AudioAiModeId);
    }
  }
  if (picked.size === 0) {
    return [...DEFAULT_AUDIO_AI_MODES];
  }
  return DEFAULT_AUDIO_AI_MODES.filter((id) => picked.has(id));
}

export const AUDIO_AI_STRENGTH_META: {
  id: AudioAiStrength;
  label: string;
}[] = [
  { id: 'light', label: 'Nhẹ' },
  { id: 'medium', label: 'Vừa' },
  { id: 'strong', label: 'Mạnh' },
];

export const DEFAULT_AUDIO_PROFILES: Record<AudioPresetId, AudioProfile> = {
  default: {
    clarity: 0,
    ambience: 0,
    surround: 0,
    dynamicBoost: 0,
    bassBoost: 0,
    eq: [0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  tiktok: {
    clarity: 62,
    ambience: 28,
    surround: 48,
    dynamicBoost: 78,
    bassBoost: 72,
    eq: [3.5, 4.0, 2.0, -1.0, 0.5, 1.5, 3.5, 2.5, 2.0],
  },
  cinema: {
    clarity: 48,
    ambience: 46,
    surround: 74,
    dynamicBoost: 56,
    bassBoost: 68,
    eq: [4.5, 3.0, 1.0, -1.0, 0.0, 1.0, 2.5, 3.0, 2.0],
  },
  vocal: {
    clarity: 78,
    ambience: 10,
    surround: 22,
    dynamicBoost: 52,
    bassBoost: 20,
    eq: [-2.0, -1.0, 2.0, 1.0, 1.5, 2.5, 5.0, 2.0, 0.5],
  },
  bass: {
    clarity: 44,
    ambience: 24,
    surround: 45,
    dynamicBoost: 66,
    bassBoost: 90,
    eq: [6.0, 5.5, 2.5, -1.5, 0.0, 1.0, 2.0, 1.5, 1.5],
  },
  night: {
    clarity: 54,
    ambience: 8,
    surround: 18,
    dynamicBoost: 84,
    bassBoost: 15,
    eq: [-4.0, -2.0, 1.5, 1.0, 1.0, 1.5, 3.0, -1.0, -2.5],
  },
};

export function cloneAudioProfile(p: AudioProfile): AudioProfile {
  return {
    clarity: p.clarity,
    ambience: p.ambience,
    surround: p.surround,
    dynamicBoost: p.dynamicBoost,
    bassBoost: p.bassBoost,
    eq: [...p.eq] as AudioEqBands,
  };
}

export function cloneDefaultAudioProfiles(): Record<AudioPresetId, AudioProfile> {
  return {
    default: cloneAudioProfile(DEFAULT_AUDIO_PROFILES.default),
    tiktok: cloneAudioProfile(DEFAULT_AUDIO_PROFILES.tiktok),
    cinema: cloneAudioProfile(DEFAULT_AUDIO_PROFILES.cinema),
    vocal: cloneAudioProfile(DEFAULT_AUDIO_PROFILES.vocal),
    bass: cloneAudioProfile(DEFAULT_AUDIO_PROFILES.bass),
    night: cloneAudioProfile(DEFAULT_AUDIO_PROFILES.night),
  };
}

export function sanitizeAudioProfile(raw: unknown, fallback: AudioProfile): AudioProfile {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const clampPct = (v: unknown, def: number): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return def;
    return Math.max(0, Math.min(100, Math.round(n)));
  };
  const rawEq = Array.isArray(obj.eq) ? obj.eq : [];
  const eq = fallback.eq.map((defVal, idx) => {
    const n = Number(rawEq[idx]);
    if (!Number.isFinite(n)) return defVal;
    return Math.max(-12, Math.min(12, Math.round(n * 2) / 2));
  }) as AudioEqBands;

  return {
    clarity: clampPct(obj.clarity, fallback.clarity),
    ambience: clampPct(obj.ambience, fallback.ambience),
    surround: clampPct(obj.surround, fallback.surround),
    dynamicBoost: clampPct(obj.dynamicBoost, fallback.dynamicBoost),
    bassBoost: clampPct(obj.bassBoost, fallback.bassBoost),
    eq,
  };
}

export function isAudioProfileModified(id: AudioPresetId, profile: AudioProfile): boolean {
  const def = DEFAULT_AUDIO_PROFILES[id];
  if (
    profile.clarity !== def.clarity ||
    profile.ambience !== def.ambience ||
    profile.surround !== def.surround ||
    profile.dynamicBoost !== def.dynamicBoost ||
    profile.bassBoost !== def.bassBoost
  ) {
    return true;
  }
  for (let i = 0; i < 9; i++) {
    if (Math.abs(profile.eq[i] - def.eq[i]) > 0.05) return true;
  }
  return false;
}
