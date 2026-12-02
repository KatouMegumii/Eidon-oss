-- Migration 009: normalize dtype values to the aligned type names.
--
--   text     → string    (the storage type is VARCHAR, the canonical name is string)
--   datetime → timestamp (full timestamp semantics, was previously named datetime)
--
-- Also rewrite any saved import configs whose field overrides reference the
-- old names, so a refresh re-imports with the new canonical dtype.

UPDATE dataset_fields SET dtype = 'string' WHERE dtype = 'text';
UPDATE dataset_fields SET dtype = 'timestamp' WHERE dtype = 'datetime';

-- import_config_json is a JSON object; field overrides live under .fields[].dtype.
UPDATE datasets
SET import_config_json = replace(import_config_json, '"dtype":"text"', '"dtype":"string"')
WHERE import_config_json LIKE '%"dtype":"text"%';

UPDATE datasets
SET import_config_json = replace(import_config_json, '"dtype":"datetime"', '"dtype":"timestamp"')
WHERE import_config_json LIKE '%"dtype":"datetime"%';
