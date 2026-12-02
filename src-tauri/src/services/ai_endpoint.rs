//! AI endpoints (P7 · 拓展: multiple endpoints).
//!
//! Three jobs:
//! 1. **Validate** what the user types (id, label, base URL). The base URL is
//!    the one place where a *user* (not the webview) chooses a host, so the
//!    scheme is checked and userinfo/query/fragment are refused.
//! 2. Keep the **token** in the Keychain, never in SQLite.
//! 3. Let a plugin **seed** its own endpoint idempotently ([`seed_if_absent`]) —
//!    the core ships with none; the internal build seeds its legacy one at startup.

use rusqlite::Connection;

use crate::domain::ai_endpoint::{AiEndpoint, EndpointProtocol, SaveAiEndpointRequest};
use crate::error::AppError;
use crate::repo::ai_endpoint::{EndpointRow, SqliteAiEndpointRepo};
use crate::services::keychain;

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// The id the internal build seeds its managed endpoint under. The core never
/// creates it, but refuses to delete it: a plugin owns that row.
pub const DEFAULT_ENDPOINT_ID: &str = "default";

pub const MAX_LABEL_CHARS: usize = 60;
pub const MAX_URL_CHARS: usize = 300;
pub const MAX_MODEL_CHARS: usize = 120;

/// Keychain account for a user-created endpoint.
pub fn account_for(id: &str) -> String {
    format!("ai:endpoint:{id}")
}

fn validate_id(id: &str) -> Result<(), AppError> {
    let ok = !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if !ok {
        return Err(AppError::InvalidInput(
            "端点 id 只能用字母、数字、- 和 _（≤64）".into(),
        ));
    }
    Ok(())
}

/// A base URL the proxy may safely prefix a path onto.
pub fn validate_base_url(raw: &str) -> Result<String, AppError> {
    let url = raw.trim().trim_end_matches('/');
    if url.is_empty() || url.chars().count() > MAX_URL_CHARS {
        return Err(AppError::InvalidInput("端点地址为空或过长".into()));
    }
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err(AppError::InvalidInput(
            "端点地址必须以 http:// 或 https:// 开头".into(),
        ));
    }
    let after_scheme = url.split_once("://").map(|(_, rest)| rest).unwrap_or("");
    if after_scheme.is_empty() {
        return Err(AppError::InvalidInput("端点地址缺少主机名".into()));
    }
    // 这些都会被拼进最终 URL，含义会变 —— 一律拒绝。
    if url.contains('@') {
        return Err(AppError::InvalidInput("端点地址不能带用户名密码".into()));
    }
    if url.contains('?') || url.contains('#') {
        return Err(AppError::InvalidInput("端点地址不能带查询串或锚点".into()));
    }
    if url.contains(char::is_whitespace) {
        return Err(AppError::InvalidInput("端点地址不能含空格".into()));
    }
    Ok(url.to_string())
}

fn validate_label(raw: &str) -> Result<String, AppError> {
    let label = raw.trim();
    if label.is_empty() {
        return Err(AppError::InvalidInput("端点名字不能为空".into()));
    }
    Ok(label.chars().take(MAX_LABEL_CHARS).collect())
}

/// List endpoints, filling in `has_token` from the Keychain.
pub fn list(conn: &Connection) -> Result<Vec<AiEndpoint>, AppError> {
    let mut rows = SqliteAiEndpointRepo(conn).list()?;
    for row in &mut rows {
        row.has_token = keychain::get_secret(&row.secret_account)?.is_some();
    }
    Ok(rows)
}

/// The endpoint the proxy should use for a request.
pub fn resolve(conn: &Connection, id: &str) -> Result<AiEndpoint, AppError> {
    validate_id(id)?;
    SqliteAiEndpointRepo(conn)
        .get(id)?
        .ok_or_else(|| AppError::InvalidInput(format!("端点不存在：{id}")))
}

/// The token for an endpoint, if one is stored.
///
/// `None` is legitimate: a local server (Ollama / LM Studio / vLLM) takes no key,
/// and a real provider that needs one answers 401 — which the caller passes on
/// instead of guessing here.
pub fn token_for(endpoint: &AiEndpoint) -> Result<Option<String>, AppError> {
    keychain::get_secret(&endpoint.secret_account)
}

