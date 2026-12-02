use crate::domain::project::{Project, RenameProject};
use crate::error::CommandResult;
use crate::services::project::ProjectService;
use crate::services::project_transfer::{self, ExportSummary, ImportSummary};
use crate::state::AppState;
use serde::Deserialize;
use std::path::Path;
use tauri::State;

use super::db_lock;

#[derive(Debug, Deserialize)]
pub struct CreateProjectArgs {
    pub name: String,
    pub description: String,
}

#[derive(Debug, Deserialize)]
pub struct RenameProjectArgs {
    pub id: String,
    pub name: String,
}

/// Create a project: inserts DB row, creates directory + manifest.
/// Rolls back the DB row if the file-system step fails.
#[tauri::command]
pub fn create_project(
    args: CreateProjectArgs,
    state: State<'_, AppState>,
) -> CommandResult<Project> {
    let conn = state
        .db
        .lock()
        .map_err(|_| crate::error::AppError::Internal("db mutex poisoned".into()))?;
    let svc = ProjectService::new(&conn, &state.projects_dir, state.trash_dir.clone());
    svc.create(crate::domain::project::CreateProject {
        name: args.name,
        description: args.description,
    })
    .map_err(Into::into)
}

/// List projects ordered by the requested sort (`recent` | `created`).
#[tauri::command]
pub fn list_projects(
    sort: Option<String>,
    state: State<'_, AppState>,
) -> CommandResult<Vec<Project>> {
    let conn = state
        .db
        .lock()
        .map_err(|_| crate::error::AppError::Internal("db mutex poisoned".into()))?;
    let svc = ProjectService::new(&conn, &state.projects_dir, state.trash_dir.clone());
    svc.list(sort.as_deref().unwrap_or("recent"))
        .map_err(Into::into)
}

/// Open a project: stamps `last_opened_at` and returns the updated project.
#[tauri::command]
pub fn open_project(id: String, state: State<'_, AppState>) -> CommandResult<Project> {
    let conn = state
        .db
        .lock()
        .map_err(|_| crate::error::AppError::Internal("db mutex poisoned".into()))?;
    let svc = ProjectService::new(&conn, &state.projects_dir, state.trash_dir.clone());
    svc.open(&id).map_err(Into::into)
}

/// Rename a project (validates non-empty name).
#[tauri::command]
pub fn rename_project(
    args: RenameProjectArgs,
    state: State<'_, AppState>,
) -> CommandResult<Project> {
    let conn = state
        .db
        .lock()
        .map_err(|_| crate::error::AppError::Internal("db mutex poisoned".into()))?;
    let svc = ProjectService::new(&conn, &state.projects_dir, state.trash_dir.clone());
    svc.rename(RenameProject {
        id: args.id,
        name: args.name,
    })
    .map_err(Into::into)
}

/// Delete a project and its directory. This action is not recoverable.
#[tauri::command]
pub fn delete_project(id: String, state: State<'_, AppState>) -> CommandResult<()> {
    let conn = state
        .db
        .lock()
        .map_err(|_| crate::error::AppError::Internal("db mutex poisoned".into()))?;
    let svc = ProjectService::new(&conn, &state.projects_dir, state.trash_dir.clone());
    svc.delete(&id).map_err(Into::into)
}


/// 导出项目为一个 `.eidon-project`（zip）。`include_data` 控制是否把引用的数据集一起打包。
#[tauri::command(rename_all = "snake_case")]
pub fn export_project(
    project_id: String,
    path: String,
    include_data: bool,
    state: State<'_, AppState>,
) -> CommandResult<ExportSummary> {
    let conn = db_lock(&state)?;
    Ok(project_transfer::export_project(
        &conn,
        &state.projects_dir,
        &state.datasets_dir,
        &project_id,
        Path::new(&path),
        include_data,
    )?)
}

/// 从 `.eidon-project` 导入一个项目（项目 / 页面 / 会话都换新 id，可重复导入）。
#[tauri::command(rename_all = "snake_case")]
pub fn import_project(path: String, state: State<'_, AppState>) -> CommandResult<ImportSummary> {
    let conn = db_lock(&state)?;
    Ok(project_transfer::import_project(
        &conn,
        Path::new(&state.workspace.root),
        &state.projects_dir,
        &state.datasets_dir,
        Path::new(&path),
    )?)
}
