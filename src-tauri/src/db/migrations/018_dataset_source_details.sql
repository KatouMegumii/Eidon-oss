-- Per-dataset source snapshot: where the dataset's data actually came from,
-- captured at import time (the source file may move or disappear later, so
-- the lineage graph shows this snapshot, not a live file read).
-- One row per dataset (upserted on each successful import, keeping the
-- LATEST import's source as the current lineage fact).
CREATE TABLE IF NOT EXISTS dataset_source_details (
    id                 TEXT PRIMARY KEY,
    dataset_id         TEXT NOT NULL UNIQUE REFERENCES datasets(id) ON DELETE CASCADE,
    source_kind        TEXT NOT NULL,                -- 'file' | 'manual' | plugin source kinds
    -- file source
    file_path          TEXT,                          -- absolute path at import time
    file_name          TEXT,
    file_size_bytes    INTEGER,
    file_modified_at   TEXT,                          -- RFC3339 (import-time snapshot)
    encoding           TEXT,
    sheet_name         TEXT,
    delimiter          TEXT,
    -- paste source
    paste_preview      TEXT,                          -- first ~80 chars of the pasted text
    -- reserved for query / plugin imports
    mcp_query          TEXT,
    mcp_connection     TEXT,
    artnova_url        TEXT,
    created_at         TEXT NOT NULL,
    updated_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_source_details_dataset ON dataset_source_details(dataset_id);
