//! 本机资料（OS-05）：侧栏与设置「账户」读它；只存全局库。

use crate::commands::global_db_lock_cmd;
use crate::domain::local_profile::LocalProfile;
use crate::error::CommandResult;
use crate::services::local_profile as svc;
use crate::state::AppState;
use tauri::State;

#[tauri::command(rename_all = "snake_case")]
pub fn local_profile_get(state: State<'_, AppState>) -> CommandResult<LocalProfile> {
    let conn = global_db_lock_cmd(&state)?;
    Ok(svc::get(&conn)?)
}

/// 空串 = 回到系统用户名。返回存下去的那份。
#[tauri::command(rename_all = "snake_case")]
pub fn local_profile_set(name: String, state: State<'_, AppState>) -> CommandResult<LocalProfile> {
    let conn = global_db_lock_cmd(&state)?;
    Ok(svc::set_name(&conn, &name)?)
}
