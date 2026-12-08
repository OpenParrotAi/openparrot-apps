import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Badge, Button, Card, Group, Modal, Paper, SegmentedControl, Select, Stack, Tabs, Text, Textarea, TextInput, ThemeIcon, Title } from '@mantine/core';
import { IconArchive, IconArrowLeft, IconArrowRight, IconBook2, IconFolder, IconFolderOpen, IconMessageCircle, IconPencil, IconRestore, IconSearch, IconSparkles, IconUnlink } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/ipc';
import type { Project, ProjectWrite, ProjectFolderStatus } from '../lib/projects';
import { asList, errorOf, idOf, labelOf, type Agent } from '../types';
import { notifications } from '../lib/notifications';
import { PageHeader } from '../components/PageHeader';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { BackendAction } from '../components/BackendAction';
import { Markdown } from '../components/Markdown';
import { ProjectNoteDialog } from '../components/ProjectNoteDialog';
import { useMarkdownNavigation } from '../lib/useMarkdownNavigation';
import { backendWritesBlocked } from '../lib/backendConnection';
import { NewItemButton } from '../components/NewItemButton';
import { PageRefreshButton } from '../components/PageRefreshButton';
import { IconAction } from '../components/IconAction';
import { formatDateTime, formatNumber } from '../localization/format';
import { projectStatusLabel, projectSearchNotice } from '../localization/projects';
import { useLocalization } from '../localization/store';
import { t, plural } from '../localization/translate';
import { useProjectSourceAssignment } from '../lib/useProjectSourceAssignment';

const report = (e: unknown) => notifications.show({ color: 'red', message: errorOf(e).message });
const updatedLabel = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? t('Update time unavailable') : t('Updated {date}', { date: formatDateTime(value) });
};

export function ProjectsPage({ isActive = true }: { isActive?: boolean; mobileSurface?: boolean }) {
  useLocalization();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [archived, setArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const projects = useQuery({ queryKey: ['projects'], queryFn: api.listProjects, enabled: isActive });
  const selected = (projects.data ?? []).find((project) => project.projectId === params.get('projectId'));
  const visibleProjects = (projects.data ?? []).filter((project) => project.archived === archived);
  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ['projects'] }),
      client.invalidateQueries({ queryKey: ['project-sources'] }),
      client.invalidateQueries({ queryKey: ['project-chats'] }),
      client.invalidateQueries({ queryKey: ['project-index'] }),
      client.invalidateQueries({ queryKey: ['project-folder'] }),
    ]);
  };

  return <div className="page projects-page">
    <PageHeader
      title={t('Projects')}
      actions={<><PageRefreshButton loading={projects.isFetching} onClick={() => void refresh()} /><NewItemButton label={t('New project')} onClick={() => setCreating(true)} /></>}
    />
    {projects.isLoading && <LoadingState label={t('Loading projects…')} />}
    {projects.error && <ErrorState error={projects.error} retry={() => void projects.refetch()} />}
    {!projects.isLoading && !projects.error && (selected
      ? <ProjectDetail
          key={selected.projectId}
          project={selected}
          active={isActive}
          onBack={() => { setArchived(selected.archived); setParams({}); }}
        />
      : <Stack gap="lg" className="projects-overview">
          <Paper className="glass-panel projects-toolbar" p="md">
            <Group justify="space-between" align="center" wrap="wrap" gap="md">
              <SegmentedControl
                aria-label={t('Project status')}
                value={archived ? 'archived' : 'active'}
                onChange={(value) => setArchived(value === 'archived')}
                data={[{ label: t('Active'), value: 'active' }, { label: t('Archived'), value: 'archived' }]}
              />
              <Text size="sm" c="dimmed">{plural(visibleProjects.length, { one: '{count} project', other: '{count} projects' })}</Text>
            </Group>
          </Paper>
          {visibleProjects.length
            ? <div className="projects-grid">{visibleProjects.map((project) => <ProjectCard key={project.projectId} project={project} onOpen={() => setParams({ projectId: project.projectId })} />)}</div>
            : <EmptyState
                title={archived ? t('No archived projects') : t('No projects yet')}
                message={archived ? t('Archived projects will appear here.') : t('Create a project to connect your chats and vault knowledge.')}
              />}
        </Stack>)}
    {creating && <ProjectForm onClose={() => setCreating(false)} onSaved={(project) => { setCreating(false); setParams({ projectId: project.projectId }); }} />}
  </div>;
}

