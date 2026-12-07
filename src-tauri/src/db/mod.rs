use crate::error::AppError;
use rusqlite::{Connection, OpenFlags};
use std::path::Path;

pub mod migrations;

/// Open (or create) a **workspace** database at `path` and run all pending
/// migrations. Returns a fatal `AppError::Migration` on any failure so the
/// caller can refuse to start the application in a writable state.
///
/// Connection-level PRAGMAs (WAL, foreign_keys, busy_timeout) are applied
/// here — before migrations — because:
/// - `journal_mode = WAL` cannot be set inside a transaction.
/// - `foreign_keys` is a per-connection setting that must be ON before any DML.
/// - `busy_timeout` must be set before any locking can occur.
pub fn open(path: &Path) -> Result<Connection, AppError> {
    open_with(path, migrations::run)
}

/// Open (or create) the **application-level** database (`<app_data>/Eidon/app.db`).
///
/// 它只装跨工作区的状态（AI 端点 / 身份会话），所以只跑全局那几条迁移。
/// 内核**不种**任何端点（OS-04）：内部版的托管端点由插件在启动时幂等种下
/// （插件目录里的 `seed`，OS-05）。
pub fn open_global(path: &Path) -> Result<Connection, AppError> {
    open_with(path, migrations::run_global)
}

fn open_with(
    path: &Path,
    migrate: fn(&mut Connection) -> Result<(), AppError>,
) -> Result<Connection, AppError> {
    let mut conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE
            | OpenFlags::SQLITE_OPEN_CREATE
            | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;

    configure(&conn)?;
    migrate(&mut conn)?;
    Ok(conn)
}

/// Apply all connection-level PRAGMAs.
/// Called once per connection, always before any transactions.
fn configure(conn: &Connection) -> Result<(), AppError> {
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = 5000;",
    )?;
    Ok(())
}

/// Open an in-memory database with connection-level PRAGMAs applied.
/// Used in tests that need the full connection setup without a migration run.
#[cfg(test)]
pub fn open_in_memory_configured() -> Result<Connection, AppError> {
    let conn = Connection::open_in_memory()?;
    // WAL is a no-op on :memory: but applying it proves the configure() path
    // doesn't blow up on in-memory connections either.
    configure(&conn)?;
    Ok(conn)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn fresh_db() -> (Connection, TempDir) {
        let dir = TempDir::new().expect("tempdir");
        let conn = open(&dir.path().join("test.db")).expect("open");
        (conn, dir)
    }

    /// 迁移号必须严格递增：编号重复或用回已发布过的号，会让 runner 把新迁移当成
    /// 「已应用」直接跳过，静默失效（真实踩到过：23 被一支已 revert 的功能占过，
    /// 于是新加的 023 永远不执行）。
    #[test]
    fn migration_versions_are_strictly_increasing() {
        let mut last = 0;
        for m in crate::db::migrations::versions() {
            assert!(
                m > last,
                "migration version {m} is not greater than the previous {last}"
            );
            last = m;
        }
        assert!(last >= 24, "expected the plugin source-detail migration");
    }

    /// 应用级库只装跨工作区那几张表：页面 / 画布 / 会话不在里面；
    /// 内核不种端点（公开版第一次打开时端点列表是空的）。
    #[test]
    fn global_db_has_only_global_tables() {
        let dir = TempDir::new().expect("tempdir");
        let conn = open_global(&dir.path().join("app.db")).expect("open global");
        let v: u32 = conn
            .query_row(
                "SELECT COALESCE(MAX(version), 0) FROM _schema_versions;",
                [],
                |r| r.get(0),
            )
            .expect("version");
        assert_eq!(v, 60, "global schema stops at the last global migration");

        let connections: i64 = conn
            .query_row("SELECT COUNT(*) FROM data_connections;", [], |r| r.get(0))
            .expect("data_connections is a global table");
        assert_eq!(connections, 0);

        let endpoints: i64 = conn
            .query_row("SELECT COUNT(*) FROM ai_endpoints;", [], |r| r.get(0))
            .expect("endpoints");
        assert_eq!(endpoints, 0, "the core seeds no endpoint");

        for table in ["canvas_pages", "projects", "app_settings", "connection_checks"] {
            let found: Option<i64> = conn
                .query_row(
                    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1;",
                    [table],
                    |r| r.get(0),
                )
                .ok();
            assert!(found.is_none(), "{table} must not live in app.db");
        }
    }

    #[test]
    fn fresh_db_initialises_successfully() {
        let (_conn, _dir) = fresh_db();
        // reaching here without panic = success
    }

    #[test]
    fn migrations_apply_on_fresh_db() {
        let (conn, _dir) = fresh_db();
        let v: u32 = conn
            .query_row(
                "SELECT COALESCE(MAX(version), 0) FROM _schema_versions;",
                [],
                |r| r.get(0),
            )
            .expect("query version");
        assert!(v >= 1, "at least migration 001 must have been applied");
    }

    #[test]
    fn reopening_does_not_rerun_migrations() {
        let dir = TempDir::new().expect("tempdir");
        let path = dir.path().join("test.db");

        let conn1 = open(&path).expect("first open");
        let v1: u32 = conn1
            .query_row(
                "SELECT COALESCE(MAX(version), 0) FROM _schema_versions;",
                [],
                |r| r.get(0),
            )
            .unwrap();
        drop(conn1);

        let conn2 = open(&path).expect("second open");
        let v2: u32 = conn2
            .query_row(
                "SELECT COALESCE(MAX(version), 0) FROM _schema_versions;",
                [],
                |r| r.get(0),
            )
            .unwrap();

        assert_eq!(v1, v2, "version must not change on re-open");
    }

    #[test]
    fn foreign_keys_are_enabled() {
        let (conn, _dir) = fresh_db();
        let fk: u32 = conn
            .query_row("PRAGMA foreign_keys;", [], |r| r.get(0))
            .expect("pragma");
        assert_eq!(fk, 1, "foreign_keys must be ON");
    }

    #[test]
    fn journal_mode_is_wal() {
        let (conn, _dir) = fresh_db();
        let mode: String = conn
            .query_row("PRAGMA journal_mode;", [], |r| r.get(0))
            .expect("pragma");
        assert_eq!(mode, "wal", "journal_mode must be wal");
    }
}
