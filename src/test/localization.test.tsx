import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { messages } from '../localization/messages';
import { t, plural } from '../localization/translate';
import { formatDate, formatDateTime, formatMoney, formatNumber, formatTime, numberInputProps } from '../localization/format';
import { isLocalizationPreferences, systemPreferences, type LocalizationPreferences } from '../localization/preferences';
import { getLocalization, setLocalization, useLocalization } from '../localization/store';
import { refreshLocalization, saveLocalizationPreferences, selectLocalizationAccount } from '../localization/account';
import { api } from '../lib/ipc';
import { formatUpdated } from '../admin/settings/SettingsShared';
import { summarizeToolDescription } from '../admin/ToolsPage';

vi.mock('../lib/ipc', () => ({ api: { getLocalization: vi.fn(), saveLocalization: vi.fn() } }));
afterEach(cleanup);
const english: LocalizationPreferences = { language: 'en', dateFormat: 'MM/DD/YYYY', numberLocale: 'en-US', hourCycle: 'h23', timeZone: 'UTC' };
beforeEach(() => { localStorage.clear(); selectLocalizationAccount(); setLocalization(english); vi.restoreAllMocks(); });

describe('localization', () => {
  it('localizes administrative empty values and update timestamps at render time', () => {
    expect(formatUpdated(null)).toBe('Not saved yet');
    expect(summarizeToolDescription(null)).toBe('No description provided.');
    setLocalization({ ...english, language: 'de' });
    expect(formatUpdated(null)).toBe('Noch nicht gespeichert');
    expect(formatUpdated('2026-10-10T13:45:00Z')).toBe('Zuletzt aktualisiert: 10/10/2026 13:45');
    expect(summarizeToolDescription(null)).toBe('Keine Beschreibung vorhanden.');
    expect(summarizeToolDescription('User supplied words')).toBe('User supplied words');
  });

  it('has German text and matching placeholders for every English message', () => {
    const placeholders = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
    for (const [en, de] of Object.entries(messages)) {
      if (en) expect(de.trim(), en).not.toBe('');
      expect(placeholders(de), en).toEqual(placeholders(en));
    }
  });
  it('combines English UI, German formats and a provider-owned euro amount', () => {
    setLocalization({ ...english, dateFormat: 'DD.MM.YYYY', numberLocale: 'de-DE' });
    expect(t('Profile')).toBe('Profile');
    expect(formatDate('2026-10-10')).toBe('10.10.2026');
    expect(formatNumber(1234.56)).toBe('1.234,56');
    expect(formatMoney(12.5, 'EUR')).toBe('12,50 €');
    expect(formatMoney(12.5, 'USD')).toBe('12,50 $');
    expect(numberInputProps()).toEqual({ decimalSeparator: ',', thousandSeparator: '.' });
  });
  it('changes language without remounting a draft or changing formats', () => {
    function Form() { useLocalization(); const [draft, setDraft] = useState(''); return <label>{t('Profile')}<input aria-label="draft" value={draft} onChange={(event) => setDraft(event.target.value)} /></label>; }
    render(<Form />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Keep my draft' } });
    act(() => setLocalization({ ...getLocalization(), language: 'de' }));
    expect(screen.getByText('Profil')).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveValue('Keep my draft');
    expect(getLocalization().numberLocale).toBe('en-US');
    expect(document.documentElement.lang).toBe('de');
    expect(plural(2, { one: '{count} token', other: '{count} tokens' })).toBe('2 Token');
  });
  it('handles DST, date-only values, invalid dates and 12-hour time', () => {
    setLocalization({ ...english, dateFormat: 'DD.MM.YYYY', timeZone: 'Europe/Berlin' });
    expect(formatTime('2026-03-29T00:30:00Z')).toBe('01:30');
    expect(formatTime('2026-03-29T01:30:00Z')).toBe('03:30');
    expect(formatDateTime('2026-10-10T23:30:00Z')).toBe('11.10.2026 01:30');
    setLocalization({ ...getLocalization(), timeZone: 'America/Los_Angeles' });
    expect(formatDate('2026-10-10')).toBe('10.10.2026');
    expect(formatDateTime('2026-10-10')).toBe('10.10.2026');
    expect(formatDate('2026-02-30')).toBe('—');
    expect(formatDate(null)).toBe('—');
    expect(formatMoney(NaN, 'EUR')).toBe('—');
    expect(formatTime('2026-10-10T13:45:00Z', { ...english, hourCycle: 'h12' })).toBe('01:45 PM');
  });
  it('detects system defaults and rejects unpublished selections', () => {
    expect(systemPreferences('de-DE')).toMatchObject({ language: 'de', dateFormat: 'DD.MM.YYYY', numberLocale: 'de-DE' });
    expect(systemPreferences('en-GB').dateFormat).toBe('DD/MM/YYYY');
    expect(systemPreferences('fr-FR').language).toBe('en');
    expect(isLocalizationPreferences({ ...english, timeZone: '../../etc' })).toBe(false);
    expect(isLocalizationPreferences({ ...english, language: 'fr' })).toBe(false);
    expect(isLocalizationPreferences({ ...english, numberLocale: 'ar' })).toBe(false);
  });
  it('isolates cached preferences by account and ignores stale account responses', async () => {
    let resolve!: (value: LocalizationPreferences) => void;
    vi.spyOn(api, 'getLocalization').mockImplementation(() => new Promise((done) => { resolve = done; }));
    selectLocalizationAccount('https://a.test', 'alice');
    const refresh = refreshLocalization();
    selectLocalizationAccount('https://a.test', 'bob');
    resolve({ ...english, language: 'de' });
    await refresh;
    expect(getLocalization().language).toBe('en');
    vi.spyOn(api, 'saveLocalization').mockImplementation(async (value) => value);
    await saveLocalizationPreferences({ ...english, language: 'de' });
    selectLocalizationAccount('https://a.test', 'alice');
    expect(getLocalization().language).toBe('en');
    selectLocalizationAccount('https://a.test', 'bob');
    expect(getLocalization().language).toBe('de');
    selectLocalizationAccount('https://b.test', 'bob');
    expect(getLocalization().language).toBe('en');
  });
  it('initializes missing account preferences atomically and restores after save failure', async () => {
    selectLocalizationAccount('https://a.test', 'alice');
    vi.spyOn(api, 'getLocalization').mockResolvedValue(null);
    const save = vi.spyOn(api, 'saveLocalization').mockResolvedValue(english);
    await refreshLocalization();
    expect(save).toHaveBeenCalledWith(expect.any(Object), true);
    save.mockRejectedValueOnce(new Error('offline'));
    await expect(saveLocalizationPreferences({ ...english, language: 'de' })).rejects.toThrow('offline');
    expect(getLocalization()).toEqual(english);
  });
  it('restores the last successful save when a newer queued change fails', async () => {
    selectLocalizationAccount('https://a.test', 'alice');
    vi.spyOn(api, 'getLocalization').mockResolvedValue(english);
    await refreshLocalization();
    let resolveFirst!: (value: typeof english) => void;
    vi.spyOn(api, 'saveLocalization')
      .mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }))
      .mockRejectedValueOnce(new Error('offline'));
    const successful = { ...english, language: 'de' as const };
    const first = saveLocalizationPreferences(successful);
    const second = saveLocalizationPreferences({ ...successful, hourCycle: 'h12' });
    const rejected = expect(second).rejects.toThrow('offline');
    await Promise.resolve();
    await Promise.resolve();
    resolveFirst(successful);
    await first;
    await rejected;
    expect(getLocalization()).toEqual(successful);
    selectLocalizationAccount('https://a.test', 'alice');
    expect(getLocalization()).toEqual(successful);
  });

});
