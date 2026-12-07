//! 数据连接（OS-04b，`docs/ENGINEERING.md` §7）：连接器类型 → 连接实例 → 取数。
//!
//! - 本文件：连接实例的增删改查与校验（同步，只碰全局库与 Keychain）。
//! - `drivers`：PostgreSQL / MySQL / SQLite 的只读查询（异步，不拿 DB 锁）。
//! - `mcp`：通用 MCP 连接器（工具结果是 `{columns, rows}`）。
//! - `http`：HTTP API 连接器（REST 接口的 JSON → 表，分页，2026-12-04）。
//! - `sink`：结果去哪儿 —— 预览收前 N 行；完整结果写 CSV 临时文件，再走内核的文件导入流水线。
//! - `origin`：导入成功后记来源快照（哪条连接、哪句查询）。
//!
//! 密钥只进 Keychain（`connection:<id>`），DTO 只带 `has_secret`。

pub mod drivers;
pub mod http;
pub mod mcp;
pub mod origin;
pub mod query;
pub mod sink;

use rusqlite::{params, Connection, OptionalExtension};

use crate::domain::data_connection::{
    ConnectionConfig, DataConnection, HttpAuth, McpAuth, McpOAuthConfig, SaveDataConnectionRequest,
    ServerConfig,
};
use crate::error::AppError;
use crate::services::keychain;

pub const MAX_LABEL_CHARS: usize = 60;
const MAX_FIELD_CHARS: usize = 300;

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Keychain 账号：一条连接一个。
pub fn account_for(id: &str) -> String {
    format!("connection:{id}")
}

fn new_id() -> String {
    format!("conn-{}", uuid::Uuid::new_v4().simple())
}

fn validate_id(id: &str) -> Result<(), AppError> {
    let ok = !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if ok {
        Ok(())
    } else {
        Err(AppError::InvalidInput(
            "连接 id 只能用字母、数字、- 和 _（≤64）".into(),
        ))
    }
}

fn required(value: &str, what: &str) -> Result<String, AppError> {
    let v = value.trim();
    if v.is_empty() {
        return Err(AppError::InvalidInput(format!("{what}不能为空")));
    }
    if v.chars().count() > MAX_FIELD_CHARS {
        return Err(AppError::InvalidInput(format!("{what}过长")));
    }
    Ok(v.to_string())
}

fn optional(value: Option<&str>, what: &str) -> Result<Option<String>, AppError> {
    match value.map(str::trim).filter(|v| !v.is_empty()) {
        None => Ok(None),
        Some(v) => required(v, what).map(Some),
    }
}

/// http(s) 地址：不许带 userinfo（密钥不该写在 URL 里）。
fn validate_http_url(raw: &str, what: &str) -> Result<String, AppError> {
    let v = required(raw, what)?;
    let url =
        url::Url::parse(&v).map_err(|_| AppError::InvalidInput(format!("{what}不是合法地址")))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(AppError::InvalidInput(format!(
            "{what}必须以 http:// 或 https:// 开头"
        )));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(AppError::InvalidInput(format!(
            "{what}里不能带用户名或密码，请改填到对应的密钥里"
        )));
    }
    Ok(v)
}

fn validate_server(c: &ServerConfig) -> Result<ServerConfig, AppError> {
    let host = required(&c.host, "主机")?;
    if host.contains(char::is_whitespace) || host.contains('/') {
        return Err(AppError::InvalidInput(
            "主机只填域名或 IP，不带协议和路径".into(),
        ));
    }
    if c.port == Some(0) {
        return Err(AppError::InvalidInput("端口要在 1–65535 之间".into()));
    }
    Ok(ServerConfig {
        host,
        port: c.port,
        database: required(&c.database, "数据库名")?,
        user: required(&c.user, "用户名")?,
        tls: c.tls,
    })
}

