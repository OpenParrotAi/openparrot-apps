import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { StatisticsPage } from '../admin/StatisticsPage';
import {
  buildStatisticsHeatmap, pivotStatisticsTimeseries, resolveStatisticsHeatmapRange, resolveStatisticsRange,
  splitStatisticsRange, statisticsHeatmapLevel, formatStatisticsCost,
} from '../lib/statistics';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi } from '../lib/ipc';
import { theme } from '../theme';
import type { StatisticsProviderBudget, StatisticsRangeQuery, StatisticsTimeseriesQuery } from '../types';

const chartMocks = vi.hoisted(() => ({ bars: vi.fn(), line: vi.fn() }));
vi.mock('@mantine/charts', () => ({
  BarsList: (props: unknown) => { chartMocks.bars(props); return <div data-testid="cost-chart"/>; },
  LineChart: (props: unknown) => { chartMocks.line(props); return <div data-testid="usage-chart"/>; },
}));

const overview = {
  from: '2026-07-01T00:00:00Z', to: '2026-08-01T00:00:00Z', userCount: 1, agentCount: 2,
  taskTotal: 3, tasksByStatus: { Done: 2, InProgress: 1 }, jobCount: 0, jobsEnabled: 0, jobsDisabled: 0,
  runTotal: 4, runsByStatus: { Completed: 3, Failed: 1 }, inputTokens: 2_500_000, outputTokens: 320_000,
  estimatedCost: 4.2875, usageRecordCount: 12,
};

const providerRows = Array.from({ length: 9 }, (_, index) => ({
  provider: index % 2 ? 'Gemini' : 'OpenAI', model: index === 1 ? 'a-model-name-that-is-longer-than-thirty-characters' : `model-${index}`,
  inputTokens: 100_000 - index, outputTokens: 10_000, estimatedCost: index === 8 ? 0.004 : 9 - index,
  runCount: index + 1, recordCount: index + 1, lastActivityAt: '2026-08-01T10:00:00Z',
}));

const configuredBudget: StatisticsProviderBudget = {
  provider: 'OpenAI', monthlyMoneyCap: 10, spentMonthToDate: 12, remainingAmount: -2, capSource: 'Admin',
  monthlyTokenCap: 100_000, usedMonthToDateTokens: 110_000, remainingTokens: -10_000, tokenCapSource: 'Admin',
  billingSource: 'None', externalAvailableAmount: null, externalTotalGrantedAmount: null, liveFetchedAt: null, liveError: null,
  inputTokens: 100_000, outputTokens: 10_000, recordCount: 4, monthStartUtc: '2026-08-01T00:00:00Z',
};

function installStatisticsApi(overrides: Parameters<typeof createMockApi>[0] = {}) {
  const methods = {
    adminGetStatisticsOverview: vi.fn(async (range: StatisticsRangeQuery) => ({ ...overview, from: range.from, to: range.to })),
    adminGetStatisticsProviders: vi.fn(async () => providerRows),
    adminGetStatisticsAgents: vi.fn(async () => [{ agentId: 'agent-1', inputTokens: 2_000_000, outputTokens: 250_000, estimatedCost: 3.7, runCount: 3, recordCount: 8, lastActivityAt: '2026-08-01T10:00:00Z' }]),
    adminGetStatisticsUsers: vi.fn(async () => [{ userId: 'user-1', inputTokens: 2_500_000, outputTokens: 320_000, estimatedCost: 4.2875, runCount: 4, recordCount: 12, lastActivityAt: '2026-08-01T10:00:00Z' }]),
    adminGetStatisticsTimeseries: vi.fn(async (range: StatisticsTimeseriesQuery) => {
      void range;
      return [{ bucket: '2026-08-01T00:00:00Z', provider: 'OpenAI', inputTokens: 100_000, outputTokens: 10_000, estimatedCost: 1.2 }, { bucket: '2026-08-01T00:00:00Z', provider: 'Gemini', inputTokens: 50_000, outputTokens: 5_000, estimatedCost: 0.6 }];
    }),
    adminGetStatisticsBudgets: vi.fn(async () => [configuredBudget, { ...configuredBudget, provider: 'Google', monthlyMoneyCap: null, remainingAmount: null, monthlyTokenCap: null, remainingTokens: null, capSource: 'None' as const, tokenCapSource: 'None' as const }]),
    adminListUsers: vi.fn(async () => [{ userId: 'user-1', email: 'ada@example.test', displayName: 'Ada', role: 'Admin', disabled: false }]),
    adminListAgents: vi.fn(async () => [{ agentId: 'agent-1', displayName: 'Conrad' }]),
  };
  installApi(createMockApi({ ...methods, ...overrides }));
  return methods;
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<MemoryRouter><MantineProvider theme={theme} defaultColorScheme="dark"><QueryClientProvider client={client}><StatisticsPage/></QueryClientProvider></MantineProvider></MemoryRouter>);
}

