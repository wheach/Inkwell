import { FolderTree, ListTree } from 'lucide-react';
import { useRef, useState } from 'react';
import type {
  FileTreeNode,
  HeadingFormatAction,
  OutlineItem,
  SidebarTab,
} from '../types/inkwell';
import { FileTree } from './FileTree';
import { OutlinePanel } from './OutlinePanel';

interface SidebarProps {
  open: boolean;
  width: number;
  activeTab: SidebarTab;
  workspaceRoot: string | null;
  treeNodes: FileTreeNode[];
  activeFilePath: string | null;
  markdownOnly: boolean;
  outline: OutlineItem[];
  activeHeadingIndex: number;
  onWidthChange: (nextWidth: number) => void;
  onResetWidth: () => void;
  onChangeTab: (tab: SidebarTab) => void;
  onOpenFolder: () => void;
  onOpenFile: (path: string) => void;
  onRefreshTree: () => void;
  onToggleFilter: () => void;
  onCreateEntry: (parentDir: string, name: string, isDir: boolean) => Promise<void>;
  onRenameEntry: (oldPath: string, newName: string) => Promise<void>;
  onDeleteEntry: (path: string) => Promise<void>;
  onCopyPath: (path: string, label?: string) => void;
  onRevealPath: (path: string) => void;
  onSelectHeading: (index: number) => void;
  onFormatHeading: (index: number, action: HeadingFormatAction) => void;
  onCopyAnchorLink: (anchorMarkdown: string) => void;
}

const MIN_SIDEBAR_WIDTH = 180;
const MAX_SIDEBAR_WIDTH = 480;

export function Sidebar({
  open,
  width,
  activeTab,
  workspaceRoot,
  treeNodes,
  activeFilePath,
  markdownOnly,
  outline,
  activeHeadingIndex,
  onWidthChange,
  onResetWidth,
  onChangeTab,
  onOpenFolder,
  onOpenFile,
  onRefreshTree,
  onToggleFilter,
  onCreateEntry,
  onRenameEntry,
  onDeleteEntry,
  onCopyPath,
  onRevealPath,
  onSelectHeading,
  onFormatHeading,
  onCopyAnchorLink,
}: SidebarProps) {
  const [resizing, setResizing] = useState(false);
  const startXRef = useRef(0);
  const startWidthRef = useRef(width);

  if (!open) return null;

  const handleResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    startXRef.current = e.clientX;
    startWidthRef.current = width;
    setResizing(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMouseMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientX - startXRef.current;
      const clamped = Math.max(
        MIN_SIDEBAR_WIDTH,
        Math.min(MAX_SIDEBAR_WIDTH, startWidthRef.current + delta),
      );
      onWidthChange(clamped);
    };

    const onMouseUp = () => {
      setResizing(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  return (
    <aside className="ink-sidebar" style={{ width: `${width}px` }}>
      <div className="ink-sidebar-tabs">
        <button
          type="button"
          className={`ink-sidebar-tab${activeTab === 'outline' ? ' is-active' : ''}`}
          onClick={() => onChangeTab('outline')}
        >
          <ListTree size={14} />
          <span>大纲</span>
        </button>
        <button
          type="button"
          className={`ink-sidebar-tab${activeTab === 'files' ? ' is-active' : ''}`}
          onClick={() => onChangeTab('files')}
        >
          <FolderTree size={14} />
          <span>文件</span>
        </button>
      </div>

      <div className="ink-sidebar-body">
        {activeTab === 'outline' ? (
          <OutlinePanel
            items={outline}
            activeIndex={activeHeadingIndex}
            onSelectHeading={onSelectHeading}
            onFormatHeading={onFormatHeading}
            onCopyAnchorLink={onCopyAnchorLink}
          />
        ) : (
          <FileTree
            workspaceRoot={workspaceRoot}
            nodes={treeNodes}
            activeFilePath={activeFilePath}
            markdownOnly={markdownOnly}
            onOpenFolder={onOpenFolder}
            onOpenFile={onOpenFile}
            onRefresh={onRefreshTree}
            onToggleFilter={onToggleFilter}
            onCreateEntry={onCreateEntry}
            onRenameEntry={onRenameEntry}
            onDeleteEntry={onDeleteEntry}
            onCopyPath={onCopyPath}
            onRevealPath={onRevealPath}
          />
        )}
      </div>

      <div
        className={`ink-sidebar-resizer${resizing ? ' is-resizing' : ''}`}
        title="拖拽调整侧边栏宽度（双击恢复默认宽度）"
        onMouseDown={handleResizeStart}
        onDoubleClick={onResetWidth}
      />
    </aside>
  );
}
