//! 模型定义的校验与编译（§4A G1/G2 的定义侧）。
//!
//! 这一层回答两个问题，**都不执行查询**：
//! 1. 这份定义**说得通吗**（[`validate`]）——名字、种类、来源、SQL 只读；
//! 2. 这份定义**会跑成什么 SQL**（[`compile`]）——可视化配置复用 P5 的校验器 + SQL Builder
//!    编译成 SQL；手写 SQL 只做只读校验后原样使用。
//!
//! 为什么校验和编译都要在这一层做，而不是在命令里：命令层只做 DTO → 领域对象的搬运，
//! 校验规则必须能脱离 Tauri 单测（"存下来的定义永远合法"这条保证就是靠这些测试守的）。
//!
//! 第三件事是**物化**（[`materialize`]）：把编译好的 SELECT 写成 parquet，作为这个数据集
//! 的新版本产物。它跑在独立的 DuckDB 线程里，带真实的超时与取消打断。
//!
//! 边界（与 §4A「非目标」一致）：**不接受任意 SQL**——手写 SQL 也要过
//! [`sql_guard::validate_read_only`]（单条 SELECT、不许文件/网络、不许写操作），
//! 且表名只能是定义里声明的那些版本（由 `sql_analysis` 注册成 `v1`/`v2`… 视图）。

use std::path::Path;
use std::time::Duration;

use duckdb::Connection as Duck;

use crate::domain::dataset_field::{CreateDatasetField, FieldDtype};
use crate::domain::model::{
    FieldDisplayConfig, Model, ModelDefinition, ModelKind, ModelOutputField, SaveModel,
};
use crate::error::AppError;
use crate::repo::model::{ModelRepository, SqliteModelRepo};
use crate::services::sql_analysis::{self, SqlSource};
use crate::services::{file_ingest, query_exec, sql_guard};

/// 模型名长度上限（UI 输入框同值）。
pub const MAX_MODEL_NAME: usize = 80;

/// 校验一份待保存的模型定义。返回规范化后的输入（名字去空白）。
pub fn validate(input: &SaveModel) -> Result<SaveModel, AppError> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err(AppError::InvalidInput("模型需要一个名字".into()));
    }
    if name.chars().count() > MAX_MODEL_NAME {
        return Err(AppError::InvalidInput(format!(
            "模型名最多 {MAX_MODEL_NAME} 个字"
        )));
    }
    if input.dataset_id.trim().is_empty() {
        return Err(AppError::InvalidInput("模型必须挂在某个数据集上".into()));
    }

    // 来源版本：两种作者形态都需要——SQL 靠它注册可引用的表，可视化配置靠它定位字段。
    if input.source_version_ids.is_empty() {
        return Err(AppError::InvalidInput(
            "模型至少要声明一个来源版本（加工的数据从哪来）".into(),
        ));
    }
    if input.source_version_ids.iter().any(|v| v.trim().is_empty()) {
        return Err(AppError::InvalidInput("来源版本不能为空".into()));
    }
    let mut seen = std::collections::HashSet::new();
    if let Some(dup) = input
        .source_version_ids
        .iter()
        .find(|v| !seen.insert(v.as_str()))
    {
        return Err(AppError::InvalidInput(format!(
            "同一个版本被声明了两次：{dup}（表名会撞车）"
        )));
    }

    // 别名：要么不填（用默认 v1、v2…），要么与来源版本一一对应。
    // 必须落库校验——别名是 SQL 里的表名，错一个字符就是"表不存在"，而且用户看不出是别名写错了。
    let aliases: Vec<String> = if input.source_aliases.is_empty() {
        Vec::new()
    } else {
        if input.source_aliases.len() != input.source_version_ids.len() {
            return Err(AppError::InvalidInput(format!(
                "来源别名有 {} 个、来源版本有 {} 个：必须一一对应",
                input.source_aliases.len(),
                input.source_version_ids.len()
            )));
        }
        let mut trimmed: Vec<String> = Vec::with_capacity(input.source_aliases.len());
        for alias in &input.source_aliases {
            let alias = alias.trim();
            if !crate::services::sql_analysis::is_safe_alias(alias) {
                return Err(AppError::InvalidInput(format!(
                    "来源别名「{alias}」不合法：不能用空格、引号、点号、括号、分号等，\
                     不能以数字开头，最长 {} 个字",
                    crate::services::sql_analysis::MAX_ALIAS_LEN
                )));
            }
            if trimmed
                .iter()
                .any(|a: &String| a.eq_ignore_ascii_case(alias))
            {
                return Err(AppError::InvalidInput(format!("来源别名「{alias}」重复")));
            }
            trimmed.push(alias.to_string());
        }
        trimmed
    };

    match input.definition.kind {
        ModelKind::Sql => {
            let sql = input
                .definition
                .sql_text()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| AppError::InvalidInput("SQL 模型缺少 SQL 正文".into()))?;
            sql_guard::validate_read_only(sql)
                .map_err(|reasons| AppError::InvalidInput(reasons.join("；")))?;
            // 输出字段投影（Stage 2）：改名/隐藏列。没配就是原样执行。
            if let Some(output) = input.definition.output_fields() {
                crate::services::model_output::validate_output(output)?;
            }
        }
        ModelKind::Query => {
            // 可视化模型的输出列由 QueryPlan 决定，再叠一层投影会让"看到的就是跑出来的"
            // 这条不成立，所以直接拒绝，而不是默默忽略。
            if input.definition.output_fields().is_some() {
                return Err(AppError::InvalidInput(
                    "可视化模型的输出字段由配置决定，不支持再单独设置输出字段投影".into(),
                ));
            }
            let plan = input
                .definition
                .plan
                .as_ref()
                .ok_or_else(|| AppError::InvalidInput("可视化模型缺少配置".into()))?;
            if plan.version_id.trim().is_empty() {
                return Err(AppError::InvalidInput("可视化模型缺少版本".into()));
            }
            // 可视化模型目前是单来源：多表 join 走 SQL 作者面（G2 的两条入口）。
            if input.source_version_ids.len() != 1 || input.source_version_ids[0] != plan.version_id
            {
                return Err(AppError::InvalidInput(
                    "可视化模型的来源版本必须与配置里的版本一致（多表加工请用 SQL 作者面）".into(),
                ));
            }
            if plan.dimensions.is_empty() && plan.measures.is_empty() {
                return Err(AppError::InvalidInput(
                    "配置里至少要有一个维度或一个指标".into(),
                ));
            }
        }
    }

    Ok(SaveModel {
        id: input.id.clone(),
        dataset_id: input.dataset_id.trim().to_string(),
        name: name.to_string(),
        definition: input.definition.clone(),
        source_version_ids: input.source_version_ids.clone(),
        source_aliases: aliases,
    })
}

/// 手写 SQL 模型：校验后**原样**返回 SQL（决定版式的是用户，不是我们）。
///
/// 表名不由这里生成：调用方按 `source_version_ids` 的顺序注册视图 `v1`/`v2`…
/// （[`crate::services::sql_analysis::source_alias`]），两边共用同一个约定。
///
/// 返回值是**会被执行的 SQL 正文，绝不要写进日志**。
pub fn compile_sql_model(definition: &ModelDefinition) -> Result<String, AppError> {
    let sql = definition
        .sql_text()
        .ok_or_else(|| AppError::InvalidInput("这不是一个 SQL 模型".into()))?;
    sql_guard::validate_read_only(sql)
        .map_err(|reasons| AppError::InvalidInput(reasons.join("；")))?;
    // 有输出字段投影就套一层（改名/隐藏列）；没有就原样执行——一个字符都不加。
    match definition.output_fields() {
        Some(output) => crate::services::model_output::compile_projection(sql, output),
        None => Ok(sql.to_string()),
    }
}

