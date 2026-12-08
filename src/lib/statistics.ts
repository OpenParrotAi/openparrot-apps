import { formatMoney, formatDate } from '../localization/format';
import { formatDateLabel as localizeFormatDateLabel, formatDateTime as localizeFormatDateTime } from '../localization/format';
import { t } from '../localization/translate';
import type { StatisticsCostCoverage, StatisticsBucket, StatisticsRange, StatisticsRangeQuery, StatisticsTimePoint } from '../types';


export function statisticsCostUnavailable(coverage: StatisticsCostCoverage): boolean {
  return (coverage.unavailableCostRecordCount ?? 0) > 0
    && (coverage.knownCostRecordCount ?? 0) + (coverage.reestimatedCostRecordCount ?? 0) === 0;
}

export function statisticsCostStatus(coverage: StatisticsCostCoverage): string {
  return [
    (coverage.unavailableCostRecordCount ?? 0) > 0 ? t('partial') : '',
    (coverage.reestimatedCostRecordCount ?? 0) > 0 ? t('current prices') : '',
  ].filter(Boolean).join(', ');
}

export function formatStatisticsCost(value: number, coverage: StatisticsCostCoverage): string {
  if (statisticsCostUnavailable(coverage)) return t('Not available');
  const status = statisticsCostStatus(coverage);
  return `${formatMoney(value, coverage.currencyCode ?? 'USD')}${status ? ` (${status})` : ''}`;
}

export const STATISTICS_RANGE_OPTIONS: Array<{ value: StatisticsRange; label: string }> = [
  { value: '24h', get label() { return t("Last 24h"); } },
  { value: '7d', get label() { return t("7 days"); } },
  { value: '30d', get label() { return t("30 days"); } },
  { value: '90d', get label() { return t("90 days"); } },
  { value: '365d', get label() { return t("1 year"); } },
  { value: '730d', get label() { return t("2 years"); } },
];

export interface StatisticsTimeseriesRow {
  bucket: string;
  label: string;
  shortLabel: string;
  [provider: string]: string | number;
}

export type StatisticsHeatmapMetric = 'tokens' | 'cost';
export type StatisticsHeatmapLevel = 0 | 1 | 2 | 3 | 4;

export interface StatisticsHeatmapDay extends StatisticsCostCoverage {
  date: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCost: number;
  future: boolean;
}

export interface StatisticsHeatmapWeek {
  start: string;
  monthLabel?: string;
  days: StatisticsHeatmapDay[];
}

export interface StatisticsHeatmap {
  weeks: StatisticsHeatmapWeek[];
  hasUsage: boolean;
  maxTokens: number;
  maxCost: number;
}

const heatmapWeekCount = 53;
const millisecondsPerDay = 86_400_000;
const statisticsRequestChunkDays = 30;

const utcDay = (value: Date) => new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
const utcDateKey = (value: Date) => value.toISOString().slice(0, 10);

export function resolveStatisticsHeatmapRange(now = new Date()): { from: string; to: string } {
  const today = utcDay(now);
  const currentWeekStart = new Date(today);
  currentWeekStart.setUTCDate(currentWeekStart.getUTCDate() - currentWeekStart.getUTCDay());
  const firstWeekStart = new Date(currentWeekStart);
  firstWeekStart.setUTCDate(firstWeekStart.getUTCDate() - ((heatmapWeekCount - 1) * 7));
  return { from: firstWeekStart.toISOString(), to: now.toISOString() };
}

export function splitStatisticsRange(range: StatisticsRangeQuery, chunkDays = statisticsRequestChunkDays): StatisticsRangeQuery[] {
  const from = new Date(range.from);
  const to = new Date(range.to);
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from >= to || chunkDays <= 0) return [];
  const chunkMilliseconds = chunkDays * millisecondsPerDay;
  const chunks: StatisticsRangeQuery[] = [];
  for (let cursor = from.getTime(); cursor < to.getTime(); cursor += chunkMilliseconds) {
    chunks.push({ from: new Date(cursor).toISOString(), to: new Date(Math.min(cursor + chunkMilliseconds, to.getTime())).toISOString() });
  }
  return chunks;
}

