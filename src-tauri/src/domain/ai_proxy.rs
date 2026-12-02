//! 助手 LLM 代理流的 DTO（P7）：webview 里的 pi-ai 组好请求体，后端挂上凭据原样转发。

use serde::{Deserialize, Serialize};

/// Request for one streamed agent LLM call (P7).
///
/// The agent loop runs in the webview (`pi-agent-core`); this DTO carries the
/// request body `pi-ai` already serialized. The backend adds the Keychain
/// credential and streams the response back verbatim — it deliberately has **no
/// Anthropic semantics** and never inspects the body beyond "is it JSON".
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct AiProxyRequest {
    /// Client-generated id correlating streamed events with this call.
    pub session_id: String,
    /**
     * 用哪个端点（`ai_endpoints.id`）。
     *
     * **主机名仍然不来自 webview**：这里给的只是一个**已存库的端点 id**，
     * 真正的 base URL 由 Rust 从库里读。所以 webview 依然没法把凭证指向任意主机 ——
     * 能改端点的只有用户本人（在应用里配置）。
     */
    pub endpoint_id: String,
    /// Path relative to the backend's own endpoint. The **host is never taken
    /// from the webview** — the credential must not be aimable at another host.
    pub path: String,
    /// Raw JSON body, built by `pi-ai` in the webview.
    pub body: String,
}

/// A streamed proxy event emitted via `ai-proxy://event`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct AiProxyEvent {
    pub session_id: String,
    /// `head` (response status) | `chunk` (base64 bytes) | `done` | `error`.
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<u16>,
    /// Base64-encoded response bytes (`chunk` only).
    ///
    /// Base64 rather than text on purpose: an HTTP chunk boundary can fall in
    /// the middle of a multi-byte UTF-8 character, and decoding per chunk would
    /// corrupt it (CJK text makes that likely, not hypothetical).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}
