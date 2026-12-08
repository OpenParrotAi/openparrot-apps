import { parseNoteImage } from '../lib/pictures';
import { picturePlaceholder, hydratePictures } from '../lib/vaultPictureRendering';
import DOMPurify from 'dompurify';
import { Marked, marked } from 'marked';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { useEffect, useRef, useMemo, type MouseEvent } from 'react';
import { isExternalHttpLink, personalVaultLocation, personalVaultPath, workflowResultPath, type WorkflowResultPath } from '../lib/vaultLinks';

export interface MarkdownNavigationProps {
  pictureWorkspaceId?: string;
  onVaultLink?: (path: string) => void;
  onWorkflowResultLink?: (reference: WorkflowResultPath) => void;
  onExternalLink?: (url: string) => void;
}

interface MarkdownProps extends MarkdownNavigationProps {
  value: string;
  breaks?: boolean;
  wikiLinks?: boolean;
}

const escapeHtml = (value: string) => value
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;');

const wikiMarkdown = new Marked({ extensions: [{
  name: 'wikiLink',
  level: 'inline',
  start: (source) => source.indexOf('[['),
  tokenizer(source) {
    if (this.lexer.state.inLink || this.lexer.state.inRawBlock) return;
    const match = /^\[\[([^\r\n[\]]+)\]\]/.exec(source);
    if (match) return { type: 'wikiLink', raw: match[0], reference: match[1]!.trim() };
  },
  renderer({ raw, reference }) {
    const path = typeof reference === 'string' && !reference.includes('|') ? personalVaultPath(reference) : undefined;
    if (!path) return escapeHtml(raw);
    const { pathname, search } = personalVaultLocation(path);
    return `<a class="markdown-wiki-link" href="${pathname}?${escapeHtml(search)}" data-vault-path="${escapeHtml(path)}">${escapeHtml(reference)}</a>`;
  },
}] });

export function Markdown({ value, breaks = false, wikiLinks = false, onVaultLink, onWorkflowResultLink, onExternalLink, pictureWorkspaceId }: MarkdownProps) {
  const { language } = useLocalization();
  const root = useRef<HTMLDivElement>(null);
  // t() reads the active language; memoized link labels must follow language changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: link labels depend on the active language.
  const html = useMemo(() => {
    const renderer = new marked.Renderer();
    renderer.image = ({ href, text, title }) => picturePlaceholder({ src: href, alt: text, title: title ?? undefined });
    renderer.html = ({ text }) => text.replace(/<img\b[^>]*>/gi, html => {
      const image = parseNoteImage(html);
      return image ? picturePlaceholder(image) : '<span class="note-picture-placeholder">[Image]</span>';
    });
    if (onVaultLink || onWorkflowResultLink) {
      renderer.codespan = ({ text }) => {
        const result = workflowResultPath(text);
        if (result) return `<button type="button" class="markdown-vault-link" data-workflow-plan="${escapeHtml(result.planId)}" data-workflow-path="${escapeHtml(result.path)}" aria-label="${escapeHtml(t('Open workflow result'))}"><code>${escapeHtml(text)}</code></button>`;
        const path = personalVaultPath(text);
        if (!path) return `<code>${escapeHtml(text)}</code>`;
        return `<button type="button" class="markdown-vault-link" data-vault-path="${escapeHtml(path)}" aria-label="${escapeHtml(t('Open {path} in Personal Vault', { path }))}"><code>${escapeHtml(text)}</code></button>`;
      };
    }
    const parser = wikiLinks && onVaultLink ? wikiMarkdown : marked;
    return DOMPurify.sanitize(parser.parse(value, { async: false, breaks, renderer }));
  }, [breaks, language, onVaultLink, onWorkflowResultLink, value, wikiLinks]);

  useEffect(() => {
    if (root.current && pictureWorkspaceId) return hydratePictures(root.current, pictureWorkspaceId);
  }, [html, pictureWorkspaceId]);

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    const element = event.target instanceof Element ? event.target : undefined;
    const vaultElement = element?.closest<HTMLElement>('[data-vault-path]');
    const workflowElement = element?.closest<HTMLElement>('[data-workflow-plan]');
    const anchor = element?.closest<HTMLAnchorElement>('a[href]');
    const workflow = workflowElement ? { planId: workflowElement.dataset.workflowPlan ?? '', path: workflowElement.dataset.workflowPath ?? '' } : (anchor ? workflowResultPath(anchor.getAttribute('href') ?? '') : undefined);
    if (workflow?.planId && workflow.path && onWorkflowResultLink) {
      event.preventDefault();
      onWorkflowResultLink(workflow);
      return;
    }
    const path = vaultElement?.dataset.vaultPath ?? (anchor ? personalVaultPath(anchor.getAttribute('href') ?? '') : undefined);
    if (path && onVaultLink) {
      event.preventDefault();
      onVaultLink(path);
      return;
    }
    if (!anchor || !onExternalLink) return;
    const href = anchor.getAttribute('href') ?? '';
    if (!isExternalHttpLink(href)) return;
    event.preventDefault();
    onExternalLink(href);
  };

  return <div ref={root} className="markdown-body" onClick={handleClick} dangerouslySetInnerHTML={{ __html: html }}/>;
}
