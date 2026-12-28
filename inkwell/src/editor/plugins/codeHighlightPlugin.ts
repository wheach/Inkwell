import { Node as PMNode } from 'prosemirror-model';
import { Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { ensureHighlightRegistered } from '../highlight';

interface CodeHighlightState {
  decorations: DecorationSet;
  signature: string;
}

const codeHighlightKey = new PluginKey<CodeHighlightState>('inkwell-code-highlight');

interface HighlightToken {
  from: number;
  to: number;
  className: string;
}

function computeCodeBlocksSignature(doc: PMNode): string {
  const parts: string[] = [];
  doc.descendants((node) => {
    if (node.type.name === 'code_block') {
      parts.push(`${String(node.attrs.language || '')}:${node.textContent.length}:${node.textContent}`);
      return false;
    }
    return true;
  });
  return parts.join('\u0000');
}

function parseHighlightedHtmlToRanges(html: string, basePos: number): HighlightToken[] {
  const container = document.createElement('div');
  container.innerHTML = html;
  const tokens: HighlightToken[] = [];
  let offset = 0;

  function walk(node: Node, inheritedClass: string): void {
    if (node.nodeType === Node.TEXT_NODE) {
      const len = node.textContent?.length || 0;
      if (len > 0 && inheritedClass) {
        tokens.push({
          from: basePos + offset,
          to: basePos + offset + len,
          className: inheritedClass,
        });
      }
      offset += len;
      return;
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      const cls = el.className || inheritedClass;
      for (const child of Array.from(el.childNodes)) {
        walk(child, cls);
      }
    }
  }

  walk(container, '');
  return tokens;
}

function buildCodeDecorations(doc: PMNode): DecorationSet {
  const hljs = ensureHighlightRegistered();
  const decos: Decoration[] = [];

  doc.descendants((node, pos) => {
    if (node.type.name !== 'code_block') return true;
    const lang = String(node.attrs.language || '').trim().toLowerCase();
    const code = node.textContent;
    if (!lang || !code || code.length > 30000 || !hljs.getLanguage(lang)) {
      return false;
    }

    try {
      const highlighted = hljs.highlight(code, { language: lang, ignoreIllegals: true });
      const ranges = parseHighlightedHtmlToRanges(highlighted.value, pos + 1);
      for (const r of ranges) {
        if (r.from < r.to && r.to <= pos + 1 + code.length) {
          decos.push(Decoration.inline(r.from, r.to, { class: r.className }));
        }
      }
    } catch {
      // Fall back to plain code text silently
    }
    return false;
  });

  return DecorationSet.create(doc, decos);
}

/**
 * Non-destructive syntax highlighting plugin for code_block nodes using ProseMirror decorations.
 * Skips re-running highlight.js when edits occur outside code blocks by mapping existing decorations.
 */
export function createCodeHighlightPlugin() {
  return new Plugin<CodeHighlightState>({
    key: codeHighlightKey,
    state: {
      init(_config, state) {
        return {
          decorations: buildCodeDecorations(state.doc),
          signature: computeCodeBlocksSignature(state.doc),
        };
      },
      apply(tr, prev, _oldState, newState) {
        if (!tr.docChanged) return prev;
        const nextSig = computeCodeBlocksSignature(newState.doc);
        if (nextSig === prev.signature) {
          return {
            decorations: prev.decorations.map(tr.mapping, newState.doc),
            signature: prev.signature,
          };
        }
        return {
          decorations: buildCodeDecorations(newState.doc),
          signature: nextSig,
        };
      },
    },
    props: {
      decorations(state) {
        return codeHighlightKey.getState(state)?.decorations || DecorationSet.empty;
      },
    },
  });
}