/// 规范化并校验一份配置（去空白、补默认、查形状）。不联网。
pub fn validate_config(config: &ConnectionConfig) -> Result<ConnectionConfig, AppError> {
    Ok(match config {
        ConnectionConfig::Postgres(c) => ConnectionConfig::Postgres(validate_server(c)?),
        ConnectionConfig::Mysql(c) => ConnectionConfig::Mysql(validate_server(c)?),
        ConnectionConfig::Sqlite(c) => {
            let path = required(&c.path, "数据库文件")?;
            let p = std::path::Path::new(&path);
            if !p.is_absolute() {
                return Err(AppError::InvalidInput("数据库文件要填绝对路径".into()));
            }
            if !p.is_file() {
                return Err(AppError::InvalidInput("找不到这个数据库文件".into()));
            }
            ConnectionConfig::Sqlite(crate::domain::data_connection::SqliteConfig { path })
        }
        ConnectionConfig::Mcp(c) => {
            let mut c = c.clone();
            c.url = validate_http_url(&c.url, "MCP 地址")?;
            c.tool = required(&c.tool, "查询工具名")?;
            c.sql_arg = required(&c.sql_arg, "SQL 参数名")?;
            if c.auth == McpAuth::Oauth {
                validate_oauth(c.oauth.as_mut())?;
            } else {
                c.oauth = None;
            }
            ConnectionConfig::Mcp(c)
        }
        ConnectionConfig::Http(c) => {
            let mut c = c.clone();
            c.base_url = http::parse_base(&required(&c.base_url, "根地址")?)?
                .as_str()
                .to_string();
            c.header_name = match c.auth {
                HttpAuth::Header => {
                    let name = required(c.header_name.as_deref().unwrap_or_default(), "请求头名")?;
                    http::check_header_name(&name)?;
                    Some(name)
                }
                _ => None,
            };
            c.basic_user = match c.auth {
                HttpAuth::Basic => Some(required(
                    c.basic_user.as_deref().unwrap_or_default(),
                    "用户名",
                )?),
                _ => None,
            };
            if c.auth == HttpAuth::Oauth {
                validate_oauth(c.oauth.as_mut())?;
            } else {
                c.oauth = None;
            }
            validate_browser(&mut c)?;
            ConnectionConfig::Http(c)
        }
    })
}

/// 浏览器登录（S6）：登录地址缺省 = 根地址；检测路径必填；CSRF 映射要么两栏都填、要么都不填。
/// 别的认证方式把这几栏清掉。
fn validate_browser(c: &mut crate::domain::data_connection::HttpConfig) -> Result<(), AppError> {
    if c.auth != HttpAuth::Browser {
        c.login_url = None;
        c.check_path = None;
        c.csrf_cookie = None;
        c.csrf_header = None;
        return Ok(());
    }
    c.login_url = Some(match optional(c.login_url.as_deref(), "登录地址")? {
        Some(u) => validate_http_url(&u, "登录地址")?,
        None => c.base_url.clone(),
    });
    let path = required(c.check_path.as_deref().unwrap_or_default(), "检测路径")?;
    http::check_path(&path)?;
    c.check_path = Some(path);
    let cookie = optional(c.csrf_cookie.as_deref(), "CSRF Cookie 名")?;
    let header = optional(c.csrf_header.as_deref(), "CSRF 请求头名")?;
    match (&cookie, &header) {
        (None, None) => {}
        (Some(cookie), Some(header)) => {
            if !crate::services::browser_session::rules::valid_cookie_name(cookie) {
                return Err(AppError::InvalidInput("CSRF Cookie 名不合法".into()));
            }
            http::check_header_name(header)?;
        }
        _ => {
            return Err(AppError::InvalidInput(
                "CSRF 要同时填 Cookie 名和请求头名".into(),
            ))
        }
    }
    c.csrf_cookie = cookie;
    c.csrf_header = header;
    Ok(())
}

