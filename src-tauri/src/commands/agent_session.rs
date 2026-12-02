//! Tauri commands for AI assistant sessions (P7).
//!
//! Thin: validate + delegate to `services::agent_session`, DB locked only around
//! the sync call (no `.await` while holding it).

use crate::commands::db_lock_cmd;
use crate::domain::agent_session::{
    AgentRun, AgentRunInput, AgentSession, AgentSessionDetail, SaveAgentSessionRequest,
    UpdateAgentSessionSettingsRequest,
};
use crate::error::CommandResult;
use crate::services::agent_session as svc;
use crate::state::AppState;
use tauri::State;

#[tauri::command(rename_all = "snake_case")]
pub fn agent_sessions_list(
    project_id: Option<String>,
    state: State<'_, AppState>,
) -> CommandResult<Vec<AgentSession>> {
    let conn = db_lock_cmd(&state)?;
    Ok(svc::list(
        &conn,
        std::path::Path::new(&state.workspace.root),
        project_id.as_deref(),
    )?)
}

/// `None` 表示这个 id 在库里没有（前端据此决定"新建"还是"续上"）。
#[tauri::command(rename_all = "snake_case")]
pub fn agent_session_load(
    session_id: String,
    state: State<'_, AppState>,
) -> CommandResult<Option<AgentSessionDetail>> {
    let _conn = db_lock_cmd(&state)?;
    Ok(svc::load(
        std::path::Path::new(&state.workspace.root),
        &session_id,
    )?)
}

#[tauri::command(rename_all = "snake_case")]
pub fn agent_session_save(
    request: SaveAgentSessionRequest,
    state: State<'_, AppState>,
) -> CommandResult<AgentSession> {
    let _conn = db_lock_cmd(&state)?;
    Ok(svc::save(
        std::path::Path::new(&state.workspace.root),
        &request.session_id,
        &request.title,
        request.project_id.as_deref(),
        &request.messages,
        request.run.as_ref(),
        request.model.as_deref(),
        request.thinking_level.as_deref(),
        request.context_composition.as_ref(),
    )?)
}

/// 只改模型设置（改的那一刻就写，不等一轮跑完）。
#[tauri::command(rename_all = "snake_case")]
pub fn agent_session_update_settings(
    request: UpdateAgentSessionSettingsRequest,
    state: State<'_, AppState>,
) -> CommandResult<bool> {
    let _conn = db_lock_cmd(&state)?;
    Ok(svc::update_settings(
        std::path::Path::new(&state.workspace.root),
        &request.session_id,
        request.model.as_deref(),
        request.thinking_level.as_deref(),
    )?)
}

#[tauri::command(rename_all = "snake_case")]
pub fn agent_session_rename(
    session_id: String,
    title: String,
    state: State<'_, AppState>,
) -> CommandResult<bool> {
    let _conn = db_lock_cmd(&state)?;
    Ok(svc::rename(
        std::path::Path::new(&state.workspace.root),
        &session_id,
        &title,
    )?)
}

#[tauri::command(rename_all = "snake_case")]
pub fn agent_session_delete(session_id: String, state: State<'_, AppState>) -> CommandResult<bool> {
    let _conn = db_lock_cmd(&state)?;
    // 运行账本已经跟对话在同一份日志里，删文件就一并带走了。
    Ok(svc::delete(
        std::path::Path::new(&state.workspace.root),
        &session_id,
    )?)
}

/// 置顶 / 取消置顶。`pinned` 是最终状态，不是"切换" —— 重放同一个请求不会翻来翻去。
#[tauri::command(rename_all = "snake_case")]
pub fn agent_session_set_pinned(
    session_id: String,
    pinned: bool,
    state: State<'_, AppState>,
) -> CommandResult<bool> {
    let _conn = db_lock_cmd(&state)?;
    Ok(svc::set_pinned(
        std::path::Path::new(&state.workspace.root),
        &session_id,
        pinned,
    )?)
}

/// 归档 / 取消归档（同上，传最终状态）。归档不删消息。
#[tauri::command(rename_all = "snake_case")]
pub fn agent_session_set_archived(
    session_id: String,
    archived: bool,
    state: State<'_, AppState>,
) -> CommandResult<bool> {
    let _conn = db_lock_cmd(&state)?;
    Ok(svc::set_archived(
        std::path::Path::new(&state.workspace.root),
        &session_id,
        archived,
    )?)
}

/// 从一段对话分叉出一段新的。`upto_message_index` = 只复制前 N 条（对话页那一轮的分支）。
#[tauri::command(rename_all = "snake_case")]
pub fn agent_session_fork(
    session_id: String,
    new_session_id: String,
    upto_message_index: Option<i64>,
    state: State<'_, AppState>,
) -> CommandResult<Option<AgentSession>> {
    let _conn = db_lock_cmd(&state)?;
    Ok(svc::fork(
        std::path::Path::new(&state.workspace.root),
        &session_id,
        &new_session_id,
        upto_message_index,
    )?)
}

/// 在文件管理器里显示这一段对话的**文件**（P4 起按项目落在 `sessions/` 下）。
#[tauri::command(rename_all = "snake_case")]
pub fn agent_session_reveal(
    session_id: String,
    state: tauri::State<'_, AppState>,
) -> CommandResult<bool> {
    let path = svc::reveal_path(std::path::Path::new(&state.workspace.root), &session_id)?;
    crate::services::reveal::reveal_in_file_manager(&path)?;
    Ok(true)
}

/// 写一条运行记录（一轮跑完调一次）。
#[tauri::command(rename_all = "snake_case")]
pub fn agent_run_record(request: AgentRunInput, state: State<'_, AppState>) -> CommandResult<i64> {
    let _conn = db_lock_cmd(&state)?;
    Ok(svc::record_run(
        std::path::Path::new(&state.workspace.root),
        &request,
    )?)
}

/// Token 活动：所有会话里助手消息的 (时刻, token 数)。设置页的热力图用它。
#[tauri::command(rename_all = "snake_case")]
pub fn agent_token_activity(
    state: tauri::State<'_, AppState>,
) -> CommandResult<Vec<crate::domain::agent_session::TokenPoint>> {
    Ok(svc::token_activity(std::path::Path::new(
        &state.workspace.root,
    ))?)
}

/// 读运行记录；不给 `session_id` 就是跨会话的最近若干条。
#[tauri::command(rename_all = "snake_case")]
pub fn agent_runs_list(
    session_id: Option<String>,
    limit: Option<i64>,
    state: State<'_, AppState>,
) -> CommandResult<Vec<AgentRun>> {
    let _conn = db_lock_cmd(&state)?;
    Ok(svc::list_runs(
        std::path::Path::new(&state.workspace.root),
        session_id.as_deref(),
        limit,
    )?)
}
