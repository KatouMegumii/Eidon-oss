//! 手写只读 SQL 的注册与执行（P5 扩展：SQL 分析视图）。
//!
//! 这一层是「可视化配置 → SQL」之外的第二条取数路径：用户直接写 SQL，后端只负责
//! **把它跑在已导入的数据集版本上**，并保证跑不出边界：
//!
//! 1. **来源可控**：SQL 里能引用的表只有调用方注册的那些 `alias`（`v1`、`v2`…），
//!    每个 alias 是一个视图，底层是某个 `DatasetVersion` 的 Parquet。alias 必须是
//!    `[A-Za-z0-9_]`（白名单）且**仍然点双引号**——两道防线，不是二选一。
//! 2. **只暴露可见字段**：视图按 `QuerySource.visible` 投影（隐藏字段查不到，
//!    改过名的字段按用户看到的名字查得到），与预览、可视化分析同一口径。
//! 3. **只读**：SQL 文本先过 [`sql_guard::validate_read_only`]（纵深防御：命令层已经
//!    过了一遍），再在**一次性探测连接**上确认"关掉外部访问之后来源视图还读得到"，
//!    能才在主连接上关掉。必须在别的连接上探测、不能"先试后撤"：`enable_external_access`
//!    是单向开关（详见 [`secure_external_access`]）。不可用就跳过并 `warn`，
//!    安全兜底不能变成功能开关。
//! 4. **行数上限**：无论用户写没写 `LIMIT`，外层永远再包一层 `LIMIT ?1`（`limit + 1`
//!    行用来探测截断，与 [`crate::services::query_exec`] 同一约定），返回值里不会带上
//!    多取的那一行，但会带上 `Truncated` + [`QualityNote::row_limit`]。
//! 5. **超时**：线程 + `InterruptHandle` 打断逻辑与可视化查询**共用同一份实现**
//!    （[`query_exec::run_in_duckdb_worker`]），不复制粘贴。
//!
//! 错误处理与预览一致：两边都**不静默丢行**（预览原来会 `filter_map(|r| r.ok())` 吞掉坏行，
//! 2026-09-22 改成报错）。
//! 这里**不丢**——遇到读不出来的行直接报错。SQL 结果被用户当成事实，少几行比报错危险。

use std::time::{Duration, Instant};

use duckdb::{Connection as Duck, ToSql};

use crate::domain::dataset_field::FieldDtype;
use crate::domain::query_plan::OutputKind;
use crate::domain::query_run::{QualityNote, QueryColumn, QueryData, QueryRun};
use crate::error::AppError;
use crate::services::query_exec::{self, QuerySource};
use crate::services::query_sql::{quote_ident, SourceColumns};
use crate::services::sql_guard;

/// 一个可被 SQL 引用的数据来源：某个 `DatasetVersion` 的 Parquet，注册成视图 `alias`。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SqlSource {
    pub version_id: String,
    /// SQL 里引用的表名（由调用方按顺序给：`v1`、`v2`…），必须匹配 `[A-Za-z0-9_]+`。
    pub alias: String,
    pub source: QuerySource,
}

/// 超时提示（SQL 分析场景下用户能做的调整）。
const TIMEOUT_HINT: &str = "请加上筛选条件或减少返回行数";

/// 用默认超时执行一条手写 SQL。
/// 来源在 SQL 里的表名：`v1`、`v2`…按声明顺序。
///
/// **只在这里定义一次**：执行（`resolve_sql_sources`）与"把可视化配置编译成 SQL"
/// 必须用同一套名字，否则编译出来的 SQL 在 SQL 面跑不起来（曾经就是这样：编译产物写的
/// 是 `FROM read_parquet('…')`，提交给 SQL 执行侧被只读守卫按"访问文件"拒掉）。
pub fn source_alias(index: usize) -> String {
    format!("v{}", index + 1)
}

pub fn execute_sql(sql: &str, sources: &[SqlSource], limit: usize) -> Result<QueryData, AppError> {
    execute_sql_with_timeout(sql, sources, limit, query_exec::DEFAULT_TIMEOUT)
}

