import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { useComputedColorScheme } from '@mantine/core';
import { BackendAction } from '../components/BackendAction';
import { useState } from 'react';
import { Alert, Badge, Button, Card, Group, Loader, Modal, Select, SimpleGrid, Stack, Table, Text } from '@mantine/core';
import { notifications } from '../lib/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconAlertCircle, IconPlus } from '@tabler/icons-react';
import CodeMirror from '@uiw/react-codemirror';
import { json } from '@codemirror/lang-json';
import { appSyntaxHighlighting } from '../lib/editorAppearance';
import { Navigate, Route, Routes, useSearchParams } from 'react-router-dom';
import { api } from '../lib/ipc';
import { asList, asRecord, errorOf, idOf as optionalIdOf, labelOf, type AdminApiRequest, type JsonRecord } from '../types';
import { AdminErrorBoundary, AdminPageHeader } from './AdminPage';
import { OperationsPage as PortedOperationsPage } from './OperationsPage';
import { UsersPage as PortedUsersPage } from './UsersPage';
import { AgentDetailPage as PortedAgentDetailPage, AgentsPage as PortedAgentsPage } from './AgentsPage';
import { SettingsPage } from './settings/SettingsPage';
import { StatisticsPage } from './StatisticsPage';
import { ToolsPage } from './ToolsPage';
import { ToolDetailsPage } from './ToolDetailsPage';
import { ComputePage } from './ComputePage';

const call = <T,>(request: AdminApiRequest) => api.admin(request) as Promise<T>;
const pretty = (value: unknown) => {
  if (typeof value === 'string') {
    try {
      return JSON.stringify(JSON.parse(value), null, 2);
    } catch {
      return value;
    }
  }
  return JSON.stringify(value ?? {}, null, 2);
};
const rows = (value: unknown): JsonRecord[] => asList(value).map(asRecord);
const idOf = (value: JsonRecord) => optionalIdOf(value, 'agentId', 'AgentId', 'userId', 'UserId', 'id', 'Id', 'name', 'Name') ?? '';

function State({ query, empty }: { query: { isLoading: boolean; isError: boolean; error: unknown }; empty?: boolean }) {
  useLocalization();
  if (query.isLoading) return <Group justify="center" py="xl"><Loader/></Group>;
  if (query.isError) return <Alert color="red" icon={<IconAlertCircle size={18}/>} title={t("Couldn’t load this admin view")}>{errorOf(query.error).message}</Alert>;
  if (empty) return <Card className="glass-panel"><Text c="dimmed">{t("No records are configured.")}</Text></Card>;
  return null;
}
function JsonEditor({ label, value, onChange, height = 420, readOnly = false }: { label: string; value: string; onChange(value: string): void; height?: number; readOnly?: boolean }) {
  useLocalization();
  const colorScheme = useComputedColorScheme('dark', { getInitialValueInEffect: false });
  return <Card className="glass-panel" p={0}><Text p="sm" fw={700}>{label}</Text><CodeMirror aria-label={label} value={value} onChange={onChange} extensions={[json(), appSyntaxHighlighting]} theme={colorScheme} height={`${height}px`} readOnly={readOnly} editable={!readOnly}/></Card>;
}
function useAdminList(operation: string) { return useQuery({ queryKey: ['admin', operation], queryFn: () => call<unknown>({ operation }) }); }

// Retained temporarily while the ported page settles; it is no longer routed.
// biome-ignore lint/correctness/noUnusedVariables: Legacy page retained during the administrator-page migration.
function Operations(){
  useLocalization();const[p,setP]=useSearchParams();const agent=p.get('agentId')??'';const agents=useAdminList('listAgents');const dead=useQuery({queryKey:['admin','dead',agent],queryFn:()=>call<unknown>({operation:'listDeadLetters',query:{agentId:agent,limit:'50'}})});const runtime=useQuery({queryKey:['admin','runtime',agent],queryFn:()=>call<unknown>({operation:'getAgentRuntime',id:agent}),enabled:!!agent});const runs=useQuery({queryKey:['admin','runs',agent],queryFn:()=>call<unknown>({operation:'listAgentRuns',id:agent,query:{limit:'20'}}),enabled:!!agent});return <Stack gap="lg"><AdminPageHeader title={t("Operations")} /><Select label={t("Agent")} clearable searchable value={agent||null} data={rows(agents.data).map(a=>({value:idOf(a),label:labelOf(a)}))} onChange={v=>setP(v?{agentId:v}:{})}/>{agent&&<SimpleGrid cols={{base:1,lg:2}}><Card className="glass-panel"><Text fw={700}>{t("Runtime snapshot")}</Text><pre className="admin-pre">{pretty(runtime.data)}</pre></Card><Card className="glass-panel"><Text fw={700}>{t("Latest runs")}</Text><pre className="admin-pre">{pretty(runs.data)}</pre></Card></SimpleGrid>}<Card className="glass-panel"><Text fw={700}>{t("Dead letters")}</Text><Table><Table.Tbody>{rows(dead.data).map(r=><Table.Tr key={idOf(r)}><Table.Td>{String(r.agentId??'')}</Table.Td><Table.Td>{String(r.channel??'')}</Table.Td><Table.Td>{String(r.failure??r.error??'')}</Table.Td></Table.Tr>)}</Table.Tbody></Table></Card></Stack>}

