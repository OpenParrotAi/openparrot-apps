import { getLocalization } from './store';
import type { LocalizationPreferences } from './preferences';

const missing = '—';
const zone = (p: LocalizationPreferences) => p.timeZone === 'system' ? undefined : p.timeZone;
export function formatDate(value: string | Date | number | null | undefined, p = getLocalization()): string {
  if (value === null || value === undefined || value === '') return missing;
  // Calendar dates carry no time zone and must never shift to the preceding day.
  const dateOnly = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return missing;
  if (dateOnly && date.toISOString().slice(0, 10) !== value) return missing;
  const parts = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: dateOnly ? 'UTC' : zone(p) }).formatToParts(date);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return p.dateFormat.replace('YYYY', part('year')).replace('MM', part('month')).replace('DD', part('day'));
}
export function formatTime(value: string | Date | number | null | undefined, p = getLocalization()): string {
  if (value === null || value === undefined || value === '') return missing;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(p.language, { hour: '2-digit', minute: '2-digit', hourCycle: p.hourCycle, timeZone: zone(p) }).format(date) : missing;
}
export function formatDateTime(value: string | Date | number | null | undefined, p = getLocalization()): string {
  const date = formatDate(value, p);
  return date === missing || (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) ? date : `${date} ${formatTime(value, p)}`;
}
export const formatNumber = (value: number | null | undefined, options: Intl.NumberFormatOptions = {}, p = getLocalization()) => typeof value === 'number' && Number.isFinite(value) ? new Intl.NumberFormat(p.numberLocale, options).format(value) : missing;
export const formatMoney = (value: number, currencyCode: string, p = getLocalization()) => /^[A-Z]{3}$/.test(currencyCode) ? formatNumber(value, { style: 'currency', currency: currencyCode, minimumFractionDigits: 2, maximumFractionDigits: 6 }, p) : missing;
export const formatRelativeTime = (value: number, unit: Intl.RelativeTimeFormatUnit, p = getLocalization()) => Number.isFinite(value) ? new Intl.RelativeTimeFormat(p.language, { numeric: 'auto' }).format(value, unit) : missing;
export const formatUnit = (value: number, unit: string, p = getLocalization()) => formatNumber(value, { style: 'unit', unit, maximumFractionDigits: 1 }, p);
export function numberInputProps(p = getLocalization()) {
  return { decimalSeparator: p.numberLocale === 'de-DE' ? ',' : '.', thousandSeparator: p.numberLocale === 'de-DE' ? '.' : ',' };
}

export const localizedNumberFormat = (options: Intl.NumberFormatOptions = {}) => ({
  format: (value: number) => formatNumber(value, options),
});
export function formatDateLabel(value: string | Date | number | null | undefined, options: Intl.DateTimeFormatOptions, p = getLocalization()) {
  if (value == null) return missing;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(p.language, { ...options, hourCycle: p.hourCycle, timeZone: options.timeZone ?? zone(p) }).format(date) : missing;
}

// Cron wall-clock times stay in their configured job zone. Only their clock
// notation changes; applying the display zone here would alter their meaning.
export function formatWallTime(hour: number, minute: number, p = getLocalization()) {
  return formatTime(new Date(Date.UTC(2000, 0, 1, hour, minute)), { ...p, timeZone: 'UTC' });
}
