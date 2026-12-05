import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { BouncyButton } from '../BouncyButton';
import { GlassSurface, LiquidPopupHost } from '../GlassSurface';
import { CachedImage } from '../LazyImage';
import { COLORS } from '../../constants/config';
import {
  answerWatchPartySleepCheckApi,
  changeWatchPartyMemberServerApi,
  setWatchPartySleepTimerApi,
  triggerWatchPartySleepCheckApi,
} from '../../services/socialService';
import { WatchPartyInvite } from '../../types/social';

export interface LoveQuestionItem {
  id: number;
  q: string;
  a: string;
  w: string[];
}

export const LOVE_QUESTIONS: LoveQuestionItem[] = [
  { id: 1, q: 'Ai là người yêu bạn nhất trên đời?', a: 'Chính là anh/em (Chủ phòng)', w: ['Người ngoài hành tinh', 'Ông hàng xóm', 'Không ai cả'] },
  { id: 2, q: 'Món ăn yêu thích nhất của tôi là gì?', a: 'Bất cứ món gì bạn nấu', w: ['Cơm sườn', 'Phở bò', 'Pizza'] },
  { id: 3, q: 'Điều gì làm tôi hạnh phúc nhất?', a: 'Được ở bên cạnh bạn', w: ['Được đi ngủ', 'Được chơi game', 'Được đi chơi một mình'] },
  { id: 4, q: 'Nếu được chọn một nơi để đi du lịch cùng nhau, tôi sẽ chọn?', a: 'Nơi nào có bạn là được', w: ['Sao Hỏa', 'Bắc Cực', 'Sa mạc Sahara'] },
  { id: 5, q: 'Khi tôi giận, bạn nên làm gì?', a: 'Ôm tôi thật chặt', w: ['Bỏ đi chỗ khác', 'Cãi lại', 'Mặc kệ tôi'] },
  { id: 6, q: 'Điểm đáng yêu nhất của tôi là gì?', a: 'Tất cả mọi thứ', w: ['Không có điểm nào', 'Chỉ lúc ngủ mới đáng yêu', 'Đáng ghét chứ không đáng yêu'] },
  { id: 7, q: 'Khi xem phim, tôi thích làm gì nhất?', a: 'Dựa vào vai bạn', w: ['Ngủ gật', 'Bấm điện thoại', 'Nói chuyện ồn ào'] },
  { id: 8, q: 'Món quà nào tôi thích được nhận nhất?', a: 'Tình yêu của bạn', w: ['Một tỷ đồng', 'Siêu xe', 'Biệt thự'] },
  { id: 9, q: 'Nếu tôi là một con vật, tôi sẽ là con gì?', a: 'Mèo con nũng nịu', w: ['Khủng long bạo chúa', 'Lợn lười biếng', 'Gấu hung dữ'] },
  { id: 10, q: 'Tôi thường nghĩ về ai trước khi đi ngủ?', a: 'Là bạn chứ ai', w: ['Người yêu cũ', 'Idol', 'Chẳng nghĩ về ai'] },
  { id: 11, q: 'Câu nói nào tôi muốn nghe nhất từ bạn?', a: 'Anh/Em yêu em/anh', w: ['Nay ăn gì?', 'Mai đi chơi không?', 'Cho mượn tiền'] },
  { id: 12, q: 'Bạn nghĩ tôi yêu bạn nhiều cỡ nào?', a: 'Nhiều hơn cả vũ trụ', w: ['Chút xíu', 'Không biết', 'Bình thường'] },
  { id: 13, q: 'Điều gì ở bạn làm tôi say đắm nhất?', a: 'Nụ cười của bạn', w: ['Tính hay cáu', 'Sự lười biếng', 'Sự vô tâm'] },
  { id: 14, q: 'Nếu tôi bị ốm, bạn sẽ làm gì?', a: 'Chăm sóc tôi ân cần', w: ['Bảo tôi uống nhiều nước ấm', 'Mặc kệ', 'Bỏ chạy'] },
  { id: 15, q: 'Bạn có biết tôi đang nhớ bạn không?', a: 'Biết chứ, mình cũng nhớ bạn', w: ['Không quan tâm', 'Thật á?', 'Điêu'] },
  { id: 16, q: 'Khi chúng ta cãi nhau, ai thường làm hòa trước?', a: 'Người nào yêu nhiều hơn', w: ['Luôn là tôi', 'Luôn là bạn', 'Không ai cả'] },
  { id: 17, q: 'Kỷ niệm đẹp nhất của chúng ta là gì?', a: 'Là mỗi khoảnh khắc bên nhau', w: ['Lúc cãi nhau', 'Lúc chia tay hụt', 'Không có'] },
  { id: 18, q: 'Tôi thích bạn gọi tôi bằng biệt danh gì?', a: 'Bé cưng / Vợ yêu / Chồng yêu', w: ['Ê', 'Này', 'Tên đầy đủ'] },
  { id: 19, q: 'Bạn đánh giá tình yêu của chúng ta mấy điểm?', a: '100/10 điểm', w: ['1 điểm', '5 điểm', 'Âm điểm'] },
  { id: 20, q: 'Câu hỏi cuối cùng: Bạn có buồn ngủ chưa?', a: 'Chưa, vẫn muốn xem phim cùng bạn', w: ['Buồn ngủ ríu mắt rồi', 'Ngủ từ nãy rồi', 'Sắp đi ngủ'] },
];

