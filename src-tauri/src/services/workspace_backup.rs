//! 启动快照（2026-11-17，Step 03）。
//!
//! 每次启动把工作区的**身份清单 + 元数据库**复制一份到 `<workspace>/.eidon/backups/snapshots/<时间戳>/`：
//! - 库走 SQLite 的 `VACUUM INTO`（会读出 `-wal` 里已提交的页，产出干净的库；
//!   直接 `cp` 主库会得到旧快照，`docs/ENGINEERING.md` §8.2）；
//! - 清单 `eidon.workspace.json` 一起拷（恢复时用来确认这是同一个工作区）；
//! - **不拷 datasets / projects**：那是几百 MB 的用户数据，快照只负责"库坏了还能找回
//!   结构"，完整备份走 `scripts/backup-workspace.sh`。
//!
//! 保留最近 7 份（`KEEP_SNAPSHOTS`）。失败只记日志、不阻断启动 —— 备份是保险，不是门槛。

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection};
use serde::Serialize;

use crate::error::AppError;

/// 快照根（相对工作区）：`.eidon/backups/snapshots`。与迁移备份（`.eidon/backups/` 下的文件）分开。
pub const SNAPSHOT_SUBDIR: &str = "snapshots";
/// 保留份数（只删我们自己建的、名字像时间戳的目录）。
pub const KEEP_SNAPSHOTS: usize = 7;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct SnapshotInfo {
    /// 快照目录（绝对路径）。
    pub path: String,
    /// unix 秒。
    pub created_at: i64,
    /// 复制出来的 `workspace.db` 字节数。
    pub db_bytes: u64,
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn snapshots_dir(workspace_root: &Path) -> PathBuf {
    workspace_root
        .join(".eidon")
        .join("backups")
        .join(SNAPSHOT_SUBDIR)
}

/// 快照目录名：`YYYYMMDD-HHMMSS`（UTC，SQLite `strftime`）。同一秒重启就加 `-2`、`-3`。
fn next_name(conn: &Connection, dir: &Path) -> Result<String, AppError> {
    let base: String = conn.query_row("SELECT strftime('%Y%m%d-%H%M%S','now');", [], |r| r.get(0))?;
    if !dir.join(&base).exists() {
        return Ok(base);
    }
    for n in 2..100 {
        let candidate = format!("{base}-{n}");
        if !dir.join(&candidate).exists() {
            return Ok(candidate);
        }
    }
    Err(AppError::Internal("快照目录名冲突".into()))
}

fn is_snapshot_name(name: &str) -> bool {
    // `YYYYMMDD-HHMMSS` 或同一秒的第二份 `...-2`。只认这种形状：
    // 保留策略会删目录，绝不能把用户误放进来的同名目录当成快照。
    let mut parts = name.split('-');
    let (Some(date), Some(time)) = (parts.next(), parts.next()) else {
        return false;
    };
    let suffix_ok = match parts.next() {
        None => true,
        Some(n) => !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()),
    };
    parts.next().is_none()
        && suffix_ok
        && date.len() == 8
        && date.chars().all(|c| c.is_ascii_digit())
        && time.len() == 6
        && time.chars().all(|c| c.is_ascii_digit())
}

/// 只保留最近 `keep` 份（按目录名倒序 = 时间倒序）。
fn prune(dir: &Path, keep: usize) -> Result<usize, AppError> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Ok(0);
    };
    let mut names: Vec<String> = entries
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| e.file_name().to_str().map(str::to_string))
        .filter(|name| is_snapshot_name(name))
        .collect();
    names.sort();
    names.reverse();
    let mut removed = 0usize;
    for name in names.into_iter().skip(keep) {
        fs::remove_dir_all(dir.join(name))?;
        removed += 1;
    }
    Ok(removed)
}

