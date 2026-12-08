import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { afterEach, describe, expect, it } from 'vitest';
import { SkillProperties } from '../components/SkillProperties';
import { getLocalization, setLocalization } from '../localization/store';
import type { Skill } from '../types';

const skill: Skill = { name: 'summarize', ownerUserId: 'owner', skillType: 'UserSkill', availability: 'Global', editability: 'User', agentAllowance: 'AllowanceRequired' };
afterEach(() => { cleanup(); setLocalization({ ...getLocalization(), language: 'en' }); });
const mount = (value: Skill = skill) => render(<MantineProvider env="test"><SkillProperties skill={value} /></MantineProvider>);

describe('skill property icons', () => {
  it.each([
    { field: 'skillType', value: 'AgentSkill', name: /^Skill type: Agent skill\./, icon: 'robot', explanation: 'Agents can invoke this skill while working.' },
    { field: 'skillType', value: 'UserSkill', name: /^Skill type: User skill\./, icon: 'user', explanation: 'Invoke this skill manually with a slash command in chat or use it in a job.' },
    { field: 'availability', value: 'User', name: /^Availability: User\./, icon: 'lock', explanation: 'Available to its owner.' },
    { field: 'availability', value: 'Global', name: /^Availability: Global\./, icon: 'world', explanation: 'Available to all users.' },
    { field: 'editability', value: 'User', name: /^Editability: Creator\./, icon: 'user-edit', explanation: 'Only its creator and administrators may edit this skill.' },
    { field: 'editability', value: 'Global', name: /^Editability: All users\./, icon: 'users', explanation: 'All users may edit this globally available skill.' },
    { field: 'agentAllowance', value: 'AlwaysAllowed', name: /^Agent allowance: Always allowed\./, icon: 'shield-check', explanation: 'No agent-specific skill approval is required.' },
    { field: 'agentAllowance', value: 'AllowanceRequired', name: /^Agent allowance: Approval required\./, icon: 'shield-lock', explanation: 'Agents need explicit approval for this skill; its creator can use it directly.' },
  ])('explains $field=$value with its own icon', async ({ field, value, name, icon, explanation }) => {
    mount({ ...skill, [field]: value });
    const properties = screen.getByRole('group', { name: 'Skill properties' });
    expect(within(properties).getAllByRole('button')).toHaveLength(4);
    const property = within(properties).getByRole('button', { name });
    expect(property.querySelector('svg')).toHaveClass(`tabler-icon-${icon}`);
    expect(property).toHaveTextContent('');
    expect(property).toHaveAccessibleName(expect.stringContaining(explanation));
    fireEvent.mouseEnter(property);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(explanation);
    fireEvent.mouseLeave(property);
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
  });

  it('shows explanations on keyboard focus and dismisses them with Escape or blur', async () => {
    mount();
    const property = screen.getByRole('button', { name: /^Skill type:/ });
    act(() => property.focus());
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Skill type: User skill.');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    act(() => { property.blur(); property.focus(); });
    expect(await screen.findByRole('tooltip')).toBeInTheDocument();
    act(() => property.blur());
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
  });

  it('toggles on touch activation and closes when another element is tapped', async () => {
    mount();
    const property = screen.getByRole('button', { name: /^Skill type:/ });
    // Model the browser sequence: pointerdown, focus, click. Pointer focus must
    // not turn the first tap into an immediate close.
    fireEvent.pointerDown(property, { pointerType: 'touch' });
    act(() => property.focus());
    fireEvent.click(property);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Skill type: User skill.');
    fireEvent.pointerDown(property, { pointerType: 'touch' });
    fireEvent.click(property);
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    fireEvent.pointerDown(property, { pointerType: 'touch' });
    fireEvent.click(property);
    expect(await screen.findByRole('tooltip')).toBeInTheDocument();
    fireEvent.touchStart(document.body);
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('updates an open explanation and accessible name when the language changes', async () => {
    mount();
    fireEvent.mouseEnter(screen.getByRole('button', { name: /^Skill type:/ }));
    await screen.findByRole('tooltip');
    act(() => setLocalization({ ...getLocalization(), language: 'de' }));
    const properties = screen.getByRole('group', { name: 'Skill-Eigenschaften' });
    expect(within(properties).getByRole('button', { name: /^Skill-Typ: Benutzer-Skill\./ })).toBeInTheDocument();
    expect(screen.getByRole('tooltip')).toHaveTextContent('Rufe diesen Skill im Chat per Slash-Befehl auf oder verwende ihn in einem Job.');
  });

  it.each<{ override: Partial<Skill>; name: RegExp; explanation: string }>([
    { override: { ownerUserId: null, availability: 'User' }, name: /^Availability:/, explanation: 'No user owner is assigned; this skill is shared with all users.' },
    { override: { ownerUserId: null, editability: 'User' }, name: /^Editability:/, explanation: 'Only administrators may edit this skill because no creator is assigned.' },
    { override: { readOnly: true, editability: 'Global' }, name: /^Editability:/, explanation: 'This skill is read-only, including for administrators.' },
    { override: { editability: 'Global', availability: 'User' }, name: /^Editability:/, explanation: 'Editing by all users requires global availability. Here only its creator and administrators may edit it.' },
  ])('explains permission exceptions: $explanation', ({ override, name, explanation }) => {
    mount({ ...skill, ...override });
    expect(screen.getByRole('button', { name })).toHaveAccessibleName(expect.stringContaining(explanation));
  });
});
