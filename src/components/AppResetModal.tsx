import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { COLORS } from '../constants/config';
import { useSettings } from '../context/SettingsContext';
import {
  AppResetFinalResult,
  AppResetLogEntry,
  AppResetMode,
  runAppResetFlow,
} from '../services/appResetService';
import { formatBytes } from '../services/downloadService';
import { BouncyButton } from './BouncyButton';
import { GlassSurface, WaterDropPopupView } from './GlassSurface';

export interface AppResetModalProps {
  visible: boolean;
  offlineCount: number;
  offlineBytes: number;
  accountName?: string;
  onClose: () => void;
  onResetCompleted?: (result: AppResetFinalResult) => void;
}

interface ResetOptionMeta {
  mode: AppResetMode;
  badgeText: string;
  title: string;
  subtitle: string;
  confirmWarning: string;
  confirmActionLabel: string;
  accentColor: string;
  gradient: [string, string];
}

const RESET_OPTIONS: ResetOptionMeta[] = [
  {
    mode: 'full_reset',
    badgeText: 'Lựa chọn 1',
    title: 'Đặt lại toàn bộ',
    subtitle: 'Xoá sạch bộ nhớ đệm, phim ngoại tuyến và đưa cài đặt về mặc định.',
    confirmWarning:
      'Bộ nhớ đệm, tuỳ chỉnh cá nhân và toàn bộ phim ngoại tuyến sẽ bị xoá vĩnh viễn. Tài khoản đăng nhập vẫn được giữ nguyên.',
    confirmActionLabel: 'Đặt lại toàn bộ',
    accentColor: '#FF453A',
    gradient: ['#FF5E57', '#D92638'],
  },
  {
    mode: 'keep_offline',
    badgeText: 'Lựa chọn 2 · Khuyên dùng',
    title: 'Đặt lại & Giữ phim ngoại tuyến',
    subtitle: 'Dọn bộ nhớ đệm, khôi phục cài đặt; giữ phim đã tải và cập nhật lại phụ đề mới.',
    confirmWarning:
      'Bộ nhớ đệm và tuỳ chỉnh sẽ về mặc định. Phim ngoại tuyến được giữ nguyên và tự động tải lại phụ đề mới nhất.',
    confirmActionLabel: 'Đặt lại ngay',
    accentColor: '#0A84FF',
    gradient: ['#38BDF8', '#0A84FF'],
  },
  {
    mode: 'subtitles_only',
    badgeText: 'Lựa chọn 3',
    title: 'Làm mới phụ đề ngoại tuyến',
    subtitle: 'Giữ nguyên phim và cài đặt; xoá đệm phụ đề cũ rồi đồng bộ lại bản mới nhất.',
    confirmWarning:
      'Toàn bộ đệm phụ đề và thuyết minh cũ sẽ được xoá sạch, sau đó tự động cập nhật phụ đề mới cho từng tập phim.',
    confirmActionLabel: 'Làm mới ngay',
    accentColor: '#30D158',
    gradient: ['#34D399', '#16A34A'],
  },
];

function getOptionIconName(mode: AppResetMode): keyof typeof Ionicons.glyphMap {
  if (mode === 'full_reset') return 'trash-bin';
  if (mode === 'keep_offline') return 'sync-circle';
  return 'chatbox-ellipses';
}

function getToneVisual(tone: AppResetLogEntry['tone']): {
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  bg: string;
} {
  switch (tone) {
    case 'cleaned':
      return {
        icon: 'sparkles',
        color: '#38BDF8',
        bg: 'rgba(56, 189, 248, 0.18)',
      };
    case 'updated':
      return {
        icon: 'cloud-done',
        color: '#30D158',
        bg: 'rgba(48, 209, 88, 0.18)',
      };
    case 'restored':
      return {
        icon: 'options',
        color: '#BF5AF2',
        bg: 'rgba(191, 90, 242, 0.18)',
      };
    case 'preserved':
    default:
      return {
        icon: 'shield-checkmark',
        color: '#FBBF24',
        bg: 'rgba(251, 191, 36, 0.18)',
      };
  }
}

