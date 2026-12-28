import { Node as PMNode } from 'prosemirror-model';
import { EditorView, NodeView } from 'prosemirror-view';
import { platform } from '../../services/platform';
import { isRemoteOrDataImage } from '../../utils/pathUtils';

export interface ImageNodeViewOptions {
  getDocPath: () => string | null;
  onNotify?: (msg: string, tone?: 'info' | 'error') => void;
}

/**
 * Interactive Image NodeView:
 * - Resolves relative local paths via Tauri Asset Protocol (or Web DataURL cache)
 * - Graceful missing-image fallback showing the raw path
 * - Selection toolbar for editing alt text / src path / revealing local image in Explorer
 */
export class ImageNodeView implements NodeView {
  dom: HTMLElement;
  private node: PMNode;
  private readonly view: EditorView;
  private readonly getPos: () => number | undefined;
  private readonly options: ImageNodeViewOptions;

  private imgEl: HTMLImageElement;
  private fallbackEl: HTMLElement;
  private fallbackPathEl: HTMLElement;
  private toolbarEl: HTMLElement;
  private altInput: HTMLInputElement;
  private srcInput: HTMLInputElement;
  private revealBtn: HTMLButtonElement;
  private resolveVersion = 0;

  constructor(
    node: PMNode,
    view: EditorView,
    getPos: () => number | undefined,
    options: ImageNodeViewOptions,
  ) {
    this.node = node;
    this.view = view;
    this.getPos = getPos;
    this.options = options;

    this.dom = document.createElement('span');
    this.dom.className = 'ink-image-node';
    this.dom.contentEditable = 'false';

    this.imgEl = document.createElement('img');
    this.imgEl.className = 'ink-image-el';
    this.imgEl.draggable = false;
    this.imgEl.addEventListener('error', () => {
      this.showFallback(String(this.node.attrs.src || ''));
    });
    this.imgEl.addEventListener('load', () => {
      this.imgEl.style.display = 'inline-block';
      this.fallbackEl.style.display = 'none';
    });

    // Missing image fallback box
    this.fallbackEl = document.createElement('span');
    this.fallbackEl.className = 'ink-image-fallback';
    this.fallbackEl.style.display = 'none';
    const warn = document.createElement('span');
    warn.className = 'ink-image-fallback-title';
    warn.textContent = '图片加载失败';
    this.fallbackPathEl = document.createElement('code');
    this.fallbackPathEl.className = 'ink-image-fallback-path';
    this.fallbackEl.append(warn, this.fallbackPathEl);

    // Floating metadata editor toolbar (shown on node select)
    this.toolbarEl = document.createElement('span');
    this.toolbarEl.className = 'ink-image-toolbar';
    this.toolbarEl.style.display = 'none';

    this.altInput = document.createElement('input');
    this.altInput.type = 'text';
    this.altInput.className = 'ink-image-meta-input';
    this.altInput.placeholder = '图片描述 (alt)';

    this.srcInput = document.createElement('input');
    this.srcInput.type = 'text';
    this.srcInput.className = 'ink-image-meta-input ink-image-src-input';
    this.srcInput.placeholder = '图片路径或 URL';

    const applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'ink-image-tb-btn is-primary';
    applyBtn.textContent = '应用';
    applyBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.commitAttrs();
    });

    this.revealBtn = document.createElement('button');
    this.revealBtn.type = 'button';
    this.revealBtn.className = 'ink-image-tb-btn';
    this.revealBtn.textContent = '定位文件';
    this.revealBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        await platform.revealInExplorer(
          String(this.node.attrs.src || ''),
          this.options.getDocPath(),
        );
      } catch (err) {
        this.options.onNotify?.(
          err instanceof Error ? err.message : '无法定位该图片文件',
          'error',
        );
      }
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'ink-image-tb-btn is-danger';
    delBtn.textContent = '删除';
    delBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pos = this.getPos();
      if (typeof pos === 'number') {
        this.view.dispatch(this.view.state.tr.delete(pos, pos + this.node.nodeSize));
        this.view.focus();
      }
    });

    for (const input of [this.altInput, this.srcInput]) {
      input.addEventListener('keydown', (e) => {
        if (e.isComposing) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          this.commitAttrs();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          this.toolbarEl.style.display = 'none';
          this.view.focus();
        }
      });
    }

    this.toolbarEl.append(this.altInput, this.srcInput, applyBtn, this.revealBtn, delBtn);
    this.dom.append(this.imgEl, this.fallbackEl, this.toolbarEl);

    this.syncFromNode(node);
  }

  private showFallback(rawSrc: string): void {
    this.imgEl.style.display = 'none';
    this.fallbackEl.style.display = 'inline-flex';
    this.fallbackPathEl.textContent = rawSrc || '(空路径)';
  }

  private syncFromNode(node: PMNode): void {
    const rawSrc = String(node.attrs.src || '');
    const alt = String(node.attrs.alt || '');
    const title = String(node.attrs.title || '');

    this.imgEl.alt = alt;
    if (title) this.imgEl.title = title;
    this.altInput.value = alt;
    this.srcInput.value = rawSrc;

    // Show "定位文件" button only in desktop Tauri mode for non-remote paths
    const isLocal = !isRemoteOrDataImage(rawSrc);
    this.revealBtn.style.display = platform.isTauri() && isLocal ? 'inline-flex' : 'none';

    if (!rawSrc.trim()) {
      this.showFallback('');
      return;
    }

    const version = ++this.resolveVersion;
    platform
      .resolveImageSrcForDisplay(this.options.getDocPath(), rawSrc)
      .then((resolvedUrl) => {
        if (version !== this.resolveVersion) return;
        if (!resolvedUrl) {
          this.showFallback(rawSrc);
          return;
        }
        this.imgEl.style.display = 'inline-block';
        this.fallbackEl.style.display = 'none';
        this.imgEl.src = resolvedUrl;
      })
      .catch(() => {
        if (version !== this.resolveVersion) return;
        this.showFallback(rawSrc);
      });
  }

  private commitAttrs(): void {
    const pos = this.getPos();
    if (typeof pos !== 'number') return;
    const nextAlt = this.altInput.value.trim();
    const nextSrc = this.srcInput.value.trim();
    const tr = this.view.state.tr.setNodeMarkup(pos, undefined, {
      ...this.node.attrs,
      alt: nextAlt,
      src: nextSrc,
    });
    this.view.dispatch(tr);
    this.view.focus();
  }

  selectNode(): void {
    this.dom.classList.add('ProseMirror-selectednode');
    this.toolbarEl.style.display = 'inline-flex';
  }

  deselectNode(): void {
    this.dom.classList.remove('ProseMirror-selectednode');
    this.toolbarEl.style.display = 'none';
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    const srcChanged = node.attrs.src !== this.node.attrs.src;
    const altChanged = node.attrs.alt !== this.node.attrs.alt;
    this.node = node;
    if (srcChanged || altChanged) {
      this.syncFromNode(node);
    }
    return true;
  }

  stopEvent(event: Event): boolean {
    return this.toolbarEl.contains(event.target as Node);
  }

  ignoreMutation(): boolean {
    return true;
  }
}
