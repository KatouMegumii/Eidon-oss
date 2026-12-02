//! Minimal authenticated streaming proxy for the agent's LLM calls (P7).
//!
//! The agent loop runs in the webview (`pi-agent-core`): it builds the Anthropic
//! request, drives the tool loop, and renders the UI. The bearer token, however,
//! lives in the OS Keychain and must never enter the webview. So the webview
//! hands us a **path + body**, and we attach the credential and stream the
//! response bytes back.
//!
//! This module deliberately carries **no Anthropic semantics**. It does not
//! parse SSE, aggregate tool calls, or know what a message is — `pi-ai` already
//! does all of that on the other side. Keeping the backend dumb is what makes
//! the security boundary small: there is exactly one thing to get right, and it
//! is "do not let the webview aim our credential at an arbitrary host".

use crate::domain::ai_endpoint::EndpointProtocol;
use crate::domain::ai_proxy::{AiProxyEvent, AiProxyRequest};
use crate::error::AppError;
use crate::services::cancel_registry::http_download_client;
use base64::Engine;
use futures_util::StreamExt;
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;

/// Streamed-proxy event channel (one channel, four kinds — see `AiProxyEvent`).
pub const AI_PROXY_EVENT: &str = "ai-proxy://event";

/// The only paths the webview may reach, **per protocol**.
///
/// The credential is attached by us, so an unconstrained path would let a
/// compromised (or merely buggy) webview spend our token against any endpoint on
/// the host — the classic SSRF/credential-exfiltration shape. Allowlist, not
/// sanitize.
///
/// OpenAI-compatible base URLs conventionally **include** the version segment
/// (`https://api.openai.com/v1`, `http://localhost:11434/v1`), and the SDK then
/// asks for `/chat/completions`. Anthropic base URLs don't (`https://api.anthropic.com`)
/// and the SDK asks for `/v1/messages`.
fn allowed_paths(protocol: EndpointProtocol) -> &'static [&'static str] {
    match protocol {
        EndpointProtocol::Anthropic => &["/v1/messages"],
        EndpointProtocol::Openai => &["/chat/completions"],
    }
}

/// Anthropic's own API wants `x-api-key` + a version header; gateways in front of
/// Anthropic-shaped models mostly want Bearer. Sending both is harmless (a server
/// ignores the header it doesn't use) and covers both. See [`with_auth`].
pub const ANTHROPIC_VERSION: &str = "2023-06-01";

/// Attach the credential the way the endpoint's protocol expects. `None` token =
/// no auth header at all (local servers), not an empty Bearer.
pub fn with_auth(
    builder: reqwest::RequestBuilder,
    protocol: EndpointProtocol,
    token: Option<&str>,
) -> reqwest::RequestBuilder {
    let builder = match protocol {
        EndpointProtocol::Anthropic => builder.header("anthropic-version", ANTHROPIC_VERSION),
        EndpointProtocol::Openai => builder,
    };
    let Some(token) = token else {
        return builder;
    };
    match protocol {
        EndpointProtocol::Anthropic => builder.header("x-api-key", token).bearer_auth(token),
        EndpointProtocol::Openai => builder.bearer_auth(token),
    }
}

/// Upper bound on a request body. A transcript with tool results is small; this
/// only stops a runaway webview from pushing unbounded payloads through our
/// credential.
const MAX_BODY_BYTES: usize = 8 * 1024 * 1024;

/// Resolve a webview-supplied path against **the stored endpoint's** base URL.
///
/// Rejects anything that is not an allowlisted absolute path, so the webview
/// cannot smuggle in a different host (`http://evil/...`), a scheme-relative URL
/// (`//evil/...`), or a traversal segment. The host comes from the database row
/// the caller selected — never from the request body.
pub fn resolve_url(
    base_url: &str,
    protocol: EndpointProtocol,
    path: &str,
) -> Result<String, AppError> {
    let path = path.trim();
    let rejected = || AppError::InvalidInput(format!("不允许的路径：{path}"));
    if !path.starts_with('/') || path.starts_with("//") || path.contains("..") || path.contains(':')
    {
        return Err(rejected());
    }
    if !allowed_paths(protocol).contains(&path) {
        return Err(rejected());
    }
    Ok(format!("{}{path}", base_url.trim_end_matches('/')))
}

/// Reject an oversized or non-JSON body before it is sent with our credential.
pub fn validate_body(body: &str) -> Result<(), AppError> {
    if body.len() > MAX_BODY_BYTES {
        return Err(AppError::InvalidInput(format!(
            "请求体过大（{} 字节）",
            body.len()
        )));
    }
    serde_json::from_str::<serde_json::Value>(body)
        .map_err(|_| AppError::InvalidInput("请求体不是合法 JSON".into()))?;
    Ok(())
}

