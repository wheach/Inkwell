use crate::fs_service::allow_asset_dir;
use crate::models::{ImageImportResult, MigratedImage};
use crate::security::{ensure_within_dir, resolve_safe_asset_dir, sanitize_filename_segment};
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use chrono::Local;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const ALLOWED_IMAGE_EXTS: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"];

fn temp_image_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("无法获取应用缓存目录: {}", e))?;
    let dir = base.join("inkwell-temp-images");
    if !dir.exists() {
        fs::create_dir_all(&dir).map_err(|e| format!("创建临时图片缓存目录失败: {}", e))?;
    }
    allow_asset_dir(app, &dir);
    Ok(dir)
}

fn extract_allowed_ext(file_name: &str) -> Result<String, String> {
    let ext = Path::new(file_name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_else(|| "png".to_string());

    if !ALLOWED_IMAGE_EXTS.contains(&ext.as_str()) {
        return Err(format!("不支持的图片格式: .{}", ext));
    }
    Ok(ext)
}

fn build_unique_filename(target_dir: &Path, original_name: &str, bytes: &[u8]) -> Result<String, String> {
    let ext = extract_allowed_ext(original_name)?;
    let raw_stem = Path::new(original_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("image");
    let clean_stem = sanitize_filename_segment(raw_stem);

    // For generic clipboard paste names like "image.png", always append timestamp + short hash
    let is_generic = matches!(
        clean_stem.to_ascii_lowercase().as_str(),
        "image" | "clipboard" | "screenshot" | "pasted"
    );

    let candidate = format!("{}.{}", clean_stem, ext);
    if !is_generic && !target_dir.join(&candidate).exists() {
        return Ok(candidate);
    }

    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let short_hash = format!("{:02x}{:02x}{:02x}", digest[0], digest[1], digest[2]);
    let ts = Local::now().format("%Y%m%d-%H%M%S");
    Ok(format!("{}-{}-{}.{}", clean_stem, ts, short_hash, ext))
}

pub fn import_image_bytes_impl(
    app: &AppHandle,
    doc_path: Option<String>,
    file_name: String,
    base64_data: String,
    folder_rule: String,
) -> Result<ImageImportResult, String> {
    let clean_b64 = base64_data
        .split_once(",")
        .map(|(_, data)| data)
        .unwrap_or(base64_data.as_str());

    let bytes = BASE64_STANDARD
        .decode(clean_b64)
        .map_err(|e| format!("解析图片 Base64 数据失败: {}", e))?;

    save_image_bytes(app, doc_path.as_deref(), &file_name, &bytes, &folder_rule)
}

pub fn import_image_from_path_impl(
    app: &AppHandle,
    doc_path: Option<String>,
    source_path: String,
    folder_rule: String,
) -> Result<ImageImportResult, String> {
    let src = PathBuf::from(&source_path);
    if !src.is_file() {
        return Err(format!("图片源文件不存在: {}", source_path));
    }

    let file_name = src
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("image.png")
        .to_string();

    let bytes = fs::read(&src).map_err(|e| format!("读取图片文件失败: {}", e))?;
    save_image_bytes(app, doc_path.as_deref(), &file_name, &bytes, &folder_rule)
}

fn save_image_bytes(
    app: &AppHandle,
    doc_path: Option<&str>,
    file_name: &str,
    bytes: &[u8],
    folder_rule: &str,
) -> Result<ImageImportResult, String> {
    if bytes.is_empty() {
        return Err("图片数据为空".to_string());
    }
    // 50 MB safety cap
    if bytes.len() > 50 * 1024 * 1024 {
        return Err("单张图片大小超过 50MB 上限".to_string());
    }

    if let Some(doc) = doc_path.filter(|s| !s.trim().is_empty()) {
        let (target_dir, rel_prefix) = resolve_safe_asset_dir(Path::new(doc), folder_rule)?;
        if !target_dir.exists() {
            fs::create_dir_all(&target_dir)
                .map_err(|e| format!("创建图片资源目录失败: {}", e))?;
        }
        allow_asset_dir(app, &target_dir);

        let final_name = build_unique_filename(&target_dir, file_name, bytes)?;
        let abs_path = target_dir.join(&final_name);
        fs::write(&abs_path, bytes).map_err(|e| format!("保存图片失败: {}", e))?;

        Ok(ImageImportResult {
            relative_path: format!("{}/{}", rel_prefix, final_name),
            absolute_path: abs_path.to_string_lossy().to_string(),
            is_temp: false,
        })
    } else {
        // Untitled document: store in app cache temp directory until first Save
        let temp_dir = temp_image_dir(app)?;
        let final_name = build_unique_filename(&temp_dir, file_name, bytes)?;
        let abs_path = temp_dir.join(&final_name);
        fs::write(&abs_path, bytes).map_err(|e| format!("保存临时图片失败: {}", e))?;

        let abs_str = abs_path.to_string_lossy().to_string();
        Ok(ImageImportResult {
            relative_path: abs_str.clone(),
            absolute_path: abs_str,
            is_temp: true,
        })
    }
}

/// Moves temp images created while editing an Untitled document into the real document's asset folder.
pub fn migrate_temp_images_impl(
    app: &AppHandle,
    doc_path: String,
    temp_paths: Vec<String>,
    folder_rule: String,
) -> Result<Vec<MigratedImage>, String> {
    let temp_root = temp_image_dir(app)?;
    let (target_dir, rel_prefix) = resolve_safe_asset_dir(Path::new(&doc_path), &folder_rule)?;
    if !temp_paths.is_empty() && !target_dir.exists() {
        fs::create_dir_all(&target_dir).map_err(|e| format!("创建目标图片目录失败: {}", e))?;
    }
    allow_asset_dir(app, &target_dir);

    let mut migrated = Vec::new();
    for raw_temp in temp_paths {
        let candidate = PathBuf::from(&raw_temp);
        let safe_temp = match ensure_within_dir(&temp_root, &candidate) {
            Ok(p) if p.is_file() => p,
            _ => continue,
        };

        let file_name = safe_temp
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("image.png")
            .to_string();
        let bytes = match fs::read(&safe_temp) {
            Ok(b) => b,
            Err(_) => continue,
        };
        let final_name = build_unique_filename(&target_dir, &file_name, &bytes)?;
        let dest = target_dir.join(&final_name);

        // Copy then remove (supports cross-drive migration on Windows where rename fails across C:/F:)
        fs::copy(&safe_temp, &dest).map_err(|e| format!("迁移临时图片失败: {}", e))?;
        let _ = fs::remove_file(&safe_temp);

        migrated.push(MigratedImage {
            old_path: raw_temp,
            new_relative_path: format!("{}/{}", rel_prefix, final_name),
            new_absolute_path: dest.to_string_lossy().to_string(),
        });
    }

    Ok(migrated)
}
