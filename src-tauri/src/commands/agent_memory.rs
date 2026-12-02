//! Tauri commands for cross-session memory (P1).
//!
//! Thin: validate + delegate to `services::agent_memory`; DB locked only around
//! the sync call.

use crate::commands::db_lock_cmd;
use crate::domain::agent_memory::AgentMemory;
use crate::error::CommandResult;
use crate::services::agent_memory as svc;
use crate::state::AppState;
use tauri::State;

/// 最近更新的在前。`limit` 不传 = 20（夹在 1..=100）。
#[tauri::command(rename_all = "snake_case")]
pub fn agent_memory_list(
    limit: Option<u32>,
    state: State<'_, AppState>,
) -> CommandResult<Vec<AgentMemory>> {
    let conn = db_lock_cmd(&state)?;
    Ok(svc::AgentMemoryService::new(&conn).list(limit)?)
}

/// 记住一件事（同一句话重复记 = 刷新时间，不新增一条）。
#[tauri::command(rename_all = "snake_case")]
pub fn agent_memory_add(
    text: String,
    source: Option<String>,
    state: State<'_, AppState>,
) -> CommandResult<AgentMemory> {
    let conn = db_lock_cmd(&state)?;
    let now = now_secs();
    Ok(svc::AgentMemoryService::new(&conn).add(&text, source.as_deref(), now)?)
}

/// 改一条记忆的正文。`null` = 这条不在了（前端刷新列表，不假装成功）。
#[tauri::command(rename_all = "snake_case")]
pub fn agent_memory_update(
    id: String,
    text: String,
    state: State<'_, AppState>,
) -> CommandResult<Option<AgentMemory>> {
    let conn = db_lock_cmd(&state)?;
    let now = now_secs();
    Ok(svc::AgentMemoryService::new(&conn).update(&id, &text, now)?)
}

/// 忘掉一条。返回 `false` = 这条本来就不在（前端如实说，不当成成功）。
#[tauri::command(rename_all = "snake_case")]
pub fn agent_memory_remove(id: String, state: State<'_, AppState>) -> CommandResult<bool> {
    let conn = db_lock_cmd(&state)?;
    Ok(svc::AgentMemoryService::new(&conn).remove(&id)?)
}

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}
