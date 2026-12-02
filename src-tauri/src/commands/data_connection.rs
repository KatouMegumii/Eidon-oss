//! 数据连接的 Tauri 命令（OS-04b）。薄：校验 + 交给 `services::data_connection`。
//!
//! 全局库只在同步的那几步里锁（取连接 + 密钥、存回续期的 token、记使用时间），网络期间不拿锁。

use tauri::{Emitter, State};

use crate::commands::global_db_lock_cmd;
use crate::domain::data_connection::{
    ConnectionTestResult, DataConnection, FetchProgress, FetchedResult, McpAuth, QueryTable,
    SaveDataConnectionRequest,
};
use crate::error::{AppError, CommandResult};
use crate::services::data_connection::{self as svc, query};
use crate::state::AppState;

pub const EVENT_FETCH_PROGRESS: &str = "data-connection://fetch-progress";

#[tauri::command(rename_all = "snake_case")]
pub fn data_connections_list(state: State<'_, AppState>) -> CommandResult<Vec<DataConnection>> {
    let conn = global_db_lock_cmd(&state)?;
    Ok(svc::list(&conn)?)
}

#[tauri::command(rename_all = "snake_case")]
pub fn data_connection_save(
    request: SaveDataConnectionRequest,
    state: State<'_, AppState>,
) -> CommandResult<DataConnection> {
    let conn = global_db_lock_cmd(&state)?;
    Ok(svc::save(&conn, &request)?)
}

#[tauri::command(rename_all = "snake_case")]
pub fn data_connection_delete(id: String, state: State<'_, AppState>) -> CommandResult<bool> {
    let conn = global_db_lock_cmd(&state)?;
    Ok(svc::delete(&conn, &id)?)
}

fn resolve(
    state: &State<'_, AppState>,
    id: &str,
) -> Result<(DataConnection, Option<String>), AppError> {
    let conn = crate::commands::global_db_lock(state)?;
    svc::resolve(&conn, id)
}

/// 网络之后：存回续期的 token（如有），记一次使用。失败只记日志，不让本次结果作废。
fn after_use(state: &State<'_, AppState>, id: &str, renewed: Option<String>) {
    if let Some(secret) = renewed {
        if let Err(e) = svc::store_secret(id, &secret) {
            tracing::warn!(error = %e, "storing renewed connection token failed");
        }
    }
    match crate::commands::global_db_lock(state) {
        Ok(conn) => {
            if let Err(e) = svc::touch(&conn, id) {
                tracing::warn!(error = %e, "touch data connection failed");
            }
        }
        Err(e) => tracing::warn!(error = %e, "touch data connection failed"),
    }
}

/// 测试连接。连不上不算命令失败：结果里 `ok = false` + 原因，界面照常显示。
#[tauri::command(rename_all = "snake_case")]
pub async fn data_connection_test(
    id: String,
    state: State<'_, AppState>,
) -> CommandResult<ConnectionTestResult> {
    let (conn, secret) = resolve(&state, &id)?;
    match query::test(&conn, secret.as_deref()).await {
        Ok(r) => {
            after_use(&state, &id, r.renewed);
            Ok(ConnectionTestResult {
                ok: true,
                message: r.value,
            })
        }
        Err(e) => Ok(ConnectionTestResult {
            ok: false,
            message: e.user_message(),
        }),
    }
}

/// MCP 的 OAuth：开浏览器授权，token 存进 Keychain。
#[tauri::command(rename_all = "snake_case")]
pub async fn data_connection_authorize(
    id: String,
    state: State<'_, AppState>,
) -> CommandResult<DataConnection> {
    let (conn, _) = resolve(&state, &id)?;
    let crate::domain::data_connection::ConnectionConfig::Mcp(cfg) = &conn.config else {
        return Err(AppError::InvalidInput("只有 MCP 连接需要授权".into()).into());
    };
    if cfg.auth != McpAuth::Oauth {
        return Err(AppError::InvalidInput("这条连接没有选 OAuth 认证".into()).into());
    }
    let secret = svc::mcp::authorize(cfg).await?;
    svc::store_secret(&id, &secret)?;
    let db = global_db_lock_cmd(&state)?;
    Ok(svc::get(&db, &id)?)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn data_connection_preview(
    id: String,
    sql: String,
    state: State<'_, AppState>,
) -> CommandResult<QueryTable> {
    let (conn, secret) = resolve(&state, &id)?;
    let r = query::preview(&conn, secret.as_deref(), &sql).await?;
    after_use(&state, &id, r.renewed);
    Ok(r.value)
}

/// 取完整结果落临时 CSV；进度走 `EVENT_FETCH_PROGRESS`，可用 `data_connection_cancel_fetch` 取消。
#[tauri::command(rename_all = "snake_case")]
pub async fn data_connection_fetch(
    id: String,
    sql: String,
    fetch_id: String,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> CommandResult<FetchedResult> {
    let (conn, secret) = resolve(&state, &id)?;
    let cancel_rx = state.fetch_registry.register(fetch_id.clone());
    let progress_id = fetch_id.clone();
    let progress_app = app.clone();
    let work = query::fetch(&conn, secret.as_deref(), &sql, &fetch_id, move |rows| {
        let _ = progress_app.emit(
            EVENT_FETCH_PROGRESS,
            FetchProgress {
                fetch_id: progress_id.clone(),
                rows,
            },
        );
    });
    // 取消 = 丢掉这个 future：驱动随之断开连接，服务端那边的查询跟着结束。
    let outcome = tokio::select! {
        r = work => r,
        _ = cancel_rx => {
            // 写了一半的文件不留。
            if let Ok(path) = query::fetch_path(&fetch_id) {
                let _ = std::fs::remove_file(path);
            }
            Err(AppError::InvalidInput("cancelled".into()))
        }
    };
    state.fetch_registry.remove(&fetch_id);
    let r = outcome?;
    after_use(&state, &id, r.renewed);
    Ok(r.value)
}

#[tauri::command(rename_all = "snake_case")]
pub fn data_connection_cancel_fetch(fetch_id: String, state: State<'_, AppState>) -> bool {
    state.fetch_registry.cancel(&fetch_id)
}
