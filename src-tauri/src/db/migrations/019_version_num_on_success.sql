-- Migration 019: version numbers are only assigned to SUCCESSFUL imports.
--
-- Previously every import (including failed ones) consumed a version number
-- at creation time, so v1(success) → v2(failed) → v3(success) left gaps and
-- failures occupied numbers. Now a creating/failed version holds version_num
-- = 0 (unassigned) and the number is allocated inside finalize() — meaning
-- multiple unassigned versions may coexist, so the
-- UNIQUE(dataset_id, version_num) constraint must go (positive numbers stay
-- unique via the transactional MAX+1 allocation in finalize).
--
-- SQLite cannot drop a column/constraint without rebuilding the table, and
-- DROPping dataset_versions would cascade-delete its referencing rows, so
-- dataset_fields and import_jobs are rebuilt alongside (all three keep the
-- exact current schema — fields carries the 008–016 display columns).
-- Existing non-ready versions are reset to 0 so the semantics apply
-- retroactively.

-- 1) dataset_versions without UNIQUE(dataset_id, version_num); 0 = 未分配.
CREATE TABLE IF NOT EXISTS dataset_versions_new (
    id            TEXT PRIMARY KEY,
    dataset_id    TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
    version_num   INTEGER NOT NULL DEFAULT 0,   -- 0 = 未分配（进行中/失败）
    status        TEXT NOT NULL DEFAULT 'creating',
    row_count     INTEGER,
    file_path     TEXT,
    error_message TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    ready_at      TEXT
);
INSERT INTO dataset_versions_new (id, dataset_id, version_num, status, row_count, file_path, error_message, created_at, ready_at)
SELECT id,
       dataset_id,
       CASE WHEN status = 'ready' THEN version_num ELSE 0 END,
       status, row_count, file_path, error_message, created_at, ready_at
FROM dataset_versions;

-- 2) dataset_fields — rebuild so the FK still resolves after the swap.
CREATE TABLE IF NOT EXISTS dataset_fields_new (
    id                    TEXT PRIMARY KEY,
    version_id            TEXT NOT NULL REFERENCES dataset_versions_new(id) ON DELETE CASCADE,
    name                  TEXT NOT NULL,
    dtype                 TEXT NOT NULL,
    nullable              INTEGER NOT NULL DEFAULT 1,
    ordinal               INTEGER NOT NULL,
    visible               INTEGER NOT NULL DEFAULT 1,
    display_format        TEXT NOT NULL DEFAULT 'plain',
    display_decimals      INTEGER NOT NULL DEFAULT -1,
    display_thousands     INTEGER NOT NULL DEFAULT 1,
    null_display          TEXT NOT NULL DEFAULT 'dash',
    display_align         TEXT NOT NULL DEFAULT 'auto',
    display_max_len       INTEGER NOT NULL DEFAULT 0,
    display_prefix        TEXT NOT NULL DEFAULT '',
    display_suffix        TEXT NOT NULL DEFAULT '',
    display_wrap          INTEGER NOT NULL DEFAULT 0,
    display_unit          TEXT NOT NULL DEFAULT 'none',
    display_negative      TEXT NOT NULL DEFAULT 'minus',
    display_date_format   TEXT NOT NULL DEFAULT 'iso',
    display_boolean_style TEXT NOT NULL DEFAULT 'yesno',
    display_boolean_true  TEXT NOT NULL DEFAULT '',
    display_boolean_false TEXT NOT NULL DEFAULT '',
    display_as_text       INTEGER NOT NULL DEFAULT 0,
    UNIQUE (version_id, ordinal)
);
INSERT INTO dataset_fields_new (
    id, version_id, name, dtype, nullable, ordinal, visible,
    display_format, display_decimals, display_thousands, null_display,
    display_align, display_max_len, display_prefix, display_suffix,
    display_wrap, display_unit, display_negative, display_date_format,
    display_boolean_style, display_boolean_true, display_boolean_false, display_as_text
)
SELECT id, version_id, name, dtype, nullable, ordinal, visible,
       display_format, display_decimals, display_thousands, null_display,
       display_align, display_max_len, display_prefix, display_suffix,
       display_wrap, display_unit, display_negative, display_date_format,
       display_boolean_style, display_boolean_true, display_boolean_false, display_as_text
FROM dataset_fields;

-- 3) import_jobs — same reason.
CREATE TABLE IF NOT EXISTS import_jobs_new (
    id             TEXT PRIMARY KEY,
    dataset_id     TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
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

-- 4) Swap (drop referencing tables first so no cascade fires).
DROP TABLE import_jobs;
ALTER TABLE import_jobs_new RENAME TO import_jobs;
DROP TABLE dataset_fields;
ALTER TABLE dataset_fields_new RENAME TO dataset_fields;
DROP TABLE dataset_versions;
ALTER TABLE dataset_versions_new RENAME TO dataset_versions;

CREATE INDEX IF NOT EXISTS idx_dataset_versions_dataset ON dataset_versions(dataset_id);
CREATE INDEX IF NOT EXISTS idx_dataset_fields_version ON dataset_fields(version_id);
CREATE INDEX IF NOT EXISTS idx_import_jobs_dataset ON import_jobs(dataset_id);
CREATE INDEX IF NOT EXISTS idx_import_jobs_version ON import_jobs(version_id);
