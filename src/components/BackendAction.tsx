import { t } from '../localization/translate';
import { cloneElement, type ReactElement } from 'react';
import { useBackendConnection } from '../lib/useBackendConnection';

/** Mark the control that commits a server change; surrounding inputs remain editable. */
export function BackendAction({ children }: { children: ReactElement<{ disabled?: boolean; title?: string }> }) {
  const { writesBlocked } = useBackendConnection();
  return cloneElement(children, {
    disabled: children.props.disabled || writesBlocked,
    title: writesBlocked ? t("Waiting for the backend connection. Your changes have not been submitted.") : children.props.title,
  });
}
