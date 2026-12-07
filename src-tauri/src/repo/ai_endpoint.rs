//! AI endpoint storage (P7 · 拓展).

use rusqlite::{params, Connection};
use crate::domain::ai_endpoint::{AiEndpoint, EndpointProtocol};
use crate::error::AppError;

pub struct SqliteAiEndpointRepo<'a>(pub &'a Connection);

/// 一行端点里用户能改的部分（`save` 用；`secret_account` / `created_at` 只在插入时生效）。
pub struct EndpointRow<'a> {
    pub id: &'a str,
    pub label: &'a str,
    pub base_url: &'a str,
    pub protocol: EndpointProtocol,
    pub default_model: Option<&'a str>,
    pub secret_account: &'a str,
}

const COLS: &str =
    "id, label, base_url, secret_account, created_at, last_used_at, protocol, default_model, provider";

fn map(r: &rusqlite::Row<'_>) -> rusqlite::Result<AiEndpoint> {
    Ok(AiEndpoint {
        id: r.get(0)?,
        label: r.get(1)?,
        base_url: r.get(2)?,
        secret_account: r.get(3)?,
        created_at: r.get(4)?,
        last_used_at: r.get(5)?,
        // 未知取值（新版本写的、老版本读到）按 Anthropic 兜底：那是唯一一直存在的协议。
        protocol: EndpointProtocol::parse(&r.get::<_, String>(6)?).unwrap_or_default(),
        default_model: r.get(7)?,
        // 由服务层按 Keychain 实际情况填；仓储层不碰 Keychain。
        has_token: false,
        provider: r.get(8)?,
        icon: None,
    })
}

