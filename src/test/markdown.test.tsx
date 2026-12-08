import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Markdown } from '../components/Markdown';
import { getLocalization, setLocalization } from '../localization/store';

afterEach(() => { cleanup(); setLocalization({ ...getLocalization(), language: 'en' }); });

describe('Markdown', () => {
  it('updates generated link labels on language changes while preserving safe navigation', () => {
    const onVaultLink = vi.fn();
    const onWorkflowResultLink = vi.fn();
    render(<Markdown value={'`inbox/inline.md` and `workflow://plan-1/nodes/writer/outputs/final.md`'} onVaultLink={onVaultLink} onWorkflowResultLink={onWorkflowResultLink} />);
    act(() => setLocalization({ ...getLocalization(), language: 'de' }));
    fireEvent.click(screen.getByRole('button', { name: 'inbox/inline.md im Personal Vault öffnen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Workflow-Ergebnis öffnen' }));
    expect(onVaultLink).toHaveBeenCalledExactlyOnceWith('inbox/inline.md');
    expect(onWorkflowResultLink).toHaveBeenCalledExactlyOnceWith({ planId: 'plan-1', path: 'nodes/writer/final.md' });
  });

  it('renders formatting and removes executable markup', () => {
    const { container } = render(<Markdown value={'**Safe** <img src=x onerror="alert(1)"> <script>alert(2)</script>'} />);
    expect(screen.getByText('Safe')).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
  });

  it('opens relative links and inline-code paths through the personal vault handler', () => {
    const onVaultLink = vi.fn();
    render(<Markdown value={'[Linked note](inbox/linked.md) and `inbox/inline.md`'} onVaultLink={onVaultLink} />);
    fireEvent.click(screen.getByRole('link', { name: 'Linked note' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open inbox/inline.md in Personal Vault' }));
    expect(onVaultLink).toHaveBeenNthCalledWith(1, 'inbox/linked.md');
    expect(onVaultLink).toHaveBeenNthCalledWith(2, 'inbox/inline.md');
  });

  it('opens only safe HTTP(S) links through the external handler', () => {
    const onExternalLink = vi.fn();
    render(<Markdown value={'[Website](https://openparrot.ai) [Unsafe](javascript:alert(1))'} onExternalLink={onExternalLink} />);
    fireEvent.click(screen.getByRole('link', { name: 'Website' }));
    expect(onExternalLink).toHaveBeenCalledWith('https://openparrot.ai');
    expect(onExternalLink).toHaveBeenCalledTimes(1);
  });

  it('renders chat wiki links as navigable Vault paths alongside ordinary Markdown', () => {
    const onVaultLink = vi.fn();
    const onExternalLink = vi.fn();
    const path = 'user-stories/github-pull-request-security-build-workflow-template.md';
    render(<Markdown value={`Saved at [[${path}]]. [Website](https://openparrot.ai)`} wikiLinks onVaultLink={onVaultLink} onExternalLink={onExternalLink} />);
    const link = screen.getByRole('link', { name: path });
    expect(link).toHaveAttribute('href', `/vault?vaultPath=${encodeURIComponent(path)}`);
    fireEvent.click(link);
    fireEvent.click(screen.getByRole('link', { name: 'Website' }));
    expect(onVaultLink).toHaveBeenCalledExactlyOnceWith(path);
    expect(onExternalLink).toHaveBeenCalledExactlyOnceWith('https://openparrot.ai');
  });

  it('keeps wiki syntax literal for unsafe destinations and code', () => {
    const value = '[[../secret.md]] [[https://example.com/file.md]] [[/absolute.md]] `[[inbox/code.md]]`\n\n```md\n[[inbox/fenced.md]]\n```';
    const { container } = render(<Markdown value={value} wikiLinks onVaultLink={vi.fn()} />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    for (const reference of ['../secret.md', 'https://example.com/file.md', '/absolute.md', 'inbox/code.md', 'inbox/fenced.md']) {
      expect(container).toHaveTextContent(`[[${reference}]]`);
    }
  });

  it('opens workflow references through the result handler before personal-vault handling', () => {
    const onWorkflowResultLink = vi.fn();
    render(<Markdown value={'`workflow://plan-1/nodes/writer/outputs/final.md`'} onWorkflowResultLink={onWorkflowResultLink} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open workflow result' }));
    expect(onWorkflowResultLink).toHaveBeenCalledWith({ planId: 'plan-1', path: 'nodes/writer/final.md' });
  });
});
