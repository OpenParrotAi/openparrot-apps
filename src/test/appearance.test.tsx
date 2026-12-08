import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DEFAULT_THEME, mergeMantineTheme, useComputedColorScheme, useMantineColorScheme } from '@mantine/core';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppearanceProvider, THEME_PRESET_STORAGE_KEY } from '../components/AppearanceProvider';
import { AppearanceSettings } from '../components/AppearanceSettings';
import { MarkdownEditor } from '../components/MarkdownEditor';
import { createAppTheme, createAppearanceResolver, themePresets } from '../theme';
import { contrastRatio, mixColors, readableColor } from '../lib/colorContrast';

const MODE_KEY = 'mantine-color-scheme-value';

function Probe() {
  const mode = useComputedColorScheme('dark', { getInitialValueInEffect: false });
  const { colorScheme } = useMantineColorScheme();
  return <output aria-label="Resolved appearance">{colorScheme}:{mode}</output>;
}

function Draft() {
  const [value, setValue] = useState('An unsaved chat or document draft');
  return <MarkdownEditor value={value} onChange={setValue} mode="edit" onModeChange={() => undefined} editorLabel="Draft" />;
}

const settings = (draft = false) => <AppearanceProvider><AppearanceSettings /><Probe />{draft && <Draft />}</AppearanceProvider>;

beforeEach(() => { localStorage.clear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });

describe('appearance selection', () => {
  it('defaults to Parrot and Dark, updates both independently, and resets them', () => {
    render(settings());
    expect(screen.getByRole('radio', { name: 'Parrot' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText('Resolved appearance')).toHaveTextContent('dark:dark');
    fireEvent.click(screen.getByRole('radio', { name: 'Ocean' }));
    expect(document.documentElement).toHaveAttribute('data-op-theme', 'ocean');
    expect(localStorage.getItem(THEME_PRESET_STORAGE_KEY)).toBe('ocean');
    expect(screen.getByLabelText('Resolved appearance')).toHaveTextContent('dark:dark');
    fireEvent.click(screen.getByRole('radio', { name: 'Light' }));
    expect(document.documentElement).toHaveAttribute('data-mantine-color-scheme', 'light');
    expect(localStorage.getItem(MODE_KEY)).toBe('light');
    expect(screen.getByRole('radio', { name: 'Ocean' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Reset appearance' }));
    expect(localStorage.getItem(THEME_PRESET_STORAGE_KEY)).toBe('parrot');
    expect(localStorage.getItem(MODE_KEY)).toBe('dark');
    expect(document.documentElement).toHaveAttribute('data-op-theme', 'parrot');
    expect(document.documentElement).toHaveAttribute('data-mantine-color-scheme', 'dark');
  });

  it('restores a persisted selection on a new mount, without authentication or a backend', () => {
    const view = render(settings());
    fireEvent.click(screen.getByRole('radio', { name: 'Graphite' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Light' }));
    view.unmount();
    render(settings());
    expect(screen.getByRole('radio', { name: 'Graphite' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText('Resolved appearance')).toHaveTextContent('light:light');
  });

  it.each(['unknown', 'null', '{"id":"ocean"}', '<style>body{display:none}</style>'])('rejects the stored preset %s', (value) => {
    localStorage.setItem(THEME_PRESET_STORAGE_KEY, value);
    localStorage.setItem(MODE_KEY, value);
    render(settings());
    expect(screen.getByRole('radio', { name: 'Parrot' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText('Resolved appearance')).toHaveTextContent('dark:dark');
  });

  it('keeps selections and reset usable when reading or writing storage fails', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('Unavailable'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Unavailable'); });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    render(settings());
    fireEvent.click(screen.getByRole('radio', { name: 'Ocean' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Light' }));
    expect(screen.getByRole('radio', { name: 'Ocean' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText('Resolved appearance')).toHaveTextContent('light:light');
    fireEvent.click(screen.getByRole('button', { name: 'Reset appearance' }));
    expect(screen.getByRole('radio', { name: 'Parrot' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText('Resolved appearance')).toHaveTextContent('dark:dark');
  });

  it('allows keyboard selection with arrow keys', () => {
    render(settings());
    const parrot = screen.getByRole('radio', { name: 'Parrot' });
    parrot.focus();
    fireEvent.keyDown(parrot, { key: 'ArrowRight', code: 'ArrowRight' });
    const ocean = screen.getByRole('radio', { name: 'Ocean' });
    expect(ocean).toHaveFocus();
    expect(ocean).toHaveAttribute('aria-checked', 'true');
  });

  it('handles preset changes from another window, including invalid values and removal', () => {
    render(settings());
    for (const [value, expected] of [['ocean', 'Ocean'], ['invalid', 'Parrot'], ['graphite', 'Graphite'], [null, 'Parrot']] as const) {
      act(() => window.dispatchEvent(new StorageEvent('storage', { key: THEME_PRESET_STORAGE_KEY, newValue: value, storageArea: localStorage })));
      expect(screen.getByRole('radio', { name: expected })).toHaveAttribute('aria-checked', 'true');
    }
  });

  it('follows live system changes only while System is selected', () => {
    let dark = false;
    const listeners = new Set<(event: MediaQueryListEvent) => void>();
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      get matches() { return query === '(prefers-color-scheme: dark)' && dark; },
      media: query, onchange: null,
      addEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
        if (query === '(prefers-color-scheme: dark)') listeners.add(listener as (event: MediaQueryListEvent) => void);
      },
      removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => listeners.delete(listener as (event: MediaQueryListEvent) => void),
      addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => true,
    } as MediaQueryList));
    const change = (next: boolean) => act(() => {
      dark = next;
      listeners.forEach((listener) => listener({ matches: dark } as MediaQueryListEvent));
    });
    render(settings());
    fireEvent.click(screen.getByRole('radio', { name: 'System' }));
    expect(localStorage.getItem(MODE_KEY)).toBe('auto');
    expect(screen.getByLabelText('Resolved appearance')).toHaveTextContent('auto:light');
    change(true);
    expect(screen.getByLabelText('Resolved appearance')).toHaveTextContent('auto:dark');
    expect(document.documentElement).toHaveAttribute('data-mantine-color-scheme', 'dark');
    fireEvent.click(screen.getByRole('radio', { name: 'Light' }));
    change(false); change(true);
    expect(screen.getByLabelText('Resolved appearance')).toHaveTextContent('light:light');
    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    change(false);
    expect(screen.getByLabelText('Resolved appearance')).toHaveTextContent('dark:dark');
  });

  it('updates editor brightness without remounting or discarding unsaved edits and selection', async () => {
    render(settings(true));
    const element = await screen.findByRole('textbox', { name: 'Draft' });
    const editor = EditorView.findFromDOM(element)!;
    act(() => editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: 'Unsaved changes' }, selection: { anchor: 7 } }));
    fireEvent.click(screen.getByRole('radio', { name: 'Ocean' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Light' }));
    await waitFor(() => expect(element.closest('.cm-theme-light')).not.toBeNull());
    expect(EditorView.findFromDOM(element)).toBe(editor);
    expect(editor.state.doc.toString()).toBe('Unsaved changes');
    expect(editor.state.selection.main.anchor).toBe(7);
    expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(element);
  });
});

function luminance(hex: string) {
  const channels = [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16) / 255)
    .map((channel) => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4);
  return channels[0]! * .2126 + channels[1]! * .7152 + channels[2]! * .0722;
}
function contrast(a: string, b: string) {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0]! + .05) / (values[1]! + .05);
}

describe('preset readability', () => {
  for (const preset of themePresets) {
    it.each(['light', 'dark'] as const)(`${preset.name} %s provides readable text, links and chat colors`, (mode) => {
      const value = preset[mode];
      for (const foreground of [value.text, value.subtitle, value.accent]) {
        expect(contrast(foreground, value.background)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(foreground, value.panelStrong)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(value.chatUserText, value.chatUser)).toBeGreaterThanOrEqual(4.5);
      const resolver = createAppearanceResolver(preset.id);
      const variables = resolver({} as Parameters<typeof resolver>[0]);
      expect(variables[mode]['--op-chat-user']).toBe(value.chatUser);
      expect(createAppTheme(preset.id).colors?.preset).toEqual(preset.accent);
    });

    it.each(['light', 'dark'] as const)(`${preset.name} %s keeps controls readable on composite surfaces and hover`, (mode) => {
      const value = preset[mode];
      const resolver = createAppearanceResolver(preset.id);
      const variables = resolver({} as Parameters<typeof resolver>[0])[mode];
      const surfaces = [value.background, value.panelStrong, value.shell, value.controlHover,
        mixColors(value.text, value.panelStrong, .1), mixColors(value.accent, value.panelStrong, .18)];
      for (const background of surfaces) {
        expect(contrast(value.text, background)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(value.subtitle, background)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(value.accentText, background)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(value.controlBorder, background)).toBeGreaterThanOrEqual(3);
        expect(contrast(value.focus, background)).toBeGreaterThanOrEqual(3);
      }
      for (const background of [value.chatUser, value.chatUserHover]) {
        expect(contrast(value.chatUserText, background)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(value.chatUserDanger, background)).toBeGreaterThanOrEqual(4.5);
      }
      expect(variables['--mantine-color-placeholder']).toBe(value.subtitle);
      expect(variables['--mantine-color-default-border']).toBe(value.controlBorder);
      for (const [name, palette] of Object.entries({ ...DEFAULT_THEME.colors, dark: preset.darkPalette, parrot: themePresets[0].accent, accent: preset.accent })) {
        const fill = variables[`--mantine-color-${name}-filled`]!;
        const light = mode === 'dark' ? mixColors('#000000', palette[9], .5) : palette[1];
        const lightHover = mode === 'dark' ? mixColors('#000000', palette[9], .3) : palette[2];
        for (const background of [...surfaces, light, lightHover]) {
          expect(contrast(variables[`--mantine-color-${name}-light-color`]!, background), `${name} light text on ${background}`).toBeGreaterThanOrEqual(4.5);
        }
        for (const background of surfaces) {
          expect(contrast(variables[`--mantine-color-${name}-text`]!, background), `${name} text on ${background}`).toBeGreaterThanOrEqual(4.5);
          expect(contrast(fill, background), `${name} chart/progress color on ${background}`).toBeGreaterThanOrEqual(3);
        }
        for (const background of [fill, variables[`--mantine-color-${name}-filled-hover`]!]) {
          expect(contrast(variables[`--op-${name}-on-filled`]!, background), `${name} filled text on ${background}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      for (const background of mode === 'dark' ? [preset.accent[8], preset.accent[9]] : [preset.accent[0]]) {
        expect(contrast(value.workflowNodeText, background)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(value.workflowNodeSubtitle, background)).toBeGreaterThanOrEqual(4.5);
      }
    });
  }

  it('uses mode-dependent foregrounds for filled semantic buttons and badges', () => {
    const theme = mergeMantineTheme(DEFAULT_THEME, createAppTheme('parrot'));
    for (const color of ['accent', 'red', 'teal', 'orange', 'gray']) {
      expect(theme.variantColorResolver({ theme, color, variant: 'filled' }).color).toBe(`var(--op-${color}-on-filled)`);
    }
    expect(theme.variantColorResolver({ theme, color: 'red', variant: 'filled', autoContrast: false }).color).toBe('var(--mantine-color-white)');
  });

  it('measures known ratios and adjusts only colors below the target', () => {
    expect(contrastRatio('#ffffff', '#000000')).toBe(21);
    expect(contrastRatio('#1c5234', '#1c5234')).toBe(1);
    expect(mixColors('#ffffff', '#000000', .5)).toBe('#808080');
    expect(readableColor('#1c5234', ['#ffffff'], 'light')).toBe('#1c5234');
    const corrected = readableColor('#ff922b', ['#ffffff', '#f4f5f7'], 'light');
    expect(contrast(corrected, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrast(corrected, '#f4f5f7')).toBeGreaterThanOrEqual(4.5);
  });
});
