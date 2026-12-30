import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { platform } from '../services/platform';
import { invoke } from '@tauri-apps/api/core';
import { TabIndicators } from '../components/TabBar';
import { useCloudSync } from '../components/CloudSync';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('../services/platform', () => ({
  isTauriRuntime: () => true,
  platform: { openFolderDialog: vi.fn(), createEntry: vi.fn() },
}));
const el = document.createElement('div');
let app: ReturnType<typeof createRoot>;
let save: (path: string) => void;
function Panel({ folder }: { folder: string | null }) {
  const cloud = useCloudSync({
    root: folder,
    onWorkspace: vi.fn(),
    protectedPaths: [],
    onChanged: vi.fn(),
    notify: vi.fn(),
  });
  save = cloud.saved;
  return (
    <>
      {cloud.panel}
      <output>{cloud.status}</output>
    </>
  );
}
beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  vi.mocked(invoke).mockReset();
  app = createRoot(el);
});
afterEach(() => {
  act(() => app.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('tests a default connection without syncing any workspace', async () => {
  localStorage.setItem('inkwell.sync.defaults', JSON.stringify({ host: 'example.com' }));
  vi.mocked(invoke).mockResolvedValue({ count: 8 });
  act(() => app.render(<Panel folder={null} />));
  const buttons = el.querySelectorAll<HTMLButtonElement>('.sync-controls button');
  expect(buttons[1].disabled).toBe(true);
  await act(async () => buttons[0].click());
  expect(invoke).toHaveBeenCalledWith(
    'sync_workspace',
    expect.objectContaining({ probe: true, port: 22 }),
  );
  expect(el.textContent).toContain('云端有 8 个文件');
});

it('keeps successful file activity after an automatic failure and isolates workspaces', async () => {
  vi.useFakeTimers();
  localStorage.setItem(
    'inkwell.sync.v1.A',
    JSON.stringify({ host: 'example.com', vault: 'notes', auto: true }),
  );
  vi.mocked(invoke)
    .mockResolvedValueOnce({
      upload: 1,
      download: 0,
      deleted: 0,
      skipped: 0,
      changed: [],
      conflicts: [],
      details: [['upload', 'test.md']],
    })
    .mockRejectedValueOnce('offline');
  act(() => app.render(<Panel folder="A" />));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60000);
  });
  expect(el.textContent).toContain('test.md');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60000);
  });
  expect(el.textContent).toContain('offline');
  expect(el.textContent).toContain('上次成功同步');
  act(() => app.render(<Panel folder="B" />));
  expect(el.textContent).not.toContain('test.md');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60000);
  });
  expect(invoke).toHaveBeenCalledTimes(2);
});

const ok = {
  upload: 1,
  download: 0,
  deleted: 0,
  skipped: 0,
  changed: [],
  conflicts: [],
  details: [],
};
function setupSave() {
  vi.useFakeTimers();
  localStorage.setItem(
    'inkwell.sync.v1.C:/notes',
    JSON.stringify({ host: 'example.com', onSave: true }),
  );
  act(() => app.render(<Panel folder="C:/notes" />));
}
async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

it('batches workspace saves and retries a failed request on reconnect', async () => {
  setupSave();
  vi.mocked(invoke).mockRejectedValueOnce('offline').mockResolvedValueOnce(ok);
  act(() => save('C:/notes-other/outside.md'));
  await tick(1000);
  expect(invoke).not.toHaveBeenCalled();
  act(() => save('C:/notes/a.md'));
  await tick(500);
  act(() => save('C:/notes/b.md'));
  await tick(799);
  expect(invoke).not.toHaveBeenCalled();
  await tick(1);
  expect(el.textContent).toContain('等待重试');
  act(() => {
    window.dispatchEvent(new Event('online'));
  });
  await tick(1);
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(el.querySelector('output')?.textContent).toBe('已同步');
});

it('runs another scan for a save during an upload', async () => {
  setupSave();
  let finish!: (value: typeof ok) => void;
  vi.mocked(invoke)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(ok);
  act(() => save('C:/notes/a.md'));
  await tick(800);
  act(() => save('C:/notes/a.md'));
  await tick(900);
  expect(invoke).toHaveBeenCalledTimes(1);
  await act(async () => finish(ok));
  await tick(1);
  expect(invoke).toHaveBeenCalledTimes(2);
});

it('resumes a queued save only in its own workspace', async () => {
  setupSave();
  vi.mocked(invoke).mockResolvedValue(ok);
  act(() => save('C:/notes/file.md'));
  act(() => app.render(<Panel folder="B" />));
  await tick(2000);
  expect(invoke).not.toHaveBeenCalled();
  act(() => app.render(<Panel folder="C:/notes" />));
  await tick(1);
  expect(invoke).toHaveBeenCalledTimes(1);
});

