//! OAuth 2.1 授权码 + PKCE（内核，OS-04b）：MCP 服务常用的那一套。
//!
//! - **动态注册**（RFC 7591）：没有 client_id 时向 `register_url` 注册一个公共客户端。
//! - **授权**：开系统浏览器，本机 `127.0.0.1` 上起一个一次性回调，校验 `state` 后取 `code`。
//! - **换 token / 续期**：`token_url` 上的 `authorization_code` 与 `refresh_token` 两种 grant。
//!
//! 只做协议，不存东西：token 落哪儿（Keychain 的哪个账号）由调用方决定。
//! 随机数走操作系统的 CSPRNG（`uuid` v4 底下的 `getrandom`），不是时间种子。

use std::time::Duration;

use base64::Engine;
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use crate::error::{redact_body, AppError};

/// 等用户在浏览器里点完授权的上限。
pub const LOGIN_TIMEOUT_SECS: u64 = 300;

/// `n` 个来自操作系统 CSPRNG 的字节。
pub fn secure_random_bytes(n: usize) -> Vec<u8> {
    let mut out = Vec::with_capacity(n + 16);
    while out.len() < n {
        out.extend_from_slice(uuid::Uuid::new_v4().as_bytes());
    }
    out.truncate(n);
    out
}

pub fn base64url(data: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(data)
}

/// 用系统默认浏览器打开授权页（只接受 http(s) 地址）。
pub fn open_in_browser(url: &str) {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        tracing::warn!("refusing to open a non-http url in the browser");
        return;
    }
    let (cmd, args) = if cfg!(target_os = "macos") {
        ("open", vec![url.to_string()])
    } else if cfg!(target_os = "windows") {
        (
            "rundll32.exe",
            vec!["url.dll,FileProtocolHandler".to_string(), url.to_string()],
        )
    } else {
        ("xdg-open", vec![url.to_string()])
    };
    if let Err(e) = std::process::Command::new(cmd).args(&args).spawn() {
        tracing::warn!("open browser failed: {}", e);
    }
}

/// `(verifier, S256 challenge)`。
pub fn pkce_pair() -> (String, String) {
    let verifier = base64url(&secure_random_bytes(64));
    let challenge = base64url(&Sha256::digest(verifier.as_bytes()));
    (verifier, challenge)
}

pub fn random_state() -> String {
    base64url(&secure_random_bytes(32))
}

/// token 端点回来的东西（只取用得到的字段）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TokenSet {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_in: Option<u64>,
    pub refresh_expires_in: Option<u64>,
}

fn parse_token_response(text: &str) -> Result<TokenSet, AppError> {
    let json: serde_json::Value = serde_json::from_str(text)
        .map_err(|e| AppError::Internal(format!("token 响应解析失败：{e}")))?;
    let access_token = json["access_token"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::InvalidInput("token 响应缺少 access_token".into()))?
        .to_string();
    Ok(TokenSet {
        access_token,
        refresh_token: json["refresh_token"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(String::from),
        expires_in: json["expires_in"].as_u64(),
        refresh_expires_in: json["refresh_token_expires_in"].as_u64(),
    })
}

async fn post_form(
    client: &reqwest::Client,
    url: &str,
    form: &[(&str, &str)],
    what: &str,
) -> Result<String, AppError> {
    let resp = client
        .post(url)
        .form(form)
        .send()
        .await
        .map_err(|e| AppError::Internal(format!("{what}失败：{e}")))?;
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(AppError::Internal(format!(
            "POST {url} -> {status}: {}",
            redact_body(&text)
        )));
    }
    Ok(text)
}

