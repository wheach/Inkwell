import { useState } from 'react';
import { Cloud, SlidersHorizontal, X } from 'lucide-react';
import type { InkwellSettings, ThemePreference } from '../types/inkwell';
import { formatAssetFolderPreview } from '../utils/pathUtils';

interface SettingsModalProps {
  cloud: React.ReactNode;
  open: boolean;
  settings: InkwellSettings;
  onChange: (patch: Partial<InkwellSettings>) => void;
  onClose: () => void;
}

export function SettingsModal({ cloud, open, settings, onChange, onClose }: SettingsModalProps) {
  const [sync, setSync] = useState(false);
  if (!open) return null;

  const isPresetRule =
    settings.assetFolderRule === 'assets' || settings.assetFolderRule === 'filename_assets';

  return (
    <div
      className="ink-modal-backdrop"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className="ink-modal ink-preferences" onClick={(e) => e.stopPropagation()}>
        <div className="ink-modal-header">
          <h2>偏好设置</h2>
          <button type="button" className="ink-icon-btn" onClick={onClose} title="关闭">
            <X size={16} />
          </button>
        </div>

        {cloud && (
          <nav className="ink-pref-nav" aria-label="偏好设置分类">
            <button aria-pressed={!sync} onClick={() => setSync(false)}>
              <SlidersHorizontal size={15} /> 常规
            </button>
            <button aria-pressed={sync} onClick={() => setSync(true)}>
              <Cloud size={16} /> 同步设置
            </button>
          </nav>
        )}
        <div className="ink-modal-body" key={sync ? 'sync' : 'general'}>
          {sync && cloud ? cloud : <>
          <section className="ink-setting-group">
            <label className="ink-setting-label">外观主题</label>
            <div className="ink-segmented">
              {(
                [
                  { id: 'light', label: 'Inkwell 亮色' },
                  { id: 'dark', label: 'Inkwell 暗色' },
                  { id: 'system', label: '跟随系统' },
                ] as Array<{ id: ThemePreference; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`ink-seg-btn${settings.theme === opt.id ? ' is-active' : ''}`}
                  onClick={() => onChange({ theme: opt.id })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </section>

          <section className="ink-setting-group">
            <label className="ink-setting-label">
              正文排版宽度 <strong>{settings.editorWidth}px</strong>
            </label>
            <input
              type="range"
              min={640}
              max={1080}
              step={20}
              value={settings.editorWidth}
              onChange={(e) => onChange({ editorWidth: Number(e.target.value) })}
            />
          </section>

          <section className="ink-setting-row">
            <div className="ink-setting-group">
              <label className="ink-setting-label">
                字号 <strong>{settings.fontSize}px</strong>
              </label>
              <input
                type="range"
                min={13}
                max={22}
                step={1}
                value={settings.fontSize}
                onChange={(e) => onChange({ fontSize: Number(e.target.value) })}
              />
            </div>

            <div className="ink-setting-group">
              <label className="ink-setting-label">
                行高 <strong>{settings.lineHeight.toFixed(2)}</strong>
              </label>
              <input
                type="range"
                min={1.4}
                max={2.1}
                step={0.05}
                value={settings.lineHeight}
                onChange={(e) => onChange({ lineHeight: Number(e.target.value) })}
              />
            </div>
          </section>

          <section className="ink-setting-group">
            <label className="ink-setting-label">图片导入默认保存路径（相对文档目录）</label>
            <div className="ink-segmented">
              <button
                type="button"
                className={`ink-seg-btn${settings.assetFolderRule === 'assets' ? ' is-active' : ''}`}
                onClick={() => onChange({ assetFolderRule: 'assets' })}
              >
                ./assets/
              </button>
              <button
                type="button"
                className={`ink-seg-btn${
                  settings.assetFolderRule === 'filename_assets' ? ' is-active' : ''
                }`}
                onClick={() => onChange({ assetFolderRule: 'filename_assets' })}
              >
                ./&#36;&#123;文件名&#125;.assets/
              </button>
            </div>
            <input
              type="text"
              className="ink-field-input"
              style={{ marginTop: 8 }}
              placeholder="或输入自定义相对路径，如 images 或 ${filename}.assets"
              value={isPresetRule ? '' : settings.assetFolderRule}
              onChange={(e) =>
                onChange({ assetFolderRule: e.target.value.trim() || 'assets' })
              }
            />
            <span className="ink-setting-hint">
              预览效果：{formatAssetFolderPreview(settings.assetFolderRule, '我的笔记.md')}
              image.png
            </span>
          </section>

          <section className="ink-setting-toggle">
            <div>
              <div className="ink-setting-label">自动保存</div>
              <div className="ink-setting-hint">对已保存过路径的本地文件，停止输入 1.5 秒后自动原子写入磁盘</div>
            </div>
            <input
              type="checkbox"
              checked={settings.autoSave}
              onChange={(e) => onChange({ autoSave: e.target.checked })}
            />
          </section>
          </>}
        </div>

        <div className="ink-modal-footer">
          <button type="button" className="ink-primary-btn" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
