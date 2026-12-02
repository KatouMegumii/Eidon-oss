//! 会话目标（P1 · 跨轮长期目标）。
//!
//! 单独一条命令：一轮跑完的整份 `save` 不该顺手改目标 ——
//! 改目标只从输入卡「+ → 目标」这一条路来。
use crate::commands::db_lock_cmd;
use crate::error::CommandResult;
use crate::services::agent_session as svc;
use crate::state::AppState;
use tauri::State;

/// `goal = null` / 空串 = 清掉。返回 `false` = 会话不在了。
#[tauri::command(rename_all = "snake_case")]
pub fn agent_session_set_goal(
    session_id: String,
    goal: Option<String>,
    state: State<'_, AppState>,
) -> CommandResult<bool> {
    let _conn = db_lock_cmd(&state)?;
    Ok(svc::set_goal(
        std::path::Path::new(&state.workspace.root),
        &session_id,
        goal.as_deref(),
    )?)
}
