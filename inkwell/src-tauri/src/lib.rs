mod fs_service;
mod image_service;
mod models;
mod security;
mod watcher;
mod sync;

use models::{DocumentReadResult, FileTreeNode, ImageImportResult, MigratedImage, WriteResult};
use std::path::PathBuf;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use watcher::WatcherState;

#[tauri::command]
fn read_document(
    app: AppHandle,
    watcher: State<'_, WatcherState>,
    path: String,
) -> Result<DocumentReadResult, String> {
    fs_service::read_document_impl(&app, &watcher, path)
}

#[tauri::command]
fn write_document_atomic(
    app: AppHandle,
    watcher: State<'_, WatcherState>,
    path: String,
    content: String,
    line_ending: Option<String>,
) -> Result<WriteResult, String> {
    fs_service::write_document_atomic_impl(&app, &watcher, path, content, line_ending)
}

#[tauri::command]
fn read_workspace_tree(
    app: AppHandle,
    watcher: State<'_, WatcherState>,
    root_path: String,
    markdown_only: bool,
) -> Result<Vec<FileTreeNode>, String> {
    fs_service::read_workspace_tree_impl(&app, &watcher, root_path, markdown_only)
}

#[tauri::command]
fn create_entry(parent_dir: String, name: String, is_dir: bool) -> Result<String, String> {
    fs_service::create_entry_impl(parent_dir, name, is_dir)
}

#[tauri::command]
fn rename_entry(old_path: String, new_name: String) -> Result<String, String> {
    fs_service::rename_entry_impl(old_path, new_name)
}

#[tauri::command]
fn delete_entry(path: String) -> Result<(), String> {
    fs_service::delete_entry_impl(path)
}

#[tauri::command]
fn import_image_bytes(
    app: AppHandle,
    doc_path: Option<String>,
    file_name: String,
    base64_data: String,
    folder_rule: String,
) -> Result<ImageImportResult, String> {
    image_service::import_image_bytes_impl(&app, doc_path, file_name, base64_data, folder_rule)
}

#[tauri::command]
fn import_image_from_path(
    app: AppHandle,
    doc_path: Option<String>,
    source_path: String,
    folder_rule: String,
) -> Result<ImageImportResult, String> {
    image_service::import_image_from_path_impl(&app, doc_path, source_path, folder_rule)
}

#[tauri::command]
fn migrate_temp_images(
    app: AppHandle,
    doc_path: String,
    temp_paths: Vec<String>,
    folder_rule: String,
) -> Result<Vec<MigratedImage>, String> {
    image_service::migrate_temp_images_impl(&app, doc_path, temp_paths, folder_rule)
}

#[tauri::command]
fn open_external_url(app: AppHandle, url: String) -> Result<(), String> {
    let safe_url = security::validate_external_url(&url)?;
    app.opener()
        .open_url(safe_url, None::<&str>)
        .map_err(|e| format!("无法打开外部浏览器链接: {}", e))
}

#[tauri::command]
fn open_local_file_with_os(app: AppHandle, path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if !target.exists() {
        return Err(format!("目标文件不存在: {}", path));
    }
    if security::is_dangerous_executable(&target) {
        return Err("出于安全策略，已拦截直接运行可执行脚本/程序，请使用「在资源管理器中显示」查看".to_string());
    }
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|e| format!("无法使用系统默认程序打开文件: {}", e))
}

#[tauri::command]
fn check_path_exists(path: String) -> bool {
    PathBuf::from(&path).exists()
}

#[tauri::command]
fn reveal_in_explorer(app: AppHandle, path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if !target.exists() {
        return Err(format!("路径不存在: {}", path));
    }
    app.opener()
        .reveal_item_in_dir(&target)
        .map_err(|e| format!("无法在资源管理器中定位文件: {}", e))
}

#[tauri::command]
fn resolve_local_path(base_doc_path: String, relative_src: String) -> Result<String, String> {
    if relative_src.chars().any(|c| c.is_control()) {
        return Err("路径包含非法控制字符".to_string());
    }
    let base_dir = PathBuf::from(&base_doc_path)
        .parent()
        .ok_or_else(|| "无法解析文档父目录".to_string())?
        .to_path_buf();
    let candidate = if PathBuf::from(&relative_src).is_absolute() {
        PathBuf::from(&relative_src)
    } else {
        base_dir.join(&relative_src)
    };
    let resolved = candidate.canonicalize().unwrap_or(candidate);
    Ok(watcher::normalize_display_path(&resolved))
}

#[tauri::command]
fn get_initial_open_path() -> Option<String> {
    std::env::args()
        .skip(1)
        .find(|arg| !arg.starts_with('-'))
        .filter(|arg| PathBuf::from(arg).exists())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(WatcherState::default())
        .invoke_handler(tauri::generate_handler![
            sync::sync_workspace,
            read_document,
            write_document_atomic,
            read_workspace_tree,
            create_entry,
            rename_entry,
            delete_entry,
            import_image_bytes,
            import_image_from_path,
            migrate_temp_images,
            open_external_url,
            open_local_file_with_os,
            check_path_exists,
            reveal_in_explorer,
            resolve_local_path,
            get_initial_open_path,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Inkwell application");
}
