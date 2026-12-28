import { setBlockType, toggleMark } from 'prosemirror-commands';
import { dropCursor } from 'prosemirror-dropcursor';
import { gapCursor } from 'prosemirror-gapcursor';
import { history } from 'prosemirror-history';
import { EditorState, NodeSelection, TextSelection } from 'prosemirror-state';
import {
  addColumnAfter,
  addColumnBefore,
  addRowAfter,
  addRowBefore,
  columnResizing,
  deleteColumn,
  deleteRow,
  deleteTable,
  setCellAttr,
  tableEditing,
} from 'prosemirror-tables';
import { EditorView } from 'prosemirror-view';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { ContextMenu } from '../components/ContextMenu';
import { LinkBubble } from '../components/LinkBubble';
import { TableToolbar } from '../components/TableToolbar';
import { platform } from '../services/platform';
import type {
  ActiveLinkInfo,
  ActiveTableInfo,
  ContextMenuItem,
  EditorMode,
  HeadingFormatAction,
  OutlineItem,
} from '../types/inkwell';
import { slugifyHeading } from '../utils/urlSecurity';
import {
  createFindPlugin,
  replaceAllMatches,
  replaceCurrentMatch,
  stepFindMatch,
  updateFindQuery,
} from './findPlugin';
import { buildInkwellInputRules } from './inputRules';
import { buildInkwellKeymaps } from './keymap';
import { parseMarkdownToDoc } from './markdownParser';
import { serializeDocToMarkdown } from './markdownSerializer';
import { CodeBlockNodeView } from './nodeViews/CodeBlockNodeView';
import { ImageNodeView } from './nodeViews/ImageNodeView';
import { MathNodeView } from './nodeViews/MathNodeView';
import { TaskItemNodeView } from './nodeViews/TaskItemNodeView';
import { createCodeHighlightPlugin } from './plugins/codeHighlightPlugin';
import { createImageDropPastePlugin } from './plugins/imageDropPastePlugin';
import { createLinkPlugin } from './plugins/linkPlugin';
import { createTableMenuPlugin } from './plugins/tableMenuPlugin';
import { inkwellSchema } from './schema';

export interface InkwellEditorHandle {
  insertMathBlock: () => void;
  insertInlineMath: () => void;
  insertTable: (rows?: number, cols?: number) => void;
  openLinkCreator: () => void;
  triggerImagePicker: () => Promise<void>;
  scrollToHeadingIndex: (headingIndex: number) => void;
  scrollToAnchor: (anchor: string) => boolean;
  formatHeadingByIndex: (headingIndex: number, action: HeadingFormatAction) => void;
  findUpdate: (params: { query: string; caseSensitive: boolean; useRegex: boolean }) => {
    total: number;
    activeIndex: number;
    error: string | null;
  };
  findStep: (delta: 1 | -1) => { total: number; activeIndex: number };
  findReplaceCurrent: (replaceText: string) => { total: number; activeIndex: number };
  findReplaceAll: (replaceText: string) => { total: number; activeIndex: number };
  flushMarkdown: () => string;
  focus: () => void;
}

export interface InkwellEditorProps {
  tabId: string;
  docPath: string | null;
  content: string;
  mode: EditorMode;
  assetFolderRule: string;
  editorWidth: number;
  fontSize: number;
  zoomPercent: number;
  lineHeight: number;
  onChange: (nextMarkdown: string) => void;
  onOutlineChange: (items: OutlineItem[]) => void;
  onActiveHeadingChange?: (headingIndex: number) => void;
  onTempImageCreated: (tempPath: string) => void;
  onNavigateLink: (href: string) => void;
  onAdjustZoom?: (deltaPercent: number) => void;
  onNotify: (message: string, tone?: 'info' | 'error') => void;
}

function extractOutlineFromPMDoc(view: EditorView): OutlineItem[] {
  const items: OutlineItem[] = [];
  let idx = 0;
  view.state.doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      const text = node.textContent.trim();
      if (text) {
        items.push({
          id: `pm-h-${idx}`,
          level: Number(node.attrs.level) || 1,
          text,
          pos,
        });
      }
      idx++;
      return false;
    }
    return true;
  });
  return items;
}

