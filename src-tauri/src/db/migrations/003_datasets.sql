-- Migration 003: datasets and dataset_versions
-- dataset_versions are immutable snapshots once status = 'ready'.
-- Parquet file path is recorded but files are not created in this step.

CREATE TABLE IF NOT EXISTS datasets (
    id                 TEXT PRIMARY KEY,          -- UUID v4
    project_id         TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name               TEXT NOT NULL,
    source_kind        TEXT NOT NULL,             -- 'file' | 'manual' | plugin source kinds
    latest_version_id  TEXT,                      -- FK set after first ready version
    created_at         TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_datasets_project
    ON datasets(project_id);

CREATE TABLE IF NOT EXISTS dataset_versions (
    id            TEXT PRIMARY KEY,               -- UUID v4
    dataset_id    TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
    version_num   INTEGER NOT NULL,               -- monotonically increasing per dataset
    status        TEXT NOT NULL DEFAULT 'creating', -- 'creating' | 'ready' | 'failed'
    row_count     INTEGER,                        -- NULL until ready
    file_path     TEXT,                           -- relative to project dir, NULL until ready
    error_message TEXT,                           -- set on failed
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    ready_at      TEXT,                           -- set when status -> ready
    UNIQUE (dataset_id, version_num)
);

CREATE INDEX IF NOT EXISTS idx_dataset_versions_dataset
    ON dataset_versions(dataset_id);
