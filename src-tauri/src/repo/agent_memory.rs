use crate::domain::agent_memory::{AgentMemory, MAX_MEMORY_ROWS};
use crate::error::AppError;
use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

pub trait AgentMemoryRepository {
    /// 最近更新的在前；`limit` 由调用方夹好。
    fn list(&self, limit: i64) -> Result<Vec<AgentMemory>, AppError>;
    fn count(&self) -> Result<i64, AppError>;
    /// 同一句话已经在里面时**更新那条的时间**（不新增一条重复记忆）。
    fn add(&self, text: &str, source: &str, now: i64) -> Result<AgentMemory, AppError>;
    /// 找不到返回 `Ok(false)`（调用方据此说"这条记忆不在了"，不当成成功）。
    fn remove(&self, id: &str) -> Result<bool, AppError>;
    /// 改一条记忆的正文（`created_at` 不动，`updated_at` 跟着改）；找不到返回 `Ok(None)`。
    fn update(&self, id: &str, text: &str, now: i64) -> Result<Option<AgentMemory>, AppError>;
}

pub struct SqliteAgentMemoryRepo<'a>(pub &'a Connection);

const COLS: &str = "id, text, source, created_at, updated_at";

fn row_to_memory(r: &rusqlite::Row<'_>) -> rusqlite::Result<AgentMemory> {
    Ok(AgentMemory {
        id: r.get(0)?,
        text: r.get(1)?,
        source: r.get(2)?,
        created_at: r.get(3)?,
        updated_at: r.get(4)?,
    })
}

impl AgentMemoryRepository for SqliteAgentMemoryRepo<'_> {
    fn list(&self, limit: i64) -> Result<Vec<AgentMemory>, AppError> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT {COLS} FROM agent_memories ORDER BY updated_at DESC, id DESC LIMIT ?1"
        ))?;
        let rows = stmt.query_map([limit], row_to_memory)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    fn count(&self) -> Result<i64, AppError> {
        Ok(self
            .0
            .query_row("SELECT COUNT(*) FROM agent_memories", [], |r| r.get(0))?)
    }

    fn add(&self, text: &str, source: &str, now: i64) -> Result<AgentMemory, AppError> {
        let existing: Option<AgentMemory> = self
            .0
            .query_row(
                &format!("SELECT {COLS} FROM agent_memories WHERE text = ?1"),
                [text],
                row_to_memory,
            )
            .optional()?;

        if let Some(memory) = existing {
            self.0.execute(
                "UPDATE agent_memories SET updated_at = ?1 WHERE id = ?2",
                params![now, memory.id],
            )?;
            return Ok(AgentMemory {
                updated_at: now,
                ..memory
            });
        }

        if self.count()? >= MAX_MEMORY_ROWS {
            return Err(AppError::InvalidInput(format!(
                "记忆已经存满（{MAX_MEMORY_ROWS} 条），先删几条再记"
            )));
        }

        let memory = AgentMemory {
            id: Uuid::new_v4().to_string(),
            text: text.to_string(),
            source: source.to_string(),
            created_at: now,
            updated_at: now,
        };
        self.0.execute(
            &format!("INSERT INTO agent_memories ({COLS}) VALUES (?1, ?2, ?3, ?4, ?5)"),
            params![
                memory.id,
                memory.text,
                memory.source,
                memory.created_at,
                memory.updated_at
            ],
        )?;
        Ok(memory)
    }

    fn remove(&self, id: &str) -> Result<bool, AppError> {
        let affected = self
            .0
            .execute("DELETE FROM agent_memories WHERE id = ?1", [id])?;
        Ok(affected > 0)
    }

    fn update(&self, id: &str, text: &str, now: i64) -> Result<Option<AgentMemory>, AppError> {
        let affected = self.0.execute(
            "UPDATE agent_memories SET text = ?1, updated_at = ?2 WHERE id = ?3",
            params![text, now, id],
        )?;
        if affected == 0 {
            return Ok(None);
        }
        Ok(self
            .0
            .query_row(
                &format!("SELECT {COLS} FROM agent_memories WHERE id = ?1"),
                [id],
                row_to_memory,
            )
            .optional()?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(include_str!("../db/migrations/050_agent_memories.sql"))
            .unwrap();
        conn.execute_batch(include_str!("../db/migrations/052_agent_memory_source.sql"))
            .unwrap();
        conn
    }

    #[test]
    fn add_then_list_newest_first() {
        let conn = db();
        let repo = SqliteAgentMemoryRepo(&conn);
        let first = repo.add("金额单位用万元", "manual", 100).unwrap();
        let second = repo.add("报告按周汇总", "auto", 200).unwrap();

        let listed = repo.list(10).unwrap();
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[0].id, second.id);
        assert_eq!(listed[0].source, "auto");
        assert_eq!(listed[1].id, first.id);
    }

    #[test]
    fn adding_the_same_text_updates_instead_of_duplicating() {
        let conn = db();
        let repo = SqliteAgentMemoryRepo(&conn);
        let first = repo.add("金额单位用万元", "manual", 100).unwrap();
        let again = repo.add("金额单位用万元", "manual", 300).unwrap();

        assert_eq!(again.id, first.id);
        assert_eq!(again.created_at, 100);
        assert_eq!(again.updated_at, 300);
        assert_eq!(repo.count().unwrap(), 1);
    }

    #[test]
    fn remove_reports_whether_it_existed() {
        let conn = db();
        let repo = SqliteAgentMemoryRepo(&conn);
        let memory = repo.add("只此一条", "manual", 100).unwrap();
        assert!(repo.remove(&memory.id).unwrap());
        assert!(!repo.remove(&memory.id).unwrap());
    }

    #[test]
    fn update_rewrites_text_and_bumps_updated_at_keeping_created_at() {
        let conn = db();
        let repo = SqliteAgentMemoryRepo(&conn);
        let memory = repo.add("金额单位用元", "manual", 100).unwrap();

        let updated = repo.update(&memory.id, "金额单位用万元", 400).unwrap().unwrap();
        assert_eq!(updated.id, memory.id);
        assert_eq!(updated.text, "金额单位用万元");
        assert_eq!(updated.created_at, 100);
        assert_eq!(updated.updated_at, 400);
        // 改完排到最前（列表按 updated_at 倒序）
        assert_eq!(repo.list(10).unwrap()[0].text, "金额单位用万元");
    }

    #[test]
    fn update_of_a_missing_id_reports_none() {
        let conn = db();
        let repo = SqliteAgentMemoryRepo(&conn);
        assert!(repo.update("nope", "随便", 100).unwrap().is_none());
    }

    #[test]
    fn list_honours_limit_and_order() {
        let conn = db();
        let repo = SqliteAgentMemoryRepo(&conn);
        for i in 0..5 {
            repo.add(&format!("记忆{i}"), "manual", 100 + i).unwrap();
        }
        let listed = repo.list(2).unwrap();
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[0].text, "记忆4");
        assert_eq!(listed[1].text, "记忆3");
    }
}
