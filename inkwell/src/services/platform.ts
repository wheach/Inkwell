import type {
  DocumentReadResult,
  FileTreeNode,
  FsChangePayload,
  ImageImportResult,
  MigratedImage,
} from '../types/inkwell';
import {
  detectFileKindByName,
  getFileName,
  isRemoteOrDataImage,
  resolveRelativeVirtualPath,
} from '../utils/pathUtils';
import { validateExternalUrl } from '../utils/urlSecurity';

const DRAFT_STORAGE_KEY = 'inkwell.drafts.v1';

/**
 * Detects whether the frontend is hosted inside a real Tauri v2 WebView.
 */
export function isTauriRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    ('__TAURI_INTERNALS__' in window || '__TAURI__' in window)
  );
}

/**
 * In-memory image & virtual file registries for browser/web dev fallback mode.
 */
const webImageStore = new Map<string, string>();
const webVirtualFiles = new Map<string, string>();

export function registerWebVirtualFile(path: string, content: string): void {
  webVirtualFiles.set(path, content);
}

export function registerWebVirtualBinaryAsset(path: string, dataUrl: string): void {
  webVirtualFiles.set(path, '');
  webImageStore.set(path, dataUrl);
}

export function getWebImagePreviewUrl(src: string): string | undefined {
  return webImageStore.get(src);
}

async function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片数据失败'));
    reader.readAsDataURL(file);
  });
}

