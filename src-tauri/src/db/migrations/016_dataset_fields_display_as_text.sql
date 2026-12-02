-- Display-as-text flag: any field type may be rendered as plain text
-- (original value + affixes/wrapping), independent of its storage dtype.
-- Mirrors Metabase's display type being separate from the raw type.
ALTER TABLE dataset_fields ADD COLUMN display_as_text INTEGER NOT NULL DEFAULT 0;
