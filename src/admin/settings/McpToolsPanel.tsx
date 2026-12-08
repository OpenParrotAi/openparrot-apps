import { enumLabel } from '../../localization/translate';
import { useLocalization } from '../../localization/store';
import { t } from '../../localization/translate';
import { Badge, Button, Card, Code, Group, Select, Stack, Text } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { BackendAction } from '../../components/BackendAction';
import { IconRefresh } from '@tabler/icons-react';
import { api } from '../../lib/ipc';
import { errorOf, type McpServerRecord, type McpToolRecord } from '../../types';
import { IconAction } from '../../components/IconAction';
import { QueryState } from './SettingsShared';

export function McpToolsPanel({ server }: { server: McpServerRecord }) {
  useLocalization();
  const cache = useQueryClient();
  const key = ['settings', 'mcp-tools', server.serverId, server.updatedAt];
  const tools = useQuery({ queryKey: key, queryFn: () => api.adminListMcpTools(server.serverId) });
  const update = async (records: McpToolRecord[]) => {
    cache.setQueryData(key, records);
    await cache.invalidateQueries({ queryKey: ['admin', 'tools'] });
  };
  const discover = useMutation({ mutationFn: () => api.adminDiscoverMcpTools(server.serverId), onSuccess: update });
  const supported = server.transport === 'streamableHttp';
  return <Stack gap="sm">
    {!supported && <Text c="dimmed">{t("This transport is saved but cannot execute tools. Use Streamable HTTP.")}</Text>}
    <BackendAction><IconAction label={t("Load tools from {arg0}", { arg0: server.displayName })} variant="light" disabled={!server.enabled || !supported} loading={discover.isPending} onClick={() => discover.mutate()}><IconRefresh size={16}/></IconAction></BackendAction>
    <QueryState loading={tools.isLoading} error={tools.error}/>
    {discover.error && <Text role="alert" c="red">{errorOf(discover.error).message}</Text>}
    <Text size="sm" c="dimmed">{t("Approve each tool, then allow it for your agent. Loading tools does not grant permission.")}</Text>
    {(tools.data ?? []).map(tool => <McpToolApproval key={`${tool.name}:${tool.revision}:${tool.approved}:${tool.riskLevel}`} serverId={server.serverId} tool={tool} onSaved={update}/>)}
  </Stack>;
}

function McpToolApproval({ serverId, tool, onSaved }: { serverId: string; tool: McpToolRecord; onSaved: (tools: McpToolRecord[]) => Promise<void> }) {
  useLocalization();
  const [risk, setRisk] = useState(tool.riskLevel);
  const save = useMutation({
    mutationFn: (approved: boolean) => api.adminApproveMcpTool(serverId, { name: tool.name, revision: tool.revision, approved, riskLevel: risk }),
    onSuccess: onSaved,
  });
  return <Card withBorder><Stack gap="xs">
    <Group justify="space-between"><Text fw={600}>{tool.name}</Text><Badge color={tool.approved ? 'teal' : 'gray'}>{tool.approved ? t("Approved") : t("Not approved")}</Badge></Group>
    <Text size="sm">{tool.description}</Text>
    <Text size="sm">{t("Agent tool:")} <Code>{tool.modelName}</Code></Text>
    <details><summary>{t("Parameters")}</summary><Code block>{tool.inputSchema}</Code></details>
    <Select label={t("Risk level for {arg0}", { arg0: tool.name })} data={['low', 'medium', 'high', 'critical'].map((value) => ({ value, label: enumLabel(value) }))} value={risk} allowDeselect={false} onChange={value => setRisk(value ?? 'high')}/>
    <Group><BackendAction><Button loading={save.isPending} onClick={() => save.mutate(true)}>{tool.approved ? t("Save approval") : t("Approve tool")}</Button></BackendAction>
      {tool.approved && <BackendAction><Button color="red" variant="light" disabled={save.isPending} onClick={() => save.mutate(false)}>{t("Revoke approval")}</Button></BackendAction>}</Group>
    {save.error && <Text role="alert" c="red">{errorOf(save.error).message}</Text>}
  </Stack></Card>;
}
