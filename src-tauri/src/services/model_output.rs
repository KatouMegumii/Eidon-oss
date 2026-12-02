//! 输出字段投影（§4A G2 · Stage 2）。
//!
//! 用户写的那段 SQL 决定"算什么"，但产出的**列**未必就是他要的形状：
//! join 出来两表都有的 `站点`、中间过程的辅助列、以及"列名是英文/是内部叫法"的改名需求。
//! 这些都是同一件事——**在产物之上再做一次列投影**：
//!
//! ```sql
//! SELECT "站点" AS "站点名称", "gmv" AS "成交额" FROM (<用户写的 SQL>) AS "t"
//! ```
//!
//! **为什么不改进用户的 SQL**：那段文本是用户的资产（可读、可复制到别处跑、能跟同事对）。
//! 我们不在他的文本里插入自己的改写——SQL 仍是定义，投影只是它的**结构化视图**，
//! 与 §4A G2「同一实体的两条入口」同一条思路，也与 `sql_project` 的方向一致。
//!
//! 向后兼容：`output` 为 `None`（旧定义、没改过任何列）时完全走老路——SQL 原样执行，
//! 一个字符都不加。只有用户真的改名/隐藏了列，才会有这一层包装。
//!
//! 本模块的三件事各自独立、都可单测：
//! 1. [`validate_output`]：投影必须先自洽（有可见列、名字合法且不重名）；
//! 2. [`compile_projection`]：把投影编译成那层 `SELECT … FROM (<inner>) AS "t"`；
//! 3. [`scan_origins`]：**尽力而为**地读出"这一列直接来自哪张表的哪一列"，给界面标注
//!    「来源」。判不出来就老实返回 `None`（界面显示"计算列"），不猜。

use serde::{Deserialize, Serialize};

use crate::domain::model::ModelOutputField;
use crate::error::AppError;
use crate::services::query_sql::quote_ident;
use crate::services::sql_guard::{lex, without_trailing_semicolon, Tok};

/// 输出字段名的长度上限（与来源别名同一档，避免一行里长到没法看）。
pub const MAX_OUTPUT_NAME_LEN: usize = 64;

/// 输出字段名是否可用。
///
/// 比来源别名宽松（这里只做**列名**，不当作表名去拼 SQL）：允许空格、中文、括号、点号
/// ——"订单金额 (元)"这种给人看的列名是被支持的。排掉的只有两类：
/// 控制字符（换行会让表格错行）与双引号（引用时会翻倍，留在列名里只会让人看不懂）。
pub fn is_safe_output_name(name: &str) -> bool {
    let name = name.trim();
    !name.is_empty()
        && name.chars().count() <= MAX_OUTPUT_NAME_LEN
        && name.chars().all(|c| !c.is_control() && c != '"')
}

/// 校验一份投影是否自洽。**存库与执行前都要过**：旧定义可能因为 SQL 改动而不再自洽。
pub fn validate_output(output: &[ModelOutputField]) -> Result<(), AppError> {
    if output.is_empty() {
        return Err(AppError::InvalidInput("输出字段不能是空列表".into()));
    }
    let mut seen: Vec<String> = Vec::with_capacity(output.len());
    for field in output {
        if field.source.trim().is_empty() {
            return Err(AppError::InvalidInput("输出字段缺少来源列名".into()));
        }
        if field.source.chars().any(char::is_control) {
            return Err(AppError::InvalidInput(format!(
                "来源列「{}」含有控制字符",
                field.source
            )));
        }
        if !field.visible {
            continue;
        }
        let name = field.name.trim();
        if !is_safe_output_name(name) {
            return Err(AppError::InvalidInput(format!(
                "输出字段名「{name}」不合法：不能为空、不能含引号或换行，最长 {MAX_OUTPUT_NAME_LEN} 个字"
            )));
        }
        // 大小写不重名：DuckDB 的标识符比较本身不区分大小写，留两个只差大小写的列名
        // 在下游引用时会打架，不如现在就拒绝。
        if seen.iter().any(|s| s.eq_ignore_ascii_case(name)) {
            return Err(AppError::InvalidInput(format!("输出字段名「{name}」重复")));
        }
        seen.push(name.to_string());
    }
    if seen.is_empty() {
        return Err(AppError::InvalidInput(
            "至少要保留一个输出字段（全隐藏的话产物就没有列了）".into(),
        ));
    }
    Ok(())
}

