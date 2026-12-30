import { Cloud, Code2, Copy, Eye, Moon, Sun } from 'lucide-react';
import type { DocumentStats, EditorMode, FileKind } from '../types/inkwell';
import { formatFileSize } from '../utils/pathUtils';

interface StatusBarProps {
  syncStatus: string | null;
  filePath: string | null;
  fileKind: FileKind;
  fileSize?: number;
  stats: DocumentStats;
  encoding: string;
  lineEnding: 'LF' | 'CRLF';
  mode: EditorMode;
  zoomPercent: number;
  resolvedDark: boolean;
  isDirty: boolean;
  autoSave: boolean;
  onToggleMode: () => void;
  onCopyPath: (path: string, label?: string) => void;
  onResetZoom: () => void;
  onQuickToggleTheme: () => void;
}

const KIND_LABELS: Record<FileKind, string> = {
  markdown: 'Markdown',
  text: '纯文本',
  image: '图片预览',
  pdf: 'PDF 预览',
  binary: '二进制文件',
};

export function StatusBar({
  syncStatus,
  filePath,
  fileKind,
  fileSize,
  stats,
  encoding,
  lineEnding,
  mode,
  zoomPercent,
  resolvedDark,
  isDirty,
  autoSave,
  onToggleMode,
  onCopyPath,
  onResetZoom,
  onQuickToggleTheme,
}: StatusBarProps) {
  const isMarkdown = fileKind === 'markdown';

  return (
    <footer className="ink-statusbar">
      <div className="ink-status-left">
        {isMarkdown ? (
          <button
            type="button"
            className="ink-status-btn"
            title="切换所见即所得 / 源码模式 (Ctrl+/)"
            onClick={onToggleMode}
          >
            {mode === 'wysiwyg' ? <Eye size={13} /> : <Code2 size={13} />}
            <span>{mode === 'wysiwyg' ? '所见即所得' : '源码模式'}</span>
          </button>
        ) : (
          <span className="ink-status-item">{KIND_LABELS[fileKind]}</span>
        )}

        {(fileKind === 'markdown' || fileKind === 'text') && (
          <>
            <span className="ink-status-sep">·</span>
            <span className="ink-status-item">
              {isDirty ? (autoSave ? '正在自动保存...' : '未保存') : '已保存'}
            </span>
          </>
        )}

        {syncStatus && (
          <span className="ink-status-item" role="status" title="当前工作区云同步状态"
            style={{flexShrink: 0, color: syncStatus.includes('失败') ? 'var(--ink-danger)' : undefined}}>
            <Cloud size={13} /> {syncStatus}
          </span>
        )}
        {filePath && (
          <>
            <span className="ink-status-sep">·</span>
            <button
              type="button"
              className="ink-status-btn ink-status-path"
              title={`点击复制完整路径：${filePath}`}
              onClick={() => onCopyPath(filePath, '完整路径')}
            >
              <Copy size={11} />
              <span className="ink-status-path-text">{filePath}</span>
            </button>
          </>
        )}
      </div>

      <div className="ink-status-right">
        {(fileKind === 'markdown' || fileKind === 'text') ? (
          <>
            <span className="ink-status-item" title={`共 ${stats.chars} 字符 · ${stats.lines} 行`}>
              {stats.words} 字 · {stats.chars} 字符
            </span>
            {isMarkdown && stats.readingMinutes > 0 && (
              <>
                <span className="ink-status-sep">·</span>
                <span className="ink-status-item">约 {stats.readingMinutes} 分钟阅读</span>
              </>
            )}
            <span className="ink-status-sep">·</span>
            <span className="ink-status-item">
              {encoding} · {lineEnding}
            </span>
          </>
        ) : (
          fileSize !== undefined &&
          fileSize > 0 && <span className="ink-status-item">{formatFileSize(fileSize)}</span>
        )}

        <span className="ink-status-sep">·</span>
        <button
          type="button"
          className={`ink-status-btn${zoomPercent !== 100 ? ' is-accent' : ''}`}
          title="当前缩放比例（Ctrl+=/- 缩放，点击或按 Ctrl+0 恢复 100%）"
          onClick={onResetZoom}
        >
          {zoomPercent}%
        </button>

        <span className="ink-status-sep">·</span>
        <button
          type="button"
          className="ink-status-btn"
          title="快速切换亮色 / 暗色主题"
          onClick={onQuickToggleTheme}
        >
          {resolvedDark ? <Sun size={13} /> : <Moon size={13} />}
        </button>
      </div>
    </footer>
  );
}
