//! QueryPlan → DuckDB 执行（P5）。
//!
//! 三条硬约束，全部在这里落地，调用方无法绕过：
//! 1. **行数上限**：引擎侧按 `plan.limit + 1` 读取，多出来的那一行只用于判断
//!    "是否还有更多行"，随后被丢掉并把结果标记为 `Truncated` + 质量说明。
//! 2. **超时**：查询在独立线程里跑，主线程等待 `timeout`；超时后调用 DuckDB 的
//!    `interrupt()` 真正打断执行（不是把结果丢掉就算了），然后返回 `Timeout` 错误。
//! 3. **只读**：计划里只可能是 SELECT —— 拼装逻辑见 [`crate::services::query_sql`]。
//!
//! 行值的 JSON 转换与预览共用同一个转换器（`file_ingest::value_ref_to_json`），
//! 所以日期/十进制在分析结果和预览里的显示形态一致。

use std::path::PathBuf;
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

use duckdb::{Connection as Duck, InterruptHandle, ToSql};

use crate::domain::dataset_field::FieldDtype;
use crate::domain::query_plan::{Aggregation, OutputKind, ValidatedMeasure, ValidatedQueryPlan};
use crate::domain::query_run::{QualityNote, QueryColumn, QueryData, QueryRun};
use crate::error::AppError;
use crate::services::query_sql::{build_sql, SourceColumns};

/// 默认查询超时。
pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(30);

/// 超时打断后，等待工作线程收尾的宽限时间。
const INTERRUPT_GRACE: Duration = Duration::from_secs(5);

/// 打开连接、推断 schema 的宽限时间（本地 Parquet，正常是毫秒级）。
const SETUP_TIMEOUT: Duration = Duration::from_secs(20);

/// 查询的数据来源：某个 `DatasetVersion` 的 Parquet + 可见字段映射。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QuerySource {
    pub parquet_path: PathBuf,
    /// `(ordinal, 可见字段名, 字段类型)`，与预览接口同一约定。
    pub visible: Vec<(u32, String, FieldDtype)>,
}

/// 用默认超时执行一个计划。
pub fn execute(plan: &ValidatedQueryPlan, source: &QuerySource) -> Result<QueryData, AppError> {
    execute_with_timeout(plan, source, DEFAULT_TIMEOUT)
}

/// 执行一个计划，带自定义超时（测试与特殊场景用）。
///
/// 只有通过了校验的 [`ValidatedQueryPlan`] 才能进来——字段名/聚合/别名在这里已是
/// 白名单语义，SQL 拼装不再需要"防注入"的临时判断。
pub fn execute_with_timeout(
    plan: &ValidatedQueryPlan,
    source: &QuerySource,
    timeout: Duration,
) -> Result<QueryData, AppError> {
    if !source.parquet_path.exists() {
        return Err(AppError::NotFound("parquet file not found".into()));
    }
    // 多取一行用来判断截断（返回值里不会带上它）。
    let fetch_limit = plan.limit.saturating_add(1);

    let plan_owned = plan.clone();
    let source_owned = source.clone();
    run_in_duckdb_worker("eidon-query", timeout, TIMEOUT_HINT, move |duck| {
        run_query(duck, &plan_owned, &source_owned, fetch_limit)
    })
}

/// 超时提示：告诉用户下一步该改什么，而不是只说"超时了"。
const TIMEOUT_HINT: &str = "请减少维度或增加筛选条件";

/// 在一个**独立线程 + 独立 DuckDB 连接**里跑一段工作，带真实的超时打断。
///
/// 这是 [`execute_with_timeout`] 与手写 SQL 执行（[`crate::services::sql_analysis`]）
/// 共用的唯一一份线程/中断逻辑：
/// 1. 工作线程先打开内存 DuckDB，并把 `interrupt_handle()` 交回主线程；
/// 2. 主线程最多等 `timeout`；
/// 3. 超时后调用 `interrupt()` —— DuckDB 会真的中止正在跑的查询（不是丢结果走人），
///    再给 `INTERRUPT_GRACE` 让工作线程收尾，避免留下仍在跑的线程；
/// 4. 连接打开失败会在 `Ready` 之前以 `Done` 返回，主线程直接把它交出去。
///
/// `hint` 会拼进超时错误信息里，让调用方按自己的场景给建议。
pub(crate) fn run_in_duckdb_worker<T, F>(
    thread_name: &str,
    timeout: Duration,
    hint: &str,
    work: F,
) -> Result<T, AppError>
where
    F: FnOnce(&Duck) -> Result<T, AppError> + Send + 'static,
    T: Send + 'static,
{
    run_in_duckdb_worker_inner(thread_name, timeout, hint, Arc::new(|| false), work)
}