/// 已经存成「自定义请求头 = Cookie」的连接（S6 之前允许）：不再使用，要用户重新配置。
fn refuses_cookie_header(config: &ConnectionConfig) -> bool {
    let ConnectionConfig::Http(c) = config else {
        return false;
    };
    c.auth == HttpAuth::Header
        && c.header_name.as_deref().is_some_and(|n| {
            matches!(
                n.trim().to_ascii_lowercase().as_str(),
                "cookie" | "cookie2" | "set-cookie"
            )
        })
}

/// OAuth 的几个地址（MCP 与 HTTP API 共用一份形状）。
fn validate_oauth(oauth: Option<&mut McpOAuthConfig>) -> Result<(), AppError> {
    let o =
        oauth.ok_or_else(|| AppError::InvalidInput("OAuth 需要授权地址与 token 地址".into()))?;
    o.authorize_url = validate_http_url(&o.authorize_url, "授权地址")?;
    o.token_url = validate_http_url(&o.token_url, "token 地址")?;
    o.register_url = match optional(o.register_url.as_deref(), "注册地址")? {
        Some(u) => Some(validate_http_url(&u, "注册地址")?),
        None => None,
    };
    o.client_id = optional(o.client_id.as_deref(), "client_id")?;
    o.scope = optional(o.scope.as_deref(), "scope")?;
    if o.register_url.is_none() && o.client_id.is_none() {
        return Err(AppError::InvalidInput(
            "OAuth 需要注册地址或 client_id 其中之一".into(),
        ));
    }
    Ok(())
}

fn validate_label(raw: &str) -> Result<String, AppError> {
    let v = raw.trim();
    if v.is_empty() || v.chars().count() > MAX_LABEL_CHARS {
        return Err(AppError::InvalidInput(format!(
            "连接名称不能为空，且不超过 {MAX_LABEL_CHARS} 个字"
        )));
    }
    Ok(v.to_string())
}

struct Row {
    id: String,
    label: String,
    config: String,
    secret_account: String,
    created_at: i64,
    last_used_at: Option<i64>,
}

fn to_dto(row: Row) -> Result<DataConnection, AppError> {
    let config: ConnectionConfig = serde_json::from_str(&row.config)
        .map_err(|e| AppError::Internal(format!("连接 {} 的配置读不出来：{e}", row.id)))?;
    let has_secret = keychain::get_secret(&row.secret_account)?.is_some_and(|s| !s.is_empty());
    let session = match &config {
        ConnectionConfig::Http(c) if c.auth == HttpAuth::Browser => {
            Some(crate::services::browser_session::state(&row.id))
        }
        _ => None,
    };
    Ok(DataConnection {
        session,
        summary: config.summary(),
        id: row.id,
        label: row.label,
        config,
        has_secret,
        created_at: row.created_at,
        last_used_at: row.last_used_at,
        icon: None,
    })
}

const SELECT: &str =
    "SELECT id, label, config, secret_account, created_at, last_used_at FROM data_connections";

fn read_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Row> {
    Ok(Row {
        id: r.get(0)?,
        label: r.get(1)?,
        config: r.get(2)?,
        secret_account: r.get(3)?,
        created_at: r.get(4)?,
        last_used_at: r.get(5)?,
    })
}

/// 全部连接：用过的排前面，没用过的按创建时间。读不出的那一行跳过并记日志（不让整页挂掉）。
pub fn list(conn: &Connection) -> Result<Vec<DataConnection>, AppError> {
    let mut stmt = conn.prepare(&format!(
        "{SELECT} ORDER BY last_used_at IS NULL, last_used_at DESC, created_at ASC"
    ))?;
    let rows = stmt
        .query_map([], read_row)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let id = row.id.clone();
        match to_dto(row) {
            Ok(dto) => out.push(dto),
            Err(error) => {
                tracing::warn!(connection = %id, error = %error, "skipping unreadable data connection")
            }
        }
    }
    Ok(out)
}

pub fn get(conn: &Connection, id: &str) -> Result<DataConnection, AppError> {
    let row = conn
        .query_row(&format!("{SELECT} WHERE id = ?1"), params![id], read_row)
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("data connection {id}")))?;
    to_dto(row)
}

