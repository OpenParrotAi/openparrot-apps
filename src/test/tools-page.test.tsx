import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToolsPage, summarizeToolDescription } from '../admin/ToolsPage';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi } from '../lib/ipc';
import { theme } from '../theme';

const longDescription = Array.from({ length: 35 }, (_, index) => `word${index + 1}`).join(' ');
const tools = [
  { name: 'file_read', source: 'builtin', isEditable: false, definition: { description: longDescription, executionKind: 'builtin', riskLevel: 'medium' } },
  { name: 'web_search_brave', source: 'signed-bundle', kind: 'external' as const, packageRevision: 'abcdef1234567890', signerName: 'Deployment signer', enabled: false, definition: { description: 'Search the web.', executionKind: 'external', riskLevel: 'low' } },
];

function renderPage(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<MemoryRouter initialEntries={[path]}><MantineProvider theme={theme} defaultColorScheme="dark"><QueryClientProvider client={client}>
    <Routes><Route path="/tools/internal" element={<ToolsPage/>}/><Route path="/tools/external" element={<ToolsPage/>}/></Routes>
  </QueryClientProvider></MantineProvider></MemoryRouter>);
}

afterEach(() => { cleanup(); installApi(tauriApi); });

describe('ToolsPage', () => {
  it('keeps built-in tools in the internal tab and opens read-only details', async () => {
    installApi(createMockApi({ adminListTools: async () => tools }));
    renderPage('/tools/internal');
    await screen.findByText('file_read');
    expect(screen.queryByText('web_search_brave')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Install tool' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open file_read' })).toHaveAttribute('href', '/tools/internal/file_read');
    expect(screen.getByText(`${Array.from({ length: 30 }, (_, index) => `word${index + 1}`).join(' ')}...`)).toBeInTheDocument();
  });

  it('hides native tools and management actions even with stale server data', async () => {
    installApi(createMockApi({ adminListTools: async () => tools }));
    renderPage('/tools/external');
    await screen.findByText('file_read');
    expect(screen.queryByText('web_search_brave')).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'External tools' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Install tool' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Manage signers' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'MCP servers' })).toHaveAttribute('href', '/settings/integrations');
  });

  it('filters within the selected tab and preserves its table', async () => {
    installApi(createMockApi({ adminListTools: async () => tools }));
    renderPage('/tools/external');
    await screen.findByText('file_read');
    fireEvent.change(screen.getByPlaceholderText('Search internal tools'), { target: { value: 'missing' } });
    await waitFor(() => expect(screen.getByText('No tools match the current search.')).toBeInTheDocument());
    expect(within(screen.getByRole('table')).queryByText('file_read')).not.toBeInTheDocument();
  });
});

describe('summarizeToolDescription', () => {
  it('limits descriptions to 30 words', () => {
    const thirty = Array.from({ length: 30 }, (_, index) => `word${index + 1}`).join(' ');
    expect(summarizeToolDescription(thirty)).toBe(thirty);
    expect(summarizeToolDescription(`${thirty} word31`)).toBe(`${thirty}...`);
  });
});