/// 同上，但每 100ms 问一次「要不要停」——**取消要真的打断查询**，不只是"下次再说"。
///
/// `should_cancel` 为真时调用 DuckDB 的 `interrupt()` 真正中止执行，然后返回
/// `InvalidInput("cancelled")`（与导入任务的取消约定同一个字符串，见
/// `services::import_job`）：取消是用户意图，不该被当成系统错误报出来。
pub(crate) fn run_in_duckdb_worker_cancellable<T, F>(
    thread_name: &str,
    timeout: Duration,
    hint: &str,
    should_cancel: impl Fn() -> bool + Send + Sync + 'static,
    work: F,
) -> Result<T, AppError>
where
    F: FnOnce(&Duck) -> Result<T, AppError> + Send + 'static,
    T: Send + 'static,
{
    run_in_duckdb_worker_inner(thread_name, timeout, hint, Arc::new(should_cancel), work)
}

/// 取消时返回的错误：与导入侧同一个约定字符串，`import_job` 会据此标成 `CANCELLED`。
pub(crate) fn cancelled_error() -> AppError {
    AppError::InvalidInput(CANCELLED.to_string())
}

/// 取消约定的字面量（`import_job` 里比对的就是它）。
pub(crate) const CANCELLED: &str = "cancelled";

/// 等结果的轮询间隔（取消要够跟手，又不至于空转）。
const POLL_STEP: Duration = Duration::from_millis(100);

fn run_in_duckdb_worker_inner<T, F>(
    thread_name: &str,
    timeout: Duration,
    hint: &str,
    should_cancel: Arc<dyn Fn() -> bool + Send + Sync>,
    work: F,
) -> Result<T, AppError>
where
    F: FnOnce(&Duck) -> Result<T, AppError> + Send + 'static,
    T: Send + 'static,
{
    let (tx, rx) = mpsc::channel::<WorkerMsg<T>>();

    let worker = std::thread::Builder::new()
        .name(thread_name.to_string())
        .spawn(move || {
            let duck = match Duck::open_in_memory() {
                Ok(d) => d,
                Err(e) => {
                    let _ = tx.send(WorkerMsg::Done(Err(AppError::Internal(format!(
                        "duckdb open: {e}"
                    )))));
                    return;
                }
            };
            // 先把打断句柄交出去，主线程超时/取消后才能真的中断这次查询。
            if tx.send(WorkerMsg::Ready(duck.interrupt_handle())).is_err() {
                return;
            }
            let result = work(&duck);
            let _ = tx.send(WorkerMsg::Done(result));
        })
        .map_err(|e| AppError::Internal(format!("spawn query thread: {e}")))?;

    // 等连接就绪（可能先收到 Done：连接打开就失败了）。
    let handle: Option<Arc<InterruptHandle>> = match rx.recv_timeout(SETUP_TIMEOUT) {
        Ok(WorkerMsg::Ready(h)) => Some(h),
        Ok(WorkerMsg::Done(result)) => {
            let _ = worker.join();
            return result;
        }
        Err(_) => None,
    };

    let deadline = Instant::now() + timeout;
    loop {
        // 等多久 = `min(轮询步长, 剩下的超时时间)`。
        //
        // 原来这一步是**固定** `POLL_STEP`（100ms）：于是"超时 0"也会先等满 100ms 才判超时，
        // 小超时形同虚设；两条 `timeout_interrupts…` 的测试正是靠这一点红绿——查询在
        // 100ms 内跑完就返回 Ok，机器一快就红（2026-09-22 全仓审查时抓到，实测同一份代码
        // 有时全绿、有时两条失败）。改成按剩余时间算：超时是**真的上界**，
        // 轮询间隔仍然是 100ms（取消的跟手程度不变）。
        let remaining = deadline.saturating_duration_since(Instant::now());
        let step = remaining.min(POLL_STEP);
        match rx.recv_timeout(step) {
            Ok(WorkerMsg::Done(result)) => {
                let _ = worker.join();
                return result;
            }
            Ok(WorkerMsg::Ready(_)) => {
                // 协议上不会发生（Ready 只发一次）。
                let _ = worker.join();
                return Err(AppError::Internal("unexpected query worker state".into()));
            }
            Err(_) => {
                let cancelled = should_cancel();
                if !cancelled && Instant::now() < deadline {
                    continue;
                }
                // 收尾：让被打断的查询返回，避免留下仍在跑的线程。
                let stopped = interrupt_and_wait(handle.as_ref(), &rx, worker);
                if !stopped {
                    tracing::warn!("query worker did not stop after interrupt");
                }
                return Err(if cancelled {
                    cancelled_error()
                } else {
                    AppError::Timeout(format!("查询超过 {} 秒已中断，{hint}", timeout.as_secs()))
                });
            }
        }
    }
}

