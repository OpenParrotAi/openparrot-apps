import { useLocalization } from './localization/store';
import { t } from './localization/translate';
import { Alert, Button, Center, Loader, Stack } from '@mantine/core';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth/AuthContext';
import { LoginPage } from './auth/LoginPage';
import { useAppEnvironment } from './lib/environment';
import { MobileShell } from './mobile/MobileShell';
import { Shell } from './Shell';
import { AppStatusNotices, CompatibilityBlocker } from './components/AppStatusNotices';
import { BackendConnectionNotice } from './components/BackendConnectionNotice';
import { useAppStatus } from './lib/appStatus';

export default function App() {
  useLocalization();
  const { session, loading: authLoading, initializationError, retryInitialization } = useAuth();
  const { environment, loading: environmentLoading, error: environmentError, retry: retryEnvironment } = useAppEnvironment();
  const { compatibility } = useAppStatus();

  if (initializationError || environmentError) {
    return <Center mih="100dvh" p="xl"><Alert color="red" title={t("Could not start OpenParrotAI")} maw={480}>
      <Stack><div>{environmentError ?? initializationError}</div><Button onClick={() => {
        if (initializationError) retryInitialization();
        if (environmentError) retryEnvironment();
      }}>{t("Try again")}</Button></Stack>
    </Alert></Center>;
  }
  let content;
  if (authLoading || environmentLoading || !environment) {
    content = <Center h="100dvh"><Loader aria-label={t("Loading application")} /></Center>;
  } else if (compatibility.state === 'incompatible') {
    content = <CompatibilityBlocker />;
  } else if (!session?.authenticated) {
    content = <><BackendConnectionNotice /><LoginPage /></>;
  } else {
    const shell = environment.surface === 'mobile' ? <MobileShell /> : <Shell />;
    content = (
      <Routes>
        <Route path="/" element={<Navigate to="/chats" replace />} />
        <Route path="*" element={shell} />
      </Routes>
    );
    if (environment.surface === 'desktop') return content;
  }

  return <><AppStatusNotices />{content}</>;
}
