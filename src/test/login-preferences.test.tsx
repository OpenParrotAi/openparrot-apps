import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { AuthProvider } from '../auth/AuthContext';
import { LoginPage } from '../auth/LoginPage';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi } from '../lib/ipc';
import { theme } from '../theme';
import type { SessionSummary } from '../types';

afterEach(() => { cleanup(); installApi(tauriApi); });

describe('remembered login preferences', () => {
  it('hydrates URL and email after asynchronous native initialization', async () => {
    let resolve!: (summary: SessionSummary) => void;
    installApi(createMockApi({ initializeSession: () => new Promise((done) => { resolve = done; }) }));
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><AuthProvider><LoginPage /></AuthProvider></MantineProvider>);
    expect(screen.getByText('Securing your session…')).toBeInTheDocument();
    await act(async () => resolve({
      authenticated: false,
      initializing: false,
      storage: { kind: 'memoryOnly', persistent: false },
      loginHint: { baseUrl: 'https://remembered.openparrot.test', email: 'remembered@example.test' },
      legacyImportSupported: false,
    }));
    expect(await screen.findByLabelText(/Service URL/)).toHaveValue('https://remembered.openparrot.test');
    expect(screen.getByLabelText(/Email/)).toHaveValue('remembered@example.test');
  });
});
