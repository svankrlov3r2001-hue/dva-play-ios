import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import { BlurView, BlurTint } from 'expo-blur';
import { BouncyButton } from './BouncyButton';
import { COLORS, GLASS_SHADOW, RADII } from '../constants/config';

interface WaterDropPopupViewProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  visible?: boolean;
  from?: 'center' | 'top' | 'bottom';
  triggerKey?: string | number;
}

export function WaterDropPopupView({
  children,
  style,
  visible = true,
  from = 'center',
  triggerKey,
}: WaterDropPopupViewProps) {
  const opacity = useRef(new Animated.Value(0)).current;
  const scaleX = useRef(new Animated.Value(0.76)).current;
  const scaleY = useRef(new Animated.Value(1.16)).current;
  const translateY = useRef(
    new Animated.Value(from === 'top' ? -18 : from === 'bottom' ? 18 : 10)
  ).current;

  useEffect(() => {
    if (!visible) return;
    const startY = from === 'top' ? -18 : from === 'bottom' ? 18 : 10;
    opacity.stopAnimation();
    scaleX.stopAnimation();
    scaleY.stopAnimation();
    translateY.stopAnimation();

    opacity.setValue(0);
    scaleX.setValue(0.76);
    scaleY.setValue(1.16);
    translateY.setValue(startY);

    const anim = Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 190,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.spring(translateY, {
        toValue: 0,
        stiffness: 170,
        damping: 12.5,
        mass: 1.05,
        useNativeDriver: true,
      }),
      Animated.sequence([
        Animated.timing(scaleX, {
          toValue: 1.055,
          duration: 185,
          easing: Easing.bezier(0.34, 1.56, 0.64, 1),
          useNativeDriver: true,
        }),
        Animated.spring(scaleX, {
          toValue: 1,
          stiffness: 185,
          damping: 8.2,
          mass: 1.05,
          useNativeDriver: true,
        }),
      ]),
      Animated.sequence([
        Animated.timing(scaleY, {
          toValue: 0.945,
          duration: 185,
          easing: Easing.bezier(0.34, 1.56, 0.64, 1),
          useNativeDriver: true,
        }),
        Animated.spring(scaleY, {
          toValue: 1,
          stiffness: 185,
          damping: 8.2,
          mass: 1.05,
          useNativeDriver: true,
        }),
      ]),
    ]);
    anim.start();
    return () => anim.stop();
  }, [visible, from, triggerKey, opacity, scaleX, scaleY, translateY]);

  return (
    <Animated.View
      style={[
        style,
        {
          opacity,
          transform: [{ translateY }, { scaleX }, { scaleY }],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

interface LiquidPopupHostProps {
  visible: boolean;
  onClose: () => void;
  inline?: boolean;
  from?: 'center' | 'top' | 'bottom';
  backdropColor?: string;
  backdropOpacity?: Animated.Value | Animated.AnimatedInterpolation<number> | number;
  backdropStyle?: StyleProp<ViewStyle>;
  avoidKeyboard?: boolean;
  keyboardWrapStyle?: StyleProp<ViewStyle>;
  zIndex?: number;
  alertHost?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Blur-preserving Liquid Glass popup host.
 * Renders inline inside the parent UIWindow (or in a zero-transition Modal when outside PlayerModal)
 * and runs a smooth 140ms JS exit fade before unmounting so iOS UIVisualEffectView never flashes black.
 */
export function LiquidPopupHost({
  visible,
  onClose,
  inline = true,
  from = 'center',
  backdropColor = 'rgba(0, 0, 0, 0.36)',
  backdropOpacity,
  backdropStyle,
  avoidKeyboard = false,
  keyboardWrapStyle,
  zIndex = 70,
  alertHost,
  children,
}: LiquidPopupHostProps) {
  const [mounted, setMounted] = useState<boolean>(visible);
  const visibleRef = useRef<boolean>(visible);
  visibleRef.current = visible;
  const activeAnimRef = useRef<Animated.CompositeAnimation | null>(null);

  const backdropFade = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const cardOpacity = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const scaleX = useRef(new Animated.Value(visible ? 1 : 0.76)).current;
  const scaleY = useRef(new Animated.Value(visible ? 1 : 1.16)).current;
  const translateY = useRef(
    new Animated.Value(visible ? 0 : from === 'top' ? -18 : from === 'bottom' ? 18 : 10)
  ).current;

  useEffect(() => {
    if (activeAnimRef.current) {
      activeAnimRef.current.stop();
      activeAnimRef.current = null;
    }

    if (visible) {
      setMounted(true);
      const startY = from === 'top' ? -18 : from === 'bottom' ? 18 : 10;
      backdropFade.stopAnimation();
      cardOpacity.stopAnimation();
      scaleX.stopAnimation();
      scaleY.stopAnimation();
      translateY.stopAnimation();

      backdropFade.setValue(0);
      cardOpacity.setValue(0);
      scaleX.setValue(0.76);
      scaleY.setValue(1.16);
      translateY.setValue(startY);

      const enterAnim = Animated.parallel([
        Animated.timing(backdropFade, {
          toValue: 1,
          duration: 180,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(cardOpacity, {
          toValue: 1,
          duration: 190,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.spring(translateY, {
          toValue: 0,
          stiffness: 170,
          damping: 12.5,
          mass: 1.05,
          useNativeDriver: true,
        }),
        Animated.sequence([
          Animated.timing(scaleX, {
            toValue: 1.055,
            duration: 185,
            easing: Easing.bezier(0.34, 1.56, 0.64, 1),
            useNativeDriver: true,
          }),
          Animated.spring(scaleX, {
            toValue: 1,
            stiffness: 185,
            damping: 8.2,
            mass: 1.05,
            useNativeDriver: true,
          }),
        ]),
        Animated.sequence([
          Animated.timing(scaleY, {
            toValue: 0.945,
            duration: 185,
            easing: Easing.bezier(0.34, 1.56, 0.64, 1),
            useNativeDriver: true,
          }),
          Animated.spring(scaleY, {
            toValue: 1,
            stiffness: 185,
            damping: 8.2,
            mass: 1.05,
            useNativeDriver: true,
          }),
        ]),
      ]);
      activeAnimRef.current = enterAnim;
      enterAnim.start();
      return;
    }

    if (!mounted) return;

    const exitY = from === 'top' ? -10 : from === 'bottom' ? 10 : 6;
    backdropFade.stopAnimation();
    cardOpacity.stopAnimation();
    scaleX.stopAnimation();
    scaleY.stopAnimation();
    translateY.stopAnimation();

    const exitAnim = Animated.parallel([
      Animated.timing(backdropFade, {
        toValue: 0,
        duration: 140,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(cardOpacity, {
        toValue: 0,
        duration: 130,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(scaleX, {
        toValue: 0.94,
        duration: 140,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(scaleY, {
        toValue: 0.94,
        duration: 140,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: exitY,
        duration: 140,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
    ]);
    activeAnimRef.current = exitAnim;
    exitAnim.start(({ finished }) => {
      if (finished && !visibleRef.current) {
        setMounted(false);
      }
    });
  }, [visible, mounted, from, backdropFade, cardOpacity, scaleX, scaleY, translateY]);

  useEffect(() => {
    return () => {
      if (activeAnimRef.current) {
        activeAnimRef.current.stop();
        activeAnimRef.current = null;
      }
    };
  }, []);

  if (!mounted) return null;

  const animatedCard = (
    <Animated.View
      style={{
        opacity: cardOpacity,
        transform: [{ translateY }, { scaleX }, { scaleY }],
      }}
    >
      {children}
    </Animated.View>
  );

  const hostBody = (
    <View
      pointerEvents={visible ? 'auto' : 'none'}
      style={[
        inline ? [styles.liquidPopupInlineRoot, { zIndex, elevation: zIndex }] : styles.liquidPopupModalRoot,
        backdropStyle,
      ]}
    >
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { opacity: backdropFade }]}
      >
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: backdropColor,
              opacity: backdropOpacity ?? 1,
            },
          ]}
        />
      </Animated.View>

      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />

      {avoidKeyboard ? (
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.liquidPopupKeyboardWrap, keyboardWrapStyle]}
          pointerEvents="box-none"
        >
          {animatedCard}
        </KeyboardAvoidingView>
      ) : (
        animatedCard
      )}

      {alertHost}
    </View>
  );

  if (inline) {
    return hostBody;
  }

  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      statusBarTranslucent
      supportedOrientations={['portrait', 'landscape', 'landscape-left', 'landscape-right']}
      onRequestClose={onClose}
    >
      {hostBody}
    </Modal>
  );
}

interface GlassSurfaceProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  intensity?: number;
  radius?: number;
  tint?: BlurTint;
  variant?: 'default' | 'liquid';
  noShadow?: boolean;
  backgroundOpacity?: Animated.Value | Animated.AnimatedInterpolation<number> | number;
}

export function GlassSurface({
  children,
  style,
  contentStyle,
  intensity = 28,
  radius = RADII.lg,
  tint = 'systemUltraThinMaterialDark',
  variant = 'default',
  noShadow = false,
  backgroundOpacity,
}: GlassSurfaceProps) {
  const iosIntensity = Math.max(12, Math.min(intensity, 32));
  const androidIntensity = Math.max(16, Math.min(intensity, 42));
  const resolvedIntensity = Platform.OS === 'ios' ? iosIntensity : androidIntensity;

  if (variant === 'liquid') {
    return (
      <View
        style={[
          styles.liquidOuter,
          !noShadow && styles.glassShadow,
          { borderRadius: radius },
          style,
        ]}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { borderRadius: radius, overflow: 'hidden' },
            backgroundOpacity !== undefined ? { opacity: backgroundOpacity } : null,
          ]}
        >
          <BlurView
            intensity={resolvedIntensity}
            tint="systemUltraThinMaterialDark"
            style={StyleSheet.absoluteFill}
          />
          <View
            style={[
              StyleSheet.absoluteFill,
              {
                borderRadius: radius,
                backgroundColor: 'rgba(20, 20, 20, 0.2)',
              },
            ]}
          />
        </Animated.View>
        {contentStyle ? <View style={contentStyle}>{children}</View> : children}
      </View>
    );
  }

  return (
    <View
      style={[
        styles.outer,
        !noShadow && styles.glassShadow,
        { borderRadius: radius },
        style,
      ]}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { borderRadius: radius, overflow: 'hidden' },
          backgroundOpacity !== undefined ? { opacity: backgroundOpacity } : null,
        ]}
      >
        <BlurView
          intensity={resolvedIntensity}
          tint={tint}
          style={StyleSheet.absoluteFill}
        />
        <View
          style={[
            StyleSheet.absoluteFill,
            {
              borderRadius: radius,
              backgroundColor: COLORS.glass,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: COLORS.glassBorder,
            },
          ]}
        />
      </Animated.View>
      {contentStyle ? <View style={contentStyle}>{children}</View> : children}
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    overflow: 'visible',
  },
  liquidOuter: {
    overflow: 'visible',
  },
  liquidPopupInlineRoot: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
  },
  liquidPopupModalRoot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
  },
  liquidPopupKeyboardWrap: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  glassShadow: {
    boxShadow: GLASS_SHADOW,
    elevation: 16,
  },
  centerSeekTouch: {
    width: 60,
    height: 60,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerSeekInner: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  centerSeekHalo: {
    position: 'absolute',
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.5)',
  },
  seekArcBox: {
    width: 48,
    height: 48,
    position: 'relative',
  },
  seekCircleFrame: {
    position: 'absolute',
    top: 5,
    left: 5,
    width: 38,
    height: 38,
  },
  seekRightHalfClip: {
    position: 'absolute',
    top: 0,
    left: 19,
    width: 19,
    height: 38,
    overflow: 'hidden',
  },
  seekRightCircleBorder: {
    position: 'absolute',
    top: 0,
    left: -19,
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 2.3,
    borderColor: '#FFFFFF',
  },
  seekRotatedWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 38,
    height: 38,
    transform: [{ rotate: '-42deg' }],
  },
  seekLeftHalfClip: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 19,
    height: 38,
    overflow: 'hidden',
  },
  seekLeftCircleBorder: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 2.3,
    borderColor: '#FFFFFF',
  },
  seekArrowHead: {
    position: 'absolute',
    top: 1.65,
    left: 20,
    width: 0,
    height: 0,
    borderTopWidth: 4.5,
    borderBottomWidth: 4.5,
    borderLeftWidth: 6.8,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
    borderLeftColor: '#FFFFFF',
  },
  seekCenterNumWrap: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seekCenterNumTxt: {
    color: '#FFFFFF',
    fontSize: 12.5,
    lineHeight: 15,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
    includeFontPadding: false,
  },
});

