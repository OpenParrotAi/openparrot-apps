import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ChatUsageIndicator } from '../components/ChatUsageIndicator';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi } from '../lib/ipc';
import { queryKeys } from '../lib/query';
import type { ChatSessionUsage } from '../types';

const usage: ChatSessionUsage = {
  inputTokens: 1_000, outputTokens: 200, estimatedCost: 0.000123, usageRecordCount: 2,
  knownCostRecordCount: 1, reestimatedCostRecordCount: 1, unavailableCostRecordCount: 0,
  missingInputTokenRecordCount: 0, missingOutputTokenRecordCount: 0,
  firstActivityAt: '2026-10-09T10:00:00Z', lastActivityAt: '2026-10-10T10:00:00Z', usageRetentionDays: 90,
};

function renderUsage(getChatUsage = vi.fn(async () => usage), props: Partial<Parameters<typeof ChatUsageIndicator>[0]> = {}) {
  installApi(createMockApi({ getChatUsage }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const base = { agentId: 'agent', chatSessionId: 'chat', accountKey: 'account', usage: null, contextLabel: null,
    compressing: false, isActive: true, mobile: false, onCompress: vi.fn() };
  const element = (overrides: Partial<Parameters<typeof ChatUsageIndicator>[0]> = {}) => <MantineProvider><QueryClientProvider client={client}>
    <ChatUsageIndicator key={`${overrides.accountKey ?? base.accountKey}:${overrides.agentId ?? base.agentId}:${overrides.chatSessionId ?? base.chatSessionId}`} {...base} {...props} {...overrides} />
  </QueryClientProvider></MantineProvider>;
  const result = render(element());
  return { ...result, client, getChatUsage, element };
}

afterEach(() => { cleanup(); installApi(tauriApi); vi.useRealTimers(); });

describe('Chat usage', () => {
  it.each([false, true])('loads totals only when opened and supports closing (mobile=%s)', async (mobile) => {
    const { getChatUsage } = renderUsage(undefined, { mobile });
    expect(getChatUsage).not.toHaveBeenCalled();
    const trigger = screen.getByTestId('chat-context-usage');
    expect(within(trigger).getByText('—')).toBeInTheDocument();
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByText('1,200')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Chat usage' })).toBeInTheDocument();
    expect(document.getElementById(trigger.getAttribute('aria-controls')!)).toBeInTheDocument();
    expect(screen.getByText('$0.000123 (current prices)')).toBeInTheDocument();
    expect(screen.getByText(/Recorded period:/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Compress chat history' })).toBeDisabled();
    expect(getChatUsage).toHaveBeenCalledWith('agent', 'chat');
    fireEvent.click(screen.getByRole('button', { name: mobile ? 'Close chat usage' : 'Close' }));
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'));
    fireEvent.click(trigger);
    await waitFor(() => expect(getChatUsage).toHaveBeenCalledTimes(2));
  });

  it.each([
    [{ unavailableCostRecordCount: 2, knownCostRecordCount: 0, reestimatedCostRecordCount: 0 }, 'Not available'],
    [{ unavailableCostRecordCount: 1, reestimatedCostRecordCount: 0 }, '$0.000123 (partial)'],
    [{ estimatedCost: 0, reestimatedCostRecordCount: 0 }, '$0.00'],
  ] as const)('distinguishes cost gaps from known zero (%s)', async (fields, label) => {
    renderUsage(vi.fn(async () => ({ ...usage, ...fields, missingInputTokenRecordCount: 1 })));
    fireEvent.click(screen.getByTestId('chat-context-usage'));
    expect(await screen.findByText(label)).toBeInTheDocument();
    expect(screen.getByText(/Token totals are incomplete/)).toBeInTheDocument();
  });

  it.each([false, true])('closes with Escape (mobile=%s)', async (mobile) => {
    renderUsage(undefined, { mobile });
    const trigger = screen.getByTestId('chat-context-usage');
    trigger.focus();
    fireEvent.click(trigger);
    await screen.findByText('1,200');
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Chat usage' }), { key: 'Escape' });
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'));
  });

  it('shows an empty chat as zero with no retained records', async () => {
    renderUsage(vi.fn(async () => ({ ...usage, inputTokens: 0, outputTokens: 0, estimatedCost: 0,
      usageRecordCount: 0, firstActivityAt: null, lastActivityAt: null, reestimatedCostRecordCount: 0 })));
    fireEvent.click(screen.getByTestId('chat-context-usage'));
    expect(await screen.findByText('No retained usage records for this chat.')).toBeInTheDocument();
    expect(screen.getByText('$0.00')).toBeInTheDocument();
  });

  it('preserves cached totals on refresh failure and supports retry', async () => {
    const getChatUsage = vi.fn(async () => usage);
    const { client } = renderUsage(getChatUsage);
    fireEvent.click(screen.getByTestId('chat-context-usage'));
    await screen.findByText('1,200');
    getChatUsage.mockRejectedValueOnce({ status: 404, code: 'not_found', message: 'Missing endpoint' });
    await act(async () => { await client.invalidateQueries({ queryKey: queryKeys.chatUsage('agent', 'chat', 'account') }); });
    expect(await screen.findByText(/Previously loaded values/)).toBeInTheDocument();
    expect(screen.getByText('1,200')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry chat usage' }));
    await waitFor(() => expect(screen.queryByText('Chat usage unavailable')).not.toBeInTheDocument());
  });

  it('does not turn an unavailable backend into zero usage', async () => {
    renderUsage(vi.fn(async () => { throw { status: 404, code: 'not_found', message: 'Missing endpoint' }; }));
    fireEvent.click(screen.getByTestId('chat-context-usage'));
    expect(await screen.findByText(/Older backends may not support/)).toBeInTheDocument();
    expect(screen.queryByText('$0.00')).not.toBeInTheDocument();
  });

  it('leaves the info button usable while compression is running', async () => {
    renderUsage(undefined, { compressing: true });
    expect(screen.getByTestId('chat-context-usage')).toBeEnabled();
    fireEvent.click(screen.getByTestId('chat-context-usage'));
    await screen.findByText('1,200');
    expect(screen.getByRole('button', { name: 'Compressing chat history…' })).toBeDisabled();
  });

  it('closes on identity changes and does not reuse another chat or account cache', async () => {
    const { rerender, element, getChatUsage } = renderUsage();
    fireEvent.click(screen.getByTestId('chat-context-usage'));
    await screen.findByText('1,200');
    rerender(element({ chatSessionId: 'other-chat', accountKey: 'other-account' }));
    expect(screen.getByTestId('chat-context-usage')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('1,200')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('chat-context-usage'));
    await waitFor(() => expect(getChatUsage).toHaveBeenLastCalledWith('agent', 'other-chat'));
  });

  it('polls only while open and active', async () => {
    const { getChatUsage, rerender, element } = renderUsage();
    vi.useFakeTimers();
    fireEvent.click(screen.getByTestId('chat-context-usage'));
    await act(async () => { await vi.advanceTimersByTimeAsync(4_100); });
    expect(getChatUsage.mock.calls.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    const closedCalls = getChatUsage.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
    expect(getChatUsage).toHaveBeenCalledTimes(closedCalls);
    fireEvent.click(screen.getByTestId('chat-context-usage'));
    const activeCalls = getChatUsage.mock.calls.length;
    rerender(element({ isActive: false }));
    expect(screen.getByTestId('chat-context-usage')).toHaveAttribute('aria-expanded', 'false');
    await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
    expect(getChatUsage).toHaveBeenCalledTimes(activeCalls);
  });
});
