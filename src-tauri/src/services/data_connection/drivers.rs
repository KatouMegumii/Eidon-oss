//! 三种数据库的只读查询（OS-04b）。
//!
//! 只读两层：执行前 `sql_guard::validate_read_only`（单条、只读语句），连上之后再把会话设成
//! 只读事务（PostgreSQL / MySQL 的 `READ ONLY`，SQLite 用只读方式打开文件）。界面上另外建议用户
//! 配一个只读账号 —— 这是第三层，也是最可靠的一层。
//!
//! 结果一律按**文本**取（PostgreSQL 的 simple query、MySQL 的文本协议本来就是文本），
//! 交给 [`RowSink`]：预览收前 N 行，完整结果写 CSV，类型由内核的导入流水线再推断。
//! 这里不拿 DB 锁、不碰 Keychain：密钥由调用方先取好传进来。

use std::time::Duration;

use futures_util::{pin_mut, StreamExt};

use crate::domain::data_connection::{ConnectionConfig, ServerConfig, SqliteConfig, TlsMode};
use crate::error::AppError;

/// 结果去哪儿。返回 `Ok(false)` = 够了，驱动就停（并断开，服务端随之取消查询）。
pub trait RowSink: Send {
    fn columns(&mut self, columns: Vec<String>) -> Result<(), AppError>;
    fn row(&mut self, cells: Vec<Option<String>>) -> Result<bool, AppError>;
}

const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);

/// 用户写的 SQL：单条只读，去掉结尾分号（要往外再包一层 LIMIT）。
pub fn checked_sql(sql: &str) -> Result<String, AppError> {
    crate::services::sql_guard::validate_read_only(sql)
        .map_err(|reasons| AppError::InvalidInput(reasons.join("；")))?;
    Ok(
        crate::services::sql_guard::without_trailing_semicolon(sql.trim())
            .trim()
            .to_string(),
    )
}

/// 预览：外面包一层 LIMIT（多取一行，好知道是不是还有）。三种库都认这个写法。
pub fn preview_sql(sql: &str, limit: usize) -> String {
    format!(
        "SELECT * FROM (\n{sql}\n) AS eidon_preview LIMIT {}",
        limit + 1
    )
}

fn db_error(what: &str, e: impl std::fmt::Display) -> AppError {
    // 驱动的错误文本可能带主机名，但不会带密码；仍然过一遍脱敏。
    AppError::InvalidInput(format!(
        "{what}：{}",
        crate::error::redact_body(&e.to_string())
    ))
}

/// 测试连接：连上、跑一句 `SELECT 1`。
pub async fn test(config: &ConnectionConfig, secret: Option<&str>) -> Result<(), AppError> {
    struct Discard;
    impl RowSink for Discard {
        fn columns(&mut self, _: Vec<String>) -> Result<(), AppError> {
            Ok(())
        }
        fn row(&mut self, _: Vec<Option<String>>) -> Result<bool, AppError> {
            Ok(false)
        }
    }
    run(config, secret, "SELECT 1", &mut Discard).await
}

/// 跑一句（已校验过的）SQL，把结果交给 `sink`。
pub async fn run(
    config: &ConnectionConfig,
    secret: Option<&str>,
    sql: &str,
    sink: &mut dyn RowSink,
) -> Result<(), AppError> {
    match config {
        ConnectionConfig::Postgres(c) => postgres(c, secret, sql, sink).await,
        ConnectionConfig::Mysql(c) => mysql(c, secret, sql, sink).await,
        ConnectionConfig::Sqlite(c) => sqlite(c.clone(), sql.to_string(), sink).await,
        ConnectionConfig::Mcp(_) | ConnectionConfig::Http(_) => Err(AppError::Internal(
            "MCP / HTTP 连接走各自的驱动，不走数据库驱动".into(),
        )),
    }
}

// ── PostgreSQL ───────────────────────────────────────────────────────────