/// 执行一条手写 SQL，带自定义超时（测试与特殊场景用）。
///
/// `limit` 是**强制**行数上限，不是 SQL 里那个 `LIMIT` 的默认值。
pub fn execute_sql_with_timeout(
    sql: &str,
    sources: &[SqlSource],
    limit: usize,
    timeout: Duration,
) -> Result<QueryData, AppError> {
    // 静态检查与参数检查都在起线程之前做完：不合法输入不该占用查询线程。
    sql_guard::validate_read_only(sql)
        .map_err(|reasons| AppError::InvalidInput(reasons.join("；")))?;
    validate_sources(sources)?;
    if limit == 0 {
        return Err(AppError::InvalidInput("行数上限必须大于 0".into()));
    }

    let sql_owned = sql.to_string();
    let sources_owned = sources.to_vec();
    query_exec::run_in_duckdb_worker("eidon-sql-analysis", timeout, TIMEOUT_HINT, move |duck| {
        run_sql(duck, &sql_owned, &sources_owned, limit)
    })
}

/// 别名长度上限（UI 输入框同值）。
pub const MAX_ALIAS_LEN: usize = 64;

/// 别名是否可用作 SQL 里的表名。
///
/// 规则放宽过一次：原来只允许 `[A-Za-z0-9_]`，于是"用数据集名当表名"（中文）根本进不来，
/// 用户只能面对 `v1`/`v2` 这种看不出是什么的表名。现在允许中文等非 ASCII 字符，
/// 但**逐字排掉会在 SQL 文本里改变结构或让引用歧义的东西**：空白、控制字符、
/// 引号/反引号、点、逗号、分号、括号、方括号、斜杠、百分号。另外不能以数字开头
/// （`1a` 在 SQL 里不是合法标识符）。
///
/// 防线没有因此变薄：真正的保护是"只有声明过的视图才存在"（查询连接里只有这些视图）
/// 与只读守卫（文本层拒绝文件/网络函数与写操作），别名始终由 [`quote_ident`] 加点双引号。
pub fn is_safe_alias(alias: &str) -> bool {
    let alias = alias.trim();
    if alias.is_empty() || alias.chars().count() > MAX_ALIAS_LEN {
        return false;
    }
    if alias.chars().next().is_some_and(|c| c.is_ascii_digit()) {
        return false;
    }
    alias.chars().all(|c| {
        !c.is_whitespace()
            && !c.is_control()
            && !matches!(
                c,
                '"' | '`' | '\'' | '.' | ',' | ';' | '(' | ')' | '[' | ']' | '\\' | '/' | '%' | '$'
            )
    })
}

/// 别名的默认值：`v1`、`v2`…（旧定义里写的就是这些名字，所以读旧数据不会变义）。
pub fn default_alias(index: usize) -> String {
    format!("v{}", index + 1)
}

/// alias 白名单 + 来源非空 + Parquet 存在。拼 SQL 之前的最后一道输入检查。
fn validate_sources(sources: &[SqlSource]) -> Result<(), AppError> {
    if sources.is_empty() {
        return Err(AppError::InvalidInput(
            "手写 SQL 至少要指定一个数据来源".into(),
        ));
    }
    let mut seen: Vec<String> = Vec::new();
    for source in sources {
        let alias = source.alias.trim();
        if !is_safe_alias(alias) {
            return Err(AppError::InvalidInput(format!(
                "来源别名「{}」不合法：不能用空格、引号、点号、括号、分号等，不能以数字开头，最长 {} 个字",
                source.alias, MAX_ALIAS_LEN
            )));
        }
        if seen.iter().any(|s| s.eq_ignore_ascii_case(alias)) {
            return Err(AppError::InvalidInput(format!("来源别名「{alias}」重复")));
        }
        seen.push(alias.to_string());
        if !source.source.parquet_path.exists() {
            return Err(AppError::NotFound(format!(
                "parquet file not found for version {}",
                source.version_id
            )));
        }
    }
    Ok(())
}