/// 把投影编译成可执行的一层 SELECT。
///
/// 内层的收尾分号先去掉（`FROM (…;);` 不合法）；`AS "t"` 是这层的表名，与用户无关，
/// 所以固定用 `t`——它只出现在我们生成的文本里，不进用户的 SQL。
pub fn compile_projection(sql: &str, output: &[ModelOutputField]) -> Result<String, AppError> {
    validate_output(output)?;
    let inner = without_trailing_semicolon(sql).trim();
    if inner.is_empty() {
        return Err(AppError::InvalidInput("SQL 正文是空的".into()));
    }
    let mut items: Vec<String> = Vec::with_capacity(output.len());
    for field in output.iter().filter(|f| f.visible) {
        let source = field.source.trim();
        let name = field.name.trim();
        // 没改名的列不加 `AS`：少一层噪声，读起来就是"这一列直接过去"。
        if name == source {
            items.push(quote_ident(source));
        } else {
            items.push(format!("{} AS {}", quote_ident(source), quote_ident(name)));
        }
    }
    Ok(format!(
        "SELECT {} FROM ({inner}) AS \"t\"",
        items.join(", ")
    ))
}

/// 一列的来源（界面「来源」列）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SourceColumn {
    /// 声明过的来源别名（= SQL 里的表名）。
    pub alias: String,
    /// 来源表里的列名。
    pub column: String,
}

/// 内层 SQL 的一列及其来源。
///
/// `origin = None` 的情况有三种，界面统一显示「计算列」/「—」：
/// 表达式（`sum(gmv)`、`a.x || b.y`）、来源列没有限定且有好几个来源表（说不清是哪张）、
/// 以及 `*` 展开（没法逐列对应）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OutputOrigin {
    /// 内层 SQL 产出的列名（**投影改名之前的名字**）。
    pub name: String,
    pub origin: Option<SourceColumn>,
}

/// 扫描内层 SQL 里那些**能判定来源**的输出列（尽力而为）。
///
/// 只认**最外层 SELECT 列表**里形状最简单的项：`[表.]列 [AS 名]`，而且这个表要能对上
/// 声明过的来源别名（`FROM "订单" a` 里的 `a` 也能对上）。其余的（表达式、`*`、
/// 子查询、说不清是哪张表的裸列名）**一律不出现**在结果里——界面统一显示「—」。
/// 误标一个来源比不标更糟：用户会照着错的信息去改名、去排查。
pub fn scan_origins(sql: &str, aliases: &[String]) -> Vec<OutputOrigin> {
    let toks = match lex(sql) {
        Ok(toks) => toks,
        Err(_) => return Vec::new(),
    };
    let Some(items) = outer_select_items(&toks) else {
        return Vec::new();
    };
    let relations = scan_relations(&toks);

    items
        .into_iter()
        .filter_map(|item| {
            // 显式别名（`AS 名`）优先；`SELECT a 别名` 这种写法不认（三项形状对不上，
            // 见 `simple_column_ref`），宁可来源空着。
            let (expr, explicit) = match split_alias(&item) {
                Some((expr, alias)) => (expr, Some(alias)),
                None => (item.clone(), None),
            };
            let (qualifier, column) = simple_column_ref(&expr)?;
            let name = match explicit {
                Some(alias) => alias,
                None => column.clone(),
            };
            let origin = resolve_source(qualifier.as_deref(), &column, aliases, &relations)?;
            Some(OutputOrigin {
                name,
                origin: Some(origin),
            })
        })
        .collect()
}