fn emit(app: &AppHandle, event: AiProxyEvent) {
    let _ = app.emit(AI_PROXY_EVENT, event);
}

fn event(session_id: &str, kind: &str) -> AiProxyEvent {
    AiProxyEvent {
        session_id: session_id.to_string(),
        kind: kind.to_string(),
        status: None,
        data: None,
        message: None,
    }
}

/// Forward one request and stream the response back through `emit`.
///
/// Split out from [`proxy_stream`] so the pass-through contract (status, byte
/// fidelity, cancellation) is testable without a Tauri app handle.
///
/// Non-2xx responses are forwarded as-is (status in `head`, body as `chunk`s)
/// rather than turned into an error: the SDK on the other side is the component
/// that knows how to read a provider error body.
pub async fn forward<F>(
    client: &reqwest::Client,
    url: &str,
    auth: (EndpointProtocol, Option<&str>),
    body: String,
    session_id: &str,
    cancel_rx: oneshot::Receiver<()>,
    emit: F,
) -> Result<(), AppError>
where
    F: Fn(AiProxyEvent),
{
    let resp = send(client, url, auth, &body).await?;
    pump(resp, session_id, cancel_rx, emit).await
}

/// 发出请求，拿到响应头为止（还没开始读流）。
async fn send(
    client: &reqwest::Client,
    url: &str,
    (protocol, token): (EndpointProtocol, Option<&str>),
    body: &str,
) -> Result<reqwest::Response, AppError> {
    with_auth(client.post(url), protocol, token)
        .header("content-type", "application/json")
        .header("accept", "text/event-stream")
        .body(body.to_string())
        .send()
        .await
        // No URL in the message: it carries the internal host, and this string
        // reaches the frontend (and, on a bad day, a log).
        .map_err(|e| AppError::Internal(format!("请求模型失败：{e}")))
}

/// 把响应原样转成 `head` / `chunk` / `done` 事件。
async fn pump<F>(
    resp: reqwest::Response,
    session_id: &str,
    mut cancel_rx: oneshot::Receiver<()>,
    emit: F,
) -> Result<(), AppError>
where
    F: Fn(AiProxyEvent),
{
    let mut head = event(session_id, "head");
    head.status = Some(resp.status().as_u16());
    emit(head);

    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        if cancel_rx.try_recv().is_ok() {
            emit(event(session_id, "done"));
            return Ok(());
        }
        let chunk = chunk.map_err(|e| AppError::Internal(format!("读取响应流失败：{e}")))?;
        let mut ev = event(session_id, "chunk");
        ev.data = Some(base64::engine::general_purpose::STANDARD.encode(&chunk));
        emit(ev);
    }

    emit(event(session_id, "done"));
    Ok(())
}