/// 动态注册一个公共客户端（无密钥，`token_endpoint_auth_method = none`），返回 client_id。
pub async fn register_client(
    client: &reqwest::Client,
    register_url: &str,
    redirect_uri: &str,
) -> Result<String, AppError> {
    let body = serde_json::json!({
        "client_name": "Eidon",
        "client_uri": "http://localhost",
        "redirect_uris": [redirect_uri],
        "grant_types": ["authorization_code", "refresh_token"],
        "response_types": ["code"],
        "token_endpoint_auth_method": "none",
    });
    let resp = client
        .post(register_url)
        .json(&body)
        .send()
        .await
        .map_err(|e| AppError::Internal(format!("注册 OAuth 客户端失败：{e}")))?;
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(AppError::Internal(format!(
            "POST {register_url} -> {status}: {}",
            redact_body(&text)
        )));
    }
    let json: serde_json::Value = serde_json::from_str(&text)
        .map_err(|e| AppError::Internal(format!("注册响应解析失败：{e}")))?;
    json["client_id"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(String::from)
        .ok_or_else(|| AppError::Internal("注册响应缺少 client_id".into()))
}

/// 本机回调的位置。只绑 `127.0.0.1`。
#[derive(Debug, Clone, Copy)]
pub struct Callback<'a> {
    pub port: u16,
    pub path: &'a str,
    /// 浏览器回调页上显示的服务名（例如「MCP 连接」）。
    pub title: &'a str,
}

impl Callback<'_> {
    pub fn redirect_uri(&self) -> String {
        format!("http://127.0.0.1:{}{}", self.port, self.path)
    }
}

fn callback_page(title: &str, message: &str) -> String {
    let body = format!(
        "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"UTF-8\"/><title>{title} 授权</title></head><body style=\"font-family:system-ui;padding:48px;text-align:center\"><h2>{message}</h2></body></html>"
    );
    format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    )
}

/// 从回调请求行里取出 `code`（校验 `state`）。纯函数，单测用。
pub fn code_from_callback_query(
    query: &str,
    expected_state: &str,
    title: &str,
) -> Result<String, AppError> {
    let mut code = None;
    let mut state = None;
    let mut err = None;
    for (k, v) in url::form_urlencoded::parse(query.as_bytes()) {
        match k.as_ref() {
            "code" => code = Some(v.into_owned()),
            "state" => state = Some(v.into_owned()),
            "error" => err = Some(v.into_owned()),
            _ => {}
        }
    }
    if let Some(e) = err {
        return Err(AppError::InvalidInput(format!("{title} 授权失败：{e}")));
    }
    if state.as_deref() != Some(expected_state) {
        return Err(AppError::InvalidInput(format!(
            "{title} OAuth state 校验失败"
        )));
    }
    code.ok_or_else(|| AppError::InvalidInput(format!("{title} 回调缺少 code")))
}

/// 等浏览器回调，返回 authorization code。别的路径一律 404。
pub async fn wait_for_callback(cb: Callback<'_>, expected_state: &str) -> Result<String, AppError> {
    let listener = TcpListener::bind(("127.0.0.1", cb.port))
        .await
        .map_err(|e| {
            AppError::Internal(format!("{} 回调端口 {} 启动失败：{e}", cb.title, cb.port))
        })?;
    loop {
        let (mut sock, _) = listener
            .accept()
            .await
            .map_err(|e| AppError::Internal(format!("accept failed: {e}")))?;
        let mut buf = vec![0u8; 8192];
        let n = sock
            .read(&mut buf)
            .await
            .map_err(|e| AppError::Internal(format!("read failed: {e}")))?;
        let req = String::from_utf8_lossy(&buf[..n]).to_string();
        let path = req
            .lines()
            .next()
            .unwrap_or("")
            .split_whitespace()
            .nth(1)
            .unwrap_or("")
            .to_string();
        if path.split('?').next() == Some(cb.path) {
            let query = path.split('?').nth(1).unwrap_or("");
            let result = code_from_callback_query(query, expected_state, cb.title);
            let message = match &result {
                Ok(_) => format!("{} 授权成功，可以关闭此页面并返回应用", cb.title),
                Err(_) => format!("{} 授权失败，请回到应用重试", cb.title),
            };
            let _ = sock
                .write_all(callback_page(cb.title, &message).as_bytes())
                .await;
            return result;
        }
        let resp = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        let _ = sock.write_all(resp.as_bytes()).await;
    }
}

/// 授权请求的参数（`resource` 是 RFC 8707 的资源指示：MCP 服务要它）。
pub struct AuthorizeRequest<'a> {
    pub authorize_url: &'a str,
    pub token_url: &'a str,
    pub client_id: &'a str,
    pub scope: Option<&'a str>,
    pub resource: Option<&'a str>,
}

