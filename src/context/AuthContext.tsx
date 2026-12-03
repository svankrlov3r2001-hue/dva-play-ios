import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState, AppStateStatus } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';
import {
  checkAuthStatusApi,
  loginApi,
  logoutApi,
  setApiAuthToken,
} from '../services/api';
import { loadProxyDraft, resetProxySession } from '../services/proxyService';
import { clearUserScopedPageCache } from '../services/pageCacheService';
import { SPLASH_MIN_DURATION_MS } from '../constants/config';
import { AuthCookies, User } from '../types/models';
import { useSettings } from './SettingsContext';

const KEY_TOKEN = 'dvaios_auth_token';
const KEY_USER = 'dvaios_auth_user';
const KEY_COOKIES = 'dvaios_auth_cookies';

let pipBiometricBypassActive = false;
let pipBiometricBypassGraceUntil = 0;

/**
 * Allows Picture-in-Picture sessions to bypass Face ID re-lock when backgrounding/locking.
 */
export function setFaceIdPipBypass(active: boolean, graceMs = 1800): void {
  if (active) {
    pipBiometricBypassActive = true;
    pipBiometricBypassGraceUntil = 0;
  } else {
    pipBiometricBypassActive = false;
    pipBiometricBypassGraceUntil = graceMs > 0 ? Date.now() + graceMs : 0;
  }
}

export function isFaceIdPipBypassActive(): boolean {
  return pipBiometricBypassActive || Date.now() < pipBiometricBypassGraceUntil;
}

interface AuthContextValue {
  user: User | null;
  token: string | null;
  cookies: AuthCookies | null;
  bootstrapping: boolean;
  authTransition: 'login' | 'logout' | null;
  isLocked: boolean;
  lockPromptVisible: boolean;
  lockSeq: number;
  login: (identity: string, password: string) => Promise<void>;
  loginWithAuthPayload: (payload: {
    token: string;
    cookies?: AuthCookies | null;
    user: User;
  }) => Promise<void>;
  logout: () => Promise<void>;
  unlockWithBiometrics: () => Promise<boolean>;
  attemptAutoUnlockWithBiometrics: () => Promise<boolean>;
  verifyBiometricsForEnable: () => Promise<{ ok: boolean; reason?: string }>;
  verifyBiometricsForAction: (
    promptMessage: string
  ) => Promise<{ ok: boolean; reason?: string; biometricLabel: string; notConfigured?: boolean }>;
  lockAppNow: () => void;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  token: null,
  cookies: null,
  bootstrapping: true,
  authTransition: null,
  isLocked: false,
  lockPromptVisible: false,
  lockSeq: 0,
  login: async () => {},
  loginWithAuthPayload: async () => {},
  logout: async () => {},
  unlockWithBiometrics: async () => true,
  attemptAutoUnlockWithBiometrics: async () => true,
  verifyBiometricsForEnable: async () => ({ ok: true }),
  verifyBiometricsForAction: async () => ({ ok: true, biometricLabel: 'Face ID' }),
  lockAppNow: () => {},
  refreshUser: async () => {},
});