it('uses blue and red for edits, red after save, then green only for a verified version', () => {
  const show = (isDirty: boolean, version: number) =>
    act(() =>
      app.render(
        <TabIndicators
          tab={{ isDirty, path: 'a.md', externalModified: false, lastModifiedMs: version }}
          synced={(_, v) => v === 2}
        />,
      ),
    );
  show(true, 2);
  expect(el.querySelector('.ink-tab-dirty')).toBeTruthy();
  expect(el.querySelector('.ink-tab-sync.is-synced')).toBeNull();
  show(false, 1);
  expect(el.querySelector('.ink-tab-dirty')).toBeNull();
  expect(el.querySelector('[aria-label="未同步"]')).toBeTruthy();
  show(false, 2);
  expect(el.querySelector('.ink-tab-sync.is-synced')).toBeTruthy();
});

function enter(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

it('filters vaults by shared note and selects a vault without starting sync', async () => {
  localStorage.setItem('inkwell.sync.defaults', JSON.stringify({ host: 'example.com' }));
  const list = [
    { name: 'a', note: '数学复习', count: 3, bytes: 2048 },
    { name: 'b', note: '其他', count: 0, bytes: 0 },
  ];
  vi.mocked(invoke).mockResolvedValueOnce(list);
  act(() => app.render(<Panel folder={null} />));
  await act(async () => el.querySelector<HTMLButtonElement>('.vault-toggle')!.click());
  expect(el.textContent).toContain('2.0 KB');
  act(() => enter(el.querySelector('.vault-menu input')!, '复习'));
  expect(el.querySelectorAll('.vault-choice')).toHaveLength(1);
  act(() => el.querySelector<HTMLButtonElement>('.vault-choice')!.click());
  expect(JSON.parse(localStorage.getItem('inkwell.sync.defaults')!).vault).toBe('a');
  expect(invoke).toHaveBeenCalledTimes(1);
});

it('edits a shared vault note with the previous version', async () => {
  localStorage.setItem('inkwell.sync.defaults', JSON.stringify({ host: 'example.com' }));
  const row = { name: 'notes', note: '原备注', count: 1, bytes: 3 };
  vi.mocked(invoke)
    .mockResolvedValueOnce([row])
    .mockResolvedValueOnce([{ ...row, note: '新备注' }]);
  act(() => app.render(<Panel folder={null} />));
  await act(async () => el.querySelector<HTMLButtonElement>('.vault-toggle')!.click());
  act(() => el.querySelector<HTMLButtonElement>('.vault-row .ink-icon-btn')!.click());
  act(() => enter(el.querySelector('.vault-menu input')!, '新备注'));
  await act(async () => el.querySelector<HTMLButtonElement>('.vault-menu .is-primary')!.click());
  expect(invoke).toHaveBeenLastCalledWith(
    'sync_workspace',
    expect.objectContaining({
      vault: 'notes',
      probe: true,
      catalog: { previous: '原备注', note: '新备注' },
    }),
  );
  expect(el.querySelector('.vault-toggle')!.textContent).toContain('新备注');
});

it('downloads into a newly created folder without rebinding the old workspace', async () => {
  localStorage.setItem(
    'inkwell.sync.v1.A',
    JSON.stringify({ host: 'example.com', vault: 'first' }),
  );
  vi.mocked(platform.openFolderDialog).mockResolvedValueOnce('D:/docs');
  vi.mocked(platform.createEntry).mockResolvedValueOnce('D:/docs/second');
  vi.mocked(invoke)
    .mockResolvedValueOnce([{ name: 'second', note: '课件', count: 3, bytes: 30 }])
    .mockResolvedValueOnce({ ...ok, download: 3, upload: 0 });
  act(() => app.render(<Panel folder="A" />));
  await act(async () => el.querySelector<HTMLButtonElement>('.vault-toggle')!.click());
  await act(async () => el.querySelector<HTMLButtonElement>('.vault-row .ink-banner-btn')!.click());
  expect(platform.createEntry).toHaveBeenCalledWith('D:/docs', 'second', true);
  expect(invoke).toHaveBeenLastCalledWith(
    'sync_workspace',
    expect.objectContaining({
      vault: 'second',
      root: 'D:/docs/second',
      pull: true,
      probe: false,
    }),
  );
  expect(JSON.parse(localStorage.getItem('inkwell.sync.v1.D:/docs/second')!).vault).toBe('second');
  expect(JSON.parse(localStorage.getItem('inkwell.sync.v1.A')!).vault).toBe('first');
});
