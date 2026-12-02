//! 只读 SQL 校验（P5 扩展：用户手写 SQL 生成分析视图）。
//!
//! 这一层只做**文本层**的判定：一条语句、以 `SELECT` / `WITH` 开头、不出现写操作/
//! DDL/引擎设置、不碰文件与网络（`read_parquet` / `glob` / `httpfs` / `duckdb_*` 系统表）。
//! 它**不**负责语义校验（字段存不存在、类型对不对），也**不**替代引擎侧的沙箱：
//! 真正的执行还包着 `LIMIT` 上限、超时打断与（可用的）`enable_external_access=false`。
//!
//! 判定顺序上“一次给全部问题”：用户写错时应该一次看到所有原因，而不是改一条跑一次。
//!
//! 词法与关键字扫描共用同一份扫描器（[`lex`]）：先按 SQL 的引用规则把字符串字面量、
//! 引用标识符、注释切出来，再做词级判断。这样 `SELECT 'drop table x'` 里的 “drop”
//! 不会被误判，而 `DeLeTe` / `read_PARQUET` 这种大小写混写也绕不过去。
//!
//! **不解 SQL 语义**：`WITH x AS (DELETE ...)` 这类嵌套语句里 `DELETE` 是独立词，
//! 一样会被拦；`SELECT` 里出现的 `;` 在字符串内不算语句分隔符。

/// 词法记号（只保留判定需要的信息）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Tok {
    /// 未加引号的词：关键字或裸标识符（保留原始大小写）。
    Word(String),
    /// 双引号 / 反引号引用标识符的内容（已解转义）。
    QuotedIdent(String),
    /// 单引号字符串字面量的内容（已解转义）。
    Str(String),
    /// 数字字面量（原样文本）。
    Number(String),
    /// `?n` 参数占位符的下标（从 1 开始）。
    Placeholder(usize),
    /// 标点 / 运算符（原样文本，最长两个字符）。
    Punct(String),
}

impl Tok {
    /// 原样文本，用于错误信息里回显片段。
    pub(crate) fn text(&self) -> String {
        match self {
            Tok::Word(w) => w.clone(),
            Tok::QuotedIdent(w) => format!("\"{}\"", w.replace('"', "\"\"")),
            Tok::Str(s) => format!("'{}'", s.replace('\'', "''")),
            Tok::Number(n) => n.clone(),
            Tok::Placeholder(i) => format!("?{i}"),
            Tok::Punct(p) => p.clone(),
        }
    }
}

