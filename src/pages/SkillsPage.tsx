import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { BackendAction } from '../components/BackendAction';
import { useState } from 'react';
import { Badge, Button, Group, Modal, Paper, Select, SimpleGrid, Stack, Text, Textarea, TextInput, Title } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { notifications } from '../lib/notifications';
import { IconCalendarClock, IconEye, IconPencil, IconSearch, IconTrash, IconX } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { MarkdownEditor, type MarkdownEditorMode } from '../components/MarkdownEditor';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { PageHeader } from '../components/PageHeader';
import { NewItemButton } from '../components/NewItemButton';
import { PageRefreshButton } from '../components/PageRefreshButton';
import { api } from '../lib/ipc';
import { queryKeys } from '../lib/query';
import { asList, errorOf, labelOf, type DeletionImpact, type SessionSummary, type Skill } from '../types';
import { useConfirmation } from '../components/ConfirmationProvider';
import { IconAction } from '../components/IconAction';
import { SkillProperties } from '../components/SkillProperties';

const newSkillMarkdown = () => t('# New Skill\n\n## Purpose\nDescribe the purpose of this skill.\n');

const categoryOptions = {
  skillType: [{ value: 'AgentSkill', get label() { return t("Agent skill"); } }, { value: 'UserSkill', get label() { return t("User skill"); } }],
  availability: [{ value: 'User', get label() { return t("User"); } }, { value: 'Global', get label() { return t("Global"); } }],
  editability: [{ value: 'User', get label() { return t("Creator"); } }, { value: 'Global', get label() { return t("All users"); } }],
  agentAllowance: [{ value: 'AlwaysAllowed', get label() { return t("Always allowed"); } }, { value: 'AllowanceRequired', get label() { return t("Approval required"); } }],
} as const;

export function canEditSkill(skill: Skill, session: SessionSummary | null) {
  if (skill.readOnly) return false;
  if (session?.role?.toLowerCase() === 'admin') return true;
  if (skill.ownerUserId && skill.ownerUserId === session?.userId) return true;
  return skill.availability === 'Global' && skill.editability === 'Global';
}

export function canDeleteSkill(skill: Skill, session: SessionSummary | null) {
  if (skill.readOnly) return false;
  if (session?.role?.toLowerCase() === 'admin') return true;
  return Boolean(skill.ownerUserId && skill.ownerUserId === session?.userId);
}

export const normalizeSkillSynonym = (value: string) => value.replaceAll('/', '').trim();