function ProjectCard({ project, onOpen }: { project: Project; onOpen(): void }) {
  useLocalization();
  return <Paper className="glass-panel project-card" p="lg">
    <Stack gap="md" h="100%">
      <Group justify="space-between" align="flex-start">
        <ThemeIcon size={42} radius="md" variant="light"><IconFolder size={22} /></ThemeIcon>
        <Badge variant="light" color={project.archived ? 'gray' : 'teal'}>{project.archived ? t('Archived') : t('Active')}</Badge>
      </Group>
      <Stack gap={5} className="project-card__copy">
        <Title order={3}>{project.name}</Title>
        <Text c="dimmed" size="sm" lineClamp={3}>{project.goal || t('No project goal has been added.')}</Text>
      </Stack>
      <Group justify="space-between" align="center" mt="auto" wrap="nowrap">
        <Text size="xs" c="dimmed">{updatedLabel(project.updatedAt)}</Text>
        <IconAction label={t('Open')} variant="light" size="lg" onClick={onOpen}><IconFolderOpen size={20} /></IconAction>
      </Group>
    </Stack>
  </Paper>;
}

function ProjectForm({ project, onClose, onSaved }: { project?: Project; onClose(): void; onSaved(p: Project): void }) {
  useLocalization();
  const client = useQueryClient();
  const [body, setBody] = useState<ProjectWrite>({ name: project?.name ?? '', goal: project?.goal ?? '', instructions: project?.instructions ?? '', archived: project?.archived ?? false, revision: project?.revision });
  const save = useMutation({ mutationFn: async () => {
    const saved = project ? await api.updateProject(project.projectId, body) : await api.createProject(body);
    if (!project) { try { await api.provisionProject(saved.projectId); } catch (e) { report(e); } }
    return saved;
  }, onSuccess: async (saved) => { await client.invalidateQueries({ queryKey: ['projects'] }); onSaved(saved); }, onError: report });
  return <Modal opened onClose={onClose} title={project ? t('Edit project') : t('New project')} size="lg" centered closeButtonProps={{ 'aria-label': t('Close') }}><form onSubmit={(event) => { event.preventDefault(); if (!backendWritesBlocked()) save.mutate(); }}><Stack gap="md">
    <TextInput label={t('Name')} required maxLength={120} value={body.name} onChange={(event) => setBody({ ...body, name: event.currentTarget.value })} />
    <Textarea label={t('Goal')} maxLength={1000} autosize minRows={2} value={body.goal} onChange={(event) => setBody({ ...body, goal: event.currentTarget.value })} />
    <Textarea label={t('Project instructions')} description={t('Short guidance included in project chats. Add longer background information as knowledge sources.')} maxLength={2000} autosize minRows={4} value={body.instructions} onChange={(event) => setBody({ ...body, instructions: event.currentTarget.value })} />
    <Group justify="flex-end"><Button variant="subtle" disabled={save.isPending} onClick={onClose}>{t('Cancel')}</Button><BackendAction><Button type="submit" disabled={!body.name.trim()} loading={save.isPending}>{t('Save project')}</Button></BackendAction></Group>
  </Stack></form></Modal>;
}

