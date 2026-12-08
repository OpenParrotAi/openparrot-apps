import { setLocalization } from '../localization/store';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildSchedule, describeSchedule, jobIdFromName, parseSchedule, validCron } from '../lib/jobSchedule';

describe('job scheduling helpers', () => {
  beforeEach(() => setLocalization({ language: 'en', dateFormat: 'MM/DD/YYYY', numberLocale: 'en-US', hourCycle: 'h23', timeZone: 'Pacific/Auckland' }));
  it.each([
    ['0 19 * * *', 'daily', 'Daily at 19:00'],
    ['30 8 * * 1-5', 'weekdays', 'Weekdays at 08:30'],
    ['15 10 * * 3', 'weekly', 'Weekly on weekday 3 at 10:15'],
    ['0 7 12 * *', 'monthly', 'Monthly on day 12 at 07:00'],
    ['*/20 * * * *', 'every-minutes', 'Every 20 minutes'],
    ['5 */3 * * *', 'every-hours', 'Every 3 hours at minute 5'],
  ])('parses %s as %s', (cron, preset, description) => {
    expect(parseSchedule(cron).preset).toBe(preset);
    expect(buildSchedule(parseSchedule(cron))).toBe(cron);
    expect(describeSchedule(cron)).toBe(description);
  });

  it('preserves custom cron and validates the five-field contract', () => {
    expect(buildSchedule(parseSchedule('0 8 1,15 * 1'))).toBe('0 8 1,15 * 1');
    expect(validCron('0 8 1,15 * 1')).toBe(true);
    expect(validCron('0 8 * *')).toBe(false);
    expect(validCron('not cron syntax at all')).toBe(false);
  });

  it('generates stable safe job identifiers', () => {
    expect(jobIdFromName(' Daily Sardinia! ')).toBe('daily-sardinia');
    expect(jobIdFromName('---')).toBe('');
  });
});
