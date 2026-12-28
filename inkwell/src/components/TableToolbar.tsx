import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Columns3,
  Minus,
  Plus,
  Rows3,
  Trash2,
} from 'lucide-react';
import type { ActiveTableInfo } from '../types/inkwell';

interface TableToolbarProps {
  table: ActiveTableInfo;
  onAction: (command: string) => void;
}

export function TableToolbar({ table, onAction }: TableToolbarProps) {
  const top = Math.max(48, table.rect.top - 40);
  const left = Math.max(12, Math.min(window.innerWidth - 360, table.rect.left));

  return (
    <div
      className="ink-floating-card ink-table-toolbar"
      style={{ top, left }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <button
        type="button"
        className="ink-tb-btn"
        title="在下方插入行"
        onClick={() => onAction('addRowAfter')}
      >
        <Rows3 size={13} />
        <Plus size={11} />
      </button>
      <button
        type="button"
        className="ink-tb-btn"
        title="删除当前行"
        onClick={() => onAction('deleteRow')}
      >
        <Rows3 size={13} />
        <Minus size={11} />
      </button>

      <span className="ink-tb-divider" />

      <button
        type="button"
        className="ink-tb-btn"
        title="在右侧插入列"
        onClick={() => onAction('addColumnAfter')}
      >
        <Columns3 size={13} />
        <Plus size={11} />
      </button>
      <button
        type="button"
        className="ink-tb-btn"
        title="删除当前列"
        onClick={() => onAction('deleteColumn')}
      >
        <Columns3 size={13} />
        <Minus size={11} />
      </button>

      <span className="ink-tb-divider" />

      <button
        type="button"
        className={`ink-tb-btn${table.currentAlign === 'left' ? ' is-active' : ''}`}
        title="左对齐"
        onClick={() => onAction('alignLeft')}
      >
        <AlignLeft size={13} />
      </button>
      <button
        type="button"
        className={`ink-tb-btn${table.currentAlign === 'center' ? ' is-active' : ''}`}
        title="居中对齐"
        onClick={() => onAction('alignCenter')}
      >
        <AlignCenter size={13} />
      </button>
      <button
        type="button"
        className={`ink-tb-btn${table.currentAlign === 'right' ? ' is-active' : ''}`}
        title="右对齐"
        onClick={() => onAction('alignRight')}
      >
        <AlignRight size={13} />
      </button>

      <span className="ink-tb-divider" />

      <button
        type="button"
        className="ink-tb-btn is-danger"
        title="删除整个表格"
        onClick={() => onAction('deleteTable')}
      >
        <Trash2 size={13} />
      </button>
    </div>
  );
}
