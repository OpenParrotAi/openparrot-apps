import { VaultPictureDialog } from '../components/VaultPictureDialog';
import { VaultPictureDetails, type PictureEditState } from '../components/VaultPictureDetails';
import { pictureFileName } from '../lib/pictures';
import type { NoteFormat } from '../lib/noteExport';
import { formatDateLabel as localizeFormatDateLabel, formatDateTime as localizeFormatDateTime } from '../localization/format';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { appSyntaxHighlighting } from '../lib/editorAppearance';
import { useComputedColorScheme } from '@mantine/core';
import { VaultProjects, VaultProjectDialog } from '../components/VaultProjects';
import { BackendAction } from '../components/BackendAction';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Group,
  Menu,
  Modal,
  Paper,
  Select,
  Stack,
  Text,
  TextInput,
  Textarea,
  Tooltip,
} from '@mantine/core';
import { useDebouncedValue, useMediaQuery } from '@mantine/hooks';
import {
  IconArrowLeft,
  IconArrowUp,
  IconBraces,
  IconCircleCheck,
  IconCircleMinus,
  IconCircleX,
  IconCopy,
  IconDeviceFloppy,
  IconDownload,
  IconDotsVertical,
  IconFile,
  IconPhoto,
  IconFolder,
  IconFolderPlus,
  IconPencil,
  IconPlayerPlay,
  IconPlus,
  IconReload,
  IconSearch,
  IconSettings,
  type Icon,
  IconShare,
  IconTrash,
} from '@tabler/icons-react';
import { notifications } from '../lib/notifications';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../lib/ipc';
import { queryKeys } from '../lib/query';
import { asList, errorOf, idOf, labelOf, type Workspace, type WorkspaceEntry, type WorkflowTemplate } from '../types';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { PageHeader } from '../components/PageHeader';
import { PersonalVaultSettings } from '../components/PersonalVaultSettings';
import { useMobilePageHeader } from '../mobile/MobilePageHeader';
import type { MarkdownEditorMode } from '../components/MarkdownEditor';
import { useConfirmation } from '../components/ConfirmationProvider';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { personalVaultPath } from '../lib/vaultLinks';
import { workspaceFolderOptions } from '../lib/workspaceFolders';
import { useMarkdownNavigation } from '../lib/useMarkdownNavigation';
import { copyTextToClipboard } from '../lib/clipboard';
import { IconAction } from '../components/IconAction';
import { normalizeNewWorkspaceFileName, normalizeRenamedWorkspaceFileName, validateWorkspaceEntryName } from '../lib/workspaceFileNames';

const isFolder = (entry: WorkspaceEntry) => Boolean(entry.isDirectory || String(entry.kind ?? '').toLowerCase().includes('director') || entry.kind === 'folder');
const entryPath = (entry: WorkspaceEntry) => String(entry.path ?? entry.name ?? '');
const parentPath = (value: string) => value.replaceAll('\\', '/').replace(/^\/+|\/+$/g, '').split('/').slice(0, -1).join('/');

function WorkspaceBackButton({ label, onClick }: { label: string; onClick: () => void }) {
  useLocalization();
  const mobileHeader = useMobilePageHeader();
  if (mobileHeader) return <IconAction className="mobile-page-back-trigger" label={label} size="lg" variant="subtle" onClick={onClick}><IconArrowLeft size={21} /></IconAction>;
  return <Button variant="subtle" leftSection={<IconArrowLeft size={16} />} onClick={onClick}>{label}</Button>;
}
function WorkspaceHeaderAction({ mobile, label, icon: IconComponent, filled = false, disabled = false, loading = false, onClick }: {
  mobile: boolean; label: string; icon: Icon; filled?: boolean;
  disabled?: boolean; loading?: boolean; onClick(): void;
}) {
  useLocalization();
  return <IconAction label={label} size={mobile ? 'lg' : 'md'} variant={mobile ? 'subtle' : filled ? 'filled' : 'subtle'} disabled={disabled} loading={loading} onClick={onClick}><IconComponent size={mobile ? 24 : 18} /></IconAction>;
}

const extensionOf = (value: string) => value.toLowerCase().match(/(\.markdown|\.tsx|\.jsx|\.json|\.yaml|\.html|\.csv|\.css|\.xml|\.yml|\.txt|\.md|\.ts|\.js|\.cs)$/)?.[1] ?? '';
const workflowResultRunFolder = (entry: WorkspaceEntry) => {
  if (!isFolder(entry)) return false;
  const planId = String(entry.planId ?? entry.PlanId ?? '');
  const segments = entryPath(entry).replaceAll('\\', '/').split('/').filter(Boolean);
  return Boolean(planId && segments.length === 2 && (segments[0] === 'mine' || segments[0] === 'shared') && segments[1] === planId);
};
const workflowResultStatus = (entry: WorkspaceEntry) => {
  const status = String(entry.status ?? entry.Status ?? '').toLowerCase();
  if (status === 'completed') return { get label() { return t("Completed"); }, color: 'green', icon: IconCircleCheck };
  if (status === 'failed') return { get label() { return t("Failed"); }, color: 'red', icon: IconCircleX };
  if (status === 'cancelled') return { get label() { return t("Cancelled"); }, color: 'gray', icon: IconCircleMinus };
  return null;
};
const workflowResultFinishedAt = (entry: WorkspaceEntry) => {
  const value = entry.modifiedAt ?? entry.ModifiedAt;
  if (!value) return null;
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : localizeFormatDateLabel(date, { dateStyle: 'short', timeStyle: 'short' });
};

type PhoneWorkspaceNavigation =
  | { stage: 'files'; workspaceId: string; browserPath: string }
  | { stage: 'editor'; workspaceId: string; browserPath: string; filePath: string };

interface WorkspaceRouteState {
  openParrotWorkspace?: PhoneWorkspaceNavigation;
  [key: string]: unknown;
}

const LazyMarkdownEditor = lazy(() => import('../components/MarkdownEditor').then((module) => ({ default: module.MarkdownEditor })));
const LazyWorkspaceCodeEditor = lazy(async () => {
  const [{ default: CodeMirror }, { json }, { EditorView }] = await Promise.all([
    import('@uiw/react-codemirror'),
    import('@codemirror/lang-json'),
    import('@codemirror/view'),
  ]);
  // biome-ignore lint/correctness/noComponentHookFactories: React.lazy creates this component once, outside rendering.
  function WorkspaceCodeEditor({
    value,
    onChange,
    language,
    readOnly,
    height,
    label,
  }: {
    value: string;
    onChange(value: string): void;
    language: 'json' | 'text';
    readOnly: boolean;
    height: string;
    label: string;
  }) {
  useLocalization();
    const colorScheme = useComputedColorScheme('dark', { getInitialValueInEffect: false });
    return <CodeMirror value={value} onChange={onChange} extensions={[...(language === 'json' ? [json()] : []), appSyntaxHighlighting, EditorView.contentAttributes.of({ 'aria-label': label })]} theme={colorScheme} editable={!readOnly} height={height} />;
  }
  return { default: WorkspaceCodeEditor };
});

