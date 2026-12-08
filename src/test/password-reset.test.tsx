import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { AuthProvider } from '../auth/AuthContext';
import { LoginPage } from '../auth/LoginPage';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi } from '../lib/ipc';
import { theme } from '../theme';

afterEach(() => { cleanup(); installApi(tauriApi); });

describe('password reset', () => {
  const initializeSession = async () => ({
    authenticated: false,
    initializing: false,
    storage: { kind: 'memoryOnly' as const, persistent: false },
    loginHint: { baseUrl: 'https://openparrot.test', email: 'alice@example.test' },
    legacyImportSupported: false,
  });

  it('requests reset instructions for the configured service and account', async () => {
    const requestPasswordReset = vi.fn(async () => 'Password reset instructions have been sent.');
    installApi(createMockApi({
      initializeSession,
      requestPasswordReset,
    }));

    render(<MantineProvider theme={theme} defaultColorScheme="dark"><AuthProvider><LoginPage /></AuthProvider></MantineProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Forgot your password?' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Send reset instructions' }));

    await waitFor(() => expect(requestPasswordReset).toHaveBeenCalledWith({
      baseUrl: 'https://openparrot.test',
      email: 'alice@example.test',
    }));
    expect(await screen.findByText('Password reset instructions have been sent.')).toBeInTheDocument();
  });

  it('redeems an emailed reset token manually', async () => {
    const redeemPasswordReset = vi.fn(async () => undefined);
    installApi(createMockApi({ initializeSession, redeemPasswordReset }));

    render(<MantineProvider theme={theme} defaultColorScheme="dark"><AuthProvider><LoginPage /></AuthProvider></MantineProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Enter reset token' }));

    await screen.findByRole('dialog');
    fireEvent.change(await screen.findByLabelText(/^Reset token/), { target: { value: 'reset-token-1' } });
    fireEvent.change(screen.getByLabelText(/^New password/), { target: { value: 'new-password-123' } });
    fireEvent.change(screen.getByLabelText(/^Confirm new password/), { target: { value: 'new-password-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));

    await waitFor(() => expect(redeemPasswordReset).toHaveBeenCalledWith({
      baseUrl: 'https://openparrot.test',
      token: 'reset-token-1',
      newPassword: 'new-password-123',
    }));
    expect(await screen.findByText('Password reset. Sign in with your new password.')).toBeInTheDocument();
  });

  it('caps reset credentials at the server limits', async () => {
    const redeemPasswordReset = vi.fn(async () => undefined);
    installApi(createMockApi({ initializeSession, redeemPasswordReset }));
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><AuthProvider><LoginPage /></AuthProvider></MantineProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Enter reset token' }));
    await screen.findByRole('dialog');
    expect(await screen.findByLabelText(/^Reset token/)).toHaveAttribute('maxlength', '256');
    expect(screen.getByLabelText(/^New password/)).toHaveAttribute('maxlength', '256');
    expect(screen.getByLabelText(/^Confirm new password/)).toHaveAttribute('maxlength', '256');
    expect(redeemPasswordReset).not.toHaveBeenCalled();
  });
});
