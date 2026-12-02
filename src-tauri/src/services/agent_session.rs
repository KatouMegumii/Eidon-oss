//! AI 助手会话服务（P7）：校验 + 落库。
//!
//! 校验口径与 `ai_proxy` 一致 —— 前端能写进库的东西必须有界：消息条数、单条大小、
//! 总量、标题长度都设上限，并且每条必须是带 `role` 的 JSON 对象。
//! 一个坏 payload 不该变成一个"打不开的会话"。

use crate::domain::agent_session::{
    AgentRun, AgentRunInput, AgentRunSummary, AgentSession, AgentSessionDetail, ContextComposition,
    TokenPoint,
};
use crate::error::AppError;
use crate::services::session_store;
use rusqlite::Connection;
use std::path::Path;

/// 会话最多留多少条消息。一次 agent 跑一轮至少 2 条（user + assistant），
/// 工具调用还会多几条；500 条对"翻很久之前的对话"已经绰绰有余。
pub const MAX_MESSAGES: usize = 500;

/// 单条消息的 JSON 上限（工具结果是有界的，所以正常远小于此）。
const MAX_MESSAGE_BYTES: usize = 1024 * 1024;

/// 整个会话的 JSON 总量上限。
const MAX_TOTAL_BYTES: usize = 16 * 1024 * 1024;

/// 标题长度上限（按字符算，中文标题不该被字节数误伤）。
const MAX_TITLE_CHARS: usize = 80;

/// 目标上限：一句话，不是需求文档。
const MAX_GOAL_LEN: usize = 300;

/// 上下文分项里单块的上限（估算值，10M 已经远超任何真实窗口）。
const MAX_CONTEXT_TOKENS: i64 = 10_000_000;

/// 会话列表一次最多返回多少条。
const LIST_LIMIT: i64 = 100;

pub const DEFAULT_TITLE: &str = "新对话";

/// 一次运行可能落在哪几种结局上。**白名单**：前端传别的值一律拒掉，
/// 免得库里出现界面不认识的状态。
pub const RUN_STATUSES: &[&str] = &["running", "done", "failed", "cancelled"];

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// 规范化标题：去空白、按字符截断、空了就给默认名。
pub fn normalize_title(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return DEFAULT_TITLE.to_string();
    }
    trimmed.chars().take(MAX_TITLE_CHARS).collect()
}

/// 校验会话 id。它同时是主键，所以只接受一个保守的字符集。
pub fn validate_session_id(id: &str) -> Result<(), AppError> {
    let ok = !id.is_empty()
        && id.len() <= 128
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if ok {
        Ok(())
    } else {
        Err(AppError::InvalidInput(format!("非法的会话 id：{id}")))
    }
}

/// 校验一批消息：条数、大小、以及"每条都是带 role 的对象"。
pub fn validate_messages(messages: &[serde_json::Value]) -> Result<(), AppError> {
    if messages.len() > MAX_MESSAGES {
        return Err(AppError::InvalidInput(format!(
            "会话消息过多（{} 条，上限 {MAX_MESSAGES}）",
            messages.len()
        )));
    }
    let mut total = 0usize;
    for (i, message) in messages.iter().enumerate() {
        let Some(role) = message.get("role").and_then(|r| r.as_str()) else {
            return Err(AppError::InvalidInput(format!(
                "第 {i} 条消息缺少 role（只接受 pi 的 AgentMessage 对象）"
            )));
        };
        if role.is_empty() {
            return Err(AppError::InvalidInput(format!("第 {i} 条消息的 role 为空")));
        }
        let size = serde_json::to_string(message).map(|s| s.len()).unwrap_or(0);
        if size > MAX_MESSAGE_BYTES {
            return Err(AppError::InvalidInput(format!(
                "第 {i} 条消息过大（{size} 字节）"
            )));
        }
        total += size;
        if total > MAX_TOTAL_BYTES {
            return Err(AppError::InvalidInput("会话内容过大".into()));
        }
    }
    Ok(())
}

