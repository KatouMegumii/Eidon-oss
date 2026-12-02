-- Migration 006: per-dataset import configuration (Step 08)
-- Stores the "DataSource config" that drives (re)imports: sheet selection,
-- header row, first data row, field renames and dtype overrides.
-- Kept as JSON on the dataset row so a refresh can reuse the exact same config.

ALTER TABLE datasets ADD COLUMN import_config_json TEXT NOT NULL DEFAULT '{}';
