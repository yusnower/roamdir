import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { ModalsProvider } from '@mantine/modals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const {
  ipcMock,
  saveMock,
  copyTextMock,
  notificationsShowMock,
  diagnosticsMock,
  resetDiagnosticsMock,
} = vi.hoisted(() => {
  let diagnosticsEnabled = false;
  let events: unknown[] = [];
  return {
    ipcMock: {
      dialogOpen: vi.fn(),
      listThemes: vi.fn(),
      readThemeFile: vi.fn(),
      listOperations: vi.fn(),
      prepareOpenWithIcon: vi.fn(),
      prepareOpenWithApplication: vi.fn(),
      getRuntimeInfo: vi.fn(),
      themesDirectory: vi.fn(),
      setTerminalDiagnostics: vi.fn(),
      terminalDiagnosticsSnapshot: vi.fn(),
      clearTerminalDiagnostics: vi.fn(),
    },
    saveMock: vi.fn(),
    copyTextMock: vi.fn(),
    notificationsShowMock: vi.fn(),
    diagnosticsMock: {
      enabled: vi.fn(() => diagnosticsEnabled),
      setEnabled: vi.fn((value: boolean) => {
        diagnosticsEnabled = value;
        // Enabling drops the old log, like the real ring.
        if (value) events = [];
      }),
      record: vi.fn(
        (
          sessionId: string,
          stage: string,
          data?: string | null,
          details?: Record<string, unknown> | null,
        ) => {
          events.push({ sessionId, stage, data, details });
        },
      ),
      snapshot: vi.fn(() => events),
      clear: vi.fn(() => {
        events = [];
      }),
    },
    resetDiagnosticsMock: () => {
      diagnosticsEnabled = false;
      events = [];
    },
  };
});

vi.mock('@/lib/ipc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ipc')>();
  return { ...actual, ipc: ipcMock };
});

vi.mock('@tauri-apps/plugin-dialog', () => ({ open: ipcMock.dialogOpen }));

vi.mock('@/lib/actions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/actions')>();
  return { ...actual, copyText: copyTextMock };
});

vi.mock('@mantine/notifications', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mantine/notifications')>();
  return {
    ...actual,
    notifications: { ...actual.notifications, show: notificationsShowMock },
  };
});

vi.mock('@/features/terminal/terminal-diagnostics', () => ({
  terminalDiagnostics: diagnosticsMock,
}));

const { SettingsPage } = await import('@/features/settings/SettingsPage');
const { useAppStore } = await import('@/stores/app-store');
const { I18nProvider } = await import('@/lib/i18n');
import type { Preferences } from '@/lib/types';

const PREFS: Preferences = {
  uiTheme: 'dark-modern',
  codeTheme: 'dark-plus',
  iconTheme: 'material-icon-theme',
  uiFont: 'system',
  monoFont: 'system',
  uiFontSize: 13,
  codeFontSize: 13,
  density: 'compact',
  gitPath: null,
  ignoreNames: ['node_modules'],
  ignoreGlobs: [],
  ignoreSystemNames: ['.DS_Store', '.Spotlight-V100'],
  watchEnabled: true,
  refreshIntervalSec: 20,
  showHidden: true,
  scanDepth: 1,
  customOpenWithApps: [],
  hiddenOpenWithApps: [],
  openWithCommandOverrides: [],
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <I18nProvider>
      <MantineProvider>
        <QueryClientProvider client={client}>
          <ModalsProvider>
            <SettingsPage />
          </ModalsProvider>
        </QueryClientProvider>
      </MantineProvider>
    </I18nProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  resetDiagnosticsMock();
  // The locale persists between runs; each test starts in English.
  localStorage.clear();
  ipcMock.listThemes.mockResolvedValue([]);
  ipcMock.readThemeFile.mockResolvedValue(null);
  ipcMock.listOperations.mockResolvedValue([]);
  ipcMock.getRuntimeInfo.mockResolvedValue({
    appVersion: '0.1.0',
    gitVersion: '2.54.0',
    platform: 'macos',
    arch: 'aarch64',
    dataDir: '/tmp',
    watchActive: false,
  });
  ipcMock.themesDirectory.mockResolvedValue('/tmp/themes');
  ipcMock.setTerminalDiagnostics.mockResolvedValue(undefined);
  ipcMock.terminalDiagnosticsSnapshot.mockResolvedValue([]);
  ipcMock.clearTerminalDiagnostics.mockResolvedValue(undefined);
  copyTextMock.mockResolvedValue(undefined);
  saveMock.mockResolvedValue(PREFS);
  useAppStore.setState({
    settingsOpen: true,
    prefs: PREFS,
    savePreferences: saveMock,
    runtime: {
      appVersion: '0.1.0',
      gitVersion: '2.54.0',
      platform: 'macos',
      arch: 'aarch64',
      dataDir: '/tmp',
      watchActive: false,
    },
  } as never);
});