/// 连接 + 它的密钥（给驱动用；**不出后端**）。
pub fn resolve(conn: &Connection, id: &str) -> Result<(DataConnection, Option<String>), AppError> {
    let dto = get(conn, id)?;
    if refuses_cookie_header(&dto.config) {
        // 连值都不读出来：这种配置不会再把 Cookie 发出去
        return Err(AppError::InvalidInput(http::COOKIE_HEADER_REFUSED.into()));
    }
    let secret = keychain::get_secret(&account_for(&dto.id))?.filter(|s| !s.is_empty());
    Ok((dto, secret))
}

pub fn save(
    conn: &Connection,
    req: &SaveDataConnectionRequest,
) -> Result<DataConnection, AppError> {
    let label = validate_label(&req.label)?;
    let config = validate_config(&req.config)?;
    let config_json = serde_json::to_string(&config)
        .map_err(|e| AppError::Internal(format!("serialize connection config: {e}")))?;
    let id = match &req.id {
        Some(id) => {
            validate_id(id)?;
            id.clone()
        }
        None => new_id(),
    };
    let account = account_for(&id);
    let exists: bool = conn
        .query_row(
            "SELECT 1 FROM data_connections WHERE id = ?1",
            params![id],
            |_| Ok(true),
        )
        .optional()?
        .unwrap_or(false);
    if exists {
        // 换了类型（比如 PostgreSQL → MySQL），旧密码 / token 就不该再用。
        let old_kind: String = conn.query_row(
            "SELECT kind FROM data_connections WHERE id = ?1",
            params![id],
            |r| r.get(0),
        )?;
        if old_kind != config.kind().as_str() && req.secret.is_none() {
            let _ = keychain::delete_secret(&account);
        }
        // 改成不需要密钥的认证（无 / 浏览器登录）：旧的 token / 请求头的值不该留着
        // （包括 S6 之前存进来的 Cookie）
        let keyless = matches!(&config, ConnectionConfig::Http(c)
            if matches!(c.auth, HttpAuth::None | HttpAuth::Browser));
        if keyless && req.secret.is_none() {
            let _ = keychain::delete_secret(&account);
        }
        conn.execute(
            "UPDATE data_connections SET label = ?2, kind = ?3, config = ?4 WHERE id = ?1",
            params![id, label, config.kind().as_str(), config_json],
        )?;
    } else {
        conn.execute(
            "INSERT INTO data_connections (id, label, kind, config, secret_account, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                id,
                label,
                config.kind().as_str(),
                config_json,
                account,
                now_secs()
            ],
        )?;
    }
    match req.secret.as_deref() {
        None => {}
        Some("") => {
            let _ = keychain::delete_secret(&account);
        }
        Some(secret) => keychain::set_secret(&account, secret)?,
    }
    get(conn, &id)
}

/// 删连接，连同它的密钥。已导入的数据集不受影响（来源快照里只留连接名与查询）。
pub fn delete(conn: &Connection, id: &str) -> Result<bool, AppError> {
    let n = conn.execute("DELETE FROM data_connections WHERE id = ?1", params![id])?;
    if n > 0 {
        let _ = keychain::delete_secret(&account_for(id));
    }
    Ok(n > 0)
}

/// 记一次使用（列表按最近使用排）。
pub fn touch(conn: &Connection, id: &str) -> Result<(), AppError> {
    conn.execute(
        "UPDATE data_connections SET last_used_at = ?2 WHERE id = ?1",
        params![id, now_secs()],
    )?;
    Ok(())
}

