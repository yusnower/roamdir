import { mix, luminance, withAlpha } from '@/lib/color';
import type {
  CodeTheme,
  TerminalTokens,
  ThemeType,
  TokenColorRule,
  UiPalette,
  UiTheme,
} from './types';

/**
 * The parser of a VS Code colour theme.
 *
 * A theme file is JSON with comments and trailing commas, and it may include
 * another theme, which is how VS Code builds its own themes. The parser
 * resolves both and derives the colours the app needs: the palette of the
 * window, the surfaces of the code view, the colours of the terminal and the
 * scope rules of the syntax highlighting.
 *
 * The scope rules are copied verbatim, so the colours of the code are the
 * colours of the theme and not an approximation of them.
 */

/** The colours VS Code falls back to when a theme does not name them. */
const DEFAULT_COLORS: Record<ThemeType, Record<string, string>> = {
  dark: {
    foreground: '#CCCCCC',
    descriptionForeground: '#9D9D9D',
    'editor.background': '#1E1E1E',
    'editor.foreground': '#D4D4D4',
    'sideBar.background': '#252526',
    'sideBar.foreground': '#CCCCCC',
    'panel.background': '#252526',
    focusBorder: '#007FD4',
    'list.hoverBackground': '#2A2D2E',
    'list.activeSelectionBackground': '#04395E',
    'editorGroupHeader.tabsBorder': '#252526',
    'editorLineNumber.foreground': '#6E7681',
    'diffEditor.insertedTextBackground': 'rgba(155,185,85,0.2)',
    'diffEditor.removedTextBackground': 'rgba(255,0,0,0.2)',
    'diffEditor.insertedLineBackground': 'rgba(155,185,85,0.2)',
    'diffEditor.removedLineBackground': 'rgba(255,0,0,0.2)',
    'diffEditor.diagonalFill': 'rgba(121,192,255,0.2)',
  },
  light: {
    foreground: '#333333',
    descriptionForeground: '#717171',
    'editor.background': '#FFFFFF',
    'editor.foreground': '#000000',
    'sideBar.background': '#F3F3F3',
    'sideBar.foreground': '#333333',
    'panel.background': '#F3F3F3',
    focusBorder: '#005FB8',
    'list.hoverBackground': '#E8E8E8',
    'list.activeSelectionBackground': '#E4E6F1',
    'editorGroupHeader.tabsBorder': '#E8E8E8',
    'editorLineNumber.foreground': '#237893',
    'diffEditor.insertedTextBackground': 'rgba(155,185,85,0.2)',
    'diffEditor.removedTextBackground': 'rgba(255,0,0,0.2)',
    'diffEditor.insertedLineBackground': 'rgba(155,185,85,0.2)',
    'diffEditor.removedLineBackground': 'rgba(255,0,0,0.2)',
    'diffEditor.diagonalFill': 'rgba(121,192,255,0.2)',
  },
};

/** A theme file, as far as the app is concerned. */
export interface RawTheme {
  name?: string;
  include?: string;
  colors: Record<string, string>;
  tokenColors: TokenColorRule[];
}

/**
 * Read JSON with comments and trailing commas.
 *
 * The theme files of VS Code are JSONC; a theme of the community may be
 * plain JSON, which the same reader handles.
 */
export function parseJsonc(text: string): unknown {
  const withoutComments = text.replace(
    /\\"|"(?:\\"|[^"])*"|(\/\/.*|\/\*[\s\S]*?\*\/)/g,
    (match, comment: string | undefined) => (comment ? '' : match),
  );
  return JSON.parse(withoutComments.replace(/,(\s*[}\]])/g, '$1'));
}

/** The first colour of a theme that matches one of the candidates. */
function pick(colors: Record<string, string>, candidates: string[], fallback: string): string {
  for (const candidate of candidates) {
    const value = colors[candidate];
    if (typeof value === 'string') return value;
  }
  return fallback;
}

