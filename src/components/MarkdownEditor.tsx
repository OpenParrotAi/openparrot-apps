import { VaultPictureDialog } from './VaultPictureDialog';
import { imageMarkdown } from '../lib/pictures';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { useComputedColorScheme } from '@mantine/core';
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { Alert, Group, Loader, Menu, Paper, SegmentedControl } from '@mantine/core';
import {
  IconBold, IconBraces, IconCalendar, IconChecklist, IconCode, IconH1, IconItalic, IconLink,
  IconList, IconListNumbers, IconMinus, IconPhoto, IconQuote, IconStrikethrough, IconTable,
  IconUnderline, IconWand,
} from '@tabler/icons-react';
import CodeMirror from '@uiw/react-codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { Markdown, type MarkdownNavigationProps } from './Markdown';
import { applyMarkdownAction, isMarkdownActionActive, type MarkdownAction } from '../lib/markdownEditing';
import { markdownVisualCompatibility } from '../lib/markdownVisualCompatibility';
import { appSyntaxHighlighting } from '../lib/editorAppearance';
import { IconAction } from './IconAction';

const LazyVisualMarkdownEditor = lazy(() => import('./VisualMarkdownEditor').then((module) => ({ default: module.VisualMarkdownEditor })));

export type MarkdownEditorMode = 'visual' | 'edit' | 'split' | 'preview';

export interface MarkdownEditorProps extends MarkdownNavigationProps {
  value: string;
  onChange(value: string): void;
  mode: MarkdownEditorMode;
  onModeChange(mode: MarkdownEditorMode): void;
  height?: string;
  editorLabel?: string;
  previewLabel?: string;
  placeholder?: string;
  readOnly?: boolean;
  showToolbar?: boolean;
  enableVisualMode?: boolean;
}

const toolbarItems: Array<{ action: MarkdownAction; label: string; icon: typeof IconBold }> = [
  { action: 'bold', get label() { return t("Bold"); }, icon: IconBold },
  { action: 'italic', get label() { return t("Italic"); }, icon: IconItalic },
  { action: 'underline', get label() { return t("Underline"); }, icon: IconUnderline },
  { action: 'strikethrough', get label() { return t("Strikethrough"); }, icon: IconStrikethrough },
  { action: 'inlineCode', get label() { return t("Inline code"); }, icon: IconCode },
  { action: 'link', get label() { return t("Link"); }, icon: IconLink },
  { action: 'bulletList', get label() { return t("Bulleted list"); }, icon: IconList },
  { action: 'numberedList', get label() { return t("Numbered list"); }, icon: IconListNumbers },
  { action: 'checklist', get label() { return t("Checklist"); }, icon: IconChecklist },
  { action: 'quote', get label() { return t("Quote"); }, icon: IconQuote },
  { action: 'codeBlock', get label() { return t("Code block"); }, icon: IconBraces },
  { action: 'table', get label() { return t("Table"); }, icon: IconTable },
  { action: 'horizontalRule', get label() { return t("Horizontal rule"); }, icon: IconMinus },
  { action: 'image', get label() { return t("Image"); }, icon: IconPhoto },
  { action: 'dateTime', get label() { return t("Date and time"); }, icon: IconCalendar },
  { action: 'cleanup', get label() { return t("Clean up Markdown"); }, icon: IconWand },
];

const toolbarDividers = new Set<MarkdownAction>(['bulletList', 'table', 'cleanup']);

