import { describe, expect, it } from 'vitest';
import { buildStandaloneHtml } from '../utils/exportHtml';
import { computeDocumentStats, extractOutlineFromMarkdown } from '../utils/markdownStats';
import {
  computeRelativePath,
  detectFileKindByName,
  formatAssetFolderPreview,
  formatFileSize,
  resolveRelativeVirtualPath,
  rewriteMigratedImagePaths,
} from '../utils/pathUtils';
import {
  classifyLinkTarget,
  isHttpUrl,
  sanitizeLinkHref,
  slugifyHeading,
  validateExternalUrl,
} from '../utils/urlSecurity';

describe('URL security validation', () => {
  it('allows only http, https, and mailto external URLs', () => {
    expect(validateExternalUrl('https://v2.tauri.app/').valid).toBe(true);
    expect(validateExternalUrl('http://localhost:1420').valid).toBe(true);
    expect(validateExternalUrl('mailto:dev@inkwell.io').valid).toBe(true);
    expect(validateExternalUrl('www.example.com').normalized).toBe('https://www.example.com/');

    expect(validateExternalUrl('javascript:alert(1)').valid).toBe(false);
    expect(validateExternalUrl('file:///C:/Windows/System32/calc.exe').valid).toBe(false);
    expect(validateExternalUrl('data:text/html,<script>alert(1)</script>').valid).toBe(false);
    expect(validateExternalUrl('vbscript:msgbox(1)').valid).toBe(false);
  });

  it('detects http URLs for paste-on-selection and blocks XSS hrefs', () => {
    expect(isHttpUrl('https://github.com/tauri-apps/tauri')).toBe(true);
    expect(isHttpUrl('not a url')).toBe(false);
    expect(sanitizeLinkHref('javascript:void(0)').valid).toBe(false);
    expect(sanitizeLinkHref('./guide.md').valid).toBe(true);
  });

  it('classifies external, anchor, local, file://, and dangerous link targets', () => {
    expect(classifyLinkTarget('https://v2.tauri.app/')).toEqual({
      kind: 'external',
      url: 'https://v2.tauri.app/',
    });
    expect(classifyLinkTarget('#1-数学公式实时渲染')).toEqual({
      kind: 'anchor',
      anchor: '1-数学公式实时渲染',
    });
    expect(classifyLinkTarget('./guide.md#install')).toEqual({
      kind: 'local',
      rawPath: './guide.md',
      anchor: 'install',
    });
    expect(classifyLinkTarget('F:\\docs\\notes.md')).toEqual({
      kind: 'local',
      rawPath: 'F:\\docs\\notes.md',
      anchor: undefined,
    });
    expect(classifyLinkTarget('file:///C:/docs/a.md').kind).toBe('local');
    expect(classifyLinkTarget('javascript:alert(1)').kind).toBe('invalid');
    expect(slugifyHeading('1. 数学公式实时渲染（KaTeX）')).toBe('1-数学公式实时渲染katex');
  });
});

describe('Multi-format detection & path utilities', () => {
  it('detects file kinds, relative paths, virtual resolution, and sizes', () => {
    expect(detectFileKindByName('README.md')).toBe('markdown');
    expect(detectFileKindByName('chart.PNG')).toBe('image');
    expect(detectFileKindByName('paper.pdf')).toBe('pdf');
    expect(detectFileKindByName('config.json')).toBe('text');
    expect(detectFileKindByName('archive.zip')).toBe('binary');

    expect(computeRelativePath('F:\\docs', 'F:\\docs\\sub\\a.md')).toBe('sub/a.md');
    expect(resolveRelativeVirtualPath('/demo/sub/a.md', '../b.md')).toBe('/demo/b.md');
    expect(formatFileSize(1536)).toBe('1.5 KB');
  });
});

describe('Markdown stats & outline extraction', () => {
  it('accurately counts mixed CJK characters and English words', () => {
    const stats = computeDocumentStats('你好世界 hello world 2026');
    expect(stats.words).toBe(7); // 4 CJK chars + 3 Latin/number words
    expect(stats.readingMinutes).toBe(1);
  });

  it('extracts headings while ignoring # lines inside fenced code blocks', () => {
    const md = [
      '# 标题一',
      '```bash',
      '# 这是代码注释，不是标题',
      '```',
      '## 标题二',
      '### 标题三',
    ].join('\n');

    const outline = extractOutlineFromMarkdown(md);
    expect(outline.map((o) => [o.level, o.text])).toEqual([
      [1, '标题一'],
      [2, '标题二'],
      [3, '标题三'],
    ]);
  });
});

describe('Image asset path helpers & standalone HTML export', () => {
  it('rewrites migrated temporary image paths safely (both Windows and POSIX slashes)', () => {
    const md = '![a](C:\\temp\\pic1.png)\n![b](inkwell-temp://pic2.png)';
    const updated = rewriteMigratedImagePaths(md, [
      {
        oldPath: 'C:\\temp\\pic1.png',
        newRelativePath: './assets/pic1.png',
        newAbsolutePath: '/docs/assets/pic1.png',
      },
      {
        oldPath: 'inkwell-temp://pic2.png',
        newRelativePath: './assets/pic2.png',
        newAbsolutePath: '/docs/assets/pic2.png',
      },
    ]);
    expect(updated).toBe('![a](./assets/pic1.png)\n![b](./assets/pic2.png)');
  });

  it('formats asset folder rule previews cleanly', () => {
    expect(formatAssetFolderPreview('assets', 'notes.md')).toBe('./assets/');
    expect(formatAssetFolderPreview('filename_assets', 'notes.md')).toBe('./notes.assets/');
  });

  it('exports standalone offline HTML with rendered KaTeX markup and no CDN dependency', () => {
    const html = buildStandaloneHtml('测试文档', '# 标题\n\n公式：$x^2 + y^2 = z^2$', false);
    expect(html).toContain('<title>测试文档</title>');
    expect(html).toContain('<h1>标题</h1>');
    expect(html).toContain('katex');
    expect(html).not.toContain('cdn.jsdelivr.net');
  });
});
