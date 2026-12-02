-- Migration 002: project lifecycle fields
ALTER TABLE projects ADD COLUMN last_opened_at TEXT;
