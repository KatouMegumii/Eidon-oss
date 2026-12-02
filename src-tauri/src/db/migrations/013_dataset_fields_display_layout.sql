ALTER TABLE dataset_fields ADD COLUMN display_align TEXT NOT NULL DEFAULT 'auto';
ALTER TABLE dataset_fields ADD COLUMN display_max_len INTEGER NOT NULL DEFAULT 0;
