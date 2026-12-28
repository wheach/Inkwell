import MarkdownIt from 'markdown-it';
import type Token from 'markdown-it/lib/token.mjs';
import { Mark, Node as PMNode } from 'prosemirror-model';
import { inkwellSchema } from './schema';

/**
 * Adds Pandoc/Typora-compatible inline ($...$) and block ($$...$$) LaTeX math rules
 * to a markdown-it instance while avoiding false positives on currency amounts ($5 ... $10).
 */
function attachMathPlugin(md: MarkdownIt): void {
  // Block math: $$ ... $$ (single-line or multi-line)
  md.block.ruler.after('blockquote', 'math_block', (state, startLine, endLine, silent) => {
    const startPos = state.bMarks[startLine] + state.tShift[startLine];
    const maxPos = state.eMarks[startLine];
    if (startPos + 2 > maxPos) return false;
    if (state.src.slice(startPos, startPos + 2) !== '$$') return false;

    const firstLineRest = state.src.slice(startPos + 2, maxPos);

    // Single-line block math: $$ E = mc^2 $$
    const trimmedRest = firstLineRest.trim();
    if (trimmedRest.length > 0 && trimmedRest.endsWith('$$')) {
      const formula = trimmedRest.slice(0, -2).trim();
      if (silent) return true;
      const token = state.push('math_block', 'math', 0);
      token.block = true;
      token.content = formula;
      token.map = [startLine, startLine + 1];
      state.line = startLine + 1;
      return true;
    }

    // Multi-line block math
    let nextLine = startLine;
    let foundClosing = false;
    const contentLines: string[] = [];
    if (trimmedRest.length > 0) {
      contentLines.push(firstLineRest);
    }

    while (++nextLine < endLine) {
      const lineStart = state.bMarks[nextLine] + state.tShift[nextLine];
      const lineEnd = state.eMarks[nextLine];
      const lineText = state.src.slice(lineStart, lineEnd);
      const trimmed = lineText.trim();
      if (trimmed === '$$') {
        foundClosing = true;
        break;
      }
      if (trimmed.endsWith('$$') && !trimmed.endsWith('\\$$')) {
        const beforeClose = lineText.slice(0, lineText.lastIndexOf('$$')).trimEnd();
        if (beforeClose) contentLines.push(beforeClose);
        foundClosing = true;
        break;
      }
      contentLines.push(lineText);
    }

    if (!foundClosing) return false;
    if (silent) return true;

    const token = state.push('math_block', 'math', 0);
    token.block = true;
    token.content = contentLines.join('\n').trim();
    token.map = [startLine, nextLine + 1];
    state.line = nextLine + 1;
    return true;
  });

  // Inline math: $...$
  md.inline.ruler.after('escape', 'math_inline', (state, silent) => {
    const pos = state.pos;
    if (state.src.charCodeAt(pos) !== 0x24 /* $ */) return false;
    // Do not treat $$ as inline start
    if (state.src.charCodeAt(pos + 1) === 0x24) return false;

    const max = state.posMax;
    if (pos + 2 >= max) return false;

    // Opening $ must not be followed by space/tab/newline
    const afterOpen = state.src.charCodeAt(pos + 1);
    if (afterOpen === 0x20 || afterOpen === 0x09 || afterOpen === 0x0a) return false;

    // Find matching unescaped closing $
    let end = pos + 1;
    let found = -1;
    while (end < max) {
      const ch = state.src.charCodeAt(end);
      if (ch === 0x5c /* \ */) {
        end += 2;
        continue;
      }
      if (ch === 0x0a) {
        // Inline math does not cross hard newlines
        break;
      }
      if (ch === 0x24 /* $ */) {
        const beforeClose = state.src.charCodeAt(end - 1);
        const afterClose = end + 1 < max ? state.src.charCodeAt(end + 1) : 0;
        // Closing $ must not be preceded by space/tab and not followed by digit (avoids "$5 and $10")
        const isDigitAfter = afterClose >= 0x30 && afterClose <= 0x39;
        if (beforeClose !== 0x20 && beforeClose !== 0x09 && !isDigitAfter) {
          found = end;
          break;
        }
      }
      end++;
    }

    if (found === -1 || found === pos + 1) return false;

    const formula = state.src.slice(pos + 1, found).trim();
    if (!formula) return false;

    if (!silent) {
      const token = state.push('math_inline', 'math', 0);
      token.content = formula;
    }
    state.pos = found + 1;
    return true;
  });
}

