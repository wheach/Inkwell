import { ListTree } from 'lucide-react';
import { useState } from 'react';
import type { ContextMenuItem, HeadingFormatAction, OutlineItem } from '../types/inkwell';
import { slugifyHeading } from '../utils/urlSecurity';
import { ContextMenu } from './ContextMenu';

interface OutlinePanelProps {
  items: OutlineItem[];
  activeIndex: number;
  onSelectHeading: (index: number) => void;
  onFormatHeading: (index: number, action: HeadingFormatAction) => void;
  onCopyAnchorLink: (anchorMarkdown: string) => void;
}

export function OutlinePanel({
  items,
  activeIndex,
  onSelectHeading,
  onFormatHeading,
  onCopyAnchorLink,
}: OutlinePanelProps) {
  const [menu, setMenu] = useState<{ x: number; y: number; index: number; item: OutlineItem } | null>(
    null,
  );

  if (items.length === 0) {
    return (
      <div className="ink-sidebar-empty">
        <ListTree size={26} strokeWidth={1.5} className="ink-empty-icon" />
        <p className="ink-empty-title">暂无文档大纲</p>
        <p className="ink-empty-desc">输入 `# 标题` 或按 Ctrl+1~6 创建标题后，此处将实时生成大纲</p>
      </div>
    );
  }

  const minLevel = Math.min(...items.map((item) => item.level));

  const buildMenuItems = (index: number, item: OutlineItem): ContextMenuItem[] => {
    const levels: Array<1 | 2 | 3 | 4 | 5 | 6> = [1, 2, 3, 4, 5, 6];
    return [
      {
        id: 'promote',
        label: item.level > 1 ? `提升一级 (H${item.level} → H${item.level - 1})` : '已是最高级标题 (H1)',
        disabled: item.level <= 1,
        onSelect: () => onFormatHeading(index, { type: 'promote' }),
      },
      {
        id: 'demote',
        label: item.level < 6 ? `降低一级 (H${item.level} → H${item.level + 1})` : '已是最低级标题 (H6)',
        disabled: item.level >= 6,
        onSelect: () => onFormatHeading(index, { type: 'demote' }),
      },
      ...levels.map((lvl, i) => ({
        id: `set-h${lvl}`,
        label: `${item.level === lvl ? '✓ ' : '　 '}设为 ${lvl} 级标题 (H${lvl})`,
        shortcut: `Ctrl+${lvl}`,
        dividerBefore: i === 0,
        disabled: item.level === lvl,
        onSelect: () => onFormatHeading(index, { type: 'setLevel', level: lvl }),
      })),
      {
        id: 'to-paragraph',
        label: '转为普通正文段落',
        dividerBefore: true,
        onSelect: () => onFormatHeading(index, { type: 'toParagraph' }),
      },
      {
        id: 'copy-anchor',
        label: '复制标题锚点链接',
        dividerBefore: true,
        onSelect: () => {
          const slug = slugifyHeading(item.text);
          onCopyAnchorLink(`[${item.text}](#${slug})`);
        },
      },
    ];
  };

  return (
    <>
      <nav className="ink-outline-list" aria-label="文档大纲">
        {items.map((item, idx) => {
          const indent = Math.max(0, item.level - minLevel) * 14;
          return (
            <button
              key={item.id}
              type="button"
              className={`ink-outline-item${idx === activeIndex ? ' is-active' : ''}`}
              style={{ paddingLeft: 12 + indent }}
              title={`${item.text}（右键可快速调整标题格式）`}
              onClick={() => onSelectHeading(idx)}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ x: e.clientX, y: e.clientY, index: idx, item });
              }}
            >
              <span className="ink-outline-level">H{item.level}</span>
              <span className="ink-outline-text">{item.text}</span>
            </button>
          );
        })}
      </nav>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={buildMenuItems(menu.index, menu.item)}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}
