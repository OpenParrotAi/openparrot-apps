import type { MessageKey } from '../localization/messages';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { notifications } from '@mantine/notifications';
import { api, subscribeToAuthenticationExpiry } from '../lib/ipc';
import { backendConnection } from '../lib/backendConnection';
import { queryClient } from '../lib/query';
import type { SessionSummary } from '../types';
import { selectLocalizationAccount } from '../localization/account';

interface AuthValue {
  session: SessionSummary | null;
  sessionNotice: string | null;
  loading: boolean;
  initializationError: string | null;
  retryInitialization(): void;
  signIn(baseUrl: string, email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  deleteAccount(): Promise<void>;
  refresh(): Promise<void>;
  importLegacy(): Promise<boolean>;
}
const AuthContext = createContext<AuthValue | null>(null);

async function dismissActiveNativeNotifications() {
  if (!('__TAURI_INTERNALS__' in window)) return;
  await import('@tauri-apps/plugin-notification').then(async (notification) => {
    const shown = await notification.active();
    if (shown.length) await notification.removeActive(shown.map((item) => ({ id: item.id })));
  }).catch(() => undefined);
}

function selectConnection(session: SessionSummary) {
  const baseUrl = session.baseUrl ?? session.loginHint.baseUrl ?? '';
  backendConnection.select(`${baseUrl}|${session.authenticated ? session.userId ?? session.email : 'signed-out'}`, baseUrl);
}

function signedOut(session: SessionSummary | null): SessionSummary | null {
  return session ? {
    authenticated: false, initializing: false, storage: session.storage,
    loginHint: session.loginHint, legacyImportSupported: session.legacyImportSupported,
  } : null;
}

export function AuthProvider({ children }: PropsWithChildren) {
  useLocalization();
  const [session, setSession] = useState<SessionSummary | null>(null);
  const [sessionNotice, setSessionNotice] = useState<MessageKey | null>(null);
  const [loading, setLoading] = useState(true);
  const [initializationError, setInitializationError] = useState<MessageKey | null>(null);
  const [initializationAttempt, setInitializationAttempt] = useState(0);
  const generation = useRef(0);
  const deletingAccount = useRef(false);
  const initialization = useRef<ReturnType<typeof api.initializeSession> | null>(null);
  useEffect(() => {
    let active = true;
    const started = generation.current;
    initialization.current ??= api.initializeSession();
    const pending = initialization.current;
    void pending.then((next) => {
      if (active && started === generation.current) setSession(next);
    }).catch(() => {
      if (initialization.current === pending) initialization.current = null;
      if (active && started === generation.current) setInitializationError("Your session could not be initialized. Try again.");
    }).finally(() => {
      if (active && started === generation.current) setLoading(false);
    });
    return () => { active = false; };
  }, [initializationAttempt]);
  useEffect(() => subscribeToAuthenticationExpiry(() => {
    if (deletingAccount.current) return;
    const started = ++generation.current;
    backendConnection.select('expired');
    setSessionNotice("Your session expired. Please sign in again.");
    setSession(signedOut);
    setLoading(false);
    queryClient.clear();
    notifications.clean();
    void api.sessionSummary().then((next) => {
      if (started === generation.current) setSession(next);
    }).catch(() => undefined);
  }), []);
  const localizedNotice = sessionNotice ? t(sessionNotice) : null;
  const localizedInitializationError = initializationError ? t(initializationError) : null;
  const value = useMemo<AuthValue>(() => ({
    session, sessionNotice: localizedNotice, loading, initializationError: localizedInitializationError,
    retryInitialization: () => {
      ++generation.current;
      initialization.current = null;
      setInitializationError(null);
      setLoading(true);
      setInitializationAttempt((attempt) => attempt + 1);
    },
    signIn: async (baseUrl, email, password) => {
      const started = ++generation.current;
      backendConnection.select(`${baseUrl}|signed-out`, baseUrl);
      setSession((current) => {
        const next = signedOut(current);
        return next ? { ...next, loginHint: { baseUrl, email } } : null;
      });
      setLoading(false);
      setInitializationError(null);
      queryClient.clear();
      notifications.clean();
      const nextSession = await api.login({ baseUrl, email, password });
      if (started !== generation.current) return;
      setSessionNotice(null);
      selectConnection(nextSession);
      setSession(nextSession);
    },
    signOut: async () => {
      const started = ++generation.current;
      backendConnection.select('signing-out');
      setSession(signedOut);
      setSessionNotice(null);
      setLoading(false);
      setInitializationError(null);
      queryClient.clear();
      notifications.clean();
      const logout = api.logout();
      void dismissActiveNativeNotifications();
      try {
        const next = await logout;
        if (started === generation.current) setSession(next);
      } catch {
        if (started === generation.current) setSessionNotice("Signed out of this screen. Saved-session removal could not be confirmed. Retry signing out before closing the app.");
      }
    },
    deleteAccount: async () => {
      if (deletingAccount.current) return;
      const started = generation.current;
      deletingAccount.current = true;
      try {
        const next = await api.deleteAccount();
        if (started !== generation.current) return;
        ++generation.current;
        let cacheFailed = false;
        selectLocalizationAccount();
        try {
          const selectionPrefix = `chat-selection:${session?.baseUrl ?? ''}:${session?.userId ?? ''}:`;
          const localizationKey = `openparrot.localization.v1:${JSON.stringify([session?.baseUrl?.replace(/\/$/, ''), session?.userId])}`;
          for (const key of Object.keys(localStorage)) {
            if (key.startsWith(selectionPrefix) || key === localizationKey) localStorage.removeItem(key);
          }
        } catch { cacheFailed = true; }
        queryClient.clear();
        notifications.clean();
        void dismissActiveNativeNotifications();
        selectConnection(next);
        setSession(next);
        setLoading(false);
        setSessionNotice(next.warning || cacheFailed
          ? "Account deletion was accepted. Some saved account data could not be removed from this device."
          : "Your account is deactivated. Data deletion will start within 14 days. This cannot be undone.");
      } catch (reason) {
        const next = await api.sessionSummary().catch(() => null);
        if (started === generation.current && next && !next.authenticated) {
          ++generation.current;
          queryClient.clear();
          selectConnection(next);
          setSession(next);
          setSessionNotice("Account deletion could not be confirmed. The request may already have been accepted.");
        }
        throw reason;
      } finally { deletingAccount.current = false; }
    },
    refresh: async () => {
      const started = generation.current;
      const next = await api.sessionSummary();
      if (started === generation.current) setSession(next);
    },
    importLegacy: async () => {
      const started = ++generation.current;
      const result = await api.importLegacySession();
      if (started !== generation.current) return false;
      selectConnection(result.summary);
      setSession(result.summary);
      return result.imported;
    },
  }), [session, localizedNotice, loading, localizedInitializationError]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
export function useAuth() { const value = useContext(AuthContext); if (!value) throw new Error(t("AuthProvider missing")); return value; }
