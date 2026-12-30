import { useCallback, useEffect, useRef, useState } from 'react';

type Job = { due: number; failures: number };

function inside(root: string, file: string) {
  function normalize(s: string) {
    const path = s.replace(/\\/g, '/').replace(/\/$/, '');
    return /^[a-z]:\//i.test(path) ? path.toLowerCase() : path;
  }
  const base = normalize(root) + '/';
  const path = normalize(file);
  return (
    path.startsWith(base) &&
    !path
      .slice(base.length)
      .split('/')
      .some((part) => !part || part.startsWith('.') || /^(node_modules|target)$/i.test(part)) &&
    /\.(md|markdown|mdown|mkd|mdx|txt)$/i.test(path)
  );
}

// A job represents a workspace scan, never a copy of the note's contents.
export function useSaveQueue(
  root: string | null,
  endpoint: string,
  enabled: boolean,
  busy: boolean,
  start: () => void,
) {
  const key = 'inkwell.pending.' + endpoint;
  const jobs = useRef(new Map<string, Job | null>());
  const [, refresh] = useState(0);
  const latest = useRef(start);
  latest.current = start;
  if (!jobs.current.has(key)) {
    let job: Job | null = null;
    try {
      job = JSON.parse(localStorage.getItem(key) ?? 'null');
    } catch {
      /* no saved job */
    }
    jobs.current.set(key, job);
  }
  const job = jobs.current.get(key);
  const update = useCallback(
    (next: Job | null) => {
      jobs.current.set(key, next);
      try {
        if (next) localStorage.setItem(key, JSON.stringify(next));
        else localStorage.removeItem(key);
      } catch {
        /* The current session still has the job. */
      }
      refresh((n) => n + 1);
    },
    [key],
  );

  const saved = useCallback(
    (file: string) => {
      if (enabled && root && inside(root, file)) update({ due: Date.now() + 800, failures: 0 });
    },
    [enabled, root, update],
  );

  useEffect(() => {
    if (!enabled || !job || busy) return;
    const id = window.setTimeout(() => latest.current(), Math.max(0, job.due - Date.now()));
    const online = () => {
      if (job.failures) update({ ...job, due: Date.now() });
    };
    window.addEventListener('online', online);
    return () => {
      clearTimeout(id);
      window.removeEventListener('online', online);
    };
  }, [enabled, busy, job, update]);

  function finish(success: boolean) {
    // Saving while an earlier request is in flight creates a different job.
    if (!enabled || !job || jobs.current.get(key) !== job) return;
    if (success) update(null);
    else
      update({
        due: Date.now() + Math.min(300000, 10000 * 2 ** job.failures),
        failures: job.failures + 1,
      });
  }
  return {
    saved,
    finish,
    pending: enabled && !!job,
    retrying: enabled && !!job?.failures,
    cancel: () => update(null),
  };
}
