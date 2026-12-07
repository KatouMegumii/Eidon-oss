//! AI 助手会话存取（P7）。
//!
//! 保存是**整份替换**：一个事务里把这个会话的消息删干净再写回来（跟 `page_layout`
//! 同一口径）。会话消息是一份整体 —— 一次 agent 跑完就是"整份状态变了"，
//! 而且 pi 会改写 transcript（工具结果回填），增量写迟早跟真实内容对不上。

use crate::domain::agent_session::{
    AgentRun, AgentRunInput, AgentRunSummary, AgentSession, AgentSessionDetail, ContextComposition,
};
use crate::error::AppError;
use rusqlite::{params, Connection, OptionalExtension};

pub struct SqliteAgentSessionRepo<'a>(pub &'a Connection);

/// 分叉时要带过去的那几格（元信息 + 目标）。
struct ForkSource {
    project_id: Option<String>,
    model: Option<String>,
    thinking_level: Option<String>,
    goal: Option<String>,
}

const SESSION_COLS: &str = "s.id, s.title, s.created_at, s.updated_at,
     (SELECT COUNT(*) FROM agent_messages m WHERE m.session_id = s.id),
     s.status, s.last_run_at, s.last_duration_ms, s.last_tokens, s.project_id,
     s.model, s.thinking_level, s.context_composition, s.pinned, s.archived, s.goal";

fn row_to_session(r: &rusqlite::Row<'_>) -> rusqlite::Result<AgentSession> {
    Ok(AgentSession {
        id: r.get(0)?,
        title: r.get(1)?,
        created_at: r.get(2)?,
        updated_at: r.get(3)?,
        message_count: r.get(4)?,
        status: r.get(5)?,
        last_run_at: r.get(6)?,
        last_duration_ms: r.get(7)?,
        last_tokens: r.get(8)?,
        model: r.get(10)?,
        thinking_level: r.get(11)?,
        project_id: r.get(9)?,
        // 坏 JSON 当作"还没量过"：一格展示数据不该把整段会话读挂。
        context_composition: r
            .get::<_, Option<String>>(12)?
            .and_then(|raw| serde_json::from_str(&raw).ok()),
        // SQLite 没有 bool：0/非 0 → false/true。
        pinned: r.get::<_, i64>(13)? != 0,
        archived: r.get::<_, i64>(14)? != 0,
        goal: r.get(15)?,
    })
}

