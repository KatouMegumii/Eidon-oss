-- Migration 008: dataset_fields visibility flag.
--
-- A field is no longer "deleted" — instead it is toggled hidden. Hiding a field
-- keeps its schema metadata (so it can be re-shown later) while downstream
-- consumers and the preview stop reading it. The parquet column is untouched.

ALTER TABLE dataset_fields ADD COLUMN visible INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_dataset_fields_version_visible
    ON dataset_fields(version_id, visible);
