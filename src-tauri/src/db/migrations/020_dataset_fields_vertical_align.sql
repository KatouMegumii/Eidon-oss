-- Display vertical alignment (pure display layer): top / center / bottom.
-- Default is top (content top-aligned in its cell), preserving current behavior.
ALTER TABLE dataset_fields ADD COLUMN display_valign TEXT NOT NULL DEFAULT 'top';
