import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Check, ChevronDown, FolderDown, Pencil, RefreshCw, Search } from 'lucide-react';
import { formatFileSize } from '../utils/pathUtils';

type Vault = { name: string; note: string; bytes: number; count: number };
type Props = {
  host: string;
  port: string;
  value: string;
  disabled: boolean;
  onSelect: (name: string) => void;
  onDownload: (name: string) => Promise<void>;
};

export function VaultPicker({ host, port, value, disabled, onSelect, onDownload }: Props) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Vault[]>([]);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Vault | null>(null);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const selected = items.find((v) => v.name === value);
  const term = query.trim().toLowerCase();
  const matches = items.filter((v) => [v.name, v.note].some((t) => t.toLowerCase().includes(term)));
  const valid = /^[a-zA-Z0-9_-]{1,64}$/.test(query.trim());
  const canCreate = valid && !items.some((v) => v.name === query.trim());
  const locked = disabled || loading;

  useEffect(() => {
    if (open && !editing) search.current?.focus();
  }, [open, editing]);

  async function fetchList(edit?: Vault) {
    setLoading(true);
    setError('');
    try {
      const list = await invoke<Vault[]>('sync_workspace', {
        host,
        port: +port,
        vault: edit?.name ?? 'notes',
        root: '',
        protected: [],
        probe: true,
        catalog: edit ? { note: draft.trim(), previous: edit.note } : {},
      });
      setItems(list);
      setLoaded(true);
      if (edit) {
        setEditing(null);
        setQuery('');
        if (!items.some((v) => v.name === edit.name)) choose(edit.name);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }

  function choose(name: string) {
    if (name !== value) onSelect(name);
    setOpen(false);
    setQuery('');
  }

  function edit(v: Vault) {
    setEditing(v);
    setDraft(v.note);
    setError('');
  }

  async function download(name: string) {
    setError('');
    setLoading(true);
    try {
      await onDownload(name);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="vault-picker"
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') {
          e.stopPropagation();
          if (editing) setEditing(null);
          else setOpen(false);
        }
      }}
    >
      <button
        type="button"
        className="vault-toggle"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          setOpen(!open);
          if (!open && !loading) {
            setQuery('');
            setEditing(null);
            void fetchList();
          }
        }}
      >
        <span>云端库</span>
        <strong>{value}</strong>
        <span className="vault-note">{selected?.note}</span>
        <ChevronDown size={15} />
      </button>
      {open && (
        <div className="vault-menu">
          {editing ? (
            <>
              <div className="sync-line">
                <strong>{editing.name}</strong>
                <span>云端备注 · {draft.length}/160</span>
              </div>
              <input
                autoFocus
                value={draft}
                aria-label="云端备注"
                placeholder="例如：大三 · 图形学复习笔记"
                maxLength={160}
                disabled={locked}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && !locked)
                    void fetchList(editing);
                }}
              />
              <div className="sync-controls">
                <button
                  type="button"
                  className="ink-banner-btn"
                  disabled={loading}
                  onClick={() => {
                    setEditing(null);
                    setError('');
                  }}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="ink-banner-btn is-primary"
                  disabled={locked}
                  onClick={() => void fetchList(editing)}
                >
                  {items.some((v) => v.name === editing.name) ? '保存备注' : '创建并选用'}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="sync-line">
                <Search size={15} />
                <input
                  ref={search}
                  aria-label="搜索云端库"
                  placeholder="搜索库名或备注，输入新库名可创建"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === 'Enter' &&
                      matches.length === 1 &&
                      !locked &&
                      !e.nativeEvent.isComposing
                    )
                      choose(matches[0].name);
                  }}
                />
                <button
                  type="button"
                  className="ink-icon-btn"
                  aria-label="刷新云端库"
                  disabled={locked}
                  onClick={() => void fetchList()}
                >
                  <RefreshCw size={14} />
                </button>
              </div>
              {loading && <div role="status">正在连接…</div>}
              <div className="vault-list">
                {matches.map((v) => (
                  <div key={v.name} className="vault-row">
                    <button
                      className="vault-choice"
                      type="button"
                      disabled={locked}
                      aria-pressed={v.name === value}
                      onClick={() => choose(v.name)}
                    >
                      <strong>
                        {v.name} {v.name === value && <Check size={13} />}
                      </strong>
                      <span>
                        {v.count} 个文件 · {formatFileSize(v.bytes)}
                      </span>
                      {v.note && <small>{v.note}</small>}
                    </button>
                    <button
                      type="button"
                      className="ink-icon-btn"
                      disabled={locked}
                      title={'编辑备注 · ' + v.name}
                      onClick={() => edit(v)}
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      className="ink-banner-btn"
                      disabled={locked}
                      title={'选择父目录，新建 ' + v.name + ' 文件夹并下载'}
                      onClick={() => void download(v.name)}
                    >
                      <FolderDown size={14} />
                      下载到新文件夹
                    </button>
                  </div>
                ))}
              </div>
              {loaded && !matches.length && !loading && (
                <div className="sync-note">
                  {term ? '没有匹配的库' : '暂无云端库'}
                  {term && !valid && ' · 新库名支持字母、数字、短横线和下划线'}
                </div>
              )}
              {loaded && canCreate && (
                <button
                  type="button"
                  className="ink-banner-btn"
                  disabled={locked}
                  onClick={() => edit({ name: query.trim(), note: '', count: 0, bytes: 0 })}
                >
                  ＋ 新建库「{query.trim()}」
                </button>
              )}
            </>
          )}
          {error && (
            <div role="alert" className="sync-error">
              {error}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