function ProjectDetail({ project, active, onBack }: { project: Project; active: boolean; onBack(): void }) {
  useLocalization();
  const client = useQueryClient();
  const navigate = useNavigate();
  const navigation = useMarkdownNavigation();
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState(false);
  const [agent, setAgent] = useState<string | null>(null);
  const [path, setPath] = useState('');
  const [query, setQuery] = useState('');
  const sources = useQuery({ queryKey: ['project-sources', project.projectId], queryFn: () => api.listProjectSources(project.projectId), enabled: active });
  const chats = useQuery({ queryKey: ['project-chats', project.projectId], queryFn: () => api.listProjectChats(project.projectId), enabled: active });
  const index = useQuery({ queryKey: ['project-index', project.projectId], queryFn: () => api.projectIndex(project.projectId), enabled: active, refetchInterval: active ? 10000 : false });
  const agents = useQuery({ queryKey: ['agents'], queryFn: api.listAgents, enabled: active });
  const folder = useQuery({ queryKey: ['project-folder', project.projectId], queryFn: () => api.projectFolder(project.projectId), enabled: active });
  const refresh = async () => { await Promise.all([client.invalidateQueries({ queryKey: ['projects'] }), client.invalidateQueries({ queryKey: ['project-sources', project.projectId] }), client.invalidateQueries({ queryKey: ['project-index', project.projectId] }), client.invalidateQueries({ queryKey: ['project-folder', project.projectId] }), client.invalidateQueries({ queryKey: ['workspaceEntries'] }), client.invalidateQueries({ queryKey: ['workspace-folders'] })]); };
  const archive = useMutation({ mutationFn: () => api.updateProject(project.projectId, { ...project, archived: !project.archived }), onSuccess: refresh, onError: report });
  const link = useProjectSourceAssignment(() => setPath(''));
  const unlink = useMutation({ mutationFn: (file: string) => api.unlinkProjectSource(project.projectId, file), onSuccess: refresh, onError: report });
  const reindex = useMutation({ mutationFn: () => api.reindexProject(project.projectId), onSuccess: refresh, onError: report });
  const provision = useMutation({ mutationFn: () => api.provisionProject(project.projectId), onSuccess: async () => {
    await refresh(); notifications.show({ color: 'teal', message: t('Personal Vault folder is ready.') });
  }, onError: async (error) => { report(error); await refresh(); } });
  const search = useMutation({ mutationFn: () => api.searchProject(project.projectId, query), onError: report });
  const openChat = (agentId: string, chatSessionId: string) => navigate('/chats?' + new URLSearchParams({ agentId, chatSessionId }));
  const create = useMutation({ mutationFn: async () => {
    const chat = await api.createChatSession(agent!);
    try { return await api.assignChatProject(agent!, chat.chatSessionId, project.projectId); }
    catch (e) { await client.invalidateQueries({ queryKey: ['chat-sessions'] }); throw e; }
  }, onSuccess: async (chat) => { await client.invalidateQueries({ queryKey: ['chat-sessions'] }); openChat(chat.agentId, chat.chatSessionId); }, onError: report });
  const availableAgents = asList<Agent>(agents.data, 'agents', 'items').filter((candidate) => !candidate.kind || candidate.kind.toLowerCase() === 'useragent');

  return <Stack gap="lg" className="project-detail">
    <Button className="project-back-button" variant="subtle" w="fit-content" leftSection={<IconArrowLeft size={16} />} onClick={onBack}>{t('All projects')}</Button>
    <Paper className="glass-panel project-detail-header" p="lg">
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="lg">
        <Stack gap={6} className="project-detail-header__copy">
          <Group gap="sm"><Title order={2}>{project.name}</Title><Badge variant="light" color={project.archived ? 'gray' : 'teal'}>{project.archived ? t('Archived') : t('Active')}</Badge></Group>
          <Text c="dimmed">{project.goal || t('No project goal has been added.')}</Text>
          <Text size="xs" c="dimmed">{updatedLabel(project.updatedAt)}</Text>
        </Stack>
        <Group gap="xs" wrap="nowrap">
          <BackendAction><IconAction label={t('Edit project')} variant="light" onClick={() => setEditing(true)}><IconPencil size={17} /></IconAction></BackendAction>
          <BackendAction><IconAction label={project.archived ? t('Restore project') : t('Archive project')} variant="light" color={project.archived ? 'teal' : 'gray'} loading={archive.isPending} onClick={() => archive.mutate()}>{project.archived ? <IconRestore size={17} /> : <IconArchive size={17} />}</IconAction></BackendAction>
        </Group>
      </Group>
    </Paper>
    <Paper className="glass-panel project-tabs-card" p="lg">
      <Tabs defaultValue="chats" className="project-tabs">
        <Tabs.List className="project-tabs__list">
          <Tabs.Tab value="chats" leftSection={<IconMessageCircle size={16} />}>{t('Chats')}</Tabs.Tab>
          <Tabs.Tab value="knowledge" leftSection={<IconBook2 size={16} />}>{t('Knowledge')}</Tabs.Tab>
          <Tabs.Tab value="overview" leftSection={<IconSparkles size={16} />}>{t('Overview')}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="chats" pt="xl"><ProjectChats
          chats={chats}
          agents={agents}
          availableAgents={availableAgents}
          selectedAgent={agent}
          onAgentChange={setAgent}
          creating={create.isPending}
          onCreate={() => create.mutate()}
          onOpen={openChat}
        /></Tabs.Panel>
        <Tabs.Panel value="knowledge" pt="xl"><ProjectKnowledge
          project={folder.data?.status === 'ready' ? { ...project, folderPath: folder.data.folderPath } : project}
          sources={sources}
          index={index}
          path={path}
          query={query}
          link={link}
          unlink={unlink}
          reindex={reindex}
          search={search}
          onPathChange={setPath}
          onQueryChange={setQuery}
          onAddKnowledge={() => setNote(true)}
          onOpenSource={navigation.onVaultLink}
          markdownNavigation={navigation}
        /></Tabs.Panel>
        <Tabs.Panel value="overview" pt="xl"><ProjectOverview project={project} folder={folder.error ? undefined : folder.data} checkingFolder={folder.isLoading} provisioning={provision.isPending} onProvision={() => provision.mutate()} /></Tabs.Panel>
      </Tabs>
    </Paper>
    {editing && <ProjectForm project={project} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />}
    {note && <ProjectNoteDialog projectId={project.projectId} content="" onClose={() => setNote(false)} />}
  </Stack>;
}

