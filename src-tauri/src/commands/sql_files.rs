use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::error::{AppError, CommandResult};
use crate::state::AppState;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SqlNodeKind {
    Folder,
    File,
}

/// One node in the SQL file tree (a folder or a `.sql` file). `children` is
/// only populated for folders; files carry an empty vec.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlNode {
    pub name: String,
    pub path: String,
    pub kind: SqlNodeKind,
    #[serde(default)]
    pub children: Vec<SqlNode>,
}

fn is_sql(name: &str) -> bool {
    name.to_ascii_lowercase().ends_with(".sql")
}

/// Reject any target that escapes the app-managed SQL root (path traversal).
/// The final filename must be a plain component (no `..`, no separators), and
/// its nearest existing ancestor must canonicalise under the root.
fn ensure_under(root: &Path, target: &Path) -> Result<(), AppError> {
    let root_c = root
        .canonicalize()
        .map_err(|_| AppError::InvalidInput("invalid sql root".into()))?;
    let name = target
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| AppError::InvalidInput("invalid path".into()))?;
    if name.contains("..") || name.contains('/') || name.contains('\\') {
        return Err(AppError::InvalidInput("invalid file name".into()));
    }
    let mut ancestor = target
        .parent()
        .ok_or_else(|| AppError::InvalidInput("invalid path".into()))?;
    while !ancestor.exists() {
        ancestor = ancestor
            .parent()
            .ok_or_else(|| AppError::InvalidInput("invalid path".into()))?;
    }
    let ancestor_c = ancestor
        .canonicalize()
        .map_err(|_| AppError::InvalidInput("invalid path".into()))?;
    if ancestor_c.starts_with(&root_c) {
        Ok(())
    } else {
        Err(AppError::InvalidInput("path outside sql root".into()))
    }
}

fn build_tree(dir: &Path) -> Result<Vec<SqlNode>, AppError> {
    let mut nodes = Vec::new();
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue; // skip dotfiles / hidden
        }
        let path = entry.path();
        let meta = entry.metadata()?;
        if meta.is_dir() {
            let children = build_tree(&path)?;
            nodes.push(SqlNode {
                name,
                path: path.to_string_lossy().to_string(),
                kind: SqlNodeKind::Folder,
                children,
            });
        } else if meta.is_file() && is_sql(&name) {
            nodes.push(SqlNode {
                name,
                path: path.to_string_lossy().to_string(),
                kind: SqlNodeKind::File,
                children: vec![],
            });
        }
    }
    Ok(nodes)
}

/// Return the app-managed SQL workbench root (created on launch). The frontend
/// never has to pick a folder — all workbench SQL lives under this directory.
#[tauri::command]
pub fn get_sql_root(state: State<'_, AppState>) -> CommandResult<String> {
    Ok(state.sql_dir.to_string_lossy().to_string())
}

/// Recursively list the `.sql` files and subfolders under the SQL root.
#[tauri::command]
pub fn list_sql_tree(state: State<'_, AppState>) -> CommandResult<Vec<SqlNode>> {
    let root = &state.sql_dir;
    Ok(build_tree(root)?)
}

#[tauri::command(rename_all = "snake_case")]
pub fn read_sql_file(state: State<'_, AppState>, path: String) -> CommandResult<String> {
    let root = &state.sql_dir;
    let target = PathBuf::from(&path);
    ensure_under(root, &target)?;
    if !target.is_file() {
        return Err(AppError::NotFound("sql file not found".into()).into());
    }
    Ok(std::fs::read_to_string(&target).map_err(AppError::from)?)
}

