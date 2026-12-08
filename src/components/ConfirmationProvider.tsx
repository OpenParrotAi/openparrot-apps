import { useLocalization } from '../localization/store';
import { t, plural } from '../localization/translate';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type PropsWithChildren } from 'react';
import { Alert, Button, getDefaultZIndex, Group, Modal, Stack, Text } from '@mantine/core';
import type { DeletionImpact } from '../types';

export interface ConfirmationOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  dangerous?: boolean;
  impact?: DeletionImpact;
  impactError?: boolean;
  impactConsequence?: string;
}

type Confirm = (options: ConfirmationOptions) => Promise<boolean>;
const ConfirmationContext = createContext<Confirm | null>(null);
const MAX_VISIBLE_REFERENCES = 10;

const referenceLabel = (reference: DeletionImpact['references'][number]) =>
  reference.parentDisplayName ? `${reference.displayName} (${reference.parentDisplayName})` : reference.displayName;

export function confirmationFallbackText(options: ConfirmationOptions) {
  const lines = [options.title, '', options.message];
  if (options.impactError) {
    lines.push('', t('References could not be checked. Deleting may affect other configuration.'));
  } else if (options.impact && options.impact.totalReferenceCount > 0) {
    lines.push('', plural(options.impact.totalReferenceCount, { one: 'Referenced by {count} live configuration', other: 'Referenced by {count} live configurations' }) + ':');
    lines.push(...options.impact.references.slice(0, MAX_VISIBLE_REFERENCES).map((reference) => `- ${referenceLabel(reference)}`));
    const omitted = Math.max(0, options.impact.references.length - MAX_VISIBLE_REFERENCES) + options.impact.hiddenReferenceCount;
    if (omitted > 0) lines.push('- ' + plural(omitted, { one: '{count} additional reference', other: '{count} additional references' }));
    if (options.impactConsequence) lines.push('', options.impactConsequence);
  }
  return lines.join('\n');
}

export function ConfirmationProvider({ children }: PropsWithChildren) {
  useLocalization();
  const [options, setOptions] = useState<ConfirmationOptions | null>(null);
  const resolver = useRef<((confirmed: boolean) => void) | null>(null);

  const finish = useCallback((confirmed: boolean) => {
    resolver.current?.(confirmed);
    resolver.current = null;
    setOptions(null);
  }, []);

  const confirm = useCallback<Confirm>((next) => new Promise((resolve) => {
    resolver.current?.(false);
    resolver.current = resolve;
    setOptions(next);
  }), []);

  useEffect(() => () => {
    resolver.current?.(false);
    resolver.current = null;
  }, []);

  return <ConfirmationContext.Provider value={confirm}>
    {children}
    <Modal
      opened={Boolean(options)}
      onClose={() => finish(false)}
      title={options?.title}
      centered
      zIndex={getDefaultZIndex('max')}
      closeButtonProps={{ 'aria-label': t("Cancel confirmation") }}
    >
      <Stack>
        <Text>{options?.message}</Text>
        {options?.impactError && <Alert color="orange" title={t("References could not be checked")}>
          {t("Deleting may affect other configuration. You can still continue.")} </Alert>}
        {!options?.impactError && options?.impact && options.impact.totalReferenceCount > 0 && <Alert color="orange" title={plural(options.impact.totalReferenceCount, { one: 'Referenced by {count} live configuration', other: 'Referenced by {count} live configurations' })}>
          <Stack gap={4}>
            {options.impact.references.slice(0, MAX_VISIBLE_REFERENCES).map((reference, index) =>
              <Text size="sm" key={`${reference.kind}:${reference.resourceId}:${index}`}>• {referenceLabel(reference)}{reference.detail ? t(" — {arg0}", { arg0: reference.detail }) : ''}</Text>)}
            {(options.impact.references.length > MAX_VISIBLE_REFERENCES || options.impact.hiddenReferenceCount > 0) && <Text size="sm" fw={600}>
              {options.impact.references.length > MAX_VISIBLE_REFERENCES ? plural(options.impact.references.length - MAX_VISIBLE_REFERENCES, { one: '{count} more visible reference. ', other: '{count} more visible references. ' }) : ''}
              {options.impact.hiddenReferenceCount > 0 ? plural(options.impact.hiddenReferenceCount, { one: '{count} additional reference cannot be shown.', other: '{count} additional references cannot be shown.' }) : ''}
            </Text>}
            {options.impactConsequence && <Text size="sm" mt="xs">{options.impactConsequence}</Text>}
          </Stack>
        </Alert>}
        <Group justify="flex-end">
          <Button variant="subtle" color="gray" onClick={() => finish(false)}>{options?.cancelLabel ?? t("Cancel")}</Button>
          <Button color={options?.dangerous === false ? 'parrot' : 'red'} onClick={() => finish(true)}>{options?.confirmLabel ?? t("Delete")}</Button>
        </Group>
      </Stack>
    </Modal>
  </ConfirmationContext.Provider>;
}

export function useConfirmation() {
  const confirm = useContext(ConfirmationContext);
  return confirm ?? (async (options: ConfirmationOptions) => window.confirm(confirmationFallbackText(options)));
}