/// 校验上下文分项：三块都得是非负、有界的整数。
///
/// 它只是展示数据，但**不能是任意的** —— 负值 / 离谱的大数会让卡片画出负宽度。
pub fn validate_context_composition(composition: &ContextComposition) -> Result<(), AppError> {
    for (name, value) in [
        ("system", composition.system_tokens),
        ("tools", composition.tools_tokens),
        ("messages", composition.message_tokens),
    ] {
        if !(0..=MAX_CONTEXT_TOKENS).contains(&value) {
            return Err(AppError::InvalidInput(format!(
                "上下文分项不合常理：{name}={value}"
            )));
        }
    }
    Ok(())
}

/// 校验一次运行的摘要。数值允许缺省，但不允许负数或离谱的大数。
pub fn validate_run(run: &AgentRunSummary) -> Result<(), AppError> {
    if !RUN_STATUSES.contains(&run.status.as_str()) {
        return Err(AppError::InvalidInput(format!(
            "不认识的状态：{}（只接受 {}）",
            run.status,
            RUN_STATUSES.join(" / ")
        )));
    }
    if let Some(ms) = run.duration_ms {
        if !(0..=24 * 60 * 60 * 1000).contains(&ms) {
            return Err(AppError::InvalidInput(format!("运行耗时不合常理：{ms} ms")));
        }
    }
    if let Some(tokens) = run.tokens {
        if !(0..=100_000_000).contains(&tokens) {
            return Err(AppError::InvalidInput(format!(
                "token 数不合常理：{tokens}"
            )));
        }
    }
    Ok(())
}

/** 一条运行记录最多留多少错误文本（与界面上给用户看的是同一份数据，只是截断）。 */
pub const MAX_RUN_ERROR_CHARS: usize = 500;
/** 一次最多读多少条运行记录。 */
pub const MAX_RUNS: i64 = 200;

/// 校验一条运行记录。会话 id 与状态都按已有白名单来。
pub fn validate_run_input(run: &AgentRunInput) -> Result<(), AppError> {
    validate_session_id(&run.session_id)?;
    if !RUN_STATUSES.contains(&run.status.as_str()) {
        return Err(AppError::InvalidInput(format!(
            "不认识的状态：{}（只接受 {}）",
            run.status,
            RUN_STATUSES.join(" / ")
        )));
    }
    if run.started_at < 0 {
        return Err(AppError::InvalidInput("运行开始时刻不合法".into()));
    }
    if let Some(ms) = run.duration_ms {
        if !(0..=24 * 60 * 60 * 1000).contains(&ms) {
            return Err(AppError::InvalidInput(format!("运行耗时不合常理：{ms} ms")));
        }
    }
    if let Some(tokens) = run.tokens {
        if !(0..=100_000_000).contains(&tokens) {
            return Err(AppError::InvalidInput(format!(
                "token 数不合常理：{tokens}"
            )));
        }
    }
    Ok(())
}

fn truncate_error(text: &str) -> String {
    text.chars().take(MAX_RUN_ERROR_CHARS).collect()
}

/// 写一条运行记录（追加到会话日志的 `run` 行；`agent_runs` 表只是迁移前的备份）。
pub fn record_run(root: &Path, run: &AgentRunInput) -> Result<i64, AppError> {
    validate_run_input(run)?;
    let capped = AgentRunInput {
        error: run.error.as_deref().map(truncate_error),
        ..run.clone()
    };
    session_store::append_run(root, &capped, now_secs())
}

/// 读运行记录。`session_id` 为 `None` = 跨会话的最近若干条。
pub fn list_runs(
    root: &Path,
    session_id: Option<&str>,
    limit: Option<i64>,
) -> Result<Vec<AgentRun>, AppError> {
    if let Some(id) = session_id {
        validate_session_id(id)?;
    }
    let limit = limit.unwrap_or(50).clamp(1, MAX_RUNS);
    session_store::list_runs(root, session_id, limit)
}

/// `project_id` 为 `Some` 只看那个项目的对话；`None` = 全局最近（首页用）。
pub fn list(
    conn: &Connection,
    root: &Path,
    project_id: Option<&str>,
) -> Result<Vec<AgentSession>, AppError> {
    if let Some(pid) = project_id {
        validate_session_id(pid)?;
    }
    session_store::list(conn, root, LIST_LIMIT, project_id)
}

