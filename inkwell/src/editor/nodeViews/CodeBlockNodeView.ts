import { Node as PMNode } from 'prosemirror-model';
import { EditorView, NodeView } from 'prosemirror-view';
import { SUPPORTED_CODE_LANGUAGES } from '../highlight';

/**
 * Clean code block NodeView with language picker & one-click Copy button.
 * Syntax highlighting is applied non-destructively via decorations in codeHighlightPlugin.ts.
 */
export class CodeBlockNodeView implements NodeView {
  dom: HTMLElement;
  contentDOM: HTMLElement;
  private node: PMNode;
  private readonly view: EditorView;
  private readonly getPos: () => number | undefined;
  private langSelect: HTMLSelectElement;
  private copyBtn: HTMLButtonElement;
  private headerEl: HTMLElement;

  constructor(node: PMNode, view: EditorView, getPos: () => number | undefined) {
    this.node = node;
    this.view = view;
    this.getPos = getPos;

    this.dom = document.createElement('div');
    this.dom.className = 'ink-code-block';

    this.headerEl = document.createElement('div');
    this.headerEl.className = 'ink-code-header';
    this.headerEl.contentEditable = 'false';

    this.langSelect = document.createElement('select');
    this.langSelect.className = 'ink-code-lang-select';
    this.langSelect.title = '选择代码语言';

    const currentLang = String(node.attrs.language || '').toLowerCase();
    for (const opt of SUPPORTED_CODE_LANGUAGES) {
      const option = document.createElement('option');
      option.value = opt.value;
      option.textContent = opt.label;
      this.langSelect.appendChild(option);
    }
    if (
      currentLang &&
      !SUPPORTED_CODE_LANGUAGES.some((item) => item.value === currentLang)
    ) {
      const customOpt = document.createElement('option');
      customOpt.value = currentLang;
      customOpt.textContent = currentLang;
      this.langSelect.appendChild(customOpt);
    }
    this.langSelect.value = currentLang;

    this.langSelect.addEventListener('change', () => {
      const pos = this.getPos();
      if (typeof pos === 'number') {
        const tr = this.view.state.tr.setNodeMarkup(pos, undefined, {
          ...this.node.attrs,
          language: this.langSelect.value,
        });
        this.view.dispatch(tr);
      }
    });

    this.copyBtn = document.createElement('button');
    this.copyBtn.type = 'button';
    this.copyBtn.className = 'ink-code-copy-btn';
    this.copyBtn.textContent = '复制';
    this.copyBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(this.node.textContent);
        this.copyBtn.textContent = '已复制 ✓';
        this.copyBtn.classList.add('is-copied');
        setTimeout(() => {
          this.copyBtn.textContent = '复制';
          this.copyBtn.classList.remove('is-copied');
        }, 1600);
      } catch {
        this.copyBtn.textContent = '复制失败';
      }
    });

    this.headerEl.append(this.langSelect, this.copyBtn);

    const pre = document.createElement('pre');
    pre.className = 'ink-code-pre';
    const code = document.createElement('code');
    code.className = 'ink-code-content';
    pre.appendChild(code);

    this.dom.append(this.headerEl, pre);
    this.contentDOM = code;
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    const lang = String(node.attrs.language || '').toLowerCase();
    if (this.langSelect.value !== lang) {
      if (lang && !Array.from(this.langSelect.options).some((o) => o.value === lang)) {
        const opt = document.createElement('option');
        opt.value = lang;
        opt.textContent = lang;
        this.langSelect.appendChild(opt);
      }
      this.langSelect.value = lang;
    }
    return true;
  }

  stopEvent(event: Event): boolean {
    return this.headerEl.contains(event.target as Node);
  }
}
