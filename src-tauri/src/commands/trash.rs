//! 回收站命令（2026-11-17）：看、恢复、彻底删除、清空。
//!
//! 所有路径都从 `AppState` 来（项目目录 / 工作区根 / 回收站根），前端只拿条目 id ——
//! 不暴露、也不接受任意路径，避免"恢复"变成任意文件搬运。

use std::path::Path;

use tauri::State;

use crate::domain::trash::{TrashEntryInfo, TrashRestoreResult};
use crate::error::CommandResult;
use crate::services::trash;
use crate::state::AppState;

use super::db_lock;

/// 回收站列表（最近删除在前）。payload 不在 / 条目坏了一律跳过，不让一条坏记录拖垮整页。
#[tauri::command(rename_all = "snake_case")]
pub fn trash_list(state: State<'_, AppState>) -> CommandResult<Vec<TrashEntryInfo>> {
    Ok(trash::list(&state.trash_dir)?)
}

/// 恢复一条：项目 / 页面 / 对话由后端按 entry.json 里的 kind 分派。
#[tauri::command(rename_all = "snake_case")]
pub fn trash_restore(
    entry_id: String,
    state: State<'_, AppState>,
) -> CommandResult<TrashRestoreResult> {
    let conn = db_lock(&state)?;
    Ok(trash::restore(
        &conn,
        Path::new(&state.workspace.root),
        &state.projects_dir,
        &state.trash_dir,
        &entry_id,
    )?)
}

/// 彻底删除一条（不可恢复）。
#[tauri::command(rename_all = "snake_case")]
pub fn trash_purge(entry_id: String, state: State<'_, AppState>) -> CommandResult<bool> {
    Ok(trash::purge(&state.trash_dir, &entry_id)?)
}

/// 清空回收站；返回删掉几条。
#[tauri::command(rename_all = "snake_case")]
pub fn trash_empty(state: State<'_, AppState>) -> CommandResult<usize> {
    Ok(trash::empty(&state.trash_dir)?)
}
