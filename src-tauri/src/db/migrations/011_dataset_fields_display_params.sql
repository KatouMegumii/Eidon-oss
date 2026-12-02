-- Structured display params: decimals (-1 = auto) and thousands separator flag.
ALTER TABLE dataset_fields ADD COLUMN display_decimals INTEGER NOT NULL DEFAULT -1;
ALTER TABLE dataset_fields ADD COLUMN display_thousands INTEGER NOT NULL DEFAULT 1;
