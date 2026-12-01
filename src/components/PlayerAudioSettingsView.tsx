import React, { useCallback } from 'react';
import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { BouncyButton } from './BouncyButton';
import { COLORS } from '../constants/config';
import { AUDIO_AI_STRENGTH_META } from '../constants/mediaEnhancePresets';
import { useSettings } from '../context/SettingsContext';
import { NativeAudioLiveState } from '../types/models';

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

export function PlayerAudioSettingsView({ liveAudioState }: PlayerAudioSettingsViewProps) {
  const { settings, updateSetting } = useSettings();

  const routeInfo = getRouteBadge(liveAudioState.route);
  const aiSceneInfo = getAiSceneBadge(liveAudioState.aiScene);

  const ensureEnabledOnAdjust = useCallback(() => {
    if (!settings.audioEnhanceEnabled) {
      void updateSetting('audioEnhanceEnabled', true);
    }
  }, [settings.audioEnhanceEnabled, updateSetting]);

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
                  <View style={[styles.aiLiveDot, { backgroundColor: aiSceneInfo.color }]} />
                  <Text style={[styles.aiLiveTxt, { color: aiSceneInfo.color }]}>
                    {aiSceneInfo.label}
                  </Text>
                </View>
              ) : null}
            </View>
            <Text style={styles.rowSubtitle}>
              Tự chỉnh mượt theo cảnh thoại, nhạc sôi động & bù âm lượng nhỏ
            </Text>
          </View>
          <Switch
            value={settings.audioAiEnabled}
            trackColor={{ false: 'rgba(255,255,255,0.2)', true: '#10B981' }}
            thumbColor="#FFFFFF"
            onValueChange={(next) => {
              Haptics.selectionAsync();
              if (next && !settings.audioEnhanceEnabled) {
                void updateSetting('audioEnhanceEnabled', true);
              }
              void updateSetting('audioAiEnabled', next);
            }}
          />
        </View>

        {settings.audioAiEnabled ? (
          <View style={[styles.aiStrengthRow, !settings.audioEnhanceEnabled && styles.dimmedBlock]}>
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
                      ensureEnabledOnAdjust();
                      void updateSetting('audioAiStrength', item.id);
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
    paddingVertical: 12,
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
    lineHeight: 15.5,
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
  aiStrengthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingBottom: 13,
    paddingTop: 2,
  },
  aiStrengthLabel: {
    color: 'rgba(255,255,255,0.68)',
    fontSize: 12,
    fontWeight: '600',
    marginLeft: 42,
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
