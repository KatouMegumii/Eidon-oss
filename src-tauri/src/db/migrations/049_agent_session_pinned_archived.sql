-- 会话的置顶 / 归档（用户 2026-11-06）。
--
-- 置顶：列表里排在最前（`pinned DESC, updated_at DESC`），行上常驻一枚 pin。
-- 归档：默认从列表里隐藏；「设置 → AI 对话 → 显示已归档会话」打开后才出现。
--
-- 两列都 NOT NULL DEFAULT 0：老会话读回来就是"没置顶、没归档"，
-- 前端不该为了新字段再写一遍 `?? false`。
ALTER TABLE agent_sessions ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE agent_sessions ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
