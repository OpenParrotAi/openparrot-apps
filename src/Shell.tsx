import { ProjectsPage } from './pages/ProjectsPage';
import { useLocalization } from './localization/store';
import { t } from './localization/translate';
import { BackendConnectionNotice } from './components/BackendConnectionNotice';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { AppShell, Burger, Divider, Group, Image, Loader, NavLink, ScrollArea, Stack, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { useDisclosure, useMediaQuery } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import { IconActivity, IconAdjustments, IconBriefcase, IconCalendarClock, IconChartHistogram, IconCpu, IconHierarchy3, IconLayoutSidebarLeftCollapse, IconLayoutSidebarLeftExpand, IconListCheck, IconMessages, IconPuzzle, IconRobot, IconTools, IconUsers } from '@tabler/icons-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { GlobalStatus } from './components/GlobalStatus';
import { AppStatusNotices } from './components/AppStatusNotices';
import { AboutPage } from './pages/AboutPage';
import { ChatsPage } from './pages/ChatsPage';
import { TasksPage } from './pages/TasksPage';
import { PersonalVaultPage, WorkflowResultsPage } from './pages/WorkspacesPage';
import { LegacyWorkspacesRedirect } from './pages/LegacyWorkspacesRedirect';
import { WorkflowsPage } from './pages/WorkflowsPage';
import { JobsPage } from './pages/JobsPage';
import { SkillsPage } from './pages/SkillsPage';
import { ProfilePage } from './pages/ProfilePage';
import { UserAvatar } from './components/UserAvatar';
import { useAuth } from './auth/AuthContext';
import { PageErrorBoundary } from './components/PageErrorBoundary';
import { api } from './lib/ipc';
import { queryKeys } from './lib/query';
import { asRecord } from './types';
import { IconAction } from './components/IconAction';

const navigationDestinations = [
  { path:'/projects', get label() { return t('Projects'); }, icon:IconBriefcase }, { path:'/chats', get label() { return t("Chats"); }, icon:IconMessages }, { path:'/tasks', get label() { return t("Tasks"); }, icon:IconListCheck },
  { path:'/vault', get label() { return t("Personal Vault"); }, icon:IconBriefcase }, { path:'/workflows', get label() { return t("Workflows"); }, icon:IconHierarchy3 },
  { path:'/jobs', get label() { return t("Jobs"); }, icon:IconCalendarClock }, { path:'/skills', get label() { return t("Skills"); }, icon:IconPuzzle },
];
const pages: Record<string, React.ComponentType<{ initialAgentId?: string; isActive?: boolean; mobileSurface?: boolean }>> = { '/projects': ProjectsPage, '/chats': ChatsPage, '/tasks': TasksPage, '/workspaces': LegacyWorkspacesRedirect, '/vault': PersonalVaultPage, '/workflows/results': WorkflowResultsPage, '/workflows': WorkflowsPage, '/jobs': JobsPage, '/skills': SkillsPage, '/profile': ProfilePage, '/about': AboutPage };
const AdminRouter = lazy(() => import('./admin/AdminRouter').then((module) => ({ default: module.AdminRouter })));
const adminDestinations = [
  { path:'/agents', get label() { return t("Agents"); }, icon:IconRobot }, { path:'/settings', get label() { return t("Settings"); }, icon:IconAdjustments },
  { path:'/tools', get label() { return t("Tools"); }, icon:IconTools }, { path:'/statistics', get label() { return t("Statistics"); }, icon:IconChartHistogram },
  { path:'/compute', get label() { return t("Monitoring"); }, icon:IconCpu },
  { path:'/operations', get label() { return t("Operations"); }, icon:IconActivity }, { path:'/users', get label() { return t("Users"); }, icon:IconUsers },
];
const isAdminRoute = (path: string) => adminDestinations.some((item) => path === item.path || path.startsWith(`${item.path}/`));
const desktopLayoutStyle = { '--op-page-max-width': '1920px' } as CSSProperties;

export function Shell() {
  useLocalization();
  const { session } = useAuth();
  const profileQuery = useQuery({ queryKey: queryKeys.profile, queryFn: api.getProfile, enabled: Boolean(session?.authenticated), staleTime: 60_000 });
  const profile = asRecord(profileQuery.data);
  const displayName = String(profile.displayName ?? profile.DisplayName ?? session?.displayName ?? session?.email ?? 'User');
  const email = session?.email ?? String(profile.email ?? '');
  const [opened, { close: closeDrawer, toggle: toggleDrawer }] = useDisclosure(false); const [desktopNavigationCollapsed, desktopNavigation] = useDisclosure(false); const location = useLocation(); const navigate = useNavigate();
  const desktopViewport = useMediaQuery('(min-width: 48em)', false, { getInitialValueInEffect: false });
  const showCollapsedTooltips = desktopViewport && desktopNavigationCollapsed;
  const [activityNotices, setActivityNotices] = useState<HTMLDivElement | null>(null);
  const isAdmin = session?.role?.toLowerCase() === 'admin'; const adminActive = isAdminRoute(location.pathname); const active = pages[location.pathname] ? location.pathname : adminActive ? location.pathname : '/chats'; const userActive = pages[active] ? active : '/chats'; const [visited, setVisited] = useState(() => new Set([userActive])); const [agentId, setAgentId] = useState<string>();
  useEffect(() => setVisited((current) => new Set(current).add(userActive)), [userActive]);
  useEffect(() => { if (adminActive && !isAdmin) navigate('/chats', { replace: true }); }, [adminActive, isAdmin, navigate]);
  const content = useMemo(() => Object.entries(pages).map(([path, Page]) => visited.has(path) ? <div key={path} hidden={adminActive || active!==path} className="page-scroll"><PageErrorBoundary><Page initialAgentId={path==='/chats'?agentId:undefined} isActive={!adminActive && active===path}/></PageErrorBoundary></div> : null), [active, visited, agentId, adminActive]);
  const go = useCallback((path: string) => { navigate(path); closeDrawer(); }, [navigate, closeDrawer]);
  const openCompute = useCallback(() => go('/compute'), [go]);
  return <AppShell className="desktop-shell" data-testid="desktop-shell" data-navigation-collapsed={desktopNavigationCollapsed} data-drawer-open={opened} style={desktopLayoutStyle} navbar={{width:desktopViewport && desktopNavigationCollapsed ? 72 : 248,breakpoint:'sm',collapsed:{mobile:!opened}}} padding={0}>
    <Burger className="shell-menu-toggle" opened={opened} onClick={toggleDrawer} hiddenFrom="sm" size="sm" aria-label={t("Toggle navigation")} aria-controls="shell-navigation" aria-expanded={opened}/>
    <AppShell.Navbar id="shell-navigation" className="shell-navbar">
      <IconAction className="shell-navigation-toggle" variant="filled" color="accent" size="lg" visibleFrom="sm" onClick={desktopNavigation.toggle} label={desktopNavigationCollapsed ? t("Expand navigation") : t("Collapse navigation")} aria-controls="shell-navigation" aria-expanded={!desktopNavigationCollapsed}>
        {desktopNavigationCollapsed ? <IconLayoutSidebarLeftExpand size={22}/> : <IconLayoutSidebarLeftCollapse size={22}/>}
      </IconAction>
      <AppShell.Section grow component={ScrollArea}><Stack gap={5}>
        {navigationDestinations.map((item)=><Tooltip key={item.path} label={item.label} position="right" disabled={!showCollapsedTooltips}><NavLink component="button" type="button" className="nav-link" active={active===item.path || (item.path === '/workflows' && active === '/workflows/results')} label={item.label} aria-label={item.label} leftSection={<item.icon size={20}/>} onClick={()=>go(item.path)} variant="light"/></Tooltip>)}
        {isAdmin&&<><Divider my="sm"/><Text className="shell-admin-label" size="xs" fw={800} c="var(--op-accent-text)" px="sm">{t("ADMIN")}</Text>{adminDestinations.map((item)=><Tooltip key={item.path} label={item.label} position="right" disabled={!showCollapsedTooltips}><NavLink component="button" type="button" className="nav-link" active={active===item.path||active.startsWith(`${item.path}/`)} label={item.label} aria-label={item.label} leftSection={<item.icon size={20}/>} onClick={()=>go(item.path)} variant="light"/></Tooltip>)}</>}
      </Stack></AppShell.Section>
      <AppShell.Section className="shell-footer">
        <GlobalStatus
          sidebar={showCollapsedTooltips ? 'collapsed' : 'expanded'}
          noticeTarget={activityNotices}
          isAdmin={isAdmin}
          onOpenAgent={(id) => { setAgentId(id); go('/chats'); }}
          onOpenCompute={openCompute}
          onOpenOperation={(target) => {
            const params = new URLSearchParams();
            if (target.agentId) params.set('agentId', target.agentId);
            if (target.runId) params.set('runId', target.runId);
            if (target.planId) params.set('planId', target.planId);
            go(`/operations?${params.toString()}`);
          }}
        />
        <Tooltip label={t("Profile")} position="right" disabled={!showCollapsedTooltips}>
          <UnstyledButton className="profile-footer-link" data-active={active === '/profile' || undefined} aria-current={active === '/profile' ? 'page' : undefined} aria-label={t("Open user profile")} w="100%" onClick={() => go('/profile')}>
            <Group wrap="nowrap"><UserAvatar size={38}/><div className="profile-footer-copy" style={{minWidth:0}}><Text size="sm" fw={650} truncate>{displayName}</Text><Text size="xs" c="dimmed" truncate>{email}</Text></div></Group>
          </UnstyledButton>
        </Tooltip>
        <Tooltip label={t("About OpenParrotAI")} position="right" disabled={!showCollapsedTooltips}>
          <NavLink
            component="button"
            type="button"
            className="shell-footer-link"
            label={t("About OpenParrotAI")}
            active={active === '/about'}
            aria-label={t("About OpenParrotAI")}
            aria-current={active === '/about' ? 'page' : undefined}
            leftSection={<span className="shell-footer-icon"><Image src="/assets/images/openparrot-logo.png" alt="" w={30} h={30} fit="contain" /></span>}
            onClick={() => go('/about')}
          />
        </Tooltip>
      </AppShell.Section>
    </AppShell.Navbar>
    <AppShell.Main className="desktop-shell-main">
      <div className="desktop-shell-notices">
        <BackendConnectionNotice />
        <AppStatusNotices inline showUpdate={active !== '/about'} />
        <div ref={setActivityNotices} className="desktop-activity-notices" />
      </div>
      {content}
      {adminActive&&isAdmin&&<div className="page-scroll"><Suspense fallback={<Group justify="center" py="xl"><Loader/></Group>}><AdminRouter/></Suspense></div>}
    </AppShell.Main>
  </AppShell>;
}
