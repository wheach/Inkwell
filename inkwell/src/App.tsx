import { useCloudSync } from './components/CloudSync';
import { AlertCircle, RefreshCw, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileViewer } from './components/FileViewer';
import { FindReplaceBar } from './components/FindReplaceBar';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { StatusBar } from './components/StatusBar';
import { TabBar } from './components/TabBar';
import { WELCOME_MARKDOWN } from './components/WelcomeContent';
import { InkwellEditor, type InkwellEditorHandle } from './editor/InkwellEditor';
import {
  platform,
  registerWebVirtualBinaryAsset,
  registerWebVirtualFile,
} from './services/platform';
import {
  DEFAULT_SETTINGS,
  type DocumentTab,
  type EditorMode,
  type FileTreeNode,
  type HeadingFormatAction,
  type InkwellSettings,
  type OutlineItem,
  type SidebarTab,
} from './types/inkwell';
import { buildStandaloneHtml } from './utils/exportHtml';
import { computeDocumentStats, extractOutlineFromMarkdown } from './utils/markdownStats';
import {
  detectFileKindByName,
  getDirName,
  getFileName,
  getFileStem,
  rewriteMigratedImagePaths,
} from './utils/pathUtils';
import { classifyLinkTarget } from './utils/urlSecurity';

const SETTINGS_STORAGE_KEY = 'inkwell.settings.v1';
const RECENT_STORAGE_KEY = 'inkwell.recent.v1';
const MAX_RECENT_FILES = 10;

interface ToastMessage {
  id: number;
  text: string;
  tone: 'info' | 'error';
}

