use crate::models::{DocumentReadResult, FileTreeNode, WriteResult};
use crate::security::validate_safe_entry_name;
use crate::watcher::WatcherState;
use encoding_rs::GB18030;
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, State};

const MAX_TREE_DEPTH: usize = 12;
const MAX_DOC_BYTES: u64 = 20 * 1024 * 1024; // 20 MB safety guard against huge binary files
const SKIPPED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    ".idea",
    ".vscode",
    "__pycache__",
    ".next",
    "dist",
];

fn modified_epoch_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn decode_document_bytes(bytes: &[u8]) -> (String, String) {
    // UTF-8 with BOM
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        if let Ok(s) = std::str::from_utf8(&bytes[3..]) {
            return (s.to_string(), "UTF-8 BOM".to_string());
        }
    }
    // Strict UTF-8
    if let Ok(s) = std::str::from_utf8(bytes) {
        return (s.to_string(), "UTF-8".to_string());
    }
    // Fallback to GB18030 (superset of GBK, common for legacy Chinese text files)
    let (decoded, _, _) = GB18030.decode(bytes);
    (decoded.into_owned(), "GB18030".to_string())
}

fn detect_line_ending(raw: &str) -> (&'static str, String) {
    let crlf_count = raw.matches("\r\n").count();
    let total_lf = raw.matches('\n').count();
    let pure_lf = total_lf.saturating_sub(crlf_count);
    let line_ending = if crlf_count > 0 && crlf_count >= pure_lf {
        "CRLF"
    } else {
        "LF"
    };
    let normalized = raw.replace("\r\n", "\n").replace('\r', "\n");
    (line_ending, normalized)
}

pub fn allow_asset_dir(app: &AppHandle, dir: &Path) {
    if dir.exists() {
        let _ = app.asset_protocol_scope().allow_directory(dir, true);
    }
}

pub fn detect_file_kind(path: &Path, sample: Option<&[u8]>) -> &'static str {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase());

    match ext.as_deref() {
        Some("md" | "markdown" | "mdown" | "mkd" | "mdx") => "markdown",
        Some("png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" | "avif" | "ico") => "image",
        Some("pdf") => "pdf",
        Some(
            "txt" | "json" | "jsonc" | "yaml" | "yml" | "toml" | "xml" | "csv" | "tsv" | "ini"
            | "cfg" | "conf" | "log" | "env" | "gitignore" | "editorconfig" | "rs" | "ts" | "tsx"
            | "js" | "jsx" | "mjs" | "cjs" | "py" | "go" | "java" | "c" | "h" | "cpp" | "cc"
            | "hpp" | "cs" | "css" | "scss" | "less" | "html" | "htm" | "sql" | "sh" | "bash"
            | "zsh" | "ps1" | "bat" | "cmd" | "lua" | "rb" | "php" | "kt" | "swift" | "vue"
            | "svelte" | "tex" | "bib" | "dockerfile" | "makefile" | "lock",
        ) => "text",
        _ => {
            if let Some(bytes) = sample {
                if bytes.contains(&0) {
                    return "binary";
                }
                return "text";
            }
            "binary"
        }
    }
}

