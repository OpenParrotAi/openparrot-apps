import { VaultPictureDialog } from './VaultPictureDialog';
import { vaultImageSchema, pictureHtmlRemark, pictureViews } from '../lib/visualPictures';
import { useLocalization } from '../localization/store';
import type { MessageKey } from '../localization/messages';
import { t } from '../localization/translate';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Group, Loader, Menu } from '@mantine/core';
import {
  IconArrowBackUp, IconArrowForwardUp, IconBlockquote, IconBold, IconBraces,
  IconChecklist, IconCode, IconColumnInsertLeft, IconColumnInsertRight, IconColumnRemove,
  IconH1, IconItalic, IconLink, IconPhoto, IconList, IconListNumbers, IconRowInsertBottom,
  IconRowInsertTop, IconRowRemove, IconStrikethrough, IconTable,
} from '@tabler/icons-react';
import DOMPurify from 'dompurify';
import {
  defaultValueCtx, Editor, editorViewCtx, editorViewOptionsCtx, rootAttrsCtx, rootCtx,
} from '@milkdown/kit/core';
import { listener, listenerCtx } from '@milkdown/kit/plugin/listener';
import { history, redoCommand, undoCommand } from '@milkdown/kit/plugin/history';
import { commonmark } from '@milkdown/kit/preset/commonmark';
import {
  imageSchema,
  createCodeBlockCommand,
  toggleEmphasisCommand, toggleInlineCodeCommand, toggleLinkCommand, toggleStrongCommand,
  wrapInBlockquoteCommand, wrapInBulletListCommand, wrapInHeadingCommand,
  wrapInOrderedListCommand,
} from '@milkdown/kit/preset/commonmark';
import {
  addColAfterCommand, addColBeforeCommand, addRowAfterCommand, addRowBeforeCommand, gfm,
  insertTableCommand, toggleStrikethroughCommand,
} from '@milkdown/kit/preset/gfm';
import { deleteColumn, deleteRow } from '@milkdown/kit/prose/tables';
import { Plugin } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { $prose, callCommand, replaceAll } from '@milkdown/kit/utils';
import type { Ctx } from '@milkdown/kit/ctx';
import type { MarkdownNavigationProps } from './Markdown';
import { IconAction } from './IconAction';
import { isExternalHttpLink, personalVaultPath, workflowResultPath } from '../lib/vaultLinks';
import '@milkdown/kit/prose/view/style/prosemirror.css';
import '@milkdown/kit/prose/gapcursor/style/gapcursor.css';
import '@milkdown/kit/prose/tables/style/tables.css';

interface VisualMarkdownEditorProps extends MarkdownNavigationProps {
  value: string;
  onChange(value: string): void;
  height: string;
  editorLabel: string;
}

const pasteTags = [
  'p', 'br', 'strong', 'b', 'em', 'i', 's', 'del', 'a', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
];

const checklistWidgets = $prose(() => new Plugin({
  props: {
    decorations(state) {
      const decorations: Decoration[] = [];
      state.doc.descendants((node, position) => {
        if (node.type.name !== 'list_item' || node.attrs.checked == null) return;
        decorations.push(Decoration.widget(position + 1, (view, getPosition) => {
          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.className = 'visual-markdown-editor__checkbox';
          checkbox.checked = Boolean(node.attrs.checked);
          checkbox.setAttribute('aria-label', checkbox.checked ? t('Mark task as open') : t('Mark task as completed'));
          checkbox.addEventListener('mousedown', (event) => event.stopPropagation());
          checkbox.addEventListener('change', () => {
            const widgetPosition = getPosition();
            if (widgetPosition == null) return;
            const nodePosition = widgetPosition - 1;
            const current = view.state.doc.nodeAt(nodePosition);
            if (!current || current.type.name !== 'list_item') return;
            view.dispatch(view.state.tr.setNodeMarkup(nodePosition, undefined, {
              ...current.attrs,
              checked: checkbox.checked,
            }));
            view.focus();
          });
          return checkbox;
        }, { side: -1, stopEvent: () => true }));
      });
      return DecorationSet.create(state.doc, decorations);
    },
  },
}));

function sanitizePastedHtml(html: string) {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: pasteTags,
    ALLOWED_ATTR: ['href', 'title', 'colspan', 'rowspan', 'start'],
    FORBID_ATTR: ['class', 'id', 'style'],
  });
}

function safeLink(value: string) {
  const link = value.trim();
  if (!link || /^(?:javascript|data|vbscript):/i.test(link)) return undefined;
  return link;
}

