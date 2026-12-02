use crate::error::CommandResult;
use crate::services::page_layout::{ImportedImage, PageLayout, PageLayoutService, SavePageLayout};
use crate::commands::db_lock_cmd;
use crate::state::AppState;
use serde::Deserialize;
use tauri::State;

#[derive(Debug, Deserialize)]
pub struct GetPageLayoutArgs {
    pub page_id: String,
}

#[derive(Debug, Deserialize)]
pub struct ReadPageAssetArgs {
    pub project_id: String,
    pub path: String,
}

/// Read one page's full layout (board settings + nodes).
#[tauri::command(rename_all = "snake_case")]
pub fn get_page_layout(
    args: GetPageLayoutArgs,
    state: State<'_, AppState>,
) -> CommandResult<PageLayout> {
    let conn = db_lock_cmd(&state)?;
    PageLayoutService::new(&conn, &state.projects_dir)
        .get(&args.page_id)
        .map_err(Into::into)
}

/// Save the whole layout of one page (nodes are replaced in a single transaction).
#[tauri::command(rename_all = "snake_case")]
pub fn save_page_layout(
    args: SavePageLayout,
    state: State<'_, AppState>,
) -> CommandResult<PageLayout> {
    let conn = db_lock_cmd(&state)?;
    PageLayoutService::new(&conn, &state.projects_dir)
        .save(args)
        .map_err(Into::into)
}

/// Pick a local image and copy it into the project's `assets/` dir;
/// returns the relative path (what the node stores) plus a displayable data URL.
#[tauri::command(rename_all = "snake_case")]
pub async fn import_page_image(
    app: tauri::AppHandle,
    args: GetPageLayoutArgs,
    state: State<'_, AppState>,
) -> CommandResult<Option<ImportedImage>> {
    use tauri_plugin_dialog::DialogExt;

    let picked = app
        .dialog()
        .file()
        .add_filter("Images", &["png", "jpg", "jpeg", "webp", "gif", "svg"])
        .blocking_pick_file();
    let Some(picked) = picked else {
        return Ok(None); // 用户取消：不是错误，也不是"导入成功"
    };
    let path = picked
        .into_path()
        .map_err(|e| crate::error::AppError::InvalidInput(format!("图片路径无法识别：{e}")))?;

    let conn = db_lock_cmd(&state)?;
    PageLayoutService::new(&conn, &state.projects_dir)
        .import_image(&args.page_id, &path)
        .map(Some)
        .map_err(Into::into)
}

/// Read a project-local image back as a data URL (paths are locked to `assets/`).
#[tauri::command(rename_all = "snake_case")]
pub fn read_page_asset(
    args: ReadPageAssetArgs,
    state: State<'_, AppState>,
) -> CommandResult<String> {
    let conn = db_lock_cmd(&state)?;
    PageLayoutService::new(&conn, &state.projects_dir)
        .read_asset(&args.project_id, &args.path)
        .map_err(Into::into)
}