describe('the settings page', () => {
  it('keeps the save button out of reach of the scroll', async () => {
    renderPage();

    // The button that saves the page is in a bar of its own, so it is there
    // however long the page is.
    const save = await screen.findByRole('button', { name: /^save$/i });
    expect(save).toBeInTheDocument();
    expect(save).toBeDisabled();
  });

  it('displays and edits the system ignores independently of folder rules', async () => {
    renderPage();

    const input = await screen.findByLabelText('Ignored system entries');
    expect(input).toHaveValue('.DS_Store\n.Spotlight-V100');
    fireEvent.change(input, { target: { value: '.Spotlight-V100\ncustom.tmp' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(saveMock).toHaveBeenCalled());
    expect(saveMock).toHaveBeenCalledWith(
      expect.objectContaining({
        ignoreSystemNames: ['.Spotlight-V100', 'custom.tmp'],
        ignoreNames: ['node_modules'],
      }),
      true,
    );
  });

  it('saves a deliberately empty list to restore all special names', async () => {
    renderPage();
    const input = await screen.findByLabelText('Ignored system entries');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() =>
      expect(saveMock).toHaveBeenCalledWith(
        expect.objectContaining({ ignoreSystemNames: [] }),
        true,
      ),
    );
  });

  it('enables the save button when a number is typed', async () => {
    renderPage();

    const input = await screen.findByLabelText('Code size');
    fireEvent.change(input, { target: { value: '16' } });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^save$/i })).not.toBeDisabled();
    });
  });

  it('saves the number that was typed', async () => {
    renderPage();

    const input = await screen.findByLabelText('Code size');
    fireEvent.change(input, { target: { value: '16' } });
    const save = screen.getByRole('button', { name: /^save$/i });
    fireEvent.click(save);

    await waitFor(() => {
      expect(saveMock).toHaveBeenCalled();
    });
    const saved = saveMock.mock.calls[0][0] as Preferences;
    expect(saved.codeFontSize).toBe(16);
  });

  it.each([
    ['macos', '/Applications/Obsidian.app', 'app'],
    ['windows', 'C:\\Program Files\\Obsidian\\Obsidian.exe', 'exe'],
  ])(
    'edits the name, icon and command of an added application on %s',
    async (platform, path, extension) => {
      useAppStore.setState({ runtime: { ...useAppStore.getState().runtime!, platform } });
      const app = {
        id: 'obsidian',
        kind: 'custom',
        name: 'Obsidian',
        path,
        supportsFiles: true,
        supportsFolders: true,
        extensions: [],
        command: '"{executable}" "{path}"',
      };
      ipcMock.dialogOpen.mockResolvedValueOnce(path).mockResolvedValueOnce('/tmp/icon.png');
      ipcMock.prepareOpenWithApplication.mockResolvedValueOnce(app);
      const icon = 'data:image/png;base64,test';
      ipcMock.prepareOpenWithIcon.mockResolvedValueOnce(icon);
      renderPage();

      fireEvent.click(await screen.findByRole('button', { name: 'Add application' }));
      const name = await screen.findByRole('textbox', { name: 'Name for Obsidian' });
      expect(screen.getByDisplayValue(path)).toBeInTheDocument();
      expect(ipcMock.dialogOpen).toHaveBeenCalledWith(
        expect.objectContaining({
          filters: [{ name: 'Application', extensions: [extension] }],
        }),
      );
      fireEvent.change(name, { target: { value: 'Notes' } });
      fireEvent.click(screen.getByRole('button', { name: 'Choose icon for Notes' }));
      await screen.findByRole('button', { name: 'Clear icon for Notes' });
      fireEvent.change(screen.getByRole('textbox', { name: 'Command for Notes' }), {
        target: { value: '"{executable}" --file "{path}"' },
      });
      fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
      await waitFor(() => expect(saveMock).toHaveBeenCalled());
      expect(saveMock.mock.calls[0][0].openWithApps).toEqual([
        { ...app, name: 'Notes', icon, command: '"{executable}" --file "{path}"' },
      ]);
    },
  );

  it('replaces or removes a discovered shortcut through the same settings', async () => {
    const app = {
      id: 'editor:vscode',
      name: 'VS Code',
      kind: 'editor',
      path: '/Applications/Removed.app',
      supportsFiles: true,
      supportsFolders: true,
      extensions: [],
      command: 'open -a "{app}" "{path}"',
    };
    useAppStore.setState({ prefs: { ...PREFS, openWithApps: [app] } });
    ipcMock.dialogOpen.mockResolvedValueOnce('/Applications/Code.app');
    ipcMock.prepareOpenWithApplication.mockResolvedValueOnce({
      ...app,
      path: '/Applications/Code.app',
    });
    renderPage();

    expect(await screen.findByDisplayValue('/Applications/Removed.app')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change program for VS Code' }));
    expect(await screen.findByDisplayValue('/Applications/Code.app')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove VS Code' }));
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(saveMock).toHaveBeenCalled());
    expect(saveMock.mock.calls[0][0].openWithApps).toEqual([]);
  });

  it('does not offer the launcher installer', async () => {
    renderPage();

    expect(await screen.findByRole('button', { name: /^save$/i })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Install to Applications' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Application' })).not.toBeInTheDocument();
  });

  it('switches to Simplified Chinese from the language select', async () => {
    renderPage();

    // The page starts in English.
    expect(await screen.findByRole('button', { name: /^save$/i })).toBeInTheDocument();

    // The language select sits in the Appearance section.
    const language = screen.getByRole('combobox', { name: 'Language' });
    fireEvent.click(language);
    // jsdom reports zero-sized anchors, so Mantine marks the portal dropdown
    // as hidden; the options are still there and clickable.
    const languageList = document.getElementById(language.getAttribute('aria-controls')!);
    expect(languageList).not.toBeNull();
    expect(
      within(languageList!)
        .getAllByRole('option', { hidden: true })
        .map((option) => option.textContent),
    ).toEqual([
      'English',
      '简体中文',
      '繁體中文',
      '日本語',
      'Deutsch',
      'Français',
      'Español',
      '한국어',
      'Português (BR)',
    ]);
    fireEvent.click(await screen.findByRole('option', { name: '简体中文', hidden: true }));

    // The whole page follows the new locale at once.
    expect(await screen.findByRole('button', { name: '保存' })).toBeInTheDocument();
    expect(screen.getByText('设置')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '根目录' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^save$/i })).not.toBeInTheDocument();

    // The diagnostics controls are bilingual too.
    expect(screen.getByText('终端输入日志')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '复制诊断报告' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '清空' })).toBeInTheDocument();
  });

  it.each([
    ['繁體中文', 'zh-TW', '語言', '設定'],
    ['日本語', 'ja', '言語', '設定'],
    ['Deutsch', 'de', 'Sprache', 'Einstellungen'],
    ['Français', 'fr', 'Langue', 'Paramètres'],
    ['Español', 'es', 'Idioma', 'Configuración'],
    ['한국어', 'ko', '언어', '설정'],
    ['Português (BR)', 'pt-BR', 'Idioma', 'Configurações'],
  ])(
    'switches to %s immediately and remembers the choice',
    async (label, locale, language, settings) => {
      renderPage();

      fireEvent.click(await screen.findByRole('combobox', { name: 'Language' }));
      fireEvent.click(await screen.findByRole('option', { name: label, hidden: true }));

      expect(screen.getByRole('combobox', { name: language })).toHaveValue(label);
      expect(screen.getByText(settings)).toBeInTheDocument();
      expect(document.documentElement.lang).toBe(locale);
      expect(localStorage.getItem('dirdeck.locale')).toBe(locale);
    },
  );
});

