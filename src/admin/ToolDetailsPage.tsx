import { enumLabel } from '../localization/translate';
import { numberInputProps } from '../localization/format';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { useDraftHydration } from '../lib/useDraftHydration';
import { BackendAction } from '../components/BackendAction';
import { useState } from 'react';
import { Alert, Badge, Button, Card, Group, Loader, MultiSelect, NumberInput, Select, Stack, Switch, TagsInput, Text, Title } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { api } from '../lib/ipc';
import { errorOf, type ToolRecord } from '../types';
import { useConfirmation } from '../components/ConfirmationProvider';
import { AdminPageHeader } from './AdminPage';
import { RuntimeSettings } from './settings/ExternalToolsSettingsPage';
import { IconUpload } from '@tabler/icons-react';
import { IconAction } from '../components/IconAction';

export function ToolDetailsPage({ external, settings = false }: { external: boolean; settings?: boolean }) {
  useLocalization();
  const { name = '' } = useParams();
  const navigate = useNavigate();
  const confirm = useConfirmation();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['admin', 'tool', name], queryFn: () => api.admin({ operation: 'getTool', id: name }) as Promise<ToolRecord>, enabled: Boolean(name) });
  const dependencies = useQuery({ queryKey: ['admin', 'tool-dependencies', name], queryFn: () => api.admin({ operation: 'getToolDependencies', id: name }) as Promise<{ agentAllowlist: Array<{ agentId: string; pattern: string }>; webSearch: boolean }>, enabled: external && Boolean(name) });
  const setEnabled = useMutation({ mutationFn: (enabled: boolean) => api.admin({ operation: 'saveToolConfiguration', id: name, body: { enabled, expectedRevision: query.data?.packageRevision } }), onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ['admin', 'tools'] }); await queryClient.invalidateQueries({ queryKey: ['admin', 'tool', name] }); } });
  const remove = useMutation({ mutationFn: () => api.admin({ operation: 'deleteTool', id: name }), onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ['admin', 'tools'] }); navigate('/tools/external'); } });
  if (query.isLoading) return <Loader/>;
  if (query.isError && !query.data) return <Text c="red">{errorOf(query.error).message}</Text>;
  const tool = query.data;
  if (!tool) return <Text>{t("Tool not found.")}</Text>;
  const isExternal = tool.kind === 'external' || tool.source === 'signed-bundle'
    || tool.definition?.executionKind === 'external';
  if (isExternal !== external) return <Navigate to={`/tools/${isExternal ? 'external' : 'internal'}/${encodeURIComponent(name)}`} replace/>;
  const path = `/tools/${external ? 'external' : 'internal'}/${encodeURIComponent(name)}`;
  return <Stack gap="lg">
    <AdminPageHeader title={name} action={<Group>
      <Button component={Link} variant="subtle" to={external ? '/tools/external' : '/tools/internal'}>{t("Back to tools")}</Button>
      {external && (settings ? <Button component={Link} to={path}>{t("Overview")}</Button> : <Button component={Link} to={`${path}/settings`}>{t("Settings")}</Button>)}
    </Group>}/>
    {!settings && <><Card className="glass-panel"><Stack gap="xs"><Title order={3}>{t("Overview")}</Title>
      <Text>{tool.definition?.description ?? t("No description provided.")}</Text>
      <Group><Badge>{tool.definition?.riskLevel ?? t("unspecified")}  {t("risk")}</Badge>
        {external && <><Badge color={tool.enabled ? 'teal' : 'gray'}>{tool.enabled ? t("Enabled") : t("Disabled")}</Badge><Text size="sm">{t("Revision:")} {tool.packageRevision ?? t("Legacy bundle")}</Text><Text size="sm">{t("Signer:")} {tool.signerName ?? t("Deployment signer")}</Text></>}
      </Group></Stack></Card>
      <Card className="glass-panel"><Title order={3}>{t("Definition")}</Title><pre className="admin-pre">{JSON.stringify(tool.definition ?? {}, null, 2)}</pre></Card>
      {external && <Card className="glass-panel"><Stack><Title order={3}>{t("Usage and management")}</Title>
        {dependencies.data?.agentAllowlist.map((item) => <Text key={item.agentId + item.pattern} size="sm"><Link to={`/agents/${encodeURIComponent(item.agentId)}`}>{t("Agent")} {item.agentId}</Link>: {item.pattern}</Text>)}
        {dependencies.data?.webSearch && <Text size="sm">{t("Used as the web search provider.")} <Link to="/settings/integrations">{t("Open integrations")}</Link></Text>}
        {dependencies.isLoading && <Text size="sm">{t("Checking references…")}</Text>}
        {dependencies.isError && <Alert color="red">{errorOf(dependencies.error).message}</Alert>}
        {dependencies.isSuccess && !dependencies.data?.agentAllowlist.length && !dependencies.data?.webSearch && <Text size="sm">{t("No references found.")}</Text>}
        {tool.packageRevision && <BackendAction><Switch label={t("Enabled")} checked={Boolean(tool.enabled)} disabled={setEnabled.isPending} onChange={(event) => setEnabled.mutate(event.currentTarget.checked)}/></BackendAction>}
        <Group><IconAction component={Link} to={`/tools/external/install?update=${encodeURIComponent(name)}`} label={t("Upload update for {arg0}", { arg0: name })} variant="light"><IconUpload size={16}/></IconAction>
          {tool.packageRevision && <BackendAction><Button color="red" variant="light" disabled={!dependencies.isSuccess || Boolean(dependencies.data?.agentAllowlist.length || dependencies.data?.webSearch)} loading={remove.isPending} onClick={async () => { if (await confirm({ get title() { return t("Delete external tool?"); }, message: t("Delete {arg0} and its stored runtime settings?", { arg0: name }), get confirmLabel() { return t("Delete"); } })) remove.mutate(); }}>{t("Delete tool")}</Button></BackendAction>}</Group>
        {(remove.isError || setEnabled.isError) && <Alert color="red">{errorOf(remove.error ?? setEnabled.error).message}</Alert>}
      </Stack></Card>}
    </>}
    {settings && external && <><RuntimeSettings toolName={name}/>{tool.packageRevision && <OperatorSettings tool={tool}/>}</>}
  </Stack>;
}

