//! 数据连接的 Tauri 命令（OS-04b）。薄：校验 + 交给 `services::data_connection`。
//!
//! 全局库只在同步的那几步里锁（取连接 + 密钥、存回续期的 token、记使用时间），网络期间不拿锁。

use tauri::{Emitter, State};

use crate::commands::global_db_lock_cmd;
use crate::commands::icons::{forget_icon, icon_of};
use crate::domain::data_connection::{
    ConnectionConfig, ConnectionTestResult, DataConnection, FetchProgress, FetchedResult, HttpAuth,
    McpAuth, QueryTable, SaveDataConnectionRequest,
};
use crate::error::{AppError, CommandResult};
use crate::services::browser_session;
use crate::services::data_connection::{self as svc, query};
use crate::services::icons::IconTarget;
use crate::state::AppState;

pub const EVENT_FETCH_PROGRESS: &str = "data-connection://fetch-progress";

#[tauri::command(rename_all = "snake_case")]
pub fn data_connections_list(state: State<'_, AppState>) -> CommandResult<Vec<DataConnection>> {
    let conn = global_db_lock_cmd(&state)?;
    let mut list = svc::list(&conn)?;
    for c in &mut list {
        c.icon = icon_of(&conn, &state, IconTarget::Connection, &c.id);
    }
    Ok(list)
}

#[tauri::command(rename_all = "snake_case")]
pub fn data_connection_save(
    request: SaveDataConnectionRequest,
    state: State<'_, AppState>,
) -> CommandResult<DataConnection> {
    let conn = global_db_lock_cmd(&state)?;
    let mut saved = svc::save(&conn, &request)?;
    saved.icon = icon_of(&conn, &state, IconTarget::Connection, &saved.id);
    Ok(saved)
}

#[tauri::command(rename_all = "snake_case")]
pub fn data_connection_delete(
    id: String,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> CommandResult<bool> {
    let conn = global_db_lock_cmd(&state)?;
    let browser = match svc::get(&conn, &id).map(|c| c.config) {
        Ok(ConnectionConfig::Http(c)) if c.auth == HttpAuth::Browser => Some(c.base_url),
        _ => None,
    };
    let removed = svc::delete(&conn, &id)?;
    if removed {
        forget_icon(&state, IconTarget::Connection, &id);
        // 浏览器登录的会话与它的 Cookie 存储一起清掉（要建隐藏窗口，放到后台做）
        if let Some(base) = browser {
            tauri::async_runtime::spawn(async move {
                browser_session::forget(&app, &id, Some(&base)).await;
            });
        }
    }
    Ok(removed)
}

/// 浏览器登录的那条 HTTP API 配置（别的连接报错）。
fn browser_config(
    conn: &DataConnection,
) -> Result<crate::domain::data_connection::HttpConfig, AppError> {
    match &conn.config {
        ConnectionConfig::Http(c) if c.auth == HttpAuth::Browser => Ok(c.clone()),
        _ => Err(AppError::InvalidInput("这条连接没有选浏览器登录".into())),
    }
}

fn reload(state: &State<'_, AppState>, id: &str) -> Result<DataConnection, AppError> {
    let db = crate::commands::global_db_lock(state)?;
    let mut updated = svc::get(&db, id)?;
    updated.icon = icon_of(&db, state, IconTarget::Connection, id);
    Ok(updated)
}

/// 浏览器登录：开登录窗口，等用户登完（或关窗取消、5 分钟超时）。会话只在内存里。
#[tauri::command(rename_all = "snake_case")]
pub async fn data_connection_login(
    id: String,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> CommandResult<DataConnection> {
    let conn = {
        let db = global_db_lock_cmd(&state)?;
        svc::get(&db, &id)?
    };
    let cfg = browser_config(&conn)?;
    browser_session::login(&app, &id, &cfg).await?;
    Ok(reload(&state, &id)?)
}

/// 取消正在进行的登录（关掉登录窗口）。
#[tauri::command(rename_all = "snake_case")]
pub fn data_connection_login_cancel(id: String, app: tauri::AppHandle) -> bool {
    browser_session::cancel_login(&app, &id)
}

/// 断开浏览器登录：丢掉会话，清掉这条连接的 Cookie 存储。
#[tauri::command(rename_all = "snake_case")]
pub async fn data_connection_logout(
    id: String,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> CommandResult<DataConnection> {
    let conn = {
        let db = global_db_lock_cmd(&state)?;
        svc::get(&db, &id)?
    };
    let cfg = browser_config(&conn)?;
    browser_session::forget(&app, &id, Some(&cfg.base_url)).await;
    Ok(reload(&state, &id)?)
}

/// 启动时：登录过的浏览器登录连接在后台静默恢复会话（隐藏窗口读回 Cookie）。
pub fn restore_browser_sessions(app: tauri::AppHandle, state: &AppState) {
    let list = match state.global_db.lock() {
        Ok(db) => svc::list(&db).unwrap_or_default(),
        Err(_) => return,
    };
    let targets: Vec<_> = list
        .into_iter()
        .filter_map(|c| match c.config {
            ConnectionConfig::Http(cfg) if cfg.auth == HttpAuth::Browser => Some((c.id, cfg)),
            _ => None,
        })
        .collect();
    if targets.is_empty() {
        return;
    }
    tauri::async_runtime::spawn(async move {
        browser_session::restore(&app, targets).await;
    });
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

/// MCP / HTTP API 的 OAuth：开浏览器授权，token 存进 Keychain。
#[tauri::command(rename_all = "snake_case")]
pub async fn data_connection_authorize(
    id: String,
    state: State<'_, AppState>,
) -> CommandResult<DataConnection> {
    let (conn, _) = resolve(&state, &id)?;
    let not_oauth = || AppError::InvalidInput("这条连接没有选 OAuth 认证".into());
    let secret = match &conn.config {
        ConnectionConfig::Mcp(cfg) if cfg.auth == McpAuth::Oauth => {
            svc::mcp::authorize(cfg).await?
        }
        ConnectionConfig::Http(cfg) if cfg.auth == HttpAuth::Oauth => {
            let oauth = cfg.oauth.as_ref().ok_or_else(not_oauth)?;
            svc::mcp::authorize_oauth(oauth, &cfg.base_url).await?
        }
        ConnectionConfig::Mcp(_) | ConnectionConfig::Http(_) => return Err(not_oauth().into()),
        _ => return Err(AppError::InvalidInput("只有 MCP / HTTP API 连接需要授权".into()).into()),
    };
    svc::store_secret(&id, &secret)?;
    let db = global_db_lock_cmd(&state)?;
    let mut updated = svc::get(&db, &id)?;
    updated.icon = icon_of(&db, &state, IconTarget::Connection, &id);
    Ok(updated)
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
