-- 跨会话记忆（P1，2026-11-13）。
--
-- 用户让助手「记住这件事」时落在这里：跨会话、全局（v1 不按项目隔离 ——
-- 记忆是用户对助手说的话，不是某个项目的资产）。
--
-- 上下文每请求注入最近若干条（只读前端的进程内缓存，不在请求路径上跑查询）；
-- 写入要过确认卡，删除走工具；UI 暂不单独做（背忘/查看先靠对话里的工具）。
CREATE TABLE IF NOT EXISTS agent_memories (
    id TEXT PRIMARY KEY,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

-- 注入按「最近更新的在前」取。
CREATE INDEX IF NOT EXISTS idx_agent_memories_updated_at ON agent_memories(updated_at DESC);
