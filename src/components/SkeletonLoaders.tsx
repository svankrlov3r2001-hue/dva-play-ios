import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Easing,
  StyleProp,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
  ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { COLORS, RADII } from '../constants/config';

/**
 * Per-skeleton-instance native 60fps shimmer loop.
 * Starts via requestAnimationFrame after mount/activation so RN 0.88 Fabric
 * always binds the native driver animation to mounted views.
 */
export function useShimmerProgress(active = true): Animated.Value {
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
          duration: 1150,
          easing: Easing.inOut(Easing.ease),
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
  }, [active, progress]);

  return progress;
}

export function SkeletonBox({
  progress,
  width,
  height,
  radius = 14,
  maxSweep = 460,
  style,
}: {
  progress: Animated.Value;
  width?: number | `${number}%`;
  height?: number;
  radius?: number;
  maxSweep?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const translateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [-220, maxSweep],
  });

  return (
    <View
      style={[
        styles.skBase,
        width !== undefined ? { width } : null,
        height !== undefined ? { height } : null,
        { borderRadius: radius },
        style,
      ]}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          styles.skSweep,
          {
            transform: [{ translateX }],
          },
        ]}
      >
        <LinearGradient
          colors={[
            'transparent',
            'rgba(255,255,255,0.06)',
            'rgba(255,255,255,0.22)',
            'rgba(255,255,255,0.06)',
            'transparent',
          ]}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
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
  const progress = useShimmerProgress(active);
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const portraitWidth = Math.min(winWidth, winHeight);
  const cardW = Math.min(208, portraitWidth * 0.54);
  const cardH = Math.round(cardW * 1.44);

  return (
    <View style={[styles.hubContainer, { paddingTop: topInset + 104 }]}>
      <View style={styles.skHeroShell}>
        <View style={[styles.skHeroStage, { height: cardH + 22 }]}>
          <View
            style={[
              styles.skHeroDeckCard,
              styles.skHeroCardFar,
              {
                width: cardW,
                height: cardH,
                opacity: 0.56,
                zIndex: 10,
                transform: [
                  { translateX: -128 },
                  { translateY: 16 },
                  { skewY: '9deg' },
                  { scale: 0.72 },
                ],
              },
            ]}
          >
            <SkeletonBox
              progress={progress}
              style={[StyleSheet.absoluteFill, styles.skHeroCardFill]}
              radius={22}
            />
          </View>
          <View
            style={[
              styles.skHeroDeckCard,
              styles.skHeroCardFar,
              {
                width: cardW,
                height: cardH,
                opacity: 0.56,
                zIndex: 10,
                transform: [
                  { translateX: 128 },
                  { translateY: 16 },
                  { skewY: '-9deg' },
                  { scale: 0.72 },
                ],
              },
            ]}
          >
            <SkeletonBox
              progress={progress}
              style={[StyleSheet.absoluteFill, styles.skHeroCardFill]}
              radius={22}
            />
          </View>
          <View
            style={[
              styles.skHeroDeckCard,
              styles.skHeroCardNear,
              {
                width: cardW,
                height: cardH,
                opacity: 0.9,
                zIndex: 20,
                transform: [
                  { translateX: -76 },
                  { translateY: 8 },
                  { skewY: '3.2deg' },
                  { scale: 0.86 },
                ],
              },
            ]}
          >
            <SkeletonBox
              progress={progress}
              style={[StyleSheet.absoluteFill, styles.skHeroCardFill]}
              radius={22}
            />
          </View>
          <View
            style={[
              styles.skHeroDeckCard,
              styles.skHeroCardNear,
              {
                width: cardW,
                height: cardH,
                opacity: 0.9,
                zIndex: 20,
                transform: [
                  { translateX: 76 },
                  { translateY: 8 },
                  { skewY: '-3.2deg' },
                  { scale: 0.86 },
                ],
              },
            ]}
          >
            <SkeletonBox
              progress={progress}
              style={[StyleSheet.absoluteFill, styles.skHeroCardFill]}
              radius={22}
            />
          </View>
          <View
            style={[
              styles.skHeroDeckCard,
              styles.skHeroCardCenter,
              {
                width: cardW,
                height: cardH,
                zIndex: 100,
              },
            ]}
          >
            <SkeletonBox
              progress={progress}
              style={[StyleSheet.absoluteFill, styles.skHeroCardFill]}
              radius={22}
            />
            <View style={styles.skHeroPlayDot} />
          </View>
        </View>

        <View style={styles.skHeroInfo}>
          <View style={styles.skHeroInfoBody}>
            <SkeletonBox progress={progress} width={72} height={24} radius={24} />
            <SkeletonBox progress={progress} width="74%" height={30} radius={10} />
            <SkeletonBox progress={progress} width="36%" height={16} radius={7} />
            <SkeletonBox progress={progress} width="44%" height={16} radius={7} />
            <View style={{ width: '100%', gap: 6, marginTop: 1 }}>
              <SkeletonBox progress={progress} width="96%" height={13} radius={6} />
              <SkeletonBox progress={progress} width="92%" height={13} radius={6} />
              <SkeletonBox progress={progress} width="84%" height={13} radius={6} />
            </View>
          </View>
          <View style={[styles.rowGap10, { marginTop: 4 }]}>
            <SkeletonBox progress={progress} width={138} height={42} radius={24} />
            <SkeletonBox progress={progress} width={42} height={42} radius={21} />
            <SkeletonBox progress={progress} width={42} height={42} radius={21} />
          </View>
          <View style={styles.skHeroNavRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <SkeletonBox progress={progress} width={22} height={7} radius={4} />
              <SkeletonBox progress={progress} width={7} height={7} radius={4} />
              <SkeletonBox progress={progress} width={7} height={7} radius={4} />
              <SkeletonBox progress={progress} width={7} height={7} radius={4} />
              <SkeletonBox progress={progress} width={7} height={7} radius={4} />
              <SkeletonBox progress={progress} width={7} height={7} radius={4} />
              <SkeletonBox progress={progress} width={7} height={7} radius={4} />
              <SkeletonBox progress={progress} width={7} height={7} radius={4} />
              <SkeletonBox progress={progress} width={7} height={7} radius={4} />
            </View>
            <View style={styles.rowGap8}>
              <SkeletonBox progress={progress} width={32} height={32} radius={16} />
              <SkeletonBox progress={progress} width={32} height={32} radius={16} />
            </View>
          </View>
        </View>
      </View>

      <View style={styles.skSection}>
        <SkeletonBox progress={progress} width={108} height={22} radius={8} />
        <View style={styles.skCardRow}>
          {[0, 1].map((idx) => (
            <View key={`watched-${idx}`} style={{ width: 268 }}>
              <SkeletonBox
                progress={progress}
                width={268}
                height={151}
                radius={40}
                style={{ marginBottom: 9 }}
              />
              <View style={styles.skWatchedFooter}>
                <SkeletonBox progress={progress} width={38} height={38} radius={19} />
                <View style={{ flex: 1, gap: 5 }}>
                  <SkeletonBox progress={progress} width="76%" height={13} radius={6} />
                  <SkeletonBox progress={progress} width="54%" height={11} radius={5} />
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
 * 3-column catalog grid skeleton for ExploreScreen & SearchScreen
 */
export function ExploreGridSkeleton({
  cardWidth,
  active = true,
}: {
  cardWidth: number;
  active?: boolean;
}) {
  const progress = useShimmerProgress(active);
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const portraitWidth = Math.min(winWidth, winHeight);
  const safeCardW = Math.min(cardWidth, Math.floor((portraitWidth - 32 - 20) / 3));
  const cardH = Math.round(safeCardW * 1.48);

  return (
    <View style={[styles.gridWrap, { width: portraitWidth }]}>
      {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((idx) => (
        <View key={idx} style={{ width: safeCardW, gap: 6, marginBottom: 14 }}>
          <SkeletonBox progress={progress} width={safeCardW} height={cardH} radius={16} />
          <SkeletonBox progress={progress} width="82%" height={12} radius={6} />
        </View>
      ))}
    </View>
  );
}

/**
 * Sheet skeleton matching PreviewSheetModal
 */
export function PreviewSheetSkeleton({ active = true }: { active?: boolean }) {
  const progress = useShimmerProgress(active);
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const portraitWidth = Math.min(winWidth, winHeight);
  const playW = Math.max(130, Math.round(portraitWidth * 0.38));
  return (
    <View style={styles.previewWrap}>
      <SkeletonBox progress={progress} width="64%" height={28} radius={10} />
      <View style={styles.rowGap10}>
        <SkeletonBox progress={progress} width={96} height={18} radius={9} />
        <SkeletonBox progress={progress} width={44} height={18} radius={9} />
        <SkeletonBox progress={progress} width={60} height={18} radius={9} />
      </View>
      <View style={{ gap: 8, marginTop: 4 }}>
        <SkeletonBox progress={progress} width="96%" height={13} radius={6} />
        <SkeletonBox progress={progress} width="90%" height={13} radius={6} />
        <SkeletonBox progress={progress} width="68%" height={13} radius={6} />
      </View>
      <View style={[styles.rowGap10, { marginTop: 10 }]}>
        <SkeletonBox progress={progress} width={playW} height={46} radius={18} style={{ flex: 1 }} />
        <SkeletonBox progress={progress} width={46} height={46} radius={18} />
        <SkeletonBox progress={progress} width={92} height={46} radius={18} />
      </View>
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
  const progress = useShimmerProgress(active);
  return (
    <View style={styles.detailWrap}>
      {/* Hero Banner matching MovieDetailScreen styles.heroBox (height: 360) */}
      <View style={styles.detailHeroBox}>
        <SkeletonBox
          progress={progress}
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
        <View style={styles.detailPosterSummary}>
          <View style={styles.detailMiniPosterShell}>
            <SkeletonBox progress={progress} style={StyleSheet.absoluteFill} radius={18} />
          </View>
          <View style={{ flex: 1 }}>
            <View style={{ gap: 5, marginBottom: 8 }}>
              <SkeletonBox progress={progress} width="94%" height={21} radius={7} />
              <SkeletonBox progress={progress} width="72%" height={21} radius={7} />
            </View>
            <View style={styles.detailBadgeRow}>
              <SkeletonBox progress={progress} width={40} height={20} radius={8} />
              <SkeletonBox progress={progress} width={36} height={16} radius={6} />
              <SkeletonBox progress={progress} width={44} height={16} radius={6} />
              <SkeletonBox progress={progress} width={48} height={19} radius={7} />
              <SkeletonBox progress={progress} width={64} height={20} radius={999} />
            </View>
            <View style={{ gap: 4 }}>
              <SkeletonBox progress={progress} width="92%" height={12} radius={5} />
              <SkeletonBox progress={progress} width="44%" height={12} radius={5} />
            </View>
          </View>
        </View>
      </View>

      {/* Watch Progress matching styles.progressBox */}
      <View style={styles.detailProgressBox}>
        <View style={styles.detailProgressRow}>
          <SkeletonBox progress={progress} width={108} height={13} radius={6} />
          <SkeletonBox progress={progress} width={72} height={12} radius={6} />
        </View>
        <SkeletonBox progress={progress} width="100%" height={4} radius={2} />
      </View>

      {/* Primary Actions matching styles.actionsSection */}
      <View style={styles.detailActionsSection}>
        <SkeletonBox progress={progress} width="100%" height={50} radius={RADII.md} />
        <View style={styles.detailQuickActionRow}>
          {[0, 1, 2].map((q) => (
            <View key={q} style={styles.detailQuickBtn}>
              <SkeletonBox progress={progress} width={22} height={22} radius={11} />
              <SkeletonBox progress={progress} width={52} height={11} radius={5} />
            </View>
          ))}
        </View>
      </View>

      {/* Detail Tabs matching styles.tabsRow */}
      <View style={styles.detailTabsRow}>
        <SkeletonBox progress={progress} width={154} height={34} radius={999} />
        <SkeletonBox progress={progress} width={88} height={34} radius={999} />
        <SkeletonBox progress={progress} width={92} height={34} radius={999} />
      </View>

      {/* Tab Body matching styles.tabBody */}
      <View style={styles.detailTabBody}>
        <View style={{ gap: 8, marginBottom: 18 }}>
          <SkeletonBox progress={progress} width="98%" height={13} radius={6} />
          <SkeletonBox progress={progress} width="94%" height={13} radius={6} />
          <SkeletonBox progress={progress} width="96%" height={13} radius={6} />
          <SkeletonBox progress={progress} width="91%" height={13} radius={6} />
          <SkeletonBox progress={progress} width="95%" height={13} radius={6} />
          <SkeletonBox progress={progress} width="62%" height={13} radius={6} />
        </View>
        <View style={styles.detailEpHeadingRow}>
          <SkeletonBox progress={progress} width={148} height={19} radius={7} />
          <SkeletonBox progress={progress} width={68} height={21} radius={999} />
        </View>
        <View style={styles.detailEpGrid}>
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <SkeletonBox
              key={i}
              progress={progress}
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
  const progress = useShimmerProgress(active);
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const landscapeWidth = Math.max(winWidth, winHeight);
  const sweepMax = Math.max(540, Math.round(landscapeWidth));
  const effectiveLeft = Math.max(18, leftInset);
  const effectiveRight = Math.max(18, rightInset);

  return (
    <View style={styles.playerRoot}>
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
              <TouchableOpacity onPress={onBack} style={styles.playerBackBtn}>
                <Ionicons name="chevron-back" size={23} color="#FFF" />
              </TouchableOpacity>
            ) : (
              <SkeletonBox progress={progress} width={44} height={44} radius={22} />
            )}
            <View style={{ gap: 6 }}>
              <SkeletonBox progress={progress} width={220} height={18} radius={8} />
              <SkeletonBox progress={progress} width={116} height={12} radius={6} />
            </View>
          </View>
          {/* 3 separate rounded Liquid Glass top-right capsules */}
          <View style={styles.rowGap8}>
            <SkeletonBox progress={progress} width={148} height={50} radius={25} />
            <SkeletonBox progress={progress} width={102} height={50} radius={25} />
            <SkeletonBox progress={progress} width={50} height={50} radius={25} />
          </View>
        </View>

        {/* Right Vertical Capsule Skeleton */}
        <View style={[styles.playerSide, { right: 14 }]}>
          <SkeletonBox progress={progress} width={48} height={138} radius={24} />
        </View>

        {/* True Vertical & Horizontal Center Controls Skeleton */}
        <View pointerEvents="none" style={styles.playerCenterWrap}>
          <View style={styles.playerCenterRow}>
            <SkeletonBox progress={progress} width={56} height={56} radius={28} />
            <SkeletonBox progress={progress} width={78} height={78} radius={26} />
            <SkeletonBox progress={progress} width={56} height={56} radius={28} />
          </View>
        </View>

        {/* Bottom Scrubber & Icon Pills Skeleton */}
        <View style={styles.playerBottom}>
          <SkeletonBox progress={progress} width={92} height={14} radius={7} />
          <SkeletonBox
            progress={progress}
            width="100%"
            height={6}
            radius={3}
            maxSweep={sweepMax}
          />
          <View style={styles.playerActionsRow}>
            <View style={styles.rowGap8}>
              <SkeletonBox progress={progress} width={68} height={42} radius={21} />
              <SkeletonBox progress={progress} width={42} height={42} radius={21} />
              <SkeletonBox progress={progress} width={42} height={42} radius={21} />
              <SkeletonBox progress={progress} width={42} height={42} radius={21} />
              <SkeletonBox progress={progress} width={42} height={42} radius={21} />
            </View>
            <View style={styles.rowGap8}>
              <SkeletonBox progress={progress} width={72} height={42} radius={21} />
              <SkeletonBox progress={progress} width={126} height={42} radius={21} />
            </View>
          </View>
        </View>
      </View>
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
  const progress = useShimmerProgress(active);
  const safeCardW = Math.max(88, cardWidth);
  const thumbH = Math.max(50, Math.round((safeCardW * 9) / 16));
  const totalCards = Math.max(2, numCols * rowCount);
  const sweepMax = safeCardW + 140;

  return (
    <View style={styles.epGridWrap}>
      {Array.from({ length: totalCards }, (_, idx) => (
        <View key={idx} style={[styles.epSkCard, { width: safeCardW }]}>
          <SkeletonBox
            progress={progress}
            width={safeCardW}
            height={thumbH}
            radius={0}
            maxSweep={sweepMax}
          />
          <View style={styles.epSkMeta}>
            <SkeletonBox progress={progress} width="58%" height={13} radius={6} maxSweep={sweepMax} />
            <SkeletonBox progress={progress} width="78%" height={10} radius={5} maxSweep={sweepMax} />
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  skBase: {
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.065)',
  },
  skSweep: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 200,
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
});