async fn postgres(
    c: &ServerConfig,
    secret: Option<&str>,
    sql: &str,
    sink: &mut dyn RowSink,
) -> Result<(), AppError> {
    use tokio_postgres::config::SslMode;
    use tokio_postgres::SimpleQueryMessage;

    let mut cfg = tokio_postgres::Config::new();
    cfg.host(&c.host)
        .port(c.port.unwrap_or(5432))
        .dbname(&c.database)
        .user(&c.user)
        .application_name("eidon")
        .connect_timeout(CONNECT_TIMEOUT)
        .ssl_mode(match c.tls {
            TlsMode::Disable => SslMode::Disable,
            TlsMode::Prefer => SslMode::Prefer,
            TlsMode::Require => SslMode::Require,
        });
    if let Some(pw) = secret {
        cfg.password(pw);
    }
    let tls = native_tls::TlsConnector::new().map_err(|e| db_error("初始化 TLS 失败", e))?;
    let (client, connection) = cfg
        .connect(postgres_native_tls::MakeTlsConnector::new(tls))
        .await
        .map_err(|e| db_error("连接 PostgreSQL 失败", e))?;
    // 连接的读写循环在后台跑；client 一丢，它就结束（服务端随之取消查询）。
    let driver = tokio::spawn(async move {
        if let Err(e) = connection.await {
            tracing::debug!(error = %e, "postgres connection closed");
        }
    });

    let result = async {
        client
            .batch_execute(
                "SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY; SET statement_timeout = '30min'",
            )
            .await
            .map_err(|e| db_error("设置只读会话失败", e))?;
        let stream = client
            .simple_query_raw(sql)
            .await
            .map_err(|e| db_error("查询失败", e))?;
        pin_mut!(stream);
        let mut sent_columns = false;
        while let Some(msg) = stream.next().await {
            match msg.map_err(|e| db_error("查询失败", e))? {
                SimpleQueryMessage::RowDescription(cols) => {
                    sink.columns(cols.iter().map(|c| c.name().to_string()).collect())?;
                    sent_columns = true;
                }
                SimpleQueryMessage::Row(row) => {
                    if !sent_columns {
                        sink.columns(row.columns().iter().map(|c| c.name().to_string()).collect())?;
                        sent_columns = true;
                    }
                    let cells = (0..row.len()).map(|i| row.get(i).map(String::from)).collect();
                    if !sink.row(cells)? {
                        break;
                    }
                }
                SimpleQueryMessage::CommandComplete(_) => {}
                _ => {}
            }
        }
        Ok::<(), AppError>(())
    }
    .await;
    drop(client);
    driver.abort();
    result
}

// ── MySQL（及 StarRocks / Doris / TiDB 等同协议服务）──────────────────────

fn mysql_cell(v: &mysql_async::Value) -> Option<String> {
    use mysql_async::Value;
    match v {
        Value::NULL => None,
        Value::Bytes(b) => Some(String::from_utf8_lossy(b).into_owned()),
        Value::Int(i) => Some(i.to_string()),
        Value::UInt(u) => Some(u.to_string()),
        Value::Float(f) => Some(f.to_string()),
        Value::Double(d) => Some(d.to_string()),
        Value::Date(y, mo, d, h, mi, s, us) => {
            Some(if *h == 0 && *mi == 0 && *s == 0 && *us == 0 {
                format!("{y:04}-{mo:02}-{d:02}")
            } else if *us == 0 {
                format!("{y:04}-{mo:02}-{d:02} {h:02}:{mi:02}:{s:02}")
            } else {
                format!("{y:04}-{mo:02}-{d:02} {h:02}:{mi:02}:{s:02}.{us:06}")
            })
        }
        Value::Time(neg, days, h, mi, s, us) => {
            let hours = *days * 24 + u32::from(*h);
            let sign = if *neg { "-" } else { "" };
            Some(if *us == 0 {
                format!("{sign}{hours:02}:{mi:02}:{s:02}")
            } else {
                format!("{sign}{hours:02}:{mi:02}:{s:02}.{us:06}")
            })
        }
    }
}

async fn mysql_connect(
    c: &ServerConfig,
    secret: Option<&str>,
    tls: bool,
) -> Result<mysql_async::Conn, mysql_async::Error> {
    let mut opts = mysql_async::OptsBuilder::default()
        .ip_or_hostname(c.host.clone())
        .tcp_port(c.port.unwrap_or(3306))
        .db_name(Some(c.database.clone()))
        .user(Some(c.user.clone()))
        .pass(secret.map(String::from));
    if tls {
        opts = opts.ssl_opts(Some(mysql_async::SslOpts::default()));
    }
    match tokio::time::timeout(CONNECT_TIMEOUT, mysql_async::Conn::new(opts)).await {
        Ok(conn) => conn,
        Err(_) => Err(mysql_async::Error::Other("连接超时".into())),
    }
}