// biome-ignore lint/correctness/noUnusedVariables: Legacy page retained during the administrator-page migration.
function Users(){
  useLocalization();const q=useAdminList('listUsers');const qc=useQueryClient();const[selected,setSelected]=useState<JsonRecord|null>(null);const[draft,setDraft]=useState('{}');const save=useMutation({mutationFn:()=>{const body=JSON.parse(draft) as JsonRecord;return call({operation:selected?.userId?'updateUser':'createUser',id:selected?.userId?String(selected.userId):undefined,body})},onSuccess:()=>{setSelected(null);void qc.invalidateQueries({queryKey:['admin','listUsers']})},onError:e=>notifications.show({color:'red',message:errorOf(e).message})});const del=useMutation({mutationFn:(id:string)=>call({operation:'deleteUser',id}),onSuccess:()=>qc.invalidateQueries({queryKey:['admin','listUsers']})});const edit=(r:JsonRecord)=>{setSelected(r);setDraft(pretty(r))};return <Stack gap="lg"><AdminPageHeader title={t("Users")} action={<Button onClick={()=>edit({email:'',displayName:'',role:'User',disabled:false,password:''})} leftSection={<IconPlus size={16}/>}>{t("New user")}</Button>} /><State query={q}/><Card className="glass-panel"><Table><Table.Thead><Table.Tr><Table.Th>{t("Email")}</Table.Th><Table.Th>{t("Name")}</Table.Th><Table.Th>{t("Role")}</Table.Th><Table.Th>{t("Enabled")}</Table.Th><Table.Th/></Table.Tr></Table.Thead><Table.Tbody>{rows(q.data).map(u=><Table.Tr key={idOf(u)}><Table.Td>{String(u.email)}</Table.Td><Table.Td>{labelOf(u)}</Table.Td><Table.Td><Badge>{String(u.role)}</Badge></Table.Td><Table.Td>{u.disabled?t("No"):t("Yes")}</Table.Td><Table.Td><Group><Button size="xs" onClick={()=>edit(u)}>{t("Edit")}</Button><BackendAction><Button size="xs" variant="light" onClick={()=>call({operation:'issuePasswordReset',id:idOf(u),body:{note:'Admin-triggered reset from Tauri desktop'}})}>{t("Reset password")}</Button></BackendAction><BackendAction><Button size="xs" color="red" onClick={()=>window.confirm(t("Delete {arg0}?", { arg0: String(u.email) }))&&del.mutate(idOf(u))}>{t("Delete")}</Button></BackendAction></Group></Table.Td></Table.Tr>)}</Table.Tbody></Table></Card><Modal opened={!!selected} onClose={()=>setSelected(null)} title={t("User details")} size="xl"><Stack><JsonEditor label={t("Canonical user JSON")} value={draft} onChange={setDraft}/><BackendAction><Button loading={save.isPending} onClick={()=>save.mutate()}>{t("Save")}</Button></BackendAction></Stack></Modal></Stack>}

export function AdminRouter(){
  useLocalization();return <AdminErrorBoundary><div className="page admin-page"><Routes><Route path="/agents" element={<PortedAgentsPage/>}/><Route path="/agents/new" element={<PortedAgentDetailPage/>}/><Route path="/agents/:agentId" element={<PortedAgentDetailPage/>}/><Route path="/settings/*" element={<SettingsPage/>}/><Route path="/tools" element={<Navigate to="/tools/internal" replace/>}/><Route path="/tools/internal" element={<ToolsPage/>}/><Route path="/tools/external" element={<Navigate to="/tools/internal" replace/>}/><Route path="/tools/signers" element={<Navigate to="/tools/internal" replace/>}/><Route path="/tools/external/install" element={<Navigate to="/tools/internal" replace/>}/><Route path="/tools/internal/:name" element={<ToolDetailsPage external={false}/>}/><Route path="/tools/external/:name/settings" element={<Navigate to="/tools/internal" replace/>}/><Route path="/tools/external/:name" element={<Navigate to="/tools/internal" replace/>}/><Route path="/tools/new" element={<Navigate to="/tools/internal" replace/>}/><Route path="/tools/:name" element={<Navigate to="/tools/internal" replace/>}/><Route path="/statistics" element={<StatisticsPage/>}/><Route path="/compute" element={<ComputePage/>}/><Route path="/operations" element={<PortedOperationsPage/>}/><Route path="/users" element={<PortedUsersPage/>}/><Route path="*" element={<Navigate to="/chats" replace/>}/></Routes></div></AdminErrorBoundary>}
