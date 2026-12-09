# RoamDir

Formerly DirDeck. The app retains its existing application identity and local settings.

> **English** | [简体中文](docs/README.md)

RoamDir is a local desktop workspace for browsing files, exploring Git repositories and managing worktrees. Open a directory, inspect projects and files, review Git changes, and use your preferred development tools from one window.

## Why RoamDir?

As AI coding tools become part of everyday development, a single developer can work on more projects and worktrees at the same time. We spend more time moving tasks forward, verifying results and reviewing changes, returning to the code when we need to inspect an implementation or locate a particular file. Quickly finding the right project or worktree becomes especially important.

Native file managers make it cumbersome to switch between projects and worktrees spread across multiple directories. IDEs and many code editors typically index the projects they open, which adds memory overhead when multiple projects are kept open for occasional inspection.

I built RoamDir to provide a lightweight local workspace for this workflow, with low resource usage as a design goal. A familiar left-hand directory tree brings multiple roots together, loads directories on demand, and lets you preview files or open them with your preferred applications. When you need to edit code, you can open the relevant project in your usual IDE or editor.

![RoamDir workspace](docs/screenshot-detail.png)

## Features

### Directory and file browsing

- Add multiple root directories, switch between them, and restore your workspace on startup.
- Browse files and folders in a virtualized directory tree that loads on demand and refreshes as files change.
- Search by path, name or Git branch. Filter repositories, worktrees, uncommitted changes and broken Git links.
- Select multiple items, copy paths, create folders, rename, duplicate and delete files or directories.
- Open items in the system file manager, default application or a configured application.

### File previews

- Read source code with syntax highlighting, line numbers, text wrapping and copy support.
- Preview Markdown, HTML, images and PDF documents directly in the workspace.
- Pin preview tabs to keep multiple files open while browsing other directories.
- Previews are read-only. Text, Markdown and HTML previews support files up to 512 KB, images up to 8 MB and PDFs up to 32 MB. Use the system application for larger files or editing.

### Git repositories and worktrees

- Detect standard repositories, linked worktrees, submodules, bare repositories and broken Git links.
- Group related worktrees by their shared Git repository, including main repositories outside registered roots.
- See branch names and repository status directly in the directory tree.
- Create, remove, lock, unlock, prune and repair worktrees.

### Git history and operations

- Review working-tree, staged and untracked changes with unified or side-by-side diffs.
- Browse the commit graph, commit details, branches, remotes, tags and stashes.
- Stage, unstage and discard changes, commit and amend, create, switch or delete branches, manage tags and stashes, and fetch, pull or push (pull uses fast-forward only).
- Confirm destructive operations and review recent operation history.

### Terminal and external tools

- Open an integrated, resizable terminal with multiple shell tabs in the selected directory.
- Open repositories and worktrees in installed editors such as VS Code, Cursor, JetBrains IDEs and Zed.
- Manage built-in and custom **Open with** applications, file and folder rules, supported extensions and launch commands in Settings.

### Appearance and preferences

- Switch languages under **Settings → Appearance → Language**: English, Simplified Chinese, Traditional Chinese, Japanese, German, French, Spanish, Korean, or Brazilian Portuguese. RoamDir starts in your preferred supported system language and remembers your selection.
- Choose independent interface, code and file icon themes. Import compatible VS Code themes and icon themes.
- Customize fonts, text sizes, tree density, scan depth, ignored folders and the Git executable.

## Screenshots

| Directory and file browsing | Code preview |
| --- | --- |
| ![Directory tree](docs/screenshot-files.png) | ![Source code preview](docs/screenshot-code.png) |
| **Git changes** | **Commit history** |
| ![Git diff viewer](docs/screenshot-git-changes.png) | ![Git commit graph](docs/screenshot-git-log.png) |

See the [full screenshot gallery](docs/INDEX.md#截图).

## Getting started

Download the [latest stable release](https://github.com/yusnower/roamdir/releases/latest), or see the [release history](https://github.com/yusnower/roamdir/releases). Version 0.0.3 was published before the rename, so its installers still use the DirDeck name.

RoamDir can be built from source. Install Node.js, pnpm, Rust, Git and the system dependencies for your platform as described in the [build guide (Chinese)](docs/CONTRIBUTING.md).

From the repository root, run:

```bash
pnpm install
pnpm app:build
```

On macOS, `pnpm app:build --bundles app` builds just the application bundle. The build script remaps Rust source paths in release artifacts.
Open `src-tauri/target/release/bundle/macos/RoamDir.app` or move it into Applications.

After launching RoamDir:

1. Select **Add root** and choose the directory you want to browse.
2. Expand folders or select a repository to view its details.
3. Select a file to preview it, or double-click it to open it in the default application.
4. Open Settings to configure your language, themes, applications and scanning preferences.

| Shortcut | Action |
| --- | --- |
| Cmd/Ctrl + K | Command palette |
| Cmd/Ctrl + R | Refresh the active root |
| Cmd/Ctrl + J | Toggle the integrated terminal |
| Cmd/Ctrl + B | Toggle the detail panel |
| Cmd/Ctrl + , | Open Settings |

## Platform support

| Platform | Status |
| --- | --- |
| macOS | Verified, macOS 13 or newer |
| Windows | x64; native drag-and-drop smoke-tested |
| Linux | Implemented, awaiting runtime verification |

Git 2.30 or newer is required for Git operations (2.40+ recommended). See the [build guide (Chinese)](docs/CONTRIBUTING.md#环境要求) for platform dependencies.

## Local data

RoamDir runs locally without an application server, telemetry or analytics. File previews are processed on the device, and registered roots, preferences and operation history are stored locally. Git network operations use the configured Git executable and its credential helper.

The application data directory is shown in **Settings → Diagnostics**.

## Documentation

- [Documentation and screenshot gallery (Chinese)](docs/INDEX.md)
- [Build and contribution guide (Chinese)](docs/CONTRIBUTING.md)
- [Technical architecture (Chinese)](docs/ARCHITECTURE.md)

## License

RoamDir is released under the [MIT License](LICENSE).

Bundled third-party resources are documented in the notices for [TextMate grammars](public/grammars/NOTICE.md), [colour themes](src-tauri/themes/NOTICE.md) and [file icons](src-tauri/resources/NOTICE.md).