/// 复合（派生）数据集的请求：命名 + 定义 + 来源。
#[derive(Debug, Clone)]
pub struct CompositeRequest {
    /// 新数据集的名字（也是定义名的默认值）。
    pub name: String,
    /// 定义名（缺省用数据集名）。
    pub model_name: Option<String>,
    /// 加工 SQL（单条只读 SELECT）。
    pub sql: String,
    /// 来源版本（顺序 = SQL 里表名的顺序）。
    pub source_version_ids: Vec<String>,
    /// SQL 里要用的表名（空 = 默认 `v1`、`v2`…）。
    pub source_aliases: Vec<String>,
    /// 输出字段投影（改名/隐藏列；`None` = 不投影）。
    pub output: Option<Vec<crate::domain::model::ModelOutputField>>,
}

/// 建一个**复合数据集**：一个 `derived` 数据集 + 它的定义（模型）。
///
/// 这是 §4A 里"从多个数据集复合成新数据集"的落地点，关键判断是——
/// **复合的产物就是一份普通数据集**，不是新物种：它由 `derived` 这个来源类型标出身份，
/// 其余一切（版本、刷新、血缘、被项目引用、被分析、上页面）都复用现成机制。
///
/// 结构上很省：不是"数据集 + 一张关系表"，而是**一个数据集 + 一条 model**
/// （`models.dataset_id` = 这份派生数据集，语义与单源加工完全一致：定义产出它自己的新版本）。
///
/// 失败不留半成品：先校验（名字/来源/只读 SQL），再建数据集，再存定义；存定义失败就
/// 把刚建的数据集撤掉。半成品比报错更糟——用户会看到一份永远没有版本的空数据集，
/// 却不知道它从哪来。
pub fn create_composite(
    conn: &rusqlite::Connection,
    datasets_dir: &std::path::Path,
    req: &CompositeRequest,
) -> Result<(crate::domain::dataset::Dataset, Model), AppError> {
    use crate::domain::dataset::{CreateDataset, SourceKind};
    use crate::services::dataset::DatasetService;

    let name = req.name.trim();
    if name.is_empty() {
        return Err(AppError::InvalidInput("复合数据集需要一个名字".into()));
    }
    if req.source_version_ids.is_empty() {
        return Err(AppError::InvalidInput(
            "至少要选一个数据来源（复合数据集的数据是从已有数据算出来的）".into(),
        ));
    }
    // 先校验定义（只读守卫 + 来源非空/去重），再动数据库。
    let model_name = req
        .model_name
        .clone()
        .unwrap_or_else(|| name.to_string())
        .trim()
        .to_string();
    validate(&SaveModel {
        id: None,
        // dataset_id 是"产物落在哪"，此刻还不知道；先借用来源里第一个占位，
        // 真正的校验在下面用真实 id 再做一次。
        dataset_id: req.source_version_ids[0].clone(),
        name: model_name.clone(),
        definition: ModelDefinition::sql_with_output(req.sql.clone(), req.output.clone()),
        source_version_ids: req.source_version_ids.clone(),
        source_aliases: req.source_aliases.clone(),
    })?;

    let service = DatasetService::new(conn, datasets_dir);
    let dataset = service.create_dataset(CreateDataset {
        name: name.to_string(),
        source_kind: SourceKind::Derived,
    })?;

    let saved = SqliteModelRepo(conn).save(&SaveModel {
        id: None,
        dataset_id: dataset.id.clone(),
        name: model_name,
        definition: ModelDefinition::sql_with_output(req.sql.clone(), req.output.clone()),
        source_version_ids: req.source_version_ids.clone(),
        source_aliases: req.source_aliases.clone(),
    });
    let model = match saved {
        Ok(m) => m,
        Err(e) => {
            // 撤掉刚建的数据集：不留一份没有定义、也没有版本的空壳。
            if let Err(cleanup) = service.delete_dataset_without_versions(&dataset.id) {
                tracing::error!(
                    error = %cleanup,
                    dataset = %dataset.id,
                    "failed to clean up a half-created composite dataset"
                );
            }
            return Err(e);
        }
    };

    // 这里不做"环检测"：版本是不可变的、每次运行**追加**新版本，所以
    // 「A 的新版本 ← B 的版本（← A 的旧版本）」在版本层面永远是 DAG，结构上不可能成环。
    // 数据集层面可能出现"互相刷新"的循环，但那只有在 G4 做级联自动重跑时才会变成
    // 失控级联——那是 G4 必须处理的策略问题，不是今天构造上的正确性问题。
    Ok((dataset, model))
}

/// 物化超时。
///
/// 比分析的 30 秒宽：加工是"跑一次落成数据"，不是"点一下看一屏结果"，允许它慢一些；
/// 但仍然必须有上限——没有上限的长查询会把连接和线程永远占住。
pub const MATERIALIZE_TIMEOUT: Duration = Duration::from_secs(120);

/// 产物的一列（写 `dataset_fields` 用）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModelOutputColumn {
    pub name: String,
    pub dtype: FieldDtype,
    pub nullable: bool,
}

/// 一次物化的结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MaterializedModel {
    pub row_count: i64,
    pub columns: Vec<ModelOutputColumn>,
}

/// 把一段已经编译好的 SELECT 物化成 `out` 指向的 parquet 文件。
///
/// 与手写 SQL 执行（`sql_analysis::execute_sql`）的两点不同，都是刻意的：
/// 1. **不关外部访问**。这里必须写产物文件，而 `enable_external_access` 是单向开关
///    （见 `sql_analysis::secure_external_access`）。防线仍然是：只读守卫（文本层拒绝一切
///    文件/网络函数与写操作）+ 表名只能是声明的视图 + 输出路径由后端生成（用户无法指定）。
/// 2. **不静默截断**。行数上限是"看结果"的护栏；把它用在产物上会得到一个静默残缺的数据集。
///    所以这里不套 LIMIT，超出上限由调用方显式失败（见 `commands::model::run_model`）。
pub fn materialize(
    sql: &str,
    sources: &[SqlSource],
    out: &Path,
    timeout: Duration,
    should_cancel: impl Fn() -> bool + Send + Sync + 'static,
) -> Result<MaterializedModel, AppError> {
    if sources.is_empty() {
        return Err(AppError::InvalidInput("物化至少要有一个数据来源".into()));
    }
    // 纵深防御：执行侧再挡一次（命令层已经挡过，但这段 SQL 也可能来自编译产物）。
    sql_guard::validate_read_only(sql)
        .map_err(|reasons| AppError::InvalidInput(reasons.join("；")))?;
    if let Some(parent) = out.parent() {
        std::fs::create_dir_all(parent)?;
    }

    let inner = sql_guard::without_trailing_semicolon(sql).to_string();
    let out_owned = out.to_path_buf();
    let sources = sources.to_vec();

    query_exec::run_in_duckdb_worker_cancellable(
        "eidon-model",
        timeout,
        "请减少加工的数据量或给查询加上筛选条件",
        should_cancel,
        move |duck| {
            for source in &sources {
                sql_analysis::register_view(duck, source)?;
            }
            // 先描列：产物字段表要用它（类型来自 DuckDB 的真实推断，不是猜的）。
            let columns = describe_output(duck, &inner)?;
            // 写临时文件再原子改名（与导入同一条纪律）：半截文件永远不会被当成产物。
            let tmp = tmp_path_for(&out_owned);
            let _ = std::fs::remove_file(&tmp);
            let ddl = format!(
                "COPY ({inner}) TO {} (FORMAT PARQUET)",
                sql_literal(&tmp.to_string_lossy())
            );
            duck.execute_batch(&ddl).map_err(|e| {
                let _ = std::fs::remove_file(&tmp);
                AppError::InvalidInput(format!("加工查询无法执行：{}", brief(&e.to_string())))
            })?;

            let row_count: i64 = duck
                .query_row(
                    &format!(
                        "SELECT COUNT(*) FROM read_parquet({})",
                        sql_literal(&tmp.to_string_lossy())
                    ),
                    [],
                    |r| r.get(0),
                )
                .map_err(|e| {
                    let _ = std::fs::remove_file(&tmp);
                    AppError::Internal(format!("校验产物失败：{e}"))
                })?;
            std::fs::rename(&tmp, &out_owned)?;
            Ok(MaterializedModel { row_count, columns })
        },
    )
}

