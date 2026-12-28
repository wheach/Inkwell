import type { DocumentStats, OutlineItem } from '../types/inkwell';

/**
 * Counts CJK characters individually and Latin/alphanumeric words by whitespace/word boundary,
 * giving accurate mixed Chinese + English statistics similar to Typora.
 */
export function computeDocumentStats(markdown: string): DocumentStats {
  const clean = markdown
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[^\n]*/g, ''))
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');

  const cjkMatches = clean.match(/[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF\u3040-\u30FF\uAC00-\uD7AF]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;

  const withoutCjk = clean.replace(
    /[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF\u3040-\u30FF\uAC00-\uD7AF]/g,
    ' ',
  );
  const latinMatches = withoutCjk.match(/[A-Za-z0-9_'-]+/g);
  const latinCount = latinMatches ? latinMatches.length : 0;

  const words = cjkCount + latinCount;
  const chars = markdown.replace(/\r?\n/g, '').length;
  const lines = markdown.length === 0 ? 0 : markdown.split(/\r?\n/).length;

  // Mixed reading speed estimate: ~300 words/min
  const readingMinutes = words === 0 ? 0 : Math.max(1, Math.ceil(words / 300));

  return { words, chars, lines, readingMinutes };
}

/**
 * Extracts H1-H6 headings from Markdown text (ignoring headings inside fenced code blocks).
 */
export function extractOutlineFromMarkdown(markdown: string): OutlineItem[] {
  const items: OutlineItem[] = [];
  const lines = markdown.split(/\r?\n/);
  let inFence = false;
  let fenceMarker = '';
  let offset = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceMarker = marker;
      } else if (marker === fenceMarker) {
        inFence = false;
        fenceMarker = '';
      }
    } else if (!inFence) {
      const headingMatch = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const text = headingMatch[2]
          .replace(/`([^`]+)`/g, '$1')
          .replace(/\*\*([^*]+)\*\*/g, '$1')
          .replace(/\*([^*]+)\*/g, '$1')
          .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
          .trim();
        if (text) {
          items.push({
            id: `h-${i}-${items.length}`,
            level,
            text,
            pos: offset,
          });
        }
      }
    }
    offset += line.length + 1;
  }

  return items;
}