/// `FROM 表 [别名]` / `JOIN 表 [别名]` → 「限定名 → 真实表名」。
///
/// 为什么要它：`FROM "订单" a JOIN "会员" b` 之后，SELECT 列表里写的是 `a."站点"`，
/// 而"来源"要显示的是**声明过的别名**（`订单`）。不解析这层对应关系，凡是给表起了
/// 别名的 SQL 就全都标不出来源——而那恰恰是最常见写法。
///
/// 只扫顶层（子查询里的 JOIN 在括号里，不算）；`(SELECT …) t` 这种关系记不到表名，
/// 于是它的限定名解不出来源（如实标「—」）。
fn scan_relations(toks: &[Tok]) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    let mut depth = 0usize;
    let mut i = 0usize;
    while i < toks.len() {
        match &toks[i] {
            Tok::Punct(p) if p == "(" => depth += 1,
            Tok::Punct(p) if p == ")" => depth = depth.saturating_sub(1),
            Tok::Word(w)
                if depth == 0
                    && (w.eq_ignore_ascii_case("from") || w.eq_ignore_ascii_case("join")) =>
            {
                if let Some((table, alias, next)) = read_relation(toks, i + 1) {
                    if let Some(table) = table {
                        // 有别名就按别名索引；同时留一份"用表名限定"的写法。
                        if let Some(alias) = alias {
                            out.push((alias, table.clone()));
                        }
                        out.push((table.clone(), table));
                    }
                    i = next;
                    continue;
                }
            }
            _ => {}
        }
        i += 1;
    }
    out
}

/// 读一个关系：`[schema.]表 [AS] [别名]`，或 `(子查询) [别名]`。
/// 返回 `(表名, 别名, 下一个要看的记号下标)`；看不明白时返回 `None`。
fn read_relation(toks: &[Tok], start: usize) -> Option<(Option<String>, Option<String>, usize)> {
    let mut i = start;
    let table: Option<String>;
    // 子查询关系：`( … ) t` —— 跳过整组括号（表名未知）。
    if matches!(toks.get(i), Some(Tok::Punct(p)) if p == "(") {
        let mut depth = 0usize;
        while i < toks.len() {
            match &toks[i] {
                Tok::Punct(p) if p == "(" => depth += 1,
                Tok::Punct(p) if p == ")" => {
                    depth = depth.saturating_sub(1);
                    if depth == 0 {
                        i += 1;
                        break;
                    }
                }
                _ => {}
            }
            i += 1;
        }
        table = None;
    } else {
        // 标识符（可带 schema 前缀，取最后一段）。
        let mut name: Option<String> = None;
        loop {
            match toks.get(i) {
                Some(Tok::Word(w)) => name = Some(w.clone()),
                Some(Tok::QuotedIdent(w)) => name = Some(w.clone()),
                _ => break,
            }
            i += 1;
            if matches!(toks.get(i), Some(Tok::Punct(p)) if p == ".") {
                i += 1; // schema 前缀：继续读下一段
                continue;
            }
            break;
        }
        table = name;
    }

    // 可选别名：`AS 别名` 或紧跟一个不是关键字的裸词。
    let mut alias = None;
    if matches!(toks.get(i), Some(Tok::Word(w)) if w.eq_ignore_ascii_case("as")) {
        i += 1;
    }
    match toks.get(i) {
        Some(Tok::QuotedIdent(w)) => {
            alias = Some(w.clone());
            i += 1;
        }
        Some(Tok::Word(w)) if !is_relation_keyword(w) => {
            alias = Some(w.clone());
            i += 1;
        }
        _ => {}
    }
    Some((table, alias, i))
}

/// 关系后面出现这些词就说明别名已经结束了（是 JOIN 条件或下一段子句）。
fn is_relation_keyword(w: &str) -> bool {
    const KEYWORDS: [&str; 24] = [
        "join",
        "on",
        "using",
        "where",
        "group",
        "order",
        "having",
        "limit",
        "offset",
        "qualify",
        "window",
        "union",
        "except",
        "intersect",
        "inner",
        "left",
        "right",
        "full",
        "cross",
        "natural",
        "semi",
        "anti",
        "as",
        "lateral",
    ];
    KEYWORDS.iter().any(|k| w.eq_ignore_ascii_case(k))
}