export const platform = {
  isTauri: isTauriRuntime,

  async getInitialOpenPath(): Promise<string | null> {
    if (!isTauriRuntime()) return null;
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      return await invoke<string | null>('get_initial_open_path');
    } catch {
      return null;
    }
  },

  async openFileDialog(): Promise<string | null> {
    if (isTauriRuntime()) {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({
        multiple: false,
        filters: [
          { name: 'Markdown 与文本', extensions: ['md', 'markdown', 'mdown', 'txt', 'json', 'yaml', 'yml'] },
          { name: '图片与 PDF', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'pdf'] },
          { name: '所有文件', extensions: ['*'] },
        ],
      });
      return typeof selected === 'string' ? selected : null;
    }

    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) {
          resolve(null);
          return;
        }
        const kind = detectFileKindByName(file.name);
        const virtualPath = `/local/${file.name}`;
        if (kind === 'image' || kind === 'pdf') {
          const dataUrl = await fileToBase64(file);
          registerWebVirtualBinaryAsset(virtualPath, dataUrl);
        } else if (kind === 'markdown' || kind === 'text') {
          const text = await file.text();
          webVirtualFiles.set(virtualPath, text);
        } else {
          webVirtualFiles.set(virtualPath, '');
        }
        resolve(virtualPath);
      };
      input.click();
    });
  },

  async openFolderDialog(): Promise<string | null> {
    if (isTauriRuntime()) {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({
        directory: true,
        multiple: false,
      });
      return typeof selected === 'string' ? selected : null;
    }
    return '/demo-workspace';
  },

  async saveFileDialog(defaultName: string): Promise<string | null> {
    if (isTauriRuntime()) {
      const { save } = await import('@tauri-apps/plugin-dialog');
      return await save({
        defaultPath: defaultName.includes('.') ? defaultName : `${defaultName}.md`,
        filters: [
          { name: 'Markdown 文档', extensions: ['md', 'markdown'] },
          { name: '纯文本 / 代码', extensions: ['txt', 'json', 'yaml', 'yml', '*'] },
        ],
      });
    }
    const clean = defaultName.includes('.') ? defaultName : `${defaultName}.md`;
    return `/local/${clean}`;
  },

  async pickImageDialog(): Promise<{ file?: File; path?: string } | null> {
    if (isTauriRuntime()) {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({
        multiple: false,
        filters: [
          {
            name: '图片文件',
            extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif'],
          },
        ],
      });
      return typeof selected === 'string' ? { path: selected } : null;
    }

    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.onchange = () => {
        const file = input.files?.[0];
        resolve(file ? { file } : null);
      };
      input.click();
    });
  },

  async checkPathExists(path: string): Promise<boolean> {
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core');
      return await invoke<boolean>('check_path_exists', { path });
    }
    return webVirtualFiles.has(path) || webImageStore.has(path);
  },

  async resolveLocalPath(baseDocPath: string | null, relativeSrc: string): Promise<string> {
    if (isTauriRuntime()) {
      if (!baseDocPath) return relativeSrc;
      const { invoke } = await import('@tauri-apps/api/core');
      return await invoke<string>('resolve_local_path', {
        baseDocPath,
        relativeSrc,
      });
    }
    return resolveRelativeVirtualPath(baseDocPath, relativeSrc);
  },

  async resolveAssetUrl(absPath: string): Promise<string> {
    if (isRemoteOrDataImage(absPath)) return absPath;
    if (isTauriRuntime()) {
      const { convertFileSrc } = await import('@tauri-apps/api/core');
      return convertFileSrc(absPath);
    }
    return webImageStore.get(absPath) ?? absPath;
  },

  async readDocument(path: string): Promise<DocumentReadResult> {
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core');
      return await invoke<DocumentReadResult>('read_document', { path });
    }
    const name = getFileName(path);
    const fileKind = detectFileKindByName(name);
    const content = webVirtualFiles.get(path) ?? '';
    return {
      path,
      name,
      content,
      encoding: fileKind === 'markdown' || fileKind === 'text' ? 'UTF-8' : 'BINARY',
      lineEnding: 'LF',
      modifiedMs: Date.now(),
      fileKind,
      fileSize: content.length || (webImageStore.get(path)?.length ?? 0),
    };
  },

  async writeDocumentAtomic(
    path: string,
    content: string,
    lineEnding: 'LF' | 'CRLF' = 'LF',
  ): Promise<{ path: string; modifiedMs: number }> {
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core');
      return await invoke<{ path: string; modifiedMs: number }>('write_document_atomic', {
        path,
        content,
        lineEnding,
      });
    }
    webVirtualFiles.set(path, content);
    return { path, modifiedMs: Date.now() };
  },

  async readWorkspaceTree(rootPath: string, markdownOnly: boolean): Promise<FileTreeNode[]> {
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core');
      return await invoke<FileTreeNode[]>('read_workspace_tree', {
        rootPath,
        markdownOnly,
      });
    }
    const entries: FileTreeNode[] = [];
    for (const key of webVirtualFiles.keys()) {
      const name = getFileName(key);
      if (markdownOnly && !/\.(md|markdown|txt)$/i.test(name)) continue;
      entries.push({ name, path: key, isDir: false });
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    return entries;
  },

  async createEntry(parentDir: string, name: string, isDir: boolean): Promise<string> {
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core');
      return await invoke<string>('create_entry', { parentDir, name, isDir });
    }
    const path = `${parentDir.replace(/\/$/, '')}/${name}`;
    if (!isDir) {
      const stem = name.replace(/\.[^.]+$/, '');
      webVirtualFiles.set(path, `# ${stem}\n\n`);
    }
    return path;
  },

  async renameEntry(oldPath: string, newName: string): Promise<string> {
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core');
      return await invoke<string>('rename_entry', { oldPath, newName });
    }
    const content = webVirtualFiles.get(oldPath) ?? '';
    const parent = oldPath.slice(0, oldPath.lastIndexOf('/')) || '/demo-workspace';
    const nextPath = `${parent}/${newName}`;
    webVirtualFiles.delete(oldPath);
    webVirtualFiles.set(nextPath, content);
    return nextPath;
  },

  async deleteEntry(path: string): Promise<void> {
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke<void>('delete_entry', { path });
      return;
    }
    webVirtualFiles.delete(path);
    webImageStore.delete(path);
  },

  async importImageFromBlob(
    docPath: string | null,
    fileName: string,
    blob: Blob,
    folderRule: string,
  ): Promise<ImageImportResult> {
    const dataUrl = await fileToBase64(blob);

    if (isTauriRuntime()) {
      const { invoke, convertFileSrc } = await import('@tauri-apps/api/core');
      const res = await invoke<{
        relativePath: string;
        absolutePath: string;
        isTemp: boolean;
      }>('import_image_bytes', {
        docPath,
        fileName,
        base64Data: dataUrl,
        folderRule,
      });
      return {
        ...res,
        previewUrl: convertFileSrc(res.absolutePath),
      };
    }

    const safeName = fileName.replace(/[^a-zA-Z0-9._-\u4e00-\u9fff]/g, '-') || 'image.png';
    const stamp = Date.now().toString(36);
    const dotIdx = safeName.lastIndexOf('.');
    const uniqueName =
      dotIdx > 0
        ? `${safeName.slice(0, dotIdx)}-${stamp}${safeName.slice(dotIdx)}`
        : `${safeName}-${stamp}.png`;

    let relativePath: string;
    let isTemp = false;
    if (!docPath) {
      relativePath = `inkwell-temp://${uniqueName}`;
      isTemp = true;
    } else {
      const stem = getFileName(docPath).replace(/\.[^.]+$/, '');
      const dir =
        folderRule === 'filename_assets' || folderRule === '${filename}.assets'
          ? `./${stem}.assets`
          : `./${(folderRule || 'assets').replace(/\$\{filename\}/g, stem).replace(/^\.\//, '')}`;
      relativePath = `${dir}/${uniqueName}`;
    }

    webImageStore.set(relativePath, dataUrl);
    return {
      relativePath,
      absolutePath: relativePath,
      previewUrl: dataUrl,
      isTemp,
    };
  },

  async importImageFromDiskPath(
    docPath: string | null,
    sourcePath: string,
    folderRule: string,
  ): Promise<ImageImportResult> {
    if (isTauriRuntime()) {
      const { invoke, convertFileSrc } = await import('@tauri-apps/api/core');
      const res = await invoke<{
        relativePath: string;
        absolutePath: string;
        isTemp: boolean;
      }>('import_image_from_path', {
        docPath,
        sourcePath,
        folderRule,
      });
      return {
        ...res,
        previewUrl: convertFileSrc(res.absolutePath),
      };
    }
    throw new Error('仅桌面端支持通过磁盘绝对路径导入图片');
  },

  async migrateTempImages(
    docPath: string,
    tempPaths: string[],
    folderRule: string,
  ): Promise<MigratedImage[]> {
    if (tempPaths.length === 0) return [];
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core');
      return await invoke<MigratedImage[]>('migrate_temp_images', {
        docPath,
        tempPaths,
        folderRule,
      });
    }

    const stem = getFileName(docPath).replace(/\.[^.]+$/, '');
    const dir =
      folderRule === 'filename_assets' || folderRule === '${filename}.assets'
        ? `./${stem}.assets`
        : `./${(folderRule || 'assets').replace(/\$\{filename\}/g, stem).replace(/^\.\//, '')}`;

    return tempPaths.map((oldPath) => {
      const name = oldPath.replace(/^inkwell-temp:\/\//, '');
      const newRelativePath = `${dir}/${name}`;
      const cached = webImageStore.get(oldPath);
      if (cached) {
        webImageStore.set(newRelativePath, cached);
        webImageStore.delete(oldPath);
      }
      return {
        oldPath,
        newRelativePath,
        newAbsolutePath: newRelativePath,
      };
    });
  },

  async resolveImageSrcForDisplay(docPath: string | null, rawSrc: string): Promise<string> {
    const trimmed = rawSrc.trim();
    if (!trimmed) return '';
    if (isRemoteOrDataImage(trimmed)) return trimmed;

    if (isTauriRuntime()) {
      const { invoke, convertFileSrc } = await import('@tauri-apps/api/core');
      try {
        if (docPath) {
          const abs = await invoke<string>('resolve_local_path', {
            baseDocPath: docPath,
            relativeSrc: trimmed,
          });
          return convertFileSrc(abs);
        }
        return convertFileSrc(trimmed);
      } catch {
        return trimmed;
      }
    }

    return (
      webImageStore.get(trimmed) ??
      webImageStore.get(resolveRelativeVirtualPath(docPath, trimmed)) ??
      trimmed
    );
  },

  async openExternalUrl(rawUrl: string): Promise<void> {
    const checked = validateExternalUrl(rawUrl);
    if (!checked.valid || !checked.normalized) {
      throw new Error(checked.reason || '链接地址无效');
    }
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke<void>('open_external_url', { url: checked.normalized });
      return;
    }
    window.open(checked.normalized, '_blank', 'noopener,noreferrer');
  },

  async openLocalFileWithOs(path: string): Promise<void> {
    if (!isTauriRuntime()) {
      throw new Error('浏览器预览模式不支持调用系统外部程序');
    }
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke<void>('open_local_file_with_os', { path });
  },

  async revealInExplorer(path: string, docPath?: string | null): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    const { invoke } = await import('@tauri-apps/api/core');
    let target = path;
    if (docPath && !/^[a-zA-Z]:[\\/]/.test(path) && !path.startsWith('/')) {
      target = await invoke<string>('resolve_local_path', {
        baseDocPath: docPath,
        relativeSrc: path,
      });
    }
    await invoke<void>('reveal_in_explorer', { path: target });
  },

  async copyText(text: string): Promise<void> {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
  },

  async exportHtmlFile(defaultFileName: string, htmlContent: string): Promise<boolean> {
    if (isTauriRuntime()) {
      const { save } = await import('@tauri-apps/plugin-dialog');
      const target = await save({
        defaultPath: defaultFileName,
        filters: [{ name: 'HTML 网页', extensions: ['html', 'htm'] }],
      });
      if (!target) return false;
      await this.writeDocumentAtomic(target, htmlContent, 'LF');
      return true;
    }
    const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = defaultFileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  },

  async listenFsChanges(handler: (payload: FsChangePayload) => void): Promise<() => void> {
    if (!isTauriRuntime()) {
      return () => {};
    }
    const { listen } = await import('@tauri-apps/api/event');
    return await listen<FsChangePayload>('inkwell://fs-changed', (event) => {
      handler(event.payload);
    });
  },

  async listenWindowFileDrop(handler: (paths: string[]) => void): Promise<() => void> {
    if (!isTauriRuntime()) {
      return () => {};
    }
    try {
      const { getCurrentWebview } = await import('@tauri-apps/api/webview');
      const unlisten = await getCurrentWebview().onDragDropEvent((event) => {
        if (event.payload.type === 'drop' && event.payload.paths.length > 0) {
          handler(event.payload.paths);
        }
      });
      return unlisten;
    } catch {
      return () => {};
    }
  },

  saveDraftSnapshots(
    drafts: Array<{ id: string; title: string; path: string | null; content: string }>,
  ): void {
    try {
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ updatedAt: Date.now(), drafts }));
    } catch {
      // Ignore storage quota errors gracefully
    }
  },

  loadDraftSnapshots(): Array<{ id: string; title: string; path: string | null; content: string }> {
    try {
      const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed?.drafts) ? parsed.drafts : [];
    } catch {
      return [];
    }
  },

  clearDraftSnapshots(): void {
    try {
      localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {
      // Ignore
    }
  },
};
