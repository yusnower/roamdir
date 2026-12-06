# Reviewing RoamDir

Prioritize security issues in the Tauri desktop app and its release workflow.

- Treat repository contents, file paths, Git metadata, previews, and terminal output as untrusted inputs. Check canonical path containment and symlinks before reads, writes, and destructive operations.
- Review Git and process invocations for argument validation and unintended shell execution. Check that Tauri IPC commands and capabilities authorize only the intended operations.
- Review HTML and Markdown rendering for script execution, remote loads, and unsafe links. Check whether logs or diagnostics expose secrets.
- Review changes to Actions for token permissions, pinned dependencies, and execution of untrusted pull-request input.
- Cite the affected code and describe the conditions and impact of each finding. Distinguish reachable problems from test-only or development-only code.
