import { invoke } from '@tauri-apps/api/core';
import {
  ArrowDown,
  ArrowUp,
  Cloud,
  Copy,
  History,
  RefreshCw,
  SkipForward,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { VaultPicker } from './VaultPicker';
import { platform, isTauriRuntime } from '../services/platform';

import { useSaveQueue } from './useSaveQueue';

const actions = { upload: '上传', download: '下载', deleted: '删除', skipped: '跳过' };
type Action = keyof typeof actions;
type Result = Record<Action, number> & {
  conflicts: string[];
  changed: string[];
  details: [Action, string][];
};
type Config = {
  host: string;
  vault: string;
  port: string;
  auto: boolean;
  onSave?: boolean;
  minutes: number;
};
type Mode = '下载云端库' | '保存同步' | '断线重试' | '手动同步' | '自动同步' | '测试连接';
type Entry = { time: number; mode: Mode; error?: string; result?: Result; count?: number };
type Log = { entries: Entry[]; success?: Entry };
type Props = {
  root: string | null;
  protectedPaths: string[];
  documents?: [string, number][];
  onWorkspace?: (path: string) => Promise<void>;
  onChanged: (paths: string[]) => void;
  notify: (text: string, tone?: 'error') => void;
};

function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}

function describe(entry: Entry) {
  if (entry.error) return entry.error;
  const r = entry.result;
  if (!r) return '连接成功，云端有 ' + entry.count + ' 个文件';
  if (!r.upload && !r.download && !r.deleted && !r.skipped) return '本地与云端一致';
  return (
    '上传 ' +
    r.upload +
    ' · 下载 ' +
    r.download +
    ' · 删除 ' +
    r.deleted +
    ' · 跳过 ' +
    r.skipped +
    ' · 冲突 ' +
    r.conflicts.length
  );
}

const date = (t: number) => new Date(t).toLocaleString('zh-CN', { hour12: false });
const defaults: Config = { host: '', vault: 'notes', port: '22', auto: false, minutes: 1 };
const defaultKey = 'inkwell.sync.defaults';

