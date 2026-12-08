import { useLocalization } from '../../localization/store';
import { t } from '../../localization/translate';
import { Card, Group, Stack } from '@mantine/core';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { Navigate, NavLink, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { AdminPageHeader } from '../AdminPage';
import { ActionButton, ActionGlyph } from './SettingsShared';
import { WorkspaceSettingsPage } from './WorkspaceSettingsPage';
import { ProvidersSettingsPage } from './ProvidersSettingsPage';
import { ChannelsSettingsPage } from './ChannelsSettingsPage';
import { EmailSettingsPage } from './EmailSettingsPage';
import { ExternalToolsSettingsPage } from './ExternalToolsSettingsPage';
import { queryKeys } from '../../lib/query';
import { MonitoringSettingsPage } from './MonitoringSettingsPage';

const navigation = [
  ['Workspace', '/settings/workspace'], ['Providers', '/settings/providers'], ['Channels', '/settings/channels'],
  ['Email', '/settings/email'], ['Monitoring', '/settings/monitoring'], ['Integrations', '/settings/integrations'],
] as const;

function SettingsLayout() {
  useLocalization();
  const location = useLocation(); const queryClient = useQueryClient(); const isFetching = useIsFetching();
  const refreshKeys = location.pathname.endsWith('/workspace') ? [['settings', 'workspace'], ['settings', 'chat-history']]
    : location.pathname.endsWith('/providers') ? [['settings', 'providers']]
      : location.pathname.endsWith('/channels') ? [['settings', 'telegram'], queryKeys.adminAgents, ['admin', 'users']]
        : location.pathname.endsWith('/email') ? [['settings', 'email'], ['settings', 'email-polling'], ['settings', 'email-rules'], queryKeys.adminAgents]
          : location.pathname.endsWith('/integrations') ? [['settings', 'search'], ['admin', 'tools'], ['settings', 'mcp']]
            : location.pathname.endsWith('/monitoring') ? [['settings', 'monitoring']] : [];
  const refresh = () => Promise.all(refreshKeys.map((key) => queryClient.invalidateQueries({ queryKey: key })));
  return <Stack gap="lg">
    <AdminPageHeader title={t("Settings")} action={<ActionGlyph action="refresh" label={t("Refresh settings")} loading={isFetching > 0} disabled={!refreshKeys.length} onClick={() => void refresh()}/>}/>
    <Card className="glass-panel settings-nav-card"><Group className="settings-subnav" gap="sm">{navigation.map(([label, to]) => <ActionButton key={to} action="open" component={NavLink} to={to} hideIcon variant={location.pathname === to ? 'filled' : 'subtle'} color={location.pathname === to ? 'accent' : 'gray'}>{label}</ActionButton>)}</Group></Card>
    <Outlet/>
  </Stack>;
}

export function SettingsPage() {
  useLocalization();
  return <Routes><Route element={<SettingsLayout/>}><Route index element={<Navigate to="workspace" replace/>}/><Route path="workspace" element={<WorkspaceSettingsPage/>}/><Route path="providers" element={<ProvidersSettingsPage/>}/><Route path="channels" element={<ChannelsSettingsPage/>}/><Route path="email" element={<EmailSettingsPage/>}/><Route path="external-tools" element={<Navigate to="/settings/integrations" replace/>}/><Route path="monitoring" element={<MonitoringSettingsPage/>}/><Route path="integrations" element={<ExternalToolsSettingsPage/>}/><Route path="*" element={<Navigate to="workspace" replace/>}/></Route></Routes>;
}