/// Token 活动：从所有会话日志的助手消息折出来（历史用量在消息 `usage` 里，
/// 运行账本只覆盖新日志）。热力图在设置页用。
pub fn token_activity(root: &Path) -> Result<Vec<TokenPoint>, AppError> {
    session_store::token_activity(root)
}

pub fn load(root: &Path, id: &str) -> Result<Option<AgentSessionDetail>, AppError> {
    validate_session_id(id)?;
    Ok(
        session_store::load(root, id)?.map(|log| AgentSessionDetail {
            session: log.session,
            messages: log.messages,
        }),
    )
}

/// 这段对话的文件路径（"在 Finder 中显示"）。
pub fn reveal_path(root: &Path, id: &str) -> Result<std::path::PathBuf, AppError> {
    validate_session_id(id)?;
    session_store::path_for(root, id).ok_or_else(|| AppError::NotFound(format!("session {id}")))
}

/// 模型设置的口径：推理等级是**有界枚举**（写进库再读回来，前端必须认得出）；
/// 模型 id 只做长度约束 —— 目录是远端给的，本地不该再加白名单。
/// 返回规范化后的模型 id（空串 / 纯空白算"没给"）。
fn validate_settings<'a>(
    model: Option<&'a str>,
    thinking_level: Option<&str>,
) -> Result<Option<&'a str>, AppError> {
    const LEVELS: [&str; 5] = ["off", "low", "medium", "high", "max"];
    if let Some(level) = thinking_level {
        if !LEVELS.contains(&level) {
            return Err(AppError::InvalidInput(format!("未知的推理等级：{level}")));
        }
    }
    let model = model.map(|m| m.trim()).filter(|m| !m.is_empty());
    if let Some(m) = model {
        if m.chars().count() > 200 {
            return Err(AppError::InvalidInput("模型 id 过长".into()));
        }
    }
    Ok(model)
}

#[allow(clippy::too_many_arguments)]
pub fn save(
    root: &Path,
    id: &str,
    title: &str,
    project_id: Option<&str>,
    messages: &[serde_json::Value],
    run: Option<&AgentRunSummary>,
    model: Option<&str>,
    thinking_level: Option<&str>,
    context_composition: Option<&ContextComposition>,
) -> Result<AgentSession, AppError> {
    validate_session_id(id)?;
    validate_messages(messages)?;
    if let Some(run) = run {
        validate_run(run)?;
    }
    if let Some(composition) = context_composition {
        validate_context_composition(composition)?;
    }
    let model = validate_settings(model, thinking_level)?;
    session_store::save(
        root,
        id,
        &normalize_title(title),
        project_id,
        messages,
        run,
        model,
        thinking_level,
        context_composition,
        now_secs(),
    )
}

/// 只改这段会话的模型设置（改的那一刻就写，不等一轮跑完）。
///
/// 命中 0 行 = 会话还没落库（第一条消息还在路上）—— 不是错误：
/// 这一轮结束时 `save` 会把设置一起带上。
pub fn update_settings(
    root: &Path,
    id: &str,
    model: Option<&str>,
    thinking_level: Option<&str>,
) -> Result<bool, AppError> {
    validate_session_id(id)?;
    let model = validate_settings(model, thinking_level)?;
    session_store::update_settings(root, id, model, thinking_level)
}

pub fn rename(root: &Path, id: &str, title: &str) -> Result<bool, AppError> {
    validate_session_id(id)?;
    session_store::rename(root, id, &normalize_title(title), now_secs())
}

/// 设 / 清这段对话的目标。空串按"清掉"处理（`NULL`），超长如实报错。
pub fn set_goal(root: &Path, id: &str, goal: Option<&str>) -> Result<bool, AppError> {
    validate_session_id(id)?;
    let goal = goal.map(str::trim).filter(|text| !text.is_empty());
    if let Some(text) = goal {
        let len = text.chars().count();
        if len > MAX_GOAL_LEN {
            return Err(AppError::InvalidInput(format!(
                "目标最多 {MAX_GOAL_LEN} 个字（收到 {len} 个）"
            )));
        }
    }
    session_store::set_goal(root, id, goal)
}

