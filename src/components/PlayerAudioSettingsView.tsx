import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { BouncyButton } from './BouncyButton';
import { COLORS } from '../constants/config';
import {
  AUDIO_AI_MODE_META,
  AUDIO_AI_STRENGTH_META,
  DEFAULT_AUDIO_AI_MODES,
  sanitizeAudioAiModes,
} from '../constants/mediaEnhancePresets';
import { useSettings } from '../context/SettingsContext';
import { AudioAiModeId, NativeAudioLiveState } from '../types/models';

interface PlayerAudioSettingsViewProps {
  liveAudioState: NativeAudioLiveState;
}

function getAiSceneBadge(scene: NativeAudioLiveState['aiScene']): { label: string; color: string } {
  switch (scene) {
    case 'dialogue':
      return { label: 'Thoại rõ', color: '#38BDF8' };
    case 'action':
      return { label: 'Sôi động · Bass', color: '#F43F5E' };
    case 'quiet':
      return { label: 'Bù âm lượng', color: '#FBBF24' };
    default:
      return { label: 'Cân bằng', color: '#34D399' };
  }
}

function getRouteBadge(route: NativeAudioLiveState['route']): {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
} {
  switch (route) {
    case 'headphones':
      return { label: 'Tai nghe', icon: 'headset-outline' };
    case 'airplay':
      return { label: 'AirPlay', icon: 'tv-outline' };
    default:
      return { label: 'Loa ngoài', icon: 'volume-medium-outline' };
  }
}

interface AiModeCardProps {
  label: string;
  badge?: string;
  desc: string;
  color: string;
  icon: keyof typeof Ionicons.glyphMap;
  selected: boolean;
  isLive: boolean;
  dimmed: boolean;
  darkCheckIcon?: boolean;
  pulseAnim: Animated.Value;
  onPress: () => void;
}

function AiModeCard({
  label,
  badge,
  desc,
  color,
  icon,
  selected,
  isLive,
  dimmed,
  darkCheckIcon = true,
  pulseAnim,
  onPress,
}: AiModeCardProps) {
  const haloWashOpacity = useMemo(
    () =>
      pulseAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [0.05, 0.16],
      }),
    [pulseAnim]
  );
  const haloBorderOpacity = useMemo(
    () =>
      pulseAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [0.3, 0.92],
      }),
    [pulseAnim]
  );
  const dotOpacity = useMemo(
    () =>
      pulseAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [0.5, 1],
      }),
    [pulseAnim]
  );
  const dotScale = useMemo(
    () =>
      pulseAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [0.88, 1.28],
      }),
    [pulseAnim]
  );
  const ringOpacity = useMemo(
    () =>
      pulseAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [0.6, 0],
      }),
    [pulseAnim]
  );
  const ringScale = useMemo(
    () =>
      pulseAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [1, 2.1],
      }),
    [pulseAnim]
  );

  return (
    <View style={styles.modeGridCell}>
      <BouncyButton
        bounciness="gentle"
        activeOpacity={0.82}
        style={[
          styles.modeCard,
          selected && {
            backgroundColor: `${color}1A`,
            borderColor: `${color}88`,
          },
          dimmed && styles.modeCardDimmed,
        ]}
        onPress={onPress}
      >
        {isLive ? (
          <>
            <Animated.View
              pointerEvents="none"
              style={[
                styles.modeCardGlowWash,
                { backgroundColor: color, opacity: haloWashOpacity },
              ]}
            />
            <Animated.View
              pointerEvents="none"
              style={[
                styles.modeCardGlowBorder,
                { borderColor: color, opacity: haloBorderOpacity },
              ]}
            />
          </>
        ) : null}

        <View style={styles.modeCardTop}>
          <View style={[styles.modeIconWrap, { backgroundColor: `${color}24` }]}>
            <Ionicons name={icon} size={13.5} color={color} />
          </View>

          <View style={styles.modeStatusRight}>
            {isLive ? (
              <View style={styles.livePulseWrap}>
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.livePulseRing,
                    {
                      borderColor: color,
                      opacity: ringOpacity,
                      transform: [{ scale: ringScale }],
                    },
                  ]}
                />
                <Animated.View
                  style={[
                    styles.livePulseDot,
                    {
                      backgroundColor: color,
                      opacity: dotOpacity,
                      transform: [{ scale: dotScale }],
                    },
                  ]}
                />
              </View>
            ) : null}

            <View
              style={[
                styles.checkCircle,
                selected
                  ? { backgroundColor: color, borderColor: color }
                  : styles.checkCircleIdle,
              ]}
            >
              {selected ? (
                <Ionicons
                  name="checkmark"
                  size={10.5}
                  color={darkCheckIcon ? '#05080E' : '#FFFFFF'}
                />
              ) : null}
            </View>
          </View>
        </View>

        <View style={styles.modeTitleRow}>
          <Text style={styles.modeTitle}>{label}</Text>
          {badge ? (
            <View
              style={[
                styles.priorityBadge,
                { backgroundColor: `${color}24`, borderColor: `${color}66` },
              ]}
            >
              <Text style={[styles.priorityBadgeTxt, { color }]}>{badge}</Text>
            </View>
          ) : null}
        </View>

        <Text style={styles.modeDesc} numberOfLines={2}>
          {desc}
        </Text>
      </BouncyButton>
    </View>
  );
}

