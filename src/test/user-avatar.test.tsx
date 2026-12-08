import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from '../auth/AuthContext';
import { UserAvatar } from '../components/UserAvatar';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi } from '../lib/ipc';
import { theme } from '../theme';

function renderAvatar(fetchMedia: () => Promise<unknown>) {
  installApi(createMockApi({
    getProfile: async () => ({ displayName: 'OpenParrot User', email: 'user@example.test' }),
    fetchMedia,
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MantineProvider theme={theme} defaultColorScheme="dark">
      <QueryClientProvider client={client}>
        <AuthProvider><UserAvatar /></AuthProvider>
      </QueryClientProvider>
    </MantineProvider>,
  );
}

afterEach(() => {
  cleanup();
  installApi(tauriApi);
});

describe('UserAvatar', () => {
  it('loads the authenticated avatar through the native media command', async () => {
    const fetchMedia = vi.fn(async () => ({ mediaType: 'image/png', base64Data: 'aW1hZ2U=', sizeBytes: 5 }));
    renderAvatar(fetchMedia);

    expect(await screen.findByAltText('OpenParrot User avatar')).toHaveAttribute('src', 'data:image/png;base64,aW1hZ2U=');
    expect(fetchMedia).toHaveBeenCalledWith('/api/users/me/avatar', 'user-avatar');
  });

  it('falls back to initials when no avatar exists', async () => {
    renderAvatar(async () => { throw new Error('Not found'); });

    expect(await screen.findByLabelText('OpenParrot User avatar')).toHaveTextContent('O');
    await waitFor(() => expect(screen.queryByRole('img')).not.toBeInTheDocument());
  });
});
