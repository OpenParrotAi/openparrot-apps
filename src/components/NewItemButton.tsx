import { IconPlus } from '@tabler/icons-react';
import { useMobilePageHeader } from '../mobile/MobilePageHeader';
import { IconAction } from './IconAction';

export function NewItemButton({
  label,
  disabled = false,
  loading = false,
  onClick,
}: {
  label: string;
  disabled?: boolean;
  loading?: boolean;
  onClick(): void;
}) {
  const mobileHeader = useMobilePageHeader();

  if (mobileHeader) {
    return <IconAction
      label={label}
      className="mobile-page-create-trigger"
      data-testid="mobile-page-create-trigger"
      disabled={disabled}
      loading={loading}
      size="lg"
      variant="subtle"
      onClick={onClick}
    ><IconPlus size={24} /></IconAction>;
  }

  return <IconAction label={label} size="md" disabled={disabled} loading={loading} onClick={onClick}><IconPlus size={18} /></IconAction>;
}
