-- Migration 005: dataset_fields — schema inferred from a ready DatasetVersion

CREATE TABLE IF NOT EXISTS dataset_fields (
    id           TEXT PRIMARY KEY,
    version_id   TEXT NOT NULL REFERENCES dataset_versions(id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    dtype        TEXT NOT NULL,   -- 'integer' | 'float' | 'text' | 'boolean' | 'date' | 'datetime' | 'unknown'
    nullable     INTEGER NOT NULL DEFAULT 1,  -- 1 = nullable, 0 = not-null
    ordinal      INTEGER NOT NULL,            -- column position (0-based)
    UNIQUE (version_id, ordinal)
);

CREATE INDEX IF NOT EXISTS idx_dataset_fields_version
    ON dataset_fields(version_id);
