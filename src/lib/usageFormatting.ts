import { formatMoney, formatDateTime } from '../localization/format';
import { t, plural } from '../localization/translate';
import { formatNumber as localizeFormatNumber } from '../localization/format';
import type { UsageLimitStatus } from '../types';

type UsageKind = 'Unlimited' | 'Tokens' | 'Money';
type UsageState = 'Unlimited' | 'Normal' | 'Warning' | 'Exceeded';

const compatibleValue = (status: UsageLimitStatus, key: string) => {
  const record = status as Record<string, unknown>;
  return record[key] ?? record[`${key[0]!.toUpperCase()}${key.slice(1)}`];
};

const numberValue = (status: UsageLimitStatus, key: string) => {
  const value = compatibleValue(status, key);
  if (value === null || value === undefined || value === '') return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
};

export function usageKind(status: UsageLimitStatus): UsageKind {
  const value = compatibleValue(status, 'kind');
  if (value === 1 || String(value).toLowerCase() === 'tokens') return 'Tokens';
  if (value === 2 || ['money', 'usd', 'dollars'].includes(String(value).toLowerCase())) return 'Money';
  return 'Unlimited';
}

export function usageState(status: UsageLimitStatus): UsageState {
  const value = compatibleValue(status, 'state');
  if (value === 3 || String(value).toLowerCase() === 'exceeded') return 'Exceeded';
  if (value === 2 || String(value).toLowerCase() === 'warning') return 'Warning';
  if (value === 1 || ['normal', 'available'].includes(String(value).toLowerCase())) return 'Normal';
  return 'Unlimited';
}

export const formatUsageInteger = (value: number) => localizeFormatNumber(Math.trunc(value));

export function formatUsageMoney(value: number, currencyCode = 'USD') { return formatMoney(value, currencyCode); }
export function formatUsageDate(value: unknown) { return typeof value === 'string' ? formatDateTime(value) : '—'; }

export function usagePresentation(status: UsageLimitStatus) {
  const currency = String(compatibleValue(status, 'currencyCode') ?? 'USD');
  const money = (value: number) => formatMoney(value, currency);
  const kind = usageKind(status);
  const state = usageState(status);
  const totalTokens = numberValue(status, 'totalTokens') ?? 0;
  const estimatedCost = numberValue(status, 'estimatedCost') ?? 0;
  const tokenLimit = numberValue(status, 'tokenLimit') ?? numberValue(status, 'limit');
  const moneyLimit = numberValue(status, 'moneyLimit');
  const remainingTokens = numberValue(status, 'remainingTokens') ?? (kind === 'Tokens' ? numberValue(status, 'remaining') : undefined);
  const remainingAmount = numberValue(status, 'remainingAmount');
  const ratio = numberValue(status, 'usageRatio') ?? 0;
  const usage = kind === 'Tokens'
    ? t('{used} / {limit} tokens', { used: formatUsageInteger(totalTokens), limit: formatUsageInteger(tokenLimit ?? 0) })
    : kind === 'Money'
      ? `${money(estimatedCost)} / ${money(moneyLimit ?? 0)}`
      : `${plural(totalTokens, { one: '{count} token', other: '{count} tokens' }, { count: formatUsageInteger(totalTokens) })} · ${money(estimatedCost)}`;
  const remaining = kind === 'Tokens'
    ? (remainingTokens === undefined ? '—' : plural(Math.max(0, remainingTokens), { one: '{count} token', other: '{count} tokens' }, { count: formatUsageInteger(Math.max(0, remainingTokens)) }))
    : kind === 'Money'
      ? (remainingAmount === undefined ? '—' : money(Math.max(0, remainingAmount)))
      : t('Unlimited');
  return {
    kind,
    state,
    usage,
    remaining,
    progress: Math.max(0, Math.min(100, ratio * 100)),
    periodStart: formatUsageDate(compatibleValue(status, 'periodStartUtc')),
    periodEnd: formatUsageDate(compatibleValue(status, 'periodEndUtc')),
    nextReset: formatUsageDate(compatibleValue(status, 'nextAutomaticResetUtc')),
    hasPartialCost: compatibleValue(status, 'hasPartialCost') === true || String(compatibleValue(status, 'hasPartialCost')).toLowerCase() === 'true',
  };
}
