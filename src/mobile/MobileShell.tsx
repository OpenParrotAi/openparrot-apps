import { ProjectsPage } from '../pages/ProjectsPage';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { BackendConnectionNotice } from '../components/BackendConnectionNotice';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Group, Text, Title, UnstyledButton } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import {
  IconBriefcase,
  IconCalendarClock,
  IconMessages,
  IconPuzzle,
  type Icon,
} from '@tabler/icons-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { GlobalStatus } from '../components/GlobalStatus';
import { PageErrorBoundary } from '../components/PageErrorBoundary';
import { ChatsPage } from '../pages/ChatsPage';
import { JobsPage } from '../pages/JobsPage';
import { ProfilePage } from '../pages/ProfilePage';
import { SkillsPage } from '../pages/SkillsPage';
import { PersonalVaultPage } from '../pages/WorkspacesPage';
import { LegacyWorkspacesRedirect } from '../pages/LegacyWorkspacesRedirect';
import { UserAvatar } from '../components/UserAvatar';
import { useAppEnvironment } from '../lib/environment';
import { MobilePageHeaderScope } from './MobilePageHeader';
import { useMobileHeaderLayout } from './useMobileHeaderLayout';

interface MobilePageProps {
  initialAgentId?: string;
  isActive?: boolean;
  mobileSurface?: boolean;
}

interface MobileDestination {
  path: MobilePath;
  label: string;
  icon: Icon;
}

const mobilePages: Record<string, React.ComponentType<MobilePageProps>> = {
  '/projects': ProjectsPage, '/chats': ChatsPage,
  '/workspaces': LegacyWorkspacesRedirect, '/vault': PersonalVaultPage,
  '/jobs': JobsPage,
  '/skills': SkillsPage,
  '/profile': ProfilePage,
};

type MobilePath = '/projects' | '/chats' | '/workspaces' | '/vault' | '/jobs' | '/skills' | '/profile';

export const mobileDestinations: MobileDestination[] = [
  { path: '/projects', get label() { return t('Projects'); }, icon: IconBriefcase },
  { path: '/chats', get label() { return t("Chats"); }, icon: IconMessages },
  { path: '/vault', get label() { return t("Personal Vault"); }, icon: IconBriefcase },
  { path: '/jobs', get label() { return t("Jobs"); }, icon: IconCalendarClock },
  { path: '/skills', get label() { return t("Skills"); }, icon: IconPuzzle },
];

export const isMobilePath = (path: string): path is MobilePath => Object.hasOwn(mobilePages, path);

function useVisualViewportHeight() {
  const [height, setHeight] = useState<number>();

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => setHeight(viewport.height);
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
    };
  }, []);

  return height;
}

function useChatKeyboardScrollLock() {
  useEffect(() => {
    const isChatComposerFocused = () => {
      const focused = document.activeElement;
      return focused instanceof HTMLTextAreaElement && Boolean(focused.closest('.chat-composer'));
    };
    let frame = 0;
    const resetRootScroll = () => {
      if (!isChatComposerFocused()) return;
      window.scrollTo(0, 0);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => window.scrollTo(0, 0));
    };
    const viewport = window.visualViewport;
    document.addEventListener('focusin', resetRootScroll);
    viewport?.addEventListener('resize', resetRootScroll);
    viewport?.addEventListener('scroll', resetRootScroll);
    return () => {
      document.removeEventListener('focusin', resetRootScroll);
      viewport?.removeEventListener('resize', resetRootScroll);
      viewport?.removeEventListener('scroll', resetRootScroll);
      cancelAnimationFrame(frame);
    };
  }, []);
}

function MobileNavigation({
  active,
  destinations,
  onNavigate,
  variant,
}: {
  active: MobilePath;
  destinations: MobileDestination[];
  onNavigate: (path: MobilePath) => void;
  variant: 'phone' | 'tablet';
}) {
  useLocalization();
  return (
    <nav
      className={`mobile-${variant}-navigation`}
      aria-label={t("Mobile primary navigation")}
      data-testid={variant === 'phone' ? 'mobile-bottom-navigation' : 'mobile-navigation-rail'}
    >
      {destinations.map((item) => (
        <UnstyledButton
          key={item.path}
          className="mobile-navigation-item"
          data-active={active === item.path || undefined}
          aria-current={active === item.path ? 'page' : undefined}
          aria-label={item.label}
          onClick={() => onNavigate(item.path)}
        >
          <item.icon size={variant === 'phone' ? 23 : 25} stroke={1.8} aria-hidden="true" />
          <Text component="span" ta="center" size={variant === 'phone' ? 'xs' : 'sm'} fw={active === item.path ? 700 : 550}>
            {item.label}
          </Text>
        </UnstyledButton>
      ))}
    </nav>
  );
}

