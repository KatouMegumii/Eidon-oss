//! 持久化：`models`（§4A G1）。
//!
//! 存的是定义原样 JSON + 少量可查询列（数据集、名字、种类、来源版本、产物版本、
//! 最近一次运行状态）。读回来时由服务层重新过校验器——**存库不豁免校验**：
//! 字段会改名、版本会被删、数据集会刷新，存下来时的合法定义今天可能已经不合法，
//! 那时要给用户一条说明，而不是拿它去编译 SQL。

use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use crate::domain::model::{
    Model, ModelDefinition, ModelKind, ModelLastRun, ModelRunStatus, SaveModel,
};
use crate::error::AppError;

pub struct SqliteModelRepo<'a>(pub &'a Connection);

const SELECT: &str = "SELECT id, dataset_id, name, kind, definition_json, source_version_ids, \
     produced_version_id, last_run_status, last_run_error, last_run_at, created_at, updated_at, \
     source_aliases \
     FROM models";

/// 一行的原始形态（全部列都是 SQLite 能给的类型），反序列化留给 [`hydrate`]。
struct RawModel {
    id: String,
    dataset_id: String,
    name: String,
    kind: String,
    definition_json: String,
    source_version_ids: String,
    produced_version_id: Option<String>,
    last_run_status: Option<String>,
    last_run_error: Option<String>,
    last_run_at: Option<String>,
    created_at: String,
    updated_at: String,
    source_aliases: String,
}

fn raw(r: &rusqlite::Row<'_>) -> rusqlite::Result<RawModel> {
    Ok(RawModel {
        id: r.get(0)?,
        dataset_id: r.get(1)?,
        name: r.get(2)?,
        kind: r.get(3)?,
        definition_json: r.get(4)?,
        source_version_ids: r.get(5)?,
        produced_version_id: r.get(6)?,
        last_run_status: r.get(7)?,
        last_run_error: r.get(8)?,
        last_run_at: r.get(9)?,
        created_at: r.get(10)?,
        updated_at: r.get(11)?,
        source_aliases: r.get(12)?,
    })
}

/// 原始行 → 领域对象。
///
/// 定义读不出来时**不**当成"这行不存在"：那是数据库里的数据坏了，静默丢掉会让用户
/// 以为模型自己消失了。所以照常报 `Internal`，让上层如实说出来。
fn hydrate(raw: RawModel) -> Result<Model, AppError> {
    let definition: ModelDefinition = serde_json::from_str(&raw.definition_json)
        .map_err(|e| AppError::Internal(format!("模型 {} 的定义读不出来：{e}", raw.id)))?;
    let kind = ModelKind::parse(&raw.kind).ok_or_else(|| {
        AppError::Internal(format!("模型 {} 的种类无法识别：{}", raw.id, raw.kind))
    })?;
    if kind != definition.kind {
        return Err(AppError::Internal(format!(
            "模型 {} 的种类与定义不一致（列 {} / 定义 {:?}）",
            raw.id, raw.kind, definition.kind
        )));
    }

    let source_version_ids: Vec<String> = serde_json::from_str(&raw.source_version_ids)
        .map_err(|e| AppError::Internal(format!("模型 {} 的来源版本读不出来：{e}", raw.id)))?;
    // 空 = 旧数据：读取时按 v1、v2… 补默认（旧定义里写的就是这些名字），定义不会变义。
    let source_aliases: Vec<String> = if raw.source_aliases.trim().is_empty() {
        Vec::new()
    } else {
        serde_json::from_str(&raw.source_aliases)
            .map_err(|e| AppError::Internal(format!("模型 {} 的来源别名读不出来：{e}", raw.id)))?
    };

    let last_run = match raw.last_run_status {
        None => None,
        Some(s) => {
            let status = ModelRunStatus::parse(&s).ok_or_else(|| {
                AppError::Internal(format!("模型 {} 的运行状态无法识别：{s}", raw.id))
            })?;
            Some(ModelLastRun {
                status,
                error: raw.last_run_error,
                at: raw.last_run_at.unwrap_or_default(),
            })
        }
    };

    Ok(Model {
        id: raw.id,
        dataset_id: raw.dataset_id,
        name: raw.name,
        definition,
        source_version_ids,
        source_aliases,
        produced_version_id: raw.produced_version_id,
        last_run,
        created_at: raw.created_at,
        updated_at: raw.updated_at,
    })
}

