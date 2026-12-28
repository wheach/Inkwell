import {
  ChevronDown,
  ChevronRight,
  File,
  FileCode2,
  FileImage,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { platform } from '../services/platform';
import type { ContextMenuItem, FileTreeNode } from '../types/inkwell';
import { computeRelativePath, detectFileKindByName, getFileName } from '../utils/pathUtils';
import { ContextMenu } from './ContextMenu';

interface FileTreeProps {
  workspaceRoot: string | null;
  nodes: FileTreeNode[];
  activeFilePath: string | null;
  markdownOnly: boolean;
  onOpenFolder: () => void;
  onOpenFile: (path: string) => void;
  onRefresh: () => void;
  onToggleFilter: () => void;
  onCreateEntry: (parentDir: string, name: string, isDir: boolean) => Promise<void>;
  onRenameEntry: (oldPath: string, newName: string) => Promise<void>;
  onDeleteEntry: (path: string) => Promise<void>;
  onCopyPath: (path: string, label?: string) => void;
  onRevealPath: (path: string) => void;
}

function renderFileIcon(name: string) {
  const kind = detectFileKindByName(name);
  if (kind === 'image') return <FileImage size={14} />;
  if (kind === 'text') return <FileCode2 size={14} />;
  if (kind === 'binary') return <File size={14} />;
  return <FileText size={14} />;
}

export function FileTree({
  workspaceRoot,
  nodes,
  activeFilePath,
  markdownOnly,
  onOpenFolder,
  onOpenFile,
  onRefresh,
  onToggleFilter,
  onCreateEntry,
  onRenameEntry,
  onDeleteEntry,
  onCopyPath,
  onRevealPath,
}: FileTreeProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [creating, setCreating] = useState<{ parentDir: string; isDir: boolean } | null>(null);
  const [createValue, setCreateValue] = useState('');
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; node: FileTreeNode } | null>(null);

  const toggleExpand = (dirPath: string) => {
    setExpanded((prev) => ({ ...prev, [dirPath]: !prev[dirPath] }));
  };

  const startCreate = (parentDir: string, isDir: boolean) => {
    setExpanded((prev) => ({ ...prev, [parentDir]: true }));
    setCreating({ parentDir, isDir });
    setCreateValue(isDir ? '' : '未命名.md');
  };

  const commitCreate = async () => {
    if (!creating) return;
    const trimmed = createValue.trim();
    if (!trimmed) {
      setCreating(null);
      return;
    }
    await onCreateEntry(creating.parentDir, trimmed, creating.isDir);
    setCreating(null);
    setCreateValue('');
  };

  const commitRename = async () => {
    if (!renamingPath) return;
    const trimmed = renameValue.trim();
    if (!trimmed || trimmed === getFileName(renamingPath)) {
      setRenamingPath(null);
      return;
    }
    await onRenameEntry(renamingPath, trimmed);
    setRenamingPath(null);
  };

  const buildNodeMenu = (node: FileTreeNode): ContextMenuItem[] => {
    const rel = computeRelativePath(workspaceRoot, node.path);
    const items: ContextMenuItem[] = [];

    if (node.isDir) {
      items.push(
        {
          id: 'new-file',
          label: '在此目录下新建文档',
          onSelect: () => startCreate(node.path, false),
        },
        {
          id: 'new-dir',
          label: '在此目录下新建文件夹',
          onSelect: () => startCreate(node.path, true),
        },
      );
    } else {
      items.push({
        id: 'open-file',
        label: '在标签页中打开',
        onSelect: () => onOpenFile(node.path),
      });
    }

    items.push(
      {
        id: 'copy-full-path',
        label: '复制完整路径',
        dividerBefore: true,
        onSelect: () => onCopyPath(node.path, '完整路径'),
      },
      {
        id: 'copy-rel-path',
        label: '复制相对路径',
        disabled: rel === node.path,
        onSelect: () => onCopyPath(rel, '相对路径'),
      },
      {
        id: 'copy-name',
        label: '复制名称',
        onSelect: () => onCopyPath(node.name, '文件名'),
      },
    );

    if (platform.isTauri()) {
      items.push({
        id: 'reveal',
        label: '在资源管理器中显示',
        dividerBefore: true,
        onSelect: () => onRevealPath(node.path),
      });
    }

    items.push(
      {
        id: 'rename',
        label: '重命名',
        dividerBefore: true,
        onSelect: () => {
          setRenamingPath(node.path);
          setRenameValue(node.name);
        },
      },
      {
        id: 'delete',
        label: '移入回收站',
        danger: true,
        onSelect: () => void onDeleteEntry(node.path),
      },
    );

    return items;
  };

  if (!workspaceRoot) {
    return (
      <div className="ink-sidebar-empty">
        <FolderOpen size={28} strokeWidth={1.5} className="ink-empty-icon" />
        <p className="ink-empty-title">尚未打开工作区文件夹</p>
        <p className="ink-empty-desc">可直接单文件写作，或打开本地文件夹浏览管理多篇文档</p>
        <button type="button" className="ink-primary-btn" onClick={onOpenFolder}>
          打开文件夹
        </button>
      </div>
    );
  }

  const renderNodes = (list: FileTreeNode[], depth: number) =>
    list.map((node) => {
      const isOpen = Boolean(expanded[node.path]);
      const isActive = activeFilePath === node.path;
      const isRenaming = renamingPath === node.path;

      return (
        <div key={node.path}>
          <div
            className={`ink-tree-row${isActive ? ' is-active' : ''}`}
            style={{ paddingLeft: 10 + depth * 14 }}
            onClick={() => {
              if (node.isDir) {
                toggleExpand(node.path);
              } else {
                onOpenFile(node.path);
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ x: e.clientX, y: e.clientY, node });
            }}
          >
            <span className="ink-tree-chevron">
              {node.isDir ? (
                isOpen ? (
                  <ChevronDown size={13} />
                ) : (
                  <ChevronRight size={13} />
                )
              ) : null}
            </span>

            <span className="ink-tree-icon">
              {node.isDir ? (
                isOpen ? (
                  <FolderOpen size={14} />
                ) : (
                  <Folder size={14} />
                )
              ) : (
                renderFileIcon(node.name)
              )}
            </span>

            {isRenaming ? (
              <input
                type="text"
                className="ink-tree-inline-input"
                value={renameValue}
                autoFocus
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => setRenameValue(e.target.value)}
                onBlur={() => void commitRename()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void commitRename();
                  } else if (e.key === 'Escape') {
                    setRenamingPath(null);
                  }
                }}
              />
            ) : (
              <span className="ink-tree-label" title={`${node.path}（右键可复制路径或管理）`}>
                {node.name}
              </span>
            )}

            {!isRenaming && (
              <span className="ink-tree-hover-actions" onClick={(e) => e.stopPropagation()}>
                {node.isDir && (
                  <button
                    type="button"
                    className="ink-mini-icon-btn"
                    title="在此目录下新建文档"
                    onClick={() => startCreate(node.path, false)}
                  >
                    <FilePlus size={12} />
                  </button>
                )}
                <button
                  type="button"
                  className="ink-mini-icon-btn"
                  title="重命名"
                  onClick={() => {
                    setRenamingPath(node.path);
                    setRenameValue(node.name);
                  }}
                >
                  <Pencil size={12} />
                </button>
                <button
                  type="button"
                  className="ink-mini-icon-btn is-danger"
                  title="移入回收站"
                  onClick={() => void onDeleteEntry(node.path)}
                >
                  <Trash2 size={12} />
                </button>
              </span>
            )}
          </div>

          {node.isDir && isOpen && (
            <>
              {creating && creating.parentDir === node.path && (
                <div className="ink-tree-row" style={{ paddingLeft: 24 + (depth + 1) * 14 }}>
                  <input
                    type="text"
                    className="ink-tree-inline-input"
                    placeholder={creating.isDir ? '新文件夹名...' : '新文件名.md'}
                    value={createValue}
                    autoFocus
                    onChange={(e) => setCreateValue(e.target.value)}
                    onBlur={() => void commitCreate()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void commitCreate();
                      } else if (e.key === 'Escape') {
                        setCreating(null);
                      }
                    }}
                  />
                </div>
              )}
              {node.children && renderNodes(node.children, depth + 1)}
            </>
          )}
        </div>
      );
    });

  return (
    <div className="ink-filetree-wrap">
      <div className="ink-filetree-header">
        <span
          className="ink-workspace-name"
          title={`${workspaceRoot}（点击复制工作区路径）`}
          style={{ cursor: 'pointer' }}
          onClick={() => onCopyPath(workspaceRoot, '工作区路径')}
        >
          {getFileName(workspaceRoot)}
        </span>
        <div className="ink-filetree-tools">
          <button
            type="button"
            className="ink-mini-icon-btn"
            title="新建文档"
            onClick={() => startCreate(workspaceRoot, false)}
          >
            <FilePlus size={13} />
          </button>
          <button
            type="button"
            className="ink-mini-icon-btn"
            title="新建文件夹"
            onClick={() => startCreate(workspaceRoot, true)}
          >
            <FolderPlus size={13} />
          </button>
          <button
            type="button"
            className={`ink-chip-mini${markdownOnly ? ' is-active' : ''}`}
            title={markdownOnly ? '当前仅显示 Markdown，点击显示图片/PDF/全部文件' : '当前显示全部文件，点击仅看 Markdown'}
            onClick={onToggleFilter}
          >
            .md
          </button>
          <button
            type="button"
            className="ink-mini-icon-btn"
            title="刷新目录"
            onClick={onRefresh}
          >
            <RefreshCw size={12} />
          </button>
          <button
            type="button"
            className="ink-mini-icon-btn"
            title="切换文件夹"
            onClick={onOpenFolder}
          >
            <FolderOpen size={13} />
          </button>
        </div>
      </div>

      <div className="ink-tree-scroll">
        {creating && creating.parentDir === workspaceRoot && (
          <div className="ink-tree-row" style={{ paddingLeft: 24 }}>
            <input
              type="text"
              className="ink-tree-inline-input"
              placeholder={creating.isDir ? '新文件夹名...' : '新文件名.md'}
              value={createValue}
              autoFocus
              onChange={(e) => setCreateValue(e.target.value)}
              onBlur={() => void commitCreate()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void commitCreate();
                } else if (e.key === 'Escape') {
                  setCreating(null);
                }
              }}
            />
          </div>
        )}
        {nodes.length === 0 ? (
          <div className="ink-tree-empty-hint">目录中暂无匹配文档</div>
        ) : (
          renderNodes(nodes, 0)
        )}
      </div>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={buildNodeMenu(menu.node)}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}
