import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { useDeferredValue, useMemo, useState } from 'react';
import { Alert, Badge, Button, Card, Group, Loader, Select, Stack, Table, Text, TextInput } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconAlertCircle, IconRefresh, IconSearch } from '@tabler/icons-react';
import { Link } from 'react-router-dom';
import { api } from '../lib/ipc';
import { asList, errorOf, type ToolRecord } from '../types';
import { AdminPageHeader } from './AdminPage';
import { IconAction } from '../components/IconAction';

export function summarizeToolDescription(value: string | null | undefined, maximumWords = 30): string {
  const words = value?.trim().split(/\s+/).filter(Boolean) ?? [];
  if (!words.length) return t("No description provided.");
  return words.length > maximumWords ? `${words.slice(0, maximumWords).join(' ')}...` : words.join(' ');
}

export const isExternalTool = (tool: ToolRecord) =>
  tool.kind === 'external' || tool.definition?.executionKind?.toLowerCase() === 'external' || tool.source === 'signed-bundle';

export function ToolsPage() {
  useLocalization();
  const [search, setSearch] = useState('');
  const [risk, setRisk] = useState('all');
  const deferredSearch = useDeferredValue(search);
  const query = useQuery({ queryKey: ['admin', 'tools'], queryFn: api.adminListTools });
  const tools = useMemo(() => {
    const needle = deferredSearch.trim().toLowerCase();
    return asList<ToolRecord>(query.data, 'tools', 'Tools', 'items')
      .filter((tool) => tool.definition?.executionKind !== 'mcp')
      .filter((tool) => !isExternalTool(tool))
      .filter((tool) => risk === 'all' || String(tool.definition?.riskLevel ?? '').toLowerCase() === risk)
      .filter((tool) => !needle || [tool.name, tool.source, tool.definition?.description, tool.definition?.riskLevel]
        .some((value) => String(value ?? '').toLowerCase().includes(needle)))
      .sort((left, right) => left.name.localeCompare(right.name));
  }, [deferredSearch, query.data, risk]);

  return <Stack gap="lg" className="tools-page">
    <AdminPageHeader title={t("Tools")} action={<Group gap="sm">
      <IconAction label={t("Refresh tools")} variant="light" loading={query.isFetching} onClick={() => void query.refetch()}><IconRefresh size={17}/></IconAction>
      <Button component={Link} to="/settings/integrations" variant="light">{t("MCP servers")}</Button>
    </Group>}/>
    <Card className="glass-panel tools-search-card" withBorder><Group align="end" grow>
      <TextInput value={search} onChange={(event) => { const value = event.currentTarget.value; setSearch(value); }} placeholder={t("Search internal tools")} leftSection={<IconSearch size={16}/>}/>
      <Select label={t("Risk")} value={risk} allowDeselect={false} data={[{ value: 'all', get label() { return t("All risks"); } }, 'low', 'medium', 'high']} onChange={(value) => setRisk(value ?? 'all')}/>
    </Group></Card>
    {query.isLoading && <Group justify="center" py="xl"><Loader color="accent"/></Group>}
    {query.isError && <Alert color="red" icon={<IconAlertCircle size={16}/>} title={t("Could not load tools")}>{errorOf(query.error).message}</Alert>}
    <Card className="glass-panel tools-table-card" withBorder>
      <Table.ScrollContainer minWidth={820}><Table highlightOnHover verticalSpacing="md">
        <Table.Thead><Table.Tr><Table.Th>{t("Name")}</Table.Th><Table.Th>{t("Risk")}</Table.Th><Table.Th>{t("Description")}</Table.Th><Table.Th>{t("Actions")}</Table.Th></Table.Tr></Table.Thead>
        <Table.Tbody>{tools.map((tool) => <Table.Tr key={tool.name}>
          <Table.Td><Text fw={700}>{tool.name}</Text></Table.Td>
          <Table.Td><Badge variant="light" color="grape">{tool.definition?.riskLevel ?? t("unspecified")}</Badge></Table.Td>
              <Table.Td><Text className="tools-description" c="dimmed" size="sm">{summarizeToolDescription(tool.definition?.description)}</Text></Table.Td>
          <Table.Td><IconAction component={Link} to={`/tools/internal/${encodeURIComponent(tool.name)}`} label={t("Open {arg0}", { arg0: tool.name })} variant="light"><IconSearch size={16}/></IconAction></Table.Td>
        </Table.Tr>)}
          {!query.isLoading && !tools.length && <Table.Tr><Table.Td colSpan={4}><Text c="dimmed" ta="center" py="md">{search || risk !== 'all' ? t("No tools match the current search.") : t("No internal tools available.")}</Text></Table.Td></Table.Tr>}
        </Table.Tbody>
      </Table></Table.ScrollContainer>
    </Card>
  </Stack>;
}
