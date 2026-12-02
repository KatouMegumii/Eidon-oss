//! 持久化：`query_plans` / `chart_specs`（P5）。
//!
//! 存的是**原样 JSON**（`QueryPlan`）+ 少量可查询列（版本、类型、标题、编码）。
//! 读回来时由调用方重新过一遍校验器——存库不豁免校验：schema 会变（字段改名、
//! 隐藏、版本切换），三周前存下的合法计划今天可能已经不合法，那时要给用户一条
//! 说明，而不是拿它去拼 SQL。
//!
//! 迁移 029 之后 `query_plans` 是「查询定义」表：`kind = 'plan'` 用 `plan_json`，
//! `kind = 'sql'` 用 `sql_text`（外加 `source_version_ids` 记血缘）。两条路共用一个
//! 仓储，图表挂的仍然是同一种行。

use rusqlite::{params, Connection};
use uuid::Uuid;

use crate::domain::chart_spec::{ChartKind, ChartSpec, VersionPolicy};
use crate::domain::query_plan::QueryPlan;
use crate::error::AppError;

/// 查询定义的表达方式（`query_plans.kind`）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum QueryDefinitionKind {
    /// 可视化配置：字段/聚合/筛选/排序/limit，由 SQL Builder 编译。
    Plan,
    /// 用户手写的只读 SQL（多来源 join 也走这条）。
    Sql,
}

impl QueryDefinitionKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            QueryDefinitionKind::Plan => "plan",
            QueryDefinitionKind::Sql => "sql",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "plan" => Some(QueryDefinitionKind::Plan),
            "sql" => Some(QueryDefinitionKind::Sql),
            _ => None,
        }
    }
}

/// 一张存下来的图表（含它的查询定义）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredChart {
    pub id: String,
    pub kind: ChartKind,
    pub title: String,
    pub dimension: Option<String>,
    pub measure: Option<String>,
    pub version_policy: VersionPolicy,
    pub created_at: String,
    pub updated_at: String,
    /// 查询定义在 `query_plans` 里的 id（一张图永远挂在一个定义上）。
    pub plan_id: String,
    pub version_id: String,
    /// 版本属于哪个数据集（列表页要据此深链回数据集详情）。
    pub dataset_id: String,
    /// 这个定义是可视化计划还是手写 SQL。
    pub query_kind: QueryDefinitionKind,
    /// 手写 SQL 的正文（`query_kind = Plan` 时为 `None`）。
    pub sql: Option<String>,
    /// 定义引用到的数据集版本（血缘）。可视化计划就是它的一个版本。
    pub source_version_ids: Vec<String>,
    pub plan: QueryPlan,
}

impl StoredChart {
    /// 还原成可以再次校验/执行的 DTO。
    pub fn spec(&self) -> ChartSpec {
        ChartSpec {
            kind: self.kind.as_str().to_string(),
            title: self.title.clone(),
            dimension: self.dimension.clone(),
            measure: self.measure.clone(),
            version_policy: self.version_policy,
        }
    }
}

