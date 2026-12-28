import { Plugin, PluginKey } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import type { ActiveLinkInfo } from '../../types/inkwell';
import { isHttpUrl } from '../../utils/urlSecurity';
import { inkwellSchema } from '../schema';

export interface LinkPluginCallbacks {
  onSelectLink: (info: ActiveLinkInfo | null) => void;
  onNavigateLink: (href: string) => void;
  onNotify: (message: string, tone?: 'info' | 'error') => void;
}

const linkPluginKey = new PluginKey('inkwell-link-interaction');

function resolveAnchorFromEventTarget(target: EventTarget | null): HTMLAnchorElement | null {
  if (!target) return null;
  if (target instanceof Element) {
    return target.closest('a.ink-link') as HTMLAnchorElement | null;
  }
  if (target instanceof Node && target.parentElement) {
    return target.parentElement.closest('a.ink-link') as HTMLAnchorElement | null;
  }
  return null;
}

function findLinkRangeAtPos(
  view: EditorView,
  pos: number,
): { from: number; to: number; href: string; text: string } | null {
  const { doc } = view.state;
  const $pos = doc.resolve(pos);
  const linkType = inkwellSchema.marks.link;

  const parent = $pos.parent;
  const parentStart = $pos.start();
  const targetOffset = $pos.parentOffset;

  let foundHref: string | null = null;
  let rangeStart = -1;
  let rangeEnd = -1;

  let curOffset = 0;
  for (let i = 0; i < parent.childCount; i++) {
    const child = parent.child(i);
    const childStart = curOffset;
    const childEnd = curOffset + child.nodeSize;
    const mark = child.marks.find((m) => m.type === linkType);

    if (targetOffset >= childStart && targetOffset <= childEnd && mark) {
      foundHref = String(mark.attrs.href || '');
      rangeStart = childStart;
      rangeEnd = childEnd;

      let leftIdx = i - 1;
      let leftOffset = childStart;
      while (leftIdx >= 0) {
        const prev = parent.child(leftIdx);
        const prevMark = prev.marks.find((m) => m.type === linkType);
        if (prevMark && prevMark.attrs.href === foundHref) {
          leftOffset -= prev.nodeSize;
          rangeStart = leftOffset;
          leftIdx--;
        } else {
          break;
        }
      }

      let rightIdx = i + 1;
      let rightOffset = childEnd;
      while (rightIdx < parent.childCount) {
        const next = parent.child(rightIdx);
        const nextMark = next.marks.find((m) => m.type === linkType);
        if (nextMark && nextMark.attrs.href === foundHref) {
          rightOffset += next.nodeSize;
          rangeEnd = rightOffset;
          rightIdx++;
        } else {
          break;
        }
      }
      break;
    }

    curOffset = childEnd;
  }

  if (foundHref === null || rangeStart < 0) return null;
  const from = parentStart + rangeStart;
  const to = parentStart + rangeEnd;
  return {
    from,
    to,
    href: foundHref,
    text: doc.textBetween(from, to),
  };
}

/**
 * Link interaction plugin (v0.2):
 * - Intercepts Ctrl+Left-Click (Cmd+Left-Click on macOS) right at `mousedown` to bypass
 *   ProseMirror's built-in `selectNodeModifier` (which otherwise hijacks Ctrl+mousedown on Windows!)
 * - Supports external URLs (http/https/mailto), #heading anchors, and local file navigation
 * - Plain single click opens floating LinkBubble for editing or direct launch
 * - Pasting an http(s) URL onto selected text automatically converts selection into a link
 */
export function createLinkPlugin(callbacks: LinkPluginCallbacks) {
  let lastCtrlNavTime = 0;

  return new Plugin({
    key: linkPluginKey,
    view(editorView) {
      const toggleModClass = (pressed: boolean) => {
        editorView.dom.classList.toggle('is-mod-pressed', pressed);
      };
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.ctrlKey || e.metaKey) toggleModClass(true);
      };
      const onKeyUp = (e: KeyboardEvent) => {
        if (!e.ctrlKey && !e.metaKey) toggleModClass(false);
      };
      const onBlur = () => toggleModClass(false);

      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', onBlur);

      return {
        destroy() {
          window.removeEventListener('keydown', onKeyDown);
          window.removeEventListener('keyup', onKeyUp);
          window.removeEventListener('blur', onBlur);
        },
      };
    },
    props: {
      handleDOMEvents: {
        mousedown(_view, event) {
          if (event.button !== 0 || !(event.ctrlKey || event.metaKey)) {
            return false;
          }
          const anchor = resolveAnchorFromEventTarget(event.target);
          if (!anchor) return false;

          // Critical: stop ProseMirror's MouseDown selectNodeModifier & WebView2 native link handling
          event.preventDefault();
          event.stopPropagation();
          callbacks.onSelectLink(null);
          lastCtrlNavTime = Date.now();

          const href = anchor.getAttribute('href') || '';
          callbacks.onNavigateLink(href);
          return true;
        },

        click(view, event) {
          const anchor = resolveAnchorFromEventTarget(event.target);
          if (!anchor) {
            callbacks.onSelectLink(null);
            return false;
          }

          event.preventDefault();
          const href = anchor.getAttribute('href') || '';

          if (event.ctrlKey || event.metaKey) {
            callbacks.onSelectLink(null);
            // Avoid double navigation when already triggered on mousedown
            if (Date.now() - lastCtrlNavTime > 450) {
              callbacks.onNavigateLink(href);
            }
            return true;
          }

          // Plain click => open floating LinkBubble for editing or direct launch
          let range: { from: number; to: number; href: string; text: string } | null = null;
          const coordsPos = view.posAtCoords({ left: event.clientX, top: event.clientY });
          if (coordsPos) {
            range = findLinkRangeAtPos(view, coordsPos.pos);
          }
          if (!range) {
            try {
              const domPos = view.posAtDOM(anchor, 0);
              range = findLinkRangeAtPos(view, domPos);
            } catch {
              // Ignore if DOM cannot be resolved
            }
          }
          if (range) {
            const rect = anchor.getBoundingClientRect();
            callbacks.onSelectLink({
              ...range,
              rect: {
                left: rect.left,
                top: rect.top,
                bottom: rect.bottom,
                right: rect.right,
              },
            });
          }
          return true;
        },
      },
      handlePaste(view, event) {
        const { from, to, empty } = view.state.selection;
        if (empty) return false;
        const pasted = event.clipboardData?.getData('text/plain')?.trim();
        if (!pasted || !isHttpUrl(pasted)) return false;

        const tr = view.state.tr.addMark(
          from,
          to,
          inkwellSchema.marks.link.create({ href: pasted, title: '' }),
        );
        view.dispatch(tr);
        callbacks.onNotify('已将选中文本设为超链接', 'info');
        return true;
      },
    },
  });
}
