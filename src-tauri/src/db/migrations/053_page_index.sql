-- 053: 页面文件索引（P2）。
--
-- 2026-11-17 起一页 = 一个 `<workspace>/projects/<project>/pages/*.page.json` 文件，
-- **文件是真相**；这张表只是可重建的读缓存：
-- - 列表（按创建顺序）不必为了画一行侧栏去解析几十个 JSON；
-- - 按页面 id 找文件路径（get / save / rename / delete / 在 Finder 中显示）先查这里，
--   miss 再扫目录并补写回来。
--
-- 删掉整张表 / `.eidon/workspace.db` 都不会丢内容：下次 `list` 会按文件重建。
-- `mtime_ms` 用来发现"文件被外部改过"：对不上就重读那一个文件。
CREATE TABLE IF NOT EXISTS page_index (
    id         TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    name       TEXT NOT NULL,
    file_name  TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision   TEXT NOT NULL,
    size       INTEGER NOT NULL DEFAULT 0,
    mtime_ms   INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_page_index_project
    ON page_index(project_id, created_at);