pub trait AnalysisChartRepository {
    /// 保存一份计划 + 一张图（同一次操作，计划先落库）。
    fn save(
        &self,
        plan: &QueryPlan,
        spec: &ChartSpec,
        kind: ChartKind,
    ) -> Result<StoredChart, AppError>;
    /// 保存一份**手写 SQL** 定义 + 一张图。
    ///
    /// `plan` 是尽力投影出来的等价计划（用于落库形状统一与血缘），`sql` 才是真相；
    /// 投影不出来的 SQL 也允许保存——那时存一个占位计划（见调用方）。
    fn save_sql(
        &self,
        plan: &QueryPlan,
        spec: &ChartSpec,
        kind: ChartKind,
        sql: &str,
        source_version_ids: &[String],
    ) -> Result<StoredChart, AppError>;
    /// 原地更新一张图的**计划定义**（标题/图表规格/计划），不新增记录。
    fn update(
        &self,
        chart_id: &str,
        plan: &QueryPlan,
        spec: &ChartSpec,
        kind: ChartKind,
    ) -> Result<StoredChart, AppError>;
    /// 原地更新一张图的 **SQL 定义**。
    fn update_sql(
        &self,
        chart_id: &str,
        plan: &QueryPlan,
        spec: &ChartSpec,
        kind: ChartKind,
        sql: &str,
        source_version_ids: &[String],
    ) -> Result<StoredChart, AppError>;
    fn get(&self, chart_id: &str) -> Result<Option<StoredChart>, AppError>;
    /// 某个数据集下的全部图表（按更新时间倒序）——分析列表用。
    fn list_for_dataset(&self, dataset_id: &str) -> Result<Vec<StoredChart>, AppError>;
    /// 某个版本下的全部图表。
    fn list_for_version(&self, version_id: &str) -> Result<Vec<StoredChart>, AppError>;
    /// 某个项目下（其全部数据集）的图表——项目级分析列表用。
    fn list_for_project(&self, project_id: &str) -> Result<Vec<StoredChart>, AppError>;
    fn delete(&self, chart_id: &str) -> Result<bool, AppError>;
    /// 改名 / 改标题（不动查询）。
    fn rename(&self, chart_id: &str, title: &str) -> Result<StoredChart, AppError>;
}

pub struct SqliteAnalysisChartRepo<'a>(pub &'a Connection);

/// 一次查询把图表、它的查询定义、以及定义所属的数据集一起取出来（列表要显示数据集）。
const SELECT: &str = "SELECT cs.id, cs.kind, cs.title, cs.dimension, cs.measure, \
     cs.version_policy, cs.created_at, cs.updated_at, qp.id, qp.version_id, v.dataset_id, \
     qp.plan_json, qp.kind, qp.sql_text, qp.source_version_ids \
     FROM chart_specs cs \
     JOIN query_plans qp ON qp.id = cs.plan_id \
     JOIN dataset_versions v ON v.id = qp.version_id";

/// 一行原始记录（列顺序见 [`SELECT`]）。
struct RawChart {
    id: String,
    kind: String,
    title: String,
    dimension: Option<String>,
    measure: Option<String>,
    version_policy: String,
    created_at: String,
    updated_at: String,
    plan_id: String,
    version_id: String,
    dataset_id: String,
    plan_json: String,
    query_kind: String,
    sql_text: Option<String>,
    source_version_ids: String,
}

fn row_to_raw(r: &rusqlite::Row<'_>) -> rusqlite::Result<RawChart> {
    Ok(RawChart {
        id: r.get(0)?,
        kind: r.get(1)?,
        title: r.get(2)?,
        dimension: r.get(3)?,
        measure: r.get(4)?,
        version_policy: r.get(5)?,
        created_at: r.get(6)?,
        updated_at: r.get(7)?,
        plan_id: r.get(8)?,
        version_id: r.get(9)?,
        dataset_id: r.get(10)?,
        plan_json: r.get(11)?,
        query_kind: r.get(12)?,
        sql_text: r.get(13)?,
        source_version_ids: r.get(14)?,
    })
}

/// 把一行数据库记录还原成 [`StoredChart`]；JSON/类型损坏时报结构化错误（不 panic）。
fn hydrate(raw: RawChart) -> Result<StoredChart, AppError> {
    let kind = ChartKind::parse(&raw.kind)
        .ok_or_else(|| AppError::Internal(format!("stored chart {} has unknown kind", raw.id)))?;
    let version_policy = VersionPolicy::parse(&raw.version_policy).ok_or_else(|| {
        AppError::Internal(format!(
            "stored chart {} has unknown version policy",
            raw.id
        ))
    })?;
    let query_kind = QueryDefinitionKind::parse(&raw.query_kind).ok_or_else(|| {
        AppError::Internal(format!(
            "stored query definition {} has unknown kind",
            raw.plan_id
        ))
    })?;
    let plan: QueryPlan = serde_json::from_str(&raw.plan_json).map_err(|e| {
        AppError::Internal(format!("stored plan for chart {} is corrupt: {e}", raw.id))
    })?;
    let mut source_version_ids: Vec<String> = serde_json::from_str(&raw.source_version_ids)
        .map_err(|e| {
            AppError::Internal(format!(
                "stored source versions for chart {} are corrupt: {e}",
                raw.id
            ))
        })?;
    // 可视化计划只有一条血缘（它的 version_id）；029 之前存下的行没有这个数组，
    // 029 之后 `save` 也不重复写它 —— 这里补一个**真实事实**而不是编造来源。
    if source_version_ids.is_empty() && query_kind == QueryDefinitionKind::Plan {
        source_version_ids.push(raw.version_id.clone());
    }
    Ok(StoredChart {
        id: raw.id,
        kind,
        title: raw.title,
        dimension: raw.dimension,
        measure: raw.measure,
        version_policy,
        created_at: raw.created_at,
        updated_at: raw.updated_at,
        plan_id: raw.plan_id,
        version_id: raw.version_id,
        dataset_id: raw.dataset_id,
        query_kind,
        sql: raw.sql_text,
        source_version_ids,
        plan,
    })
}