/// 开浏览器走一遍授权码 + PKCE，换回 token。
pub async fn authorize_and_exchange(
    client: &reqwest::Client,
    req: &AuthorizeRequest<'_>,
    cb: Callback<'_>,
    open_browser: impl Fn(&str),
) -> Result<TokenSet, AppError> {
    let (verifier, challenge) = pkce_pair();
    let state = random_state();
    let redirect = cb.redirect_uri();
    let mut auth =
        url::Url::parse(req.authorize_url).map_err(|e| AppError::InvalidInput(e.to_string()))?;
    {
        let mut q = auth.query_pairs_mut();
        q.append_pair("response_type", "code")
            .append_pair("client_id", req.client_id)
            .append_pair("redirect_uri", &redirect)
            .append_pair("state", &state)
            .append_pair("code_challenge", &challenge)
            .append_pair("code_challenge_method", "S256");
        if let Some(scope) = req.scope.filter(|s| !s.is_empty()) {
            q.append_pair("scope", scope);
        }
        if let Some(resource) = req.resource.filter(|s| !s.is_empty()) {
            q.append_pair("resource", resource);
        }
    }
    open_browser(auth.as_str());
    let code = tokio::time::timeout(
        Duration::from_secs(LOGIN_TIMEOUT_SECS),
        wait_for_callback(cb, &state),
    )
    .await
    .map_err(|_| {
        AppError::InvalidInput(format!(
            "等待 {} 授权超时（{LOGIN_TIMEOUT_SECS} 秒），请重试",
            cb.title
        ))
    })??;
    let form = [
        ("grant_type", "authorization_code"),
        ("client_id", req.client_id),
        ("code", code.as_str()),
        ("redirect_uri", redirect.as_str()),
        ("code_verifier", verifier.as_str()),
    ];
    let text = post_form(client, req.token_url, &form, "换取 token").await?;
    parse_token_response(&text)
}

/// 用 refresh_token 静默续期。
pub async fn refresh(
    client: &reqwest::Client,
    token_url: &str,
    client_id: &str,
    refresh_token: &str,
) -> Result<TokenSet, AppError> {
    let form = [
        ("grant_type", "refresh_token"),
        ("refresh_token", refresh_token),
        ("client_id", client_id),
    ];
    let text = post_form(client, token_url, &form, "刷新 token").await?;
    parse_token_response(&text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn random_bytes_are_long_enough_and_not_repeated() {
        let a = secure_random_bytes(64);
        let b = secure_random_bytes(64);
        assert_eq!(a.len(), 64);
        assert_ne!(a, b);
        let (verifier, challenge) = pkce_pair();
        assert!(verifier.len() >= 43, "RFC 7636: verifier is 43–128 chars");
        assert_ne!(verifier, challenge);
    }

    #[test]
    fn callback_query_checks_state_and_error() {
        assert_eq!(
            code_from_callback_query("code=abc&state=s1", "s1", "X").unwrap(),
            "abc"
        );
        assert!(code_from_callback_query("code=abc&state=bad", "s1", "X").is_err());
        let err = code_from_callback_query("error=access_denied&state=s1", "s1", "X").unwrap_err();
        assert!(err.user_message().contains("access_denied"));
        assert!(code_from_callback_query("state=s1", "s1", "X").is_err());
    }

    #[test]
    fn token_response_needs_an_access_token() {
        let t = parse_token_response(
            r#"{"access_token":"a","refresh_token":"r","expires_in":60,"refresh_token_expires_in":600}"#,
        )
        .unwrap();
        assert_eq!(t.refresh_token.as_deref(), Some("r"));
        assert_eq!(t.expires_in, Some(60));
        assert_eq!(t.refresh_expires_in, Some(600));
        let t = parse_token_response(r#"{"access_token":"a","refresh_token":""}"#).unwrap();
        assert_eq!(
            t.refresh_token, None,
            "an empty refresh token is no refresh token"
        );
        assert!(parse_token_response(r#"{"token_type":"bearer"}"#).is_err());
    }
}