/// OAuth 拿到 / 续期后的 token 存回 Keychain（JSON，见 `mcp::OAuthTokens`）。
pub fn store_secret(id: &str, secret: &str) -> Result<(), AppError> {
    keychain::set_secret(&account_for(id), secret)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::data_connection::{McpConfig, McpOAuthConfig, SqliteConfig, TlsMode};

    fn db() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::migrations::run_global(&mut conn).unwrap();
        conn
    }

    fn pg(host: &str) -> ConnectionConfig {
        ConnectionConfig::Postgres(ServerConfig {
            host: host.into(),
            port: Some(5432),
            database: "app".into(),
            user: "ro".into(),
            tls: TlsMode::Prefer,
        })
    }

    #[test]
    fn save_list_get_delete_roundtrip_without_secrets() {
        let conn = db();
        let saved = save(
            &conn,
            &SaveDataConnectionRequest {
                id: None,
                label: "  生产库 ".into(),
                config: pg(" db.internal "),
                secret: None,
            },
        )
        .unwrap();
        assert_eq!(saved.label, "生产库");
        assert_eq!(saved.summary, "ro@db.internal:5432/app");
        assert!(!saved.has_secret);
        assert_eq!(list(&conn).unwrap().len(), 1);
        touch(&conn, &saved.id).unwrap();
        assert!(get(&conn, &saved.id).unwrap().last_used_at.is_some());
        assert!(delete(&conn, &saved.id).unwrap());
        assert!(!delete(&conn, &saved.id).unwrap());
        assert!(list(&conn).unwrap().is_empty());
    }

    #[test]
    fn server_config_rejects_urls_and_blank_fields() {
        assert!(validate_config(&pg("postgres://db")).is_err());
        assert!(validate_config(&pg("")).is_err());
        let mut bad = pg("db");
        if let ConnectionConfig::Postgres(c) = &mut bad {
            c.port = Some(0);
        }
        assert!(validate_config(&bad).is_err());
    }

    #[test]
    fn sqlite_needs_an_existing_absolute_file() {
        let rel = ConnectionConfig::Sqlite(SqliteConfig {
            path: "data.db".into(),
        });
        assert!(validate_config(&rel).is_err());
        let missing = ConnectionConfig::Sqlite(SqliteConfig {
            path: "/definitely/not/here.db".into(),
        });
        assert!(validate_config(&missing).is_err());
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("x.db");
        rusqlite::Connection::open(&path).unwrap();
        let ok = ConnectionConfig::Sqlite(SqliteConfig {
            path: path.to_string_lossy().into(),
        });
        assert!(validate_config(&ok).is_ok());
    }

    #[test]
    fn http_config_checks_base_url_and_auth_fields() {
        use crate::domain::data_connection::{HttpAuth, HttpConfig};
        let http = |base: &str, auth: HttpAuth| {
            ConnectionConfig::Http(HttpConfig {
                base_url: base.into(),
                auth,
                ..Default::default()
            })
        };
        assert!(validate_config(&http("https://api.example.com/v1", HttpAuth::None)).is_ok());
        assert!(validate_config(&http("api.example.com", HttpAuth::None)).is_err());
        assert!(validate_config(&http("file:///etc/passwd", HttpAuth::None)).is_err());
        // 自定义请求头要有名字，且不能是 Host 这类由应用自己管的
        assert!(validate_config(&http("https://a.example.com", HttpAuth::Header)).is_err());
        let mut with_header = http("https://a.example.com", HttpAuth::Header);
        if let ConnectionConfig::Http(c) = &mut with_header {
            c.header_name = Some("Host".into());
        }
        assert!(validate_config(&with_header).is_err());
        if let ConnectionConfig::Http(c) = &mut with_header {
            c.header_name = Some("X-Api-Key".into());
            c.basic_user = Some("leftover".into());
        }
        let ConnectionConfig::Http(ok) = validate_config(&with_header).unwrap() else {
            panic!("http")
        };
        assert_eq!(
            ok.basic_user, None,
            "fields of other auth modes are dropped"
        );
        // Basic 要有用户名；OAuth 要有地址
        assert!(validate_config(&http("https://a.example.com", HttpAuth::Basic)).is_err());
        assert!(validate_config(&http("https://a.example.com", HttpAuth::Oauth)).is_err());
    }

    #[test]
    fn browser_login_needs_a_check_path_and_a_whole_csrf_mapping() {
        use crate::domain::data_connection::{HttpAuth, HttpConfig};
        let browser = |patch: fn(&mut HttpConfig)| {
            let mut c = HttpConfig {
                base_url: "https://api.example.com/v1".into(),
                auth: HttpAuth::Browser,
                check_path: Some("me".into()),
                ..Default::default()
            };
            patch(&mut c);
            validate_config(&ConnectionConfig::Http(c))
        };
        let ConnectionConfig::Http(ok) = browser(|_| {}).unwrap() else {
            panic!("http")
        };
        assert_eq!(
            ok.login_url.as_deref(),
            Some("https://api.example.com/v1"),
            "defaults to base"
        );
        assert!(browser(|c| c.check_path = None).is_err());
        assert!(browser(|c| c.check_path = Some("https://evil.example/".into())).is_err());
        assert!(browser(|c| c.login_url = Some("file:///etc/passwd".into())).is_err());
        assert!(browser(|c| c.csrf_cookie = Some("XSRF-TOKEN".into())).is_err());
        assert!(browser(|c| {
            c.csrf_cookie = Some("XSRF-TOKEN".into());
            c.csrf_header = Some("Cookie".into());
        })
        .is_err());
        assert!(browser(|c| {
            c.csrf_cookie = Some("XSRF-TOKEN".into());
            c.csrf_header = Some("X-XSRF-TOKEN".into());
        })
        .is_ok());
        // 别的认证方式把这几栏清掉
        let ConnectionConfig::Http(none) = browser(|c| c.auth = HttpAuth::None).unwrap() else {
            panic!("http")
        };
        assert_eq!((none.login_url, none.check_path), (None, None));
    }

    /// S6 之前能把自定义请求头填成 Cookie：保存时拒掉；已经存成这样的，取用时报错、不读出那个值。
    #[test]
    fn cookie_custom_header_is_refused_on_save_and_on_use() {
        use crate::domain::data_connection::{HttpAuth, HttpConfig};
        let conn = db();
        let cookie_cfg = ConnectionConfig::Http(HttpConfig {
            base_url: "https://a.example.com".into(),
            auth: HttpAuth::Header,
            header_name: Some("cookie".into()),
            ..Default::default()
        });
        let err = validate_config(&cookie_cfg).unwrap_err().user_message();
        assert!(err.contains("浏览器登录"), "{err}");

        // 模拟一条旧数据：绕过校验直接写进去
        conn.execute(
            "INSERT INTO data_connections (id, label, kind, config, secret_account, created_at)
             VALUES ('conn-old', '旧', 'http', ?1, 'connection:conn-old', 0)",
            params![serde_json::to_string(&cookie_cfg).unwrap()],
        )
        .unwrap();
        let err = resolve(&conn, "conn-old").unwrap_err().user_message();
        assert!(err.contains("浏览器登录"), "{err}");
    }

    #[test]
    fn mcp_oauth_needs_endpoints_and_a_client() {
        let base = McpConfig {
            url: "https://mcp.example.com/mcp".into(),
            auth: McpAuth::Oauth,
            oauth: None,
            tool: "query".into(),
            sql_arg: "sql".into(),
            extra_args: None,
        };
        assert!(validate_config(&ConnectionConfig::Mcp(base.clone())).is_err());
        let mut with = base.clone();
        with.oauth = Some(McpOAuthConfig {
            authorize_url: "https://idp.example.com/authorize".into(),
            token_url: "https://idp.example.com/token".into(),
            register_url: None,
            client_id: None,
            scope: None,
        });
        assert!(validate_config(&ConnectionConfig::Mcp(with.clone())).is_err());
        with.oauth.as_mut().unwrap().client_id = Some("eidon".into());
        assert!(validate_config(&ConnectionConfig::Mcp(with)).is_ok());

        let mut creds_in_url = base;
        creds_in_url.auth = McpAuth::None;
        creds_in_url.url = "https://user:pw@mcp.example.com/mcp".into();
        assert!(validate_config(&ConnectionConfig::Mcp(creds_in_url)).is_err());
    }
}