export function buildStatisticsHeatmap(points: StatisticsTimePoint[], now = new Date()): StatisticsHeatmap {
  const today = utcDay(now);
  const { from } = resolveStatisticsHeatmapRange(now);
  const firstWeekStart = new Date(from);
  const totals = new Map<string, Omit<StatisticsHeatmapDay, 'date' | 'future' | 'totalTokens'>>();

  for (const point of points) {
    const bucket = validDate(point.bucket);
    if (!bucket) continue;
    const key = utcDateKey(bucket);
    const current = totals.get(key) ?? { inputTokens: 0, outputTokens: 0, estimatedCost: 0, currencyCode: points[0]?.currencyCode ?? 'USD' };
    current.inputTokens += Number(point.inputTokens ?? 0);
    current.outputTokens += Number(point.outputTokens ?? 0);
    current.estimatedCost += Number(point.estimatedCost ?? 0);
    // Older backends do not expose coverage; retain their numeric display.
    current.knownCostRecordCount = (current.knownCostRecordCount ?? 0) + (point.knownCostRecordCount
      ?? (point.reestimatedCostRecordCount === undefined && point.unavailableCostRecordCount === undefined ? 1 : 0));
    current.reestimatedCostRecordCount = (current.reestimatedCostRecordCount ?? 0) + (point.reestimatedCostRecordCount ?? 0);
    current.unavailableCostRecordCount = (current.unavailableCostRecordCount ?? 0) + (point.unavailableCostRecordCount ?? 0);
    totals.set(key, current);
  }

  const weeks = Array.from({ length: heatmapWeekCount }, (_, weekIndex): StatisticsHeatmapWeek => {
    const weekStart = new Date(firstWeekStart.getTime() + (weekIndex * 7 * millisecondsPerDay));
    const days = Array.from({ length: 7 }, (_, dayIndex): StatisticsHeatmapDay => {
      const date = new Date(weekStart.getTime() + (dayIndex * millisecondsPerDay));
      const dateKey = utcDateKey(date);
      const total = totals.get(dateKey) ?? { inputTokens: 0, outputTokens: 0, estimatedCost: 0, currencyCode: points[0]?.currencyCode ?? 'USD' };
      return {
        date: dateKey,
        ...total,
        totalTokens: total.inputTokens + total.outputTokens,
        future: date.getTime() > today.getTime(),
      };
    });
    const firstOfMonth = days.find((day) => !day.future && Number(day.date.slice(8, 10)) === 1);
    const monthDateKey = firstOfMonth?.date ?? (weekIndex === 0 ? days[0]?.date : undefined);
    const monthDate = monthDateKey ? new Date(`${monthDateKey}T00:00:00.000Z`) : undefined;
    return {
      start: utcDateKey(weekStart),
      monthLabel: localizeFormatDateLabel(monthDate, { month: 'short', timeZone: 'UTC' }),
      days,
    };
  });

  const visibleDays = weeks.flatMap((week) => week.days).filter((day) => !day.future);
  return {
    weeks,
    hasUsage: visibleDays.some((day) => day.totalTokens > 0 || day.estimatedCost > 0),
    maxTokens: visibleDays.reduce((maximum, day) => Math.max(maximum, day.totalTokens), 0),
    maxCost: visibleDays.reduce((maximum, day) => Math.max(maximum, day.estimatedCost), 0),
  };
}

export function statisticsHeatmapLevel(value: number, maximum: number): StatisticsHeatmapLevel {
  if (!Number.isFinite(value) || !Number.isFinite(maximum) || value <= 0 || maximum <= 0) return 0;
  const normalized = Math.log1p(value) / Math.log1p(maximum);
  return Math.min(4, Math.max(1, Math.ceil(normalized * 4))) as StatisticsHeatmapLevel;
}

export function resolveStatisticsRange(range: StatisticsRange, now = new Date()): { from: string; to: string; bucket: StatisticsBucket } {
  const to = new Date(now);
  const from = new Date(to);
  if (range === '24h') {
    from.setUTCHours(from.getUTCHours() - 24);
    return { from: from.toISOString(), to: to.toISOString(), bucket: 'hour' };
  }
  from.setUTCDate(from.getUTCDate() - Number.parseInt(range, 10));
  return { from: from.toISOString(), to: to.toISOString(), bucket: 'day' };
}

const validDate = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
};

export function formatStatisticsDate(value: string | null | undefined, dateOnly = false): string {
  if (!value) return '—';
  const date = validDate(value);
  if (!date) return '—';
  if (!dateOnly) return localizeFormatDateTime(date);
  return formatDate(value);
}

export function pivotStatisticsTimeseries(points: StatisticsTimePoint[]): { rows: StatisticsTimeseriesRow[]; providers: string[] } {
  const providers = Array.from(new Set(points.map((point) => point.provider))).sort();
  const byBucket = new Map<string, StatisticsTimeseriesRow>();
  for (const point of points) {
    let row = byBucket.get(point.bucket);
    if (!row) {
      const date = validDate(point.bucket);
      const shortLabel = date ? formatDate(point.bucket) : point.bucket;
      row = { bucket: point.bucket, label: formatStatisticsDate(point.bucket, true), shortLabel };
      for (const provider of providers) row[provider] = 0;
      byBucket.set(point.bucket, row);
    }
    row[point.provider] = Number(row[point.provider] ?? 0) + point.inputTokens + point.outputTokens;
  }
  return { rows: Array.from(byBucket.values()).sort((left, right) => left.bucket.localeCompare(right.bucket)), providers };
}

const providerColors: Record<string, string> = {
  openai: 'parrot', claude: 'orange', gemini: 'teal', lmstudio: 'cyan', ollama: 'grape', openrouter: 'blue',
};
const fallbackProviderColors = ['indigo', 'pink', 'lime', 'cyan', 'red'];

export function statisticsProviderColor(provider: string): string {
  const key = provider.trim().toLowerCase();
  if (providerColors[key]) return providerColors[key];
  const hash = Array.from(key).reduce((total, character) => total + character.charCodeAt(0), 0);
  return fallbackProviderColors[hash % fallbackProviderColors.length]!;
}