/// 模型仓储。
pub trait ModelRepository {
    fn save(&self, input: &SaveModel) -> Result<Model, AppError>;
    fn get(&self, id: &str) -> Result<Option<Model>, AppError>;
    /// 某个数据集下的全部模型（最近改动的在前）。
    fn list_for_dataset(&self, dataset_id: &str) -> Result<Vec<Model>, AppError>;
    fn delete(&self, id: &str) -> Result<bool, AppError>;
    /// 记录一次运行的结果（成功时同时记下产物版本）。
    fn record_run(
        &self,
        id: &str,
        status: ModelRunStatus,
        error: Option<&str>,
        produced_version_id: Option<&str>,
    ) -> Result<(), AppError>;
}

impl ModelRepository for SqliteModelRepo<'_> {
    fn save(&self, input: &SaveModel) -> Result<Model, AppError> {
        let kind = input.definition.kind;
        let definition_json = serde_json::to_string(&input.definition)
            .map_err(|e| AppError::Internal(format!("序列化模型定义失败：{e}")))?;
        let sources = serde_json::to_string(&input.source_version_ids)
            .map_err(|e| AppError::Internal(format!("序列化来源版本失败：{e}")))?;
        let aliases = serde_json::to_string(&input.source_aliases)
            .map_err(|e| AppError::Internal(format!("序列化来源别名失败：{e}")))?;

        let id = match input.id.clone() {
            Some(id) => {
                // 更新：保留 id 与运行结果（产物版本、最近状态），只换定义与名字。
                let n = self
                    .0
                    .execute(
                        "UPDATE models SET name = ?2, kind = ?3, definition_json = ?4, \
                         source_version_ids = ?5, source_aliases = ?6, \
                         updated_at = datetime('now') WHERE id = ?1",
                        params![
                            id,
                            input.name,
                            kind.as_str(),
                            definition_json,
                            sources,
                            aliases
                        ],
                    )
                    .map_err(unique_name_error(&input.name))?;
                if n == 0 {
                    return Err(AppError::NotFound(format!("模型不存在：{id}")));
                }
                id
            }
            None => {
                let id = Uuid::new_v4().to_string();
                self.0
                    .execute(
                        "INSERT INTO models (id, dataset_id, name, kind, definition_json, \
                         source_version_ids, source_aliases) \
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                        params![
                            id,
                            input.dataset_id,
                            input.name,
                            kind.as_str(),
                            definition_json,
                            sources,
                            aliases
                        ],
                    )
                    .map_err(unique_name_error(&input.name))?;
                id
            }
        };

        self.get(&id)?
            .ok_or_else(|| AppError::Internal(format!("模型保存后读不回来：{id}")))
    }

    fn get(&self, id: &str) -> Result<Option<Model>, AppError> {
        let sql = format!("{SELECT} WHERE id = ?1");
        let mut stmt = self.0.prepare(&sql)?;
        let found = stmt.query_row([id], raw).optional()?;
        found.map(hydrate).transpose()
    }

    fn list_for_dataset(&self, dataset_id: &str) -> Result<Vec<Model>, AppError> {
        let sql = format!("{SELECT} WHERE dataset_id = ?1 ORDER BY updated_at DESC, name ASC");
        let mut stmt = self.0.prepare(&sql)?;
        let rows = stmt
            .query_map([dataset_id], raw)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows.into_iter().map(hydrate).collect()
    }

    fn delete(&self, id: &str) -> Result<bool, AppError> {
        let n = self.0.execute("DELETE FROM models WHERE id = ?1", [id])?;
        Ok(n > 0)
    }

    fn record_run(
        &self,
        id: &str,
        status: ModelRunStatus,
        error: Option<&str>,
        produced_version_id: Option<&str>,
    ) -> Result<(), AppError> {
        let n = self.0.execute(
            "UPDATE models SET last_run_status = ?2, last_run_error = ?3, \
             last_run_at = datetime('now'), \
             produced_version_id = COALESCE(?4, produced_version_id), \
             updated_at = datetime('now') WHERE id = ?1",
            params![id, status.as_str(), error, produced_version_id],
        )?;
        if n == 0 {
            return Err(AppError::NotFound(format!("模型不存在：{id}")));
        }
        Ok(())
    }
}