/// 工作线程内：注册来源视图 → 关外部访问（尽力）→ 描列 → 执行 → 标记截断。
fn run_sql(
    duck: &Duck,
    sql: &str,
    sources: &[SqlSource],
    limit: usize,
) -> Result<QueryData, AppError> {
    let started = Instant::now();
    for source in sources {
        register_view(duck, source)?;
    }
    secure_external_access(duck, sources);

    // 用户 SQL 原样作为子查询（只去掉结尾分号）：它自己的 LIMIT/GROUP BY/ORDER BY 全部保留。
    let inner = sql_guard::without_trailing_semicolon(sql);
    let wrapped = format!("SELECT * FROM ({inner}) LIMIT ?1");

    let names = describe_columns(duck, inner)?;
    // 列数取自 DESCRIBE（同一个子查询，形状必然一致）：duckdb-rs 的 `column_count()`
    // 要求语句**已经执行过**，在 `query_map` 之前调用会 panic。
    let col_count = names.len();
    let fetch_limit = i64::try_from(limit.saturating_add(1)).unwrap_or(i64::MAX);

    let mut stmt = duck
        .prepare(&wrapped)
        .map_err(|e| AppError::InvalidInput(format!("SQL 无法执行：{}", brief_duckdb_error(&e))))?;
    let params: [&dyn ToSql; 1] = [&fetch_limit];

    let mut rows: Vec<Vec<serde_json::Value>> = Vec::new();
    {
        let mapped = stmt
            .query_map(params, |row| {
                let mut cells = Vec::with_capacity(col_count);
                for i in 0..col_count {
                    cells.push(crate::services::file_ingest::value_ref_to_json(
                        row.get_ref(i)?,
                    ));
                }
                Ok(cells)
            })
            .map_err(|e| AppError::InvalidInput(format!("SQL 无法执行：{}", brief_duckdb_error(&e))))?;
        // 逐行取，遇到错误就报出来（不静默丢行）。
        for row in mapped {
            rows.push(row.map_err(|e| AppError::Internal(format!("query row: {e}")))?);
        }
    }

    let elapsed_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    let truncated = rows.len() > limit;
    if truncated {
        rows.truncate(limit);
    }
    let row_count = rows.len();
    let (run, quality) = if truncated {
        (
            QueryRun::truncated(row_count, elapsed_ms, limit),
            vec![QualityNote::row_limit(limit)],
        )
    } else {
        (
            QueryRun::succeeded(row_count, elapsed_ms, limit),
            Vec::new(),
        )
    };

    Ok(QueryData {
        // 多来源时以第一个来源为主版本（血缘的完整列表在 `source_version_ids` 里）。
        version_id: sources
            .first()
            .map(|s| s.version_id.clone())
            .unwrap_or_default(),
        columns: columns_of(&names, col_count),
        rows,
        run,
        quality,
    })
}