/// 最外层 SELECT 的列表项（按顶层逗号切开）。
fn outer_select_items(toks: &[Tok]) -> Option<Vec<Vec<Tok>>> {
    let mut depth = 0usize;
    let mut select_at = None;
    for (i, tok) in toks.iter().enumerate() {
        match tok {
            Tok::Punct(p) if p == "(" => depth += 1,
            Tok::Punct(p) if p == ")" => depth = depth.saturating_sub(1),
            Tok::Word(w) if depth == 0 && w.eq_ignore_ascii_case("select") => {
                select_at = Some(i);
                break;
            }
            _ => {}
        }
    }
    let start = select_at? + 1;

    // 到顶层 FROM（或结尾）为止。WITH … SELECT 的 CTE 体在括号里，不会在这里被切开。
    let mut depth = 0usize;
    let mut end = toks.len();
    for (i, tok) in toks.iter().enumerate().skip(start) {
        match tok {
            Tok::Punct(p) if p == "(" => depth += 1,
            Tok::Punct(p) if p == ")" => depth = depth.saturating_sub(1),
            Tok::Word(w) if depth == 0 && w.eq_ignore_ascii_case("from") => {
                end = i;
                break;
            }
            _ => {}
        }
    }

    let mut items: Vec<Vec<Tok>> = Vec::new();
    let mut current: Vec<Tok> = Vec::new();
    let mut depth = 0usize;
    for tok in &toks[start..end] {
        match tok {
            Tok::Punct(p) if p == "(" => {
                depth += 1;
                current.push(tok.clone());
            }
            Tok::Punct(p) if p == ")" => {
                depth = depth.saturating_sub(1);
                current.push(tok.clone());
            }
            Tok::Punct(p) if p == "," && depth == 0 => {
                if !current.is_empty() {
                    items.push(std::mem::take(&mut current));
                }
            }
            _ => current.push(tok.clone()),
        }
    }
    if !current.is_empty() {
        items.push(current);
    }
    Some(items)
}

/// 拆出显式别名：`… AS 名`。
fn split_alias(item: &[Tok]) -> Option<(Vec<Tok>, String)> {
    let mut depth = 0usize;
    let mut as_at = None;
    for (i, tok) in item.iter().enumerate() {
        match tok {
            Tok::Punct(p) if p == "(" => depth += 1,
            Tok::Punct(p) if p == ")" => depth = depth.saturating_sub(1),
            Tok::Word(w) if depth == 0 && w.eq_ignore_ascii_case("as") => as_at = Some(i),
            _ => {}
        }
    }
    let i = as_at?;
    let alias = match item.get(i + 1) {
        Some(Tok::Word(w)) => w.clone(),
        Some(Tok::QuotedIdent(w)) => w.clone(),
        _ => return None,
    };
    // `AS` 后面只能跟别名本身，多了就是别的结构（例如 `CAST(x AS INT)` 在括号里，够不着这里）。
    if i + 2 != item.len() {
        return None;
    }
    Some((item[..i].to_vec(), alias))
}

/// `[表.]列` 这一种形状 → `(限定表, 列名)`；其它形状返回 `None`（= 表达式，不猜来源）。
///
/// 裸列名后面跟一个名字的写法（`SELECT a b`）也会走到这里：三项 `a b` 不是简单引用，
/// 于是整项被跳过——宁可"来源"空着，也不把它错认成 `b`。
fn simple_column_ref(toks: &[Tok]) -> Option<(Option<String>, String)> {
    match toks {
        [Tok::Word(w)] => Some((None, w.clone())),
        [Tok::QuotedIdent(w)] => Some((None, w.clone())),
        [Tok::Word(q), Tok::Punct(p), Tok::Word(w)] if p == "." => {
            Some((Some(q.clone()), w.clone()))
        }
        [Tok::Word(q), Tok::Punct(p), Tok::QuotedIdent(w)] if p == "." => {
            Some((Some(q.clone()), w.clone()))
        }
        [Tok::QuotedIdent(q), Tok::Punct(p), Tok::Word(w)] if p == "." => {
            Some((Some(q.clone()), w.clone()))
        }
        [Tok::QuotedIdent(q), Tok::Punct(p), Tok::QuotedIdent(w)] if p == "." => {
            Some((Some(q.clone()), w.clone()))
        }
        _ => None,
    }
}

