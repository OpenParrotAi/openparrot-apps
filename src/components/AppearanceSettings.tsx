import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { Button, Group, Paper, Radio, SegmentedControl, SimpleGrid, Stack, Text, useComputedColorScheme, useMantineColorScheme } from '@mantine/core';
import { useAppearance } from './AppearanceProvider';
import { isThemePresetId, themePresets } from '../theme';

export function AppearanceSettings({ embedded = false }: { embedded?: boolean }) {
  useLocalization();
  const { presetId, setPresetId } = useAppearance();
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const mode = useComputedColorScheme('dark', { getInitialValueInEffect: false });
  return <Paper component="section" aria-label={t("Appearance")} className={`glass-panel appearance-settings${embedded ? " profile-settings-card" : ""}`} p="lg" mt={embedded ? 0 : "lg"}>
    <Stack>
      <div><Text fw={700} id="appearance-heading">{t("Appearance")}</Text><Text size="sm" c="dimmed">{t("Applies to this device, including the sign-in screen. Changes are saved automatically.")}</Text></div>
      <Radio.Group label={t("Color preset")} value={presetId} onChange={(id) => { if (isThemePresetId(id)) setPresetId(id); }}>
        <SimpleGrid type={embedded ? "container" : "media"} cols={embedded ? { base: 1, '36rem': 3 } : { base: 1, sm: 3 }} mt="xs">
          {themePresets.map((preset) => <Radio.Card key={preset.id} value={preset.id} className="appearance-preset" aria-label={preset.name}>
            <div className="appearance-preview" aria-hidden="true" style={{ background: preset[mode].background, color: preset[mode].text, borderColor: preset[mode].border }}>
              <span className="appearance-preview__sidebar" style={{ background: preset[mode].shell }} />
              <span className="appearance-preview__panel" style={{ background: preset[mode].panelStrong, borderColor: preset[mode].border }}>
                <span className="appearance-preview__line" style={{ background: preset[mode].subtitle }} />
                <span className="appearance-preview__button" style={{ background: preset[mode].accent }} />
              </span>
            </div>
            <Group gap="sm" mt="sm"><Radio.Indicator iconColor="var(--op-on-accent)" /><Text fw={650}>{preset.name}</Text></Group>
            <Text size="sm" c="dimmed" mt={4}>{preset.description}</Text>
          </Radio.Card>)}
        </SimpleGrid>
      </Radio.Group>
      <div><Text size="sm" fw={500} mb={6} id="appearance-mode-label">{t("Brightness")}</Text>
        <SegmentedControl aria-labelledby="appearance-mode-label" value={colorScheme} onChange={(mode) => {
          if (mode === 'light' || mode === 'dark' || mode === 'auto') setColorScheme(mode);
        }} data={[{ get label() { return t("Light"); }, value: 'light' }, { get label() { return t("Dark"); }, value: 'dark' }, { get label() { return t("System"); }, value: 'auto' }]} />
      </div>
      <Group><Button variant="subtle" onClick={() => { setPresetId('parrot'); setColorScheme('dark'); }}>{t("Reset appearance")}</Button></Group>
    </Stack>
  </Paper>;
}
