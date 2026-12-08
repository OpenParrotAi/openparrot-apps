import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AppEnvironmentProvider, desktopPreviewEnvironment, useAppEnvironment, type AppEnvironment } from '../lib/environment';
import { installApi } from '../lib/ipc';
import { createMockApi, desktopPreviewMockApi } from '../lib/mockApi';

function EnvironmentProbe() {
  const { environment, loading } = useAppEnvironment();
  if (loading || !environment) return <div>loading</div>;
  return <div>{environment.surface}:{environment.os}:{String(environment.capabilities.admin)}</div>;
}

afterEach(() => {
  cleanup();
  installApi(desktopPreviewMockApi);
  Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
});

describe('AppEnvironmentProvider', () => {
  it('uses a desktop environment for browser previews', async () => {
    render(<AppEnvironmentProvider><EnvironmentProbe /></AppEnvironmentProvider>);
    expect(fireEvent.contextMenu(await screen.findByText('desktop:unknown:true'))).toBe(true);
  });

  it('suppresses the native desktop context menu and leaves primary clicks working', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true });
    installApi(createMockApi({ appEnvironment: async () => ({ ...desktopPreviewEnvironment, os: 'macos' }) }));
    const clicks: boolean[] = [];
    const { unmount } = render(<AppEnvironmentProvider><EnvironmentProbe /><button type="button" onClick={() => clicks.push(true)}>Open</button></AppEnvironmentProvider>);
    await waitFor(() => {
      expect(screen.getByText('desktop:macos:true')).toBeInTheDocument();
      expect(document.body).toHaveAttribute('data-app-surface', 'desktop');
    });
    const button = screen.getByRole('button', { name: 'Open' });
    expect(fireEvent.contextMenu(button)).toBe(false);
    fireEvent.click(button);
    expect(clicks).toEqual([true]);
    unmount();
    expect(fireEvent.contextMenu(document.body)).toBe(true);
  });

  it('uses the native command result instead of viewport inference', async () => {
    const mobile: AppEnvironment = {
      ...desktopPreviewEnvironment,
      surface: 'mobile',
      os: 'ios',
      capabilities: { ...desktopPreviewEnvironment.capabilities, admin: false, windowState: false },
    };
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true });
    installApi(createMockApi({ appEnvironment: async () => mobile }));

    render(<AppEnvironmentProvider><EnvironmentProbe /></AppEnvironmentProvider>);

    await waitFor(() => {
      expect(screen.getByText('mobile:ios:false')).toBeInTheDocument();
      expect(document.documentElement).toHaveAttribute('data-app-surface', 'mobile');
      expect(document.body).toHaveAttribute('data-app-surface', 'mobile');
    });
    expect(fireEvent.contextMenu(document.body)).toBe(true);
  });
});