type ProjectChatsProps = {
  chats: ReturnType<typeof useQuery<Awaited<ReturnType<typeof api.listProjectChats>>>>;
  agents: ReturnType<typeof useQuery<Awaited<ReturnType<typeof api.listAgents>>>>;
  availableAgents: Agent[];
  selectedAgent: string | null;
  onAgentChange(value: string | null): void;
  creating: boolean;
  onCreate(): void;
  onOpen(agentId: string, chatSessionId: string): void;
};

function ProjectChats({ chats, agents, availableAgents, selectedAgent, onAgentChange, creating, onCreate, onOpen }: ProjectChatsProps) {
  useLocalization();
  return <Stack gap="lg">
    <SectionHeading title={t('Project chats')} description={t('Start a new conversation or continue work with any agent assigned to you.')} />
    <Card withBorder className="project-section-card" p="lg">
      <Group className="project-form-row" align="flex-end" wrap="nowrap">
        <Select searchable label={t('Agent for a new chat')} placeholder={t('Choose an agent')} data={availableAgents.map((candidate) => ({ value: idOf(candidate, 'agentId', 'id')!, label: labelOf(candidate) }))} value={selectedAgent} onChange={onAgentChange} style={{ flex: 1 }} />
        <BackendAction><Button disabled={!selectedAgent} loading={creating} onClick={onCreate}>{t('New project chat')}</Button></BackendAction>
      </Group>
      {agents.error && <ErrorState error={agents.error} />}
    </Card>
    {chats.error && <ErrorState error={chats.error} />}
    {!chats.isLoading && !chats.error && !(chats.data ?? []).length && <Text c="dimmed">{t('No chats are connected to this project yet.')}</Text>}
    <Stack gap="sm">{(chats.data ?? []).map((chat) => <Card key={chat.chatSessionId} withBorder className="project-row-card" p="md">
      <Group justify="space-between" align="center" wrap="nowrap">
        <Stack gap={3} className="project-row-card__copy"><Text fw={650}>{chat.title}</Text><Text size="sm" c="dimmed">{labelOf(availableAgents.find((candidate) => idOf(candidate, 'agentId', 'id') === chat.agentId) ?? {}, chat.agentId)}</Text></Stack>
        <Button variant="light" rightSection={<IconArrowRight size={16} />} onClick={() => onOpen(chat.agentId, chat.chatSessionId)}>{t('Open chat')}</Button>
      </Group>
    </Card>)}</Stack>
  </Stack>;
}