/// 产物字段：从 `DESCRIBE` 拿列名/类型/可空性，映射到 Eidon 的字段类型。
fn describe_output(duck: &Duck, select_sql: &str) -> Result<Vec<ModelOutputColumn>, AppError> {
    // 描列失败几乎总是**用户的 SQL 有问题**（列名不存在、类型对不上），不是我们的 bug：
    // 所以按 InvalidInput 报一句能看的话，而不是甩一个 internal error 出去。
    let raw = file_ingest::infer_schema(duck, &format!("({select_sql})")).map_err(|e| {
        AppError::InvalidInput(format!("加工查询无法执行：{}", brief(&e.to_string())))
    })?;
    if raw.is_empty() {
        return Err(AppError::InvalidInput(
            "这段加工没有输出任何字段（SELECT 至少要有一列）".into(),
        ));
    }
    Ok(raw
        .into_iter()
        .map(|(name, dtype, nullable)| ModelOutputColumn {
            name,
            dtype: file_ingest::dtype_of(&dtype),
            nullable,
        })
        .collect())
}

/// 产物的字段行（`dataset_fields`）：与导入同一套默认显示配置，再叠上解析出来的显示格式。
///
/// 抽成函数而不是在命令里现拼：导入路径里这段默认值已经抄过一次，模型产物不该是第三份。
///
/// `display` 是**按内层列名**解析好的配置（见 `resolve_display_configs`）；没解析到的列就走
/// dtype 默认（例如日期给 iso、时刻给 time——`with_defaults` 里那套）。
pub fn fields_for_output(
    version_id: &str,
    columns: &[ModelOutputColumn],
    display: &std::collections::HashMap<String, FieldDisplayConfig>,
) -> Vec<CreateDatasetField> {
    columns
        .iter()
        .enumerate()
        .map(|(ordinal, c)| {
            let ordinal = u32::try_from(ordinal).unwrap_or(u32::MAX);
            let mut field = CreateDatasetField::with_defaults(
                version_id,
                ordinal,
                &c.name,
                c.dtype.clone(),
                c.nullable,
            );
            if let Some(cfg) = display.get(&c.name) {
                apply_display(&mut field, cfg);
            }
            field
        })
        .collect()
}

/// 把一份显示配置写进字段行。
///
/// 这里有一道**一致性守卫**：数值格式（千分位/百分比/科学计数）只对数值列有意义——不是数值列
/// 却存着一个百分比格式，等于存了一份渲染时不生效的配置（导入路径上就出现过 `string + percent`
/// 这种脏组合，`displayCellValue` 只对数值类型应用格式）。所以不适用时把格式退回 `plain`。
fn apply_display(field: &mut CreateDatasetField, cfg: &FieldDisplayConfig) {
    let numeric = field.dtype.is_numeric();
    // 非数值列一律退回 `plain`。
    // 原来这里还有一条 `else if matches!(cfg.display_format, "plain") => clone()` 的分支，
    // 与"数值列"那条**完全等价**（`"plain".clone()` 就是 `plain`）—— 中间那条是死分支
    // （clippy：`this if has identical blocks`），删掉不影响行为。
    field.display_format = if numeric {
        cfg.display_format.clone()
    } else {
        "plain".to_string()
    };
    field.display_decimals = cfg.display_decimals;
    field.display_thousands = numeric && cfg.display_thousands;
    field.null_display = cfg.null_display.clone();
    field.display_align = cfg.display_align.clone();
    field.display_valign = cfg.display_valign.clone();
    field.display_max_len = cfg.display_max_len;
    field.display_prefix = cfg.display_prefix.clone();
    field.display_suffix = cfg.display_suffix.clone();
    field.display_wrap = cfg.display_wrap;
    field.display_unit = cfg.display_unit.clone();
    field.display_negative = cfg.display_negative.clone();
    field.display_date_format = cfg.display_date_format.clone();
    field.display_boolean_style = cfg.display_boolean_style.clone();
    field.display_boolean_true = cfg.display_boolean_true.clone();
    field.display_boolean_false = cfg.display_boolean_false.clone();
    field.display_as_text = cfg.display_as_text;
}

/// 解析每一列该用哪份显示配置（**按内层 SQL 列名**）。
///
/// 口径（与用户对齐过的）：**用户配的 > 继承来源列 > dtype 默认**。
/// - 用户配的：定义里 `output[i].display`（第二步 FormatEditor 改过的那一列）；
/// - 继承来源列：这一列如果是**一对一**来自某个来源列（`scan_origins` 的血缘扫描认得出来），
///   就把那份数据里那一列已经落库的显示格式搬过来——复合的数据本来就是从那儿算出来的，
///   继承它的格式比"从算完的样本猜"更对；
/// - 都没有：不放进 map，交给 `with_defaults`（date→iso、time→time、timestamp→datetime）。
///
/// 算出来的列（表达式 / 聚合）没有一对一的血缘，所以自然落到 dtype 默认。
pub fn resolve_display_configs(
    conn: &rusqlite::Connection,
    sql: &str,
    aliases: &[String],
    source_version_ids: &[String],
    output: Option<&[ModelOutputField]>,
) -> Result<std::collections::HashMap<String, FieldDisplayConfig>, AppError> {
    use crate::repo::dataset_field::{DatasetFieldRepository, SqliteDatasetFieldRepo};

    let mut out: std::collections::HashMap<String, FieldDisplayConfig> =
        std::collections::HashMap::new();
    // ① 用户配过的先占位（它就是最高优先级）
    for field in output.unwrap_or(&[]) {
        if let Some(cfg) = &field.display {
            out.insert(field.source.clone(), cfg.clone());
        }
    }

    // ② 剩下的按血缘继承
    let origins = crate::services::model_output::scan_origins(sql, aliases);
    let mut cache: std::collections::HashMap<String, Vec<crate::domain::dataset_field::DatasetField>> =
        std::collections::HashMap::new();
    for item in origins {
        if out.contains_key(&item.name) {
            continue;
        }
        let Some(origin) = item.origin else { continue };
        // 别名 → 版本：两个数组按下标一一对应（与 `source_alias` 同一套约定）
        let Some(idx) = aliases
            .iter()
            .position(|a| a.eq_ignore_ascii_case(&origin.alias))
        else {
            continue;
        };
        let Some(version_id) = source_version_ids.get(idx) else {
            continue;
        };
        let fields = match cache.get(version_id) {
            Some(f) => f,
            None => {
                // 读不到来源字段不该让加工失败：只是少一层继承，退回 dtype 默认。
                let list = SqliteDatasetFieldRepo(conn)
                    .list_for_version(version_id)
                    .unwrap_or_default();
                cache.insert(version_id.clone(), list);
                &cache[version_id]
            }
        };
        if let Some(src) = fields.iter().find(|f| f.name == origin.column) {
            out.insert(item.name.clone(), FieldDisplayConfig::from(src));
        }
    }
    Ok(out)
}

