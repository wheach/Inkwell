import { describe, expect, it } from 'vitest';
import { parseMarkdownToDoc } from '../editor/markdownParser';
import { serializeDocToMarkdown } from '../editor/markdownSerializer';

describe('Markdown <-> ProseMirror round-trip fidelity', () => {
  it('preserves headings, emphasis, bold, strike, inline code, links, and images', () => {
    const input = [
      '# 一级标题',
      '',
      '包含 **加粗**、*斜体*、~~删除线~~ 与 `inline_code` 以及 [Tauri](https://v2.tauri.app/)。',
      '',
      '![示例图片](./assets/demo.png)',
    ].join('\n');

    const doc = parseMarkdownToDoc(input);
    const output = serializeDocToMarkdown(doc).trim();

    expect(output).toContain('# 一级标题');
    expect(output).toContain('**加粗**');
    expect(output).toContain('*斜体*');
    expect(output).toContain('~~删除线~~');
    expect(output).toContain('`inline_code`');
    expect(output).toContain('[Tauri](https://v2.tauri.app/)');
    expect(output).toContain('![示例图片](./assets/demo.png)');
  });

  it('parses and serializes inline and block LaTeX math while ignoring currency amounts', () => {
    const input = [
      '质能方程 $E = mc^2$，但是价格是 $5 和 $10 美元。',
      '',
      '$$',
      '\\int_0^\\infty e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2}',
      '$$',
    ].join('\n');

    const doc = parseMarkdownToDoc(input);
    let inlineMathCount = 0;
    let blockMathCount = 0;

    doc.descendants((node) => {
      if (node.type.name === 'math_inline') inlineMathCount++;
      if (node.type.name === 'math_block') blockMathCount++;
      return true;
    });

    expect(inlineMathCount).toBe(1);
    expect(blockMathCount).toBe(1);

    const output = serializeDocToMarkdown(doc);
    expect(output).toContain('$E = mc^2$');
    expect(output).toContain('$5 和 $10');
    expect(output).toContain('$$\n\\int_0^\\infty e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2}\n$$');
  });

  it('supports single-line block math $$...$$', () => {
    const doc = parseMarkdownToDoc('$$a^2 + b^2 = c^2$$');
    expect(doc.firstChild?.type.name).toBe('math_block');
    expect(doc.firstChild?.attrs.formula).toBe('a^2 + b^2 = c^2');
  });

  it('preserves GFM task lists with checked states', () => {
    const input = ['- [x] 已完成任务', '- [ ] 待办任务'].join('\n');
    const doc = parseMarkdownToDoc(input);
    expect(doc.firstChild?.type.name).toBe('task_list');

    const output = serializeDocToMarkdown(doc).trim();
    expect(output).toBe(input);
  });

  it('preserves GFM tables and column alignments', () => {
    const input = [
      '| 左对齐 | 居中 | 右对齐 |',
      '| :--- | :---: | ---: |',
      '| A | B | C |',
      '| 1 | 2 | 3 |',
    ].join('\n');

    const doc = parseMarkdownToDoc(input);
    const output = serializeDocToMarkdown(doc).trim();
    expect(output).toBe(input);
  });

  it('handles code blocks containing triple backticks with dynamic fence length', () => {
    const input = ['````markdown', '```js', 'console.log(1)', '```', '````'].join('\n');
    const doc = parseMarkdownToDoc(input);
    const output = serializeDocToMarkdown(doc).trim();
    expect(output).toBe(input);
  });

  it('keeps link href/title clean across DOM serialization without leaking hover tooltip', () => {
    const input = '[Tauri 官方文档](https://v2.tauri.app/)';
    const doc = parseMarkdownToDoc(input);
    const output = serializeDocToMarkdown(doc).trim();
    expect(output).toBe(input);
    expect(output).not.toContain('按住 Ctrl');
  });
});
