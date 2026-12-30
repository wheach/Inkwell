use crate::models::FsChangePayload;
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const SELF_WRITE_SUPPRESS_WINDOW: Duration = Duration::from_millis(900);

pub struct WatcherState {
    watcher: Mutex<Option<RecommendedWatcher>>,
    watched_roots: Mutex<Vec<PathBuf>>,
    workspace_root: Mutex<Option<PathBuf>>,
    recent_self_writes: Arc<Mutex<HashMap<PathBuf, Instant>>>,
}

impl Default for WatcherState {
    fn default() -> Self {
        Self {
            watcher: Mutex::new(None),
            watched_roots: Mutex::new(Vec::new()),
            workspace_root: Mutex::new(None),
            recent_self_writes: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

/// Strips Windows extended-length verbatim path prefix (`\\?\`) produced by `canonicalize()`
/// so emitted paths match standard Windows paths (`F:\...`) held by frontend tabs.
pub fn normalize_display_path(path: &Path) -> String {
    let raw = path.to_string_lossy();
    #[cfg(windows)]
    {
        if let Some(stripped) = raw.strip_prefix(r"\\?\UNC\") {
            return format!(r"\\{}", stripped);
        }
        if let Some(stripped) = raw.strip_prefix(r"\\?\") {
            return stripped.to_string();
        }
    }
    raw.to_string()
}

impl WatcherState {
    pub fn is_workspace(&self, path: &Path) -> bool {
        let canonical = normalize_key(path);
        self.workspace_root
            .lock()
            .map(|root| root.as_ref() == Some(&canonical))
            .unwrap_or(false)
    }

    /// Marks a path as just written by Inkwell so external-change notifications ignore our own save.
    pub fn record_self_write(&self, path: &Path) {
        let key = normalize_key(path);
        if let Ok(mut map) = self.recent_self_writes.lock() {
            let now = Instant::now();
            map.retain(|_, ts| now.duration_since(*ts) < SELF_WRITE_SUPPRESS_WINDOW * 2);
            map.insert(key, now);
        }
    }

    /// Switches the watched workspace root only when the root actually changes,
    /// avoiding unnecessary tear-down of individual document watchers on tree refresh.
    pub fn set_workspace_watch(&self, app: &AppHandle, root: &Path) -> Result<(), String> {
        let canonical = normalize_key(root);
        let needs_switch = {
            let mut ws = self
                .workspace_root
                .lock()
                .map_err(|_| "工作区监听器状态锁定失败".to_string())?;
            if ws.as_ref() == Some(&canonical) {
                false
            } else {
                if let Some(prev_root) = ws.take() {
                    self.unwatch_single(&prev_root);
                }
                *ws = Some(canonical.clone());
                true
            }
        };

        if needs_switch {
            self.watch_path(app, &canonical, true)?;
        }
        Ok(())
    }

    /// Initializes the underlying OS file watcher if not yet active and watches `target`.
    pub fn watch_path(&self, app: &AppHandle, target: &Path, recursive: bool) -> Result<(), String> {
        let mut watcher_guard = self
            .watcher
            .lock()
            .map_err(|_| "文件监听器状态锁定失败".to_string())?;

        if watcher_guard.is_none() {
            let app_handle = app.clone();
            let self_writes = Arc::clone(&self.recent_self_writes);

            let watcher = notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
                if let Ok(event) = res {
                    let kind = match event.kind {
                        EventKind::Modify(_) => "modified",
                        EventKind::Create(_) => "created",
                        EventKind::Remove(_) => "removed",
                        _ => return,
                    };

                    let now = Instant::now();
                    let filtered_paths: Vec<String> = event
                        .paths
                        .into_iter()
                        .filter(|p| {
                            let file_name = p
                                .file_name()
                                .and_then(|s| s.to_str())
                                .unwrap_or_default();
                            // Ignore Inkwell atomic temp files
                            if file_name.starts_with(".inkwell.tmp.") {
                                return false;
                            }
                            let key = normalize_key(p);
                            if let Ok(map) = self_writes.lock() {
                                if let Some(ts) = map.get(&key) {
                                    if now.duration_since(*ts) < SELF_WRITE_SUPPRESS_WINDOW {
                                        return false;
                                    }
                                }
                            }
                            true
                        })
                        .map(|p| normalize_display_path(&p))
                        .collect();

                    if !filtered_paths.is_empty() {
                        let _ = app_handle.emit(
                            "inkwell://fs-changed",
                            FsChangePayload {
                                kind: kind.to_string(),
                                paths: filtered_paths,
                            },
                        );
                    }
                }
            })
            .map_err(|e| format!("初始化文件监听器失败: {}", e))?;

            *watcher_guard = Some(watcher);
        }

        let canonical = normalize_key(target);
        let mut roots = self
            .watched_roots
            .lock()
            .map_err(|_| "监听器路径列表锁定失败".to_string())?;
        if roots.contains(&canonical) {
            return Ok(());
        }

        if let Some(watcher) = watcher_guard.as_mut() {
            let mode = if recursive {
                RecursiveMode::Recursive
            } else {
                RecursiveMode::NonRecursive
            };
            watcher
                .watch(&canonical, mode)
                .map_err(|e| format!("监听路径失败 ({}): {}", canonical.display(), e))?;
            roots.push(canonical);
        }

        Ok(())
    }

    fn unwatch_single(&self, target: &Path) {
        if let (Ok(mut watcher_guard), Ok(mut roots)) =
            (self.watcher.lock(), self.watched_roots.lock())
        {
            if let Some(watcher) = watcher_guard.as_mut() {
                let _ = watcher.unwatch(target);
            }
            roots.retain(|p| p != target);
        }
    }
}

fn normalize_key(path: &Path) -> PathBuf {
    path.canonicalize().unwrap_or_else(|_| path.to_path_buf())
}