impl SqliteAnalysisChartRepo<'_> {
    /// 图表行落库并返回它的 id（定义行必须已经存在）。
    fn insert_chart(
        &self,
        plan_id: &str,
        spec: &ChartSpec,
        kind: ChartKind,
    ) -> Result<String, AppError> {
        let chart_id = Uuid::new_v4().to_string();
        self.0.execute(
            "INSERT INTO chart_specs (id, plan_id, kind, title, dimension, measure, version_policy) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                chart_id,
                plan_id,
                kind.as_str(),
                spec.title.trim(),
                spec.dimension,
                spec.measure,
                spec.version_policy.as_str()
            ],
        )?;
        Ok(chart_id)
    }
}

impl SqliteAnalysisChartRepo<'_> {
    /// 原地更新：同时改计划行与图表规格行，保留 id 与血缘关系（不新增记录）。
    fn update_inner(
        &self,
        chart_id: &str,
        plan: &QueryPlan,
        spec: &ChartSpec,
        kind: ChartKind,
        sql: Option<&str>,
        source_version_ids: &[String],
    ) -> Result<StoredChart, AppError> {
        if plan.version_id.trim().is_empty() {
            return Err(AppError::InvalidInput("plan has no version".into()));
        }
        let plan_id: String = self
            .0
            .query_row(
                "SELECT plan_id FROM chart_specs WHERE id = ?1",
                [chart_id],
                |r| r.get(0),
            )
            .map_err(|_| AppError::NotFound(format!("chart {chart_id}")))?;

        let plan_json = serde_json::to_string(plan)
            .map_err(|e| AppError::Internal(format!("serialize plan: {e}")))?;
        let ids = serde_json::to_string(source_version_ids)
            .map_err(|e| AppError::Internal(format!("serialize source versions: {e}")))?;

        match sql {
            Some(text) => self.0.execute(
                "UPDATE query_plans SET version_id = ?2, plan_json = ?3, kind = 'sql', \
                 sql_text = ?4, source_version_ids = ?5 WHERE id = ?1",
                params![plan_id, plan.version_id, plan_json, text, ids],
            )?,
            None => self.0.execute(
                "UPDATE query_plans SET version_id = ?2, plan_json = ?3, \
                 source_version_ids = ?4 WHERE id = ?1",
                params![plan_id, plan.version_id, plan_json, ids],
            )?,
        };

        let changed = self.0.execute(
            "UPDATE chart_specs SET kind = ?2, title = ?3, dimension = ?4, measure = ?5, \
             version_policy = ?6, updated_at = datetime('now') WHERE id = ?1",
            params![
                chart_id,
                kind.as_str(),
                spec.title.trim(),
                spec.dimension,
                spec.measure,
                spec.version_policy.as_str()
            ],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound(format!("chart {chart_id}")));
        }
        self.get(chart_id)?
            .ok_or_else(|| AppError::NotFound(format!("chart {chart_id}")))
    }
}

