-- Migration 007: workspace-level datasets + project references (Step 2A)
--
-- Datasets become workspace assets (no project_id); projects reference them
-- through project_dataset_links. Old project-owned datasets are migrated by
-- creating one link per dataset to its original project. All dataset ids,
-- versions, fields, import jobs, import configs and parquet files survive.
--
-- SQLite rebuilds tables that drop a column: rename → create → copy → drop.
-- The whole migration runs inside the migration runner's transaction; any
-- failure rolls back to the pre-007 schema.

-- 1) datasets → datasets_new without project_id, plus an archived flag.
--    latest_version_id is a code-maintained pointer (no FK: the pointer
--    table is rebuilt below and immutability is enforced in the service).
CREATE TABLE IF NOT EXISTS datasets_new (
    id                 TEXT PRIMARY KEY,
    name               TEXT NOT NULL,
    source_kind        TEXT NOT NULL,
    latest_version_id  TEXT,
    created_at         TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at         TEXT NOT NULL DEFAULT (datetime('now')),
    import_config_json TEXT NOT NULL DEFAULT '{}',
    archived           INTEGER NOT NULL DEFAULT 0
);

-- 2) Project ↔ Dataset many-to-many.
CREATE TABLE IF NOT EXISTS project_dataset_links (
    id          TEXT PRIMARY KEY,
    project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    dataset_id  TEXT NOT NULL REFERENCES datasets_new(id) ON DELETE CASCADE,
    alias       TEXT,
    description TEXT,
    added_at    TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (project_id, dataset_id)
);

CREATE INDEX IF NOT EXISTS idx_links_project ON project_dataset_links(project_id);
CREATE INDEX IF NOT EXISTS idx_links_dataset ON project_dataset_links(dataset_id);

-- 3) Copy existing datasets, remembering old project ownership.
--    (datasets_new.import_config_json + latest_version_id carried over.)
INSERT INTO datasets_new (id, name, source_kind, latest_version_id, created_at, updated_at, import_config_json)
SELECT id, name, source_kind, latest_version_id, created_at, updated_at, import_config_json
FROM datasets;

-- 3b) Snapshot old project ownership before datasets.project_id is dropped.
CREATE TABLE IF NOT EXISTS _mig_dataset_project (
    dataset_id TEXT NOT NULL,
    project_id TEXT NOT NULL
);
INSERT INTO _mig_dataset_project (dataset_id, project_id)
SELECT id, project_id FROM datasets;

-- 4) Recreate dataset_versions pointing at datasets_new.
CREATE TABLE IF NOT EXISTS dataset_versions_new (
    id            TEXT PRIMARY KEY,
    dataset_id    TEXT NOT NULL REFERENCES datasets_new(id) ON DELETE CASCADE,
    version_num   INTEGER NOT NULL,
    status        TEXT NOT NULL DEFAULT 'creating',
    row_count     INTEGER,
    file_path     TEXT,
    error_message TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    ready_at      TEXT,
    UNIQUE (dataset_id, version_num)
);
INSERT INTO dataset_versions_new (id, dataset_id, version_num, status, row_count, file_path, error_message, created_at, ready_at)
SELECT id, dataset_id, version_num, status, row_count, file_path, error_message, created_at, ready_at
FROM dataset_versions;

-- 5) Rebuild dataset_fields against the new versions table.
CREATE TABLE IF NOT EXISTS dataset_fields_new (
    id         TEXT PRIMARY KEY,
    version_id TEXT NOT NULL REFERENCES dataset_versions_new(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    dtype      TEXT NOT NULL,
    nullable   INTEGER NOT NULL DEFAULT 1,
    ordinal    INTEGER NOT NULL,
    UNIQUE (version_id, ordinal)
);
INSERT INTO dataset_fields_new (id, version_id, name, dtype, nullable, ordinal)
SELECT id, version_id, name, dtype, nullable, ordinal
FROM dataset_fields;

-- 6) Rebuild import_jobs against the new versions table.
CREATE TABLE IF NOT EXISTS import_jobs_new (
    id             TEXT PRIMARY KEY,
    dataset_id     TEXT NOT NULL REFERENCES datasets_new(id) ON DELETE CASCADE,
    version_id     TEXT NOT NULL REFERENCES dataset_versions_new(id) ON DELETE CASCADE,
    source_kind    TEXT NOT NULL,
    status         TEXT NOT NULL DEFAULT 'pending',
    progress       INTEGER NOT NULL DEFAULT 0,
    current_step   TEXT,
    rows_processed INTEGER NOT NULL DEFAULT 0,
    total_rows     INTEGER,
    error_code     TEXT,
    error_message  TEXT,
    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    started_at     TEXT,
    finished_at    TEXT,
    cancelled_at   TEXT
);
INSERT INTO import_jobs_new (id, dataset_id, version_id, source_kind, status, progress, current_step,
                             rows_processed, total_rows, error_code, error_message,
                             created_at, started_at, finished_at, cancelled_at)
SELECT id, dataset_id, version_id, source_kind, status, progress, current_step,
       rows_processed, total_rows, error_code, error_message,
       created_at, started_at, finished_at, cancelled_at
FROM import_jobs;

-- 7) Swap in the new tables.
DROP TABLE import_jobs;
ALTER TABLE import_jobs_new RENAME TO import_jobs;
DROP TABLE dataset_fields;
ALTER TABLE dataset_fields_new RENAME TO dataset_fields;
DROP TABLE dataset_versions;
ALTER TABLE dataset_versions_new RENAME TO dataset_versions;
DROP TABLE datasets;
ALTER TABLE datasets_new RENAME TO datasets;

-- 8) Recreate the per-project index (now via links).
CREATE INDEX IF NOT EXISTS idx_datasets_archived ON datasets(archived);
CREATE INDEX IF NOT EXISTS idx_dataset_versions_dataset ON dataset_versions(dataset_id);
CREATE INDEX IF NOT EXISTS idx_dataset_fields_version ON dataset_fields(version_id);

-- 9) One link per migrated dataset → its original project (from the snapshot).
INSERT INTO project_dataset_links (id, project_id, dataset_id)
SELECT lower(hex(randomblob(16))), m.project_id, m.dataset_id
FROM _mig_dataset_project m
WHERE EXISTS (SELECT 1 FROM projects p WHERE p.id = m.project_id);

-- 10) Drop the migration snapshot.
DROP TABLE _mig_dataset_project;
