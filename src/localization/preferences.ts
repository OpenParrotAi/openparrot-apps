import timeZones from './timeZones.json';

export const languages = ['en', 'de'] as const;
export const dateFormats = ['DD.MM.YYYY', 'DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'] as const;
export const numberLocales = ['en-US', 'de-DE'] as const;
export const hourCycles = ['h12', 'h23'] as const;
export const supportedTimeZones: readonly string[] = ['system', ...timeZones];
export interface LocalizationPreferences {
  language: typeof languages[number];
  dateFormat: typeof dateFormats[number];
  numberLocale: typeof numberLocales[number];
  hourCycle: typeof hourCycles[number];
  timeZone: string;
}
export function isLocalizationPreferences(value: unknown): value is LocalizationPreferences {
  if (!value || typeof value !== 'object') return false;
  const p = value as Record<string, unknown>;
  return languages.includes(p.language as never) && dateFormats.includes(p.dateFormat as never)
    && numberLocales.includes(p.numberLocale as never) && hourCycles.includes(p.hourCycle as never)
    && typeof p.timeZone === 'string' && supportedTimeZones.includes(p.timeZone);
}
export function systemPreferences(locale = navigator.language): LocalizationPreferences {
  let options: Intl.ResolvedDateTimeFormatOptions;
  try { options = new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions(); }
  catch { options = new Intl.DateTimeFormat('en-US', { hour: 'numeric' }).resolvedOptions(); }
  const language = locale.toLowerCase().startsWith('de') ? 'de' : 'en';
  let dateFormat: LocalizationPreferences['dateFormat'] = 'MM/DD/YYYY';
  let numberLocale: LocalizationPreferences['numberLocale'] = 'en-US';
  try {
    const sample = new Date(Date.UTC(2006, 10, 22));
    const parts = new Intl.DateTimeFormat(locale, { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'UTC' }).formatToParts(sample);
    const pattern = parts.map((part) => (({ year: 'YYYY', month: 'MM', day: 'DD' } as Record<string, string>)[part.type] ?? part.value)).join('');
    if (dateFormats.includes(pattern as never)) dateFormat = pattern as LocalizationPreferences['dateFormat'];
    const decimal = new Intl.NumberFormat(locale).formatToParts(1.1).find((part) => part.type === 'decimal')?.value;
    if (decimal === ',') numberLocale = 'de-DE';
  } catch { /* Unsupported system formats use published English defaults. */ }
  return { language, dateFormat, numberLocale, hourCycle: options.hour12 ? 'h12' : 'h23', timeZone: 'system' };
}
