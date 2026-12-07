//! 对一条连接做的三件事（异步、不拿 DB 锁）：测试、预览、取完整结果落 CSV。
//!
//! 按连接类型分发到 `drivers`（三种数据库）、`mcp` 或 `http`。`query` 对数据库 / MCP 是 SQL，
//! 对 HTTP API 是请求的 JSON 描述（`http::HttpRequest`）。MCP 的 OAuth 续期会产出新的 token JSON，
//! 作为 `renewed` 交回调用方存进 Keychain —— 这里不碰存储。

use std::time::Duration;

use crate::domain::data_connection::{ConnectionConfig, DataConnection, FetchedResult, QueryTable};
use crate::error::AppError;

use super::drivers::{self, RowSink};
use super::http::{self, HttpRequest};
use super::mcp;
use super::sink::{self, CsvSink, PreviewSink};

/// 预览最多给前端多少行（大结果不过 IPC）。
pub const PREVIEW_ROWS: usize = 100;
const PREVIEW_TIMEOUT: Duration = Duration::from_secs(120);
const FETCH_TIMEOUT: Duration = Duration::from_secs(30 * 60);

/// 结果 + 续期后的新密钥（如有）。
pub struct WithRenewal<T> {
    pub value: T,
    pub renewed: Option<String>,
}

async fn timed<T>(
    limit: Duration,
    what: &str,
    fut: impl std::future::Future<Output = Result<T, AppError>>,
) -> Result<T, AppError> {
    tokio::time::timeout(limit, fut).await.map_err(|_| {
        AppError::InvalidInput(format!("{what}超时（{} 分钟）", limit.as_secs() / 60))
    })?
}

async fn run_query(
    id: &str,
    config: &ConnectionConfig,
    secret: Option<&str>,
    query: &str,
    preview: bool,
    sink: &mut dyn RowSink,
) -> Result<Option<String>, AppError> {
    match config {
        ConnectionConfig::Mcp(c) => mcp::run(c, secret, query, sink).await,
        ConnectionConfig::Http(c) => {
            http::run(id, c, secret, &HttpRequest::parse(query)?, preview, sink).await
        }
        other => drivers::run(other, secret, query, sink)
            .await
            .map(|()| None),
    }
}

/// 数据库 / MCP 的 SQL 先过只读检查；HTTP 的请求描述在驱动里校验。
fn checked_query(config: &ConnectionConfig, query: &str) -> Result<String, AppError> {
    match config {
        ConnectionConfig::Http(_) => {
            HttpRequest::parse(query)?;
            Ok(query.to_string())
        }
        _ => drivers::checked_sql(query),
    }
}

pub async fn test(
    conn: &DataConnection,
    secret: Option<&str>,
) -> Result<WithRenewal<String>, AppError> {
    timed(PREVIEW_TIMEOUT, "测试连接", async {
        match &conn.config {
            ConnectionConfig::Mcp(c) => {
                let (message, renewed) = mcp::test(c, secret).await?;
                Ok(WithRenewal {
                    value: message,
                    renewed,
                })
            }
            ConnectionConfig::Http(c) => {
                let (message, renewed) = http::test(&conn.id, c, secret).await?;
                Ok(WithRenewal {
                    value: message,
                    renewed,
                })
            }
            other => {
                drivers::test(other, secret).await?;
                Ok(WithRenewal {
                    value: format!("已连接 {}", other.kind().label()),
                    renewed: None,
                })
            }
        }
    })
    .await
}

/// 预览前 [`PREVIEW_ROWS`] 行。数据库在库端包一层 LIMIT；MCP 整个结果回来后只留前面几行；
/// HTTP 只取第一页。
pub async fn preview(
    conn: &DataConnection,
    secret: Option<&str>,
    sql: &str,
) -> Result<WithRenewal<QueryTable>, AppError> {
    let sql = checked_query(&conn.config, sql)?;
    let run_sql = match conn.config {
        ConnectionConfig::Mcp(_) | ConnectionConfig::Http(_) => sql,
        _ => drivers::preview_sql(&sql, PREVIEW_ROWS),
    };
    let mut sink = PreviewSink::new(PREVIEW_ROWS);
    let renewed = timed(
        PREVIEW_TIMEOUT,
        "预览",
        run_query(&conn.id, &conn.config, secret, &run_sql, true, &mut sink),
    )
    .await?;
    Ok(WithRenewal {
        value: sink.into_table(),
        renewed,
    })
}

