import { formatMoney, formatDateLabel } from '../localization/format';
import { localizedNumberFormat as localizeLocalizedNumberFormat, formatNumber as localizeFormatNumber } from '../localization/format';
import { useLocalization } from '../localization/store';
import { t, enumLabel } from '../localization/translate';
import { useMemo, useState } from 'react';
import {
  Alert, Badge, Button, Card, Group, Loader, RingProgress, SegmentedControl, SimpleGrid, Stack, Table, Text, Title, Tooltip,
} from '@mantine/core';
import { BarsList, LineChart } from '@mantine/charts';
import { useQuery } from '@tanstack/react-query';
import { IconAlertCircle, IconChartHistogram, IconRefresh } from '@tabler/icons-react';
import { Link } from 'react-router-dom';
import { api } from '../lib/ipc';
import { providerDisplayName } from '../lib/providers';
import { queryKeys } from '../lib/query';
import {
  buildStatisticsHeatmap, formatStatisticsDate, formatStatisticsCost, statisticsCostStatus, statisticsCostUnavailable, pivotStatisticsTimeseries, resolveStatisticsHeatmapRange,
  resolveStatisticsRange, splitStatisticsRange, STATISTICS_RANGE_OPTIONS, statisticsHeatmapLevel, statisticsProviderColor,
  type StatisticsHeatmap, type StatisticsHeatmapMetric, type StatisticsTimeseriesRow,
} from '../lib/statistics';
import { asList, errorOf, type AdminUser, type Agent, type StatisticsRange, type StatisticsCostCoverage } from '../types';
import { IconAction } from '../components/IconAction';

const compact = localizeLocalizedNumberFormat({ notation: 'compact', maximumFractionDigits: 1 });

const topProviderCostItems = 7;
const providerCostModelMaxLength = 30;
const providerCostMinBarSize = 240;
const providerCostValueColumnWidth = '7.5rem';

interface TokenUsageTooltipEntry {
  name?: string;
  value?: number | string;
  payload?: StatisticsTimeseriesRow;
}

const formatTokenValue = (value: number | string | undefined) => {
  const numeric = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(numeric) ? compact.format(numeric) : '0';
};

function TokenUsageTooltip({ active, payload }: { active?: boolean; payload?: readonly TokenUsageTooltipEntry[] }) {
  useLocalization();
  if (!active || !payload?.length) return null;
  const bucket = payload[0]?.payload?.bucket;
  const items = payload.filter((item): item is TokenUsageTooltipEntry & { name: string } => Boolean(item.name));
  return <Card className="statistics-tooltip" withBorder padding="xs" radius="md" shadow="sm"><Stack gap={6}>
    {bucket && <Text size="sm" fw={600}>{formatStatisticsDate(bucket, true)}</Text>}
    {items.map((item) => <Group key={item.name} justify="space-between" gap="md" wrap="nowrap">
      <Group gap="xs" wrap="nowrap"><Badge color={statisticsProviderColor(item.name)} variant="filled" circle size="xs" p={0}/><Text size="sm">{providerDisplayName(item.name)}</Text></Group>
      <Text size="sm" fw={600}>{formatTokenValue(item.value)}</Text>
    </Group>)}
  </Stack></Card>;
}

const statusSummary = (values: Record<string, number>) => Object.entries(values).map(([status, count]) => `${enumLabel(status)}: ${localizeFormatNumber(count)}`).join(' · ');
const modelLabel = (model: string) => model.trim().length <= providerCostModelMaxLength ? model.trim() : `${model.trim().slice(0, providerCostModelMaxLength)}...`;

function KpiTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  useLocalization();
  return <Card className="glass-panel statistics-kpi" withBorder padding="md"><Stack gap={2}>
    <Text size="xs" c="dimmed" tt="uppercase" fw={650}>{label}</Text>
    <Text fw={700} fz="xl">{value}</Text>
    {hint && <Text size="xs" c="dimmed">{hint}</Text>}
  </Stack></Card>;
}