const SLEEP_TIMER_OPTIONS = [
  { minutes: 5, label: '5 phút' },
  { minutes: 10, label: '10 phút' },
  { minutes: 15, label: '15 phút' },
  { minutes: 30, label: '30 phút' },
  { minutes: 45, label: '45 phút' },
  { minutes: 60, label: '1 tiếng' },
  { minutes: 120, label: '2 tiếng' },
];

const SERVER_OPTIONS = [
  { id: '3', label: 'Hàn Quốc' },
  { id: '99', label: 'Phiên 99' },
  { id: '11', label: 'Phiên 11' },
  { id: '36', label: 'Phiên 36' },
  { id: '9', label: '10 Phút đầu' },
  { id: '40', label: 'Phiên 40' },
];

interface WatchPartyModalsProps {
  inviteModalInvite: WatchPartyInvite | null;
  onAcceptInvite: (inv: WatchPartyInvite) => Promise<void>;
  onDeclineInvite: (invitationId: number) => Promise<void>;

  sleepTimerOpen: boolean;
  onCloseSleepTimer: () => void;
  hasActiveSleepTimer: boolean;
  durationRemainingSec: number;

  serverModalTarget: { memberId: number; memberName: string } | null;
  onCloseServerModal: () => void;

  sleepCheckSetupTarget: { targetId: number | 'all'; targetName: string } | null;
  onCloseSleepCheckSetup: () => void;

  activeSleepCheck: {
    hostName: string;
    questionNumber: number;
    status: 'pending' | 'wrong';
    remainingSec: number;
  } | null;

  onRefreshRoom: () => Promise<void>;
  onShowToast: (title: string, subtitle?: string, tone?: 'default' | 'success' | 'warning' | 'info') => void;
}

