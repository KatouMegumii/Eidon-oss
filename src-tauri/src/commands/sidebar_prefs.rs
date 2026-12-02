//! 侧栏偏好（手动排序 / 折叠 / 置顶）的读写命令（用户 2026-11-06）。
//!
//! 训练：读一次（侧栏挂载时），之后每次改动整份写回 —— 三个列表规模都很小，
//! 不给每个字段单开一条命令（那样"顺序 + 折叠"两处并发改就会互相盖掉）。
//!
//! **落在工作区库**（不是应用级库）：偏好里存的是项目 / 会话 id，换工作区之后
//! 那些 id 一个都对不上 —— 它本来就属于"这个工作区的视图状态"。

use crate::commands::db_lock_cmd;
use crate::domain::sidebar_prefs::SidebarPrefs;
use crate::error::CommandResult;
use crate::services::sidebar_prefs as svc;
use crate::state::AppState;
use tauri::State;

#[tauri::command(rename_all = "snake_case")]
pub fn sidebar_prefs_get(state: State<'_, AppState>) -> CommandResult<SidebarPrefs> {
    let conn = db_lock_cmd(&state)?;
    Ok(svc::get(&conn)?)
}

/// 返回**实际存下去的那份**（去重 / 截断之后），前端拿它当权威。
#[tauri::command(rename_all = "snake_case")]
pub fn sidebar_prefs_set(
    prefs: SidebarPrefs,
    state: State<'_, AppState>,
) -> CommandResult<SidebarPrefs> {
    let conn = db_lock_cmd(&state)?;
    Ok(svc::set(&conn, prefs)?)
}
