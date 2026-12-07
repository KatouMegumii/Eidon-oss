//! Tauri commands for AI endpoints (P7 · 拓展: multiple endpoints).
//!
//! Thin: validate + delegate to `services::ai_endpoint`, DB locked only around
//! the sync call.

use crate::commands::global_db_lock_cmd;
use crate::commands::icons::{forget_icon, icon_of};
use crate::domain::ai_endpoint::{AiEndpoint, EndpointQuota, SaveAiEndpointRequest};
use crate::domain::ai_proxy::AiProxyRequest;
use crate::error::CommandResult;
use crate::services::ai_endpoint as svc;
use crate::services::ai_endpoint_probe::{EndpointModel, EndpointTestResult};
use crate::services::ai_proxy;
use crate::services::icons::IconTarget;
use crate::services::model_provider as providers;
use crate::state::AppState;
use tauri::State;

#[tauri::command(rename_all = "snake_case")]
pub fn ai_endpoints_list(state: State<'_, AppState>) -> CommandResult<Vec<AiEndpoint>> {
    let conn = global_db_lock_cmd(&state)?;
    let mut list = svc::list(&conn)?;
    for ep in &mut list {
        ep.icon = icon_of(&conn, &state, IconTarget::Endpoint, &ep.id);
    }
    Ok(list)
}

#[tauri::command(rename_all = "snake_case")]
pub fn ai_endpoint_save(
    request: SaveAiEndpointRequest,
    state: State<'_, AppState>,
) -> CommandResult<AiEndpoint> {
    let conn = global_db_lock_cmd(&state)?;
    let mut saved = svc::save(&conn, &request)?;
    saved.icon = icon_of(&conn, &state, IconTarget::Endpoint, &saved.id);
    Ok(saved)
}

/// 端点先取好、锁放掉，再进网络（不拿锁跨 await）。token 交给模型提供方或密钥存储（OS-04c）。
fn endpoint_of(state: &State<'_, AppState>, id: &str) -> CommandResult<AiEndpoint> {
    let conn = global_db_lock_cmd(state)?;
    Ok(svc::resolve(&conn, id)?)
}

/// 列某个端点提供的模型：提供方给就用它的，否则按协议拉 `/models`。
#[tauri::command(rename_all = "snake_case")]
pub async fn ai_endpoint_models(
    id: String,
    state: State<'_, AppState>,
) -> CommandResult<Vec<EndpointModel>> {
    let endpoint = endpoint_of(&state, &id)?;
    Ok(providers::models_for(&state.model_providers, &state.provider_ctx(), &endpoint).await?)
}

/// 端点的额度（只有模型提供方给得出；手填端点 = `null`）。
#[tauri::command(rename_all = "snake_case")]
pub async fn ai_endpoint_quota(
    id: String,
    state: State<'_, AppState>,
) -> CommandResult<Option<EndpointQuota>> {
    let endpoint = endpoint_of(&state, &id)?;
    Ok(providers::quota_for(&state.model_providers, &state.provider_ctx(), &endpoint).await?)
}

/// 对端点发一次带工具的真调用（设置页「测试」）。
#[tauri::command(rename_all = "snake_case")]
pub async fn ai_endpoint_test(
    id: String,
    model: String,
    state: State<'_, AppState>,
) -> CommandResult<EndpointTestResult> {
    let endpoint = endpoint_of(&state, &id)?;
    Ok(providers::test_for(
        &state.model_providers,
        &state.provider_ctx(),
        &endpoint,
        &model,
    )
    .await?)
}

/// Stream one agent LLM call through the backend's credential (P7).
///
/// The webview's agent loop (`pi-agent-core`) builds the request; we attach the
/// endpoint's token and stream the response back via `ai-proxy://event`. The path
/// is allowlisted and the host is ours — see `services::ai_proxy`.
/// token 由模型提供方给（快过期它自己先续）或从密钥存储读；DB 锁不跨 `.await`。
#[tauri::command(rename_all = "snake_case")]
pub async fn ai_proxy_stream(
    request: AiProxyRequest,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> CommandResult<()> {
    let session_id = request.session_id.clone();
    let endpoint = {
        let conn = global_db_lock_cmd(&state)?;
        let endpoint = svc::resolve(&conn, &request.endpoint_id)?;
        // 用过的端点排到前面（列表顺序）。
        let _ = svc::touch(&conn, &endpoint.id);
        endpoint
    };
    let token =
        providers::token_for(&state.model_providers, &state.provider_ctx(), &endpoint).await?;

    let cancel_rx = state.ai_proxy_registry.register(session_id.clone());
    let ctx = state.provider_ctx();
    let refresh = |status| {
        providers::refresh_after_rejection(&state.model_providers, &ctx, &endpoint, status)
    };
    let result = ai_proxy::proxy_stream(&app, request, &endpoint, token, refresh, cancel_rx).await;
    state.ai_proxy_registry.remove(&session_id);
    Ok(result?)
}

/// Cancel an in-flight `ai_proxy_stream` (the agent's abort path). Safe to call
/// when nothing is running.
#[tauri::command(rename_all = "snake_case")]
pub fn cancel_ai_proxy(session_id: String, state: State<'_, AppState>) -> CommandResult<bool> {
    Ok(state.ai_proxy_registry.cancel(&session_id))
}

#[tauri::command(rename_all = "snake_case")]
pub fn ai_endpoint_delete(id: String, state: State<'_, AppState>) -> CommandResult<bool> {
    let conn = global_db_lock_cmd(&state)?;
    let removed = svc::delete(&conn, &id)?;
    if removed {
        forget_icon(&state, IconTarget::Endpoint, &id);
    }
    Ok(removed)
}