type ProjectKnowledgeProps = {
  project: Project;
  sources: ReturnType<typeof useQuery<Awaited<ReturnType<typeof api.listProjectSources>>>>;
  index: ReturnType<typeof useQuery<Awaited<ReturnType<typeof api.projectIndex>>>>;
  path: string;
  query: string;
  link: ReturnType<typeof useProjectSourceAssignment>;
  unlink: ReturnType<typeof useMutation<unknown, unknown, string>>;
  reindex: ReturnType<typeof useMutation<unknown, unknown, void>>;
  search: ReturnType<typeof useMutation<Awaited<ReturnType<typeof api.searchProject>>, unknown, void>>;
  onPathChange(value: string): void;
  onQueryChange(value: string): void;
  onAddKnowledge(): void;
  onOpenSource(path: string): void;
  markdownNavigation: ReturnType<typeof useMarkdownNavigation>;
};

function ProjectKnowledge({ project, sources, index, path, query, link, unlink, reindex, search, onPathChange, onQueryChange, onAddKnowledge, onOpenSource, markdownNavigation }: ProjectKnowledgeProps) {
  useLocalization();
  return <Stack gap="lg">
    <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
      <SectionHeading title={t('Project knowledge')} description={t('Manage searchable notes and linked files from your Personal Vault.')} />
      <Group gap="xs"><BackendAction><Button variant="subtle" loading={reindex.isPending} onClick={() => reindex.mutate()}>{t('Reindex')}</Button></BackendAction><BackendAction><Button onClick={onAddKnowledge}>{t('Add knowledge')}</Button></BackendAction></Group>
    </Group>
    {index.error && <ErrorState error={index.error} />}
    <div className="project-index-grid">
      <IndexMetric label={t('Index status')} value={index.data ? projectStatusLabel(index.data.state) : t('Loading…')} />
      <IndexMetric label={t('Documents')} value={formatNumber(index.data?.documents ?? 0)} />
      <IndexMetric label={t('Sections')} value={formatNumber(index.data?.sections ?? 0)} />
    </div>
    <Card withBorder className="project-section-card" p="lg">
      <Stack gap="md">
        <SectionHeading title={t('Vault sources')} description={t('Files in the project folder are included automatically. Link other vault files here.')} compact />
        <Text size="sm">{t('The file moves into the project folder. Existing project links are kept. If its name is taken, a numbered suffix is added.')}</Text>
        <Group className="project-form-row" align="flex-end" wrap="nowrap">
          <TextInput label={t('Link an existing vault file')} placeholder={t('Notes/briefing.md')} value={path} onChange={(event) => onPathChange(event.currentTarget.value)} style={{ flex: 1 }} />
          <BackendAction><Button disabled={!path.trim()} loading={link.isPending} onClick={() => link.mutate({ projectId: project.projectId, path: path.trim() })}>{t('Link file')}</Button></BackendAction>
        </Group>
        {sources.error && <ErrorState error={sources.error} />}
        {!sources.isLoading && !sources.error && !(sources.data ?? []).length && <Text size="sm" c="dimmed">{t('No sources have been indexed yet.')}</Text>}
        <Stack gap="xs">{(sources.data ?? []).map((source) => <Group key={source.path} className="project-source-row" justify="space-between" wrap="nowrap">
          <Button className="project-source-link" variant="subtle" leftSection={<IconBook2 size={15} />} onClick={() => onOpenSource(source.path)}>{source.path}</Button>
          <Group gap="xs" wrap="nowrap"><Badge variant="light">{projectStatusLabel(source.status)}</Badge>{!source.path.startsWith(project.folderPath + '/') && <BackendAction><IconAction label={t('Unlink {path}', { path: source.path })} variant="subtle" color="red" loading={unlink.isPending} onClick={() => unlink.mutate(source.path)}><IconUnlink size={16} /></IconAction></BackendAction>}</Group>
        </Group>)}</Stack>
      </Stack>
    </Card>
    <Card withBorder className="project-section-card" p="lg">
      <Stack gap="md">
        <SectionHeading title={t('Search knowledge')} description={t('Preview the same project sources that agents can retrieve when needed.')} compact />
        <form onSubmit={(event) => { event.preventDefault(); if (query.trim()) search.mutate(); }}>
          <Group className="project-form-row" align="flex-end" wrap="nowrap">
            <TextInput label={t('Search project knowledge')} leftSection={<IconSearch size={16} />} value={query} onChange={(event) => onQueryChange(event.currentTarget.value)} style={{ flex: 1 }} />
            <Button type="submit" disabled={!query.trim()} loading={search.isPending}>{t('Search')}</Button>
          </Group>
        </form>
        {search.data && <Stack gap="md" className="project-search-results">
          <Group gap="xs"><Badge variant="light">{search.data.mode === 'hybrid' ? t('Semantic and text search') : t('Text search')}</Badge><Text size="sm" c="dimmed">{plural(search.data.sections.length, { one: '{count} result', other: '{count} results' })}</Text></Group>
          {search.data.notice && <Alert color="yellow">{projectSearchNotice(search.data.notice)}</Alert>}
          {search.data.sections.map((section) => <Card withBorder className="project-search-result" key={`${section.path}:${section.version}:${section.offset}`} p="md">
            <Stack gap="sm"><Group justify="space-between" align="center" wrap="nowrap"><Button className="project-source-link" variant="subtle" onClick={() => onOpenSource(section.path)}>{section.path}</Button><Text size="xs" c="dimmed">{t('Section {offset}', { offset: formatNumber(section.offset) })}</Text></Group><div className="project-search-result__content"><Markdown value={section.text} {...markdownNavigation} /></div></Stack>
          </Card>)}
          {!search.data.sections.length && <Text c="dimmed">{t('No matching sections found.')}</Text>}
        </Stack>}
      </Stack>
    </Card>
  </Stack>;
}