/// 限定名 → 声明过的来源别名；没限定且只有一个来源时就是它；其余情况说不清。
///
/// 限定名可能是**表别名**（`FROM "订单" a` 里的 `a`），所以先过一遍关系表再对来源别名。
fn resolve_source(
    qualifier: Option<&str>,
    column: &str,
    aliases: &[String],
    relations: &[(String, String)],
) -> Option<SourceColumn> {
    let declared = |name: &str| -> Option<String> {
        aliases
            .iter()
            .find(|a| a.eq_ignore_ascii_case(name.trim()))
            .cloned()
    };
    let alias = match qualifier {
        Some(q) => {
            let q = q.trim();
            let table = relations
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case(q))
                .map(|(_, v)| v.as_str());
            match table {
                Some(table) => declared(table)?,
                // 关系表里没有（子查询别名、CTE 名）：只有当它本身就是声明过的别名时才认。
                None => declared(q)?,
            }
        }
        None => {
            if aliases.len() != 1 {
                return None;
            }
            aliases[0].clone()
        }
    };
    Some(SourceColumn {
        alias,
        column: column.to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn field(source: &str, name: &str, visible: bool) -> ModelOutputField {
        ModelOutputField {
            source: source.to_string(),
            name: name.to_string(),
            visible,
    display: None,
    }
    }

    #[test]
    fn a_pass_through_projection_keeps_the_column_without_an_alias() {
        let sql = "SELECT a, b FROM v1";
        let got = compile_projection(sql, &[field("a", "a", true), field("b", "b", true)]).unwrap();
        assert_eq!(
            got,
            "SELECT \"a\", \"b\" FROM (SELECT a, b FROM v1) AS \"t\""
        );
    }

    #[test]
    fn renaming_and_hiding_compile_into_one_explicit_projection() {
        let sql = "SELECT 站点, gmv, 内部标记 FROM v1;";
        let got = compile_projection(
            sql,
            &[
                field("站点", "站点名称", true),
                field("gmv", "成交额", true),
                field("内部标记", "内部标记", false),
            ],
        )
        .unwrap();
        // 收尾分号被去掉（`FROM (…;);` 不合法）；隐藏的列不出现在投影里。
        assert_eq!(
            got,
            "SELECT \"站点\" AS \"站点名称\", \"gmv\" AS \"成交额\" \
             FROM (SELECT 站点, gmv, 内部标记 FROM v1) AS \"t\""
        );
        // 用户的 SQL 一字未改地留在里面。
        assert!(got.contains("SELECT 站点, gmv, 内部标记 FROM v1"));
    }

    #[test]
    fn quoted_names_with_spaces_survive_quoting() {
        let got =
            compile_projection("SELECT a FROM v1", &[field("a", "订单金额 (元)", true)]).unwrap();
        assert!(got.contains("\"a\" AS \"订单金额 (元)\""));
    }

    #[test]
    fn validation_rejects_duplicates_empty_names_and_all_hidden() {
        assert!(validate_output(&[field("a", "x", true), field("b", "X", true)]).is_err()); // 只差大小写也算撞
        assert!(validate_output(&[field("a", "  ", true)]).is_err());
        assert!(validate_output(&[field("a", "", true)]).is_err());
        assert!(validate_output(&[field("a", "带\"引号", true)]).is_err());
        assert!(validate_output(&[field("", "x", true)]).is_err());
        assert!(validate_output(&[]).is_err());
        assert!(validate_output(&[field("a", "a", false)]).is_err()); // 全隐藏 = 没有列
        assert!(validate_output(&[field("a", "a", false), field("b", "b", true)]).is_ok());
        // 同一列投影两次是合法的（`SELECT a AS x, a AS y`）。
        assert!(validate_output(&[field("a", "x", true), field("a", "y", true)]).is_ok());
    }

    #[test]
    fn origins_resolve_table_aliases_used_in_the_query() {
        // 这条是最常见的写法：给来源表起了 `a`/`b`，SELECT 里用 `a.列`。
        // 「来源」要显示的是声明过的别名（订单/会员），所以必须先解出 `a → 订单`。
        let sql = "SELECT a.\"站点\" AS \"站点名称\", b.\"城市\" \
                   FROM \"订单\" a JOIN \"会员\" b ON a.\"站点\" = b.\"站点\"";
        let aliases = vec!["订单".to_string(), "会员".to_string()];
        let got = scan_origins(sql, &aliases);
        assert_eq!(
            got,
            vec![
                OutputOrigin {
                    name: "站点名称".into(),
                    origin: Some(SourceColumn {
                        alias: "订单".into(),
                        column: "站点".into()
                    }),
                },
                OutputOrigin {
                    name: "城市".into(),
                    origin: Some(SourceColumn {
                        alias: "会员".into(),
                        column: "城市".into()
                    }),
                },
            ]
        );
    }

    #[test]
    fn origins_resolve_without_a_table_alias_too() {
        // 另一种常见写法：不给表起别名，直接用表名限定（表名就是别名）。
        let sql = "SELECT \"订单\".\"站点\", 站点 FROM \"订单\"";
        let got = scan_origins(sql, &["订单".to_string()]);
        assert_eq!(got.len(), 2);
        assert_eq!(got[0].origin.as_ref().unwrap().alias, "订单");
        assert_eq!(got[1].origin.as_ref().unwrap().column, "站点");
    }

    #[test]
    fn an_unqualified_ref_is_only_resolved_when_there_is_a_single_source() {
        let one = scan_origins("SELECT 站点, 城市 FROM v1", &["v1".to_string()]);
        assert_eq!(one.len(), 2);
        assert_eq!(one[0].origin.as_ref().unwrap().alias, "v1");
        assert_eq!(one[1].origin.as_ref().unwrap().column, "城市");

        // 两个来源 + 没限定表名 → 说不清是哪张，不猜（少标一个来源比标错强）。
        let two = scan_origins(
            "SELECT 站点 FROM \"订单\" a JOIN \"会员\" b ON a.x = b.x",
            &["订单".to_string(), "会员".to_string()],
        );
        assert!(two.is_empty());
    }

    #[test]
    fn computed_columns_are_left_out_entirely() {
        let aliases = vec!["a".to_string(), "b".to_string()];
        // 表达式/函数/字面量：**不是"来源未知"，而是根本不该出现** ——
        // 界面按列名查表，查不到就显示「—」，不需要这里再补一条空记录。
        let got = scan_origins(
            "SELECT sum(x) AS 总额, a.x || b.y AS 拼接, 1 AS 常量, a.x AS 原样 FROM a",
            &aliases,
        );
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].name, "原样");
        assert_eq!(got[0].origin.as_ref().unwrap().column, "x");

        // `*` 没法逐列对应 → 什么都不标。
        assert!(scan_origins("SELECT * FROM a", &aliases).is_empty());
    }

    #[test]
    fn only_the_outermost_select_list_is_scanned() {
        // 子查询/CTE 里的列不算输出列（否则界面上会多出一堆无关字段）
        let sql = "WITH t AS (SELECT 站点, gmv FROM v1) SELECT t.站点 FROM t";
        let got = scan_origins(sql, &["v1".to_string()]);
        // `t` 是子查询别名、不是声明过的来源别名 → 标不出来源（界面显示 —），
        // 而不是硬套成 v1。这一条正是"宁可不标"的护栏。
        assert!(got.is_empty());
    }

    #[test]
    fn trailing_alias_without_as_is_not_mistaken_for_a_column() {
        // `SELECT 站点 名称` 是"把站点起名为名称"：三项形状对不上 `[表.]列`，
        // 于是不标来源（宁可空着，也不把它错认成一个叫"名称"的列）。
        let got = scan_origins("SELECT 站点 名称 FROM v1", &["v1".to_string()]);
        assert!(got.is_empty());
    }

    #[test]
    fn a_join_still_scans_the_output_list() {
        // Stage 2 关心的就是 join 之后"到底输出哪些列"——JOIN 不阻止扫描（它只阻止反投影成可视化配置）
        let sql = "SELECT a.\"站点\", a.\"gmv\" AS \"金额\" FROM \"订单\" a \
                   LEFT JOIN \"会员\" b ON a.\"站点\" = b.\"站点\" WHERE a.\"gmv\" > 0";
        let got = scan_origins(sql, &["订单".to_string(), "会员".to_string()]);
        assert_eq!(got.len(), 2);
        assert_eq!(got[1].name, "金额");
        assert_eq!(got[1].origin.as_ref().unwrap().alias, "订单");
        assert_eq!(got[1].origin.as_ref().unwrap().column, "gmv");
    }
}
