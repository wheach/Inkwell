import katex from 'katex';
import { Node as PMNode } from 'prosemirror-model';
import { TextSelection } from 'prosemirror-state';
import { EditorView, NodeView } from 'prosemirror-view';

/**
 * Typora-inspired KaTeX NodeView for both inline ($...$) and block ($$...$$) LaTeX math.
 * - Collapsed state: crisp KaTeX rendering
 * - Editing state: native input/textarea (full IME & copy/paste support) + live KaTeX preview + friendly error badge
 */
export class MathNodeView implements NodeView {
  dom: HTMLElement;
  private node: PMNode;
  private readonly view: EditorView;
  private readonly getPos: () => number | undefined;
  private readonly isBlock: boolean;

  private isEditing = false;
  private draftFormula: string;
  private displayEl: HTMLElement;
  private editorWrap: HTMLElement;
  private inputEl: HTMLInputElement | HTMLTextAreaElement;
  private previewEl: HTMLElement;
  private errorEl: HTMLElement;

  constructor(node: PMNode, view: EditorView, getPos: () => number | undefined, isBlock: boolean) {
    this.node = node;
    this.view = view;
    this.getPos = getPos;
    this.isBlock = isBlock;
    this.draftFormula = String(node.attrs.formula || '');

    this.dom = document.createElement(isBlock ? 'div' : 'span');
    this.dom.className = isBlock ? 'ink-math-block-wrap' : 'ink-math-inline-wrap';
    this.dom.contentEditable = 'false';

    // Display element
    this.displayEl = document.createElement(isBlock ? 'div' : 'span');
    this.displayEl.className = isBlock ? 'ink-math-block-display' : 'ink-math-inline-display';
    this.displayEl.title = '点击编辑 LaTeX 数学公式';
    this.displayEl.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.enterEditMode();
    });

    // Editor container
    this.editorWrap = document.createElement(isBlock ? 'div' : 'span');
    this.editorWrap.className = isBlock ? 'ink-math-block-editor' : 'ink-math-inline-editor';
    this.editorWrap.style.display = 'none';

    if (isBlock) {
      const topFence = document.createElement('div');
      topFence.className = 'ink-math-fence';
      topFence.textContent = '$$';

      const textarea = document.createElement('textarea');
      textarea.className = 'ink-math-textarea';
      textarea.placeholder = '输入 LaTeX 块级公式，例如：\\int_0^\\infty e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2}';
      textarea.rows = 2;
      textarea.spellcheck = false;
      this.inputEl = textarea;

      const bottomFence = document.createElement('div');
      bottomFence.className = 'ink-math-fence ink-math-fence-footer';
      bottomFence.innerHTML = '<span>$$</span><span class="ink-math-hint">Ctrl+Enter 或 Esc 完成预览</span>';

      this.previewEl = document.createElement('div');
      this.previewEl.className = 'ink-math-live-preview';

      this.errorEl = document.createElement('div');
      this.errorEl.className = 'ink-math-error';

      this.editorWrap.append(topFence, textarea, bottomFence, this.previewEl, this.errorEl);
    } else {
      const openDollar = document.createElement('span');
      openDollar.className = 'ink-math-delim';
      openDollar.textContent = '$';

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'ink-math-input';
      input.placeholder = 'E = mc^2';
      input.spellcheck = false;
      this.inputEl = input;

      const closeDollar = document.createElement('span');
      closeDollar.className = 'ink-math-delim';
      closeDollar.textContent = '$';

      const popover = document.createElement('span');
      popover.className = 'ink-math-inline-popover';

      this.previewEl = document.createElement('span');
      this.previewEl.className = 'ink-math-inline-preview';

      this.errorEl = document.createElement('span');
      this.errorEl.className = 'ink-math-error';

      popover.append(this.previewEl, this.errorEl);
      this.editorWrap.append(openDollar, input, closeDollar, popover);
    }

    this.bindInputEvents();
    this.dom.append(this.displayEl, this.editorWrap);
    this.renderDisplay(this.draftFormula);
  }

  private bindInputEvents(): void {
    this.inputEl.addEventListener('input', () => {
      this.draftFormula = this.inputEl.value;
      this.autoSizeInput();
      this.renderPreview(this.draftFormula);
    });

    this.inputEl.addEventListener('keydown', (e: Event) => {
      const ke = e as KeyboardEvent;
      // Never intercept while IME composition is active
      if (ke.isComposing) return;

      if (ke.key === 'Escape') {
        ke.preventDefault();
        ke.stopPropagation();
        this.commitAndClose(true);
        return;
      }

      if (!this.isBlock && ke.key === 'Enter') {
        ke.preventDefault();
        ke.stopPropagation();
        this.commitAndClose(true);
        return;
      }

      if (this.isBlock && ke.key === 'Enter' && (ke.ctrlKey || ke.metaKey)) {
        ke.preventDefault();
        ke.stopPropagation();
        this.commitAndClose(true);
        return;
      }

      if (ke.key === 'Backspace' && this.inputEl.value.length === 0) {
        ke.preventDefault();
        ke.stopPropagation();
        this.deleteSelf();
      }
    });

    this.inputEl.addEventListener('blur', () => {
      if (this.isEditing) {
        this.commitAndClose(false);
      }
    });
  }

  private autoSizeInput(): void {
    if (this.isBlock && this.inputEl instanceof HTMLTextAreaElement) {
      this.inputEl.style.height = 'auto';
      this.inputEl.style.height = `${Math.max(54, this.inputEl.scrollHeight)}px`;
    } else if (!this.isBlock && this.inputEl instanceof HTMLInputElement) {
      const len = Math.max(8, Math.min(48, this.inputEl.value.length + 2));
      this.inputEl.style.width = `${len}ch`;
    }
  }

  private renderKatexInto(target: HTMLElement, formula: string, showErrorBanner = false): void {
    const trimmed = formula.trim();
    if (!trimmed) {
      target.innerHTML = `<span class="ink-math-placeholder">${
        this.isBlock ? '点击输入 LaTeX 数学公式...' : '公式'
      }</span>`;
      if (showErrorBanner) {
        this.errorEl.textContent = '';
        this.errorEl.style.display = 'none';
      }
      return;
    }

    try {
      katex.render(trimmed, target, {
        displayMode: this.isBlock,
        throwOnError: true,
        strict: 'ignore',
        trust: false,
      });
      if (showErrorBanner) {
        this.errorEl.textContent = '';
        this.errorEl.style.display = 'none';
      }
    } catch (err) {
      // Fallback: render tolerant preview + display clear message without crashing
      katex.render(trimmed, target, {
        displayMode: this.isBlock,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
      });
      if (showErrorBanner) {
        const msg = err instanceof Error ? err.message.replace(/^KaTeX parse error:\s*/i, '') : '公式语法有误';
        this.errorEl.textContent = `语法提示: ${msg}`;
        this.errorEl.style.display = 'block';
      }
    }
  }

  private renderDisplay(formula: string): void {
    this.renderKatexInto(this.displayEl, formula, false);
  }

  private renderPreview(formula: string): void {
    this.renderKatexInto(this.previewEl, formula, true);
  }

  private enterEditMode(): void {
    if (this.isEditing) return;
    this.isEditing = true;
    this.draftFormula = String(this.node.attrs.formula || '');
    this.inputEl.value = this.draftFormula;

    this.displayEl.style.display = 'none';
    this.editorWrap.style.display = this.isBlock ? 'block' : 'inline-flex';
    this.dom.classList.add('is-editing');

    this.autoSizeInput();
    this.renderPreview(this.draftFormula);

    requestAnimationFrame(() => {
      this.inputEl.focus();
      const len = this.inputEl.value.length;
      this.inputEl.setSelectionRange(len, len);
    });
  }

  private commitAndClose(focusEditorAfter: boolean): void {
    if (!this.isEditing) return;
    this.isEditing = false;

    const nextFormula = this.inputEl.value.trim();
    const pos = this.getPos();

    this.editorWrap.style.display = 'none';
    this.displayEl.style.display = this.isBlock ? 'block' : 'inline-block';
    this.dom.classList.remove('is-editing');

    if (typeof pos === 'number') {
      const tr = this.view.state.tr;
      let changed = false;

      if (nextFormula !== String(this.node.attrs.formula || '')) {
        tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, formula: nextFormula });
        changed = true;
      }

      if (focusEditorAfter) {
        const afterPos = Math.min(pos + this.node.nodeSize, tr.doc.content.size);
        tr.setSelection(TextSelection.near(tr.doc.resolve(afterPos)));
        changed = true;
      }

      if (changed) {
        this.view.dispatch(tr);
      }
      if (focusEditorAfter) {
        this.view.focus();
      }
    }

    this.renderDisplay(nextFormula);
  }

  private deleteSelf(): void {
    this.isEditing = false;
    const pos = this.getPos();
    if (typeof pos === 'number') {
      const tr = this.view.state.tr.delete(pos, pos + this.node.nodeSize);
      this.view.dispatch(tr);
      this.view.focus();
    }
  }

  selectNode(): void {
    this.dom.classList.add('ProseMirror-selectednode');
    this.enterEditMode();
  }

  deselectNode(): void {
    this.dom.classList.remove('ProseMirror-selectednode');
    if (this.isEditing) {
      this.commitAndClose(false);
    }
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    const formula = String(node.attrs.formula || '');
    if (!this.isEditing) {
      this.draftFormula = formula;
      this.renderDisplay(formula);
    }
    return true;
  }

  stopEvent(event: Event): boolean {
    return this.isEditing && this.editorWrap.contains(event.target as Node);
  }

  ignoreMutation(): boolean {
    return true;
  }
}
