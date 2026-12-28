import {
  InputRule,
  inputRules,
  textblockTypeInputRule,
  wrappingInputRule,
} from 'prosemirror-inputrules';
import { MarkType, NodeType } from 'prosemirror-model';
import { NodeSelection, TextSelection } from 'prosemirror-state';
import { inkwellSchema } from './schema';

function inlineMarkRule(regex: RegExp, markType: MarkType, leadingChar?: string): InputRule {
  return new InputRule(regex, (state, match, start, end) => {
    const content = match[1];
    if (!content) return null;
    const leadOffset =
      leadingChar && !match[0].startsWith(leadingChar) ? 1 : 0;
    const tr = state.tr;
    tr.replaceWith(start + leadOffset, end, inkwellSchema.text(content, [markType.create()]));
    tr.removeStoredMark(markType);
    return tr;
  });
}

function headingRule(nodeType: NodeType): InputRule {
  return textblockTypeInputRule(/^(#{1,6})\s$/, nodeType, (match) => ({
    level: match[1].length,
  }));
}

function blockquoteRule(nodeType: NodeType): InputRule {
  return wrappingInputRule(/^\s*>\s$/, nodeType);
}

function orderedListRule(nodeType: NodeType): InputRule {
  return wrappingInputRule(
    /^(\d+)\.\s$/,
    nodeType,
    (match) => ({ order: Number(match[1]) || 1 }),
    (match, node) => node.childCount + node.attrs.order === Number(match[1]),
  );
}

function bulletListRule(nodeType: NodeType): InputRule {
  return wrappingInputRule(/^\s*([-+*])\s$/, nodeType);
}

function taskListRule(): InputRule {
  return new InputRule(/^\s*[-+*]\s\[([ xX])\]\s$/, (state, match, start, end) => {
    const checked = match[1].toLowerCase() === 'x';
    const $start = state.doc.resolve(start);
    if ($start.parent.type !== inkwellSchema.nodes.paragraph) return null;
    const taskItem = inkwellSchema.nodes.task_item.create(
      { checked },
      inkwellSchema.nodes.paragraph.create(),
    );
    const taskList = inkwellSchema.nodes.task_list.create(null, [taskItem]);
    const tr = state.tr.replaceRangeWith($start.before(), end, taskList);
    // Move selection inside the newly created task item's paragraph
    const insidePos = Math.min($start.before() + 3, tr.doc.content.size);
    return tr.setSelection(TextSelection.near(tr.doc.resolve(insidePos)));
  });
}

function codeBlockRule(): InputRule {
  return textblockTypeInputRule(/^```([a-zA-Z0-9_+-]*)\s$/, inkwellSchema.nodes.code_block, (match) => ({
    language: match[1] || '',
  }));
}

function horizontalRuleInput(): InputRule {
  return new InputRule(/^(?:---|___|\*\*\*)\s$/, (state, _match, start, end) => {
    const $start = state.doc.resolve(start);
    if ($start.parent.type !== inkwellSchema.nodes.paragraph) return null;
    const tr = state.tr.replaceRangeWith(
      $start.before(),
      end,
      inkwellSchema.nodes.horizontal_rule.create(),
    );
    const afterHr = tr.mapping.map(end);
    tr.insert(afterHr, inkwellSchema.nodes.paragraph.create());
    return tr;
  });
}

function inlineMathRule(): InputRule {
  // Matches $formula$ (avoiding currency like $5 and $10 or empty $$)
  return new InputRule(/(?:^|[^$\\])\$([^\s$][^$]*?[^\s$]|[^\s$])\$$/, (state, match, start, end) => {
    const formula = match[1]?.trim();
    if (!formula) return null;
    // Preserve optional leading character matched before the opening $
    const full = match[0];
    const leadOffset = full.startsWith('$') ? 0 : 1;
    const node = inkwellSchema.nodes.math_inline.create({ formula });
    return state.tr.replaceWith(start + leadOffset, end, node);
  });
}

function blockMathRule(): InputRule {
  return new InputRule(/^\$\$\s$/, (state, _match, start, end) => {
    const $start = state.doc.resolve(start);
    if ($start.parent.type !== inkwellSchema.nodes.paragraph) return null;
    const blockStart = $start.before();
    const mathNode = inkwellSchema.nodes.math_block.create({ formula: '' });
    const tr = state.tr.replaceRangeWith(blockStart, end, mathNode);
    // Immediately select the new math block so its live KaTeX editor opens right away
    return tr.setSelection(NodeSelection.create(tr.doc, blockStart));
  });
}

/**
 * Builds Typora-style live Markdown input rules.
 */
export function buildInkwellInputRules() {
  return inputRules({
    rules: [
      headingRule(inkwellSchema.nodes.heading),
      blockquoteRule(inkwellSchema.nodes.blockquote),
      orderedListRule(inkwellSchema.nodes.ordered_list),
      taskListRule(),
      bulletListRule(inkwellSchema.nodes.bullet_list),
      codeBlockRule(),
      horizontalRuleInput(),
      blockMathRule(),
      inlineMathRule(),
      inlineMarkRule(/\*\*([^*]+)\*\*$/, inkwellSchema.marks.strong),
      inlineMarkRule(/~~([^~]+)~~$/, inkwellSchema.marks.strike),
      inlineMarkRule(/(?:^|[^*])\*([^*]+)\*$/, inkwellSchema.marks.em, '*'),
      inlineMarkRule(/`([^`]+)`$/, inkwellSchema.marks.code),
    ],
  });
}