afterEach(() => {
  cleanup();
  installApi(tauriApi);
  chartMocks.bars.mockReset();
  chartMocks.line.mockReset();
});

describe('StatisticsPage', () => {
  it('renders the complete dashboard, budget states, resolved names, and filtered charts', async () => {
    const methods = installStatisticsApi();
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Statistics' })).toBeInTheDocument();
    expect(await screen.findByText('2.5M / 320K')).toBeInTheDocument();
    expect(screen.getByText('Done: 2 · InProgress: 1')).toBeInTheDocument();
    expect(await screen.findByText('Over budget by $2.00')).toBeInTheDocument();
    expect(screen.getByText('Token budget over by 10,000')).toBeInTheDocument();
    expect(screen.getByText('no cap')).toBeInTheDocument();
    expect(screen.getByText('Conrad')).toBeInTheDocument();
    expect(screen.getByText('Ada')).toBeInTheDocument();
    expect(screen.getByTestId('usage-chart')).toBeInTheDocument();
    expect(screen.getByTestId('cost-chart')).toBeInTheDocument();

    const bars = chartMocks.bars.mock.calls.at(-1)?.[0] as { data: Array<{ name: string; value: number }>; valueFormatter(value: number): string };
    expect(bars.data).toHaveLength(7);
    expect(bars.data.map((row) => row.value)).toEqual([9, 8, 7, 6, 5, 4, 3]);
    expect(bars.data[1]?.name).toBe('a-model-name-that-is-longer-th...');
    expect(bars.valueFormatter(0.5558)).toBe('$0.5558');
    const line = chartMocks.line.mock.calls.at(-1)?.[0] as { series: Array<{ name: string; color: string }>; data: Array<Record<string, number | string>> };
    expect(line.series).toEqual(expect.arrayContaining([{ name: 'OpenAI', color: 'var(--mantine-color-parrot-text)' }, { name: 'Gemini', color: 'var(--mantine-color-teal-text)' }]));
    expect(line.data[0]).toEqual(expect.objectContaining({ OpenAI: 110_000, Gemini: 55_000 }));

    fireEvent.click(screen.getByRole('button', { name: 'Refresh statistics' }));
    await waitFor(() => expect(methods.adminGetStatisticsOverview).toHaveBeenCalledTimes(2));
    expect(methods.adminGetStatisticsBudgets).toHaveBeenCalledTimes(2);
    expect(methods.adminListUsers).toHaveBeenCalledTimes(2);
    expect(methods.adminListAgents).toHaveBeenCalledTimes(2);
  });

  it('distinguishes missing, partial, free and reestimated costs across tables, budgets and charts', async () => {
    const complete = { knownCostRecordCount: 0, reestimatedCostRecordCount: 1, unavailableCostRecordCount: 0 };
    const missing = { knownCostRecordCount: 0, reestimatedCostRecordCount: 0, unavailableCostRecordCount: 1 };
    const partial = { ...complete, unavailableCostRecordCount: 1 };
    const free = { knownCostRecordCount: 1, reestimatedCostRecordCount: 0, unavailableCostRecordCount: 0 };
    const base = providerRows[0]!;
    installStatisticsApi({
      adminGetStatisticsOverview: async () => ({ ...overview, estimatedCost: 0.205396, ...partial }),
      adminGetStatisticsProviders: async () => [
        { ...base, provider: 'OpenRouter', model: 'openai/gpt-6-luna', estimatedCost: 0.205396, ...complete },
        { ...base, model: 'unknown', estimatedCost: 0, ...missing },
        { ...base, model: 'free', estimatedCost: 0, ...free },
        { ...base, model: 'mixed', estimatedCost: 0.000001, ...partial },
      ],
      adminGetStatisticsAgents: async () => [{ agentId: 'agent-1', ...base, estimatedCost: 0, ...missing }],
      adminGetStatisticsUsers: async () => [{ userId: 'user-1', ...base, estimatedCost: 0.205396, ...partial }],
      adminGetStatisticsBudgets: async () => [{ ...configuredBudget, spentMonthToDate: 0, remainingAmount: 10, ...missing }],
    });
    renderPage();
    expect(await screen.findByText('Estimates at current model prices')).toBeInTheDocument();
    expect(screen.getByText('Some costs are unavailable')).toBeInTheDocument();
    expect(within(screen.getByText('openai/gpt-6-luna').closest('tr')!).getByText('$0.205396 (current prices)')).toBeInTheDocument();
    expect(within(screen.getByText('unknown').closest('tr')!).getByText('Not available')).toBeInTheDocument();
    expect(within(screen.getByText('free').closest('tr')!).getByText('$0.00')).toBeInTheDocument();
    expect(within(screen.getByText('mixed').closest('tr')!).getByText('$0.000001 (partial, current prices)')).toBeInTheDocument();
    expect(within(screen.getByText('Conrad').closest('tr')!).getByText('Not available')).toBeInTheDocument();
    expect(within(screen.getByText('Ada').closest('tr')!).getByText('$0.205396 (partial, current prices)')).toBeInTheDocument();
    expect(screen.getByText('Spent Not available of $10.00')).toBeInTheDocument();
    expect(screen.queryByText('$10.00 left')).not.toBeInTheDocument();
    expect(screen.getByText('cost incomplete')).toBeInTheDocument();
    const bars = chartMocks.bars.mock.calls.at(-1)?.[0] as { data: Array<{ name: string; value: number }> };
    expect(bars.data.map((row) => row.value)).toEqual([0.205396, 0.000001]);
    expect(bars.data[1]!.name).toContain('partial');
  });

  it('marks unknown calendar costs without showing zero intensity as a measured cost', async () => {
    const now = new Date();
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1)).toISOString();
    installStatisticsApi({ adminGetStatisticsTimeseries: async (range) => date >= range.from && date < range.to ? [{
      bucket: date, provider: 'OpenRouter', inputTokens: 100, outputTokens: 0, estimatedCost: 0,
      knownCostRecordCount: 0, reestimatedCostRecordCount: 0, unavailableCostRecordCount: 1,
    }] : [] });
    const { container } = renderPage();
    await screen.findByRole('heading', { name: 'Token spending' });
    fireEvent.click(screen.getByRole('radio', { name: 'Cost' }));
    const cell = container.querySelector(`[data-date="${date.slice(0, 10)}"]`);
    expect(cell).toHaveAttribute('aria-label', expect.stringContaining('Not available'));
    expect(cell).toHaveAttribute('data-cost-status', 'unavailable');
    expect(cell).not.toHaveAttribute('data-level');
  });

  it('uses 30 days by default and changes the timeseries bucket with the selected range', async () => {
    const methods = installStatisticsApi();
    renderPage();
    await screen.findByText('Ada');
    const initialRange = methods.adminGetStatisticsOverview.mock.calls[0]?.[0];
    expect(new Date(initialRange!.to).getTime() - new Date(initialRange!.from).getTime()).toBe(30 * 86_400_000);
    expect(methods.adminGetStatisticsTimeseries).toHaveBeenLastCalledWith(expect.objectContaining({ bucket: 'day' }));
    const heatmapCalls = methods.adminGetStatisticsTimeseries.mock.calls.filter(([query]) => query.bucket === 'day' && (query.from !== initialRange?.from || query.to !== initialRange?.to));
    expect(heatmapCalls).toHaveLength(13);
    expect(heatmapCalls.every(([query]) => new Date(query.to).getTime() - new Date(query.from).getTime() <= 30 * 86_400_000)).toBe(true);

    fireEvent.click(screen.getByText('Last 24h'));
    await waitFor(() => expect(methods.adminGetStatisticsTimeseries).toHaveBeenLastCalledWith(expect.objectContaining({ bucket: 'hour' })));
    const hourlyRange = methods.adminGetStatisticsOverview.mock.calls.at(-1)?.[0];
    expect(new Date(hourlyRange!.to).getTime() - new Date(hourlyRange!.from).getTime()).toBe(86_400_000);
    expect(methods.adminGetStatisticsTimeseries.mock.calls.filter(([query]) => query.bucket === 'day' && (query.from !== initialRange?.from || query.to !== initialRange?.to))).toHaveLength(13);
  });

  it('requests the full 90-day range and renders its sparse usage rows', async () => {
    const statisticsUsers = vi.fn(async (range: StatisticsRangeQuery) => [{
      userId: 'sparse-user',
      inputTokens: 120,
      outputTokens: 30,
      estimatedCost: 0.001,
      runCount: 1,
      recordCount: 1,
      lastActivityAt: new Date(new Date(range.to).getTime() - 75 * 86_400_000).toISOString(),
    }]);
    installStatisticsApi({
      adminGetStatisticsUsers: statisticsUsers,
      adminListUsers: async () => [{ userId: 'sparse-user', email: 'sparse@example.test', displayName: 'Sparse User', role: 'User', disabled: false }],
    });
    renderPage();
    await screen.findByText('Sparse User');

    fireEvent.click(screen.getByText('90 days'));

    await waitFor(() => expect(statisticsUsers).toHaveBeenCalledTimes(2));
    const selectedRange = statisticsUsers.mock.calls.at(-1)?.[0];
    expect(new Date(selectedRange!.to).getTime() - new Date(selectedRange!.from).getTime()).toBe(90 * 86_400_000);
    expect(await screen.findByText('Sparse User')).toBeInTheDocument();
    expect(screen.queryByText('Some statistics could not be loaded')).not.toBeInTheDocument();
  });

  it.each([['1 year', 365], ['2 years', 730]] as const)('loads %s consistently across the dashboard', async (label, days) => {
    const methods = installStatisticsApi();
    renderPage();
    await screen.findByText('Ada');
    fireEvent.click(screen.getByText(label));
    await waitFor(() => expect(methods.adminGetStatisticsOverview).toHaveBeenCalledTimes(2));
    const range = methods.adminGetStatisticsOverview.mock.calls.at(-1)![0];
    expect(new Date(range.to).getTime() - new Date(range.from).getTime()).toBe(days * 86_400_000);
    for (const method of [methods.adminGetStatisticsProviders, methods.adminGetStatisticsAgents, methods.adminGetStatisticsUsers]) {
      expect(method).toHaveBeenLastCalledWith(range);
    }
    expect(methods.adminGetStatisticsTimeseries).toHaveBeenLastCalledWith({ ...range, bucket: 'day' });
    expect(await screen.findByText('Tasks in selected range')).toBeInTheDocument();
    expect(screen.getByText('Daily deployment-wide usage across the last 53 weeks.')).toBeInTheDocument();
  });

  it('shows a backend range error for two years without presenting it as empty usage', async () => {
    installStatisticsApi({ adminGetStatisticsOverview: async (range) => {
      if (new Date(range.to).getTime() - new Date(range.from).getTime() > 90 * 86_400_000) {
        throw new Error('Statistics ranges may not exceed 90 days.');
      }
      return { ...overview, ...range };
    } });
    renderPage();
    await screen.findByText('Ada');
    fireEvent.click(screen.getByText('2 years'));
    expect(await screen.findByText('Some statistics could not be loaded')).toBeInTheDocument();
    expect(screen.getByText('Something went wrong. Please try again.')).toBeInTheDocument();
  });

  it('renders token intensity by default and switches the calendar to cost intensity', async () => {
    const now = new Date();
    const highTokenDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 2)).toISOString();
    const highCostDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 3)).toISOString();
    installStatisticsApi({
      adminGetStatisticsTimeseries: async (range) => [
        { bucket: highTokenDate, provider: 'OpenAI', inputTokens: 900, outputTokens: 100, estimatedCost: 1 },
        { bucket: highCostDate, provider: 'Gemini', inputTokens: 9, outputTokens: 1, estimatedCost: 100 },
      ].filter((point) => point.bucket >= range.from && point.bucket < range.to),
    });
    const { container } = renderPage();

    expect(await screen.findByRole('heading', { name: 'Token spending' })).toBeInTheDocument();
    expect(screen.getByRole('grid', { name: 'Token spending calendar' })).toBeInTheDocument();
    const highTokenCell = container.querySelector(`[data-date="${highTokenDate.slice(0, 10)}"]`);
    const highCostCell = container.querySelector(`[data-date="${highCostDate.slice(0, 10)}"]`);
    expect(highTokenCell).toHaveAttribute('data-level', '4');
    expect(highCostCell).toHaveAttribute('data-level', '2');
    expect(highTokenCell).toHaveAttribute('aria-label', expect.stringContaining('1,000 tokens'));

    fireEvent.click(screen.getByRole('radio', { name: 'Cost' }));
    expect(highTokenCell).toHaveAttribute('data-level', '1');
    expect(highCostCell).toHaveAttribute('data-level', '4');
  });

  it('keeps successful sections visible during partial failures and links empty budgets to provider settings', async () => {
    installStatisticsApi({
      adminGetStatisticsProviders: async () => { throw new Error('Provider statistics unavailable'); },
      adminGetStatisticsBudgets: async () => [],
    });
    renderPage();

    expect(await screen.findByText('Some statistics could not be loaded')).toBeInTheDocument();
    expect(screen.getByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(screen.getByText('Active users')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Open provider settings' })).toHaveAttribute('href', '/settings/providers');
    expect(screen.getByText('No usage recorded for this range.')).toBeInTheDocument();
  });
});

