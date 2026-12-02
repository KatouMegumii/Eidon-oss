use crate::commands::db_lock_cmd;
use crate::domain::page::{CreatePage, RenamePage};
use crate::domain::page_file::PageSummary;
use crate::error::CommandResult;
use crate::services::page::PageService;
use crate::state::AppState;
use serde::Deserialize;
use tauri::State;

#[derive(Debug, Deserialize)]
pub struct CreatePageArgs {
    pub project_id: String,
    /// 不传或空串 = 用「未命名页面 N」自动编号。
    #[serde(default)]
    pub name: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct RenamePageArgs {
    pub id: String,
    pub name: String,
}

/// Create a page in a project (blank canvas — no nodes yet).
#[tauri::command(rename_all = "snake_case")]
pub fn create_page(args: CreatePageArgs, state: State<'_, AppState>) -> CommandResult<PageSummary> {
    let conn = db_lock_cmd(&state)?;
    PageService::new(&conn, &state.projects_dir, state.trash_dir.clone())
        .create(CreatePage {
            project_id: args.project_id,
            name: args.name,
        })
        .map_err(Into::into)
}

/// List a project's pages in creation order.
#[tauri::command(rename_all = "snake_case")]
pub fn list_pages(
    project_id: String,
    state: State<'_, AppState>,
) -> CommandResult<Vec<PageSummary>> {
    let conn = db_lock_cmd(&state)?;
    PageService::new(&conn, &state.projects_dir, state.trash_dir.clone())
        .list(&project_id)
        .map_err(Into::into)
}

/// Rename a page (name is trimmed; empty / overlong names are rejected).
#[tauri::command(rename_all = "snake_case")]
pub fn rename_page(args: RenamePageArgs, state: State<'_, AppState>) -> CommandResult<PageSummary> {
    let conn = db_lock_cmd(&state)?;
    PageService::new(&conn, &state.projects_dir, state.trash_dir.clone())
        .rename(RenamePage {
            id: args.id,
            name: args.name,
        })
        .map_err(Into::into)
}

/// Delete a page: its file moves into the workspace trash (restorable from settings).
#[tauri::command(rename_all = "snake_case")]
pub fn delete_page(id: String, state: State<'_, AppState>) -> CommandResult<()> {
    let conn = db_lock_cmd(&state)?;
    PageService::new(&conn, &state.projects_dir, state.trash_dir.clone())
        .delete(&id)
        .map_err(Into::into)
}

/// Reveal the page's **file** in the system file manager.
#[tauri::command(rename_all = "snake_case")]
pub fn page_reveal(page_id: String, state: State<'_, AppState>) -> CommandResult<bool> {
    let conn = db_lock_cmd(&state)?;
    let path = PageService::new(&conn, &state.projects_dir, state.trash_dir.clone()).reveal_path(&page_id)?;
    crate::services::reveal::reveal_in_file_manager(&path)?;
    Ok(true)
}