impl SqliteAiEndpointRepo<'_> {
    /// Most recently used first; never-used ones by creation order.
    pub fn list(&self) -> Result<Vec<AiEndpoint>, AppError> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT {COLS} FROM ai_endpoints
             ORDER BY COALESCE(last_used_at, created_at) DESC, id ASC;"
        ))?;
        let rows = stmt.query_map([], map)?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    pub fn get(&self, id: &str) -> Result<Option<AiEndpoint>, AppError> {
        let mut stmt = self
            .0
            .prepare(&format!("SELECT {COLS} FROM ai_endpoints WHERE id = ?1;"))?;
        let mut rows = stmt.query_map([id], map)?;
        match rows.next() {
            Some(row) => Ok(Some(row?)),
            None => Ok(None),
        }
    }

    pub fn count(&self) -> Result<i64, AppError> {
        Ok(self
            .0
            .query_row("SELECT COUNT(*) FROM ai_endpoints;", [], |r| r.get(0))?)
    }

    /// Insert or update. **Keeps `secret_account` and `created_at`** on update —
    /// editing a label must not orphan the stored token.
    pub fn save(&self, row: &EndpointRow<'_>, now: i64) -> Result<(), AppError> {
        self.0.execute(
            "INSERT INTO ai_endpoints
                 (id, label, base_url, secret_account, created_at, last_used_at, protocol, default_model)
             VALUES (?1, ?2, ?3, ?4, ?5, NULL, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET
                 label = excluded.label, base_url = excluded.base_url,
                 protocol = excluded.protocol, default_model = excluded.default_model;",
            params![
                row.id,
                row.label,
                row.base_url,
                row.secret_account,
                now,
                row.protocol.as_str(),
                row.default_model
            ],
        )?;
        Ok(())
    }

    /// Insert only if the id is absent (used for the plugin seed). An existing row keeps the
    /// user's label / URL, but gets the provider if it had none (rows seeded before OS-04c).
    #[allow(clippy::too_many_arguments)]
    pub fn insert_if_absent(
        &self,
        id: &str,
        label: &str,
        base_url: &str,
        protocol: EndpointProtocol,
        secret_account: &str,
        provider: Option<&str>,
        now: i64,
    ) -> Result<(), AppError> {
        self.0.execute(
            "INSERT OR IGNORE INTO ai_endpoints
                 (id, label, base_url, secret_account, created_at, last_used_at, protocol, provider)
             VALUES (?1, ?2, ?3, ?4, ?5, NULL, ?6, ?7);",
            params![id, label, base_url, secret_account, now, protocol.as_str(), provider],
        )?;
        if provider.is_some() {
            self.0.execute(
                "UPDATE ai_endpoints SET provider = ?2 WHERE id = ?1 AND provider IS NULL;",
                params![id, provider],
            )?;
        }
        Ok(())
    }

    pub fn touch(&self, id: &str, now: i64) -> Result<(), AppError> {
        self.0.execute(
            "UPDATE ai_endpoints SET last_used_at = ?2 WHERE id = ?1;",
            params![id, now],
        )?;
        Ok(())
    }

    pub fn delete(&self, id: &str) -> Result<bool, AppError> {
        let n = self
            .0
            .execute("DELETE FROM ai_endpoints WHERE id = ?1;", [id])?;
        Ok(n > 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;

    fn row<'a>(
        id: &'a str,
        label: &'a str,
        base_url: &'a str,
        protocol: EndpointProtocol,
        secret_account: &'a str,
    ) -> EndpointRow<'a> {
        EndpointRow { id, label, base_url, protocol, default_model: None, secret_account }
    }

    fn db() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        migrations::run(&mut conn).unwrap();
        conn
    }

    #[test]
    fn save_list_get_delete_round_trip() {
        let conn = db();
        let repo = SqliteAiEndpointRepo(&conn);
        repo.save(&row("a", "本地", "http://127.0.0.1:8080", EndpointProtocol::Openai, "ai:endpoint:a"), 100).unwrap();
        repo.save(&row("b", "公司", "https://x.example.com", EndpointProtocol::Anthropic, "ai:token"), 200).unwrap();

        let list = repo.list().unwrap();
        assert_eq!(list.len(), 2);
        // 没用过的按创建时间倒序 → b 在前
        assert_eq!(list[0].id, "b");

        assert_eq!(repo.get("a").unwrap().unwrap().label, "本地");
        assert_eq!(repo.get("a").unwrap().unwrap().protocol, EndpointProtocol::Openai);
        assert!(repo.get("nope").unwrap().is_none());
        assert!(repo.delete("a").unwrap());
        assert!(!repo.delete("a").unwrap());
    }

    #[test]
    fn save_keeps_secret_account_and_created_at_on_update() {
        let conn = db();
        let repo = SqliteAiEndpointRepo(&conn);
        repo.save(&row("a", "旧名", "https://one.example.com", EndpointProtocol::Anthropic, "ai:token"), 100).unwrap();
        repo.save(&row("a", "新名", "https://two.example.com", EndpointProtocol::Anthropic, "ai:endpoint:a"), 999).unwrap();

        let got = repo.get("a").unwrap().unwrap();
        assert_eq!(got.label, "新名");
        assert_eq!(got.base_url, "https://two.example.com");
        // 改个名字不该把凭证挪走、也不该改创建时间
        assert_eq!(got.secret_account, "ai:token");
        assert_eq!(got.created_at, 100);
    }

    #[test]
    fn insert_if_absent_does_not_clobber() {
        let conn = db();
        let repo = SqliteAiEndpointRepo(&conn);
        repo.save(&row("default", "改过的名字", "https://custom.example.com", EndpointProtocol::Anthropic, "ai:token"), 100).unwrap();
        repo.insert_if_absent("default", "默认", "https://legacy.example.com", EndpointProtocol::Anthropic, "ai:token", Some("some_plugin"), 999).unwrap();
        let got = repo.get("default").unwrap().unwrap();
        assert_eq!(got.label, "改过的名字");
        // OS-04c 之前种下的行补上提供方（不覆盖用户改过的名字 / 地址）
        assert_eq!(got.provider.as_deref(), Some("some_plugin"));
    }

    #[test]
    fn touch_moves_an_endpoint_to_the_front() {
        let conn = db();
        let repo = SqliteAiEndpointRepo(&conn);
        repo.save(&row("a", "A", "https://a.example.com", EndpointProtocol::Anthropic, "ai:endpoint:a"), 100).unwrap();
        repo.save(&row("b", "B", "https://b.example.com", EndpointProtocol::Anthropic, "ai:endpoint:b"), 200).unwrap();
        repo.touch("a", 300).unwrap();
        assert_eq!(repo.list().unwrap()[0].id, "a");
    }
}
