import { numberInputProps } from '../localization/format';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { BackendAction } from '../components/BackendAction';
import { Badge, Button, Card, Group, Loader, Modal, NumberInput, Select, Stack, Switch, Table, Text, TextInput } from '@mantine/core';
import { notifications } from '../lib/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconArrowDown, IconArrowUp, IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { useEffect, useMemo, useState } from 'react';
import { useConfirmation } from '../components/ConfirmationProvider';
import { api } from '../lib/ipc';
import { asRecord, errorOf, type Agent, type EmailAccountRecord, type EmailRoutingRule, type JsonRecord } from '../types';
import { IconAction } from '../components/IconAction';

interface RuleDraft {
  ruleId?: string; targetAgentId: string; priority: number; matchFolder: string;
  matchFromContains: string; matchToContains: string; matchSubjectContains: string; enabled: boolean;
}
const emptyRule = (targetAgentId: string): RuleDraft => ({ targetAgentId, priority: 100, matchFolder: '', matchFromContains: '', matchToContains: '', matchSubjectContains: '', enabled: true });
const text = (row: JsonRecord, ...keys: string[]) => String(keys.map((key) => row[key]).find((value) => typeof value === 'string') ?? '');
const bool = (row: JsonRecord, ...keys: string[]) => Boolean(keys.map((key) => row[key]).find((value) => typeof value === 'boolean'));
const number = (row: JsonRecord, ...keys: string[]) => Number(keys.map((key) => row[key]).find((value) => typeof value === 'number') ?? 0);

function normalizeAccount(value: unknown): EmailAccountRecord {
  const row = asRecord(value);
  return { ...row, accountId: text(row, 'accountId', 'AccountId'), displayName: text(row, 'displayName', 'DisplayName') || text(row, 'accountId', 'AccountId'), fromAddress: text(row, 'fromAddress', 'FromAddress'), enabled: bool(row, 'enabled', 'Enabled') };
}
function normalizeRule(value: unknown): EmailRoutingRule {
  const row = asRecord(value);
  return {
    ...row, ruleId: text(row, 'ruleId', 'RuleId'), accountId: text(row, 'accountId', 'AccountId'), priority: number(row, 'priority', 'Priority'),
    targetAgentId: text(row, 'targetAgentId', 'TargetAgentId'), enabled: bool(row, 'enabled', 'Enabled'),
    matchFolder: text(row, 'matchFolder', 'MatchFolder') || null, matchFromContains: text(row, 'matchFromContains', 'MatchFromContains') || null,
    matchToContains: text(row, 'matchToContains', 'MatchToContains') || null, matchSubjectContains: text(row, 'matchSubjectContains', 'MatchSubjectContains') || null,
  };
}
const fromRule = (rule: EmailRoutingRule): RuleDraft => ({ ruleId: rule.ruleId, targetAgentId: rule.targetAgentId, priority: rule.priority, matchFolder: rule.matchFolder ?? '', matchFromContains: rule.matchFromContains ?? '', matchToContains: rule.matchToContains ?? '', matchSubjectContains: rule.matchSubjectContains ?? '', enabled: rule.enabled });
const payloadOf = (draft: RuleDraft): JsonRecord => {
  const optional = (value: string) => value.trim() || null;
  return { targetAgentId: draft.targetAgentId, priority: draft.priority, matchFolder: optional(draft.matchFolder), matchFromContains: optional(draft.matchFromContains), matchToContains: optional(draft.matchToContains), matchSubjectContains: optional(draft.matchSubjectContains), enabled: draft.enabled };
};