/// 唯一索引冲突 → 一句人话（模型名在同一数据集里必须唯一）。
fn unique_name_error(name: &str) -> impl Fn(rusqlite::Error) -> AppError + '_ {
    move |e| match e {
        rusqlite::Error::SqliteFailure(err, _)
            if err.code == rusqlite::ErrorCode::ConstraintViolation =>
        {
            AppError::InvalidInput(format!("这个数据集里已经有叫「{name}」的模型了，换个名字"))
        }
        other => AppError::Database(other),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    fn conn() -> Connection {
        let mut c = Connection::open_in_memory().unwrap();
        db::migrations::run(&mut c).unwrap();
        c.execute(
            "INSERT INTO datasets (id, name, source_kind) VALUES ('d1', '订单', 'file')",
            [],
        )
        .unwrap();
        c.execute(
            "INSERT INTO datasets (id, name, source_kind) VALUES ('d2', '会员', 'file')",
            [],
        )
        .unwrap();
        // produced_version_id 有外键：产物版本是真实存在的版本行，测试也不能拿假 id 糊过去。
        c.execute(
            "INSERT INTO dataset_versions (id, dataset_id, version_num, status) \
             VALUES ('v1', 'd1', 1, 'ready')",
            [],
        )
        .unwrap();
        c.execute(
            "INSERT INTO dataset_versions (id, dataset_id, version_num, status) \
             VALUES ('produced-1', 'd1', 2, 'ready')",
            [],
        )
        .unwrap();
        c
    }

    fn save_input(name: &str, sql: &str) -> SaveModel {
        SaveModel {
            id: None,
            dataset_id: "d1".into(),
            name: name.into(),
            definition: ModelDefinition::sql(sql),
            source_version_ids: vec!["v1".into()],
            source_aliases: Vec::new(),
        }
    }

    #[test]
    fn inserts_then_reads_back_the_same_definition() {
        let c = conn();
        let repo = SqliteModelRepo(&c);
        let saved = repo
            .save(&save_input("订单清洗", "SELECT 1 AS \"站点\""))
            .unwrap();

        assert_eq!(saved.name, "订单清洗");
        assert_eq!(saved.definition.kind, ModelKind::Sql);
        assert_eq!(saved.sql_text(), Some("SELECT 1 AS \"站点\""));
        assert_eq!(saved.source_version_ids, vec!["v1".to_string()]);
        // 没跑过就不该有假的产物版本或状态。
        assert_eq!(saved.produced_version_id, None);
        assert_eq!(saved.last_run, None);

        assert_eq!(repo.get(&saved.id).unwrap().unwrap(), saved);
    }

    #[test]
    fn aliases_round_trip_and_legacy_rows_fall_back_to_v1_v2() {
        let c = conn();
        let repo = SqliteModelRepo(&c);

        // 没存别名（旧数据 / 用户没命名）：读取时按 v1、v2… 补默认，SQL 不会因此变义。
        let legacy = repo.save(&save_input("旧定义", "SELECT 1")).unwrap();
        assert!(legacy.source_aliases.is_empty());
        assert_eq!(legacy.effective_aliases(), vec!["v1".to_string()]);

        // 存了别名：原样读回，并给出（别名 → 版本）的注册清单。
        let mut input = save_input("新定义", "SELECT 1");
        input.source_version_ids = vec!["v1".into(), "produced-1".into()];
        input.source_aliases = vec!["订单明细".into(), "会员明细".into()];
        let named = repo.save(&input).unwrap();
        let back = repo.get(&named.id).unwrap().unwrap();
        assert_eq!(back.effective_aliases(), vec!["订单明细", "会员明细"]);
    }

    #[test]
    fn update_keeps_id_and_run_result() {
        let c = conn();
        let repo = SqliteModelRepo(&c);
        let saved = repo.save(&save_input("订单清洗", "SELECT 1")).unwrap();
        repo.record_run(
            &saved.id,
            ModelRunStatus::Succeeded,
            None,
            Some("produced-1"),
        )
        .unwrap();

        let mut input = save_input("订单清洗 v2", "SELECT 2");
        input.id = Some(saved.id.clone());
        let updated = repo.save(&input).unwrap();

        assert_eq!(updated.id, saved.id, "更新不该换 id");
        assert_eq!(updated.name, "订单清洗 v2");
        assert_eq!(updated.sql_text(), Some("SELECT 2"));
        // 产物与运行结果属于"这条模型的历史"，改定义不该抹掉（否则血缘断了）。
        assert_eq!(updated.produced_version_id, Some("produced-1".into()));
        assert_eq!(
            updated.last_run.map(|l| l.status),
            Some(ModelRunStatus::Succeeded)
        );
    }

    #[test]
    fn duplicate_names_in_the_same_dataset_are_rejected_with_a_readable_error() {
        let c = conn();
        let repo = SqliteModelRepo(&c);
        repo.save(&save_input("订单清洗", "SELECT 1")).unwrap();
        let err = repo.save(&save_input("订单清洗", "SELECT 2")).unwrap_err();
        match err {
            AppError::InvalidInput(msg) => assert!(msg.contains("订单清洗"), "{msg}"),
            other => panic!("期望 InvalidInput，实际 {other:?}"),
        }

        // 另一个数据集里同名是允许的（名字的作用域是数据集）。
        let mut other = save_input("订单清洗", "SELECT 3");
        other.dataset_id = "d2".into();
        assert!(repo.save(&other).is_ok());
    }

    #[test]
    fn updates_a_missing_model_as_not_found() {
        let c = conn();
        let repo = SqliteModelRepo(&c);
        let mut input = save_input("x", "SELECT 1");
        input.id = Some("nope".into());
        assert!(matches!(
            repo.save(&input).unwrap_err(),
            AppError::NotFound(_)
        ));
    }

    #[test]
    fn lists_only_the_datasets_models_newest_first() {
        let c = conn();
        let repo = SqliteModelRepo(&c);
        let a = repo.save(&save_input("A", "SELECT 1")).unwrap();
        c.execute(
            "UPDATE models SET updated_at = '2020-01-01 00:00:00' WHERE id = ?1",
            [&a.id],
        )
        .unwrap();
        repo.save(&save_input("B", "SELECT 2")).unwrap();
        let mut other = save_input("C", "SELECT 3");
        other.dataset_id = "d2".into();
        repo.save(&other).unwrap();

        let list = repo.list_for_dataset("d1").unwrap();
        assert_eq!(
            list.iter().map(|m| m.name.as_str()).collect::<Vec<_>>(),
            vec!["B", "A"]
        );
    }

    #[test]
    fn records_failures_without_touching_the_produced_version() {
        let c = conn();
        let repo = SqliteModelRepo(&c);
        let m = repo.save(&save_input("订单清洗", "SELECT 1")).unwrap();
        repo.record_run(&m.id, ModelRunStatus::Succeeded, None, Some("produced-1"))
            .unwrap();
        repo.record_run(&m.id, ModelRunStatus::Failed, Some("字段不存在"), None)
            .unwrap();

        let after = repo.get(&m.id).unwrap().unwrap();
        let run = after.last_run.unwrap();
        assert_eq!(run.status, ModelRunStatus::Failed);
        assert_eq!(run.error.as_deref(), Some("字段不存在"));
        // 失败时旧产物仍指向 produced-1：不把历史产物说成没了。
        assert_eq!(after.produced_version_id, Some("produced-1".into()));
    }

    #[test]
    fn a_produced_version_must_actually_exist() {
        let c = conn();
        let repo = SqliteModelRepo(&c);
        let m = repo.save(&save_input("订单清洗", "SELECT 1")).unwrap();
        // 外键挡住"指向一个不存在的版本"：血缘不能指向空气。
        assert!(repo
            .record_run(&m.id, ModelRunStatus::Succeeded, None, Some("不存在的版本"))
            .is_err());
    }

    #[test]
    fn delete_reports_whether_a_row_was_removed() {
        let c = conn();
        let repo = SqliteModelRepo(&c);
        let m = repo.save(&save_input("订单清洗", "SELECT 1")).unwrap();
        assert!(repo.delete(&m.id).unwrap());
        assert!(!repo.delete(&m.id).unwrap());
        assert!(repo.get(&m.id).unwrap().is_none());
    }

    #[test]
    fn a_corrupted_definition_is_an_error_not_a_silent_disappearance() {
        let c = conn();
        let repo = SqliteModelRepo(&c);
        let m = repo.save(&save_input("订单清洗", "SELECT 1")).unwrap();
        c.execute(
            "UPDATE models SET definition_json = '{ not json' WHERE id = ?1",
            [&m.id],
        )
        .unwrap();

        assert!(matches!(
            repo.get(&m.id).unwrap_err(),
            AppError::Internal(_)
        ));
        assert!(matches!(
            repo.list_for_dataset("d1").unwrap_err(),
            AppError::Internal(_)
        ));
    }
}
