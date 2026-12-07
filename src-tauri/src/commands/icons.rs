//! 连接与端点的图标（S3）。图片由 Rust 弹原生对话框选：webview 拿不到、也指定不了本机路径。

use tauri::State;

use crate::commands::global_db_lock_cmd;
use crate::error::{AppError, CommandResult};
use crate::services::icons::{self, IconChoice, IconTarget, IconView, StagedImage};
use crate::state::AppState;

fn icons_dir(state: &State<'_, AppState>) -> std::path::PathBuf {
    state.app_dir.join("icons")
}

/// 读一项的图标（列表 / 保存之后填进 DTO）。读不出来只记日志，按自动处理。
pub fn icon_of(
    conn: &rusqlite::Connection,
    state: &State<'_, AppState>,
    target: IconTarget,
    id: &str,
) -> Option<IconView> {
    match icons::load(conn, &icons_dir(state), target, id) {
        Ok(v) => v,
        Err(e) => {
            tracing::warn!(error = %e, "reading icon failed");
            None
        }
    }
}

/// 删了连接 / 端点之后，它的图片一起删。
pub fn forget_icon(state: &State<'_, AppState>, target: IconTarget, id: &str) {
    icons::remove_files(&icons_dir(state), target, id);
}

/// 选一张图片当图标：弹对话框、按文件头校验、暂存。取消 = `None`。
#[tauri::command(rename_all = "snake_case")]
pub async fn icon_pick_image(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> CommandResult<Option<StagedImage>> {
    use tauri_plugin_dialog::DialogExt;

    let picked = app
        .dialog()
        .file()
        .add_filter("图片", &["png", "jpg", "jpeg", "webp"])
        .blocking_pick_file();
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|e| AppError::InvalidInput(format!("图片路径无法识别：{e}")))?;
    Ok(Some(icons::stage_image(&icons_dir(&state), &path)?))
}

/// 设一项的图标（自动 / 内置 / 首字母 / 暂存过的图片）。
#[tauri::command(rename_all = "snake_case")]
pub fn icon_set(
    target: IconTarget,
    id: String,
    choice: IconChoice,
    state: State<'_, AppState>,
) -> CommandResult<Option<IconView>> {
    let conn = global_db_lock_cmd(&state)?;
    Ok(icons::set(&conn, &icons_dir(&state), target, &id, &choice)?)
}