/// 手填的默认模型：去空白，空 = 不设；长度有上限（只是个 id）。
fn validate_model(raw: Option<&str>) -> Result<Option<String>, AppError> {
    let Some(model) = raw.map(str::trim).filter(|m| !m.is_empty()) else {
        return Ok(None);
    };
    if model.chars().count() > MAX_MODEL_CHARS || model.contains(char::is_control) {
        return Err(AppError::InvalidInput("模型名过长或含控制字符".into()));
    }
    Ok(Some(model.to_string()))
}

pub fn save(conn: &Connection, request: &SaveAiEndpointRequest) -> Result<AiEndpoint, AppError> {
    validate_id(&request.id)?;
    let label = validate_label(&request.label)?;
    let base_url = validate_base_url(&request.base_url)?;
    let default_model = validate_model(request.default_model.as_deref())?;

    let repo = SqliteAiEndpointRepo(conn);
    // 已存在就**沿用它的 secret_account**（改名字不该把凭证挪走）。
    let account = match repo.get(&request.id)? {
        Some(existing) => existing.secret_account,
        None => account_for(&request.id),
    };

    // `None` = 不动已存的 token；空串 = **清掉**（本地服务不要 key，用户要能把它删掉）。
    match request.token.as_deref().map(str::trim) {
        None => {}
        Some("") => keychain::delete_secret(&account)?,
        Some(token) => keychain::set_secret(&account, token)?,
    }

    repo.save(
        &EndpointRow {
            id: &request.id,
            label: &label,
            base_url: &base_url,
            protocol: request.protocol,
            default_model: default_model.as_deref(),
            secret_account: &account,
        },
        now_secs(),
    )?;
    let mut saved = repo
        .get(&request.id)?
        .ok_or_else(|| AppError::Internal("端点刚写进去就读不到了".into()))?;
    saved.has_token = keychain::get_secret(&saved.secret_account)?.is_some();
    Ok(saved)
}

/// Delete an endpoint **and its token**. The seeded default is refused: it is
/// the fallback the app assumes exists, and removing it would leave the user
/// with no endpoint and a confusing error.
pub fn delete(conn: &Connection, id: &str) -> Result<bool, AppError> {
    validate_id(id)?;
    if id == DEFAULT_ENDPOINT_ID {
        return Err(AppError::InvalidInput(
            "默认端点不能删除（可以先新建一个再改用它）".into(),
        ));
    }
    let repo = SqliteAiEndpointRepo(conn);
    let Some(existing) = repo.get(id)? else {
        return Ok(false);
    };
    let removed = repo.delete(id)?;
    if removed {
        // 端点没了，它的 token 不该留在 Keychain 里。
        keychain::delete_secret(&existing.secret_account)?;
    }
    Ok(removed)
}

/// Record that an endpoint was just used (list ordering).
pub fn touch(conn: &Connection, id: &str) -> Result<(), AppError> {
    validate_id(id)?;
    SqliteAiEndpointRepo(conn).touch(id, now_secs())
}

