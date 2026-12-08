import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { IconRefresh } from '@tabler/icons-react';
import { IconAction } from '../components/IconAction';
import { theme } from '../theme';

afterEach(cleanup);

describe('IconAction', () => {
  it('keeps an accessible name and shows its label on hover and focus', async () => {
    const onClick = vi.fn();
    render(<MantineProvider theme={theme} env="test"><IconAction label="Refresh data" onClick={onClick}><IconRefresh /></IconAction></MantineProvider>);

    const button = screen.getByRole('button', { name: 'Refresh data' });
    expect(button).toHaveTextContent('');
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();

    fireEvent.mouseEnter(button.parentElement!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Refresh data');
    fireEvent.mouseLeave(button.parentElement!);
    fireEvent.focus(button);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Refresh data');
  });

  it('keeps disabled and loading actions tooltip targets', async () => {
    const { rerender } = render(<MantineProvider theme={theme} env="test"><IconAction label="Disabled action" disabled><IconRefresh /></IconAction></MantineProvider>);
    const disabled = screen.getByRole('button', { name: 'Disabled action' });
    expect(disabled).toBeDisabled();
    fireEvent.mouseEnter(disabled.parentElement!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Disabled action');

    rerender(<MantineProvider theme={theme} env="test"><IconAction label="Loading action" loading><IconRefresh /></IconAction></MantineProvider>);
    expect(screen.getByRole('button', { name: 'Loading action' }).parentElement).toBeInstanceOf(HTMLSpanElement);
  });
});