/// 临时产物路径：与最终文件同目录（同分区才能原子 rename）。
fn tmp_path_for(final_path: &Path) -> std::path::PathBuf {
    let mut name = final_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "model.parquet".to_string());
    name.push_str(".tmp");
    final_path.with_file_name(name)
}

/// 单引号字符串字面量（反斜杠统一成 `/`，Windows 路径也能被 DuckDB 认）。
fn sql_literal(s: &str) -> String {
    format!("'{}'", s.replace('\\', "/").replace('\'', "''"))
}

/// 把底层错误压成一句能给用户看的话（不回显整条 SQL）。
/// 取首行、截到 200 字（普通错误信息）。
///
/// ⚠️ 与 `sql_analysis::brief_duckdb_error` **不是同一个东西**，别合并：那个专门清洗
/// DuckDB 报错里的 `LINE n:` 与 `^` 指示行，输入类型也不同（`&dyn Display`）。
/// 2026-10-14 code review 之前两边都叫 `brief` —— 同名不同行为比重复更危险。
fn brief(message: &str) -> String {
    let first = message.lines().next().unwrap_or("").trim();
    if first.chars().count() <= 200 {
        return first.to_string();
    }
    let cut: String = first.chars().take(200).collect();
    format!("{cut}…")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::query_plan::QueryPlan;
    use crate::services::sql_analysis::source_alias;

    fn base_input(definition: ModelDefinition) -> SaveModel {
        SaveModel {
            id: None,
            dataset_id: "d1".into(),
            name: "  订单清洗  ".into(),
            definition,
            source_version_ids: vec!["v1".into()],
            source_aliases: Vec::new(),
        }
    }

    // ── 物化（真跑 DuckDB，产物落到临时目录）───────────────────────────────

    use crate::services::query_exec::QuerySource;
    use crate::services::table_ingest::{import_table, TableSource};
    use std::io::Write;
    use std::path::Path;
    use std::time::Duration;

    fn source_of(dir: &Path, version_id: &str, alias: &str, csv: &[u8]) -> SqlSource {
        let mut f = tempfile::NamedTempFile::with_suffix(".csv").unwrap();
        f.write_all(csv).unwrap();
        let result = import_table(
            &TableSource::File(f.path().to_path_buf()),
            &crate::domain::import_config::ImportConfig::default(),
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

    /// 两个来源：v1(site,gmv) + v2(site,city)，用来验证"多表 join 落成产物"。
    fn join_fixture() -> (Vec<SqlSource>, tempfile::TempDir) {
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

    #[test]
    fn output_projection_renames_and_drops_columns_in_the_real_product() {
        // Stage 2 的验收：改名 + 隐藏列都要**落到真的产物里**，不是只在界面上好看。
        let (sources, dir) = join_fixture();
        let out = dir.path().join("out/data_v9.parquet");
        let inner =
            "SELECT a.\"site\" AS \"站点\", b.\"city\" AS \"城市\", a.\"gmv\" AS \"临时金额\" \
                     FROM v1 a JOIN v2 b ON a.\"site\" = b.\"site\"";
        let definition = ModelDefinition::sql_with_output(
            inner,
            Some(vec![
                ModelOutputField {
                    source: "站点".into(),
                    name: "站点名称".into(),
                    visible: true,
    display: None,
    },
                ModelOutputField {
                    source: "城市".into(),
                    name: "城市".into(),
                    visible: true,
    display: None,
    },
                ModelOutputField {
                    source: "临时金额".into(),
                    name: "临时金额".into(),
                    visible: false, // 中间过程的辅助列：不进产物
    display: None,
    },
            ]),
        );

        let compiled = compile_sql_model(&definition).unwrap();
        // 包装是一层投影，用户的 SQL 原样在里面。
        assert!(compiled.starts_with("SELECT \"站点\" AS \"站点名称\""));
        assert!(compiled.contains(inner));
        // 隐藏的列只从**投影列表**里消失；用户的 SQL 正文原样保留（那是他的资产）。
        let projection = compiled.split(" FROM (").next().unwrap();
        assert!(
            !projection.contains("临时金额"),
            "投影里不该有隐藏列：{projection}"
        );
        assert!(compiled.contains("a.\"gmv\" AS \"临时金额\""));

        let got =
            materialize(&compiled, &sources, &out, Duration::from_secs(30), || false).unwrap();
        assert_eq!(got.row_count, 2);
        assert_eq!(
            got.columns
                .iter()
                .map(|c| c.name.as_str())
                .collect::<Vec<_>>(),
            vec!["站点名称", "城市"]
        );
    }

    #[test]
    fn the_shapes_generated_by_the_visual_builder_actually_run() {
        // 可视化关联生成的 SQL 形状（显式列清单 + LEFT JOIN + WHERE + CAST + 派生列 +
        // QUALIFY 去重）必须**真的能在我们打包的 DuckDB 上跑**——生成器在前端，
        // 一旦生成了跑不通的语法，用户点预览才发现就太晚了。
        let (sources, dir) = join_fixture();
        let out = dir.path().join("out/data_v9.parquet");
        let sql = "SELECT\n                       CAST(a.\"gmv\" AS INTEGER) AS \"gmv\",\n                       b.\"city\",\n                       (a.\"site\" || '-' || b.\"city\") AS \"站点城市\"\n\
                   FROM v1 a\n\
                   LEFT JOIN v2 b\n  ON a.\"site\" = b.\"site\"\n\
                   WHERE a.\"gmv\" > 10\n\
                   QUALIFY row_number() OVER (PARTITION BY a.\"site\") = 1";
        let got = materialize(sql, &sources, &out, Duration::from_secs(30), || false).unwrap();

        // 来源三行（APP 10 / WEB 20 / H5 30）：gmv>10 留下 WEB、H5 两行；
        // 按 site 去重后仍是两行（每个 site 只有一份）；H5 在 v2 里没有匹配 → LEFT JOIN 的列为空。
        assert_eq!(got.row_count, 2);
        assert_eq!(
            got.columns
                .iter()
                .map(|c| (c.name.as_str(), c.dtype.as_str()))
                .collect::<Vec<_>>(),
            vec![
                ("gmv", "integer"),
                ("city", "string"),
                ("站点城市", "string")
            ]
        );
    }

    #[test]
    fn a_definition_without_output_compiles_to_the_users_sql_untouched() {
        let definition = ModelDefinition::sql("SELECT 1 AS \"a\"  -- 我的注释");
        assert_eq!(
            compile_sql_model(&definition).unwrap(),
            "SELECT 1 AS \"a\"  -- 我的注释"
        );
        // 空投影 == 没投影（界面把"没改过任何列"当成 None 提交）。
        let empty = ModelDefinition::sql_with_output("SELECT 1", Some(Vec::new()));
        assert!(empty.output_fields().is_none());
        assert_eq!(compile_sql_model(&empty).unwrap(), "SELECT 1");
    }

    #[test]
    fn materializes_a_join_into_a_real_parquet_with_inferred_columns() {
        let (sources, dir) = join_fixture();
        let out = dir.path().join("out/data_v9.parquet");
        let sql = "SELECT a.\"site\" AS \"站点\", b.\"city\" AS \"城市\", a.\"gmv\" AS \"金额\" \
                   FROM v1 a JOIN v2 b ON a.\"site\" = b.\"site\" ORDER BY \"金额\" DESC";

        let got = materialize(sql, &sources, &out, Duration::from_secs(30), || false).unwrap();

        assert_eq!(got.row_count, 2);
        assert!(out.exists(), "产物文件要真的写出来");
        // 列名/类型来自产物本身（写出去再读回来的那种类型），不是猜的。
        assert_eq!(
            got.columns
                .iter()
                .map(|c| (c.name.as_str(), c.dtype.as_str()))
                .collect::<Vec<_>>(),
            vec![("站点", "string"), ("城市", "string"), ("金额", "integer")]
        );
        // 中间没有留下临时文件。
        assert!(!dir.path().join("out/data_v9.parquet.tmp").exists());
    }

    #[test]
    fn the_materialized_file_can_be_read_back_as_a_version() {
        let (sources, dir) = join_fixture();
        let out = dir.path().join("out/data_v9.parquet");
        materialize(
            "SELECT \"site\" AS \"站点\", \"gmv\" * 2 AS \"翻倍\" FROM v1",
            &sources,
            &out,
            Duration::from_secs(30),
            || false,
        )
        .unwrap();

        // 产物是可被引擎读回的合法 parquet（这就是"新版本能预览/能被分析"的前提）。
        let duck = duckdb::Connection::open_in_memory().unwrap();
        let (rows, sum): (i64, i64) = duck
            .query_row(
                &format!(
                    "SELECT COUNT(*), SUM(\"翻倍\") FROM read_parquet({})",
                    sql_literal(&out.to_string_lossy())
                ),
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(rows, 3);
        assert_eq!(sum, 120); // (10+20+30)*2
    }

    #[test]
    fn a_failing_query_reports_an_explanation_and_leaves_no_partial_product() {
        let (sources, dir) = join_fixture();
        let out = dir.path().join("out/data_v9.parquet");
        let err = materialize(
            "SELECT \"不存在的列\" FROM v1",
            &sources,
            &out,
            Duration::from_secs(30),
            || false,
        )
        .unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)), "{err:?}");
        assert!(!out.exists(), "失败不能留下半截产物");
        assert!(!dir.path().join("out/data_v9.parquet.tmp").exists());
    }

    #[test]
    fn cancellation_stops_the_run_and_writes_nothing() {
        let (sources, dir) = join_fixture();
        let out = dir.path().join("out/data_v9.parquet");
        let err = materialize(
            "SELECT COUNT(*) AS \"n\" FROM range(1000000000)",
            &sources,
            &out,
            Duration::from_secs(60),
            || true,
            // 一上来就要求取消
        )
        .unwrap_err();
        assert!(
            matches!(err, AppError::InvalidInput(ref m) if m == "cancelled"),
            "{err:?}"
        );
        assert!(!out.exists());
    }

    #[test]
    fn materialize_refuses_write_sql_and_an_empty_source_list() {
        let (sources, dir) = join_fixture();
        let out = dir.path().join("out/data_v9.parquet");
        assert!(materialize(
            "DROP TABLE v1",
            &sources,
            &out,
            Duration::from_secs(5),
            || false
        )
        .is_err());
        assert!(materialize(
            "SELECT 1 AS \"a\"",
            &[],
            &out,
            Duration::from_secs(5),
            || false
        )
        .is_err());
    }

    // ── 复合数据集：一个 derived 数据集 + 它的定义 ───────────────────────────

    #[test]
    fn composite_creates_a_derived_dataset_with_its_definition() {
        let mut conn = crate::db::migrations::tests::in_memory();
        crate::db::migrations::run(&mut conn).unwrap();
        let dir = tempfile::tempdir().unwrap();

        let (dataset, model) = create_composite(
            &conn,
            dir.path(),
            &CompositeRequest {
                name: "  订单 × 会员  ".into(),
                model_name: None,
                sql: "SELECT a.\"site\" AS \"站点\", b.\"city\" AS \"城市\" FROM v1 a JOIN v2 b ON a.\"site\" = b.\"site\"".into(),
                source_version_ids: vec!["v1".into(), "v2".into()],
                source_aliases: Vec::new(),
                output: None,
            },
        )
        .unwrap();

        // 名字去掉空白；身份是 derived（列表页据此图标/标签）。
        assert_eq!(dataset.name, "订单 × 会员");
        assert_eq!(
            dataset.source_kind,
            crate::domain::dataset::SourceKind::Derived
        );
        // 定义挂在**产物数据集**上：语义与单源加工一致——定义产出它自己的新版本。
        assert_eq!(model.dataset_id, dataset.id);
        assert_eq!(model.name, "订单 × 会员", "缺省用数据集名");
        assert_eq!(model.source_version_ids, vec!["v1", "v2"]);
        assert_eq!(model.sql_text().map(str::trim), Some(sources_sql().trim()));

        // 新数据集此刻没有版本（v1 要等第一次运行产出来）。
        let service = crate::services::dataset::DatasetService::new(&conn, dir.path());
        let detail = service.get_dataset_detail(&dataset.id).unwrap();
        assert_eq!(detail.latest_version_id, None);
    }

    /// 回归（2026-11-20）：`create_composite_dataset` 建完**立刻**按项目列表取 summary。
    ///
    /// 只要工作区里已有一个数据集，`datasets/<id>/dataset.json` 就存在；新建的这一份只在
    /// 库里（`DbGuard` 到命令结束才刷盘）。列表若只认文件，就会报"vanished after create"。
    #[test]
    fn composite_is_visible_in_project_list_right_after_create() {
        use crate::domain::dataset::{AddProjectDatasetLink, CreateDataset, SourceKind};
        use crate::domain::project::CreateProject;
        use crate::repo::project::{ProjectRepository, SqliteProjectRepo};
        use crate::services::dataset::DatasetService;

        let mut conn = crate::db::migrations::tests::in_memory();
        crate::db::migrations::run(&mut conn).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let pid = SqliteProjectRepo(&conn)
            .create(CreateProject {
                name: "P".into(),
                description: String::new(),
            })
            .unwrap()
            .id;
        let svc = DatasetService::new(&conn, dir.path());
        // 先有一个数据集，并模拟"上一条命令结束时"的刷盘：文件镜像从此非空
        let first = svc
            .create_dataset(CreateDataset {
                name: "已有".into(),
                source_kind: SourceKind::File,
            })
            .unwrap();
        svc.add_link(AddProjectDatasetLink {
            project_id: pid.clone(),
            dataset_id: first.id.clone(),
            alias: None,
            description: None,
        })
        .unwrap();
        crate::services::dataset_store::sync_dataset(&conn, dir.path(), &first.id).unwrap();

        let (dataset, _model) = create_composite(
            &conn,
            dir.path(),
            &CompositeRequest {
                name: "宽表".into(),
                model_name: None,
                sql: "SELECT 1 AS a".into(),
                source_version_ids: vec!["v1".into()],
                source_aliases: Vec::new(),
                output: None,
            },
        )
        .unwrap();
        svc.add_link(AddProjectDatasetLink {
            project_id: pid.clone(),
            dataset_id: dataset.id.clone(),
            alias: None,
            description: None,
        })
        .unwrap();

        let summaries = svc.list_summaries(&pid).unwrap();
        assert!(
            summaries.iter().any(|s| s.id == dataset.id),
            "新建的复合数据集必须立刻出现在项目列表里（实际 {} 条）",
            summaries.len()
        );
    }

    /// 单来源也要能建：没有"通用加工页"之后，清洗/派生一份数据同样走复合（产物是新数据集）。
    #[test]
    fn aliases_must_match_sources_and_be_safe() {
        let plan = |aliases: Vec<String>, versions: Vec<&str>| SaveModel {
            id: None,
            dataset_id: "d1".into(),
            name: "x".into(),
            definition: ModelDefinition::sql("SELECT 1 AS \"a\""),
            source_version_ids: versions.into_iter().map(str::to_string).collect(),
            source_aliases: aliases,
        };

        // 数量不匹配：必须一一对应（否则"第 3 个来源叫什么"就没有答案）。
        let err = validate(&plan(vec!["订单".into(), "会员".into()], vec!["v1"])).unwrap_err();
        assert!(err.to_string().contains("一一对应"), "{err}");

        // 重复（大小写不敏感）：两个视图同名，第二个会静默盖掉第一个。
        let err = validate(&plan(
            vec!["订单".into(), " 订单 ".into()],
            vec!["v1", "v2"],
        ))
        .unwrap_err();
        assert!(err.to_string().contains("重复"), "{err}");

        // 不安全：会改变 SQL 结构或让引用歧义的字符一律拒绝。
        for bad in ["a.b", "a b", "a\"b", "1a", "a,b"] {
            let err =
                validate(&plan(vec![bad.into(), "会员".into()], vec!["v1", "v2"])).unwrap_err();
            assert!(err.to_string().contains("不合法"), "{bad}: {err}");
        }

        // 中文别名（取数据集名）是合法且推荐的做法。
        let ok = validate(&plan(
            vec!["订单明细".into(), "会员明细".into()],
            vec!["v1", "v2"],
        ))
        .unwrap();
        assert_eq!(ok.source_aliases, vec!["订单明细", "会员明细"]);
    }

    /// 端到端：别名随定义落库 → 用别名物化 → 产物字段正确。
    #[test]
    fn composite_keeps_user_named_aliases_and_materializes_with_them() {
        let mut conn = crate::db::migrations::tests::in_memory();
        crate::db::migrations::run(&mut conn).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let (mut sources, _src) = join_fixture();

        // SQL 里写的表名就是数据集名（不再是 v1/v2）。
        let sql = "SELECT a.\"site\" AS \"站点\", b.\"city\" AS \"城市\" \
                   FROM \"订单明细\" a JOIN \"会员明细\" b ON a.\"site\" = b.\"site\"";
        let (dataset, model) = create_composite(
            &conn,
            dir.path(),
            &CompositeRequest {
                name: "订单 × 会员".into(),
                model_name: None,
                sql: sql.into(),
                source_version_ids: vec!["v1".into(), "v2".into()],
                source_aliases: vec!["订单明细".into(), "会员明细".into()],
                output: None,
            },
        )
        .unwrap();
        assert_eq!(model.effective_aliases(), vec!["订单明细", "会员明细"]);

        // 读回来别名还在（迁移 031 的那一列）。
        let again = SqliteModelRepo(&conn).get(&model.id).unwrap().unwrap();
        assert_eq!(again.effective_aliases(), vec!["订单明细", "会员明细"]);

        // 用别名物化：把来源按别名注册，SQL 直接跑得通。
        sources[0].alias = "订单明细".into();
        sources[1].alias = "会员明细".into();
        let out = dir.path().join("out").join("data_v9.parquet");
        let got = materialize(sql, &sources, &out, Duration::from_secs(30), || false).unwrap();
        assert_eq!(got.row_count, 2);
        assert_eq!(
            got.columns
                .iter()
                .map(|c| c.name.as_str())
                .collect::<Vec<_>>(),
            vec!["站点", "城市"]
        );
        assert!(out.exists());
        let _ = dataset;
    }

    #[test]
    fn composite_accepts_a_single_source() {
        let mut conn = crate::db::migrations::tests::in_memory();
        crate::db::migrations::run(&mut conn).unwrap();
        let dir = tempfile::tempdir().unwrap();

        let (dataset, model) = create_composite(
            &conn,
            dir.path(),
            &CompositeRequest {
                name: "订单清洗".into(),
                model_name: None,
                sql: "SELECT \"site\" AS \"站点\", \"gmv\" * 2 AS \"翻倍\" FROM v1".into(),
                source_version_ids: vec!["v1".into()],
                source_aliases: Vec::new(),
                output: None,
            },
        )
        .unwrap();

        assert_eq!(
            dataset.source_kind,
            crate::domain::dataset::SourceKind::Derived
        );
        assert_eq!(model.source_version_ids, vec!["v1"]);
    }

    #[test]
    fn composite_rejects_empty_sources_and_a_write_sql_before_creating_anything() {
        let mut conn = crate::db::migrations::tests::in_memory();
        crate::db::migrations::run(&mut conn).unwrap();
        let dir = tempfile::tempdir().unwrap();

        // 一个来源都没有：那不是"从已有数据算出来"。
        let err = create_composite(
            &conn,
            dir.path(),
            &CompositeRequest {
                name: "x".into(),
                model_name: None,
                sql: "SELECT 1 AS \"a\"".into(),
                source_version_ids: vec![],
                source_aliases: Vec::new(),
                output: None,
            },
        )
        .unwrap_err();
        assert!(err.to_string().contains("至少"), "{err}");

        // 写了 DELETE：只读守卫先挡下来，**一个数据集都不该被创建**。
        let err = create_composite(
            &conn,
            dir.path(),
            &CompositeRequest {
                name: "x".into(),
                model_name: None,
                sql: "DELETE FROM v1".into(),
                source_version_ids: vec!["v1".into()],
                source_aliases: Vec::new(),
                output: None,
            },
        )
        .unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)), "{err:?}");

        use crate::repo::dataset::{DatasetRepository, SqliteDatasetRepo};
        assert!(
            SqliteDatasetRepo(&conn).list_all(false).unwrap().is_empty(),
            "校验失败不该留下半成品数据集"
        );
    }

    /// 复合定义用的 SQL（与上面第一条测试保持一致）。
    fn sources_sql() -> &'static str {
        "SELECT a.\"site\" AS \"站点\", b.\"city\" AS \"城市\" FROM v1 a JOIN v2 b ON a.\"site\" = b.\"site\""
    }

    /// 端到端（不走 Tauri，但走真实仓储与服务）：定义 → 物化 → 新版本 ready → 模型记下产物。
    ///
    /// 这条测试守的是三个不变式：**成功才分配版本号**、**产物版本被记在模型上**、
    /// **产物字段按推断落库**——G1 的验收里最要紧的三条。
    #[test]
    fn a_materialized_product_becomes_a_ready_version_and_is_recorded_on_the_model() {
        use crate::domain::dataset::{CreateDataset, SourceKind};
        use crate::domain::dataset_version::FinalizeVersion;
        use crate::repo::dataset_field::{DatasetFieldRepository, SqliteDatasetFieldRepo};
        use crate::repo::dataset_version::{DatasetVersionRepository, SqliteDatasetVersionRepo};
        use crate::repo::model::{ModelRepository, SqliteModelRepo};
        use crate::services::dataset::DatasetService;

        let mut conn = crate::db::migrations::tests::in_memory();
        crate::db::migrations::run(&mut conn).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let service = DatasetService::new(&conn, dir.path());

        // 一个数据集 + 两个来源版本（真实 parquet，由导入管线写出来）。
        let dataset = service
            .create_dataset(CreateDataset {
                name: "订单".into(),
                source_kind: SourceKind::File,
            })
            .unwrap();
        let (sources, _src_dir) = join_fixture();

        // 定义：把两张表 join 起来。
        let sql = "SELECT a.\"site\" AS \"站点\", b.\"city\" AS \"城市\" \
                   FROM v1 a JOIN v2 b ON a.\"site\" = b.\"site\"";
        let model_repo = SqliteModelRepo(&conn);
        let model = model_repo
            .save(&SaveModel {
                id: None,
                dataset_id: dataset.id.clone(),
                name: "站点地域".into(),
                definition: ModelDefinition::sql(sql),
                source_version_ids: vec!["v1".into(), "v2".into()],
                source_aliases: Vec::new(),
            })
            .unwrap();

        // 运行：先建 creating 版本（编号是 0），产物写到它的目录里。
        let version = service.create_version(&dataset.id).unwrap();
        assert_eq!(version.version_num, 0, "编号只在成功时才分配");
        let out = dir
            .path()
            .join(&dataset.id)
            .join(&version.id)
            .join(format!("data_{}.parquet", version.id));
        let got = materialize(sql, &sources, &out, Duration::from_secs(30), || false).unwrap();

        // 落库：字段 → finalize（分配编号 + 提升 latest）→ 记产物。
        SqliteDatasetFieldRepo(&conn)
            .create_bulk(fields_for_output(
                &version.id,
                &got.columns,
                &std::collections::HashMap::new(),
            ))
            .unwrap();
        let ready = service
            .finalize_version(FinalizeVersion {
                id: version.id.clone(),
                row_count: got.row_count,
                file_path: service.version_parquet_rel(&dataset.id, &version.id),
            })
            .unwrap();
        model_repo
            .record_run(
                &model.id,
                crate::domain::model::ModelRunStatus::Succeeded,
                None,
                Some(&ready.id),
            )
            .unwrap();

        // 断言：版本真的变成 ready 且有编号；latest 指向它；模型记下了产物。
        assert!(ready.version_num > 0, "成功后才有版本号");
        assert_eq!(
            ready.status,
            crate::domain::dataset_version::VersionStatus::Ready
        );
        assert_eq!(ready.row_count, Some(2));
        let detail = service.get_dataset_detail(&dataset.id).unwrap();
        assert_eq!(detail.latest_version_id.as_deref(), Some(ready.id.as_str()));

        let fields = SqliteDatasetFieldRepo(&conn)
            .list_for_version(&ready.id)
            .unwrap();
        assert_eq!(
            fields.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(),
            vec!["站点", "城市"]
        );

        let after = model_repo.get(&model.id).unwrap().unwrap();
        assert_eq!(
            after.produced_version_id.as_deref(),
            Some(ready.id.as_str())
        );
        assert_eq!(
            after.last_run.map(|r| r.status),
            Some(crate::domain::model::ModelRunStatus::Succeeded)
        );
        // 版本的行真的能从这个文件里读出来（不是只在元数据里"存在"）。
        let ver = SqliteDatasetVersionRepo(&conn)
            .get(&ready.id)
            .unwrap()
            .unwrap();
        assert!(ver
            .file_path
            .as_deref()
            .is_some_and(|p| dir.path().join(p).exists()));
    }

    #[test]
    fn fields_for_output_carry_the_default_display_config() {
        let columns = vec![
            ModelOutputColumn {
                name: "站点".into(),
                dtype: crate::domain::dataset_field::FieldDtype::String,
                nullable: true,
            },
            ModelOutputColumn {
                name: "成交时间".into(),
                dtype: crate::domain::dataset_field::FieldDtype::Timestamp,
                nullable: false,
            },
        ];
        let fields = fields_for_output("v9", &columns, &std::collections::HashMap::new());
        assert_eq!(fields.len(), 2);
        assert_eq!(fields[0].version_id, "v9");
        assert_eq!(fields[0].ordinal, 0);
        assert_eq!(fields[0].display_format, "plain");
        assert_eq!(fields[0].display_date_format, "iso");
        // 时间戳用 datetime 预设（与导入同一套默认）。
        assert_eq!(fields[1].display_date_format, "datetime");
        assert!(!fields[1].nullable);
    }

    /// 第 3 批：产物的显示格式按「用户配的 > 继承来源列 > dtype 默认」来定。
    #[test]
    fn output_display_config_priority_and_numeric_guard() {
        use crate::domain::model::FieldDisplayConfig;
        let columns = vec![
            ModelOutputColumn {
                name: "gmv".into(),
                dtype: crate::domain::dataset_field::FieldDtype::Decimal,
                nullable: true,
            },
            ModelOutputColumn {
                name: "站点".into(),
                dtype: crate::domain::dataset_field::FieldDtype::String,
                nullable: true,
            },
            ModelOutputColumn {
                name: "算出来的占比".into(),
                dtype: crate::domain::dataset_field::FieldDtype::Decimal,
                nullable: true,
            },
        ];
        let mut display = std::collections::HashMap::new();
        // 用户配过：千分位 + 两位小数
        display.insert(
            "gmv".to_string(),
            FieldDisplayConfig {
                display_format: "thousands".to_string(),
                display_decimals: 2,
                ..Default::default()
            },
        );
        // 继承来的：给一个**字符串**列塞了百分比（不适用）→ 应当退回 plain，不存一份不生效的格式
        display.insert(
            "站点".to_string(),
            FieldDisplayConfig {
                display_format: "percent".to_string(),
                display_thousands: true,
                ..Default::default()
            },
        );

        let fields = fields_for_output("v9", &columns, &display);
        assert_eq!(fields[0].display_format, "thousands");
        assert_eq!(fields[0].display_decimals, 2);
        assert!(fields[0].display_thousands);
        // 非数值列：数值格式退回 plain、千分位关掉
        assert_eq!(fields[1].display_format, "plain");
        assert!(!fields[1].display_thousands);
        // 没配过的列：dtype 默认（数值列 plain、小数位自动）
        assert_eq!(fields[2].display_format, "plain");
        assert_eq!(fields[2].display_decimals, -1);
    }

    /// 继承：产物里"一对一来自某个来源列"的列，继承那份数据里那一列已落库的显示格式。
    #[test]
    fn resolve_display_configs_inherits_from_the_source_column() {
        use crate::domain::dataset_field::{CreateDatasetField, FieldDtype};
        use crate::domain::model::FieldDisplayConfig;
        use crate::repo::dataset_field::{DatasetFieldRepository, SqliteDatasetFieldRepo};

        let mut conn = crate::db::migrations::tests::in_memory();
        crate::db::migrations::run(&mut conn).expect("migrations");
        let dir = tempfile::tempdir().unwrap();
        // 真建一份"来源数据 + 版本"，再把字段挂在它下面（dataset_fields 有外键）
        let service = crate::services::dataset::DatasetService::new(&conn, dir.path());
        let ds = service
            .create_dataset(crate::domain::dataset::CreateDataset {
                name: "来源数据".into(),
                source_kind: crate::domain::dataset::SourceKind::File,
            })
            .unwrap();
        let version_id = service.create_version(&ds.id).unwrap().id;
        // 来源那一版的「gmv」列是千分位；「站点」是文本
        let mut gmv =
            CreateDatasetField::with_defaults(&version_id, 0, "gmv", FieldDtype::Decimal, true);
        gmv.display_format = "thousands".to_string();
        gmv.display_decimals = 2;
        gmv.display_thousands = true;
        let site = CreateDatasetField::with_defaults(&version_id, 1, "站点", FieldDtype::String, true);
        SqliteDatasetFieldRepo(&conn)
            .create_bulk(vec![gmv, site])
            .unwrap();

        let aliases = vec!["订单".to_string()];
        let versions = vec![version_id.clone()];
        let sql = "SELECT \"订单\".\"gmv\" AS \"gmv\", upper(\"订单\".\"站点\") AS \"站点大写\" FROM \"订单\"";

        // ① 没有用户配置：gmv 继承来源的千分位；算出来的列 `站点大写` 没有一对一血缘 → 不出现
        let inherited =
            resolve_display_configs(&conn, sql, &aliases, &versions, None).unwrap();
        let gmv_cfg = inherited.get("gmv").expect("gmv 应当继承来源列");
        assert_eq!(gmv_cfg.display_format, "thousands");
        assert_eq!(gmv_cfg.display_decimals, 2);
        assert!(!inherited.contains_key("站点大写"), "计算列不该被继承：{inherited:?}");

        // ② 用户配过的那一列：用户赢（改成百分比）
        let output = vec![ModelOutputField {
            source: "gmv".into(),
            name: "gmv".into(),
            visible: true,
            display: Some(FieldDisplayConfig {
                display_format: "percent".to_string(),
                ..Default::default()
            }),
        }];
        let owned = resolve_display_configs(&conn, sql, &aliases, &versions, Some(&output)).unwrap();
        assert_eq!(owned.get("gmv").unwrap().display_format, "percent");
    }

    #[test]
    fn trims_the_name_and_keeps_the_definition() {
        let out = validate(&base_input(ModelDefinition::sql("SELECT 1 AS \"a\""))).unwrap();
        assert_eq!(out.name, "订单清洗");
    }

    #[test]
    fn rejects_an_empty_or_overlong_name() {
        let mut input = base_input(ModelDefinition::sql("SELECT 1"));
        input.name = "   ".into();
        assert!(matches!(
            validate(&input).unwrap_err(),
            AppError::InvalidInput(_)
        ));

        input.name = "x".repeat(MAX_MODEL_NAME + 1);
        assert!(matches!(
            validate(&input).unwrap_err(),
            AppError::InvalidInput(_)
        ));
    }

    #[test]
    fn requires_at_least_one_source_version() {
        let mut input = base_input(ModelDefinition::sql("SELECT 1"));
        input.source_version_ids.clear();
        let err = validate(&input).unwrap_err();
        assert!(err.to_string().contains("来源版本"), "{err}");
    }

    #[test]
    fn rejects_duplicate_source_versions() {
        let mut input = base_input(ModelDefinition::sql("SELECT 1"));
        input.source_version_ids = vec!["v1".into(), "v1".into()];
        let err = validate(&input).unwrap_err();
        assert!(err.to_string().contains("两次"), "{err}");
    }

    #[test]
    fn sql_models_go_through_the_read_only_guard() {
        // 写操作、多语句、读文件一律拒绝——模型不是"任意 SQL 执行"的后门。
        for bad in [
            "DELETE FROM v1",
            "SELECT 1; SELECT 2",
            "SELECT * FROM read_parquet('/tmp/x.parquet')",
            "COPY (SELECT 1) TO '/tmp/x.parquet'",
        ] {
            let input = base_input(ModelDefinition::sql(bad));
            let err = validate(&input).unwrap_err();
            assert!(
                matches!(err, AppError::InvalidInput(_)),
                "{bad} 应该被拒绝，实际 {err:?}"
            );
        }

        // 正常的单条 SELECT（含 join）通过。
        let ok = base_input(ModelDefinition::sql(
            "SELECT a.\"站点\" AS \"站点\", b.\"城市\" AS \"城市\" FROM v1 a JOIN v2 b ON a.\"站点\" = b.\"站点\"",
        ));
        let mut ok = ok;
        ok.source_version_ids = vec!["v1".into(), "v2".into()];
        assert!(validate(&ok).is_ok());
    }

    #[test]
    fn a_broken_output_projection_is_rejected_before_storing() {
        let mut input = base_input(ModelDefinition::sql_with_output(
            "SELECT 1 AS \"a\"",
            Some(vec![crate::domain::model::ModelOutputField {
                source: "a".into(),
                name: " ".into(),
                visible: true,
    display: None,
    }]),
        ));
        input.source_version_ids = vec!["v1".into()];
        assert!(matches!(
            validate(&input).unwrap_err(),
            AppError::InvalidInput(_)
        ));

        // 可视化模型的输出列由配置决定，再叠一层投影会被明确拒绝（而不是默默忽略）。
        let mut query_model = base_input(ModelDefinition {
            kind: ModelKind::Query,
            sql: None,
            plan: Some(plan_with_one_dimension()),
            output: Some(vec![crate::domain::model::ModelOutputField {
                source: "站点".into(),
                name: "站点2".into(),
                visible: true,
    display: None,
    }]),
        });
        query_model.source_version_ids = vec!["v1".into()];
        let err = validate(&query_model).unwrap_err();
        assert!(err.to_string().contains("可视化模型"), "{err}");
    }

    #[test]
    fn rejects_a_sql_model_without_sql() {
        let input = base_input(ModelDefinition {
            kind: ModelKind::Sql,
            sql: Some("   ".into()),
            plan: None,
            output: None,
        });
        assert!(matches!(
            validate(&input).unwrap_err(),
            AppError::InvalidInput(_)
        ));
    }

    /// 一个最小可用的可视化配置（只用来验证"它不接受输出字段投影"）。
    fn plan_with_one_dimension() -> QueryPlan {
        QueryPlan {
            calc: Vec::new(),
            version_id: "v1".into(),
            dimensions: vec!["站点".into()],
            measures: vec![],
            filters: vec![],
            order_by: vec![],
            limit: None,
            rank: None,
        }
    }

    #[test]
    fn query_models_must_be_single_source_and_match_the_plan_version() {
        let plan = QueryPlan {
                       calc: Vec::new(),
            version_id: "v1".into(),
            dimensions: vec!["站点".into()],
            measures: vec![],
            filters: vec![],
            order_by: vec![],
            limit: None,
            rank: None,
        };
        assert!(validate(&base_input(ModelDefinition::query(plan.clone()))).is_ok());

        // 来源与配置里的版本不一致 → 拒绝（否则编译时字段对不上，用户看不懂错误）。
        let mut mismatched = base_input(ModelDefinition::query(plan.clone()));
        mismatched.source_version_ids = vec!["v2".into()];
        assert!(matches!(
            validate(&mismatched).unwrap_err(),
            AppError::InvalidInput(_)
        ));

        // 多来源的可视化配置 → 明确让他去 SQL 作者面。
        let mut multi = base_input(ModelDefinition::query(plan.clone()));
        multi.source_version_ids = vec!["v1".into(), "v2".into()];
        let err = validate(&multi).unwrap_err();
        assert!(err.to_string().contains("SQL 作者面"), "{err}");
    }

    #[test]
    fn rejects_a_query_model_without_dimensions_or_measures() {
        let plan = QueryPlan {
                       calc: Vec::new(),
            version_id: "v1".into(),
            dimensions: vec![],
            measures: vec![],
            filters: vec![],
            order_by: vec![],
            limit: None,
            rank: None,
        };
        assert!(matches!(
            validate(&base_input(ModelDefinition::query(plan))).unwrap_err(),
            AppError::InvalidInput(_)
        ));
    }

    #[test]
    fn compile_sql_model_passes_read_only_sql_through_unchanged() {
        // 表名 v1/v2 与 `source_version_ids` 的顺序一致（执行侧按同一约定注册视图）。
        assert_eq!(source_alias(0), "v1");
        assert_eq!(source_alias(1), "v2");

        let sql = "SELECT a.\"x\" AS \"x\" FROM v1 a JOIN v2 b ON a.\"x\" = b.\"x\"";
        assert_eq!(compile_sql_model(&ModelDefinition::sql(sql)).unwrap(), sql);
    }

    #[test]
    fn compile_rejects_a_query_definition_and_write_sql() {
        let plan = QueryPlan {
                       calc: Vec::new(),
            version_id: "v1".into(),
            dimensions: vec!["站点".into()],
            measures: vec![],
            filters: vec![],
            order_by: vec![],
            limit: None,
            rank: None,
        };
        assert!(compile_sql_model(&ModelDefinition::query(plan)).is_err());
        assert!(compile_sql_model(&ModelDefinition::sql("DROP TABLE v1")).is_err());
    }
}
