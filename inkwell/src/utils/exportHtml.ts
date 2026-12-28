import katex from 'katex';
import { createMarkdownParser } from '../editor/markdownParser';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Extracts loaded KaTeX CSS rules directly from the running app stylesheet so exported HTML
 * stays self-contained and offline-readable without depending on external CDNs.
 */
function collectInlineKatexCss(): string {
  if (typeof document === 'undefined' || !document.styleSheets) {
    return '';
  }
  const chunks: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const rules = sheet.cssRules;
      if (!rules) continue;
      for (const rule of Array.from(rules)) {
        const text = rule.cssText;
        if (text.includes('.katex') && !text.startsWith('@font-face')) {
          chunks.push(text);
        }
      }
    } catch {
      // Ignore cross-origin stylesheets
    }
  }
  return chunks.join('\n');
}

/**
 * Renders Markdown + KaTeX math into a clean standalone offline-friendly HTML document.
 */
export function buildStandaloneHtml(title: string, markdown: string, isDark: boolean): string {
  const md = createMarkdownParser();
  const bodyHtml = renderMarkdownToSafeHtml(md, markdown);
  const inlineKatexCss = collectInlineKatexCss();

  const bg = isDark ? '#16181c' : '#fcfbf9';
  const fg = isDark ? '#e6e8ec' : '#1f2328';
  const muted = isDark ? '#a2aab6' : '#596069';
  const border = isDark ? '#2c313c' : '#e6e2da';
  const codeBg = isDark ? '#1e2128' : '#f3f1ec';
  const accent = isDark ? '#60a5fa' : '#2563eb';

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root { color-scheme: ${isDark ? 'dark' : 'light'}; }
    body {
      margin: 0;
      padding: 48px 24px 72px;
      background: ${bg};
      color: ${fg};
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 16px;
      line-height: 1.75;
    }
    article {
      max-width: 820px;
      margin: 0 auto;
    }
    h1, h2, h3, h4, h5, h6 {
      margin-top: 1.6em;
      margin-bottom: 0.6em;
      line-height: 1.35;
      font-weight: 600;
    }
    h1 { font-size: 2em; padding-bottom: 0.3em; border-bottom: 1px solid ${border}; }
    h2 { font-size: 1.5em; padding-bottom: 0.25em; border-bottom: 1px solid ${border}; }
    a { color: ${accent}; text-decoration: none; }
    a:hover { text-decoration: underline; }
    blockquote {
      margin: 1em 0;
      padding: 0.45em 1em;
      border-left: 3px solid ${accent};
      color: ${muted};
      background: ${codeBg};
      border-radius: 0 6px 6px 0;
    }
    code {
      font-family: "JetBrains Mono", "Cascadia Code", Consolas, monospace;
      font-size: 0.9em;
      background: ${codeBg};
      padding: 0.15em 0.4em;
      border-radius: 4px;
    }
    pre {
      background: ${codeBg};
      padding: 14px 18px;
      border-radius: 8px;
      overflow-x: auto;
      border: 1px solid ${border};
    }
    pre code { background: transparent; padding: 0; }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 1.2em 0;
    }
    th, td {
      border: 1px solid ${border};
      padding: 8px 12px;
      text-align: left;
    }
    th { background: ${codeBg}; font-weight: 600; }
    img { max-width: 100%; height: auto; border-radius: 6px; }
    hr { border: none; border-top: 1px solid ${border}; margin: 2em 0; }
    .math-block { margin: 1.2em 0; text-align: center; overflow-x: auto; }
    .katex { font: normal 1.12em "Cambria Math", "STIX Two Math", "Times New Roman", serif; line-height: 1.2; }
    .katex-mathml { position: absolute; clip: rect(1px, 1px, 1px, 1px); padding: 0; border: 0; height: 1px; width: 1px; overflow: hidden; }
${inlineKatexCss}
    @media print {
      body { background: #fff; color: #111; padding: 0; }
      article { max-width: none; }
    }
  </style>
</head>
<body>
  <article>
${bodyHtml}
  </article>
</body>
</html>`;
}

function renderMarkdownToSafeHtml(
  md: ReturnType<typeof createMarkdownParser>,
  markdown: string,
): string {
  md.renderer.rules.math_inline = (tokens, idx) => {
    try {
      return katex.renderToString(tokens[idx].content, {
        displayMode: false,
        throwOnError: false,
      });
    } catch {
      return `<code>${escapeHtml(tokens[idx].content)}</code>`;
    }
  };
  md.renderer.rules.math_block = (tokens, idx) => {
    try {
      return `<div class="math-block">${katex.renderToString(tokens[idx].content, {
        displayMode: true,
        throwOnError: false,
      })}</div>\n`;
    } catch {
      return `<pre><code>${escapeHtml(tokens[idx].content)}</code></pre>\n`;
    }
  };
  return md.render(markdown);
}