export function JwSubtitleIcon({ size = 22, color = '#FFF' }: { size?: number; color?: string }) {
  const boxW = Math.round(size);
  const boxH = Math.round(size * 0.79);
  const stroke = Math.max(1.9, size * 0.09);
  return (
    <View
      style={{
        width: boxW,
        height: boxH,
        borderRadius: 4.5,
        borderWidth: stroke,
        borderColor: color,
        paddingHorizontal: 3.5,
        justifyContent: 'center',
        gap: 3,
      }}
    >
      <View
        style={{
          width: '100%',
          height: stroke,
          borderRadius: stroke / 2,
          backgroundColor: color,
        }}
      />
      <View
        style={{
          width: '66%',
          height: stroke,
          borderRadius: stroke / 2,
          backgroundColor: color,
        }}
      />
    </View>
  );
}

/**
 * Precision 3-axis AI Gimbal tracking icon (viewfinder brackets, stabilizer ring,
 * cardinal gimbal axes, and active tracking core).
 */
export function AiGimbalIcon({
  size = 28,
  color = '#FFF',
  active = false,
  shadowed = false,
}: {
  size?: number;
  color?: string;
  active?: boolean;
  shadowed?: boolean;
}) {
  const s = Math.round(size);
  const stroke = Math.max(1.4, Number((s * 0.085).toFixed(2)));
  const bracketLen = Math.max(4, Math.round(s * 0.27));
  const cornerRad = Math.max(2, Math.round(s * 0.13));
  const ringSize = Math.max(6, Math.round(s * 0.56));
  const ringStroke = Math.max(1.25, Number((stroke * 0.82).toFixed(2)));
  const coreSize = active
    ? Math.max(4, Math.round(s * 0.24))
    : Math.max(3, Math.round(s * 0.19));
  const showAxes = s >= 20;
  const axisLen = Math.max(2.5, Number((s * 0.11).toFixed(1)));
  const shadowStyle = shadowed
    ? {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 1.5 },
        shadowOpacity: 0.65,
        shadowRadius: 4,
      }
    : undefined;

  const brackets: ViewStyle[] = [
    { top: 0, left: 0, borderTopWidth: stroke, borderLeftWidth: stroke, borderTopLeftRadius: cornerRad },
    { top: 0, right: 0, borderTopWidth: stroke, borderRightWidth: stroke, borderTopRightRadius: cornerRad },
    { bottom: 0, left: 0, borderBottomWidth: stroke, borderLeftWidth: stroke, borderBottomLeftRadius: cornerRad },
    { bottom: 0, right: 0, borderBottomWidth: stroke, borderRightWidth: stroke, borderBottomRightRadius: cornerRad },
  ];
  const axisInset = Math.round(s * 0.13);
  const axes: ViewStyle[] = [
    { top: axisInset, width: ringStroke, height: axisLen },
    { bottom: axisInset, width: ringStroke, height: axisLen },
    { left: axisInset, width: axisLen, height: ringStroke },
    { right: axisInset, width: axisLen, height: ringStroke },
  ];

  return (
    <View
      style={[
        {
          width: s,
          height: s,
          alignItems: 'center',
          justifyContent: 'center',
          position: 'relative',
        },
        shadowStyle,
      ]}
    >
      {brackets.map((bStyle, idx) => (
        <View
          key={`b-${idx}`}
          style={[
            {
              position: 'absolute',
              width: bracketLen,
              height: bracketLen,
              borderColor: color,
            },
            bStyle,
          ]}
        />
      ))}

      {showAxes
        ? axes.map((aStyle, idx) => (
            <View
              key={`a-${idx}`}
              style={[
                {
                  position: 'absolute',
                  borderRadius: ringStroke / 2,
                  backgroundColor: color,
                },
                aStyle,
              ]}
            />
          ))
        : null}

      <View
        style={{
          width: ringSize,
          height: ringSize,
          borderRadius: ringSize / 2,
          borderWidth: ringStroke,
          borderColor: color,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View
          style={{
            width: coreSize,
            height: coreSize,
            borderRadius: coreSize / 2,
            backgroundColor: active ? color : 'transparent',
            borderWidth: active ? 0 : ringStroke,
            borderColor: color,
          }}
        />
      </View>
    </View>
  );
}

export function CenterSeekButton({
  direction,
  onPress,
}: {
  direction: 'backward' | 'forward';
  onPress: () => void;
}) {
  const isBackward = direction === 'backward';
  const spinAnim = useRef(new Animated.Value(0)).current;
  const numScale = useRef(new Animated.Value(1)).current;
  const numShiftX = useRef(new Animated.Value(0)).current;
  const haloScale = useRef(new Animated.Value(0.75)).current;
  const haloOpacity = useRef(new Animated.Value(0)).current;

  const triggerAnim = useCallback(() => {
    spinAnim.stopAnimation();
    numScale.stopAnimation();
    numShiftX.stopAnimation();
    haloScale.stopAnimation();
    haloOpacity.stopAnimation();

    spinAnim.setValue(0);
    numScale.setValue(0.88);
    numShiftX.setValue(0);
    haloScale.setValue(0.72);
    haloOpacity.setValue(0.82);

    Animated.parallel([
      Animated.sequence([
        Animated.timing(spinAnim, {
          toValue: 1,
          duration: 105,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.spring(spinAnim, {
          toValue: 0,
          stiffness: 230,
          damping: 12,
          mass: 0.9,
          useNativeDriver: true,
        }),
      ]),
      Animated.sequence([
        Animated.timing(numScale, {
          toValue: 1.2,
          duration: 105,
          easing: Easing.bezier(0.34, 1.56, 0.64, 1),
          useNativeDriver: true,
        }),
        Animated.spring(numScale, {
          toValue: 1,
          stiffness: 240,
          damping: 10,
          mass: 0.9,
          useNativeDriver: true,
        }),
      ]),
      Animated.sequence([
        Animated.timing(numShiftX, {
          toValue: isBackward ? -3.5 : 3.5,
          duration: 95,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.spring(numShiftX, {
          toValue: 0,
          stiffness: 240,
          damping: 12,
          useNativeDriver: true,
        }),
      ]),
      Animated.timing(haloScale, {
        toValue: 1.42,
        duration: 360,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(haloOpacity, {
        toValue: 0,
        duration: 360,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start();
  }, [isBackward, spinAnim, numScale, numShiftX, haloScale, haloOpacity]);

  const spinDeg = spinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', isBackward ? '-46deg' : '46deg'],
  });

  return (
    <BouncyButton
      activeOpacity={0.85}
      pressScale={0.86}
      style={styles.centerSeekTouch}
      onPress={() => {
        triggerAnim();
        onPress();
      }}
    >
      <View style={styles.centerSeekInner}>
        <Animated.View
          pointerEvents="none"
          style={[
            styles.centerSeekHalo,
            { opacity: haloOpacity, transform: [{ scale: haloScale }] },
          ]}
        />
        <Animated.View
          pointerEvents="none"
          style={[styles.seekArcBox, { transform: [{ rotate: spinDeg }] }]}
        >
          <View
            style={[
              styles.seekArcBox,
              isBackward && { transform: [{ scaleX: -1 }] },
            ]}
          >
            <View style={styles.seekCircleFrame}>
              <View style={styles.seekRightHalfClip}>
                <View style={styles.seekRightCircleBorder} />
              </View>
              <View style={styles.seekRotatedWrap}>
                <View style={styles.seekLeftHalfClip}>
                  <View style={styles.seekLeftCircleBorder} />
                </View>
              </View>
            </View>
            <View style={styles.seekArrowHead} />
          </View>
        </Animated.View>
        <Animated.View
          pointerEvents="none"
          style={[
            styles.seekCenterNumWrap,
            { transform: [{ scale: numScale }, { translateX: numShiftX }] },
          ]}
        >
          <Text style={styles.seekCenterNumTxt}>10</Text>
        </Animated.View>
      </View>
    </BouncyButton>
  );
}
