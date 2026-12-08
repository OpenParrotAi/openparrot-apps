import { t } from '../localization/translate';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { MantineProvider, useComputedColorScheme } from '@mantine/core';
import { createAppTheme, createAppearanceResolver, isThemePresetId, type ThemePresetId } from '../theme';

export const THEME_PRESET_STORAGE_KEY = 'openparrot-theme-preset';

interface AppearanceContextValue {
  presetId: ThemePresetId;
  setPresetId: (id: ThemePresetId) => void;
}

const AppearanceContext = createContext<AppearanceContextValue | null>(null);

function storedPreset(): ThemePresetId {
  try {
    const value = window.localStorage.getItem(THEME_PRESET_STORAGE_KEY);
    return isThemePresetId(value) ? value : 'parrot';
  } catch { return 'parrot'; }
}

function AppearanceDocument({ presetId }: { presetId: ThemePresetId }) {
  const mode = useComputedColorScheme('dark', { getInitialValueInEffect: false });
  useLayoutEffect(() => {
    document.documentElement.dataset.opTheme = presetId;
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', mode);
  }, [presetId, mode]);
  return null;
}

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [presetId, setPreset] = useState(storedPreset);
  const theme = useMemo(() => createAppTheme(presetId), [presetId]);
  const resolver = useMemo(() => createAppearanceResolver(presetId), [presetId]);
  const context = useMemo<AppearanceContextValue>(() => ({
    presetId,
    setPresetId: (id) => {
      if (!isThemePresetId(id)) return;
      setPreset(id);
      try { window.localStorage.setItem(THEME_PRESET_STORAGE_KEY, id); } catch { /* Keep the session selection. */ }
    },
  }), [presetId]);

  useEffect(() => {
    const listener = (event: StorageEvent) => {
      if (event.storageArea !== null) {
        try { if (event.storageArea !== window.localStorage) return; } catch { return; }
      }
      if (event.key === THEME_PRESET_STORAGE_KEY || event.key === null) {
        setPreset(isThemePresetId(event.newValue) ? event.newValue : 'parrot');
      }
    };
    window.addEventListener('storage', listener);
    return () => window.removeEventListener('storage', listener);
  }, []);

  return <AppearanceContext.Provider value={context}>
    <MantineProvider theme={theme} cssVariablesResolver={resolver} defaultColorScheme="dark">
      <AppearanceDocument presetId={presetId} />
      {children}
    </MantineProvider>
  </AppearanceContext.Provider>;
}

export function useAppearance() {
  const value = useContext(AppearanceContext);
  if (!value) throw new Error(t("Appearance settings require AppearanceProvider."));
  return value;
}