export function useCloudSync({
  root,
  documents = [],
  onWorkspace,
  protectedPaths,
  onChanged,
  notify,
}: Props) {
  const key = root ? 'inkwell.sync.v1.' + root : defaultKey;
  const [configs, setConfigs] = useState<Record<string, Config>>({});
  const config = configs[key] ?? { ...defaults, ...read(defaultKey, {}), ...read(key, {}) };
  const { host, port, vault, minutes, auto } = config;
  const logKey = 'inkwell.history.' + JSON.stringify([root, host, port, vault]);
  const [logs, setLogs] = useState<Record<string, Log>>({});
  const log = logs[logKey] ?? read<Log>(logKey, { entries: [] });
  const [busy, setBusy] = useState<{ key: string; mode: Mode } | null>(null);
  const active = useRef(root);
  active.current = root;
  const running = useRef(false);
  const invalid = !/^[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}$/.test(host)
    ? '请输入 IP 或域名，无需填写协议和端口'
    : !/^\d{1,5}$/.test(port) || +port < 1 || +port > 65535
      ? '端口范围为 1–65535'
      : !/^[a-zA-Z0-9_-]{1,64}$/.test(vault)
        ? '库名限 1–64 位字母、数字、下划线或短横线'
        : '';

  const onSave = config.onSave ?? auto;
  const queue = useSaveQueue(
    root,
    logKey,
    !!root && !invalid && onSave && isTauriRuntime(),
    !!busy,
    () => {
      void run(queue.retrying ? '断线重试' : '保存同步');
    },
  );

  function patch(values: Partial<Config>) {
    if ('host' in values || 'port' in values || 'vault' in values) values.onSave = false;
    if (values.onSave === false || (values.auto === false && config.onSave == null)) queue.cancel();
    const next = { ...config, ...values };
    localStorage.setItem(key, JSON.stringify(next));
    setConfigs((prev) => ({ ...prev, [key]: next }));
  }

  async function downloadVault(name: string) {
    if (!onWorkspace || running.current) throw new Error('请稍后重试');
    const parent = await platform.openFolderDialog();
    if (!parent) return;
    if (running.current || active.current !== root)
      throw new Error('工作区已切换或正在同步，请重试');
    const normalize = (s: string) => s.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase() + '/';
    if (root && normalize(parent).startsWith(normalize(root))) {
      throw new Error('请在当前工作区以外选择保存位置');
    }
    running.current = true;
    const mode = '下载云端库';
    setBusy({ key: logKey, mode });
    try {
      const dir = await platform.createEntry(parent, name, true);
      const targetKey = 'inkwell.sync.v1.' + dir;
      const target = { ...config, vault: name, auto: false, onSave: false };
      localStorage.setItem(targetKey, JSON.stringify(target));
      setConfigs((prev) => ({ ...prev, [targetKey]: target }));
      const history = 'inkwell.history.' + JSON.stringify([dir, host, port, name]);
      setBusy({ key: history, mode });
      await onWorkspace(dir);
      const entry: Entry = { time: Date.now(), mode };
      try {
        const result = await invoke<Result>('sync_workspace', {
          root: dir,
          host,
          port: +port,
          vault: name,
          probe: false,
          pull: true,
          protected: [],
        });
        entry.result = { ...result, changed: [] };
        if (active.current === dir) await onWorkspace(dir);
        notify('已下载 ' + result.download + ' 个文件到 ' + dir);
      } catch (e) {
        entry.error = String(e);
        notify('下载失败 · ' + entry.error, 'error');
      }
      entry.time = Date.now();
      const record = { entries: [entry], success: entry.result ? entry : undefined };
      setLogs((prev) => ({ ...prev, [history]: record }));
      localStorage.setItem(history, JSON.stringify(record));
    } finally {
      running.current = false;
      setBusy(null);
    }
  }

  async function run(mode: Mode) {
    const probe = mode === '测试连接';
    if ((!root && !probe) || invalid || running.current || !isTauriRuntime()) return;
    running.current = true;
    setBusy({ key: logKey, mode });
    const args = { root: root ?? '', host, port: +port, vault, probe, protected: protectedPaths };
    const entry: Entry = { time: Date.now(), mode };
    try {
      if (probe) {
        entry.count = (await invoke<{ count: number }>('sync_workspace', args)).count;
      } else {
        const r = await invoke<Result>('sync_workspace', args);
        if (active.current === root && r.changed.length) onChanged(r.changed);
        entry.result = { ...r, changed: [] };
        if (mode === '手动同步' || r.conflicts.length || r.deleted) notify(describe(entry));
      }
    } catch (e) {
      entry.error = String(e);
      if (mode === '手动同步' || mode === '测试连接' || log.entries[0]?.error !== entry.error)
        notify(mode + '失败 · ' + entry.error, 'error');
    } finally {
      if (!probe) queue.finish(!!entry.result);
      entry.time = Date.now();
      const next = {
        entries: [entry, ...log.entries].slice(0, 10),
        success: entry.result ? entry : log.success,
      };
      setLogs((prev) => ({ ...prev, [logKey]: next }));
      running.current = false;
      setBusy(null);
      try {
        localStorage.setItem(logKey, JSON.stringify(next));
      } catch {
        notify('本机存储空间不足，未能保存同步记录', 'error');
      }
    }
  }

  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    if (!root || !auto || invalid) return;
    const id = window.setInterval(() => void latest.current('自动同步'), minutes * 60000);
    return () => window.clearInterval(id);
  }, [root, auto, minutes, invalid, logKey]);

  const files = JSON.stringify(documents);
  const [verified, setVerified] = useState<{ key: string; paths: Map<string, number> }>({
    key: '',
    paths: new Map(),
  });
  useEffect(() => {
    if (!root || invalid || !isTauriRuntime() || files === '[]') return;
    const versions = new Map<string, number>(JSON.parse(files));
    let stale = false;
    const timer = window.setTimeout(async () => {
      try {
        const { matches } = await invoke<{ matches: string[] }>('sync_workspace', {
          root,
          host,
          vault,
          port: +port,
          probe: false,
          protected: [],
          check: [...versions.keys()],
        });
        if (!stale)
          setVerified({ key: logKey, paths: new Map(matches.map((p) => [p, versions.get(p)!])) });
      } catch {
        if (!stale) setVerified({ key: logKey, paths: new Map() });
      }
    }, 180);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [root, invalid, host, vault, port, files, logKey, log.success?.time]);
  const synced = (path: string, version: number) =>
    !invalid && verified.key === logKey && verified.paths.get(path) === version;

  if (!isTauriRuntime()) return { synced, panel: null, status: null, saved: queue.saved };
  const last = log.entries[0];
  const result = log.success?.result;
  const current = busy?.key === logKey ? busy.mode : null;
  const title = current
    ? current + '中…'
    : !last
      ? '尚未连接'
      : last.error
        ? last.mode + '失败'
        : last.result
          ? last.result.skipped
            ? '部分文件已跳过'
            : last.result.conflicts.length
              ? '已保留冲突副本'
              : '同步完成'
          : '连接测试通过';
  const ready = !invalid && !busy;
  const attempt = log.entries.find((e) => e.mode !== '测试连接');
  const status = !root
    ? null
    : current
      ? current === '测试连接'
        ? '连接测试中'
        : '同步中…'
      : queue.retrying
        ? '同步失败，等待重试'
        : queue.pending
          ? '等待同步'
          : attempt?.error
            ? '同步失败'
            : result?.skipped
              ? '部分文件已跳过'
              : result?.conflicts.length
                ? '有冲突副本'
                : result
                  ? '已同步'
                  : onSave || auto
                    ? '尚未同步'
                    : '手动同步';
  const panel = (
    <section className="ink-cloud">
      <div className="sync-summary" role="status">
        <div className="sync-line">
          <Cloud size={20} />
          <strong>{title}</strong>
          <span>{log.success ? '上次成功同步 ' + date(log.success.time) : '暂无成功同步记录'}</span>
        </div>
        {last && !current && (last.error || !last.result) && (
          <div className={last.error ? 'sync-error' : ''}>{describe(last)}</div>
        )}
        <div className="sync-metrics" aria-label="上次成功同步统计">
          {[ArrowUp, ArrowDown, Trash2, SkipForward, Copy].map((Icon, i) => {
            const action = (Object.keys(actions) as Action[])[i];
            return (
              <div key={i}>
                <strong>
                  {result ? (action ? result[action] : result.conflicts.length) : '—'}
                </strong>
                <span>
                  <Icon size={12} />
                  {action ? actions[action] : '冲突'}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      <div className="sync-line">
        <strong>{root ? '当前工作区' : '默认连接'}</strong>
        <span>{root || '选择云端库可下载到新文件夹'}</span>
      </div>
      <div className="sync-fields">
        <label>
          SSH 服务器
          <input
            disabled={!!busy}
            value={host}
            placeholder="IP 或域名"
            onChange={(e) => patch({ host: e.target.value.trim(), auto: false })}
          />
        </label>
        <label>
          端口
          <input
            disabled={!!busy}
            value={port}
            inputMode="numeric"
            onChange={(e) => patch({ port: e.target.value.trim(), auto: false })}
          />
        </label>
      </div>
      <VaultPicker
        key={JSON.stringify([root, host, port])}
        host={host}
        port={port}
        value={vault}
        disabled={!!busy || (!!invalid && !invalid.startsWith('库名'))}
        onSelect={(name) => patch({ vault: name, auto: false })}
        onDownload={downloadVault}
      />
      {invalid && <div className="sync-error">{invalid}</div>}
      <label className="sync-line">
        <input
          type="checkbox"
          checked={onSave}
          disabled={!ready || !root}
          onChange={(e) => patch({ onSave: e.target.checked })}
        />
        <strong>保存即同步</strong>
      </label>
      <div className="sync-controls">
        <select
          aria-label="自动同步频率"
          disabled={!ready || !root}
          value={auto ? minutes : 0}
          onChange={(e) => patch({ minutes: +e.target.value || 1, auto: !!+e.target.value })}
        >
          <option value="0">关闭定时同步</option>
          {[1, 5, 15, 30].map((n) => (
            <option key={n} value={n}>
              每 {n} 分钟同步
            </option>
          ))}
        </select>
        <button
          type="button"
          className="ink-banner-btn"
          disabled={!ready}
          onClick={() => void run('测试连接')}
        >
          测试连接
        </button>
        <button
          type="button"
          className="ink-banner-btn is-primary"
          disabled={!ready || !root}
          onClick={() => void run('手动同步')}
        >
          <RefreshCw size={13} />
          立即同步
        </button>
      </div>
      <div className="sync-line">
        <History size={15} />
        <strong>最近活动</strong>
        <span>本机最近 10 次</span>
      </div>
      {!last && <div className="sync-note">测试连接或同步后，记录会显示在这里。</div>}
      <div className="sync-list">
        {log.entries.map((item, i) => {
          const r = item.result;
          const summary = (
            <>
              <div className="sync-line">
                {item.mode}
                <span>{date(item.time)}</span>
              </div>
              <div className={item.error ? 'sync-error' : 'sync-note'}>{describe(item)}</div>
            </>
          );
          return r?.details.length ? (
            <details key={item.time + '-' + i}>
              <summary>{summary}</summary>
              {r.details.map(([action, name]) => (
                <div key={name}>
                  {actions[action]} · {name}
                </div>
              ))}
              {r.conflicts.map((name) => (
                <div key={name}>冲突副本 · {name}</div>
              ))}
              {r.details.length === 50 && <div>最多显示前 50 条文件变动</div>}
            </details>
          ) : (
            <div key={item.time + '-' + i}>{summary}</div>
          );
        })}
      </div>
    </section>
  );
  return { panel, status, synced, saved: queue.saved };
}
