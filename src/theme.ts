import { t } from './localization/translate';
import type { MessageKey } from './localization/messages';
import { createTheme, DEFAULT_THEME, defaultVariantColorsResolver, parseThemeColor, rem, virtualColor, type CSSVariablesResolver, type IndicatorProps, type MantineColorsTuple, type MantineTheme } from '@mantine/core';
import { contrastRatio, mixColors, readableColor } from './lib/colorContrast';

export type ThemePresetId = 'parrot' | 'ocean' | 'graphite';
export type AppearanceMode = 'light' | 'dark';

export interface AppearanceTokens {
  background: string;
  panel: string;
  panelStrong: string;
  shell: string;
  input: string;
  empty: string;
  text: string;
  subtitle: string;
  border: string;
  controlBorder: string;
  controlHover: string;
  focus: string;
  selection: string;
  accent: string;
  accentText: string;
  accentRgb: string;
  textRgb: string;
  surfaceRgb: string;
  shellRgb: string;
  shadowRgb: string;
  onAccent: string;
  chatUser: string;
  chatUserText: string;
  chatUserHover: string;
  chatUserDanger: string;
  chatAssistant: string;
  tableHead: string;
  panelShadow: string;
  workflowCanvasBorder: string;
  workflowGridLine: string;
  workflowConnector: string;
  workflowNodeBackground: string;
  workflowNodeText: string;
  workflowNodeSubtitle: string;
  workflowNodeBorder: string;
  workflowNodeShadow: string;
  workflowNodeSelectedBorder: string;
  workflowNodeSelectedShadow: string;
}

export interface ThemePreset {
  id: ThemePresetId;
  name: string;
  description: string;
  accent: MantineColorsTuple;
  darkPalette: MantineColorsTuple;
  light: AppearanceTokens;
  dark: AppearanceTokens;
}

const parrot: MantineColorsTuple = ['#effbf3', '#dff5e7', '#bce9ca', '#93daa9', '#6dbe8c', '#48a469', '#368655', '#286b44', '#1c5234', '#103c26'];
const midnight: MantineColorsTuple = ['#f4f5f7', '#e7e9ed', '#c9cdd5', '#a8adb8', '#6f7582', '#505662', '#363b45', '#242831', '#171a20', '#0d0f13'];
const parrotDark: MantineColorsTuple = ['#eefcf5', '#d9e8df', '#b8c9bf', '#92a89c', '#668073', '#445a4f', '#2c3a33', '#19251f', '#0d1712', '#050a07'];

const rgb = (hex: string) => [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16)).join(', ');
const translucent = (hex: string, alpha: number) => `rgba(${rgb(hex)}, ${alpha})`;

function controlSurfaces(background: string, surface: string, shell: string, text: string, accent: string) {
  return [background, surface, shell].flatMap((base) => [base, mixColors(text, base, .1), mixColors(accent, base, .18)]);
}

