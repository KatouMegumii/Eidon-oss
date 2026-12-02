-- Null-display default is now a truly blank cell (empty string) instead of
-- the legacy "-" marker. Existing fields still holding the old default are
-- migrated; user-customized placeholders (anything else) are left untouched.
UPDATE dataset_fields SET null_display = '' WHERE null_display = 'dash';