/// Idempotently make sure a plugin-owned endpoint exists (user edits survive:
/// an existing row is never overwritten).
///
/// The URL comes from the plugin's own constant — **not** from migration SQL —
/// so it stays defined in exactly one place.
pub fn seed_if_absent(
    conn: &Connection,
    id: &str,
    label: &str,
    base_url: &str,
    protocol: EndpointProtocol,
    secret_account: &str,
    provider: Option<&str>,
) -> Result<(), AppError> {
    SqliteAiEndpointRepo(conn).insert_if_absent(
        id,
        label,
        base_url,
        protocol,
        secret_account,
        provider,
        now_secs(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;

    fn db() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        migrations::run(&mut conn).unwrap();
        conn
    }

    fn req(id: &str, label: &str, url: &str) -> SaveAiEndpointRequest {
        SaveAiEndpointRequest {
            id: id.into(),
            label: label.into(),
            base_url: url.into(),
            protocol: EndpointProtocol::Anthropic,
            default_model: None,
            token: None,
        }
    }

    fn seed(conn: &Connection) {
        seed_if_absent(
            conn,
            DEFAULT_ENDPOINT_ID,
            "托管",
            "https://managed.example.com",
            EndpointProtocol::Anthropic,
            "ai:token",
            Some("some_plugin"),
        )
        .unwrap();
    }

    #[test]
    fn base_url_must_be_a_plain_http_url() {
        assert!(validate_base_url("https://api.example.com").is_ok());
        assert!(validate_base_url("http://127.0.0.1:8080").is_ok());
        // 末尾斜杠会跟路径拼成 `//v1/messages`，统一去掉
        assert_eq!(validate_base_url("https://x.example.com/").unwrap(), "https://x.example.com");

        for bad in [
            "",
            "example.com",
            "ftp://example.com",
            "https://",
            "https://user:pw@example.com",
            "https://example.com?x=1",
            "https://example.com#frag",
            "https://exa mple.com",
        ] {
            assert!(validate_base_url(bad).is_err(), "should reject {bad:?}");
        }
    }

    #[test]
    fn id_and_label_are_bounded() {
        assert!(validate_id("ok-1_2").is_ok());
        assert!(validate_id("").is_err());
        assert!(validate_id("a b").is_err());
        assert!(validate_id("路径").is_err());
        assert!(validate_id(&"x".repeat(65)).is_err());

        assert_eq!(validate_label("  名字  ").unwrap(), "名字");
        assert!(validate_label("   ").is_err());
        assert_eq!(validate_label(&"x".repeat(100)).unwrap().chars().count(), MAX_LABEL_CHARS);
    }

    #[test]
    fn save_list_delete_round_trip() {
        let conn = db();
        let saved = save(&conn, &req("local", "本地", "https://local.example.com")).unwrap();
        // 没给 token → 明确说"还没有"，而不是含糊地当成功
        assert!(!saved.has_token);
        assert_eq!(saved.secret_account, account_for("local"));

        let list = list(&conn).unwrap();
        assert_eq!(list.len(), 1);
        assert!(delete(&conn, "local").unwrap());
        assert!(!delete(&conn, "local").unwrap());
    }

    #[test]
    fn saving_a_token_is_not_required_and_an_empty_one_is_refused() {
        let conn = db();
        let mut with_token = req("t", "带 token", "https://t.example.com");
        with_token.token = Some("  secret  ".into());
        assert!(save(&conn, &with_token).is_ok());

        // 空 token = 清掉（本地服务不要 key）；不是报错
        let mut empty = req("e", "空 token", "https://e.example.com");
        empty.token = Some("   ".into());
        let saved = save(&conn, &empty).unwrap();
        assert!(!saved.has_token);
        assert_eq!(token_for(&saved).unwrap(), None);
    }

    #[test]
    fn protocol_and_default_model_round_trip() {
        let conn = db();
        let mut local = req("ollama", "本地 Ollama", "http://localhost:11434/v1");
        local.protocol = EndpointProtocol::Openai;
        local.default_model = Some("  qwen3:8b  ".into());
        let saved = save(&conn, &local).unwrap();
        assert_eq!(saved.protocol, EndpointProtocol::Openai);
        assert_eq!(saved.default_model.as_deref(), Some("qwen3:8b"));

        // 清空默认模型
        local.default_model = Some("   ".into());
        assert_eq!(save(&conn, &local).unwrap().default_model, None);

        local.default_model = Some("x".repeat(MAX_MODEL_CHARS + 1));
        assert!(save(&conn, &local).is_err());
    }

    #[test]
    fn the_default_endpoint_cannot_be_deleted() {
        let conn = db();
        seed(&conn);
        assert!(delete(&conn, DEFAULT_ENDPOINT_ID).is_err());
    }

    #[test]
    fn seeding_is_idempotent_and_keeps_user_edits() {
        let conn = db();
        // 内核什么都不种：公开版第一次打开时列表是空的
        assert_eq!(SqliteAiEndpointRepo(&conn).count().unwrap(), 0);
        seed(&conn);
        seed(&conn);
        assert_eq!(SqliteAiEndpointRepo(&conn).count().unwrap(), 1);

        // 用户把它改名/改地址之后，再启动不该被冲回去
        let edited = req(DEFAULT_ENDPOINT_ID, "我的端点", "https://mine.example.com");
        save(&conn, &edited).unwrap();
        seed(&conn);
        let got = resolve(&conn, DEFAULT_ENDPOINT_ID).unwrap();
        assert_eq!(got.label, "我的端点");
        assert_eq!(got.base_url, "https://mine.example.com");
    }

    #[test]
    fn resolving_an_unknown_endpoint_says_so() {
        let conn = db();
        let err = resolve(&conn, "nope").unwrap_err();
        assert!(format!("{err:?}").contains("端点不存在"));
    }
}