function setCurrentListItemChecked(ctx: Ctx) {
  const view = ctx.get(editorViewCtx);
  const { $from } = view.state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name !== 'list_item') continue;
    const position = $from.before(depth);
    view.dispatch(view.state.tr.setNodeMarkup(position, undefined, {
      ...node.attrs,
      checked: node.attrs.checked == null ? false : null,
    }));
    view.focus();
    return true;
  }
  return false;
}

function VisualMarkdownEditorContent({
  value,
  onChange,
  height,
  editorLabel,
  pictureWorkspaceId,
  onVaultLink,
  onWorkflowResultLink,
  onExternalLink,
}: VisualMarkdownEditorProps) {
  const { language } = useLocalization();
  const [pictureSelection, setPictureSelection] = useState<{ from: number; to: number } | null>(null);
  const latestMarkdown = useRef(value);
  const syncing = useRef(false);
  const onChangeRef = useRef(onChange);
  const navigationRef = useRef({ onVaultLink, onWorkflowResultLink, onExternalLink });
  const editorRoot = useRef<HTMLDivElement>(null);
  const [editorInstance, setEditorInstance] = useState<Editor>();
  const [initialValue] = useState(value);
  const [initialEditorLabel] = useState(editorLabel);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [selectionVersion, setSelectionVersion] = useState(0);

  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);
  useEffect(() => {
    navigationRef.current = { onVaultLink, onWorkflowResultLink, onExternalLink };
  }, [onExternalLink, onVaultLink, onWorkflowResultLink]);

  useEffect(() => {
    const root = editorRoot.current;
    if (!root) return;
    let disposed = false;
    let created = false;
    const instance = Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, root);
        ctx.set(defaultValueCtx, initialValue);
        ctx.set(rootAttrsCtx, { 'aria-label': initialEditorLabel });
        ctx.update(editorViewOptionsCtx, (previous) => ({
          ...previous,
          attributes: {
            ...previous.attributes,
            'aria-label': initialEditorLabel,
            'aria-multiline': 'true',
            spellcheck: 'true',
          },
          transformPastedHTML: (html, view) => sanitizePastedHtml(
            previous.transformPastedHTML ? previous.transformPastedHTML(html, view) : html,
          ),
          handleDOMEvents: {
            ...previous.handleDOMEvents,
            click: (view, event) => {
              if (!(event.ctrlKey || event.metaKey) || !(event.target instanceof Element)) return false;
              const { onVaultLink: openVault, onWorkflowResultLink: openWorkflow, onExternalLink: openExternal } = navigationRef.current;
              const anchor = event.target.closest<HTMLAnchorElement>('a[href]');
              const code = event.target.closest<HTMLElement>('code');
              const reference = anchor?.getAttribute('href') ?? code?.textContent ?? '';
              const workflow = workflowResultPath(reference);
              if (workflow && openWorkflow) {
                event.preventDefault();
                openWorkflow(workflow);
                return true;
              }
              const vault = personalVaultPath(reference);
              if (vault && openVault) {
                event.preventDefault();
                openVault(vault);
                return true;
              }
              if (anchor && openExternal && isExternalHttpLink(reference)) {
                event.preventDefault();
                openExternal(reference);
                return true;
              }
              return previous.handleDOMEvents?.click?.(view, event) ?? false;
            },
          },
        }));
        ctx.get(listenerCtx)
          .markdownUpdated((_listenerCtx, markdown) => {
            latestMarkdown.current = markdown;
            if (!syncing.current) onChangeRef.current(markdown);
          })
          .selectionUpdated(() => setSelectionVersion((current) => current + 1));
      })
      .use(commonmark.filter(plugin => !imageSchema.includes(plugin as never)))
      .use(vaultImageSchema)
      .use(pictureHtmlRemark)
      .use(pictureViews(pictureWorkspaceId))
      .use(gfm)
      .use(history)
      .use(listener)
      .use(checklistWidgets);

    void instance.create()
      .then(() => {
        created = true;
        if (disposed) return instance.destroy();
        setEditorInstance(instance);
        setLoading(false);
      })
      .catch(() => {
        if (!disposed) {
          setLoadError(true);
          setLoading(false);
        }
      });
    return () => {
      disposed = true;
      if (created) void instance.destroy();
    };
  }, [initialEditorLabel, initialValue, pictureWorkspaceId]);

  useEffect(() => {
    if (!editorInstance) return;
    editorInstance.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      const attributes = view.props.attributes;
      view.setProps({ attributes: (state) => ({
        ...(typeof attributes === 'function' ? attributes(state) : attributes),
        'aria-label': editorLabel,
      }) });
      // Refresh widget labels without recreating the editor or replacing its draft.
      view.dispatch(view.state.tr.setMeta('localization', language));
      editorRoot.current?.firstElementChild?.setAttribute('aria-label', editorLabel);
    });
  }, [editorInstance, editorLabel, language]);

  const get = useCallback(() => editorInstance, [editorInstance]);

  useEffect(() => {
    if (loading || value === latestMarkdown.current) return;
    const instance = get();
    if (!instance) return;
    syncing.current = true;
    latestMarkdown.current = value;
    instance.action(replaceAll(value, true));
    queueMicrotask(() => { syncing.current = false; });
  }, [get, loading, value]);

  const run = useCallback((command: Parameters<typeof callCommand>[0], payload?: unknown) => {
    const instance = get();
    if (!instance) return false;
    const result = instance.action(callCommand(command, payload));
    instance.action((ctx) => ctx.get(editorViewCtx).focus());
    return result;
  }, [get]);

  const runTableCommand = useCallback((command: 'deleteRow' | 'deleteColumn') => {
    const instance = get();
    if (!instance) return;
    instance.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      (command === 'deleteRow' ? deleteRow : deleteColumn)(view.state, view.dispatch);
      view.focus();
    });
  }, [get]);

  const markActive = (name: string) => {
    const instance = get();
    if (!instance || selectionVersion < 0) return false;
    return instance.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      const mark = view.state.schema.marks[name];
      if (!mark) return false;
      const { from, to, empty, $from } = view.state.selection;
      if (empty) return Boolean(mark.isInSet(view.state.storedMarks ?? $from.marks()));
      return view.state.doc.rangeHasMark(from, to, mark);
    });
  };

  const nodeActive = (name: string, attrs?: Record<string, unknown>) => {
    const instance = get();
    if (!instance || selectionVersion < 0) return false;
    return instance.action((ctx) => {
      const { $from } = ctx.get(editorViewCtx).state.selection;
      for (let depth = $from.depth; depth >= 0; depth -= 1) {
        const node = $from.node(depth);
        if (node.type.name === name && (!attrs || Object.entries(attrs).every(([key, expected]) => node.attrs[key] === expected))) return true;
      }
      return false;
    });
  };

  const button = (label: MessageKey, Icon: typeof IconBold, action: () => void, active = false) => (
      <IconAction
        key={label}
        label={t(label)}
        className="markdown-toolbar__button"
        data-active={active || undefined}
        variant={active ? 'filled' : 'subtle'}
        color={active ? 'accent' : 'gray'}
        onMouseDown={(event) => event.preventDefault()}
        onClick={action}
      ><Icon size={18} /></IconAction>
  );

  const inTable = nodeActive('table');

  return <div className="visual-markdown-editor" style={{ height }}>
    {pictureSelection && pictureWorkspaceId && <VaultPictureDialog workspaceId={pictureWorkspaceId} onClose={() => setPictureSelection(null)} onInsert={(picture, alt) => {
      editorInstance?.action(ctx => {
        const view = ctx.get(editorViewCtx);
        const image = view.state.schema.nodes.image!.create({ src: picture.path, alt });
        view.dispatch(view.state.tr.replaceWith(pictureSelection.from, pictureSelection.to, image).scrollIntoView());
        view.focus();
      });
      setPictureSelection(null);
    }} />}
    <div className="markdown-toolbar visual-markdown-editor__toolbar" role="toolbar" aria-label={t("Document formatting")}>
      <Group gap={4} wrap="nowrap">
        {pictureWorkspaceId && <IconAction label={t('Insert picture…')} onMouseDown={e => e.preventDefault()} onClick={() => editorInstance?.action(ctx => {
          const { from, to } = ctx.get(editorViewCtx).state.selection;
          setPictureSelection({ from, to });
        })}><IconPhoto size={18} /></IconAction>}
        {button('Undo', IconArrowBackUp, () => { run(undoCommand.key); })}
        {button('Redo', IconArrowForwardUp, () => { run(redoCommand.key); })}
        <span className="markdown-toolbar__divider" aria-hidden="true" />
        <Menu position="bottom-start" withinPortal>
          <Menu.Target>
            <IconAction label={t("Heading")} className="markdown-toolbar__button" variant="subtle" color="gray"><IconH1 size={18} /></IconAction>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item onClick={() => run(wrapInHeadingCommand.key, 1)}>{t("Heading 1")}</Menu.Item>
            <Menu.Item onClick={() => run(wrapInHeadingCommand.key, 2)}>{t("Heading 2")}</Menu.Item>
            <Menu.Item onClick={() => run(wrapInHeadingCommand.key, 3)}>{t("Heading 3")}</Menu.Item>
            <Menu.Item onClick={() => run(wrapInHeadingCommand.key, 0)}>{t("Paragraph")}</Menu.Item>
          </Menu.Dropdown>
        </Menu>
        {button('Bold', IconBold, () => { run(toggleStrongCommand.key); }, markActive('strong'))}
        {button('Italic', IconItalic, () => { run(toggleEmphasisCommand.key); }, markActive('emphasis'))}
        {button('Strikethrough', IconStrikethrough, () => { run(toggleStrikethroughCommand.key); }, markActive('strike_through'))}
        {button('Inline code', IconCode, () => { run(toggleInlineCodeCommand.key); }, markActive('inlineCode'))}
        {button('Link', IconLink, () => {
          const href = safeLink(window.prompt(t("Link address"), 'https://') ?? '');
          if (href) run(toggleLinkCommand.key, { href });
        }, markActive('link'))}
        <span className="markdown-toolbar__divider" aria-hidden="true" />
        {button('Bulleted list', IconList, () => { run(wrapInBulletListCommand.key); }, nodeActive('bullet_list'))}
        {button('Numbered list', IconListNumbers, () => { run(wrapInOrderedListCommand.key); }, nodeActive('ordered_list'))}
        {button('Checklist', IconChecklist, () => {
          const instance = get();
          if (!instance) return;
          if (!nodeActive('list_item')) run(wrapInBulletListCommand.key);
          instance.action(setCurrentListItemChecked);
        }, nodeActive('list_item', { checked: false }) || nodeActive('list_item', { checked: true }))}
        {button('Quote', IconBlockquote, () => { run(wrapInBlockquoteCommand.key); }, nodeActive('blockquote'))}
        {button('Code block', IconBraces, () => { run(createCodeBlockCommand.key); }, nodeActive('code_block'))}
        <span className="markdown-toolbar__divider" aria-hidden="true" />
        <Menu position="bottom-start" withinPortal>
          <Menu.Target>
            <IconAction label={t("Table")} className="markdown-toolbar__button" data-active={inTable || undefined} variant={inTable ? 'filled' : 'subtle'} color={inTable ? 'accent' : 'gray'}><IconTable size={18} /></IconAction>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<IconTable size={16} />} onClick={() => run(insertTableCommand.key, { row: 3, col: 3 })}>{t("Insert table")}</Menu.Item>
            <Menu.Divider />
            <Menu.Item disabled={!inTable} leftSection={<IconRowInsertTop size={16} />} onClick={() => run(addRowBeforeCommand.key)}>{t("Add row above")}</Menu.Item>
            <Menu.Item disabled={!inTable} leftSection={<IconRowInsertBottom size={16} />} onClick={() => run(addRowAfterCommand.key)}>{t("Add row below")}</Menu.Item>
            <Menu.Item disabled={!inTable} leftSection={<IconColumnInsertLeft size={16} />} onClick={() => run(addColBeforeCommand.key)}>{t("Add column left")}</Menu.Item>
            <Menu.Item disabled={!inTable} leftSection={<IconColumnInsertRight size={16} />} onClick={() => run(addColAfterCommand.key)}>{t("Add column right")}</Menu.Item>
            <Menu.Divider />
            <Menu.Item disabled={!inTable} color="red" leftSection={<IconRowRemove size={16} />} onClick={() => runTableCommand('deleteRow')}>{t("Delete row")}</Menu.Item>
            <Menu.Item disabled={!inTable} color="red" leftSection={<IconColumnRemove size={16} />} onClick={() => runTableCommand('deleteColumn')}>{t("Delete column")}</Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </Group>
    </div>
    <div className="visual-markdown-editor__surface">
      {loading && <div className="visual-markdown-editor__loading"><Loader size="sm" /></div>}
      {loadError && <Alert m="md" color="red" title={t("Document view could not open")}>{t("Use the Markdown view to edit this file without changing its source structure.")}</Alert>}
      <div ref={editorRoot} />
    </div>
  </div>;
}

export function VisualMarkdownEditor(props: VisualMarkdownEditorProps) {
  useLocalization();
  return <VisualMarkdownEditorContent {...props} />;
}
