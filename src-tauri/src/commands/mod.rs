pub mod agent_goal;
pub mod agent_memory;
pub mod agent_session;
pub mod dataset;
pub mod export;
pub mod file_ingest;
pub mod health;
pub mod import_job;
pub mod local_profile;
pub mod local_sql;
pub mod model;
pub mod page;
pub mod page_layout;
pub mod project;
pub mod sidebar_prefs;
pub mod sql_files;
pub mod trash;
pub mod workspace;

use crate::error::{AppError, CommandError};
use crate::state::AppState;
use rusqlite::Connection;
use std::ops::Deref;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, MutexGuard};

/// 取数据库锁 —— **全仓唯一一份**。
///
/// 2026-10-14 code review 之前，`connection` / `dataset` / `model` / `page` / `page_layout`
/// 五个命令模块**各抄了一份**（共 78 个调用点），逐字节相同、只是名字与错误类型不同。
///
/// 泛型收 `Deref<Target = AppState>`：命令参数是 `State<'_, AppState>`，
/// 内部调用拿到的是 `&AppState`，两种写法都能直接用。
///
/// 锁中毒一律是 `AppError::Internal` —— 那是"进程状态坏了"，不是用户输入问题。
pub(crate) fn db_lock<S: Deref<Target = AppState>>(state: &S) -> Result<DbGuard<'_>, AppError> {
    let guard = state
        .db
        .lock()
        .map_err(|_| AppError::Internal("db mutex poisoned".into()))?;
    Ok(DbGuard {
        guard,
        datasets_dir: state.datasets_dir.clone(),
        dirty: state.dataset_dirty.clone(),
    })
}

/// 工作区库的锁守卫：命令结束、放锁**之前**把脏数据集刷成文件（P3a）。
///
/// 为什么挂在守卫上而不是每条命令自己写一遍：数据集写路径散在导入流水线、字段设置、
/// 模型版本、链接里；漏一条就静默落后。SQLite 的 update hook 只负责置一个原子位，
/// 真正的落盘在唯一出口（放锁）做一次。
pub(crate) struct DbGuard<'a> {
    guard: MutexGuard<'a, Connection>,
    datasets_dir: PathBuf,
    dirty: Arc<AtomicBool>,
}

impl Deref for DbGuard<'_> {
    type Target = Connection;

    fn deref(&self) -> &Connection {
        &self.guard
    }
}

impl Drop for DbGuard<'_> {
    fn drop(&mut self) {
        if !self.dirty.swap(false, Ordering::Relaxed) {
            return;
        }
        if let Err(e) = crate::services::dataset_store::sync_all(&self.guard, &self.datasets_dir) {
            tracing::warn!(error = %e, "dataset metadata flush failed");
        }
    }
}

/// 同上，但给 `CommandResult` 那一族命令用。
///
/// **不能直接 `.into()` 了事**：`From<AppError> for CommandError` 里带一句
/// `tracing::error!`（`error.rs:88`）—— 走 `CommandError` 的命令会把中毒记进日志，
/// 走 `AppError` 的不会。合并时把这个差异保留下来，没有"顺手统一"。
pub(crate) fn db_lock_cmd<S: Deref<Target = AppState>>(
    state: &S,
) -> Result<DbGuard<'_>, CommandError> {
    db_lock(state).map_err(CommandError::from)
}

/// 取**应用级**库（`<app_data>/Eidon/app.db`）的锁。
///
/// 这一份只给"跨工作区"的命令用：AI 端点、本机资料、插件的身份会话。
/// 换工作区时它们必须还在 —— 所以不能跟工作区库共用一把锁/一个文件。
/// （侧栏偏好不在这里：它引用项目 / 会话 id，属于某个工作区自己的状态。）
pub(crate) fn global_db_lock<S: std::ops::Deref<Target = AppState>>(
    state: &S,
) -> Result<MutexGuard<'_, Connection>, AppError> {
    state
        .global_db
        .lock()
        .map_err(|_| AppError::Internal("global db mutex poisoned".into()))
}

pub(crate) fn global_db_lock_cmd<S: std::ops::Deref<Target = AppState>>(
    state: &S,
) -> Result<MutexGuard<'_, Connection>, CommandError> {
    global_db_lock(state).map_err(CommandError::from)
}
pub mod ai_endpoint;
pub mod data_connection;
pub mod icons;
pub mod secrets;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use crate::domain::workspace::WorkspaceInfo;
    use tempfile::TempDir;

    /// 写数据集 → 放锁 → 文件已经在磁盘上（`DbGuard` 的唯一职责）。
    #[test]
    fn dropping_the_db_guard_flushes_dataset_files() {
        let dir = TempDir::new().unwrap();
        let root = dir.path().join("ws");
        std::fs::create_dir_all(root.join("datasets")).unwrap();
        let conn = db::open(&dir.path().join("ws.db")).unwrap();
        let global = db::open_global(&dir.path().join("app.db")).unwrap();
        let workspace = WorkspaceInfo {
            schema_version: 1,
            id: "w".into(),
            name: "ws".into(),
            created_at: 1,
            root: root.to_string_lossy().to_string(),
            db_path: root
                .join(".eidon/workspace.db")
                .to_string_lossy()
                .to_string(),
            projects_dir: root.join("projects").to_string_lossy().to_string(),
            datasets_dir: root.join("datasets").to_string_lossy().to_string(),
            sql_dir: root.join("sql").to_string_lossy().to_string(),
        };
        let state = AppState::new(conn, global, workspace, dir.path().to_path_buf());

        {
            let state_ref = &state;
            let conn = db_lock(&state_ref).unwrap();
            conn.execute(
                "INSERT INTO datasets (id, name, source_kind) VALUES ('ds1', '订单', 'file');",
                [],
            )
            .unwrap();
            assert!(!root.join("datasets/ds1/dataset.json").exists());
        }
        // 锁放掉之后才落盘
        assert!(root.join("datasets/ds1/dataset.json").exists());
    }
}
