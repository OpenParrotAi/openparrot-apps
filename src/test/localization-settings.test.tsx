import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider, NumberInput } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { BillingCurrencySettings } from '../admin/settings/BillingCurrencySettings';
import { MonitoringSettingsPage } from '../admin/settings/MonitoringSettingsPage';
import { ConfirmationProvider } from '../components/ConfirmationProvider';
import { installApi, tauriApi } from '../lib/ipc';
import { createMockApi, desktopPreviewMockApi } from '../lib/mockApi';
import { getLocalization, setLocalization, useLocalization } from '../localization/store';
import { numberInputProps } from '../localization/format';
import { errorOf } from '../types';
import { theme } from '../theme';

beforeEach(() => setLocalization({ language: 'en', dateFormat: 'DD.MM.YYYY', numberLocale: 'de-DE', hourCycle: 'h23', timeZone: 'Europe/Berlin' }));
afterEach(() => { cleanup(); installApi(tauriApi); setLocalization({ language: 'en', dateFormat: 'MM/DD/YYYY', numberLocale: 'en-US', hourCycle: 'h12', timeZone: 'system' }); });
function renderSettings() {
  return render(<MantineProvider theme={theme} env="test"><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ConfirmationProvider><BillingCurrencySettings /></ConfirmationProvider></QueryClientProvider></MantineProvider>);
}
describe('regional settings and billing currency controls', () => {
  it.each(['en', 'de'] as const)('labels the monitoring settings page Monitoring (%s)', async (language) => {
    setLocalization({ ...getLocalization(), language });
    installApi(createMockApi({ adminGetMonitoringSettings: desktopPreviewMockApi.adminGetMonitoringSettings }));
    render(<MantineProvider theme={theme} env="test"><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MonitoringSettingsPage /></QueryClientProvider></MantineProvider>);
    expect(await screen.findByText('Monitoring', { exact: true })).toBeInTheDocument();
  });

  it('cancels a change without saving, confirms once and shows the shared currency', async () => {
    let currencyCode = 'USD';
    const change = vi.fn(async (next: string) => { currencyCode = next; return { currencyCode, locked: false }; });
    installApi(createMockApi({ adminGetBillingCurrency: async () => ({ currencyCode, locked: false }), adminChangeBillingCurrency: change }));
    renderSettings();
    const select = await screen.findByRole('combobox', { name: 'Billing currency' });
    await waitFor(() => expect(select).not.toBeDisabled());
    fireEvent.click(select);
    fireEvent.click(await screen.findByText('EUR', { selector: '[role=option] span' }));
    const cancelled = await screen.findByRole('dialog', { name: 'Change currency?' });
    fireEvent.click(within(cancelled).getByRole('button', { name: 'Cancel' }));
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(select);
    fireEvent.click(await screen.findByText('EUR', { selector: '[role=option] span' }));
    const confirmed = await screen.findByRole('dialog', { name: 'Change currency?' });
    expect(within(confirmed).getByText(/numeric prices remain unchanged/)).toBeInTheDocument();
    fireEvent.click(within(confirmed).getByRole('button', { name: 'Change currency' }));
    await waitFor(() => expect(change).toHaveBeenCalledExactlyOnceWith('EUR', true));
    await waitFor(() => expect(select).toHaveValue('EUR'));
  });
  it('prevents selecting a locked currency', async () => {
    const change = vi.fn();
    installApi(createMockApi({ adminGetBillingCurrency: async () => ({ currencyCode: 'EUR', locked: true }), adminChangeBillingCurrency: change }));
    renderSettings();
    expect(await screen.findByText('Currency is locked after the first usage or monetary limit.')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Billing currency' })).toBeDisabled();
    expect(change).not.toHaveBeenCalled();
  });
  it('parses a German amount as a number and preserves it when language changes', () => {
    const numeric = vi.fn();
    function Form() { useLocalization(); const [value, setValue] = useState<number | string>(''); return <NumberInput {...numberInputProps()} label="Price" value={value} onChange={(next) => { numeric(next); setValue(next); }} />; }
    render(<MantineProvider><Form /></MantineProvider>);
    fireEvent.change(screen.getByRole('textbox', { name: 'Price' }), { target: { value: '1.234,56789' } });
    expect(numeric).toHaveBeenLastCalledWith(1234.56789);
    act(() => setLocalization({ ...getLocalization(), language: 'de' }));
    expect(screen.getByRole('textbox', { name: 'Price' })).toHaveValue('1.234,56789');
  });
  it('uses stable error codes with a localized fallback and retains status', () => {
    setLocalization({ ...getLocalization(), language: 'de' });
    expect(errorOf({ code: 'invalid_credentials', message: 'Remote internal details' }).message).toBe('E-Mail-Adresse oder Passwort ist falsch.');
    expect(errorOf({ code: 'future_error', message: 'Database information', status: 500 })).toEqual({ code: 'future_error', message: 'Etwas ist schiefgelaufen. Bitte erneut versuchen.', status: 500 });
  });
});
