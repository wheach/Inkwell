import { ChevronDown, ChevronUp, Replace, ReplaceAll, X } from 'lucide-react';
import { useEffect, useRef } from 'react';

interface FindReplaceBarProps {
  visible: boolean;
  showReplace: boolean;
  query: string;
  replaceText: string;
  caseSensitive: boolean;
  useRegex: boolean;
  activeIndex: number;
  totalMatches: number;
  error: string | null;
  onQueryChange: (val: string) => void;
  onReplaceTextChange: (val: string) => void;
  onToggleCase: () => void;
  onToggleRegex: () => void;
  onToggleReplaceRow: () => void;
  onStep: (delta: 1 | -1) => void;
  onReplaceCurrent: () => void;
  onReplaceAll: () => void;
  onClose: () => void;
}

export function FindReplaceBar({
  visible,
  showReplace,
  query,
  replaceText,
  caseSensitive,
  useRegex,
  activeIndex,
  totalMatches,
  error,
  onQueryChange,
  onReplaceTextChange,
  onToggleCase,
  onToggleRegex,
  onToggleReplaceRow,
  onStep,
  onReplaceCurrent,
  onReplaceAll,
  onClose,
}: FindReplaceBarProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (visible) {
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    }
  }, [visible]);

  if (!visible) return null;

  return (
    <div
      className="ink-floating-card ink-find-bar"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <div className="ink-find-row">
        <button
          type="button"
          className={`ink-icon-btn${showReplace ? ' is-active' : ''}`}
          title="展开/收起替换"
          onClick={onToggleReplaceRow}
        >
          <Replace size={14} />
        </button>
        <input
          ref={inputRef}
          type="text"
          className="ink-field-input"
          placeholder="查找内容..."
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              onStep(e.shiftKey ? -1 : 1);
            }
          }}
        />
        <button
          type="button"
          className={`ink-chip-btn${caseSensitive ? ' is-active' : ''}`}
          title="区分大小写"
          onClick={onToggleCase}
        >
          Aa
        </button>
        <button
          type="button"
          className={`ink-chip-btn${useRegex ? ' is-active' : ''}`}
          title="使用正则表达式"
          onClick={onToggleRegex}
        >
          .*
        </button>
        <span className="ink-find-count">
          {query ? (totalMatches > 0 ? `${activeIndex + 1}/${totalMatches}` : '0/0') : ''}
        </span>
        <button
          type="button"
          className="ink-icon-btn"
          title="上一个 (Shift+Enter)"
          onClick={() => onStep(-1)}
          disabled={totalMatches === 0}
        >
          <ChevronUp size={15} />
        </button>
        <button
          type="button"
          className="ink-icon-btn"
          title="下一个 (Enter)"
          onClick={() => onStep(1)}
          disabled={totalMatches === 0}
        >
          <ChevronDown size={15} />
        </button>
        <button type="button" className="ink-icon-btn" title="关闭 (Esc)" onClick={onClose}>
          <X size={14} />
        </button>
      </div>

      {showReplace && (
        <div className="ink-find-row ink-replace-row">
          <input
            type="text"
            className="ink-field-input"
            placeholder="替换为..."
            value={replaceText}
            onChange={(e) => onReplaceTextChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                onReplaceCurrent();
              }
            }}
          />
          <button
            type="button"
            className="ink-text-btn"
            onClick={onReplaceCurrent}
            disabled={totalMatches === 0}
            title="替换当前匹配"
          >
            替换
          </button>
          <button
            type="button"
            className="ink-icon-btn"
            onClick={onReplaceAll}
            disabled={totalMatches === 0}
            title="全部替换"
          >
            <ReplaceAll size={14} />
          </button>
        </div>
      )}

      {error && <div className="ink-inline-error">{error}</div>}
    </div>
  );
}
