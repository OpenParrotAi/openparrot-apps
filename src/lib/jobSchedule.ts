import { t, plural } from '../localization/translate';
import { formatNumber, formatWallTime } from '../localization/format';
export type SchedulePreset = 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'every-minutes' | 'every-hours' | 'custom';
export interface VisualSchedule { preset: SchedulePreset; minute: number; hour: number; weekday: number; dayOfMonth: number; interval: number; raw: string }

export function parseSchedule(rawValue: string): VisualSchedule {
  const raw = rawValue.trim() || '0 9 * * *';
  const [minute = '0', hour = '9', day = '*', month = '*', weekday = '*'] = raw.split(/\s+/);
  const base = { minute: Number(minute) || 0, hour: Number(hour) || 0, weekday: Number(weekday) || 1, dayOfMonth: Number(day) || 1, interval: 15, raw };
  if (/^\*\/\d+$/.test(minute) && hour === '*' && day === '*' && month === '*' && weekday === '*') return { ...base, preset: 'every-minutes', interval: Number(minute.slice(2)) };
  if (/^\*\/\d+$/.test(hour) && day === '*' && month === '*' && weekday === '*') return { ...base, preset: 'every-hours', interval: Number(hour.slice(2)) };
  if (day === '*' && month === '*' && weekday === '1-5') return { ...base, preset: 'weekdays' };
  if (day === '*' && month === '*' && /^\d$/.test(weekday)) return { ...base, preset: 'weekly' };
  if (/^\d+$/.test(day) && month === '*' && weekday === '*') return { ...base, preset: 'monthly' };
  if (day === '*' && month === '*' && weekday === '*') return { ...base, preset: 'daily' };
  return { ...base, preset: 'custom' };
}

export function buildSchedule(value: VisualSchedule) {
  if (value.preset === 'custom') return value.raw.trim();
  if (value.preset === 'every-minutes') return `*/${value.interval} * * * *`;
  if (value.preset === 'every-hours') return `${value.minute} */${value.interval} * * *`;
  if (value.preset === 'weekdays') return `${value.minute} ${value.hour} * * 1-5`;
  if (value.preset === 'weekly') return `${value.minute} ${value.hour} * * ${value.weekday}`;
  if (value.preset === 'monthly') return `${value.minute} ${value.hour} ${value.dayOfMonth} * *`;
  return `${value.minute} ${value.hour} * * *`;
}

export function describeSchedule(raw: string) {
  const value = parseSchedule(raw);
  const time = formatWallTime(value.hour, value.minute);
  if (value.preset === 'daily') return t("Daily at {time}", { time });
  if (value.preset === 'weekdays') return t("Weekdays at {time}", { time });
  if (value.preset === 'weekly') return t("Weekly on weekday {weekday} at {time}", { weekday: formatNumber(value.weekday), time });
  if (value.preset === 'monthly') return t("Monthly on day {day} at {time}", { day: formatNumber(value.dayOfMonth), time });
  if (value.preset === 'every-minutes') return plural(value.interval, { one: 'Every {count} minute', other: 'Every {count} minutes' }, { count: formatNumber(value.interval) });
  if (value.preset === 'every-hours') return plural(value.interval, { one: 'Every {count} hour at minute {minute}', other: 'Every {count} hours at minute {minute}' }, { count: formatNumber(value.interval), minute: formatNumber(value.minute) });
  return raw;
}

export const validCron = (value: string) => {
  const fields = value.trim().split(/\s+/);
  return fields.length === 5 && fields.every((field) => field.length > 0 && /^[\d*/?,\-LW#]+$/i.test(field));
};
export const jobIdFromName = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
