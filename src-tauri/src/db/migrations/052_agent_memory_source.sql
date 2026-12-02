-- 记忆的来源（2026-11-16）。
--
-- `manual` = 用户明确让助手记的（或用户在对话里点的「记住」）；
-- `auto`   = 助手在轮末**自己提炼**的（设置里可关，记忆页标「自动」）。
--
-- 为什么要分：自动写入的东西必须**看得出是自动写的** —— 用户扫一眼就知道哪几条
-- 值得复核、哪几条是自己确认过的；删的时候也有依据。
ALTER TABLE agent_memories ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';
