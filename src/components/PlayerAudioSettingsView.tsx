import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { Feather, Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { BouncyButton } from './BouncyButton';
import { COLORS } from '../constants/config';
import {
  AUDIO_AI_STRENGTH_META,
  AUDIO_EFFECT_SLIDERS,
  AUDIO_EQ_BANDS,
  AUDIO_PRESET_META,
  DEFAULT_AUDIO_PROFILES,
  isAudioProfileModified,
} from '../constants/mediaEnhancePresets';
import { useSettings } from '../context/SettingsContext';
import { AudioPresetId, AudioProfile, NativeAudioLiveState } from '../types/models';

interface PlayerAudioSettingsViewProps {
  liveAudioState: NativeAudioLiveState;
  onResetCurrentPreset: () => void;
}

type AudioTabMode = 'effects' | 'eq';

function formatDb(val: number): string {
  const rounded = Math.round(val * 10) / 10;
  if (Math.abs(rounded) < 0.05) return '0 dB';
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(rounded % 1 === 0 ? 0 : 1)} dB`;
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

function getRouteBadge(route: NativeAudioLiveState['route']): { label: string; icon: keyof typeof Ionicons.glyphMap } {
  switch (route) {
    case 'headphones':
      return { label: 'Tai nghe', icon: 'headset-outline' };
    case 'airplay':
      return { label: 'AirPlay', icon: 'tv-outline' };
    default:
      return { label: 'Loa ngoài', icon: 'volume-medium-outline' };
  }
}

interface HorizontalEffectBarProps {
  label: string;
  enLabel: string;
  desc: string;
  value: number;
  defaultValue: number;
  accentColor: string;
  disabledVisual: boolean;
  onChange: (nextVal: number) => void;
  onReset: () => void;
}

function HorizontalEffectBar({
  label,
  enLabel,
  desc,
  value,
  defaultValue,
  accentColor,
  disabledVisual,
  onChange,
  onReset,
}: HorizontalEffectBarProps) {
  const trackWidthRef = useRef(0);
  const trackPageXRef = useRef(0);
  const trackViewRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const lastHapticStepRef = useRef(Math.round(value / 5));
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const updateFromPageX = useCallback((pageX: number) => {
    const w = trackWidthRef.current;
    if (w <= 0) return;
    const rel = Math.max(0, Math.min(1, (pageX - trackPageXRef.current) / w));
    const pct = Math.round(rel * 100);
    const step5 = Math.round(pct / 5);
    if (step5 !== lastHapticStepRef.current) {
      lastHapticStepRef.current = step5;
      void Haptics.selectionAsync().catch(() => {});
    }
    onChangeRef.current(pct);
  }, []);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_e, gs) => Math.abs(gs.dx) > Math.abs(gs.dy) * 0.6,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (evt) => {
          const px = evt.nativeEvent.pageX;
          trackViewRef.current?.measureInWindow((x, _y, width) => {
            if (width > 0) {
              trackPageXRef.current = x;
              trackWidthRef.current = width;
              updateFromPageX(px);
            }
          });
        },
        onPanResponderMove: (evt) => {
          updateFromPageX(evt.nativeEvent.pageX);
        },
      }),
    [updateFromPageX]
  );

  const pctClamped = Math.max(0, Math.min(100, value));
  const showReset = Math.abs(value - defaultValue) >= 1;

  return (
    <View style={[styles.fxCard, disabledVisual && styles.dimmedBlock]}>
      <View style={styles.fxHeader}>
        <View style={{ flex: 1 }}>
          <View style={styles.fxTitleLine}>
            <Text style={styles.fxLabel}>{label}</Text>
            <Text style={styles.fxEnLabel}>{enLabel}</Text>
          </View>
          <Text style={styles.fxDesc} numberOfLines={1}>
            {desc}
          </Text>
        </View>
        <View style={styles.fxMetaRight}>
          {showReset ? (
            <BouncyButton
              style={styles.miniResetBtn}
              onPress={() => {
                Haptics.selectionAsync();
                onReset();
              }}
            >
              <Feather name="rotate-ccw" size={11} color="rgba(255,255,255,0.8)" />
            </BouncyButton>
          ) : null}
          <View
            style={[
              styles.fxValBadge,
              {
                borderColor: `${accentColor}66`,
                backgroundColor: `${accentColor}22`,
              },
            ]}
          >
            <Text style={styles.fxValTxt}>{pctClamped}%</Text>
          </View>
        </View>
      </View>

      <View
        ref={trackViewRef}
        style={styles.fxTrackTouch}
        onLayout={(e) => {
          trackWidthRef.current = e.nativeEvent.layout.width;
          trackViewRef.current?.measureInWindow((x, _y, width) => {
            if (width > 0) {
              trackPageXRef.current = x;
              trackWidthRef.current = width;
            }
          });
        }}
        {...panResponder.panHandlers}
      >
        <View style={styles.fxTrackBg}>
          <View
            style={[
              styles.fxTrackFill,
              {
                width: `${pctClamped}%`,
                backgroundColor: accentColor,
              },
            ]}
          />
        </View>
        <View
          pointerEvents="none"
          style={[
            styles.fxThumb,
            {
              left: `${pctClamped}%`,
              borderColor: accentColor,
            },
          ]}
        />
      </View>
    </View>
  );
}

interface VerticalEqFaderProps {
  freqLabel: string;
  dbValue: number;
  selected: boolean;
  onSelect: () => void;
  onChange: (nextDb: number) => void;
  onDragActiveChange: (dragging: boolean) => void;
}

const FADER_TRACK_HEIGHT = 112;

function VerticalEqFader({
  freqLabel,
  dbValue,
  selected,
  onSelect,
  onChange,
  onDragActiveChange,
}: VerticalEqFaderProps) {
  const trackPageYRef = useRef(0);
  const trackHeightRef = useRef(FADER_TRACK_HEIGHT);
  const trackRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const lastTapRef = useRef(0);
  const lastHalfStepRef = useRef(Math.round(dbValue * 2));
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onDragRef = useRef(onDragActiveChange);
  onDragRef.current = onDragActiveChange;

  const updateFromPageY = useCallback((pageY: number) => {
    const h = trackHeightRef.current;
    if (h <= 0) return;
    const ratioTop = Math.max(0, Math.min(1, (pageY - trackPageYRef.current) / h));
    // top = +12 dB, middle = 0 dB, bottom = -12 dB
    const rawDb = (0.5 - ratioTop) * 24;
    const snapped = Math.max(-12, Math.min(12, Math.round(rawDb * 2) / 2));
    const halfStep = Math.round(snapped * 2);
    if (halfStep !== lastHalfStepRef.current) {
      lastHalfStepRef.current = halfStep;
      if (snapped === 0 || Math.abs(halfStep) % 4 === 0) {
        void Haptics.selectionAsync().catch(() => {});
      }
    }
    onChangeRef.current(snapped);
  }, []);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (evt) => {
          onSelectRef.current();
          onDragRef.current(true);
          const now = Date.now();
          if (now - lastTapRef.current < 280) {
            lastTapRef.current = 0;
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
            onChangeRef.current(0);
            return;
          }
          lastTapRef.current = now;
          const py = evt.nativeEvent.pageY;
          trackRef.current?.measureInWindow((_x, y, _w, height) => {
            if (height > 0) {
              trackPageYRef.current = y;
              trackHeightRef.current = height;
              updateFromPageY(py);
            }
          });
        },
        onPanResponderMove: (evt) => {
          updateFromPageY(evt.nativeEvent.pageY);
        },
        onPanResponderRelease: () => {
          onDragRef.current(false);
        },
        onPanResponderTerminate: () => {
          onDragRef.current(false);
        },
      }),
    [updateFromPageY]
  );

  // Normalized 0..1 from top (+12 -> 0, 0 -> 0.5, -12 -> 1)
  const normTop = (12 - dbValue) / 24;
  const thumbTopPx = Math.max(0, Math.min(FADER_TRACK_HEIGHT, normTop * FADER_TRACK_HEIGHT));
  const halfH = FADER_TRACK_HEIGHT / 2;
  const fillTop = dbValue >= 0 ? thumbTopPx : halfH;
  const fillHeight = Math.abs(thumbTopPx - halfH);

  return (
    <View style={[styles.eqCol, selected && styles.eqColSelected]}>
      <Text style={[styles.eqDbSmall, selected && styles.eqDbSmallSelected]}>
        {dbValue > 0 ? `+${dbValue % 1 === 0 ? dbValue.toFixed(0) : dbValue.toFixed(1)}` : dbValue % 1 === 0 ? dbValue.toFixed(0) : dbValue.toFixed(1)}
      </Text>

      <View
        ref={trackRef}
        style={styles.eqTrackTouch}
        onLayout={(e) => {
          trackHeightRef.current = e.nativeEvent.layout.height;
          trackRef.current?.measureInWindow((_x, y, _w, height) => {
            if (height > 0) {
              trackPageYRef.current = y;
              trackHeightRef.current = height;
            }
          });
        }}
        {...panResponder.panHandlers}
      >
        <View style={styles.eqTrackRail} />
        <View style={styles.eqZeroTick} />
        {fillHeight > 0.5 ? (
          <View
            pointerEvents="none"
            style={[
              styles.eqTrackFill,
              {
                top: fillTop,
                height: fillHeight,
                backgroundColor: selected ? '#FF3B4E' : COLORS.accent,
              },
            ]}
          />
        ) : null}
        <View
          pointerEvents="none"
          style={[
            styles.eqThumb,
            { top: thumbTopPx - 7 },
            selected && styles.eqThumbSelected,
          ]}
        />
      </View>

      <Pressable onPress={onSelect} hitSlop={6}>
        <Text style={[styles.eqFreqLabel, selected && styles.eqFreqLabelSelected]} numberOfLines={1}>
          {freqLabel}
        </Text>
      </Pressable>
    </View>
  );
}

export function PlayerAudioSettingsView({
  liveAudioState,
  onResetCurrentPreset,
}: PlayerAudioSettingsViewProps) {
  const {
    settings,
    updateSetting,
    updateAudioEffectParam,
    updateAudioEqBand,
  } = useSettings();

  const [tab, setTab] = useState<AudioTabMode>('effects');
  const [selectedBandIdx, setSelectedBandIdx] = useState<number>(0);
  const [eqDragging, setEqDragging] = useState(false);

  const activePresetId: AudioPresetId = settings.audioPreset || 'tiktok';
  const activeProfile: AudioProfile =
    settings.audioProfiles?.[activePresetId] ?? DEFAULT_AUDIO_PROFILES[activePresetId];
  const presetDefaultProfile: AudioProfile = DEFAULT_AUDIO_PROFILES[activePresetId];
  const presetMeta =
    AUDIO_PRESET_META.find((p) => p.id === activePresetId) ?? AUDIO_PRESET_META[1];
  const isModified = isAudioProfileModified(activePresetId, activeProfile);

  const routeInfo = getRouteBadge(liveAudioState.route);
  const aiSceneInfo = getAiSceneBadge(liveAudioState.aiScene);
  const activeBandMeta = AUDIO_EQ_BANDS[selectedBandIdx] ?? AUDIO_EQ_BANDS[0];

  const ensureEnabledOnAdjust = useCallback(() => {
    if (!settings.audioEnhanceEnabled) {
      void updateSetting('audioEnhanceEnabled', true);
    }
  }, [settings.audioEnhanceEnabled, updateSetting]);

  return (
    <ScrollView
      style={styles.scrollBleed}
      scrollEnabled={!eqDragging}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.scrollContent}
    >
      {/* Top Status + Master Switch + AI Auto-Balance Card */}
      <View style={styles.insetGroup}>
        <View style={styles.topSwitchRow}>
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
            <Text style={styles.rowSubtitle} numberOfLines={1}>
              {!settings.audioEnhanceEnabled
                ? 'Đang phát âm thanh gốc của phim'
                : liveAudioState.engineMode === 'hls_preparing'
                  ? 'Đang đồng bộ bộ xử lý âm thanh...'
                  : liveAudioState.route === 'airplay'
                    ? 'Đang truyền phát AirPlay (giữ nguyên âm thanh TV)'
                    : settings.audioAiEnabled
                      ? `AI đang tối ưu: ${aiSceneInfo.label}`
                      : `Đang áp dụng: ${presetMeta.label}`}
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

        {/* AI Auto-Balance Row */}
        <View style={[styles.aiRow, !settings.audioEnhanceEnabled && styles.dimmedBlock]}>
          <View style={[styles.iosBadge, { backgroundColor: '#10B981' }]}>
            <Ionicons name="sparkles" size={15} color="#FFFFFF" />
          </View>
          <View style={styles.rowTextCol}>
            <View style={styles.titlePillRow}>
              <Text style={styles.rowTitle}>AI Tự cân bằng</Text>
              {settings.audioEnhanceEnabled && settings.audioAiEnabled ? (
                <View style={[styles.aiLiveBadge, { borderColor: `${aiSceneInfo.color}66`, backgroundColor: `${aiSceneInfo.color}20` }]}>
                  <View style={[styles.aiLiveDot, { backgroundColor: aiSceneInfo.color }]} />
                  <Text style={[styles.aiLiveTxt, { color: aiSceneInfo.color }]}>{aiSceneInfo.label}</Text>
                </View>
              ) : null}
            </View>
            <Text style={styles.rowSubtitle} numberOfLines={1}>
              Tự chỉnh mượt theo cảnh thoại, nhạc & bù âm nhỏ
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

      {/* Preset Horizontal Strip + Reset */}
      <View style={styles.presetBlock}>
        <View style={styles.presetHeaderRow}>
          <Text style={styles.presetSectionLabel}>CHẾ ĐỘ ÂM THANH</Text>
          {isModified ? (
            <BouncyButton
              style={styles.presetResetBtn}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onResetCurrentPreset();
              }}
            >
              <Feather name="rotate-ccw" size={11} color="#FFFFFF" />
              <Text style={styles.presetResetTxt}>Đặt lại chế độ</Text>
            </BouncyButton>
          ) : null}
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.presetChipsScroll}
        >
          {AUDIO_PRESET_META.map((preset) => {
            const selected = activePresetId === preset.id;
            return (
              <BouncyButton
                key={preset.id}
                bounciness="gentle"
                style={[styles.presetChip, selected && styles.presetChipActive]}
                onPress={() => {
                  Haptics.selectionAsync();
                  ensureEnabledOnAdjust();
                  void updateSetting('audioPreset', preset.id);
                }}
              >
                <Text style={[styles.presetChipTxt, selected && styles.presetChipTxtActive]}>
                  {preset.label}
                </Text>
              </BouncyButton>
            );
          })}
        </ScrollView>
        <Text style={styles.presetDescTxt}>{presetMeta.desc}</Text>
      </View>

      {/* 2-Tab Switcher: Hiệu ứng (5) | EQ 9 dải */}
      <View style={styles.tabSegmentWrap}>
        <BouncyButton
          bounciness="gentle"
          style={[styles.tabSegBtn, tab === 'effects' && styles.tabSegBtnActive]}
          onPress={() => {
            Haptics.selectionAsync();
            setTab('effects');
          }}
        >
          <Ionicons
            name="options-outline"
            size={14}
            color={tab === 'effects' ? '#FFFFFF' : 'rgba(255,255,255,0.58)'}
          />
          <Text style={[styles.tabSegTxt, tab === 'effects' && styles.tabSegTxtActive]}>
            Hiệu ứng (5)
          </Text>
        </BouncyButton>

        <BouncyButton
          bounciness="gentle"
          style={[styles.tabSegBtn, tab === 'eq' && styles.tabSegBtnActive]}
          onPress={() => {
            Haptics.selectionAsync();
            setTab('eq');
          }}
        >
          <Ionicons
            name="stats-chart-outline"
            size={14}
            color={tab === 'eq' ? '#FFFFFF' : 'rgba(255,255,255,0.58)'}
          />
          <Text style={[styles.tabSegTxt, tab === 'eq' && styles.tabSegTxtActive]}>
            EQ 9 dải
          </Text>
        </BouncyButton>
      </View>

      {/* Tab Content */}
      {tab === 'effects' ? (
        <View style={styles.effectsList}>
          {AUDIO_EFFECT_SLIDERS.map((item) => (
            <HorizontalEffectBar
              key={item.key}
              label={item.label}
              enLabel={item.enLabel}
              desc={item.desc}
              value={activeProfile[item.key]}
              defaultValue={presetDefaultProfile[item.key]}
              accentColor={item.accentColor}
              disabledVisual={!settings.audioEnhanceEnabled}
              onChange={(nextVal) => {
                ensureEnabledOnAdjust();
                updateAudioEffectParam(activePresetId, item.key, nextVal);
              }}
              onReset={() => {
                updateAudioEffectParam(activePresetId, item.key, presetDefaultProfile[item.key]);
              }}
            />
          ))}
        </View>
      ) : (
        <View style={[styles.eqPanel, !settings.audioEnhanceEnabled && styles.dimmedBlock]}>
          {/* FxSound-style Tooltip Box matching images 2-10 */}
          <View style={styles.eqTooltipCard}>
            <View style={styles.eqTooltipTopRow}>
              <Text style={styles.eqTooltipTitle}>
                {activeBandMeta.freqLabel} · {activeBandMeta.shortTitle}
              </Text>
              <View style={styles.eqTooltipDbPill}>
                <Text style={styles.eqTooltipDbTxt}>
                  {formatDb(activeProfile.eq[activeBandMeta.index])}
                </Text>
              </View>
            </View>
            <Text style={styles.eqTooltipDesc}>{activeBandMeta.tooltip}</Text>
          </View>

          {/* 9 Vertical Faders */}
          <View style={styles.eqFadersBox}>
            <View style={styles.eqScaleLabels}>
              <Text style={styles.eqScaleTxt}>+12</Text>
              <Text style={styles.eqScaleTxt}>0dB</Text>
              <Text style={styles.eqScaleTxt}>-12</Text>
            </View>
            <View style={styles.eqFadersRow}>
              {AUDIO_EQ_BANDS.map((band) => (
                <VerticalEqFader
                  key={band.index}
                  freqLabel={band.freqLabel}
                  dbValue={activeProfile.eq[band.index]}
                  selected={selectedBandIdx === band.index}
                  onSelect={() => setSelectedBandIdx(band.index)}
                  onChange={(nextDb) => {
                    ensureEnabledOnAdjust();
                    updateAudioEqBand(activePresetId, band.index, nextDb);
                  }}
                  onDragActiveChange={setEqDragging}
                />
              ))}
            </View>
          </View>
          <Text style={styles.eqHintTxt}>
            Kéo lên/xuống để chỉnh từng dải tần · Chạm đúp thanh để đưa về 0 dB
          </Text>
        </View>
      )}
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
    paddingTop: 4,
    paddingBottom: 14,
    gap: 10,
  },
  insetGroup: {
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    overflow: 'hidden',
  },
  topSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 13,
    paddingVertical: 10,
  },
  aiRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255,255,255,0.1)',
    marginLeft: 52,
  },
  iosBadge: {
    width: 28,
    height: 28,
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
    color: 'rgba(255,255,255,0.56)',
    fontSize: 11,
    marginTop: 1.5,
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
    paddingHorizontal: 13,
    paddingBottom: 10,
    paddingTop: 2,
  },
  aiStrengthLabel: {
    color: 'rgba(255,255,255,0.68)',
    fontSize: 11.5,
    fontWeight: '600',
    marginLeft: 39,
  },
  aiStrengthPills: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  strengthPill: {
    paddingHorizontal: 11,
    paddingVertical: 4.5,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  strengthPillActive: {
    backgroundColor: '#10B981',
  },
  strengthPillTxt: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: 11,
    fontWeight: '700',
  },
  strengthPillTxtActive: {
    color: '#052E16',
    fontWeight: '800',
  },
  dimmedBlock: {
    opacity: 0.62,
  },
  presetBlock: {
    gap: 6,
  },
  presetHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
  },
  presetSectionLabel: {
    color: 'rgba(255,255,255,0.48)',
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  presetResetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: 99,
    backgroundColor: 'rgba(229, 9, 20, 0.25)',
    borderWidth: 1,
    borderColor: 'rgba(229, 9, 20, 0.5)',
  },
  presetResetTxt: {
    color: '#FFFFFF',
    fontSize: 10.5,
    fontWeight: '700',
  },
  presetChipsScroll: {
    gap: 7,
    paddingRight: 4,
  },
  presetChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  presetChipActive: {
    backgroundColor: 'rgba(229, 9, 20, 0.26)',
    borderColor: 'rgba(255, 59, 78, 0.72)',
  },
  presetChipTxt: {
    color: 'rgba(255,255,255,0.74)',
    fontSize: 12,
    fontWeight: '700',
  },
  presetChipTxtActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  presetDescTxt: {
    color: 'rgba(255,255,255,0.52)',
    fontSize: 11,
    paddingHorizontal: 4,
  },
  tabSegmentWrap: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.08)',
    gap: 4,
  },
  tabSegBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 7.5,
    borderRadius: 13,
  },
  tabSegBtnActive: {
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  tabSegTxt: {
    color: 'rgba(255,255,255,0.6)',
    fontSize: 12.5,
    fontWeight: '700',
  },
  tabSegTxtActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  effectsList: {
    gap: 8,
  },
  fxCard: {
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.065)',
    paddingHorizontal: 13,
    paddingTop: 9,
    paddingBottom: 8,
  },
  fxHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  fxTitleLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  fxLabel: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  fxEnLabel: {
    color: 'rgba(255,255,255,0.42)',
    fontSize: 10.5,
    fontWeight: '600',
  },
  fxDesc: {
    color: 'rgba(255,255,255,0.52)',
    fontSize: 10.5,
    marginTop: 1,
  },
  fxMetaRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  miniResetBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.09)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fxValBadge: {
    minWidth: 44,
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 99,
    borderWidth: 1,
  },
  fxValTxt: {
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  fxTrackTouch: {
    height: 28,
    justifyContent: 'center',
    marginTop: 4,
    position: 'relative',
  },
  fxTrackBg: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.14)',
    overflow: 'hidden',
  },
  fxTrackFill: {
    height: 6,
    borderRadius: 3,
  },
  fxThumb: {
    position: 'absolute',
    width: 16,
    height: 16,
    borderRadius: 8,
    marginLeft: -8,
    backgroundColor: '#FFFFFF',
    borderWidth: 2.5,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.45,
    shadowRadius: 3,
  },
  eqPanel: {
    gap: 8,
  },
  eqTooltipCard: {
    borderRadius: 16,
    backgroundColor: 'rgba(6, 9, 16, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 4,
  },
  eqTooltipTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  eqTooltipTitle: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '800',
  },
  eqTooltipDbPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 99,
    backgroundColor: 'rgba(229, 9, 20, 0.25)',
    borderWidth: 1,
    borderColor: 'rgba(255, 59, 78, 0.5)',
  },
  eqTooltipDbTxt: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  eqTooltipDesc: {
    color: 'rgba(255,255,255,0.78)',
    fontSize: 11.5,
    lineHeight: 16,
  },
  eqFadersBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.06)',
    paddingHorizontal: 8,
    paddingVertical: 10,
    gap: 4,
  },
  eqScaleLabels: {
    height: FADER_TRACK_HEIGHT,
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    paddingRight: 2,
  },
  eqScaleTxt: {
    color: 'rgba(255,255,255,0.34)',
    fontSize: 9,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  eqFadersRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  eqCol: {
    flex: 1,
    alignItems: 'center',
    borderRadius: 10,
    paddingVertical: 2,
  },
  eqColSelected: {
    backgroundColor: 'rgba(255,255,255,0.07)',
  },
  eqDbSmall: {
    color: 'rgba(255,255,255,0.52)',
    fontSize: 9.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    marginBottom: 4,
  },
  eqDbSmallSelected: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  eqTrackTouch: {
    width: '100%',
    height: FADER_TRACK_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  eqTrackRail: {
    width: 4,
    height: FADER_TRACK_HEIGHT,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  eqZeroTick: {
    position: 'absolute',
    top: FADER_TRACK_HEIGHT / 2 - 0.75,
    width: 14,
    height: 1.5,
    borderRadius: 1,
    backgroundColor: 'rgba(255,255,255,0.34)',
  },
  eqTrackFill: {
    position: 'absolute',
    width: 4,
    borderRadius: 2,
  },
  eqThumb: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: COLORS.accent,
  },
  eqThumbSelected: {
    width: 16,
    height: 16,
    borderRadius: 8,
    marginTop: -1,
    borderColor: '#FF3B4E',
  },
  eqFreqLabel: {
    color: 'rgba(255,255,255,0.52)',
    fontSize: 9.5,
    fontWeight: '700',
    marginTop: 5,
  },
  eqFreqLabelSelected: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  eqHintTxt: {
    color: 'rgba(255,255,255,0.42)',
    fontSize: 10.5,
    textAlign: 'center',
  },
});