export function WatchPartyModals({
  inviteModalInvite,
  onAcceptInvite,
  onDeclineInvite,
  sleepTimerOpen,
  onCloseSleepTimer,
  hasActiveSleepTimer,
  durationRemainingSec,
  serverModalTarget,
  onCloseServerModal,
  sleepCheckSetupTarget,
  onCloseSleepCheckSetup,
  activeSleepCheck,
  onRefreshRoom,
  onShowToast,
}: WatchPartyModalsProps) {
  const [submitting, setSubmitting] = useState(false);
  const [answerError, setAnswerError] = useState(false);
  const [quizCountdown, setQuizCountdown] = useState(60);

  useEffect(() => {
    if (!activeSleepCheck) {
      setAnswerError(false);
      return;
    }
    setQuizCountdown(activeSleepCheck.remainingSec);
    if (activeSleepCheck.status === 'wrong') setAnswerError(true);
    const iv = setInterval(() => {
      setQuizCountdown((c) => Math.max(0, c - 1));
    }, 1000);
    return () => clearInterval(iv);
  }, [activeSleepCheck?.questionNumber, activeSleepCheck?.status, activeSleepCheck?.remainingSec]);

  const quizOptions = useMemo(() => {
    if (!activeSleepCheck) return [];
    const qObj =
      LOVE_QUESTIONS.find((q) => q.id === activeSleepCheck.questionNumber) || LOVE_QUESTIONS[0];
    const list = [
      { text: qObj.a, id: qObj.id },
      ...qObj.w.slice(0, 3).map((w) => ({ text: w, id: -1 })),
    ];
    return list.sort(() => Math.random() - 0.5);
  }, [activeSleepCheck?.questionNumber]);

  const currentQuizObj = useMemo(() => {
    if (!activeSleepCheck) return null;
    return LOVE_QUESTIONS.find((q) => q.id === activeSleepCheck.questionNumber) || LOVE_QUESTIONS[0];
  }, [activeSleepCheck?.questionNumber]);

  return (
    <>
      {/* 1. Incoming Invite Popup */}
      <LiquidPopupHost
        visible={inviteModalInvite !== null}
        onClose={() => {
          if (inviteModalInvite) void onDeclineInvite(inviteModalInvite.id);
        }}
        inline
        from="center"
        zIndex={82}
      >
        <GlassSurface variant="liquid" radius={30} intensity={36} style={styles.modalCard}>
          {inviteModalInvite ? (
            <>
              <View style={styles.inviteHeader}>
                <CachedImage
                  source={{ uri: inviteModalInvite.inviter_avatar_url }}
                  style={styles.inviteAvatar}
                  resizeMode="cover"
                />
                <View style={{ flex: 1 }}>
                  <Text style={styles.modalTitle}>Lời mời Xem chung</Text>
                  <Text style={styles.modalSub}>
                    {inviteModalInvite.inviter_name} mời bạn xem "{inviteModalInvite.movie_name}"
                  </Text>
                </View>
              </View>
              <View style={styles.btnRow}>
                <BouncyButton
                  style={styles.secondaryBtn}
                  onPress={() => void onDeclineInvite(inviteModalInvite.id)}
                >
                  <Text style={styles.btnTxt}>Từ chối</Text>
                </BouncyButton>
                <BouncyButton
                  style={styles.primaryBtn}
                  disabled={submitting}
                  onPress={async () => {
                    setSubmitting(true);
                    try {
                      await onAcceptInvite(inviteModalInvite);
                    } finally {
                      setSubmitting(false);
                    }
                  }}
                >
                  <Text style={styles.btnTxt}>Tham gia ngay</Text>
                </BouncyButton>
              </View>
            </>
          ) : null}
        </GlassSurface>
      </LiquidPopupHost>

      {/* 2. Group Sleep Timer Modal */}
      <LiquidPopupHost
        visible={sleepTimerOpen}
        onClose={onCloseSleepTimer}
        inline
        from="center"
        zIndex={82}
      >
        <GlassSurface variant="liquid" radius={30} intensity={36} style={styles.modalCard}>
          <View style={styles.modalHeaderRow}>
            <Text style={styles.modalTitle}>Hẹn giờ xem phim cả phòng</Text>
            <BouncyButton onPress={onCloseSleepTimer}>
              <Ionicons name="close" size={20} color="#FFF" />
            </BouncyButton>
          </View>
          <View style={styles.chipsWrap}>
            {SLEEP_TIMER_OPTIONS.map((opt) => (
              <BouncyButton
                key={opt.minutes}
                style={styles.chipBtn}
                onPress={async () => {
                  const res = await setWatchPartySleepTimerApi(opt.minutes).catch(() => null);
                  if (res?.success) {
                    onShowToast('Hẹn giờ Xem chung', `Đã đặt ${opt.label} cho cả phòng.`, 'success');
                    onCloseSleepTimer();
                    void onRefreshRoom();
                  }
                }}
              >
                <Text style={styles.chipTxt}>{opt.label}</Text>
              </BouncyButton>
            ))}
          </View>
          <BouncyButton
            disabled={durationRemainingSec <= 0}
            style={[styles.endMovieBtn, durationRemainingSec <= 0 && { opacity: 0.45 }]}
            onPress={async () => {
              const res = await setWatchPartySleepTimerApi(-1).catch(() => null);
              if (res?.success) {
                onShowToast('Hẹn giờ Xem chung', 'Sẽ tắt khi kết thúc phim.', 'success');
                onCloseSleepTimer();
                void onRefreshRoom();
              }
            }}
          >
            <Ionicons name="film-outline" size={16} color="#FFF" />
            <Text style={styles.btnTxt}>
              Khi hết phim {durationRemainingSec > 0 ? `(còn ~${Math.ceil(durationRemainingSec / 60)}p)` : ''}
            </Text>
          </BouncyButton>
          {hasActiveSleepTimer ? (
            <BouncyButton
              style={styles.dangerOutlineBtn}
              onPress={async () => {
                const res = await setWatchPartySleepTimerApi(0).catch(() => null);
                if (res?.success) {
                  onShowToast('Hẹn giờ Xem chung', 'Đã hủy hẹn giờ.', 'info');
                  onCloseSleepTimer();
                  void onRefreshRoom();
                }
              }}
            >
              <Text style={[styles.btnTxt, { color: '#FCA5A5' }]}>Hủy hẹn giờ</Text>
            </BouncyButton>
          ) : null}
        </GlassSurface>
      </LiquidPopupHost>

      {/* 3. Remote Server Selector Modal */}
      <LiquidPopupHost
        visible={serverModalTarget !== null}
        onClose={onCloseServerModal}
        inline
        from="center"
        zIndex={82}
      >
        <GlassSurface variant="liquid" radius={30} intensity={36} style={styles.modalCard}>
          <View style={styles.modalHeaderRow}>
            <Text style={styles.modalTitle}>Đổi máy chủ từ xa</Text>
            <BouncyButton onPress={onCloseServerModal}>
              <Ionicons name="close" size={20} color="#FFF" />
            </BouncyButton>
          </View>
          <Text style={styles.modalSub}>
            Chọn máy chủ cho {serverModalTarget?.memberName || ''}:
          </Text>
          <View style={styles.chipsWrap}>
            {SERVER_OPTIONS.map((srv) => (
              <BouncyButton
                key={srv.id}
                style={styles.chipBtn}
                onPress={async () => {
                  if (!serverModalTarget) return;
                  const res = await changeWatchPartyMemberServerApi(
                    serverModalTarget.memberId,
                    srv.id
                  ).catch(() => null);
                  if (res?.success) {
                    onShowToast('Đã gửi lệnh', `Đổi máy chủ sang ${srv.label}`, 'success');
                    onCloseServerModal();
                  }
                }}
              >
                <Text style={styles.chipTxt}>{srv.label}</Text>
              </BouncyButton>
            ))}
          </View>
        </GlassSurface>
      </LiquidPopupHost>

      {/* 4. Host Sleep Check Setup Modal (20 Love Questions) */}
      <LiquidPopupHost
        visible={sleepCheckSetupTarget !== null}
        onClose={onCloseSleepCheckSetup}
        inline
        from="center"
        zIndex={82}
      >
        <GlassSurface
          variant="liquid"
          radius={30}
          intensity={36}
          style={[styles.modalCard, { maxWidth: 460, maxHeight: 320 }]}
        >
          <View style={styles.modalHeaderRow}>
            <Text style={styles.modalTitle}>
              Thử thách thức tỉnh • {sleepCheckSetupTarget?.targetName || ''}
            </Text>
            <BouncyButton onPress={onCloseSleepCheckSetup}>
              <Ionicons name="close" size={20} color="#FFF" />
            </BouncyButton>
          </View>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {LOVE_QUESTIONS.map((q) => (
              <BouncyButton
                key={q.id}
                style={styles.questionSelectRow}
                onPress={async () => {
                  if (!sleepCheckSetupTarget) return;
                  const res = await triggerWatchPartySleepCheckApi(
                    sleepCheckSetupTarget.targetId,
                    q.id
                  ).catch(() => null);
                  if (res?.success) {
                    onShowToast('Đã gửi thử thách', undefined, 'success');
                    onCloseSleepCheckSetup();
                    void onRefreshRoom();
                  }
                }}
              >
                <Text style={styles.questionSelectTxt}>♡ {q.q}</Text>
              </BouncyButton>
            ))}
          </ScrollView>
        </GlassSurface>
      </LiquidPopupHost>

      {/* 5. Member Sleep Check Answer Quiz Modal */}
      <LiquidPopupHost
        visible={activeSleepCheck !== null}
        onClose={() => {}}
        inline
        from="center"
        zIndex={85}
      >
        <GlassSurface variant="liquid" radius={30} intensity={38} style={[styles.modalCard, { maxWidth: 440 }]}>
          {activeSleepCheck && currentQuizObj ? (
            <>
              <View style={styles.modalHeaderRow}>
                <Text style={[styles.modalTitle, { color: '#F9A8D4' }]}>
                  💌 {activeSleepCheck.hostName} đang hỏi bạn
                </Text>
                <View style={styles.quizTimerBadge}>
                  <Text style={styles.quizTimerTxt}>00:{String(quizCountdown).padStart(2, '0')}</Text>
                </View>
              </View>
              <View style={styles.quizQuestionBox}>
                <Text style={styles.quizQuestionTxt}>{currentQuizObj.q}</Text>
              </View>
              {answerError ? (
                <Text style={styles.quizErrorTxt}>🙈 Ui sai rồi nè, thử lại nha! 😜</Text>
              ) : null}
              <View style={{ gap: 7 }}>
                {quizOptions.map((opt, idx) => (
                  <BouncyButton
                    key={`${opt.text}_${idx}`}
                    disabled={submitting}
                    style={styles.quizOptionBtn}
                    onPress={async () => {
                      Haptics.selectionAsync();
                      setSubmitting(true);
                      try {
                        const res = await answerWatchPartySleepCheckApi(opt.id);
                        if (res?.status === 'success' || res?.success) {
                          setAnswerError(false);
                          onShowToast('Đã xác nhận thành công!', undefined, 'success');
                          await onRefreshRoom();
                        } else if (res?.status === 'wrong') {
                          setAnswerError(true);
                        } else {
                          await onRefreshRoom();
                        }
                      } finally {
                        setSubmitting(false);
                      }
                    }}
                  >
                    <View style={styles.quizOptLetter}>
                      <Text style={styles.quizOptLetterTxt}>
                        {['A', 'B', 'C', 'D'][idx] || idx + 1}
                      </Text>
                    </View>
                    <Text style={styles.quizOptTxt}>{opt.text}</Text>
                  </BouncyButton>
                ))}
              </View>
            </>
          ) : null}
        </GlassSurface>
      </LiquidPopupHost>
    </>
  );
}

