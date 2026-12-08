import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditorView } from '@codemirror/view';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AuthProvider } from '../auth/AuthContext';
import { createMockApi, mockSession } from '../lib/mockApi';
import { installApi, tauriApi, type OpenParrotApi } from '../lib/ipc';
import { canDeleteSkill, canEditSkill, SkillsPage } from '../pages/SkillsPage';
import { queryKeys } from '../lib/query';
import { theme } from '../theme';
import type { Skill } from '../types';
import { getLocalization, setLocalization } from '../localization/store';
import { backendConnection } from '../lib/backendConnection';

const ownedSkill = {
  name: 'summarize',
  description: 'Summarize documents',
  markdown: '# Original instructions',
  ownerUserId: 'user-1',
  synonyms: ['summary'],
  availability: 'Global',
  editability: 'User',
  agentAllowance: 'AllowanceRequired',
  skillType: 'UserSkill',
} satisfies Skill;

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location">{location.pathname}{location.search}</span>;
}

function renderSkills(overrides: Partial<OpenParrotApi> = {}) {
  installApi(createMockApi({ listSkills: async () => [ownedSkill], ...overrides }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const result = render(
    <MantineProvider theme={theme} defaultColorScheme="dark">
      <Notifications />
      <QueryClientProvider client={client}><MemoryRouter initialEntries={['/skills']}><AuthProvider><SkillsPage /><LocationProbe /></AuthProvider></MemoryRouter></QueryClientProvider>
    </MantineProvider>,
  );
  return { ...result, client };
}

afterEach(() => {
  cleanup();
  installApi(tauriApi);
  vi.restoreAllMocks();
  setLocalization({ ...getLocalization(), language: 'en' });
});

describe('SkillsPage canonical editing', () => {
  it('groups the three matching icon actions at the bottom of the card', async () => {
    renderSkills();
    const card = await screen.findByRole('article', { name: 'summarize' });
    const actions = within(card).getByRole('group', { name: 'Actions for summarize' });
    expect(card.lastElementChild).toBe(actions);
    expect(card).toHaveClass('skill-card');
    expect(actions).toHaveClass('skill-card__actions');
    const buttons = within(actions).getAllByRole('button');
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual(['Edit summarize', 'Create job from summarize', 'Delete summarize']);
    for (const button of buttons) {
      expect(button).toHaveAttribute('data-variant', 'light');
      expect(button).toHaveAttribute('data-size', 'md');
      expect(button.querySelector('svg')).toHaveAttribute('width', '17');
      expect(button).toHaveTextContent('');
    }
    expect(buttons[2]?.getAttribute('style')).toContain('--mantine-color-red-');
    expect(within(actions).queryByRole('button', { name: /^Skill type:/ })).not.toBeInTheDocument();
  });

  it('localizes footer actions and replaces Edit with View for a read-only skill', async () => {
    renderSkills({ listSkills: async () => [{ ...ownedSkill, readOnly: true }] });
    await screen.findByRole('button', { name: 'View summarize' });
    act(() => setLocalization({ ...getLocalization(), language: 'de' }));
    const actions = screen.getByRole('group', { name: 'Aktionen für summarize' });
    expect(within(actions).getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['summarize ansehen', 'Job aus summarize erstellen']);
    fireEvent.click(within(actions).getByRole('button', { name: 'summarize ansehen' }));
    expect(await screen.findByRole('dialog', { name: 'Skill-Details' })).toBeInTheDocument();
  });

  it('keeps navigation and drafting available while blocking deletion when the backend is unavailable', async () => {
    renderSkills();
    const remove = await screen.findByRole('button', { name: 'Delete summarize' });
    act(() => {
      backendConnection.select('skill-card-test', 'https://skills.example.test');
      backendConnection.probe({ state: 'unreachable' }, backendConnection.begin());
    });
    expect(remove).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit summarize' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Create job from summarize' })).toBeEnabled();
  });

  it('refreshes the skills list from the header', async () => {
    const listSkills = vi.fn(async () => [ownedSkill]);
    renderSkills({ listSkills });

    expect(await screen.findByRole('button', { name: /^Skill type: User skill\./ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    await waitFor(() => expect(listSkills).toHaveBeenCalledTimes(2));
  });

  it('filters skill cards by name and description', async () => {
    renderSkills({
      listSkills: async () => [
        ownedSkill,
        { ...ownedSkill, name: 'translate', description: 'Convert content between languages' },
      ],
    });

    const search = await screen.findByRole('textbox', { name: 'Search skills' });
    expect(screen.getByText('summarize')).toBeInTheDocument();
    expect(screen.getByText('translate')).toBeInTheDocument();

    fireEvent.change(search, { target: { value: 'TRANSLATE' } });
    expect(screen.queryByText('summarize')).not.toBeInTheDocument();
    expect(screen.getByText('translate')).toBeInTheDocument();

    fireEvent.change(search, { target: { value: 'documents' } });
    expect(screen.getByText('summarize')).toBeInTheDocument();
    expect(screen.queryByText('translate')).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: 'missing' } });
    expect(screen.getByText('No matching skills')).toBeInTheDocument();
  });

  it('shows canonical category labels and saves Markdown and synonyms', async () => {
    const saveSkill = vi.fn(async () => ({}));
    renderSkills({ saveSkill });
    expect(await screen.findByRole('button', { name: /^Skill type: User skill\./ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Availability: Global\./ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Editability: Creator\./ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Agent allowance: Approval required\./ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit summarize' }));

    expect(await screen.findByLabelText('Description')).toHaveAttribute('rows', '6');
    const editable = await screen.findByRole('textbox', { name: 'Skill Markdown editor' });
    expect(screen.getByRole('radiogroup', { name: 'Markdown view mode' })).toBeInTheDocument();
    expect(editable).toHaveTextContent('Original instructions');
    expect(screen.getByRole('radio', { name: 'Document' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'Markdown' }));
    const editor = EditorView.findFromDOM(screen.getByRole('textbox', { name: 'Skill Markdown editor' }));
    expect(editor).not.toBeNull();
    act(() => editor!.dispatch({ changes: { from: 0, to: editor!.state.doc.length, insert: '# Updated instructions' } }));
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Updated summary instructions' } });
    fireEvent.change(screen.getByLabelText('Add slash synonym'), { target: { value: 'recap ' } });
    expect(screen.getByText('/recap')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save skill' }));

    await waitFor(() => expect(saveSkill).toHaveBeenCalledWith({
      id: 'summarize',
      body: {
        name: 'summarize',
        description: 'Updated summary instructions',
        markdown: '# Updated instructions',
        synonyms: ['summary', 'recap'],
        availability: 'Global',
        editability: 'User',
        agentAllowance: 'AllowanceRequired',
        skillType: 'UserSkill',
      },
    }));
  });

  it('renders only Markdown preview when the user cannot edit', async () => {
    renderSkills({ listSkills: async () => [{ ...ownedSkill, ownerUserId: 'someone-else', availability: 'User', readOnly: true }] });
    expect(await screen.findByRole('button', { name: 'Create job from summarize' })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'View summarize' }));

    const dialog = await screen.findByRole('dialog', { name: 'Skill Details' });
    expect(await screen.findByLabelText('Skill Markdown preview')).toHaveTextContent('Original instructions');
    expect(screen.queryByRole('textbox', { name: 'Skill Markdown editor' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Markdown view mode' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save skill' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /Create job/ })).not.toBeInTheDocument();
  });

  it('opens the Jobs create flow with the canonical User Skill name', async () => {
    renderSkills({ listSkills: async () => [{ ...ownedSkill, name: 'daily-&-brief' }] });

    fireEvent.click(await screen.findByRole('button', { name: 'Create job from daily-&-brief' }));

    expect(screen.getByTestId('location')).toHaveTextContent('/jobs?createFromSkill=daily-%26-brief');
  });

  it('does not offer job creation for Agent Skills or unsaved skills', async () => {
    renderSkills({ listSkills: async () => [{ ...ownedSkill, skillType: 'AgentSkill' }] });
    expect(await screen.findByRole('button', { name: /^Skill type: Agent skill\./ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Create job from/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'New skill' }));
    expect(screen.queryByRole('button', { name: /Create job from/ })).not.toBeInTheDocument();
  });

  it('uses a real multiline default for new skills', async () => {
    renderSkills();
    fireEvent.click(await screen.findByRole('button', { name: 'New skill' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create Skill' });
    fireEvent.click(screen.getByRole('radio', { name: 'Markdown' }));
    await screen.findByRole('textbox', { name: 'Skill Markdown editor' });
    const document = EditorView.findFromDOM(screen.getByRole('textbox', { name: 'Skill Markdown editor' }))?.state.doc.toString();
    expect(document).toContain('# New Skill\n\n## Purpose');
    expect(document).not.toContain('\\n');
    expect(screen.getByRole('radio', { name: 'Markdown' })).toBeChecked();
    expect(within(dialog).queryByRole('button', { name: /Create job/ })).not.toBeInTheDocument();
  });

  it('creates a populated skill owned by the authenticated non-admin user', async () => {
    const saveSkill = vi.fn(async () => ({}));
    const { client } = renderSkills({ saveSkill });
    const invalidateQueries = vi.spyOn(client, 'invalidateQueries');
    fireEvent.click(await screen.findByRole('button', { name: 'New skill' }));
    const saveButton = await screen.findByRole('button', { name: 'Save skill' });
    expect(saveButton).toBeEnabled();

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '  daily-brief  ' } });
    fireEvent.click(saveButton);
    expect(await screen.findByText('Description is required.')).toBeInTheDocument();
    expect(saveSkill).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Description'), { target: { value: '  Prepare a daily brief.  ' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Markdown' }));
    screen.getByRole('textbox', { name: 'Skill Markdown editor' });
    const editor = EditorView.findFromDOM(screen.getByRole('textbox', { name: 'Skill Markdown editor' }));
    act(() => editor!.dispatch({ changes: { from: 0, to: editor!.state.doc.length, insert: '# Daily brief\n\nUse concise bullets.' } }));
    fireEvent.click(saveButton);

    await waitFor(() => expect(saveSkill).toHaveBeenCalledWith({
      id: null,
      body: {
        name: 'daily-brief',
        description: 'Prepare a daily brief.',
        markdown: '# Daily brief\n\nUse concise bullets.',
        synonyms: [],
        availability: 'User',
        editability: 'User',
        agentAllowance: 'AlwaysAllowed',
        skillType: 'AgentSkill',
        ownerUserId: 'user-1',
      },
    }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create Skill' })).not.toBeInTheDocument());
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.invocationCatalog() });
  });

  it('invalidates chat selections after deletion but not when deletion is cancelled', async () => {
    const deleteSkill = vi.fn(async () => ({}));
    const skillDeletionImpact = vi.fn(async () => ({ resourceType: 'skill', resourceId: 'summarize', references: [], hiddenReferenceCount: 0, totalReferenceCount: 0 }));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const { client } = renderSkills({ deleteSkill, skillDeletionImpact });
    const invalidateQueries = vi.spyOn(client, 'invalidateQueries');
    const deleteButton = await screen.findByRole('button', { name: 'Delete summarize' });

    fireEvent.click(deleteButton);
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(deleteSkill).not.toHaveBeenCalled();
    expect(invalidateQueries).not.toHaveBeenCalledWith({ queryKey: queryKeys.invocationCatalog() });

    fireEvent.click(deleteButton);
    await waitFor(() => expect(deleteSkill).toHaveBeenCalledWith('summarize'));
    expect(skillDeletionImpact).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.invocationCatalog() }));
  });

  it('does not invalidate chat selections when saving fails', async () => {
    const saveSkill = vi.fn(async () => { throw new Error('Save failed'); });
    const { client } = renderSkills({ saveSkill });
    const invalidateQueries = vi.spyOn(client, 'invalidateQueries');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit summarize' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save skill' }));

    expect(await screen.findByText('Save failed')).toBeInTheDocument();
    expect(invalidateQueries).not.toHaveBeenCalledWith({ queryKey: queryKeys.invocationCatalog() });
  });
});