const heatmapDate = { format: (date: Date) => formatDateLabel(date, { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) };

function TokenSpendingHeatmap({ heatmap, metric, onMetricChange }: {
  heatmap: StatisticsHeatmap;
  metric: StatisticsHeatmapMetric;
  onMetricChange: (metric: StatisticsHeatmapMetric) => void;
}) {
  useLocalization();
  const maximum = metric === 'tokens' ? heatmap.maxTokens : heatmap.maxCost;
  return <>
    <Group justify="space-between" align="flex-start" gap="md" mb="md" wrap="wrap">
      <Stack gap={2}>
        <Title order={4}>{t("Token spending")}</Title>
        <Text size="sm" c="dimmed">{t("Daily deployment-wide usage across the last 53 weeks.")}</Text>
      </Stack>
      <SegmentedControl
        aria-label={t("Token spending metric")}
        size="xs"
        value={metric}
        onChange={(value) => onMetricChange(value as StatisticsHeatmapMetric)}
        data={[{ value: 'tokens', get label() { return t("Tokens"); } }, { value: 'cost', get label() { return t("Cost"); } }]}
      />
    </Group>
    <div className="statistics-heatmap-scroll">
      <div className="statistics-heatmap-layout">
        <div className="statistics-heatmap-month-spacer" aria-hidden="true"/>
        <div className="statistics-heatmap-months" aria-hidden="true">
          {heatmap.weeks.map((week, index) => week.monthLabel && <span key={week.start} style={{ gridColumn: index + 1 }}>{week.monthLabel}</span>)}
        </div>
        <div className="statistics-heatmap-weekdays" aria-hidden="true">
          <span/><span>{t("Mon")}</span><span/><span>{t("Wed")}</span><span/><span>{t("Fri")}</span><span/>
        </div>
        <div className="statistics-heatmap-grid" role="grid" aria-label={t("Token spending calendar")}>
          {heatmap.weeks.flatMap((week) => week.days.map((day) => {
            if (day.future) return <span key={day.date} className="statistics-heatmap-cell is-future" aria-hidden="true"/>;
            const value = metric === 'tokens' ? day.totalTokens : day.estimatedCost;
            const level = statisticsHeatmapLevel(value, maximum);
            const dateLabel = heatmapDate.format(new Date(`${day.date}T00:00:00.000Z`));
            const accessibleLabel = t("{date}: {tokens} tokens, {cost} estimated cost", { date: dateLabel, tokens: localizeFormatNumber(day.totalTokens), cost: formatStatisticsCost(day.estimatedCost, day) });
            return <Tooltip
              key={day.date}
              withArrow
              position="top"
              label={<Stack gap={1}><Text size="xs" fw={700}>{dateLabel}</Text><Text size="xs">{localizeFormatNumber(day.totalTokens)}  {t("tokens")}</Text><Text size="xs">{formatStatisticsCost(day.estimatedCost, day)}  {t("estimated cost")}</Text></Stack>}
            >
              <span
                className="statistics-heatmap-cell"
                data-level={metric === 'cost' && statisticsCostUnavailable(day) ? undefined : level}
                data-cost-status={metric === 'cost' && (day.unavailableCostRecordCount ?? 0) > 0 ? 'unavailable' : undefined}
                data-date={day.date}
                role="gridcell"
                aria-label={accessibleLabel}
                tabIndex={day.totalTokens > 0 || day.estimatedCost > 0 || (day.unavailableCostRecordCount ?? 0) > 0 ? 0 : -1}
              />
            </Tooltip>;
          }))}
        </div>
      </div>
    </div>
    <Group justify="space-between" align="center" gap="md" mt="sm" wrap="wrap">
      {!heatmap.hasUsage ? <Text size="xs" c="dimmed">{t("No usage recorded in the last 53 weeks.")}</Text> : <span/>}
      <Group className="statistics-heatmap-legend" gap={6} wrap="nowrap" aria-label={t("Intensity from less to more")}>
        <Text size="xs" c="dimmed">{t("Less")}</Text>
        {[0, 1, 2, 3, 4].map((level) => <span key={level} className="statistics-heatmap-cell" data-level={level} aria-hidden="true"/>)}
        <Text size="xs" c="dimmed">{t("More")}</Text>
        {metric === 'cost' && <Text size="xs" c="dimmed">{t("Striped: missing costs")}</Text>}
      </Group>
    </Group>
  </>;
}

export function StatisticsPage() {
  useLocalization();
  const [range, setRange] = useState<StatisticsRange>('30d');
  const [heatmapMetric, setHeatmapMetric] = useState<StatisticsHeatmapMetric>('tokens');
  const resolved = useMemo(() => resolveStatisticsRange(range), [range]);
  const rangeQuery = useMemo(() => ({ from: resolved.from, to: resolved.to }), [resolved.from, resolved.to]);
  const heatmapRange = useMemo(() => resolveStatisticsHeatmapRange(), []);
  const heatmapRanges = useMemo(() => splitStatisticsRange(heatmapRange), [heatmapRange]);
  const overview = useQuery({ queryKey: ['admin', 'statistics', 'overview', range], queryFn: () => api.adminGetStatisticsOverview(rangeQuery) });
  const providers = useQuery({ queryKey: ['admin', 'statistics', 'providers', range], queryFn: () => api.adminGetStatisticsProviders(rangeQuery) });
  const agentsUsage = useQuery({ queryKey: ['admin', 'statistics', 'agents', range], queryFn: () => api.adminGetStatisticsAgents(rangeQuery) });
  const usersUsage = useQuery({ queryKey: ['admin', 'statistics', 'users', range], queryFn: () => api.adminGetStatisticsUsers(rangeQuery) });
  const timeseries = useQuery({ queryKey: ['admin', 'statistics', 'timeseries', range, resolved.bucket], queryFn: () => api.adminGetStatisticsTimeseries({ ...rangeQuery, bucket: resolved.bucket }) });
  const heatmapTimeseries = useQuery({
    queryKey: ['admin', 'statistics', 'heatmap', heatmapRange.from, heatmapRange.to],
    queryFn: async () => (await Promise.all(heatmapRanges.map((chunk) => api.adminGetStatisticsTimeseries({ ...chunk, bucket: 'day' })))).flat(),
  });
  const budgets = useQuery({ queryKey: ['admin', 'statistics', 'budgets'], queryFn: api.adminGetStatisticsBudgets });
  const users = useQuery({ queryKey: ['admin', 'listUsers'], queryFn: api.adminListUsers });
  const agents = useQuery({ queryKey: queryKeys.adminAgents, queryFn: api.adminListAgents });
  const errors = [overview.error, providers.error, agentsUsage.error, usersUsage.error, timeseries.error, heatmapTimeseries.error, budgets.error].filter(Boolean);
  const statisticsQueries = [overview, providers, agentsUsage, usersUsage, timeseries, heatmapTimeseries, budgets, users, agents];
  const isLoading = [overview, providers, agentsUsage, usersUsage, timeseries, budgets].some((query) => query.isLoading);
  const isFetching = statisticsQueries.some((query) => query.isFetching);

  const pivot = pivotStatisticsTimeseries(timeseries.data ?? []);
  const heatmap = buildStatisticsHeatmap(heatmapTimeseries.data ?? [], new Date(heatmapRange.to));
  const lineSeries = useMemo(() => pivot.providers.map((provider) => ({ name: provider, color: `var(--mantine-color-${statisticsProviderColor(provider)}-text)` })), [pivot.providers]);
  const providerCostBars = useMemo(() => (providers.data ?? [])
    .filter((row) => !statisticsCostUnavailable(row))
    .map((row) => ({ name: `${modelLabel(row.model)}${statisticsCostStatus(row) ? ` (${statisticsCostStatus(row)})` : ''}`, fullName: `${providerDisplayName(row.provider)}/${row.model}: ${formatStatisticsCost(row.estimatedCost, row)}`, value: Number(row.estimatedCost ?? 0), color: statisticsProviderColor(row.provider) }))
    .filter((row) => row.value > 0)
    .sort((left, right) => right.value - left.value)
    .slice(0, topProviderCostItems), [providers.data]);
  const providerCostMax = useMemo(() => providerCostBars.reduce((maximum, item) => Math.max(maximum, item.value), 0), [providerCostBars]);
  const userNames = useMemo(() => new Map(asList<AdminUser>(users.data, 'users', 'Users', 'items').map((user) => [user.userId, user.displayName || user.email || user.userId])), [users.data]);
  const agentNames = useMemo(() => new Map(asList<Agent>(agents.data, 'agents', 'Agents', 'items').map((agent) => [agent.agentId, agent.displayName || agent.name || agent.agentId])), [agents.data]);

  const costRows: StatisticsCostCoverage[] = [
    ...(overview.data ? [overview.data] : []), ...(providers.data ?? []), ...(agentsUsage.data ?? []),
    ...(usersUsage.data ?? []), ...(heatmapTimeseries.data ?? []), ...(budgets.data ?? []),
  ];
  const hasReestimatedCosts = costRows.some((row) => (row.reestimatedCostRecordCount ?? 0) > 0);
  const hasUnavailableCosts = costRows.some((row) => (row.unavailableCostRecordCount ?? 0) > 0);

  const refresh = () => Promise.all(statisticsQueries.map((query) => query.refetch()));

  return <Stack gap="lg" className="statistics-page">
    <Group className="admin-page-header statistics-header" justify="space-between" align="flex-end" wrap="wrap">
      <Group gap="xs" className="page-header__copy"><IconChartHistogram size={24}/><Title order={1} className="page-title">{t("Statistics")}</Title></Group>
      <Group gap="sm" className="page-header__actions">
        <IconAction label={t("Refresh statistics")} variant="light" loading={isFetching} onClick={() => void refresh()}><IconRefresh size={17}/></IconAction>
        <SegmentedControl aria-label={t("Statistics range")} value={range} onChange={(value) => setRange(value as StatisticsRange)} data={STATISTICS_RANGE_OPTIONS}/>
      </Group>
    </Group>

    {errors.length > 0 && <Alert color="red" icon={<IconAlertCircle size={16}/>} title={t("Some statistics could not be loaded")}>
      <Text size="sm">{errors.map((error) => errorOf(error).message).join('; ')}</Text>
    </Alert>}
    {isLoading && !overview.data && <Group justify="center" py="xl"><Loader color="accent"/></Group>}

    {hasReestimatedCosts && <Alert color="blue" title={t("Estimates at current model prices")}>
      {t("Missing historical costs are estimated using current model prices for Statistics only. Saved usage and user limits are unchanged. These estimates can change when model prices change.")} </Alert>}
    {hasUnavailableCosts && <Alert color="yellow" title={t("Some costs are unavailable")}>
      {t("Partial amounts include only available estimates. Calls without sufficient prices or token counts are not treated as free.")} </Alert>}

    {overview.data && <SimpleGrid cols={{ base: 2, sm: 3, md: 6 }} spacing="md">
      <KpiTile label={t("Active users")} value={localizeFormatNumber(overview.data.userCount)}/>
      <KpiTile label={t("Active agents")} value={localizeFormatNumber(overview.data.agentCount)}/>
      <KpiTile label={t("Tasks in selected range")} value={localizeFormatNumber(overview.data.taskTotal)} hint={statusSummary(overview.data.tasksByStatus)}/>
      <KpiTile label={t("Runs")} value={localizeFormatNumber(overview.data.runTotal)} hint={statusSummary(overview.data.runsByStatus)}/>
      <KpiTile label={t("Tokens (in/out)")} value={`${compact.format(overview.data.inputTokens)} / ${compact.format(overview.data.outputTokens)}`} hint={t("{count} usage records", { count: overview.data.usageRecordCount })}/>
      <KpiTile label={t("Estimated cost")} value={formatStatisticsCost(overview.data.estimatedCost, overview.data)} hint={t("Sum of selected range")}/>
    </SimpleGrid>}

    <Card className="glass-panel statistics-section statistics-heatmap-card" withBorder>
      {heatmapTimeseries.isLoading
        ? <Stack align="center" py="xl"><Loader color="accent" size="sm"/><Text size="sm" c="dimmed">{t("Loading token spending…")}</Text></Stack>
        : heatmapTimeseries.isError
          ? <Stack gap={2}><Title order={4}>{t("Token spending")}</Title><Text size="sm" c="dimmed">{t("Calendar data is unavailable.")}</Text></Stack>
          : <TokenSpendingHeatmap heatmap={heatmap} metric={heatmapMetric} onMetricChange={setHeatmapMetric}/>
      }
    </Card>

    <Card className="glass-panel statistics-section" withBorder><Title order={4} mb="sm">{t("Provider budgets (month to date)")}</Title>
      {budgets.data?.length ? <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="md">{budgets.data.map((budget) => {
        const color = statisticsProviderColor(budget.provider);
        const percentage = !(budget.unavailableCostRecordCount ?? 0) && budget.monthlyMoneyCap && budget.monthlyMoneyCap > 0 ? Math.min(100, Math.round((budget.spentMonthToDate / budget.monthlyMoneyCap) * 100)) : null;
        return <Card key={budget.provider} className="statistics-budget-card" withBorder padding="md"><Group justify="space-between" align="flex-start" wrap="nowrap">
          <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
            <Badge color={color} variant="light" size="sm" w="fit-content">{providerDisplayName(budget.provider)}</Badge>
            <Text size="sm" c="dimmed">{t("Spent")} {formatStatisticsCost(budget.spentMonthToDate, budget)}{budget.monthlyMoneyCap !== null ? t(" of {arg0}", { arg0: formatMoney(budget.monthlyMoneyCap, budget.currencyCode ?? 'USD') }) : ''}</Text>
            <Text size="sm" c="dimmed">{budget.monthlyMoneyCap !== null ? t("Monthly money cap {arg0}", { arg0: formatMoney(budget.monthlyMoneyCap, budget.currencyCode ?? 'USD') }) : t("Monthly money cap not configured")}</Text>
            {budget.remainingAmount !== null && !(budget.unavailableCostRecordCount ?? 0) && <Text size="sm" c={budget.remainingAmount < 0 ? 'red' : 'dimmed'}>{budget.remainingAmount < 0 ? t("Over budget by {arg0}", { arg0: formatMoney(Math.abs(budget.remainingAmount), budget.currencyCode ?? 'USD') }) : t("{arg0} left", { arg0: formatMoney(budget.remainingAmount, budget.currencyCode ?? 'USD') })}</Text>}
            <Text size="sm" c="dimmed">{budget.monthlyTokenCap !== null ? t("Monthly token cap {arg0}", { arg0: localizeFormatNumber(budget.monthlyTokenCap) }) : t("Monthly token cap not configured")}</Text>
            {budget.remainingTokens !== null ? <Text size="sm" c={budget.remainingTokens < 0 ? 'red' : 'dimmed'}>{budget.remainingTokens < 0 ? t("Token budget over by {arg0}", { arg0: localizeFormatNumber(Math.abs(budget.remainingTokens)) }) : t("{arg0} tokens left", { arg0: localizeFormatNumber(budget.remainingTokens) })}</Text> : <Text size="sm" c="dimmed">{t("Tokens used")} {localizeFormatNumber(budget.usedMonthToDateTokens)}</Text>}
            {budget.externalAvailableAmount != null && <Text size="sm" c="dimmed">{t("External balance (original currency)")}: {formatMoney(budget.externalAvailableAmount, budget.externalCurrencyCode ?? 'USD')}</Text>}
            <Group gap="xs" mt={4}><Badge size="xs" variant="light">{t("money cap:")} {enumLabel(budget.capSource)}</Badge><Badge size="xs" variant="light">{t("token cap:")} {enumLabel(budget.tokenCapSource)}</Badge><Badge size="xs" variant="light" color="gray">{t("billing:")} {enumLabel(budget.billingSource)}</Badge></Group>
          </Stack>
          {percentage !== null ? <RingProgress size={84} thickness={8} sections={[{ value: percentage, color }]} label={<Text ta="center" size="xs" fw={700}>{percentage}%</Text>}/> : <Badge color="gray" variant="light">{(budget.unavailableCostRecordCount ?? 0) > 0 ? t("cost incomplete") : t("no cap")}</Badge>}
        </Group></Card>;
      })}</SimpleGrid> : !budgets.isLoading && <Stack gap="sm"><Text size="sm" c="dimmed">{t("No usage is tracked for the current month. Configure provider caps to see remaining budgets.")}</Text><Button component={Link} to="/settings/providers" variant="light" w="fit-content">{t("Open provider settings")}</Button></Stack>}
    </Card>

    <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md">
      <Card className="glass-panel statistics-section statistics-chart-card" withBorder><Title order={5} mb="sm">{t("Token usage over time")}</Title>
        {!pivot.rows.length ? <Text size="sm" c="dimmed">{t("No usage in the selected range.")}</Text> : <LineChart h={260} data={pivot.rows} dataKey="label" series={lineSeries} curveType="monotone" tooltipProps={{ content: ({ active, payload }) => <TokenUsageTooltip active={active} payload={payload as readonly TokenUsageTooltipEntry[] | undefined}/> }} valueFormatter={(value) => compact.format(value)}/>}</Card>
      <Card className="glass-panel statistics-section statistics-chart-card" withBorder><Title order={5} mb="sm">{t("Cost by provider/model")}</Title>
        {!providerCostBars.length ? <Text size="sm" c="dimmed">{(providers.data ?? []).some((row) => (row.unavailableCostRecordCount ?? 0) > 0) ? t("Costs are unavailable for some or all calls in this range.") : t("No positive cost recorded for this range.")}</Text> : <BarsList data={providerCostBars} barsLabel={t("Model")} valueLabel={t("Est.cost")} barHeight={28} minBarSize={providerCostMinBarSize} autoContrast variant="filled" barGap="md" valueFormatter={(value) => formatMoney(value, overview.data?.currencyCode ?? 'USD')} getBarProps={(item) => {
          const percentage = providerCostMax > 0 ? (item.value / providerCostMax) * 100 : 0;
          return { title: 'fullName' in item && typeof item.fullName === 'string' ? item.fullName : item.name, style: { width: `min(calc(100% - ${providerCostValueColumnWidth}), max(${providerCostMinBarSize}px, ${percentage}%))` } };
        }} styles={{ bar: { display: 'grid', gridTemplateColumns: `minmax(0, 1fr) ${providerCostValueColumnWidth}`, alignItems: 'center', columnGap: '0.75rem' }, barLabel: { display: 'block', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: '28px' }, barValue: { width: '100%', whiteSpace: 'nowrap', textAlign: 'right' }, labelsRow: { display: 'grid', gridTemplateColumns: `minmax(0, 1fr) ${providerCostValueColumnWidth}`, alignItems: 'center', columnGap: '0.75rem' } }}/>}</Card>
    </SimpleGrid>

    <Card className="glass-panel statistics-section" withBorder><Title order={5} mb="sm">{t("Provider / model usage")}</Title><Table.ScrollContainer minWidth={760}><Table striped highlightOnHover>
      <Table.Thead><Table.Tr><Table.Th>{t("Provider")}</Table.Th><Table.Th>{t("Model")}</Table.Th><Table.Th ta="right">{t("Input tokens")}</Table.Th><Table.Th ta="right">{t("Output tokens")}</Table.Th><Table.Th ta="right">{t("Estimated cost")}</Table.Th><Table.Th ta="right">{t("Runs")}</Table.Th><Table.Th>{t("Last activity")}</Table.Th></Table.Tr></Table.Thead>
      <Table.Tbody>{(providers.data ?? []).map((row) => <Table.Tr key={`${row.provider}::${row.model}`}><Table.Td><Badge color={statisticsProviderColor(row.provider)} variant="light">{providerDisplayName(row.provider)}</Badge></Table.Td><Table.Td>{row.model}</Table.Td><Table.Td ta="right">{localizeFormatNumber(row.inputTokens)}</Table.Td><Table.Td ta="right">{localizeFormatNumber(row.outputTokens)}</Table.Td><Table.Td ta="right">{formatStatisticsCost(row.estimatedCost, row)}</Table.Td><Table.Td ta="right">{localizeFormatNumber(row.runCount)}</Table.Td><Table.Td>{formatStatisticsDate(row.lastActivityAt)}</Table.Td></Table.Tr>)}
        {!providers.isLoading && !providers.data?.length && <Table.Tr><Table.Td colSpan={7}><Text size="sm" c="dimmed">{t("No usage recorded for this range.")}</Text></Table.Td></Table.Tr>}
      </Table.Tbody></Table></Table.ScrollContainer></Card>

    <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md">
      <UsageRanking title={t("Top agents")} empty={t("No agent activity for this range.")} rows={(agentsUsage.data ?? []).slice(0, 10).map((row) => ({ id: row.agentId, name: agentNames.get(row.agentId) ?? t("Unknown agent"), tokens: row.inputTokens + row.outputTokens, cost: row.estimatedCost, currencyCode: row.currencyCode, runs: row.runCount, knownCostRecordCount: row.knownCostRecordCount, reestimatedCostRecordCount: row.reestimatedCostRecordCount, unavailableCostRecordCount: row.unavailableCostRecordCount }))}/>
      <UsageRanking title={t("Top users")} empty={t("No user activity for this range.")} rows={(usersUsage.data ?? []).slice(0, 10).map((row) => ({ id: row.userId, name: userNames.get(row.userId) ?? row.userId, tokens: row.inputTokens + row.outputTokens, cost: row.estimatedCost, currencyCode: row.currencyCode, runs: row.runCount, knownCostRecordCount: row.knownCostRecordCount, reestimatedCostRecordCount: row.reestimatedCostRecordCount, unavailableCostRecordCount: row.unavailableCostRecordCount }))}/>
    </SimpleGrid>
  </Stack>;
}

function UsageRanking({ title, empty, rows }: { title: string; empty: string; rows: Array<StatisticsCostCoverage & { id: string; name: string; tokens: number; cost: number; runs: number }> }) {
  useLocalization();
  return <Card className="glass-panel statistics-section" withBorder><Title order={5} mb="sm">{title}</Title><Table striped highlightOnHover>
    <Table.Thead><Table.Tr><Table.Th>{title === t("Top agents") ? t("Agent") : t("User")}</Table.Th><Table.Th ta="right">{t("Tokens")}</Table.Th><Table.Th ta="right">{t("Cost")}</Table.Th><Table.Th ta="right">{t("Runs")}</Table.Th></Table.Tr></Table.Thead>
    <Table.Tbody>{rows.map((row) => <Table.Tr key={row.id}><Table.Td>{row.name}</Table.Td><Table.Td ta="right">{compact.format(row.tokens)}</Table.Td><Table.Td ta="right">{formatStatisticsCost(row.cost, row)}</Table.Td><Table.Td ta="right">{localizeFormatNumber(row.runs)}</Table.Td></Table.Tr>)}
      {!rows.length && <Table.Tr><Table.Td colSpan={4}><Text size="sm" c="dimmed">{empty}</Text></Table.Td></Table.Tr>}
    </Table.Tbody></Table></Card>;
}
