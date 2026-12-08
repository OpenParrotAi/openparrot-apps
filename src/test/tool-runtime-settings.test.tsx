import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { RuntimeSettings } from '../admin/settings/ExternalToolsSettingsPage';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi } from '../lib/ipc';
import { theme } from '../theme';
import type { ExternalToolRuntimeRecord, JsonRecord } from '../types';

const definition = { name: 'example_tool', executionKind: 'external', runtimeConfigSchema: [
  { key: 'apiKey', label: 'API key', targetEnvironmentVariable: 'API_KEY', type: 'Secret' as const, required: true },
  { key: 'region', label: 'Region', targetEnvironmentVariable: 'REGION', type: 'String' as const },
  { key: 'count', label: 'Count', targetEnvironmentVariable: 'COUNT', type: 'Number' as const },
  { key: 'enabled', label: 'Feature enabled', targetEnvironmentVariable: 'ENABLED', type: 'Boolean' as const },
  { key: 'mode', label: 'Mode', targetEnvironmentVariable: 'MODE', type: 'Select' as const,
    options: [{ value: 'safe', label: 'Safe' }, { value: 'fast', label: 'Fast' }] },
] };

function renderForm(save: (toolName: string, body: JsonRecord) => Promise<ExternalToolRuntimeRecord>) {
  installApi(createMockApi({
    adminListTools: async () => [{ name: 'example_tool', kind: 'external', definition }],
    adminGetToolRuntime: async () => ({ toolName: 'example_tool', values: {
      region: 'EU', count: '2', enabled: 'false', mode: 'safe',
    }, secretKeys: ['apiKey'], secretPreviews: { apiKey: '******1234' } }),
    adminSaveToolRuntime: save,
  }));
  return render(<MemoryRouter><MantineProvider theme={theme}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <RuntimeSettings toolName="example_tool"/>
  </QueryClientProvider></MantineProvider></MemoryRouter>);
}

afterEach(() => { cleanup(); installApi(tauriApi); });

describe('dedicated external tool runtime settings', () => {
  it('shows schema fields and preserves an existing secret when left blank', async () => {
    const save = vi.fn(async (toolName: string, body: JsonRecord) => ({ toolName, values: body.values as Record<string, string>, secretKeys: ['apiKey'], secretPreviews: { apiKey: '******1234' } }));
    renderForm(save);
    expect(await screen.findByPlaceholderText('Leave blank to keep current value')).toHaveValue('');
    expect(screen.getByText('Existing value: ******1234')).toBeInTheDocument();
    expect(screen.getByLabelText('Region')).toHaveValue('EU');
    expect(screen.getByLabelText('Count')).toHaveValue('2');
    expect(screen.getByText('Feature enabled')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Mode' })).toHaveValue('Safe'));
    fireEvent.click(screen.getByRole('button', { name: 'Save tool settings' }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]?.[1]).toMatchObject({ secretValues: {}, clearSecretKeys: [],
      values: { region: 'EU', count: '2', enabled: 'false', mode: 'safe' } });
  });

  it('sends an explicit clear request for an existing secret', async () => {
    const save = vi.fn(async (toolName: string, body: JsonRecord) => ({ toolName, values: body.values as Record<string, string>, secretKeys: [], secretPreviews: {} }));
    renderForm(save);
    const clear = await screen.findByLabelText('Clear saved API key');
    await waitFor(() => expect(clear).toBeEnabled());
    fireEvent.click(clear);
    fireEvent.click(screen.getByRole('button', { name: 'Save tool settings' }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]?.[1]).toMatchObject({ secretValues: {}, clearSecretKeys: ['apiKey'] });
  });
});
