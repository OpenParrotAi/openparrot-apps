import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { MarkdownEditor, type MarkdownEditorMode } from '../components/MarkdownEditor';
import { theme } from '../theme';
import { getLocalization, setLocalization } from '../localization/store';
import { act } from '@testing-library/react';
import '../styles.css';

function Harness({ initialValue = '# Agent memory' }: { initialValue?: string }) {
  const [value, setValue] = useState(initialValue);
  const [mode, setMode] = useState<MarkdownEditorMode>('split');
  return <MantineProvider theme={theme} defaultColorScheme="dark"><MarkdownEditor value={value} onChange={setValue} mode={mode} onModeChange={setMode} height="420px" editorLabel="Test Markdown editor" previewLabel="Test Markdown preview" /></MantineProvider>;
}

function VisualHarness({ initialValue = '- Existing item' }: { initialValue?: string }) {
  const [value, setValue] = useState(initialValue);
  const [mode, setMode] = useState<MarkdownEditorMode>('visual');
  return <MantineProvider theme={theme} defaultColorScheme="dark">
    <MarkdownEditor value={value} onChange={setValue} mode={mode} onModeChange={setMode} enableVisualMode editorLabel="Visual document editor" />
    <output data-testid="visual-markdown-value">{value}</output>
  </MantineProvider>;
}

afterEach(() => { cleanup(); setLocalization({ ...getLocalization(), language: 'en' }); });

