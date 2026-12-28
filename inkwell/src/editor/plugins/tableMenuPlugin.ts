import { Plugin, PluginKey } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import type { ActiveTableInfo } from '../../types/inkwell';

const tableMenuKey = new PluginKey('inkwell-table-menu');

function inspectActiveTable(view: EditorView): ActiveTableInfo | null {
  const { $from } = view.state.selection;
  let tableDepth = -1;
  let cellAlign: 'left' | 'center' | 'right' | null = null;

  for (let d = $from.depth; d > 0; d--) {
    const name = $from.node(d).type.name;
    if ((name === 'table_cell' || name === 'table_header') && cellAlign === null) {
      cellAlign = ($from.node(d).attrs.align as 'left' | 'center' | 'right' | null) || null;
    }
    if (name === 'table') {
      tableDepth = d;
      break;
    }
  }

  if (tableDepth < 0) return null;

  const tablePos = $from.before(tableDepth);
  const domNode = view.nodeDOM(tablePos) as HTMLElement | null;
  if (!domNode) return null;
  const rect = domNode.getBoundingClientRect();

  return {
    rect: {
      left: rect.left,
      top: rect.top,
      bottom: rect.bottom,
      right: rect.right,
    },
    currentAlign: cellAlign,
  };
}

export function createTableMenuPlugin(onTableChange: (info: ActiveTableInfo | null) => void) {
  return new Plugin({
    key: tableMenuKey,
    view() {
      return {
        update(view, prevState) {
          if (
            prevState &&
            prevState.doc.eq(view.state.doc) &&
            prevState.selection.eq(view.state.selection)
          ) {
            return;
          }
          onTableChange(inspectActiveTable(view));
        },
        destroy() {
          onTableChange(null);
        },
      };
    },
  });
}
