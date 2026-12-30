use serde_json::{json, Value};
use std::io::Write;
use std::process::{Command, Stdio};

#[tauri::command]
pub async fn sync_workspace(
    root: String,
    host: String,
    vault: String,
    port: u16,
    probe: bool,
    protected: Vec<String>,
    check: Option<Vec<String>>,
    catalog: Option<Value>,
    pull: Option<bool>,
    watcher: tauri::State<'_, crate::watcher::WatcherState>,
) -> Result<Value, String> {
    if !probe && !watcher.is_workspace(std::path::Path::new(&root)) {
        return Err("请重新打开需要同步的工作区".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut cmd = Command::new(if cfg!(windows) { "python" } else { "python3" });
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let mut child = cmd
            .args([
                "-I",
                "-X",
                "utf8",
                "-c",
                include_str!("../../sync/client.py"),
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("请安装 Python 3.10 或更高版本并加入 PATH ({e})"))?;
        let payload = json!({
            "catalog": catalog,
            "pull": pull.unwrap_or(false),
            "check": check,
            "probe": probe,
            "port": port,
            "root": root,
            "host": host,
            "vault": vault,
            "protected": protected,
        });
        child
            .stdin
            .take()
            .ok_or("无法启动同步")?
            .write_all(payload.to_string().as_bytes())
            .map_err(|e| e.to_string())?;
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        let result: Value = serde_json::from_slice(&out.stdout).map_err(|_| {
            format!(
                "同步客户端运行失败 {}",
                String::from_utf8_lossy(&out.stderr)
            )
        })?;
        if let Some(error) = result["error"].as_str() {
            return Err(error.to_owned());
        }
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}
