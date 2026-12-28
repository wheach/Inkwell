use std::path::{Component, Path, PathBuf};

/// Validates an external URL against a strict protocol allowlist.
/// Only `http:`, `https:`, and `mailto:` are permitted to be opened externally.
pub fn validate_external_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("链接地址为空".to_string());
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err("链接地址包含非法控制字符".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    let allowed = lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("mailto:");
    if !allowed {
        return Err(format!(
            "出于安全限制，仅允许打开 http/https/mailto 链接，已拦截: {}",
            trimmed
        ));
    }
    Ok(trimmed.to_string())
}

/// Validates a single file or directory name (no separators, no traversal, no reserved Windows names).
pub fn validate_safe_entry_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("名称不能为空".to_string());
    }
    if trimmed == "." || trimmed == ".." {
        return Err("非法的相对路径名称".to_string());
    }
    if trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains('\0')
        || trimmed.contains(':')
        || trimmed.contains('*')
        || trimmed.contains('?')
        || trimmed.contains('"')
        || trimmed.contains('<')
        || trimmed.contains('>')
        || trimmed.contains('|')
    {
        return Err("名称包含非法字符".to_string());
    }
    let upper_stem = trimmed
        .split('.')
        .next()
        .unwrap_or("")
        .to_ascii_uppercase();
    const RESERVED: &[&str] = &[
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
        "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ];
    if RESERVED.contains(&upper_stem.as_str()) {
        return Err("名称使用了系统保留字".to_string());
    }
    Ok(trimmed.to_string())
}

/// Resolves a configured asset folder rule relative to the document directory,
/// ensuring it cannot escape upward via `..` or absolute paths.
pub fn resolve_safe_asset_dir(
    doc_path: &Path,
    folder_rule: &str,
) -> Result<(PathBuf, String), String> {
    let doc_dir = doc_path
        .parent()
        .ok_or_else(|| "无法解析文档所在目录".to_string())?;
    let doc_stem = doc_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("document");

    let expanded = match folder_rule.trim() {
        "" | "assets" | "./assets" => "assets".to_string(),
        "filename_assets" | "${filename}.assets" | "./${filename}.assets" => {
            format!("{}.assets", sanitize_filename_segment(doc_stem))
        }
        custom => custom
            .replace("${filename}", &sanitize_filename_segment(doc_stem))
            .trim_start_matches("./")
            .trim_start_matches(".\\")
            .to_string(),
    };

    let rel = PathBuf::from(&expanded);
    if rel.is_absolute() {
        return Err("资源目录规则必须为相对路径".to_string());
    }

    let mut clean_segments: Vec<String> = Vec::new();
    for comp in rel.components() {
        match comp {
            Component::Normal(seg) => {
                let s = seg
                    .to_str()
                    .ok_or_else(|| "资源目录包含无效字符".to_string())?;
                validate_safe_entry_name(s)?;
                clean_segments.push(s.to_string());
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err("资源目录规则不允许跨目录跳转".to_string());
            }
        }
    }

    if clean_segments.is_empty() {
        clean_segments.push("assets".to_string());
    }

    let mut abs_dir = doc_dir.to_path_buf();
    for seg in &clean_segments {
        abs_dir.push(seg);
    }

    let rel_prefix = format!("./{}", clean_segments.join("/"));
    Ok((abs_dir, rel_prefix))
}

/// Sanitizes an arbitrary string into a safe filename segment.
pub fn sanitize_filename_segment(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_control()
                || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
            {
                '-'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "image".to_string()
    } else {
        trimmed.to_string()
    }
}

/// Ensures `candidate` resides strictly inside `base_dir` after canonicalization.
pub fn ensure_within_dir(base_dir: &Path, candidate: &Path) -> Result<PathBuf, String> {
    let canonical_base = base_dir
        .canonicalize()
        .map_err(|e| format!("无法解析基准目录: {}", e))?;
    let canonical_target = candidate
        .canonicalize()
        .map_err(|e| format!("无法解析目标路径: {}", e))?;
    if !canonical_target.starts_with(&canonical_base) {
        return Err("目标路径超出允许范围".to_string());
    }
    Ok(canonical_target)
}

/// Returns true if a file extension belongs to a dangerous OS executable/script
/// that must never be launched directly via Markdown links.
pub fn is_dangerous_executable(path: &Path) -> bool {
    const DANGEROUS_EXTS: &[&str] = &[
        "exe", "bat", "cmd", "com", "msi", "msp", "ps1", "psm1", "vbs", "vbe", "js", "jse",
        "wsf", "wsh", "scr", "pif", "cpl", "hta", "reg", "lnk", "inf", "dll", "sys", "drv",
        "app", "command", "pkg", "dmg", "sh", "run",
    ];
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .as_deref(),
        Some(ext) if DANGEROUS_EXTS.contains(&ext)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn external_url_allowlist_works() {
        assert!(validate_external_url("https://example.com/a?b=1").is_ok());
        assert!(validate_external_url("http://localhost:3000").is_ok());
        assert!(validate_external_url("mailto:hello@example.com").is_ok());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("file:///C:/Windows/System32/cmd.exe").is_err());
        assert!(validate_external_url("data:text/html,<script>alert(1)</script>").is_err());
        assert!(validate_external_url("https://example.com/\nEvil").is_err());
    }

    #[test]
    fn entry_name_blocks_traversal_and_reserved() {
        assert!(validate_safe_entry_name("notes.md").is_ok());
        assert!(validate_safe_entry_name("中文笔记.md").is_ok());
        assert!(validate_safe_entry_name("../secret.md").is_err());
        assert!(validate_safe_entry_name("a/b.md").is_err());
        assert!(validate_safe_entry_name("CON.md").is_err());
    }

    #[test]
    fn asset_folder_rule_resolution_is_safe() {
        let doc = Path::new("/tmp/docs/guide.md");
        let (_, prefix) = resolve_safe_asset_dir(doc, "assets").unwrap();
        assert_eq!(prefix, "./assets");

        let (_, prefix2) = resolve_safe_asset_dir(doc, "${filename}.assets").unwrap();
        assert_eq!(prefix2, "./guide.assets");

        assert!(resolve_safe_asset_dir(doc, "../../etc").is_err());
    }

    #[test]
    fn dangerous_executables_are_blocked() {
        assert!(is_dangerous_executable(Path::new("C:/tmp/setup.exe")));
        assert!(is_dangerous_executable(Path::new("script.BAT")));
        assert!(is_dangerous_executable(Path::new("run.ps1")));
        assert!(!is_dangerous_executable(Path::new("notes.md")));
        assert!(!is_dangerous_executable(Path::new("diagram.png")));
        assert!(!is_dangerous_executable(Path::new("paper.pdf")));
    }
}
