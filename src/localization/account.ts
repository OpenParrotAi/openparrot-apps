import { api } from '../lib/ipc';
import { getLocalization, setLocalization } from './store';
import { isLocalizationPreferences, systemPreferences, type LocalizationPreferences } from './preferences';

let activeKey: string | null = null;
let generation = 0;
let revision = 0;
let refreshSequence = 0;
let saves: Promise<unknown> = Promise.resolve();
function read(key: string): LocalizationPreferences | null {
  try { const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null'); return isLocalizationPreferences(value) ? value : null; }
  catch { return null; }
}
function cache(key: string, value: LocalizationPreferences) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* The account remains the source of truth. */ }
}
export function selectLocalizationAccount(baseUrl?: string, userId?: string) {
  generation++;
  revision++;
  activeKey = baseUrl && userId ? `openparrot.localization.v1:${JSON.stringify([baseUrl.replace(/\/$/, ''), userId])}` : null;
  const initial = systemPreferences();
  if (!activeKey) {
    try { const language = localStorage.getItem('openparrot.login-language'); if (language === 'en' || language === 'de') initial.language = language; } catch { /* Optional local selection. */ }
  }
  setLocalization((activeKey && read(activeKey)) || initial);
}
export async function refreshLocalization() {
  const key = activeKey;
  if (!key) return;
  const expectedGeneration = generation;
  const expectedRevision = revision;
  const sequence = ++refreshSequence;
  let value = await api.getLocalization();
  if (generation !== expectedGeneration || revision !== expectedRevision || sequence !== refreshSequence) return;
  // Atomic initialize-only prevents another device's existing choice being overwritten.
  value ??= await api.saveLocalization(getLocalization(), true);
  if (generation !== expectedGeneration || revision !== expectedRevision || sequence !== refreshSequence || !isLocalizationPreferences(value)) return;
  cache(key, value);
  setLocalization(value);
}
export async function saveLocalizationPreferences(value: LocalizationPreferences) {
  if (!isLocalizationPreferences(value)) throw new Error('invalid_localization');
  const key = activeKey;
  if (!key) throw new Error('unauthorized');
  const expectedGeneration = generation;
  const expectedRevision = ++revision;
  const before = getLocalization();
  setLocalization(value);
  const operation = saves.catch(() => undefined).then(async () => {
    if (generation !== expectedGeneration) throw new Error('session_expired');
    return api.saveLocalization(value);
  });
  saves = operation;
  try {
    const saved = await operation;
    if (!isLocalizationPreferences(saved)) throw new Error('invalid_localization');
    if (generation === expectedGeneration) {
      cache(key, saved);
      if (revision === expectedRevision) setLocalization(saved);
    }
  } catch (error) {
    if (generation === expectedGeneration && revision === expectedRevision) setLocalization(read(key) ?? before);
    throw error;
  }
}
