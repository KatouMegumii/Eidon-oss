use crate::domain::agent_memory::{normalize_source, validate_memory_text, AgentMemory};
use crate::error::AppError;
use crate::repo::agent_memory::{AgentMemoryRepository, SqliteAgentMemoryRepo};
use rusqlite::Connection;

/// 一次最多读多少条（上下文注入只要最近的一小撮；`list_memories` 可以要更多）。
const MAX_LIST: i64 = 100;
const DEFAULT_LIST: i64 = 20;

/// 记忆的业务规则：校验、去重（同一句话不重复存）、上限。
pub struct AgentMemoryService<'a> {
    conn: &'a Connection,
}

impl<'a> AgentMemoryService<'a> {
    pub fn new(conn: &'a Connection) -> Self {
        AgentMemoryService { conn }
    }

    pub fn list(&self, limit: Option<u32>) -> Result<Vec<AgentMemory>, AppError> {
        let limit = limit.map_or(DEFAULT_LIST, i64::from).clamp(1, MAX_LIST);
        SqliteAgentMemoryRepo(self.conn).list(limit)
    }

    /// 记住一件事。`now` 由命令层给（服务层不读墙上时间，测试可注入）。
    /// `source` 只认 `manual` / `auto`，别的一律按 `manual`。
    pub fn add(&self, raw: &str, source: Option<&str>, now: i64) -> Result<AgentMemory, AppError> {
        let text = validate_memory_text(raw)?;
        let memory = SqliteAgentMemoryRepo(self.conn).add(&text, &normalize_source(source), now)?;
        tracing::info!(memory_id = %memory.id, "agent memory saved");
        Ok(memory)
    }

    /// 改一条记忆（改完和"记住"同一条校验：去空白、长度上限）。
    /// `None` = 这条不在了（前端据此刷新列表，不假装成功）。
    pub fn update(&self, id: &str, raw: &str, now: i64) -> Result<Option<AgentMemory>, AppError> {
        let text = validate_memory_text(raw)?;
        let memory = SqliteAgentMemoryRepo(self.conn).update(id, &text, now)?;
        if memory.is_some() {
            tracing::info!(memory_id = %id, "agent memory edited");
        }
        Ok(memory)
    }

    pub fn remove(&self, id: &str) -> Result<bool, AppError> {
        SqliteAgentMemoryRepo(self.conn).remove(id)
    }
}
