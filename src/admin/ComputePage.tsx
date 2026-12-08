import { computeAlertText } from '../localization/systemMessages';
import { enumLabel } from '../localization/translate';
import { localizedNumberFormat as localizeLocalizedNumberFormat, formatDateTime as localizeFormatDateTime, formatDateLabel as localizeFormatDateLabel, formatNumber as localizeFormatNumber } from '../localization/format';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { BackendAction } from '../components/BackendAction';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Card, Group, SegmentedControl, Select, SimpleGrid, Stack, Switch, Table, Text, TextInput } from '@mantine/core';
import { notifications } from '../lib/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconAlertTriangle, IconCheck, IconRefresh } from '@tabler/icons-react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../lib/ipc';
import { asList, errorOf, type AdminUser, type Agent, type ComputeActivityInterval, type ComputeServiceSnapshot, type ComputeTimeseriesPoint } from '../types';
import { IconAction } from '../components/IconAction';
import { AdminPageHeader } from './AdminPage';

type Range = '1h' | '6h' | '24h' | '48h';
const rangeHours: Record<Range, number> = { '1h': 1, '6h': 6, '24h': 24, '48h': 48 };
const bytes = (value: number | null | undefined) => {
  if (value == null) return '—';
  const unit: readonly [string, number] = Math.abs(value) >= 1_000_000_000 ? ['GB', 1_000_000_000] : Math.abs(value) >= 1_000_000 ? ['MB', 1_000_000] : ['kB', 1_000];
  const amount = value / unit[1];
  return `${localizeLocalizedNumberFormat({ maximumFractionDigits: 1 }).format(amount)} ${unit[0]}`;
};
const rate = (value: number | null | undefined) => value == null ? '—' : `${bytes(value)}/s`;
const percent = (value: number | null | undefined) => value == null ? '—' : `${localizeFormatNumber(value, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
const when = (value: string | null | undefined) => value ? localizeFormatDateTime(new Date(value)) : 'Never';

function metricRows(points: ComputeTimeseriesPoint[], serviceKey: string | null, activity: ComputeActivityInterval[]) {
  const grouped = new Map<string, ComputeTimeseriesPoint[]>();
  for (const point of points.filter((item) => item.targetKind === 'filesystem' || !serviceKey || item.targetId === serviceKey)) {
    const rows = grouped.get(point.bucket) ?? []; rows.push(point); grouped.set(point.bucket, rows);
  }
  const average = (rows: ComputeTimeseriesPoint[], key: keyof ComputeTimeseriesPoint) => {
    const values = rows.map((row) => row[key]).filter((value): value is number => typeof value === 'number');
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  };
  const result = [...grouped].map(([bucket, rows]) => ({
    bucket, label: localizeFormatDateLabel(new Date(bucket), { hour: '2-digit', minute: '2-digit' }),
    cpu: average(rows.filter((row) => row.targetKind === 'service'), 'cpuAverage'),
    memory: average(rows.filter((row) => row.targetKind === 'service'), 'memoryAverage'),
    disk: average(rows.filter((row) => row.targetKind === 'filesystem'), 'diskAverage'),
    network: (average(rows, 'networkReceiveBytesPerSecond') ?? 0) + (average(rows, 'networkTransmitBytesPerSecond') ?? 0),
    block: (average(rows, 'blockReadBytesPerSecond') ?? 0) + (average(rows, 'blockWriteBytesPerSecond') ?? 0), activity: 0,
  })).sort((a, b) => a.bucket.localeCompare(b.bucket));
  return result.map((row, index) => {
    const windowStart = new Date(row.bucket).getTime();
    const windowEnd = new Date(result[index + 1]?.bucket ?? row.bucket).getTime() || windowStart + 60_000;
    return { ...row, activity: activity.filter((run) => new Date(run.startedAt).getTime() <= windowEnd && new Date(run.completedAt ?? Date.now()).getTime() >= windowStart).length };
  });
}

interface MetricTooltipEntry { name?: string | number; value?: string | number; color?: string }
interface MetricTooltipProps { active?: boolean; payload?: readonly MetricTooltipEntry[]; label?: string | number; unit: string }

export function MetricTooltip({ active, payload, label, unit }: MetricTooltipProps) {
  useLocalization();
  if (!active || !payload?.length) return null;
  return <Card className="compute-chart-tooltip" data-testid="compute-chart-tooltip" p="sm" radius="sm">
    <Text size="sm" c="dimmed" mb={4}>{label}</Text>
    {payload.map((entry) => {
      const name = String(entry.name ?? 'Value'); const numericValue = Number(entry.value);
      const formatted = name === t("Active runs") ? localizeFormatNumber(numericValue) : unit === '%' ? percent(numericValue) : rate(numericValue);
      return <Text key={name} size="sm" c="var(--op-text)">{name}: {formatted}</Text>;
    })}
  </Card>;
}

function MetricChart({ title, data, dataKey, unit = '%' }: { title: string; data: ReturnType<typeof metricRows>; dataKey: 'cpu' | 'memory' | 'disk' | 'network' | 'block'; unit?: string }) {
  useLocalization();
  return <Card className="glass-panel" p="md"><Text fw={700} mb="sm">{title}</Text><div style={{ height: 190 }}><ResponsiveContainer width="100%" height="100%"><LineChart data={data}><CartesianGrid strokeDasharray="3 3" opacity={0.25}/><XAxis dataKey="label" minTickGap={32} tick={{ fill: 'var(--op-subtitle)' }}/><YAxis yAxisId="metric" tick={{ fill: 'var(--op-subtitle)' }} tickFormatter={(value) => unit === '%' ? `${value}%` : bytes(value)}/><YAxis yAxisId="activity" hide domain={[0, 'dataMax + 1']}/><Tooltip content={<MetricTooltip unit={unit}/>}/><Legend/><Line yAxisId="metric" type="monotone" dataKey={dataKey} name={title} stroke="var(--op-accent-text)" dot={false} connectNulls/><Line yAxisId="activity" type="stepAfter" dataKey="activity" name={t("Active runs")} stroke="color-mix(in srgb, var(--op-accent-text) 65%, var(--op-text))" strokeDasharray="5 3" dot={false} strokeWidth={2}/></LineChart></ResponsiveContainer></div></Card>;
}

export function ComputePage() {
  const { language } = useLocalization();
  const client = useQueryClient(); const [range, setRange] = useState<Range>('6h'); const [serviceKey, setServiceKey] = useState<string | null>(null);
  const [pollMs, setPollMs] = useState(60_000); const [sort, setSort] = useState<keyof ComputeServiceSnapshot>('serviceKey'); const [showAcknowledged, setShowAcknowledged] = useState(false);
  const [filters, setFilters] = useState({ userId: '', agentId: '', channel: '', runId: '' });
  const bounds = useMemo(() => { const to = new Date(); return { from: new Date(to.getTime() - rangeHours[range] * 3_600_000).toISOString(), to: to.toISOString() }; }, [range]);
  const overview = useQuery({ queryKey: ['admin', 'compute', 'overview'], queryFn: api.adminGetComputeOverview, refetchInterval: pollMs });
  useEffect(() => { if (overview.data?.collectionIntervalSeconds) setPollMs(overview.data.collectionIntervalSeconds * 1000); }, [overview.data?.collectionIntervalSeconds]);
  const series = useQuery({ queryKey: ['admin', 'compute', 'timeseries', range, serviceKey], queryFn: () => api.adminGetComputeTimeseries({ ...bounds, ...(serviceKey ? { serviceKey } : {}) }), refetchInterval: pollMs });
  const activity = useQuery({ queryKey: ['admin', 'compute', 'activity', range], queryFn: () => api.adminGetComputeActivity(bounds), refetchInterval: pollMs });
  const users = useQuery({ queryKey: ['admin', 'compute', 'users'], queryFn: api.adminListUsers });
  const agents = useQuery({ queryKey: ['admin', 'compute', 'agents'], queryFn: api.adminListAgents });
  const alerts = useQuery({ queryKey: ['admin', 'compute', 'alerts'], queryFn: () => api.adminListComputeAlerts(false, 100), refetchInterval: pollMs });
  const acknowledge = useMutation({ mutationFn: api.adminAcknowledgeComputeAlert, onSuccess: () => client.invalidateQueries({ queryKey: ['admin', 'compute', 'alerts'] }), onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) });
  const refresh = () => Promise.all([overview.refetch(), series.refetch(), activity.refetch(), users.refetch(), agents.refetch(), alerts.refetch()]);
  const userNames = useMemo(() => new Map(asList<AdminUser>(users.data, 'users', 'Users', 'items').map((user) => [user.userId, user.displayName || user.email || ''])), [users.data]);
  const agentNames = useMemo(() => new Map(asList<Agent>(agents.data, 'agents', 'Agents', 'items').map((agent) => [agent.agentId, agent.displayName || agent.name || agent.agentId])), [agents.data]);
  const filteredActivity = useMemo(() => (activity.data?.items ?? []).filter((run) =>
    (!filters.userId || run.userId === filters.userId)
    && (!filters.agentId || run.agentId === filters.agentId)
    && (!filters.channel || run.channel === filters.channel)
    && (!filters.runId.trim() || run.runId.toLocaleLowerCase().includes(filters.runId.trim().toLocaleLowerCase()))), [activity.data, filters]);
  const optionData = useMemo(() => {
    const rows = activity.data?.items ?? [];
    const unique = (values: string[]) => [...new Set(values)].sort((left, right) => left.localeCompare(right));
    return {
      users: unique(rows.map((run) => run.userId)).map((value) => ({ value, label: userNames.get(value) || t("Unknown user") })).sort((a, b) => a.label.localeCompare(b.label, language)),
      agents: unique(rows.map((run) => run.agentId)).map((value) => ({ value, label: agentNames.get(value) ?? value })).sort((a, b) => a.label.localeCompare(b.label, language)),
      channels: unique(rows.map((run) => run.channel).filter(Boolean)),
    };
  }, [activity.data, agentNames, userNames, language]);
  const chartRows = useMemo(() => metricRows(series.data ?? [], serviceKey, filteredActivity), [series.data, serviceKey, filteredActivity]);
  const services = useMemo(() => [...(overview.data?.services ?? [])].sort((a, b) => String(a[sort] ?? '').localeCompare(String(b[sort] ?? ''), undefined, { numeric: true })), [overview.data?.services, sort]);
  const visibleAlerts = useMemo(() => (alerts.data?.items ?? []).filter((alert) => showAcknowledged || !alert.acknowledgedAt), [alerts.data?.items, showAcknowledged]);
  const partial = services.some((row) => row.error || row.cpuPercent == null || row.state === 'missing');
  const stack = overview.data?.stack; const filesystem = overview.data?.filesystems[0];

  return <Stack gap="lg">
    <AdminPageHeader title={t("Monitoring")} action={<Group><SegmentedControl value={range} onChange={(value) => setRange(value as Range)} data={['1h', '6h', '24h', '48h'].map((value) => ({ value, label: enumLabel(value) }))}/><IconAction label={t("Refresh monitoring data")} variant="light" loading={overview.isFetching || series.isFetching} onClick={() => void refresh()}><IconRefresh size={17}/></IconAction></Group>} />
    {overview.data?.stale && <Alert color="red" icon={<IconAlertTriangle/>} title={t("Collector data is stale")}>{t("Last sample:")} {when(overview.data.lastCollectedAt)}.</Alert>}
    {partial && <Alert color="orange" title={t("Partial sample")}>{t("At least one service timed out, is stopped, or has not completed its I/O warm-up point.")}</Alert>}
    <SimpleGrid cols={{ base: 2, lg: 5 }}>
      <Card className="glass-panel"><Text c="dimmed" size="sm">{t("Deployment CPU")}</Text><Text fz="xl" fw={700}>{percent(stack?.cpuPercent)}</Text><Text size="xs" c="dimmed">{localizeFormatNumber(stack?.cpuCores, { maximumFractionDigits: 2 })}  {t("logical cores")}</Text></Card>
      <Card className="glass-panel"><Text c="dimmed" size="sm">{t("Deployment RAM")}</Text><Text fz="xl" fw={700}>{percent(stack?.memoryPercent)}</Text><Text size="xs" c="dimmed">{bytes(stack?.memoryUsedBytes)} / {bytes(stack?.memoryTotalBytes)}</Text></Card>
      <Card className="glass-panel"><Text c="dimmed" size="sm">{t("Docker filesystem")}</Text><Text fz="xl" fw={700}>{percent(filesystem?.usedPercent)}</Text><Text size="xs" c="dimmed">{bytes(filesystem?.availableBytes)}  {t("free")}</Text></Card>
      <Card className="glass-panel"><Text c="dimmed" size="sm">{t("Activity now")}</Text><Text fz="xl" fw={700}>{overview.data?.activeRunCount ?? '—'}</Text><Text size="xs" c="dimmed">{t("active runs")}</Text></Card>
      <Card className="glass-panel"><Text c="dimmed" size="sm">{t("Active alerts")}</Text><Text fz="xl" fw={700}>{overview.data?.activeAlertCount ?? '—'}</Text><Text size="xs" c="dimmed">{t("last sample")} {when(overview.data?.lastCollectedAt)}</Text></Card>
    </SimpleGrid>

    <Card className="glass-panel"><Group justify="space-between" mb="sm"><Text fw={700}>{t("Services")}</Text><Select clearable searchable placeholder={t("All services")} value={serviceKey} onChange={setServiceKey} data={(overview.data?.services ?? []).map((row) => row.serviceKey).filter((value, index, all) => all.indexOf(value) === index)}/></Group>
      <Table.ScrollContainer minWidth={1050}><Table striped highlightOnHover><Table.Thead><Table.Tr><Table.Th onClick={() => setSort('serviceKey')}>{t("Service")}</Table.Th><Table.Th onClick={() => setSort('state')}>{t("State")}</Table.Th><Table.Th onClick={() => setSort('cpuPercent')}>{t("CPU")}</Table.Th><Table.Th onClick={() => setSort('memoryPercent')}>{t("RAM")}</Table.Th><Table.Th>{t("PIDs")}</Table.Th><Table.Th>{t("Network ↓ / ↑")}</Table.Th><Table.Th>{t("Block ↓ / ↑")}</Table.Th><Table.Th>{t("Restarts")}</Table.Th><Table.Th>{t("Uptime since")}</Table.Th></Table.Tr></Table.Thead><Table.Tbody>{services.map((row) => <Table.Tr key={`${row.serviceKey}:${row.instanceId}`}><Table.Td><Text fw={650}>{row.serviceKey}</Text>{row.error && <Text size="xs" c="orange">{row.error}</Text>}</Table.Td><Table.Td><Badge color={row.state === 'running' && row.health !== 'unhealthy' ? 'green' : 'red'}>{row.health ?? row.state}</Badge></Table.Td><Table.Td>{percent(row.cpuPercent)}</Table.Td><Table.Td>{percent(row.memoryPercent)}<Text size="xs" c="dimmed">{bytes(row.memoryUsedBytes)}</Text></Table.Td><Table.Td>{row.pids ?? '—'}</Table.Td><Table.Td>{rate(row.networkReceiveBytesPerSecond)} / {rate(row.networkTransmitBytesPerSecond)}</Table.Td><Table.Td>{rate(row.blockReadBytesPerSecond)} / {rate(row.blockWriteBytesPerSecond)}</Table.Td><Table.Td>{row.restartCount}</Table.Td><Table.Td>{when(row.startedAt)}</Table.Td></Table.Tr>)}</Table.Tbody></Table></Table.ScrollContainer>
    </Card>

    <SimpleGrid cols={{ base: 1, xl: 2 }}><MetricChart title={t("CPU")} data={chartRows} dataKey="cpu"/><MetricChart title={t("RAM")} data={chartRows} dataKey="memory"/><MetricChart title={t("Filesystem")} data={chartRows} dataKey="disk"/><MetricChart title={t("Network I/O")} data={chartRows} dataKey="network" unit="B/s"/><MetricChart title={t("Block I/O")} data={chartRows} dataKey="block" unit="B/s"/></SimpleGrid>

    <Card className="glass-panel"><Text fw={700}>{t("Activity during this monitoring window")}</Text><Text size="sm" c="dimmed" mb="sm">{t("Temporal overlap is observational and does not attribute shared resource use to a user.")}</Text><SimpleGrid cols={{ base: 1, sm: 4 }} mb="md"><Select clearable searchable label={t("User")} placeholder={t("All users")} data={optionData.users} value={filters.userId || null} onChange={(value) => setFilters({ ...filters, userId: value ?? '' })}/><Select clearable searchable label={t("Agent")} placeholder={t("All agents")} data={optionData.agents} value={filters.agentId || null} onChange={(value) => setFilters({ ...filters, agentId: value ?? '' })}/><Select clearable searchable label={t("Channel")} placeholder={t("All channels")} data={optionData.channels} value={filters.channel || null} onChange={(value) => setFilters({ ...filters, channel: value ?? '' })}/><TextInput label={t("Run")} placeholder={t("Filter by run ID")} value={filters.runId} onChange={(event) => setFilters({ ...filters, runId: event.currentTarget.value })}/></SimpleGrid><Table.ScrollContainer minWidth={800}><Table><Table.Thead><Table.Tr><Table.Th>{t("Run")}</Table.Th><Table.Th>{t("User")}</Table.Th><Table.Th>{t("Agent")}</Table.Th><Table.Th>{t("Channel")}</Table.Th><Table.Th>{t("Status")}</Table.Th><Table.Th>{t("Interval")}</Table.Th></Table.Tr></Table.Thead><Table.Tbody>{filteredActivity.map((run) => <Table.Tr key={run.runId}><Table.Td>{run.runId}</Table.Td><Table.Td>{userNames.get(run.userId) || t("Unknown user")}</Table.Td><Table.Td>{run.agentId}</Table.Td><Table.Td>{run.channel}</Table.Td><Table.Td>{enumLabel(run.status)}</Table.Td><Table.Td>{when(run.startedAt)} – {run.completedAt ? when(run.completedAt) : t("running")}</Table.Td></Table.Tr>)}</Table.Tbody></Table></Table.ScrollContainer></Card>

    <Card className="glass-panel"><Group justify="space-between"><Text fw={700}>{t("Alerts and recovery history")}</Text><Group><Switch size="sm" label={t("Show acknowledged")} checked={showAcknowledged} onChange={(event) => setShowAcknowledged(event.currentTarget.checked)}/><Badge color={(alerts.data?.unacknowledgedCount ?? 0) > 0 ? 'red' : 'gray'}>{alerts.data?.unacknowledgedCount ?? 0}  {t("unacknowledged")}</Badge></Group></Group><Stack mt="md">{visibleAlerts.map((alert) => <Card key={alert.eventId} withBorder><Group justify="space-between" align="flex-start"><div><Group><Badge color={alert.severity === 'Critical' ? 'red' : alert.severity === 'Warning' ? 'orange' : 'green'}>{enumLabel(alert.severity)}</Badge><Text fw={650}>{computeAlertText(alert).title}</Text></Group><Text size="sm" c="dimmed">{computeAlertText(alert).message} · {when(alert.occurredAt)}</Text></div>{alert.acknowledgedAt ? <Badge variant="light">{t("Acknowledged")}</Badge> : <BackendAction><IconAction label={t("Acknowledge {arg0}", { arg0: alert.title })} size="sm" variant="light" loading={acknowledge.isPending && acknowledge.variables === alert.eventId} onClick={() => acknowledge.mutate(alert.eventId)}><IconCheck size={15}/></IconAction></BackendAction>}</Group></Card>)}{!visibleAlerts.length && <Text c="dimmed">{showAcknowledged ? t("No alert history in the retained 48-hour window.") : t("No unacknowledged alerts. Enable “Show acknowledged” to inspect retained history.")}</Text>}</Stack></Card>
  </Stack>;
}
