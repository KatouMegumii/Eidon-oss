//! 工作区相关命令：查看当前 / 最近、打开、新建、在文件管理器里显示。
//!
//! 切换工作区**不热切**：命令层到处直接读 `state.projects_dir` 这类启动时固定的路径，
//! 热切要么全部改成句柄（大改），要么会写出"一半新一半旧"的数据。这里选择诚实：
//! 先确认新工作区能打开 → 写配置 → 400ms 后重启进程。前端据此显示"正在重启"。

use std::path::{Path, PathBuf};

use tauri::{AppHandle, State};

use crate::domain::workspace::{
    RecentWorkspaceInfo, WorkspaceInfo, WorkspaceOpenResult, WorkspacePreflight,
};
use crate::error::{AppError, CommandResult};
use crate::services::workspace as svc;
use crate::services::workspace_health as health_svc;
use crate::state::AppState;

use super::db_lock;

/// 留一点时间让 IPC 把"正在重启"送出去，再让进程退出。
const RESTART_DELAY_MS: u64 = 400;

fn schedule_restart(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(RESTART_DELAY_MS));
        app.restart();
    });
}

fn existing_dir(raw: &str) -> Result<PathBuf, AppError> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Err(AppError::InvalidInput("工作区路径为空".into()));
    }
    let path = Path::new(raw);
    let canonical = path
        .canonicalize()
        .map_err(|_| AppError::InvalidInput(format!("文件夹不存在：{}", path.display())))?;
    if !canonical.is_dir() {
        return Err(AppError::InvalidInput(format!(
            "不是文件夹：{}",
            canonical.display()
        )));
    }
    // Windows 的 canonicalize 会返回 `\\?\C:\…` 扩展路径：存进配置 / 显示在设置里都很怪，
    // 去掉前缀（其余平台没有这个前缀，一段 trim 是零成本）。
    #[cfg(windows)]
    {
        let stripped = canonical
            .to_string_lossy()
            .trim_start_matches(r"\\?\")
            .to_string();
        return Ok(PathBuf::from(stripped));
    }
    #[cfg(not(windows))]
    Ok(canonical)
}

#[tauri::command(rename_all = "snake_case")]
pub fn workspace_current(state: State<'_, AppState>) -> CommandResult<WorkspaceInfo> {
    Ok(state.workspace.clone())
}

/// 最近打开过的工作区（最近在前）。`exists = false` 表示目录 / 清单已经不可用，前端标灰。
#[tauri::command(rename_all = "snake_case")]
pub fn workspace_recent(state: State<'_, AppState>) -> CommandResult<Vec<RecentWorkspaceInfo>> {
    Ok(svc::recent_info(&state.app_dir)?)
}

#[tauri::command(rename_all = "snake_case")]
pub fn workspace_reveal(state: State<'_, AppState>) -> CommandResult<bool> {
    crate::services::reveal::reveal_in_file_manager(Path::new(&state.workspace.root))?;
    Ok(true)
}

/// 打开一个已有工作区（目录里必须有 `eidon.workspace.json`）。成功后重启。
#[tauri::command(rename_all = "snake_case")]
pub fn workspace_open(
    path: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> CommandResult<WorkspaceOpenResult> {
    let root = existing_dir(&path)?;
    if Path::new(&state.workspace.root) == root.as_path() {
        return Ok(WorkspaceOpenResult {
            workspace: state.workspace.clone(),
            restart_scheduled: false,
        });
    }
    let workspace = svc::switch(&state.app_dir, &root)?;
    schedule_restart(app);
    Ok(WorkspaceOpenResult {
        workspace,
        restart_scheduled: true,
    })
}

/// 在一个空文件夹里新建工作区并切过去。成功后重启。
#[tauri::command(rename_all = "snake_case")]
pub fn workspace_create(
    path: String,
    name: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> CommandResult<WorkspaceOpenResult> {
    let root = existing_dir(&path)?;
    let fallback = root
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "我的工作区".to_string());
    let name = if name.trim().is_empty() {
        fallback
    } else {
        name.trim().to_string()
    };
    svc::create_at(&root, &name, None)?;
    let workspace = svc::switch(&state.app_dir, &root)?;
    schedule_restart(app);
    Ok(WorkspaceOpenResult {
        workspace,
        restart_scheduled: true,
    })
}


/// 工作区自检：清单 / 库 / 项目 ↔ 目录 / 页面 / 索引 / 对话 / 数据集。
///
/// 只报告，不修数据；设置 → 工作区会把它画出来，启动时也用它给一次 toast。
#[tauri::command(rename_all = "snake_case")]
pub fn workspace_health(state: State<'_, AppState>) -> CommandResult<health_svc::WorkspaceHealth> {
    let conn = db_lock(&state)?;
    Ok(health_svc::check(&conn, &state.workspace))
}


/// 切换工作区前的检查：进程重启会中断导入 / 下载 / 对话流，前端据此把话说清楚。
#[tauri::command(rename_all = "snake_case")]
pub fn workspace_preflight(state: State<'_, AppState>) -> CommandResult<WorkspacePreflight> {
    Ok(WorkspacePreflight {
        import_jobs: state.job_registry.active_count(),
        downloads: state.fetch_registry.active_count() + state.plugin_tasks.active_count(),
        agent_streams: state.ai_proxy_registry.active_count(),
    })
}


/// 重命名当前工作区（只改清单与最近列表，不改文件夹名）。
#[tauri::command(rename_all = "snake_case")]
pub fn workspace_rename(name: String, state: State<'_, AppState>) -> CommandResult<WorkspaceInfo> {
    Ok(svc::rename(
        &state.app_dir,
        Path::new(&state.workspace.root),
        &name,
    )?)
}

/// 从「最近打开」里移除一条失效记录（不动文件夹）。
#[tauri::command(rename_all = "snake_case")]
pub fn workspace_forget(root: String, state: State<'_, AppState>) -> CommandResult<bool> {
    Ok(svc::forget(&state.app_dir, &root)?)
}


/// 修复动作：重建可重建的缓存。`kind` = `page_index` / `session_index`。
///
/// 只重建**缓存**（页面索引 / 会话索引）；文件是真相，重建不会动用户数据。
#[tauri::command(rename_all = "snake_case")]
pub fn workspace_repair(kind: String, state: State<'_, AppState>) -> CommandResult<usize> {
    let conn = db_lock(&state)?;
    match kind.as_str() {
        "page_index" => {
            crate::services::page_store::rebuild_index(&conn, &state.projects_dir)?;
            Ok(crate::repo::page_index::SqlitePageIndexRepo(&conn)
                .list_all()?
                .len())
        }
        "session_index" => Ok(crate::services::session_store::rebuild_index(
            &conn,
            Path::new(&state.workspace.root),
        )?),
        other => Err(crate::error::AppError::InvalidInput(format!(
            "不认识的重建类型：{other}"
        ))
        .into()),
    }
}
