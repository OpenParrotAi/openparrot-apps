import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { PageErrorBoundary } from '../components/PageErrorBoundary';
import { theme } from '../theme';

afterEach(cleanup);

describe('PageErrorBoundary', () => {
  it('contains a user-page render failure inside the page content', () => {
    const renderError = new Error('bad folder options');
    const onCaughtError = vi.fn();
    const Broken = () => {
      throw renderError;
    };

    render(
      <MantineProvider theme={theme} defaultColorScheme="dark">
        <nav>Persistent navigation</nav>
        <PageErrorBoundary><Broken /></PageErrorBoundary>
      </MantineProvider>,
      { onCaughtError },
    );

    expect(onCaughtError).toHaveBeenCalledTimes(1);
    expect(onCaughtError.mock.calls[0]?.[0]).toBe(renderError);
    expect(screen.getByText('Persistent navigation')).toBeInTheDocument();
    expect(screen.getByText('Couldn’t open this page')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