async fn mysql(
    c: &ServerConfig,
    secret: Option<&str>,
    sql: &str,
    sink: &mut dyn RowSink,
) -> Result<(), AppError> {
    use mysql_async::prelude::Queryable;

    let mut conn = match c.tls {
        TlsMode::Disable => mysql_connect(c, secret, false).await,
        TlsMode::Require => mysql_connect(c, secret, true).await,
        // 不少同协议服务（老版本 StarRocks / Doris）不支持 TLS：加密连不上就退回明文。
        TlsMode::Prefer => match mysql_connect(c, secret, true).await {
            Ok(conn) => Ok(conn),
            Err(_) => mysql_connect(c, secret, false).await,
        },
    }
    .map_err(|e| db_error("连接 MySQL 失败", e))?;

    let result = async {
        // 只读会话；不是每个同协议服务都认（StarRocks 不认），认不了就靠 SQL 校验 + 只读账号。
        if let Err(e) = conn.query_drop("SET SESSION TRANSACTION READ ONLY").await {
            tracing::debug!(error = %e, "mysql: read-only session not supported");
        }
        let mut result = conn
            .query_iter(sql)
            .await
            .map_err(|e| db_error("查询失败", e))?;
        let columns: Vec<String> = result
            .columns_ref()
            .iter()
            .map(|c| c.name_str().into_owned())
            .collect();
        sink.columns(columns)?;
        while let Some(row) = result.next().await.map_err(|e| db_error("查询失败", e))? {
            let cells = (0..row.len())
                .map(|i| row.as_ref(i).and_then(mysql_cell))
                .collect();
            if !sink.row(cells)? {
                break;
            }
        }
        Ok::<(), AppError>(())
    }
    .await;
    // 提前停下时结果集还没读完，直接断开即可（服务端随之结束这次查询）。
    let _ = conn.disconnect().await;
    result
}

// ── SQLite（本机文件，只读打开）──────────────────────────────────────────