/** Hex colours with an alpha channel are not supported by the app. */
function solid(value: string | undefined, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  if (value.startsWith('#')) {
    if (value.length === 9) return `#${value.slice(1, 7)}`;
    if (value.length === 5) {
      return `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}`;
    }
    return value;
  }
  return fallback;
}

/** Whether a theme is meant for a dark or a light surface. */
export function themeType(colors: Record<string, string>): ThemeType {
  const background = colors['editor.background'] ?? colors['sideBar.background'];
  if (!background) return 'dark';
  return luminance(solid(background, '#1E1E1E')) > 0.5 ? 'light' : 'dark';
}

/** The surfaces of the code view and of the diff. */
function buildViewer(colors: Record<string, string>) {
  const bg = solid(pick(colors, ['editor.background'], '#ffffff'), '#ffffff');
  const text = solid(pick(colors, ['editor.foreground'], '#cccccc'), '#cccccc');
  const surface = solid(pick(colors, ['sideBar.background', 'panel.background'], bg), bg);
  const border = solid(
    pick(colors, ['sideBar.border', 'panel.border', 'editorGroupHeader.tabsBorder'], '#30363d'),
    '#30363d',
  );
  const dimmed = solid(
    pick(colors, ['descriptionForeground', 'editorLineNumber.foreground'], '#6e7681'),
    '#6e7681',
  );
  const lineNumber = solid(pick(colors, ['editorLineNumber.foreground'], dimmed), dimmed);
  const hover = solid(
    pick(colors, ['list.hoverBackground'], mix(surface, text, 0.08)),
    mix(surface, text, 0.08),
  );
  const selection = solid(
    pick(
      colors,
      ['editor.inactiveSelectionBackground', 'list.activeSelectionBackground'],
      withAlpha('#339af0', 0.3),
    ),
    withAlpha('#339af0', 0.3),
  );
  const addBg = solid(
    pick(colors, ['diffEditor.insertedLineBackground'], null as unknown as string),
    'rgba(46, 160, 67, 0.22)',
  );
  const delBg = solid(
    pick(colors, ['diffEditor.removedLineBackground'], null as unknown as string),
    'rgba(248, 81, 73, 0.22)',
  );
  const hunkBg = solid(
    pick(colors, ['diffEditor.diagonalFill'], null as unknown as string),
    'rgba(56, 139, 253, 0.18)',
  );
  const addText = solid(
    pick(colors, ['diffEditor.insertedTextForeground'], null as unknown as string),
    '#aff5b4',
  );
  const delText = solid(
    pick(colors, ['diffEditor.removedTextForeground'], null as unknown as string),
    '#ffdcd7',
  );
  const hunkText = solid(
    pick(colors, ['diffEditor.overviewRulerForeground'], null as unknown as string),
    '#a5d6ff',
  );
  return {
    bg,
    surface,
    text,
    dimmed,
    lineNumber,
    border,
    hover,
    selection,
    addBg,
    delBg,
    hunkBg,
    addText,
    delText,
    hunkText,
  };
}

/** The colours of the integrated terminal. */
function buildTerminal(colors: Record<string, string>): TerminalTokens {
  const background = solid(
    pick(colors, ['terminal.background', 'editor.background'], null as unknown as string),
    '',
  );
  const foreground = solid(
    pick(colors, ['terminal.foreground', 'editor.foreground'], null as unknown as string),
    '',
  );
  const ansi = (name: string, fallback: string) => solid(colors[`terminal.ansi${name}`], fallback);
  return {
    background: background || null,
    foreground: foreground || null,
    cursor:
      solid(pick(colors, ['terminalCursor.foreground'], null as unknown as string), foreground) ||
      null,
    selectionBackground:
      solid(
        pick(
          colors,
          ['terminal.selectionBackground', 'editor.selectionBackground'],
          null as unknown as string,
        ),
        '',
      ) || null,
    black: ansi('Black', '#000000'),
    red: ansi('Red', '#cd3131'),
    green: ansi('Green', '#0dbc79'),
    yellow: ansi('Yellow', '#e5e510'),
    blue: ansi('Blue', '#2472c8'),
    magenta: ansi('Magenta', '#bc3fbc'),
    cyan: ansi('Cyan', '#11a8cd'),
    white: ansi('White', '#e5e5e5'),
    brightBlack: ansi('BrightBlack', '#666666'),
    brightRed: ansi('BrightRed', '#f14c4c'),
    brightGreen: ansi('BrightGreen', '#23d18b'),
    brightYellow: ansi('BrightYellow', '#f5f543'),
    brightBlue: ansi('BrightBlue', '#3b8eea'),
    brightMagenta: ansi('BrightMagenta', '#d670d6'),
    brightCyan: ansi('BrightCyan', '#29b8db'),
    brightWhite: ansi('BrightWhite', '#ffffff'),
  };
}

