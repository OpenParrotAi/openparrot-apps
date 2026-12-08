import { createElement } from 'react';
import { Tooltip, VisuallyHidden } from '@mantine/core';
import { IconArchive, IconBrain, IconCalculator, IconClock, IconFileDescription, IconFilePencil, IconFolder, IconFolderPlus, IconHelpCircle, IconHierarchy3, IconInbox, IconListNumbers, IconMailCheck, IconPaperclip, IconPencil, IconRefresh, IconSearch, IconSend, IconSettings, IconSettingsCog, IconTextCaption, IconTool, IconTrash, IconWorld, type Icon } from '@tabler/icons-react';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';

// Keep built-in names explicit: external/MCP names always have a safe fallback.
const toolIcons = new Map<string, Icon>([
  ['clock', IconClock],
  ['math_add', IconCalculator],
  ['text_concat', IconTextCaption],
  ['array_count', IconListNumbers],
  ['file_read', IconFileDescription],
  ['file_write', IconFilePencil],
  ['file_rename', IconPencil],
  ['file_delete', IconTrash],
  ['file_attach', IconPaperclip],
  ['file_extract', IconArchive],
  ['file_compress', IconArchive],
  ['file_grep', IconSearch],
  ['file_glob', IconSearch],
  ['project_read', IconFileDescription],
  ['project_remember', IconFilePencil],
  ['project_search', IconSearch],
  ['folder_view', IconFolder],
  ['folder_create', IconFolderPlus],
  ['folder_delete', IconTrash],
  ['folder_rename', IconPencil],
  ['settings_agent_config_read', IconSettings],
  ['settings_agent_config_write', IconSettingsCog],
  ['settings_agent_instructions_read', IconSettings],
  ['settings_agent_instructions_write', IconSettingsCog],
  ['settings_memory_read', IconSettings],
  ['settings_memory_write', IconSettingsCog],
  ['settings_job_read', IconSettings],
  ['settings_job_write', IconSettingsCog],
  ['settings_skill_read', IconSettings],
  ['settings_skill_write', IconSettingsCog],
  ['settings_tool_definition_read', IconSettings],
  ['settings_tool_definition_write', IconSettingsCog],
  ['vault_info', IconFileDescription],
  ['vault_search', IconSearch],
  ['vault_read_note', IconFileDescription],
  ['vault_read_file', IconFileDescription],
  ['vault_create_note', IconFilePencil],
  ['vault_write_file', IconFilePencil],
  ['vault_append_note', IconFilePencil],
  ['vault_delete_note', IconTrash],
  ['vault_list_folder', IconFolder],
  ['vault_create_folder', IconFolderPlus],
  ['vault_delete_folder', IconTrash],
  ['llm_session_info', IconFileDescription],
  ['session_restart', IconRefresh],
  ['agent_delegate', IconHierarchy3],
  ['agent_delegation_plan_append', IconHierarchy3],
  ['agent_delegation_status', IconHierarchy3],
  ['agent_delegation_plan', IconHierarchy3],
  ['agent_delegation_plan_status', IconHierarchy3],
  ['email_fetch', IconInbox],
  ['email_send', IconSend],
  ['email_mark', IconMailCheck],
  ['web_fetch', IconWorld],
  ['web_search', IconSearch],
  ['user_question', IconHelpCircle],
]);

export function ChatActivityIndicator({ toolName }: { toolName?: string | null }) {
  useLocalization();
  const name = toolName?.trim();
  const label = name || t('Thinking');
  const ActivityIcon = name ? toolIcons.get(name.toLowerCase()) ?? IconTool : IconBrain;

  return <Tooltip label={label} openDelay={300} events={{ hover: true, focus: true, touch: false }} withArrow>
    <span className="chat-activity-status" role="status" aria-label={label} aria-live="polite" aria-atomic="true" tabIndex={0}>
      {createElement(ActivityIcon, { size: 24, 'aria-hidden': true, focusable: 'false' })}
      <VisuallyHidden>{label}</VisuallyHidden>
    </span>
  </Tooltip>;
}
