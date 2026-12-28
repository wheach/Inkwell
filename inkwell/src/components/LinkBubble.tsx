import { Check, ExternalLink, Unlink, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ActiveLinkInfo } from '../types/inkwell';
import { sanitizeLinkHref } from '../utils/urlSecurity';

interface LinkBubbleProps {
  link: ActiveLinkInfo;
  onApply: (text: string, href: string) => void;
  onUnlink: () => void;
  onNavigateLink: (href: string) => void;
  onClose: () => void;
}

export function LinkBubble({
  link,
  onApply,
  onUnlink,
  onNavigateLink,
  onClose,
}: LinkBubbleProps) {
  const [text, setText] = useState(link.text);
  const [href, setHref] = useState(link.href);
  const [error, setError] = useState<string | null>(null);
  const bubbleRef = useRef<HTMLFormElement | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setText(link.text);
    setHref(link.href);
    setError(null);
    requestAnimationFrame(() => {
      urlInputRef.current?.focus();
      urlInputRef.current?.select();
    });
  }, [link]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        bubbleRef.current &&
        target &&
        !bubbleRef.current.contains(target) &&
        !target.closest('a.ink-link')
      ) {
        onClose();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [onClose]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const checked = sanitizeLinkHref(href);
    if (!checked.valid || !checked.normalized) {
      setError(checked.reason || '链接格式无效');
      return;
    }
    onApply(text, checked.normalized);
  };

  const handleOpenLink = () => {
    const checked = sanitizeLinkHref(href);
    if (!checked.valid || !checked.normalized) {
      setError(checked.reason || '链接地址无效');
      return;
    }
    onClose();
    onNavigateLink(checked.normalized);
  };

  const top = Math.min(window.innerHeight - 135, link.rect.bottom + 8);
  const left = Math.max(12, Math.min(window.innerWidth - 360, link.rect.left));

  return (
    <form
      ref={bubbleRef}
      className="ink-floating-card ink-link-bubble"
      style={{ top, left }}
      onSubmit={handleSubmit}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <div className="ink-link-bubble-row">
        <input
          type="text"
          className="ink-field-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="链接显示文本"
          aria-label="链接显示文本"
        />
      </div>
      <div className="ink-link-bubble-row">
        <input
          ref={urlInputRef}
          type="text"
          className="ink-field-input"
          value={href}
          onChange={(e) => {
            setHref(e.target.value);
            setError(null);
          }}
          placeholder="https://example.com 或 ./other.md 或 #章节"
          aria-label="链接地址"
        />
        <button type="submit" className="ink-icon-btn is-accent" title="应用链接 (Enter)">
          <Check size={14} />
        </button>
        <button
          type="button"
          className="ink-icon-btn"
          title="跳转/打开目标 (Ctrl+左键)"
          onClick={handleOpenLink}
        >
          <ExternalLink size={14} />
        </button>
        {link.from < link.to && (
          <button
            type="button"
            className="ink-icon-btn is-danger"
            title="取消链接"
            onClick={onUnlink}
          >
            <Unlink size={14} />
          </button>
        )}
        <button type="button" className="ink-icon-btn" title="关闭 (Esc)" onClick={onClose}>
          <X size={14} />
        </button>
      </div>
      {error && <div className="ink-inline-error">{error}</div>}
      <div className="ink-link-bubble-hint">
        支持网页链接、#章节锚点与本地相对路径，按住 Ctrl + 左键直接跳转
      </div>
    </form>
  );
}
