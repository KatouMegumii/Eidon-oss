//! `app_settings`（key → JSON）的读写。
//!
//! 一张从 001 就存在、但一直没人用的表。第一份真实使用者是侧栏偏好
//! （见 `domain::sidebar_prefs`）。故意只做**通用**的取 / 存：键的语义与校验归 service，
//! 这里不认识任何具体的键。

use crate::error::AppError;
use rusqlite::{params, Connection, OptionalExtension};

pub struct SqliteAppSettingsRepo<'a>(pub &'a Connection);

impl SqliteAppSettingsRepo<'_> {
    pub fn get(&self, key: &str) -> Result<Option<String>, AppError> {
        Ok(self
            .0
            .query_row(
                "SELECT value_json FROM app_settings WHERE key = ?1;",
                [key],
                |r| r.get::<_, String>(0),
            )
            .optional()?)
    }

    /// 写回（有就覆盖）。
    pub fn set(&self, key: &str, value_json: &str) -> Result<(), AppError> {
        self.0.execute(
            "INSERT INTO app_settings (key, value_json) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET
                 value_json = excluded.value_json,
                 updated_at = datetime('now');",
            params![key, value_json],
        )?;
        Ok(())
    }
}
