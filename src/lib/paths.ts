/**
 * Path semantics for RoamDir.
 *
 * The app runs on macOS, Windows and Linux, so every path arrives with the
 * separator of its platform. All containment checks therefore live here,
 * instead of being re-implemented (slightly differently) at each call site.
 *
 * Rules:
 * - A path is "inside" its parent when it is the parent itself or a
 *   descendant reached through a separator boundary.
 * - `/root` is not a parent of `/rootother`; the boundary matters.
 * - Windows paths can use either separator. A backslash in a POSIX filename
 *   is an ordinary character.
 */

function isPosixPath(path: string): boolean {
  return path.startsWith('/') && !path.startsWith('//');
}

function lastSeparator(path: string): number {
  const slash = path.lastIndexOf('/');
  return isPosixPath(path) ? slash : Math.max(slash, path.lastIndexOf('\\'));
}

/** Strip trailing separators without eating a filesystem root. */
function trimTrailing(path: string): string {
  if (path.length <= 1) return path;
  let end = path.length;
  while (end > 1 && (path[end - 1] === '/' || (path[end - 1] === '\\' && !isPosixPath(path)))) {
    end -= 1;
  }
  return path.slice(0, end);
}

export function basename(path: string): string {
  const trimmed = trimTrailing(path);
  return trimmed.slice(lastSeparator(trimmed) + 1) || path;
}

export function dirname(path: string): string {
  const trimmed = trimTrailing(path);
  const index = lastSeparator(trimmed);
  if (path[1] === ':' && /^[A-Za-z]:[\\/]/.test(path) && index <= 2) return path.slice(0, 3);
  if (/^(?:\/\/|\\\\)[^\\/]+[\\/][^\\/]+$/.test(trimmed)) return trimmed;
  if (index === -1) return '.';
  if (index === 0) return trimmed.slice(0, 1);
  return trimmed.slice(0, index);
}

export function pathDepth(path: string): number {
  return path.split(isPosixPath(path) ? '/' : /[\\/]/).filter(Boolean).length;
}

/** Test membership in a set of subtrees in time proportional to the path depth. */
export function pathOrAncestorIn(path: string, roots: ReadonlySet<string>): boolean {
  while (!roots.has(path)) {
    const parent = dirname(path);
    if (parent === path) return false;
    path = parent;
  }
  return true;
}

/**
 * True when `child` is `parent` itself or lives underneath it.
 *
 * The separator boundary is enforced, so `/root` does not contain
 * `/root-other`, and `/a` does not contain `/ab`.
 */
export function isPathInside(child: string, parent: string): boolean {
  if (child === parent) return true;
  const trimmedParent = trimTrailing(parent);
  const trimmedChild = trimTrailing(child);
  if (!trimmedParent || !trimmedChild) return false;
  if (!trimmedChild.startsWith(trimmedParent)) return false;
  if (trimmedChild.length === trimmedParent.length) return true;

  const last = trimmedParent[trimmedParent.length - 1];
  // The parent already ends on a separator (filesystem root), so the prefix
  // match is already boundary-safe.
  if (last === '/') return true;

  const next = trimmedChild[trimmedParent.length];
  return next === '/' || (!isPosixPath(parent) && (last === '\\' || next === '\\'));
}

/**
 * Path of `child` relative to `parent`, or `child` unchanged when it is not
 * inside `parent`.
 */
export function relativeTo(path: string, parent: string): string {
  if (path === parent) return '.';
  if (!isPathInside(path, parent)) return path;
  const trimmedParent = trimTrailing(parent);
  const trimmedChild = trimTrailing(path);
  if (trimmedParent.length === trimmedChild.length) return '.';
  return trimmedChild
    .slice(trimmedParent.length)
    .replace(isPosixPath(path) ? /^\/+/ : /^[\\/]+/, '');
}

/** Whether a path is absolute for POSIX, Windows drive or UNC syntax. */
export function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || path.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(path);
}

