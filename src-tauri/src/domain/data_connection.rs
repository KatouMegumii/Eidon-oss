//! 数据连接（OS-04b，`docs/ENGINEERING.md` §7）：用户存下的一条连接。
//!
//! 内核自带五种连接器：PostgreSQL / MySQL（同协议覆盖 StarRocks、Doris、TiDB）/ SQLite / 通用 MCP /
//! HTTP API（2026-12-04，规则见 `docs/ENGINEERING.md` §3）。
//! 配置（不含密钥）进全局 SQLite；密码 / token / OAuth 凭据进 Keychain，DTO 里只有 `has_secret`。

use serde::{Deserialize, Serialize};

/// 连接器类型。落进 `data_connections.kind`。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConnectorKind {
    Postgres,
    Mysql,
    Sqlite,
    Mcp,
    Http,
}

impl ConnectorKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Postgres => "postgres",
            Self::Mysql => "mysql",
            Self::Sqlite => "sqlite",
            Self::Mcp => "mcp",
            Self::Http => "http",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Postgres => "PostgreSQL",
            Self::Mysql => "MySQL",
            Self::Sqlite => "SQLite",
            Self::Mcp => "MCP",
            Self::Http => "HTTP API",
        }
    }

    /// 导入后落进 `datasets.source_kind` 的值：三种数据库共用一个，MCP、HTTP 各一个。
    pub fn source_kind(self) -> &'static str {
        match self {
            Self::Postgres | Self::Mysql | Self::Sqlite => SOURCE_KIND_DATABASE,
            Self::Mcp => SOURCE_KIND_MCP,
            Self::Http => SOURCE_KIND_HTTP,
        }
    }
}

pub const SOURCE_KIND_DATABASE: &str = "database";
pub const SOURCE_KIND_MCP: &str = "mcp";
pub const SOURCE_KIND_HTTP: &str = "http";

/// 连数据库服务时要不要 TLS。`prefer` = 能加密就加密，服务端不支持就明文。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TlsMode {
    Disable,
    #[default]
    Prefer,
    Require,
}

/// PostgreSQL / MySQL 的连接参数（不含密码）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct ServerConfig {
    pub host: String,
    /// 不填 = 默认端口（5432 / 3306）。
    #[serde(default)]
    pub port: Option<u16>,
    pub database: String,
    pub user: String,
    #[serde(default)]
    pub tls: TlsMode,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct SqliteConfig {
    /// 本机数据库文件的绝对路径（只读打开）。
    pub path: String,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum McpAuth {
    #[default]
    None,
    /// 一个固定的 Bearer token（存 Keychain）。
    Bearer,
    /// OAuth 授权码 + PKCE（token 存 Keychain，自动续期）。
    Oauth,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct McpOAuthConfig {
    pub authorize_url: String,
    pub token_url: String,
    /// 有就先动态注册拿 client_id；没有就必须填 `client_id`。
    #[serde(default)]
    pub register_url: Option<String>,
    #[serde(default)]
    pub client_id: Option<String>,
    #[serde(default)]
    pub scope: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct McpConfig {
    /// Streamable HTTP MCP 地址。
    pub url: String,
    #[serde(default)]
    pub auth: McpAuth,
    #[serde(default)]
    pub oauth: Option<McpOAuthConfig>,
    /// 执行 SQL 的工具名；它的结果必须是 `{columns, rows}`。
    pub tool: String,
    /// 工具里放 SQL 的那个参数名。
    #[serde(default = "default_sql_arg")]
    pub sql_arg: String,
    /// 每次调用都带上的其余参数（例如引擎 / 环境）。
    #[serde(default)]
    pub extra_args: Option<serde_json::Map<String, serde_json::Value>>,
}

fn default_sql_arg() -> String {
    "sql".to_string()
}

/// HTTP API 的认证方式。密钥（token / 请求头的值 / 密码 / OAuth 凭据）一律在 Keychain。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HttpAuth {
    #[default]
    None,
    /// `Authorization: Bearer <token>`
    Bearer,
    /// 自定义请求头：名字在配置里，值是密钥
    Header,
    /// HTTP Basic：用户名在配置里，密码是密钥
    Basic,
    /// OAuth 授权码 + PKCE（与 MCP 同一套）
    Oauth,
    /// 浏览器登录（S6）：在独立的登录窗口里登一次，取数时带上那份会话的 Cookie。
    /// Cookie 只在内存里（`services::browser_session`），不进 Keychain。
    Browser,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct HttpConfig {
    /// 接口的根地址；每次取数的路径只能接在它后面。
    pub base_url: String,
    #[serde(default)]
    pub auth: HttpAuth,
    /// `auth = header` 时的请求头名。
    #[serde(default)]
    pub header_name: Option<String>,
    /// `auth = basic` 时的用户名。
    #[serde(default)]
    pub basic_user: Option<String>,
    #[serde(default)]
    pub oauth: Option<McpOAuthConfig>,
    /// `auth = browser`：登录窗口打开的地址（缺省 = 根地址）。
    #[serde(default)]
    pub login_url: Option<String>,
    /// `auth = browser`：检测路径（接在根地址后面）。带上会话请求它，2xx 且是 JSON 才算登录了。
    #[serde(default)]
    pub check_path: Option<String>,
    /// `auth = browser`，可选的 CSRF：从这个 Cookie 取值……
    #[serde(default)]
    pub csrf_cookie: Option<String>,
    /// ……放进这个请求头（如 `XSRF-TOKEN` → `X-XSRF-TOKEN`）。
    #[serde(default)]
    pub csrf_header: Option<String>,
}

/// 浏览器登录的会话状态（只有 `auth = browser` 的 HTTP API 连接有）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum BrowserSessionState {
    /// 内存里有一份能用的会话。
    LoggedIn,
    /// 从没登录过（或已断开）。
    NeedsLogin,
    /// 登录过，但会话失效了（取数遇到 401 / 被跳去登录页，或重启后恢复不出来）。
    Expired,
    /// 启动时正在静默恢复。
    Restoring,
}

/// 一条连接的配置，按类型分。JSON 形如 `{ "kind": "postgres", "host": …, … }`。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ConnectionConfig {
    Postgres(ServerConfig),
    Mysql(ServerConfig),
    Sqlite(SqliteConfig),
    Mcp(McpConfig),
    Http(HttpConfig),
}

impl ConnectionConfig {
    pub fn kind(&self) -> ConnectorKind {
        match self {
            Self::Postgres(_) => ConnectorKind::Postgres,
            Self::Mysql(_) => ConnectorKind::Mysql,
            Self::Sqlite(_) => ConnectorKind::Sqlite,
            Self::Mcp(_) => ConnectorKind::Mcp,
            Self::Http(_) => ConnectorKind::Http,
        }
    }

    /// 列表里那一行的地址说明（不含任何密钥）。
    pub fn summary(&self) -> String {
        match self {
            Self::Postgres(c) | Self::Mysql(c) => {
                let port = c.port.map(|p| format!(":{p}")).unwrap_or_default();
                format!("{}@{}{}/{}", c.user, c.host, port, c.database)
            }
            Self::Sqlite(c) => c.path.clone(),
            Self::Mcp(c) => format!("{} · {}", c.url, c.tool),
            Self::Http(c) => c.base_url.clone(),
        }
    }
}

/// 给前端的一条连接（脱敏）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct DataConnection {
    pub id: String,
    pub label: String,
    pub config: ConnectionConfig,
    pub summary: String,
    /// Keychain 里有没有这条连接的密码 / token / OAuth 凭据。
    pub has_secret: bool,
    pub created_at: i64,
    pub last_used_at: Option<i64>,
    /// 用户选的图标；`None` = 自动（S3，由命令层按 `services::icons` 填）。
    #[serde(default)]
    pub icon: Option<crate::services::icons::IconView>,
    /// 浏览器登录的会话状态；别的认证方式是 `None`。
    #[serde(default)]
    pub session: Option<BrowserSessionState>,
}

