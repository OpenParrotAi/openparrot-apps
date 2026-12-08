import { describe, expect, it } from 'vitest';
import { formatUsageDate, formatUsageInteger, formatUsageMoney, usagePresentation } from '../lib/usageFormatting';

describe('usage formatting', () => {
  it('formats integers, sub-dollar precision, and local dates', () => {
    expect(formatUsageInteger(3_755_178)).toBe('3,755,178');
    expect(formatUsageMoney(0.370115)).toBe('$0.370115');
    expect(formatUsageMoney(12.5)).toBe('$12.50');
    expect(formatUsageDate('invalid')).toBe('—');
    expect(formatUsageDate(new Date(2026, 7, 8, 17, 21).toISOString())).toBe('08/08/2026 05:21 PM');
  });

  it('accepts numeric and PascalCase USD payloads', () => {
    expect(usagePresentation({ Kind: 2, State: 3, EstimatedCost: 2.5, MoneyLimit: 4, RemainingAmount: -1, UsageRatio: -0.2 })).toMatchObject({
      kind: 'Money', state: 'Exceeded', usage: '$2.50 / $4.00', remaining: '$0.00', progress: 0,
    });
  });
});
