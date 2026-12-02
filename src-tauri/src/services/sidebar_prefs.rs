//! 侧栏偏好的读取 / 校验 / 落库（用户 2026-11-06）。
//!
//! 三个列表都是前端给的 id：**必须是有界的**（条数、单 id 长度、字符集），
//! 免得一个坏 payload 把 `app_settings` 写成永远读不出来的东西。
//! 存的键固定是 `sidebar`；读不出来（老数据 / 手改坏了）一律当"没设置过"。

use crate::domain::sidebar_prefs::SidebarPrefs;
use crate::error::AppError;
use crate::repo::app_settings::SqliteAppSettingsRepo;
use rusqlite::Connection;

/// `app_settings` 里的键。改它等于丢掉所有人的侧栏偏好，别改。
pub const KEY: &str = "sidebar";

/// 每个列表最多接受多少个 id（项目数量级，200 已经远超真实用量）。
const MAX_IDS: usize = 200;
/// 最多记多少个项目的会话顺序（= 项目数的上限）。
const MAX_PROJECT_ORDERS: usize = 200;
/// 一个项目里最多记多少条会话顺序。
const MAX_SESSION_IDS: usize = 500;
/// 单个 id 的长度上限（项目 id 是 UUID：36）。
const MAX_ID_LEN: usize = 64;

fn validate_ids(name: &str, ids: &[String], max: usize) -> Result<(), AppError> {
    if ids.len() > max {
        return Err(AppError::InvalidInput(format!(
            "侧栏偏好里的 {name} 过多（{} 条，上限 {max}）",
            ids.len()
        )));
    }
    for id in ids {
        if id.is_empty() || id.len() > MAX_ID_LEN {
            return Err(AppError::InvalidInput(format!("侧栏偏好里的 {name} 含非法 id")));
        }
        if !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return Err(AppError::InvalidInput(format!(
                "侧栏偏好里的 {name} 含非法字符：{id}"
            )));
        }
    }
    Ok(())
}

/// 去重（保留第一次出现的位置）、丢掉空串 —— 顺序本身有意义，不能排序。
fn normalize(ids: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::with_capacity(ids.len());
    for id in ids {
        if id.is_empty() || out.contains(&id) {
            continue;
        }
        out.push(id);
    }
    out
}

/// 读。没存过 / 存的东西坏了 → 空偏好（前端按默认排序、全部展开）。
pub fn get(conn: &Connection) -> Result<SidebarPrefs, AppError> {
    let Some(raw) = SqliteAppSettingsRepo(conn).get(KEY)? else {
        return Ok(SidebarPrefs::default());
    };
    match serde_json::from_str::<SidebarPrefs>(&raw) {
        Ok(prefs) => Ok(prefs),
        Err(err) => {
            // 不把整页搞崩：坏一行设置键，退回默认值即可。
            tracing::warn!(error = %err, "unreadable sidebar prefs — falling back to defaults");
            Ok(SidebarPrefs::default())
        }
    }
}