function extractLinkAtSourceOffset(text: string, offset: number): string | null {
  const lineStart = text.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
  const lineEndIdx = text.indexOf('\n', offset);
  const lineEnd = lineEndIdx === -1 ? text.length : lineEndIdx;
  const line = text.slice(lineStart, lineEnd);
  const col = offset - lineStart;

  // Match Markdown links [label](href)
  const mdLinkRegex = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let m: RegExpExecArray | null;
  while ((m = mdLinkRegex.exec(line)) !== null) {
    if (col >= m.index && col <= m.index + m[0].length) {
      return m[1].replace(/^<|>$/g, '');
    }
  }

  // Match bare URLs
  const urlRegex = /https?:\/\/[^\s)>"']+/g;
  while ((m = urlRegex.exec(line)) !== null) {
    if (col >= m.index && col <= m.index + m[0].length) {
      return m[0];
    }
  }
  return null;
}

function applyHeadingActionInSource(
  markdown: string,
  headingIndex: number,
  action: HeadingFormatAction,
): string | null {
  const lines = markdown.split('\n');
  let inFence = false;
  let fenceChar = '';
  let seen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      const ch = fence[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar) {
        inFence = false;
        fenceChar = '';
      }
      continue;
    }
    if (inFence) continue;

    const match = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (!match) continue;
    if (seen !== headingIndex) {
      seen++;
      continue;
    }

    const curLevel = match[1].length;
    const body = match[2];

    if (action.type === 'toParagraph') {
      lines[i] = body;
    } else if (action.type === 'promote') {
      const next = Math.max(1, curLevel - 1);
      lines[i] = `${'#'.repeat(next)} ${body}`;
    } else if (action.type === 'demote') {
      const next = Math.min(6, curLevel + 1);
      lines[i] = `${'#'.repeat(next)} ${body}`;
    } else {
      lines[i] = `${'#'.repeat(action.level)} ${body}`;
    }
    return lines.join('\n');
  }
  return null;
}