/// 置顶 / 取消置顶（用户 2026-11-06）。命中 0 行 = 会话不在了，调用方按 404 处理。
pub fn set_pinned(root: &Path, id: &str, pinned: bool) -> Result<bool, AppError> {
    validate_session_id(id)?;
    session_store::set_pinned(root, id, pinned)
}

/// 归档 / 取消归档。归档只是"从列表里藏起来"，消息一条都不删。
pub fn set_archived(root: &Path, id: &str, archived: bool) -> Result<bool, AppError> {
    validate_session_id(id)?;
    session_store::set_archived(root, id, archived)
}

/// 从一段对话分叉出一段新的（用户 2026-11-06）。
///
/// `upto` = 只复制前 N 条消息（对话页那一轮的分支）；`None` = 整段复制（侧栏菜单）。
/// 新 id 由前端生成（与新建会话同一套），这里只校验。
pub fn fork(
    root: &Path,
    source_id: &str,
    new_id: &str,
    upto: Option<i64>,
) -> Result<Option<AgentSession>, AppError> {
    validate_session_id(source_id)?;
    validate_session_id(new_id)?;
    // 负的条数没有意义；超过真实条数时 `truncate` 就是原样全拷。
    let upto = upto.map(|n| n.max(0) as usize);
    let Some(title) = session_store::title_of(root, source_id)? else {
        return Ok(None);
    };
    // 标题也要过上限：先给后缀留位，别让 `normalize_title` 把「· 分支」截掉。
    const SUFFIX: &str = " · 分支";
    let base: String = title
        .chars()
        .take(MAX_TITLE_CHARS - SUFFIX.chars().count())
        .collect();
    let fork_title = if base.trim().is_empty() {
        format!("{DEFAULT_TITLE}{SUFFIX}")
    } else {
        format!("{base}{SUFFIX}")
    };
    session_store::fork(root, source_id, new_id, &fork_title, upto, now_secs())
}

pub fn delete(root: &Path, id: &str) -> Result<bool, AppError> {
    validate_session_id(id)?;
    session_store::delete(root, id)
}