/// Validate, authenticate, and stream one agent LLM call.
///
/// NETWORK ONLY (no DB guard held across `.await`). 服务端回 401 时先调 `refresh`
/// （模型提供方强制换一个 token）再发一次 —— 这一程还没往前端发过任何事件，重发对它是透明的。
pub async fn proxy_stream<R, Fut>(
    app: &AppHandle,
    req: AiProxyRequest,
    endpoint: &crate::domain::ai_endpoint::AiEndpoint,
    token: Option<String>,
    refresh: R,
    cancel_rx: oneshot::Receiver<()>,
) -> Result<(), AppError>
where
    R: FnOnce(reqwest::StatusCode) -> Fut,
    Fut: std::future::Future<Output = Result<Option<String>, AppError>>,
{
    let url = resolve_url(&endpoint.base_url, endpoint.protocol, &req.path)?;
    validate_body(&req.body)?;

    let client = http_download_client().await?;
    let session_id = req.session_id.clone();
    let result = async {
        let mut resp = send(
            &client,
            &url,
            (endpoint.protocol, token.as_deref()),
            &req.body,
        )
        .await?;
        if let Some(fresh) = refresh(resp.status()).await? {
            resp = send(&client, &url, (endpoint.protocol, Some(&fresh)), &req.body).await?;
        }
        pump(resp, &session_id, cancel_rx, |ev| emit(app, ev)).await
    }
    .await;

    if let Err(err) = &result {
        let mut ev = event(&session_id, "error");
        ev.message = Some(err.to_string());
        emit(app, ev);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    const BASE: &str = "https://api.example.com/coding-plan";

    const A: EndpointProtocol = EndpointProtocol::Anthropic;
    const O: EndpointProtocol = EndpointProtocol::Openai;

    #[test]
    fn resolve_url_accepts_only_allowlisted_paths() {
        assert!(resolve_url(BASE, A, "/v1/messages").is_ok());
        assert!(resolve_url(BASE, A, "  /v1/messages  ").is_ok());

        // Everything else must be refused: other paths, other hosts, schemes,
        // scheme-relative URLs, and traversal.
        for bad in [
            "/v1/models",
            "/",
            "v1/messages",
            "//evil.example/v1/messages",
            "http://evil.example/v1/messages",
            "https://evil.example/v1/messages",
            "/v1/../v1/messages",
            "/v1/messages/../../../../etc/passwd",
            "",
        ] {
            assert!(resolve_url(BASE, A, bad).is_err(), "should reject {bad:?}");
        }
    }

    /// 每种协议只放行自己的那一条路径：OpenAI 端点不能被当成 Anthropic 去打，反之亦然。
    #[test]
    fn allowlist_is_per_protocol() {
        assert_eq!(
            resolve_url("http://localhost:11434/v1", O, "/chat/completions").unwrap(),
            "http://localhost:11434/v1/chat/completions"
        );
        assert!(resolve_url("http://localhost:11434/v1", O, "/v1/messages").is_err());
        assert!(resolve_url("http://localhost:11434/v1", O, "/models").is_err());
        assert!(resolve_url("http://localhost:11434/v1", O, "/embeddings").is_err());
        assert!(resolve_url(BASE, A, "/chat/completions").is_err());
    }

    fn headers_of(protocol: EndpointProtocol, token: Option<&str>) -> reqwest::header::HeaderMap {
        with_auth(
            reqwest::Client::new().post("http://x.test/"),
            protocol,
            token,
        )
        .build()
        .unwrap()
        .headers()
        .clone()
    }

    #[test]
    fn auth_headers_follow_the_protocol() {
        let a = headers_of(A, Some("k"));
        assert_eq!(a["x-api-key"], "k");
        assert_eq!(a["authorization"], "Bearer k");
        assert_eq!(a["anthropic-version"], ANTHROPIC_VERSION);

        let o = headers_of(O, Some("k"));
        assert_eq!(o["authorization"], "Bearer k");
        assert!(o.get("x-api-key").is_none());
        assert!(o.get("anthropic-version").is_none());
    }

    /// 本地服务不要 key：不带 token 时**一个鉴权头都不发**，而不是发个空的 Bearer。
    #[test]
    fn no_token_means_no_auth_header() {
        for p in [A, O] {
            let h = headers_of(p, None);
            assert!(h.get("authorization").is_none());
            assert!(h.get("x-api-key").is_none());
        }
    }

    #[test]
    fn resolve_url_uses_the_stored_endpoint_and_never_the_request() {
        let url = resolve_url(BASE, A, "/v1/messages").unwrap();
        assert_eq!(url, "https://api.example.com/coding-plan/v1/messages");
        // 端点自己带没带尾斜杠都得拼对（多一个斜杠会变成 `//v1/messages`）
        assert_eq!(
            resolve_url("https://api.example.com/", A, "/v1/messages").unwrap(),
            "https://api.example.com/v1/messages"
        );
    }

    #[test]
    fn validate_body_rejects_non_json() {
        assert!(validate_body(r#"{"model":"m","messages":[]}"#).is_ok());
        assert!(validate_body("model=m").is_err());
        assert!(validate_body("").is_err());
    }

    #[test]
    fn validate_body_rejects_oversized() {
        let huge = format!(r#"{{"x":"{}"}}"#, "a".repeat(MAX_BODY_BYTES));
        assert!(validate_body(&huge).is_err());
    }

    /// Spin a one-shot HTTP server that answers with `payload` split into
    /// `writes` pieces, and return its URL.
    async fn spawn_server(payload: Vec<u8>, writes: usize) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            // Drain the request head + body (we do not assert on it here).
            let mut buf = vec![0u8; 8192];
            let _ = sock.read(&mut buf).await;
            sock.write_all(
                b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n",
            )
            .await
            .unwrap();
            let step = payload.len().div_ceil(writes.max(1));
            for piece in payload.chunks(step.max(1)) {
                sock.write_all(piece).await.unwrap();
                sock.flush().await.unwrap();
                tokio::time::sleep(std::time::Duration::from_millis(5)).await;
            }
            let _ = sock.shutdown().await;
        });
        format!("http://{addr}/v1/messages")
    }

    /// The pass-through contract: one `head` carrying the real status, the body
    /// split across `chunk`s, then `done` — and the decoded bytes must equal the
    /// server's payload **exactly**, even when a chunk boundary falls inside a
    /// multi-byte character.
    #[tokio::test]
    async fn forward_streams_status_chunks_and_done() {
        // CJK on purpose: splitting this payload mid-character is the case that
        // per-chunk UTF-8 decoding would corrupt.
        let payload = "event: content_block_delta\ndata: {\"text\":\"数据集字段\"}\n\n"
            .as_bytes()
            .to_vec();
        let url = spawn_server(payload.clone(), 7).await;

        let events: Arc<Mutex<Vec<AiProxyEvent>>> = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&events);
        let (_tx, rx) = oneshot::channel();

        forward(
            &reqwest::Client::new(),
            &url,
            (A, Some("test-token")),
            "{}".to_string(),
            "s1",
            rx,
            move |ev| sink.lock().unwrap().push(ev),
        )
        .await
        .unwrap();

        let events = events.lock().unwrap().clone();
        assert_eq!(events[0].kind, "head");
        assert_eq!(events[0].status, Some(200));
        assert_eq!(events.last().unwrap().kind, "done");
        assert!(events.iter().all(|e| e.session_id == "s1"));

        let mut decoded = Vec::new();
        for ev in events.iter().filter(|e| e.kind == "chunk") {
            decoded.extend(
                base64::engine::general_purpose::STANDARD
                    .decode(ev.data.as_ref().unwrap())
                    .unwrap(),
            );
        }
        assert_eq!(decoded, payload, "streamed bytes must survive verbatim");
    }

    /// A non-2xx response is forwarded, not converted into an error: the SDK on
    /// the webview side is what knows how to read a provider error body.
    #[tokio::test]
    async fn forward_passes_non_2xx_status_through() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut buf = vec![0u8; 8192];
            let _ = sock.read(&mut buf).await;
            sock.write_all(
                b"HTTP/1.1 401 Unauthorized\r\ncontent-type: application/json\r\nconnection: close\r\n\r\n{\"error\":\"nope\"}",
            )
            .await
            .unwrap();
            let _ = sock.shutdown().await;
        });

        let events: Arc<Mutex<Vec<AiProxyEvent>>> = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&events);
        let (_tx, rx) = oneshot::channel();
        forward(
            &reqwest::Client::new(),
            &format!("http://{addr}/v1/messages"),
            (A, Some("t")),
            "{}".to_string(),
            "s2",
            rx,
            move |ev| sink.lock().unwrap().push(ev),
        )
        .await
        .unwrap();

        let events = events.lock().unwrap().clone();
        assert_eq!(events[0].status, Some(401));
        let body: String = events
            .iter()
            .filter(|e| e.kind == "chunk")
            .map(|e| {
                String::from_utf8(
                    base64::engine::general_purpose::STANDARD
                        .decode(e.data.as_ref().unwrap())
                        .unwrap(),
                )
                .unwrap()
            })
            .collect();
        assert!(body.contains("nope"));
    }

    /// Cancelling stops the stream early and still closes it with `done`, so the
    /// webview's reader is never left hanging.
    #[tokio::test]
    async fn forward_stops_on_cancel() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut buf = vec![0u8; 8192];
            let _ = sock.read(&mut buf).await;
            sock.write_all(b"HTTP/1.1 200 OK\r\nconnection: close\r\n\r\n")
                .await
                .unwrap();
            // Keep the body open so the reader blocks until we cancel.
            for _ in 0..200 {
                if sock.write_all(b"data: x\n\n").await.is_err() {
                    break;
                }
                let _ = sock.flush().await;
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
        });

        let events: Arc<Mutex<Vec<AiProxyEvent>>> = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&events);
        let (tx, rx) = oneshot::channel();
        // Cancel almost immediately; the server keeps producing.
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(30)).await;
            let _ = tx.send(());
        });

        forward(
            &reqwest::Client::new(),
            &format!("http://{addr}/v1/messages"),
            (A, Some("t")),
            "{}".to_string(),
            "s3",
            rx,
            move |ev| sink.lock().unwrap().push(ev),
        )
        .await
        .unwrap();

        let events = events.lock().unwrap().clone();
        assert_eq!(events.last().unwrap().kind, "done");
        // It must not have drained the whole 200-write stream.
        assert!(
            events.len() < 50,
            "cancel should stop early, got {}",
            events.len()
        );
    }
}