export function createMarkdownParser(): MarkdownIt {
  const md = new MarkdownIt('default', {
    html: false,
    linkify: true,
    breaks: false,
  });
  attachMathPlugin(md);
  return md;
}

const sharedMd = createMarkdownParser();

function extractAlign(token: Token): 'left' | 'center' | 'right' | null {
  const style = token.attrGet('style') || '';
  if (style.includes('text-align:center')) return 'center';
  if (style.includes('text-align:right')) return 'right';
  if (style.includes('text-align:left')) return 'left';
  return null;
}

function parseInlineTokens(tokens: Token[]): PMNode[] {
  const result: PMNode[] = [];
  let activeMarks: readonly Mark[] = [];

  const pushMark = (mark: Mark) => {
    activeMarks = mark.addToSet(activeMarks);
  };
  const popMark = (typeName: string) => {
    activeMarks = activeMarks.filter((m) => m.type.name !== typeName);
  };

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    switch (token.type) {
      case 'text': {
        if (token.content) {
          result.push(inkwellSchema.text(token.content, activeMarks));
        }
        break;
      }
      case 'code_inline': {
        if (token.content) {
          const codeMark = inkwellSchema.marks.code.create();
          result.push(inkwellSchema.text(token.content, codeMark.addToSet(activeMarks)));
        }
        break;
      }
      case 'math_inline': {
        result.push(inkwellSchema.nodes.math_inline.create({ formula: token.content }));
        break;
      }
      case 'softbreak': {
        result.push(inkwellSchema.text('\n', activeMarks));
        break;
      }
      case 'hardbreak': {
        result.push(inkwellSchema.nodes.hard_break.create());
        break;
      }
      case 'strong_open':
        pushMark(inkwellSchema.marks.strong.create());
        break;
      case 'strong_close':
        popMark('strong');
        break;
      case 'em_open':
        pushMark(inkwellSchema.marks.em.create());
        break;
      case 'em_close':
        popMark('em');
        break;
      case 's_open':
        pushMark(inkwellSchema.marks.strike.create());
        break;
      case 's_close':
        popMark('strike');
        break;
      case 'link_open': {
        const href = token.attrGet('href') || '';
        const title = token.attrGet('title') || '';
        pushMark(inkwellSchema.marks.link.create({ href, title }));
        break;
      }
      case 'link_close':
        popMark('link');
        break;
      case 'image': {
        const src = token.attrGet('src') || '';
        const title = token.attrGet('title') || '';
        const alt =
          token.children
            ?.map((c) => c.content)
            .join('')
            .trim() ||
          token.content ||
          '';
        result.push(inkwellSchema.nodes.image.create({ src, alt, title }));
        break;
      }
      default: {
        if (token.content) {
          result.push(inkwellSchema.text(token.content, activeMarks));
        }
        break;
      }
    }
  }

  return result;
}