describe('terminal input diagnostics', () => {
  it('turns logging on and off, syncing the backend and the frontend', async () => {
    renderPage();

    const toggle = await screen.findByRole('switch', { name: 'Terminal input logging' });
    expect(toggle).not.toBeChecked();
    // The warning about sensitive content only shows while logging is on.
    expect(screen.queryByText(/passwords or other sensitive text/)).not.toBeInTheDocument();

    fireEvent.click(toggle);
    await waitFor(() => {
      expect(ipcMock.setTerminalDiagnostics).toHaveBeenCalledWith(true);
      expect(toggle).toBeChecked();
    });
    expect(diagnosticsMock.setEnabled).toHaveBeenCalledWith(true);
    expect(diagnosticsMock.enabled()).toBe(true);
    expect(screen.getByText(/passwords or other sensitive text/)).toBeInTheDocument();

    fireEvent.click(toggle);
    await waitFor(() => {
      expect(ipcMock.setTerminalDiagnostics).toHaveBeenCalledWith(false);
      expect(toggle).not.toBeChecked();
    });
    expect(diagnosticsMock.enabled()).toBe(false);
  });

  it('copies event metadata without terminal input or free-form details', async () => {
    renderPage();

    const backendEvent = {
      sequence: 1,
      timestampMs: 1760000000000,
      monotonicMs: 12.5,
      sessionId: 'session-1',
      stage: 'pty_write',
      data: 'echo hi',
      details: { error: 'private path' },
    };
    ipcMock.terminalDiagnosticsSnapshot.mockResolvedValue([backendEvent]);
    diagnosticsMock.record('session-1', 'keydown', 'echo hi', { key: 'Enter' });

    fireEvent.click(await screen.findByRole('button', { name: /copy diagnostic report/i }));

    await waitFor(() => {
      expect(copyTextMock).toHaveBeenCalledTimes(1);
    });
    expect(ipcMock.terminalDiagnosticsSnapshot).toHaveBeenCalledTimes(1);

    const report = JSON.parse(copyTextMock.mock.calls[0][0] as string);
    expect(Number.isNaN(Date.parse(report.generatedAt))).toBe(false);
    expect(report.version).toBe('0.1.0');
    expect(report.platform).toBe('macos');
    expect(report.arch).toBe('aarch64');
    expect(report.userAgent).toBe(navigator.userAgent);
    expect(report.frontendEvents).toEqual([{ sessionId: 'session-1', stage: 'keydown' }]);
    expect(report.backendEvents).toEqual([
      {
        sequence: 1,
        timestampMs: 1760000000000,
        monotonicMs: 12.5,
        sessionId: 'session-1',
        stage: 'pty_write',
      },
    ]);
    // The success notification says what was copied.
    expect(copyTextMock.mock.calls[0][1]).toBe('Diagnostic report copied');
  });

  it('copies raw diagnostic data only after confirming the warning', async () => {
    renderPage();
    diagnosticsMock.record('session-1', 'keydown', 'sample input', { key: 'Enter' });

    fireEvent.click(await screen.findByRole('button', { name: 'Copy raw report' }));
    const dialog = await screen.findByRole('dialog', { name: 'Copy raw report' });
    expect(within(dialog).getByText(/passwords or other sensitive text/)).toBeInTheDocument();
    expect(copyTextMock).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Copy raw report' }));
    await waitFor(() => expect(copyTextMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(copyTextMock.mock.calls[0][0] as string).frontendEvents[0].data).toBe(
      'sample input',
    );
  });

  it('clears the log in the frontend and the backend', async () => {
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /^clear$/i }));

    await waitFor(() => {
      expect(ipcMock.clearTerminalDiagnostics).toHaveBeenCalledTimes(1);
    });
    expect(diagnosticsMock.clear).toHaveBeenCalledTimes(1);
  });

  it('notifies when logging cannot be turned on', async () => {
    ipcMock.setTerminalDiagnostics.mockRejectedValue(new Error('backend unreachable'));
    renderPage();

    const toggle = await screen.findByRole('switch', { name: 'Terminal input logging' });
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(notificationsShowMock).toHaveBeenCalledWith(expect.objectContaining({ color: 'red' }));
    });
    // The frontend ring stays off when the backend did not agree.
    expect(diagnosticsMock.setEnabled).not.toHaveBeenCalled();
    expect(toggle).not.toBeChecked();
  });
});