interface Constraints {
  timeoutMs?: number | null; maxOutputBytes?: number | null; networkAccess?: string | null;
  allowedAgents?: string[] | null; allowedChannels?: string[] | null;
}
interface Configuration { enabled: boolean; revision: string; constraints?: Constraints | null }

function OperatorSettings({ tool }: { tool: ToolRecord }) {
  useLocalization();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['admin', 'tool-configuration', tool.name], queryFn: () =>
    api.admin({ operation: 'getToolConfiguration', id: tool.name }) as Promise<Configuration> });
  const [enabled, setEnabled] = useState(false);
  const [timeoutMs, setTimeoutMs] = useState<number | string>('');
  const [maxOutputBytes, setMaxOutputBytes] = useState<number | string>('');
  const [networkAccess, setNetworkAccess] = useState<string | null>(null);
  const [allowedAgents, setAllowedAgents] = useState<string[]>([]);
  const [allowedChannels, setAllowedChannels] = useState<string[]>([]);
  useDraftHydration(tool.name, query.isSuccess, () => {
    if (!query.data) return;
    setEnabled(query.data.enabled);
    setTimeoutMs(query.data.constraints?.timeoutMs ?? '');
    setMaxOutputBytes(query.data.constraints?.maxOutputBytes ?? '');
    setNetworkAccess(query.data.constraints?.networkAccess ?? null);
    setAllowedAgents(query.data.constraints?.allowedAgents ?? []);
    setAllowedChannels(query.data.constraints?.allowedChannels ?? []);
  }, [enabled, timeoutMs, maxOutputBytes, networkAccess, allowedAgents, allowedChannels]);
  const save = useMutation({
    mutationFn: () => api.admin({ operation: 'saveToolConfiguration', id: tool.name, body: {
      enabled, expectedRevision: tool.packageRevision,
      constraints: {
        timeoutMs: typeof timeoutMs === 'number' ? timeoutMs : null,
        maxOutputBytes: typeof maxOutputBytes === 'number' ? maxOutputBytes : null,
        networkAccess, allowedAgents: allowedAgents.length ? allowedAgents : null,
        allowedChannels: allowedChannels.length ? allowedChannels : null,
      },
    } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['admin', 'tool-configuration', tool.name] });
      await queryClient.invalidateQueries({ queryKey: ['admin', 'tool', tool.name] });
      await queryClient.invalidateQueries({ queryKey: ['admin', 'tools'] });
    },
  });
  const command = tool.definition?.command as Record<string, unknown> | undefined;
  const signedNetwork = String(command?.networkAccess ?? 'None');
  const signedTimeout = Number(tool.definition?.timeoutMs ?? 0);
  const signedOutput = typeof command?.maxOutputBytes === 'number' ? command.maxOutputBytes : undefined;
  return <Card className="glass-panel"><Stack>
    <Title order={3}>{t("Operator restrictions")}</Title>
    <Text size="sm" c="dimmed">{t("These settings can only narrow the signed execution policy.")}</Text>
    {query.isError && <Alert color="red">{errorOf(query.error).message}</Alert>}
    <Switch label={t("Enabled")} checked={enabled} onChange={(event) => setEnabled(event.currentTarget.checked)}/>
    <NumberInput {...numberInputProps()} label={t("Maximum timeout (signed: {arg0} ms)", { arg0: signedTimeout })} min={1} max={signedTimeout || undefined} value={timeoutMs} onChange={setTimeoutMs} placeholder={t("Use signed limit")}/>
    <NumberInput {...numberInputProps()} label={t("Maximum output (signed: {arg0} bytes)", { arg0: signedOutput ?? 'deployment default' })} min={1} max={signedOutput} value={maxOutputBytes} onChange={setMaxOutputBytes} placeholder={t("Use signed limit")}/>
    <Select label={t("Network access (signed: {arg0})", { arg0: signedNetwork })} clearable value={networkAccess} data={[signedNetwork, ...(signedNetwork === 'None' ? [] : ['None'])]} onChange={setNetworkAccess} placeholder={t("Use signed mode")}/>
    <TagsInput label={t("Allowed agents")} description={t("Leave empty to use the signed allowance.")} value={allowedAgents} onChange={setAllowedAgents}/>
    <MultiSelect label={t("Allowed channels")} description={t("Leave empty to use the signed allowance.")} data={['Telegram', 'App', 'Web', 'Schedule', 'Email'].map((value) => ({ value, label: enumLabel(value) }))} value={allowedChannels} onChange={setAllowedChannels}/>
    <Group justify="flex-end"><BackendAction><Button loading={save.isPending} onClick={() => save.mutate()}>{t("Save restrictions")}</Button></BackendAction></Group>
    {save.isError && <Alert color="red">{errorOf(save.error).message}</Alert>}
  </Stack></Card>;
}
