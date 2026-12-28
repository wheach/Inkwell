import {
  baseKeymap,
  chainCommands,
  exitCode,
  joinDown,
  joinUp,
  lift,
  setBlockType,
  toggleMark,
  wrapIn,
} from 'prosemirror-commands';
import { redo, undo } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { liftListItem, sinkListItem, splitListItem } from 'prosemirror-schema-list';
import { Command, NodeSelection, TextSelection } from 'prosemirror-state';
import { goToNextCell } from 'prosemirror-tables';
import { inkwellSchema } from './schema';

export interface EditorKeymapCallbacks {
  onOpenLinkInsert?: () => void;
  onInsertTable?: () => void;
  onImportImage?: () => void;
}

const insertHardBreak: Command = (state, dispatch) => {
  if (dispatch) {
    dispatch(state.tr.replaceSelectionWith(inkwellSchema.nodes.hard_break.create()).scrollIntoView());
  }
  return true;
};

const insertMathBlock: Command = (state, dispatch) => {
  const { $from } = state.selection;
  const insertPos = $from.depth > 0 ? $from.after(1) : state.doc.content.size;
  if (dispatch) {
    const mathNode = inkwellSchema.nodes.math_block.create({ formula: '' });
    const tr = state.tr.insert(insertPos, mathNode);
    tr.setSelection(NodeSelection.create(tr.doc, insertPos));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

const insertInlineMath: Command = (state, dispatch) => {
  if (dispatch) {
    const selectedText = state.doc.textBetween(state.selection.from, state.selection.to, ' ');
    const from = state.selection.from;
    const node = inkwellSchema.nodes.math_inline.create({ formula: selectedText.trim() });
    const tr = state.tr.replaceSelectionWith(node);
    tr.setSelection(NodeSelection.create(tr.doc, from));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

const handleBlockMathEnter: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || $from.parent.type !== inkwellSchema.nodes.paragraph) return false;
  if ($from.parent.textContent.trim() !== '$$') return false;

  if (dispatch) {
    const blockStart = $from.before();
    const blockEnd = $from.after();
    const mathNode = inkwellSchema.nodes.math_block.create({ formula: '' });
    const tr = state.tr.replaceRangeWith(blockStart, blockEnd, mathNode);
    tr.setSelection(NodeSelection.create(tr.doc, blockStart));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

const handleCodeFenceEnter: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || $from.parent.type !== inkwellSchema.nodes.paragraph) return false;
  const match = $from.parent.textContent.match(/^```([a-zA-Z0-9_+-]*)$/);
  if (!match) return false;

  if (dispatch) {
    const blockStart = $from.before();
    const blockEnd = $from.after();
    const codeNode = inkwellSchema.nodes.code_block.create({ language: match[1] || '' });
    const tr = state.tr.replaceRangeWith(blockStart, blockEnd, codeNode);
    tr.setSelection(TextSelection.near(tr.doc.resolve(blockStart + 1)));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

const insertCodeBlock: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if ($from.parent.type === inkwellSchema.nodes.code_block) {
    return exitCode(state, dispatch);
  }
  return setBlockType(inkwellSchema.nodes.code_block, { language: '' })(state, dispatch);
};

const indentInCodeBlock: Command = (state, dispatch) => {
  if (state.selection.$from.parent.type !== inkwellSchema.nodes.code_block) return false;
  if (dispatch) {
    dispatch(state.tr.insertText('  '));
  }
  return true;
};

const handleEnter = chainCommands(
  handleBlockMathEnter,
  handleCodeFenceEnter,
  splitListItem(inkwellSchema.nodes.list_item),
  splitListItem(inkwellSchema.nodes.task_item),
);

const handleTab = chainCommands(
  goToNextCell(1),
  indentInCodeBlock,
  sinkListItem(inkwellSchema.nodes.list_item),
  sinkListItem(inkwellSchema.nodes.task_item),
);

const handleShiftTab = chainCommands(
  goToNextCell(-1),
  liftListItem(inkwellSchema.nodes.list_item),
  liftListItem(inkwellSchema.nodes.task_item),
);

const toggleHeadingLevel = (level: number): Command => (state, dispatch) => {
  const { $from } = state.selection;
  if ($from.parent.type === inkwellSchema.nodes.heading && $from.parent.attrs.level === level) {
    return setBlockType(inkwellSchema.nodes.paragraph)(state, dispatch);
  }
  return setBlockType(inkwellSchema.nodes.heading, { level })(state, dispatch);
};

export function buildInkwellKeymaps(callbacks: EditorKeymapCallbacks = {}) {
  const bindings: Record<string, Command> = {
    'Mod-z': undo,
    'Mod-y': redo,
    'Mod-Shift-z': redo,

    // Text formatting (Typora conventions)
    'Mod-b': toggleMark(inkwellSchema.marks.strong),
    'Mod-i': toggleMark(inkwellSchema.marks.em),
    'Mod-Shift-x': toggleMark(inkwellSchema.marks.strike),
    'Mod-`': toggleMark(inkwellSchema.marks.code),

    // Headings Ctrl+1..6 (press twice on same heading to restore normal paragraph), Ctrl+Shift+0 paragraph
    'Mod-Shift-0': setBlockType(inkwellSchema.nodes.paragraph),
    'Mod-1': toggleHeadingLevel(1),
    'Mod-2': toggleHeadingLevel(2),
    'Mod-3': toggleHeadingLevel(3),
    'Mod-4': toggleHeadingLevel(4),
    'Mod-5': toggleHeadingLevel(5),
    'Mod-6': toggleHeadingLevel(6),

    // Blocks & math
    'Mod-Shift-q': wrapIn(inkwellSchema.nodes.blockquote),
    'Mod-Shift-k': insertCodeBlock,
    'Mod-Shift-m': insertMathBlock,
    'Mod-Alt-m': insertInlineMath,
    'Mod-Enter': exitCode,
    'Shift-Enter': chainCommands(exitCode, insertHardBreak),
    Enter: handleEnter,
    Tab: handleTab,
    'Shift-Tab': handleShiftTab,
    'Alt-ArrowUp': joinUp,
    'Alt-ArrowDown': joinDown,
    'Mod-[': lift,

    // Interactive insertions
    'Mod-k': () => {
      callbacks.onOpenLinkInsert?.();
      return true;
    },
    'Mod-t': () => {
      callbacks.onInsertTable?.();
      return true;
    },
    'Mod-Shift-i': () => {
      callbacks.onImportImage?.();
      return true;
    },
  };

  return [keymap(bindings), keymap(baseKeymap)];
}
