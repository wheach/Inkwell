import { Node as PMNode } from 'prosemirror-model';
import { EditorView, NodeView } from 'prosemirror-view';

/**
 * Interactive GFM Task List Item NodeView with a real clickable checkbox.
 */
export class TaskItemNodeView implements NodeView {
  dom: HTMLElement;
  contentDOM: HTMLElement;
  private node: PMNode;
  private readonly view: EditorView;
  private readonly getPos: () => number | undefined;
  private checkbox: HTMLInputElement;

  constructor(node: PMNode, view: EditorView, getPos: () => number | undefined) {
    this.node = node;
    this.view = view;
    this.getPos = getPos;

    this.dom = document.createElement('li');
    this.dom.className = `ink-task-item${node.attrs.checked ? ' is-checked' : ''}`;
    this.dom.setAttribute('data-task-item', 'true');
    this.dom.setAttribute('data-checked', node.attrs.checked ? 'true' : 'false');

    const checkWrap = document.createElement('label');
    checkWrap.className = 'ink-task-checkbox-wrap';
    checkWrap.contentEditable = 'false';

    this.checkbox = document.createElement('input');
    this.checkbox.type = 'checkbox';
    this.checkbox.className = 'ink-task-checkbox';
    this.checkbox.checked = Boolean(node.attrs.checked);
    this.checkbox.addEventListener('change', () => {
      const pos = this.getPos();
      if (typeof pos === 'number') {
        const tr = this.view.state.tr.setNodeMarkup(pos, undefined, {
          ...this.node.attrs,
          checked: this.checkbox.checked,
        });
        this.view.dispatch(tr);
      }
    });

    checkWrap.appendChild(this.checkbox);

    const body = document.createElement('div');
    body.className = 'ink-task-body';

    this.dom.append(checkWrap, body);
    this.contentDOM = body;
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    const checked = Boolean(node.attrs.checked);
    this.checkbox.checked = checked;
    this.dom.classList.toggle('is-checked', checked);
    this.dom.setAttribute('data-checked', checked ? 'true' : 'false');
    return true;
  }

  stopEvent(event: Event): boolean {
    return event.target === this.checkbox;
  }
}
