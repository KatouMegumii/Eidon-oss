//! AI 助手会话的 DTO（P7）。
//!
//! 消息体是 `serde_json::Value`：库里存的就是 `pi` 的 `AgentMessage` 原样 JSON，
//! 这一层**故意不解释它的结构** —— transcript 归前端与 pi 所有，Rust 只负责
//! "整份存、整份取"。唯一的例外是校验时会确认每条是个带 `role` 的对象，
//! 免得半截坏数据写进库、下次读回来把整个会话读挂。

use serde::{Deserialize, Serialize};

/// 上下文分项（最近一次请求的三块估算构成）。
///
/// 只用于状态栏的展示；不参与预算 / 压缩，也不保证和 provider 的总数逐项对应
/// （比例是请求体估算、总数是 usage 实测 —— 见前端 `sessionStats`）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct ContextComposition {
    pub system_tokens: i64,
    pub tools_tokens: i64,
    pub message_tokens: i64,
}

/// 会话元信息（列表用，不带消息体）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct AgentSession {
    pub id: String,
    pub title: String,
    /// 这段对话属于哪个项目；`None` = 从首页发起的全局对话（只出现在全局列表里）。
    pub project_id: Option<String>,
    /// unix 秒。
    pub created_at: i64,
    pub updated_at: i64,
    /// 消息条数 —— 列表里显示，免得为了一个数字把消息全读出来。
    pub message_count: i64,
    /// 上一次运行的结果：`running` / `done` / `failed` / `cancelled`。
    pub status: String,
    /// 上一次运行**结束**的时刻（unix 秒）；迁移前的老会话是 `None`。
    pub last_run_at: Option<i64>,
    pub last_duration_ms: Option<i64>,
    pub last_tokens: Option<i64>,
    /// 这段对话用的模型 id；`None` = 迁移前的老会话，不知道当时用的是哪个。
    pub model: Option<String>,
    /// 推理等级（`off` / `low` / `medium` / `high` / `max`）；理由同 `model`。
    pub thinking_level: Option<String>,
    /// 最近一次请求的上下文分项；`None` = 还没量过（老会话 / 没发过请求）。
    pub context_composition: Option<ContextComposition>,
    /// 置顶：列表里排在最前，行上常驻一枚 pin（用户 2026-11-06）。
    pub pinned: bool,
    /// 归档：默认从列表里隐藏，设置里打开"显示已归档会话"才出现。
    pub archived: bool,
    /// 这段对话的目标（「+ → 目标」设的一句长期目标）；`None` = 没设。
    #[serde(default)]
    pub goal: Option<String>,
}

/// 一条运行记录（一轮跑完写一行）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct AgentRun {
    pub id: i64,
    pub session_id: String,
    pub status: String,
    /// unix 秒。
    pub started_at: i64,
    pub ended_at: i64,
    pub duration_ms: Option<i64>,
    pub tokens: Option<i64>,
    pub model: Option<String>,
    /// 这一轮用的是哪个端点（OS-04c 起写进 run 行；老运行没有）。
    #[serde(default)]
    pub endpoint_id: Option<String>,
    pub error: Option<String>,
}

/// Token 活动的一个点：一条助手消息落定时的 unix 秒 + token 数。
///
/// 历史用量只存在消息的 `usage` 里（运行账本是后来才有的），所以设置页的
/// Token 活动从会话日志的助手消息折出来，不读 `run` 行。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct TokenPoint {
    pub at: i64,
    pub tokens: i64,
    /// 输入 / 输出 / 缓存读写分开给：模型明细的缓存命中率与堆叠条要用。
    #[serde(default)]
    pub input: i64,
    #[serde(default)]
    pub output: i64,
    #[serde(default)]
    pub cache_read: i64,
    #[serde(default)]
    pub cache_write: i64,
    /// 哪个模型（助手消息自带；老数据可能没有）。设置 → 用量按它拆（OS-04c）。
    #[serde(default)]
    pub model: Option<String>,
    /// 这条消息的费用（pi 按自带价目表算的，单位 USD；自建端点常为 0，界面只在 >0 时显示）。
    #[serde(default)]
    pub cost: Option<f64>,
    /// 这段对话的 id：最长聊天跨度按它分组。
    #[serde(default)]
    pub session_id: Option<String>,
    /// 助手消息存在但拿不到 usage / token 为 0：只用于「统计覆盖」，不参与合计。
    #[serde(default)]
    pub missing_usage: bool,
}

/// 写一条运行记录时的输入（`id` 由库给）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct AgentRunInput {
    pub session_id: String,
    pub status: String,
    pub started_at: i64,
    #[serde(default)]
    pub duration_ms: Option<i64>,
    #[serde(default)]
    pub tokens: Option<i64>,
    #[serde(default)]
    pub model: Option<String>,
    /// 用的是哪个端点（OS-04c 起才记；用量从此能按端点拆）。
    #[serde(default)]
    pub endpoint_id: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
}

/// 一次运行的结果摘要（首页「最近任务」那一列要用）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct AgentRunSummary {
    pub status: String,
    #[serde(default)]
    pub duration_ms: Option<i64>,
    #[serde(default)]
    pub tokens: Option<i64>,
}

/// 会话 + 它的全部消息（按 `ord`）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct AgentSessionDetail {
    pub session: AgentSession,
    pub messages: Vec<serde_json::Value>,
}

/// 保存请求：**整份替换**。
///
/// 一次 agent 跑完（`agent_end`）才写一次，写的是当前完整 transcript。
/// 逐条增量写要维护"哪条已经存过"，而 transcript 会被 pi 改写（工具结果回填等），
/// 增量口径迟早跟真实内容对不上。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct SaveAgentSessionRequest {
    /// 只在**创建**时生效（之后不会把会话改到别的项目）。
    #[serde(default)]
    pub project_id: Option<String>,
    pub session_id: String,
    pub title: String,
    pub messages: Vec<serde_json::Value>,
    /// 这一轮的结果摘要。缺省 = **不动**摘要那几格（只存消息的场景，比如切换会话时补存）。
    #[serde(default)]
    pub run: Option<AgentRunSummary>,
    /// 这段对话的模型设置。缺省 = 不动那两格。
    ///
    /// 跟 `project_id` 的区别：归属只在创建时写定，模型是**随时可以换**的，
    /// 所以 ON CONFLICT 分支要跟着更新。
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub thinking_level: Option<String>,
    /// 上下文分项。缺省 = **不动**（补存消息时别把它冲掉）。
    #[serde(default)]
    pub context_composition: Option<ContextComposition>,
}

/// 只改这段会话的模型设置（不碰消息、不碰运行摘要、不动 `updated_at`）。
///
/// 为什么单独一条：模型是"随时可换"的，不能等一轮跑完才落库 ——
/// 用户换完模型直接切走会话，切回来不该变回旧的（2026-10-19 报过）。
/// 缺省某一格 = 这次不改它（跟 `SaveAgentSessionRequest` 的 COALESCE 口径一致）。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct UpdateAgentSessionSettingsRequest {
    pub session_id: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub thinking_level: Option<String>,
    /// 上下文分项。缺省 = **不动**（补存消息时别把它冲掉）。
    #[serde(default)]
    pub context_composition: Option<ContextComposition>,
}
