import { t } from '../localization/translate';
import { createContext, useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react';
import type { AppCapabilities } from '../../src-tauri/bindings/AppCapabilities';
import type { AppEnvironment } from '../../src-tauri/bindings/AppEnvironment';
import { api } from './ipc';

export type { AppCapabilities, AppEnvironment };
export type AppSurface = AppEnvironment['surface'];
export type AppOperatingSystem = AppEnvironment['os'];

interface AppEnvironmentValue {
  environment: AppEnvironment | null;
  loading: boolean;
  error: string | null;
  retry(): void;
}

export const desktopPreviewEnvironment: AppEnvironment = {
  surface: 'desktop',
  os: 'unknown',
  architecture: 'x86_64',
  version: '0.9.0',
  capabilities: {
    secureStorage: false,
    nativeNotifications: false,
    documentPicker: true,
    shareSheet: false,
    clipboardImage: true,
    windowState: true,
    admin: true,
    workflowEditing: true,
    skillEditing: true,
  },
};

export const mobilePreviewEnvironment: AppEnvironment = {
  surface: 'mobile',
  os: 'unknown',
  architecture: 'aarch64',
  version: '0.9.0',
  capabilities: {
    secureStorage: true,
    nativeNotifications: true,
    documentPicker: true,
    shareSheet: false,
    clipboardImage: false,
    windowState: false,
    admin: false,
    workflowEditing: false,
    skillEditing: false,
  },
};

const browserPreviewEnvironment = import.meta.env.DEV
  && import.meta.env.VITE_OPENPARROT_PREVIEW_SURFACE === 'mobile'
  ? mobilePreviewEnvironment
  : desktopPreviewEnvironment;

const AppEnvironmentContext = createContext<AppEnvironmentValue>({
  environment: desktopPreviewEnvironment,
  loading: false,
  error: null,
  retry: () => undefined,
});

export function AppEnvironmentProvider({ children }: PropsWithChildren) {
  const [environment, setEnvironment] = useState<AppEnvironment | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const readEnvironment = '__TAURI_INTERNALS__' in window
      ? api.appEnvironment()
      : Promise.resolve(browserPreviewEnvironment);
    readEnvironment
      .then((next) => { if (active) setEnvironment(next); })
      .catch(() => { if (active) setError(t("The native app could not be initialized. Try again.")); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [attempt]);

  useEffect(() => {
    if (!environment) return;
    const previousBodySurface = document.body.dataset.appSurface;
    const previousRootSurface = document.documentElement.dataset.appSurface;
    document.body.dataset.appSurface = environment.surface;
    document.documentElement.dataset.appSurface = environment.surface;
    const nativeDesktop = environment.surface === 'desktop' && '__TAURI_INTERNALS__' in window;
    const suppressContextMenu = (event: Event) => event.preventDefault();
    if (nativeDesktop) document.addEventListener('contextmenu', suppressContextMenu, true);
    return () => {
      if (nativeDesktop) document.removeEventListener('contextmenu', suppressContextMenu, true);
      if (previousBodySurface) document.body.dataset.appSurface = previousBodySurface;
      else delete document.body.dataset.appSurface;
      if (previousRootSurface) document.documentElement.dataset.appSurface = previousRootSurface;
      else delete document.documentElement.dataset.appSurface;
    };
  }, [environment]);

  const value = useMemo(() => ({ environment, loading, error, retry: () => { setError(null); setLoading(true); setAttempt((value) => value + 1); } }), [environment, loading, error]);
  return <AppEnvironmentContext.Provider value={value}>{children}</AppEnvironmentContext.Provider>;
}

export function useAppEnvironment() {
  return useContext(AppEnvironmentContext);
}
