import { JSON_SCHEMA, load } from 'js-yaml';

export interface FrontmatterEntry {
  key: string;
  value: unknown;
}

export interface MarkdownDocument {
  /** The Markdown body without the front matter block. */
  body: string;
  /** The raw YAML between the delimiters, when a block was found. */
  raw?: string;
  entries: FrontmatterEntry[];
  error?: string;
}

const DELIMITER = /^(?:---|\.\.\.)[ \t]*$/;

/**
 * Split a leading YAML front matter block from a Markdown document.
 *
 * Only a block that starts on the very first line and has a closing `---`
 * (or `...`) line is treated as metadata. JSON_SCHEMA keeps dates and other
 * scalars as strings, so the metadata panel shows exactly what the author
 * wrote instead of re-encoding values as timestamps or locale strings.
 */
export function parseMarkdownDocument(content: string): MarkdownDocument {
  const text = content.startsWith('\uFEFF') ? content.slice(1) : content;
  const lines = text.split(/\r?\n/);
  if (lines[0]?.replace(/[ \t]+$/, '') !== '---') {
    return { body: content, entries: [] };
  }
  let closing = -1;
  for (let index = 1; index < lines.length; index += 1) {
    if (DELIMITER.test(lines[index])) {
      closing = index;
      break;
    }
  }
  if (closing < 0) return { body: content, entries: [] };

  const raw = lines.slice(1, closing).join('\n');
  const body = lines.slice(closing + 1).join('\n');
  if (!raw.trim()) return { body, raw, entries: [] };

  try {
    const parsed = load(raw, { schema: JSON_SCHEMA });
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { body, raw, entries: [], error: 'invalid' };
    }
    return {
      body,
      raw,
      entries: Object.entries(parsed as Record<string, unknown>).map(([key, value]) => ({
        key,
        value,
      })),
    };
  } catch (error) {
    return {
      body,
      raw,
      entries: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