/// 把一个来源注册成视图：只投影 **visible** 字段，并沿用它与预览相同的名字与类型。
///
/// 为什么不是 `SELECT *`：字段可以被隐藏、被改名（`dataset_fields` 是这层的真相）。
/// `SELECT *` 会让「隐藏的字段照样能查」，还会让改名后的字段两个名字都查不到/查到，
/// 与数据集详情页看到的口径不一致。这里用 `SourceColumns::column_expr`（与 SQL Builder
/// 同一个函数）生成列表达式，包括用户改过 dtype 时的 `TRY_CAST`。
pub(crate) fn register_view(duck: &Duck, source: &SqlSource) -> Result<(), AppError> {
    let parquet_expr = SourceColumns::parquet_expr(&source.source.parquet_path);
    let schema = crate::services::file_ingest::infer_schema(duck, &parquet_expr)?;
    let src = SourceColumns {
        parquet_expr: parquet_expr.clone(),
        names: schema.iter().map(|(n, _, _)| n.clone()).collect(),
        types: schema.iter().map(|(_, t, _)| t.clone()).collect(),
        visible: source.source.visible.clone(),
    };

    let mut projection: Vec<String> = Vec::new();
    for (_, name, _) in &source.source.visible {
        // ordinal 在数据文件里不存在（字段被删）时跳过，和 profile 的「不完整」口径一致。
        if let Some(expr) = src.column_expr(name) {
            projection.push(format!("{expr} AS {}", quote_ident(name)));
        }
    }
    if projection.is_empty() {
        return Err(AppError::InvalidInput(format!(
            "来源「{}」没有可查询的字段",
            source.alias
        )));
    }

    // alias 已过白名单，这里再点双引号：白名单是输入策略，引用是输出防线。
    let ddl = format!(
        "CREATE VIEW {} AS SELECT {} FROM {parquet_expr}",
        quote_ident(&source.alias),
        projection.join(", ")
    );
    duck.execute_batch(&ddl)
        .map_err(|e| AppError::Internal(format!("register source view: {e}")))
}

/// 尽力关掉外部访问（读文件/装扩展/网络），**但先探测它与来源视图是否共存**。
///
/// 为什么不能直接 `SET` 了再说：`enable_external_access` 是**单向开关**。实测（DuckDB 1.x）：
///
/// ```text
/// SET enable_external_access = false   → Ok
/// SELECT * FROM v1                     → Permission Error: … file system operations are
///                                        disabled by configuration
/// SET enable_external_access = true    → Invalid Input Error: Cannot enable external access
///                                        while database is running
/// ```
///
/// 视图是懒求值的：关掉之后，视图底层那个 `read_parquet` 立刻读不到，而主连接上再也打不开
/// ——「先试后撤」在这里根本不成立，用户会连自己导入的数据都查不到。所以在**另一个一次性
/// 连接**上探测：能共存就回主连接关掉（拿到真正的纵深防御），不能共存就跳过并 `warn`，
/// 功能照常。真防线始终是 [`sql_guard`]（文本层拒绝一切文件/网络函数），这一层只是
/// 「能启用就启用」。
fn secure_external_access(duck: &Duck, sources: &[SqlSource]) {
    let Some(first) = sources.first() else {
        return;
    };
    if !lock_keeps_sources_readable(first) {
        tracing::warn!(
            "sql analysis: disabling external access would make the source parquet unreadable, \
             keeping it enabled (the read-only guard remains the primary protection)"
        );
        return;
    }
    match duck.execute_batch("SET enable_external_access = false") {
        Ok(()) => tracing::debug!("sql analysis: external access disabled"),
        Err(e) => tracing::warn!(
            error = %e,
            "sql analysis: cannot disable external access, relying on the read-only guard"
        ),
    }
}

/// 探测连接上的试验：注册来源视图 → 关外部访问 → 还能读一行吗？
///
/// 只用一个来源：文件访问是连接级能力，一个能读就都能读。
fn lock_keeps_sources_readable(source: &SqlSource) -> bool {
    let Ok(probe) = Duck::open_in_memory() else {
        return false;
    };
    // 视图绑定不碰文件，所以顺序和真实流程一致：先建视图，再关，再读。
    if register_view(&probe, source).is_err() {
        return false;
    }
    if probe
        .execute_batch("SET enable_external_access = false")
        .is_err()
    {
        return false;
    }
    read_one_row(&probe, &source.alias).is_ok()
}

/// 真的读一行（`LIMIT 1`）：只有取行才会打开 Parquet 文件，绑视图不碰文件。
fn read_one_row(duck: &Duck, alias: &str) -> Result<(), duckdb::Error> {
    let mut stmt = duck.prepare(&format!("SELECT * FROM {} LIMIT 1", quote_ident(alias)))?;
    let mut rows = stmt.query([])?;
    let _ = rows.next()?;
    Ok(())
}

