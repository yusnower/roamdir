import { open } from '@tauri-apps/plugin-dialog';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { useAppStore } from '@/stores/app-store';
import { t, type MessageId } from './i18n';
import { ipc, normalizeError } from './ipc';
import { reportError, reportSuccess } from './notify';

const messages: Record<string, MessageId> = {
  chooseRootTitle: 'actions.chooseRootTitle',
  folderPickerFailed: 'actions.folderPickerFailed',
  revealFailed: 'actions.revealFailed',
  terminalFailed: 'actions.terminalFailed',
  openFileFailed: 'actions.openFileFailed',
  openLinkFailed: 'actions.openLinkFailed',
  openInFailed: 'actions.openInFailed',
  shortcutHelp: 'actions.shortcutHelp',
  shortcutUnavailable: 'actions.shortcutUnavailable',
  copiedToClipboard: 'actions.copiedToClipboard',
  copyFailed: 'actions.copyFailed',
  pathCopied: 'actions.pathCopied',
  copyPathFailed: 'actions.copyPathFailed',
  nameCopied: 'actions.nameCopied',
};

export async function pickAndAddRoot() {
  try {
    const selected = await open({
      directory: true,
      multiple: false,
      title: t(messages.chooseRootTitle),
    });
    if (typeof selected === 'string' && selected.length > 0) {
      await useAppStore.getState().addRoot(selected);
    }
  } catch (error) {
    reportError(t(messages.folderPickerFailed), error);
  }
}

export async function revealPath(path: string) {
  try {
    await ipc.revealPath(path);
  } catch (error) {
    reportError(t(messages.revealFailed), error);
  }
}

export async function openInTerminal(path: string) {
  try {
    await ipc.openInTerminal(path);
  } catch (error) {
    reportError(t(messages.terminalFailed), error);
  }
}

export async function openFile(path: string) {
  try {
    await ipc.openFile(path);
  } catch (error) {
    reportError(t(messages.openFileFailed), error);
  }
}

/** Open an http(s) or mailto link in the system browser. */
export async function openUrl(url: string) {
  try {
    await ipc.openUrl(url);
  } catch (error) {
    reportError(t(messages.openLinkFailed), error);
  }
}

export async function openInEditor(path: string, editorId: string, editorName: string) {
  try {
    await ipc.openInEditor(path, editorId);
  } catch (error) {
    reportError(t(messages.openInFailed, { name: editorName }), error);
  }
}

/** Open a path with one of the programs that are installed. */
export async function openWithApp(path: string, appId: string, appName: string) {
  try {
    await ipc.openWithApp(path, appId);
  } catch (error) {
    const { code, message } = normalizeError(error);
    if (code === 'app_unavailable' || code === 'app_launch_failed') {
      const reason = code === 'app_unavailable' ? t(messages.shortcutUnavailable) : message;
      reportError(
        t(messages.openInFailed, { name: appName }),
        reason + '\n' + t(messages.shortcutHelp),
      );
    } else {
      reportError(t(messages.openInFailed, { name: appName }), error);
    }
  }
}

/**
 * Copy to the clipboard, falling back to the browser API when the Tauri
 * clipboard plugin is unavailable (for example in a browser-hosted preview).
 */
export async function copyText(text: string, label = t(messages.copiedToClipboard)) {
  try {
    await writeText(text);
    reportSuccess(label, t(messages.copiedToClipboard), 1800);
  } catch {
    try {
      await navigator.clipboard.writeText(text);
      reportSuccess(label, t(messages.copiedToClipboard), 1800);
    } catch (error) {
      reportError(t(messages.copyFailed), error);
    }
  }
}

/** Copy one file or folder name (without its directory). */
export async function copyName(name: string) {
  await copyText(name, t(messages.nameCopied));
}

export async function copyPath(path: string) {
  try {
    await writeText(path);
    reportSuccess(t(messages.pathCopied), path, 2200);
  } catch (error) {
    try {
      await navigator.clipboard.writeText(path);
      reportSuccess(t(messages.pathCopied), path, 2200);
    } catch (fallbackError) {
      reportError(t(messages.copyPathFailed), fallbackError);
    }
  }
}
