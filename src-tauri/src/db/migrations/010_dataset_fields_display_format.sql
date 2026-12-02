-- Add display_format to dataset_fields for numeric display (plain/thousands/percent).
ALTER TABLE dataset_fields ADD COLUMN display_format TEXT NOT NULL DEFAULT 'plain';
