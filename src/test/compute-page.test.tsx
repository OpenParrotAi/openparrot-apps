import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ComputePage, MetricTooltip } from '../admin/ComputePage';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi } from '../lib/ipc';
import { theme } from '../theme';
import { getLocalization, setLocalization } from '../localization/store';

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  LineChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>, CartesianGrid: () => null,
  Legend: () => null,
  Line: ({ dataKey, stroke, strokeDasharray }: { dataKey: string; stroke: string; strokeDasharray?: string }) =>
    <span data-testid={`series-${dataKey}`} data-stroke={stroke} data-dash={strokeDasharray} />,
  Tooltip: () => null, XAxis: () => null, YAxis: () => null,
}));

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<MemoryRouter><MantineProvider theme={theme}><QueryClientProvider client={client}><ComputePage/></QueryClientProvider></MantineProvider></MemoryRouter>);
}

afterEach(() => { cleanup(); installApi(tauriApi); setLocalization({ ...getLocalization(), language: 'en' }); });

describe('ComputePage', () => {
  it('shows stale and partial state, correlated activity, and acknowledges alerts', async () => {
    const overview = vi.fn(async () => ({ lastCollectedAt: '2026-08-16T10:00:00Z', stale: true, collectionIntervalSeconds: 60,
      stack: { cpuPercent: 50, cpuCores: 2, memoryUsedBytes: 4_000, memoryTotalBytes: 8_000, memoryPercent: 50, networkReceiveBytesPerSecond: 20, networkTransmitBytesPerSecond: 10, blockReadBytesPerSecond: 4, blockWriteBytesPerSecond: 2 },
      services: [{ serviceKey: 'openparrotai-route', instanceId: 'one', containerId: null, state: 'missing', health: null, cpuPercent: null, cpuCores: null, memoryUsedBytes: null, memoryLimitBytes: null, memoryPercent: null, pids: null, networkReceiveBytesPerSecond: null, networkTransmitBytesPerSecond: null, blockReadBytesPerSecond: null, blockWriteBytesPerSecond: null, restartCount: 0, startedAt: null, collectedAt: '2026-08-16T10:00:00Z', error: 'Expected service was not discovered.' }],
      filesystems: [{ filesystemKey: 'docker-root', displayName: 'Docker backing filesystem', totalBytes: 100, availableBytes: 25, usedBytes: 75, usedPercent: 75, collectedAt: '2026-08-16T10:00:00Z', error: null }], activeRunCount: 1, activeAlertCount: 1 }));
    const acknowledge = vi.fn(async (eventId: string) => { void eventId; return {}; });
    installApi(createMockApi({ adminGetComputeOverview: overview, adminGetComputeTimeseries: async () => [],
      adminGetComputeActivity: async () => ({ items: [{ runId: 'run-1', userId: 'user-1', agentId: 'agent-1', channel: 'App', status: 'Running', startedAt: '2026-08-16T09:59:00Z', completedAt: null, correlationId: null, jobId: null }], nextCursor: null }),
      adminListUsers: async () => [{ userId: 'user-1', email: 'ada@example.test', displayName: 'Ada Lovelace', role: 'Admin', disabled: false }],
      adminListAgents: async () => [{ agentId: 'agent-1', displayName: 'Conrad' }],
      adminListComputeAlerts: async () => ({ items: [{ eventId: 'event-1', alertKey: 'service:route:health', targetKind: 'service', targetId: 'route', metric: 'health', severity: 'Critical', transition: 'Opened', value: 100, threshold: 1, title: 'Route health alert', message: 'Route is missing.', occurredAt: '2026-08-16T10:00:00Z', acknowledgedAt: null }], unacknowledgedCount: 1, nextCursor: null }),
      adminAcknowledgeComputeAlert: acknowledge }));
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Monitoring' })).toBeInTheDocument();
    expect(screen.getByTestId('series-cpu')).toHaveAttribute('data-stroke', 'var(--op-accent-text)');
    expect(screen.getAllByTestId('series-activity')[0]).toHaveAttribute('data-stroke', expect.stringContaining('var(--op-accent-text)'));
    expect(screen.getAllByTestId('series-activity')[0]).toHaveAttribute('data-dash', '5 3');
    expect(await screen.findByText('Collector data is stale')).toBeInTheDocument();
    expect(screen.getByText('Partial sample')).toBeInTheDocument();
    expect(await screen.findByText('run-1')).toBeInTheDocument();
    expect((await screen.findAllByText('Ada Lovelace')).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('user-1')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'User' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Agent' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Channel' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Run' })).toHaveAttribute('placeholder', 'Filter by run ID');
    fireEvent.click(await screen.findByRole('button', { name: 'Acknowledge Route health alert' }));
    await waitFor(() => expect(acknowledge.mock.calls[0]?.[0]).toBe('event-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh monitoring data' }));
    await waitFor(() => expect(overview).toHaveBeenCalledTimes(2));
    act(() => setLocalization({ ...getLocalization(), language: 'de' }));
    expect(screen.getByRole('heading', { name: 'Monitoring' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Monitoring-Daten aktualisieren' })).toBeInTheDocument();
  });

  it('hides acknowledged alert history until requested', async () => {
    installApi(createMockApi({
      adminGetComputeOverview: async () => ({ lastCollectedAt: '2026-08-16T10:00:00Z', stale: false, collectionIntervalSeconds: 60, stack: null, services: [], filesystems: [], activeRunCount: 0, activeAlertCount: 0 }),
      adminGetComputeTimeseries: async () => [],
      adminGetComputeActivity: async () => ({ items: [], nextCursor: null }),
      adminListComputeAlerts: async () => ({ items: [{ eventId: 'event-acknowledged', alertKey: 'deployment:stack:collector', targetKind: 'deployment', targetId: 'stack', metric: 'collector', severity: 'Critical', transition: 'Opened', value: 181, threshold: 180, title: 'Stack collector is stale', message: 'No compute sample was received for 181 seconds (stale after 180 seconds).', occurredAt: '2026-08-16T10:00:00Z', acknowledgedAt: '2026-08-16T10:01:00Z' }], unacknowledgedCount: 0, nextCursor: null }),
    }));
    renderPage();

    expect(await screen.findByText(/No unacknowledged alerts/)).toBeInTheDocument();
    expect(screen.queryByText('collector on stack')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: 'Show acknowledged' }));
    expect(await screen.findByText('collector on stack')).toBeInTheDocument();
    expect(screen.getByText('Acknowledged')).toBeInTheDocument();
  });

  it('renders chart values on a dark green tooltip card', () => {
    render(<MantineProvider theme={theme}><MetricTooltip active label="18:10" unit="B/s" payload={[
      { name: 'Active runs', value: 57, color: '#f59f00' },
      { name: 'Block I/O', value: 449.7, color: '#62d6a7' },
    ]}/></MantineProvider>);

    expect(screen.getByTestId('compute-chart-tooltip')).toHaveClass('compute-chart-tooltip');
    expect(screen.getByText('Active runs: 57')).toBeInTheDocument();
    expect(screen.getByText(/Block I\/O: 0\.4 kB\/s/)).toBeInTheDocument();
  });

  it('formats all byte values using kB, MB, or GB', () => {
    render(<MantineProvider theme={theme}><MetricTooltip active label="18:10" unit="B/s" payload={[
      { name: 'Small', value: 800 },
      { name: 'Medium', value: 2_500_000 },
      { name: 'Large', value: 3_000_000_000 },
    ]}/></MantineProvider>);

    expect(screen.getByText('Small: 0.8 kB/s')).toBeInTheDocument();
    expect(screen.getByText('Medium: 2.5 MB/s')).toBeInTheDocument();
    expect(screen.getByText('Large: 3 GB/s')).toBeInTheDocument();
  });
});