/// Write (create or overwrite) a `.sql` file at an absolute path under root.
#[tauri::command(rename_all = "snake_case")]
pub fn write_sql_file(
    state: State<'_, AppState>,
    path: String,
    content: String,
) -> CommandResult<()> {
    let root = &state.sql_dir;
    let target = PathBuf::from(&path);
    ensure_under(root, &target)?;
    let parent = target
        .parent()
        .ok_or_else(|| AppError::InvalidInput("invalid path".into()))?;
    std::fs::create_dir_all(parent).map_err(AppError::from)?;
    std::fs::write(&target, content).map_err(AppError::from)?;
    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
pub fn create_sql_folder(state: State<'_, AppState>, path: String) -> CommandResult<()> {
    let root = &state.sql_dir;
    let target = PathBuf::from(&path);
    ensure_under(root, &target)?;
    std::fs::create_dir_all(&target).map_err(AppError::from)?;
    Ok(())
}

/// Move/rename a file. The destination must be a plain path under root and must
/// not already exist.
#[tauri::command(rename_all = "snake_case")]
pub fn move_sql_file(state: State<'_, AppState>, from: String, to: String) -> CommandResult<()> {
    let root = &state.sql_dir;
    let from = PathBuf::from(&from);
    let to = PathBuf::from(&to);
    ensure_under(root, &from)?;
    ensure_under(root, &to)?;
    // 移动到原目录（from == to）是 no-op，直接成功，避免下面 to.exists() 误报已存在。
    if from == to {
        return Ok(());
    }
    if to.exists() {
        return Err(AppError::InvalidInput("target already exists".into()).into());
    }
    let parent = to
        .parent()
        .ok_or_else(|| AppError::InvalidInput("invalid path".into()))?;
    std::fs::create_dir_all(parent).map_err(AppError::from)?;
    std::fs::rename(&from, &to).map_err(AppError::from)?;
    Ok(())
}

/// Delete a folder (recursive) or a `.sql` file under the SQL root. The SQL
/// root itself is rejected by `ensure_under` (its parent is not under root).
#[tauri::command(rename_all = "snake_case")]
pub fn delete_sql_node(state: State<'_, AppState>, path: String) -> CommandResult<()> {
    let root = &state.sql_dir;
    let target = PathBuf::from(&path);
    ensure_under(root, &target)?;
    let meta = std::fs::metadata(&target).map_err(|_| AppError::NotFound("not found".into()))?;
    if meta.is_dir() {
        std::fs::remove_dir_all(&target).map_err(AppError::from)?;
    } else {
        std::fs::remove_file(&target).map_err(AppError::from)?;
    }
    Ok(())
}

/// 删除文件夹，但把其中的 `.sql` 文件移到该文件夹的父目录（而不是一起删除）。
/// 返回 `[(old_path, new_path)]`，供前端重写打开的标签路径（移动会摊平子目录，
/// 重名文件加 `_N` 后缀）。
#[tauri::command(rename_all = "snake_case")]
pub fn delete_sql_folder_move_files_up(
    state: State<'_, AppState>,
    path: String,
) -> CommandResult<Vec<(String, String)>> {
    let root = &state.sql_dir;
    let target = PathBuf::from(&path);
    ensure_under(root, &target)?;
    if !target.is_dir() {
        return Err(AppError::InvalidInput("not a folder".into()).into());
    }
    let parent = target
        .parent()
        .ok_or_else(|| AppError::InvalidInput("folder has no parent".into()))?;

    // 递归收集所有 .sql 文件（摊平）。
    let mut files = Vec::new();
    collect_sql_files(&target, &mut files)?;
    files.sort();

    let mut moves = Vec::with_capacity(files.len());
    for file in files {
        let name = file
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default()
            .to_string();
        let dest = unique_dest(parent, &name);
        std::fs::rename(&file, &dest).map_err(AppError::from)?;
        moves.push((
            file.to_string_lossy().to_string(),
            dest.to_string_lossy().to_string(),
        ));
    }

    // 现在只剩空子目录，直接整棵删掉。
    std::fs::remove_dir_all(&target).map_err(AppError::from)?;
    Ok(moves)
}

/// 递归收集目录下所有 `.sql` 文件的绝对路径。
fn collect_sql_files(dir: &Path, out: &mut Vec<PathBuf>) -> Result<(), AppError> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if entry.metadata()?.is_dir() {
            collect_sql_files(&path, out)?;
        } else if path.is_file() && is_sql(&entry.file_name().to_string_lossy()) {
            out.push(path);
        }
    }
    Ok(())
}

/// 在 parent 下为 name 找一个不冲突的目标路径（重名则加 `_1`、`_2`… 后缀）。
fn unique_dest(parent: &Path, name: &str) -> PathBuf {
    let dest = parent.join(name);
    if !dest.exists() {
        return dest;
    }
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) => (s.to_string(), format!(".{e}")),
        None => (name.to_string(), String::new()),
    };
    let mut i = 1;
    loop {
        let candidate = parent.join(format!("{stem}_{i}{ext}"));
        if !candidate.exists() {
            return candidate;
        }
        i += 1;
    }
}
