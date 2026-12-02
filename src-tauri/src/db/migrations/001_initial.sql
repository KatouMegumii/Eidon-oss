-- Migration 001: initial schema
-- Tables deferred to later steps: dataset_versions, import_jobs, chart_specs, canvas_nodes.
-- credential_refs stores only keychain service/account references — never plaintext secrets.
-- NOTE: PRAGMA journal_mode and PRAGMA foreign_keys are connection-level settings;
--       they must be set before migrations run, not inside a migration transaction.

CREATE TABLE IF NOT EXISTS projects (
    id          TEXT PRIMARY KEY,   -- UUID v4
    name        TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS data_sources (
    id          TEXT PRIMARY KEY,   -- UUID v4
    project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    kind        TEXT NOT NULL,      -- 'file' | plugin source kinds
    config_json TEXT NOT NULL DEFAULT '{}',  -- non-secret config only
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_data_sources_project
    ON data_sources(project_id);

CREATE TABLE IF NOT EXISTS credential_refs (
    id              TEXT PRIMARY KEY,   -- UUID v4
    data_source_id  TEXT NOT NULL REFERENCES data_sources(id) ON DELETE CASCADE,
    label           TEXT NOT NULL,      -- human description, e.g. "MCP OAuth token"
    keychain_service TEXT NOT NULL,     -- keychain lookup key (service)
    keychain_account TEXT NOT NULL,     -- keychain lookup key (account)
    created_at      TEXT NOT NULL DEFAULT (datetime('now'))
    -- NO secret column — plaintext tokens are never stored here
);

CREATE INDEX IF NOT EXISTS idx_credential_refs_source
    ON credential_refs(data_source_id);

CREATE TABLE IF NOT EXISTS app_settings (
    key         TEXT PRIMARY KEY,
    value_json  TEXT NOT NULL,
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