export function SkillsPage() {
  useLocalization();
  const navigate = useNavigate();
  const { session } = useAuth();
  const isAdmin = session?.role?.toLowerCase() === 'admin';
  const confirmDelete = useConfirmation();
  const client = useQueryClient();
  const query = useQuery({ queryKey: queryKeys.skills, queryFn: api.listSkills });
  const skills = asList<Skill>(query.data, 'skills', 'items');
  const [opened, modal] = useDisclosure(false);
  const [editing, setEditing] = useState<Skill | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [markdown, setMarkdown] = useState('');
  const [markdownMode, setMarkdownMode] = useState<MarkdownEditorMode>('visual');
  const [skillType, setSkillType] = useState<'AgentSkill' | 'UserSkill'>('AgentSkill');
  const [availability, setAvailability] = useState<'User' | 'Global'>('User');
  const [editability, setEditability] = useState<'User' | 'Global'>('User');
  const [agentAllowance, setAgentAllowance] = useState<'AlwaysAllowed' | 'AllowanceRequired'>('AlwaysAllowed');
  const [synonyms, setSynonyms] = useState<string[]>([]);
  const [synonymInput, setSynonymInput] = useState('');
  const [checkingSkill, setCheckingSkill] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const normalizedSearch = search.trim().toLowerCase();
  const filteredSkills = normalizedSearch
    ? skills.filter((skill) => `${String(skill.name ?? '')}\n${String(skill.description ?? '')}`.toLowerCase().includes(normalizedSearch))
    : skills;

  const edit = (skill?: Skill) => {
    setEditing(skill ?? null);
    setName(String(skill?.name ?? ''));
    setDescription(String(skill?.description ?? ''));
    setMarkdown(String(skill?.markdown ?? skill?.definition ?? skill?.content ?? newSkillMarkdown()));
    setMarkdownMode('visual');
    setSkillType(skill?.skillType === 'UserSkill' ? 'UserSkill' : 'AgentSkill');
    setAvailability(skill?.availability === 'Global' ? 'Global' : 'User');
    setEditability(skill?.editability === 'Global' ? 'Global' : 'User');
    setAgentAllowance(skill?.agentAllowance === 'AllowanceRequired' ? 'AllowanceRequired' : 'AlwaysAllowed');
    setSynonyms(Array.isArray(skill?.synonyms) ? skill.synonyms : []);
    setSynonymInput('');
    modal.open();
  };
  const editable = editing ? canEditSkill(editing, session) : true;
  const createJob = (skill: Skill) => {
    const skillName = String(skill.name ?? '').trim();
    if (!skillName) return;
    modal.close();
    navigate({ pathname: '/jobs', search: new URLSearchParams({ createFromSkill: skillName }).toString() });
  };
  const addSynonym = (raw: string) => {
    const value = normalizeSkillSynonym(raw);
    if (value && !synonyms.includes(value)) setSynonyms((current) => [...current, value]);
    setSynonymInput('');
  };
  const deleteSkill = async (skill: Skill) => {
    const skillName = String(skill.name ?? '');
    setCheckingSkill(skillName);
    let impact: DeletionImpact | undefined;
    let impactError = false;
    try {
      impact = await api.skillDeletionImpact(skillName);
    } catch {
      impactError = true;
    }

    try {
      if (!await confirmDelete({
        get title() { return t("Delete skill?"); },
        message: t("Delete “{arg0}”? This cannot be undone.", { arg0: skillName }),
        impact,
        impactError,
        impactConsequence: 'Deleting this skill also removes it from the listed agent approvals.',
      })) return;
      await api.deleteSkill(skillName);
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.skills }),
        client.invalidateQueries({ queryKey: queryKeys.invocationCatalog() }),
      ]);
    } catch (error) {
      notifications.show({ color: 'red', get title() { return t("Delete failed"); }, message: errorOf(error).message });
    } finally {
      setCheckingSkill(null);
    }
  };
  const save = useMutation({
    mutationFn: () => {
      const normalizedName = name.trim();
      const normalizedDescription = description.trim();
      const normalizedMarkdown = markdown.trim();
      const normalizedSynonyms = [...new Set(synonyms.map(normalizeSkillSynonym).filter(Boolean))];
      if (!normalizedName) throw new Error(t("Name is required."));
      if (!normalizedDescription) throw new Error(t("Description is required."));
      if (!normalizedMarkdown) throw new Error(t("Markdown is required."));
      return api.saveSkill({
        id: editing ? String(editing.name) : null,
        body: {
          name: normalizedName,
          description: normalizedDescription,
          markdown: normalizedMarkdown,
          synonyms: normalizedSynonyms,
          availability,
          editability,
          agentAllowance,
          skillType,
          ...(!editing && !isAdmin && session?.userId ? { ownerUserId: session.userId } : {}),
        },
      });
    },
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.skills }),
        client.invalidateQueries({ queryKey: queryKeys.invocationCatalog() }),
      ]);
      modal.close();
      notifications.show({ color: 'parrot', message: editing ? t("Skill saved.") : t("Skill created.") });
    },
    onError: (error) => notifications.show({ color: 'red', get title() { return t("Skill not saved"); }, message: errorOf(error).message }),
  });

  if (query.isLoading) return <LoadingState label={t("Loading skills…")} />;
  return <div className="page">
    <PageHeader
      title={t("Skills")}
      actions={<><PageRefreshButton loading={query.isFetching} onClick={() => void query.refetch()} /><NewItemButton label={t("New skill")} onClick={() => edit()} /></>}
    />
    {query.error
      ? <ErrorState error={query.error} />
      : !skills.length
        ? <EmptyState title={t("No skills")} message={t("Create a reusable instruction set for your agents.")} />
        : <Stack gap="lg">
          <TextInput
            aria-label={t("Search skills")}
            placeholder={t("Search by name or description…")}
            leftSection={<IconSearch size={16} />}
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
          {!filteredSkills.length
            ? <EmptyState title={t("No matching skills")} message={t("Try a different name or description.")} />
            : <div className="workflow-grid">{filteredSkills.map((skill) => {
          const skillEditable = canEditSkill(skill, session);
          const skillDeletable = canDeleteSkill(skill, session);
          return <Paper component="article" aria-label={labelOf(skill)} key={String(skill.name)} className="glass-panel skill-card" p="lg">
            <SkillProperties skill={skill} />
            <Title order={3} mt="md">{labelOf(skill)}</Title>
            <Text c="dimmed" size="sm" lineClamp={3}>{String(skill.description ?? t("No description"))}</Text>
            <Group className="skill-card__actions" gap="xs" wrap="nowrap" role="group" aria-label={t('Actions for {arg0}', { arg0: String(skill.name) })}>
              <IconAction size="md" label={skillEditable ? t('Edit {arg0}', { arg0: String(skill.name) }) : t('View {arg0}', { arg0: String(skill.name) })} variant="light" onClick={() => edit(skill)}>{skillEditable ? <IconPencil size={17} /> : <IconEye size={17} />}</IconAction>
              {skill.skillType === 'UserSkill' && <IconAction size="md" label={t("Create job from {arg0}", { arg0: String(skill.name) })} variant="light" onClick={() => createJob(skill)}><IconCalendarClock size={17} /></IconAction>}
              {skillDeletable && <BackendAction><IconAction size="md" label={t("Delete {arg0}", { arg0: String(skill.name) })} color="red" variant="light" loading={checkingSkill === String(skill.name)} onClick={() => void deleteSkill(skill)}><IconTrash size={17} /></IconAction></BackendAction>}
            </Group>
          </Paper>;
        })}</div>}
        </Stack>}
    <Modal
      opened={opened}
      onClose={modal.close}
      title={editing ? (editable ? t("Edit Skill") : t("Skill Details")) : t("Create Skill")}
      size="xl"
      classNames={{ content: 'skill-detail-modal', header: 'skill-detail-modal__header', body: 'skill-detail-modal__body' }}
    >
      <Stack gap="lg">
        <TextInput label={t("Name")} disabled={Boolean(editing)} placeholder={t("e.g. my-awesome-skill")} value={name} onChange={(event) => setName(event.currentTarget.value)} />
        <Textarea label={t("Description")} disabled={!editable} rows={6} placeholder={t("Enter skill description…")} value={description} onChange={(event) => setDescription(event.currentTarget.value)} />
        <SimpleGrid className="skill-category-grid" cols={{ base: 1, sm: 2 }} spacing="md">
          <Select label={t("Skill type")} disabled={!editable} value={skillType} onChange={(value) => setSkillType(value === 'UserSkill' ? 'UserSkill' : 'AgentSkill')} data={[...categoryOptions.skillType]} />
          <Select label={t("Availability")} disabled={!editable} value={availability} onChange={(value) => setAvailability(value === 'Global' ? 'Global' : 'User')} data={[...categoryOptions.availability]} />
          <Select label={t("Editability")} disabled={!editable} value={editability} onChange={(value) => setEditability(value === 'Global' ? 'Global' : 'User')} data={[...categoryOptions.editability]} />
          <Select label={t("Agent allowance")} disabled={!editable} value={agentAllowance} onChange={(value) => setAgentAllowance(value === 'AllowanceRequired' ? 'AllowanceRequired' : 'AlwaysAllowed')} data={[...categoryOptions.agentAllowance]} />
        </SimpleGrid>
        <Stack gap="xs">
          <Text size="sm" fw={650}>{t("Slash synonyms")}</Text>
          <Text size="xs" c="dimmed">{t("Enter values without “/”. Users can invoke the skill with an alias.")}</Text>
          <Paper className="skill-synonym-input" p="sm" withBorder>
            <Group gap="xs">
              {synonyms.map((synonym) => <Badge key={synonym} variant="light" size="lg" rightSection={editable ? <IconX aria-label={t("Remove {arg0}", { arg0: synonym })} size={12} onClick={() => setSynonyms((current) => current.filter((value) => value !== synonym))} /> : undefined}>/{synonym}</Badge>)}
              {editable && <TextInput
                aria-label={t("Add slash synonym")}
                variant="unstyled"
                placeholder={t("Add alias…")}
                value={synonymInput}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  if (/[\s,]$/.test(value)) addSynonym(value.slice(0, -1)); else setSynonymInput(value);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    addSynonym(synonymInput);
                  }
                }}
              />}
            </Group>
          </Paper>
        </Stack>
        <Stack gap="xs">
          <Text size="sm" fw={650}>{t("Skill markdown")}</Text>
          <MarkdownEditor
            enableVisualMode
            value={markdown}
            onChange={setMarkdown}
            mode={markdownMode}
            onModeChange={setMarkdownMode}
            height="clamp(360px, 50vh, 520px)"
            editorLabel={t("Skill Markdown editor")}
            previewLabel={t("Skill Markdown preview")}
            placeholder={t("# Skill instructions\nDescribe how the agent should use this skill…")}
            readOnly={!editable}
          />
        </Stack>
        {editable && <BackendAction><Button loading={save.isPending} onClick={() => save.mutate()}>{t("Save skill")}</Button></BackendAction>}
      </Stack>
    </Modal>
  </div>;
}
