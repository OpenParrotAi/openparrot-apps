import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { ChatActivityIndicator } from '../components/ChatActivityIndicator';
import { getLocalization, setLocalization } from '../localization/store';
import { theme } from '../theme';

const initialLocalization = getLocalization();
beforeEach(() => setLocalization({ ...initialLocalization, language: 'en' }));
afterEach(() => { cleanup(); setLocalization(initialLocalization); });

function indicator(toolName?: string | null) {
  return <MantineProvider theme={theme} env="test"><ChatActivityIndicator toolName={toolName} /></MantineProvider>;
}

describe('ChatActivityIndicator', () => {
  it.each([undefined, null, '', '   '])('shows accessible Thinking with no tool name (%s)', (toolName) => {
    render(indicator(toolName));
    const status = screen.getByRole('status', { name: 'Thinking' });
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).toHaveAttribute('aria-atomic', 'true');
    expect(status).toHaveAttribute('tabindex', '0');
    expect(status.querySelector('svg')).toHaveClass('tabler-icon-brain');
    expect(status.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(status.querySelector('svg')).toHaveAttribute('width', '24');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText('Thinking')).toHaveAttribute('class', expect.stringContaining('VisuallyHidden'));
  });

  it.each([
    ['clock', 'clock'], ['math_add', 'calculator'], ['text_concat', 'text-caption'], ['array_count', 'list-numbers'],
    ['file_read', 'file-description'], ['file_write', 'file-pencil'], ['file_rename', 'pencil'], ['file_delete', 'trash'],
    ['file_attach', 'paperclip'], ['file_extract', 'archive'], ['file_compress', 'archive'], ['file_grep', 'search'], ['file_glob', 'search'],
    ['project_read', 'file-description'], ['project_remember', 'file-pencil'], ['project_search', 'search'],
    ['folder_view', 'folder'], ['folder_create', 'folder-plus'], ['folder_delete', 'trash'], ['folder_rename', 'pencil'],
    ['settings_agent_config_read', 'settings'], ['settings_agent_config_write', 'settings-cog'],
    ['settings_agent_instructions_read', 'settings'], ['settings_agent_instructions_write', 'settings-cog'],
    ['settings_memory_read', 'settings'], ['settings_memory_write', 'settings-cog'],
    ['settings_job_read', 'settings'], ['settings_job_write', 'settings-cog'],
    ['settings_skill_read', 'settings'], ['settings_skill_write', 'settings-cog'],
    ['settings_tool_definition_read', 'settings'], ['settings_tool_definition_write', 'settings-cog'],
    ['vault_info', 'file-description'], ['vault_search', 'search'], ['vault_read_note', 'file-description'],
    ['vault_read_file', 'file-description'],
    ['vault_create_note', 'file-pencil'], ['vault_write_file', 'file-pencil'], ['vault_append_note', 'file-pencil'],
    ['vault_delete_note', 'trash'], ['vault_list_folder', 'folder'], ['vault_create_folder', 'folder-plus'], ['vault_delete_folder', 'trash'],
    ['llm_session_info', 'file-description'], ['session_restart', 'refresh'],
    ['agent_delegate', 'hierarchy-3'], ['agent_delegation_plan_append', 'hierarchy-3'], ['agent_delegation_status', 'hierarchy-3'],
    ['agent_delegation_plan', 'hierarchy-3'], ['agent_delegation_plan_status', 'hierarchy-3'],
    ['email_fetch', 'inbox'], ['email_send', 'send'], ['email_mark', 'mail-check'],
    ['web_fetch', 'world'], ['web_search', 'search'], ['user_question', 'help-circle'],
  ])('represents built-in tool %s with %s', (name, icon) => {
    render(indicator(name));
    expect(screen.getByRole('status', { name }).querySelector('svg')).toHaveClass(`tabler-icon-${icon}`);
  });

  it.each(['external_custom', 'mcp__server__search', '__proto__', 'constructor', 'vault_read_canvas'])('uses the fallback for unknown tool %s', (name) => {
    render(indicator(name));
    expect(screen.getByRole('status', { name }).querySelector('svg')).toHaveClass('tabler-icon-tool');
  });

  it('trims names and matches built-ins regardless of case without changing their label', () => {
    render(indicator('  WEB_SEARCH  '));
    expect(screen.getByRole('status', { name: 'WEB_SEARCH' }).querySelector('svg')).toHaveClass('tabler-icon-search');
  });

  it('shows the current label on hover and keyboard focus', async () => {
    const { rerender } = render(indicator());
    fireEvent.mouseEnter(screen.getByRole('status', { name: 'Thinking' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Thinking');
    fireEvent.mouseLeave(screen.getByRole('status', { name: 'Thinking' }));
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    fireEvent.focus(screen.getByRole('status', { name: 'Thinking' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Thinking');

    rerender(indicator('web_search'));
    expect(screen.getByRole('status', { name: 'web_search' }).querySelector('svg')).toHaveClass('tabler-icon-search');
    expect(await screen.findByRole('tooltip')).toHaveTextContent('web_search');
  });

  it('localizes Thinking and preserves tool names in German', () => {
    setLocalization({ ...initialLocalization, language: 'de' });
    const { rerender } = render(indicator());
    expect(screen.getByRole('status', { name: 'Denkt nach' })).toBeInTheDocument();
    rerender(indicator('web_search'));
    expect(screen.getByRole('status', { name: 'web_search' })).toBeInTheDocument();
  });
});