/**
 * The colours of the window chrome.
 *
 * VS Code names its surfaces after the parts of its workbench; the mapping
 * below puts them on the parts of RoamDir.
 */
function buildPalette(colors: Record<string, string>): UiPalette {
  const body = solid(pick(colors, ['editor.background'], '#ffffff'), '#ffffff');
  const surface = solid(pick(colors, ['sideBar.background', 'panel.background'], body), body);
  const text = solid(pick(colors, ['foreground', 'editor.foreground'], '#cccccc'), '#cccccc');
  const dimmed = solid(pick(colors, ['descriptionForeground'], text), text);
  const border = solid(
    pick(
      colors,
      ['sideBar.border', 'panel.border', 'editorGroupHeader.tabsBorder'],
      mix(body, text, 0.18),
    ),
    mix(body, text, 0.18),
  );
  const hover = solid(
    pick(colors, ['list.hoverBackground'], mix(body, text, 0.07)),
    mix(body, text, 0.07),
  );
  const selection = solid(
    pick(
      colors,
      ['list.activeSelectionBackground', 'editor.inactiveSelectionBackground'],
      mix(body, text, 0.12),
    ),
    mix(body, text, 0.12),
  );
  const accent = solid(
    pick(colors, ['focusBorder', 'activityBar.activeBorder', 'button.background'], '#339af0'),
    '#339af0',
  );
  return { body, surface, text, dimmed, border, hover, selection, accent };
}

/**
 * The light variant of a theme that only ships a dark one.
 *
 * The surfaces are lifted towards white and the text is pulled towards black,
 * so the theme keeps its character without losing contrast.
 */
export function deriveLight(palette: UiPalette): UiPalette {
  const text = mix(palette.text, '#000000', 0.78);
  return {
    body: mix(palette.body, '#ffffff', 0.93),
    surface: mix(palette.surface, '#ffffff', 0.86),
    text,
    dimmed: mix(text, '#ffffff', 0.42),
    border: mix(palette.border, '#ffffff', 0.6),
    hover: mix(palette.body, '#ffffff', 0.86),
    selection: withAlpha(palette.accent, 0.16),
    accent: palette.accent,
  };
}

/** The dark counterpart of a theme that only ships a light one. */
export function deriveDark(palette: UiPalette): UiPalette {
  const text = mix(palette.text, '#ffffff', 0.82);
  return {
    body: mix(palette.body, '#000000', 0.82),
    surface: mix(palette.surface, '#000000', 0.78),
    text,
    dimmed: mix(text, '#000000', 0.4),
    border: mix(palette.border, '#000000', 0.55),
    hover: mix(palette.body, '#ffffff', 0.07),
    selection: withAlpha(palette.accent, 0.28),
    accent: palette.accent,
  };
}

/** A theme of the app, ready to be used. */
export interface ParsedTheme {
  id: string;
  name: string;
  /** The file the theme was read from. */
  file: string;
  /** `shipped` or `user`. */
  kind: string;
  type: ThemeType;
  /** The palette of the theme itself, in the scheme it is made for. */
  own: UiPalette;
  ui: UiTheme;
  code: CodeTheme;
}

/**
 * Read a theme and the themes it includes.
 *
 * The include is resolved the way VS Code resolves it: the included theme
 * comes first and the theme that includes it overrides it. A file that
 * includes itself does not loop.
 */