function tokens(accent: MantineColorsTuple, mode: AppearanceMode, green: boolean): AppearanceTokens {
  const dark = mode === 'dark';
  const background = dark ? (green ? '#050a07' : '#0d0f13') : (green ? '#f2f8f4' : '#f4f5f7');
  const surface = dark ? (green ? '#0d1712' : '#171a20') : '#ffffff';
  const shell = dark ? (green ? '#07100b' : '#11141a') : (green ? '#edf5ef' : '#eef0f4');
  const text = dark ? (green ? '#eefcf5' : '#f4f5f7') : (green ? '#19251f' : '#242831');
  const color = accent[dark ? 4 : 8];
  const onAccent = dark ? '#050a07' : '#ffffff';
  const subtitle = dark ? (green ? '#afc1b5' : '#b5bac5') : (green ? '#526359' : '#505662');
  const surfaces = controlSurfaces(background, surface, shell, text, color);
  const chatUserHover = mixColors(dark ? '#ffffff' : '#000000', color, .08);
  return {
    background, panel: translucent(surface, .94), panelStrong: surface, shell,
    input: dark ? translucent(text, .055) : '#ffffff', empty: surface, text,
    subtitle: readableColor(subtitle, surfaces, mode),
    controlBorder: readableColor(subtitle, surfaces, mode, 3.2),
    controlHover: mixColors(text, surface, .08),
    border: translucent(color, dark ? .22 : .25), focus: color, selection: translucent(color, .14),
    accent: color, accentText: readableColor(color, surfaces, mode), accentRgb: rgb(color), textRgb: rgb(text), surfaceRgb: rgb(surface), shellRgb: rgb(shell),
    shadowRgb: dark ? '0, 0, 0' : '36, 40, 49', onAccent,
    chatUser: color, chatUserText: onAccent, chatUserHover,
    chatUserDanger: readableColor(DEFAULT_THEME.colors.red[dark ? 9 : 1], [color, chatUserHover], dark ? 'light' : 'dark'),
    chatAssistant: dark ? translucent(text, .06) : '#ffffff',
    tableHead: translucent(text, .075), panelShadow: `0 24px 64px rgba(0, 0, 0, ${dark ? .48 : .08})`,
    workflowCanvasBorder: translucent(color, .3), workflowGridLine: translucent(color, .1),
    workflowConnector: color, workflowNodeBackground: dark ? `linear-gradient(180deg, ${accent[8]}, ${accent[9]})` : accent[0],
    workflowNodeText: dark ? '#ffffff' : text,
    workflowNodeSubtitle: readableColor(subtitle, dark ? [accent[8], accent[9]] : [accent[0]], mode),
    workflowNodeBorder: translucent(color, .55), workflowNodeShadow: '0 18px 34px rgba(0, 0, 0, .15)',
    workflowNodeSelectedBorder: color,
    workflowNodeSelectedShadow: `0 22px 42px rgba(0, 0, 0, .18), 0 0 0 2px ${translucent(color, .36)}`,
  };
}

function preset(id: ThemePresetId, name: string, description: MessageKey, accent: MantineColorsTuple): ThemePreset {
  const green = id === 'parrot';
  return { id, name, get description() { return t(description); }, accent, darkPalette: green ? parrotDark : midnight,
    light: tokens(accent, 'light', green), dark: tokens(accent, 'dark', green) };
}

export const themePresets = [
  preset('parrot', 'Parrot', 'Green accents and softly tinted surfaces.', parrot),
  preset('ocean', 'Ocean', 'Blue accents and cool surfaces.', DEFAULT_THEME.colors.blue),
  preset('graphite', 'Graphite', 'Subtle gray accents and neutral surfaces.', DEFAULT_THEME.colors.gray),
] as const satisfies readonly ThemePreset[];

export function isThemePresetId(value: unknown): value is ThemePresetId {
  return themePresets.some((entry) => entry.id === value);
}

export function getThemePreset(id: ThemePresetId): ThemePreset {
  return themePresets.find((entry) => entry.id === id) ?? themePresets[0];
}

export function createAppTheme(id: ThemePresetId) {
  const selected = getThemePreset(id);
  return createTheme({
    primaryColor: 'accent',
    primaryShade: { light: 8, dark: 4 },
    autoContrast: true,
    variantColorResolver: (input) => {
      const result = defaultVariantColorsResolver(input);
      const parsed = parseThemeColor({ color: input.color ?? input.theme.primaryColor, theme: input.theme });
      if (input.variant === 'filled' && parsed.isThemeColor && parsed.shade === undefined && input.autoContrast !== false) {
        return { ...result, color: `var(--op-${parsed.color}-on-filled)` };
      }
      return result;
    },
    fontFamily: 'Geist, system-ui, sans-serif',
    fontFamilyMonospace: 'Geist Mono, monospace',
    headings: { fontFamily: 'Libre Caslon Condensed, Georgia, serif', fontWeight: '700' },
    defaultRadius: 'md',
    cursorType: 'pointer',
    // The virtual alias lets Mantine choose contrasting filled-button text
    // separately for the light and dark primary shades.
    colors: { preset: selected.accent, accent: virtualColor({ name: 'accent', light: 'preset', dark: 'preset' }), parrot, midnight, dark: selected.darkPalette },
    spacing: { xs: rem(8), sm: rem(12), md: rem(16), lg: rem(24), xl: rem(32) },
    components: {
      Button: { defaultProps: { radius: 'md', variant: 'filled' } },
      ActionIcon: { defaultProps: { variant: 'filled' } },
      Badge: { defaultProps: { variant: 'filled' } },
      ThemeIcon: { defaultProps: { variant: 'filled' } },
      Paper: { defaultProps: { radius: 'lg' } },
      Checkbox: { defaultProps: { iconColor: 'var(--mantine-primary-color-contrast)' } },
      Radio: { defaultProps: { iconColor: 'var(--mantine-primary-color-contrast)' } },
      Indicator: { styles: (theme: MantineTheme, props: IndicatorProps) => {
        const parsed = parseThemeColor({ theme, color: props.color ?? theme.primaryColor });
        return parsed.isThemeColor && parsed.shade === undefined
          ? { indicator: { color: `var(--op-${parsed.color}-on-filled)` } } : {};
      } },
      Modal: { defaultProps: { centered: true, closeOnClickOutside: false, overlayProps: { backgroundOpacity: .72, blur: 6 } } },
    },
  });
}