/// 打一份启动快照。返回 `None` 表示这秒已经有一份（不重复打）。
pub fn snapshot_on_start(
    conn: &Connection,
    workspace_root: &Path,
    manifest_path: &Path,
) -> Result<Option<SnapshotInfo>, AppError> {
    let dir = snapshots_dir(workspace_root);
    fs::create_dir_all(&dir)?;
    let name = next_name(conn, &dir)?;
    let target = dir.join(&name);
    let tmp = dir.join(format!(".{name}.tmp"));
    if tmp.exists() {
        fs::remove_dir_all(&tmp)?;
    }
    fs::create_dir_all(&tmp)?;

    let db_copy = tmp.join("workspace.db");
    // VACUUM INTO 要求目标不存在；tmp 目录刚刚建空。
    conn.execute(
        "VACUUM INTO ?1;",
        params![db_copy.to_string_lossy().to_string()],
    )?;
    fs::copy(manifest_path, tmp.join("eidon.workspace.json"))?;

    let db_bytes = fs::metadata(&db_copy)?.len();
    let meta = serde_json::json!({
        "created_at": now_secs(),
        "database": "workspace.db",
        "manifest": "eidon.workspace.json",
        "db_bytes": db_bytes,
    });
    fs::write(
        tmp.join("snapshot.json"),
        serde_json::to_string_pretty(&meta)
            .map_err(|e| AppError::Internal(format!("快照元信息序列化失败：{e}")))?,
    )?;

    fs::rename(&tmp, &target)?;
    prune(&dir, KEEP_SNAPSHOTS)?;
    tracing::info!(path = %target.display(), db_bytes, "workspace snapshot written");
    Ok(Some(SnapshotInfo {
        path: target.to_string_lossy().to_string(),
        created_at: now_secs(),
        db_bytes,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;
    use crate::domain::project::CreateProject;
    use crate::repo::project::{ProjectRepository, SqliteProjectRepo};
    use tempfile::TempDir;

    fn workspace() -> (TempDir, PathBuf, PathBuf) {
        let dir = TempDir::new().unwrap();
        let root = dir.path().join("ws");
        std::fs::create_dir_all(root.join(".eidon")).unwrap();
        let db = root.join(".eidon/workspace.db");
        let mut conn = rusqlite::Connection::open(&db).unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        migrations::run(&mut conn).unwrap();
        std::fs::write(root.join("eidon.workspace.json"), "{}").unwrap();
        drop(conn);
        (dir, root, db)
    }

    #[test]
    fn snapshot_copies_the_database_and_is_readable() {
        let (_dir, root, _db_path) = workspace();
        let conn = rusqlite::Connection::open(root.join(".eidon/workspace.db")).unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        let pid = SqliteProjectRepo(&conn)
            .create(CreateProject {
                name: "快照项目".into(),
                description: "d".into(),
            })
            .unwrap()
            .id;

        let info = snapshot_on_start(&conn, &root, &root.join("eidon.workspace.json"))
            .unwrap()
            .expect("snapshot");
        let snapshot_db = Path::new(&info.path).join("workspace.db");
        assert!(snapshot_db.is_file());
        assert!(Path::new(&info.path).join("eidon.workspace.json").is_file());
        assert!(Path::new(&info.path).join("snapshot.json").is_file());

        // 快照库能打开，项目行也在（不是 0 字节 / 旧快照）。
        let copy = rusqlite::Connection::open(&snapshot_db).unwrap();
        let found: i64 = copy
            .query_row("SELECT COUNT(*) FROM projects WHERE id = ?1;", [&pid], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(found, 1);
    }

    #[test]
    fn keeps_only_the_newest_seven() {
        let (_dir, root, _db_path) = workspace();
        let conn = rusqlite::Connection::open(root.join(".eidon/workspace.db")).unwrap();
        let manifests = root.join("eidon.workspace.json");
        for _ in 0..9 {
            snapshot_on_start(&conn, &root, &manifests).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        let dir = snapshots_dir(&root);
        let count = fs::read_dir(&dir).unwrap().flatten().filter(|e| e.path().is_dir()).count();
        assert_eq!(count, KEEP_SNAPSHOTS);
    }

    #[test]
    fn prune_ignores_foreign_directories_and_files() {
        let (_dir, root, _db_path) = workspace();
        let dir = snapshots_dir(&root);
        fs::create_dir_all(dir.join("migration-backup")).unwrap();
        fs::create_dir_all(dir.join("20260101-notes")).unwrap();
        fs::write(dir.join("keep.txt"), "x").unwrap();
        assert_eq!(prune(&dir, 0).unwrap(), 0, "不该删掉不认识的目录");
        assert!(dir.join("migration-backup").is_dir());
        assert!(dir.join("20260101-notes").is_dir());
        assert!(dir.join("keep.txt").is_file());
    }

}
