import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { IconRefresh } from '@tabler/icons-react';
import { useMobilePageHeader } from '../mobile/MobilePageHeader';
import { IconAction } from './IconAction';

export function PageRefreshButton({
  disabled = false,
  loading = false,
  mobileOnly = false,
  onClick,
}: {
  disabled?: boolean;
  loading?: boolean;
  mobileOnly?: boolean;
  onClick(): void;
}) {
  useLocalization();
  const mobileHeader = useMobilePageHeader();

  if (mobileHeader) {
    return <IconAction
      label={t("Refresh")}
      className="mobile-page-refresh-trigger"
      data-testid="mobile-page-refresh-trigger"
      disabled={disabled}
      loading={loading}
      size="lg"
      variant="subtle"
      onClick={onClick}
    ><IconRefresh size={24} /></IconAction>;
  }

  if (mobileOnly) return null;
  return <IconAction label={t("Refresh")} variant="light" size="md" disabled={disabled} loading={loading} onClick={onClick}><IconRefresh size={18} /></IconAction>;
}