describe('statistics helpers', () => {
  it('formats legacy, zero and sub-cent amounts and merges cost coverage by day', () => {
    expect(formatStatisticsCost(0, {})).toBe('$0.00');
    expect(formatStatisticsCost(0.205396, {})).toBe('$0.205396');
    expect(formatStatisticsCost(0.000001, {})).toBe('$0.000001');
    const heatmap = buildStatisticsHeatmap([
      { bucket: '2026-09-07T00:00:00Z', provider: 'OpenRouter', inputTokens: 1, outputTokens: 1, estimatedCost: 0.1, reestimatedCostRecordCount: 1, unavailableCostRecordCount: 0, knownCostRecordCount: 0 },
      { bucket: '2026-09-07T00:00:00Z', provider: 'Other', inputTokens: 1, outputTokens: 1, estimatedCost: 0, unavailableCostRecordCount: 1, knownCostRecordCount: 0, reestimatedCostRecordCount: 0 },
    ], new Date('2026-09-08T12:00:00Z'));
    const day = heatmap.weeks.flatMap((week) => week.days).find((day) => day.date === '2026-09-07')!;
    expect(formatStatisticsCost(day.estimatedCost, day)).toBe('$0.10 (partial, current prices)');
  });

  it('resolves stable range boundaries and aggregates provider points by bucket', () => {
    expect(resolveStatisticsRange('7d', new Date('2026-08-09T12:00:00Z'))).toEqual({ from: '2026-08-02T12:00:00.000Z', to: '2026-08-09T12:00:00.000Z', bucket: 'day' });
    const pivot = pivotStatisticsTimeseries([
      { bucket: '2026-08-09T00:00:00Z', provider: 'OpenAI', inputTokens: 10, outputTokens: 2, estimatedCost: 0 },
      { bucket: '2026-08-09T00:00:00Z', provider: 'OpenAI', inputTokens: 5, outputTokens: 1, estimatedCost: 0 },
    ]);
    expect(pivot.providers).toEqual(['OpenAI']);
    expect(pivot.rows[0]?.OpenAI).toBe(18);
  });

  it('builds a Sunday-aligned 53-week UTC calendar and aggregates providers per day', () => {
    const now = new Date('2026-09-08T12:34:56Z');
    expect(resolveStatisticsHeatmapRange(now)).toEqual({ from: '2025-09-07T00:00:00.000Z', to: now.toISOString() });
    const heatmap = buildStatisticsHeatmap([
      { bucket: '2026-09-07T00:00:00Z', provider: 'OpenAI', inputTokens: 10, outputTokens: 2, estimatedCost: 0.25 },
      { bucket: '2026-09-07T18:00:00-04:00', provider: 'Gemini', inputTokens: 5, outputTokens: 1, estimatedCost: 0.75 },
    ], now);

    expect(heatmap.weeks).toHaveLength(53);
    expect(heatmap.weeks[0]).toMatchObject({ start: '2025-09-07', monthLabel: 'Sep' });
    expect(heatmap.weeks.at(-1)?.days).toHaveLength(7);
    expect(heatmap.weeks.at(-1)?.days.filter((day) => day.future).map((day) => day.date)).toEqual([
      '2026-09-09', '2026-09-10', '2026-09-11', '2026-09-12',
    ]);
    expect(heatmap.weeks.at(-1)?.days[1]).toMatchObject({
      date: '2026-09-07', inputTokens: 15, outputTokens: 3, totalTokens: 18, estimatedCost: 1,
    });
    expect(heatmap).toMatchObject({ hasUsage: true, maxTokens: 18, maxCost: 1 });
  });

  it('splits the calendar range into contiguous requests below the backend limit', () => {
    const range = resolveStatisticsHeatmapRange(new Date('2026-09-08T12:34:56Z'));
    const chunks = splitStatisticsRange(range);

    expect(chunks).toHaveLength(13);
    expect(chunks[0]?.from).toBe(range.from);
    expect(chunks.at(-1)?.to).toBe(range.to);
    expect(chunks.every((chunk) => new Date(chunk.to).getTime() - new Date(chunk.from).getTime() <= 30 * 86_400_000)).toBe(true);
    expect(chunks.slice(1).every((chunk, index) => chunk.from === chunks[index]?.to)).toBe(true);
  });

  it('assigns stable logarithmic intensity levels for empty, uniform, and skewed values', () => {
    expect(statisticsHeatmapLevel(0, 100)).toBe(0);
    expect(statisticsHeatmapLevel(100, 100)).toBe(4);
    expect(statisticsHeatmapLevel(1, 100)).toBe(1);
    expect(statisticsHeatmapLevel(10, 100)).toBe(3);
    expect(statisticsHeatmapLevel(Number.NaN, 100)).toBe(0);
  });
});