export function WorkspacesPage({ mobileSurface = false, isActive = true, kind = 'vault' }: { mobileSurface?: boolean; isActive?: boolean; kind?: 'vault' | 'results' }) {
  const { language } = useLocalization();
  const location = useLocation();
  const navigate = useNavigate();
  const tablet = useMediaQuery('(min-width: 768px)', false, { getInitialValueInEffect: false });
  const phoneWorkspace = mobileSurface && !tablet;
  const [searchParams, setSearchParams] = useSearchParams();
  const markdownNavigation = useMarkdownNavigation();
  const confirmDelete = useConfirmation();
  const workspacesQuery = useQuery({ queryKey: queryKeys.workspaces, queryFn: api.listWorkspaces });
  const workspaces = asList<Workspace>(workspacesQuery.data, 'workspaces', 'vaults', 'items');
  const selectedWorkspace = workspaces.find((workspace) => kind === 'results'
    ? idOf(workspace, 'workspaceId', 'id') === 'workflow-results'
    : Boolean(workspace.isRuntimePersonalVault ?? workspace.IsRuntimePersonalVault));
  const selectedId = selectedWorkspace ? idOf(selectedWorkspace, 'workspaceId', 'id') ?? '' : '';
  const [settingsOpened, setSettingsOpened] = useState(false);
  const [picturesOpened, setPicturesOpened] = useState(false);
  const [pictureEditState, setPictureEditState] = useState<PictureEditState>({ dirty: false, busy: false });
  const [path, setPath] = useState('');
  const [selectedPath, setSelectedPath] = useState('');
  const [projectLinkPath, setProjectLinkPath] = useState<string | null>(null);
  const [selectedFileInfo, setSelectedFileInfo] = useState<{ contentType: string; size: number; modifiedAt: string | null; version: string | null; truncated: boolean } | null>(null);
  const [search, setSearch] = useState('');
  const [debounced] = useDebouncedValue(search, 300);
  const [mode, setMode] = useState<MarkdownEditorMode>('visual');
  const [text, setText] = useState('');
  const [savedText, setSavedText] = useState('');
  const [entryDialog, setEntryDialog] = useState<{ action: 'create'; kind: 'markdown' | 'json' | 'text' | 'folder' } | { action: 'rename' | 'move'; entry: WorkspaceEntry } | null>(null);
  const [entryName, setEntryName] = useState('');
  const [destinationFolder, setDestinationFolder] = useState('');
  const [entrySaving, setEntrySaving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [copying, setCopying] = useState(false);
  const [deletingPlanId, setDeletingPlanId] = useState<string | null>(null);
  const [sharePlanId, setSharePlanId] = useState<string | null>(null);
  const [recipientEmail, setRecipientEmail] = useState('');
  const [editConflict, setEditConflict] = useState(false);
  const [runPlanId, setRunPlanId] = useState<string | null>(null);
  const [runWorkflowId, setRunWorkflowId] = useState('');
  const [runInput, setRunInput] = useState('');
  const restoringPhoneEditor = useRef('');
  const previousPhoneWorkspace = useRef(phoneWorkspace);
  const routeState = location.state && typeof location.state === 'object' ? location.state as WorkspaceRouteState : {};
  const phoneNavigation = routeState.openParrotWorkspace;
  const selected = workspaces.find((workspace) => idOf(workspace, 'workspaceId', 'id') === selectedId);
  const selectedReadOnly = Boolean(selected?.readOnly ?? selected?.ReadOnly) || String(selected?.accessMode ?? '').toLowerCase() === 'readonly';
  const selectedIsWorkflowResults = String(selected?.rootKind ?? selected?.RootKind ?? '').toLowerCase() === 'workflowresults';
  const resultRootPath = selectedIsWorkflowResults ? path.replaceAll('\\', '/').split('/').filter(Boolean).slice(0, 2).join('/') : '';
  const canCurateCurrentFolder = !/^_pictures(?:\/|$)/i.test(path) && !selectedReadOnly && (!selectedIsWorkflowResults || path.replaceAll('\\', '/').split('/').filter(Boolean).length >= 2);
  const selectedPictureName = kind === 'vault' ? pictureFileName('/' + selectedPath.replace(/^\/+/, '')) : undefined;
  const selectedExtension = extensionOf(selectedPath);
  const selectedIsMarkdown = selectedExtension === '.md' || selectedExtension === '.markdown';
  const selectedIsJson = selectedExtension === '.json';
  const selectedIsText = Boolean(selectedExtension) && !selectedIsMarkdown && !selectedIsJson;
  const selectedIsEditableText = selectedIsMarkdown || selectedIsJson || selectedIsText;
  const selectedHasPreview = selectedIsEditableText;
  const hasUnsavedChanges = pictureEditState.dirty || (selectedIsEditableText && text !== savedText);
  const selectedContentReadOnly = !canCurateCurrentFolder || Boolean(selectedFileInfo?.truncated);
  const entriesQuery = useQuery({
    queryKey: queryKeys.workspaceEntries(selectedId, path, debounced),
    queryFn: () => debounced ? api.searchWorkspace(selectedId, debounced, path) : api.listWorkspaceEntries(selectedId, path),
    enabled: Boolean(selectedId),
  });
  const entries = asList<WorkspaceEntry>(entriesQuery.data, 'entries', 'results', 'items');
  const foldersQuery = useQuery({
    queryKey: ['workspace-folders', selectedId, resultRootPath],
    queryFn: () => api.listWorkspaceFolders(selectedId, undefined, resultRootPath || undefined),
    enabled: Boolean(selectedId && entryDialog?.action === 'move'),
  });
  const folderOptions = workspaceFolderOptions(foldersQuery.data);
  const moveFolderOptions = useMemo(() => {
    const scoped = selectedIsWorkflowResults
      ? folderOptions.filter((option) => option.value === resultRootPath || option.value.startsWith(`${resultRootPath}/`))
      : folderOptions;
    if (entryDialog?.action !== 'move' || !isFolder(entryDialog.entry)) return scoped;
    const source = entryPath(entryDialog.entry).replaceAll('\\', '/').replace(/\/+$/g, '');
    return scoped.filter((option) => option.value !== source && !option.value.startsWith(`${source}/`));
  }, [entryDialog, folderOptions, resultRootPath, selectedIsWorkflowResults]);
  const sharesQuery = useQuery({ queryKey: ['workflow-result-shares', sharePlanId], queryFn: () => api.listWorkflowResultShares(sharePlanId!), enabled: Boolean(sharePlanId) });
  const shares = asList<Record<string, unknown>>(sharesQuery.data, 'shares', 'items');
  const workflowsQuery = useQuery({ queryKey: queryKeys.workflows, queryFn: api.listWorkflows, enabled: Boolean(runPlanId) });
  const workflows = asList<WorkflowTemplate>(workflowsQuery.data, 'templates', 'workflows', 'items');
  const selectedWorkflow = workflows.find((workflow) => idOf(workflow, 'templateId', 'id') === runWorkflowId);

  const notifyError = (error: unknown) => notifications.show({ color: 'red', message: errorOf(error).message });
  const refreshEntries = () => void entriesQuery.refetch();
  const clearSelection = () => {
    setSelectedPath('');
    setPictureEditState({ dirty: false, busy: false });
    setSelectedFileInfo(null);
    setText('');
    setSavedText('');
    setEditConflict(false);
  };
  const confirmDiscard = () => !pictureEditState.busy && (!hasUnsavedChanges || confirm(t("Discard unsaved changes?")));
  const writePhoneNavigation = (navigation: PhoneWorkspaceNavigation, replace = false) => {
    if (!phoneWorkspace) return;
    navigate(location.pathname, { replace, state: { ...routeState, openParrotWorkspace: navigation } });
  };
  const establishPhoneEditorHistory = (workspaceId: string, filePath: string) => {
    if (!phoneWorkspace) return;
    const browserPath = parentPath(filePath);
    writePhoneNavigation({ stage: 'files', workspaceId, browserPath });
    queueMicrotask(() => writePhoneNavigation({ stage: 'editor', workspaceId, browserPath, filePath }));
  };
  const closeWorkspace = () => {
    if (!confirmDiscard()) return;
    setPath('');
    setSearch('');
    clearSelection();
    writePhoneNavigation({ stage: 'files', workspaceId: selectedId, browserPath: '' }, true);
  };
  const returnToFiles = () => {
    if (!confirmDiscard()) return;
    restoringPhoneEditor.current = 'leaving';
    clearSelection();
    if (phoneWorkspace && phoneNavigation?.stage === 'editor') navigate(-1);
  };

  const openWorkspacePath = async (workspaceId: string, nextPath: string) => {
    const value = await api.previewWorkspaceEntry(workspaceId, nextPath) as Record<string, unknown>;
    const next = String(value.text ?? value.Text ?? value.content ?? value.markdown ?? '');
    setPath(parentPath(nextPath));
    setSelectedPath(nextPath);
    setSelectedFileInfo({
      contentType: String(value.contentType ?? value.ContentType ?? 'unknown'),
      size: Number(value.size ?? value.Size ?? 0),
      modifiedAt: value.modifiedAt == null && value.ModifiedAt == null ? null : String(value.modifiedAt ?? value.ModifiedAt),
      version: value.version == null && value.Version == null ? null : String(value.version ?? value.Version),
      truncated: Boolean(value.truncated ?? value.Truncated),
    });
    setText(next);
    setSavedText(next);
    setEditConflict(false);
  };

  useEffect(() => {
    const enteredPhoneWorkspace = phoneWorkspace && !previousPhoneWorkspace.current;
    previousPhoneWorkspace.current = phoneWorkspace;
    if (!phoneWorkspace || !isActive) return;
    if (phoneNavigation && phoneNavigation.workspaceId !== selectedId) return;
    if (enteredPhoneWorkspace && !phoneNavigation && selectedId) {
      if (selectedPath) establishPhoneEditorHistory(selectedId, selectedPath);
      else writePhoneNavigation({ stage: 'files', workspaceId: selectedId, browserPath: path });
      return;
    }
    if (!phoneNavigation) {
      if (!selectedId) return;
      if (selectedPath && !confirmDiscard()) {
        navigate(1);
        return;
      }
      setPath('');
      setSearch('');
      clearSelection();
      return;
    }
    if (phoneNavigation.stage === 'files') {
      restoringPhoneEditor.current = '';
      if (selectedPath) {
        if (!confirmDiscard()) {
          navigate(1);
          return;
        }
        clearSelection();
      }
      if (path !== phoneNavigation.browserPath) setPath(phoneNavigation.browserPath);
      return;
    }
    if (selectedId === phoneNavigation.workspaceId && selectedPath === phoneNavigation.filePath) {
      restoringPhoneEditor.current = '';
      return;
    }
    const restoreKey = `${phoneNavigation.workspaceId}:${phoneNavigation.filePath}`;
    if (restoringPhoneEditor.current === 'leaving') return;
    if (restoringPhoneEditor.current === restoreKey) return;
    restoringPhoneEditor.current = restoreKey;
    void openWorkspacePath(phoneNavigation.workspaceId, phoneNavigation.filePath)
      .catch((error) => {
        notifyError(error);
        navigate(-1);
      })
      .finally(() => {
        if (restoringPhoneEditor.current === restoreKey) restoringPhoneEditor.current = '';
      });
    // Route history is the source of truth for phone drill-down state. The
    // editor loader intentionally runs only when that state changes.
    // biome-ignore lint/correctness/useExhaustiveDependencies: this effect intentionally runs only for the editor lifecycle dependencies below.
  }, [isActive, phoneWorkspace, phoneNavigation?.stage, phoneNavigation?.workspaceId, phoneNavigation?.browserPath, phoneNavigation?.stage === 'editor' ? phoneNavigation.filePath : '', selectedId, selectedPath, path, hasUnsavedChanges, navigate]);

  useEffect(() => {
    const workflowPlan = searchParams.get('workflowPlan');
    const workflowPath = searchParams.get('workflowPath');
    if (!isActive || kind !== 'results' || !workflowPlan || !workflowPath || workspacesQuery.isLoading) return;
    setSearchParams({}, { replace: true });
    if (!workspaces.some((workspace) => idOf(workspace, 'workspaceId', 'id') === 'workflow-results') || !confirmDiscard()) return;
    clearSelection();
    const open = async () => {
      const ownedPath = `mine/${workflowPlan}/${workflowPath}`;
      try {
        await openWorkspacePath('workflow-results', ownedPath);
        return ownedPath;
      } catch {
        const sharedPath = `shared/${workflowPlan}/${workflowPath}`;
        await openWorkspacePath('workflow-results', sharedPath);
        return sharedPath;
      }
    };
    void open().then((openedPath) => establishPhoneEditorHistory('workflow-results', openedPath)).catch(notifyError);
    // biome-ignore lint/correctness/useExhaustiveDependencies: this effect intentionally runs only for the editor lifecycle dependencies below.
  }, [isActive, kind, searchParams, setSearchParams, workspacesQuery.isLoading, workspacesQuery.data]);

  useEffect(() => {
    const requestedPath = searchParams.get('vaultPath');
    if (!isActive || kind !== 'vault' || !requestedPath || workspacesQuery.isLoading) return;
    setSearchParams({}, { replace: true });
    const vaultPath = personalVaultPath(requestedPath);
    if (!vaultPath) {
      notifications.show({ color: 'red', get message() { return t("The Personal Vault link is invalid or unsupported."); } });
      return;
    }
    if (!confirmDiscard()) return;
    const personalVault = workspaces.find((workspace) => Boolean(workspace.isRuntimePersonalVault ?? workspace.IsRuntimePersonalVault));
    if (!personalVault) {
      notifications.show({ color: 'red', get message() { return t("Your runtime Personal Vault is not available."); } });
      return;
    }
    const workspaceId = idOf(personalVault, 'workspaceId', 'WorkspaceId', 'id');
    if (!workspaceId) {
      notifications.show({ color: 'red', get message() { return t("The Personal Vault has no valid workspace identifier."); } });
      return;
    }
    clearSelection();
    setPath(parentPath(vaultPath));
    void openWorkspacePath(workspaceId, vaultPath).then(() => establishPhoneEditorHistory(workspaceId, vaultPath)).catch(notifyError);
    // The URL parameter is a one-shot navigation intent; editor state remains mounted after consumption.
    // biome-ignore lint/correctness/useExhaustiveDependencies: this effect intentionally runs only for the editor lifecycle dependencies below.
  }, [isActive, kind, searchParams, setSearchParams, workspacesQuery.isLoading, workspacesQuery.data]);

  const openEntry = async (entry: WorkspaceEntry) => {
    const nextPath = entryPath(entry);
    if (isFolder(entry)) {
      if (!confirmDiscard()) return;
      setPath(nextPath);
      clearSelection();
      writePhoneNavigation({ stage: 'files', workspaceId: selectedId, browserPath: nextPath }, true);
      return;
    }
    if (!confirmDiscard()) return;
    if (phoneWorkspace) {
      writePhoneNavigation({ stage: 'editor', workspaceId: selectedId, browserPath: path, filePath: nextPath });
      return;
    }
    try {
      await openWorkspacePath(selectedId, nextPath);
    } catch (error) {
      notifyError(error);
    }
  };

  const grantShare = useMutation({ mutationFn: () => api.shareWorkflowResult(sharePlanId!, recipientEmail.trim()), onSuccess: () => { setRecipientEmail(''); void sharesQuery.refetch(); }, onError: notifyError });
  const revokeShare = useMutation({ mutationFn: (userId: string) => api.revokeWorkflowResultShare(sharePlanId!, userId), onSuccess: () => sharesQuery.refetch(), onError: notifyError });
  const runFromResult = useMutation({
    mutationFn: () => api.runWorkflow(runWorkflowId, runInput.trim() || undefined, String(selectedWorkflow?.ownerAgentId ?? '') || undefined, runPlanId ?? undefined),
    onSuccess: () => {
      setRunPlanId(null);
      setRunWorkflowId('');
      setRunInput('');
      notifications.show({ color: 'teal', get message() { return t("Workflow started from the curated result snapshot."); } });
    },
    onError: notifyError,
  });

  const createEntry = async (kind: 'markdown' | 'json' | 'text' | 'folder', rawName: string) => {
    let normalizedName = validateWorkspaceEntryName(rawName);
    if (kind !== 'folder' && !selectedIsWorkflowResults) normalizedName = normalizeNewWorkspaceFileName(normalizedName, kind);
    else {
      if (kind === 'markdown' && !normalizedName.toLowerCase().endsWith('.md')) normalizedName += '.md';
      if (kind === 'json' && !normalizedName.toLowerCase().endsWith('.json')) normalizedName += '.json';
      if (kind === 'text' && !normalizedName.toLowerCase().endsWith('.txt')) normalizedName += '.txt';
    }
    try {
      const result = await api.mutateWorkspaceEntry(selectedId, kind === 'folder' ? 'createFolder' : 'createFile', {
        folderPath: path,
        name: normalizedName,
        ...(kind === 'markdown' ? { text: '' } : {}),
        ...(kind === 'json' ? { kind: 'json', text: '{}' } : {}),
        ...(kind === 'text' ? { kind: 'text', text: '' } : {}),
      }) as Record<string, unknown>;
      refreshEntries();
      setEntryDialog(null);
      setEntryName('');
      if (kind !== 'folder') {
        const nextPath = String(result.path ?? [path, normalizedName].filter(Boolean).join('/'));
        const nextText = String(result.text ?? result.Text ?? '');
        setSelectedPath(nextPath);
        setSelectedFileInfo({
          contentType: String(result.contentType ?? result.ContentType ?? 'unknown'),
          size: Number(result.size ?? result.Size ?? 0),
          modifiedAt: result.modifiedAt == null && result.ModifiedAt == null ? null : String(result.modifiedAt ?? result.ModifiedAt),
          version: result.version == null && result.Version == null ? null : String(result.version ?? result.Version),
          truncated: Boolean(result.truncated ?? result.Truncated),
        });
        setText(nextText);
        setSavedText(nextText);
        setEditConflict(false);
        writePhoneNavigation({ stage: 'editor', workspaceId: selectedId, browserPath: path, filePath: nextPath });
      }
    } catch (error) {
      notifyError(error);
    }
  };

  const renameEntry = async (entry: WorkspaceEntry, rawName: string) => {
    const oldPath = entryPath(entry);
    const oldName = String(entry.name ?? oldPath.split('/').at(-1) ?? '');
    let nextName = validateWorkspaceEntryName(rawName);
    if (!isFolder(entry) && !selectedIsWorkflowResults) nextName = normalizeRenamedWorkspaceFileName(nextName, oldName);
    else {
      if (oldName.toLowerCase().endsWith('.md') && !nextName.toLowerCase().endsWith('.md')) nextName += '.md';
      if (oldName.toLowerCase().endsWith('.json') && !nextName.toLowerCase().endsWith('.json')) nextName += '.json';
      if (oldName.toLowerCase().endsWith('.txt') && !nextName.toLowerCase().endsWith('.txt')) nextName += '.txt';
    }
    if (nextName === oldName) {
      setEntryDialog(null);
      setEntryName('');
      return;
    }
    if (selectedPath === oldPath && !confirmDiscard()) return;
    try {
      const result = await api.mutateWorkspaceEntry(selectedId, 'rename', { path: oldPath, name: nextName }) as Record<string, unknown>;
      if (selectedPath === oldPath) {
        const nextPath = String(result.path ?? [parentPath(oldPath), nextName].filter(Boolean).join('/'));
        setSelectedPath(nextPath);
        setSavedText(text);
        writePhoneNavigation({ stage: 'editor', workspaceId: selectedId, browserPath: path, filePath: nextPath }, true);
      }
      refreshEntries();
      setEntryDialog(null);
      setEntryName('');
    } catch (error) {
      notifyError(error);
    }
  };

  const moveEntry = async (entry: WorkspaceEntry, destinationFolderPath: string) => {
    const oldPath = entryPath(entry);
    if (destinationFolderPath === parentPath(oldPath)) return;
    if (selectedPath === oldPath && !confirmDiscard()) return;
    try {
      const result = await api.mutateWorkspaceEntry(selectedId, 'move', { path: oldPath, destinationFolderPath }) as Record<string, unknown>;
      if (selectedPath === oldPath) setSelectedPath(String(result.path ?? [destinationFolderPath, oldPath.split('/').at(-1)].filter(Boolean).join('/')));
      refreshEntries();
      setEntryDialog(null);
      setDestinationFolder('');
    } catch (error) {
      notifyError(error);
    }
  };

  const submitEntryDialog = async () => {
    if (!entryDialog || entrySaving) return;
    setEntrySaving(true);
    try {
      if (entryDialog.action === 'create') await createEntry(entryDialog.kind, entryName);
      else if (entryDialog.action === 'rename') await renameEntry(entryDialog.entry, entryName);
      else await moveEntry(entryDialog.entry, destinationFolder);
    } catch (error) {
      notifyError(error);
    } finally {
      setEntrySaving(false);
    }
  };

  const deleteEntry = async (entry: WorkspaceEntry) => {
    const target = entryPath(entry);
    if (!await confirmDelete({ get title() { return t("Delete workspace entry?"); }, message: t("Permanently delete “{arg0}”? This cannot be undone.", { arg0: String(entry.name ?? target) }) })) return;
    if (selectedPath === target && !confirmDiscard()) return;
    try {
      await api.mutateWorkspaceEntry(selectedId, 'delete', { path: target, recursive: isFolder(entry) });
      if (selectedPath === target) clearSelection();
      refreshEntries();
    } catch (error) {
      notifyError(error);
    }
  };

  const deleteWorkflowResult = async (entry: WorkspaceEntry) => {
    const planId = String(entry.planId ?? entry.PlanId ?? '');
    if (!planId || deletingPlanId) return;
    const resultName = String(entry.name ?? entryPath(entry));
    if (!await confirmDelete({
      get title() { return t("Delete workflow result?"); },
      message: t("Permanently delete “{arg0}” and revoke access for everyone it was shared with? This cannot be undone.", { arg0: resultName }),
      get confirmLabel() { return t("Delete"); },
    })) return;
    setDeletingPlanId(planId);
    try {
      await api.deleteWorkflowResult(planId);
      if (selectedPath === `mine/${planId}` || selectedPath.startsWith(`mine/${planId}/`)) clearSelection();
      refreshEntries();
    } catch (error) {
      notifyError(error);
    } finally {
      setDeletingPlanId(null);
    }
  };

  const save = async () => {
    const nextText = text;
    if (selectedIsJson) {
      try {
        JSON.parse(nextText);
      } catch (error) {
        notifications.show({ color: 'red', message: t("JSON is invalid: {arg0}", { arg0: error instanceof Error ? error.message : 'Please correct the document before saving.' }) });
        return;
      }
    }
    try {
      const result = await api.mutateWorkspaceEntry(selectedId, 'saveFile', {
        path: selectedPath,
        text: nextText,
        ...(selectedFileInfo?.version ? { expectedVersion: selectedFileInfo.version } : {}),
      }) as Record<string, unknown>;
      setText(nextText);
      setSavedText(nextText);
      setEditConflict(false);
      setSelectedFileInfo((current) => current ? {
        ...current,
        version: result.version == null && result.Version == null ? current.version : String(result.version ?? result.Version),
        modifiedAt: result.modifiedAt == null && result.ModifiedAt == null ? current.modifiedAt : String(result.modifiedAt ?? result.ModifiedAt),
        size: Number(result.size ?? result.Size ?? current.size),
      } : current);
      notifications.show({ color: 'parrot', get message() { return t("Workspace file saved."); } });
      refreshEntries();
    } catch (error) {
      if ((errorOf(error).status === 409 || errorOf(error).code === 'conflict')) setEditConflict(true);
      notifyError(error);
    }
  };

  const exportingNote = useRef(false);
  const saveNoteAs = async (format: NoteFormat) => {
    if (exportingNote.current || downloading || !selectedIsMarkdown || selectedFileInfo?.truncated) return;
    exportingNote.current = true;
    const content = text;
    const fileName = selectedPath.split('/').at(-1) ?? 'note.md';
    const workspaceId = selectedId;
    setDownloading(true);
    try {
      const { generateNoteFile, bytesToBase64 } = await import('../lib/noteExport');
      const document = await generateNoteFile(format, content, workspaceId);
      const result = await api.saveWorkspaceNoteAs({ language, fileName, format, base64Data: bytesToBase64(document.bytes) });
      if (result.status === 'saved') {
        notifications.show({ color: 'parrot', message: t('{arg0} was saved.', { arg0: result.fileName }) });
        if (document.warnings.length) notifications.show({ color: 'yellow', message: t('{count} pictures were replaced with placeholders.', { count: document.warnings.length }) });
      }
    } catch (error) { notifyError(error); }
    finally { exportingNote.current = false; setDownloading(false); }
  };

  const downloadNote = async () => {
    if (!selectedPath || !selectedIsEditableText || downloading) return;
    setDownloading(true);
    try {
      const result = await api.downloadWorkspaceNote({ fileName: selectedPath.split('/').at(-1) ?? 'note.md', content: text });
      notifications.show({ color: 'parrot', message: t("{arg0} was saved.", { arg0: result.fileName }) });
    } catch (error) {
      notifyError(error);
    } finally {
      setDownloading(false);
    }
  };

  const downloadFile = async () => {
    if (!selectedPath || downloading) return;
    setDownloading(true);
    try {
      const result = await api.downloadWorkspaceFile(selectedId, selectedPath);
      notifications.show({ color: 'parrot', message: t("{arg0} was saved.", { arg0: result.fileName }) });
    } catch (error) {
      if (errorOf(error).code !== 'dialog_cancelled') notifyError(error);
    } finally { setDownloading(false); }
  };

  const copyNote = async () => {
    if (!selectedPath || !selectedIsEditableText || copying) return;
    setCopying(true);
    try {
      await copyTextToClipboard(text);
      notifications.show({ color: 'parrot', get message() { return t("Note copied to clipboard."); } });
    } catch (error) {
      notifyError(error);
    } finally {
      setCopying(false);
    }
  };

  if (workspacesQuery.isLoading) return <LoadingState label={kind === 'results' ? t("Loading workflow results…") : t("Loading Personal Vault…")} />;

  if (selected) {
    const phoneStage = selectedPath ? 'editor' : 'files';
    const editorHeight = phoneWorkspace
      ? 'max(320px, calc(var(--mobile-viewport-height, 100dvh) - 285px))'
      : 'clamp(440px, calc(100vh - 300px), 700px)';
    return <div className="page workspace-detail-page" data-workspace-presentation={phoneWorkspace ? 'phone' : 'split'} data-workspace-stage={phoneWorkspace ? phoneStage : 'split'}>
      <PageHeader
        title={phoneWorkspace && selectedPath ? selectedPath.split('/').at(-1) ?? (kind === 'results' ? t("Workflow results") : t("Personal Vault")) : (kind === 'results' ? t("Workflow results") : t("Personal Vault"))}
        actions={<>
          {phoneWorkspace && selectedPath
            ? <WorkspaceBackButton label={t("Back to files")} onClick={returnToFiles} />
            : (selectedPath || path) ? <WorkspaceBackButton label={kind === 'results' ? t("All results") : t("All files")} onClick={closeWorkspace} /> : null}
          {kind === 'results' && !mobileSurface && <Button variant="subtle" onClick={() => navigate('/workflows')}>{t("Workflows")}</Button>}
          {kind === 'vault' && <WorkspaceHeaderAction mobile={mobileSurface} label={t("Pictures")} icon={IconPhoto} onClick={() => setPicturesOpened(true)} />}
          {kind === 'vault' && <WorkspaceHeaderAction mobile={mobileSurface} label={t("Vault settings")} icon={IconSettings} onClick={() => setSettingsOpened(true)} />}
          {selectedPath && selectedIsEditableText && <><WorkspaceHeaderAction mobile={mobileSurface} label={t("Copy to clipboard")} icon={IconCopy} loading={copying} onClick={() => void copyNote()} />{kind === 'vault' && selectedIsMarkdown && !mobileSurface ? <Menu withinPortal>
            <Menu.Target><IconAction variant="subtle" label={t('Export')} loading={downloading} disabled={Boolean(selectedFileInfo?.truncated)}><IconDownload size={18} /></IconAction></Menu.Target>
            <Menu.Dropdown><Menu.Item onClick={() => void saveNoteAs('markdown')}>Markdown (.md)</Menu.Item><Menu.Item onClick={() => void saveNoteAs('docx')}>Word (.docx)</Menu.Item><Menu.Item onClick={() => void saveNoteAs('pdf')}>PDF (.pdf)</Menu.Item></Menu.Dropdown>
          </Menu> : <WorkspaceHeaderAction mobile={mobileSurface} label={t("Download")} icon={IconDownload} loading={downloading} onClick={() => void downloadNote()} />}</>}
          {selectedPath && !selectedIsEditableText && !selectedPictureName && <WorkspaceHeaderAction mobile={mobileSurface} label={t("Download")} icon={IconDownload} loading={downloading} onClick={() => void downloadFile()} />}
          {selectedPath && !selectedContentReadOnly && selectedHasPreview && <BackendAction><WorkspaceHeaderAction mobile={mobileSurface} label={t("Save")} icon={IconDeviceFloppy} filled disabled={!hasUnsavedChanges} onClick={() => void save()} /></BackendAction>}
        </>}
      />
      <div className="workspace-grid">
        {(!phoneWorkspace || !selectedPath) && <Paper className="glass-panel workspace-browser-panel" data-testid={phoneWorkspace ? 'workspace-phone-files' : undefined} p="md">
          <Stack>
            <TextInput leftSection={<IconSearch size={16} />} placeholder={kind === 'results' ? t("Search results") : t("Search vault")} value={search} onChange={(event) => setSearch(event.currentTarget.value)} />
            {(canCurateCurrentFolder || path) && <Group gap="xs">
              {canCurateCurrentFolder && <>
                <IconAction label={t("New Markdown file")} size="sm" variant="light" onClick={() => { setEntryName(''); setEntryDialog({ action: 'create', kind: 'markdown' }); }}><IconPlus size={16} /></IconAction>
                <IconAction label={t("New JSON file")} size="sm" variant="light" onClick={() => { setEntryName(''); setEntryDialog({ action: 'create', kind: 'json' }); }}><IconBraces size={16} /></IconAction>
                <IconAction label={t("New text file")} size="sm" variant="light" onClick={() => { setEntryName(''); setEntryDialog({ action: 'create', kind: 'text' }); }}><IconFile size={16} /></IconAction>
                <IconAction label={t("New folder")} size="sm" variant="light" onClick={() => { setEntryName(''); setEntryDialog({ action: 'create', kind: 'folder' }); }}><IconFolderPlus size={16} /></IconAction>
              </>}
              {path && <IconAction label={t("Up one folder")} size="sm" variant="subtle" onClick={() => { if (confirmDiscard()) { setPath(parentPath(path)); clearSelection(); } }}><IconArrowUp size={16} /></IconAction>}
            </Group>}
            {!mobileSurface && path && <Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>{path}</Text>}
            {entriesQuery.isLoading ? <LoadingState /> : entriesQuery.error && !entriesQuery.data ? <ErrorState error={entriesQuery.error} /> : !entries.length ? <Text c="dimmed">{debounced ? t("No matching files.") : t("No files in this folder yet.")}</Text> : entries.map((entry) => {
              const target = entryPath(entry);
              const directory = isFolder(entry);
              const runFolder = workflowResultRunFolder(entry);
              const runStatus = runFolder ? workflowResultStatus(entry) : null;
              const finishedAt = runFolder ? workflowResultFinishedAt(entry) : null;
              const workflowPlanId = String(entry.planId ?? entry.PlanId ?? '');
              const canDeleteWorkflowResult = runFolder && Boolean(entry.canDelete ?? entry.CanDelete) && Boolean(workflowPlanId);
              const entrySegments = target.replaceAll('\\', '/').split('/').filter(Boolean);
              const stableSummary = selectedIsWorkflowResults && entrySegments.length === 3 && entrySegments[2]?.toLowerCase() === 'summary.md';
              const canMutateEntry = !/^_pictures(?:\/|$)/i.test(target) && !selectedReadOnly && (!selectedIsWorkflowResults || (!debounced && entrySegments.length >= 3 && !stableSummary));
              const canLinkEntry = kind === 'vault' && !directory && !/^_pictures(?:\/|$)/i.test(target);
              const StatusIcon = runStatus?.icon;
              return <Group key={target} gap={4} wrap="nowrap">
                <Tooltip label={String(entry.name ?? target.split('/').at(-1) ?? target)} disabled={kind !== 'vault'} multiline maw={420} styles={{ tooltip: { overflowWrap: 'anywhere' } }} openDelay={300} events={{ hover: true, focus: true, touch: false }} withArrow>
                <Button style={{ flex: 1, minWidth: 0 }} justify="flex-start" variant={selectedPath === target ? 'light' : 'subtle'} color="gray" leftSection={directory ? <IconFolder size={17} /> : kind === 'vault' && pictureFileName('/' + target.replace(/^\/+/, '')) ? <IconPhoto size={17} /> : <IconFile size={17} />} onClick={() => void openEntry(entry)}>
                  <Stack gap={2} align="flex-start">
                    <Text inherit>{String(entry.name ?? target)}</Text>
                    {runFolder && (runStatus || finishedAt) && <Group gap="xs" wrap="nowrap">
                      {runStatus && StatusIcon && <Group gap={4} wrap="nowrap" style={{ color: `var(--mantine-color-${runStatus.color}-text)` }} data-workflow-result-status={runStatus.label.toLowerCase()}><StatusIcon size={14} aria-hidden="true" /><Text inherit size="xs">{runStatus.label}</Text></Group>}
                      {finishedAt && <Text size="xs" c="dimmed">{finishedAt}</Text>}
                    </Group>}
                  </Stack>
                </Button>
                </Tooltip>
                {(canMutateEntry || canLinkEntry) && <Menu position="bottom-end" withinPortal>
                  <Menu.Target><IconAction label={t("Actions for {arg0}", { arg0: String(entry.name ?? target) })} variant="subtle" color="gray"><IconDotsVertical size={16} /></IconAction></Menu.Target>
                  <Menu.Dropdown>
                    {canLinkEntry && <BackendAction><Menu.Item onClick={() => setProjectLinkPath(target)}>{t("Link to project")}</Menu.Item></BackendAction>}
                    {canMutateEntry && <><Menu.Item leftSection={<IconPencil size={15} />} onClick={() => { setEntryName(String(entry.name ?? target.split('/').at(-1) ?? '')); setEntryDialog({ action: 'rename', entry }); }}>{t("Rename")}</Menu.Item>
                    {(!directory || selectedIsWorkflowResults) && <Menu.Item leftSection={<IconFolder size={15} />} onClick={() => { setDestinationFolder(parentPath(target)); setEntryDialog({ action: 'move', entry }); }}>{t("Move")}</Menu.Item>}
                    <BackendAction><Menu.Item color="red" leftSection={<IconTrash size={15} />} onClick={() => void deleteEntry(entry)}>{t("Delete")}</Menu.Item></BackendAction></>}
                  </Menu.Dropdown>
                </Menu>}
                {Boolean(entry.canShare ?? entry.CanShare) && entry.planId && <IconAction label={t("Share {arg0}", { arg0: String(entry.name ?? target) })} variant="subtle" color="gray" onClick={() => { setSharePlanId(String(entry.planId)); setRecipientEmail(''); }}><IconShare size={16} /></IconAction>}
                {runFolder && workflowPlanId && <IconAction label={t("Run workflow from result {arg0}", { arg0: workflowPlanId })} variant="subtle" color="accent" onClick={() => { setRunPlanId(workflowPlanId); setRunWorkflowId(''); setRunInput(''); }}><IconPlayerPlay size={16} /></IconAction>}
                {canDeleteWorkflowResult && <BackendAction><IconAction label={t("Delete {arg0}", { arg0: String(entry.name ?? target) })} variant="subtle" color="red" loading={deletingPlanId === workflowPlanId} disabled={Boolean(deletingPlanId)} onClick={() => void deleteWorkflowResult(entry)}><IconTrash size={16} /></IconAction></BackendAction>}
              </Group>;
            })}
          </Stack>
        </Paper>}
        {(!phoneWorkspace || selectedPath) && <Paper className="glass-panel workspace-editor-panel" data-testid={phoneWorkspace ? 'workspace-phone-editor' : undefined} p="md">
          {selectedPath && <div className="content-heading" data-testid="document-heading">
            <Text fw={650} className="content-heading__title">{selectedPath}</Text>
            {kind === 'vault' && !selectedPictureName && <div className="content-heading__actions"><VaultProjects key={selectedPath} path={selectedPath} active={isActive} /></div>}
          </div>}
          <Suspense fallback={<LoadingState label={t("Loading workspace editor…")} />}>
            {!selectedPath ? <EmptyState title={t("Select a file")} message={t("Choose a Markdown document, JSON, text, or other file from the workspace.")} /> : selectedPictureName ?
              <VaultPictureDetails key={selectedId + selectedPath} workspaceId={selectedId} fileName={selectedPictureName} readOnly={selectedReadOnly} onEditStateChange={setPictureEditState} /> :
              selectedIsJson ? <Stack h="100%">{editConflict && <Alert color="orange" title={t("This file changed")} icon={<IconReload size={16} />}>{selectedIsWorkflowResults ? t("Your draft was kept. Reload the shared file before applying your changes.") : t("Your draft was kept. Reload the file before applying your changes.")}<Button ml="sm" size="compact-xs" variant="light" onClick={() => void openWorkspacePath(selectedId, selectedPath)}>{t("Reload")}</Button></Alert>}<LazyWorkspaceCodeEditor value={text} onChange={setText} language="json" label={t("Workspace JSON editor")} readOnly={selectedContentReadOnly} height={editorHeight} /></Stack> :
              selectedIsText ? <Stack h="100%">{editConflict && <Alert color="orange" title={t("This file changed")} icon={<IconReload size={16} />}>{selectedIsWorkflowResults ? t("Your draft was kept. Reload the shared file before applying your changes.") : t("Your draft was kept. Reload the file before applying your changes.")}<Button ml="sm" size="compact-xs" variant="light" onClick={() => void openWorkspacePath(selectedId, selectedPath)}>{t("Reload")}</Button></Alert>}<LazyWorkspaceCodeEditor value={text} onChange={setText} language="text" label={t("Workspace text editor")} readOnly={selectedContentReadOnly} height={editorHeight} /></Stack> :
              !selectedIsMarkdown ? <Stack h="100%" justify="center" align="center"><IconFile size={42} /><Text c="dimmed" ta="center">{selectedFileInfo?.contentType ?? t("Unknown type")} · {selectedFileInfo?.size ?? 0}  {t("bytes")}{selectedFileInfo?.modifiedAt ? t(" · modified {arg0}", { arg0: localizeFormatDateTime(new Date(selectedFileInfo.modifiedAt)) }) : ''}</Text><Text c="dimmed" ta="center">{t("This file type has no in-app preview. You can still manage it from the workspace list.")}</Text></Stack> :
              <Stack h="100%">
                {editConflict && <Alert color="orange" title={t("This file changed")} icon={<IconReload size={16} />}>{selectedIsWorkflowResults ? t("Your draft was kept. Reload the shared file before applying your changes.") : t("Your draft was kept. Reload the file before applying your changes.")}<Button ml="sm" size="compact-xs" variant="light" onClick={() => void openWorkspacePath(selectedId, selectedPath)}>{t("Reload")}</Button></Alert>}
                {selectedFileInfo?.truncated && <Alert color="yellow">{t("This preview is truncated and cannot be edited safely.")}</Alert>}
                <LazyMarkdownEditor key={selectedId + selectedPath} pictureWorkspaceId={kind === 'vault' && !mobileSurface ? selectedId : undefined} value={text} onChange={setText} mode={mode} onModeChange={setMode} enableVisualMode readOnly={selectedContentReadOnly} height={editorHeight} editorLabel={t("Workspace Markdown editor")} previewLabel={t("Workspace Markdown preview")} {...markdownNavigation} />
              </Stack>}
          </Suspense>
        </Paper>}
      </div>
      {projectLinkPath && <VaultProjectDialog key={projectLinkPath} path={projectLinkPath} active={isActive} onClose={() => setProjectLinkPath(null)} onAssigned={(result) => {
        if (selectedPath === result.previousPath) {
          setSelectedPath(result.path);
          writePhoneNavigation({ stage: 'editor', workspaceId: selectedId, browserPath: path, filePath: result.path }, true);
        }
      }} />}
      {picturesOpened && <VaultPictureDialog key={selectedId} workspaceId={selectedId} readOnly={selectedReadOnly} allowUpload={!mobileSurface} onClose={() => setPicturesOpened(false)} />}
      {settingsOpened && <PersonalVaultSettings onClose={() => setSettingsOpened(false)} />}
      <Modal opened={Boolean(entryDialog)} onClose={() => { if (!entrySaving) setEntryDialog(null); }} title={entryDialog?.action === 'create' ? t("New {arg0}", { arg0: entryDialog.kind === 'markdown' ? 'file' : entryDialog.kind }) : entryDialog?.action === 'rename' ? t("Rename entry") : t("Move entry")} centered closeButtonProps={{ 'aria-label': t("Close workspace action") }}>
        <Stack>
          {entryDialog?.action === 'move' ? <Select searchable allowDeselect={false} label={t("Destination folder")} description={t("Choose the folder that should contain this entry.")} value={destinationFolder} onChange={(value) => setDestinationFolder(value ?? '')} data={moveFolderOptions} disabled={foldersQuery.isLoading} nothingFoundMessage={t("No destination folders available")} /> : <TextInput autoFocus label={entryDialog?.action === 'rename' ? t("New name") : t("Name")} value={entryName} onChange={(event) => setEntryName(event.currentTarget.value)} />}
          {foldersQuery.isError && <Text c="red" size="sm">{errorOf(foldersQuery.error).message}</Text>}
          <Group justify="flex-end"><Button variant="subtle" disabled={entrySaving} onClick={() => setEntryDialog(null)}>{t("Cancel")}</Button><BackendAction><Button loading={entrySaving} disabled={entryDialog?.action === 'move' ? destinationFolder === parentPath(entryPath(entryDialog.entry)) : !entryName.trim()} onClick={() => void submitEntryDialog()}>{entryDialog?.action === 'create' ? t("Create") : entryDialog?.action === 'rename' ? t("Rename") : t("Move")}</Button></BackendAction></Group>
        </Stack>
      </Modal>
      <Modal opened={Boolean(sharePlanId)} onClose={() => setSharePlanId(null)} title={t("Share workflow result")} centered>
        <Stack>
          <Text size="sm" c="dimmed">{t("Recipients can edit this shared canonical workflow output. Only the owner can manage access or delete the complete result.")}</Text>
          <Group align="flex-end"><TextInput style={{ flex: 1 }} label={t("Account email")} value={recipientEmail} onChange={(event) => setRecipientEmail(event.currentTarget.value)} /><BackendAction><Button loading={grantShare.isPending} disabled={!recipientEmail.trim()} onClick={() => grantShare.mutate()}>{t("Share")}</Button></BackendAction></Group>
          {sharesQuery.isLoading && <Text size="sm">{t("Loading recipients…")}</Text>}
          {shares.map((share) => { const userId = idOf(share, 'granteeUserId', 'userId', 'id') ?? ''; return <Group key={userId} justify="space-between"><Text size="sm">{String(share.displayName ?? share.email ?? userId)}</Text><BackendAction><Button size="xs" color="red" variant="subtle" loading={revokeShare.isPending} onClick={() => revokeShare.mutate(userId)}>{t("Revoke")}</Button></BackendAction></Group>; })}
        </Stack>
      </Modal>
      <Modal opened={Boolean(runPlanId)} onClose={() => { if (!runFromResult.isPending) setRunPlanId(null); }} title={t("Run workflow from result")} centered>
        <Stack>
          <Text size="sm" c="dimmed">{t("The workflow receives a read-only snapshot of the entire curated result as it exists when the run starts.")}</Text>
          <Select searchable label={t("Workflow")} placeholder={t("Choose a workflow")} data={workflows.map((workflow) => ({ value: idOf(workflow, 'templateId', 'id') ?? '', label: labelOf(workflow, 'Workflow') })).filter((item) => item.value)} value={runWorkflowId || null} onChange={(value) => setRunWorkflowId(value ?? '')} loading={workflowsQuery.isLoading} nothingFoundMessage={t("No accessible workflows")} />
          <Textarea label={t("Additional instructions")} description={t("Optional guidance supplied alongside the result snapshot.")} minRows={4} value={runInput} onChange={(event) => setRunInput(event.currentTarget.value)} />
          <Group justify="flex-end"><Button variant="subtle" disabled={runFromResult.isPending} onClick={() => setRunPlanId(null)}>{t("Cancel")}</Button><BackendAction><Button leftSection={<IconPlayerPlay size={16} />} loading={runFromResult.isPending} disabled={!runWorkflowId} onClick={() => runFromResult.mutate()}>{t("Start workflow")}</Button></BackendAction></Group>
        </Stack>
      </Modal>
    </div>;
  }

  return <div className="page">
    <PageHeader title={kind === 'results' ? t("Workflow results") : t("Personal Vault")} />
    {workspacesQuery.error ? <ErrorState error={workspacesQuery.error} /> : <EmptyState title={kind === 'results' ? t("Results unavailable") : t("Personal Vault unavailable")} message={t("The storage area is not available yet. Retry after provisioning has completed.")} />}
    <Button variant="light" onClick={() => void workspacesQuery.refetch()}>{t("Retry")}</Button>
  </div>;
}

export function PersonalVaultPage(props: { mobileSurface?: boolean; isActive?: boolean }) {
  useLocalization();
  return <WorkspacesPage {...props} kind="vault" />;
}

export function WorkflowResultsPage(props: { mobileSurface?: boolean; isActive?: boolean }) {
  useLocalization();
  return <WorkspacesPage {...props} kind="results" />;
}