/// 把 SQL 切成记号（注释直接丢弃）。
///
/// 只处理 DuckDB 认识的引用形式：`'…'`（`''` 转义）、`"…"` / `` `…` ``（内部翻倍转义）、
/// `--` 行注释、`/* */` 块注释（DuckDB 支持嵌套，这里按非嵌套处理并把 `/*` 一律当注释开始，
/// 与 DuckDB 的宽松方言一致）。
pub(crate) fn lex(sql: &str) -> Result<Vec<Tok>, String> {
    let chars: Vec<char> = sql.chars().collect();
    let n = chars.len();
    let mut out: Vec<Tok> = Vec::new();
    let mut i = 0usize;

    while i < n {
        let c = chars[i];

        if c.is_whitespace() {
            i += 1;
            continue;
        }

        // ── 注释 ──
        if c == '-' && chars.get(i + 1) == Some(&'-') {
            while i < n && chars[i] != '\n' {
                i += 1;
            }
            continue;
        }
        if c == '/' && chars.get(i + 1) == Some(&'*') {
            i += 2;
            let mut closed = false;
            while i < n {
                if chars[i] == '*' && chars.get(i + 1) == Some(&'/') {
                    i += 2;
                    closed = true;
                    break;
                }
                i += 1;
            }
            if !closed {
                return Err("块注释 /* 没有闭合".to_string());
            }
            continue;
        }

        // ── 单引号字符串 ──
        if c == '\'' {
            i += 1;
            let mut value = String::new();
            let mut closed = false;
            while i < n {
                if chars[i] == '\'' {
                    if chars.get(i + 1) == Some(&'\'') {
                        value.push('\'');
                        i += 2;
                        continue;
                    }
                    i += 1;
                    closed = true;
                    break;
                }
                value.push(chars[i]);
                i += 1;
            }
            if !closed {
                return Err("字符串字面量没有闭合的引号".to_string());
            }
            out.push(Tok::Str(value));
            continue;
        }

        // ── 引用标识符 ──
        if c == '"' || c == '`' {
            let quote = c;
            i += 1;
            let mut value = String::new();
            let mut closed = false;
            while i < n {
                if chars[i] == quote {
                    if chars.get(i + 1) == Some(&quote) {
                        value.push(quote);
                        i += 2;
                        continue;
                    }
                    i += 1;
                    closed = true;
                    break;
                }
                value.push(chars[i]);
                i += 1;
            }
            if !closed {
                return Err("标识符引号没有闭合".to_string());
            }
            out.push(Tok::QuotedIdent(value));
            continue;
        }

        // ── 参数占位符 ?n ──
        if c == '?' {
            i += 1;
            let start = i;
            while i < n && chars[i].is_ascii_digit() {
                i += 1;
            }
            let digits: String = chars[start..i].iter().collect();
            let idx = digits.parse::<usize>().unwrap_or(0);
            out.push(Tok::Placeholder(idx));
            continue;
        }

        // ── 数字 ──
        if c.is_ascii_digit() || (c == '.' && chars.get(i + 1).is_some_and(char::is_ascii_digit)) {
            let start = i;
            while i < n && chars[i].is_ascii_digit() {
                i += 1;
            }
            if i < n && chars[i] == '.' {
                i += 1;
                while i < n && chars[i].is_ascii_digit() {
                    i += 1;
                }
            }
            if i < n
                && (chars[i] == 'e' || chars[i] == 'E')
                && chars
                    .get(i + 1)
                    .is_some_and(|c| c.is_ascii_digit() || *c == '+' || *c == '-')
            {
                i += 1;
                if chars[i] == '+' || chars[i] == '-' {
                    i += 1;
                }
                while i < n && chars[i].is_ascii_digit() {
                    i += 1;
                }
            }
            out.push(Tok::Number(chars[start..i].iter().collect()));
            continue;
        }

        // ── 标识符 / 关键字 ──
        if c.is_alphabetic() || c == '_' || c == '$' {
            let start = i;
            while i < n && (chars[i].is_alphanumeric() || chars[i] == '_' || chars[i] == '$') {
                i += 1;
            }
            out.push(Tok::Word(chars[start..i].iter().collect()));
            continue;
        }

        // ── 标点 / 运算符 ──
        let two: Option<String> = chars
            .get(i + 1)
            .map(|next| format!("{c}{next}"))
            .filter(|p| matches!(p.as_str(), "<>" | "!=" | ">=" | "<=" | "||" | "::"));
        if let Some(p) = two {
            i += 2;
            out.push(Tok::Punct(p));
            continue;
        }
        if "(),.*=<>+-/%|;:[]{}".contains(c) {
            i += 1;
            out.push(Tok::Punct(c.to_string()));
            continue;
        }

        return Err(format!("SQL 里出现了无法识别的字符「{c}」"));
    }

    Ok(out)
}