export async function readTheme(
  fileName: string,
  read: (fileName: string) => Promise<string | null>,
  seen: Set<string> = new Set(),
): Promise<RawTheme> {
  const own: RawTheme = { colors: {}, tokenColors: [] };
  if (seen.has(fileName)) return own;
  seen.add(fileName);
  const content = await read(fileName);
  if (!content) return own;
  let parsed: Record<string, unknown>;
  try {
    parsed = (parseJsonc(content) ?? {}) as Record<string, unknown>;
  } catch {
    return own;
  }
  if (typeof parsed.name === 'string') own.name = parsed.name;
  if (typeof parsed.include === 'string') own.include = parsed.include;
  own.colors = (parsed.colors ?? {}) as Record<string, string>;
  own.tokenColors = (parsed.tokenColors ?? []) as TokenColorRule[];

  if (!own.include) return own;

  const base = await readTheme(own.include.replace(/^\.\//, ''), read, seen);
  return {
    name: own.name ?? base.name,
    include: own.include,
    colors: { ...base.colors, ...own.colors },
    tokenColors: [...base.tokenColors, ...own.tokenColors],
  };
}

/**
 * Turn a theme file into the themes of the app.
 *
 * The window and the code view get their own theme: they read the same file,
 * but a window may be forced into the scheme the theme does not have.
 */
export function deriveTheme(
  id: string,
  name: string,
  raw: RawTheme,
  file = '',
  kind = 'shipped',
): ParsedTheme {
  const type = themeType(raw.colors);
  const own = raw.colors;
  const colors = { ...DEFAULT_COLORS[type], ...own };

  // A theme that only sets the editor colours still has a workbench colour.
  // On a dark surface the two are the same, so the editor foreground is used;
  // on a light surface the workbench keeps its softer default.
  if (!own.foreground && type === 'dark' && own['editor.foreground']) {
    colors.foreground = own['editor.foreground'];
  }
  if (!own.descriptionForeground) {
    colors.descriptionForeground = mix(colors.foreground, colors['editor.background'], 0.42);
  }

  const palette = buildPalette(colors);
  const viewer = buildViewer(colors);
  const terminal = buildTerminal(colors);

  return {
    id,
    name,
    file,
    kind,
    type,
    own: palette,
    ui: {
      id,
      name,
      type,
      accent: palette.accent,
      palette: {
        dark: type === 'dark' ? palette : deriveDark(palette),
        light: type === 'light' ? palette : deriveLight(palette),
      },
    },
    code: {
      id,
      name,
      type,
      viewer,
      terminal,
      tokenColors: raw.tokenColors,
    },
  };
}

/**
 * The themes that belong to each other.
 *
 * VS Code ships its themes in pairs — a light one and a dark one of the same
 * family. When the window is forced into the scheme a theme does not have,
 * the palette of its pair is the one that fits.
 */
const PAIRS: Record<string, string> = {
  'dark-plus': 'light-plus',
  'light-plus': 'dark-plus',
  'dark-modern': 'light-modern',
  'light-modern': 'dark-modern',
};

/**
 * The theme of the other scheme.
 *
 * VS Code ships its themes in pairs — a light one and a dark one of the same
 * family — so a theme has a partner the window can switch to. A theme of the
 * user has no family; the default theme of the other scheme is the closest
 * thing.
 */
export function partnerThemeId(id: string | null | undefined, type: ThemeType): string {
  const partner = id ? PAIRS[id] : undefined;
  if (partner) return partner;
  return type === 'dark' ? 'light-modern' : 'dark-modern';
}

/**
 * Read a theme file and turn it into the themes of the app.
 */
export async function loadTheme(
  id: string,
  name: string,
  fileName: string,
  kind: string,
  read: (fileName: string) => Promise<string | null>,
): Promise<ParsedTheme> {
  const raw = await readTheme(fileName, read);
  return deriveTheme(id, raw.name ?? name, raw, fileName, kind);
}
