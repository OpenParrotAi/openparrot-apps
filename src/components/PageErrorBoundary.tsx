import { t } from '../localization/translate';
import { Component, type ErrorInfo, type PropsWithChildren } from 'react';
import { Alert, Button, Stack, Text } from '@mantine/core';
import { IconAlertTriangle } from '@tabler/icons-react';

interface PageErrorBoundaryState {
  error?: Error;
}

export class PageErrorBoundary extends Component<PropsWithChildren, PageErrorBoundaryState> {
  state: PageErrorBoundaryState = {};

  static getDerivedStateFromError(error: Error): PageErrorBoundaryState {
    return { error };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    void _error;
    void _info;
  }

  render() {
    if (!this.state.error) return this.props.children;
    return <div className="page">
      <Alert color="red" icon={<IconAlertTriangle size={18} />} title={t("Couldn’t open this page")}>
        <Stack gap="sm">
          <Text>{t("The page encountered invalid or incomplete application data. Navigation remains available.")}</Text>
          <Button color="red" variant="light" size="xs" onClick={() => this.setState({ error: undefined })}>{t("Try again")}</Button>
        </Stack>
      </Alert>
    </div>;
  }
}