/// 一次取数的临时文件位置（`fetch_id` 只许字母、数字、- 与 _：它会进文件名）。
pub fn fetch_path(fetch_id: &str) -> Result<std::path::PathBuf, AppError> {
    let valid = !fetch_id.is_empty()
        && fetch_id.len() <= 64
        && fetch_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if !valid {
        return Err(AppError::InvalidInput("fetch id 不合法".into()));
    }
    Ok(sink::temp_dir()?.join(format!("query-{fetch_id}.csv")))
}

/// 取完整结果写进临时 CSV（之后交给 `start_file_import`）。
pub async fn fetch(
    conn: &DataConnection,
    secret: Option<&str>,
    sql: &str,
    fetch_id: &str,
    on_progress: impl FnMut(u64) + Send,
) -> Result<WithRenewal<FetchedResult>, AppError> {
    let sql = checked_query(&conn.config, sql)?;
    let path = fetch_path(fetch_id)?;
    let mut csv = CsvSink::create(&path, on_progress)?;
    let outcome = timed(
        FETCH_TIMEOUT,
        "取数",
        run_query(&conn.id, &conn.config, secret, &sql, false, &mut csv),
    )
    .await;
    let renewed = match outcome {
        Ok(renewed) => renewed,
        Err(e) => {
            drop(csv);
            let _ = std::fs::remove_file(&path);
            return Err(e);
        }
    };
    let (columns, row_count) = csv.finish()?;
    Ok(WithRenewal {
        value: FetchedResult {
            temp_path: path.to_string_lossy().into_owned(),
            columns,
            row_count,
        },
        renewed,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::data_connection::SqliteConfig;

    fn sqlite_connection() -> (tempfile::TempDir, DataConnection) {
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("t.db");
        let db = rusqlite::Connection::open(&path).unwrap();
        db.execute_batch(
            "CREATE TABLE t (n INTEGER, s TEXT);
             WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 250)
             INSERT INTO t SELECT x, 'v' || x FROM c;",
        )
        .unwrap();
        let config = ConnectionConfig::Sqlite(SqliteConfig {
            path: path.to_string_lossy().into(),
        });
        let conn = DataConnection {
            id: "c1".into(),
            label: "本地".into(),
            summary: config.summary(),
            config,
            has_secret: false,
            created_at: 0,
            last_used_at: None,
            icon: None,
            session: None,
        };
        (dir, conn)
    }

    #[tokio::test]
    async fn preview_caps_rows_and_fetch_writes_everything() {
        let (_dir, conn) = sqlite_connection();
        let p = preview(&conn, None, "SELECT n, s FROM t ORDER BY n")
            .await
            .unwrap();
        assert_eq!(p.value.rows.len(), PREVIEW_ROWS);
        assert!(p.value.truncated);

        let mut ticks = 0;
        let f = fetch(&conn, None, "SELECT n, s FROM t ORDER BY n", "f-1", |_| {
            ticks += 1
        })
        .await
        .unwrap();
        assert_eq!(f.value.row_count, 250);
        assert_eq!(f.value.columns, vec!["n", "s"]);
        let text = std::fs::read_to_string(&f.value.temp_path).unwrap();
        assert!(text.starts_with("n,s\n1,v1\n"));
        assert_eq!(text.lines().count(), 251);
        std::fs::remove_file(&f.value.temp_path).unwrap();
        assert_eq!(ticks, 0, "progress fires every 5,000 rows");
    }

    #[tokio::test]
    async fn bad_sql_fails_before_touching_the_database() {
        let (_dir, conn) = sqlite_connection();
        assert!(preview(&conn, None, "DROP TABLE t").await.is_err());
        assert!(fetch(&conn, None, "SELECT 1", "../x", |_| {})
            .await
            .is_err());
    }
}
