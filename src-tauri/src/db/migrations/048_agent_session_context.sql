-- 上下文分项：最近一次请求的「系统提示词 / 工具定义 / 对话消息」估算构成。
--
-- 只服务状态栏「上下文已用」卡片的分项显示 —— 重开会话时不用等下一次请求，
-- 立刻就能把三块画出来。值是 JSON（{system_tokens, tools_tokens, message_tokens}）；
-- NULL = 还没量过（迁移前的老会话，或这段对话还没发过请求）。
ALTER TABLE agent_sessions ADD COLUMN context_composition TEXT;
