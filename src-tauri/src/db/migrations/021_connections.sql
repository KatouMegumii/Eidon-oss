-- Migration 021: connection center — identity session + AI token state.
-- Secrets/tokens live in the OS Keychain (via keychain.rs); SQLite holds only
-- non-sensitive metadata + a signed reference to the keychain entry.
-- credential_refs (from 001) is reused for the keychain service/account.

CREATE TABLE IF NOT EXISTS connections (
    id              TEXT PRIMARY KEY,            -- connection id
    kind            TEXT NOT NULL,               -- provider kind
    name            TEXT NOT NULL,
    config_json     TEXT NOT NULL DEFAULT '{}',  -- non-secret config
    enabled         INTEGER NOT NULL DEFAULT 1,
    last_checked_at INTEGER,                     -- unix seconds
    last_success_at INTEGER,
    last_status     TEXT,
    last_error_code TEXT,
    created_at      TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS account_sessions (
    id                 TEXT PRIMARY KEY,          -- UUID (session id)
    provider           TEXT NOT NULL,             -- identity provider id
    provider_user_id   TEXT NOT NULL,             -- provider's user id
    open_id            TEXT,
    display_name       TEXT NOT NULL,
    avatar_url         TEXT,
    empcode            TEXT,                      -- provider's directory id
    remember_account   INTEGER NOT NULL DEFAULT 0,
    verified_at        INTEGER NOT NULL,          -- unix seconds
    expires_at         INTEGER NOT NULL,          -- unix seconds (7-day session)
    credential_ref     TEXT,                      -- keychain service/account for tokens
    integrity_signature TEXT,                     -- HMAC over identity fields
    created_at         TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS connection_checks (
    id            TEXT PRIMARY KEY,               -- UUID
    connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    mode          TEXT NOT NULL,                  -- passive | standard | deep
    status        TEXT NOT NULL,                  -- success | error | unknown
    summary       TEXT,
    error_code    TEXT,
    started_at    INTEGER NOT NULL,
    finished_at   INTEGER,
    details_json  TEXT NOT NULL DEFAULT '[]'
);