impl AnalysisChartRepository for SqliteAnalysisChartRepo<'_> {
    fn save(
        &self,
        plan: &QueryPlan,
        spec: &ChartSpec,
        kind: ChartKind,
    ) -> Result<StoredChart, AppError> {
        if plan.version_id.trim().is_empty() {
            return Err(AppError::InvalidInput("plan has no version".into()));
        }
        let plan_json = serde_json::to_string(plan)
            .map_err(|e| AppError::Internal(format!("serialize plan: {e}")))?;
        let plan_id = Uuid::new_v4().to_string();

        self.0.execute(
            "INSERT INTO query_plans (id, version_id, plan_json, kind) \
             VALUES (?1, ?2, ?3, 'plan')",
            params![plan_id, plan.version_id, plan_json],
        )?;
        let chart_id = self.insert_chart(&plan_id, spec, kind)?;

        self.get(&chart_id)?
            .ok_or_else(|| AppError::Internal("chart insert lost row".into()))
    }

    fn save_sql(
        &self,
        plan: &QueryPlan,
        spec: &ChartSpec,
        kind: ChartKind,
        sql: &str,
        source_version_ids: &[String],
    ) -> Result<StoredChart, AppError> {
        let sql_text = sql.trim();
        if sql_text.is_empty() {
            return Err(AppError::InvalidInput("sql definition is empty".into()));
        }
        // 血缘至少要有一条：没有来源的 SQL 定义无法执行，也无从展示它的出处。
        if source_version_ids.iter().all(|v| v.trim().is_empty()) {
            return Err(AppError::InvalidInput(
                "sql definition has no source version".into(),
            ));
        }
        if plan.version_id.trim().is_empty() {
            return Err(AppError::InvalidInput("plan has no version".into()));
        }
        let plan_json = serde_json::to_string(plan)
            .map_err(|e| AppError::Internal(format!("serialize plan: {e}")))?;
        let ids = serde_json::to_string(source_version_ids)
            .map_err(|e| AppError::Internal(format!("serialize source versions: {e}")))?;
        let plan_id = Uuid::new_v4().to_string();

        self.0.execute(
            "INSERT INTO query_plans (id, version_id, plan_json, kind, sql_text, source_version_ids) \
             VALUES (?1, ?2, ?3, 'sql', ?4, ?5)",
            params![plan_id, plan.version_id, plan_json, sql_text, ids],
        )?;
        let chart_id = self.insert_chart(&plan_id, spec, kind)?;

        self.get(&chart_id)?
            .ok_or_else(|| AppError::Internal("chart insert lost row".into()))
    }

    fn update(
        &self,
        chart_id: &str,
        plan: &QueryPlan,
        spec: &ChartSpec,
        kind: ChartKind,
    ) -> Result<StoredChart, AppError> {
        self.update_inner(chart_id, plan, spec, kind, None, &[])
    }

    fn update_sql(
        &self,
        chart_id: &str,
        plan: &QueryPlan,
        spec: &ChartSpec,
        kind: ChartKind,
        sql: &str,
        source_version_ids: &[String],
    ) -> Result<StoredChart, AppError> {
        let sql_text = sql.trim();
        if sql_text.is_empty() {
            return Err(AppError::InvalidInput("sql definition is empty".into()));
        }
        if source_version_ids.iter().all(|v| v.trim().is_empty()) {
            return Err(AppError::InvalidInput(
                "sql definition has no source version".into(),
            ));
        }
        self.update_inner(
            chart_id,
            plan,
            spec,
            kind,
            Some(sql_text),
            source_version_ids,
        )
    }

    fn get(&self, chart_id: &str) -> Result<Option<StoredChart>, AppError> {
        let mut stmt = self.0.prepare(&format!("{SELECT} WHERE cs.id = ?1"))?;
        let mut rows = stmt.query_map([chart_id], row_to_raw)?;
        match rows.next() {
            Some(r) => Ok(Some(hydrate(r?)?)),
            None => Ok(None),
        }
    }

    fn list_for_dataset(&self, dataset_id: &str) -> Result<Vec<StoredChart>, AppError> {
        let mut stmt = self.0.prepare(&format!(
            "{SELECT} WHERE v.dataset_id = ?1 ORDER BY cs.updated_at DESC, cs.created_at DESC"
        ))?;
        let mut out = Vec::new();
        for r in stmt.query_map([dataset_id], row_to_raw)? {
            out.push(hydrate(r?)?);
        }
        Ok(out)
    }

    fn list_for_version(&self, version_id: &str) -> Result<Vec<StoredChart>, AppError> {
        let mut stmt = self.0.prepare(&format!(
            "{SELECT} WHERE qp.version_id = ?1 ORDER BY cs.updated_at DESC, cs.created_at DESC"
        ))?;
        let mut out = Vec::new();
        for r in stmt.query_map([version_id], row_to_raw)? {
            out.push(hydrate(r?)?);
        }
        Ok(out)
    }

    fn list_for_project(&self, project_id: &str) -> Result<Vec<StoredChart>, AppError> {
        // 项目 ↔ 数据集是多对多：图表挂在自己的版本上，这里沿链接找过来。
        let mut stmt = self.0.prepare(&format!(
            "{SELECT} \
             JOIN project_dataset_links l ON l.dataset_id = v.dataset_id \
             WHERE l.project_id = ?1 ORDER BY cs.updated_at DESC, cs.created_at DESC"
        ))?;
        let mut out = Vec::new();
        for r in stmt.query_map([project_id], row_to_raw)? {
            out.push(hydrate(r?)?);
        }
        Ok(out)
    }

    fn delete(&self, chart_id: &str) -> Result<bool, AppError> {
        // 计划可能被多张图共用，所以先看它还有没有别的图，再决定要不要清掉计划行。
        let plan_id: Option<String> = self
            .0
            .query_row(
                "SELECT plan_id FROM chart_specs WHERE id = ?1",
                [chart_id],
                |r| r.get(0),
            )
            .ok();
        let removed = self
            .0
            .execute("DELETE FROM chart_specs WHERE id = ?1", [chart_id])?;
        if removed > 0 {
            if let Some(pid) = plan_id {
                let others: i64 = self.0.query_row(
                    "SELECT COUNT(*) FROM chart_specs WHERE plan_id = ?1",
                    [&pid],
                    |r| r.get(0),
                )?;
                if others == 0 {
                    self.0
                        .execute("DELETE FROM query_plans WHERE id = ?1", [&pid])?;
                }
            }
        }
        Ok(removed > 0)
    }

    fn rename(&self, chart_id: &str, title: &str) -> Result<StoredChart, AppError> {
        let title = title.trim();
        if title.is_empty() {
            return Err(AppError::InvalidInput("chart title cannot be empty".into()));
        }
        let changed = self.0.execute(
            "UPDATE chart_specs SET title = ?2, updated_at = datetime('now') WHERE id = ?1",
            params![chart_id, title],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound(format!("chart {chart_id}")));
        }
        self.get(chart_id)?
            .ok_or_else(|| AppError::NotFound(format!("chart {chart_id}")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;
    use crate::db::migrations::tests::in_memory;
    use crate::domain::chart_spec::ChartSpec;
    use crate::domain::query_plan::{Aggregation, Measure};

    fn conn() -> Connection {
        let mut c = in_memory();
        migrations::run(&mut c).unwrap();
        c.execute(
            "INSERT INTO datasets (id, name, source_kind) VALUES ('ds-1', 't', 'file');",
            [],
        )
        .unwrap();
        c.execute(
            "INSERT INTO dataset_versions (id, dataset_id, version_num, status) \
             VALUES ('v1', 'ds-1', 1, 'ready');",
            [],
        )
        .unwrap();
        c
    }

    fn plan() -> QueryPlan {
        QueryPlan {
            version_id: "v1".into(),
            dimensions: vec!["站点".into()],
            measures: vec![Measure {
                field: "gmv".into(),
                agg: Aggregation::Sum,
                alias: Some("成交额".into()),
            }],
            limit: Some(500),
            ..Default::default()
        }
    }

    fn chart_spec(kind: &str, title: &str) -> ChartSpec {
        ChartSpec {
            kind: kind.to_string(),
            title: title.to_string(),
            dimension: Some("站点".into()),
            measure: Some("成交额".into()),
            version_policy: VersionPolicy::Pinned,
        }
    }

    #[test]
    fn saves_and_reads_back_the_plan_verbatim() {
        let c = conn();
        let repo = SqliteAnalysisChartRepo(&c);
        let saved = repo
            .save(&plan(), &chart_spec("bar", "站点成交额"), ChartKind::Bar)
            .unwrap();

        assert_eq!(saved.kind, ChartKind::Bar);
        assert_eq!(saved.dataset_id, "ds-1");
        assert_eq!(saved.title, "站点成交额");
        assert_eq!(saved.version_id, "v1");
        // 计划原样回来了（含 limit、别名），不是被压扁成几个列。
        assert_eq!(saved.plan, plan());

        let again = repo.get(&saved.id).unwrap().unwrap();
        assert_eq!(again, saved);
    }

    #[test]
    fn version_policy_round_trips() {
        let c = conn();
        let repo = SqliteAnalysisChartRepo(&c);
        let mut spec = chart_spec("bar", "跟随最新");
        spec.version_policy = VersionPolicy::Latest;
        let saved = repo.save(&plan(), &spec, ChartKind::Bar).unwrap();
        assert_eq!(saved.version_policy, VersionPolicy::Latest);
        assert_eq!(
            repo.get(&saved.id).unwrap().unwrap().version_policy,
            VersionPolicy::Latest
        );
        // 规格还原时也带上策略（重开要按它决定用哪个版本）。
        assert_eq!(saved.spec().version_policy, VersionPolicy::Latest);
    }

    #[test]
    fn lists_by_dataset_and_by_version() {
        let c = conn();
        let repo = SqliteAnalysisChartRepo(&c);
        repo.save(&plan(), &chart_spec("table", "明细"), ChartKind::Table)
            .unwrap();
        repo.save(&plan(), &chart_spec("bar", "柱状"), ChartKind::Bar)
            .unwrap();

        assert_eq!(repo.list_for_dataset("ds-1").unwrap().len(), 2);
        assert_eq!(repo.list_for_version("v1").unwrap().len(), 2);
        assert!(repo.list_for_dataset("ds-other").unwrap().is_empty());
    }

    #[test]
    fn lists_charts_of_every_dataset_linked_to_a_project() {
        let c = conn();
        c.execute(
            "INSERT INTO projects (id, name) VALUES ('p1', '项目一');",
            [],
        )
        .unwrap();
        c.execute(
            "INSERT INTO project_dataset_links (id, project_id, dataset_id) \
             VALUES ('l1', 'p1', 'ds-1');",
            [],
        )
        .unwrap();
        // 另一个数据集不属于这个项目 → 它的图表不该出现
        c.execute(
            "INSERT INTO datasets (id, name, source_kind) VALUES ('ds-2', 't2', 'file');",
            [],
        )
        .unwrap();
        c.execute(
            "INSERT INTO dataset_versions (id, dataset_id, version_num, status) \
             VALUES ('v2', 'ds-2', 1, 'ready');",
            [],
        )
        .unwrap();

        let repo = SqliteAnalysisChartRepo(&c);
        repo.save(&plan(), &chart_spec("table", "在项目里"), ChartKind::Table)
            .unwrap();
        let other = QueryPlan {
            version_id: "v2".into(),
            ..plan()
        };
        repo.save(&other, &chart_spec("table", "不在项目里"), ChartKind::Table)
            .unwrap();

        let titles: Vec<String> = repo
            .list_for_project("p1")
            .unwrap()
            .into_iter()
            .map(|c| c.title)
            .collect();
        assert_eq!(titles, vec!["在项目里".to_string()]);
        assert!(repo.list_for_project("p-none").unwrap().is_empty());
    }

    #[test]
    fn deleting_the_last_chart_cleans_up_the_plan_row() {
        let c = conn();
        let repo = SqliteAnalysisChartRepo(&c);
        let chart = repo
            .save(&plan(), &chart_spec("table", "明细"), ChartKind::Table)
            .unwrap();
        let plans_before: i64 = c
            .query_row("SELECT COUNT(*) FROM query_plans", [], |r| r.get(0))
            .unwrap();
        assert_eq!(plans_before, 1);

        assert!(repo.delete(&chart.id).unwrap());
        let plans_after: i64 = c
            .query_row("SELECT COUNT(*) FROM query_plans", [], |r| r.get(0))
            .unwrap();
        assert_eq!(plans_after, 0, "孤儿计划行不该留下");
        assert!(repo.get(&chart.id).unwrap().is_none());
        assert!(!repo.delete(&chart.id).unwrap());
    }

    #[test]
    fn renaming_keeps_the_query_untouched() {
        let c = conn();
        let repo = SqliteAnalysisChartRepo(&c);
        let chart = repo
            .save(&plan(), &chart_spec("table", "旧名字"), ChartKind::Table)
            .unwrap();

        let renamed = repo.rename(&chart.id, "  新名字  ").unwrap();
        assert_eq!(renamed.title, "新名字");
        assert_eq!(renamed.plan, chart.plan);
        assert_eq!(renamed.plan_id, chart.plan_id);

        let err = repo.rename(&chart.id, "   ").unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)));
    }

    #[test]
    fn updating_keeps_the_same_row_and_the_same_id() {
        let c = conn();
        let repo = SqliteAnalysisChartRepo(&c);
        let saved = repo
            .save(&plan(), &chart_spec("table", "初版"), ChartKind::Table)
            .unwrap();

        // 改标题 + 改计划（加一个筛选）
        let mut spec = chart_spec("bar", "改过的名字");
        spec.version_policy = VersionPolicy::Latest;
        let mut updated_plan = plan();
        updated_plan.limit = Some(123);
        let updated = repo
            .update(&saved.id, &updated_plan, &spec, ChartKind::Bar)
            .unwrap();

        // 同一行：id 与 plan_id 不变，字段被覆盖
        assert_eq!(updated.id, saved.id);
        assert_eq!(updated.plan_id, saved.plan_id);
        assert_eq!(updated.title, "改过的名字");
        assert_eq!(updated.kind, ChartKind::Bar);
        assert_eq!(updated.version_policy, VersionPolicy::Latest);
        assert_eq!(updated.plan.limit, Some(123));
        // 没有多出一行
        let charts: i64 = c
            .query_row("SELECT COUNT(*) FROM chart_specs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(charts, 1);
        assert_eq!(repo.list_for_version("v1").unwrap().len(), 1);
    }

    #[test]
    fn updating_a_sql_definition_switches_kind_and_keeps_blood_line() {
        let c = conn();
        let repo = SqliteAnalysisChartRepo(&c);
        let saved = repo
            .save(
                &plan(),
                &chart_spec("table", "先存成配置"),
                ChartKind::Table,
            )
            .unwrap();

        let updated = repo
            .update_sql(
                &saved.id,
                &plan(),
                &chart_spec("bar", "改成 SQL"),
                ChartKind::Bar,
                "SELECT 1 FROM v1",
                &["v1".to_string()],
            )
            .unwrap();

        assert_eq!(updated.id, saved.id);
        assert_eq!(updated.query_kind, QueryDefinitionKind::Sql);
        assert_eq!(updated.sql.as_deref(), Some("SELECT 1 FROM v1"));
        assert_eq!(updated.source_version_ids, vec!["v1".to_string()]);
        assert_eq!(updated.kind, ChartKind::Bar);
    }

    #[test]
    fn updating_an_unknown_chart_is_not_found() {
        let c = conn();
        let repo = SqliteAnalysisChartRepo(&c);
        assert!(matches!(
            repo.update("nope", &plan(), &chart_spec("table", "x"), ChartKind::Table)
                .unwrap_err(),
            AppError::NotFound(_)
        ));
    }

    #[test]
    fn corrupt_stored_plan_is_a_structured_error_not_a_panic() {
        let c = conn();
        let repo = SqliteAnalysisChartRepo(&c);
        let chart = repo
            .save(&plan(), &chart_spec("table", "明细"), ChartKind::Table)
            .unwrap();
        c.execute(
            "UPDATE query_plans SET plan_json = '{not json' WHERE id = ?1",
            [&chart.plan_id],
        )
        .unwrap();
        let err = repo.get(&chart.id).unwrap_err();
        assert!(matches!(err, AppError::Internal(_)));
        assert!(err.to_string().contains("corrupt"));
    }

    #[test]
    fn charts_of_a_version_die_with_the_version() {
        let c = conn();
        let repo = SqliteAnalysisChartRepo(&c);
        repo.save(&plan(), &chart_spec("table", "明细"), ChartKind::Table)
            .unwrap();
        // 版本被删（级联）→ 计划与图表跟着走，不留悬挂引用。
        c.execute("DELETE FROM dataset_versions WHERE id = 'v1'", [])
            .unwrap();
        assert!(repo.list_for_dataset("ds-1").unwrap().is_empty());
        let charts: i64 = c
            .query_row("SELECT COUNT(*) FROM chart_specs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(charts, 0);
    }

    #[test]
    fn plan_definitions_report_their_version_as_lineage() {
        let c = conn();
        let repo = SqliteAnalysisChartRepo(&c);
        let saved = repo
            .save(&plan(), &chart_spec("table", "明细"), ChartKind::Table)
            .unwrap();
        assert_eq!(saved.query_kind, QueryDefinitionKind::Plan);
        assert!(saved.sql.is_none());
        assert_eq!(saved.source_version_ids, vec!["v1".to_string()]);
    }

    #[test]
    fn sql_definitions_round_trip_with_sql_text_and_sources() {
        let c = conn();
        let repo = SqliteAnalysisChartRepo(&c);
        let sources = vec!["v1".to_string(), "v1".to_string()];
        let saved = repo
            .save_sql(
                &plan(),
                &chart_spec("table", "手写 SQL"),
                ChartKind::Table,
                "  SELECT 1  ",
                &sources,
            )
            .unwrap();

        assert_eq!(saved.query_kind, QueryDefinitionKind::Sql);
        // 正文按原样存（只去掉首尾空白），不做任何改写。
        assert_eq!(saved.sql.as_deref(), Some("SELECT 1"));
        assert_eq!(saved.source_version_ids, sources);
        // 图表规格仍然可以还原（重开时按 kind='sql' 走 SQL 分支）。
        assert_eq!(saved.spec().title, "手写 SQL");

        let again = repo.get(&saved.id).unwrap().unwrap();
        assert_eq!(again, saved);
    }

    #[test]
    fn sql_definitions_require_text_and_at_least_one_source() {
        let c = conn();
        let repo = SqliteAnalysisChartRepo(&c);
        let err = repo
            .save_sql(
                &plan(),
                &chart_spec("table", "空"),
                ChartKind::Table,
                "   ",
                &["v1".to_string()],
            )
            .unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)));

        let err = repo
            .save_sql(
                &plan(),
                &chart_spec("table", "无来源"),
                ChartKind::Table,
                "SELECT 1",
                &[],
            )
            .unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)));
    }

    #[test]
    fn corrupt_source_versions_are_a_structured_error() {
        let c = conn();
        let repo = SqliteAnalysisChartRepo(&c);
        let chart = repo
            .save_sql(
                &plan(),
                &chart_spec("table", "手写"),
                ChartKind::Table,
                "SELECT 1",
                &["v1".to_string()],
            )
            .unwrap();
        c.execute(
            "UPDATE query_plans SET source_version_ids = '[not json' WHERE id = ?1",
            [&chart.plan_id],
        )
        .unwrap();
        let err = repo.get(&chart.id).unwrap_err();
        assert!(matches!(err, AppError::Internal(_)));
        assert!(err.to_string().contains("source versions"));

        // 未知的 kind 同样不能静默降级成 plan。
        c.execute(
            "UPDATE query_plans SET source_version_ids = '[]', kind = 'mystery' WHERE id = ?1",
            [&chart.plan_id],
        )
        .unwrap();
        let err = repo.get(&chart.id).unwrap_err();
        assert!(err.to_string().contains("unknown kind"));
    }
}
