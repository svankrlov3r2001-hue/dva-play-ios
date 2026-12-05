import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WaterDropToastIcon, WaterDropToastPayload } from './WaterDropToastBanner';
import { COLORS } from '../constants/config';
import {
  SocialTabKey,
  WatchPartyInvite,
  WatchPartyRoom,
} from '../types/social';

export interface PlayerSocialSideDockProps {
  visible: boolean;
  activeTab: SocialTabKey | null;
  dockWidth: number;
  onSelectTab: (tab: SocialTabKey) => void;
  onClose: () => void;
  chatUnreadCount: number;
  onClearChatUnread: () => void;
  currentStreamCode: string;
  currentMovieFullTitle: string;
  getCurrentTimeSec: () => number;
  onJumpToMoment: (streamCode: string, timeSec: number) => void | Promise<void>;
  onShowToast: (
    title: string,
    subtitle?: string,
    tone?: WaterDropToastPayload['tone'],
    icon?: WaterDropToastIcon,
    durationSec?: number
  ) => void;
  // Watch Party state managed by PlayerModal / useWatchPartySync (Group 6)
  watchPartyRoom?: WatchPartyRoom | null;
  watchPartyMyUserId?: number;
  watchPartyInRoom?: boolean;
  watchPartyPendingInvite?: WatchPartyInvite | null;
  watchPartyServerClockOffset?: number;
  watchPartyDurationSec?: number;
  onWatchPartyRefresh?: () => Promise<void>;
  onWatchPartyAcceptInvite?: (invitationId: number) => Promise<void>;
  onWatchPartyDeclineInvite?: (invitationId: number) => Promise<void>;
  onWatchPartyOpenSleepTimerModal?: () => void;
  onWatchPartyOpenServerModal?: (memberId: number, memberName: string) => void;
  onWatchPartyOpenSleepCheckSetupModal?: (targetId: number | 'all', targetName: string) => void;
  renderChatTab?: () => React.ReactNode;
  renderWatchPartyTab?: () => React.ReactNode;
  renderMomentsTab?: () => React.ReactNode;
}

/**
 * Right-side 30% Split-Screen dock animated purely on GPU (translateX + opacity, useNativeDriver: true).
 * Never triggers Yoga layout changes on the left 70% video stage.
 */
export const PlayerSocialSideDock = React.memo(function PlayerSocialSideDock({
  visible,
  activeTab,
  dockWidth,
  renderChatTab,
  renderWatchPartyTab,
  renderMomentsTab,
}: PlayerSocialSideDockProps) {
  const insets = useSafeAreaInsets();
  const [mounted, setMounted] = useState(visible);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const lastTabRef = useRef<SocialTabKey>(activeTab || 'chat');
  if (activeTab) {
    lastTabRef.current = activeTab;
  }

  const translateX = useRef(new Animated.Value(visible ? 0 : dockWidth + 24)).current;
  const opacity = useRef(new Animated.Value(visible ? 1 : 0)).current;

  useEffect(() => {
    translateX.stopAnimation();
    opacity.stopAnimation();
    if (visible) {
      setMounted(true);
      opacity.setValue(0);
      translateX.setValue(dockWidth + 24);
      Animated.parallel([
        Animated.timing(opacity, {
          toValue: 1,
          duration: 190,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.spring(translateX, {
          toValue: 0,
          stiffness: 210,
          damping: 16.5,
          mass: 0.92,
          useNativeDriver: true,
        }),
      ]).start();
      return;
    }

    if (!mounted) return;
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 0,
        duration: 160,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(translateX, {
        toValue: dockWidth + 24,
        duration: 180,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      if (finished && !visibleRef.current) {
        setMounted(false);
      }
    });
  }, [visible, mounted, dockWidth, opacity, translateX]);

  if (!mounted) return null;

  const displayedTab = activeTab || lastTabRef.current;

  return (
    <Animated.View
      pointerEvents={visible ? 'auto' : 'none'}
      style={[
        styles.dockRoot,
        {
          width: dockWidth,
          paddingRight: Math.max(8, insets.right * 0.45),
          paddingTop: Math.max(8, insets.top * 0.5),
          paddingBottom: Math.max(8, insets.bottom * 0.45),
          opacity,
          transform: [{ translateX }],
        },
      ]}
    >
      <View style={styles.dockCard}>
        <BlurView
          intensity={28}
          tint="systemUltraThinMaterialDark"
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.dockGlassTint]} />

        {/* Lazy-mounted body kept cleanly inside dock bounds above keyboard */}
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.bodyWrap}
        >
          {visible && displayedTab === 'chat'
            ? renderChatTab?.() ?? (
                <View style={styles.stubBox}>
                  <Text style={styles.stubText}>Đang khởi tạo Chat...</Text>
                </View>
              )
            : null}
          {visible && displayedTab === 'watch_party'
            ? renderWatchPartyTab?.() ?? (
                <View style={styles.stubBox}>
                  <Text style={styles.stubText}>Đang khởi tạo Xem chung...</Text>
                </View>
              )
            : null}
          {visible && displayedTab === 'moments'
            ? renderMomentsTab?.() ?? (
                <View style={styles.stubBox}>
                  <Text style={styles.stubText}>Đang khởi tạo Khoảnh khắc...</Text>
                </View>
              )
            : null}
        </KeyboardAvoidingView>
      </View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  dockRoot: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    zIndex: 28,
    backgroundColor: 'transparent',
  },
  dockCard: {
    flex: 1,
    borderRadius: 24,
    overflow: 'hidden',
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  dockGlassTint: {
    backgroundColor: 'rgba(20, 20, 20, 0.2)',
  },
  bodyWrap: {
    flex: 1,
    overflow: 'hidden',
  },
  stubBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  stubText: {
    color: COLORS.textSecondary,
    fontSize: 12,
  },
});
