import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { GlassSurface } from './GlassSurface';

// In-memory RAM flag only: automatically resets when the user force-quits and relaunches the app.
let dismissedInCurrentAppLaunch = false;

export function hasDismissedDownloadSuggestThisRun(): boolean {
  return dismissedInCurrentAppLaunch;
}

export function markDownloadSuggestDismissedThisRun(): void {
  dismissedInCurrentAppLaunch = true;
}

// [TEMP_TEST_DOWNLOAD_SUGGEST_START]
export function resetDownloadSuggestDismissedThisRun(): void {
  dismissedInCurrentAppLaunch = false;
}
// [TEMP_TEST_DOWNLOAD_SUGGEST_END]

interface DownloadSuggestTooltipProps {
  visible: boolean;
  onDismiss: () => void;
  anchorRightOffset?: number;
  anchorTopOffset?: number;
}

/**
 * GPU-accelerated Liquid Glass tooltip pointing upward at the Download & Offline button
 * after 10 minutes of actual watching when auto-download is off.
 */
export function DownloadSuggestTooltip({
  visible,
  onDismiss,
  anchorRightOffset = 188,
  anchorTopOffset = 62,
}: DownloadSuggestTooltipProps) {
  const [mounted, setMounted] = useState(visible);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  const opacity = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(0.84)).current;
  const translateY = useRef(new Animated.Value(-8)).current;
  const arrowBob = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible) {
      if (!mounted) return;
      Animated.parallel([
        Animated.timing(opacity, {
          toValue: 0,
          duration: 180,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(scale, {
          toValue: 0.84,
          duration: 180,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(translateY, {
          toValue: -6,
          duration: 180,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start(({ finished }) => {
        if (finished && !visibleRef.current) {
          setMounted(false);
        }
      });
      return;
    }

    setMounted(true);
    opacity.stopAnimation();
    scale.stopAnimation();
    translateY.stopAnimation();
    opacity.setValue(0);
    scale.setValue(0.8);
    translateY.setValue(-10);

    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 210,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.spring(scale, {
        toValue: 1,
        stiffness: 240,
        damping: 13,
        mass: 0.9,
        useNativeDriver: true,
      }),
      Animated.spring(translateY, {
        toValue: 0,
        stiffness: 220,
        damping: 13,
        mass: 0.9,
        useNativeDriver: true,
      }),
    ]).start();
  }, [visible, mounted, opacity, scale, translateY]);

  useEffect(() => {
    if (!mounted || !visible) {
      arrowBob.stopAnimation();
      arrowBob.setValue(0);
      return;
    }
    const loopAnim = Animated.loop(
      Animated.sequence([
        Animated.timing(arrowBob, {
          toValue: -6,
          duration: 620,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(arrowBob, {
          toValue: 0,
          duration: 620,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );
    loopAnim.start();
    return () => loopAnim.stop();
  }, [mounted, visible, arrowBob]);

  if (!mounted) return null;

  const handleDismissTap = () => {
    Haptics.selectionAsync();
    markDownloadSuggestDismissedThisRun();
    onDismiss();
  };

  return (
    <Animated.View
      pointerEvents={visible ? 'box-none' : 'none'}
      style={[
        styles.container,
        {
          top: anchorTopOffset,
          right: Math.max(18, anchorRightOffset - 96),
          opacity,
          transform: [{ translateY }, { scale }],
        },
      ]}
    >
      <Pressable
        onPress={handleDismissTap}
        hitSlop={12}
        style={[styles.arrowSlot, { right: Math.max(12, anchorRightOffset - Math.max(18, anchorRightOffset - 96) - 12) }]}
      >
        <Animated.View style={{ transform: [{ translateY: arrowBob }] }}>
          <View style={styles.arrowPill}>
            <Ionicons name="arrow-up" size={16} color="#4ADE80" />
          </View>
        </Animated.View>
      </Pressable>

      <Pressable onPress={handleDismissTap} style={styles.cardPressable}>
        <GlassSurface variant="liquid" radius={20} intensity={34} style={styles.card}>
          <View style={styles.iconCircle}>
            <Ionicons name="cloud-download-outline" size={16} color="#4ADE80" />
          </View>
          <View style={styles.textWrap}>
            <Text style={styles.title} numberOfLines={1}>
              Gợi ý tải xem ngoại tuyến
            </Text>
            <Text style={styles.subtitle}>
              Tải sẵn tập phim giúp phát mượt không giật lag và xem thoải mái ngay cả khi không có mạng.
            </Text>
          </View>
        </GlassSurface>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    zIndex: 36,
    maxWidth: 282,
    paddingTop: 26,
  },
  arrowSlot: {
    position: 'absolute',
    top: 0,
    zIndex: 2,
  },
  arrowPill: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(18, 22, 32, 0.82)',
    borderWidth: 1,
    borderColor: 'rgba(74, 222, 128, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardPressable: {
    borderRadius: 20,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  iconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(48, 209, 88, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(74, 222, 128, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  textWrap: {
    flex: 1,
    gap: 3,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  subtitle: {
    color: 'rgba(255, 255, 255, 0.82)',
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '500',
  },
});
