import { Node as PMNode } from 'prosemirror-model';
import { Plugin, PluginKey, TextSelection } from 'prosemirror-state';
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view';

export interface FindMatchRange {
  from: number;
  to: number;
}

export interface FindPluginState {
  query: string;
  caseSensitive: boolean;
  useRegex: boolean;
  matches: FindMatchRange[];
  activeIndex: number;
  error: string | null;
}

export const findPluginKey = new PluginKey<FindPluginState>('inkwell-find');

const INITIAL_FIND_STATE: FindPluginState = {
  query: '',
  caseSensitive: false,
  useRegex: false,
  matches: [],
  activeIndex: -1,
  error: null,
};

function computeMatches(
  doc: PMNode,
  query: string,
  caseSensitive: boolean,
  useRegex: boolean,
): { matches: FindMatchRange[]; error: string | null } {
  if (!query) return { matches: [], error: null };

  let regex: RegExp;
  try {
    const source = useRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    regex = new RegExp(source, caseSensitive ? 'g' : 'gi');
  } catch (e) {
    return { matches: [], error: e instanceof Error ? e.message : '正则表达式无效' };
  }

  const matches: FindMatchRange[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const text = node.textContent;
    if (!text) return false;

    // Map character offsets within textblock -> exact ProseMirror document positions
    const posMap: number[] = [];
    node.forEach((child, offset) => {
      if (child.isText && child.text) {
        for (let k = 0; k < child.text.length; k++) {
          posMap.push(pos + 1 + offset + k);
        }
      }
    });

    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      if (match[0].length === 0) {
        regex.lastIndex++;
        continue;
      }
      const startIdx = match.index;
      const endIdx = startIdx + match[0].length - 1;
      if (startIdx < posMap.length && endIdx < posMap.length) {
        matches.push({
          from: posMap[startIdx],
          to: posMap[endIdx] + 1,
        });
      }
      if (matches.length >= 2000) break;
    }
    return false;
  });

  return { matches, error: null };
}

export function createFindPlugin() {
  return new Plugin<FindPluginState>({
    key: findPluginKey,
    state: {
      init: () => INITIAL_FIND_STATE,
      apply(tr, prev, _oldState, newState) {
        const meta = tr.getMeta(findPluginKey) as
          | Partial<Pick<FindPluginState, 'query' | 'caseSensitive' | 'useRegex' | 'activeIndex'>>
          | undefined;

        if (!meta && !tr.docChanged) {
          return prev;
        }

        const query = meta?.query !== undefined ? meta.query : prev.query;
        const caseSensitive =
          meta?.caseSensitive !== undefined ? meta.caseSensitive : prev.caseSensitive;
        const useRegex = meta?.useRegex !== undefined ? meta.useRegex : prev.useRegex;

        const needsRecompute =
          tr.docChanged ||
          meta?.query !== undefined ||
          meta?.caseSensitive !== undefined ||
          meta?.useRegex !== undefined;

        const { matches, error } = needsRecompute
          ? computeMatches(newState.doc, query, caseSensitive, useRegex)
          : { matches: prev.matches, error: prev.error };

        let activeIndex = meta?.activeIndex !== undefined ? meta.activeIndex : prev.activeIndex;
        if (matches.length === 0) {
          activeIndex = -1;
        } else if (activeIndex < 0 || activeIndex >= matches.length) {
          activeIndex = 0;
        }

        return { query, caseSensitive, useRegex, matches, activeIndex, error };
      },
    },
    props: {
      decorations(state) {
        const pluginState = findPluginKey.getState(state);
        if (!pluginState || pluginState.matches.length === 0) return DecorationSet.empty;

        const decos = pluginState.matches.map((m, idx) =>
          Decoration.inline(m.from, m.to, {
            class:
              idx === pluginState.activeIndex
                ? 'ink-find-match ink-find-match-active'
                : 'ink-find-match',
          }),
        );
        return DecorationSet.create(state.doc, decos);
      },
    },
  });
}

export function updateFindQuery(
  view: EditorView,
  params: { query: string; caseSensitive: boolean; useRegex: boolean },
): FindPluginState {
  const tr = view.state.tr.setMeta(findPluginKey, { ...params, activeIndex: 0 });
  view.dispatch(tr);
  const next = findPluginKey.getState(view.state) || INITIAL_FIND_STATE;
  scrollToActiveMatch(view, next);
  return next;
}

export function stepFindMatch(view: EditorView, delta: 1 | -1): FindPluginState {
  const current = findPluginKey.getState(view.state) || INITIAL_FIND_STATE;
  if (current.matches.length === 0) return current;
  const nextIdx =
    (current.activeIndex + delta + current.matches.length) % current.matches.length;
  const tr = view.state.tr.setMeta(findPluginKey, { activeIndex: nextIdx });
  view.dispatch(tr);
  const next = findPluginKey.getState(view.state) || INITIAL_FIND_STATE;
  scrollToActiveMatch(view, next);
  return next;
}

export function replaceCurrentMatch(view: EditorView, replaceText: string): FindPluginState {
  const current = findPluginKey.getState(view.state) || INITIAL_FIND_STATE;
  if (current.matches.length === 0 || current.activeIndex < 0) return current;
  const target = current.matches[current.activeIndex];
  const tr = view.state.tr.insertText(replaceText, target.from, target.to);
  view.dispatch(tr);
  const next = findPluginKey.getState(view.state) || INITIAL_FIND_STATE;
  scrollToActiveMatch(view, next);
  return next;
}

export function replaceAllMatches(view: EditorView, replaceText: string): FindPluginState {
  const current = findPluginKey.getState(view.state) || INITIAL_FIND_STATE;
  if (current.matches.length === 0) return current;
  let tr = view.state.tr;
  // Iterate backwards to keep positions valid
  for (let i = current.matches.length - 1; i >= 0; i--) {
    const m = current.matches[i];
    tr = tr.insertText(replaceText, m.from, m.to);
  }
  view.dispatch(tr);
  return findPluginKey.getState(view.state) || INITIAL_FIND_STATE;
}

function scrollToActiveMatch(view: EditorView, state: FindPluginState): void {
  if (state.activeIndex < 0 || state.activeIndex >= state.matches.length) return;
  const target = state.matches[state.activeIndex];
  try {
    const tr = view.state.tr.setSelection(TextSelection.create(view.state.doc, target.from, target.to));
    view.dispatch(tr.scrollIntoView());
  } catch {
    // Ignore selection scroll edge cases
  }
}
