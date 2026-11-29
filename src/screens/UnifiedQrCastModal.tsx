import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import * as LocalAuthentication from 'expo-local-authentication';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AmbientAppBackground } from '../components/AmbientAppBackground';
import { showAppAlert } from '../components/AppAlertModal';
import { BouncyButton } from '../components/BouncyButton';
import { GlassSurface } from '../components/GlassSurface';
import { COLORS } from '../constants/config';
import { useAuth } from '../context/AuthContext';
import {
  approveQuickLoginQrApi,
  castPairApi,
  castPushApi,
  castStatusApi,
  castStopApi,
  claimQuickLoginQrApi,
  fetchQrPendingDevicesApi,
  QrPendingDevice,
} from '../services/api';
import { CastMoviePayload } from './CastModal';
import { extractQuickLoginKey } from './QuickLoginQrModal';

export type UnifiedQrTab = 'login' | 'cast';

export interface UnifiedQrCastModalProps {
  visible: boolean;
  initialTab?: UnifiedQrTab;
  movieToCast?: CastMoviePayload | null;
  onClose: () => void;
}

function fmtSec(sec?: number): string {
  const n = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(n / 3600);
  const m = Math.floor((n % 3600) / 60);
  const s = n % 60;
  const mm = m < 10 ? `0${m}` : `${m}`;
  const ss = s < 10 ? `0${s}` : `${s}`;
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function formatPairCodeDisplay(code: string): string {
  const clean = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (clean.length === 6) {
    return `${clean.slice(0, 3)} ${clean.slice(3)}`;
  }
  return clean;
}

function formatDeviceKey(rawKey: string): string {
  return String(rawKey || '')
    .replace(/\s+/g, '')
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

function deviceIconName(device: string): keyof typeof Ionicons.glyphMap {
  const d = String(device || '').toLowerCase();
  if (d.includes('windows')) return 'logo-windows';
  if (d.includes('iphone') || d.includes('ipad') || d.includes('ipod') || d.includes('mac')) {
    return 'logo-apple';
  }
  if (d.includes('android')) return 'logo-android';
  return 'laptop-outline';
}

export function extractCastPairCode(raw: string): string {
  const trimmed = String(raw || '').trim();
  const urlMatch = trimmed.match(/[?&](?:code|pair)=([A-Za-z0-9]{6})\b/i);
  if (urlMatch) return urlMatch[1].toUpperCase();
  const tagMatch = trimmed.match(/DVACAST:([A-Za-z0-9]{6})/i);
  if (tagMatch) return tagMatch[1].toUpperCase();
  const cleaned = trimmed.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (cleaned.length === 6) return cleaned;
  return '';
}

export function detectScannedQrPayload(
  raw: string,
  preferredTab: UnifiedQrTab
): { type: UnifiedQrTab; code: string } | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;

  // 1. Explicit Quick Login URL params or JSON payload
  const explicitLoginParam = trimmed.match(
    /[?&](?:backQR|backQR_share_1|backQR_share_2|key|qr_login_key)=([0-9a-zA-Z_-]+)/i
  );
  if (explicitLoginParam && explicitLoginParam[1]) {
    return { type: 'login', code: explicitLoginParam[1].replace(/\s+/g, '') };
  }
  try {
    const obj = JSON.parse(trimmed);
    if (obj && typeof obj === 'object') {
      if (obj.backQR || obj.qr_login_key || obj.key) {
        return {
          type: 'login',
          code: String(obj.backQR || obj.qr_login_key || obj.key).replace(/\s+/g, ''),
        };
      }
      if (obj.pair || obj.cast_code) {
        const c = extractCastPairCode(String(obj.pair || obj.cast_code));
        if (c) return { type: 'cast', code: c };
      }
    }
  } catch {}

  // 2. Explicit DVA Cast tag or URL
  const castTagMatch = trimmed.match(/DVACAST:([A-Za-z0-9]{6})/i);
  if (castTagMatch && castTagMatch[1]) {
    return { type: 'cast', code: castTagMatch[1].toUpperCase() };
  }
  const castPairParam = trimmed.match(/[?&]pair=([A-Za-z0-9]{6})\b/i);
  if (castPairParam && castPairParam[1]) {
    return { type: 'cast', code: castPairParam[1].toUpperCase() };
  }
  if (/dva_cast|\/cast\b/i.test(trimmed)) {
    const castUrlCode = trimmed.match(/[?&](?:code|pair)=([A-Za-z0-9]{6})\b/i);
    if (castUrlCode && castUrlCode[1]) {
      return { type: 'cast', code: castUrlCode[1].toUpperCase() };
    }
  }
  const genericSixParam = trimmed.match(/[?&]code=([A-Za-z0-9]{6})\b/i);
  if (genericSixParam && genericSixParam[1]) {
    const val = genericSixParam[1];
    if (/[A-Za-z]/.test(val) || preferredTab === 'cast') {
      return { type: 'cast', code: val.toUpperCase() };
    }
  }

  // 3. 9-digit Quick Login key (or longer numeric code)
  const compactDigits = trimmed.replace(/\s+/g, '');
  if (/^\d{7,12}$/.test(compactDigits)) {
    return { type: 'login', code: compactDigits };
  }
  const spacedNine = trimmed.match(/\b(\d{3}\s+\d{3}\s+\d{3})\b/);
  if (spacedNine && spacedNine[1]) {
    return { type: 'login', code: spacedNine[1].replace(/\s+/g, '') };
  }
  const nineDigits = trimmed.match(/\b(\d{9})\b/);
  if (nineDigits && nineDigits[1]) {
    return { type: 'login', code: nineDigits[1] };
  }

  // 4. 6-character alphanumeric Cast code
  const cleanedAlphaNum = trimmed.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (cleanedAlphaNum.length === 6) {
    if (/[A-Za-z]/.test(cleanedAlphaNum)) {
      return { type: 'cast', code: cleanedAlphaNum };
    }
    return {
      type: preferredTab === 'login' ? 'login' : 'cast',
      code: cleanedAlphaNum,
    };
  }

  // 5. Fallback extractors
  const fallbackLogin = extractQuickLoginKey(trimmed);
  if (fallbackLogin) {
    return { type: 'login', code: fallbackLogin };
  }
  const fallbackCast = extractCastPairCode(trimmed);
  if (fallbackCast) {
    return { type: 'cast', code: fallbackCast };
  }
  return null;
}

export function UnifiedQrCastModal({
  visible,
  initialTab = 'login',
  movieToCast,
  onClose,
}: UnifiedQrCastModalProps) {
  const insets = useSafeAreaInsets();
  const { user, verifyBiometricsForAction } = useAuth();
  const [permission, requestPermission] = useCameraPermissions();

  const [activeTab, setActiveTab] = useState<UnifiedQrTab>(initialTab);
  const activeTabRef = useRef<UnifiedQrTab>(activeTab);
  activeTabRef.current = activeTab;

  // Shared scanner lock
  const [scanned, setScanned] = useState(false);
  const scanLockRef = useRef(false);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const enterAnim = useRef(new Animated.Value(0)).current;

  // Quick Login state
  const [loginStep, setLoginStep] = useState<'scan' | 'confirm'>('scan');
  const [manualLoginKey, setManualLoginKey] = useState('');
  const [claiming, setClaiming] = useState(false);
  const [approving, setApproving] = useState(false);
  const [activeLoginKey, setActiveLoginKey] = useState('');
  const [formattedLoginKey, setFormattedLoginKey] = useState('');
  const [targetDevice, setTargetDevice] = useState('');
  const [pendingDevices, setPendingDevices] = useState<QrPendingDevice[]>([]);
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [bioLabel, setBioLabel] = useState('Face ID');
  const [showPasswordBox, setShowPasswordBox] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassText, setShowPassText] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const autoBioTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const claimingRef = useRef(false);

  // DVA Cast state
  const [manualCastCode, setManualCastCode] = useState('');
  const [senderToken, setSenderToken] = useState('');
  const [pairCode, setPairCode] = useState('');
  const [pairing, setPairing] = useState(false);
  const [tvStatus, setTvStatus] = useState<any>(null);
  const [tvPaused, setTvPaused] = useState(false);
  const [tvMuted, setTvMuted] = useState(false);
  const pairingRef = useRef(false);
  const senderTokenRef = useRef(senderToken);
  senderTokenRef.current = senderToken;

  const resetLoginFlow = useCallback(() => {
    if (autoBioTimerRef.current) {
      clearTimeout(autoBioTimerRef.current);
      autoBioTimerRef.current = null;
    }
    scanLockRef.current = false;
    claimingRef.current = false;
    setLoginStep('scan');
    setScanned(false);
    setManualLoginKey('');
    setClaiming(false);
    setApproving(false);
    setActiveLoginKey('');
    setFormattedLoginKey('');
    setTargetDevice('');
    setShowPasswordBox(false);
    setPasswordInput('');
    setShowPassText(false);
    setStatusFeedback(null);
  }, []);

  useEffect(() => {
    if (visible) {
      const targetTab: UnifiedQrTab = movieToCast ? 'cast' : initialTab;
      setActiveTab(targetTab);
      enterAnim.setValue(0);
      Animated.timing(enterAnim, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
      LocalAuthentication.supportedAuthenticationTypesAsync()
        .then((types) => {
          if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) {
            setBioLabel('Face ID');
          } else if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) {
            setBioLabel('Touch ID');
          } else {
            setBioLabel('Sinh trắc học');
          }
        })
        .catch(() => {});
    } else {
      enterAnim.stopAnimation();
      enterAnim.setValue(0);
      scanLockRef.current = false;
      pairingRef.current = false;
      setScanned(false);
      resetLoginFlow();
    }
  }, [visible, initialTab, movieToCast, enterAnim, resetLoginFlow]);

  const showingScanner =
    (activeTab === 'login' && loginStep === 'scan') ||
    (activeTab === 'cast' && !senderToken);

  useEffect(() => {
    if (visible && showingScanner && permission && !permission.granted && permission.canAskAgain) {
      requestPermission().catch(() => {});
    }
  }, [visible, showingScanner, permission, requestPermission]);

  // Poll pending Quick Login devices while visible & on login scan view
  useEffect(() => {
    if (!visible || activeTab !== 'login' || loginStep !== 'scan') return;
    let active = true;
    setLoadingDevices(true);

    const loadPending = async () => {
      try {
        const res = await fetchQrPendingDevicesApi();
        if (active && res?.success) {
          setPendingDevices(res.devices || []);
        }
      } catch {} finally {
        if (active) setLoadingDevices(false);
      }
    };

    loadPending();
    const iv = setInterval(loadPending, 2500);
    return () => {
      active = false;
      clearInterval(iv);
    };
  }, [visible, activeTab, loginStep]);

  // Poll DVA Cast TV status while visible & paired
  useEffect(() => {
    if (!visible || !senderToken) return;
    let active = true;

    const pollStatus = async () => {
      try {
        const res = await castStatusApi(senderToken);
        if (!active) return;
        if (res?.st === 'ended' || (!res?.ok && !res?.success)) {
          senderTokenRef.current = '';
          scanLockRef.current = false;
          setSenderToken('');
          setPairCode('');
          setTvStatus(null);
          setScanned(false);
          showAppAlert('Đã ngắt kết nối', 'Phiên trình chiếu trên TV đã kết thúc.');
          return;
        }
        setTvStatus(res);
        if (typeof res?.receiver_state === 'string') {
          setTvPaused(res.receiver_state === 'paused');
        } else if (typeof res?.paused === 'boolean') {
          setTvPaused(res.paused);
        }
        if (typeof res?.receiver_muted !== 'undefined') {
          setTvMuted(Boolean(Number(res.receiver_muted)));
        }
      } catch {}
    };

    pollStatus();
    const iv = setInterval(pollStatus, 2500);
    return () => {
      active = false;
      clearInterval(iv);
    };
  }, [visible, senderToken]);

  // Quick Login handlers
  const handleBiometricApprove = useCallback(
    async (keyOverride?: string, devOverride?: string) => {
      const targetKey = keyOverride || activeLoginKey;
      if (!targetKey || approving) return;

      setApproving(true);
      setStatusFeedback(null);
      try {
        const bioRes = await verifyBiometricsForAction(
          `Xác nhận đăng nhập nhanh cho ${devOverride || targetDevice || 'thiết bị khác'}`
        );
        if (bioRes.biometricLabel) setBioLabel(bioRes.biometricLabel);
        if (!visibleRef.current) return;

        if (!bioRes.ok) {
          setStatusFeedback({
            ok: false,
            text:
              bioRes.reason ||
              `Chưa xác thực ${bioRes.biometricLabel}. Bạn có thể thử lại hoặc dùng mật khẩu bên dưới.`,
          });
          setApproving(false);
          return;
        }

        const res = await approveQuickLoginQrApi(targetKey, 'biometric');
        if (!visibleRef.current) return;

        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showAppAlert(
          'Thành công',
          `Đã kích hoạt đăng nhập nhanh cho thiết bị ${res.formatted_key || formatDeviceKey(targetKey)} thành công!`
        );
        onClose();
      } catch (err: any) {
        if (!visibleRef.current) return;
        const msg = err?.message || 'Không thể hoàn tất kích hoạt đăng nhập nhanh.';
        setStatusFeedback({ ok: false, text: msg });
        if (err?.code === 'expired' || err?.status === 410) {
          showAppAlert('Mã đã hết hạn', msg, [
            { text: 'Quét lại', onPress: () => resetLoginFlow() },
          ]);
        }
      } finally {
        setApproving(false);
      }
    },
    [activeLoginKey, approving, targetDevice, verifyBiometricsForAction, onClose, resetLoginFlow]
  );

  const handleClaimQuickLogin = async (
    rawInput: string,
    deviceHint?: string,
    source: 'qr' | 'manual' | 'pending' = 'manual'
  ) => {
    if (claimingRef.current) return;
    const key = extractQuickLoginKey(rawInput);
    if (!key) {
      showAppAlert(
        'Mã không hợp lệ',
        'Không tìm thấy mã đăng nhập nhanh hợp lệ trong mã QR hoặc chuỗi vừa nhập.',
        [
          {
            text: 'OK',
            onPress: () => {
              scanLockRef.current = false;
              setScanned(false);
            },
          },
        ]
      );
      return;
    }
    claimingRef.current = true;
    setClaiming(true);
    setStatusFeedback(null);
    setActiveTab('login');
    try {
      const claimRes = await claimQuickLoginQrApi(key, source);
      if (!visibleRef.current) return;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const resolvedDevice = claimRes.device || deviceHint || 'Thiết bị khác';
      const resolvedFormatted = claimRes.formatted_key || formatDeviceKey(key);
      setActiveLoginKey(claimRes.key || key);
      setFormattedLoginKey(resolvedFormatted);
      setTargetDevice(resolvedDevice);
      setLoginStep('confirm');
      setStatusFeedback({
        ok: true,
        text: `Đã nhận diện thiết bị (${resolvedFormatted}). Vui lòng xác thực ${bioLabel}.`,
      });

      if (autoBioTimerRef.current) clearTimeout(autoBioTimerRef.current);
      autoBioTimerRef.current = setTimeout(() => {
        autoBioTimerRef.current = null;
        if (visibleRef.current) {
          void handleBiometricApprove(claimRes.key || key, resolvedDevice);
        }
      }, 260);
    } catch (err: any) {
      showAppAlert(
        'Không tìm thấy thiết bị',
        err?.message || 'Mã thiết bị không tồn tại hoặc đã hết hạn.',
        [
          {
            text: 'OK',
            onPress: () => {
              scanLockRef.current = false;
              setScanned(false);
            },
          },
        ]
      );
    } finally {
      claimingRef.current = false;
      setClaiming(false);
    }
  };

  const handlePasswordApprove = async () => {
    if (!activeLoginKey || approving) return;
    const pw = passwordInput.trim();
    if (!pw) {
      setStatusFeedback({ ok: false, text: 'Vui lòng nhập mật khẩu tài khoản.' });
      return;
    }
    setApproving(true);
    setStatusFeedback(null);
    try {
      const res = await approveQuickLoginQrApi(activeLoginKey, 'password', pw);
      if (!visibleRef.current) return;
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showAppAlert(
        'Thành công',
        `Đã kích hoạt đăng nhập nhanh cho thiết bị ${res.formatted_key || formattedLoginKey} thành công!`
      );
      onClose();
    } catch (err: any) {
      if (!visibleRef.current) return;
      const msg = err?.message || 'Xác nhận mật khẩu không thành công.';
      setStatusFeedback({ ok: false, text: msg });
      if (err?.code === 'expired' || err?.status === 410) {
        showAppAlert('Mã đã hết hạn', msg, [
          { text: 'Quét lại', onPress: () => resetLoginFlow() },
        ]);
      }
    } finally {
      setApproving(false);
    }
  };

  // DVA Cast handlers
  const pushMovieToTv = async (tokenToUse: string, movie: CastMoviePayload) => {
    const res = await castPushApi({
      sender_token: tokenToUse,
      command: 'load_media',
      videos_id: movie.videosId,
      stream_code: movie.streamCode,
      stream_url: movie.streamUrl || '',
      title: movie.title,
      episode: movie.episode || '',
      poster: movie.poster || '',
      position: Number(movie.position) || 0,
      paused: false,
      subtitles: {
        vn: movie.subVn || '',
        en: movie.subEn || '',
        sub_high: movie.subHigh || '',
      },
    });
    if (res?.ok || res?.success) {
      setTvStatus(res);
      setTvPaused(false);
    } else if (res?.error || res?.err) {
      showAppAlert('Không thể phát lên TV', res.error || 'Nguồn phát chưa sẵn sàng để trình chiếu.');
    }
  };

  const handlePairCast = async (codeRaw: string) => {
    if (pairingRef.current) return;
    if (senderTokenRef.current) {
      setActiveTab('cast');
      scanLockRef.current = false;
      setScanned(false);
      return;
    }
    const code = extractCastPairCode(codeRaw);
    if (!code) {
      showAppAlert(
        'Thiếu mã ghép đôi',
        'Vui lòng quét mã QR trên TV hoặc nhập đúng mã 6 ký tự.',
        [
          {
            text: 'OK',
            onPress: () => {
              scanLockRef.current = false;
              setScanned(false);
            },
          },
        ]
      );
      return;
    }
    pairingRef.current = true;
    setPairing(true);
    setActiveTab('cast');
    try {
      const res = await castPairApi(code);
      const tok = String(res?.sender_token || res?.room_id || '');
      if ((res?.ok || res?.success) && tok) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        senderTokenRef.current = tok;
        setSenderToken(tok);
        setPairCode(String(res?.code || code));
        setManualCastCode('');
        if (movieToCast && (movieToCast.streamCode || movieToCast.streamUrl)) {
          try {
            await pushMovieToTv(tok, movieToCast);
          } catch (pushErr: any) {
            showAppAlert(
              'Đã ghép đôi TV',
              pushErr?.message || 'Chưa thể đẩy phim tự động, hãy bấm nút phát lại.'
            );
          }
        }
      } else {
        if (senderTokenRef.current) return;
        showAppAlert(
          'Không thể ghép đôi',
          res?.error || res?.message || 'Mã TV không hợp lệ hoặc đã hết hạn.',
          [
            {
              text: 'OK',
              onPress: () => {
                scanLockRef.current = false;
                setScanned(false);
              },
            },
          ]
        );
      }
    } catch (err: any) {
      if (senderTokenRef.current) return;
      showAppAlert(
        'Lỗi DVA Cast',
        err?.message || 'Không kết nối được tới máy chủ DVA Cast.',
        [
          {
            text: 'OK',
            onPress: () => {
              scanLockRef.current = false;
              setScanned(false);
            },
          },
        ]
      );
    } finally {
      pairingRef.current = false;
      setPairing(false);
    }
  };

  const sendCastCommand = async (cmd: string, extra: Record<string, any> = {}) => {
    if (!senderToken) return;
    Haptics.selectionAsync();
    try {
      const res = await castPushApi({ sender_token: senderToken, command: cmd, ...extra });
      if (res?.st === 'ended') {
        senderTokenRef.current = '';
        scanLockRef.current = false;
        setSenderToken('');
        setPairCode('');
        setTvStatus(null);
        setScanned(false);
        showAppAlert('Đã ngắt kết nối', 'Phiên trình chiếu trên TV đã kết thúc.');
        return;
      }
      if (res?.ok || res?.success) {
        setTvStatus(res);
        if (typeof res?.paused === 'boolean') setTvPaused(res.paused);
        if (typeof res?.muted === 'boolean') setTvMuted(res.muted);
      }
    } catch (err: any) {
      showAppAlert('Lỗi điều khiển', err?.message || 'Không thể gửi lệnh tới TV.');
    }
  };

  const handleDisconnectCast = async () => {
    const tok = senderTokenRef.current || senderToken;
    senderTokenRef.current = '';
    scanLockRef.current = false;
    pairingRef.current = false;
    setSenderToken('');
    setPairCode('');
    setTvStatus(null);
    setTvPaused(false);
    setTvMuted(false);
    setScanned(false);
    if (tok) {
      try {
        await castStopApi(tok);
      } catch {}
    }
  };

  // Unified auto-detecting QR scan handler
  const handleUnifiedBarcodeScanned = (rawData: string) => {
    if (scanLockRef.current || claimingRef.current || pairingRef.current) return;
    scanLockRef.current = true;
    setScanned(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

    const detected = detectScannedQrPayload(rawData, activeTabRef.current);
    if (!detected) {
      showAppAlert(
        'Mã QR không được hỗ trợ',
        'Vui lòng quét mã QR Đăng nhập nhanh (9 số) hoặc mã QR DVA Cast trên TV (6 ký tự).',
        [
          {
            text: 'Quét lại',
            onPress: () => {
              scanLockRef.current = false;
              setScanned(false);
            },
          },
        ]
      );
      return;
    }

    if (detected.type === 'cast') {
      setActiveTab('cast');
      void handlePairCast(detected.code);
    } else {
      setActiveTab('login');
      void handleClaimQuickLogin(detected.code, undefined, 'qr');
    }
  };

  if (!visible) return null;

  const translateY = enterAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [56, 0],
  });

  const posSec = Number(tvStatus?.receiver_pos || 0);
  const durSec = Number(tvStatus?.receiver_dur || 0);
  const progressPct = durSec > 0 ? Math.min(100, Math.max(0, (posSec / durSec) * 100)) : 0;
  const castTitleStr =
    tvStatus?.title || movieToCast?.title || 'Sẵn sàng điều khiển phát trên TV';
  const castEpStr = tvStatus?.episode || movieToCast?.episode || '';

  return (
    <Animated.View
      style={[
        styles.overlayRoot,
        { opacity: enterAnim, transform: [{ translateY }] },
      ]}
    >
      <AmbientAppBackground />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[
          styles.container,
          { paddingTop: insets.top + 14, paddingBottom: Math.max(24, insets.bottom + 14) },
        ]}
      >
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerTitleWrap}>
            <Text style={styles.title}>Quét QR & Chiếu TV</Text>
            <Text style={styles.subtitle}>
              Tự động nhận diện Đăng nhập nhanh và DVA Cast
            </Text>
          </View>
          <BouncyButton
            style={styles.closeBtn}
            onPress={() => {
              Haptics.selectionAsync();
              onClose();
            }}
          >
            <Ionicons name="close" size={22} color="#FFF" />
          </BouncyButton>
        </View>

        {/* Sleek Liquid Glass 2-Tab Switcher */}
        <GlassSurface noShadow variant="liquid" intensity={28} radius={22} style={styles.tabBarShell}>
          <View style={styles.tabBarRow}>
            <BouncyButton
              bounciness="gentle"
              style={[styles.tabPill, activeTab === 'login' && styles.tabPillActive]}
              onPress={() => {
                Haptics.selectionAsync();
                setActiveTab('login');
                if (!claimingRef.current && !pairingRef.current) {
                  scanLockRef.current = false;
                  setScanned(false);
                }
              }}
            >
              <Ionicons
                name="qr-code-outline"
                size={15}
                color={activeTab === 'login' ? '#FFF' : COLORS.textSecondary}
              />
              <Text
                style={[styles.tabPillText, activeTab === 'login' && styles.tabPillTextActive]}
                numberOfLines={1}
              >
                Đăng nhập nhanh
              </Text>
              {pendingDevices.length > 0 ? (
                <View style={styles.tabBadge}>
                  <Text style={styles.tabBadgeText}>{pendingDevices.length}</Text>
                </View>
              ) : null}
            </BouncyButton>

            <BouncyButton
              bounciness="gentle"
              style={[styles.tabPill, activeTab === 'cast' && styles.tabPillActive]}
              onPress={() => {
                Haptics.selectionAsync();
                setActiveTab('cast');
                if (!claimingRef.current && !pairingRef.current) {
                  scanLockRef.current = false;
                  setScanned(false);
                }
              }}
            >
              {senderToken ? <View style={styles.tabLiveDot} /> : null}
              <Ionicons
                name="tv-outline"
                size={15}
                color={activeTab === 'cast' ? '#FFF' : COLORS.textSecondary}
              />
              <Text
                style={[styles.tabPillText, activeTab === 'cast' && styles.tabPillTextActive]}
                numberOfLines={1}
              >
                Chiếu lên TV
              </Text>
            </BouncyButton>
          </View>
        </GlassSurface>

        {/* Body */}
        {activeTab === 'login' && loginStep === 'confirm' ? (
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.confirmScroll}
          >
            <GlassSurface variant="liquid" intensity={34} radius={34} style={styles.confirmCard}>
              <View style={styles.userIdentityRow}>
                {user?.avatar_url ? (
                  <Image
                    source={{ uri: user.avatar_url }}
                    style={styles.avatarImg}
                    resizeMode="cover"
                  />
                ) : (
                  <View style={[styles.avatarImg, styles.avatarFallback]}>
                    <Ionicons name="person" size={24} color="#FFF" />
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <Text style={styles.userName} numberOfLines={1}>
                    {user?.name || 'Thành viên'}
                  </Text>
                  <Text style={styles.userEmail} numberOfLines={1}>
                    {user?.email || ''}
                  </Text>
                </View>
              </View>

              <View style={styles.targetDevicePill}>
                <Ionicons name={deviceIconName(targetDevice)} size={16} color="#FF3B6B" />
                <Text style={styles.targetDeviceText}>
                  {targetDevice} • {formattedLoginKey}
                </Text>
              </View>

              {statusFeedback ? (
                <View
                  style={[
                    styles.feedbackBox,
                    statusFeedback.ok ? styles.feedbackOk : styles.feedbackErr,
                  ]}
                >
                  <Text
                    style={[
                      styles.feedbackText,
                      { color: statusFeedback.ok ? '#4ADE80' : '#FCA5A5' },
                    ]}
                  >
                    {statusFeedback.text}
                  </Text>
                </View>
              ) : null}

              <BouncyButton
                bounciness="gentle"
                activeOpacity={0.86}
                disabled={approving}
                style={styles.bioPrimaryBtn}
                onPress={() => void handleBiometricApprove()}
              >
                {approving && !showPasswordBox ? (
                  <ActivityIndicator color="#FFF" size="small" />
                ) : (
                  <Ionicons name="scan-outline" size={20} color="#FFF" />
                )}
                <Text style={styles.bioPrimaryText}>Xác nhận bằng {bioLabel}</Text>
              </BouncyButton>

              <BouncyButton
                style={styles.togglePwLink}
                onPress={() => setShowPasswordBox((prev) => !prev)}
              >
                <Text style={styles.togglePwText}>
                  {showPasswordBox ? 'Ẩn nhập mật khẩu thủ công' : 'Hoặc xác nhận bằng mật khẩu'}
                </Text>
              </BouncyButton>

              {showPasswordBox ? (
                <View style={styles.passwordSection}>
                  <View style={styles.passwordInputWrap}>
                    <TextInput
                      style={styles.passwordInput}
                      placeholder="Nhập mật khẩu tài khoản..."
                      placeholderTextColor={COLORS.muted}
                      secureTextEntry={!showPassText}
                      autoCapitalize="none"
                      value={passwordInput}
                      onChangeText={setPasswordInput}
                    />
                    <BouncyButton
                      style={styles.eyeBtn}
                      onPress={() => setShowPassText((v) => !v)}
                    >
                      <Ionicons
                        name={showPassText ? 'eye-off-outline' : 'eye-outline'}
                        size={19}
                        color={COLORS.muted}
                      />
                    </BouncyButton>
                  </View>
                  <BouncyButton
                    bounciness="gentle"
                    activeOpacity={0.85}
                    disabled={approving}
                    style={styles.pwSubmitBtn}
                    onPress={() => void handlePasswordApprove()}
                  >
                    {approving ? (
                      <ActivityIndicator color="#FFF" size="small" />
                    ) : (
                      <Text style={styles.pwSubmitText}>Xác nhận đăng nhập</Text>
                    )}
                  </BouncyButton>
                </View>
              ) : null}

              <BouncyButton style={styles.rescanBtn} onPress={resetLoginFlow}>
                <Ionicons name="qr-code-outline" size={16} color={COLORS.textSecondary} />
                <Text style={styles.rescanText}>Quay lại quét mã khác</Text>
              </BouncyButton>
            </GlassSurface>
          </ScrollView>
        ) : activeTab === 'cast' && senderToken ? (
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.remoteScroll}
          >
            <GlassSurface variant="liquid" intensity={34} radius={36} style={styles.remoteCard}>
              <View style={styles.remoteInner}>
                <View style={styles.remoteTopInfo}>
                  <View style={styles.tvBadgeIcon}>
                    <Ionicons name="tv" size={34} color={COLORS.accent} />
                  </View>
                  <View style={styles.roomStatusPill}>
                    <View style={styles.tabLiveDot} />
                    <Text style={styles.roomStatusText}>
                      Đã kết nối phòng {formatPairCodeDisplay(pairCode)}
                    </Text>
                  </View>
                  <Text style={styles.connectedSub} numberOfLines={2}>
                    {castEpStr ? `${castTitleStr} • ${castEpStr}` : castTitleStr}
                  </Text>
                  {durSec > 0 ? (
                    <View style={[styles.progressBox, { marginTop: 8, width: '100%' }]}>
                      <View style={styles.progressTrack}>
                        <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
                      </View>
                      <Text style={styles.timeReadout}>
                        {fmtSec(posSec)} / {fmtSec(durSec)}
                      </Text>
                    </View>
                  ) : null}
                </View>

                {movieToCast ? (
                  <BouncyButton
                    bounciness="gentle"
                    style={styles.pushBtn}
                    onPress={() => void pushMovieToTv(senderToken, movieToCast)}
                  >
                    <Ionicons name="tv-outline" size={18} color="#FFF" />
                    <Text style={styles.pushBtnText} numberOfLines={1}>
                      Phát "{movieToCast.title}" lên TV
                    </Text>
                  </BouncyButton>
                ) : null}

                <View style={styles.controlsRow}>
                  <BouncyButton
                    style={styles.ctrlBtn}
                    onPress={() => void sendCastCommand('seek_rel', { delta: -15 })}
                  >
                    <Ionicons name="play-back" size={22} color="#FFF" />
                    <Text style={styles.ctrlLabel}>-15s</Text>
                  </BouncyButton>

                  <BouncyButton
                    style={[styles.ctrlBtn, styles.ctrlPlay]}
                    onPress={() => void sendCastCommand('toggle_play')}
                  >
                    <Ionicons name={tvPaused ? 'play' : 'pause'} size={28} color="#FFF" />
                    <Text style={styles.ctrlLabel}>{tvPaused ? 'Phát' : 'Tạm dừng'}</Text>
                  </BouncyButton>

                  <BouncyButton
                    style={styles.ctrlBtn}
                    onPress={() => void sendCastCommand('seek_rel', { delta: 15 })}
                  >
                    <Ionicons name="play-forward" size={22} color="#FFF" />
                    <Text style={styles.ctrlLabel}>+15s</Text>
                  </BouncyButton>
                </View>

                <View style={styles.controlsRow}>
                  <BouncyButton
                    style={styles.ctrlBtn}
                    onPress={() => void sendCastCommand('seek_rel', { delta: -60 })}
                  >
                    <Ionicons name="play-skip-back" size={19} color="#FFF" />
                    <Text style={styles.ctrlLabel}>-60s</Text>
                  </BouncyButton>

                  <BouncyButton
                    style={[styles.ctrlBtn, tvMuted && styles.ctrlActiveTint]}
                    onPress={() => void sendCastCommand('toggle_mute')}
                  >
                    <Ionicons
                      name={tvMuted ? 'volume-mute' : 'volume-high'}
                      size={22}
                      color="#FFF"
                    />
                    <Text style={styles.ctrlLabel}>{tvMuted ? 'Bật tiếng' : 'Tắt tiếng'}</Text>
                  </BouncyButton>

                  <BouncyButton
                    style={styles.ctrlBtn}
                    onPress={() => void sendCastCommand('seek_rel', { delta: 60 })}
                  >
                    <Ionicons name="play-skip-forward" size={19} color="#FFF" />
                    <Text style={styles.ctrlLabel}>+60s</Text>
                  </BouncyButton>
                </View>

                <BouncyButton
                  bounciness="gentle"
                  style={styles.stopBtn}
                  onPress={() => void handleDisconnectCast()}
                >
                  <Ionicons name="power-outline" size={16} color="#FCA5A5" />
                  <Text style={styles.stopTxt}>Ngắt kết nối TV</Text>
                </BouncyButton>
              </View>
            </GlassSurface>
          </ScrollView>
        ) : (
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.scrollBody}
          >
            {activeTab === 'cast' && movieToCast?.title ? (
              <View style={styles.movieCastBanner}>
                <Ionicons name="film-outline" size={16} color="#FF85A1" />
                <Text style={styles.movieCastBannerTxt} numberOfLines={1}>
                  Sẵn sàng chiếu:{' '}
                  {movieToCast.episode
                    ? `${movieToCast.title} • ${movieToCast.episode}`
                    : movieToCast.title}
                </Text>
              </View>
            ) : null}

            {/* Unified Smart Camera Scanner */}
            <View style={styles.cameraBox}>
              {permission?.granted ? (
                <CameraView
                  style={StyleSheet.absoluteFill}
                  facing="back"
                  barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                  onBarcodeScanned={
                    scanned || claiming || pairing
                      ? undefined
                      : ({ data }) => handleUnifiedBarcodeScanned(data)
                  }
                />
              ) : (
                <View style={styles.permBox}>
                  <Ionicons name="camera-outline" size={36} color={COLORS.muted} />
                  <Text style={styles.permText}>
                    Cần quyền Camera để quét mã QR Đăng nhập nhanh hoặc DVA Cast
                  </Text>
                  <BouncyButton
                    style={styles.permBtn}
                    onPress={() => requestPermission().catch(() => {})}
                  >
                    <Text style={styles.permBtnTxt}>Cấp quyền Camera</Text>
                  </BouncyButton>
                </View>
              )}
              <View style={styles.scanFrame} pointerEvents="none" />
              <View style={styles.autoDetectBadge} pointerEvents="none">
                <Ionicons name="sparkles" size={12} color="#FF85A1" />
                <Text style={styles.autoDetectText}>Tự động nhận diện QR</Text>
              </View>
              {claiming || pairing ? (
                <View style={styles.busyOverlay}>
                  <ActivityIndicator size="large" color="#FFF" />
                </View>
              ) : null}
            </View>

            {/* Tab-Specific Manual Entry & Secondary Content */}
            {activeTab === 'login' ? (
              <>
                <GlassSurface variant="liquid" intensity={30} radius={26} style={styles.card}>
                  <Text style={styles.cardLabel}>Hoặc nhập mã thiết bị 9 số</Text>
                  <View style={styles.manualRow}>
                    <TextInput
                      style={styles.codeInput}
                      placeholder="VD: 123 456 789"
                      placeholderTextColor={COLORS.muted}
                      keyboardType="number-pad"
                      maxLength={16}
                      value={manualLoginKey}
                      onChangeText={setManualLoginKey}
                    />
                    <BouncyButton
                      style={styles.connectBtn}
                      disabled={claiming}
                      onPress={() => void handleClaimQuickLogin(manualLoginKey, undefined, 'manual')}
                    >
                      {claiming ? (
                        <ActivityIndicator color="#FFF" size="small" />
                      ) : (
                        <Text style={styles.connectBtnTxt}>Tiếp tục</Text>
                      )}
                    </BouncyButton>
                  </View>
                </GlassSurface>

                <GlassSurface variant="liquid" intensity={30} radius={26} style={styles.card}>
                  <View style={styles.listHeader}>
                    <Text style={styles.cardLabel}>Thiết bị đang chờ đăng nhập</Text>
                    {loadingDevices ? (
                      <ActivityIndicator size="small" color={COLORS.muted} />
                    ) : null}
                  </View>
                  {pendingDevices.length > 0 ? (
                    <View style={styles.deviceList}>
                      {pendingDevices.map((dev) => (
                        <BouncyButton
                          key={dev.key}
                          bounciness="gentle"
                          activeOpacity={0.82}
                          style={styles.deviceRow}
                          disabled={claiming}
                          onPress={() => void handleClaimQuickLogin(dev.key, dev.device, 'pending')}
                        >
                          <View style={styles.deviceIconBox}>
                            <Ionicons name={deviceIconName(dev.device)} size={20} color="#FFF" />
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.deviceName}>{dev.device}</Text>
                            <Text style={styles.deviceCode}>{dev.formatted_key}</Text>
                          </View>
                          <Ionicons name="chevron-forward" size={18} color={COLORS.muted} />
                        </BouncyButton>
                      ))}
                    </View>
                  ) : (
                    <Text style={styles.emptyPending}>
                      Chưa có thiết bị nào đang mở màn hình Đăng nhập nhanh.
                    </Text>
                  )}
                </GlassSurface>
              </>
            ) : (
              <>
                <GlassSurface variant="liquid" intensity={30} radius={26} style={styles.card}>
                  <Text style={styles.cardLabel}>Hoặc nhập mã ghép đôi TV 6 ký tự</Text>
                  <View style={styles.manualRow}>
                    <TextInput
                      style={[styles.codeInput, { letterSpacing: 2 }]}
                      placeholder="VD: A1B2C3"
                      placeholderTextColor={COLORS.muted}
                      autoCapitalize="characters"
                      autoCorrect={false}
                      maxLength={12}
                      value={manualCastCode}
                      onChangeText={setManualCastCode}
                    />
                    <BouncyButton
                      style={styles.connectBtn}
                      disabled={pairing}
                      onPress={() => void handlePairCast(manualCastCode)}
                    >
                      {pairing ? (
                        <ActivityIndicator color="#FFF" size="small" />
                      ) : (
                        <Text style={styles.connectBtnTxt}>Kết nối</Text>
                      )}
                    </BouncyButton>
                  </View>
                </GlassSurface>

                <GlassSurface variant="liquid" intensity={26} radius={24} style={styles.tipCard}>
                  <Ionicons name="tv-outline" size={20} color="#FF85A1" />
                  <Text style={styles.tipText}>
                    Mở trang DVA Cast trên TV hoặc máy chiếu, sau đó hướng Camera iPhone vào mã QR hoặc nhập mã 6 ký tự hiển thị trên màn hình.
                  </Text>
                </GlassSurface>
              </>
            )}
          </ScrollView>
        )}
      </KeyboardAvoidingView>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlayRoot: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 720,
    backgroundColor: COLORS.bg,
  },
  container: {
    flex: 1,
    paddingHorizontal: 18,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  headerTitleWrap: {
    flex: 1,
    paddingRight: 12,
  },
  title: {
    color: '#FFF',
    fontSize: 20,
    fontWeight: '800',
  },
  subtitle: {
    color: COLORS.textSecondary,
    fontSize: 12.5,
    marginTop: 2,
  },
  closeBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBarShell: {
    padding: 4,
    marginBottom: 14,
  },
  tabBarRow: {
    flexDirection: 'row',
    gap: 6,
  },
  tabPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 40,
    borderRadius: 18,
    paddingHorizontal: 10,
  },
  tabPillActive: {
    backgroundColor: 'rgba(229, 9, 20, 0.34)',
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 121, 0.45)',
  },
  tabPillText: {
    color: COLORS.textSecondary,
    fontSize: 13.5,
    fontWeight: '700',
  },
  tabPillTextActive: {
    color: '#FFF',
  },
  tabBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  tabBadgeText: {
    color: '#FFF',
    fontSize: 10.5,
    fontWeight: '800',
  },
  tabLiveDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#30D158',
  },
  scrollBody: {
    gap: 14,
    paddingBottom: 28,
  },
  movieCastBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(229, 9, 20, 0.16)',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 121, 0.28)',
  },
  movieCastBannerTxt: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
    flex: 1,
  },
  cameraBox: {
    height: 264,
    borderRadius: 28,
    overflow: 'hidden',
    backgroundColor: '#111623',
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scanFrame: {
    width: 182,
    height: 182,
    borderRadius: 24,
    borderWidth: 2,
    borderColor: COLORS.accent,
  },
  autoDetectBadge: {
    position: 'absolute',
    bottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(7, 9, 15, 0.72)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  autoDetectText: {
    color: '#FFF',
    fontSize: 11.5,
    fontWeight: '700',
  },
  busyOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  permBox: {
    alignItems: 'center',
    gap: 10,
    padding: 20,
  },
  permText: {
    color: COLORS.muted,
    textAlign: 'center',
    fontSize: 13,
  },
  permBtn: {
    backgroundColor: COLORS.accent,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 14,
  },
  permBtnTxt: {
    color: '#FFF',
    fontWeight: '700',
  },
  card: {
    padding: 18,
    gap: 10,
  },
  cardLabel: {
    color: COLORS.textSecondary,
    fontSize: 13.5,
    fontWeight: '700',
  },
  manualRow: {
    flexDirection: 'row',
    gap: 10,
  },
  codeInput: {
    flex: 1,
    height: 46,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.09)',
    paddingHorizontal: 14,
    color: '#FFF',
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 1.5,
  },
  connectBtn: {
    height: 46,
    paddingHorizontal: 18,
    borderRadius: 16,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  connectBtnTxt: {
    color: '#FFF',
    fontWeight: '700',
  },
  listHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  deviceList: {
    gap: 8,
  },
  deviceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  deviceIconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(229,9,20,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  deviceName: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '700',
  },
  deviceCode: {
    color: COLORS.textSecondary,
    fontSize: 12.5,
    marginTop: 2,
    letterSpacing: 1,
    fontVariant: ['tabular-nums'],
  },
  emptyPending: {
    color: COLORS.muted,
    fontSize: 13,
    lineHeight: 18,
  },
  tipCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    padding: 16,
  },
  tipText: {
    flex: 1,
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 18.5,
  },
  confirmScroll: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingBottom: 24,
  },
  confirmCard: {
    padding: 26,
    gap: 16,
    alignItems: 'center',
  },
  userIdentityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    width: '100%',
    backgroundColor: 'rgba(255,255,255,0.07)',
    padding: 14,
    borderRadius: 22,
  },
  avatarImg: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  avatarFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  userName: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '800',
  },
  userEmail: {
    color: COLORS.textSecondary,
    fontSize: 13,
    marginTop: 2,
  },
  targetDevicePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: 'rgba(229, 9, 20, 0.16)',
  },
  targetDeviceText: {
    color: '#FF85A1',
    fontSize: 13.5,
    fontWeight: '700',
  },
  feedbackBox: {
    width: '100%',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 16,
  },
  feedbackOk: {
    backgroundColor: 'rgba(74, 222, 128, 0.12)',
  },
  feedbackErr: {
    backgroundColor: 'rgba(248, 113, 113, 0.14)',
  },
  feedbackText: {
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
    fontWeight: '600',
  },
  bioPrimaryBtn: {
    width: '100%',
    height: 50,
    borderRadius: 24,
    backgroundColor: '#0072FF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  bioPrimaryText: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '800',
  },
  togglePwLink: {
    paddingVertical: 4,
  },
  togglePwText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  passwordSection: {
    width: '100%',
    gap: 10,
  },
  passwordInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.09)',
    borderRadius: 18,
    height: 48,
    paddingHorizontal: 14,
  },
  passwordInput: {
    flex: 1,
    color: '#FFF',
    fontSize: 14.5,
  },
  eyeBtn: {
    padding: 4,
  },
  pwSubmitBtn: {
    height: 48,
    borderRadius: 24,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pwSubmitText: {
    color: '#FFF',
    fontSize: 14.5,
    fontWeight: '700',
  },
  rescanBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: 4,
  },
  rescanText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  remoteScroll: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingBottom: 24,
  },
  remoteCard: {
    padding: 24,
  },
  remoteInner: {
    alignItems: 'center',
    gap: 14,
  },
  remoteTopInfo: {
    alignItems: 'center',
    gap: 8,
    width: '100%',
  },
  tvBadgeIcon: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: 'rgba(229,9,20,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  roomStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: 'rgba(48, 209, 88, 0.14)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
  },
  roomStatusText: {
    color: '#FFF',
    fontSize: 13.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  connectedSub: {
    color: COLORS.textSecondary,
    fontSize: 13.5,
    textAlign: 'center',
    marginTop: 2,
  },
  progressBox: {
    gap: 6,
  },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.18)',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: COLORS.accent,
  },
  timeReadout: {
    color: '#5AC8FA',
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  pushBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.accent,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 18,
    maxWidth: '100%',
  },
  pushBtnText: {
    color: '#FFF',
    fontWeight: '700',
    flexShrink: 1,
  },
  controlsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 12,
    width: '100%',
  },
  ctrlBtn: {
    flex: 1,
    minWidth: 74,
    height: 68,
    paddingHorizontal: 8,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  ctrlPlay: {
    backgroundColor: 'rgba(229,9,20,0.34)',
  },
  ctrlActiveTint: {
    backgroundColor: 'rgba(229,9,20,0.3)',
  },
  ctrlLabel: {
    color: '#FFF',
    fontSize: 11.5,
    fontWeight: '700',
  },
  stopBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 22,
    paddingVertical: 11,
    borderRadius: 16,
    backgroundColor: 'rgba(239,68,68,0.2)',
    marginTop: 4,
  },
  stopTxt: {
    color: '#FCA5A5',
    fontWeight: '700',
  },
});
