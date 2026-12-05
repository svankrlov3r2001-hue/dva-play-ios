import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  LayoutChangeEvent,
  StyleProp,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
  ViewStyle,
} from 'react-native';
import MaskedViewRaw from '@react-native-masked-view/masked-view';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { COLORS, RADII } from '../constants/config';

const MaskedView = MaskedViewRaw as unknown as React.ComponentType<
  React.ComponentProps<typeof View> & {
    maskElement: React.ReactElement;
    androidRenderingMode?: 'software' | 'hardware';
    children?: React.ReactNode;
  }
>;

const SkeletonMaskContext = createContext(false);

export function useSkeletonMaskPass(): boolean {
  return useContext(SkeletonMaskContext);
}

/**
 * Per-skeleton-instance native 60fps shimmer loop.
 * Starts via requestAnimationFrame after mount/activation so RN 0.88 Fabric
 * always binds the native driver animation to mounted views.
 */
export function useShimmerProgress(active = true, durationMs = 1150): Animated.Value {
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!active) {
      progress.stopAnimation();
      progress.setValue(0);
      return;
    }

    let cancelled = false;
    let loopAnim: Animated.CompositeAnimation | null = null;
    const rafId = requestAnimationFrame(() => {
      if (cancelled) return;
      progress.stopAnimation();
      progress.setValue(0);
      loopAnim = Animated.loop(
        Animated.timing(progress, {
          toValue: 1,
          duration: durationMs,
          easing: Easing.linear,
          useNativeDriver: true,
        })
      );
      loopAnim.start();
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      if (loopAnim) {
        loopAnim.stop();
      }
      progress.stopAnimation();
    };
  }, [active, durationMs, progress]);

  return progress;
}

function ShimmerSweepCanvas({
  width,
  height,
  progress,
}: {
  width: number;
  height: number;
  progress: Animated.Value;
}) {
  const safeW = Math.max(120, width);
  const safeH = Math.max(120, height);
  // Straight top-to-bottom beam: crisp narrow core wrapped in a wide luminous aura
  const beamWidth = safeW;
  const beamHeight = Math.max(260, Math.min(480, Math.round(safeH * 0.62)));
  const startY = -beamHeight;
  const endY = safeH;

  const translateY = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [startY, endY],
  });

  return (
    <View pointerEvents="none" style={styles.shimmerCanvas}>
      <Animated.View
        pointerEvents="none"
        style={[
          styles.shimmerBeamWrap,
          {
            width: beamWidth,
            height: beamHeight,
            left: 0,
            transform: [{ translateY }],
          },
        ]}
      >
        <LinearGradient
          colors={[
            'rgba(255,255,255,0)',
            'rgba(255,255,255,0.06)',
            'rgba(255,255,255,0.16)',
            'rgba(255,255,255,0.36)',
            'rgba(255,255,255,0.16)',
            'rgba(255,255,255,0.06)',
            'rgba(255,255,255,0)',
          ]}
          locations={[0, 0.24, 0.43, 0.5, 0.57, 0.76, 1]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
    </View>
  );
}

/**
 * Facebook-style unified MaskedView container: renders static skeleton shapes once for
 * accurate Yoga sizing & touch handling, plus ONE top-to-bottom shimmer wave with a
 * narrow bright core and wide luminous glow masked across every skeleton box in sync.
 */
export function SkeletonShimmerContainer({
  active = true,
  style,
  initialWidth,
  initialHeight,
  children,
}: {
  active?: boolean;
  style?: StyleProp<ViewStyle>;
  initialWidth?: number;
  initialHeight?: number;
  children: React.ReactNode;
}) {
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const [measured, setMeasured] = useState<{ width: number; height: number } | null>(null);

  const effectiveWidth = measured?.width ?? initialWidth ?? Math.max(240, winWidth);
  const effectiveHeight = measured?.height ?? initialHeight ?? Math.max(200, winHeight);
  const sweepDurationMs = Math.max(
    1150,
    Math.min(1650, Math.round(900 + effectiveHeight * 0.58))
  );
  const progress = useShimmerProgress(active, sweepDurationMs);

  const handleLayout = (ev: LayoutChangeEvent) => {
    const { width, height } = ev.nativeEvent.layout;
    if (width <= 0 || height <= 0) return;
    setMeasured((prev) => {
      if (
        prev &&
        Math.abs(prev.width - width) < 2 &&
        Math.abs(prev.height - height) < 2
      ) {
        return prev;
      }
      return { width, height };
    });
  };

  return (
    <View style={[styles.shimmerHost, style]} onLayout={handleLayout}>
      <SkeletonMaskContext.Provider value={false}>
        {children}
      </SkeletonMaskContext.Provider>

      {active ? (
        <MaskedView
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
          maskElement={
            <SkeletonMaskContext.Provider value={true}>
              <View pointerEvents="none" style={styles.maskPassRoot}>
                {children}
              </View>
            </SkeletonMaskContext.Provider>
          }
        >
          <ShimmerSweepCanvas
            width={effectiveWidth}
            height={effectiveHeight}
            progress={progress}
          />
        </MaskedView>
      ) : null}
    </View>
  );
}