export function MobileShell() {
  useLocalization();
  const location = useLocation();
  const navigate = useNavigate();
  const { environment } = useAppEnvironment();
  const tablet = useMediaQuery('(min-width: 768px)', false, { getInitialValueInEffect: false });
  const viewportHeight = useVisualViewportHeight();
  const headerRef = useRef<HTMLElement>(null);
  useMobileHeaderLayout(headerRef);
  useChatKeyboardScrollLock();
  const active: MobilePath = isMobilePath(location.pathname) ? location.pathname : '/chats';
  const [visited, setVisited] = useState<Set<MobilePath>>(() => new Set([active]));
  const [agentId, setAgentId] = useState<string>();
  const [headerActionsTarget, setHeaderActionsTarget] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    setVisited((current) => new Set(current).add(active));
  }, [active]);

  useEffect(() => {
    if (!isMobilePath(location.pathname)) navigate('/chats', { replace: true });
  }, [location.pathname, navigate]);

  const content = useMemo(
    () => Object.entries(mobilePages).map(([path, Page]) => {
      const mobilePath = path as MobilePath;
      if (!visited.has(mobilePath)) return null;
      return (
        <div key={path} hidden={active !== path} className="mobile-page-scroll" data-mobile-page={path.slice(1)}>
          <MobilePageHeaderScope active={active === path} actionsTarget={headerActionsTarget}>
            <PageErrorBoundary>
              <Page
                initialAgentId={path === '/chats' ? agentId : undefined}
                isActive={active === path}
                mobileSurface={environment?.surface === 'mobile'}
              />
            </PageErrorBoundary>
          </MobilePageHeaderScope>
        </div>
      );
    }),
    [active, agentId, environment?.surface, headerActionsTarget, visited],
  );

  const go = (path: MobilePath) => navigate(path);
  const activeLabel = mobileDestinations.find((item) => item.path === active)?.label ?? t('Profile');
  const viewportStyle = viewportHeight
    ? ({ '--mobile-viewport-height': `${viewportHeight}px` } as CSSProperties)
    : undefined;

  return (
    <div
      className="mobile-shell"
      data-testid="mobile-shell"
      data-layout={tablet ? 'tablet' : 'phone'}
      data-platform={environment?.os ?? 'unknown'}
      style={viewportStyle}
    >
      <header ref={headerRef} className="mobile-shell-header">
        <div className="mobile-shell-header-layout">
          <Title order={1} className="mobile-shell-page-title" data-testid="mobile-page-title">
            <span>{activeLabel}</span>
          </Title>
          <div ref={setHeaderActionsTarget} className="mobile-page-header-actions-slot" />
          <Group className="mobile-shell-header-actions" gap="xs" wrap="nowrap">
            <GlobalStatus
              onOpenAgent={(id) => {
                setAgentId(id);
                go('/chats');
              }}
            />
            <UnstyledButton
              className="mobile-profile-button"
              aria-label={t("Open user profile")}
              aria-current={active === '/profile' ? 'page' : undefined}
              onClick={() => go('/profile')}
            >
              <UserAvatar size={34} />
            </UnstyledButton>
          </Group>
        </div>
      </header>

      <div className="mobile-shell-body">
        {tablet && (
          <MobileNavigation
            active={active}
            destinations={mobileDestinations}
            onNavigate={go}
            variant="tablet"
          />
        )}
        <main className="mobile-shell-content" data-testid="mobile-content" aria-label={t("{arg0} content", { arg0: activeLabel })}>
          <BackendConnectionNotice />
          {content}
        </main>
      </div>

      {!tablet && (
        <MobileNavigation
          active={active}
          destinations={mobileDestinations}
          onNavigate={go}
          variant="phone"
        />
      )}
    </div>
  );
}
