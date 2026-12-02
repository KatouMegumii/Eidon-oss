-- A report-source plugin's origin of an import: which report, from which
-- dashboard, with which filters applied. Such an import reuses the file-import
-- pipeline on a temporary flattened CSV, so without this the lineage would show
-- that temp path as the dataset's origin. Filter values are the business values
-- the user chose (never cookies or tokens) and are stored as a JSON array of
-- {label, key, value}. The columns are read and written by that plugin only.
--
-- The `*_url` column from 018 stays reserved and unused.
--
-- 编号从 23 改成 24：23 已被另一支功能（`023_account_sessions_email.sql`）在真实
-- 数据库里应用过（`_schema_versions` 记录着 23），那条记录不会因为功能被 revert 而
-- 消失，于是同号的迁移会被跳过、这些列永远建不出来。迁移号只能往前取。
ALTER TABLE dataset_source_details ADD COLUMN artnova_report_id_code TEXT;
ALTER TABLE dataset_source_details ADD COLUMN artnova_report_name TEXT;
ALTER TABLE dataset_source_details ADD COLUMN artnova_dashboard_id_code TEXT;
ALTER TABLE dataset_source_details ADD COLUMN artnova_filters TEXT;