/// 校验一条 SQL 是否只读且单语句。
///
/// 成功返回 `Ok(())`；失败返回**全部**中文原因（至少一条），可直接展示给用户。
pub fn validate_read_only(sql: &str) -> Result<(), Vec<String>> {
    if sql.trim().is_empty() {
        return Err(vec!["SQL 为空：请先写一条 SELECT 查询".to_string()]);
    }
    let toks = match lex(sql) {
        Ok(t) => t,
        // 连词法都过不了（未闭合的引号/注释、非法字符）就没必要继续判断了。
        Err(e) => return Err(vec![e]),
    };

    let mut reasons: Vec<String> = Vec::new();

    // ① 只允许一条语句。
    let statements = count_statements(&toks);
    if statements > 1 {
        reasons.push(format!(
            "只允许执行单条查询：检测到 {statements} 条语句（分号后面还有内容）"
        ));
    }

    // ② 必须是一条 SELECT（`WITH … SELECT` 也以 WITH 开头）。
    match toks.first() {
        Some(Tok::Word(w))
            if w.eq_ignore_ascii_case("select") || w.eq_ignore_ascii_case("with") => {}
        Some(other) => reasons.push(format!(
            "只接受 SELECT 查询（或 WITH … SELECT），这条语句以 {} 开头",
            other.text()
        )),
        None => {}
    }

    // ③④ 禁用关键字 + 文件/网络/系统表访问。
    for tok in &toks {
        match tok {
            // 关键字只认未加引号的词：`"set"` 是列名，不是 SET 语句。
            Tok::Word(word) => {
                if let Some((_, reason)) = FORBIDDEN_KEYWORDS
                    .iter()
                    .find(|(kw, _)| word.eq_ignore_ascii_case(kw))
                {
                    push_once(&mut reasons, (*reason).to_string());
                }
                if let Some(reason) = forbidden_name_reason(word) {
                    push_once(&mut reasons, reason);
                }
            }
            // 危险名字（函数/表）连引用形式一起拦：`"read_parquet"(...)` 依然能读到文件。
            Tok::QuotedIdent(name) => {
                if let Some(reason) = forbidden_name_reason(name) {
                    push_once(&mut reasons, reason);
                }
            }
            _ => {}
        }
    }

    // ⑤ 表引用位置不允许字符串字面量。
    // DuckDB 的 **replacement scan** 允许把文件路径直接当表名写：
    // `SELECT * FROM '/Users/me/secret.csv'` 会真的去读那个文件（已实测）。
    // 这与「查询只能读取已导入的版本」直接冲突，所以按**位置**判定而不是按内容判定
    // ——WHERE 里出现 `'%/api/%'` 这种带斜杠的字符串是正常的，不该误伤。
    for reason in string_table_ref_reasons(&toks) {
        push_once(&mut reasons, reason);
    }

    if reasons.is_empty() {
        Ok(())
    } else {
        Err(reasons)
    }
}

/// 找出「FROM / JOIN 子句里把字符串当表名」的用法。
///
/// 只在表引用区间内判定：遇到子句结束词（WHERE / GROUP / ORDER / ON / USING …）或
/// 子查询左括号即退出，因此 `FROM (SELECT 'a/b') x` 与 `WHERE p LIKE '%/api/%'`
/// 都不会被误判。
fn string_table_ref_reasons(toks: &[Tok]) -> Vec<String> {
    const CLAUSE_END: &[&str] = &[
        "where", "group", "order", "limit", "having", "union", "window", "qualify", "offset",
        "fetch", "on", "using", "select",
    ];
    let mut reasons = Vec::new();
    let mut in_table_ref = false;
    for tok in toks {
        match tok {
            Tok::Word(w) if w.eq_ignore_ascii_case("from") || w.eq_ignore_ascii_case("join") => {
                in_table_ref = true;
            }
            Tok::Punct(p) if p == "(" || p == ")" => in_table_ref = false,
            Tok::Word(w)
                if in_table_ref && CLAUSE_END.iter().any(|k| w.eq_ignore_ascii_case(k)) =>
            {
                in_table_ref = false;
            }
            Tok::Str(text) if in_table_ref => {
                reasons.push(format!(
                    "不允许把文件路径当作表名：'{text}'（查询只能读取已导入的数据集版本，例如 v1）"
                ));
            }
            _ => {}
        }
    }
    reasons
}

/// 去掉结尾的分号（合法单语句的常见写法），保留其余文本原样。
pub(crate) fn without_trailing_semicolon(sql: &str) -> &str {
    let trimmed = sql.trim();
    match trimmed.strip_suffix(';') {
        Some(rest) => rest.trim_end(),
        None => trimmed,
    }
}

/// 语句条数（分号是分隔符，空语句不算）。
fn count_statements(toks: &[Tok]) -> usize {
    let mut count = 0usize;
    let mut has_content = false;
    for t in toks {
        if matches!(t, Tok::Punct(p) if p == ";") {
            if has_content {
                count += 1;
            }
            has_content = false;
        } else {
            has_content = true;
        }
    }
    if has_content {
        count += 1;
    }
    count
}

fn push_once(reasons: &mut Vec<String>, reason: String) {
    if !reasons.contains(&reason) {
        reasons.push(reason);
    }
}

