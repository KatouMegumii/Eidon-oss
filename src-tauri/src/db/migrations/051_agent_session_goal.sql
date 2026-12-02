-- 这段对话的目标（P1 · 跨轮长期目标，2026-11-13）。
--
-- 用户从输入卡「+ → 目标」设一句长期有效的目标；它随会话落库（重开还在），
-- 每请求注入上下文（`formatGoal`）。NULL = 没设过 / 已清掉。
--
-- 不放进 `agent_session_save`：一轮跑完的整份保存不该顺手改目标 ——
-- 改目标只走 `agent_session_set_goal` 这一条命令。
ALTER TABLE agent_sessions ADD COLUMN goal TEXT;
