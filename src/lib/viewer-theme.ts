/**
 * The viewer scopes.
 *
 * RoamDir draws two kinds of surfaces, and each one picks its palette by what
 * it shows:
 *
 * - `code` — the source view, the diff viewer and the terminal. They take
 *   their colours from the code theme, so the code can look different from
 *   the window around it.
 * - `app` — the rendered previews (Markdown, HTML, PDF, images). They always
 *   follow the application theme, so a document looks like the rest of the
 *   window.
 */
export type ViewerScope = 'code' | 'app';

/** The scope of the surfaces that show code. */
export const CODE_VIEWER_SCOPE: ViewerScope = 'code';
/** The scope of the rendered previews. */
export const APP_VIEWER_SCOPE: ViewerScope = 'app';

/** The scope of the surfaces that show code. */
export function codeViewerScope(): ViewerScope {
  return CODE_VIEWER_SCOPE;
}
