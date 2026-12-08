import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { useAuth } from '../auth/AuthContext';
import type { ClientCompatibilityStatus, UpdateStatus } from '../types';
import { api } from './ipc';

const unchecked: ClientCompatibilityStatus = {
  state: 'unchecked', appVersion: '',
};

interface AppStatusValue {
  compatibility: ClientCompatibilityStatus;
  update: UpdateStatus | null;
  checkingCompatibility: boolean;
  checkingUpdates: boolean;
  compatibilityWarningDismissed: boolean;
  updateDismissed: boolean;
  checkCompatibility(baseUrl?: string): Promise<ClientCompatibilityStatus>;
  clearForServerChange(): Promise<void>;
  checkForUpdates(options?: { reuseInFlight?: boolean }): Promise<UpdateStatus>;
  dismissCompatibilityWarning(): void;
  dismissUpdate(): void;
}

const AppStatusContext = createContext<AppStatusValue>({
  compatibility: unchecked,
  update: null,
  checkingCompatibility: false,
  checkingUpdates: false,
  compatibilityWarningDismissed: false,
  updateDismissed: false,
  checkCompatibility: (baseUrl) => baseUrl ? api.checkClientCompatibility(baseUrl) : api.compatibilityStatus(),
  clearForServerChange: async () => { await api.clearCompatibilityForServerChange(); },
  checkForUpdates: () => api.checkForUpdates(),
  dismissCompatibilityWarning: () => undefined,
  dismissUpdate: () => undefined,
});

export function AppStatusProvider({ children }: PropsWithChildren) {
  useLocalization();
  const { session, loading } = useAuth();
  const [compatibility, setCompatibility] = useState<ClientCompatibilityStatus>(unchecked);
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  const [checkingCompatibility, setCheckingCompatibility] = useState(false);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [compatibilityWarningDismissed, setCompatibilityWarningDismissed] = useState(false);
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string>();
  const updateGeneration = useRef(0);
  const updateRequest = useRef<Promise<UpdateStatus> | null>(null);
  const compatibilityGeneration = useRef(0);
  const lastCompatibility = useRef<ClientCompatibilityStatus>(unchecked);

  const loadCompatibility = useCallback(async (read: () => Promise<ClientCompatibilityStatus>) => {
    const generation = ++compatibilityGeneration.current;
    setCheckingCompatibility(true);
    let status: ClientCompatibilityStatus;
    try {
      status = await read();
    } catch {
      status = lastCompatibility.current.state === 'incompatible' ? lastCompatibility.current : {
        ...lastCompatibility.current, state: 'unavailable',
        get message() { return t("Compatibility could not be checked. Try again."); },
      };
    }
    if (generation === compatibilityGeneration.current) {
      lastCompatibility.current = status;
      setCompatibility(status);
      setCheckingCompatibility(false);
    }
    return status;
  }, []);

  const readCompatibility = useCallback(() => loadCompatibility(() => api.compatibilityStatus()), [loadCompatibility]);

  const checkCompatibility = useCallback((baseUrl?: string) => {
    const target = baseUrl ?? compatibility.baseUrl ?? session?.baseUrl ?? session?.loginHint.baseUrl;
    return target ? loadCompatibility(() => api.checkClientCompatibility(target)) : readCompatibility();
  }, [compatibility.baseUrl, loadCompatibility, readCompatibility, session]);

  const checkForUpdates = useCallback(({ reuseInFlight = false } = {}) => {
    if (reuseInFlight && updateRequest.current) return updateRequest.current;
    const generation = ++updateGeneration.current;
    setCheckingUpdates(true);
    const request = Promise.resolve().then(() => api.checkForUpdates())
      .catch((): UpdateStatus => ({
        state: 'error', currentVersion: '', downloads: [], compatibilityConfirmed: false,
        fromCache: false, get message() { return t("Update information could not be loaded. Try again."); },
      }))
      .then((status) => {
        if (updateGeneration.current === generation) {
          updateRequest.current = null;
          setUpdate(status);
          setCheckingUpdates(false);
        }
        return status;
      });
    updateRequest.current = request;
    return request;
  }, []);

  const clearForServerChange = useCallback(async () => {
    ++updateGeneration.current;
    updateRequest.current = null;
    setUpdate(null);
    setDismissedUpdateVersion(undefined);
    setCheckingUpdates(false);
    await loadCompatibility(() => api.clearCompatibilityForServerChange());
  }, [loadCompatibility]);

  useEffect(() => {
    if (compatibility.apiContract) void checkForUpdates();
  }, [checkForUpdates, compatibility.apiContract]);
  const invalidateRequests = useCallback(() => {
    ++compatibilityGeneration.current;
    ++updateGeneration.current;
    updateRequest.current = null;
  }, []);
  useEffect(() => {
    if (!loading) { void readCompatibility(); void checkForUpdates({ reuseInFlight: true }); }
    return invalidateRequests;
  }, [loading, readCompatibility, checkForUpdates, invalidateRequests, session?.baseUrl, session?.loginHint.baseUrl, session?.sessionId]);
  useEffect(() => {
    const refresh = () => { if (!loading && document.visibilityState === 'visible') void readCompatibility(); };
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener('focus', refresh);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [loading, readCompatibility]);

  const value = useMemo<AppStatusValue>(() => ({
    compatibility, update, checkingCompatibility, checkingUpdates, compatibilityWarningDismissed,
    updateDismissed: update?.state === 'available' && dismissedUpdateVersion === (update.latestVersion ?? update.currentVersion),
    checkCompatibility, clearForServerChange, checkForUpdates,
    dismissCompatibilityWarning: () => setCompatibilityWarningDismissed(true),
    dismissUpdate: () => setDismissedUpdateVersion(update?.latestVersion ?? update?.currentVersion),
  }), [compatibility, update, checkingCompatibility, checkingUpdates, compatibilityWarningDismissed, dismissedUpdateVersion, checkCompatibility, clearForServerChange, checkForUpdates]);
  return <AppStatusContext.Provider value={value}>{children}</AppStatusContext.Provider>;
}

export function useAppStatus() {
  return useContext(AppStatusContext);
}

export async function openExternalUrl(url: string) {
  if ('__TAURI_INTERNALS__' in window) {
    await api.openReleaseDownload(url);
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}