export function appearanceVariables(value: AppearanceTokens): Record<string, string> {
  return Object.fromEntries(Object.entries(value).map(([key, color]) => [
    `--op-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`, color,
  ]));
}

export function createAppearanceResolver(id: ThemePresetId): CSSVariablesResolver {
  const selected = getThemePreset(id);
  const variables = (mode: AppearanceMode) => {
    const value = selected[mode];
    const dark = mode === 'dark';
    const surfaces = controlSurfaces(value.background, value.panelStrong, value.shell, value.text, value.accent);
    const palettes = { ...DEFAULT_THEME.colors, parrot, midnight, dark: selected.darkPalette, preset: selected.accent, accent: selected.accent };
    const colors = Object.fromEntries(Object.entries(palettes).flatMap(([name, palette]) => {
      // Filled colors also draw progress rings and chart bars; their silhouette
      // must remain visible independently of the contrasting label inside.
      const fill = readableColor(palette[dark ? 4 : 8], surfaces, mode, 3.1);
      const onFilled = contrastRatio('#ffffff', fill) > contrastRatio('#000000', fill) ? '#ffffff' : '#000000';
      const hover = mixColors(onFilled === '#ffffff' ? '#000000' : '#ffffff', fill, .08);
      const light = dark ? mixColors('#000000', palette[9], .5) : palette[1];
      const lightHover = dark ? mixColors('#000000', palette[9], .3) : palette[2];
      const normal = name === 'gray' || name === 'dark' || name === 'midnight' ? value.subtitle : readableColor(fill, surfaces, mode);
      const lightColor = readableColor(normal, [...surfaces, light, lightHover], mode);
      return [
        [`--mantine-color-${name}-text`, normal],
        [`--mantine-color-${name}-filled`, fill],
        [`--mantine-color-${name}-light-color`, lightColor],
        [`--mantine-color-${name}-outline`, normal],
        [`--mantine-color-${name}-filled-hover`, hover],
        [`--op-${name}-on-filled`, onFilled],
      ];
    }));
    return {
      ...appearanceVariables(value), ...colors,
      '--mantine-color-body': value.background,
      '--mantine-color-text': value.text,
      '--mantine-color-dimmed': value.subtitle,
      '--mantine-color-placeholder': value.subtitle,
      '--mantine-color-anchor': value.accentText,
      '--mantine-color-error': 'var(--mantine-color-red-text)',
      '--mantine-color-default': value.panelStrong,
      '--mantine-color-default-hover': value.controlHover,
      '--mantine-color-default-color': value.text,
      '--mantine-color-default-border': value.controlBorder,
      '--mantine-color-success': 'var(--mantine-color-teal-text)',
    };
  };
  return () => ({ variables: {}, light: variables('light'), dark: variables('dark') });
}

// Existing isolated component tests and consumers retain the default theme.
export const theme = createAppTheme('parrot');
