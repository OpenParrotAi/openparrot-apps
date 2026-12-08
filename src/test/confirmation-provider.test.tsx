import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider, Button, Text } from '@mantine/core';
import { ConfirmationProvider, useConfirmation } from '../components/ConfirmationProvider';
import { theme } from '../theme';

afterEach(cleanup);

function Harness({ action }: { action: () => void }) {
  const confirm = useConfirmation();
  const [result, setResult] = useState('waiting');
  return <>
    <Button onClick={async () => {
      if (await confirm({ title: 'Delete record?', message: 'This cannot be undone.' })) {
        action();
        setResult('confirmed');
      } else setResult('cancelled');
    }}>Request delete</Button>
    <Text>{result}</Text>
  </>;
}

function ImpactHarness({ failed = false }: { failed?: boolean }) {
  const confirm = useConfirmation();
  return <Button onClick={() => void confirm({
    title: 'Delete workflow?',
    message: 'This cannot be undone.',
    impactError: failed,
    impact: failed ? undefined : {
      resourceType: 'workflow',
      resourceId: 'workflow-1',
      references: [{ kind: 'scheduledJobWorkflow', resourceId: 'job-1', displayName: 'Morning briefing', parentDisplayName: 'Researcher' }],
      hiddenReferenceCount: 2,
      totalReferenceCount: 3,
    },
    impactConsequence: 'Referenced jobs will no longer run this workflow.',
  })}>Request impact delete</Button>;
}

const renderHarness = (action: () => void) => render(
  <MantineProvider theme={theme} defaultColorScheme="dark">
    <ConfirmationProvider><Harness action={action} /></ConfirmationProvider>
  </MantineProvider>,
);

describe('ConfirmationProvider', () => {
  it('does not run a persistent action before explicit confirmation', async () => {
    const action = vi.fn();
    renderHarness(action);
    fireEvent.click(screen.getByRole('button', { name: 'Request delete' }));
    expect(action).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(action).toHaveBeenCalledOnce());
    expect(await screen.findByText('confirmed')).toBeInTheDocument();
  });

  it('cancels without side effects', async () => {
    const action = vi.fn();
    renderHarness(action);
    fireEvent.click(screen.getByRole('button', { name: 'Request delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(action).not.toHaveBeenCalled();
    expect(await screen.findByText('cancelled')).toBeInTheDocument();
  });

  it('does not dismiss when the modal backdrop is clicked', async () => {
    const action = vi.fn();
    renderHarness(action);
    fireEvent.click(screen.getByRole('button', { name: 'Request delete' }));
    expect(await screen.findByRole('dialog', { name: 'Delete record?' })).toBeInTheDocument();

    fireEvent.click(document.querySelector('.mantine-Modal-overlay')!);

    expect(screen.getByRole('dialog', { name: 'Delete record?' })).toBeInTheDocument();
    expect(screen.getByText('waiting')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('cancelled')).toBeInTheDocument();
  });

  it('shows visible and hidden live references with their consequence', async () => {
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><ConfirmationProvider><ImpactHarness /></ConfirmationProvider></MantineProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Request impact delete' }));

    expect(await screen.findByText('Referenced by 3 live configurations')).toBeInTheDocument();
    expect(screen.getByText('• Morning briefing (Researcher)')).toBeInTheDocument();
    expect(screen.getByText('2 additional references cannot be shown.')).toBeInTheDocument();
    expect(screen.getByText('Referenced jobs will no longer run this workflow.')).toBeInTheDocument();
  });

  it('allows confirmation when the reference check failed', async () => {
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><ConfirmationProvider><ImpactHarness failed /></ConfirmationProvider></MantineProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Request impact delete' }));

    expect(await screen.findByText('References could not be checked')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled();
  });
});
