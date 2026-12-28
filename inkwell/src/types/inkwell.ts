export type ThemePreference = 'light' | 'dark' | 'system';

export type AssetFolderRule = 'assets' | 'filename_assets' | string;

export type EditorMode = 'wysiwyg' | 'source';

export type SidebarTab = 'files' | 'outline';

export type FileKind = 'markdown' | 'text' | 'image' | 'pdf' | 'binary';

export type HeadingFormatAction =
  | { type: 'promote' }
  | { type: 'demote' }
  | { type: 'setLevel'; level: 1 | 2 | 3 | 4 | 5 | 6 }
  | { type: 'toParagraph' };

export interface InkwellSettings {
  theme: ThemePreference;
  editorWidth: number; // px, 640 - 1100
  fontSize: number; // px, 13 - 22
  lineHeight: number; // 1.4 - 2.1
  assetFolderRule: AssetFolderRule;
  autoSave: boolean;
  markdownOnlyInTree: boolean;
  sidebarWidth: number; // px, 180 - 480
  zoomPercent: number; // %, 70 - 180
}

export const DEFAULT_SETTINGS: InkwellSettings = {
  theme: 'system',
  editorWidth: 820,
  fontSize: 16,
  lineHeight: 1.75,
  assetFolderRule: 'assets',
  autoSave: false,
  markdownOnlyInTree: true,
  sidebarWidth: 248,
  zoomPercent: 100,
};

export interface DocumentTab {
  id: string;
  title: string;
  path: string | null; // null => Untitled unsaved document
  fileKind: FileKind;
  fileSize?: number;
  content: string;
  savedContent: string;
  encoding: string;
  lineEnding: 'LF' | 'CRLF';
  isDirty: boolean;
  externalModified: boolean;
  lastModifiedMs: number;
  /** Temp image identifiers created while document is Untitled, migrated on first Save */
  tempImagePaths: string[];
}

export interface FileTreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children?: FileTreeNode[];
}

export interface OutlineItem {
  id: string;
  level: number;
  text: string;
  pos: number;
}

export interface DocumentStats {
  words: number;
  chars: number;
  lines: number;
  readingMinutes: number;
}

export interface ImageImportResult {
  relativePath: string;
  absolutePath: string;
  previewUrl: string;
  isTemp: boolean;
}

export interface MigratedImage {
  oldPath: string;
  newRelativePath: string;
  newAbsolutePath: string;
}

export interface DocumentReadResult {
  path: string;
  name: string;
  content: string;
  encoding: string;
  lineEnding: 'LF' | 'CRLF';
  modifiedMs: number;
  fileKind: FileKind;
  fileSize: number;
}

export interface FsChangePayload {
  kind: 'modified' | 'created' | 'removed';
  paths: string[];
}

export interface ActiveLinkInfo {
  href: string;
  text: string;
  from: number;
  to: number;
  rect: { left: number; top: number; bottom: number; right: number };
}

export interface ActiveTableInfo {
  rect: { left: number; top: number; bottom: number; right: number };
  currentAlign: 'left' | 'center' | 'right' | null;
}

export interface ContextMenuItem {
  id: string;
  label: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  onSelect: () => void;
}
