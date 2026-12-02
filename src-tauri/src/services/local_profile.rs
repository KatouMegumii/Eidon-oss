//! 本机资料的读写（OS-05，`docs/ENGINEERING.md` §7）。存全局库的 `local_profile`：
//! 换工作区不换人。没有那一行就取系统用户名。

use rusqlite::{params, Connection, OptionalExtension};

use crate::domain::local_profile::{LocalProfile, NAME_MAX_CHARS};
use crate::error::AppError;

/// 系统用户名（`USER` / `USERNAME` / `LOGNAME`）；都没有就叫「我」。
fn system_user_name() -> String {
    ["USER", "USERNAME", "LOGNAME"]
        .iter()
        .filter_map(|k| std::env::var(k).ok())
        .map(|v| v.trim().to_string())
        .find(|v| !v.is_empty())
        .unwrap_or_else(|| "我".to_string())
}

pub fn get(conn: &Connection) -> Result<LocalProfile, AppError> {
    let stored: Option<String> = conn
        .query_row("SELECT name FROM local_profile WHERE id = 1;", [], |r| {
            r.get(0)
        })
        .optional()?;
    Ok(match stored {
        Some(name) => LocalProfile {
            name,
            is_default: false,
        },
        None => LocalProfile {
            name: system_user_name(),
            is_default: true,
        },
    })
}

/// 改名。空串（去掉首尾空白后）= 回到系统用户名。
pub fn set_name(conn: &Connection, name: &str) -> Result<LocalProfile, AppError> {
    let name = name.trim();
    if name.is_empty() {
        conn.execute("DELETE FROM local_profile WHERE id = 1;", [])?;
        return get(conn);
    }
    if name.chars().count() > NAME_MAX_CHARS {
        return Err(AppError::InvalidInput(format!(
            "name is longer than {NAME_MAX_CHARS} characters"
        )));
    }
    if name.chars().any(char::is_control) {
        return Err(AppError::InvalidInput(
            "name contains control characters".into(),
        ));
    }
    conn.execute(
        "INSERT INTO local_profile (id, name) VALUES (1, ?1)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, updated_at = datetime('now');",
        params![name],
    )?;
    get(conn)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;
    use crate::db::migrations::tests::in_memory;

    fn conn() -> Connection {
        let mut c = in_memory();
        migrations::run_global(&mut c).unwrap();
        c
    }

    #[test]
    fn defaults_to_the_system_user_until_renamed() {
        let c = conn();
        let p = get(&c).unwrap();
        assert!(p.is_default);
        assert!(!p.name.is_empty());

        let p = set_name(&c, "  小林  ").unwrap();
        assert_eq!(p.name, "小林");
        assert!(!p.is_default);
        assert_eq!(get(&c).unwrap(), p);

        let p = set_name(&c, "   ").unwrap();
        assert!(p.is_default, "blank resets to the system user name");
    }

    #[test]
    fn rejects_overlong_and_control_characters() {
        let c = conn();
        assert!(set_name(&c, &"字".repeat(NAME_MAX_CHARS + 1)).is_err());
        assert!(set_name(&c, "a\nb").is_err());
        assert!(set_name(&c, &"字".repeat(NAME_MAX_CHARS)).is_ok());
    }
}
