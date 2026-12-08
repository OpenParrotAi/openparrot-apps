import { t } from '../localization/translate';
import { Component, type ErrorInfo, type PropsWithChildren, type ReactNode } from 'react';
import { Alert, Button, Group, Stack, Text, Title } from '@mantine/core';
import { IconAlertCircle } from '@tabler/icons-react';

export function AdminPageHeader({ title, action }: { title: string; action?: ReactNode }) {
  return <Group className="admin-page-header" justify="space-between" align="flex-start" wrap="wrap">
    <Title order={1} className="page-title page-header__copy">{title}</Title>
    {action}
  </Group>;
}

interface BoundaryState { error?: Error }
export class AdminErrorBoundary extends Component<PropsWithChildren, BoundaryState> {
  state: BoundaryState = {};
  static getDerivedStateFromError(error: Error): BoundaryState { return { error }; }
  componentDidCatch(_error: Error, _info: ErrorInfo) {
    void _error;
    void _info;
  }
  render() {
    if (!this.state.error) return this.props.children;
    return <div className="page admin-page"><Alert color="red" icon={<IconAlertCircle size={18} />} title={t("Couldn’t open this administrator page")}>
      <Stack gap="sm"><Text>{t("The page encountered invalid or incomplete service data.")}</Text><Button variant="light" color="red" onClick={() => this.setState({ error: undefined })}>{t("Try again")}</Button></Stack>
    </Alert></div>;
  }
}