/// 用 `DESCRIBE (… LIMIT 0)` 拿到结果列名与类型（不读一行数据）。
fn describe_columns(duck: &Duck, inner: &str) -> Result<Vec<(String, FieldDtype)>, AppError> {
    let describe = format!("DESCRIBE (SELECT * FROM ({inner}) LIMIT 0)");
    let mut stmt = duck
        .prepare(&describe)
        .map_err(|e| AppError::InvalidInput(format!("SQL 无法执行：{}", brief_duckdb_error(&e))))?;
    let mut out: Vec<(String, FieldDtype)> = Vec::new();
    let rows = stmt
        .query_map([], |row| {
            let name: String = row.get(0)?;
            let dtype: String = row.get(1)?;
            Ok((name, dtype))
        })
        .map_err(|e| AppError::InvalidInput(format!("SQL 无法执行：{}", brief_duckdb_error(&e))))?;
    for row in rows {
        let (name, duckdb_type) =
            row.map_err(|e| AppError::Internal(format!("describe row: {e}")))?;
        out.push((name, crate::services::file_ingest::dtype_of(&duckdb_type)));
    }
    Ok(out)
}

/// 结果列 = `DESCRIBE` 的名字/类型 + 统一的 [`OutputKind::Dimension`]。
///
/// 为什么全是 Dimension：SQL 结果没有「维度/指标」的静态语义——`SUM(x)` 之下、
/// `GROUP BY` 之外都可能出现任意表达式，硬猜会把「图上这一列能不能当分类轴」判错。
/// 沿用 `Dimension`（= "这是一列原样数据"）比编一个错的指标语义安全；真正需要区分
/// 的图表编码留到用户显式选择时再判断。
fn columns_of(names: &[(String, FieldDtype)], col_count: usize) -> Vec<QueryColumn> {
    (0..col_count)
        .map(|i| match names.get(i) {
            Some((name, dtype)) => QueryColumn {
                name: name.clone(),
                dtype: dtype.as_str().to_string(),
                kind: OutputKind::Dimension,
            },
            // 理论上不会发生（同一个子查询）；真发生时也不静默丢列。
            None => QueryColumn {
                name: format!("column{i}"),
                dtype: FieldDtype::Unknown.as_str().to_string(),
                kind: OutputKind::Dimension,
            },
        })
        .collect()
}

