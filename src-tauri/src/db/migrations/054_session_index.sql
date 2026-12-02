-- 会话列表的可重建读缓存（2026-11-17，Step 07）。
--
-- 文件仍是真相（`sessions/*.session.jsonl`）；这张表只回答"有哪些会话、元信息是什么"，
-- 让侧栏列表不必为了 1000 段对话把几百 MB JSONL 整份重放。
-- 对不上（外部删文件 / 改文件 / 索引丢了）时按文件 mtime + size 增量对齐，必要时整表重建。
--
-- `file_name` / `mtime_ms` / `size` 只用于对账；`context_composition` 存 JSON。
CREATE TABLE IF NOT EXISTS session_index (
    id                  TEXT PRIMARY KEY,
    project_id          TEXT,
    title               TEXT NOT NULL,
    created_at          INTEGER NOT NULL,
    updated_at          INTEGER NOT NULL,
    message_count       INTEGER NOT NULL,
    status              TEXT NOT NULL,
    last_run_at         INTEGER,
    last_duration_ms    INTEGER,
    last_tokens         INTEGER,
    model               TEXT,
    thinking_level      TEXT,
    pinned              INTEGER NOT NULL DEFAULT 0,
    archived            INTEGER NOT NULL DEFAULT 0,
    goal                TEXT,
    context_composition TEXT,
    file_name           TEXT NOT NULL,
    mtime_ms            INTEGER NOT NULL,
    size                INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_session_index_updated
    ON session_index (updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_session_index_project
    ON session_index (project_id, updated_at DESC);