/// 写。校验 → 去重 → 落库，返回**实际存下去的那份**（前端拿它当权威，避免本地与库里不一致）。
pub fn set(conn: &Connection, prefs: SidebarPrefs) -> Result<SidebarPrefs, AppError> {
    // 先去掉空串 / 重复，再校验：空串不是"坏 id"，是"没这一项"，不该把整次保存拒掉。
    let normalized = SidebarPrefs {
        order_by: prefs.order_by,
        project_order: normalize(prefs.project_order),
        session_order: prefs
            .session_order
            .into_iter()
            .map(|(project_id, ids)| (project_id, normalize(ids)))
            // 空列表没有意义（= 没记过这个项目的顺序），直接丢掉。
            .filter(|(_, ids)| !ids.is_empty())
            .collect(),
        collapsed_projects: normalize(prefs.collapsed_projects),
        pinned_projects: normalize(prefs.pinned_projects),
    };
    validate_ids("project_order", &normalized.project_order, MAX_IDS)?;
    validate_ids("collapsed_projects", &normalized.collapsed_projects, MAX_IDS)?;
    validate_ids("pinned_projects", &normalized.pinned_projects, MAX_IDS)?;
    if normalized.session_order.len() > MAX_PROJECT_ORDERS {
        return Err(AppError::InvalidInput(format!(
            "侧栏偏好里的 session_order 覆盖了过多项目（{} 个，上限 {MAX_PROJECT_ORDERS}）",
            normalized.session_order.len()
        )));
    }
    for (project_id, ids) in &normalized.session_order {
        validate_ids("session_order 的项目 id", std::slice::from_ref(project_id), MAX_ID_LEN)?;
        validate_ids(&format!("session_order[{project_id}]"), ids, MAX_SESSION_IDS)?;
    }
    let json = serde_json::to_string(&normalized)
        .map_err(|e| AppError::Internal(format!("侧栏偏好序列化失败：{e}")))?;
    SqliteAppSettingsRepo(conn).set(KEY, &json)?;
    Ok(normalized)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(include_str!("../db/migrations/001_initial.sql"))
            .unwrap();
        conn
    }

    fn ids(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn missing_key_reads_as_empty_prefs() {
        let conn = db();
        assert_eq!(get(&conn).unwrap(), SidebarPrefs::default());
        assert!(get(&conn).unwrap().is_empty());
    }

    #[test]
    fn round_trips_and_normalizes() {
        let conn = db();
        let saved = set(
            &conn,
            SidebarPrefs {
                // 重复的 id 只留一次，前面的顺序不动
                project_order: ids(&["p2", "p1", "p2", ""]),
                collapsed_projects: ids(&["p1"]),
                pinned_projects: ids(&["p2"]),
                ..Default::default()
            },
        )
        .unwrap();

        assert_eq!(saved.project_order, ids(&["p2", "p1"]));
        assert_eq!(saved.collapsed_projects, ids(&["p1"]));
        // 读回来与写下去的一致
        assert_eq!(get(&conn).unwrap(), saved);
    }

    #[test]
    fn rejects_bad_ids_and_overlong_lists() {
        let conn = db();

        for bad in ["../etc", "a b", "中文", "x".repeat(MAX_ID_LEN + 1).as_str()] {
            let err = set(
                &conn,
                SidebarPrefs {
                    project_order: ids(&[bad]),
                    ..Default::default()
                },
            );
            assert!(err.is_err(), "should reject {bad:?}");
        }

        let too_many: Vec<String> = (0..MAX_IDS + 1).map(|i| format!("p{i}")).collect();
        assert!(set(
            &conn,
            SidebarPrefs {
                pinned_projects: too_many,
                ..Default::default()
            },
        )
        .is_err());
    }

    #[test]
    fn corrupt_value_falls_back_to_defaults() {
        let conn = db();
        SqliteAppSettingsRepo(&conn).set(KEY, "{not json").unwrap();
        assert_eq!(get(&conn).unwrap(), SidebarPrefs::default());
    }

    #[test]
    fn updating_replaces_the_previous_value() {
        let conn = db();
        set(
            &conn,
            SidebarPrefs {
                collapsed_projects: ids(&["p1"]),
                ..Default::default()
            },
        )
        .unwrap();
        set(&conn, SidebarPrefs::default()).unwrap();
        assert!(get(&conn).unwrap().is_empty());
    }
}

#[cfg(test)]
mod order_tests {
    use super::*;
    use crate::domain::sidebar_prefs::OrderBy;
    use std::collections::BTreeMap;

    fn db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(include_str!("../db/migrations/001_initial.sql"))
            .unwrap();
        conn
    }

    #[test]
    fn default_order_is_updated() {
        let conn = db();
        // DSH 口径：默认"最近更新"（不是手动）
        assert_eq!(get(&conn).unwrap().order_by, OrderBy::Updated);
    }

    #[test]
    fn order_by_and_session_order_round_trip() {
        let conn = db();
        let mut session_order = BTreeMap::new();
        session_order.insert("p1".to_string(), vec!["s2".to_string(), "s1".to_string()]);
        session_order.insert("p2".to_string(), vec!["s9".to_string()]);

        let saved = set(
            &conn,
            SidebarPrefs {
                order_by: OrderBy::Manual,
                session_order,
                ..Default::default()
            },
        )
        .unwrap();

        assert_eq!(saved.order_by, OrderBy::Manual);
        assert_eq!(saved.session_order["p1"], vec!["s2", "s1"]);
        assert_eq!(get(&conn).unwrap(), saved);
    }

    #[test]
    fn session_order_rejects_junk() {
        let conn = db();
        let mut session_order = BTreeMap::new();
        session_order.insert("p1".to_string(), vec!["../etc".to_string()]);
        assert!(set(&conn, SidebarPrefs { session_order, ..Default::default() }).is_err());

        // 项目 id 本身也要合法
        let mut bad_key = BTreeMap::new();
        bad_key.insert("a b".to_string(), vec!["s1".to_string()]);
        assert!(set(&conn, SidebarPrefs { session_order: bad_key, ..Default::default() }).is_err());

        // 空列表 = 没记过，直接丢掉而不是报错
        let mut empty = BTreeMap::new();
        empty.insert("p1".to_string(), vec![]);
        let saved = set(&conn, SidebarPrefs { session_order: empty, ..Default::default() }).unwrap();
        assert!(saved.session_order.is_empty());
    }

    #[test]
    fn session_order_is_deduped_and_capped() {
        let conn = db();
        let mut session_order = BTreeMap::new();
        session_order.insert("p1".to_string(), vec!["s1".into(), "s1".into(), "s2".into()]);
        let saved = set(&conn, SidebarPrefs { session_order, ..Default::default() }).unwrap();
        assert_eq!(saved.session_order["p1"], vec!["s1", "s2"]);

        let too_many: Vec<String> = (0..MAX_SESSION_IDS + 1).map(|i| format!("s{i}")).collect();
        let mut over = BTreeMap::new();
        over.insert("p1".to_string(), too_many);
        assert!(set(&conn, SidebarPrefs { session_order: over, ..Default::default() }).is_err());
    }
}