export function AppResetModal({
  visible,
  offlineCount,
  offlineBytes,
  accountName,
  onClose,
  onResetCompleted,
}: AppResetModalProps) {
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const { resetAllSettings } = useSettings();

  const [selectedMode, setSelectedMode] = useState<AppResetMode>('keep_offline');
  const [step, setStep] = useState<'select' | 'confirm' | 'running' | 'done'>('select');
  const [displayPercent, setDisplayPercent] = useState(0);
  const [stageLabel, setStageLabel] = useState('');
  const [liveEntries, setLiveEntries] = useState<AppResetLogEntry[]>([]);
  const [finalResult, setFinalResult] = useState<AppResetFinalResult | null>(null);

  const progressAnim = useRef(new Animated.Value(0)).current;
  const spinAnim = useRef(new Animated.Value(0)).current;
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const doneScaleAnim = useRef(new Animated.Value(0.8)).current;

  useEffect(() => {
    if (visible) {
      setStep('select');
      setSelectedMode('keep_offline');
      setDisplayPercent(0);
      setStageLabel('');
      setLiveEntries([]);
      setFinalResult(null);
      progressAnim.setValue(0);
    }
  }, [visible, progressAnim]);

  useEffect(() => {
    const id = progressAnim.addListener(({ value }) => {
      setDisplayPercent(Math.max(0, Math.min(100, Math.round(value))));
    });
    return () => {
      progressAnim.removeListener(id);
    };
  }, [progressAnim]);

  useEffect(() => {
    if (step !== 'running') {
      spinAnim.stopAnimation();
      pulseAnim.stopAnimation();
      spinAnim.setValue(0);
      pulseAnim.setValue(1);
      return;
    }
    const spinLoop = Animated.loop(
      Animated.timing(spinAnim, {
        toValue: 1,
        duration: 1800,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    const pulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1.08,
          duration: 650,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 0.96,
          duration: 650,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );
    spinLoop.start();
    pulseLoop.start();
    return () => {
      spinLoop.stop();
      pulseLoop.stop();
    };
  }, [step, spinAnim, pulseAnim]);

  if (!visible) return null;

  const cardWidth = Math.min(430, Math.max(310, winWidth - 28));
  const maxBodyHeight = Math.max(360, Math.min(620, winHeight - 150));
  const activeMeta =
    RESET_OPTIONS.find((opt) => opt.mode === selectedMode) || RESET_OPTIONS[1];

  const animateProgressTo = (targetPct: number, durationMs = 260) => {
    Animated.timing(progressAnim, {
      toValue: Math.max(0, Math.min(100, targetPct)),
      duration: durationMs,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  };

  const handleStartExecution = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setStep('running');
    setLiveEntries([]);
    setFinalResult(null);
    progressAnim.setValue(0);
    setDisplayPercent(0);
    setStageLabel('Đang khởi tạo...');

    try {
      const res = await runAppResetFlow({
        mode: selectedMode,
        resetAllSettings,
        onProgress: (snap) => {
          setStageLabel(snap.stageLabel);
          setLiveEntries(snap.entries);
          animateProgressTo(snap.percent, snap.percent >= 100 ? 320 : 240);
        },
      });

      animateProgressTo(100, 260);
      setLiveEntries(res.entries);
      setFinalResult(res);
      doneScaleAnim.setValue(0.76);
      setTimeout(() => {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setStep('done');
        Animated.spring(doneScaleAnim, {
          toValue: 1,
          stiffness: 230,
          damping: 14,
          mass: 0.9,
          useNativeDriver: true,
        }).start();
        onResetCompleted?.(res);
      }, 280);
    } catch {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setStep('select');
    }
  };

  const spinInterpolated = spinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  const progressWidthPct = progressAnim.interpolate({
    inputRange: [0, 100],
    outputRange: ['0%', '100%'],
  });

  const canDismissBackdrop = step === 'select' || step === 'confirm' || step === 'done';

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => {
        if (canDismissBackdrop) onClose();
      }}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={styles.backdropDismissLayer}
          onPress={() => {
            if (canDismissBackdrop) {
              Haptics.selectionAsync();
              onClose();
            }
          }}
        />

        <WaterDropPopupView visible={visible} style={{ width: cardWidth }}>
          <GlassSurface variant="liquid" radius={36} intensity={46} style={styles.cardShell}>
            {/* Header */}
            <View style={styles.headerRow}>
              <View style={[styles.headerBadge, { backgroundColor: activeMeta.accentColor }]}>
                <Ionicons
                  name={step === 'done' ? 'checkmark-done' : 'sparkles'}
                  size={17}
                  color="#FFFFFF"
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.headerTitle}>Đặt lại ứng dụng</Text>
                <Text style={styles.headerSub}>
                  {step === 'running'
                    ? 'Đang làm sạch dữ liệu tạm...'
                    : step === 'done'
                      ? 'Hoàn tất tối ưu'
                      : 'Dọn bộ nhớ đệm • Giữ nguyên đăng nhập'}
                </Text>
              </View>
              {canDismissBackdrop ? (
                <BouncyButton
                  style={styles.closeIconBtn}
                  onPress={() => {
                    Haptics.selectionAsync();
                    onClose();
                  }}
                >
                  <Ionicons name="close" size={18} color="rgba(255,255,255,0.78)" />
                </BouncyButton>
              ) : null}
            </View>

            <ScrollView
              style={[styles.bodyScroll, { maxHeight: maxBodyHeight }]}
              contentContainerStyle={styles.bodyScrollContent}
              showsVerticalScrollIndicator={false}
            >
              {/* Compact Account Preservation Pill */}
              {step === 'select' || step === 'confirm' ? (
                <View style={styles.safeAccountBanner}>
                  <Ionicons name="shield-checkmark" size={15} color="#30D158" />
                  <Text style={styles.safeAccountText} numberOfLines={1}>
                    Giữ nguyên tài khoản{accountName ? ` (${accountName})` : ''} • Không cần đăng nhập lại
                  </Text>
                </View>
              ) : null}

              {/* STEP 1: Select 1 of 3 modes */}
              {step === 'select' ? (
                <>
                  <View style={styles.optionList}>
                    {RESET_OPTIONS.map((opt) => {
                      const active = selectedMode === opt.mode;
                      const iconName = getOptionIconName(opt.mode);
                      return (
                        <BouncyButton
                          key={opt.mode}
                          bounciness="gentle"
                          pressScale={0.96}
                          activeOpacity={0.92}
                          style={[
                            styles.optionCard,
                            active
                              ? {
                                  backgroundColor: 'rgba(255, 255, 255, 0.13)',
                                  shadowColor: opt.accentColor,
                                  shadowOffset: { width: 0, height: 8 },
                                  shadowOpacity: 0.34,
                                  shadowRadius: 16,
                                  elevation: 10,
                                }
                              : null,
                          ]}
                          onPress={() => {
                            Haptics.selectionAsync();
                            setSelectedMode(opt.mode);
                          }}
                        >
                          <View style={styles.optionTopRow}>
                            <View
                              style={[
                                styles.optionIconCircle,
                                {
                                  backgroundColor: active
                                    ? opt.accentColor
                                    : 'rgba(255,255,255,0.1)',
                                },
                              ]}
                            >
                              <Ionicons
                                name={iconName}
                                size={17}
                                color={active ? '#FFFFFF' : opt.accentColor}
                              />
                            </View>
                            <View style={{ flex: 1 }}>
                              <Text
                                style={[
                                  styles.optionBadgeLabel,
                                  { color: active ? opt.accentColor : 'rgba(255,255,255,0.52)' },
                                ]}
                              >
                                {opt.badgeText}
                              </Text>
                              <Text style={styles.optionTitle}>{opt.title}</Text>
                            </View>
                            <View
                              style={[
                                styles.radioDotWrap,
                                {
                                  backgroundColor: active
                                    ? opt.accentColor
                                    : 'rgba(255, 255, 255, 0.12)',
                                },
                              ]}
                            >
                              {active ? (
                                <Ionicons name="checkmark" size={12} color="#FFFFFF" />
                              ) : null}
                            </View>
                          </View>
                          <Text style={styles.optionDesc}>{opt.subtitle}</Text>
                        </BouncyButton>
                      );
                    })}
                  </View>

                  {offlineCount > 0 ? (
                    <View style={styles.offlineInfoHint}>
                      <Ionicons name="film-outline" size={14} color="#93C5FD" />
                      <Text style={styles.offlineInfoHintTxt}>
                        Đang lưu {offlineCount} phim ngoại tuyến ({formatBytes(offlineBytes)})
                      </Text>
                    </View>
                  ) : null}

                  <View style={styles.footerBtnRow}>
                    <BouncyButton
                      style={styles.secondaryBtn}
                      onPress={() => {
                        Haptics.selectionAsync();
                        onClose();
                      }}
                    >
                      <Text style={styles.secondaryBtnTxt}>Đóng</Text>
                    </BouncyButton>

                    <BouncyButton
                      style={styles.primaryBtnWrap}
                      onPress={() => {
                        Haptics.selectionAsync();
                        setStep('confirm');
                      }}
                    >
                      <LinearGradient
                        colors={activeMeta.gradient}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={styles.primaryBtnGradient}
                      >
                        <Text style={styles.primaryBtnTxt}>Tiếp tục</Text>
                        <Ionicons name="arrow-forward" size={16} color="#FFFFFF" />
                      </LinearGradient>
                    </BouncyButton>
                  </View>
                </>
              ) : null}

              {/* STEP 2: Confirmation */}
              {step === 'confirm' ? (
                <View style={styles.confirmBox}>
                  <View
                    style={[
                      styles.confirmIconHero,
                      { backgroundColor: `${activeMeta.accentColor}26` },
                    ]}
                  >
                    <Ionicons
                      name={getOptionIconName(activeMeta.mode)}
                      size={28}
                      color={activeMeta.accentColor}
                    />
                  </View>
                  <Text style={styles.confirmHeadline}>{activeMeta.title}</Text>
                  <Text style={styles.confirmBodyText}>{activeMeta.confirmWarning}</Text>

                  <View style={styles.footerBtnRow}>
                    <BouncyButton
                      style={styles.secondaryBtn}
                      onPress={() => {
                        Haptics.selectionAsync();
                        setStep('select');
                      }}
                    >
                      <Text style={styles.secondaryBtnTxt}>Quay lại</Text>
                    </BouncyButton>

                    <BouncyButton
                      style={styles.primaryBtnWrap}
                      onPress={() => void handleStartExecution()}
                    >
                      <LinearGradient
                        colors={activeMeta.gradient}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={styles.primaryBtnGradient}
                      >
                        <Ionicons name="flash" size={15} color="#FFFFFF" />
                        <Text style={styles.primaryBtnTxt}>{activeMeta.confirmActionLabel}</Text>
                      </LinearGradient>
                    </BouncyButton>
                  </View>
                </View>
              ) : null}

              {/* STEP 3: Animated Progress + Live Deleted Items Log */}
              {step === 'running' ? (
                <View style={styles.runningWrap}>
                  <View style={styles.orbCenterWrap}>
                    <Animated.View
                      style={[
                        styles.orbOuterRing,
                        {
                          borderColor: `${activeMeta.accentColor}66`,
                          transform: [{ scale: pulseAnim }, { rotate: spinInterpolated }],
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.orbOrbitDot,
                          { backgroundColor: activeMeta.accentColor },
                        ]}
                      />
                    </Animated.View>
                    <View style={styles.orbPercentCore}>
                      <Text style={styles.percentNumberTxt}>{displayPercent}%</Text>
                      <Text style={styles.percentSubCaption}>ĐANG XỬ LÝ</Text>
                    </View>
                  </View>

                  <Text style={styles.stageStatusTxt} numberOfLines={2}>
                    {stageLabel}
                  </Text>

                  <View style={styles.progressTrack}>
                    <Animated.View style={[styles.progressFillWrap, { width: progressWidthPct }]}>
                      <LinearGradient
                        colors={activeMeta.gradient}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={styles.progressFillGradient}
                      />
                    </Animated.View>
                  </View>

                  {liveEntries.length > 0 ? (
                    <View style={styles.logSection}>
                      <Text style={styles.logSectionTitle}>ĐÃ XỬ LÝ</Text>
                      {liveEntries.map((item) => {
                        const vis = getToneVisual(item.tone);
                        return (
                          <View key={item.id} style={styles.logRow}>
                            <View style={[styles.logIconCircle, { backgroundColor: vis.bg }]}>
                              <Ionicons name={vis.icon} size={14} color={vis.color} />
                            </View>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.logRowLabel}>{item.label}</Text>
                              <Text style={styles.logRowDetail}>{item.detail}</Text>
                            </View>
                            <Ionicons name="checkmark-circle" size={16} color="#30D158" />
                          </View>
                        );
                      })}
                    </View>
                  ) : null}
                </View>
              ) : null}

              {/* STEP 4: Completed Summary */}
              {step === 'done' && finalResult ? (
                <View style={styles.doneWrap}>
                  <Animated.View
                    style={[
                      styles.doneHeroBadge,
                      { transform: [{ scale: doneScaleAnim }] },
                    ]}
                  >
                    <LinearGradient
                      colors={['#34D399', '#10B981']}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={styles.doneHeroGradient}
                    >
                      <Ionicons name="checkmark" size={30} color="#FFFFFF" />
                    </LinearGradient>
                  </Animated.View>

                  <Text style={styles.doneHeadline}>Hoàn tất 100%</Text>
                  <Text style={styles.doneSubtext}>
                    {finalResult.totalFreedBytes > 0
                      ? `Đã giải phóng ${
                          finalResult.totalFreedBytes < 1024 * 100
                            ? `${Math.max(1, Math.round(finalResult.totalFreedBytes / 1024))} KB`
                            : formatBytes(finalResult.totalFreedBytes)
                        } dung lượng tạm.`
                      : 'Bộ nhớ đệm đã được làm sạch.'}
                  </Text>

                  <View style={styles.logSection}>
                    <Text style={styles.logSectionTitle}>CHI TIẾT ĐÃ THỰC HIỆN</Text>
                    {finalResult.entries.map((item) => {
                      const vis = getToneVisual(item.tone);
                      return (
                        <View key={item.id} style={styles.logRow}>
                          <View style={[styles.logIconCircle, { backgroundColor: vis.bg }]}>
                            <Ionicons name={vis.icon} size={15} color={vis.color} />
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.logRowLabel}>{item.label}</Text>
                            <Text style={styles.logRowDetail}>{item.detail}</Text>
                          </View>
                          <Ionicons name="checkmark-circle" size={17} color="#30D158" />
                        </View>
                      );
                    })}
                  </View>

                  <BouncyButton
                    style={styles.doneFinishBtnWrap}
                    onPress={() => {
                      Haptics.selectionAsync();
                      onClose();
                    }}
                  >
                    <LinearGradient
                      colors={['#38BDF8', '#0A84FF']}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={styles.primaryBtnGradient}
                    >
                      <Ionicons name="checkmark-done" size={17} color="#FFFFFF" />
                      <Text style={styles.primaryBtnTxt}>Hoàn tất</Text>
                    </LinearGradient>
                  </BouncyButton>
                </View>
              ) : null}
            </ScrollView>
          </GlassSurface>
        </WaterDropPopupView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(4, 6, 12, 0.76)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  backdropDismissLayer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  cardShell: {
    width: '100%',
    paddingTop: 18,
    paddingBottom: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 20,
    paddingBottom: 12,
  },
  headerBadge: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  headerSub: {
    color: COLORS.muted,
    fontSize: 12,
    marginTop: 2,
  },
  closeIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bodyScroll: {
    width: '100%',
    overflow: 'visible',
  },
  bodyScrollContent: {
    paddingHorizontal: 20,
    paddingTop: 6,
    paddingBottom: 8,
    gap: 12,
  },
  safeAccountBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 16,
    backgroundColor: 'rgba(48, 209, 88, 0.12)',
  },
  safeAccountText: {
    flex: 1,
    color: '#D8FFE2',
    fontSize: 12,
    fontWeight: '600',
  },
  optionList: {
    gap: 12,
    overflow: 'visible',
  },
  optionCard: {
    borderRadius: 22,
    padding: 15,
    backgroundColor: 'rgba(255, 255, 255, 0.065)',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 14,
    elevation: 6,
    gap: 7,
  },
  optionTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  optionIconCircle: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionBadgeLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  optionTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    marginTop: 1,
  },
  optionDesc: {
    color: 'rgba(255, 255, 255, 0.7)',
    fontSize: 12.5,
    lineHeight: 17.5,
  },
  radioDotWrap: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  offlineInfoHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: 'rgba(56, 189, 248, 0.1)',
  },
  offlineInfoHintTxt: {
    color: '#BFDBFE',
    fontSize: 12,
    fontWeight: '600',
  },
  footerBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 4,
  },
  secondaryBtn: {
    paddingHorizontal: 20,
    height: 46,
    borderRadius: 23,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnTxt: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  primaryBtnWrap: {
    flex: 1,
    height: 46,
    borderRadius: 23,
    overflow: 'hidden',
  },
  primaryBtnGradient: {
    flex: 1,
    height: 46,
    borderRadius: 23,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 14,
  },
  primaryBtnTxt: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  confirmBox: {
    alignItems: 'center',
    paddingTop: 6,
    gap: 11,
  },
  confirmIconHero: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmHeadline: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
    textAlign: 'center',
  },
  confirmBodyText: {
    color: 'rgba(255, 255, 255, 0.78)',
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    paddingHorizontal: 6,
    marginBottom: 4,
  },
  runningWrap: {
    alignItems: 'center',
    paddingVertical: 8,
    gap: 12,
  },
  orbCenterWrap: {
    width: 106,
    height: 106,
    alignItems: 'center',
    justifyContent: 'center',
  },
  orbOuterRing: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 53,
    borderWidth: 2.5,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  orbOrbitDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    marginTop: -5,
  },
  orbPercentCore: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  percentNumberTxt: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '900',
    letterSpacing: -0.5,
  },
  percentSubCaption: {
    color: 'rgba(255, 255, 255, 0.5)',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginTop: 1,
  },
  stageStatusTxt: {
    color: '#E2E8F0',
    fontSize: 12.5,
    fontWeight: '600',
    textAlign: 'center',
    paddingHorizontal: 8,
  },
  progressTrack: {
    width: '100%',
    height: 8,
    borderRadius: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    overflow: 'hidden',
  },
  progressFillWrap: {
    height: '100%',
    borderRadius: 4,
    overflow: 'hidden',
  },
  progressFillGradient: {
    flex: 1,
  },
  logSection: {
    width: '100%',
    marginTop: 4,
    gap: 8,
  },
  logSectionTitle: {
    color: 'rgba(255, 255, 255, 0.48)',
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.6,
    marginBottom: 2,
  },
  logRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.065)',
  },
  logIconCircle: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logRowLabel: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  logRowDetail: {
    color: 'rgba(255, 255, 255, 0.68)',
    fontSize: 11.5,
    marginTop: 1,
    lineHeight: 15.5,
  },
  doneWrap: {
    alignItems: 'center',
    paddingTop: 6,
    gap: 10,
  },
  doneHeroBadge: {
    width: 62,
    height: 62,
    borderRadius: 31,
    overflow: 'hidden',
  },
  doneHeroGradient: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneHeadline: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '900',
    letterSpacing: -0.3,
  },
  doneSubtext: {
    color: 'rgba(255, 255, 255, 0.76)',
    fontSize: 12.5,
    lineHeight: 18,
    textAlign: 'center',
    paddingHorizontal: 6,
  },
  doneFinishBtnWrap: {
    width: '100%',
    height: 46,
    borderRadius: 23,
    overflow: 'hidden',
    marginTop: 6,
  },
});