/// 写操作 / DDL / 引擎级语句的关键字（未加引号时才判定）。
const FORBIDDEN_KEYWORDS: &[(&str, &str)] = &[
    ("insert", "INSERT 会写入数据，只读分析不允许"),
    ("update", "UPDATE 会修改数据，只读分析不允许"),
    ("delete", "DELETE 会删除数据，只读分析不允许"),
    ("merge", "MERGE 会写入数据，只读分析不允许"),
    ("drop", "DROP 会删除数据库对象，只读分析不允许"),
    ("create", "CREATE 会创建数据库对象，只读分析不允许"),
    ("alter", "ALTER 会修改表结构，只读分析不允许"),
    ("truncate", "TRUNCATE 会清空表，只读分析不允许"),
    ("grant", "GRANT 会修改权限，只读分析不允许"),
    ("revoke", "REVOKE 会修改权限，只读分析不允许"),
    ("attach", "ATTACH 会挂载外部数据库，只读分析不允许"),
    ("detach", "DETACH 会卸载数据库，只读分析不允许"),
    ("copy", "COPY 会读写文件，只读分析不允许"),
    ("pragma", "PRAGMA 会修改引擎状态，只读分析不允许"),
    ("install", "INSTALL 会安装扩展，只读分析不允许"),
    ("load", "LOAD 会加载扩展，只读分析不允许"),
    ("export", "EXPORT 会导出数据库内容，只读分析不允许"),
    ("import", "IMPORT 会导入外部数据库，只读分析不允许"),
    ("call", "CALL 会执行过程，只读分析不允许"),
    ("set", "SET 会修改会话设置，只读分析不允许"),
    ("reset", "RESET 会修改会话设置，只读分析不允许"),
];

/// 读文件 / 读网络 / 读系统表的函数名（精确匹配）。
const FORBIDDEN_FILE_NAMES: &[&str] = &[
    "read_parquet",
    "read_text",
    "read_blob",
    "glob",
    "sniff_csv",
    "httpfs",
    "http_get",
    "sqlite_scan",
    "sqlite_attach",
    "postgres_scan",
    "postgres_attach",
    "mysql_scan",
    "mysql_attach",
    "delta_scan",
    "iceberg_scan",
    "iceberg_metadata",
    "azure_scan",
];

/// 同一族的函数用前缀拦（`read_json_auto`、`parquet_metadata` …）。
const FORBIDDEN_FILE_PREFIXES: &[&str] = &[
    "read_csv",
    "read_json",
    "read_ndjson",
    "parquet_",
    "read_parquet_",
    "st_read",
    "sqlite_",
    "postgres_",
    "mysql_",
];