fn sqlite_cell(v: rusqlite::types::ValueRef<'_>) -> Option<String> {
    use rusqlite::types::ValueRef;
    match v {
        ValueRef::Null => None,
        ValueRef::Integer(i) => Some(i.to_string()),
        ValueRef::Real(f) => Some(f.to_string()),
        ValueRef::Text(t) => Some(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(b) => Some(format!("<{} 字节>", b.len())),
    }
}

async fn sqlite(c: SqliteConfig, sql: String, sink: &mut dyn RowSink) -> Result<(), AppError> {
    // rusqlite 是同步的：放进 spawn_blocking，结果按批送回来（sink 不是 'static，不能整个搬过去）。
    let (tx, mut rx) = tokio::sync::mpsc::channel::<SqliteMsg>(16);
    let worker = tokio::task::spawn_blocking(move || sqlite_worker(&c, &sql, &tx));
    let mut stopped = false;
    while let Some(msg) = rx.recv().await {
        match msg {
            SqliteMsg::Columns(cols) => sink.columns(cols)?,
            SqliteMsg::Rows(rows) => {
                for cells in rows {
                    if !sink.row(cells)? {
                        stopped = true;
                        break;
                    }
                }
                if stopped {
                    break;
                }
            }
        }
    }
    drop(rx); // worker 下次发送失败就停
    match worker.await {
        Ok(Ok(())) => Ok(()),
        Ok(Err(e)) if stopped => {
            tracing::debug!(error = %e, "sqlite worker stopped after the sink was full");
            Ok(())
        }
        Ok(Err(e)) => Err(e),
        Err(e) => Err(AppError::Internal(format!("sqlite worker: {e}"))),
    }
}

enum SqliteMsg {
    Columns(Vec<String>),
    Rows(Vec<Vec<Option<String>>>),
}

fn sqlite_worker(
    c: &SqliteConfig,
    sql: &str,
    tx: &tokio::sync::mpsc::Sender<SqliteMsg>,
) -> Result<(), AppError> {
    use rusqlite::OpenFlags;
    let conn = rusqlite::Connection::open_with_flags(
        &c.path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| db_error("打开 SQLite 文件失败", e))?;
    conn.busy_timeout(Duration::from_secs(5))
        .map_err(|e| db_error("打开 SQLite 文件失败", e))?;
    let mut stmt = conn.prepare(sql).map_err(|e| db_error("查询失败", e))?;
    if !stmt.readonly() {
        return Err(AppError::InvalidInput("只允许只读查询".into()));
    }
    let columns: Vec<String> = stmt.column_names().into_iter().map(String::from).collect();
    let width = columns.len();
    if tx.blocking_send(SqliteMsg::Columns(columns)).is_err() {
        return Ok(());
    }
    let mut rows = stmt.query([]).map_err(|e| db_error("查询失败", e))?;
    let mut batch = Vec::with_capacity(512);
    while let Some(row) = rows.next().map_err(|e| db_error("查询失败", e))? {
        let cells = (0..width)
            .map(|i| row.get_ref(i).ok().and_then(sqlite_cell))
            .collect();
        batch.push(cells);
        if batch.len() >= 512
            && tx
                .blocking_send(SqliteMsg::Rows(std::mem::take(&mut batch)))
                .is_err()
        {
            return Ok(());
        }
    }
    if !batch.is_empty() {
        let _ = tx.blocking_send(SqliteMsg::Rows(batch));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::data_connection::sink::PreviewSink;

    fn sqlite_fixture() -> (tempfile::TempDir, ConnectionConfig) {
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("shop.db");
        let conn = rusqlite::Connection::open(&path).unwrap();
        conn.execute_batch(
            "CREATE TABLE orders (id INTEGER, city TEXT, amount REAL, note TEXT);
             INSERT INTO orders VALUES (1, '上海', 12.5, NULL), (2, '北京', 3, 'x'), (3, '上海', 7.25, '');",
        )
        .unwrap();
        let cfg = ConnectionConfig::Sqlite(SqliteConfig {
            path: path.to_string_lossy().into(),
        });
        (dir, cfg)
    }

    #[tokio::test]
    async fn sqlite_preview_returns_text_cells_and_nulls() {
        let (_dir, cfg) = sqlite_fixture();
        let sql = checked_sql("SELECT id, city, amount, note FROM orders ORDER BY id;").unwrap();
        let mut sink = PreviewSink::new(2);
        run(&cfg, None, &preview_sql(&sql, 2), &mut sink)
            .await
            .unwrap();
        let table = sink.into_table();
        assert_eq!(table.columns, vec!["id", "city", "amount", "note"]);
        assert_eq!(table.rows.len(), 2);
        assert!(table.truncated, "3 rows behind a limit of 2");
        assert_eq!(table.rows[0][1].as_deref(), Some("上海"));
        assert_eq!(table.rows[0][3], None, "NULL stays NULL");
    }

    #[tokio::test]
    async fn sqlite_refuses_writes_even_if_the_guard_were_bypassed() {
        let (_dir, cfg) = sqlite_fixture();
        let mut sink = PreviewSink::new(10);
        let err = run(&cfg, None, "DELETE FROM orders", &mut sink)
            .await
            .unwrap_err();
        assert!(
            err.user_message().contains("只读"),
            "{}",
            err.user_message()
        );
    }

    #[test]
    fn guard_rejects_multiple_or_writing_statements() {
        assert!(checked_sql("SELECT 1; DROP TABLE x").is_err());
        assert!(checked_sql("UPDATE t SET a = 1").is_err());
        assert_eq!(checked_sql(" SELECT 1 ; ").unwrap(), "SELECT 1");
    }

    #[test]
    fn mysql_dates_and_times_render_like_the_text_protocol() {
        use mysql_async::Value;
        assert_eq!(
            mysql_cell(&Value::Date(2026, 12, 1, 0, 0, 0, 0)).as_deref(),
            Some("2026-12-01")
        );
        assert_eq!(
            mysql_cell(&Value::Date(2026, 12, 1, 8, 5, 3, 0)).as_deref(),
            Some("2026-12-01 08:05:03")
        );
        assert_eq!(
            mysql_cell(&Value::Time(true, 1, 2, 3, 4, 0)).as_deref(),
            Some("-26:03:04")
        );
        assert_eq!(mysql_cell(&Value::NULL), None);
        assert_eq!(
            mysql_cell(&Value::Bytes(b"abc".to_vec())).as_deref(),
            Some("abc")
        );
    }
}