impl SqliteAgentSessionRepo<'_> {
    /// 最近使用在前；置顶的永远在最前（置顶内部仍按最近使用排）。
    /// `project_id` 为 `Some` 只看那个项目的对话；`None` = 全局最近。
    pub fn list(&self, limit: i64, project_id: Option<&str>) -> Result<Vec<AgentSession>, AppError> {
        let sql = match project_id {
            Some(_) => format!(
                "SELECT {SESSION_COLS} FROM agent_sessions s
                 WHERE s.project_id = ?1
                 ORDER BY s.pinned DESC, s.updated_at DESC, s.rowid DESC LIMIT ?2;"
            ),
            None => format!(
                "SELECT {SESSION_COLS} FROM agent_sessions s
                 ORDER BY s.pinned DESC, s.updated_at DESC, s.rowid DESC LIMIT ?1;"
            ),
        };
        let mut stmt = self.0.prepare(&sql)?;
        let rows = match project_id {
            Some(pid) => stmt.query_map(params![pid, limit], row_to_session)?,
            None => stmt.query_map([limit], row_to_session)?,
        };
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    /// 全部会话（迁移 / 校对用：老库是 v2 之前唯一的副本）。最近使用在前。
    pub fn list_all(&self) -> Result<Vec<AgentSession>, AppError> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT {SESSION_COLS} FROM agent_sessions s
             ORDER BY s.updated_at DESC, s.rowid DESC;"
        ))?;
        let rows = stmt.query_map([], row_to_session)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(AppError::from)
    }

    pub fn get(&self, id: &str) -> Result<Option<AgentSessionDetail>, AppError> {
        let session = self
            .0
            .query_row(
                &format!("SELECT {SESSION_COLS} FROM agent_sessions s WHERE s.id = ?1;"),
                [id],
                row_to_session,
            )
            .optional()?;
        let Some(session) = session else {
            return Ok(None);
        };

        let mut stmt = self
            .0
            .prepare("SELECT message_json FROM agent_messages WHERE session_id = ?1 ORDER BY ord ASC;")?;
        let rows = stmt.query_map([id], |r| r.get::<_, String>(0))?;
        let mut messages = Vec::new();
        for row in rows {
            let raw = row?;
            // 坏行不该把整个会话读挂：跳过并记 warn（跟页面那些"认不出回默认值"同一口径）。
            match serde_json::from_str::<serde_json::Value>(&raw) {
                Ok(v) => messages.push(v),
                Err(_) => tracing::warn!(session_id = %id, "unreadable agent message — skipped"),
            }
        }
        Ok(Some(AgentSessionDetail { session, messages }))
    }

    /// 新建或整份替换。返回落库后的元信息（含 `message_count`）。
    #[allow(clippy::too_many_arguments)]
    pub fn save(
        &self,
        id: &str,
        title: &str,
        project_id: Option<&str>,
        messages: &[serde_json::Value],
        run: Option<&AgentRunSummary>,
        model: Option<&str>,
        thinking_level: Option<&str>,
        context_composition: Option<&ContextComposition>,
        now: i64,
    ) -> Result<AgentSession, AppError> {
        let tx = self.0.unchecked_transaction()?;
        // `project_id` **只在插入时写**：ON CONFLICT 分支刻意不碰它 ——
        // 一段对话属于它开始的地方，之后在别的项目里打开不该把它改到那边。
        // `model` / `thinking_level` 跟 `project_id` 不同：**每次保存都跟着更新** ——
        // 同一段对话里换个模型是正常操作，不该只在创建时记一次。
        // 传 `None` 表示"这次不知道"，那就保留原值（COALESCE）。
        let composition_json = context_composition
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| AppError::Internal(format!("上下文构成序列化失败：{e}")))?;
        tx.execute(
            "INSERT INTO agent_sessions
                 (id, title, created_at, updated_at, project_id, model, thinking_level, context_composition)
             VALUES (?1, ?2, ?3, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET
                 title = excluded.title,
                 updated_at = excluded.updated_at,
                 model = COALESCE(excluded.model, agent_sessions.model),
                 thinking_level = COALESCE(excluded.thinking_level, agent_sessions.thinking_level),
                 context_composition = COALESCE(excluded.context_composition, agent_sessions.context_composition);",
            params![id, title, now, project_id, model, thinking_level, composition_json],
        )?;

        // 摘要只在**这一轮真的跑完了**时才更新（`run` 为 None 就保持原样）——
        // 否则"切换会话时补存一次消息"会把状态冲成 done。
        if let Some(run) = run {
            tx.execute(
                "UPDATE agent_sessions
                 SET status = ?1, last_run_at = ?2, last_duration_ms = ?3, last_tokens = ?4
                 WHERE id = ?5;",
                params![
                    run.status,
                    now,
                    run.duration_ms,
                    run.tokens,
                    id
                ],
            )?;
        }
        tx.execute("DELETE FROM agent_messages WHERE session_id = ?1;", [id])?;
        {
            let mut stmt = tx.prepare(
                "INSERT INTO agent_messages (session_id, ord, message_json) VALUES (?1, ?2, ?3);",
            )?;
            for (ord, message) in messages.iter().enumerate() {
                let json = serde_json::to_string(message)
                    .map_err(|e| AppError::Internal(format!("消息序列化失败：{e}")))?;
                stmt.execute(params![id, ord as i64, json])?;
            }
        }
        tx.commit()?;
        // 读回来而不是自己拼：摘要那几格可能是"保持原样"，自己拼会拼错。
        self.get(id)?
            .map(|detail| detail.session)
            .ok_or_else(|| AppError::Internal("会话刚写进去就读不到了".into()))
    }

    /// 只改模型设置：不碰消息、不碰摘要、**不动 `updated_at`**（改个模型不算"用过"，
    /// 不该把会话顶到列表最前面）。
    ///
    /// 返回是否命中。新会话的第一条消息还没落库时会是 `false` —— 那不是错误：
    /// 这一轮结束时 `save` 会把设置一起写进去。
    pub fn update_settings(
        &self,
        id: &str,
        model: Option<&str>,
        thinking_level: Option<&str>,
    ) -> Result<bool, AppError> {
        let n = self.0.execute(
            "UPDATE agent_sessions
             SET model = COALESCE(?1, model),
                 thinking_level = COALESCE(?2, thinking_level)
             WHERE id = ?3;",
            params![model, thinking_level, id],
        )?;
        Ok(n > 0)
    }

    /// 改名。返回是否命中（未命中由调用方决定是 404 还是静默）。
    pub fn rename(&self, id: &str, title: &str, now: i64) -> Result<bool, AppError> {
        let n = self.0.execute(
            "UPDATE agent_sessions SET title = ?1, updated_at = ?2 WHERE id = ?3;",
            params![title, now, id],
        )?;
        Ok(n > 0)
    }

    /// 从一段对话分叉出一段新的：复制前 `upto` 条消息（`None` = 全部）。
    ///
    /// 事务里做三件事：读源会话元信息 → 插新会话 → 逐条复制消息。
    /// 消息体原样搬（Rust 不解释 pi 的 AgentMessage），新会话的置顶 / 归档都是 0、
    /// 状态回到默认 `done` —— 分支出来的是"一份已经跑过的对话"，不是"正在跑"。
    pub fn fork(
        &self,
        source_id: &str,
        new_id: &str,
        new_title: &str,
        upto: Option<usize>,
        now: i64,
    ) -> Result<Option<AgentSession>, AppError> {
        let tx = self.0.unchecked_transaction()?;
        let src: Option<ForkSource> = tx
            .query_row(
                "SELECT project_id, model, thinking_level, goal FROM agent_sessions WHERE id = ?1;",
                [source_id],
                |r| {
                    Ok(ForkSource {
                        project_id: r.get(0)?,
                        model: r.get(1)?,
                        thinking_level: r.get(2)?,
                        goal: r.get(3)?,
                    })
                },
            )
            .optional()?;
        let Some(ForkSource {
            project_id,
            model,
            thinking_level,
            goal,
        }) = src
        else {
            return Ok(None);
        };

        let mut bodies: Vec<String> = {
            let mut stmt = tx.prepare(
                "SELECT message_json FROM agent_messages WHERE session_id = ?1 ORDER BY ord ASC;",
            )?;
            let rows = stmt.query_map([source_id], |r| r.get::<_, String>(0))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        if let Some(n) = upto {
            bodies.truncate(n);
        }

        tx.execute(
            "INSERT INTO agent_sessions
                 (id, title, created_at, updated_at, project_id, model, thinking_level, goal)
             VALUES (?1, ?2, ?3, ?3, ?4, ?5, ?6, ?7);",
            params![new_id, new_title, now, project_id, model, thinking_level, goal],
        )?;
        {
            let mut stmt = tx.prepare(
                "INSERT INTO agent_messages (session_id, ord, message_json) VALUES (?1, ?2, ?3);",
            )?;
            for (ord, body) in bodies.iter().enumerate() {
                stmt.execute(params![new_id, ord as i64, body])?;
            }
        }
        tx.commit()?;
        Ok(self.get(new_id)?.map(|detail| detail.session))
    }

    /// 只取标题（分叉时用来拼新标题，不把整段会话读出来）。
    pub fn title_of(&self, id: &str) -> Result<Option<String>, AppError> {
        Ok(self
            .0
            .query_row("SELECT title FROM agent_sessions WHERE id = ?1;", [id], |r| {
                r.get(0)
            })
            .optional()?)
    }

    /// 置顶 / 取消置顶。**不动 `updated_at`**：置顶不是"用过"，
    /// 不该让一段旧对话凭这一下跳到"最近使用"里。
    pub fn set_pinned(&self, id: &str, pinned: bool) -> Result<bool, AppError> {
        let n = self.0.execute(
            "UPDATE agent_sessions SET pinned = ?1 WHERE id = ?2;",
            params![if pinned { 1 } else { 0 }, id],
        )?;
        Ok(n > 0)
    }

    /// 设 / 清这段对话的目标（`None` = 清掉）。不动 `updated_at`：改目标不是"用过"。
    pub fn set_goal(&self, id: &str, goal: Option<&str>) -> Result<bool, AppError> {
        let n = self.0.execute(
            "UPDATE agent_sessions SET goal = ?1 WHERE id = ?2;",
            params![goal, id],
        )?;
        Ok(n > 0)
    }

    /// 归档 / 取消归档。同样不动 `updated_at`（理由同 `set_pinned`）。
    pub fn set_archived(&self, id: &str, archived: bool) -> Result<bool, AppError> {
        let n = self.0.execute(
            "UPDATE agent_sessions SET archived = ?1 WHERE id = ?2;",
            params![if archived { 1 } else { 0 }, id],
        )?;
        Ok(n > 0)
    }

    pub fn delete(&self, id: &str) -> Result<bool, AppError> {
        let tx = self.0.unchecked_transaction()?;
        tx.execute("DELETE FROM agent_messages WHERE session_id = ?1;", [id])?;
        // 运行记录跟着会话一起走 —— 会话没了，它的账不该留在库里。
        tx.execute("DELETE FROM agent_runs WHERE session_id = ?1;", [id])?;
        let n = tx.execute("DELETE FROM agent_sessions WHERE id = ?1;", [id])?;
        tx.commit()?;
        Ok(n > 0)
    }

    /// 写一条运行记录，返回它的 id。
    pub fn append_run(&self, run: &AgentRunInput, ended_at: i64) -> Result<i64, AppError> {
        self.0.execute(
            "INSERT INTO agent_runs
                 (session_id, status, started_at, ended_at, duration_ms, tokens, model, error)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8);",
            params![
                run.session_id,
                run.status,
                run.started_at,
                ended_at,
                run.duration_ms,
                run.tokens,
                run.model,
                run.error
            ],
        )?;
        Ok(self.0.last_insert_rowid())
    }

    /// 运行记录，最近的在前。`session_id` 为 `None` = 跨会话（"最近跑过什么"）。
    pub fn list_runs(&self, session_id: Option<&str>, limit: i64) -> Result<Vec<AgentRun>, AppError> {
        let map = |r: &rusqlite::Row<'_>| -> rusqlite::Result<AgentRun> {
            Ok(AgentRun {
                id: r.get(0)?,
                session_id: r.get(1)?,
                status: r.get(2)?,
                started_at: r.get(3)?,
                ended_at: r.get(4)?,
                duration_ms: r.get(5)?,
                tokens: r.get(6)?,
                model: r.get(7)?,
                // agent_runs 表是旧备份，没有 endpoint_id 列；运行账本以会话日志为准。
                endpoint_id: None,
                error: r.get(8)?,
            })
        };
        const COLS: &str = "id, session_id, status, started_at, ended_at,
                            duration_ms, tokens, model, error";

        let rows = match session_id {
            Some(id) => {
                let mut stmt = self.0.prepare(&format!(
                    "SELECT {COLS} FROM agent_runs WHERE session_id = ?1 ORDER BY ended_at DESC, id DESC LIMIT ?2;"
                ))?;
                let mapped = stmt.query_map(params![id, limit], map)?;
                mapped.collect::<rusqlite::Result<Vec<_>>>()?
            }
            None => {
                let mut stmt = self.0.prepare(&format!(
                    "SELECT {COLS} FROM agent_runs ORDER BY ended_at DESC, id DESC LIMIT ?1;"
                ))?;
                let mapped = stmt.query_map(params![limit], map)?;
                mapped.collect::<rusqlite::Result<Vec<_>>>()?
            }
        };
        Ok(rows)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(include_str!("../db/migrations/042_agent_sessions.sql"))
            .unwrap();
        conn.execute_batch(include_str!("../db/migrations/043_agent_session_run.sql"))
            .unwrap();
        conn.execute_batch(include_str!("../db/migrations/044_agent_runs.sql"))
            .unwrap();
        conn.execute_batch(include_str!("../db/migrations/046_agent_session_project.sql"))
            .unwrap();
        // 测试库是**手搓**的，不会跑迁移器 —— 每个新迁移都得在这里补一行，
        // 否则会出现"线上好好的、测试里 no such column"（046 与 047 都踩过）。
        conn.execute_batch(include_str!("../db/migrations/047_agent_session_model.sql"))
            .unwrap();
        conn.execute_batch(include_str!("../db/migrations/048_agent_session_context.sql"))
            .unwrap();
        conn.execute_batch(include_str!("../db/migrations/049_agent_session_pinned_archived.sql"))
            .unwrap();
        conn.execute_batch(include_str!("../db/migrations/051_agent_session_goal.sql"))
            .unwrap();
        conn
    }

    fn msg(role: &str, text: &str) -> serde_json::Value {
        serde_json::json!({ "role": role, "content": text, "timestamp": 1 })
    }

    #[test]
    fn save_then_get_round_trips_messages_in_order() {
        let conn = db();
        let repo = SqliteAgentSessionRepo(&conn);
        repo.save(
            "s1",
            "订单分析",
            None,
            &[msg("user", "问"), msg("assistant", "答")],
            None,
            None,
            None,
            None,
            100,
        )
        .unwrap();

        let detail = repo.get("s1").unwrap().unwrap();
        assert_eq!(detail.session.title, "订单分析");
        assert_eq!(detail.session.message_count, 2);
        assert_eq!(detail.messages.len(), 2);
        assert_eq!(detail.messages[0]["content"], "问");
        assert_eq!(detail.messages[1]["content"], "答");
    }

    #[test]
    fn context_composition_round_trips_with_the_session() {
        let conn = db();
        let repo = SqliteAgentSessionRepo(&conn);
        let composition = ContextComposition {
            system_tokens: 1_400,
            tools_tokens: 7_100,
            message_tokens: 258_000,
        };
        repo.save(
            "s1",
            "t",
            None,
            &[msg("user", "问")],
            None,
            None,
            None,
            Some(&composition),
            1,
        )
        .unwrap();
        let got = repo.get("s1").unwrap().unwrap().session;
        assert_eq!(got.context_composition, Some(composition));

        // 不带分项再存一次（补存消息）：**保留**原值，不被 null 冲掉。
        repo.save("s1", "t", None, &[msg("user", "问")], None, None, None, None, 2)
            .unwrap();
        let got = repo.get("s1").unwrap().unwrap().session;
        assert!(got.context_composition.is_some());
    }

    #[test]
    fn model_settings_persist_and_follow_the_session() {
        let conn = db();
        let repo = SqliteAgentSessionRepo(&conn);

        // 创建时就带上模型设置
        repo.save(
            "s1",
            "t",
            None,
            &[msg("user", "a")],
            None,
            Some("deepseek-v4.1-flash"),
            Some("high"),
            None,
            1,
        )
        .unwrap();

        let got = repo.get("s1").unwrap().unwrap().session;
        assert_eq!(got.model.as_deref(), Some("deepseek-v4.1-flash"));
        assert_eq!(got.thinking_level.as_deref(), Some("high"));

        // 同一段对话里换了模型 → **跟着更新**（不像 project_id 只在创建时写死）
        repo.save(
            "s1",
            "t",
            None,
            &[msg("user", "a")],
            None,
            Some("qwen3.7-max"),
            Some("max"),
            None,
            2,
        )
        .unwrap();
        let got = repo.get("s1").unwrap().unwrap().session;
        assert_eq!(got.model.as_deref(), Some("qwen3.7-max"));
        assert_eq!(got.thinking_level.as_deref(), Some("max"));

        // 传 None = "这次不知道" → **保留原值**，不能被冲成空
        repo.save("s1", "t", None, &[msg("user", "a")], None, None, None, None, 3)
            .unwrap();
        let got = repo.get("s1").unwrap().unwrap().session;
        assert_eq!(got.model.as_deref(), Some("qwen3.7-max"));
        assert_eq!(got.thinking_level.as_deref(), Some("max"));
    }

    #[test]
    fn update_settings_changes_only_the_two_columns() {
        let conn = db();
        let repo = SqliteAgentSessionRepo(&conn);
        repo.save("s1", "t", None, &[msg("user", "a")], None, Some("m1"), Some("off"), None, 10)
            .unwrap();

        // 换模型 + 换档位：消息、摘要、updated_at 都不该被动
        assert!(repo.update_settings("s1", Some("m2"), Some("max")).unwrap());
        let got = repo.get("s1").unwrap().unwrap();
        assert_eq!(got.session.model.as_deref(), Some("m2"));
        assert_eq!(got.session.thinking_level.as_deref(), Some("max"));
        assert_eq!(got.messages.len(), 1, "只改设置，不碰 transcript");
        assert_eq!(got.session.updated_at, 10, "改设置不该把会话顶到列表最前面");

        // None = 这次不改那一格（COALESCE）
        assert!(repo.update_settings("s1", None, Some("low")).unwrap());
        let got = repo.get("s1").unwrap().unwrap().session;
        assert_eq!(got.model.as_deref(), Some("m2"));
        assert_eq!(got.thinking_level.as_deref(), Some("low"));

        // 行还没建出来（新会话的第一条消息还没落库）→ false，不是错误
        assert!(!repo.update_settings("agent-missing", Some("m3"), None).unwrap());
    }

    #[test]
    fn save_replaces_instead_of_appending() {
        let conn = db();
        let repo = SqliteAgentSessionRepo(&conn);
        repo.save("s1", "t", None, &[msg("user", "a"), msg("assistant", "b")], None, None, None, None, 1)
            .unwrap();
        repo.save("s1", "t", None, &[msg("user", "a")], None, None, None, None, 2).unwrap();

        let detail = repo.get("s1").unwrap().unwrap();
        assert_eq!(detail.messages.len(), 1, "整份替换，不是追加");
        assert_eq!(detail.session.updated_at, 2);
        assert_eq!(detail.session.created_at, 1, "created_at 不被覆盖");
    }

    #[test]
    fn list_is_most_recent_first() {
        let conn = db();
        let repo = SqliteAgentSessionRepo(&conn);
        repo.save("old", "旧", None, &[], None, None, None, None, 10).unwrap();
        repo.save("new", "新", None, &[], None, None, None, None, 20).unwrap();

        let list = repo.list(10, None).unwrap();
        assert_eq!(list[0].id, "new");
        assert_eq!(list[1].id, "old");
    }

    #[test]
    fn unreadable_message_row_is_skipped_not_fatal() {
        let conn = db();
        let repo = SqliteAgentSessionRepo(&conn);
        repo.save("s1", "t", None, &[msg("user", "a")], None, None, None, None, 1).unwrap();
        conn.execute(
            "INSERT INTO agent_messages (session_id, ord, message_json) VALUES ('s1', 9, '{oops');",
            [],
        )
        .unwrap();

        let detail = repo.get("s1").unwrap().unwrap();
        assert_eq!(detail.messages.len(), 1, "坏行跳过，好行照读");
    }

    #[test]
    fn delete_removes_session_and_messages() {
        let conn = db();
        let repo = SqliteAgentSessionRepo(&conn);
        repo.save("s1", "t", None, &[msg("user", "a")], None, None, None, None, 1).unwrap();
        assert!(repo.delete("s1").unwrap());
        assert!(repo.get("s1").unwrap().is_none());
        let left: i64 = conn
            .query_row("SELECT COUNT(*) FROM agent_messages;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(left, 0, "消息要跟着一起走（不依赖外键级联）");
    }

    #[test]
    fn run_summary_is_written_and_can_be_left_alone() {
        let conn = db();
        let repo = SqliteAgentSessionRepo(&conn);
        let run = AgentRunSummary {
            status: "failed".into(),
            duration_ms: Some(1200),
            tokens: Some(387),
        };
        repo.save("s1", "t", None, &[msg("user", "a")], Some(&run), None, None, None, 100)
            .unwrap();
        let session = repo.get("s1").unwrap().unwrap().session;
        assert_eq!(session.status, "failed");
        assert_eq!(session.last_run_at, Some(100));
        assert_eq!(session.last_duration_ms, Some(1200));
        assert_eq!(session.last_tokens, Some(387));

        // 不带摘要地再存一次（比如切换会话时补存消息）—— 摘要必须**保持原样**
        let after = repo.save("s1", "t", None, &[msg("user", "a")], None, None, None, None, 200).unwrap();
        assert_eq!(after.status, "failed", "摘要不该被冲成 done");
        assert_eq!(after.last_run_at, Some(100), "运行时刻不该被写入时刻覆盖");
        assert_eq!(after.updated_at, 200, "但 updated_at 要跟着走");
    }

    #[test]
    fn fresh_session_defaults_to_done_with_no_run_time() {
        let conn = db();
        let repo = SqliteAgentSessionRepo(&conn);
        let session = repo.save("s1", "t", None, &[], None, None, None, None, 5).unwrap();
        assert_eq!(session.status, "done");
        assert_eq!(session.last_run_at, None);
        assert_eq!(session.last_duration_ms, None);
    }

    fn run(status: &str, at: i64) -> AgentRunInput {
        AgentRunInput {
            session_id: "s1".into(),
            status: status.into(),
            started_at: at - 1,
            duration_ms: Some(1200),
            tokens: Some(387),
            model: Some("deepseek-v4-1-flash-260910".into()),
            endpoint_id: None,
            error: None,
        }
    }

    #[test]
    fn runs_round_trip_most_recent_first() {
        let conn = db();
        let repo = SqliteAgentSessionRepo(&conn);
        repo.save("s1", "t", None, &[], None, None, None, None, 1).unwrap();
        repo.append_run(&run("done", 100), 100).unwrap();
        repo.append_run(&run("failed", 200), 200).unwrap();

        let runs = repo.list_runs(Some("s1"), 10).unwrap();
        assert_eq!(runs.len(), 2);
        assert_eq!(runs[0].status, "failed", "最近的在前");
        assert_eq!(runs[0].tokens, Some(387));
        assert_eq!(runs[0].model.as_deref(), Some("deepseek-v4-1-flash-260910"));
        assert_eq!(runs[1].status, "done");
    }

    #[test]
    fn list_runs_can_cross_sessions() {
        let conn = db();
        let repo = SqliteAgentSessionRepo(&conn);
        repo.save("s1", "a", None, &[], None, None, None, None, 1).unwrap();
        repo.save("s2", "b", None, &[], None, None, None, None, 1).unwrap();
        repo.append_run(&run("done", 100), 100).unwrap();
        repo.append_run(
            &AgentRunInput { session_id: "s2".into(), ..run("done", 300) },
            300,
        )
        .unwrap();

        let all = repo.list_runs(None, 10).unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].session_id, "s2", "跨会话也按时间倒序");
    }

    #[test]
    fn deleting_a_session_takes_its_runs_with_it() {
        let conn = db();
        let repo = SqliteAgentSessionRepo(&conn);
        repo.save("s1", "t", None, &[], None, None, None, None, 1).unwrap();
        repo.append_run(&run("done", 100), 100).unwrap();

        repo.delete("s1").unwrap();
        // 会话没了，它的账不该留在库里
        assert!(repo.list_runs(None, 10).unwrap().is_empty());
    }

    #[test]
    fn list_runs_honours_the_limit() {
        let conn = db();
        let repo = SqliteAgentSessionRepo(&conn);
        repo.save("s1", "t", None, &[], None, None, None, None, 1).unwrap();
        for i in 0..5 {
            repo.append_run(&run("done", 100 + i), 100 + i).unwrap();
        }
        assert_eq!(repo.list_runs(Some("s1"), 3).unwrap().len(), 3);
    }

    #[test]
    fn sessions_carry_their_project_and_list_filters_by_it() {
        let conn = db();
        let repo = SqliteAgentSessionRepo(&conn);
        repo.save("s1", "项目里的", Some("p1"), &[], None, None, None, None, 1).unwrap();
        repo.save("s2", "首页发的", None, &[], None, None, None, None, 2).unwrap();
        repo.save("s3", "另一个项目", Some("p2"), &[], None, None, None, None, 3).unwrap();

        // 全局：三条都在，最近在前
        let all = repo.list(10, None).unwrap();
        assert_eq!(all.len(), 3);
        assert_eq!(all[0].id, "s3");

        // 按项目：只有那个项目的
        let p1 = repo.list(10, Some("p1")).unwrap();
        assert_eq!(p1.len(), 1);
        assert_eq!(p1[0].title, "项目里的");
        assert_eq!(p1[0].project_id.as_deref(), Some("p1"));

        // 从首页发起的（project_id = NULL）不属于任何项目
        assert!(repo.list(10, Some("nope")).unwrap().is_empty());
        assert_eq!(all.iter().filter(|s| s.project_id.is_none()).count(), 1);
    }

    #[test]
    fn project_id_is_fixed_at_creation_and_never_moves() {
        let conn = db();
        let repo = SqliteAgentSessionRepo(&conn);
        repo.save("s1", "t", Some("p1"), &[], None, None, None, None, 1).unwrap();
        // 之后在别的项目里续写这段对话（每次都整份写回），归属不该跟着飘
        repo.save("s1", "t", Some("p2"), &[], None, None, None, None, 2).unwrap();
        assert_eq!(
            repo.get("s1").unwrap().unwrap().session.project_id.as_deref(),
            Some("p1"),
            "一段对话属于它开始的地方"
        );
    }

    #[test]
    fn rename_reports_miss() {
        let conn = db();
        let repo = SqliteAgentSessionRepo(&conn);
        repo.save("s1", "t", None, &[], None, None, None, None, 1).unwrap();
        assert!(repo.rename("s1", "新名字", 5).unwrap());
        assert_eq!(repo.get("s1").unwrap().unwrap().session.title, "新名字");
        assert!(!repo.rename("nope", "x", 5).unwrap());
    }
}