/// 新建 / 修改一条连接。`secret`：`None` = 不动已存的；空串 = 清掉；其余 = 换成它。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct SaveDataConnectionRequest {
    #[serde(default)]
    pub id: Option<String>,
    pub label: String,
    pub config: ConnectionConfig,
    #[serde(default)]
    pub secret: Option<String>,
}

/// 一次查询的结果（预览用；完整结果落文件，不过 IPC）。单元格一律文本，`None` = NULL。
#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub struct QueryTable {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<Option<String>>>,
    /// 结果比预览上限多（只拿了前面几行）。
    pub truncated: bool,
}

/// 完整结果落盘后的结果。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct FetchedResult {
    pub temp_path: String,
    pub columns: Vec<String>,
    pub row_count: u64,
}

/// 测试连接的结果。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct ConnectionTestResult {
    pub ok: bool,
    pub message: String,
}

/// 取数进度（`data-connection://fetch-progress`）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct FetchProgress {
    pub fetch_id: String,
    pub rows: u64,
}

/// 导入后的来源快照：哪条连接、哪句查询（刷新 = 同一句再跑一遍）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct ConnectionOrigin {
    pub connection_id: String,
    pub query: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn config_json_is_tagged_by_kind() {
        let cfg: ConnectionConfig = serde_json::from_value(serde_json::json!({
            "kind": "postgres", "host": "db", "database": "app", "user": "ro"
        }))
        .unwrap();
        assert_eq!(cfg.kind(), ConnectorKind::Postgres);
        assert_eq!(cfg.summary(), "ro@db/app");
        let ConnectionConfig::Postgres(server) = &cfg else {
            panic!("postgres")
        };
        assert_eq!(server.tls, TlsMode::Prefer, "TLS defaults to prefer");
        let back = serde_json::to_value(&cfg).unwrap();
        assert_eq!(back["kind"], "postgres");
    }

    #[test]
    fn mcp_defaults_sql_arg_and_auth() {
        let cfg: ConnectionConfig = serde_json::from_value(serde_json::json!({
            "kind": "mcp", "url": "https://mcp.example.com/mcp", "tool": "query"
        }))
        .unwrap();
        let ConnectionConfig::Mcp(mcp) = &cfg else {
            panic!("mcp")
        };
        assert_eq!(mcp.sql_arg, "sql");
        assert_eq!(mcp.auth, McpAuth::None);
        assert_eq!(cfg.kind().source_kind(), SOURCE_KIND_MCP);
    }
}
