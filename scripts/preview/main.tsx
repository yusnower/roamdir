/**
 * A preview of the code view.
 *
 * The page mounts the real source view with the real theme and the real
 * grammars, so the colours of the tokens are the colours of the theme. It
 * exists to look at the code view without the window of the app.
 *
 * Usage:
 *   vite build --config scripts/preview/vite.config.ts
 *   python3 -m http.server --directory scripts/preview/dist 8899
 */
import { createRoot } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { FileViewer } from '@/features/files/FileViewer';
import { applyCodeTheme } from '@/themes/apply';
import { loadTheme, type ParsedTheme } from '@/themes/parse';
import { setThemes } from '@/themes';
import { useAppStore } from '@/stores/app-store';
import { codeFontSizePx, codeLineHeight, diffLineHeight } from '@/lib/fonts';
import type { FilePreview } from '@/lib/types';
import '@/styles/global.css';

/** The themes that can be looked at. */
const THEMES: Record<string, { id: string; name: string; file: string }> = {
  'dark-plus': { id: 'dark-plus', name: 'Dark+', file: 'dark_plus.json' },
  'light-plus': { id: 'light-plus', name: 'Light+', file: 'light_plus.json' },
  'dark-modern': { id: 'dark-modern', name: 'Dark Modern', file: 'dark_modern.json' },
  'light-modern': { id: 'light-modern', name: 'Light Modern', file: 'light_modern.json' },
  monokai: { id: 'monokai', name: 'Monokai', file: 'monokai.json' },
  'solarized-dark': { id: 'solarized-dark', name: 'Solarized Dark', file: 'solarized_dark.json' },
};

const themeSources = import.meta.glob<string>('../../src-tauri/themes/**/*.json', {
  eager: true,
  import: 'default',
  query: '?raw',
});

const params = new URLSearchParams(window.location.search);
const wanted = params.get('theme') ?? 'dark-plus';
// The query parameter can select a theme alias or a bundled file by name.
const entry = Object.hasOwn(THEMES, wanted)
  ? THEMES[wanted]
  : { id: wanted, name: wanted, file: `${wanted}.json` };
/** The size of the code, in pixels. */
const size = Number.parseInt(params.get('size') ?? '13', 10) || 13;

/** Look up bundled files for both the selected theme and its includes. */
async function readThemeFile(fileName: string): Promise<string | null> {
  const key = `../../src-tauri/themes/${fileName}`;
  return Object.hasOwn(themeSources, key) ? themeSources[key] : null;
}

async function load(): Promise<ParsedTheme> {
  const theme = await loadTheme(entry.id, entry.name, entry.file, 'shipped', readThemeFile);
  applyCodeTheme(theme.code);
  // The size of the code is a variable of the document, the way the app sets
  // it.
  const style = document.documentElement.style;
  style.setProperty('--dd-code-font-size', `${codeFontSizePx(size, 13).toFixed(2)}px`);
  style.setProperty('--dd-code-line-height', `${codeLineHeight(size, 13)}px`);
  style.setProperty('--dd-diff-line-height', `${diffLineHeight(size, 13)}px`);
  setThemes([theme]);
  // The source view takes its theme and its size from the preferences of the
  // app, so the preview puts the wanted ones there.
  useAppStore.setState({
    prefs: {
      uiTheme: theme.id,
      codeTheme: theme.id,
      uiFont: 'system',
      monoFont: 'system',
      uiFontSize: 13,
      codeFontSize: size,
      density: 'compact',
      ignoreNames: [],
      ignoreGlobs: [],
      ignoreSystemNames: [],
      watchEnabled: true,
      refreshIntervalSec: 20,
      showHidden: true,
      scanDepth: 1,
    },
  });
  return theme;
}

const sample = [
  "import { createTheme } from '@mantine/core';",
  '',
  '/** The colours of the theme. */',
  'export const palette = {',
  "  body: '#1E1E1E',",
  "  accent: '#007FD4',",
  '  radius: 8,',
  '};',
  '',
  'export function buildTheme(options?: Options) {',
  '  const size = options?.size ?? 13;',
  '  if (size > 20) throw new RangeError("too large");',
  '  return createTheme({ primaryColor: palette.accent });',
  '}',
].join('\n');

const preview: FilePreview = {
  path: '/tmp/theme.ts',
  name: 'theme.ts',
  content: sample,
  sizeBytes: sample.length,
  truncated: false,
  binary: false,
} as FilePreview;

void load().then(() => {
  createRoot(document.getElementById('root')!).render(
    <MantineProvider>
      <div style={{ height: '100vh', display: 'flex' }}>
        <FileViewer preview={preview} />
      </div>
    </MantineProvider>,
  );
});
