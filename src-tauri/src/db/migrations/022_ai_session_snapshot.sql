-- Migration 022: AI credential auth snapshot (non-secret).
-- Option A: the AI card's "configured / expiry" state is read from here at
-- startup so we never probe the OS Keychain on every launch (which was
-- prompting on macOS in dev). The AI token itself still lives in the
-- Keychain; this table is only a non-sensitive cache of whether it is
-- configured and when it expires. It is written on login/exchange and
-- cleared on logout.

CREATE TABLE IF NOT EXISTS ai_session_snapshot (
    id                    INTEGER PRIMARY KEY CHECK (id = 1),  -- singleton
    credential_configured INTEGER NOT NULL DEFAULT 0,
    expires_at            INTEGER,                              -- unix seconds
    updated_at            INTEGER NOT NULL                      -- unix seconds
);