/**
 * Normalize `.` and `..` segments without touching the filesystem.
 *
 * Paths may mix separators, which is common when a Windows path is displayed
 * on another platform. The first separator decides which one the result
 * uses; the leading `/`, drive letter or UNC prefix is preserved.
 */
export function normalizePath(path: string): string {
  if (!path) return '';
  const unc = path.startsWith('\\\\') || path.startsWith('//');
  const drive = /^([A-Za-z]:)[\\/]/.exec(path)?.[1] ?? '';
  const absolute = unc || Boolean(drive) || path.startsWith('/') || path.startsWith('\\');
  const separator = path.includes('\\') && !path.includes('/') ? '\\' : '/';

  let body = path;
  if (unc) body = path.slice(2);
  else if (drive) body = path.slice(drive.length).replace(/^[\\/]+/, '');
  else if (absolute) body = path.replace(/^[\\/]+/, '');

  const parts = body.split(isPosixPath(path) ? '/' : /[\\/]+/);
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length > (unc ? 2 : 0) && stack[stack.length - 1] !== '..') stack.pop();
      else if (!absolute) stack.push('..');
      continue;
    }
    stack.push(part);
  }

  const joined = stack.join(separator);
  if (unc) return separator + separator + joined;
  if (drive) return `${drive}${separator}${joined}`;
  if (absolute) return `${separator}${joined}`;
  return joined || '.';
}

/**
 * Resolve a relative link against a directory.
 *
 * Only used to turn a link or an image source in a rendered document into a
 * path the backend can authorize; the backend still canonicalizes the result
 * and rejects anything outside a registered root.
 */
export function resolveFrom(baseDir: string, relative: string): string {
  const target = relative.trim();
  if (!target) return baseDir;
  if (isAbsolutePath(target)) return normalizePath(target);
  const separator = baseDir.includes('\\') && !baseDir.includes('/') ? '\\' : '/';
  return normalizePath(`${baseDir}${separator}${target}`);
}

export interface BreadcrumbSegment {
  name: string;
  path: string;
}

/**
 * Split `currentPath` into clickable breadcrumb segments anchored at `rootPath`
 * when `currentPath` lives underneath it.
 */
export function buildBreadcrumbs(
  currentPath: string,
  rootPath?: string,
  rootLabel?: string,
): BreadcrumbSegment[] {
  if (!rootPath || !isPathInside(currentPath, rootPath)) {
    return [{ name: basename(currentPath), path: currentPath }];
  }

  const rootSegment: BreadcrumbSegment = {
    name: rootLabel ?? basename(rootPath),
    path: rootPath,
  };
  const rel = relativeTo(currentPath, rootPath);
  if (!rel || rel === '.') {
    return [rootSegment];
  }

  const posix = isPosixPath(currentPath);
  const parts = rel.split(posix ? '/' : /[\\/]+/).filter(Boolean);
  const separator = currentPath.includes('\\') && !currentPath.includes('/') ? '\\' : '/';
  const segments: BreadcrumbSegment[] = [rootSegment];
  let cursor = rootPath;
  for (const part of parts) {
    cursor =
      cursor.endsWith('/') || (!posix && cursor.endsWith('\\'))
        ? `${cursor}${part}`
        : `${cursor}${separator}${part}`;
    segments.push({ name: part, path: cursor });
  }
  return segments;
}

/**
 * Return every ancestor directory from `rootPath` down to `dirname(targetPath)`,
 * in top-down order, so the tree can expand and load them sequentially.
 */
export function ancestorsBetween(targetPath: string, rootPath: string): string[] {
  if (!rootPath || !targetPath || targetPath === rootPath || !isPathInside(targetPath, rootPath)) {
    return [];
  }
  const ancestors: string[] = [];
  let cursor = dirname(targetPath);
  while (cursor && isPathInside(cursor, rootPath)) {
    ancestors.push(cursor);
    if (cursor === rootPath) break;
    const next = dirname(cursor);
    if (!next || next === cursor) break;
    cursor = next;
  }
  return ancestors.reverse();
}