/// 把老库里的对话导出成文件（启动时调一次；幂等）。
pub fn ensure_legacy_exported(conn: &Connection, root: &Path) -> Result<(), AppError> {
    session_store::ensure_legacy_exported(conn, root)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(include_str!("../db/migrations/042_agent_sessions.sql"))
            .unwrap();
        conn.execute_batch(include_str!("../db/migrations/043_agent_session_run.sql"))
            .unwrap();
        conn.execute_batch(include_str!("../db/migrations/044_agent_runs.sql"))
            .unwrap();
        conn.execute_batch(include_str!(
            "../db/migrations/046_agent_session_project.sql"
        ))
        .unwrap();
        // 测试库是**手搓**的，不会跑迁移器 —— 每个新迁移都得在这里补一行，
        // 否则会出现"线上好好的、测试里 no such column"（046 与 047 都踩过）。
        conn.execute_batch(include_str!("../db/migrations/047_agent_session_model.sql"))
            .unwrap();
        conn.execute_batch(include_str!(
            "../db/migrations/048_agent_session_context.sql"
        ))
        .unwrap();
        conn.execute_batch(include_str!(
            "../db/migrations/049_agent_session_pinned_archived.sql"
        ))
        .unwrap();
        conn.execute_batch(include_str!("../db/migrations/051_agent_session_goal.sql"))
            .unwrap();
        conn.execute_batch(include_str!("../db/migrations/054_session_index.sql"))
            .unwrap();
        conn
    }

    fn ctx() -> (Connection, TempDir) {
        (db(), TempDir::new().unwrap())
    }

    fn files(root: &Path, project_id: Option<&str>) -> Vec<String> {
        let mut out: Vec<String> = std::fs::read_dir(session_store::sessions_dir(root, project_id))
            .map(|it| {
                it.flatten()
                    .map(|e| e.file_name().to_string_lossy().to_string())
                    .collect()
            })
            .unwrap_or_default();
        out.sort();
        out
    }

    #[test]
    fn title_is_trimmed_capped_and_defaulted() {
        assert_eq!(normalize_title("  订单分析  "), "订单分析");
        assert_eq!(normalize_title("   "), DEFAULT_TITLE);
        assert_eq!(normalize_title(""), DEFAULT_TITLE);
        let long = "字".repeat(200);
        assert_eq!(normalize_title(&long).chars().count(), MAX_TITLE_CHARS);
    }

    #[test]
    fn session_id_rejects_path_like_values() {
        assert!(validate_session_id("agent-abc_123").is_ok());
        for bad in ["", "../etc", "a/b", "a b", "会话", "a".repeat(129).as_str()] {
            assert!(validate_session_id(bad).is_err(), "should reject {bad:?}");
        }
    }

    #[test]
    fn messages_must_be_objects_with_role() {
        assert!(validate_messages(&[serde_json::json!({"role":"user","content":"a"})]).is_ok());
        for bad in [
            serde_json::json!("just a string"),
            serde_json::json!([1, 2, 3]),
            serde_json::json!({"content": "no role"}),
            serde_json::json!({"role": "", "content": "empty role"}),
        ] {
            assert!(
                validate_messages(std::slice::from_ref(&bad)).is_err(),
                "should reject {bad}"
            );
        }
    }

    #[test]
    fn too_many_messages_is_refused() {
        let many: Vec<_> = (0..MAX_MESSAGES + 1)
            .map(|i| serde_json::json!({"role":"user","content": i}))
            .collect();
        assert!(validate_messages(&many).is_err());
    }

    #[test]
    fn context_composition_is_validated_and_round_trips() {
        let (_conn, dir) = ctx();
        let root = dir.path();
        let composition = ContextComposition {
            system_tokens: 1_400,
            tools_tokens: 7_100,
            message_tokens: 258_000,
        };
        assert!(validate_context_composition(&composition).is_ok());
        for bad in [
            ContextComposition {
                system_tokens: -1,
                tools_tokens: 0,
                message_tokens: 0,
            },
            ContextComposition {
                system_tokens: 0,
                tools_tokens: MAX_CONTEXT_TOKENS + 1,
                message_tokens: 0,
            },
            ContextComposition {
                system_tokens: 0,
                tools_tokens: 0,
                message_tokens: i64::MAX,
            },
        ] {
            assert!(
                validate_context_composition(&bad).is_err(),
                "should reject {bad:?}"
            );
        }

        let saved = save(
            root,
            "agent-ctx",
            "上下文",
            None,
            &[serde_json::json!({"role":"user","content":"问"})],
            None,
            None,
            None,
            Some(&composition),
        )
        .unwrap();
        assert_eq!(saved.context_composition, Some(composition.clone()));

        // 读回来还在（重开会话时前端就靠这一格立刻画分项）。
        let detail = load(root, "agent-ctx").unwrap().unwrap();
        assert_eq!(detail.session.context_composition, Some(composition));
    }

    #[test]
    fn fork_copies_messages_and_can_stop_at_a_turn() {
        let (_conn, dir) = ctx();
        let root = dir.path();
        let msgs = vec![
            serde_json::json!({"role":"user","content":"一"}),
            serde_json::json!({"role":"assistant","content":"答一"}),
            serde_json::json!({"role":"user","content":"二"}),
            serde_json::json!({"role":"assistant","content":"答二"}),
        ];
        save(
            root,
            "agent-src",
            "原始",
            Some("p1"),
            &msgs,
            None,
            Some("m1"),
            Some("off"),
            None,
        )
        .unwrap();

        // 整段复制
        let forked = fork(root, "agent-src", "agent-copy", None)
            .unwrap()
            .unwrap();
        assert_eq!(forked.title, "原始 · 分支");
        assert_eq!(forked.message_count, 4);
        assert_eq!(forked.project_id.as_deref(), Some("p1"));
        assert_eq!(forked.model.as_deref(), Some("m1"));
        assert!(!forked.pinned && !forked.archived);

        // 只复制前两条（某一轮的分支）
        let partial = fork(root, "agent-src", "agent-half", Some(2))
            .unwrap()
            .unwrap();
        assert_eq!(partial.message_count, 2);
        let detail = load(root, "agent-half").unwrap().unwrap();
        assert_eq!(detail.messages.len(), 2);
        assert_eq!(detail.messages[1]["content"], "答一");

        // 源会话不被动
        assert_eq!(load(root, "agent-src").unwrap().unwrap().messages.len(), 4);

        // 分叉出来的文件也在同一个项目目录里（文件名用标题 slug）
        let names = files(root, Some("p1"));
        let short = crate::services::session_store::session_short("agent-copy");
        assert!(
            names.iter().any(|f| f.contains(&format!("--{short}"))),
            "{names:?}"
        );

        // 不存在的源会话 → None；坏 id → 报错
        assert!(fork(root, "agent-none", "agent-x", None).unwrap().is_none());
        assert!(fork(root, "a b", "agent-y", None).is_err());
        assert!(fork(root, "agent-src", "../z", None).is_err());
    }

    #[test]
    fn save_load_delete_through_the_service_writes_files_not_db() {
        let (conn, dir) = ctx();
        let root = dir.path();
        let saved = save(
            root,
            "agent-1",
            "  订单分析 ",
            None,
            &[serde_json::json!({"role":"user","content":"问"})],
            None,
            None,
            None,
            None,
        )
        .unwrap();
        assert_eq!(saved.title, "订单分析");

        // 文件真的在（`<标题>--<id8>.session.jsonl`），老库表里一行都没有
        let file = root.join("sessions").join(format!(
            "订单分析--{}.session.jsonl",
            crate::services::session_store::session_short("agent-1")
        ));
        assert!(file.exists(), "{}", file.display());
        let raw = std::fs::read_to_string(&file).unwrap();
        assert!(raw.lines().next().unwrap().contains("hdr"), "{raw}");
        let rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM agent_sessions;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(rows, 0);

        let detail = load(root, "agent-1").unwrap().unwrap();
        assert_eq!(detail.messages.len(), 1);

        assert_eq!(list(&conn, root, None).unwrap().len(), 1);
        assert!(delete(root, "agent-1").unwrap());
        assert!(load(root, "agent-1").unwrap().is_none());
        // 删除进回收站，不直接 rm（v2 一对话一个文件）
        let trash = root.join(".eidon").join("trash").join("sessions");
        assert_eq!(std::fs::read_dir(trash).unwrap().count(), 1);
    }

    #[test]
    fn pin_and_archive_round_trip_and_pin_sorts_first() {
        let (conn, dir) = ctx();
        let root = dir.path();
        session_store::save(
            root,
            "agent-old",
            "旧",
            None,
            &[],
            None,
            None,
            None,
            None,
            100,
        )
        .unwrap();
        session_store::save(
            root,
            "agent-new",
            "新",
            None,
            &[],
            None,
            None,
            None,
            None,
            200,
        )
        .unwrap();

        let rows = list(&conn, root, None).unwrap();
        assert_eq!(rows[0].id, "agent-new");
        assert!(!rows[0].pinned && !rows[0].archived);

        // 置顶旧的那段 → 排到最前
        assert!(set_pinned(root, "agent-old", true).unwrap());
        let rows = list(&conn, root, None).unwrap();
        assert_eq!(rows[0].id, "agent-old");
        assert!(rows[0].pinned);

        // 归档只改标记，不动消息（这里本来就没消息）
        assert!(set_archived(root, "agent-new", true).unwrap());
        let got = load(root, "agent-new").unwrap().unwrap().session;
        assert!(got.archived);
        assert!(!got.pinned);

        // 取消置顶 / 取消归档都要能回去
        assert!(set_pinned(root, "agent-old", false).unwrap());
        assert!(set_archived(root, "agent-new", false).unwrap());
        assert!(!load(root, "agent-old").unwrap().unwrap().session.pinned);
        assert!(!load(root, "agent-new").unwrap().unwrap().session.archived);

        // id 口径与其它命令一致；不存在的会话 → false，不是错误
        assert!(set_pinned(root, "../nope", true).is_err());
        assert!(!set_pinned(root, "agent-missing", true).unwrap());
        assert!(!set_archived(root, "agent-missing", true).unwrap());
    }

    #[test]
    fn update_settings_goes_through_the_service_and_validates_levels() {
        let (_conn, dir) = ctx();
        let root = dir.path();
        save(
            root,
            "agent-1",
            "t",
            None,
            &[],
            None,
            Some("m1"),
            Some("off"),
            None,
        )
        .unwrap();

        assert!(update_settings(root, "agent-1", Some(" m2 "), Some("high")).unwrap());
        let got = load(root, "agent-1").unwrap().unwrap().session;
        assert_eq!(got.model.as_deref(), Some("m2"), "模型 id 会 trim");
        assert_eq!(got.thinking_level.as_deref(), Some("high"));

        // 档位是白名单（写进去之后前端要认得出）
        assert!(update_settings(root, "agent-1", None, Some("insane")).is_err());
        // id 口径与其它命令一致
        assert!(update_settings(root, "../nope", None, None).is_err());
        // 会话还没落盘 → false，不是错误
        assert!(!update_settings(root, "agent-missing", Some("m3"), None).unwrap());
    }

    #[test]
    fn run_status_is_a_whitelist() {
        let ok = AgentRunSummary {
            status: "done".into(),
            duration_ms: None,
            tokens: None,
        };
        assert!(validate_run(&ok).is_ok());

        let bad = AgentRunSummary {
            status: "maybe".into(),
            duration_ms: None,
            tokens: None,
        };
        assert!(validate_run(&bad).is_err(), "界面不认识的状态不许进库");

        let negative = AgentRunSummary {
            status: "done".into(),
            duration_ms: Some(-1),
            tokens: None,
        };
        assert!(validate_run(&negative).is_err());

        let absurd = AgentRunSummary {
            status: "done".into(),
            duration_ms: None,
            tokens: Some(i64::MAX),
        };
        assert!(validate_run(&absurd).is_err());
    }

    #[test]
    fn save_with_run_goes_through_the_service() {
        let (_conn, dir) = ctx();
        let root = dir.path();
        let run = AgentRunSummary {
            status: "cancelled".into(),
            duration_ms: Some(300),
            tokens: Some(12),
        };
        let saved = save(
            root,
            "agent-2",
            "t",
            None,
            &[],
            Some(&run),
            None,
            None,
            None,
        )
        .unwrap();
        assert_eq!(saved.status, "cancelled");
        assert_eq!(saved.last_duration_ms, Some(300));
    }

    #[test]
    fn run_input_is_validated_and_error_is_truncated() {
        let (_conn, dir) = ctx();
        let root = dir.path();
        let base = AgentRunInput {
            session_id: "agent-1".into(),
            status: "done".into(),
            started_at: 100,
            duration_ms: Some(10),
            tokens: Some(1),
            model: None,
            endpoint_id: Some("ep-1".into()),
            error: None,
        };
        assert!(record_run(root, &base).is_ok());

        // 会话 id 与状态都按已有白名单来
        let bad_id = AgentRunInput {
            session_id: "a b".into(),
            ..base.clone()
        };
        assert!(record_run(root, &bad_id).is_err());
        let bad_status = AgentRunInput {
            status: "maybe".into(),
            ..base.clone()
        };
        assert!(record_run(root, &bad_status).is_err());

        // 错误文本会截断（同一份数据，只是别让一行撑爆）
        let long = AgentRunInput {
            status: "failed".into(),
            error: Some("x".repeat(MAX_RUN_ERROR_CHARS + 50)),
            ..base.clone()
        };
        record_run(root, &long).unwrap();
        let runs = list_runs(root, Some("agent-1"), None).unwrap();
        assert_eq!(
            runs[0].error.as_ref().unwrap().chars().count(),
            MAX_RUN_ERROR_CHARS
        );
    }

    #[test]
    fn list_runs_clamps_the_limit() {
        let (_conn, dir) = ctx();
        let root = dir.path();
        assert!(list_runs(root, None, Some(0)).is_ok());
        assert!(list_runs(root, None, Some(10_000)).is_ok());
        // 不存在的会话不报错，只是空
        assert!(list_runs(root, Some("agent-none"), None)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn bad_id_is_refused_before_touching_files() {
        let (_conn, dir) = ctx();
        let root = dir.path();
        assert!(load(root, "../nope").is_err());
        assert!(save(root, "a b", "t", None, &[], None, None, None, None).is_err());
        assert!(delete(root, "a/b").is_err());
    }
}