export function AgentEmailRouting({ currentAgentId, agents }: { currentAgentId: string; agents: Agent[] }) {
  useLocalization();
  const queryClient = useQueryClient();
  const confirmDelete = useConfirmation();
  const accountsQuery = useQuery({ queryKey: ['admin', 'email-accounts'], queryFn: api.adminListEmailAccounts });
  const accounts = useMemo(() => (Array.isArray(accountsQuery.data) ? accountsQuery.data : []).map(normalizeAccount), [accountsQuery.data]);
  const [accountId, setAccountId] = useState<string | null>(null);
  useEffect(() => { if (!accountId && accounts[0]) setAccountId(accounts[0].accountId); }, [accountId, accounts]);
  const rulesQuery = useQuery({ queryKey: ['admin', 'email-rules', accountId], queryFn: () => api.adminListEmailRules(accountId!), enabled: Boolean(accountId) });
  const rules = useMemo(() => (Array.isArray(rulesQuery.data) ? rulesQuery.data : []).map(normalizeRule), [rulesQuery.data]);
  const [draft, setDraft] = useState<RuleDraft | null>(null);
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['admin', 'email-rules', accountId] });
  const save = useMutation({
    mutationFn: async () => {
      if (!accountId || !draft?.targetAgentId) throw new Error(t("Mailbox and target agent are required."));
      return draft.ruleId ? api.adminUpdateEmailRule(accountId, draft.ruleId, payloadOf(draft)) : api.adminCreateEmailRule(accountId, payloadOf(draft));
    },
    onSuccess: async () => { await invalidate(); setDraft(null); notifications.show({ color: 'teal', get message() { return t("Email routing rule saved."); } }); },
    onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }),
  });
  const remove = useMutation({
    mutationFn: (ruleId: string) => api.adminDeleteEmailRule(accountId!, ruleId),
    onSuccess: async () => { await invalidate(); notifications.show({ color: 'teal', get message() { return t("Email routing rule deleted."); } }); },
    onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }),
  });
  const reorder = useMutation({
    mutationFn: (orderedRuleIds: string[]) => api.adminReorderEmailRules(accountId!, orderedRuleIds),
    onSuccess: invalidate,
    onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }),
  });
  function move(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= rules.length) return;
    const ids = rules.map((rule) => rule.ruleId);
    const currentId = ids[index];
    const targetId = ids[target];
    if (!currentId || !targetId) return;
    ids[index] = targetId;
    ids[target] = currentId;
    reorder.mutate(ids);
  }

  const agentOptions = agents.map((agent) => ({ value: agent.agentId, label: agent.displayName || agent.name || agent.agentId }));
  return <Card className="glass-panel agent-side-card">
    <Stack>
      <Group justify="space-between"><div><Text fw={700}>{t("Email routing")}</Text><Text size="sm" c="dimmed">{t("Manage all mailbox rules and agent targets.")}</Text></div><IconAction label={t("New email routing rule")} size="sm" disabled={!accountId} onClick={() => setDraft(emptyRule(currentAgentId))}><IconPlus size={15}/></IconAction></Group>
      {accountsQuery.isLoading ? <Loader size="sm"/> : <Select label={t("Mailbox")} value={accountId} data={accounts.map((account) => ({ value: account.accountId, label: t("{arg0}{arg1}", { arg0: account.displayName, arg1: account.fromAddress ? ` · ${account.fromAddress}` : '' }) }))} onChange={setAccountId} placeholder={t("No mailboxes configured")}/>}
      {rulesQuery.isLoading && <Loader size="sm"/>}
      {!rulesQuery.isLoading && accountId && !rules.length && <Text size="sm" c="dimmed">{t("No routing rules. Messages for this mailbox are dropped.")}</Text>}
      {rules.length > 0 && <Table.ScrollContainer minWidth={700}><Table striped withTableBorder>
        <Table.Thead><Table.Tr><Table.Th>{t("Order")}</Table.Th><Table.Th>{t("Priority")}</Table.Th><Table.Th>{t("Target")}</Table.Th><Table.Th>{t("Filters")}</Table.Th><Table.Th>{t("Status")}</Table.Th><Table.Th/></Table.Tr></Table.Thead>
        <Table.Tbody>{rules.map((rule, index) => <Table.Tr key={rule.ruleId} data-current-agent={rule.targetAgentId === currentAgentId || undefined}>
          <Table.Td><Group gap={2}><BackendAction><IconAction size="xs" variant="subtle" label={t("Move rule {arg0} up", { arg0: rule.ruleId })} disabled={index === 0 || reorder.isPending} onClick={() => move(index, -1)}><IconArrowUp size={13}/></IconAction></BackendAction><BackendAction><IconAction size="xs" variant="subtle" label={t("Move rule {arg0} down", { arg0: rule.ruleId })} disabled={index === rules.length - 1 || reorder.isPending} onClick={() => move(index, 1)}><IconArrowDown size={13}/></IconAction></BackendAction></Group></Table.Td>
          <Table.Td>{rule.priority}</Table.Td><Table.Td>{agentOptions.find((option) => option.value === rule.targetAgentId)?.label ?? rule.targetAgentId}</Table.Td>
          <Table.Td><Text size="xs">{[rule.matchFolder && `folder=${rule.matchFolder}`, rule.matchFromContains && `from~${rule.matchFromContains}`, rule.matchToContains && `to~${rule.matchToContains}`, rule.matchSubjectContains && `subject~${rule.matchSubjectContains}`].filter(Boolean).join(' · ') || t("Match all")}</Text></Table.Td>
          <Table.Td><Badge color={rule.enabled ? 'teal' : 'gray'} variant="light">{rule.enabled ? t("Enabled") : t("Disabled")}</Badge></Table.Td>
          <Table.Td><Group gap={4} justify="flex-end"><IconAction label={t("Edit rule {arg0}", { arg0: rule.ruleId })} size="sm" variant="light" onClick={() => setDraft(fromRule(rule))}><IconPencil size={14}/></IconAction><BackendAction><IconAction color="red" variant="light" label={t("Delete rule {arg0}", { arg0: rule.ruleId })} loading={remove.isPending} onClick={async () => { if (await confirmDelete({ get title() { return t("Delete email rule?"); }, get message() { return t("Permanently delete this routing rule?"); } })) remove.mutate(rule.ruleId); }}><IconTrash size={14}/></IconAction></BackendAction></Group></Table.Td>
        </Table.Tr>)}</Table.Tbody>
      </Table></Table.ScrollContainer>}
    </Stack>
    <Modal opened={Boolean(draft)} onClose={() => setDraft(null)} title={draft?.ruleId ? t("Edit email routing rule") : t("New email routing rule")} size="lg">
      {draft && <Stack><Select label={t("Target agent")} searchable data={agentOptions} value={draft.targetAgentId} onChange={(value) => setDraft({ ...draft, targetAgentId: value ?? '' })}/><NumberInput {...numberInputProps()} label={t("Priority")} min={0} value={draft.priority} onChange={(value) => setDraft({ ...draft, priority: typeof value === 'number' ? value : 100 })}/>
        <TextInput label={t("Folder (exact match)")} value={draft.matchFolder} onChange={(event) => setDraft({ ...draft, matchFolder: event.currentTarget.value })}/><TextInput label={t("Sender contains")} value={draft.matchFromContains} onChange={(event) => setDraft({ ...draft, matchFromContains: event.currentTarget.value })}/><TextInput label={t("Recipient contains")} value={draft.matchToContains} onChange={(event) => setDraft({ ...draft, matchToContains: event.currentTarget.value })}/><TextInput label={t("Subject contains")} value={draft.matchSubjectContains} onChange={(event) => setDraft({ ...draft, matchSubjectContains: event.currentTarget.value })}/><Switch label={t("Rule enabled")} checked={draft.enabled} onChange={(event) => setDraft({ ...draft, enabled: event.currentTarget.checked })}/><Group justify="flex-end"><Button variant="subtle" onClick={() => setDraft(null)}>{t("Cancel")}</Button><BackendAction><Button loading={save.isPending} onClick={() => save.mutate()}>{t("Save rule")}</Button></BackendAction></Group></Stack>}
    </Modal>
  </Card>;
}
