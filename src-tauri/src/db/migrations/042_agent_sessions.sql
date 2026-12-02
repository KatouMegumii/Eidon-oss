-- AI 助手会话（P7）。
--
-- 为什么消息存 pi 的 `AgentMessage` **原样 JSON** 而不是拆成列：
-- transcript 是模型的唯一事实来源，而界面视图是从它推导出来的
-- （`src/lib/ai/transcript.ts`）。恢复这份 JSON 就等于同时恢复了对话和界面，
-- 不需要第二套序列化、也不会出现"库里一套、界面另一套"的漂移。
-- 代价是库看不懂消息内部结构 —— 但除了"整份读回、整份写回"，我们本来也不需要看懂。
--
-- 为什么是 `(session_id, ord)` 复合主键而不是自增 id：消息没有独立身份，
-- 它的身份就是"哪个会话的第几条"。ord = 数组下标，读回来就是原顺序。
--
-- 时间用 unix 秒（与 022 的 ai_session_snapshot 一致），不跟页面那批 TEXT 走 ——
-- 会话列表要按时间排序，整数更好排也更好比。
CREATE TABLE IF NOT EXISTS agent_sessions (
    id         TEXT PRIMARY KEY,
    title      TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_messages (
    session_id   TEXT NOT NULL,
    ord          INTEGER NOT NULL,
    message_json TEXT NOT NULL,
    PRIMARY KEY (session_id, ord)
);

-- 列表按最近使用排；读一个会话按 ord 取全部。
CREATE INDEX IF NOT EXISTS idx_agent_sessions_updated ON agent_sessions (updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_messages_session ON agent_messages (session_id, ord);
