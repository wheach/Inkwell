import { Mark, Node as PMNode } from 'prosemirror-model';

function wrapInlineCode(text: string): string {
  // Choose a backtick fence longer than any consecutive backtick run inside the text
  const runs = text.match(/`+/g);
  const maxRun = runs ? Math.max(...runs.map((r) => r.length)) : 0;
  const fence = '`'.repeat(maxRun + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

function formatLinkDestination(href: string): string {
  if (/[\s()]/.test(href)) {
    return `<${href}>`;
  }
  return href;
}

function escapeMarkdownText(text: string, inTableCell = false): string {
  // Minimal escaping to keep source clean & human-readable
  let out = text.replace(/\\(?=[*_~`\[\]$\\])/g, '\\\\');
  if (inTableCell) {
    out = out.replace(/\|/g, '\\|').replace(/\n/g, '<br>');
  }
  return out;
}

function applyMarks(rawText: string, marks: readonly Mark[], inTableCell: boolean): string {
  const codeMark = marks.find((m) => m.type.name === 'code');
  let result = codeMark ? wrapInlineCode(rawText) : escapeMarkdownText(rawText, inTableCell);

  // Stable mark wrapping order: strike -> em -> strong -> link
  if (marks.some((m) => m.type.name === 'strike')) {
    result = `~~${result}~~`;
  }
  if (marks.some((m) => m.type.name === 'em')) {
    result = `*${result}*`;
  }
  if (marks.some((m) => m.type.name === 'strong')) {
    result = `**${result}**`;
  }
  const linkMark = marks.find((m) => m.type.name === 'link');
  if (linkMark) {
    const href = formatLinkDestination(String(linkMark.attrs.href || ''));
    const title = linkMark.attrs.title ? ` "${String(linkMark.attrs.title).replace(/"/g, '\\"')}"` : '';
    result = `[${result}](${href}${title})`;
  }
  return result;
}

function serializeInline(parent: PMNode, inTableCell = false): string {
  const parts: string[] = [];

  parent.forEach((child) => {
    switch (child.type.name) {
      case 'text': {
        parts.push(applyMarks(child.text || '', child.marks, inTableCell));
        break;
      }
      case 'hard_break': {
        parts.push(inTableCell ? '<br>' : '  \n');
        break;
      }
      case 'math_inline': {
        parts.push(`$${String(child.attrs.formula || '').trim()}$`);
        break;
      }
      case 'image': {
        const alt = String(child.attrs.alt || '').replace(/\]/g, '\\]');
        const src = formatLinkDestination(String(child.attrs.src || ''));
        const title = child.attrs.title
          ? ` "${String(child.attrs.title).replace(/"/g, '\\"')}"`
          : '';
        parts.push(`![${alt}](${src}${title})`);
        break;
      }
      default:
        break;
    }
  });

  return parts.join('');
}

function prefixLines(text: string, prefix: string): string {
  return text
    .split('\n')
    .map((line) => (line.length > 0 ? `${prefix}${line}` : prefix.trimEnd()))
    .join('\n');
}

function serializeListItem(item: PMNode, marker: string): string {
  const indent = ' '.repeat(marker.length);
  const blockStrings: string[] = [];
  item.forEach((child) => {
    blockStrings.push(serializeBlock(child));
  });

  if (blockStrings.length === 0) return marker.trimEnd();

  const first = blockStrings[0];
  const firstLines = first.split('\n');
  let out = `${marker}${firstLines[0]}`;
  if (firstLines.length > 1) {
    out +=
      '\n' +
      firstLines
        .slice(1)
        .map((l) => (l ? `${indent}${l}` : ''))
        .join('\n');
  }

  for (let i = 1; i < blockStrings.length; i++) {
    const sub = blockStrings[i];
    const isNestedList =
      item.child(i).type.name === 'bullet_list' ||
      item.child(i).type.name === 'ordered_list' ||
      item.child(i).type.name === 'task_list';
    const sep = isNestedList ? '\n' : '\n\n';
    out +=
      sep +
      sub
        .split('\n')
        .map((l) => (l ? `${indent}${l}` : ''))
        .join('\n');
  }

  return out;
}

function serializeTable(table: PMNode): string {
  const rows: Array<{ cells: string[]; aligns: Array<'left' | 'center' | 'right' | null> }> = [];

  table.forEach((row) => {
    const cells: string[] = [];
    const aligns: Array<'left' | 'center' | 'right' | null> = [];
    row.forEach((cell) => {
      const cellParts: string[] = [];
      cell.forEach((block) => {
        cellParts.push(serializeInline(block, true));
      });
      cells.push(cellParts.join('<br>').trim());
      aligns.push((cell.attrs.align as 'left' | 'center' | 'right' | null) || null);
    });
    rows.push({ cells, aligns });
  });

  if (rows.length === 0) return '';

  const colCount = Math.max(...rows.map((r) => r.cells.length));
  const normalizeRow = (cells: string[]) => {
    const padded = [...cells];
    while (padded.length < colCount) padded.push('');
    return `| ${padded.join(' | ')} |`;
  };

  const headerAligns = rows[0].aligns;
  const separatorCells: string[] = [];
  for (let c = 0; c < colCount; c++) {
    const align = headerAligns[c] || rows[1]?.aligns[c] || null;
    if (align === 'center') separatorCells.push(':---:');
    else if (align === 'right') separatorCells.push('---:');
    else if (align === 'left') separatorCells.push(':---');
    else separatorCells.push('---');
  }

  const lines: string[] = [normalizeRow(rows[0].cells), `| ${separatorCells.join(' | ')} |`];
  for (let r = 1; r < rows.length; r++) {
    lines.push(normalizeRow(rows[r].cells));
  }
  return lines.join('\n');
}

function serializeBlock(node: PMNode): string {
  switch (node.type.name) {
    case 'paragraph':
      return serializeInline(node);

    case 'heading': {
      const level = Math.min(6, Math.max(1, Number(node.attrs.level) || 1));
      return `${'#'.repeat(level)} ${serializeInline(node)}`;
    }

    case 'blockquote': {
      const inner: string[] = [];
      node.forEach((child) => inner.push(serializeBlock(child)));
      return prefixLines(inner.join('\n\n'), '> ');
    }

    case 'horizontal_rule':
      return '---';

    case 'code_block': {
      const lang = String(node.attrs.language || '').trim();
      const body = node.textContent;
      const runs = body.match(/`{3,}/g);
      const fenceLen = runs ? Math.max(...runs.map((r) => r.length)) + 1 : 3;
      const fence = '`'.repeat(fenceLen);
      return `${fence}${lang}\n${body}\n${fence}`;
    }

    case 'math_block': {
      const formula = String(node.attrs.formula || '').trim();
      return `$$\n${formula}\n$$`;
    }

    case 'bullet_list': {
      const items: string[] = [];
      node.forEach((item) => items.push(serializeListItem(item, '- ')));
      return items.join('\n');
    }

    case 'ordered_list': {
      let idx = Number(node.attrs.order) || 1;
      const items: string[] = [];
      node.forEach((item) => {
        items.push(serializeListItem(item, `${idx}. `));
        idx++;
      });
      return items.join('\n');
    }

    case 'task_list': {
      const items: string[] = [];
      node.forEach((item) => {
        const box = item.attrs.checked ? '- [x] ' : '- [ ] ';
        items.push(serializeListItem(item, box));
      });
      return items.join('\n');
    }

    case 'table':
      return serializeTable(node);

    default:
      return node.textContent;
  }
}

/**
 * Serializes a ProseMirror document node back into clean CommonMark + GFM + Math Markdown.
 */
export function serializeDocToMarkdown(doc: PMNode): string {
  const blocks: string[] = [];
  doc.forEach((child) => {
    blocks.push(serializeBlock(child));
  });
  const joined = blocks.join('\n\n').replace(/\n{3,}/g, '\n\n');
  return joined.length > 0 ? `${joined}\n` : '';
}