#[cfg(test)]
mod goal_tests {
    use super::*;

    fn db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(include_str!("../db/migrations/042_agent_sessions.sql"))
            .unwrap();
        conn.execute_batch(include_str!("../db/migrations/043_agent_session_run.sql"))
            .unwrap();
        conn.execute_batch(include_str!("../db/migrations/046_agent_session_project.sql"))
            .unwrap();
        conn.execute_batch(include_str!("../db/migrations/047_agent_session_model.sql"))
            .unwrap();
        conn.execute_batch(include_str!("../db/migrations/048_agent_session_context.sql"))
            .unwrap();
        conn.execute_batch(include_str!("../db/migrations/049_agent_session_pinned_archived.sql"))
            .unwrap();
        conn.execute_batch(include_str!("../db/migrations/051_agent_session_goal.sql"))
            .unwrap();
        conn
    }

    fn save(conn: &Connection, id: &str) {
        SqliteAgentSessionRepo(conn)
            .save(
                id,
                "订单分析",
                None,
                &[serde_json::json!({ "role": "user", "content": "问", "timestamp": 1 })],
                None,
                None,
                None,
                None,
                10,
            )
            .unwrap();
    }

    #[test]
    fn set_and_clear_goal_round_trips() {
        let conn = db();
        let repo = SqliteAgentSessionRepo(&conn);
        save(&conn, "s1");

        assert!(repo.set_goal("s1", Some("这周把销售看板搭完")).unwrap());
        let loaded = repo.get("s1").unwrap().unwrap().session;
        assert_eq!(loaded.goal.as_deref(), Some("这周把销售看板搭完"));

        assert!(repo.set_goal("s1", None).unwrap());
        assert_eq!(repo.get("s1").unwrap().unwrap().session.goal, None);
    }

    #[test]
    fn set_goal_on_missing_session_reports_false() {
        let conn = db();
        assert!(!SqliteAgentSessionRepo(&conn)
            .set_goal("nope", Some("目标"))
            .unwrap());
    }

    #[test]
    fn saving_the_transcript_does_not_clobber_the_goal() {
        let conn = db();
        let repo = SqliteAgentSessionRepo(&conn);
        save(&conn, "s1");
        repo.set_goal("s1", Some("保持目标")).unwrap();

        // 一轮跑完的整份保存（`save`）不该把它冲成 NULL。
        save(&conn, "s1");
        assert_eq!(
            repo.get("s1").unwrap().unwrap().session.goal.as_deref(),
            Some("保持目标")
        );
    }

    #[test]
    fn fork_copies_the_goal() {
        let conn = db();
        let repo = SqliteAgentSessionRepo(&conn);
        save(&conn, "s1");
        repo.set_goal("s1", Some("分叉也要带过去")).unwrap();

        let forked = repo.fork("s1", "s2", "分支", None, 20).unwrap().unwrap();
        assert_eq!(forked.goal.as_deref(), Some("分叉也要带过去"));
    }
}
