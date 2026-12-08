import { Alert, Paper, Select, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { useState } from 'react';
import { dateFormats, supportedTimeZones, type LocalizationPreferences } from '../localization/preferences';
import { useLocalization } from '../localization/store';
import { saveLocalizationPreferences } from '../localization/account';
import { formatDateTime, formatNumber } from '../localization/format';
import { t } from '../localization/translate';

export function LocalizationSettings({ embedded = false }: { embedded?: boolean }) {
  const preferences = useLocalization();
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const change = async (patch: Partial<LocalizationPreferences>) => {
    setSaving(true); setError(false);
    try { await saveLocalizationPreferences({ ...preferences, ...patch }); }
    catch { setError(true); }
    finally { setSaving(false); }
  };
  const saveError = <Alert color="red">{t('Settings could not be saved. Try again.')}</Alert>;
  const language = <Select disabled={saving} label={t('Language')} value={preferences.language} allowDeselect={false} data={[{ value: 'en', get label() { return t("English"); } }, { value: 'de', get label() { return t("Deutsch"); } }]} onChange={(language) => { if (language === 'en' || language === 'de') void change({ language }); }} />;
  const regionFields = <>
    <Select disabled={saving} label={t('Date format')} value={preferences.dateFormat} allowDeselect={false} data={[...dateFormats]} onChange={(dateFormat) => { if (dateFormat) void change({ dateFormat: dateFormat as LocalizationPreferences['dateFormat'] }); }} />
    <Select disabled={saving} label={t('Number format')} value={preferences.numberLocale} allowDeselect={false} data={[{ value: 'en-US', get label() { return t("1,234.56"); } }, { value: 'de-DE', get label() { return t("1.234,56"); } }]} onChange={(numberLocale) => { if (numberLocale === 'en-US' || numberLocale === 'de-DE') void change({ numberLocale }); }} />
    <Select disabled={saving} label={t('Time format')} value={preferences.hourCycle} allowDeselect={false} data={[{ value: 'h12', label: t('12 hours') }, { value: 'h23', label: t('24 hours') }]} onChange={(hourCycle) => { if (hourCycle === 'h12' || hourCycle === 'h23') void change({ hourCycle }); }} />
    <Select disabled={saving} searchable label={t('Time zone')} value={preferences.timeZone} allowDeselect={false} data={supportedTimeZones.map((value) => ({ value, label: value === 'system' ? t('Device time zone') : value }))} onChange={(timeZone) => { if (timeZone) void change({ timeZone }); }} />
  </>;
  const preview = <Text size="sm" c="dimmed">{t('Preview')}: {formatDateTime(new Date('2026-10-10T13:45:00Z'), preferences)} · {formatNumber(1234567.89, {}, preferences)}</Text>;
  return <Paper component="section" aria-label={t('Language and region')} className={`glass-panel${embedded ? " profile-settings-card" : ""}`} p="lg" mt={embedded ? 0 : "lg"}><Stack>
    <Title order={3}>{t('Language and region')}</Title>
    {error && saveError}
    <SimpleGrid type={embedded ? "container" : "media"} cols={embedded ? { base: 1, '30rem': 2, '45rem': 3 } : { base: 1, sm: 2, lg: 3 }}>
      {language}
      {regionFields}
    </SimpleGrid>
    {preview}
  </Stack></Paper>;
}