function loadSettings(): InkwellSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function loadRecentFiles(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function createWelcomeTab(): DocumentTab {
  return {
    id: `tab-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: '欢迎使用 Inkwell.md',
    path: null,
    fileKind: 'markdown',
    content: WELCOME_MARKDOWN,
    savedContent: WELCOME_MARKDOWN,
    encoding: 'UTF-8',
    lineEnding: 'LF',
    isDirty: false,
    externalModified: false,
    lastModifiedMs: Date.now(),
    tempImagePaths: [],
  };
}

function createEmptyTab(index: number): DocumentTab {
  return {
    id: `tab-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: index <= 1 ? '未命名.md' : `未命名-${index}.md`,
    path: null,
    fileKind: 'markdown',
    content: '',
    savedContent: '',
    encoding: 'UTF-8',
    lineEnding: 'LF',
    isDirty: false,
    externalModified: false,
    lastModifiedMs: Date.now(),
    tempImagePaths: [],
  };
}

export function App() {
  const [settings, setSettings] = useState<InkwellSettings>(loadSettings);
  const [recentFiles, setRecentFiles] = useState<string[]>(loadRecentFiles);
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false,
  );

  const [tabs, setTabs] = useState<DocumentTab[]>(() => [createWelcomeTab()]);
  const [activeTabId, setActiveTabId] = useState<string>(() => tabs[0].id);
  const [mode, setMode] = useState<EditorMode>('wysiwyg');

  // Navigation history across tabs (for Alt+Left / Alt+Right after local file jumps)
  const [navHistory, setNavHistory] = useState<string[]>(() => [tabs[0].id]);
  const [navIndex, setNavIndex] = useState<number>(0);

  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('outline');
  const [workspaceRoot, setWorkspaceRoot] = useState<string | null>(null);
  const [treeNodes, setTreeNodes] = useState<FileTreeNode[]>([]);
  const [outline, setOutline] = useState<OutlineItem[]>(() =>
    extractOutlineFromMarkdown(WELCOME_MARKDOWN),
  );
  const [activeHeadingIndex, setActiveHeadingIndex] = useState<number>(0);

  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [pendingCloseTabId, setPendingCloseTabId] = useState<string | null>(null);
  const [pendingCreateLocalPath, setPendingCreateLocalPath] = useState<string | null>(null);

  // Find & Replace UI state
  const [findOpen, setFindOpen] = useState(false);
  const [replaceVisible, setReplaceVisible] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [findActiveIdx, setFindActiveIdx] = useState(-1);
  const [findTotal, setFindTotal] = useState(0);
  const [findError, setFindError] = useState<string | null>(null);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const editorRef = useRef<InkwellEditorHandle | null>(null);
  const untitledCounterRef = useRef<number>(1);
  const tabsRef = useRef<DocumentTab[]>(tabs);
  tabsRef.current = tabs;
  const activeTabIdRef = useRef<string>(activeTabId);
  activeTabIdRef.current = activeTabId;

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) || tabs[0],
    [tabs, activeTabId],
  );

  const resolvedDark =
    settings.theme === 'dark' || (settings.theme === 'system' && systemDark);

  const notify = useCallback((text: string, tone: 'info' | 'error' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-2), { id, text, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3200);
  }, []);

  const pushRecentFile = useCallback((filePath: string) => {
    setRecentFiles((prev) => {
      const next = [filePath, ...prev.filter((p) => p !== filePath)].slice(0, MAX_RECENT_FILES);
      try {
        localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore quota errors
      }
      return next;
    });
  }, []);

  const activateTab = useCallback(
    (tabId: string, recordHistory = true) => {
      setActiveTabId(tabId);
      const nextTab = tabsRef.current.find((t) => t.id === tabId);
      if (nextTab) {
        setOutline(
          nextTab.fileKind === 'markdown' ? extractOutlineFromMarkdown(nextTab.content) : [],
        );
      }
      if (recordHistory) {
        setNavHistory((prev) => {
          const sliced = prev.slice(0, navIndex + 1);
          if (sliced[sliced.length - 1] === tabId) return sliced;
          const next = [...sliced, tabId].slice(-30);
          setNavIndex(next.length - 1);
          return next;
        });
      }
    },
    [navIndex],
  );

  const handleGoBack = useCallback(() => {
    for (let i = navIndex - 1; i >= 0; i--) {
      const targetId = navHistory[i];
      if (tabsRef.current.some((t) => t.id === targetId)) {
        setNavIndex(i);
        activateTab(targetId, false);
        return;
      }
    }
  }, [activateTab, navHistory, navIndex]);

  const handleGoForward = useCallback(() => {
    for (let i = navIndex + 1; i < navHistory.length; i++) {
      const targetId = navHistory[i];
      if (tabsRef.current.some((t) => t.id === targetId)) {
        setNavIndex(i);
        activateTab(targetId, false);
        return;
      }
    }
  }, [activateTab, navHistory, navIndex]);

  const handleCopyPath = useCallback(
    (value: string, label = '路径') => {
      void platform
        .copyText(value)
        .then(() => notify(`已复制${label}：${value}`, 'info'))
        .catch(() => notify('复制失败', 'error'));
    },
    [notify],
  );

  const handleRevealPath = useCallback(
    (targetPath: string) => {
      void platform
        .revealInExplorer(targetPath)
        .catch((err) =>
          notify(err instanceof Error ? err.message : '无法在资源管理器中定位文件', 'error'),
        );
    },
    [notify],
  );

  const adjustZoom = useCallback((deltaPercent: number) => {
    setSettings((s) => ({
      ...s,
      zoomPercent: Math.max(70, Math.min(180, s.zoomPercent + deltaPercent)),
    }));
  }, []);

  const resetZoom = useCallback(() => {
    setSettings((s) => ({ ...s, zoomPercent: 100 }));
  }, []);

  // Sync theme attribute on <html>
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolvedDark ? 'dark' : 'light');
  }, [resolvedDark]);

  // Listen to OS dark/light changes
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Persist user settings
  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota errors
    }
  }, [settings]);

  // Update window document title
  useEffect(() => {
    if (!activeTab) return;
    document.title = `${activeTab.isDirty ? '• ' : ''}${activeTab.title} — Inkwell`;
  }, [activeTab]);

  // Pre-seed rich demo workspace in browser preview mode (including md, svg image, and json)
  useEffect(() => {
    if (!platform.isTauri()) {
      registerWebVirtualFile('/demo-workspace/欢迎使用 Inkwell.md', WELCOME_MARKDOWN);
      registerWebVirtualFile(
        '/demo-workspace/公式与笔记示例.md',
        `# 算法与微积分笔记\n\n## 泰勒展开\n\n$$\nf(x) = \\sum_{n=0}^{\\infty} \\frac{f^{(n)}(a)}{n!}(x-a)^n\n$$\n\n当 $a = 0$ 时即为麦克劳林级数，例如 $e^x = 1 + x + \\frac{x^2}{2!} + \\cdots$。\n\n## 本地与外部链接\n\n- 返回欢迎页（本地跳转）：[欢迎使用 Inkwell](<./欢迎使用 Inkwell.md>)\n- 预览工作区图片：[架构示意 SVG](./inkwell-demo.svg)\n- 外部网站：[KaTeX 官方文档](https://katex.org/)\n`,
      );
      registerWebVirtualFile(
        '/demo-workspace/inkwell-config.json',
        JSON.stringify(
          {
            name: 'Inkwell',
            version: '0.2.0',
            features: ['wysiwyg', 'katex', 'multi-format', 'local-jump', 'outline-actions'],
          },
          null,
          2,
        ),
      );
      const demoSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="220" viewBox="0 0 520 220"><rect width="520" height="220" rx="16" fill="#1e293b"/><text x="260" y="98" text-anchor="middle" fill="#60a5fa" font-family="Segoe UI, sans-serif" font-size="30" font-weight="700">Inkwell Image Viewer</text><text x="260" y="138" text-anchor="middle" fill="#cbd5e1" font-family="Segoe UI, sans-serif" font-size="15">内置轻量图片预览 · 支持缩放与一键复制 Markdown 引用</text></svg>`;
      registerWebVirtualBinaryAsset(
        '/demo-workspace/inkwell-demo.svg',
        `data:image/svg+xml;charset=utf-8,${encodeURIComponent(demoSvg)}`,
      );
    }
  }, []);

  const loadWorkspaceTree = useCallback(
    async (root: string, mdOnly = settings.markdownOnlyInTree) => {
      try {
        const nodes = await platform.readWorkspaceTree(root, mdOnly);
        setTreeNodes(nodes);
      } catch (err) {
        notify(err instanceof Error ? err.message : '读取目录失败', 'error');
      }
    },
    [notify, settings.markdownOnlyInTree],
  );

  const {panel: cloud, status: syncStatus, saved: syncAfterSave, synced} = useCloudSync({
    root: workspaceRoot,
    async onWorkspace(dir) {
      setWorkspaceRoot(dir);
      setSidebarOpen(true);
      setSidebarTab('files');
      await loadWorkspaceTree(dir);
    },
    documents: tabs.flatMap(t => t.path && !t.externalModified ? [[t.path, t.lastModifiedMs] as [string, number]] : []),
    protectedPaths: tabs.flatMap(t => t.path && (t.isDirty || t.externalModified) ? [t.path] : []),
    notify,
    onChanged(paths) {
      const key = (path: string) => path.replace(/\\/g, '/').toLowerCase();
      const changed = new Set(paths.map(key));
      setTabs(prev => prev.map(t => t.path && changed.has(key(t.path))
        ? { ...t, externalModified: true } : t));
      if (workspaceRoot) void loadWorkspaceTree(workspaceRoot);
    },
  });

  // Open a disk path in tabs (supports Markdown, Text/Code, Image, PDF, and Binary cards)
  const openFileByPath = useCallback(
    async (filePath: string, anchorAfterOpen?: string) => {
      const existing = tabsRef.current.find(
        (t) => t.path && t.path.toLowerCase() === filePath.toLowerCase(),
      );
      if (existing) {
        activateTab(existing.id, true);
        if (anchorAfterOpen && existing.fileKind === 'markdown') {
          window.setTimeout(() => {
            editorRef.current?.scrollToAnchor(anchorAfterOpen);
          }, 120);
        }
        return;
      }

      try {
        const doc = await platform.readDocument(filePath);
        const newTab: DocumentTab = {
          id: `tab-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          title: doc.name,
          path: doc.path,
          fileKind: doc.fileKind,
          fileSize: doc.fileSize,
          content: doc.content,
          savedContent: doc.content,
          encoding: doc.encoding,
          lineEnding: doc.lineEnding,
          isDirty: false,
          externalModified: false,
          lastModifiedMs: doc.modifiedMs,
          tempImagePaths: [],
        };

        setTabs((prev) => {
          if (
            prev.length === 1 &&
            prev[0].path === null &&
            !prev[0].isDirty &&
            (prev[0].content === '' || prev[0].content === WELCOME_MARKDOWN)
          ) {
            return [newTab];
          }
          return [...prev, newTab];
        });
        setActiveTabId(newTab.id);
        setNavHistory((prev) => {
          const sliced = prev.slice(0, navIndex + 1);
          const next = [...sliced, newTab.id].slice(-30);
          setNavIndex(next.length - 1);
          return next;
        });
        setOutline(doc.fileKind === 'markdown' ? extractOutlineFromMarkdown(doc.content) : []);
        pushRecentFile(doc.path);

        if (anchorAfterOpen && doc.fileKind === 'markdown') {
          window.setTimeout(() => {
            editorRef.current?.scrollToAnchor(anchorAfterOpen);
          }, 180);
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : '打开文件失败', 'error');
      }
    },
    [activateTab, navIndex, notify, pushRecentFile],
  );

  // Unified link navigation: external http/https/mailto, #anchor, and local relative/absolute files
  const handleNavigateLink = useCallback(
    async (rawHref: string) => {
      const target = classifyLinkTarget(rawHref);
      if (target.kind === 'invalid') {
        notify(target.reason, 'error');
        return;
      }

      if (target.kind === 'external') {
        try {
          await platform.openExternalUrl(target.url);
        } catch (err) {
          notify(err instanceof Error ? err.message : '打开外部浏览器失败', 'error');
        }
        return;
      }

      if (target.kind === 'anchor') {
        const found = editorRef.current?.scrollToAnchor(target.anchor);
        if (!found) {
          notify(`未在当前文档中找到章节：#${target.anchor}`, 'error');
        }
        return;
      }

      // Local file navigation
      try {
        const currentTab = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
        const baseForResolve =
          currentTab?.path || (workspaceRoot ? `${workspaceRoot}/_placeholder.md` : null);
        const resolved = await platform.resolveLocalPath(baseForResolve, target.rawPath);
        const exists = await platform.checkPathExists(resolved);

        if (!exists) {
          const kind = detectFileKindByName(resolved);
          if (kind === 'markdown' || kind === 'text') {
            setPendingCreateLocalPath(resolved);
          } else {
            notify(`目标本地文件不存在：${resolved}`, 'error');
          }
          return;
        }

        const kind = detectFileKindByName(resolved);
        if (kind === 'binary' && platform.isTauri()) {
          try {
            await platform.openLocalFileWithOs(resolved);
          } catch (err) {
            notify(err instanceof Error ? err.message : '无法打开本地文件', 'error');
            await openFileByPath(resolved);
          }
        } else {
          await openFileByPath(resolved, target.anchor);
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : '解析本地文件路径失败', 'error');
      }
    },
    [notify, openFileByPath, workspaceRoot],
  );

  // On startup: check CLI file argument or recover crash drafts
  useEffect(() => {
    void (async () => {
      const initialPath = await platform.getInitialOpenPath();
      if (initialPath) {
        await openFileByPath(initialPath);
        return;
      }
      const drafts = platform.loadDraftSnapshots();
      if (drafts.length > 0) {
        const restored: DocumentTab[] = drafts.map((d) => ({
          id: d.id,
          title: d.title,
          path: d.path,
          fileKind: d.path ? detectFileKindByName(d.path) : 'markdown',
          content: d.content,
          savedContent: '',
          encoding: 'UTF-8',
          lineEnding: 'LF',
          isDirty: true,
          externalModified: false,
          lastModifiedMs: Date.now(),
          tempImagePaths: [],
        }));
        setTabs(restored);
        setActiveTabId(restored[0].id);
        setNavHistory([restored[0].id]);
        setNavIndex(0);
        notify(`已自动恢复 ${restored.length} 篇上次未保存的草稿`, 'info');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Listen to native OS file drops onto the Tauri window
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    void platform
      .listenWindowFileDrop(async (paths) => {
        for (const p of paths) {
          const kind = detectFileKindByName(p);
          const current = tabsRef.current.find((t) => t.id === activeTabIdRef.current);

          // Dropping an image onto an active Markdown document imports & embeds it via zero-Base64 path copy!
          if (kind === 'image' && current && current.fileKind === 'markdown' && mode === 'wysiwyg') {
            try {
              const imported = await platform.importImageFromDiskPath(
                current.path,
                p,
                settings.assetFolderRule,
              );
              const alt = getFileStem(getFileName(p));
              const latest = editorRef.current?.flushMarkdown() ?? current.content;
              const appended = `${latest.trimEnd()}\n\n![${alt}](${imported.relativePath})\n`;
              setTabs((prev) =>
                prev.map((t) =>
                  t.id === current.id
                    ? {
                        ...t,
                        content: appended,
                        isDirty: appended !== t.savedContent,
                        tempImagePaths: imported.isTemp
                          ? [...t.tempImagePaths, imported.relativePath]
                          : t.tempImagePaths,
                      }
                    : t,
                ),
              );
              notify(
                imported.isTemp
                  ? '已拖入图片并暂存（首次保存文档时自动归档）'
                  : `已拖入并归档图片至 ${imported.relativePath}`,
                'info',
              );
              continue;
            } catch {
              // Fall back to opening the image directly in a viewer tab
            }
          }

          await openFileByPath(p);
        }
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      unlisten?.();
    };
  }, [mode, notify, openFileByPath, settings.assetFolderRule]);

  // Persist crash-recovery draft snapshots for dirty editable tabs
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const dirtyTabs = tabs
        .filter((t) => t.isDirty && (t.fileKind === 'markdown' || t.fileKind === 'text'))
        .map((t) => ({ id: t.id, title: t.title, path: t.path, content: t.content }));
      if (dirtyTabs.length > 0) {
        platform.saveDraftSnapshots(dirtyTabs);
      } else {
        platform.clearDraftSnapshots();
      }
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [tabs]);

  // Subscribe to Rust file watcher events
  useEffect(() => {
    let cleanup: (() => void) | null = null;
    void platform
      .listenFsChanges((payload) => {
        if (workspaceRoot) {
          void loadWorkspaceTree(workspaceRoot);
        }
        if (payload.kind === 'modified') {
          const normalizedChanged = new Set(
            payload.paths.map((p) => p.replace(/\\/g, '/').toLowerCase()),
          );
          setTabs((prev) =>
            prev.map((tab) => {
              if (!tab.path) return tab;
              const tabKey = tab.path.replace(/\\/g, '/').toLowerCase();
              if (normalizedChanged.has(tabKey)) {
                return { ...tab, externalModified: true };
              }
              return tab;
            }),
          );
        }
      })
      .then((unlisten) => {
        cleanup = unlisten;
      });
    return () => {
      cleanup?.();
    };
  }, [loadWorkspaceTree, workspaceRoot]);

  const saveTab = useCallback(
    async (tabId: string, saveAs = false): Promise<boolean> => {
      const target = tabsRef.current.find((t) => t.id === tabId);
      if (!target || (target.fileKind !== 'markdown' && target.fileKind !== 'text')) {
        return false;
      }

      let destPath = saveAs ? null : target.path;
      if (!destPath) {
        destPath = await platform.saveFileDialog(target.title);
        if (!destPath) return false;
      }

      try {
        const flushedContent =
          tabId === activeTabIdRef.current && target.fileKind === 'markdown' && editorRef.current
            ? editorRef.current.flushMarkdown()
            : target.content;
        let finalContent = flushedContent;
        let migratedCount = 0;
        let applyMigration = (content: string) => content;

        if (target.tempImagePaths.length > 0) {
          const migrated = await platform.migrateTempImages(
            destPath,
            target.tempImagePaths,
            settings.assetFolderRule,
          );
          if (migrated.length > 0) {
            applyMigration = content => rewriteMigratedImagePaths(content, migrated);
            finalContent = applyMigration(finalContent);
            migratedCount = migrated.length;
          }
        }

        const res = await platform.writeDocumentAtomic(destPath, finalContent, target.lineEnding);
        const nextTitle = getFileName(res.path);

        setTabs((prev) =>
          prev.map((t) => {
            if (t.id !== tabId) return t;
            // The user may have kept typing during the asynchronous disk write.
            const edited = t.content !== target.content && t.content !== flushedContent;
            const content = edited ? applyMigration(t.content) : finalContent;
            return {
              ...t,
              path: res.path,
              title: nextTitle,
              content,
              savedContent: finalContent,
              isDirty: content !== finalContent,
              externalModified: false,
              lastModifiedMs: res.modifiedMs,
              tempImagePaths: t.tempImagePaths.filter(path => !target.tempImagePaths.includes(path)),
            };
          }),
        );
        syncAfterSave(res.path);
        pushRecentFile(res.path);

        if (workspaceRoot) {
          void loadWorkspaceTree(workspaceRoot);
        }

        notify(
          migratedCount > 0
            ? `已保存 ${nextTitle}，并自动归档 ${migratedCount} 张暂存图片`
            : `已保存 ${nextTitle}`,
          'info',
        );
        return true;
      } catch (err) {
        notify(err instanceof Error ? err.message : '保存文件失败', 'error');
        return false;
      }
    },
    [loadWorkspaceTree, notify, pushRecentFile, settings.assetFolderRule, workspaceRoot, syncAfterSave],
  );

  // Auto-save timer for saved-path editable documents
  useEffect(() => {
    if (
      !settings.autoSave ||
      !activeTab ||
      activeTab.externalModified ||
      !activeTab.isDirty ||
      !activeTab.path ||
      (activeTab.fileKind !== 'markdown' && activeTab.fileKind !== 'text')
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void saveTab(activeTab.id, false);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [activeTab, saveTab, settings.autoSave]);

  const handleContentChange = useCallback(
    (nextText: string) => {
      const currentId = activeTabIdRef.current;
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.id !== currentId) return tab;
          const dirty = nextText !== tab.savedContent;
          return { ...tab, content: nextText, isDirty: dirty };
        }),
      );
      if (mode === 'source') {
        setOutline(extractOutlineFromMarkdown(nextText));
      }
    },
    [mode],
  );

  const handleTempImageCreated = useCallback((tempPath: string) => {
    const currentId = activeTabIdRef.current;
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === currentId
          ? { ...tab, tempImagePaths: [...tab.tempImagePaths, tempPath] }
          : tab,
      ),
    );
  }, []);

  const handleNewTab = useCallback(() => {
    untitledCounterRef.current += 1;
    const next = createEmptyTab(untitledCounterRef.current);
    setTabs((prev) => [...prev, next]);
    activateTab(next.id, true);
    setOutline([]);
    requestAnimationFrame(() => editorRef.current?.focus());
  }, [activateTab]);

  const forceCloseTab = useCallback(
    (tabId: string) => {
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === tabId);
        if (idx < 0) return prev;
        const remaining = prev.filter((t) => t.id !== tabId);
        if (remaining.length === 0) {
          const fresh = createEmptyTab(1);
          setActiveTabId(fresh.id);
          setOutline([]);
          return [fresh];
        }
        if (activeTabIdRef.current === tabId) {
          const nextTab = remaining[Math.max(0, idx - 1)];
          setActiveTabId(nextTab.id);
          setOutline(
            nextTab.fileKind === 'markdown' ? extractOutlineFromMarkdown(nextTab.content) : [],
          );
        }
        return remaining;
      });
    },
    [],
  );

  const requestCloseTab = useCallback(
    (tabId: string) => {
      const target = tabsRef.current.find((t) => t.id === tabId);
      if (!target) return;
      if (target.isDirty) {
        setPendingCloseTabId(tabId);
      } else {
        forceCloseTab(tabId);
      }
    },
    [forceCloseTab],
  );

  const handleCloseOtherTabs = useCallback(
    (keepId: string) => {
      const skippedDirty: string[] = [];
      setTabs((prev) => {
        const kept = prev.filter((t) => {
          if (t.id === keepId) return true;
          if (t.isDirty) {
            skippedDirty.push(t.title);
            return true;
          }
          return false;
        });
        return kept;
      });
      activateTab(keepId, false);
      if (skippedDirty.length > 0) {
        notify(`已保留 ${skippedDirty.length} 个未保存标签页以防丢稿`, 'info');
      }
    },
    [activateTab, notify],
  );

  const handleCloseRightTabs = useCallback(
    (anchorId: string) => {
      const idx = tabsRef.current.findIndex((t) => t.id === anchorId);
      if (idx < 0) return;
      const skippedDirty: string[] = [];
      setTabs((prev) =>
        prev.filter((t, i) => {
          if (i <= idx) return true;
          if (t.isDirty) {
            skippedDirty.push(t.title);
            return true;
          }
          return false;
        }),
      );
      if (skippedDirty.length > 0) {
        notify(`已保留右侧 ${skippedDirty.length} 个未保存标签页`, 'info');
      }
    },
    [notify],
  );

  const handleOpenFile = useCallback(async () => {
    const selected = await platform.openFileDialog();
    if (selected) {
      await openFileByPath(selected);
    }
  }, [openFileByPath]);

  const handleOpenFolder = useCallback(async () => {
    const dir = await platform.openFolderDialog();
    if (dir) {
      setWorkspaceRoot(dir);
      setSidebarOpen(true);
      setSidebarTab('files');
      await loadWorkspaceTree(dir);
    }
  }, [loadWorkspaceTree]);

  const handleReloadExternal = useCallback(async () => {
    if (!activeTab?.path) return;
    try {
      const doc = await platform.readDocument(activeTab.path);
      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeTab.id
            ? {
                ...t,
                fileKind: doc.fileKind,
                fileSize: doc.fileSize,
                content: doc.content,
                savedContent: doc.content,
                encoding: doc.encoding,
                lineEnding: doc.lineEnding,
                isDirty: false,
                externalModified: false,
                lastModifiedMs: doc.modifiedMs,
              }
            : t,
        ),
      );
      notify('已重新加载磁盘最新版本', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : '重新加载失败', 'error');
    }
  }, [activeTab, notify]);

  const handleExportHtml = useCallback(async () => {
    if (!activeTab || activeTab.fileKind !== 'markdown') return;
    try {
      const latestMarkdown = editorRef.current?.flushMarkdown() ?? activeTab.content;
      const html = buildStandaloneHtml(getFileStem(activeTab.title), latestMarkdown, resolvedDark);
      const saved = await platform.exportHtmlFile(`${getFileStem(activeTab.title)}.html`, html);
      if (saved) {
        notify('已导出离线单文件 HTML', 'info');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : '导出 HTML 失败', 'error');
    }
  }, [activeTab, notify, resolvedDark]);

  const handleExportPdf = useCallback(() => {
    if (activeTab.fileKind !== 'markdown') return;
    if (mode !== 'wysiwyg') {
      setMode('wysiwyg');
      setTimeout(() => window.print(), 180);
    } else {
      window.print();
    }
  }, [activeTab.fileKind, mode]);

  const handleFormatHeading = useCallback(
    (headingIndex: number, action: HeadingFormatAction) => {
      if (activeTab.fileKind !== 'markdown') return;
      editorRef.current?.formatHeadingByIndex(headingIndex, action);
    },
    [activeTab.fileKind],
  );

  const applyFind = useCallback((q: string, cs: boolean, rx: boolean) => {
    const res = editorRef.current?.findUpdate({ query: q, caseSensitive: cs, useRegex: rx });
    if (res) {
      setFindTotal(res.total);
      setFindActiveIdx(res.activeIndex);
      setFindError(res.error);
    }
  }, []);

  // Global keyboard shortcuts (including Zoom Ctrl+=/−/0 and Alt+←/→ history)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;

      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          handleGoBack();
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          handleGoForward();
          return;
        }
      }

      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;

      const key = e.key.toLowerCase();

      if (key === 's') {
        e.preventDefault();
        void saveTab(activeTabIdRef.current, e.shiftKey);
      } else if (key === 'n') {
        e.preventDefault();
        handleNewTab();
      } else if (key === 'o') {
        e.preventDefault();
        void handleOpenFile();
      } else if (key === 'w') {
        e.preventDefault();
        requestCloseTab(activeTabIdRef.current);
      } else if (key === '/' && activeTab.fileKind === 'markdown') {
        e.preventDefault();
        editorRef.current?.flushMarkdown();
        setMode((prev) => (prev === 'wysiwyg' ? 'source' : 'wysiwyg'));
      } else if (key === 'f' && activeTab.fileKind === 'markdown') {
        e.preventDefault();
        setFindOpen(true);
        setReplaceVisible(false);
      } else if (key === 'h' && activeTab.fileKind === 'markdown') {
        e.preventDefault();
        setFindOpen(true);
        setReplaceVisible(true);
      } else if (key === 'l' && e.shiftKey) {
        e.preventDefault();
        setSidebarOpen((prev) => !prev);
      } else if (e.key === '=' || e.key === '+') {
        e.preventDefault();
        adjustZoom(10);
      } else if (e.key === '-') {
        e.preventDefault();
        adjustZoom(-10);
      } else if (e.key === '0' && !e.shiftKey) {
        e.preventDefault();
        resetZoom();
      } else if (e.key === 'Tab') {
        e.preventDefault();
        const list = tabsRef.current;
        if (list.length <= 1) return;
        const idx = list.findIndex((t) => t.id === activeTabIdRef.current);
        const delta = e.shiftKey ? -1 : 1;
        const next = list[(idx + delta + list.length) % list.length];
        activateTab(next.id, true);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeTab.fileKind,
    activateTab,
    adjustZoom,
    handleGoBack,
    handleGoForward,
    handleNewTab,
    handleOpenFile,
    requestCloseTab,
    resetZoom,
    saveTab,
  ]);

  const stats = useMemo(
    () =>
      activeTab.fileKind === 'markdown' || activeTab.fileKind === 'text'
        ? computeDocumentStats(activeTab.content || '')
        : { words: 0, chars: 0, lines: 0, readingMinutes: 0 },
    [activeTab.content, activeTab.fileKind],
  );

  const canGoBack = useMemo(() => {
    for (let i = navIndex - 1; i >= 0; i--) {
      if (tabs.some((t) => t.id === navHistory[i])) return true;
    }
    return false;
  }, [navHistory, navIndex, tabs]);

  const canGoForward = useMemo(() => {
    for (let i = navIndex + 1; i < navHistory.length; i++) {
      if (tabs.some((t) => t.id === navHistory[i])) return true;
    }
    return false;
  }, [navHistory, navIndex, tabs]);

  const pendingCloseTab = pendingCloseTabId
    ? tabs.find((t) => t.id === pendingCloseTabId) || null
    : null;

  return (
    <div className="ink-app">
      <TabBar
        synced={synced}
        tabs={tabs}
        activeTabId={activeTab.id}
        activeFileKind={activeTab.fileKind}
        workspaceRoot={workspaceRoot}
        recentFiles={recentFiles}
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        sidebarOpen={sidebarOpen}
        mode={mode}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onGoBack={handleGoBack}
        onGoForward={handleGoForward}
        onSelectTab={(id) => activateTab(id, true)}
        onCloseTab={requestCloseTab}
        onCloseOtherTabs={handleCloseOtherTabs}
        onCloseRightTabs={handleCloseRightTabs}
        onNewTab={handleNewTab}
        onOpenFile={() => void handleOpenFile()}
        onOpenRecentFile={(p) => void openFileByPath(p)}
        onClearRecentFiles={() => {
          setRecentFiles([]);
          localStorage.removeItem(RECENT_STORAGE_KEY);
        }}
        onCopyPath={handleCopyPath}
        onRevealPath={handleRevealPath}
        onSave={() => void saveTab(activeTab.id, false)}
        onInsertImage={() => void editorRef.current?.triggerImagePicker()}
        onInsertMath={() => editorRef.current?.insertMathBlock()}
        onInsertLink={() => editorRef.current?.openLinkCreator()}
        onInsertTable={() => editorRef.current?.insertTable(3, 3)}
        onToggleMode={() => {
          editorRef.current?.flushMarkdown();
          setMode((m) => (m === 'wysiwyg' ? 'source' : 'wysiwyg'));
        }}
        onOpenFind={() => {
          setFindOpen(true);
          setReplaceVisible(false);
        }}
        onExportHtml={() => void handleExportHtml()}
        onExportPdf={handleExportPdf}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <div className="ink-main">
        <Sidebar
          open={sidebarOpen}
          width={settings.sidebarWidth}
          activeTab={sidebarTab}
          workspaceRoot={workspaceRoot}
          treeNodes={treeNodes}
          activeFilePath={activeTab.path}
          markdownOnly={settings.markdownOnlyInTree}
          outline={outline}
          activeHeadingIndex={activeHeadingIndex}
          onWidthChange={(w) => setSettings((s) => ({ ...s, sidebarWidth: w }))}
          onResetWidth={() => setSettings((s) => ({ ...s, sidebarWidth: DEFAULT_SETTINGS.sidebarWidth }))}
          onChangeTab={setSidebarTab}
          onOpenFolder={() => void handleOpenFolder()}
          onOpenFile={(p) => void openFileByPath(p)}
          onRefreshTree={() => workspaceRoot && void loadWorkspaceTree(workspaceRoot)}
          onToggleFilter={() => {
            const next = !settings.markdownOnlyInTree;
            setSettings((s) => ({ ...s, markdownOnlyInTree: next }));
            if (workspaceRoot) void loadWorkspaceTree(workspaceRoot, next);
          }}
          onCreateEntry={async (parentDir, name, isDir) => {
            try {
              const created = await platform.createEntry(parentDir, name, isDir);
              if (workspaceRoot) await loadWorkspaceTree(workspaceRoot);
              if (!isDir) await openFileByPath(created);
              notify(`已创建 ${name}`, 'info');
            } catch (err) {
              notify(err instanceof Error ? err.message : '创建失败', 'error');
            }
          }}
          onRenameEntry={async (oldPath, newName) => {
            try {
              const renamed = await platform.renameEntry(oldPath, newName);
              setTabs((prev) =>
                prev.map((t) =>
                  t.path === oldPath ? { ...t, path: renamed, title: getFileName(renamed) } : t,
                ),
              );
              if (workspaceRoot) await loadWorkspaceTree(workspaceRoot);
              notify(`已重命名为 ${newName}`, 'info');
            } catch (err) {
              notify(err instanceof Error ? err.message : '重命名失败', 'error');
            }
          }}
          onDeleteEntry={async (targetPath) => {
            try {
              await platform.deleteEntry(targetPath);
              if (workspaceRoot) await loadWorkspaceTree(workspaceRoot);
              notify(`已将 ${getFileName(targetPath)} 移入回收站`, 'info');
            } catch (err) {
              notify(err instanceof Error ? err.message : '删除失败', 'error');
            }
          }}
          onCopyPath={handleCopyPath}
          onRevealPath={handleRevealPath}
          onSelectHeading={(idx) => {
            setActiveHeadingIndex(idx);
            editorRef.current?.scrollToHeadingIndex(idx);
          }}
          onFormatHeading={handleFormatHeading}
          onCopyAnchorLink={(mdLink) => handleCopyPath(mdLink, '标题锚点链接')}
        />

        <main className="ink-workspace">
          {activeTab.externalModified && (
            <div className="ink-external-banner">
              <AlertCircle size={15} />
              <span>磁盘上的文件已被外部程序修改。</span>
              <button
                type="button"
                className="ink-banner-btn is-primary"
                onClick={() => void handleReloadExternal()}
              >
                <RefreshCw size={12} /> 重新加载
              </button>
              <button
                type="button"
                className="ink-banner-btn"
                onClick={() =>
                  setTabs((prev) =>
                    prev.map((t) =>
                      t.id === activeTab.id ? { ...t, externalModified: false } : t,
                    ),
                  )
                }
              >
                保留当前内容
              </button>
            </div>
          )}

          {activeTab.fileKind === 'markdown' ? (
            <>
              <FindReplaceBar
                visible={findOpen}
                showReplace={replaceVisible}
                query={findQuery}
                replaceText={replaceText}
                caseSensitive={caseSensitive}
                useRegex={useRegex}
                activeIndex={findActiveIdx}
                totalMatches={findTotal}
                error={findError}
                onQueryChange={(q) => {
                  setFindQuery(q);
                  applyFind(q, caseSensitive, useRegex);
                }}
                onReplaceTextChange={setReplaceText}
                onToggleCase={() => {
                  const next = !caseSensitive;
                  setCaseSensitive(next);
                  applyFind(findQuery, next, useRegex);
                }}
                onToggleRegex={() => {
                  const next = !useRegex;
                  setUseRegex(next);
                  applyFind(findQuery, caseSensitive, next);
                }}
                onToggleReplaceRow={() => setReplaceVisible((v) => !v)}
                onStep={(delta) => {
                  const res = editorRef.current?.findStep(delta);
                  if (res) {
                    setFindTotal(res.total);
                    setFindActiveIdx(res.activeIndex);
                  }
                }}
                onReplaceCurrent={() => {
                  const res = editorRef.current?.findReplaceCurrent(replaceText);
                  if (res) {
                    setFindTotal(res.total);
                    setFindActiveIdx(res.activeIndex);
                  }
                }}
                onReplaceAll={() => {
                  const res = editorRef.current?.findReplaceAll(replaceText);
                  if (res) {
                    setFindTotal(res.total);
                    setFindActiveIdx(res.activeIndex);
                    notify('已完成全部替换', 'info');
                  }
                }}
                onClose={() => {
                  setFindOpen(false);
                  setFindQuery('');
                  applyFind('', caseSensitive, useRegex);
                  editorRef.current?.focus();
                }}
              />

              <InkwellEditor
                ref={editorRef}
                tabId={activeTab.id}
                docPath={activeTab.path}
                content={activeTab.content}
                mode={mode}
                assetFolderRule={settings.assetFolderRule}
                editorWidth={settings.editorWidth}
                fontSize={settings.fontSize}
                zoomPercent={settings.zoomPercent}
                lineHeight={settings.lineHeight}
                onChange={handleContentChange}
                onOutlineChange={setOutline}
                onActiveHeadingChange={setActiveHeadingIndex}
                onTempImageCreated={handleTempImageCreated}
                onNavigateLink={(href) => void handleNavigateLink(href)}
                onAdjustZoom={adjustZoom}
                onNotify={notify}
              />
            </>
          ) : (
            <FileViewer
              tab={activeTab}
              fontSize={settings.fontSize}
              zoomPercent={settings.zoomPercent}
              onChangeText={handleContentChange}
              onCopyPath={(p) => handleCopyPath(p, '完整路径')}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      <StatusBar
        syncStatus={syncStatus}
        filePath={activeTab.path}
        fileKind={activeTab.fileKind}
        fileSize={activeTab.fileSize}
        stats={stats}
        encoding={activeTab.encoding}
        lineEnding={activeTab.lineEnding}
        mode={mode}
        zoomPercent={settings.zoomPercent}
        resolvedDark={resolvedDark}
        isDirty={activeTab.isDirty}
        autoSave={settings.autoSave}
        onToggleMode={() => {
          editorRef.current?.flushMarkdown();
          setMode((m) => (m === 'wysiwyg' ? 'source' : 'wysiwyg'));
        }}
        onCopyPath={handleCopyPath}
        onResetZoom={resetZoom}
        onQuickToggleTheme={() =>
          setSettings((s) => ({ ...s, theme: resolvedDark ? 'light' : 'dark' }))
        }
      />

      <SettingsModal
        cloud={cloud}
        open={settingsOpen}
        settings={settings}
        onChange={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
        onClose={() => setSettingsOpen(false)}
      />

      {pendingCloseTab && (
        <div className="ink-modal-backdrop" onClick={() => setPendingCloseTabId(null)}>
          <div className="ink-modal ink-modal-sm" onClick={(e) => e.stopPropagation()}>
            <div className="ink-modal-header">
              <h2>保存更改？</h2>
              <button
                type="button"
                className="ink-icon-btn"
                onClick={() => setPendingCloseTabId(null)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="ink-modal-body">
              <p className="ink-confirm-text">
                文档 <strong>{pendingCloseTab.title}</strong> 有尚未保存的修改，关闭前是否保存？
              </p>
            </div>
            <div className="ink-modal-footer">
              <button
                type="button"
                className="ink-secondary-btn"
                onClick={() => setPendingCloseTabId(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="ink-danger-btn"
                onClick={() => {
                  const id = pendingCloseTab.id;
                  setPendingCloseTabId(null);
                  forceCloseTab(id);
                }}
              >
                放弃更改
              </button>
              <button
                type="button"
                className="ink-primary-btn"
                onClick={async () => {
                  const id = pendingCloseTab.id;
                  const saved = await saveTab(id, false);
                  if (saved) {
                    setPendingCloseTabId(null);
                    forceCloseTab(id);
                  }
                }}
              >
                保存并关闭
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingCreateLocalPath && (
        <div className="ink-modal-backdrop" onClick={() => setPendingCreateLocalPath(null)}>
          <div className="ink-modal ink-modal-sm" onClick={(e) => e.stopPropagation()}>
            <div className="ink-modal-header">
              <h2>创建本地链接文档？</h2>
              <button
                type="button"
                className="ink-icon-btn"
                onClick={() => setPendingCreateLocalPath(null)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="ink-modal-body">
              <p className="ink-confirm-text">
                目标文件尚未存在：
                <br />
                <code>{pendingCreateLocalPath}</code>
                <br />
                是否立即创建并在新标签页中打开？
              </p>
            </div>
            <div className="ink-modal-footer">
              <button
                type="button"
                className="ink-secondary-btn"
                onClick={() => setPendingCreateLocalPath(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="ink-primary-btn"
                onClick={async () => {
                  const targetPath = pendingCreateLocalPath;
                  setPendingCreateLocalPath(null);
                  try {
                    const parentDir = getDirName(targetPath);
                    const fileName = getFileName(targetPath);
                    if (parentDir && platform.isTauri()) {
                      await platform.writeDocumentAtomic(
                        targetPath,
                        `# ${getFileStem(fileName)}\n\n`,
                        'LF',
                      );
                      syncAfterSave(targetPath);
                    } else {
                      await platform.createEntry(parentDir || '/demo-workspace', fileName, false);
                    }
                    if (workspaceRoot) await loadWorkspaceTree(workspaceRoot);
                    await openFileByPath(targetPath);
                    notify(`已创建并打开 ${fileName}`, 'info');
                  } catch (err) {
                    notify(err instanceof Error ? err.message : '创建目标文件失败', 'error');
                  }
                }}
              >
                立即创建并打开
              </button>
            </div>
          </div>
        </div>
      )}

      {toasts.length > 0 && (
        <div className="ink-toast-stack" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`ink-toast${t.tone === 'error' ? ' is-error' : ''}`}>
              {t.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
