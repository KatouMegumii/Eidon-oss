-- 会话的"上一次运行"摘要（P7 · 首页的「最近任务」要用）。
--
-- 为什么把摘要**冗余在会话行上**，而不是现在就去建一张 `agent_runs` 运行记录表：
-- 首页要问的是"这段对话最后怎么样了"，一次查询、一行一读。运行记录表是另一件事
-- （跨会话的运行历史、统计、排查），等真要做那个功能时再建；那时这张摘要可以变成
-- 它的物化缓存，而不是被它取代 —— 因为首页那条查询不该为此多一次 join。
--
-- 为什么 `status` 给 DEFAULT 'done' 而不是 NULL：老会话都是"聊完了"的状态，
-- 而且 `NOT NULL` 让界面不必处理"状态未知"这一格。
--
-- `last_run_at` 允许 NULL：迁移之前建的会话没有这个信息，界面按 `updated_at` 兜底。
ALTER TABLE agent_sessions ADD COLUMN status TEXT NOT NULL DEFAULT 'done';

-- 上一次运行**结束**的时刻（unix 秒）。`updated_at` 是"最后一次写入"，语义不同：
-- 改名也会动 `updated_at`，但它不是一次运行。
ALTER TABLE agent_sessions ADD COLUMN last_run_at INTEGER;

-- 上一次运行的耗时与总 token（没有就留 NULL，界面不编数字）。
ALTER TABLE agent_sessions ADD COLUMN last_duration_ms INTEGER;
ALTER TABLE agent_sessions ADD COLUMN last_tokens INTEGER;
