-- Extended display metadata for numeric / date / boolean fields.
-- Pure display layer — the stored data is untouched.
ALTER TABLE dataset_fields ADD COLUMN display_unit TEXT NOT NULL DEFAULT 'none';
-- Numeric unit abbreviation: none / k / m / b (12,812,979 → 12.8M).
ALTER TABLE dataset_fields ADD COLUMN display_negative TEXT NOT NULL DEFAULT 'minus';
-- Negative style: minus (-123) / parens ((123)).
ALTER TABLE dataset_fields ADD COLUMN display_date_format TEXT NOT NULL DEFAULT 'iso';
-- Date display preset key: iso / cn / us / short / datetime / time.
ALTER TABLE dataset_fields ADD COLUMN display_boolean_style TEXT NOT NULL DEFAULT 'yesno';
-- Boolean display style: yesno / check / truefalse / binary / custom.
ALTER TABLE dataset_fields ADD COLUMN display_boolean_true TEXT NOT NULL DEFAULT '';
-- Custom TRUE text (used when display_boolean_style = 'custom').
ALTER TABLE dataset_fields ADD COLUMN display_boolean_false TEXT NOT NULL DEFAULT '';
-- Custom FALSE text (used when display_boolean_style = 'custom').
