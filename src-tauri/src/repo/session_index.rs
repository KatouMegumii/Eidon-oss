//! `session_index`：会话列表的**可重建读缓存**（迁移 054）。
//!
//! 文件是真相；这张表只存列表要的元信息 + 对账用的 `mtime_ms` / `size`。
//! 任何一条对不上都可以按文件重建（`services::session_store::reconcile_index`）。

use std::collections::{HashMap, HashSet};

use rusqlite::{params, Connection};

use crate::domain::agent_session::{AgentSession, ContextComposition};
use crate::error::AppError;

pub struct SqliteSessionIndexRepo<'a>(pub &'a Connection);

impl SqliteSessionIndexRepo<'_> {
    pub fn upsert(
        &self,
        session: &AgentSession,
        file_name: &str,
        mtime_ms: i64,
        size: i64,
    ) -> Result<(), AppError> {
        let composition = session
            .context_composition
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| AppError::Internal(format!("上下文分项序列化失败：{e}")))?;
        self.0.execute(
            "INSERT INTO session_index
                 (id, project_id, title, created_at, updated_at, message_count, status,
                  last_run_at, last_duration_ms, last_tokens, model, thinking_level,
                  pinned, archived, goal, context_composition, file_name, mtime_ms, size)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
             ON CONFLICT(id) DO UPDATE SET
                 project_id = excluded.project_id,
                 title = excluded.title,
                 created_at = excluded.created_at,
                 updated_at = excluded.updated_at,
                 message_count = excluded.message_count,
                 status = excluded.status,
                 last_run_at = excluded.last_run_at,
                 last_duration_ms = excluded.last_duration_ms,
                 last_tokens = excluded.last_tokens,
                 model = excluded.model,
                 thinking_level = excluded.thinking_level,
                 pinned = excluded.pinned,
                 archived = excluded.archived,
                 goal = excluded.goal,
                 context_composition = excluded.context_composition,
                 file_name = excluded.file_name,
                 mtime_ms = excluded.mtime_ms,
                 size = excluded.size;",
            params![
                session.id,
                session.project_id,
                session.title,
                session.created_at,
                session.updated_at,
                session.message_count,
                session.status,
                session.last_run_at,
                session.last_duration_ms,
                session.last_tokens,
                session.model,
                session.thinking_level,
                session.pinned as i64,
                session.archived as i64,
                session.goal,
                composition,
                file_name,
                mtime_ms,
                size
            ],
        )?;
        Ok(())
    }

    pub fn delete(&self, id: &str) -> Result<(), AppError> {
        self.0
            .execute("DELETE FROM session_index WHERE id = ?1;", [id])?;
        Ok(())
    }

    pub fn clear(&self) -> Result<(), AppError> {
        self.0.execute("DELETE FROM session_index;", [])?;
        Ok(())
    }

    /// 对账用：id → (mtime_ms, size)。
    pub fn list_meta(&self) -> Result<HashMap<String, (i64, i64)>, AppError> {
        let mut stmt = self
            .0
            .prepare("SELECT id, mtime_ms, size FROM session_index;")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?;
        rows.collect::<Result<HashMap<_, _>, _>>()
            .map_err(AppError::from)
    }

    /// 删掉这次对账没见到的行（文件被外部删了 / 改名了）。
    pub fn delete_missing(&self, seen: &HashSet<String>) -> Result<usize, AppError> {
        let mut stmt = self.0.prepare("SELECT id FROM session_index;")?;
        let ids: Vec<String> = stmt
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<Result<_, _>>()?;
        drop(stmt);
        let mut removed = 0;
        for id in ids {
            if !seen.contains(&id) {
                self.delete(&id)?;
                removed += 1;
            }
        }
        Ok(removed)
    }

    /// 列表：最近使用在前、置顶最前（与旧的文件扫描排序同一条口径）。
    pub fn list(&self, project_id: Option<&str>, limit: i64) -> Result<Vec<AgentSession>, AppError> {
        let limit = limit.max(0);
        let sql = match project_id {
            Some(_) => {
                "SELECT id, title, project_id, created_at, updated_at, message_count, status,
                        last_run_at, last_duration_ms, last_tokens, model, thinking_level,
                        context_composition, pinned, archived, goal
                 FROM session_index WHERE project_id = ?1
                 ORDER BY pinned DESC, updated_at DESC, id DESC LIMIT ?2;"
            }
            None => {
                "SELECT id, title, project_id, created_at, updated_at, message_count, status,
                        last_run_at, last_duration_ms, last_tokens, model, thinking_level,
                        context_composition, pinned, archived, goal
                 FROM session_index
                 ORDER BY pinned DESC, updated_at DESC, id DESC LIMIT ?1;"
            }
        };
        let mut stmt = self.0.prepare(sql)?;
        let map_row = |r: &rusqlite::Row<'_>| -> rusqlite::Result<AgentSession> {
            let composition_json: Option<String> = r.get(12)?;
            let context_composition = match composition_json {
                Some(raw) => match serde_json::from_str::<ContextComposition>(&raw) {
                    Ok(value) => Some(value),
                    Err(e) => {
                        tracing::warn!(error = %e, "session_index 上下文分项坏了 — 按空处理");
                        None
                    }
                },
                None => None,
            };
            Ok(AgentSession {
                id: r.get(0)?,
                title: r.get(1)?,
                project_id: r.get(2)?,
                created_at: r.get(3)?,
                updated_at: r.get(4)?,
                message_count: r.get(5)?,
                status: r.get(6)?,
                last_run_at: r.get(7)?,
                last_duration_ms: r.get(8)?,
                last_tokens: r.get(9)?,
                model: r.get(10)?,
                thinking_level: r.get(11)?,
                context_composition,
                pinned: r.get::<_, i64>(13)? != 0,
                archived: r.get::<_, i64>(14)? != 0,
                goal: r.get(15)?,
            })
        };
        let rows = match project_id {
            Some(pid) => stmt.query_map(params![pid, limit], map_row)?,
            None => stmt.query_map(params![limit], map_row)?,
        };
        rows.collect::<Result<Vec<_>, _>>().map_err(AppError::from)
    }

}
