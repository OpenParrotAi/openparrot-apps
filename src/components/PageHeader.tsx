import { Group, Title } from '@mantine/core';
import { MobilePageHeaderActions, useMobilePageHeader } from '../mobile/MobilePageHeader';

export function PageHeader({ title, actions }: { title: string; actions?: React.ReactNode }) {
  const mobileHeader = useMobilePageHeader();
  if (mobileHeader) return <MobilePageHeaderActions>{actions}</MobilePageHeaderActions>;

  return <div className="page-header">
    <Title order={1} className="page-title page-header__copy">{title}</Title>
    {actions && <Group className="page-header__actions">{actions}</Group>}
  </div>;
}
