import {
  Copy,
  ExternalLink,
  FileBox,
  FolderOpen,
  Maximize2,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { platform } from '../services/platform';
import type { DocumentTab } from '../types/inkwell';
import { formatFileSize, getFileExtension, getFileStem } from '../utils/pathUtils';

interface FileViewerProps {
  tab: DocumentTab;
  fontSize: number;
  zoomPercent: number;
  onChangeText: (nextText: string) => void;
  onCopyPath: (path: string) => void;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

export function FileViewer({
  tab,
  fontSize,
  zoomPercent,
  onChangeText,
  onCopyPath,
  onNotify,
}: FileViewerProps) {
  const [assetUrl, setAssetUrl] = useState<string>('');
  const [imgZoom, setImgZoom] = useState<number>(100);
  const [fitMode, setFitMode] = useState<boolean>(true);
  const [imgDims, setImgDims] = useState<{ w: number; h: number } | null>(null);
  const [imgError, setImgError] = useState<boolean>(false);

  useEffect(() => {
    setImgZoom(100);
    setFitMode(true);
    setImgDims(null);
    setImgError(false);

    if (!tab.path || (tab.fileKind !== 'image' && tab.fileKind !== 'pdf')) {
      setAssetUrl('');
      return;
    }

    let cancelled = false;
    platform
      .resolveAssetUrl(tab.path)
      .then((url) => {
        if (!cancelled) setAssetUrl(url);
      })
      .catch(() => {
        if (!cancelled) setAssetUrl('');
      });

    return () => {
      cancelled = true;
    };
  }, [tab.id, tab.path, tab.fileKind]);

  const handleOpenWithOs = async () => {
    if (!tab.path) return;
    try {
      await platform.openLocalFileWithOs(tab.path);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '无法调用系统默认程序打开', 'error');
    }
  };

  const handleReveal = async () => {
    if (!tab.path) return;
    try {
      await platform.revealInExplorer(tab.path);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '无法在资源管理器中定位文件', 'error');
    }
  };

  const handleCopyMarkdownRef = async () => {
    const alt = getFileStem(tab.title);
    const refPath = tab.path ? tab.path.replace(/\\/g, '/') : tab.title;
    try {
      await platform.copyText(`![${alt}](${refPath})`);
      onNotify('已复制 Markdown 图片引用语法', 'info');
    } catch {
      onNotify('复制失败', 'error');
    }
  };

  if (tab.fileKind === 'text') {
    const effectiveSize = Math.round(((fontSize - 1) * zoomPercent) / 100);
    return (
      <div className="ink-viewer-shell">
        <div className="ink-viewer-bar">
          <div className="ink-viewer-meta">
            <span className="ink-viewer-badge">{getFileExtension(tab.title).toUpperCase() || 'TEXT'}</span>
            <span className="ink-viewer-path" title={tab.path || tab.title}>
              {tab.path || tab.title}
            </span>
          </div>
          <div className="ink-viewer-actions">
            {tab.path && (
              <button
                type="button"
                className="ink-text-btn"
                onClick={() => onCopyPath(tab.path!)}
              >
                <Copy size={12} /> 复制路径
              </button>
            )}
            {platform.isTauri() && tab.path && (
              <button type="button" className="ink-text-btn" onClick={() => void handleReveal()}>
                <FolderOpen size={12} /> 定位文件
              </button>
            )}
          </div>
        </div>
        <div className="ink-text-editor-wrap">
          <textarea
            className="ink-plain-text-editor"
            style={{ fontSize: `${Math.max(11, effectiveSize)}px` }}
            value={tab.content}
            spellCheck={false}
            onChange={(e) => onChangeText(e.target.value)}
          />
        </div>
      </div>
    );
  }

  if (tab.fileKind === 'image') {
    return (
      <div className="ink-viewer-shell">
        <div className="ink-viewer-bar">
          <div className="ink-viewer-meta">
            <span className="ink-viewer-badge">
              {getFileExtension(tab.title).toUpperCase() || 'IMAGE'}
            </span>
            <span className="ink-viewer-title">{tab.title}</span>
            {imgDims && (
              <span className="ink-viewer-stat">
                {imgDims.w} × {imgDims.h}
              </span>
            )}
            {tab.fileSize !== undefined && tab.fileSize > 0 && (
              <span className="ink-viewer-stat">{formatFileSize(tab.fileSize)}</span>
            )}
          </div>

          <div className="ink-viewer-actions">
            <button
              type="button"
              className="ink-icon-btn"
              title="缩小图片"
              onClick={() => {
                setFitMode(false);
                setImgZoom((z) => Math.max(25, z - 25));
              }}
            >
              <ZoomOut size={14} />
            </button>
            <span className="ink-viewer-zoom-label">{fitMode ? '适应' : `${imgZoom}%`}</span>
            <button
              type="button"
              className="ink-icon-btn"
              title="放大图片"
              onClick={() => {
                setFitMode(false);
                setImgZoom((z) => Math.min(400, z + 25));
              }}
            >
              <ZoomIn size={14} />
            </button>
            <button
              type="button"
              className="ink-icon-btn"
              title="1:1 原始大小"
              onClick={() => {
                setFitMode(false);
                setImgZoom(100);
              }}
            >
              <RotateCcw size={13} />
            </button>
            <button
              type="button"
              className={`ink-icon-btn${fitMode ? ' is-active' : ''}`}
              title="适应窗口"
              onClick={() => setFitMode(true)}
            >
              <Maximize2 size={13} />
            </button>
            <span className="ink-tb-divider" />
            <button
              type="button"
              className="ink-text-btn"
              onClick={() => void handleCopyMarkdownRef()}
            >
              <Copy size={12} /> 复制 MD 引用
            </button>
            {tab.path && (
              <button
                type="button"
                className="ink-text-btn"
                onClick={() => onCopyPath(tab.path!)}
              >
                复制路径
              </button>
            )}
            {platform.isTauri() && tab.path && (
              <>
                <button type="button" className="ink-text-btn" onClick={() => void handleReveal()}>
                  <FolderOpen size={12} /> 定位
                </button>
                <button
                  type="button"
                  className="ink-text-btn"
                  onClick={() => void handleOpenWithOs()}
                >
                  <ExternalLink size={12} /> 系统打开
                </button>
              </>
            )}
          </div>
        </div>

        <div
          className="ink-image-viewer-stage"
          onWheel={(e) => {
            if (e.ctrlKey) {
              e.preventDefault();
              setFitMode(false);
              setImgZoom((z) => Math.max(25, Math.min(400, z + (e.deltaY < 0 ? 15 : -15))));
            }
          }}
        >
          {imgError || !assetUrl ? (
            <div className="ink-binary-card">
              <FileBox size={36} strokeWidth={1.5} className="ink-empty-icon" />
              <h3>无法预览该图片</h3>
              <p className="ink-binary-path">{tab.path || tab.title}</p>
            </div>
          ) : (
            <img
              src={assetUrl}
              alt={tab.title}
              className={`ink-image-viewer-img${fitMode ? ' is-fit' : ''}`}
              style={
                !fitMode && imgDims
                  ? { width: `${Math.round((imgDims.w * imgZoom) / 100)}px` }
                  : !fitMode
                    ? { transform: `scale(${imgZoom / 100})` }
                    : undefined
              }
              onLoad={(e) => {
                const img = e.currentTarget;
                setImgDims({ w: img.naturalWidth, h: img.naturalHeight });
              }}
              onError={() => setImgError(true)}
            />
          )}
        </div>
      </div>
    );
  }

  if (tab.fileKind === 'pdf') {
    return (
      <div className="ink-viewer-shell">
        <div className="ink-viewer-bar">
          <div className="ink-viewer-meta">
            <span className="ink-viewer-badge">PDF</span>
            <span className="ink-viewer-title">{tab.title}</span>
            {tab.fileSize !== undefined && tab.fileSize > 0 && (
              <span className="ink-viewer-stat">{formatFileSize(tab.fileSize)}</span>
            )}
          </div>
          <div className="ink-viewer-actions">
            {tab.path && (
              <button
                type="button"
                className="ink-text-btn"
                onClick={() => onCopyPath(tab.path!)}
              >
                <Copy size={12} /> 复制路径
              </button>
            )}
            {platform.isTauri() && tab.path && (
              <>
                <button type="button" className="ink-text-btn" onClick={() => void handleReveal()}>
                  <FolderOpen size={12} /> 定位文件
                </button>
                <button
                  type="button"
                  className="ink-primary-btn"
                  onClick={() => void handleOpenWithOs()}
                >
                  <ExternalLink size={12} /> 系统默认程序打开
                </button>
              </>
            )}
          </div>
        </div>
        {assetUrl ? (
          <iframe className="ink-pdf-frame" src={assetUrl} title={tab.title} />
        ) : (
          <div className="ink-binary-stage">
            <div className="ink-binary-card">
              <FileBox size={36} strokeWidth={1.5} className="ink-empty-icon" />
              <h3>PDF 文档预览</h3>
              <p className="ink-binary-path">{tab.path || tab.title}</p>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Fallback safe card for binary files (.zip, .docx, .exe, etc.)
  return (
    <div className="ink-binary-stage">
      <div className="ink-binary-card">
        <FileBox size={40} strokeWidth={1.4} className="ink-empty-icon" />
        <h3>{tab.title}</h3>
        <div className="ink-binary-meta">
          <span className="ink-viewer-badge">
            {getFileExtension(tab.title).toUpperCase() || 'BINARY'}
          </span>
          {tab.fileSize !== undefined && tab.fileSize > 0 && (
            <span>{formatFileSize(tab.fileSize)}</span>
          )}
        </div>
        <p className="ink-binary-desc">
          该文件为非文本二进制格式，Inkwell 已安全拦截避免以文本乱码加载。
        </p>
        {tab.path && <code className="ink-binary-path">{tab.path}</code>}
        <div className="ink-binary-actions">
          {tab.path && (
            <button
              type="button"
              className="ink-secondary-btn"
              onClick={() => onCopyPath(tab.path!)}
            >
              复制完整路径
            </button>
          )}
          {platform.isTauri() && tab.path && (
            <>
              <button type="button" className="ink-secondary-btn" onClick={() => void handleReveal()}>
                在资源管理器中显示
              </button>
              <button
                type="button"
                className="ink-primary-btn"
                onClick={() => void handleOpenWithOs()}
              >
                使用系统默认程序打开
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