async function checkBiometricSupportAsync(): Promise<{ supported: boolean; reason?: string }> {
  try {
    const [hasHardware, isEnrolled, enrolledLevel] = await Promise.all([
      LocalAuthentication.hasHardwareAsync(),
      LocalAuthentication.isEnrolledAsync(),
      LocalAuthentication.getEnrolledLevelAsync(),
    ]);

    if (
      !isEnrolled &&
      enrolledLevel === LocalAuthentication.SecurityLevel.NONE
    ) {
      return {
        supported: false,
        reason: hasHardware
          ? 'Thiết bị chưa bật Face ID, Touch ID hoặc mật mã khóa máy trong Cài đặt iPhone.'
          : 'Thiết bị chưa thiết lập bảo mật khóa màn hình trong Cài đặt.',
      };
    }

    return { supported: true };
  } catch {
    return { supported: true };
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { settings, loaded: settingsLoaded } = useSettings();
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [cookies, setCookies] = useState<AuthCookies | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [authTransition, setAuthTransition] = useState<'login' | 'logout' | null>(null);
  const [isLocked, setIsLocked] = useState(false);
  const [lockPromptVisible, setLockPromptVisible] = useState(false);
  const [lockSeq, setLockSeq] = useState(0);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const userRef = useRef(user);
  userRef.current = user;
  const isAuthenticatingRef = useRef(false);
  const lastAuthEndedAtRef = useRef(0);
  const lastUnlockAtRef = useRef(0);
  const backgroundedAtRef = useRef(0);
  const isLockedRef = useRef(isLocked);
  isLockedRef.current = isLocked;

  const runBiometricPrompt = useCallback(
    async (promptMessage: string, disableDeviceFallback = false) => {
      return LocalAuthentication.authenticateAsync({
        promptMessage,
        cancelLabel: 'Hủy',
        fallbackLabel: 'Dùng mật mã thiết bị',
        disableDeviceFallback,
      });
    },
    []
  );

  const verifyBiometricsForEnable = useCallback(async (): Promise<{
    ok: boolean;
    reason?: string;
  }> => {
    const support = await checkBiometricSupportAsync();
    if (!support.supported) {
      return { ok: false, reason: support.reason };
    }

    isAuthenticatingRef.current = true;
    try {
      const res = await runBiometricPrompt('Xác thực để bật khóa ứng dụng', false);
      if (res.success) {
        lastUnlockAtRef.current = Date.now();
        return { ok: true };
      }
      return {
        ok: false,
        reason: 'Xác thực Face ID / Touch ID đã bị hủy hoặc không khớp.',
      };
    } catch (e: any) {
      return {
        ok: false,
        reason: e?.message || 'Không thể mở hộp thoại xác thực sinh trắc học.',
      };
    } finally {
      lastAuthEndedAtRef.current = Date.now();
      isAuthenticatingRef.current = false;
    }
  }, [runBiometricPrompt]);

  const verifyBiometricsForAction = useCallback(
    async (
      promptMessage: string
    ): Promise<{ ok: boolean; reason?: string; biometricLabel: string; notConfigured?: boolean }> => {
      const types = await LocalAuthentication.supportedAuthenticationTypesAsync().catch(
        () => [] as LocalAuthentication.AuthenticationType[]
      );
      const biometricLabel = types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)
        ? 'Face ID'
        : types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)
          ? 'Touch ID'
          : 'Sinh trắc học';

      const support = await checkBiometricSupportAsync();
      if (!support.supported) {
        return { ok: false, reason: support.reason, biometricLabel, notConfigured: true };
      }

      isAuthenticatingRef.current = true;
      try {
        const res = await runBiometricPrompt(promptMessage, false);
        if (res.success) {
          lastUnlockAtRef.current = Date.now();
          return { ok: true, biometricLabel };
        }
        return {
          ok: false,
          reason: `Xác thực ${biometricLabel} đã bị hủy hoặc không khớp.`,
          biometricLabel,
        };
      } catch (e: any) {
        return {
          ok: false,
          reason: e?.message || `Không thể mở hộp thoại xác thực ${biometricLabel}.`,
          biometricLabel,
        };
      } finally {
        lastAuthEndedAtRef.current = Date.now();
        isAuthenticatingRef.current = false;
      }
    },
    [runBiometricPrompt]
  );

  const unlockWithBiometrics = useCallback(async (): Promise<boolean> => {
    if (isAuthenticatingRef.current) {
      return false;
    }
    const support = await checkBiometricSupportAsync();
    if (!support.supported) {
      setLockPromptVisible(false);
      setIsLocked(false);
      return true;
    }

    isAuthenticatingRef.current = true;
    try {
      const res = await runBiometricPrompt('Mở khóa Đặng Việt Anh', false);
      if (res.success) {
        lastUnlockAtRef.current = Date.now();
        setLockPromptVisible(false);
        setIsLocked(false);
        return true;
      }
      setLockPromptVisible(true);
      return false;
    } catch {
      setLockPromptVisible(true);
      return false;
    } finally {
      lastAuthEndedAtRef.current = Date.now();
      isAuthenticatingRef.current = false;
    }
  }, [runBiometricPrompt]);

  const attemptAutoUnlockWithBiometrics = useCallback(async (): Promise<boolean> => {
    if (isAuthenticatingRef.current) {
      return false;
    }
    const support = await checkBiometricSupportAsync();
    if (!support.supported) {
      setLockPromptVisible(false);
      setIsLocked(false);
      return true;
    }

    const isBioEnrolled = await LocalAuthentication.isEnrolledAsync().catch(() => false);
    isAuthenticatingRef.current = true;
    setLockPromptVisible(false);
    try {
      for (let attempt = 1; attempt <= 3; attempt++) {
        if (!userRef.current || !isLockedRef.current) {
          return false;
        }
        const res = await runBiometricPrompt(
          'Mở khóa Đặng Việt Anh',
          isBioEnrolled && attempt < 3
        );
        if (res.success) {
          lastUnlockAtRef.current = Date.now();
          lastAuthEndedAtRef.current = Date.now();
          setLockPromptVisible(false);
          setIsLocked(false);
          return true;
        }
        const errCode = String((res as any).error || '');
        if (errCode === 'lockout') {
          break;
        }
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, 300));
        }
      }
      setLockPromptVisible(true);
      return false;
    } catch {
      setLockPromptVisible(true);
      return false;
    } finally {
      lastAuthEndedAtRef.current = Date.now();
      isAuthenticatingRef.current = false;
    }
  }, [runBiometricPrompt]);

  const lockAppNow = useCallback(() => {
    if (userRef.current) {
      setLockPromptVisible(false);
      setIsLocked(true);
      setLockSeq((s) => s + 1);
    }
  }, []);

  // Lock automatically when exiting/switching out while faceIdEnabled is on
  useEffect(() => {
    const onAppStateChange = (nextState: AppStateStatus) => {
      if (isAuthenticatingRef.current) return;
      if (Date.now() - lastAuthEndedAtRef.current < 1200) return;
      if (Date.now() - lastUnlockAtRef.current < 1600) return;

      if (nextState === 'background') {
        if (isFaceIdPipBypassActive()) {
          backgroundedAtRef.current = 0;
          return;
        }
        if (backgroundedAtRef.current === 0) {
          backgroundedAtRef.current = Date.now();
        }
        return;
      }

      if (nextState === 'active') {
        if (isFaceIdPipBypassActive()) {
          backgroundedAtRef.current = 0;
          return;
        }
        const bgAt = backgroundedAtRef.current;
        backgroundedAtRef.current = 0;

        if (bgAt > 0 && settingsRef.current.faceIdEnabled && userRef.current) {
          const timeoutSec = settingsRef.current.faceIdLockTimeoutSec ?? 600;
          if (timeoutSec === -1) {
            return;
          }
          const elapsedMs = Date.now() - bgAt;
          if (timeoutSec === 0 || elapsedMs >= timeoutSec * 1000) {
            setLockPromptVisible(false);
            setIsLocked(true);
            setLockSeq((s) => s + 1);
          }
        }
      }
    };

    const sub = AppState.addEventListener('change', onAppStateChange);
    return () => {
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (!settingsLoaded) return;
    let active = true;

    (async () => {
      try {
        await loadProxyDraft().catch(() => {});
        const [savedToken, savedUserRaw, savedCookiesRaw] = await Promise.all([
          SecureStore.getItemAsync(KEY_TOKEN),
          SecureStore.getItemAsync(KEY_USER),
          SecureStore.getItemAsync(KEY_COOKIES),
        ]);

        if (!active) return;

        if (savedToken) {
          setApiAuthToken(savedToken);
          setToken(savedToken);
          if (savedCookiesRaw) {
            try {
              setCookies(JSON.parse(savedCookiesRaw));
            } catch {}
          }
          if (savedUserRaw) {
            try {
              setUser(JSON.parse(savedUserRaw));
            } catch {}
          }

          if (settingsRef.current.faceIdEnabled) {
            setLockPromptVisible(false);
            setIsLocked(true);
            setLockSeq((s) => s + 1);
          }

          try {
            const statusRes = await checkAuthStatusApi();
            if (active) {
              if (statusRes.authenticated && statusRes.user) {
                setUser(statusRes.user);
                SecureStore.setItemAsync(KEY_USER, JSON.stringify(statusRes.user)).catch(() => {});
              } else {
                setApiAuthToken(null);
                setToken(null);
                setUser(null);
                setCookies(null);
                setIsLocked(false);
                await Promise.all([
                  SecureStore.deleteItemAsync(KEY_TOKEN),
                  SecureStore.deleteItemAsync(KEY_USER),
                  SecureStore.deleteItemAsync(KEY_COOKIES),
                ]);
              }
            }
          } catch {
            // Keep cached offline user if network temporarily unavailable
          }
        }
      } finally {
        if (active) setBootstrapping(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [settingsLoaded]);

  const loginWithAuthPayload = useCallback(
    async (payload: { token: string; cookies?: AuthCookies | null; user: User }) => {
      if (!payload?.token || !payload?.user) {
        throw new Error('Đăng nhập thất bại.');
      }
      setAuthTransition('login');
      setApiAuthToken(payload.token);
      setToken(payload.token);
      setUser(payload.user);
      setCookies(payload.cookies || null);
      setLockPromptVisible(false);
      setIsLocked(false);

      try {
        await Promise.all([
          SecureStore.setItemAsync(KEY_TOKEN, payload.token),
          SecureStore.setItemAsync(KEY_USER, JSON.stringify(payload.user)),
          payload.cookies
            ? SecureStore.setItemAsync(KEY_COOKIES, JSON.stringify(payload.cookies))
            : SecureStore.deleteItemAsync(KEY_COOKIES),
          new Promise((r) => setTimeout(r, SPLASH_MIN_DURATION_MS)),
        ]);
      } finally {
        setAuthTransition(null);
      }
    },
    []
  );

  const login = useCallback(
    async (identity: string, password: string) => {
      const res = await loginApi(identity, password);
      if (!res.success || !res.token || !res.user) {
        throw new Error('Đăng nhập thất bại.');
      }
      await loginWithAuthPayload({
        token: res.token,
        cookies: res.cookies || null,
        user: res.user,
      });
    },
    [loginWithAuthPayload]
  );

  const logout = useCallback(async () => {
    setFaceIdPipBypass(false, 0);
    setAuthTransition('logout');
    try {
      await Promise.all([
        (async () => {
          await resetProxySession().catch(() => {});
          await clearUserScopedPageCache().catch(() => {});
          try {
            await logoutApi();
          } catch {}
          setApiAuthToken(null);
          setToken(null);
          setUser(null);
          setCookies(null);
          setLockPromptVisible(false);
          setIsLocked(false);
          await Promise.all([
            SecureStore.deleteItemAsync(KEY_TOKEN),
            SecureStore.deleteItemAsync(KEY_USER),
            SecureStore.deleteItemAsync(KEY_COOKIES),
          ]);
        })(),
        new Promise((r) => setTimeout(r, SPLASH_MIN_DURATION_MS)),
      ]);
    } finally {
      setAuthTransition(null);
    }
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const statusRes = await checkAuthStatusApi();
      if (statusRes.authenticated && statusRes.user) {
        setUser(statusRes.user);
        await SecureStore.setItemAsync(KEY_USER, JSON.stringify(statusRes.user));
      }
    } catch {}
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        cookies,
        bootstrapping,
        authTransition,
        isLocked,
        lockPromptVisible,
        lockSeq,
        login,
        loginWithAuthPayload,
        logout,
        unlockWithBiometrics,
        attemptAutoUnlockWithBiometrics,
        verifyBiometricsForEnable,
        verifyBiometricsForAction,
        lockAppNow,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}
