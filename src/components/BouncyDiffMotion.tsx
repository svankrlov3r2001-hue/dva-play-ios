import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  LayoutChangeEvent,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';

export interface ListDiffRole {
  kind: 'new' | 'shifted' | 'same';
  deltaIndex: number;
}

export interface ListDiffSnapshot {
  generation: number;
  roles: Record<string, ListDiffRole>;
}

const EMPTY_DIFF: ListDiffSnapshot = { generation: 0, roles: {} };

/**
 * Tracks ordered ID changes after initial baseline render so newly inserted items
 * pop in and existing items spring-slide smoothly from their previous positions.
 */
export function useListDiffTransition(ids: string[], resetKey?: string): ListDiffSnapshot {
  const prevIdsRef = useRef<string[] | null>(null);
  const prevResetKeyRef = useRef<string | undefined>(resetKey);
  const generationRef = useRef(0);
  const snapshotRef = useRef<ListDiffSnapshot>(EMPTY_DIFF);

  const idsSig = ids.join('|');

  return useMemo(() => {
    if (prevResetKeyRef.current !== resetKey) {
      prevResetKeyRef.current = resetKey;
      prevIdsRef.current = ids.length > 0 ? [...ids] : null;
      generationRef.current = 0;
      snapshotRef.current = EMPTY_DIFF;
      return EMPTY_DIFF;
    }

    const prev = prevIdsRef.current;
    if (prev === null || prev.length === 0) {
      if (ids.length > 0) {
        prevIdsRef.current = [...ids];
      }
      snapshotRef.current = EMPTY_DIFF;
      return EMPTY_DIFF;
    }

    if (ids.length === 0) {
      prevIdsRef.current = null;
      snapshotRef.current = EMPTY_DIFF;
      return EMPTY_DIFF;
    }

    if (prev.length === ids.length && prev.every((id, i) => id === ids[i])) {
      return snapshotRef.current;
    }

    const prevIndexById = new Map<string, number>();
    prev.forEach((id, idx) => {
      if (!prevIndexById.has(id)) prevIndexById.set(id, idx);
    });

    const roles: Record<string, ListDiffRole> = {};
    let hasAnyChange = false;
    ids.forEach((id, nextIdx) => {
      const oldIdx = prevIndexById.get(id);
      if (oldIdx === undefined) {
        roles[id] = { kind: 'new', deltaIndex: 0 };
        hasAnyChange = true;
      } else if (oldIdx !== nextIdx) {
        roles[id] = { kind: 'shifted', deltaIndex: nextIdx - oldIdx };
        hasAnyChange = true;
      } else {
        roles[id] = { kind: 'same', deltaIndex: 0 };
      }
    });

    prevIdsRef.current = [...ids];
    if (!hasAnyChange) {
      return snapshotRef.current;
    }

    generationRef.current += 1;
    const nextSnap: ListDiffSnapshot = {
      generation: generationRef.current,
      roles,
    };
    snapshotRef.current = nextSnap;
    return nextSnap;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsSig, resetKey]);
}

