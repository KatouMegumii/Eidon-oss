//! 数据连接（OS-04b，`docs/ENGINEERING.md` §7）：用户存下的一条连接。
//!
//! 内核自带四种连接器：PostgreSQL / MySQL（同协议覆盖 StarRocks、Doris、TiDB）/ SQLite / 通用 MCP。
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
}

impl ConnectorKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Postgres => "postgres",
            Self::Mysql => "mysql",
            Self::Sqlite => "sqlite",
            Self::Mcp => "mcp",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Postgres => "PostgreSQL",
            Self::Mysql => "MySQL",
            Self::Sqlite => "SQLite",
            Self::Mcp => "MCP",
        }
    }

    /// 导入后落进 `datasets.source_kind` 的值：三种数据库共用一个，MCP 单独一个。
    pub fn source_kind(self) -> &'static str {
        match self {
            Self::Postgres | Self::Mysql | Self::Sqlite => SOURCE_KIND_DATABASE,
            Self::Mcp => SOURCE_KIND_MCP,
        }
    }
}

pub const SOURCE_KIND_DATABASE: &str = "database";
pub const SOURCE_KIND_MCP: &str = "mcp";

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

/// 一条连接的配置，按类型分。JSON 形如 `{ "kind": "postgres", "host": …, … }`。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ConnectionConfig {
    Postgres(ServerConfig),
    Mysql(ServerConfig),
    Sqlite(SqliteConfig),
    Mcp(McpConfig),
}

impl ConnectionConfig {
    pub fn kind(&self) -> ConnectorKind {
        match self {
            Self::Postgres(_) => ConnectorKind::Postgres,
            Self::Mysql(_) => ConnectorKind::Mysql,
            Self::Sqlite(_) => ConnectorKind::Sqlite,
            Self::Mcp(_) => ConnectorKind::Mcp,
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
