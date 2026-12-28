import type { FileKind, MigratedImage } from '../types/inkwell';

export function getFileName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const parts = normalized.split('/');
  return parts[parts.length - 1] || 'Untitled.md';
}

export function getDirName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  if (idx <= 0) return '';
  return normalized.slice(0, idx);
}

export function getFileStem(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

export function getFileExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : '';
}

export function detectFileKindByName(fileName: string): FileKind {
  const ext = getFileExtension(fileName);
  if (['md', 'markdown', 'mdown', 'mkd', 'mdx'].includes(ext)) return 'markdown';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico'].includes(ext)) {
    return 'image';
  }
  if (ext === 'pdf') return 'pdf';
  if (
    [
      'txt', 'json', 'jsonc', 'yaml', 'yml', 'toml', 'xml', 'csv', 'tsv', 'ini', 'cfg', 'conf',
      'log', 'env', 'rs', 'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'go', 'java', 'c', 'h',
      'cpp', 'hpp', 'cs', 'css', 'scss', 'less', 'html', 'htm', 'sql', 'sh', 'ps1', 'bat', 'lua',
      'rb', 'php', 'kt', 'swift', 'vue', 'svelte', 'tex', 'lock',
    ].includes(ext)
  ) {
    return 'text';
  }
  return 'binary';
}

export function formatFileSize(bytes?: number): string {
  if (bytes === undefined || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Computes a clean POSIX-style relative path from `baseDir` to `targetPath`
 * (used for "复制相对路径" and inserting relative Markdown image links).
 */
export function computeRelativePath(baseDir: string | null, targetPath: string): string {
  if (!baseDir) return targetPath;
  const normBase = baseDir.replace(/\\/g, '/').replace(/\/+$/, '');
  const normTarget = targetPath.replace(/\\/g, '/');

  if (normTarget.toLowerCase() === normBase.toLowerCase()) {
    return '.';
  }
  if (normTarget.toLowerCase().startsWith(`${normBase.toLowerCase()}/`)) {
    return normTarget.slice(normBase.length + 1);
  }
  return targetPath;
}

/**
 * Resolves a relative link path against a document's parent directory (POSIX/virtual fallback).
 */
export function resolveRelativeVirtualPath(baseDocPath: string | null, rawPath: string): string {
  const clean = rawPath.replace(/\\/g, '/');
  if (clean.startsWith('/') || /^[a-zA-Z]:\//.test(clean)) {
    return clean;
  }
  const baseDir = baseDocPath ? getDirName(baseDocPath) : '';
  const baseParts = baseDir ? baseDir.split('/').filter(Boolean) : [];
  const prefix = baseDir.startsWith('/') ? '/' : '';

  for (const seg of clean.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (baseParts.length > 0) baseParts.pop();
    } else {
      baseParts.push(seg);
    }
  }
  return `${prefix}${baseParts.join('/')}`;
}

export function isRemoteOrDataImage(src: string): boolean {
  const trimmed = src.trim().toLowerCase();
  return (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('asset:') ||
    trimmed.startsWith('http://asset.localhost') ||
    trimmed.startsWith('https://asset.localhost')
  );
}

/**
 * Rewrites temporary image URLs inside Markdown content after an Untitled document is saved
 * and its temporary images are migrated into the real document's asset directory.
 */
export function rewriteMigratedImagePaths(
  markdown: string,
  migrated: MigratedImage[],
): string {
  if (migrated.length === 0) return markdown;
  let updated = markdown;
  for (const item of migrated) {
    const normalizedOld = item.oldPath.replace(/\\/g, '/');
    const escapedRaw = escapeRegExp(item.oldPath);
    const escapedNorm = escapeRegExp(normalizedOld);
    updated = updated.replace(new RegExp(escapedRaw, 'g'), item.newRelativePath);
    if (escapedNorm !== escapedRaw) {
      updated = updated.replace(new RegExp(escapedNorm, 'g'), item.newRelativePath);
    }
  }
  return updated;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function formatAssetFolderPreview(rule: string, fileName = 'notes.md'): string {
  const stem = getFileStem(fileName);
  if (!rule || rule === 'assets' || rule === './assets') {
    return './assets/';
  }
  if (rule === 'filename_assets' || rule === '${filename}.assets') {
    return `./${stem}.assets/`;
  }
  return `./${rule.replace(/\$\{filename\}/g, stem).replace(/^\.\//, '')}/`;
}