pub fn read_document_impl(
    app: &AppHandle,
    watcher: &State<'_, WatcherState>,
    path: String,
) -> Result<DocumentReadResult, String> {
    let file_path = PathBuf::from(&path);
    if !file_path.is_file() {
        return Err(format!("文件不存在或不是常规文件: {}", path));
    }

    let file_size = fs::metadata(&file_path).map(|m| m.len()).unwrap_or(0);
    let name = file_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Untitled.md")
        .to_string();

    if let Some(parent) = file_path.parent() {
        allow_asset_dir(app, parent);
    }

    // Inspect extension + small header sample before deciding whether to decode as text
    let mut initial_kind = detect_file_kind(&file_path, None);
    if initial_kind == "binary" {
        let mut sample_buf = [0u8; 8192];
        if let Ok(mut f) = File::open(&file_path) {
            if let Ok(n) = f.read(&mut sample_buf) {
                initial_kind = detect_file_kind(&file_path, Some(&sample_buf[..n]));
            }
        }
    }

    if matches!(initial_kind, "image" | "pdf" | "binary") {
        return Ok(DocumentReadResult {
            path: file_path.to_string_lossy().to_string(),
            name,
            content: String::new(),
            encoding: "BINARY".to_string(),
            line_ending: "LF".to_string(),
            modified_ms: modified_epoch_ms(&file_path),
            file_kind: initial_kind.to_string(),
            file_size,
        });
    }

    if file_size > MAX_DOC_BYTES {
        return Err(format!(
            "文件大小 ({:.1} MB) 超过 20 MB 编辑上限，请使用专用大文件工具查看",
            file_size as f64 / (1024.0 * 1024.0)
        ));
    }

    let bytes = fs::read(&file_path).map_err(|e| format!("读取文件失败: {}", e))?;
    let (decoded, encoding) = decode_document_bytes(&bytes);
    let (line_ending, content) = detect_line_ending(&decoded);

    if let Some(parent) = file_path.parent() {
        let _ = watcher.watch_path(app, parent, false);
    }

    Ok(DocumentReadResult {
        path: file_path.to_string_lossy().to_string(),
        name,
        content,
        encoding,
        line_ending: line_ending.to_string(),
        modified_ms: modified_epoch_ms(&file_path),
        file_kind: initial_kind.to_string(),
        file_size,
    })
}

pub fn write_document_atomic_impl(
    app: &AppHandle,
    watcher: &State<'_, WatcherState>,
    path: String,
    content: String,
    line_ending: Option<String>,
) -> Result<WriteResult, String> {
    let target = PathBuf::from(&path);
    let parent = target
        .parent()
        .ok_or_else(|| "无法确定目标文件的父目录".to_string())?;
    if !parent.exists() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目标目录失败: {}", e))?;
    }

    let normalized = content.replace("\r\n", "\n");
    let serialized = match line_ending.as_deref() {
        Some("CRLF") => normalized.replace('\n', "\r\n"),
        _ => normalized,
    };

    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let temp_name = format!(".inkwell.tmp.{}.{}", std::process::id(), nanos);
    let temp_path = parent.join(temp_name);

    // Record self-write before touching disk to suppress watcher echo
    watcher.record_self_write(&target);

    {
        let mut tmp_file =
            File::create(&temp_path).map_err(|e| format!("创建临时保存文件失败: {}", e))?;
        tmp_file
            .write_all(serialized.as_bytes())
            .map_err(|e| format!("写入临时文件失败: {}", e))?;
        tmp_file
            .sync_all()
            .map_err(|e| format!("刷新磁盘缓存失败: {}", e))?;
    }

    if let Err(err) = fs::rename(&temp_path, &target) {
        // Fallback cleanup if atomic rename fails
        let _ = fs::remove_file(&temp_path);
        return Err(format!("原子保存替换目标文件失败: {}", err));
    }

    // Re-record self-write after rename in case OS emits delayed notify event
    watcher.record_self_write(&target);
    allow_asset_dir(app, parent);

    Ok(WriteResult {
        path: target.to_string_lossy().to_string(),
        modified_ms: modified_epoch_ms(&target),
    })
}

pub fn read_workspace_tree_impl(
    app: &AppHandle,
    watcher: &State<'_, WatcherState>,
    root_path: String,
    markdown_only: bool,
) -> Result<Vec<FileTreeNode>, String> {
    let root = PathBuf::from(&root_path);
    if !root.is_dir() {
        return Err(format!("工作区目录不存在: {}", root_path));
    }

    allow_asset_dir(app, &root);
    let _ = watcher.set_workspace_watch(app, &root);

    let mut visited = HashSet::new();
    if let Ok(canon) = root.canonicalize() {
        visited.insert(canon);
    }

    collect_dir_nodes(&root, markdown_only, 0, &mut visited)
}