function findMatchingClose(tokens: Token[], openIndex: number, closeType: string): number {
  const openType = tokens[openIndex].type;
  let depth = 0;
  for (let i = openIndex; i < tokens.length; i++) {
    if (tokens[i].type === openType) depth++;
    else if (tokens[i].type === closeType) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return tokens.length - 1;
}

/**
 * Checks if a list item's first paragraph starts with a GFM checkbox "[ ] " or "[x] ".
 */
function stripTaskCheckbox(blocks: PMNode[]): { isTask: boolean; checked: boolean; blocks: PMNode[] } {
  if (blocks.length === 0 || blocks[0].type.name !== 'paragraph') {
    return { isTask: false, checked: false, blocks };
  }
  const firstPara = blocks[0];
  const firstChild = firstPara.firstChild;
  if (!firstChild || !firstChild.isText || !firstChild.text) {
    return { isTask: false, checked: false, blocks };
  }

  const match = firstChild.text.match(/^\[([ xX])\]\s+/);
  if (!match) {
    return { isTask: false, checked: false, blocks };
  }

  const checked = match[1].toLowerCase() === 'x';
  const remainingText = firstChild.text.slice(match[0].length);
  const newChildren: PMNode[] = [];
  if (remainingText.length > 0) {
    newChildren.push(inkwellSchema.text(remainingText, firstChild.marks));
  }
  for (let i = 1; i < firstPara.childCount; i++) {
    newChildren.push(firstPara.child(i));
  }

  const nextFirstPara = inkwellSchema.nodes.paragraph.create(null, newChildren);
  return {
    isTask: true,
    checked,
    blocks: [nextFirstPara, ...blocks.slice(1)],
  };
}

function parseBlockTokens(tokens: Token[], start = 0, end = tokens.length): PMNode[] {
  const blocks: PMNode[] = [];
  let i = start;

  while (i < end) {
    const token = tokens[i];

    switch (token.type) {
      case 'heading_open': {
        const level = Math.min(6, Math.max(1, Number(token.tag.slice(1)) || 1));
        const closeIdx = findMatchingClose(tokens, i, 'heading_close');
        const inlineToken = tokens[i + 1];
        const inlineNodes =
          inlineToken && inlineToken.type === 'inline' && inlineToken.children
            ? parseInlineTokens(inlineToken.children)
            : [];
        blocks.push(inkwellSchema.nodes.heading.create({ level }, inlineNodes));
        i = closeIdx + 1;
        break;
      }

      case 'paragraph_open': {
        const closeIdx = findMatchingClose(tokens, i, 'paragraph_close');
        const inlineToken = tokens[i + 1];
        const inlineNodes =
          inlineToken && inlineToken.type === 'inline' && inlineToken.children
            ? parseInlineTokens(inlineToken.children)
            : [];
        blocks.push(inkwellSchema.nodes.paragraph.create(null, inlineNodes));
        i = closeIdx + 1;
        break;
      }

      case 'blockquote_open': {
        const closeIdx = findMatchingClose(tokens, i, 'blockquote_close');
        const inner = parseBlockTokens(tokens, i + 1, closeIdx);
        blocks.push(
          inkwellSchema.nodes.blockquote.create(
            null,
            inner.length > 0 ? inner : [inkwellSchema.nodes.paragraph.create()],
          ),
        );
        i = closeIdx + 1;
        break;
      }

      case 'fence':
      case 'code_block': {
        const lang = token.info ? token.info.trim().split(/\s+/)[0] : '';
        const text = token.content.replace(/\n$/, '');
        blocks.push(
          inkwellSchema.nodes.code_block.create(
            { language: lang },
            text ? inkwellSchema.text(text) : null,
          ),
        );
        i++;
        break;
      }

      case 'math_block': {
        blocks.push(inkwellSchema.nodes.math_block.create({ formula: token.content }));
        i++;
        break;
      }

      case 'hr': {
        blocks.push(inkwellSchema.nodes.horizontal_rule.create());
        i++;
        break;
      }

      case 'bullet_list_open': {
        const closeIdx = findMatchingClose(tokens, i, 'bullet_list_close');
        const rawItems: Array<{ isTask: boolean; checked: boolean; blocks: PMNode[] }> = [];
        let cursor = i + 1;
        while (cursor < closeIdx) {
          if (tokens[cursor].type === 'list_item_open') {
            const itemClose = findMatchingClose(tokens, cursor, 'list_item_close');
            const itemBlocks = parseBlockTokens(tokens, cursor + 1, itemClose);
            const normalized =
              itemBlocks.length > 0 && itemBlocks[0].type.name === 'paragraph'
                ? itemBlocks
                : [inkwellSchema.nodes.paragraph.create(), ...itemBlocks];
            rawItems.push(stripTaskCheckbox(normalized));
            cursor = itemClose + 1;
          } else {
            cursor++;
          }
        }

        const allTasks = rawItems.length > 0 && rawItems.every((item) => item.isTask);
        if (allTasks) {
          const taskItems = rawItems.map((item) =>
            inkwellSchema.nodes.task_item.create({ checked: item.checked }, item.blocks),
          );
          blocks.push(inkwellSchema.nodes.task_list.create(null, taskItems));
        } else if (rawItems.length > 0) {
          const listItems = rawItems.map((item) =>
            inkwellSchema.nodes.list_item.create(null, item.blocks),
          );
          blocks.push(inkwellSchema.nodes.bullet_list.create(null, listItems));
        }
        i = closeIdx + 1;
        break;
      }

      case 'ordered_list_open': {
        const closeIdx = findMatchingClose(tokens, i, 'ordered_list_close');
        const order = Number(token.attrGet('start')) || 1;
        const listItems: PMNode[] = [];
        let cursor = i + 1;
        while (cursor < closeIdx) {
          if (tokens[cursor].type === 'list_item_open') {
            const itemClose = findMatchingClose(tokens, cursor, 'list_item_close');
            const itemBlocks = parseBlockTokens(tokens, cursor + 1, itemClose);
            const normalized =
              itemBlocks.length > 0 && itemBlocks[0].type.name === 'paragraph'
                ? itemBlocks
                : [inkwellSchema.nodes.paragraph.create(), ...itemBlocks];
            listItems.push(inkwellSchema.nodes.list_item.create(null, normalized));
            cursor = itemClose + 1;
          } else {
            cursor++;
          }
        }
        if (listItems.length > 0) {
          blocks.push(inkwellSchema.nodes.ordered_list.create({ order }, listItems));
        }
        i = closeIdx + 1;
        break;
      }

      case 'table_open': {
        const closeIdx = findMatchingClose(tokens, i, 'table_close');
        const rows: PMNode[] = [];
        let cursor = i + 1;
        while (cursor < closeIdx) {
          if (tokens[cursor].type === 'tr_open') {
            const trClose = findMatchingClose(tokens, cursor, 'tr_close');
            const cells: PMNode[] = [];
            let cellCursor = cursor + 1;
            while (cellCursor < trClose) {
              const ct = tokens[cellCursor];
              if (ct.type === 'th_open' || ct.type === 'td_open') {
                const closeName = ct.type === 'th_open' ? 'th_close' : 'td_close';
                const cellClose = findMatchingClose(tokens, cellCursor, closeName);
                const inlineTok = tokens[cellCursor + 1];
                const inlineNodes =
                  inlineTok && inlineTok.type === 'inline' && inlineTok.children
                    ? parseInlineTokens(inlineTok.children)
                    : [];
                const para = inkwellSchema.nodes.paragraph.create(null, inlineNodes);
                const nodeType =
                  ct.type === 'th_open'
                    ? inkwellSchema.nodes.table_header
                    : inkwellSchema.nodes.table_cell;
                cells.push(nodeType.create({ align: extractAlign(ct) }, [para]));
                cellCursor = cellClose + 1;
              } else {
                cellCursor++;
              }
            }
            if (cells.length > 0) {
              rows.push(inkwellSchema.nodes.table_row.create(null, cells));
            }
            cursor = trClose + 1;
          } else {
            cursor++;
          }
        }
        if (rows.length > 0) {
          blocks.push(inkwellSchema.nodes.table.create(null, rows));
        }
        i = closeIdx + 1;
        break;
      }

      default:
        i++;
        break;
    }
  }

  return blocks;
}

/**
 * Parses CommonMark + GFM + LaTeX Math markdown into a valid ProseMirror document node.
 */
export function parseMarkdownToDoc(markdown: string): PMNode {
  try {
    const normalized = markdown.replace(/\r\n/g, '\n');
    const tokens = sharedMd.parse(normalized, {});
    const blocks = parseBlockTokens(tokens);
    return inkwellSchema.nodes.doc.create(
      null,
      blocks.length > 0 ? blocks : [inkwellSchema.nodes.paragraph.create()],
    );
  } catch {
    // Graceful degradation on malformed input: preserve raw text safely
    return inkwellSchema.nodes.doc.create(null, [
      inkwellSchema.nodes.paragraph.create(
        null,
        markdown ? [inkwellSchema.text(markdown)] : [],
      ),
    ]);
  }
}
