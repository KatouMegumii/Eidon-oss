CREATE TABLE import_jobs (
    id              TEXT PRIMARY KEY,
    dataset_id      TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
    version_id      TEXT NOT NULL REFERENCES dataset_versions(id) ON DELETE CASCADE,
    source_kind     TEXT NOT NULL,        -- 'mock' | 'file' | plugin source kinds
    status          TEXT NOT NULL DEFAULT 'pending',
                                          -- pending | running | completed | failed
                                          -- cancelled | interrupted
    progress        INTEGER NOT NULL DEFAULT 0,   -- 0-100
    current_step    TEXT,                          -- human-readable step label
    rows_processed  INTEGER NOT NULL DEFAULT 0,
    total_rows      INTEGER,
    error_code      TEXT,
    error_message   TEXT,
    created_at      TEXT NOT NULL DEFAULT (datetime('now')),
    started_at      TEXT,
    finished_at     TEXT,
    cancelled_at    TEXT
);