export function SkeletonBox({
  progress: _progress,
  width,
  height,
  radius = 14,
  maxSweep: _maxSweep,
  style,
}: {
  progress?: Animated.Value;
  width?: number | `${number}%`;
  height?: number;
  radius?: number;
  maxSweep?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const isMask = useSkeletonMaskPass();

  if (isMask) {
    return (
      <View
        pointerEvents="none"
        style={[
          width !== undefined ? { width } : null,
          height !== undefined ? { height } : null,
          style,
          styles.skMaskSolid,
          { borderRadius: radius },
        ]}
      />
    );
  }

  return (
    <View
      pointerEvents="none"
      style={[
        styles.skBase,
        width !== undefined ? { width } : null,
        height !== undefined ? { height } : null,
        { borderRadius: radius },
        style,
      ]}
    />
  );
}

const HERO_SIDE_DECK_SLOTS = [
  { key: 'far-l', cardStyleKey: 'skHeroCardFar' as const, opacity: 0.56, zIndex: 10, tx: -128, ty: 16, skewY: '9deg', scale: 0.72 },
  { key: 'far-r', cardStyleKey: 'skHeroCardFar' as const, opacity: 0.56, zIndex: 10, tx: 128, ty: 16, skewY: '-9deg', scale: 0.72 },
  { key: 'near-l', cardStyleKey: 'skHeroCardNear' as const, opacity: 0.9, zIndex: 20, tx: -76, ty: 8, skewY: '3.2deg', scale: 0.86 },
  { key: 'near-r', cardStyleKey: 'skHeroCardNear' as const, opacity: 0.9, zIndex: 20, tx: 76, ty: 8, skewY: '-3.2deg', scale: 0.86 },
];

function HomeHubSkeletonContent({ topInset }: { topInset: number }) {
  const isMask = useSkeletonMaskPass();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const portraitWidth = Math.min(winWidth, winHeight);
  const cardW = Math.min(208, portraitWidth * 0.54);
  const cardH = Math.round(cardW * 1.44);

  return (
    <View style={[styles.hubContainer, { paddingTop: topInset + 104 }]}>
      <View style={styles.skHeroShell}>
        <View style={[styles.skHeroStage, { height: cardH + 22 }]}>
          {HERO_SIDE_DECK_SLOTS.map((slot) => (
            <View
              key={slot.key}
              style={[
                styles.skHeroDeckCard,
                isMask ? styles.skMaskTransparentShell : styles[slot.cardStyleKey],
                {
                  width: cardW,
                  height: cardH,
                  opacity: slot.opacity,
                  zIndex: slot.zIndex,
                  transform: [
                    { translateX: slot.tx },
                    { translateY: slot.ty },
                    { skewY: slot.skewY },
                    { scale: slot.scale },
                  ],
                },
              ]}
            >
              <SkeletonBox
                style={isMask ? StyleSheet.absoluteFill : [StyleSheet.absoluteFill, styles.skHeroCardFill]}
                radius={22}
              />
            </View>
          ))}
          <View
            style={[
              styles.skHeroDeckCard,
              isMask ? styles.skMaskTransparentShell : styles.skHeroCardCenter,
              {
                width: cardW,
                height: cardH,
                zIndex: 100,
              },
            ]}
          >
            <SkeletonBox
              style={isMask ? StyleSheet.absoluteFill : [StyleSheet.absoluteFill, styles.skHeroCardFill]}
              radius={22}
            />
            {!isMask ? <View style={styles.skHeroPlayDot} /> : null}
          </View>
        </View>

        <View style={styles.skHeroInfo}>
          <View style={styles.skHeroInfoBody}>
            <SkeletonBox width={72} height={24} radius={24} />
            <SkeletonBox width="74%" height={30} radius={10} />
            <SkeletonBox width="36%" height={16} radius={7} />
            <SkeletonBox width="44%" height={16} radius={7} />
            <View style={{ width: '100%', gap: 6, marginTop: 1 }}>
              <SkeletonBox width="96%" height={13} radius={6} />
              <SkeletonBox width="92%" height={13} radius={6} />
              <SkeletonBox width="84%" height={13} radius={6} />
            </View>
          </View>
          <View style={[styles.rowGap10, { marginTop: 4 }]}>
            <SkeletonBox width={138} height={42} radius={24} />
            <SkeletonBox width={42} height={42} radius={21} />
            <SkeletonBox width={42} height={42} radius={21} />
          </View>
          <View style={styles.skHeroNavRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((dotIdx) => (
                <SkeletonBox key={dotIdx} width={dotIdx === 0 ? 22 : 7} height={7} radius={4} />
              ))}
            </View>
            <View style={styles.rowGap8}>
              <SkeletonBox width={32} height={32} radius={16} />
              <SkeletonBox width={32} height={32} radius={16} />
            </View>
          </View>
        </View>
      </View>

      <View style={styles.skSection}>
        <SkeletonBox width={108} height={22} radius={8} />
        <View style={styles.skCardRow}>
          {[0, 1].map((idx) => (
            <View key={`watched-${idx}`} style={{ width: 268 }}>
              <SkeletonBox
                width={268}
                height={151}
                radius={40}
                style={{ marginBottom: 9 }}
              />
              <View style={styles.skWatchedFooter}>
                <SkeletonBox width={38} height={38} radius={19} />
                <View style={{ flex: 1, gap: 5 }}>
                  <SkeletonBox width="76%" height={13} radius={6} />
                  <SkeletonBox width="54%" height={11} radius={5} />
                </View>
              </View>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

/**
 * Category / Tab switch skeleton ported from W:\public_html\dva_play\index.php (.dva-sk-hero + cards)
 */
export function HomeHubSkeleton({
  topInset,
  active = true,
}: {
  topInset: number;
  active?: boolean;
}) {
  return (
    <SkeletonShimmerContainer active={active} style={styles.hubContainer}>
      <HomeHubSkeletonContent topInset={topInset} />
    </SkeletonShimmerContainer>
  );
}

/**
 * 3-column catalog grid skeleton for ExploreScreen & SearchScreen
 */
export function ExploreGridSkeleton({
  cardWidth,
  active = true,
}: {
  cardWidth: number;
  active?: boolean;
}) {
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const portraitWidth = Math.min(winWidth, winHeight);
  const safeCardW = Math.min(cardWidth, Math.floor((portraitWidth - 32 - 20) / 3));
  const cardH = Math.round(safeCardW * 1.48);

  return (
    <SkeletonShimmerContainer
      active={active}
      initialWidth={portraitWidth}
      initialHeight={Math.max(360, (cardH + 38) * 3)}
      style={{ width: portraitWidth }}
    >
      <View style={[styles.gridWrap, { width: portraitWidth }]}>
        {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((idx) => (
          <View key={idx} style={{ width: safeCardW, gap: 6, marginBottom: 14 }}>
            <SkeletonBox width={safeCardW} height={cardH} radius={16} />
            <SkeletonBox width="82%" height={12} radius={6} />
          </View>
        ))}
      </View>
    </SkeletonShimmerContainer>
  );
}

/**
 * 1-row 3-column MaskedView skeleton footer for Explore pagination
 */
export function ExploreGridFooterSkeleton({
  cardWidth,
  active = true,
}: {
  cardWidth: number;
  active?: boolean;
}) {
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const portraitWidth = Math.min(winWidth, winHeight);
  const rowWidth = Math.max(240, portraitWidth - 32);
  const safeCardW = Math.min(cardWidth, Math.floor((rowWidth - 20) / 3));
  const cardH = Math.round(safeCardW * 1.48);

  return (
    <SkeletonShimmerContainer
      active={active}
      initialWidth={rowWidth}
      initialHeight={cardH + 34}
      style={{ width: rowWidth, marginTop: 2, marginBottom: 14 }}
    >
      <View style={[styles.footerGridRow, { width: rowWidth }]}>
        {[0, 1, 2].map((idx) => (
          <View key={idx} style={{ width: safeCardW, gap: 6 }}>
            <SkeletonBox width={safeCardW} height={cardH} radius={16} />
            <SkeletonBox width="82%" height={12} radius={6} />
          </View>
        ))}
      </View>
    </SkeletonShimmerContainer>
  );
}

/**
 * Hero V2 metadata (type pill, title, meta, rating, description) MaskedView shimmer overlay
 */
export function HeroInfoSkeletonLayer({ active = true }: { active?: boolean }) {
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const portraitWidth = Math.min(winWidth, winHeight);
  const rowW = Math.max(200, portraitWidth - 36);

  return (
    <SkeletonShimmerContainer
      active={active}
      initialWidth={rowW}
      initialHeight={164}
      style={styles.heroInfoSkHost}
    >
      <View style={styles.heroInfoSkCol}>
        <SkeletonBox width={68} height={22} radius={24} />
        <SkeletonBox width="78%" height={26} radius={8} />
        <SkeletonBox width="42%" height={14} radius={6} />
        <SkeletonBox width="38%" height={14} radius={6} />
        <View style={{ width: '100%', gap: 6, marginTop: 1 }}>
          <SkeletonBox width="95%" height={12} radius={6} />
          <SkeletonBox width="88%" height={12} radius={6} />
          <SkeletonBox width="70%" height={12} radius={6} />
        </View>
      </View>
    </SkeletonShimmerContainer>
  );
}

/**
 * Sheet skeleton matching PreviewSheetModal
 */
export function PreviewSheetSkeleton({ active = true }: { active?: boolean }) {
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const portraitWidth = Math.min(winWidth, winHeight);
  const playW = Math.max(130, Math.round(portraitWidth * 0.38));

  return (
    <SkeletonShimmerContainer active={active} initialWidth={portraitWidth} initialHeight={220}>
      <View style={styles.previewWrap}>
        <SkeletonBox width="64%" height={28} radius={10} />
        <View style={styles.rowGap10}>
          <SkeletonBox width={96} height={18} radius={9} />
          <SkeletonBox width={44} height={18} radius={9} />
          <SkeletonBox width={60} height={18} radius={9} />
        </View>
        <View style={{ gap: 8, marginTop: 4 }}>
          <SkeletonBox width="96%" height={13} radius={6} />
          <SkeletonBox width="90%" height={13} radius={6} />
          <SkeletonBox width="68%" height={13} radius={6} />
        </View>
        <View style={[styles.rowGap10, { marginTop: 10 }]}>
          <SkeletonBox width={playW} height={46} radius={18} style={{ flex: 1 }} />
          <SkeletonBox width={46} height={46} radius={18} />
          <SkeletonBox width={92} height={46} radius={18} />
        </View>
      </View>
    </SkeletonShimmerContainer>
  );
}

function MovieDetailSkeletonContent({ topInset }: { topInset: number }) {
  const isMask = useSkeletonMaskPass();

  return (
    <View style={styles.detailWrap}>
      {/* Hero Banner matching MovieDetailScreen styles.heroBox (height: 360) */}
      <View style={styles.detailHeroBox}>
        {isMask ? (
          <LinearGradient
            colors={[
              'rgba(255,255,255,0.52)',
              'rgba(255,255,255,0.72)',
              'rgba(255,255,255,0.08)',
              'rgba(255,255,255,0)',
            ]}
            locations={[0, 0.42, 0.86, 1]}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />
        ) : (
          <>
            <SkeletonBox
              width="100%"
              height={360}
              radius={0}
              style={StyleSheet.absoluteFill}
            />
            <LinearGradient
              colors={['rgba(7,9,15,0.38)', 'rgba(7,9,15,0.14)', 'rgba(7,9,15,0.88)', COLORS.bg]}
              locations={[0, 0.42, 0.86, 1]}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            />
          </>
        )}
        <View style={styles.detailPosterSummary}>
          <View style={[styles.detailMiniPosterShell, isMask && styles.skMaskTransparentShell]}>
            <SkeletonBox style={StyleSheet.absoluteFill} radius={18} />
          </View>
          <View style={{ flex: 1 }}>
            <View style={{ gap: 5, marginBottom: 8 }}>
              <SkeletonBox width="94%" height={21} radius={7} />
              <SkeletonBox width="72%" height={21} radius={7} />
            </View>
            <View style={styles.detailBadgeRow}>
              <SkeletonBox width={40} height={20} radius={8} />
              <SkeletonBox width={36} height={16} radius={6} />
              <SkeletonBox width={44} height={16} radius={6} />
              <SkeletonBox width={48} height={19} radius={7} />
              <SkeletonBox width={64} height={20} radius={999} />
            </View>
            <View style={{ gap: 4 }}>
              <SkeletonBox width="92%" height={12} radius={5} />
              <SkeletonBox width="44%" height={12} radius={5} />
            </View>
          </View>
        </View>
      </View>

      {/* Watch Progress matching styles.progressBox */}
      <View style={styles.detailProgressBox}>
        <View style={styles.detailProgressRow}>
          <SkeletonBox width={108} height={13} radius={6} />
          <SkeletonBox width={72} height={12} radius={6} />
        </View>
        <SkeletonBox width="100%" height={4} radius={2} />
      </View>

      {/* Primary Actions matching styles.actionsSection */}
      <View style={styles.detailActionsSection}>
        <SkeletonBox width="100%" height={50} radius={RADII.md} />
        <View style={[styles.detailQuickActionRow, isMask && styles.skMaskTransparentShell]}>
          {[0, 1, 2].map((q) => (
            <View key={q} style={styles.detailQuickBtn}>
              <SkeletonBox width={22} height={22} radius={11} />
              <SkeletonBox width={52} height={11} radius={5} />
            </View>
          ))}
        </View>
      </View>

      {/* Detail Tabs matching styles.tabsRow */}
      <View style={styles.detailTabsRow}>
        <SkeletonBox width={154} height={34} radius={999} />
        <SkeletonBox width={88} height={34} radius={999} />
        <SkeletonBox width={92} height={34} radius={999} />
      </View>

      {/* Tab Body matching styles.tabBody */}
      <View style={styles.detailTabBody}>
        <View style={{ gap: 8, marginBottom: 18 }}>
          <SkeletonBox width="98%" height={13} radius={6} />
          <SkeletonBox width="94%" height={13} radius={6} />
          <SkeletonBox width="96%" height={13} radius={6} />
          <SkeletonBox width="91%" height={13} radius={6} />
          <SkeletonBox width="95%" height={13} radius={6} />
          <SkeletonBox width="62%" height={13} radius={6} />
        </View>
        <View style={styles.detailEpHeadingRow}>
          <SkeletonBox width={148} height={19} radius={7} />
          <SkeletonBox width={68} height={21} radius={999} />
        </View>
        <View style={styles.detailEpGrid}>
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <SkeletonBox
              key={i}
              height={40}
              radius={12}
              style={styles.detailEpCell}
            />
          ))}
        </View>
      </View>
      <View style={{ height: topInset }} />
    </View>
  );
}

/**
 * Full-screen MovieDetail skeleton
 */
export function MovieDetailSkeleton({
  topInset,
  active = true,
}: {
  topInset: number;
  active?: boolean;
}) {
  return (
    <SkeletonShimmerContainer active={active} style={styles.detailWrap}>
      <MovieDetailSkeletonContent topInset={topInset} />
    </SkeletonShimmerContainer>
  );
}

function PlayerLandscapeSkeletonContent({
  leftInset,
  rightInset,
  onBack,
}: {
  leftInset: number;
  rightInset: number;
  onBack?: () => void;
}) {
  const isMask = useSkeletonMaskPass();
  const effectiveLeft = Math.max(18, leftInset);
  const effectiveRight = Math.max(18, rightInset);

  return (
    <View
      style={[
        styles.playerWrap,
        StyleSheet.absoluteFill,
        {
          paddingLeft: effectiveLeft,
          paddingRight: effectiveRight,
          paddingTop: 12,
          paddingBottom: 14,
        },
      ]}
    >
      {/* Top Bar Skeleton */}
      <View style={styles.playerTop}>
        <View style={styles.rowGap12}>
          {onBack ? (
            isMask ? (
              <View style={styles.playerBackMaskSpacer} />
            ) : (
              <TouchableOpacity onPress={onBack} style={styles.playerBackBtn}>
                <Ionicons name="chevron-back" size={23} color="#FFF" />
              </TouchableOpacity>
            )
          ) : (
            <SkeletonBox width={44} height={44} radius={22} />
          )}
          <View style={{ gap: 6 }}>
            <SkeletonBox width={220} height={18} radius={8} />
            <SkeletonBox width={116} height={12} radius={6} />
          </View>
        </View>
        {/* 3 separate rounded Liquid Glass top-right capsules */}
        <View style={styles.rowGap8}>
          <SkeletonBox width={148} height={50} radius={25} />
          <SkeletonBox width={102} height={50} radius={25} />
          <SkeletonBox width={50} height={50} radius={25} />
        </View>
      </View>

      {/* Right Vertical Capsule Skeleton */}
      <View style={[styles.playerSide, { right: 14 }]}>
        <SkeletonBox width={48} height={138} radius={24} />
      </View>

      {/* True Vertical & Horizontal Center Controls Skeleton */}
      <View pointerEvents="none" style={styles.playerCenterWrap}>
        <View style={styles.playerCenterRow}>
          <SkeletonBox width={56} height={56} radius={28} />
          <SkeletonBox width={78} height={78} radius={26} />
          <SkeletonBox width={56} height={56} radius={28} />
        </View>
      </View>

      {/* Bottom Scrubber & Icon Pills Skeleton */}
      <View style={styles.playerBottom}>
        <SkeletonBox width={92} height={14} radius={7} />
        <SkeletonBox width="100%" height={6} radius={3} />
        <View style={styles.playerActionsRow}>
          <View style={styles.rowGap8}>
            <SkeletonBox width={68} height={42} radius={21} />
            <SkeletonBox width={42} height={42} radius={21} />
            <SkeletonBox width={42} height={42} radius={21} />
            <SkeletonBox width={42} height={42} radius={21} />
            <SkeletonBox width={42} height={42} radius={21} />
          </View>
          <View style={styles.rowGap8}>
            <SkeletonBox width={72} height={42} radius={21} />
            <SkeletonBox width={126} height={42} radius={21} />
          </View>
        </View>
      </View>
    </View>
  );
}

/**
 * Landscape Player HUD Skeleton mirroring #dva-app-hud with unified DVA Play Ambient Background
 */
export function PlayerLandscapeSkeleton({
  leftInset,
  rightInset,
  active = true,
  onBack,
}: {
  leftInset: number;
  rightInset: number;
  active?: boolean;
  onBack?: () => void;
}) {
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const landscapeWidth = Math.max(winWidth, winHeight);
  const landscapeHeight = Math.min(winWidth, winHeight);

  return (
    <View style={styles.playerRoot}>
      <SkeletonShimmerContainer
        active={active}
        initialWidth={landscapeWidth}
        initialHeight={landscapeHeight}
        style={styles.hubContainer}
      >
        <PlayerLandscapeSkeletonContent
          leftInset={leftInset}
          rightInset={rightInset}
          onBack={onBack}
        />
      </SkeletonShimmerContainer>
    </View>
  );
}

function EpisodeGridSkeletonContent({
  cardWidth,
  numCols,
  rowCount = 2,
}: {
  cardWidth: number;
  numCols: number;
  rowCount?: number;
}) {
  const isMask = useSkeletonMaskPass();
  const safeCardW = Math.max(88, cardWidth);
  const thumbH = Math.max(50, Math.round((safeCardW * 9) / 16));
  const totalCards = Math.max(2, numCols * rowCount);

  return (
    <View style={styles.epGridWrap}>
      {Array.from({ length: totalCards }, (_, idx) => (
        <View
          key={idx}
          style={[
            styles.epSkCard,
            { width: safeCardW },
            isMask && styles.skMaskTransparentShell,
          ]}
        >
          <SkeletonBox width={safeCardW} height={thumbH} radius={0} />
          <View style={styles.epSkMeta}>
            <SkeletonBox width="58%" height={13} radius={6} />
            <SkeletonBox width="78%" height={10} radius={5} />
          </View>
        </View>
      ))}
    </View>
  );
}

/**
 * Episode grid skeleton matching PlayerEpisodeListModal cards inside the right pane.
 */
export function EpisodeGridSkeleton({
  cardWidth,
  numCols,
  rowCount = 2,
  active = true,
}: {
  cardWidth: number;
  numCols: number;
  rowCount?: number;
  active?: boolean;
}) {
  return (
    <SkeletonShimmerContainer active={active} style={styles.hubContainer}>
      <EpisodeGridSkeletonContent
        cardWidth={cardWidth}
        numCols={numCols}
        rowCount={rowCount}
      />
    </SkeletonShimmerContainer>
  );
}

/**
 * MaskedView Skeleton: Chat friends list rows inside the Split-Screen dock.
 */
export function SocialChatFriendsSkeleton({ active = true }: { active?: boolean }) {
  return (
    <SkeletonShimmerContainer active={active} initialWidth={240} initialHeight={320} style={styles.socialFlexFill}>
      <View style={styles.socialColGap8}>
        {Array.from({ length: 5 }, (_, idx) => (
          <View key={idx} style={styles.socialFriendSkRow}>
            <SkeletonBox width={34} height={34} radius={17} />
            <View style={styles.socialMetaCol}>
              <SkeletonBox width={idx % 2 === 0 ? '68%' : '54%'} height={11} radius={6} />
              <SkeletonBox width={idx % 2 === 0 ? '84%' : '72%'} height={9} radius={5} />
            </View>
          </View>
        ))}
      </View>
    </SkeletonShimmerContainer>
  );
}

/**
 * MaskedView Skeleton: 1-to-1 Chat alternating message bubbles.
 */
export function SocialChatMessagesSkeleton({ active = true }: { active?: boolean }) {
  const bubbles: Array<{ mine: boolean; width: `${number}%`; height: number }> = [
    { mine: false, width: '74%', height: 38 },
    { mine: true, width: '64%', height: 32 },
    { mine: false, width: '80%', height: 48 },
    { mine: true, width: '56%', height: 30 },
    { mine: false, width: '68%', height: 36 },
  ];
  return (
    <SkeletonShimmerContainer active={active} initialWidth={240} initialHeight={280} style={styles.socialFlexFill}>
      <View style={styles.socialColGap10}>
        {bubbles.map((b, idx) => (
          <View key={idx} style={b.mine ? styles.socialAlignEnd : styles.socialAlignStart}>
            <SkeletonBox width={b.width} height={b.height} radius={14} />
          </View>
        ))}
      </View>
    </SkeletonShimmerContainer>
  );
}

/**
 * MaskedView Skeleton: Compact shimmer rows for GIF thumbs.
 */
export function SocialChatGifSkeleton({ active = true }: { active?: boolean }) {
  return (
    <SkeletonShimmerContainer active={active} initialWidth={220} initialHeight={56}>
      <View style={styles.rowGap8}>
        <SkeletonBox width={72} height={54} radius={8} />
        <SkeletonBox width={72} height={54} radius={8} />
        <SkeletonBox width={54} height={54} radius={8} />
      </View>
    </SkeletonShimmerContainer>
  );
}

/**
 * MaskedView Skeleton: VA AI thinking bubble.
 */
export function SocialVaTypingSkeleton({ active = true }: { active?: boolean }) {
  return (
    <SkeletonShimmerContainer active={active} initialWidth={130} initialHeight={34}>
      <View style={styles.socialVaTypingCol}>
        <SkeletonBox width={110} height={10} radius={5} />
        <SkeletonBox width={74} height={10} radius={5} />
      </View>
    </SkeletonShimmerContainer>
  );
}

/**
 * MaskedView Skeleton: Compact horizontal load-more shimmer bar.
 */
export function SocialLoadMoreBarSkeleton({ active = true }: { active?: boolean }) {
  return (
    <View style={styles.socialLoadMoreWrap}>
      <SkeletonShimmerContainer active={active} initialWidth={100} initialHeight={14}>
        <SkeletonBox width={90} height={14} radius={7} />
      </SkeletonShimmerContainer>
    </View>
  );
}

/**
 * MaskedView Skeleton: Watch Party room header + member cards.
 */
export function SocialWatchPartySkeleton({ active = true }: { active?: boolean }) {
  return (
    <SkeletonShimmerContainer active={active} initialWidth={240} initialHeight={300} style={styles.socialFlexFill}>
      <View style={styles.socialColGap10}>
        <SkeletonBox width="100%" height={86} radius={20} />
        {Array.from({ length: 2 }, (_, idx) => (
          <View key={idx} style={styles.socialWpCardSk}>
            <View style={styles.rowGap8}>
              <SkeletonBox width={30} height={30} radius={15} />
              <View style={styles.socialMetaCol}>
                <SkeletonBox width="64%" height={11} radius={6} />
                <SkeletonBox width="82%" height={9} radius={5} />
              </View>
            </View>
            <SkeletonBox width="58%" height={9} radius={5} />
          </View>
        ))}
      </View>
    </SkeletonShimmerContainer>
  );
}

/**
 * MaskedView Skeleton: Moments cards inside current/history lists.
 */
export function SocialMomentsSkeleton({ active = true }: { active?: boolean }) {
  return (
    <SkeletonShimmerContainer active={active} initialWidth={240} initialHeight={260} style={styles.socialFlexFill}>
      <View style={styles.socialColGap8}>
        {Array.from({ length: 3 }, (_, idx) => (
          <View key={idx} style={styles.socialMomentSkRow}>
            <SkeletonBox width={30} height={30} radius={15} />
            <View style={styles.socialMetaCol}>
              <SkeletonBox width="56%" height={12} radius={6} />
              <SkeletonBox width="78%" height={10} radius={5} />
            </View>
            <View style={styles.socialIconPair}>
              <SkeletonBox width={26} height={26} radius={13} />
              <SkeletonBox width={26} height={26} radius={13} />
            </View>
          </View>
        ))}
      </View>
    </SkeletonShimmerContainer>
  );
}

/**
 * MaskedView Skeleton: Compact avatar + text rows for invite search / share picker.
 */
export function SocialInlineRowsSkeleton({
  rows = 3,
  active = true,
}: {
  rows?: number;
  active?: boolean;
}) {
  return (
    <SkeletonShimmerContainer active={active} initialWidth={220} initialHeight={rows * 36}>
      <View style={styles.socialColGap8}>
        {Array.from({ length: rows }, (_, idx) => (
          <View key={idx} style={styles.rowGap8}>
            <SkeletonBox width={26} height={26} radius={13} />
            <View style={styles.socialMetaCol}>
              <SkeletonBox width={idx % 2 === 0 ? '72%' : '58%'} height={11} radius={6} />
            </View>
            <SkeletonBox width={28} height={28} radius={14} />
          </View>
        ))}
      </View>
    </SkeletonShimmerContainer>
  );
}

const styles = StyleSheet.create({
  shimmerHost: {
    position: 'relative',
  },
  maskPassRoot: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  shimmerCanvas: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    overflow: 'hidden',
    backgroundColor: 'transparent',
  },
  shimmerBeamWrap: {
    position: 'absolute',
    top: 0,
  },
  skBase: {
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.065)',
  },
  skMaskSolid: {
    backgroundColor: '#FFFFFF',
  },
  skMaskTransparentShell: {
    backgroundColor: 'transparent',
    borderColor: 'transparent',
  },
  playerBackMaskSpacer: {
    width: 44,
    height: 44,
  },
  hubContainer: {
    flex: 1,
  },
  skHeroShell: {
    paddingHorizontal: 18,
    paddingBottom: 14,
    overflow: 'hidden',
  },
  skHeroStage: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    overflow: 'visible',
    marginTop: 6,
    marginBottom: 14,
  },
  skHeroDeckCard: {
    position: 'absolute',
    borderRadius: 24,
    overflow: 'hidden',
    borderWidth: 1.5,
  },
  skHeroCardFar: {
    backgroundColor: '#07090F',
    borderColor: 'rgba(255,255,255,0.08)',
  },
  skHeroCardNear: {
    backgroundColor: '#07090F',
    borderColor: 'rgba(255,255,255,0.12)',
  },
  skHeroCardCenter: {
    backgroundColor: '#07090F',
    borderColor: 'rgba(255,255,255,0.16)',
  },
  skHeroCardFill: {
    backgroundColor: 'transparent',
    backgroundImage:
      'radial-gradient(circle at 22% 30%, rgba(229, 9, 20, 0.16), transparent 48%), radial-gradient(circle at 80% 75%, rgba(213, 0, 85, 0.14), transparent 50%), linear-gradient(90deg, rgba(7, 9, 15, 0.35) 0%, rgba(7, 9, 15, 0.48) 52%, rgba(7, 9, 15, 0.72) 100%)',
  },
  skHeroPlayDot: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  skHeroInfo: {
    alignItems: 'flex-start',
    gap: 8,
  },
  skHeroInfoBody: {
    width: '100%',
    alignItems: 'flex-start',
    gap: 6,
  },
  skHeroNavRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 6,
  },
  skSection: {
    paddingHorizontal: 16,
    gap: 12,
    marginTop: 8,
  },
  skCardRow: {
    flexDirection: 'row',
    gap: 14,
    overflow: 'hidden',
  },
  skWatchedFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 2,
  },
  rowGap8: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  rowGap10: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  rowGap12: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  gridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 6,
  },
  previewWrap: {
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 10,
    gap: 12,
  },
  detailWrap: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  detailHeroBox: {
    height: 360,
    position: 'relative',
    justifyContent: 'flex-end',
  },
  detailPosterSummary: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 14,
    paddingHorizontal: 16,
    paddingBottom: 14,
  },
  detailMiniPosterShell: {
    width: 102,
    height: 150,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: '#121622',
  },
  detailBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 7,
    marginBottom: 6,
  },
  detailProgressBox: {
    marginHorizontal: 16,
    marginBottom: 14,
  },
  detailProgressRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  detailActionsSection: {
    paddingHorizontal: 16,
    gap: 12,
    marginBottom: 18,
  },
  detailQuickActionRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderRadius: RADII.md,
    paddingVertical: 10,
    height: 60,
  },
  detailQuickBtn: {
    alignItems: 'center',
    gap: 6,
    minWidth: 80,
  },
  detailTabsRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    gap: 8,
    marginBottom: 12,
  },
  detailTabBody: {
    paddingHorizontal: 16,
  },
  detailEpHeadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  detailEpGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  detailEpCell: {
    flexBasis: '22%',
    flexGrow: 1,
  },
  playerRoot: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: '#000000',
    zIndex: 32,
  },
  playerWrap: {
    backgroundColor: 'transparent',
    justifyContent: 'space-between',
  },
  playerBackBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(20, 20, 20, 0.56)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  playerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  playerSide: {
    position: 'absolute',
    top: '29%',
  },
  playerCenterWrap: {
    position: 'absolute',
    top: '50%',
    left: 0,
    right: 0,
    alignItems: 'center',
    transform: [{ translateY: -37 }],
  },
  playerCenterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 44,
  },
  playerBottom: {
    gap: 10,
  },
  playerActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  epGridWrap: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    overflow: 'hidden',
  },
  epSkCard: {
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    overflow: 'hidden',
  },
  epSkMeta: {
    paddingHorizontal: 11,
    paddingVertical: 9,
    gap: 6,
  },
  footerGridRow: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    gap: 10,
  },
  heroInfoSkHost: {
    width: '100%',
  },
  heroInfoSkCol: {
    width: '100%',
    alignItems: 'flex-start',
    gap: 7,
  },
  socialFlexFill: {
    flex: 1,
    width: '100%',
  },
  socialColGap8: {
    gap: 8,
  },
  socialColGap10: {
    gap: 10,
  },
  socialFriendSkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    padding: 8,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  socialMetaCol: {
    flex: 1,
    minWidth: 0,
    gap: 6,
  },
  socialAlignStart: {
    alignItems: 'flex-start',
  },
  socialAlignEnd: {
    alignItems: 'flex-end',
  },
  socialVaTypingCol: {
    gap: 6,
    paddingVertical: 2,
  },
  socialLoadMoreWrap: {
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  socialWpCardSk: {
    padding: 10,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.04)',
    gap: 8,
  },
  socialMomentSkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 8,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  socialIconPair: {
    flexDirection: 'row',
    gap: 4,
  },
});
