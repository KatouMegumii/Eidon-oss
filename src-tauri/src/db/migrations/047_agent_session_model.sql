-- 会话的模型设置（用户 2026-10-19）。
--
-- 之前 model / thinkingLevel 只活在前端内存里：重启就回到默认，而且**所有会话共用一份** ——
-- 换句话说"这段对话用的是哪个模型"这件事从来没被记住过。
--
-- 两列都可空：
--   * 迁移前的老会话不知道当时用的什么 —— NULL 就是"不知道"，不是"默认模型"；
--   * 新建会话时前端会把当前选择写进来，之后每轮保存都会跟着更新
--     （跟 project_id 不同：归属只在创建时定，模型是**随时可以换**的）。
ALTER TABLE agent_sessions ADD COLUMN model TEXT;
ALTER TABLE agent_sessions ADD COLUMN thinking_level TEXT;
