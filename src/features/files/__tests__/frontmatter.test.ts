import { describe, expect, it } from 'vitest';
import { parseMarkdownDocument } from '../frontmatter';

describe('parseMarkdownDocument', () => {
  it('leaves documents without front matter untouched', () => {
    const content = '# Title\n\nBody\n';
    expect(parseMarkdownDocument(content)).toEqual({ body: content, entries: [] });
  });

  it('treats an unclosed opening delimiter as ordinary Markdown', () => {
    const content = '---\nnot front matter\n';
    expect(parseMarkdownDocument(content)).toEqual({ body: content, entries: [] });
  });

  it('splits YAML front matter, keeping typical values as strings', () => {
    const result = parseMarkdownDocument(
      '---\r\ntitle: "Hello"\r\ndate: 2026-12-15\r\ntags: [one, two]\r\nnested:\r\n  count: 2\r\n---\r\n\r\n# Body\r\n',
    );
    expect(result.error).toBeUndefined();
    expect(result.raw).toBe(
      'title: "Hello"\ndate: 2026-12-15\ntags: [one, two]\nnested:\n  count: 2',
    );
    expect(result.entries).toEqual([
      { key: 'title', value: 'Hello' },
      { key: 'date', value: '2026-12-15' },
      { key: 'tags', value: ['one', 'two'] },
      { key: 'nested', value: { count: 2 } },
    ]);
    expect(result.body).toBe('\n# Body\n');
  });

  it('strips a leading byte order mark', () => {
    const result = parseMarkdownDocument('\uFEFF---\nslug: test\n---\nbody');
    expect(result.entries).toEqual([{ key: 'slug', value: 'test' }]);
    expect(result.body).toBe('body');
  });

  it('accepts a closing ellipsis delimiter', () => {
    const result = parseMarkdownDocument('---\ntitle: Test\n...\nbody');
    expect(result.entries).toEqual([{ key: 'title', value: 'Test' }]);
    expect(result.body).toBe('body');
  });

  it('reports invalid YAML but still returns the stripped body', () => {
    const result = parseMarkdownDocument('---\ntitle: [unclosed\n---\nbody');
    expect(result.error).toBeTruthy();
    expect(result.entries).toEqual([]);
    expect(result.raw).toBe('title: [unclosed');
    expect(result.body).toBe('body');
  });

  it('keeps empty front matter without rendering a card', () => {
    const result = parseMarkdownDocument('---\n\n---\nbody');
    expect(result.entries).toEqual([]);
    expect(result.error).toBeUndefined();
    expect(result.body).toBe('body');
  });
});