/// 引擎错误 → 面向用户的短消息。
///
/// 两条规矩：
/// 1. **不回显用户 SQL**。DuckDB 的 Parser/Binder 错误会在 `LINE n:` 后面把出错的那段
///    SQL 抄一遍，日志/错误里不该出现用户的 SQL 正文 —— 整行丢掉，只留诊断本身。
/// 2. 即便如此也统一截断到 200 字符以内（引擎消息可能很长，也可能带路径）。
fn brief_duckdb_error(err: &dyn std::fmt::Display) -> String {
    let text = err.to_string();
    let mut kept: Vec<&str> = Vec::new();
    let mut skip_caret = false;
    for line in text.lines() {
        let trimmed = line.trim();
        // `LINE 1: SELECT …` 之后常常还有一行 `^` 指位。
        if trimmed.starts_with("LINE ") && trimmed.contains(':') {
            skip_caret = true;
            continue;
        }
        if skip_caret && trimmed.starts_with('^') {
            continue;
        }
        skip_caret = false;
        kept.push(line);
    }
    let cleaned = kept.join(" ");
    let cleaned = cleaned.trim();
    if cleaned.chars().count() <= 200 {
        return cleaned.to_string();
    }
    let cut: String = cleaned.chars().take(200).collect();
    format!("{cut}…")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::import_config::ImportConfig;
    use crate::services::table_ingest::{import_table, TableSource};
    use std::io::Write;
    use std::path::Path;

    /// 导入一份 CSV 并把它包装成一个 `SqlSource`（alias 由调用方给）。
    fn source_of(dir: &Path, version_id: &str, alias: &str, csv: &[u8]) -> SqlSource {
        let mut f = tempfile::NamedTempFile::with_suffix(".csv").unwrap();
        f.write_all(csv).unwrap();
        let result = import_table(
            &TableSource::File(f.path().to_path_buf()),
            &ImportConfig::default(),
            version_id,
            dir,
            |_, _, _| {},
            || false,
        )
        .unwrap();
        SqlSource {
            version_id: version_id.to_string(),
            alias: alias.to_string(),
            source: QuerySource {
                parquet_path: dir.join(format!("data_{version_id}.parquet")),
                visible: result
                    .fields
                    .iter()
                    .map(|fd| (fd.ordinal, fd.name.clone(), fd.dtype.clone()))
                    .collect(),
            },
        }
    }

    /// 单来源：站点 / 分类 / 金额 / 数量。
    fn fixture() -> (Vec<SqlSource>, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let v1 = source_of(
            dir.path(),
            "v1",
            "v1",
            b"site,cat,gmv,cnt\n\
              APP,A,10.5,1\n\
              APP,B,20.0,2\n\
              WEB,A,30.0,1\n\
              WEB,A,40.0,4\n\
              H5,C,50.0,1\n",
        );
        (vec![v1], dir)
    }

    /// 双来源：v1(site,gmv) + v2(site,city)，用来验证多来源（join）可用。
    fn two_sources_fixture() -> (Vec<SqlSource>, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let v1 = source_of(dir.path(), "v1", "v1", b"site,gmv\nAPP,10\nWEB,20\nH5,30\n");
        let v2 = source_of(
            dir.path(),
            "v2",
            "v2",
            b"site,city\nAPP,\xE5\x8C\x97\xE4\xBA\xAC\nWEB,\xE4\xB8\x8A\xE6\xB5\xB7\n",
        );
        (vec![v1, v2], dir)
    }

    fn run(sql: &str, sources: &[SqlSource], limit: usize) -> QueryData {
        execute_sql(sql, sources, limit).expect("query should succeed")
    }

    fn cell<'a>(data: &'a QueryData, row: usize, col: &str) -> &'a serde_json::Value {
        let idx = data
            .columns
            .iter()
            .position(|c| c.name == col)
            .unwrap_or_else(|| panic!("no column {col} in {:?}", data.columns));
        &data.rows[row][idx]
    }

    #[test]
    fn runs_a_simple_select_over_a_registered_view() {
        let (sources, _d) = fixture();
        let data = run(
            "SELECT site, gmv FROM v1 WHERE gmv > 20 ORDER BY site",
            &sources,
            100,
        );
        assert_eq!(data.version_id, "v1");
        assert_eq!(
            data.columns
                .iter()
                .map(|c| (c.name.as_str(), c.dtype.as_str()))
                .collect::<Vec<_>>(),
            vec![("site", "string"), ("gmv", "decimal")]
        );
        // SQL 结果没有维度/指标语义：统一按 Dimension 标（见 columns_of 的说明）。
        assert!(data.columns.iter().all(|c| c.kind == OutputKind::Dimension));
        // gmv > 20 只剩 WEB 30/40 与 H5 50；按站点升序 → H5、WEB、WEB。
        assert_eq!(data.rows.len(), 3);
        assert_eq!(cell(&data, 0, "site"), &serde_json::json!("H5"));
        assert_eq!(cell(&data, 0, "gmv"), &serde_json::json!("50.0"));
        assert_eq!(cell(&data, 1, "site"), &serde_json::json!("WEB"));
        assert_eq!(
            data.run.status,
            crate::domain::query_run::QueryStatus::Succeeded
        );
        assert!(!data.is_partial());
    }

    #[test]
    fn runs_an_aggregate_with_the_users_own_group_by_and_order_by() {
        let (sources, _d) = fixture();
        let data = run(
            "SELECT site, SUM(gmv) AS total FROM v1 GROUP BY site ORDER BY total DESC",
            &sources,
            100,
        );
        assert_eq!(data.rows.len(), 3);
        assert_eq!(cell(&data, 0, "site"), &serde_json::json!("WEB"));
        assert_eq!(cell(&data, 0, "total"), &serde_json::json!("70.0"));
        assert_eq!(cell(&data, 2, "site"), &serde_json::json!("APP"));
    }

    #[test]
    fn joins_two_versions() {
        let (sources, _d) = two_sources_fixture();
        let data = run(
            "SELECT a.site AS site, b.city AS city, a.gmv AS gmv \
             FROM v1 a JOIN v2 b ON a.site = b.site ORDER BY gmv DESC",
            &sources,
            100,
        );
        assert_eq!(data.version_id, "v1", "多来源时以第一个来源为主版本");
        assert_eq!(data.rows.len(), 2);
        assert_eq!(cell(&data, 0, "city"), &serde_json::json!("上海"));
        assert_eq!(cell(&data, 1, "city"), &serde_json::json!("北京"));
    }

    #[test]
    fn marks_the_result_when_it_hits_the_forced_row_limit() {
        let (sources, _d) = fixture();
        // 用户没写 LIMIT：外层仍然只取 2 行，并标成截断。
        let data = run(
            "SELECT site, SUM(gmv) AS total FROM v1 GROUP BY site",
            &sources,
            2,
        );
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

        // 用户的 LIMIT 比上限大也一样（外层包一层，不可能突破）。
        let data = run("SELECT site FROM v1 LIMIT 999", &sources, 2);
        assert_eq!(data.rows.len(), 2);
        assert!(data.is_partial());

        // 正好等于上限不算截断（多取一行确认没有更多）。
        let data = run(
            "SELECT site, SUM(gmv) AS total FROM v1 GROUP BY site",
            &sources,
            3,
        );
        assert_eq!(data.rows.len(), 3);
        assert!(!data.is_partial());
    }

    #[test]
    fn timeout_interrupts_the_query_and_reports_a_structured_error() {
        let (sources, _d) = fixture();
        let err = execute_sql_with_timeout("SELECT site FROM v1", &sources, 100, Duration::ZERO)
            .unwrap_err();
        assert!(matches!(err, AppError::Timeout(_)), "got {err:?}");
        assert!(err.to_string().contains("查询超过"));
    }

    #[test]
    fn unknown_table_is_a_user_facing_error() {
        let (sources, _d) = fixture();
        let err = execute_sql("SELECT * FROM v9", &sources, 10).unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)), "got {err:?}");
        assert!(err.to_string().contains("v9"), "{err}");
    }

    #[test]
    fn referencing_a_file_directly_is_rejected_by_the_guard() {
        let (sources, _d) = fixture();
        let err =
            execute_sql("SELECT * FROM read_parquet('/etc/passwd')", &sources, 10).unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)), "got {err:?}");
        assert!(err.to_string().contains("不允许访问文件或网络"), "{err}");
    }

    #[test]
    fn write_statements_never_reach_the_engine() {
        let (sources, _d) = fixture();
        for sql in ["DROP TABLE v1", "DELETE FROM v1"] {
            let err = execute_sql(sql, &sources, 10).unwrap_err();
            assert!(matches!(err, AppError::InvalidInput(_)), "{sql}: {err:?}");
        }
        // 表还在（连引擎都没碰过）。
        let data = run("SELECT COUNT(*) AS n FROM v1", &sources, 10);
        assert_eq!(cell(&data, 0, "n"), &serde_json::json!(5));
    }

    #[test]
    fn views_expose_the_visible_column_names() {
        let (mut sources, _d) = fixture();
        // 模拟「字段改名 + 隐藏」：ordinal 0 对外叫「站点」，ordinal 3 隐藏。
        sources[0].source.visible = vec![
            (0, "站点".to_string(), FieldDtype::String),
            (2, "gmv".to_string(), FieldDtype::Decimal),
        ];
        let data = run(
            "SELECT \"站点\", gmv FROM v1 ORDER BY gmv DESC",
            &sources,
            10,
        );
        assert_eq!(data.rows.len(), 5);
        assert_eq!(cell(&data, 0, "站点"), &serde_json::json!("H5"));

        // 隐藏/原始列名不可查：视图里根本没有这两列。
        let err = execute_sql("SELECT cat FROM v1", &sources, 10).unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)), "got {err:?}");
    }

    /// 别名可以用数据集名（中文）：`SELECT "站点" FROM "订单明细"` 直接可跑。
    #[test]
    fn a_cjk_alias_works_as_a_table_name() {
        let dir = tempfile::tempdir().unwrap();
        let mut source = source_of(dir.path(), "v1", "订单明细", b"site,gmv\nAPP,10\nWEB,20\n");
        source.alias = "订单明细".into();
        let data = execute_sql(
            "SELECT \"site\" AS \"站点\", \"gmv\" AS \"金额\" FROM \"订单明细\" ORDER BY \"金额\" DESC",
            &[source],
            10,
        )
        .unwrap();
        assert_eq!(data.rows.len(), 2);
        assert_eq!(cell(&data, 0, "站点"), &serde_json::json!("WEB"));
        assert_eq!(data.columns[0].name, "站点");
    }

    #[test]
    fn aliases_must_be_safe_identifiers() {
        let (mut sources, _d) = fixture();
        for bad in [
            "",
            "v 1",
            "v1; DROP TABLE t",
            "v1\"",
            "1v",
            "v1)",
            "a.b",
            "a,b",
            "a/b",
            &"x".repeat(MAX_ALIAS_LEN + 1),
        ] {
            sources[0].alias = bad.to_string();
            let err = execute_sql("SELECT 1", &sources, 10).unwrap_err();
            assert!(
                matches!(err, AppError::InvalidInput(_)),
                "别名 {bad:?} 应当被拒绝，实际 {err:?}"
            );
        }

        // 重复别名同样拒绝（否则第二个视图会静默覆盖第一个）。
        sources[0].alias = "v1".into();
        let dup = vec![sources[0].clone(), sources[0].clone()];
        let err = execute_sql("SELECT 1", &dup, 10).unwrap_err();
        assert!(err.to_string().contains("重复"), "{err}");
    }

    #[test]
    fn missing_parquet_and_empty_sources_are_reported() {
        let (mut sources, _d) = fixture();
        assert!(matches!(
            execute_sql("SELECT 1", &[], 10).unwrap_err(),
            AppError::InvalidInput(_)
        ));
        sources[0].source.parquet_path = std::path::PathBuf::from("/nonexistent/data.parquet");
        assert!(matches!(
            execute_sql("SELECT 1", &sources, 10).unwrap_err(),
            AppError::NotFound(_)
        ));
    }

    #[test]
    fn zero_limit_is_rejected() {
        let (sources, _d) = fixture();
        assert!(matches!(
            execute_sql("SELECT 1", &sources, 0).unwrap_err(),
            AppError::InvalidInput(_)
        ));
    }

    #[test]
    fn engine_messages_never_echo_the_user_sql() {
        // DuckDB 的 Parser Error 会在 `LINE n:` 后面把出错的那一行 SQL 抄一遍。
        let msg = "Parser Error: syntax error at or near \"FROM\"\n\nLINE 1: SELECT FROM v1 WHERE secret_col = 's3cret'\n               ^";
        let cleaned = brief_duckdb_error(&msg);
        assert!(cleaned.contains("syntax error"), "{cleaned}");
        assert!(!cleaned.contains("LINE 1"), "不该回显 SQL 行：{cleaned}");
        assert!(!cleaned.contains("s3cret"), "不该回显取值：{cleaned}");
    }

    #[test]
    fn long_engine_messages_are_truncated() {
        let long = "x".repeat(500);
        let short = brief_duckdb_error(&long);
        assert!(short.chars().count() <= 201, "{}", short.chars().count());
        assert!(short.ends_with('…'));
        assert_eq!(brief_duckdb_error(&"短消息"), "短消息");
    }
}
