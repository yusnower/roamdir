import { IconInfoCircle } from '@tabler/icons-react';
import { useI18n, type MessageId } from '@/lib/i18n';
import type { FrontmatterEntry } from './frontmatter';

const messages = {
  metadata: 'markdownViewer.metadata',
  metadataInvalid: 'markdownViewer.metadataInvalid',
} satisfies Record<string, MessageId>;

function isPrimitive(value: unknown): value is string | number | boolean | null {
  return value === null || ['string', 'number', 'boolean'].includes(typeof value);
}

function primitiveText(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  return String(value);
}

function FrontmatterValue({ value }: { value: unknown }) {
  if (value === null || value === undefined || value === '') {
    return <span className="dd-md-meta-empty">—</span>;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="dd-md-meta-empty">—</span>;
    if (value.every(isPrimitive)) {
      return (
        <div className="dd-md-meta-chips">
          {value.map((item, index) => (
            <span className="dd-md-meta-chip" key={index}>
              {primitiveText(item)}
            </span>
          ))}
        </div>
      );
    }
    return (
      <div className="dd-md-meta-list">
        {value.map((item, index) => (
          <div className="dd-md-meta-list-item" key={index}>
            <FrontmatterValue value={item} />
          </div>
        ))}
      </div>
    );
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return <span className="dd-md-meta-empty">—</span>;
    return (
      <div className="dd-md-meta-object">
        {entries.map(([key, item]) => (
          <div className="dd-md-meta-object-row" key={key}>
            <span className="dd-md-meta-sublabel">{key}</span>
            <div className="dd-md-meta-subvalue">
              <FrontmatterValue value={item} />
            </div>
          </div>
        ))}
      </div>
    );
  }
  const text = primitiveText(value);
  return <span className="dd-md-meta-text">{text}</span>;
}

/** The YAML front matter of a Markdown document, rendered as a compact card. */
export function MarkdownFrontmatter({
  entries,
  raw,
  error,
}: {
  entries: FrontmatterEntry[];
  raw: string;
  error?: string;
}) {
  const { t } = useI18n();
  const hasEntries = entries.length > 0 && !error;
  return (
    <section className="dd-md-frontmatter" aria-label={t(messages.metadata)}>
      <div className="dd-md-frontmatter-head">
        <IconInfoCircle size={11} aria-hidden />
        <span className="dd-md-frontmatter-title">{t(messages.metadata)}</span>
        {hasEntries && <span className="dd-md-frontmatter-count">{entries.length}</span>}
        {error && (
          <span className="dd-md-frontmatter-error" title={error}>
            {t(messages.metadataInvalid)}
          </span>
        )}
      </div>
      {hasEntries ? (
        <dl className="dd-md-frontmatter-grid">
          {entries.map(({ key, value }) => (
            <div className="dd-md-frontmatter-row" data-key={key} key={key}>
              <dt title={key}>{key}</dt>
              <dd>
                <FrontmatterValue value={value} />
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <pre className="dd-md-frontmatter-raw">{raw}</pre>
      )}
    </section>
  );
}
