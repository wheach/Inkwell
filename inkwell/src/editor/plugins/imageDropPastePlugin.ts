import { Plugin, PluginKey } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { platform } from '../../services/platform';
import { inkwellSchema } from '../schema';

export interface ImageImportPluginOptions {
  getDocPath: () => string | null;
  getAssetFolderRule: () => string;
  onTempImageCreated: (tempPath: string) => void;
  onNotify: (message: string, tone?: 'info' | 'error') => void;
}

const imagePluginKey = new PluginKey('inkwell-image-drop-paste');

async function importAndInsertImages(
  view: EditorView,
  files: File[],
  insertPos: number | null,
  options: ImageImportPluginOptions,
): Promise<void> {
  const imageFiles = files.filter(
    (f) => f.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(f.name),
  );
  if (imageFiles.length === 0) return;

  for (const file of imageFiles) {
    try {
      const fileName = file.name || `image.${(file.type.split('/')[1] || 'png').replace('svg+xml', 'svg')}`;
      const imported = await platform.importImageFromBlob(
        options.getDocPath(),
        fileName,
        file,
        options.getAssetFolderRule(),
      );

      if (imported.isTemp) {
        options.onTempImageCreated(imported.relativePath);
      }

      const alt = fileName.replace(/\.[^.]+$/, '');
      const imageNode = inkwellSchema.nodes.image.create({
        src: imported.relativePath,
        alt,
        title: '',
      });

      const pos =
        insertPos !== null
          ? Math.min(insertPos, view.state.doc.content.size)
          : view.state.selection.from;
      const tr = view.state.tr.insert(pos, imageNode);
      view.dispatch(tr.scrollIntoView());

      options.onNotify(
        imported.isTemp
          ? '图片已暂存（首次保存文档时将自动归档至资源目录）'
          : `图片已归档至 ${imported.relativePath}`,
        'info',
      );
    } catch (err) {
      options.onNotify(
        err instanceof Error ? err.message : '图片导入失败',
        'error',
      );
    }
  }
}

/**
 * Handles clipboard image paste (screenshots / copied images) and OS file drag-and-drop.
 */
export function createImageDropPastePlugin(options: ImageImportPluginOptions) {
  return new Plugin({
    key: imagePluginKey,
    props: {
      handlePaste(view, event) {
        const items = event.clipboardData?.items;
        if (!items) return false;

        const imageFiles: File[] = [];
        for (const item of Array.from(items)) {
          if (item.kind === 'file' && item.type.startsWith('image/')) {
            const file = item.getAsFile();
            if (file) imageFiles.push(file);
          }
        }
        if (imageFiles.length === 0) return false;

        event.preventDefault();
        void importAndInsertImages(view, imageFiles, null, options);
        return true;
      },

      handleDrop(view, event, _slice, moved) {
        if (moved) return false;
        const files = event.dataTransfer?.files;
        if (!files || files.length === 0) return false;

        const imageFiles = Array.from(files).filter(
          (f) =>
            f.type.startsWith('image/') ||
            /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(f.name),
        );
        if (imageFiles.length === 0) return false;

        event.preventDefault();
        const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
        void importAndInsertImages(view, imageFiles, coords ? coords.pos : null, options);
        return true;
      },
    },
  });
}