/// 打断并等它收尾。返回是否干净收尾（没等到就只记一条 warn，不阻塞调用方）。
fn interrupt_and_wait<T>(
    handle: Option<&Arc<InterruptHandle>>,
    rx: &mpsc::Receiver<WorkerMsg<T>>,
    worker: std::thread::JoinHandle<()>,
) -> bool {
    if let Some(h) = handle {
        h.interrupt();
    }
    if rx.recv_timeout(INTERRUPT_GRACE).is_ok() {
        let _ = worker.join();
        true
    } else {
        // 没能收尾就不 join（会在这里阻塞住）：线程自己会退出，我们只记一条警告。
        false
    }
}

enum WorkerMsg<T> {
    /// 连接已就绪（含打断句柄）。
    Ready(std::sync::Arc<InterruptHandle>),
    Done(Result<T, AppError>),
}

/// 只编译不执行：返回这段计划对应的 SQL 文本（参数已内联，便于阅读与手改）。
///
/// 与执行路径共用同一次编译（`query_sql::build_sql`），差别只有两点：用**定义里**的
/// 行数上限（执行器会多取一行来探测截断，那是执行细节），以及把 `?n` 内联成字面量。
pub fn compile_sql(
    plan: &ValidatedQueryPlan,
    source: &QuerySource,
    alias: &str,
) -> Result<String, AppError> {
    compile_sql_with_limit(plan, source, alias, plan.limit)
}

/// 同上，但由调用方指定引擎侧读取的行数。
///
/// 加工（§4A G1）用 `limit + 1`：**必须能分辨"正好 limit 行"和"被截断了"**——把
/// 截断的结果写成数据集版本是撒谎，所以多取一行来判断，而不是默默只落 limit 行。
pub fn compile_sql_with_limit(
    plan: &ValidatedQueryPlan,
    source: &QuerySource,
    alias: &str,
    fetch_limit: usize,
) -> Result<String, AppError> {
    if !source.parquet_path.exists() {
        return Err(AppError::NotFound("parquet file not found".into()));
    }
    // schema 仍然从真实的 Parquet 推断（列名/类型要对），但 FROM 用的是**来源别名**：
    // 这段 SQL 是给 SQL 作者面看的、要能直接跑，所以它必须和手写 SQL 用同一套表名。
    let parquet_expr = SourceColumns::parquet_expr(&source.parquet_path);
    let duck =
        Duck::open_in_memory().map_err(|e| AppError::Internal(format!("duckdb open: {e}")))?;
    let schema = crate::services::file_ingest::infer_schema(&duck, &parquet_expr)?;
    let src = SourceColumns {
        parquet_expr: crate::services::query_sql::quote_ident(alias),
        names: schema.iter().map(|(n, _, _)| n.clone()).collect(),
        types: schema.iter().map(|(_, t, _)| t.clone()).collect(),
        visible: source.visible.clone(),
    };
    let query = build_sql(plan, &src, fetch_limit)?;
    Ok(crate::services::query_sql::inline_params(&query))
}

/// 在工作线程内完成：推断 schema → 拼 SQL → 执行 → 转 JSON → 标记截断。
fn run_query(
    duck: &Duck,
    plan: &ValidatedQueryPlan,
    source: &QuerySource,
    fetch_limit: usize,
) -> Result<QueryData, AppError> {
    let started = Instant::now();
    let parquet_expr = SourceColumns::parquet_expr(&source.parquet_path);
    let schema = crate::services::file_ingest::infer_schema(duck, &parquet_expr)?;
    let src = SourceColumns {
        parquet_expr,
        names: schema.iter().map(|(n, _, _)| n.clone()).collect(),
        types: schema.iter().map(|(_, t, _)| t.clone()).collect(),
        visible: source.visible.clone(),
    };

    let query = build_sql(plan, &src, fetch_limit)?;
    let columns = columns_of(plan);
    let params: Vec<&dyn ToSql> = query.params.iter().map(|p| p as &dyn ToSql).collect();

    let mut stmt = duck
        .prepare(&query.sql)
        .map_err(|e| AppError::Internal(format!("prepare: {e}")))?;
    let col_count = columns.len();
    let mut rows: Vec<Vec<serde_json::Value>> = Vec::new();
    {
        let mapped = stmt
            .query_map(params.as_slice(), |row| {
                let mut cells = Vec::with_capacity(col_count);
                for i in 0..col_count {
                    cells.push(crate::services::file_ingest::value_ref_to_json(
                        row.get_ref(i)?,
                    ));
                }
                Ok(cells)
            })
            .map_err(|e| AppError::Internal(format!("query: {e}")))?;
        // 逐行取，遇到错误就报出来（不静默丢行）。
        for row in mapped {
            rows.push(row.map_err(|e| AppError::Internal(format!("query row: {e}")))?);
        }
    }

    let elapsed_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    let truncated = rows.len() > plan.limit;
    if truncated {
        rows.truncate(plan.limit);
    }
    let row_count = rows.len();
    let (run, quality) = if truncated {
        (
            QueryRun::truncated(row_count, elapsed_ms, plan.limit),
            vec![QualityNote::row_limit(plan.limit)],
        )
    } else {
        (
            QueryRun::succeeded(row_count, elapsed_ms, plan.limit),
            Vec::new(),
        )
    };

    Ok(QueryData {
        version_id: plan.version_id.clone(),
        columns,
        rows,
        run,
        quality,
    })
}