export function PlayerAudioSettingsView({ liveAudioState }: PlayerAudioSettingsViewProps) {
  const { settings, updateSetting, updateSettingsBatch } = useSettings();

  const routeInfo = getRouteBadge(liveAudioState.route);
  const aiSceneInfo = getAiSceneBadge(liveAudioState.aiScene);

  const isAiAuto = settings.audioAiAuto !== false;
  const selectedManualModes = useMemo(
    () => sanitizeAudioAiModes(settings.audioAiModes),
    [settings.audioAiModes]
  );
  const selectedManualSet = useMemo(
    () => new Set<AudioAiModeId>(selectedManualModes),
    [selectedManualModes]
  );

  const liveActiveModes = useMemo(
    () =>
      Array.isArray(liveAudioState.aiActiveModes) ? liveAudioState.aiActiveModes : [],
    [liveAudioState.aiActiveModes]
  );
  const liveActiveSet = useMemo(
    () => new Set<AudioAiModeId>(liveActiveModes),
    [liveActiveModes]
  );

  const isAiRunning = Boolean(
    settings.audioEnhanceEnabled &&
      settings.audioAiEnabled &&
      liveAudioState.route !== 'airplay'
  );
  const isAutoLive =
    isAiRunning && isAiAuto && (liveAudioState.active || liveActiveSet.size > 0);
  const hasAnyLiveGlow = isAiRunning && (isAutoLive || liveActiveSet.size > 0);

  const pulseAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!hasAnyLiveGlow) {
      pulseAnim.setValue(0);
      return;
    }
    pulseAnim.setValue(0);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 920,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 0,
          duration: 920,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [hasAnyLiveGlow, pulseAnim]);

  const headerDotOpacity = useMemo(
    () =>
      pulseAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [0.5, 1],
      }),
    [pulseAnim]
  );
  const headerDotScale = useMemo(
    () =>
      pulseAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [0.9, 1.25],
      }),
    [pulseAnim]
  );

  const handleSelectAuto = useCallback(() => {
    Haptics.selectionAsync();
    const patch: Partial<typeof settings> = {
      audioAiAuto: true,
      audioAiModes: [...DEFAULT_AUDIO_AI_MODES],
    };
    if (!settings.audioEnhanceEnabled) {
      patch.audioEnhanceEnabled = true;
    }
    void updateSettingsBatch(patch);
  }, [settings.audioEnhanceEnabled, updateSettingsBatch]);

  const handleToggleMode = useCallback(
    (modeId: AudioAiModeId) => {
      Haptics.selectionAsync();
      const basePatch: Partial<typeof settings> = settings.audioEnhanceEnabled
        ? {}
        : { audioEnhanceEnabled: true };

      if (isAiAuto) {
        void updateSettingsBatch({
          ...basePatch,
          audioAiAuto: false,
          audioAiModes: [modeId],
        });
        return;
      }

      const exists = selectedManualSet.has(modeId);
      if (exists) {
        const remaining = selectedManualModes.filter((id) => id !== modeId);
        if (remaining.length === 0) {
          void updateSettingsBatch({
            ...basePatch,
            audioAiAuto: true,
            audioAiModes: [...DEFAULT_AUDIO_AI_MODES],
          });
          return;
        }
        void updateSettingsBatch({
          ...basePatch,
          audioAiAuto: false,
          audioAiModes: remaining,
        });
        return;
      }

      const nextModes = DEFAULT_AUDIO_AI_MODES.filter(
        (id) => id === modeId || selectedManualSet.has(id)
      );
      void updateSettingsBatch({
        ...basePatch,
        audioAiAuto: false,
        audioAiModes: nextModes,
      });
    },
    [
      isAiAuto,
      selectedManualModes,
      selectedManualSet,
      settings.audioEnhanceEnabled,
      updateSettingsBatch,
    ]
  );

  const liveBadgeText =
    liveActiveModes.length > 1
      ? `${aiSceneInfo.label} (+${liveActiveModes.length - 1})`
      : aiSceneInfo.label;

  return (
    <ScrollView
      style={styles.scrollBleed}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.scrollContent}
    >
      <View style={styles.insetGroup}>
        {/* Master Audio Enhance Switch */}
        <View style={styles.row}>
          <View style={[styles.iosBadge, { backgroundColor: '#FF2D55' }]}>
            <Ionicons name="musical-notes" size={16} color="#FFFFFF" />
          </View>
          <View style={styles.rowTextCol}>
            <View style={styles.titlePillRow}>
              <Text style={styles.rowTitle}>Hiệu ứng âm thanh</Text>
              <View style={styles.routeChip}>
                <Ionicons name={routeInfo.icon} size={11} color="rgba(255,255,255,0.82)" />
                <Text style={styles.routeChipTxt}>{routeInfo.label}</Text>
              </View>
            </View>
            <Text style={styles.rowSubtitle}>
              {!settings.audioEnhanceEnabled
                ? 'Đang phát âm thanh gốc của phim'
                : liveAudioState.engineMode === 'hls_preparing'
                  ? 'Đang đồng bộ bộ xử lý âm thanh...'
                  : liveAudioState.route === 'airplay'
                    ? 'Đang truyền phát AirPlay (giữ nguyên âm thanh TV)'
                    : 'Tăng độ ấm, bass chắc, rõ lời & chống rè loa'}
            </Text>
          </View>
          <Switch
            value={settings.audioEnhanceEnabled}
            trackColor={{ false: 'rgba(255,255,255,0.2)', true: COLORS.accent }}
            thumbColor="#FFFFFF"
            onValueChange={(next) => {
              Haptics.selectionAsync();
              void updateSetting('audioEnhanceEnabled', next);
            }}
          />
        </View>

        <View style={styles.rowDivider} />

        {/* AI Auto-Balance Switch */}
        <View style={[styles.row, !settings.audioEnhanceEnabled && styles.dimmedBlock]}>
          <View style={[styles.iosBadge, { backgroundColor: '#10B981' }]}>
            <Ionicons name="sparkles" size={15} color="#FFFFFF" />
          </View>
          <View style={styles.rowTextCol}>
            <View style={styles.titlePillRow}>
              <Text style={styles.rowTitle}>AI Tự cân bằng</Text>
              {settings.audioEnhanceEnabled && settings.audioAiEnabled ? (
                <View
                  style={[
                    styles.aiLiveBadge,
                    {
                      borderColor: `${aiSceneInfo.color}66`,
                      backgroundColor: `${aiSceneInfo.color}20`,
                    },
                  ]}
                >
                  <Animated.View
                    style={[
                      styles.aiLiveDot,
                      { backgroundColor: aiSceneInfo.color },
                      hasAnyLiveGlow && {
                        opacity: headerDotOpacity,
                        transform: [{ scale: headerDotScale }],
                      },
                    ]}
                  />
                  <Text style={[styles.aiLiveTxt, { color: aiSceneInfo.color }]}>
                    {liveBadgeText}
                  </Text>
                </View>
              ) : null}
            </View>
            <Text style={styles.rowSubtitle}>
              {isAiAuto
                ? 'Tự động điều phối 5 chế độ, luôn ưu tiên rõ tiếng nhân vật nói'
                : 'Chọn nhiều chế độ chạy song song theo cảnh phim'}
            </Text>
          </View>
          <Switch
            value={settings.audioAiEnabled}
            trackColor={{ false: 'rgba(255,255,255,0.2)', true: '#10B981' }}
            thumbColor="#FFFFFF"
            onValueChange={(next) => {
              Haptics.selectionAsync();
              if (next && !settings.audioEnhanceEnabled) {
                void updateSettingsBatch({
                  audioEnhanceEnabled: true,
                  audioAiEnabled: true,
                });
              } else {
                void updateSetting('audioAiEnabled', next);
              }
            }}
          />
        </View>

        {settings.audioAiEnabled ? (
          <View style={!settings.audioEnhanceEnabled && styles.dimmedBlock}>
            {/* Multi-select AI Mode Grid */}
            <View style={styles.modesSection}>
              <View style={styles.modesHeaderRow}>
                <Text style={styles.modesHeaderLabel}>Chế độ AI xử lý</Text>
                <Text style={styles.modesHeaderHint}>
                  {isAiAuto
                    ? 'Tự động · Ưu tiên thoại'
                    : `Đang chọn ${selectedManualModes.length} chế độ`}
                </Text>
              </View>

              <View style={styles.modesGrid}>
                <AiModeCard
                  label="Tự động"
                  desc="Tự động cân bằng cả 5 chế độ, luôn ưu tiên lời thoại"
                  color="#10B981"
                  icon="sparkles"
                  selected={isAiAuto}
                  isLive={isAutoLive}
                  dimmed={!settings.audioEnhanceEnabled}
                  pulseAnim={pulseAnim}
                  onPress={handleSelectAuto}
                />

                {AUDIO_AI_MODE_META.map((mode) => (
                  <AiModeCard
                    key={mode.id}
                    label={mode.label}
                    badge={mode.badge}
                    desc={mode.desc}
                    color={mode.color}
                    icon={mode.icon}
                    selected={!isAiAuto && selectedManualSet.has(mode.id)}
                    isLive={isAiRunning && liveActiveSet.has(mode.id)}
                    dimmed={!settings.audioEnhanceEnabled}
                    darkCheckIcon={mode.id !== 'bass'}
                    pulseAnim={pulseAnim}
                    onPress={() => handleToggleMode(mode.id)}
                  />
                ))}
              </View>
            </View>

            {/* AI Strength Pills */}
            <View style={styles.aiStrengthRow}>
              <Text style={styles.aiStrengthLabel}>Cường độ AI</Text>
              <View style={styles.aiStrengthPills}>
                {AUDIO_AI_STRENGTH_META.map((item) => {
                  const active = settings.audioAiStrength === item.id;
                  return (
                    <BouncyButton
                      key={item.id}
                      bounciness="gentle"
                      style={[styles.strengthPill, active && styles.strengthPillActive]}
                      onPress={() => {
                        Haptics.selectionAsync();
                        if (!settings.audioEnhanceEnabled) {
                          void updateSettingsBatch({
                            audioEnhanceEnabled: true,
                            audioAiStrength: item.id,
                          });
                        } else {
                          void updateSetting('audioAiStrength', item.id);
                        }
                      }}
                    >
                      <Text style={[styles.strengthPillTxt, active && styles.strengthPillTxtActive]}>
                        {item.label}
                      </Text>
                    </BouncyButton>
                  );
                })}
              </View>
            </View>
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scrollBleed: {
    marginHorizontal: -18,
    marginTop: -4,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 6,
    paddingBottom: 14,
  },
  insetGroup: {
    borderRadius: 24,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255,255,255,0.1)',
    marginLeft: 56,
  },
  iosBadge: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTextCol: {
    flex: 1,
    minWidth: 0,
  },
  titlePillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexWrap: 'wrap',
  },
  rowTitle: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  rowSubtitle: {
    color: 'rgba(255,255,255,0.54)',
    fontSize: 11.5,
    marginTop: 2,
    lineHeight: 15,
  },
  routeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  routeChipTxt: {
    color: 'rgba(255,255,255,0.82)',
    fontSize: 10,
    fontWeight: '700',
  },
  aiLiveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 99,
    borderWidth: 1,
  },
  aiLiveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  aiLiveTxt: {
    fontSize: 10,
    fontWeight: '800',
  },
  modesSection: {
    paddingHorizontal: 12,
    paddingTop: 2,
    paddingBottom: 4,
  },
  modesHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
    marginBottom: 7,
  },
  modesHeaderLabel: {
    color: 'rgba(255,255,255,0.68)',
    fontSize: 11.5,
    fontWeight: '700',
  },
  modesHeaderHint: {
    color: 'rgba(255,255,255,0.48)',
    fontSize: 10.5,
    fontWeight: '600',
  },
  modesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginHorizontal: -3.5,
  },
  modeGridCell: {
    width: '50%',
    paddingHorizontal: 3.5,
    marginBottom: 7,
  },
  modeCard: {
    position: 'relative',
    borderRadius: 15,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    backgroundColor: 'rgba(255,255,255,0.045)',
    paddingHorizontal: 10,
    paddingVertical: 8.5,
    minHeight: 74,
    overflow: 'hidden',
  },
  modeCardDimmed: {
    opacity: 0.72,
  },
  modeCardGlowWash: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 15,
  },
  modeCardGlowBorder: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 15,
    borderWidth: 1.5,
  },
  modeCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 5,
  },
  modeIconWrap: {
    width: 24,
    height: 24,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeStatusRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  livePulseWrap: {
    width: 12,
    height: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  livePulseRing: {
    position: 'absolute',
    width: 7,
    height: 7,
    borderRadius: 3.5,
    borderWidth: 1.2,
  },
  livePulseDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  checkCircle: {
    width: 17,
    height: 17,
    borderRadius: 8.5,
    borderWidth: 1.25,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkCircleIdle: {
    borderColor: 'rgba(255,255,255,0.24)',
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  modeTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 5,
  },
  modeTitle: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 15,
  },
  priorityBadge: {
    paddingHorizontal: 5.5,
    paddingVertical: 1,
    borderRadius: 99,
    borderWidth: 1,
  },
  priorityBadgeTxt: {
    fontSize: 9,
    fontWeight: '800',
  },
  modeDesc: {
    color: 'rgba(255,255,255,0.52)',
    fontSize: 10,
    lineHeight: 13.5,
    marginTop: 2.5,
  },
  aiStrengthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingBottom: 12,
    paddingTop: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.08)',
    marginTop: 2,
  },
  aiStrengthLabel: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: 12,
    fontWeight: '600',
  },
  aiStrengthPills: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  strengthPill: {
    paddingHorizontal: 13,
    paddingVertical: 5.5,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  strengthPillActive: {
    backgroundColor: '#10B981',
  },
  strengthPillTxt: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: 11.5,
    fontWeight: '700',
  },
  strengthPillTxtActive: {
    color: '#052E16',
    fontWeight: '800',
  },
  dimmedBlock: {
    opacity: 0.6,
  },
});