/// 危险名字 → 中文原因（大小写不敏感）。
fn forbidden_name_reason(name: &str) -> Option<String> {
    let lower = name.to_lowercase();
    if FORBIDDEN_FILE_NAMES.iter().any(|n| lower == *n)
        || FORBIDDEN_FILE_PREFIXES.iter().any(|p| lower.starts_with(p))
    {
        return Some(format!(
            "不允许访问文件或网络：{name}（查询只能读取已导入的数据集版本）"
        ));
    }
    if lower.starts_with("duckdb_") {
        return Some(format!("不允许读取 DuckDB 内部表/函数：{name}"));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_a_file_path_used_as_a_table_name() {
        // DuckDB 的 replacement scan：FROM 后面直接写路径会真读文件（已实测 Ok(n)）。
        for sql in [
            "SELECT * FROM '/etc/hosts'",
            "SELECT * FROM 'data.csv'",
            "SELECT a.* FROM 'x.parquet' a",
            "SELECT * FROM v1 JOIN '/tmp/secret.csv' s ON true",
            "SELECT * FROM 'a.csv', 'b.csv'",
        ] {
            let err = validate_read_only(sql).expect_err(&format!("应当拒绝：{sql}"));
            assert!(
                err.iter().any(|r| r.contains("文件路径")),
                "{sql} → {err:?}"
            );
        }
    }

    #[test]
    fn still_allows_slashes_inside_ordinary_string_literals() {
        // 反例不能误伤：字符串里带斜杠很常见，而且它读不到任何东西。
        assert!(validate_read_only("SELECT '%/api/%' AS pattern").is_ok());
        assert!(validate_read_only("SELECT * FROM v1 WHERE \"url\" LIKE '%/api/%'").is_ok());
        assert!(validate_read_only("SELECT * FROM (SELECT 'a/b' AS p) x").is_ok());
        assert!(validate_read_only("SELECT 'drop table x' AS note").is_ok());
    }

    #[test]
    fn accepts_a_plain_select() {
        assert!(validate_read_only("SELECT 1").is_ok());
        assert!(validate_read_only("select \"站点\" from v1").is_ok());
    }

    #[test]
    fn accepts_where_group_by_and_order_by() {
        let sql = "SELECT \"站点\" AS \"站点\", SUM(\"gmv\") AS \"成交额\" \
                   FROM v1 WHERE (\"站点\" = ?1) GROUP BY 1 ORDER BY \"成交额\" DESC NULLS LAST LIMIT 100";
        assert!(validate_read_only(sql).is_ok(), "应当通过");
    }

    #[test]
    fn accepts_a_cte() {
        let sql = "WITH t AS (SELECT 1 AS a) SELECT a FROM t";
        assert!(validate_read_only(sql).is_ok());
    }

    #[test]
    fn accepts_comments_and_a_trailing_semicolon() {
        let sql = "-- 取每天的成交额\n/* 只读查询 */\nSELECT 1 AS x;\n";
        assert!(validate_read_only(sql).is_ok());
        assert_eq!(without_trailing_semicolon(" SELECT 1 ; "), "SELECT 1");
    }

    #[test]
    fn semicolon_and_keywords_inside_string_literals_are_not_statements() {
        // 字面量里的分号不是语句分隔符，里面的 “DROP” 也不是关键字。
        let sql = "SELECT 'a;b' AS x, 'DROP TABLE t' AS y FROM v1";
        assert!(validate_read_only(sql).is_ok(), "字面量应当被当作普通文本");
        // 引用标识符里的危险名字才拦（那真的能读到文件）。
        assert!(validate_read_only("SELECT 'read_parquet' FROM v1").is_ok());
    }

    #[test]
    fn rejects_multiple_statements() {
        let err = validate_read_only("SELECT 1; SELECT 2").unwrap_err();
        assert_eq!(err.len(), 1);
        assert!(err[0].contains("单条查询"), "{err:?}");
        assert!(err[0].contains("2 条语句"), "{err:?}");

        // 结尾的空语句不算第二条。
        assert!(validate_read_only("SELECT 1;;").is_ok());
    }

    #[test]
    fn rejects_write_and_ddl_statements() {
        for sql in [
            "DROP TABLE t",
            "DELETE FROM t",
            "INSERT INTO t VALUES (1)",
            "UPDATE t SET a = 1",
            "TRUNCATE t",
            "CREATE TABLE t (a INT)",
            "ALTER TABLE t ADD COLUMN b INT",
            "GRANT SELECT ON t TO u",
        ] {
            let err = validate_read_only(sql).unwrap_err();
            assert!(
                err.iter().any(|m| m.contains("只读分析不允许")),
                "{sql} 应当被拒绝：{err:?}"
            );
        }
        // 多语句形式里的写操作同样拦得住（第一句是 SELECT 也一样）。
        let err = validate_read_only("SELECT 1; DROP TABLE t").unwrap_err();
        assert!(err.iter().any(|m| m.contains("DROP")), "{err:?}");
        assert!(err.iter().any(|m| m.contains("单条查询")), "{err:?}");
    }

    #[test]
    fn rejects_file_and_network_functions() {
        for sql in [
            "SELECT * FROM read_parquet('/etc/passwd')",
            "SELECT * FROM read_csv('/tmp/a.csv')",
            "SELECT * FROM read_csv_auto('/tmp/a.csv')",
            "SELECT * FROM read_json_auto('/tmp/a.json')",
            "SELECT * FROM read_text('/etc/hosts')",
            "SELECT * FROM glob('/etc/*')",
            "SELECT * FROM sniff_csv('/tmp/a.csv')",
            "SELECT * FROM parquet_scan('/tmp/a.parquet')",
            "SELECT * FROM sqlite_scan('/tmp/a.db', 't')",
            "SELECT * FROM postgres_scan('x', 't')",
            "SELECT * FROM mysql_scan('x', 't')",
            "SELECT * FROM httpfs",
        ] {
            let err = validate_read_only(sql).unwrap_err();
            assert!(
                err.iter().any(|m| m.contains("不允许访问文件或网络")),
                "{sql} 应当被拒绝：{err:?}"
            );
        }
    }

    #[test]
    fn rejects_engine_level_statements() {
        for sql in [
            "ATTACH '/tmp/x.db'",
            "DETACH x",
            "COPY t TO '/tmp/x.csv'",
            "PRAGMA database_list",
            "INSTALL httpfs",
            "LOAD httpfs",
            "EXPORT DATABASE '/tmp/x'",
            "IMPORT DATABASE '/tmp/x'",
            "CALL pragma_version()",
            "SET enable_external_access = false",
            "RESET enable_external_access",
        ] {
            let err = validate_read_only(sql).unwrap_err();
            assert!(!err.is_empty(), "{sql} 应当被拒绝");
        }
        // ATTACH 既不是 SELECT 开头，也命中关键字 —— 两条原因都要给。
        let err = validate_read_only("ATTACH '/tmp/x.db' AS x").unwrap_err();
        assert_eq!(err.len(), 2, "{err:?}");
    }

    #[test]
    fn rejects_duckdb_system_tables() {
        let err = validate_read_only("SELECT * FROM duckdb_settings()").unwrap_err();
        assert!(err[0].contains("DuckDB 内部表"), "{err:?}");
        let err = validate_read_only("SELECT * FROM \"duckdb_tables\"").unwrap_err();
        assert!(err[0].contains("DuckDB 内部表"), "{err:?}");
    }

    #[test]
    fn mixed_case_cannot_bypass_the_guard() {
        let err = validate_read_only("DeLeTe FrOm t").unwrap_err();
        assert!(err.iter().any(|m| m.contains("DELETE")), "{err:?}");

        let err = validate_read_only("select * from ReAd_PaRqUeT('/etc/passwd')").unwrap_err();
        assert!(
            err.iter().any(|m| m.contains("不允许访问文件或网络")),
            "{err:?}"
        );

        // 引用的函数名同样拦：`"read_parquet"(...)` 还是能读到文件。
        let err = validate_read_only("select * from \"read_parquet\"('/etc/passwd')").unwrap_err();
        assert!(
            err.iter().any(|m| m.contains("不允许访问文件或网络")),
            "{err:?}"
        );
    }

    #[test]
    fn reports_every_reason_at_once() {
        let err = validate_read_only("DROP TABLE t; SELECT * FROM read_parquet('/x')").unwrap_err();
        assert!(err.len() >= 3, "应当一次给出全部原因：{err:?}");
        assert!(err.iter().any(|m| m.contains("DROP")));
        assert!(err.iter().any(|m| m.contains("不允许访问文件或网络")));
        assert!(err.iter().any(|m| m.contains("单条查询")));
    }

    #[test]
    fn rejects_empty_and_malformed_sql() {
        assert!(validate_read_only("   ").unwrap_err()[0].contains("SQL 为空"));
        assert!(validate_read_only("SELECT 'abc").unwrap_err()[0].contains("没有闭合"));
        assert!(validate_read_only("SELECT 1 /* 未闭合").unwrap_err()[0].contains("块注释"));
        assert!(validate_read_only("SELECT 1 \u{1}").is_err());
    }

    #[test]
    fn quoted_identifiers_do_not_trigger_keyword_rules() {
        // 列名叫 "set" / "update" 是合法的：只有未加引号的关键字才判定。
        assert!(validate_read_only("SELECT \"set\", \"update\" FROM v1").is_ok());
    }

    #[test]
    fn lexer_splits_strings_identifiers_params_and_comments() {
        let toks = lex("SELECT \"a\"\"b\", 'it''s', ?12, 3.5e2 -- x\nFROM v1").unwrap();
        assert_eq!(
            toks,
            vec![
                Tok::Word("SELECT".into()),
                Tok::QuotedIdent("a\"b".into()),
                Tok::Punct(",".into()),
                Tok::Str("it's".into()),
                Tok::Punct(",".into()),
                Tok::Placeholder(12),
                Tok::Punct(",".into()),
                Tok::Number("3.5e2".into()),
                Tok::Word("FROM".into()),
                Tok::Word("v1".into()),
            ]
        );
    }
}