/// 结果列 = 维度在前、指标在后（与 SQL 的 SELECT 顺序严格一致）。
fn columns_of(plan: &ValidatedQueryPlan) -> Vec<QueryColumn> {
    let mut out: Vec<QueryColumn> = plan
        .dimensions
        .iter()
        .map(|f| QueryColumn {
            name: f.name.clone(),
            dtype: f.dtype.as_str().to_string(),
            kind: OutputKind::Dimension,
        })
        .collect();
    out.extend(plan.measures.iter().map(|m| QueryColumn {
        name: m.output.clone(),
        dtype: measure_dtype(m).to_string(),
        kind: OutputKind::Measure(m.agg),
    }));
    out
}

/// 指标结果的类型：`count` 系列是整数，`avg` 是浮点，其余跟随被聚合字段。
fn measure_dtype(measure: &ValidatedMeasure) -> &'static str {
    match measure.agg {
        Aggregation::Count | Aggregation::CountDistinct => "integer",
        Aggregation::Avg => "float",
        Aggregation::Sum | Aggregation::Min | Aggregation::Max => measure.field.dtype.as_str(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::query_plan::{
        Aggregation, FilterOp, Logic, Measure, PlanFieldRef, PlanFilter, PlanSort, QueryPlan,
        SortDirection,
    };
    use crate::services::query_plan::validate;
    use crate::services::table_ingest::{import_table, TableSource};
    use std::io::Write;

    /// 4 个站点 × 若干行的样例数据。
    fn fixture() -> (QuerySource, Vec<PlanFieldRef>, tempfile::TempDir) {
        let mut f = tempfile::NamedTempFile::with_suffix(".csv").unwrap();
        f.write_all(
            b"site,cat,gmv,cnt,day\n\
              APP,A,10.5,1,2026-01-01\n\
              APP,B,20.0,2,2026-01-02\n\
              WEB,A,30.0,1,2026-01-03\n\
              WEB,A,40.0,4,2026-01-04\n\
              H5,C,50.0,1,2026-01-05\n",
        )
        .unwrap();
        let dir = tempfile::tempdir().unwrap();
        let result = import_table(
            &TableSource::File(f.path().to_path_buf()),
            &crate::domain::import_config::ImportConfig::default(),
            "q-1",
            dir.path(),
            |_, _, _| {},
            || false,
        )
        .unwrap();
        let visible: Vec<(u32, String, FieldDtype)> = result
            .fields
            .iter()
            .map(|fd| (fd.ordinal, fd.name.clone(), fd.dtype.clone()))
            .collect();
        let schema: Vec<PlanFieldRef> = result
            .fields
            .iter()
            .map(|fd| PlanFieldRef {
                name: fd.name.clone(),
                dtype: fd.dtype.clone(),
            })
            .collect();
        let source = QuerySource {
            parquet_path: dir.path().join("data_q-1.parquet"),
            visible,
        };
        (source, schema, dir)
    }

    fn plan_with(
        dims: &[&str],
        measures: Vec<Measure>,
        filters: Vec<PlanFilter>,
        order_by: Vec<PlanSort>,
        limit: Option<usize>,
    ) -> QueryPlan {
        QueryPlan {
            calc: Vec::new(),
            version_id: "q-1".into(),
            dimensions: dims.iter().map(|s| s.to_string()).collect(),
            measures,
            filters,
            order_by,
            limit,
            rank: None,
        }
    }

    fn measure(field: &str, agg: Aggregation) -> Measure {
        Measure {
            field: field.into(),
            agg,
            alias: None,
        }
    }

    fn run(plan: &QueryPlan, source: &QuerySource, schema: &[PlanFieldRef]) -> QueryData {
        let validated = validate(plan, schema).expect("plan should validate");
        execute(&validated, source).expect("query should succeed")
    }

    fn cell<'a>(data: &'a QueryData, row: usize, col: &str) -> &'a serde_json::Value {
        let idx = data
            .columns
            .iter()
            .position(|c| c.name == col)
            .unwrap_or_else(|| panic!("no column {col}"));
        &data.rows[row][idx]
    }

    #[test]
    fn groups_and_sums_in_parquet() {
        let (source, schema, _d) = fixture();
        let plan = plan_with(
            &["site"],
            vec![measure("gmv", Aggregation::Sum)],
            vec![],
            vec![PlanSort {
                field: "sum_gmv".into(),
                dir: SortDirection::Desc,
                nulls_first: false,
            }],
            None,
        );
        let data = run(&plan, &source, &schema);
        assert_eq!(data.rows.len(), 3);
        // 降序：WEB 70 > H5 50 > APP 30.5
        assert_eq!(cell(&data, 0, "site"), &serde_json::json!("WEB"));
        assert_eq!(cell(&data, 1, "site"), &serde_json::json!("H5"));
        assert_eq!(cell(&data, 2, "site"), &serde_json::json!("APP"));
        // DECIMAL 一律序列化为字符串（避免精度损失，与预览一致）。
        assert_eq!(cell(&data, 0, "sum_gmv"), &serde_json::json!("70.0"));
        assert_eq!(cell(&data, 2, "sum_gmv"), &serde_json::json!("30.5"));
        assert_eq!(data.columns[1].dtype, "decimal");
        assert_eq!(data.columns.len(), 2);
        assert_eq!(data.columns[0].kind, OutputKind::Dimension);
        assert_eq!(data.columns[1].kind, OutputKind::Measure(Aggregation::Sum));
        assert!(!data.is_partial());
        assert_eq!(
            data.run.status,
            crate::domain::query_run::QueryStatus::Succeeded
        );
        assert_eq!(data.run.row_count, 3);
    }

    #[test]
    fn filters_apply_before_aggregation() {
        let (source, schema, _d) = fixture();
        let plan = plan_with(
            &["site"],
            vec![measure("gmv", Aggregation::Sum)],
            vec![PlanFilter {
                field: "cat".into(),
                op: FilterOp::Eq,
                value: Some("a".into()), // 大小写不敏感匹配 A
                values: vec![],
                case_sensitive: false,
                logic: Logic::And,
            }],
            vec![],
            None,
        );
        let data = run(&plan, &source, &schema);
        assert_eq!(data.rows.len(), 2);
        // 无 ORDER BY 时不依赖返回顺序：APP 10.5 + WEB 70
        let mut sites: Vec<String> = data.rows.iter().map(|_| String::new()).collect();
        sites.clear();
        for i in 0..data.rows.len() {
            let site = cell(&data, i, "site")
                .as_str()
                .unwrap_or_default()
                .to_string();
            let gmv = cell(&data, i, "sum_gmv")
                .as_str()
                .unwrap_or_default()
                .to_string();
            sites.push(format!("{site}={gmv}"));
        }
        sites.sort();
        assert_eq!(sites, vec!["APP=10.5", "WEB=70.0"]);
    }

    #[test]
    fn case_sensitive_filters_and_numeric_ranges_work() {
        let (source, schema, _d) = fixture();
        let plan = plan_with(
            &["site"],
            vec![measure("cnt", Aggregation::Sum)],
            vec![PlanFilter {
                field: "gmv".into(),
                op: FilterOp::Ge,
                value: Some("30".into()), // 数值参数走 TRY_CAST
                values: vec![],
                case_sensitive: false,
                logic: Logic::And,
            }],
            vec![PlanSort {
                field: "sum_cnt".into(),
                dir: SortDirection::Desc,
                nulls_first: false,
            }],
            None,
        );
        let data = run(&plan, &source, &schema);
        // gmv >= 30 只剩 WEB(1+4) 与 H5(1)
        assert_eq!(data.rows.len(), 2);
        assert_eq!(cell(&data, 0, "site"), &serde_json::json!("WEB"));
        assert_eq!(cell(&data, 0, "sum_cnt"), &serde_json::json!(5));
        assert_eq!(cell(&data, 1, "sum_cnt"), &serde_json::json!(1));
    }

    #[test]
    fn count_distinct_and_in_filter() {
        let (source, schema, _d) = fixture();
        let plan = plan_with(
            &[],
            vec![
                measure("site", Aggregation::CountDistinct),
                measure("gmv", Aggregation::Count),
            ],
            vec![PlanFilter {
                field: "site".into(),
                op: FilterOp::In,
                value: None,
                values: vec!["APP".into(), "WEB".into()],
                case_sensitive: false,
                logic: Logic::And,
            }],
            vec![],
            None,
        );
        let data = run(&plan, &source, &schema);
        assert_eq!(data.rows.len(), 1); // 无维度 → 单行聚合
        assert_eq!(cell(&data, 0, "count_distinct_site"), &serde_json::json!(2));
        assert_eq!(cell(&data, 0, "count_gmv"), &serde_json::json!(4));
        assert_eq!(data.columns[0].dtype, "integer");
    }

    #[test]
    fn compile_sql_inlines_params_and_keeps_the_definition_limit() {
        let (source, schema, _d) = fixture();
        let plan = plan_with(
            &["site"],
            vec![measure("gmv", Aggregation::Sum)],
            vec![PlanFilter {
                field: "cat".into(),
                op: FilterOp::Eq,
                value: Some("A".into()),
                values: vec![],
                case_sensitive: false,
                logic: Logic::And,
            }],
            vec![],
            Some(50),
        );
        let validated = validate(&plan, &schema).unwrap();
        let sql = compile_sql(&validated, &source, "v1").unwrap();

        // 参数已内联：没有 ?n 占位符，条件是可读字面量
        assert!(!sql.contains('?'), "不应残留占位符：{sql}");
        // FROM 用来源别名：这段 SQL 要能在 SQL 面直接跑（守卫会拒绝 read_parquet）
        assert!(sql.contains("FROM \"v1\""), "{sql}");
        assert!(!sql.contains("read_parquet"), "不应暴露文件路径：{sql}");
        assert!(sql.contains("lower(\"cat\") = lower('A')"), "{sql}");
        // 用定义里的行数上限（不是执行器的 +1），而且是**裸数字**（带引号会让投影解析不了）
        assert!(sql.contains("LIMIT 50"), "{sql}");
        assert!(sql.contains("GROUP BY 1"), "{sql}");
    }

    /// 可视化 → SQL → 执行 → 投影回配置：**用户实际走的那条路**。
    ///
    /// 这条曾经是断的：编译产物写的是 `FROM read_parquet('…')`，提交给 SQL 执行侧
    /// 被只读守卫按"访问文件"拒掉，用户看到的就是"不允许访问文件或网络：read_parquet"。
    #[test]
    fn compiled_sql_runs_and_projects_back_through_the_sql_path() {
        use crate::services::sql_analysis::{execute_sql, source_alias, SqlSource};
        use crate::services::sql_guard::validate_read_only;
        use crate::services::sql_project::project;

        let (source, schema, _d) = fixture();
        let plan = plan_with(
            &["site"],
            vec![measure("gmv", Aggregation::Sum)],
            vec![PlanFilter {
                field: "cat".into(),
                op: FilterOp::Eq,
                value: Some("A".into()),
                values: vec![],
                case_sensitive: false,
                logic: Logic::And,
            }],
            vec![],
            Some(10),
        );
        let validated = validate(&plan, &schema).unwrap();

        // ① 编译成 SQL（表名用来源别名，不暴露路径）
        let sql = compile_sql(&validated, &source, &source_alias(0)).unwrap();
        assert!(sql.contains("FROM \"v1\""), "{sql}");

        // ② 只读守卫放行
        validate_read_only(&sql)
            .unwrap_or_else(|reasons| panic!("编译产物应通过只读校验：{reasons:?}\n{sql}"));

        // ③ SQL 面真跑得出来
        let sql_source = SqlSource {
            version_id: "q-1".into(),
            alias: source_alias(0),
            source: source.clone(),
        };
        let sql_sources = vec![sql_source];
        let data = execute_sql(&sql, &sql_sources, 10).expect("编译产物应当能执行");
        assert_eq!(data.columns.len(), 2);
        assert_eq!(data.columns[0].name, "site");

        // ④ 还能投影回**语义相同**的配置（用校验器产物比较，默认别名/默认 limit 的归一交给它）
        let projection = project(&sql, &sql_sources, &[]);
        let back = projection
            .plan
            .unwrap_or_else(|| panic!("编译产物应当能还原：{:?}", projection.unsupported));
        assert_eq!(validate(&back, &schema).unwrap(), validated);
    }

    /// 遍历各种计划形态跑「编译 → 只读校验 → SQL 执行 → 投影回配置」。
    ///
    /// 只测一种形态是不够的：用户踩到的正是"编译产物在 SQL 面跑不通"（`read_parquet` 被守卫拒、
    /// 以及 `LIMIT '10'` 带引号导致投影失败），这两处都只在特定形态下暴露。
    #[test]
    fn compiled_sql_round_trips_across_plan_shapes() {
        use crate::services::sql_analysis::{execute_sql, source_alias, SqlSource};
        use crate::services::sql_guard::validate_read_only;
        use crate::services::sql_project::project;

        let (source, schema, _d) = fixture();
        let filter = |field: &str, op: FilterOp, value: &str| PlanFilter {
            field: field.into(),
            op,
            value: Some(value.into()),
            values: vec![],
            case_sensitive: false,
            logic: Logic::And,
        };
        let shapes: Vec<(&str, QueryPlan)> = vec![
            ("仅维度", plan_with(&["site"], vec![], vec![], vec![], None)),
            (
                "维度+多指标",
                plan_with(
                    &["site"],
                    vec![
                        measure("gmv", Aggregation::Sum),
                        measure("cnt", Aggregation::Avg),
                    ],
                    vec![],
                    vec![],
                    None,
                ),
            ),
            (
                "无维度纯聚合",
                plan_with(
                    &[],
                    vec![measure("gmv", Aggregation::CountDistinct)],
                    vec![],
                    vec![],
                    None,
                ),
            ),
            (
                "指标别名",
                plan_with(
                    &["site"],
                    vec![measure("gmv", Aggregation::Max)],
                    vec![],
                    vec![],
                    Some(7),
                ),
            ),
            (
                "等于筛选",
                plan_with(
                    &["site"],
                    vec![measure("cnt", Aggregation::Sum)],
                    vec![filter("cat", FilterOp::Eq, "a")],
                    vec![],
                    None,
                ),
            ),
            (
                "数值区间",
                plan_with(
                    &["site"],
                    vec![measure("cnt", Aggregation::Sum)],
                    vec![filter("gmv", FilterOp::Ge, "0")],
                    vec![],
                    None,
                ),
            ),
            (
                "包含匹配",
                plan_with(
                    &["site"],
                    vec![measure("gmv", Aggregation::Sum)],
                    vec![filter("site", FilterOp::Contains, "P")],
                    vec![],
                    None,
                ),
            ),
            (
                "开头匹配",
                plan_with(
                    &["site"],
                    vec![measure("gmv", Aggregation::Sum)],
                    vec![filter("site", FilterOp::StartsWith, "A")],
                    vec![],
                    None,
                ),
            ),
            (
                "非空",
                plan_with(
                    &["site"],
                    vec![measure("gmv", Aggregation::Sum)],
                    vec![PlanFilter {
                        field: "cat".into(),
                        op: FilterOp::IsNotNull,
                        value: None,
                        values: vec![],
                        case_sensitive: false,
                        logic: Logic::And,
                    }],
                    vec![],
                    None,
                ),
            ),
            (
                "IN 列表",
                plan_with(
                    &["site"],
                    vec![measure("gmv", Aggregation::Sum)],
                    vec![PlanFilter {
                        field: "cat".into(),
                        op: FilterOp::In,
                        value: None,
                        values: vec!["A".into(), "B".into()],
                        case_sensitive: false,
                        logic: Logic::And,
                    }],
                    vec![],
                    None,
                ),
            ),
            (
                "排序降序+空值优先",
                plan_with(
                    &["site"],
                    vec![measure("gmv", Aggregation::Sum)],
                    vec![],
                    vec![PlanSort {
                        field: "sum_gmv".into(),
                        dir: SortDirection::Desc,
                        nulls_first: false,
                    }],
                    Some(20),
                ),
            ),
        ];

        for (name, raw) in shapes {
            let validated =
                validate(&raw, &schema).unwrap_or_else(|i| panic!("{name}: 计划应合法 {i:?}"));
            let sql = compile_sql(&validated, &source, &source_alias(0)).unwrap();
            validate_read_only(&sql)
                .unwrap_or_else(|r| panic!("{name}: 编译产物应通过只读校验 {r:?}\n{sql}"));

            let sources = vec![SqlSource {
                version_id: "q-1".into(),
                alias: source_alias(0),
                source: source.clone(),
            }];
            execute_sql(&sql, &sources, 50)
                .unwrap_or_else(|e| panic!("{name}: 应当能执行 {e}\n{sql}"));

            let projection = project(&sql, &sources, &[]);
            let back = projection.plan.unwrap_or_else(|| {
                panic!("{name}: 应当能还原 {:?}\n{sql}", projection.unsupported)
            });
            assert_eq!(
                validate(&back, &schema).unwrap(),
                validated,
                "{name}: 来回一趟语义应当不变\n{sql}"
            );
        }
    }

    #[test]
    fn compile_sql_reports_a_missing_parquet() {
        let (mut source, schema, _d) = fixture();
        source.parquet_path = PathBuf::from("/nonexistent/x.parquet");
        let plan = plan_with(
            &["site"],
            vec![measure("gmv", Aggregation::Sum)],
            vec![],
            vec![],
            None,
        );
        let validated = validate(&plan, &schema).unwrap();
        assert!(matches!(
            compile_sql(&validated, &source, "v1").unwrap_err(),
            AppError::NotFound(_)
        ));
    }

    #[test]
    fn marks_the_result_when_it_hits_the_row_limit() {
        let (source, schema, _d) = fixture();
        let plan = plan_with(
            &["site"],
            vec![measure("gmv", Aggregation::Sum)],
            vec![],
            vec![],
            Some(2),
        );
        let data = run(&plan, &source, &schema);
        assert_eq!(data.rows.len(), 2);
        assert_eq!(
            data.run.status,
            crate::domain::query_run::QueryStatus::Truncated
        );
        assert!(data.is_partial());
        assert_eq!(data.quality.len(), 1);
        assert_eq!(
            data.quality[0].code,
            crate::domain::query_run::QualityCode::RowLimit
        );
        assert!(data.quality[0].message.contains('2'));
    }

    #[test]
    fn exact_fit_is_not_marked_as_truncated() {
        let (source, schema, _d) = fixture();
        let plan = plan_with(
            &["site"],
            vec![measure("gmv", Aggregation::Sum)],
            vec![],
            vec![],
            Some(3), // 正好 3 组：多取的一行没有数据 → 完整结果
        );
        let data = run(&plan, &source, &schema);
        assert_eq!(data.rows.len(), 3);
        assert!(!data.is_partial());
    }

    #[test]
    fn null_dimension_values_are_preserved() {
        let mut f = tempfile::NamedTempFile::with_suffix(".csv").unwrap();
        f.write_all(b"site,gmv\nAPP,1\n,2\n").unwrap();
        let dir = tempfile::tempdir().unwrap();
        let result = import_table(
            &TableSource::File(f.path().to_path_buf()),
            &crate::domain::import_config::ImportConfig::default(),
            "q-2",
            dir.path(),
            |_, _, _| {},
            || false,
        )
        .unwrap();
        let source = QuerySource {
            parquet_path: dir.path().join("data_q-2.parquet"),
            visible: result
                .fields
                .iter()
                .map(|fd| (fd.ordinal, fd.name.clone(), fd.dtype.clone()))
                .collect(),
        };
        let schema: Vec<PlanFieldRef> = result
            .fields
            .iter()
            .map(|fd| PlanFieldRef {
                name: fd.name.clone(),
                dtype: fd.dtype.clone(),
            })
            .collect();
        let plan = plan_with(
            &["site"],
            vec![measure("gmv", Aggregation::Sum)],
            vec![],
            vec![PlanSort {
                field: "site".into(),
                dir: SortDirection::Asc,
                nulls_first: true,
            }],
            None,
        );
        let data = run(&plan, &source, &schema);
        assert_eq!(data.rows.len(), 2);
        assert_eq!(cell(&data, 0, "site"), &serde_json::Value::Null);
        assert_eq!(cell(&data, 1, "site"), &serde_json::json!("APP"));
    }

    #[test]
    fn timeout_interrupts_the_query_and_reports_a_structured_error() {
        let (source, schema, _d) = fixture();
        let plan = plan_with(
            &["site"],
            vec![measure("gmv", Aggregation::Sum)],
            vec![],
            vec![],
            None,
        );
        let validated = validate(&plan, &schema).unwrap();
        // 0 超时：查询不可能已完成，必须走打断路径。
        let err = execute_with_timeout(&validated, &source, Duration::ZERO).unwrap_err();
        assert!(matches!(err, AppError::Timeout(_)), "got {err:?}");
        assert!(err.to_string().contains("查询超过"));
    }

    #[test]
    fn cancellation_interrupts_the_query_instead_of_just_giving_up() {
        // 一段必然跑很久的查询：取消要真的打断它，而不是等它跑完。
        let started = Instant::now();
        let err = run_in_duckdb_worker_cancellable(
            "eidon-test-cancel",
            Duration::from_secs(60),
            "hint",
            || true, // 一开始就要求取消
            |duck| {
                duck.execute_batch(
                    "CREATE TABLE t AS SELECT i FROM range(1000000000) tbl(i); \
                     SELECT SUM(i) FROM t;",
                )
                .map_err(|e| AppError::Internal(format!("{e}")))
            },
        )
        .unwrap_err();
        assert!(
            matches!(err, AppError::InvalidInput(ref m) if m == CANCELLED),
            "取消不是系统错误：{err:?}"
        );
        // 上限给得宽（30s）：这条断言要证明的是**没等到 60s 的超时**，而不是精确耗时——
        // 机器被 clippy/rustfmt 占满时，打断 + 线程收尾本身就要几百毫秒。
        assert!(
            started.elapsed() < Duration::from_secs(30),
            "取消应该立刻打断，而不是等到超时，实际等了 {:?}",
            started.elapsed()
        );
    }

    #[test]
    fn missing_parquet_is_not_found() {
        let (mut source, schema, _d) = fixture();
        source.parquet_path = PathBuf::from("/nonexistent/data.parquet");
        let plan = plan_with(
            &["site"],
            vec![measure("gmv", Aggregation::Sum)],
            vec![],
            vec![],
            None,
        );
        let validated = validate(&plan, &schema).unwrap();
        let err = execute(&validated, &source).unwrap_err();
        assert!(matches!(err, AppError::NotFound(_)));
    }
}
