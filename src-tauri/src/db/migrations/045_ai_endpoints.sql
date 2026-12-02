-- AI 端点（P7 · 拓展：多端点）。
--
-- 背景：端点的 base URL 原来是**硬编码在源码里**的常量，于是用户根本换不了端点。
-- 这张表把它变成数据。
--
-- **不在这里种默认行**：那个 URL 在 Rust 里已经有一处（`AI_CHAT_BASE_URL`），
-- 在 SQL 里再写一遍就是同一个事实存两处（这一轮已经因为"存两处"踩过两个 bug）。
-- 种子由 `db::open` 里那句 `ensure_default_endpoint` 幂等地插入，URL 仍然只有一处。
CREATE TABLE IF NOT EXISTS ai_endpoints (
    id             TEXT PRIMARY KEY,
    label          TEXT NOT NULL,
    base_url       TEXT NOT NULL,
    -- 这个端点的 token 放在 Keychain 的哪个账号下。显式存而不是按 id 现拼：
    -- 最早那个端点沿用已有的 `ai:token`（历史凭证），新端点才用 `ai:endpoint:<id>`。
    secret_account TEXT NOT NULL,
    created_at     INTEGER NOT NULL,
    last_used_at   INTEGER
);

-- 列表按最近使用排（用过的排前面，没用的按创建时间）。
CREATE INDEX IF NOT EXISTS idx_ai_endpoints_used ON ai_endpoints (last_used_at DESC);