fn collect_dir_nodes(
    dir: &Path,
    markdown_only: bool,
    depth: usize,
    visited: &mut HashSet<PathBuf>,
) -> Result<Vec<FileTreeNode>, String> {
    if depth >= MAX_TREE_DEPTH {
        return Ok(Vec::new());
    }

    let entries = fs::read_dir(dir).map_err(|e| format!("读取目录失败: {}", e))?;
    let mut nodes: Vec<FileTreeNode> = Vec::new();

    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();

        if name.starts_with(".inkwell.tmp.") || name == ".DS_Store" || name == "Thumbs.db" {
            continue;
        }

        let file_type = match entry.file_type() {
            Ok(ft) => ft,
            Err(_) => continue,
        };

        if file_type.is_dir() {
            if SKIPPED_DIRS.contains(&name.as_str()) {
                continue;
            }
            if let Ok(canon) = path.canonicalize() {
                if !visited.insert(canon) {
                    continue;
                }
            }
            let children = collect_dir_nodes(&path, markdown_only, depth + 1, visited)
                .unwrap_or_default();
            nodes.push(FileTreeNode {
                name,
                path: path.to_string_lossy().to_string(),
                is_dir: true,
                children: Some(children),
            });
        } else if file_type.is_file() {
            if markdown_only && !is_markdown_file(&path) {
                continue;
            }
            nodes.push(FileTreeNode {
                name,
                path: path.to_string_lossy().to_string(),
                is_dir: false,
                children: None,
            });
        }
    }

    nodes.sort_by(|a, b| match (a.is_dir, b.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });

    Ok(nodes)
}

fn is_markdown_file(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .as_deref(),
        Some("md" | "markdown" | "mdown" | "mkd" | "txt")
    )
}

pub fn create_entry_impl(parent_dir: String, name: String, is_dir: bool) -> Result<String, String> {
    let safe_name = validate_safe_entry_name(&name)?;
    let parent = PathBuf::from(&parent_dir);
    if !parent.is_dir() {
        return Err("父目录不存在".to_string());
    }
    let target = parent.join(&safe_name);
    if target.exists() {
        return Err(format!("已存在同名文件或文件夹: {}", safe_name));
    }

    if is_dir {
        fs::create_dir(&target).map_err(|e| format!("创建文件夹失败: {}", e))?;
    } else {
        let mut f = File::create(&target).map_err(|e| format!("创建文件失败: {}", e))?;
        let stem = target
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("未命名文档");
        let _ = writeln!(f, "# {}\n", stem);
    }

    Ok(target.to_string_lossy().to_string())
}

pub fn rename_entry_impl(old_path: String, new_name: String) -> Result<String, String> {
    let safe_name = validate_safe_entry_name(&new_name)?;
    let old = PathBuf::from(&old_path);
    if !old.exists() {
        return Err("源文件不存在".to_string());
    }
    let parent = old
        .parent()
        .ok_or_else(|| "无法定位父目录".to_string())?;
    let target = parent.join(&safe_name);
    if target.exists() {
        return Err(format!("目标名称已存在: {}", safe_name));
    }
    fs::rename(&old, &target).map_err(|e| format!("重命名失败: {}", e))?;
    Ok(target.to_string_lossy().to_string())
}

pub fn delete_entry_impl(path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if !target.exists() {
        return Err("目标不存在".to_string());
    }
    trash::delete(&target).map_err(|e| format!("移入回收站失败: {}", e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn line_ending_detection_preserves_dominant_style() {
        let (le1, norm1) = detect_line_ending("a\r\nb\r\nc");
        assert_eq!(le1, "CRLF");
        assert_eq!(norm1, "a\nb\nc");

        let (le2, norm2) = detect_line_ending("a\nb\nc");
        assert_eq!(le2, "LF");
        assert_eq!(norm2, "a\nb\nc");
    }

    #[test]
    fn utf8_and_bom_decoding() {
        let with_bom = [0xEF, 0xBB, 0xBF, b'#', b' ', b'H', b'i'];
        let (text, enc) = decode_document_bytes(&with_bom);
        assert_eq!(text, "# Hi");
        assert_eq!(enc, "UTF-8 BOM");
    }

    #[test]
    fn multi_format_kind_detection() {
        assert_eq!(detect_file_kind(Path::new("guide.md"), None), "markdown");
        assert_eq!(detect_file_kind(Path::new("photo.PNG"), None), "image");
        assert_eq!(detect_file_kind(Path::new("paper.pdf"), None), "pdf");
        assert_eq!(detect_file_kind(Path::new("config.json"), None), "text");
        assert_eq!(detect_file_kind(Path::new("data.bin"), Some(&[0x50, 0x4B, 0x00, 0x03])), "binary");
        assert_eq!(detect_file_kind(Path::new("README"), Some(b"hello world")), "text");
    }
}
