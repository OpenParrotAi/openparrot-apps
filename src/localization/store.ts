import { useSyncExternalStore } from 'react';
import { isLocalizationPreferences, systemPreferences, type LocalizationPreferences } from './preferences';

const listeners = new Set<() => void>();
const loginKey = 'openparrot.login-language';
let preferences = systemPreferences();
try {
  const language = localStorage.getItem(loginKey);
  if (language === 'en' || language === 'de') preferences = { ...preferences, language };
} catch { /* Storage is optional; preferences remain usable for this session. */ }
export const getLocalization = () => preferences;
export const subscribeLocalization = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function setLocalization(next: LocalizationPreferences) {
  if (!isLocalizationPreferences(next)) throw new Error('invalid_localization');
  preferences = next;
  document.documentElement.lang = next.language;
  listeners.forEach((listener) => listener());
}
export function setLoginLanguage(language: 'en' | 'de') {
  try { localStorage.setItem(loginKey, language); } catch { /* Session-only selection. */ }
  setLocalization({ ...preferences, language });
}
export function useLocalization() {
  return useSyncExternalStore(subscribeLocalization, getLocalization, getLocalization);
}
