-- How a field renders NULL in previews: 'dash' (—) or 'blank' (empty).
ALTER TABLE dataset_fields ADD COLUMN null_display TEXT NOT NULL DEFAULT 'dash';