function ProjectOverview({ project, folder, checkingFolder, provisioning, onProvision }: { project: Project; folder?: ProjectFolderStatus; checkingFolder: boolean; provisioning: boolean; onProvision(): void }) {
  useLocalization();
  return <Stack gap="lg">
    <SectionHeading title={t('Project overview')} description={t('Instructions and storage settings shared by every chat in this project.')} />
    <div className="project-overview-grid">
      <Card withBorder className="project-section-card" p="lg"><Stack gap="sm"><Text fw={700}>{t('Project instructions')}</Text><Text className="project-instructions" c={project.instructions ? undefined : 'dimmed'}>{project.instructions || t('No additional instructions.')}</Text></Stack></Card>
      <Card withBorder className="project-section-card" p="lg"><Stack gap="md">
        <div><Text fw={700}>{t('Personal Vault folder')}</Text><Text className="project-folder-path" size="sm" c="dimmed" ff="monospace">{folder?.folderPath ?? project.folderPath}</Text></div>
        <Text size="sm" c="dimmed" role="status">{checkingFolder ? t('Checking Personal Vault folder…') : folder?.status === 'ready' ? t('Folder exists') : folder?.status === 'missing' ? t('Not created yet') : t('Personal Vault folder unavailable')}</Text>
        <Text size="sm" c="dimmed">{t('Creates the project folder in your Personal Vault. Existing files are preserved.')}</Text>
        <BackendAction><Button variant="light" loading={provisioning} onClick={onProvision}>{t('Prepare vault folder')}</Button></BackendAction>
      </Stack></Card>
    </div>
    <Alert color="blue" title={t('Knowledge is loaded only when needed')}>{t('Project knowledge is searched when needed. Global agent memory is unavailable in project chats. Retrieved source text is limited to {characters} characters per request (approximately {tokens} tokens; estimate).', { characters: formatNumber(12000), tokens: formatNumber(3000) })}</Alert>
  </Stack>;
}

function SectionHeading({ title, description, compact = false }: { title: string; description: string; compact?: boolean }) {
  return <Stack gap={compact ? 2 : 4} className="project-section-heading"><Title order={compact ? 4 : 3}>{title}</Title><Text size="sm" c="dimmed">{description}</Text></Stack>;
}

function IndexMetric({ label, value }: { label: string; value: string }) {
  return <Card withBorder className="project-index-metric" p="md"><Text size="xs" c="dimmed" tt="uppercase" fw={700}>{label}</Text><Text fw={700} size="lg" mt={4}>{value}</Text></Card>;
}
