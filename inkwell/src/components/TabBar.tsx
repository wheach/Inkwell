import {
  ArrowLeft,
  ArrowRight,
  Code2,
  Download,
  FilePlus2,
  FolderOpen,
  History,
  ImagePlus,
  Link2,
  PanelLeft,
  Save,
  Search,
  Settings,
  Sigma,
  Table2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { platform } from '../services/platform';
import type { ContextMenuItem, DocumentTab, EditorMode, FileKind } from '../types/inkwell';
import { computeRelativePath, getFileName } from '../utils/pathUtils';
import { ContextMenu } from './ContextMenu';

interface TabBarProps {
  synced: (path: string, version: number) => boolean;
  tabs: DocumentTab[];
  activeTabId: string;
  activeFileKind: FileKind;
  workspaceRoot: string | null;
  recentFiles: string[];
  canGoBack: boolean;
  canGoForward: boolean;
  sidebarOpen: boolean;
  mode: EditorMode;
  onToggleSidebar: () => void;
  onGoBack: () => void;
  onGoForward: () => void;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onCloseOtherTabs: (id: string) => void;
  onCloseRightTabs: (id: string) => void;
  onNewTab: () => void;
  onOpenFile: () => void;
  onOpenRecentFile: (path: string) => void;
  onClearRecentFiles: () => void;
  onCopyPath: (path: string, label?: string) => void;
  onRevealPath: (path: string) => void;
  onSave: () => void;
  onInsertImage: () => void;
  onInsertMath: () => void;
  onInsertLink: () => void;
  onInsertTable: () => void;
  onToggleMode: () => void;
  onOpenFind: () => void;
  onExportHtml: () => void;
  onExportPdf: () => void;
  onOpenSettings: () => void;
}

export function TabIndicators({tab, synced}: {
  tab: Pick<DocumentTab, 'path' | 'isDirty' | 'externalModified' | 'lastModifiedMs'>;
  synced: TabBarProps['synced'];
}) {
  const confirmed = tab.path && !tab.isDirty && !tab.externalModified &&
    synced(tab.path, tab.lastModifiedMs);
  const label = confirmed ? '已同步 · 与上次云端记录一致'
    : tab.isDirty ? '未同步 · 请先保存修改'
    : tab.externalModified ? '未确认同步 · 磁盘文件已变化'
    : !tab.path ? '未同步 · 尚未保存到文件夹' : '未同步 · 当前版本尚未确认';
  return (
    <span className="ink-tab-indicators">
      {tab.isDirty && <span className="ink-tab-dirty" role="img" aria-label="未保存" title="未保存" />}
      <span role="img" className={'ink-tab-sync' + (confirmed ? ' is-synced' : '')}
        aria-label={confirmed ? '已同步' : '未同步'} title={label} />
    </span>
  );
}

export function TabBar({
  synced,
  tabs,
  activeTabId,
  activeFileKind,
  workspaceRoot,
  recentFiles,
  canGoBack,
  canGoForward,
  sidebarOpen,
  mode,
  onToggleSidebar,
  onGoBack,
  onGoForward,
  onSelectTab,
  onCloseTab,
  onCloseOtherTabs,
  onCloseRightTabs,
  onNewTab,
  onOpenFile,
  onOpenRecentFile,
  onClearRecentFiles,
  onCopyPath,
  onRevealPath,
  onSave,
  onInsertImage,
  onInsertMath,
  onInsertLink,
  onInsertTable,
  onToggleMode,
  onOpenFind,
  onExportHtml,
  onExportPdf,
  onOpenSettings,
}: TabBarProps) {
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number; tab: DocumentTab } | null>(null);
  const [recentMenu, setRecentMenu] = useState<{ x: number; y: number } | null>(null);

  const isMarkdown = activeFileKind === 'markdown';
  const isEditable = activeFileKind === 'markdown' || activeFileKind === 'text';

  const buildTabMenuItems = (tab: DocumentTab): ContextMenuItem[] => {
    const idx = tabs.findIndex((t) => t.id === tab.id);
    const rel = tab.path ? computeRelativePath(workspaceRoot, tab.path) : null;
    const items: ContextMenuItem[] = [
      {
        id: 'copy-full',
        label: '复制完整路径',
        disabled: !tab.path,
        onSelect: () => tab.path && onCopyPath(tab.path, '完整路径'),
      },
      {
        id: 'copy-rel',
        label: '复制相对路径',
        disabled: !tab.path || !rel || rel === tab.path,
        onSelect: () => rel && onCopyPath(rel, '相对路径'),
      },
      {
        id: 'copy-title',
        label: '复制文件名',
        onSelect: () => onCopyPath(tab.title, '文件名'),
      },
    ];

    if (platform.isTauri() && tab.path) {
      items.push({
        id: 'reveal-tab',
        label: '在资源管理器中显示',
        dividerBefore: true,
        onSelect: () => onRevealPath(tab.path!),
      });
    }

    items.push(
      {
        id: 'close-this',
        label: '关闭当前标签',
        shortcut: 'Ctrl+W',
        dividerBefore: true,
        onSelect: () => onCloseTab(tab.id),
      },
      {
        id: 'close-others',
        label: '关闭其他标签',
        disabled: tabs.length <= 1,
        onSelect: () => onCloseOtherTabs(tab.id),
      },
      {
        id: 'close-right',
        label: '关闭右侧标签',
        disabled: idx < 0 || idx >= tabs.length - 1,
        onSelect: () => onCloseRightTabs(tab.id),
      },
    );
    return items;
  };

  const buildRecentMenuItems = (): ContextMenuItem[] => {
    if (recentFiles.length === 0) {
      return [
        {
          id: 'recent-empty',
          label: '暂无最近打开的文件',
          disabled: true,
          onSelect: () => {},
        },
      ];
    }
    return [
      ...recentFiles.map((filePath, idx) => ({
        id: `recent-${idx}`,
        label: getFileName(filePath),
        onSelect: () => onOpenRecentFile(filePath),
      })),
      {
        id: 'clear-recent',
        label: '清空最近打开记录',
        dividerBefore: true,
        danger: true,
        onSelect: onClearRecentFiles,
      },
    ];
  };

  return (
    <header className="ink-topbar">
      <div className="ink-topbar-left">
        <button
          type="button"
          className={`ink-icon-btn${sidebarOpen ? ' is-active' : ''}`}
          title="切换侧边栏 (Ctrl+Shift+L)"
          onClick={onToggleSidebar}
        >
          <PanelLeft size={16} />
        </button>

        <button
          type="button"
          className="ink-icon-btn"
          title="后退到上一个文档 (Alt+←)"
          disabled={!canGoBack}
          onClick={onGoBack}
        >
          <ArrowLeft size={14} />
        </button>
        <button
          type="button"
          className="ink-icon-btn"
          title="前进到下一个文档 (Alt+→)"
          disabled={!canGoForward}
          onClick={onGoForward}
        >
          <ArrowRight size={14} />
        </button>

        <span className="ink-tb-divider" />

        <button
          type="button"
          className="ink-icon-btn"
          title="打开文件 (Ctrl+O)"
          onClick={onOpenFile}
        >
          <FolderOpen size={15} />
        </button>

        <button
          type="button"
          className="ink-icon-btn"
          title="最近打开的文件"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setRecentMenu({ x: rect.left, y: rect.bottom + 4 });
          }}
        >
          <History size={15} />
        </button>

        <button
          type="button"
          className="ink-icon-btn"
          title="保存当前文档 (Ctrl+S)"
          disabled={!isEditable}
          onClick={onSave}
        >
          <Save size={15} />
        </button>
      </div>

      <div
        className="ink-tabs-scroll"
        onDoubleClick={(e) => {
          if (e.target === e.currentTarget) {
            onNewTab();
          }
        }}
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              className={`ink-tab${isActive ? ' is-active' : ''}`}
              title={`${tab.path || tab.title}（右键可复制路径或管理标签）`}
              onClick={() => onSelectTab(tab.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                setTabMenu({ x: e.clientX, y: e.clientY, tab });
              }}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onCloseTab(tab.id);
                }
              }}
            >
              <span className="ink-tab-title">{tab.title}</span>
              <TabIndicators tab={tab} synced={synced} />
              <button
                type="button"
                className="ink-tab-close"
                title="关闭标签 (Ctrl+W)"
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.id);
                }}
              >
                <X size={12} />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          className="ink-tab-new"
          title="新建文档 (Ctrl+N)"
          onClick={onNewTab}
        >
          <FilePlus2 size={14} />
        </button>
      </div>

      <div className="ink-topbar-actions">
        {isMarkdown && mode === 'wysiwyg' && (
          <>
            <button
              type="button"
              className="ink-icon-btn"
              title="导入本地图片 (Ctrl+Shift+I)"
              onClick={onInsertImage}
            >
              <ImagePlus size={15} />
            </button>
            <button
              type="button"
              className="ink-icon-btn"
              title="插入块级数学公式 (Ctrl+Shift+M)"
              onClick={onInsertMath}
            >
              <Sigma size={15} />
            </button>
            <button
              type="button"
              className="ink-icon-btn"
              title="插入/编辑链接 (Ctrl+K)"
              onClick={onInsertLink}
            >
              <Link2 size={15} />
            </button>
            <button
              type="button"
              className="ink-icon-btn"
              title="插入表格 (Ctrl+T)"
              onClick={onInsertTable}
            >
              <Table2 size={15} />
            </button>
            <span className="ink-tb-divider" />
          </>
        )}

        {isMarkdown && (
          <>
            <button
              type="button"
              className={`ink-icon-btn${mode === 'source' ? ' is-active' : ''}`}
              title="切换源码 / 所见即所得模式 (Ctrl+/)"
              onClick={onToggleMode}
            >
              <Code2 size={15} />
            </button>

            <button
              type="button"
              className="ink-icon-btn"
              title="查找与替换 (Ctrl+F)"
              onClick={onOpenFind}
            >
              <Search size={15} />
            </button>

            <div className="ink-export-group">
              <button
                type="button"
                className="ink-icon-btn"
                title="导出为单文件 HTML"
                onClick={onExportHtml}
              >
                <Download size={15} />
              </button>
              <button
                type="button"
                className="ink-chip-btn"
                title="打印 / 导出 PDF"
                onClick={onExportPdf}
              >
                PDF
              </button>
            </div>
          </>
        )}

        <button
          type="button"
          className="ink-icon-btn"
          title="偏好设置"
          onClick={onOpenSettings}
        >
          <Settings size={15} />
        </button>
      </div>

      {tabMenu && (
        <ContextMenu
          x={tabMenu.x}
          y={tabMenu.y}
          items={buildTabMenuItems(tabMenu.tab)}
          onClose={() => setTabMenu(null)}
        />
      )}

      {recentMenu && (
        <ContextMenu
          x={recentMenu.x}
          y={recentMenu.y}
          items={buildRecentMenuItems()}
          onClose={() => setRecentMenu(null)}
        />
      )}
    </header>
  );
}
