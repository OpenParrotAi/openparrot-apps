import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../auth/AuthContext';
import { createMockApi, mockSession } from '../lib/mockApi';
import { installApi, tauriApi } from '../lib/ipc';
import { Shell } from '../Shell';
import { theme } from '../theme';
import { getLocalization, setLocalization } from '../localization/store';

afterEach(() => {
  cleanup();
  installApi(tauriApi);
  vi.restoreAllMocks();
  setLocalization({ ...getLocalization(), language: 'en' });
});

describe('Shell administrator navigation', () => {
  it('keeps administrator destinations available in the collapsed icon rail', async () => {
    const matchMedia = window.matchMedia;
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ ...matchMedia(query), matches: query === '(min-width: 48em)' }));
    installApi(createMockApi({
      initializeSession: async () => ({ ...mockSession, role: 'Admin' }),
      listNotifications: async () => ({ notifications: [], unreadCount: 0 }),
      listPendingQuestions: async () => ({ questions: [] }),
      usageLimit: async () => ({ state: 'Available' }),
      fetchMedia: async () => ({}),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <MantineProvider theme={theme} defaultColorScheme="dark">
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={['/chats']}><AuthProvider><Shell /></AuthProvider></MemoryRouter>
        </QueryClientProvider>
      </MantineProvider>,
    );

    const navigation = document.getElementById('shell-navigation')!;
    const agents = await within(navigation).findByRole('button', { name: 'Agents' });
    fireEvent.click(agents);
    fireEvent.click(within(navigation).getByRole('button', { name: 'Collapse navigation' }));

    expect(screen.getByTestId('desktop-shell')).toHaveAttribute('data-navigation-collapsed', 'true');
    expect(navigation.querySelectorAll('.nav-link')).toHaveLength(14);
    expect(agents).toHaveAttribute('data-active', 'true');
    expect(agents.querySelector('svg')).toBeInTheDocument();
    fireEvent.mouseEnter(agents);
    expect(await screen.findByRole('tooltip', { name: 'Agents' })).toBeInTheDocument();
    expect(within(navigation).getByRole('button', { name: 'Users' })).toHaveAccessibleName('Users');
    expect(within(navigation).getByRole('button', { name: 'Monitoring' })).toBeInTheDocument();
    act(() => setLocalization({ ...getLocalization(), language: 'de' }));
    const monitoring = within(navigation).getByRole('button', { name: 'Monitoring' });
    fireEvent.mouseEnter(monitoring);
    expect(await screen.findByRole('tooltip', { name: 'Monitoring' })).toBeInTheDocument();
  });
});