describe('skill edit permissions', () => {
  it('matches Connect administrator, owner, global-editable, restricted, and explicit read-only rules', () => {
    expect(canEditSkill({ ...ownedSkill, ownerUserId: 'other' }, { ...mockSession, role: 'Admin' })).toBe(true);
    expect(canEditSkill(ownedSkill, mockSession)).toBe(true);
    expect(canEditSkill({ ...ownedSkill, ownerUserId: 'other', availability: 'Global', editability: 'Global' }, mockSession)).toBe(true);
    expect(canEditSkill({ ...ownedSkill, ownerUserId: 'other', availability: 'User', editability: 'User' }, mockSession)).toBe(false);
    expect(canEditSkill({ ...ownedSkill, readOnly: true }, { ...mockSession, role: 'Admin' })).toBe(false);
  });

  it('keeps deletion restricted to the owner or an administrator', async () => {
    const globallyEditable = { ...ownedSkill, ownerUserId: 'other', availability: 'Global', editability: 'Global' } satisfies Skill;

    expect(canDeleteSkill(ownedSkill, mockSession)).toBe(true);
    expect(canDeleteSkill(globallyEditable, mockSession)).toBe(false);
    expect(canDeleteSkill(globallyEditable, { ...mockSession, role: 'Admin' })).toBe(true);
    expect(canDeleteSkill({ ...ownedSkill, readOnly: true }, { ...mockSession, role: 'Admin' })).toBe(false);

    renderSkills({ listSkills: async () => [globallyEditable] });
    expect(await screen.findByRole('button', { name: 'Edit summarize' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete summarize' })).not.toBeInTheDocument();
  });
});
