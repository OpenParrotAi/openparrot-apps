import { enumLabel } from '../../localization/translate';
import { Alert, Select, Stack, Text } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/ipc';
import { useConfirmation } from '../../components/ConfirmationProvider';
import { useLocalization } from '../../localization/store';
import { t } from '../../localization/translate';

export function BillingCurrencySettings() {
  useLocalization();
  const client = useQueryClient();
  const confirm = useConfirmation();
  const query = useQuery({ queryKey: ['settings', 'billing-currency'], queryFn: api.adminGetBillingCurrency });
  const change = useMutation({ mutationFn: (currency: string) => api.adminChangeBillingCurrency(currency, true), onSuccess: async () => {
    await Promise.all([client.invalidateQueries({ queryKey: ['settings', 'billing-currency'] }), client.invalidateQueries({ queryKey: ['settings', 'providers'] })]);
  } });
  return <Stack gap="xs">
    <Select label={t('Billing currency')} data={['USD', 'EUR'].map((value) => ({ value, label: enumLabel(value) }))} value={query.data?.currencyCode ?? null} allowDeselect={false}
      disabled={!query.data || query.data.locked || change.isPending} onChange={async (currency) => {
        if (currency && currency !== query.data?.currencyCode && await confirm({ title: t('Change currency?'), message: t('The currency will change for all providers. Existing numeric prices remain unchanged and will not be converted.'), confirmLabel: t('Change currency') })) change.mutate(currency);
      }} />
    {query.data?.locked && <Text size="sm" c="dimmed">{t('Currency is locked after the first usage or monetary limit.')}</Text>}
    {(query.isError || change.isError) && <Alert color="red">{t('Currency change failed')}</Alert>}
  </Stack>;
}
