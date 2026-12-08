import { useEffect, useRef, useState } from 'react';
import { Group, ThemeIcon, Tooltip } from '@mantine/core';
import { useClickOutside } from '@mantine/hooks';
import { IconLock, IconRobot, IconShieldCheck, IconShieldLock, IconUser, IconUserEdit, IconUsers, IconWorld } from '@tabler/icons-react';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import type { Skill } from '../types';

function SkillProperty({ label, color, icon: Icon }: { label: string; color: string; icon: typeof IconRobot }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const pointerFocus = useRef(false);
  const opened = !dismissed && (hovered || focused || pinned);
  const close = () => { setPinned(false); setDismissed(true); };
  const target = useClickOutside<HTMLButtonElement>(close);

  useEffect(() => {
    if (!opened) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setPinned(false); setDismissed(true); }
    };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [opened]);

  return <Tooltip label={label} opened={opened} events={{ hover: false, focus: false, touch: false }}
    multiline maw={300} position="bottom" withArrow>
    <button type="button" ref={target} className="skill-property"
      aria-label={label}
      onMouseEnter={() => { setHovered(true); setDismissed(false); }}
      onMouseLeave={() => { setHovered(false); }}
      onPointerDown={() => { pointerFocus.current = true; }}
      onPointerCancel={() => { pointerFocus.current = false; }}
      onFocus={() => { if (!pointerFocus.current) { setFocused(true); setDismissed(false); } }}
      onBlur={() => { pointerFocus.current = false; setFocused(false); setPinned(false); setDismissed(false); }}
      onClick={() => { pointerFocus.current = false; setPinned(!pinned); setDismissed(pinned); }}>
      <ThemeIcon size={32} variant="light" color={color}><Icon size={18} aria-hidden="true" /></ThemeIcon>
    </button>
  </Tooltip>;
}

export function SkillProperties({ skill }: { skill: Skill }) {
  useLocalization();
  const userSkill = skill.skillType === 'UserSkill';
  const global = skill.availability === 'Global';
  const globallyEditable = skill.editability === 'Global';
  const approvalRequired = skill.agentAllowance === 'AllowanceRequired';
  const label = (property: string, value: string, explanation: string) => t('{property}: {value}. {explanation}', { property, value, explanation });
  const editingExplanation = skill.readOnly
    ? t('This skill is read-only, including for administrators.')
    : globallyEditable && global
      ? t('All users may edit this globally available skill.')
      : !skill.ownerUserId
        ? t('Only administrators may edit this skill because no creator is assigned.')
        : globallyEditable
          ? t('Editing by all users requires global availability. Here only its creator and administrators may edit it.')
          : t('Only its creator and administrators may edit this skill.');

  return <Group gap="xs" className="skill-properties" role="group" aria-label={t('Skill properties')}>
    <SkillProperty icon={userSkill ? IconUser : IconRobot} color="cyan"
      label={label(t('Skill type'), userSkill ? t('User skill') : t('Agent skill'), userSkill
        ? t('Invoke this skill manually with a slash command in chat or use it in a job.')
        : t('Agents can invoke this skill while working.'))} />
    <SkillProperty icon={global ? IconWorld : IconLock} color={global ? 'grape' : 'teal'}
      label={label(t('Availability'), global ? t('Global') : t('User'), global
        ? t('Available to all users.')
        : skill.ownerUserId ? t('Available to its owner.') : t('No user owner is assigned; this skill is shared with all users.'))} />
    <SkillProperty icon={globallyEditable ? IconUsers : IconUserEdit} color={globallyEditable ? 'blue' : 'gray'}
      label={label(t('Editability'), globallyEditable ? t('All users') : t('Creator'), editingExplanation)} />
    <SkillProperty icon={approvalRequired ? IconShieldLock : IconShieldCheck} color={approvalRequired ? 'orange' : 'green'}
      label={label(t('Agent allowance'), approvalRequired ? t('Approval required') : t('Always allowed'), approvalRequired
        ? t('Agents need explicit approval for this skill; its creator can use it directly.')
        : t('No agent-specific skill approval is required.'))} />
  </Group>;
}