const styles = StyleSheet.create({
  modalCard: {
    width: '92%',
    maxWidth: 390,
    padding: 18,
    gap: 12,
  },
  modalHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  modalTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    flexShrink: 1,
  },
  modalSub: {
    color: COLORS.textSecondary,
    fontSize: 12.5,
    lineHeight: 17,
  },
  inviteHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  inviteAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
  },
  btnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  primaryBtn: {
    flex: 1,
    height: 38,
    borderRadius: 19,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtn: {
    flex: 1,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnTxt: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chipBtn: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  chipTxt: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  endMovieBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 38,
    borderRadius: 14,
    backgroundColor: 'rgba(56, 189, 248, 0.25)',
  },
  dangerOutlineBtn: {
    height: 36,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  questionSelectRow: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  questionSelectTxt: {
    color: '#FFFFFF',
    fontSize: 12,
    lineHeight: 16,
  },
  quizTimerBadge: {
    backgroundColor: 'rgba(236, 72, 153, 0.25)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 10,
  },
  quizTimerTxt: {
    color: '#FBCFE8',
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  quizQuestionBox: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 14,
    padding: 12,
  },
  quizQuestionTxt: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
    textAlign: 'center',
  },
  quizErrorTxt: {
    color: '#FCA5A5',
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  quizOptionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  quizOptLetter: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(236, 72, 153, 0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  quizOptLetterTxt: {
    color: '#FFF',
    fontSize: 11.5,
    fontWeight: '800',
  },
  quizOptTxt: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '600',
    flex: 1,
  },
});
