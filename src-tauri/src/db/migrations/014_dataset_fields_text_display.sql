-- Text-field display metadata: affixes (prefix/suffix) and line wrapping.
-- Pure display layer — the stored data is untouched.
ALTER TABLE dataset_fields ADD COLUMN display_prefix TEXT NOT NULL DEFAULT '';
ALTER TABLE dataset_fields ADD COLUMN display_suffix TEXT NOT NULL DEFAULT '';
-- 0 = single line (truncate with …), 1 = wrap to multiple lines.
ALTER TABLE dataset_fields ADD COLUMN display_wrap INTEGER NOT NULL DEFAULT 0;