export function MarkdownEditor({
  value,
  onChange,
  mode,
  onModeChange,
  height = 'clamp(360px, 52vh, 520px)',
  editorLabel = t("Markdown editor"),
  previewLabel = t("Markdown preview"),
  placeholder = t("# Heading\nWrite your Markdown here…"),
  readOnly = false,
  showToolbar = true,
  enableVisualMode = false,
  pictureWorkspaceId,
  onVaultLink,
  onWorkflowResultLink,
  onExternalLink,
}: MarkdownEditorProps) {
  useLocalization();
  const [pictureSelection, setPictureSelection] = useState<{ from: number; to: number } | null>(null);
  const sizing = { '--markdown-editor-height': height } as CSSProperties;
  const lastVisualValue = useRef<string | undefined>(undefined);
  // The active Milkdown instance has already parsed and sanitized its own
  // output. Remember that exact value so transient serializer placeholders do
  // not force the user out of Document view. Any other value is checked as
  // imported or source-edited Markdown.
  const visualCompatibility = value === lastVisualValue.current
    ? { supported: true } as const
    : markdownVisualCompatibility(value);
  const visualAvailable = enableVisualMode && visualCompatibility.supported;
  const requestedMode = enableVisualMode && (mode === 'split' || mode === 'preview')
    ? (visualAvailable ? 'visual' : 'edit')
    : mode === 'visual' && !visualAvailable ? 'edit' : mode;
  const effectiveMode: MarkdownEditorMode = readOnly ? 'preview' : requestedMode;
  const colorScheme = useComputedColorScheme('dark', { getInitialValueInEffect: false });
  const editor = useRef<EditorView | null>(null);
  const [selection, setSelection] = useState({ from: 0, to: 0 });

  useEffect(() => {
    if (!enableVisualMode || readOnly || mode === requestedMode) return;
    onModeChange(requestedMode);
  }, [enableVisualMode, mode, onModeChange, readOnly, requestedMode]);

  const apply = useCallback((action: MarkdownAction, view = editor.current) => {
    if (readOnly || !view) return false;
    const range = view.state.selection.main;
    const result = applyMarkdownAction(view.state.doc.toString(), range.from, range.to, action);
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: result.value },
      selection: { anchor: result.anchor, head: result.head },
      scrollIntoView: true,
    });
    view.focus();
    return true;
  }, [readOnly]);

  const actionButton = ({ action, label, icon: Icon }: typeof toolbarItems[number]) => {
    const active = isMarkdownActionActive(value, selection.from, selection.to, action);
    return <span key={action} className={toolbarDividers.has(action) ? 'markdown-toolbar__group-start' : undefined}>
      <IconAction
          label={action === 'image' && pictureWorkspaceId ? t('Insert picture…') : label}
          className="markdown-toolbar__button"
          data-active={active || undefined}
          variant={active ? 'filled' : 'subtle'}
          color={active ? 'accent' : 'gray'}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => { if (action === 'image' && pictureWorkspaceId) setPictureSelection(selection); else apply(action); }}
        ><Icon size={18} /></IconAction>
    </span>;
  };

  const toolbarVisible = showToolbar && !readOnly && effectiveMode !== 'preview' && effectiveMode !== 'visual';
  const handleVisualChange = useCallback((nextValue: string) => {
    lastVisualValue.current = nextValue;
    onChange(nextValue);
  }, [onChange]);
  const editorExtensions = [
    markdown(),
    appSyntaxHighlighting,
    EditorState.readOnly.of(readOnly),
    EditorView.editable.of(!readOnly),
    EditorView.theme({
      '&': { height: '100%', minHeight: '0', overflow: 'hidden' },
      '.cm-scroller': { minHeight: '0', overflowX: 'auto', overflowY: 'auto', overscrollBehavior: 'contain' },
    }),
    EditorView.contentAttributes.of({ 'aria-label': editorLabel, 'aria-readonly': String(readOnly) }),
    keymap.of([
      { key: 'Mod-b', run: (view) => apply('bold', view) },
      { key: 'Mod-i', run: (view) => apply('italic', view) },
      { key: 'Mod-u', run: (view) => apply('underline', view) },
      { key: 'Mod-k', run: (view) => apply('link', view) },
      { key: 'Shift-Mod-7', run: (view) => apply('numberedList', view) },
      { key: 'Shift-Mod-8', run: (view) => apply('bulletList', view) },
    ]),
  ];

  return <div className="shared-markdown-editor" style={sizing}>
    {pictureSelection && pictureWorkspaceId && <VaultPictureDialog workspaceId={pictureWorkspaceId} onClose={() => setPictureSelection(null)} onInsert={(picture, alt) => {
      const view = editor.current;
      if (view) { view.dispatch({ changes: { from: pictureSelection.from, to: pictureSelection.to, insert: imageMarkdown({ src: picture.path, alt }) } }); view.focus(); }
      setPictureSelection(null);
    }} />}
    {!readOnly && <SegmentedControl
      size="xs"
      aria-label={t("Markdown view mode")}
      value={effectiveMode}
      onChange={(nextMode) => onModeChange(nextMode as MarkdownEditorMode)}
      data={enableVisualMode
        ? [
          { get label() { return t("Document"); }, value: 'visual', disabled: !visualAvailable },
          { get label() { return t("Markdown"); }, value: 'edit' },
        ]
        : [
          { get label() { return t("Edit"); }, value: 'edit' },
          { get label() { return t("Split"); }, value: 'split' },
          { get label() { return t("Preview"); }, value: 'preview' },
        ]}
    />}
    {enableVisualMode && !visualCompatibility.supported && <Alert color="yellow" title={t("Document view unavailable")}>
      {t("This file contains {reason}, which the document editor cannot safely preserve. Edit it as Markdown to keep the original content intact.", { reason: t(visualCompatibility.reason) })} </Alert>}
    <div className={`shared-markdown-editor__panes shared-markdown-editor__panes--${effectiveMode}`}>
      {effectiveMode === 'visual' && <Paper className="shared-markdown-editor__pane shared-markdown-editor__visual" withBorder>
        <Suspense fallback={<div className="visual-markdown-editor__loading"><Loader size="sm" /></div>}>
          <LazyVisualMarkdownEditor value={value} onChange={handleVisualChange} height="100%" editorLabel={editorLabel} pictureWorkspaceId={pictureWorkspaceId} onVaultLink={onVaultLink} onWorkflowResultLink={onWorkflowResultLink} onExternalLink={onExternalLink} />
        </Suspense>
      </Paper>}
      {effectiveMode !== 'preview' && effectiveMode !== 'visual' && <Paper className="shared-markdown-editor__pane shared-markdown-editor__edit" withBorder>
        {toolbarVisible && <div className="markdown-toolbar" role="toolbar" aria-label={t("Markdown formatting")}>
          <Group gap={4} wrap="nowrap">
            <Menu position="bottom-start" withinPortal>
              <Menu.Target>
                <IconAction label={t("Heading")} className="markdown-toolbar__button" variant="subtle" color="gray"><IconH1 size={18} /></IconAction>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item onClick={() => apply('heading1')}>{t("H1")}</Menu.Item>
                <Menu.Item onClick={() => apply('heading2')}>{t("H2")}</Menu.Item>
                <Menu.Item onClick={() => apply('heading3')}>{t("H3")}</Menu.Item>
              </Menu.Dropdown>
            </Menu>
            <span className="markdown-toolbar__divider" aria-hidden="true" />
            {toolbarItems.map(actionButton)}
          </Group>
        </div>}
        <div className="shared-markdown-editor__code">
          <CodeMirror
            className="shared-markdown-editor__codemirror"
            aria-label={editorLabel}
            value={value}
            height="100%"
            theme={colorScheme}
            extensions={editorExtensions}
            basicSetup={{ lineNumbers: true, foldGutter: true, highlightActiveLine: true, highlightActiveLineGutter: true }}
            placeholder={placeholder}
            onCreateEditor={(view) => { editor.current = view; }}
            onUpdate={(update) => {
              if (update.selectionSet || update.docChanged) {
                const range = update.state.selection.main;
                setSelection({ from: range.from, to: range.to });
              }
            }}
            onChange={onChange}
          />
        </div>
      </Paper>}
      {effectiveMode !== 'edit' && effectiveMode !== 'visual' && <Paper aria-label={previewLabel} className="shared-markdown-editor__pane shared-markdown-editor__preview" withBorder p="md"><Markdown pictureWorkspaceId={pictureWorkspaceId} value={value} onVaultLink={onVaultLink} onWorkflowResultLink={onWorkflowResultLink} onExternalLink={onExternalLink} /></Paper>}
    </div>
  </div>;
}
