import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useVideoPlayer, VideoView } from 'expo-video';
import * as Haptics from 'expo-haptics';
import { BouncyButton } from '../BouncyButton';
import { GlassSurface, LiquidPopupHost } from '../GlassSurface';
import { CachedImage } from '../LazyImage';
import { COLORS } from '../../constants/config';

function formatVoiceSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

interface ActiveVoiceAudioPlayerProps {
  uri: string;
  playing: boolean;
  onStatus: (curSec: number, durSec: number, isReady: boolean) => void;
  onEnded: () => void;
}

/**
 * Lazily mounted audio-only expo-video player created ONLY when the user taps Play on a voice note.
 * Uses pure expo-video, 100% compatible with Expo Go & native build.
 */
function ActiveVoiceAudioPlayer({
  uri,
  playing,
  onStatus,
  onEnded,
}: ActiveVoiceAudioPlayerProps) {
  const player = useVideoPlayer(uri, (p) => {
    p.timeUpdateEventInterval = 0.25;
    p.play();
  });

  useEffect(() => {
    try {
      if (playing) player.play();
      else player.pause();
    } catch {}
  }, [playing, player]);

  useEffect(() => {
    const subTime = player.addListener('timeUpdate', (payload: any) => {
      const cur = Number(payload?.currentTime ?? player.currentTime ?? 0);
      const dur = Number(player.duration ?? 0);
      onStatus(cur, dur, true);
    });
    const subEnd = player.addListener('playToEnd', () => {
      onEnded();
    });
    return () => {
      subTime.remove();
      subEnd.remove();
    };
  }, [player, onStatus, onEnded]);

  return (
    <View style={styles.hiddenAudioBox} pointerEvents="none">
      <VideoView player={player} style={styles.hiddenAudioBox} nativeControls={false} />
    </View>
  );
}

interface ChatVoiceBubbleProps {
  uri: string;
  isMine: boolean;
}

export function ChatVoiceBubble({ uri, isMine }: ChatVoiceBubbleProps) {
  const [activated, setActivated] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [curSec, setCurSec] = useState(0);
  const [durSec, setDurSec] = useState(0);

  const pct = durSec > 0 ? Math.min(100, Math.max(0, (curSec / durSec) * 100)) : 0;

  return (
    <View style={[styles.voiceRow, isMine && styles.voiceRowMine]}>
      <BouncyButton
        pressScale={0.86}
        style={styles.voicePlayBtn}
        onPress={() => {
          Haptics.selectionAsync();
          if (!activated) {
            setActivated(true);
            setPlaying(true);
          } else {
            setPlaying((p) => !p);
          }
        }}
      >
        <Ionicons name={playing ? 'pause' : 'play'} size={14} color="#FFF" />
      </BouncyButton>

      <View style={styles.voiceTrackWrap}>
        <View style={styles.voiceTrack}>
          <View style={[styles.voiceFill, { width: `${pct}%` }]} />
        </View>
        <Text style={styles.voiceTime}>
          {activated && durSec > 0
            ? `${formatVoiceSec(curSec)} / ${formatVoiceSec(durSec)}`
            : 'Tin nhắn thoại'}
        </Text>
      </View>

      {activated ? (
        <ActiveVoiceAudioPlayer
          uri={uri}
          playing={playing}
          onStatus={(c, d) => {
            setCurSec(c);
            if (d > 0) setDurSec(d);
          }}
          onEnded={() => {
            setPlaying(false);
            setCurSec(0);
          }}
        />
      ) : null}
    </View>
  );
}

export interface ChatImageViewerState {
  uri: string;
  messageId?: number;
}

interface ChatImageViewerModalProps {
  viewer: ChatImageViewerState | null;
  onClose: () => void;
  onQuickReply?: (messageId: number | undefined, text: string) => Promise<void>;
}

export function ChatImageViewerModal({
  viewer,
  onClose,
  onQuickReply,
}: ChatImageViewerModalProps) {
  const { width, height } = useWindowDimensions();
  const [replyTxt, setReplyTxt] = useState('');
  const [sending, setSending] = useState(false);

  const handleSend = async () => {
    const clean = replyTxt.trim();
    if (!clean || !onQuickReply || sending) return;
    setSending(true);
    try {
      await onQuickReply(viewer?.messageId, clean);
      setReplyTxt('');
      onClose();
    } finally {
      setSending(false);
    }
  };

  return (
    <LiquidPopupHost
      visible={viewer !== null}
      onClose={onClose}
      inline
      from="center"
      backdropColor="rgba(0,0,0,0.72)"
      zIndex={80}
    >
      <GlassSurface
        variant="liquid"
        radius={28}
        intensity={36}
        style={[styles.viewerCard, { width: Math.min(width - 40, 620), height: Math.min(height - 32, 340) }]}
      >
        <View style={styles.viewerTop}>
          <Text style={styles.viewerTitle}>Xem hình ảnh</Text>
          <BouncyButton pressScale={0.86} style={styles.viewerCloseBtn} onPress={onClose}>
            <Ionicons name="close" size={20} color="#FFF" />
          </BouncyButton>
        </View>
        <View style={styles.viewerImgWrap}>
          {viewer?.uri ? (
            <CachedImage
              source={{ uri: viewer.uri }}
              style={styles.viewerImg}
              resizeMode="contain"
            />
          ) : (
            <ActivityIndicator size="small" color="#FFF" />
          )}
        </View>
        {onQuickReply ? (
          <View style={styles.viewerReplyBar}>
            <TextInput
              value={replyTxt}
              onChangeText={setReplyTxt}
              placeholder="Nhắn trả lời ảnh này..."
              placeholderTextColor="rgba(255,255,255,0.45)"
              style={styles.viewerInput}
              returnKeyType="send"
              onSubmitEditing={() => void handleSend()}
            />
            <BouncyButton
              pressScale={0.9}
              disabled={!replyTxt.trim() || sending}
              style={styles.viewerSendBtn}
              onPress={() => void handleSend()}
            >
              {sending ? (
                <ActivityIndicator size="small" color="#FFF" />
              ) : (
                <Ionicons name="send" size={16} color="#FFF" />
              )}
            </BouncyButton>
          </View>
        ) : null}
      </GlassSurface>
    </LiquidPopupHost>
  );
}

const styles = StyleSheet.create({
  hiddenAudioBox: {
    position: 'absolute',
    width: 1,
    height: 1,
    opacity: 0,
  },
  voiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minWidth: 138,
    paddingVertical: 2,
  },
  voiceRowMine: {},
  voicePlayBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceTrackWrap: {
    flex: 1,
    gap: 3,
  },
  voiceTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.22)',
    overflow: 'hidden',
  },
  voiceFill: {
    height: '100%',
    backgroundColor: '#FFFFFF',
  },
  voiceTime: {
    color: 'rgba(255,255,255,0.78)',
    fontSize: 10,
    fontWeight: '600',
  },
  viewerCard: {
    padding: 14,
    gap: 10,
  },
  viewerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  viewerTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  viewerCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerImgWrap: {
    flex: 1,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerImg: {
    width: '100%',
    height: '100%',
  },
  viewerReplyBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  viewerInput: {
    flex: 1,
    height: 38,
    borderRadius: 19,
    paddingHorizontal: 14,
    backgroundColor: 'rgba(255,255,255,0.1)',
    color: '#FFFFFF',
    fontSize: 13,
  },
  viewerSendBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