describe('MarkdownEditor', () => {
  it('updates live document checkbox labels without replacing the draft or editor', async () => {
    render(<VisualHarness initialValue="- [ ] Keep this task" />);
    const editor = await screen.findByRole('textbox', { name: 'Visual document editor' }, { timeout: 5000 });
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Mark task as completed' })).toBeInTheDocument());
    act(() => setLocalization({ ...getLocalization(), language: 'de' }));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Aufgabe als erledigt markieren' })).toBeInTheDocument());
    expect(screen.getByRole('textbox', { name: 'Visual document editor' })).toBe(editor);
    expect(screen.getByTestId('visual-markdown-value')).toHaveTextContent('- [ ] Keep this task');
  });

  it('highlights source headings with the app syntax theme without changing the document', async () => {
    const value = '# Readable heading\n\nA paragraph with `code`.';
    const { container } = render(<Harness initialValue={value} />);
    const headingText = () => Array.from(container.querySelectorAll('.cm-content .op-syntax-heading')).map((span) => span.textContent).join('');
    await waitFor(() => expect(headingText()).toContain('Readable heading'));
    const view = EditorView.findFromDOM(screen.getByRole('textbox', { name: 'Test Markdown editor' }))!;
    expect(view.state.doc.toString()).toBe(value);
    fireEvent.click(screen.getByRole('radio', { name: 'Edit' }));
    expect(headingText()).toContain('Readable heading');
    expect(view.state.doc.toString()).toBe(value);
  });

  it('opens with equal-height syntax editor and preview panes', () => {
    const { container } = render(<Harness />);
    expect(screen.getByRole('textbox', { name: 'Test Markdown editor' })).toBeInTheDocument();
    expect(screen.getByLabelText('Test Markdown preview')).toHaveTextContent('Agent memory');
    expect(container.querySelector('.cm-editor')).toBeInTheDocument();
    expect(container.querySelector('.shared-markdown-editor')).toHaveStyle({ '--markdown-editor-height': '420px' });
    expect(container.querySelectorAll('.shared-markdown-editor__pane')).toHaveLength(2);
    expect(screen.getByRole('toolbar', { name: 'Markdown formatting' })).toBeInTheDocument();
    expect(container.querySelector('.shared-markdown-editor__code')).toBeInTheDocument();
    expect(container.querySelector('.cm-scroller')).toBeInTheDocument();
  });

  it('switches between edit, preview, and split modes without losing Markdown', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('Preview'));
    expect(screen.queryByRole('textbox', { name: 'Test Markdown editor' })).not.toBeInTheDocument();
    expect(screen.queryByRole('toolbar', { name: 'Markdown formatting' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Test Markdown preview')).toHaveTextContent('Agent memory');
    fireEvent.click(screen.getByRole('radio', { name: 'Edit' }));
    expect(screen.getByRole('textbox', { name: 'Test Markdown editor' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Test Markdown preview')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Split'));
    expect(screen.getByRole('textbox', { name: 'Test Markdown editor' })).toBeInTheDocument();
    expect(screen.getByLabelText('Test Markdown preview')).toHaveTextContent('Agent memory');
  });

  it('keeps a long CodeMirror document in a bounded native scroller in split and edit modes', () => {
    const longDocument = Array.from({ length: 100 }, (_, index) => `Line ${index + 1}`).join('\n');
    const { container } = render(<Harness initialValue={longDocument} />);
    let code = container.querySelector('.shared-markdown-editor__code') as HTMLElement;
    let wrapper = container.querySelector('.shared-markdown-editor__codemirror') as HTMLElement;
    let scroller = container.querySelector('.cm-scroller') as HTMLElement;
    let editor = container.querySelector('.cm-editor') as HTMLElement;
    let view = EditorView.findFromDOM(screen.getByRole('textbox', { name: 'Test Markdown editor' }))!;

    expect(code).toBeInTheDocument();
    expect(code.parentElement).toHaveClass('shared-markdown-editor__edit');
    expect(wrapper.parentElement).toBe(code);
    expect(wrapper).toHaveClass('cm-theme-dark');
    expect(getComputedStyle(editor).height).toBe('100%');
    expect(getComputedStyle(editor).minHeight).toBe('0px');
    expect(getComputedStyle(editor).overflow).toBe('hidden');
    expect(getComputedStyle(scroller).overflowY).toBe('auto');
    expect(view.scrollDOM).toBe(scroller);

    const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 120 });
    scroller.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(false);

    fireEvent.click(screen.getByRole('radio', { name: 'Edit' }));
    code = container.querySelector('.shared-markdown-editor__code') as HTMLElement;
    wrapper = container.querySelector('.shared-markdown-editor__codemirror') as HTMLElement;
    scroller = container.querySelector('.cm-scroller') as HTMLElement;
    editor = container.querySelector('.cm-editor') as HTMLElement;
    view = EditorView.findFromDOM(screen.getByRole('textbox', { name: 'Test Markdown editor' }))!;

    expect(code).toBeInTheDocument();
    expect(code.parentElement).toHaveClass('shared-markdown-editor__edit');
    expect(wrapper.parentElement).toBe(code);
    expect(wrapper).toHaveClass('cm-theme-dark');
    expect(getComputedStyle(editor).height).toBe('100%');
    expect(getComputedStyle(editor).minHeight).toBe('0px');
    expect(getComputedStyle(editor).overflow).toBe('hidden');
    expect(getComputedStyle(scroller).overflowY).toBe('auto');
    expect(view.scrollDOM).toBe(scroller);
  });

  it('formats the CodeMirror selection and preserves focus', () => {
    render(<Harness />);
    const textbox = screen.getByRole('textbox', { name: 'Test Markdown editor' });
    const editor = EditorView.findFromDOM(textbox)!;
    editor.dispatch({ selection: { anchor: 2, head: 14 } });
    fireEvent.click(screen.getByRole('button', { name: 'Bold' }));
    expect(editor.state.doc.toString()).toBe('# **Agent memory**');
    expect(editor.state.selection.main.from).toBe(4);
    expect(editor.state.selection.main.to).toBe(16);
    expect(editor.hasFocus).toBe(true);
  });

  it('supports platform formatting shortcuts', () => {
    render(<Harness />);
    const textbox = screen.getByRole('textbox', { name: 'Test Markdown editor' });
    const editor = EditorView.findFromDOM(textbox)!;
    editor.dispatch({ selection: { anchor: 2, head: 14 } });
    fireEvent.keyDown(textbox, { key: 'b', code: 'KeyB', ctrlKey: true });
    expect(editor.state.doc.toString()).toBe('# **Agent memory**');
  });

  it('hides toolbar and editor controls for read-only content', () => {
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><MarkdownEditor value="# Read only" onChange={() => undefined} mode="split" onModeChange={() => undefined} readOnly /></MantineProvider>);
    expect(screen.getByLabelText('Markdown preview')).toHaveTextContent('Read only');
    expect(screen.queryByRole('toolbar', { name: 'Markdown formatting' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Markdown view mode' })).not.toBeInTheDocument();
  });

  it('allows editable consumers to explicitly hide the toolbar', () => {
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><MarkdownEditor value="# Minimal" onChange={() => undefined} mode="edit" onModeChange={() => undefined} showToolbar={false} /></MantineProvider>);
    expect(screen.getByRole('textbox', { name: 'Markdown editor' })).toBeInTheDocument();
    expect(screen.queryByRole('toolbar', { name: 'Markdown formatting' })).not.toBeInTheDocument();
  });

  it('forwards external links from the preview to its navigation handler', () => {
    const onExternalLink = vi.fn();
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><MarkdownEditor value="[OpenParrot](https://openparrot.ai/docs)" onChange={() => undefined} mode="preview" onModeChange={() => undefined} onExternalLink={onExternalLink} /></MantineProvider>);
    fireEvent.click(screen.getByRole('link', { name: 'OpenParrot' }));
    expect(onExternalLink).toHaveBeenCalledWith('https://openparrot.ai/docs');
  });

  it('opens supported content in the optional document editor without changing it on mount', async () => {
    const onChange = vi.fn();
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><MarkdownEditor value="# Visual heading\n\n- Item" onChange={onChange} mode="visual" onModeChange={() => undefined} enableVisualMode editorLabel="Visual document" /></MantineProvider>);

    expect(await screen.findByRole('textbox', { name: 'Visual document' })).toHaveTextContent('Visual heading');
    expect(screen.getByRole('toolbar', { name: 'Document formatting' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Document' })).toBeChecked();
    expect(screen.queryByRole('radio', { name: 'Split' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Preview' })).not.toBeInTheDocument();
    await waitFor(() => expect(onChange).not.toHaveBeenCalled());
  });

  it('moves a retired split state to Document when the visual editor is enabled', async () => {
    const onModeChange = vi.fn();
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><MarkdownEditor value="Paragraph" onChange={() => undefined} mode="split" onModeChange={onModeChange} enableVisualMode editorLabel="Migrated document" /></MantineProvider>);

    expect(await screen.findByRole('radio', { name: 'Document' })).toBeChecked();
    expect(screen.queryByRole('radio', { name: 'Split' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Preview' })).not.toBeInTheDocument();
    await waitFor(() => expect(onModeChange).toHaveBeenCalledWith('visual'));
  });

  it('creates interactive checklists', async () => {
    const onChange = vi.fn();
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><MarkdownEditor value="Task" onChange={onChange} mode="visual" onModeChange={() => undefined} enableVisualMode editorLabel="Structured document" /></MantineProvider>);
    const textbox = await screen.findByRole('textbox', { name: 'Structured document' });
    textbox.focus();

    fireEvent.click(screen.getByRole('button', { name: 'Checklist' }));
    const checkbox = await screen.findByRole('checkbox', { name: 'Mark task as completed' });
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(expect.stringContaining('[ ] Task')));
    fireEvent.click(checkbox);
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(expect.stringContaining('[x] Task')));
  });

  it('keeps document view open when a new empty list item is added', async () => {
    render(<VisualHarness />);
    const textbox = await screen.findByRole('textbox', { name: 'Visual document editor' });
    textbox.focus();

    fireEvent.keyDown(textbox, { key: 'Enter', code: 'Enter' });

    await waitFor(() => expect(screen.getByTestId('visual-markdown-value').textContent).not.toBe('- Existing item'));
    expect(screen.getByTestId('visual-markdown-value')).toHaveTextContent('<br />');
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Document' })).toBeChecked());
    expect(screen.queryByText('Document view unavailable')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Visual document editor' })).toBeInTheDocument();
  });

  it('keeps document view open when Enter creates an empty paragraph', async () => {
    render(<VisualHarness initialValue="Existing paragraph" />);
    const textbox = await screen.findByRole('textbox', { name: 'Visual document editor' });
    textbox.focus();

    fireEvent.keyDown(textbox, { key: 'Enter', code: 'Enter' });

    await waitFor(() => expect(screen.getByTestId('visual-markdown-value')).toHaveTextContent('<br />'));
    expect(screen.getByRole('radio', { name: 'Document' })).toBeChecked();
    expect(screen.queryByText('Document view unavailable')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Visual document editor' })).toBeInTheDocument();
  });

  it('keeps document view open when an empty paragraph becomes a quote', async () => {
    render(<VisualHarness initialValue="" />);
    const textbox = await screen.findByRole('textbox', { name: 'Visual document editor' });
    textbox.focus();

    fireEvent.click(screen.getByRole('button', { name: 'Quote' }));

    await waitFor(() => expect(screen.getByTestId('visual-markdown-value')).toHaveTextContent('> <br />'));
    expect(screen.getByRole('radio', { name: 'Document' })).toBeChecked();
    expect(screen.queryByText('Document view unavailable')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Visual document editor' })).toBeInTheDocument();
  });

  it('inserts an editable table', async () => {
    const onChange = vi.fn();
    const { container } = render(<MantineProvider theme={theme} defaultColorScheme="dark"><MarkdownEditor value="Paragraph" onChange={onChange} mode="visual" onModeChange={() => undefined} enableVisualMode editorLabel="Table document" /></MantineProvider>);
    (await screen.findByRole('textbox', { name: 'Table document' })).focus();
    fireEvent.click(screen.getByRole('button', { name: 'Table' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Insert table' }));
    await waitFor(() => expect(container.querySelector('table')).toBeInTheDocument());
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(expect.stringContaining('|')));
  });

  it('keeps unsupported Markdown in the source editor without rewriting it', async () => {
    const onChange = vi.fn();
    const onModeChange = vi.fn();
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><MarkdownEditor value="Text with <u>underlining</u>." onChange={onChange} mode="visual" onModeChange={onModeChange} enableVisualMode editorLabel="Protected source" /></MantineProvider>);

    expect(screen.getByText(/contains embedded HTML/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Document' })).toBeDisabled();
    const editor = EditorView.findFromDOM(screen.getByRole('textbox', { name: 'Protected source' }));
    expect(editor?.state.doc.toString()).toBe('Text with <u>underlining</u>.');
    expect(onChange).not.toHaveBeenCalled();
    await waitFor(() => expect(onModeChange).toHaveBeenCalledWith('edit'));
  });
});
