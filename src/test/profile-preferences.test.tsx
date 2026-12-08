import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { LocalizationSettings } from '../components/LocalizationSettings';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi } from '../lib/ipc';
import { selectLocalizationAccount } from '../localization/account';
import { getLocalization, setLocalization } from '../localization/store';
import type { LocalizationPreferences } from '../localization/preferences';

const english: LocalizationPreferences = {
  language: 'en', dateFormat: 'MM/DD/YYYY', numberLocale: 'en-US', hourCycle: 'h23', timeZone: 'UTC',
};

beforeEach(() => {
  localStorage.clear();
  selectLocalizationAccount('https://openparrot.test', 'user-1');
  setLocalization(english);
});

afterEach(() => {
  cleanup();
  installApi(tauriApi);
  localStorage.clear();
  selectLocalizationAccount();
});

async function choose(label: string, option: string) {
  fireEvent.click(screen.getByRole('combobox', { name: label }));
  fireEvent.click(await screen.findByRole('option', { name: option }));
}

describe('combined language and region settings', () => {
  it('saves language independently and preserves regional preferences', async () => {
    const save = vi.fn(async (value: LocalizationPreferences) => value);
    installApi(createMockApi({ saveLocalization: save }));
    render(<MantineProvider env="test"><LocalizationSettings embedded /></MantineProvider>);

    await choose('Language', 'Deutsch');
    await waitFor(() => expect(save).toHaveBeenCalledWith({ ...english, language: 'de' }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Sprache' })).toBeEnabled());
    expect(getLocalization()).toEqual({ ...english, language: 'de' });
    expect(within(screen.getByRole('region', { name: 'Sprache und Region' })).getByText(/1,234,567.89/)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Datumsformat' })).toHaveValue('MM/DD/YYYY');
  });

  it('saves regional fields independently and updates the preview without changing language', async () => {
    const save = vi.fn(async (value: LocalizationPreferences) => value);
    installApi(createMockApi({ saveLocalization: save }));
    render(<MantineProvider env="test"><LocalizationSettings embedded /></MantineProvider>);
    for (const [label, option, patch] of [
      ['Date format', 'DD.MM.YYYY', { dateFormat: 'DD.MM.YYYY' }],
      ['Number format', '1.234,56', { numberLocale: 'de-DE' }],
      ['Time format', '12 hours', { hourCycle: 'h12' }],
      ['Time zone', 'Europe/Berlin', { timeZone: 'Europe/Berlin' }],
    ] as const) {
      const expected = { ...getLocalization(), ...patch };
      await choose(label, option);
      await waitFor(() => expect(save).toHaveBeenLastCalledWith(expected));
      await waitFor(() => expect(screen.getByRole('combobox', { name: label })).toBeEnabled());
      expect(getLocalization()).toEqual(expected);
    }
    expect(screen.getByRole('combobox', { name: 'Language' })).toHaveValue('English');
    expect(within(screen.getByRole('region', { name: 'Language and region' })).getByText('Preview: 10.10.2026 03:45 PM · 1.234.567,89')).toBeInTheDocument();
  });

  it.each([
    ['Language', 'Deutsch'],
    ['Date format', 'DD.MM.YYYY'],
  ])('shows a failed %s save in the combined tile, rolls back and allows retry', async (label, option) => {
    const save = vi.fn().mockRejectedValueOnce(new Error('offline')).mockImplementation(async (value: LocalizationPreferences) => value);
    installApi(createMockApi({ saveLocalization: save }));
    render(<MantineProvider env="test"><LocalizationSettings embedded /></MantineProvider>);

    await choose(label, option);
    const error = await screen.findByText('Settings could not be saved. Try again.');
    expect(screen.getByRole('region', { name: 'Language and region' })).toContainElement(error);
    expect(getLocalization()).toEqual(english);
    expect(screen.getByRole('combobox', { name: label })).toBeEnabled();

    await choose(label, option);
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('disables all settings until an in-flight save completes', async () => {
    let finish!: (value: LocalizationPreferences) => void;
    const save = vi.fn(() => new Promise<LocalizationPreferences>((resolve) => { finish = resolve; }));
    installApi(createMockApi({ saveLocalization: save }));
    render(<MantineProvider env="test"><LocalizationSettings embedded /></MantineProvider>);
    await choose('Date format', 'DD.MM.YYYY');
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    for (const input of screen.getAllByRole('combobox')) expect(input).toBeDisabled();
    finish({ ...english, dateFormat: 'DD.MM.YYYY' });
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Language' })).toBeEnabled());
  });
});