interface BouncyDiffItemProps {
  itemId: string;
  diff: ListDiffSnapshot;
  stepX?: number;
  stepY?: number;
  numColumns?: number;
  index?: number;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

/**
 * Animates newly added items with a bouncy pop-in and shifted items with a spring slide
 * from their prior slot using 100% native-driver transforms.
 */
export function BouncyDiffItem({
  itemId,
  diff,
  stepX = 160,
  stepY = 230,
  numColumns = 1,
  index = 0,
  style,
  children,
}: BouncyDiffItemProps) {
  const translateX = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(1)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const lastGenRef = useRef(0);

  useEffect(() => {
    if (diff.generation <= 0 || lastGenRef.current === diff.generation) {
      return;
    }
    lastGenRef.current = diff.generation;
    const role = diff.roles[itemId];
    if (!role || role.kind === 'same') {
      return;
    }

    translateX.stopAnimation();
    translateY.stopAnimation();
    scale.stopAnimation();
    opacity.stopAnimation();

    if (role.kind === 'new') {
      opacity.setValue(0);
      scale.setValue(0.78);
      translateX.setValue(0);
      translateY.setValue(10);

      Animated.parallel([
        Animated.timing(opacity, {
          toValue: 1,
          duration: 180,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.spring(scale, {
          toValue: 1,
          stiffness: 220,
          damping: 12,
          mass: 0.9,
          useNativeDriver: true,
        }),
        Animated.spring(translateY, {
          toValue: 0,
          stiffness: 210,
          damping: 13,
          mass: 0.9,
          useNativeDriver: true,
        }),
      ]).start();
      return;
    }

    // role.kind === 'shifted'
    let startDx = 0;
    let startDy = 0;
    if (numColumns <= 1) {
      const clampedDelta = Math.max(-2.5, Math.min(2.5, role.deltaIndex));
      startDx = -clampedDelta * stepX;
    } else {
      const prevIdx = index - role.deltaIndex;
      const prevCol = ((prevIdx % numColumns) + numColumns) % numColumns;
      const curCol = ((index % numColumns) + numColumns) % numColumns;
      const prevRow = Math.floor(prevIdx / numColumns);
      const curRow = Math.floor(index / numColumns);
      startDx = Math.max(-2.5 * stepX, Math.min(2.5 * stepX, (prevCol - curCol) * stepX));
      startDy = Math.max(-2.5 * stepY, Math.min(2.5 * stepY, (prevRow - curRow) * stepY));
    }

    opacity.setValue(1);
    scale.setValue(1);
    translateX.setValue(startDx);
    translateY.setValue(startDy);

    Animated.parallel([
      Animated.spring(translateX, {
        toValue: 0,
        stiffness: 185,
        damping: 13.5,
        mass: 0.95,
        useNativeDriver: true,
      }),
      Animated.spring(translateY, {
        toValue: 0,
        stiffness: 185,
        damping: 13.5,
        mass: 0.95,
        useNativeDriver: true,
      }),
    ]).start();
  }, [diff, itemId, index, numColumns, stepX, stepY, opacity, scale, translateX, translateY]);

  return (
    <Animated.View
      style={[
        style,
        {
          opacity,
          transform: [{ translateX }, { translateY }, { scale }],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

interface AnimatedProgressBarProps {
  percent: number;
  trackStyle?: StyleProp<ViewStyle>;
  fillStyle?: StyleProp<ViewStyle>;
  gradientColors?: readonly [string, string, ...string[]];
}

/**
 * Progress bar that smoothly glides to newly fetched server percentages using native-driver transforms.
 */
export function AnimatedProgressBar({
  percent,
  trackStyle,
  fillStyle,
  gradientColors,
}: AnimatedProgressBarProps) {
  const clampedPct = Math.max(0, Math.min(100, percent || 0));
  const targetRatio = clampedPct / 100;
  const [trackWidth, setTrackWidth] = useState(0);
  const progressAnim = useRef(new Animated.Value(targetRatio)).current;
  const mountedRef = useRef(false);

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      progressAnim.setValue(targetRatio);
      return;
    }
    Animated.timing(progressAnim, {
      toValue: targetRatio,
      duration: 380,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [targetRatio, progressAnim]);

  const handleLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && Math.abs(w - trackWidth) > 0.5) {
      setTrackWidth(w);
    }
  };

  if (trackWidth <= 0) {
    return (
      <View style={[styles.defaultTrack, trackStyle]} onLayout={handleLayout}>
        {gradientColors ? (
          <LinearGradient
            colors={gradientColors}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={[styles.defaultFill, fillStyle, { width: `${clampedPct}%` }]}
          />
        ) : (
          <View style={[styles.defaultFill, fillStyle, { width: `${clampedPct}%` }]} />
        )}
      </View>
    );
  }

  const translateX = progressAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-trackWidth / 2, 0],
    extrapolate: 'clamp',
  });

  return (
    <View style={[styles.defaultTrack, trackStyle, { overflow: 'hidden' }]} onLayout={handleLayout}>
      <Animated.View
        style={[
          styles.fullBar,
          fillStyle,
          {
            width: trackWidth,
            transform: [{ translateX }, { scaleX: progressAnim }],
          },
        ]}
      >
        {gradientColors ? (
          <LinearGradient
            colors={gradientColors}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
      </Animated.View>
    </View>
  );
}

interface BouncyPulseHighlightProps {
  triggerKey: string | number;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

/**
 * Triggers a gentle scale pop whenever `triggerKey` updates after initial mount.
 */
export function BouncyPulseHighlight({
  triggerKey,
  style,
  children,
}: BouncyPulseHighlightProps) {
  const scale = useRef(new Animated.Value(1)).current;
  const prevKeyRef = useRef<string | number>(triggerKey);

  useEffect(() => {
    if (prevKeyRef.current === triggerKey) return;
    prevKeyRef.current = triggerKey;
    scale.stopAnimation();
    Animated.sequence([
      Animated.timing(scale, {
        toValue: 1.07,
        duration: 120,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.spring(scale, {
        toValue: 1,
        stiffness: 240,
        damping: 12,
        mass: 0.85,
        useNativeDriver: true,
      }),
    ]).start();
  }, [triggerKey, scale]);

  return <Animated.View style={[style, { transform: [{ scale }] }]}>{children}</Animated.View>;
}

const styles = StyleSheet.create({
  defaultTrack: {
    overflow: 'hidden',
  },
  defaultFill: {
    height: '100%',
  },
  fullBar: {
    height: '100%',
  },
});