export const InkwellEditor = forwardRef<InkwellEditorHandle, InkwellEditorProps>(
  function InkwellEditor(
    {
      tabId,
      docPath,
      content,
      mode,
      assetFolderRule,
      editorWidth,
      fontSize,
      zoomPercent,
      lineHeight,
      onChange,
      onOutlineChange,
      onActiveHeadingChange,
      onTempImageCreated,
      onNavigateLink,
      onAdjustZoom,
      onNotify,
    },
    ref,
  ) {
    const scrollContainerRef = useRef<HTMLDivElement | null>(null);
    const mountRef = useRef<HTMLDivElement | null>(null);
    const sourceTextareaRef = useRef<HTMLTextAreaElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);

    const docPathRef = useRef(docPath);
    docPathRef.current = docPath;
    const assetRuleRef = useRef(assetFolderRule);
    assetRuleRef.current = assetFolderRule;
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;
    const onOutlineChangeRef = useRef(onOutlineChange);
    onOutlineChangeRef.current = onOutlineChange;
    const onTempImageRef = useRef(onTempImageCreated);
    onTempImageRef.current = onTempImageCreated;
    const onNavigateLinkRef = useRef(onNavigateLink);
    onNavigateLinkRef.current = onNavigateLink;
    const onNotifyRef = useRef(onNotify);
    onNotifyRef.current = onNotify;

    const lastEmittedMarkdownRef = useRef<string>(content);
    const serializeTimerRef = useRef<number | null>(null);
    const scrollRatioRef = useRef<number>(0);

    const [activeLink, setActiveLink] = useState<ActiveLinkInfo | null>(null);
    const [activeTable, setActiveTable] = useState<ActiveTableInfo | null>(null);
    const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);

    const sourceMatchesRef = useRef<Array<{ start: number; end: number }>>([]);
    const sourceActiveIdxRef = useRef<number>(-1);

    const openLinkCreator = useCallback(() => {
      const view = viewRef.current;
      if (!view) return;
      const { from, to } = view.state.selection;
      const text = view.state.doc.textBetween(from, to);
      const coords = view.coordsAtPos(from);
      setActiveLink({
        href: 'https://',
        text,
        from,
        to,
        rect: {
          left: coords.left,
          top: coords.top,
          bottom: coords.bottom,
          right: coords.right,
        },
      });
    }, []);

    const insertTableCmd = useCallback((rows = 3, cols = 3) => {
      const view = viewRef.current;
      if (!view) return;
      const headerCells = Array.from({ length: cols }, (_, i) =>
        inkwellSchema.nodes.table_header.create(
          { align: null },
          inkwellSchema.nodes.paragraph.create(null, inkwellSchema.text(`列 ${i + 1}`)),
        ),
      );
      const tableRows = [inkwellSchema.nodes.table_row.create(null, headerCells)];
      for (let r = 1; r < rows; r++) {
        const bodyCells = Array.from({ length: cols }, () =>
          inkwellSchema.nodes.table_cell.create(
            { align: null },
            inkwellSchema.nodes.paragraph.create(),
          ),
        );
        tableRows.push(inkwellSchema.nodes.table_row.create(null, bodyCells));
      }
      const tableNode = inkwellSchema.nodes.table.create(null, tableRows);
      const { $from } = view.state.selection;
      const insertPos = $from.depth > 0 ? $from.after(1) : view.state.doc.content.size;
      const tr = view.state.tr.insert(insertPos, tableNode);
      tr.setSelection(TextSelection.near(tr.doc.resolve(insertPos + 3)));
      view.dispatch(tr.scrollIntoView());
      view.focus();
    }, []);

    const triggerImagePicker = useCallback(async () => {
      try {
        const picked = await platform.pickImageDialog();
        if (!picked) return;

        let imported;
        if (picked.file) {
          imported = await platform.importImageFromBlob(
            docPathRef.current,
            picked.file.name,
            picked.file,
            assetRuleRef.current,
          );
        } else if (picked.path) {
          imported = await platform.importImageFromDiskPath(
            docPathRef.current,
            picked.path,
            assetRuleRef.current,
          );
        } else {
          return;
        }

        if (imported.isTemp) {
          onTempImageRef.current(imported.relativePath);
        }

        const alt =
          imported.relativePath
            .split('/')
            .pop()
            ?.replace(/\.[^.]+$/, '') || 'image';

        if (mode === 'source' && sourceTextareaRef.current) {
          const ta = sourceTextareaRef.current;
          const start = ta.selectionStart;
          const end = ta.selectionEnd;
          const snippet = `![${alt}](${imported.relativePath})`;
          const next = content.slice(0, start) + snippet + content.slice(end);
          lastEmittedMarkdownRef.current = next;
          onChangeRef.current(next);
        } else if (viewRef.current) {
          const view = viewRef.current;
          const node = inkwellSchema.nodes.image.create({
            src: imported.relativePath,
            alt,
            title: '',
          });
          const tr = view.state.tr.replaceSelectionWith(node);
          view.dispatch(tr.scrollIntoView());
          view.focus();
        }

        onNotifyRef.current(
          imported.isTemp
            ? '图片已暂存（首次保存文档时自动归档至资源目录）'
            : `图片已归档至 ${imported.relativePath}`,
          'info',
        );
      } catch (err) {
        onNotifyRef.current(err instanceof Error ? err.message : '导入图片失败', 'error');
      }
    }, [content, mode]);

    // Mount / rebuild ProseMirror EditorView whenever switching tab or entering WYSIWYG mode
    useEffect(() => {
      if (mode !== 'wysiwyg' || !mountRef.current) return;

      const doc = parseMarkdownToDoc(content);
      lastEmittedMarkdownRef.current = content;

      const state = EditorState.create({
        doc,
        plugins: [
          buildInkwellInputRules(),
          ...buildInkwellKeymaps({
            onOpenLinkInsert: openLinkCreator,
            onInsertTable: () => insertTableCmd(3, 3),
            onImportImage: () => {
              void triggerImagePicker();
            },
          }),
          columnResizing(),
          tableEditing(),
          history(),
          dropCursor({ color: 'var(--ink-accent)', width: 2 }),
          gapCursor(),
          createCodeHighlightPlugin(),
          createFindPlugin(),
          createLinkPlugin({
            onSelectLink: (info) => setActiveLink(info),
            onNavigateLink: (href) => onNavigateLinkRef.current(href),
            onNotify: (msg, tone) => onNotifyRef.current(msg, tone),
          }),
          createImageDropPastePlugin({
            getDocPath: () => docPathRef.current,
            getAssetFolderRule: () => assetRuleRef.current,
            onTempImageCreated: (p) => onTempImageRef.current(p),
            onNotify: (msg, tone) => onNotifyRef.current(msg, tone),
          }),
          createTableMenuPlugin((info) => setActiveTable(info)),
        ],
      });

      const view = new EditorView(mountRef.current, {
        state,
        nodeViews: {
          math_inline: (node, v, getPos) => new MathNodeView(node, v, getPos, false),
          math_block: (node, v, getPos) => new MathNodeView(node, v, getPos, true),
          image: (node, v, getPos) =>
            new ImageNodeView(node, v, getPos, {
              getDocPath: () => docPathRef.current,
              onNotify: (m, t) => onNotifyRef.current(m, t),
            }),
          code_block: (node, v, getPos) => new CodeBlockNodeView(node, v, getPos),
          task_item: (node, v, getPos) => new TaskItemNodeView(node, v, getPos),
        },
        dispatchTransaction(tr) {
          const nextState = view.state.apply(tr);
          view.updateState(nextState);

          if (tr.docChanged) {
            onOutlineChangeRef.current(extractOutlineFromPMDoc(view));

            if (serializeTimerRef.current !== null) {
              window.clearTimeout(serializeTimerRef.current);
            }
            serializeTimerRef.current = window.setTimeout(() => {
              const md = serializeDocToMarkdown(view.state.doc);
              lastEmittedMarkdownRef.current = md;
              onChangeRef.current(md);
            }, 80);
          }
        },
      });

      viewRef.current = view;
      onOutlineChangeRef.current(extractOutlineFromPMDoc(view));

      requestAnimationFrame(() => {
        const scroller = scrollContainerRef.current;
        if (scroller && scrollRatioRef.current > 0) {
          const maxScroll = scroller.scrollHeight - scroller.clientHeight;
          scroller.scrollTop = Math.round(maxScroll * scrollRatioRef.current);
        }
      });

      return () => {
        if (serializeTimerRef.current !== null) {
          window.clearTimeout(serializeTimerRef.current);
          serializeTimerRef.current = null;
          const flushed = serializeDocToMarkdown(view.state.doc);
          if (flushed !== lastEmittedMarkdownRef.current) {
            lastEmittedMarkdownRef.current = flushed;
            onChangeRef.current(flushed);
          }
        }
        const scroller = scrollContainerRef.current;
        if (scroller && scroller.scrollHeight > scroller.clientHeight) {
          scrollRatioRef.current =
            scroller.scrollTop / (scroller.scrollHeight - scroller.clientHeight);
        }
        setActiveLink(null);
        setActiveTable(null);
        setContextMenu(null);
        view.destroy();
        viewRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tabId, mode]);

    // Sync external content changes (e.g. disk reload or temp image migration)
    useEffect(() => {
      if (mode !== 'wysiwyg' || !viewRef.current) return;
      if (content === lastEmittedMarkdownRef.current) return;

      const view = viewRef.current;
      const nextDoc = parseMarkdownToDoc(content);
      lastEmittedMarkdownRef.current = content;
      const nextState = EditorState.create({
        doc: nextDoc,
        plugins: view.state.plugins,
      });
      view.updateState(nextState);
      onOutlineChangeRef.current(extractOutlineFromPMDoc(view));
    }, [content, mode]);

    // Sync scroll ratio when entering Source Mode
    useEffect(() => {
      if (mode !== 'source' || !sourceTextareaRef.current) return;
      const ta = sourceTextareaRef.current;
      requestAnimationFrame(() => {
        if (scrollRatioRef.current > 0 && ta.scrollHeight > ta.clientHeight) {
          ta.scrollTop = Math.round((ta.scrollHeight - ta.clientHeight) * scrollRatioRef.current);
        }
        ta.focus();
      });
      return () => {
        if (ta.scrollHeight > ta.clientHeight) {
          scrollRatioRef.current = ta.scrollTop / (ta.scrollHeight - ta.clientHeight);
        }
      };
    }, [mode]);

    // Track scroll position to highlight active heading in Outline
    useEffect(() => {
      const scroller = scrollContainerRef.current;
      if (!scroller || mode !== 'wysiwyg' || !onActiveHeadingChange) return;

      let rafId = 0;
      const onScroll = () => {
        setActiveTable(null);
        setActiveLink(null);
        if (rafId) return;
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          const headings = scroller.querySelectorAll(
            '.ProseMirror h1, .ProseMirror h2, .ProseMirror h3, .ProseMirror h4, .ProseMirror h5, .ProseMirror h6',
          );
          const topThreshold = scroller.getBoundingClientRect().top + 96;
          let activeIdx = 0;
          headings.forEach((el, idx) => {
            if (el.getBoundingClientRect().top <= topThreshold) {
              activeIdx = idx;
            }
          });
          onActiveHeadingChange(activeIdx);
        });
      };

      scroller.addEventListener('scroll', onScroll, { passive: true });
      return () => {
        scroller.removeEventListener('scroll', onScroll);
        if (rafId) cancelAnimationFrame(rafId);
      };
    }, [mode, onActiveHeadingChange]);

    const scrollToHeadingIndex = useCallback(
      (headingIndex: number) => {
        if (mode === 'wysiwyg' && scrollContainerRef.current) {
          const scroller = scrollContainerRef.current;
          const headings = scroller.querySelectorAll(
            '.ProseMirror h1, .ProseMirror h2, .ProseMirror h3, .ProseMirror h4, .ProseMirror h5, .ProseMirror h6',
          );
          const target = headings[headingIndex] as HTMLElement | undefined;
          if (target) {
            const scrollerRect = scroller.getBoundingClientRect();
            const targetRect = target.getBoundingClientRect();
            const nextTop = scroller.scrollTop + (targetRect.top - scrollerRect.top) - 24;
            scroller.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
          }
        } else if (mode === 'source' && sourceTextareaRef.current) {
          const lines = content.split('\n');
          let count = 0;
          let charOffset = 0;
          for (const line of lines) {
            if (/^#{1,6}\s+/.test(line)) {
              if (count === headingIndex) {
                sourceTextareaRef.current.focus();
                sourceTextareaRef.current.setSelectionRange(charOffset, charOffset + line.length);
                break;
              }
              count++;
            }
            charOffset += line.length + 1;
          }
        }
      },
      [content, mode],
    );

    const scrollToAnchor = useCallback(
      (anchor: string): boolean => {
        const targetRaw = anchor.trim().toLowerCase();
        const targetSlug = slugifyHeading(anchor);

        if (mode === 'wysiwyg' && scrollContainerRef.current) {
          const headings = Array.from(
            scrollContainerRef.current.querySelectorAll(
              '.ProseMirror h1, .ProseMirror h2, .ProseMirror h3, .ProseMirror h4, .ProseMirror h5, .ProseMirror h6',
            ),
          );
          const idx = headings.findIndex((el) => {
            const text = (el.textContent || '').trim();
            return (
              text.toLowerCase() === targetRaw ||
              slugifyHeading(text) === targetSlug
            );
          });
          if (idx >= 0) {
            scrollToHeadingIndex(idx);
            onActiveHeadingChange?.(idx);
            return true;
          }
        }
        return false;
      },
      [mode, onActiveHeadingChange, scrollToHeadingIndex],
    );

    const formatHeadingByIndex = useCallback(
      (headingIndex: number, action: HeadingFormatAction) => {
        if (mode === 'source') {
          const updated = applyHeadingActionInSource(content, headingIndex, action);
          if (updated !== null && updated !== content) {
            lastEmittedMarkdownRef.current = updated;
            onChangeRef.current(updated);
          }
          return;
        }

        const view = viewRef.current;
        if (!view) return;

        let seen = 0;
        let targetPos = -1;
        let currentLevel = 1;

        view.state.doc.descendants((node, pos) => {
          if (targetPos >= 0) return false;
          if (node.type.name === 'heading') {
            if (seen === headingIndex) {
              targetPos = pos;
              currentLevel = Number(node.attrs.level) || 1;
              return false;
            }
            seen++;
            return false;
          }
          return true;
        });

        if (targetPos < 0) return;

        const tr = view.state.tr;
        if (action.type === 'toParagraph') {
          tr.setNodeMarkup(targetPos, inkwellSchema.nodes.paragraph, {});
        } else if (action.type === 'promote') {
          if (currentLevel <= 1) return;
          tr.setNodeMarkup(targetPos, inkwellSchema.nodes.heading, { level: currentLevel - 1 });
        } else if (action.type === 'demote') {
          if (currentLevel >= 6) return;
          tr.setNodeMarkup(targetPos, inkwellSchema.nodes.heading, { level: currentLevel + 1 });
        } else {
          if (currentLevel === action.level) return;
          tr.setNodeMarkup(targetPos, inkwellSchema.nodes.heading, { level: action.level });
        }

        view.dispatch(tr.scrollIntoView());
        view.focus();
      },
      [content, mode],
    );

    const insertMathBlockCmd = useCallback(() => {
      const view = viewRef.current;
      if (!view) return;
      const { $from } = view.state.selection;
      const insertPos = $from.depth > 0 ? $from.after(1) : view.state.doc.content.size;
      const mathNode = inkwellSchema.nodes.math_block.create({ formula: '' });
      const tr = view.state.tr.insert(insertPos, mathNode);
      tr.setSelection(NodeSelection.create(tr.doc, insertPos));
      view.dispatch(tr.scrollIntoView());
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        insertMathBlock: insertMathBlockCmd,

        insertInlineMath() {
          const view = viewRef.current;
          if (!view) return;
          const { from, to } = view.state.selection;
          const selected = view.state.doc.textBetween(from, to, ' ').trim();
          const node = inkwellSchema.nodes.math_inline.create({ formula: selected });
          const tr = view.state.tr.replaceSelectionWith(node);
          tr.setSelection(NodeSelection.create(tr.doc, from));
          view.dispatch(tr.scrollIntoView());
        },

        insertTable(rows = 3, cols = 3) {
          insertTableCmd(rows, cols);
        },

        openLinkCreator,
        triggerImagePicker,
        scrollToHeadingIndex,
        scrollToAnchor,
        formatHeadingByIndex,

        findUpdate(params) {
          if (mode === 'wysiwyg' && viewRef.current) {
            const st = updateFindQuery(viewRef.current, params);
            return { total: st.matches.length, activeIndex: st.activeIndex, error: st.error };
          }
          if (!params.query) {
            sourceMatchesRef.current = [];
            sourceActiveIdxRef.current = -1;
            return { total: 0, activeIndex: -1, error: null };
          }
          try {
            const src = params.useRegex
              ? params.query
              : params.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const regex = new RegExp(src, params.caseSensitive ? 'g' : 'gi');
            const matches: Array<{ start: number; end: number }> = [];
            let m: RegExpExecArray | null;
            while ((m = regex.exec(content)) !== null) {
              if (m[0].length === 0) {
                regex.lastIndex++;
                continue;
              }
              matches.push({ start: m.index, end: m.index + m[0].length });
              if (matches.length >= 2000) break;
            }
            sourceMatchesRef.current = matches;
            sourceActiveIdxRef.current = matches.length > 0 ? 0 : -1;
            if (matches.length > 0 && sourceTextareaRef.current) {
              sourceTextareaRef.current.setSelectionRange(matches[0].start, matches[0].end);
            }
            return { total: matches.length, activeIndex: sourceActiveIdxRef.current, error: null };
          } catch (e) {
            return {
              total: 0,
              activeIndex: -1,
              error: e instanceof Error ? e.message : '正则表达式无效',
            };
          }
        },

        findStep(delta) {
          if (mode === 'wysiwyg' && viewRef.current) {
            const st = stepFindMatch(viewRef.current, delta);
            return { total: st.matches.length, activeIndex: st.activeIndex };
          }
          const list = sourceMatchesRef.current;
          if (list.length === 0) return { total: 0, activeIndex: -1 };
          const next = (sourceActiveIdxRef.current + delta + list.length) % list.length;
          sourceActiveIdxRef.current = next;
          if (sourceTextareaRef.current) {
            sourceTextareaRef.current.focus();
            sourceTextareaRef.current.setSelectionRange(list[next].start, list[next].end);
          }
          return { total: list.length, activeIndex: next };
        },

        findReplaceCurrent(replaceText) {
          if (mode === 'wysiwyg' && viewRef.current) {
            const st = replaceCurrentMatch(viewRef.current, replaceText);
            return { total: st.matches.length, activeIndex: st.activeIndex };
          }
          const list = sourceMatchesRef.current;
          const idx = sourceActiveIdxRef.current;
          if (list.length === 0 || idx < 0) return { total: 0, activeIndex: -1 };
          const m = list[idx];
          const next = content.slice(0, m.start) + replaceText + content.slice(m.end);
          lastEmittedMarkdownRef.current = next;
          onChangeRef.current(next);
          return {
            total: Math.max(0, list.length - 1),
            activeIndex: Math.min(idx, list.length - 2),
          };
        },

        findReplaceAll(replaceText) {
          if (mode === 'wysiwyg' && viewRef.current) {
            const st = replaceAllMatches(viewRef.current, replaceText);
            return { total: st.matches.length, activeIndex: st.activeIndex };
          }
          const list = sourceMatchesRef.current;
          if (list.length === 0) return { total: 0, activeIndex: -1 };
          let next = content;
          for (let i = list.length - 1; i >= 0; i--) {
            next = next.slice(0, list[i].start) + replaceText + next.slice(list[i].end);
          }
          lastEmittedMarkdownRef.current = next;
          onChangeRef.current(next);
          sourceMatchesRef.current = [];
          sourceActiveIdxRef.current = -1;
          return { total: 0, activeIndex: -1 };
        },

        flushMarkdown() {
          if (serializeTimerRef.current !== null) {
            window.clearTimeout(serializeTimerRef.current);
            serializeTimerRef.current = null;
          }
          if (mode === 'wysiwyg' && viewRef.current) {
            const md = serializeDocToMarkdown(viewRef.current.state.doc);
            if (md !== lastEmittedMarkdownRef.current) {
              lastEmittedMarkdownRef.current = md;
              onChangeRef.current(md);
            }
            return md;
          }
          return content;
        },

        focus() {
          if (mode === 'wysiwyg') {
            viewRef.current?.focus();
          } else {
            sourceTextareaRef.current?.focus();
          }
        },
      }),
      [
        content,
        formatHeadingByIndex,
        insertMathBlockCmd,
        insertTableCmd,
        mode,
        openLinkCreator,
        scrollToAnchor,
        scrollToHeadingIndex,
        triggerImagePicker,
      ],
    );

    const handleApplyLink = useCallback(
      (nextText: string, nextHref: string) => {
        const view = viewRef.current;
        if (!view || !activeLink) return;
        const linkMark = inkwellSchema.marks.link.create({ href: nextHref, title: '' });
        const displayText = nextText.trim() || nextHref;
        const tr = view.state.tr.replaceWith(
          activeLink.from,
          activeLink.to,
          inkwellSchema.text(displayText, [linkMark]),
        );
        view.dispatch(tr);
        setActiveLink(null);
        view.focus();
      },
      [activeLink],
    );

    const handleUnlink = useCallback(() => {
      const view = viewRef.current;
      if (!view || !activeLink) return;
      const tr = view.state.tr.removeMark(
        activeLink.from,
        activeLink.to,
        inkwellSchema.marks.link,
      );
      view.dispatch(tr);
      setActiveLink(null);
      view.focus();
    }, [activeLink]);

    const runTableCommand = useCallback((cmdName: string) => {
      const view = viewRef.current;
      if (!view) return;
      const commands: Record<
        string,
        (state: EditorState, dispatch?: EditorView['dispatch']) => boolean
      > = {
        addRowBefore,
        addRowAfter,
        deleteRow,
        addColumnBefore,
        addColumnAfter,
        deleteColumn,
        deleteTable,
        alignLeft: setCellAttr('align', 'left'),
        alignCenter: setCellAttr('align', 'center'),
        alignRight: setCellAttr('align', 'right'),
      };
      const cmd = commands[cmdName];
      if (cmd) {
        cmd(view.state, view.dispatch);
        view.focus();
      }
    }, []);

    const buildEditorContextMenu = useCallback((): ContextMenuItem[] => {
      const view = viewRef.current;
      if (!view) return [];
      const { from, to, empty } = view.state.selection;
      const selectedPlain = empty ? '' : view.state.doc.textBetween(from, to, '\n');

      const toggleHeading = (level: number) => {
        const { $from } = view.state.selection;
        if (
          $from.parent.type === inkwellSchema.nodes.heading &&
          $from.parent.attrs.level === level
        ) {
          setBlockType(inkwellSchema.nodes.paragraph)(view.state, view.dispatch);
        } else {
          setBlockType(inkwellSchema.nodes.heading, { level })(view.state, view.dispatch);
        }
        view.focus();
      };

      return [
        {
          id: 'copy-plain',
          label: '复制纯文本',
          shortcut: 'Ctrl+C',
          disabled: empty,
          onSelect: () => {
            void platform.copyText(selectedPlain).then(() => onNotifyRef.current('已复制选中文本', 'info'));
          },
        },
        {
          id: 'copy-md',
          label: '复制为 Markdown',
          disabled: empty,
          onSelect: () => {
            const slice = view.state.doc.slice(from, to);
            const tempDoc = inkwellSchema.nodes.doc.createAndFill(null, slice.content);
            const md = tempDoc ? serializeDocToMarkdown(tempDoc).trim() : selectedPlain;
            void platform.copyText(md).then(() => onNotifyRef.current('已复制 Markdown 源码', 'info'));
          },
        },
        {
          id: 'cut',
          label: '剪切',
          shortcut: 'Ctrl+X',
          disabled: empty,
          onSelect: () => {
            void platform.copyText(selectedPlain);
            view.dispatch(view.state.tr.deleteSelection());
            view.focus();
          },
        },
        {
          id: 'bold',
          label: '加粗 / 取消加粗',
          shortcut: 'Ctrl+B',
          dividerBefore: true,
          onSelect: () => {
            toggleMark(inkwellSchema.marks.strong)(view.state, view.dispatch);
            view.focus();
          },
        },
        {
          id: 'italic',
          label: '斜体 / 取消斜体',
          shortcut: 'Ctrl+I',
          onSelect: () => {
            toggleMark(inkwellSchema.marks.em)(view.state, view.dispatch);
            view.focus();
          },
        },
        {
          id: 'h1',
          label: '切换一级标题 (H1)',
          shortcut: 'Ctrl+1',
          dividerBefore: true,
          onSelect: () => toggleHeading(1),
        },
        {
          id: 'h2',
          label: '切换二级标题 (H2)',
          shortcut: 'Ctrl+2',
          onSelect: () => toggleHeading(2),
        },
        {
          id: 'h3',
          label: '切换三级标题 (H3)',
          shortcut: 'Ctrl+3',
          onSelect: () => toggleHeading(3),
        },
        {
          id: 'para',
          label: '恢复普通正文段落',
          shortcut: 'Ctrl+Shift+0',
          onSelect: () => {
            setBlockType(inkwellSchema.nodes.paragraph)(view.state, view.dispatch);
            view.focus();
          },
        },
        {
          id: 'insert-image',
          label: '导入本地图片...',
          shortcut: 'Ctrl+Shift+I',
          dividerBefore: true,
          onSelect: () => void triggerImagePicker(),
        },
        {
          id: 'insert-math',
          label: '插入块级数学公式',
          shortcut: 'Ctrl+Shift+M',
          onSelect: () => insertMathBlockCmd(),
        },
        {
          id: 'insert-link',
          label: '插入 / 编辑链接',
          shortcut: 'Ctrl+K',
          onSelect: () => openLinkCreator(),
        },
        {
          id: 'insert-table',
          label: '插入 3×3 表格',
          shortcut: 'Ctrl+T',
          onSelect: () => insertTableCmd(3, 3),
        },
      ];
    }, [insertMathBlockCmd, insertTableCmd, openLinkCreator, triggerImagePicker]);

    const effectiveFontSize = Math.round(((fontSize * zoomPercent) / 100) * 10) / 10;

    return (
      <div
        className="ink-editor-viewport"
        ref={scrollContainerRef}
        style={
          {
            '--ink-editor-width': `${editorWidth}px`,
            '--ink-font-size': `${effectiveFontSize}px`,
            '--ink-line-height': String(lineHeight),
          } as React.CSSProperties
        }
        onWheel={(e) => {
          if (e.ctrlKey && onAdjustZoom) {
            e.preventDefault();
            onAdjustZoom(e.deltaY < 0 ? 10 : -10);
          }
        }}
      >
        {mode === 'wysiwyg' ? (
          <div
            className="ink-paper"
            onContextMenu={(e) => {
              // Keep native context menu inside text inputs/textareas (e.g. Math/Image inputs)
              const tag = (e.target as HTMLElement | null)?.tagName;
              if (tag === 'INPUT' || tag === 'TEXTAREA') return;
              e.preventDefault();
              setContextMenu({ x: e.clientX, y: e.clientY });
            }}
          >
            <div ref={mountRef} className="ink-prosemirror-host" />
          </div>
        ) : (
          <div className="ink-source-container">
            <textarea
              ref={sourceTextareaRef}
              className="ink-source-textarea"
              style={{ fontSize: `${Math.max(11, Math.round((14 * zoomPercent) / 100))}px` }}
              value={content}
              spellCheck={false}
              placeholder="在此编写纯 Markdown 源码（按住 Ctrl + 点击链接可直接跳转）..."
              onChange={(e) => {
                const next = e.target.value;
                lastEmittedMarkdownRef.current = next;
                onChange(next);
              }}
              onClick={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  const ta = e.currentTarget;
                  const href = extractLinkAtSourceOffset(ta.value, ta.selectionStart);
                  if (href) {
                    e.preventDefault();
                    onNavigateLinkRef.current(href);
                  }
                }
              }}
            />
          </div>
        )}

        {mode === 'wysiwyg' && activeLink && (
          <LinkBubble
            link={activeLink}
            onApply={handleApplyLink}
            onUnlink={handleUnlink}
            onNavigateLink={onNavigateLink}
            onClose={() => setActiveLink(null)}
          />
        )}

        {mode === 'wysiwyg' && activeTable && (
          <TableToolbar table={activeTable} onAction={runTableCommand} />
        )}

        {mode === 'wysiwyg' && contextMenu && (
          <ContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            items={buildEditorContextMenu()}
            onClose={() => setContextMenu(null)}
          />
        )}
      </div>
    );
  },
);
