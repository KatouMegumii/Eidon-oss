//! SQL → QueryPlan 的**受限投影**（P5 扩展：SQL 分析视图的"反向编译"）。
//!
//! 为什么要有这一层：SQL 是定义，可视化配置只是它的一种**投影**。用户手写了 SQL 之后
//! 仍然希望能看到/拖动筛选与聚合栏，所以后端要试着把 SQL 还原成 [`QueryPlan`]。
//! **还原不出来不是错误**：那就把 `plan` 置空，界面把配置栏降级为只读，并把
//! `unsupported` 里的每条中文原因显示出来——绝不假装配置和 SQL 是同步的。
//!
//! 覆盖范围（与 [`crate::services::query_sql::build_sql`] 的产出严格对齐）：
//!
//! ```text
//! SELECT <维度列 | AGG(列) [AS 别名]> [, …]
//! FROM <来源别名> [AS 别名]
//! [WHERE <(条件 AND/OR 条件)…>]
//! [GROUP BY <序号或列名> …]
//! [ORDER BY <输出列名> [ASC|DESC] [NULLS FIRST|LAST] …]
//! [LIMIT <数字 | ?n>]
//! ```
//!
//! 关键设计：
//! - **参数还原**：`build_sql` 生成的是 `?n` 占位符 + 参数数组，光看 SQL 文本无法知道取值。
//!   所以 `project` 接受 `params: &[String]`，按 `?n` 的下标把字面量换回来（顺序与
//!   `build_sql` 的绑定顺序严格一致：**先 filters，后 limit**）。缺参数就如实报 unsupported。
//! - **不引入依赖**：手写词法（复用 [`crate::services::sql_guard::lex`]）+ 递归下降。
//! - **手写变体尽量容忍**：`TRY_CAST(列 AS 类型) AS 列`（用户改过字段类型）、裸列名、
//!   `AS 别名`、`!=`、位置引用排序（`ORDER BY 2`）、无括号的 `a = 1 AND b = 2`。
//! - **超出表达能力就明确说不**：JOIN / 子查询 / UNION / CTE / 窗口函数 / CASE /
//!   `SELECT DISTINCT` / `HAVING` / `OFFSET` / `*` / 任意表达式——每条一句中文原因。
//! - **limit 的归一化**：`LIMIT 5000`（= `DEFAULT_LIMIT`）与"没写 LIMIT"语义完全一致，
//!   统一还原成 `None`，由校验器再补回 5000 —— 于是 `None → SQL → None` 是精确的往返。
//!   执行器读取时多取一行的 `+1` 是**执行细节**（用来探测截断），不属于定义，所以
//!   往返测试里 `build_sql` 的 `fetch_limit` 用计划自己的 limit。
//! - **大小写敏感性**：由 `lower(列)` 与字段类型推断（非字符串字段没有这个概念），
//!   两者合起来能精确还原 `build_sql` 的 fold 规则。

use serde::Serialize;

use crate::domain::dataset_field::FieldDtype;
use crate::domain::query_plan::{
    Aggregation, FilterOp, Logic, Measure, PlanFilter, PlanSort, QueryPlan, SortDirection,
    DEFAULT_LIMIT,
};
use crate::services::query_plan::default_alias;
use crate::services::sql_analysis::SqlSource;
use crate::services::sql_guard::{lex, Tok};

/// 投影结果（直接作为 IPC 返回值，所以带 `Serialize`）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct SqlProjection {
    /// 能完全还原成可视化配置时给出；否则 `None`（界面据此把配置栏降级为只读）。
    pub plan: Option<QueryPlan>,
    /// 无法表达的结构，每条一句中文（例如「包含 JOIN」/「包含窗口函数」/「包含 CTE」）。
    pub unsupported: Vec<String>,
    /// 解析出的来源别名（对应哪个版本）。
    pub source_aliases: Vec<String>,
}

/// 把一条 SQL 投影成 [`QueryPlan`]。
///
/// `params` 是这条 SQL 里的 `?n` 取值（由 `build_sql` 生成时就是同一份数组）；
/// 手写 SQL 里没有占位符时传空切片即可。
pub fn project(sql: &str, sources: &[SqlSource], params: &[String]) -> SqlProjection {
    let toks = match lex(sql) {
        Ok(toks) => toks,
        Err(e) => {
            return SqlProjection {
                plan: None,
                unsupported: vec![format!("SQL 无法解析：{e}")],
                source_aliases: Vec::new(),
            }
        }
    };
    let source_aliases = scan_aliases(&toks, sources);
    let mut parser = Parser {
        pos: 0,
        toks,
        sources,
        params,
        unsupported: Vec::new(),
    };
    let plan = parser.parse();
    SqlProjection {
        plan,
        unsupported: parser.unsupported,
        source_aliases,
    }
}

/// 这条 SQL 提到了哪些来源（按出现顺序；整条 SQL 扫描，失败路径也能给出血缘）。
fn scan_aliases(toks: &[Tok], sources: &[SqlSource]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for tok in toks {
        let name = match tok {
            Tok::Word(w) | Tok::QuotedIdent(w) => w,
            _ => continue,
        };
        if let Some(source) = sources
            .iter()
            .find(|s| s.alias.eq_ignore_ascii_case(name.trim()))
        {
            if !out.iter().any(|a| a.eq_ignore_ascii_case(&source.alias)) {
                out.push(source.alias.clone());
            }
        }
    }
    out
}

/// SELECT 列表里的一项。
#[derive(Debug, Clone)]
enum SelectItem {
    Dimension {
        name: String,
    },
    Measure {
        field: String,
        agg: Aggregation,
        /// SQL 里写的输出别名；**等于默认名时归一成 `None`**，交给既有默认规则。
        alias: Option<String>,
    },
}

impl SelectItem {
    /// 这一项的输出列名（与校验器算出来的完全一致）。
    fn output(&self) -> String {
        match self {
            SelectItem::Dimension { name } => name.clone(),
            SelectItem::Measure { field, agg, alias } => alias.clone().unwrap_or_else(|| {
                default_alias(&Measure {
                    field: field.clone(),
                    agg: *agg,
                    alias: None,
                })
            }),
        }
    }
}

/// WHERE 条件的语法树（负责还原 `PlanFilter` 只能左结合的表示）。
enum Node {
    Leaf(PlanFilter),
    And(Box<Node>, Box<Node>),
    Or(Box<Node>, Box<Node>),
    /// 已经记录了原因，无法还原。
    Bad,
}

/// 条件的一侧：列、字面量或参数。
enum Operand {
    Column { name: String, folded: bool },
    Literal(String),
    Bad,
}

/// 子句关键字：`FROM v1 x` 之后出现的这些词是子句，不是表别名。
const CLAUSE_KEYWORDS: &[&str] = &[
    // `from` 必须在这里：`SELECT \"site\" FROM v1` 这种**不带别名**的普通写法，
    // 否则会被当成"把 site 重命名为 FROM"，整条 SQL 直接无法还原（真踩到过）。
    "from",
    "select",
    "as",
    "on",
    "using",
    "cross",
    "inner",
    "left",
    "right",
    "full",
    "natural",
    "where",
    "group",
    "order",
    "limit",
    "offset",
    "having",
    "qualify",
    "window",
    "union",
    "intersect",
    "except",
    "join",
    "inner",
    "left",
    "right",
    "full",
    "cross",
    "natural",
    "on",
    "using",
    "as",
];

struct Parser<'a> {
    pos: usize,
    toks: Vec<Tok>,
    sources: &'a [SqlSource],
    params: &'a [String],
    unsupported: Vec<String>,
}

impl Parser<'_> {
    // ── 记号读写 ────────────────────────────────────────────────────────────

    /// 取当前记号（**克隆**）：记号很小，而借用它会和 `self.pos += 1` / `self.fail`
    /// 打架；整条 SQL 也就几百个记号，克隆的代价可以忽略。
    fn peek(&self) -> Option<Tok> {
        self.toks.get(self.pos).cloned()
    }

    fn peek_at(&self, offset: usize) -> Option<Tok> {
        self.toks.get(self.pos + offset).cloned()
    }

    fn peek_word(&self, kw: &str) -> bool {
        matches!(self.peek(), Some(Tok::Word(w)) if w.eq_ignore_ascii_case(kw))
    }

    fn peek_word_at(&self, offset: usize, kw: &str) -> bool {
        matches!(self.peek_at(offset), Some(Tok::Word(w)) if w.eq_ignore_ascii_case(kw))
    }

    fn eat_word(&mut self, kw: &str) -> bool {
        if self.peek_word(kw) {
            self.pos += 1;
            true
        } else {
            false
        }
    }

    fn peek_punct(&self, p: &str) -> bool {
        matches!(self.peek(), Some(Tok::Punct(x)) if x == p)
    }

    fn eat_punct(&mut self, p: &str) -> bool {
        if self.peek_punct(p) {
            self.pos += 1;
            true
        } else {
            false
        }
    }

    /// 记录一条"无法还原"的原因（去重，顺序保留）。
    fn fail(&mut self, reason: impl Into<String>) {
        let reason = reason.into();
        if !self.unsupported.contains(&reason) {
            self.unsupported.push(reason);
        }
    }

    /// 记号片段（错误信息里回显，避免整条 SQL 到处出现）。
    fn snippet(&self, from: usize, len: usize) -> String {
        let end = (from + len).min(self.toks.len());
        self.toks[from..end]
            .iter()
            .map(|t| t.text())
            .collect::<Vec<_>>()
            .join(" ")
    }

    // ── 主流程 ──────────────────────────────────────────────────────────────

    fn parse(&mut self) -> Option<QueryPlan> {
        if let Some(reason) = self.prescan() {
            self.fail(reason);
            return None;
        }

        if !self.eat_word("select") {
            self.fail("只支持 SELECT 查询（或 WITH … SELECT）");
            return None;
        }
        let items = self.parse_select_list();
        if !self.eat_word("from") {
            self.fail("SELECT 必须带 FROM（指定数据来源）");
            return None;
        }
        let version_id = self.parse_table_ref()?;

        let mut filters: Vec<PlanFilter> = Vec::new();
        if self.eat_word("where") {
            let node = self.parse_or_expr();
            self.flatten(node, Logic::And, &mut filters);
        }

        let group: Vec<usize> = if self.eat_word("group") {
            if !self.eat_word("by") {
                self.fail("GROUP 后面缺少 BY");
            }
            self.parse_group_list(&items)
        } else {
            Vec::new()
        };

        let order_by = if self.eat_word("order") {
            if !self.eat_word("by") {
                self.fail("ORDER 后面缺少 BY");
            }
            self.parse_order_list(&items)
        } else {
            Vec::new()
        };

        let limit = if self.eat_word("limit") {
            self.parse_limit()
        } else {
            None
        };

        if self.eat_word("offset") {
            self.fail("包含 OFFSET，可视化配置无法表达");
        }
        if self.peek().is_some() {
            let tail = self.snippet(self.pos, 3);
            self.fail(format!("语句末尾有无法还原的内容：{tail}"));
        }

        // ── 维度 / 指标的集合与 GROUP BY 必须自洽 ──
        let dimensions: Vec<String> = items
            .iter()
            .filter_map(|i| match i {
                SelectItem::Dimension { name } => Some(name.clone()),
                SelectItem::Measure { .. } => None,
            })
            .collect();
        let measures: Vec<Measure> = items
            .iter()
            .filter_map(|i| match i {
                SelectItem::Measure { field, agg, alias } => Some(Measure {
                    field: field.clone(),
                    agg: *agg,
                    alias: alias.clone(),
                }),
                SelectItem::Dimension { .. } => None,
            })
            .collect();

        if dimensions.is_empty() && measures.is_empty() {
            self.fail("SELECT 列表里没有能还原的维度或指标");
        }
        let dimension_ordinals: Vec<usize> = items
            .iter()
            .enumerate()
            .filter(|(_, item)| matches!(item, SelectItem::Dimension { .. }))
            .map(|(i, _)| i + 1)
            .collect();
        if !measures.is_empty() && !dimension_ordinals.is_empty() && group.is_empty() {
            self.fail("含聚合的查询缺少 GROUP BY（可视化配置要求维度与分组一致）");
        }
        if !group.is_empty() {
            let mut got = group.clone();
            got.sort_unstable();
            got.dedup();
            let mut want = dimension_ordinals.clone();
            want.sort_unstable();
            if got != want {
                self.fail("GROUP BY 与维度集合不一致（只能按 SELECT 里的维度列分组）");
            }
        }

        if !self.unsupported.is_empty() {
            return None;
        }
        Some(QueryPlan {
            // 投影只还原"维度和指标"：计算列（自定义字段）是图表侧的派生层，
            // 手写 SQL 里它就是普通的一列，投影不猜它的来历。
            calc: Vec::new(),
            version_id,
            dimensions,
            measures,
            filters,
            order_by,
            // `LIMIT 5000`（默认上限）归一成 `None`：与"没写 LIMIT"语义完全一致，
            // 由校验器再补回默认值。这样 `None → SQL → None` 的往返不会凭空多出一个值。
            limit: limit.filter(|n| *n != DEFAULT_LIMIT),
            rank: None,
        })
    }

    /// 一眼能认出、且与"单表 SELECT"结构冲突的写法，先给出明确原因。
    fn prescan(&self) -> Option<String> {
        let mut reason: Option<String> = None;
        for (i, tok) in self.toks.iter().enumerate() {
            let Tok::Word(word) = tok else { continue };
            let lower = word.to_lowercase();
            let hit = |r: &str, slot: &mut Option<String>| {
                if slot.is_none() {
                    *slot = Some(r.to_string());
                }
            };
            match lower.as_str() {
                "with" if i == 0 => hit("包含 CTE（WITH … SELECT）", &mut reason),
                "join" => hit("包含 JOIN（多表连接）", &mut reason),
                "union" | "intersect" | "except" => {
                    hit("包含 UNION / INTERSECT / EXCEPT 集合运算", &mut reason)
                }
                "over" => hit("包含窗口函数（OVER）", &mut reason),
                "case" => hit("包含 CASE 表达式", &mut reason),
                "having" => hit("包含 HAVING", &mut reason),
                "offset" => hit("包含 OFFSET", &mut reason),
                // `COUNT(DISTINCT 列)` 是支持的，只有 `SELECT DISTINCT` 不行。
                "distinct"
                    if i > 0
                        && self.peek_at(i - 1).is_some_and(
                            |p| matches!(p, Tok::Word(w) if w.eq_ignore_ascii_case("select")),
                        ) =>
                {
                    hit(
                        "包含 SELECT DISTINCT（只支持 COUNT(DISTINCT 列)）",
                        &mut reason,
                    )
                }
                // 第二个 SELECT 说明有子查询（WITH 已经单独报过）。
                "select"
                    if i > 0
                        && !self.toks[..i].iter().any(
                            |t| matches!(t, Tok::Word(w) if w.eq_ignore_ascii_case("with")),
                        ) =>
                {
                    hit("包含子查询", &mut reason)
                }
                _ => {}
            }
            if reason.is_some() {
                return reason;
            }
        }
        reason
    }

    // ── SELECT 列表 ─────────────────────────────────────────────────────────

    fn parse_select_list(&mut self) -> Vec<SelectItem> {
        let mut items: Vec<SelectItem> = Vec::new();
        loop {
            if self.peek().is_none() || self.peek_word("from") {
                break;
            }
            if let Some(item) = self.parse_select_item() {
                items.push(item);
            } else {
                self.skip_to_item_end();
            }
            if self.eat_punct(",") {
                continue;
            }
            break;
        }
        items
    }

    fn parse_select_item(&mut self) -> Option<SelectItem> {
        let start = self.pos;
        // `SELECT *`：没有字段清单，无法还原成维度/指标。
        if self.peek_punct("*") {
            self.pos += 1;
            self.fail("包含 * 选择全部列（请显式列出字段与聚合）");
            return None;
        }

        // 聚合指标：SUM / AVG / MIN / MAX / COUNT[(DISTINCT) 列]
        if let Some(agg) = self.peek_aggregation() {
            self.pos += 1;
            if !self.eat_punct("(") {
                self.fail(format!(
                    "聚合函数 {} 的写法无法还原：{}",
                    agg.as_str(),
                    self.snippet(start, 4)
                ));
                return None;
            }
            let distinct = self.eat_word("distinct");
            if self.peek_punct("*") {
                self.pos += 1;
                self.eat_punct(")");
                self.fail("COUNT(*) 没有指定字段，可视化配置无法表达（请写成 COUNT(某个字段)）");
                return None;
            }
            let (field, _) = self.parse_column_ref()?;
            if !self.eat_punct(")") {
                self.fail(format!("聚合函数缺少右括号：{}", self.snippet(start, 6)));
                return None;
            }
            let agg = if distinct {
                if agg != Aggregation::Count {
                    self.fail("只有 COUNT(DISTINCT 列) 支持 DISTINCT 去重");
                    return None;
                }
                Aggregation::CountDistinct
            } else {
                agg
            };
            let alias = self.parse_optional_alias();
            if !self.at_item_boundary() {
                self.fail(format!(
                    "SELECT 里包含不支持的表达式：{}",
                    self.snippet(start, 6)
                ));
                self.skip_to_item_end();
                return None;
            }
            let default = default_alias(&Measure {
                field: field.clone(),
                agg,
                alias: None,
            });
            return Some(SelectItem::Measure {
                field,
                agg,
                // SQL 里的别名等于默认名时归一成 None —— `build_sql` 写别名时并不区分
                // "用户显式写了默认名" 与 "没写别名"，两者输出列名完全一样。
                alias: alias.filter(|a| *a != default),
            });
        }

        // 维度列：裸列名，或用户改过字段类型时的 `TRY_CAST(列 AS 类型)`。
        if let Some((name, ident)) = self.parse_column_ref() {
            let alias = self.parse_optional_alias();
            if let Some(alias) = alias {
                if alias != ident {
                    self.fail(format!(
                        "维度列「{ident}」被重命名为「{alias}」，无法还原成字段"
                    ));
                }
            }
            // 列名后面还有运算符/字面量 → 这一项其实是表达式（如 `gmv + 1`）。
            if !self.at_item_boundary() {
                self.fail(format!(
                    "SELECT 里包含不支持的表达式：{}",
                    self.snippet(start, 4)
                ));
                self.skip_to_item_end();
                return None;
            }
            return Some(SelectItem::Dimension { name });
        }

        // 其它一切：函数调用、算术、窗口、字符串字面量…
        self.pos = start;
        if let Some(Tok::Word(w)) = self.peek() {
            if self
                .peek_at(1)
                .map(|t| matches!(t, Tok::Punct(p) if p == "("))
                == Some(true)
            {
                self.fail(format!("SELECT 里的函数调用「{w}」无法还原成维度或指标"));
                self.skip_to_item_end();
                return None;
            }
        }
        self.fail(format!(
            "SELECT 里包含不支持的表达式：{}",
            self.snippet(start, 3)
        ));
        self.skip_to_item_end();
        None
    }

    /// 聚合函数名 → 枚举。
    fn peek_aggregation(&self) -> Option<Aggregation> {
        let Tok::Word(w) = self.peek()? else {
            return None;
        };
        let lower = w.to_lowercase();
        let agg = match lower.as_str() {
            "sum" => Aggregation::Sum,
            "avg" => Aggregation::Avg,
            "min" => Aggregation::Min,
            "max" => Aggregation::Max,
            "count" => Aggregation::Count,
            _ => return None,
        };
        // 只有后面紧跟 `(` 才算聚合调用（字段恰好叫 sum 时不至于误判成聚合）。
        if !self.peek_punct_at(1, "(") {
            return None;
        }
        Some(agg)
    }

    fn peek_punct_at(&self, offset: usize, p: &str) -> bool {
        matches!(self.peek_at(offset), Some(Tok::Punct(x)) if x == p)
    }

    /// 读一个名字：`列名`，或 `表别名.列名`（取最后一段，与单表语义一致）。
    fn read_name(&mut self) -> Option<String> {
        let mut name = match self.peek() {
            Some(Tok::Word(w)) | Some(Tok::QuotedIdent(w)) => {
                self.pos += 1;
                w
            }
            _ => return None,
        };
        while self.peek_punct(".") {
            self.pos += 1;
            name = match self.peek() {
                Some(Tok::Word(w)) | Some(Tok::QuotedIdent(w)) => {
                    self.pos += 1;
                    w
                }
                _ => return None,
            };
        }
        Some(name)
    }

    /// 一项是否已经完整结束（后面只可能是逗号或 FROM）。
    fn at_item_boundary(&self) -> bool {
        match self.peek() {
            None => true,
            Some(Tok::Punct(p)) if p == "," => true,
            Some(Tok::Word(w)) if w.eq_ignore_ascii_case("from") => true,
            _ => false,
        }
    }

    /// 列引用：`列名` 或 `TRY_CAST(列名 AS 类型)`（返回 "维度名" 与"SQL 里写的列名"）。
    fn parse_column_ref(&mut self) -> Option<(String, String)> {
        if self.peek_word("try_cast") {
            self.pos += 1;
            self.eat_punct("(");
            let (name, ident) = self.parse_column_ref()?;
            // 跳过 `AS 类型`
            while let Some(tok) = self.peek() {
                if matches!(tok, Tok::Punct(p) if p == ")") {
                    self.pos += 1;
                    return Some((name, ident));
                }
                self.pos += 1;
            }
            self.fail("TRY_CAST(...) 缺少右括号");
            return None;
        }
        match self.read_name() {
            Some(name) => Some((name.clone(), name)),
            None => {
                let snippet = self.snippet(self.pos, 2);
                self.fail(format!("此处不是列名：{snippet}"));
                None
            }
        }
    }

    /// `AS 别名`（也可省 AS；别名可以裸写或加引号）。
    fn parse_optional_alias(&mut self) -> Option<String> {
        let had_as = self.eat_word("as");
        match self.peek() {
            Some(Tok::QuotedIdent(w)) => {
                let alias = w.clone();
                self.pos += 1;
                Some(alias)
            }
            Some(Tok::Word(w))
                if had_as || !CLAUSE_KEYWORDS.contains(&w.to_lowercase().as_str()) =>
            {
                let alias = w.clone();
                self.pos += 1;
                Some(alias)
            }
            _ => None,
        }
    }

    /// 出错后跳到这一项的结尾，避免卡在同一个记号上。
    fn skip_to_item_end(&mut self) {
        let mut depth = 0i32;
        while let Some(tok) = self.peek() {
            match tok {
                Tok::Punct(p) if p == "(" => {
                    depth += 1;
                    self.pos += 1;
                }
                Tok::Punct(p) if p == ")" => {
                    if depth == 0 {
                        return;
                    }
                    depth -= 1;
                    self.pos += 1;
                }
                Tok::Punct(p) if p == "," && depth == 0 => return,
                Tok::Word(w) if depth == 0 && w.eq_ignore_ascii_case("from") => return,
                _ => self.pos += 1,
            }
        }
    }

    // ── FROM ────────────────────────────────────────────────────────────────

    fn parse_table_ref(&mut self) -> Option<String> {
        let name = match self.peek() {
            Some(Tok::Word(w)) | Some(Tok::QuotedIdent(w)) => w.clone(),
            _ => {
                self.fail("FROM 后面必须是数据来源别名");
                return None;
            }
        };
        self.pos += 1;

        // 表函数：`read_parquet(...)` 之类（guard 已经拦过，这里给一条能还原的说明）。
        if self.peek_punct("(") {
            self.fail(format!(
                "FROM 里出现表函数「{name}」，只允许引用数据来源别名"
            ));
            return None;
        }
        // 多表：`FROM v1, v2`
        if self.peek_punct(",") {
            self.fail("FROM 里出现多个表（逗号连接），可视化配置无法表达");
            return None;
        }
        // `schema.table` 形式
        if self.peek_punct(".") {
            self.fail(format!("不支持限定名「{name}.…」，只能引用数据来源别名"));
            return None;
        }
        // 可选的表别名（`FROM v1 a`）——单表时它不影响语义。
        self.eat_word("as");
        if let Some(Tok::Word(w)) = self.peek() {
            if !CLAUSE_KEYWORDS.contains(&w.to_lowercase().as_str()) {
                self.pos += 1;
            }
        }

        match self
            .sources
            .iter()
            .find(|s| s.alias.eq_ignore_ascii_case(&name))
        {
            Some(source) => Some(source.version_id.clone()),
            None => {
                let available: Vec<&str> = self.sources.iter().map(|s| s.alias.as_str()).collect();
                self.fail(format!(
                    "未知的数据来源「{name}」（可用别名：{}）",
                    available.join("、")
                ));
                None
            }
        }
    }

    // ── WHERE ───────────────────────────────────────────────────────────────

    fn parse_or_expr(&mut self) -> Node {
        let mut left = self.parse_and_expr();
        while self.peek_word("or") {
            self.pos += 1;
            let right = self.parse_and_expr();
            left = Node::Or(Box::new(left), Box::new(right));
        }
        left
    }

    fn parse_and_expr(&mut self) -> Node {
        let mut left = self.parse_unary_expr();
        while self.peek_word("and") {
            self.pos += 1;
            let right = self.parse_unary_expr();
            left = Node::And(Box::new(left), Box::new(right));
        }
        left
    }

    fn parse_unary_expr(&mut self) -> Node {
        if self.eat_punct("(") {
            let inner = self.parse_or_expr();
            if !self.eat_punct(")") {
                self.fail(format!("条件的括号没有闭合：{}", self.snippet(self.pos, 3)));
            }
            return inner;
        }
        self.parse_condition()
    }

    /// 把语法树摊平成 `PlanFilter` 列表（每个条件带"与前一条的连接词"）。
    ///
    /// `pending` 是这段子树作为一个右操作数时该带的连接词。`PlanFilter` 的表示只能表达
    /// **左结合**链（`((c1 AND c2) OR c3)`），所以右侧必须是单个条件；出现
    /// `A AND (B OR C)` 这类需要右结合/深层混合的结构时如实报 unsupported。
    fn flatten(&mut self, node: Node, pending: Logic, out: &mut Vec<PlanFilter>) {
        match node {
            Node::Leaf(mut filter) => {
                filter.logic = pending;
                out.push(filter);
            }
            Node::Bad => {}
            Node::And(left, right) => self.flatten_binary(*left, *right, Logic::And, pending, out),
            Node::Or(left, right) => self.flatten_binary(*left, *right, Logic::Or, pending, out),
        }
    }

    fn flatten_binary(
        &mut self,
        left: Node,
        right: Node,
        logic: Logic,
        pending: Logic,
        out: &mut Vec<PlanFilter>,
    ) {
        self.flatten(left, pending, out);
        match right {
            Node::Leaf(mut filter) => {
                filter.logic = logic;
                out.push(filter);
            }
            other => {
                self.fail("WHERE 的括号嵌套无法还原成可视化筛选条件（条件之间只能左结合）");
                self.flatten(other, logic, out);
            }
        }
    }

    /// 单个条件。
    fn parse_condition(&mut self) -> Node {
        let start = self.pos;

        // NOT contains(...) / NOT starts_with(...) / NOT ends_with(...)
        let negated = self.peek_word("not") && self.peek_at(1).is_some_and(|t| {
            matches!(t, Tok::Word(w) if matches!(w.to_lowercase().as_str(), "contains" | "starts_with" | "ends_with"))
        });
        if negated {
            self.pos += 1;
        }

        if let Some(kind) = self.peek_string_func() {
            self.pos += 1;
            if !self.eat_punct("(") {
                self.fail(format!("函数 {} 的写法无法还原", kind.as_str()));
                return Node::Bad;
            }
            let (name, folded) = match self.parse_operand() {
                Operand::Column { name, folded } => (name, folded),
                _ => {
                    self.fail("字符串匹配函数的第一个参数必须是字段".to_string());
                    return Node::Bad;
                }
            };
            if !self.eat_punct(",") {
                self.fail("字符串匹配函数需要两个参数".to_string());
                return Node::Bad;
            }
            let value = match self.parse_operand() {
                Operand::Literal(v) => v,
                _ => {
                    self.fail("字符串匹配函数的第二个参数必须是取值".to_string());
                    return Node::Bad;
                }
            };
            if !self.eat_punct(")") {
                self.fail("字符串匹配函数缺少右括号".to_string());
                return Node::Bad;
            }
            let op = match (kind, negated) {
                (StringFunc::Contains, false) => FilterOp::Contains,
                (StringFunc::Contains, true) => FilterOp::NotContains,
                (StringFunc::StartsWith, false) => FilterOp::StartsWith,
                (StringFunc::EndsWith, false) => FilterOp::EndsWith,
                (StringFunc::StartsWith, true) | (StringFunc::EndsWith, true) => {
                    self.fail("只有 NOT contains(...) 形式的取反可以还原".to_string());
                    return Node::Bad;
                }
            };
            return Node::Leaf(PlanFilter {
                case_sensitive: self.case_sensitive(&name, folded),
                field: name,
                op,
                value: Some(value),
                values: Vec::new(),
                logic: Logic::And,
            });
        }

        // 列 比较运算符 取值
        let (name, folded) = match self.parse_operand() {
            Operand::Column { name, folded } => (name, folded),
            Operand::Literal(_) => {
                self.fail("筛选条件左边必须是字段".to_string());
                self.skip_to_condition_end();
                return Node::Bad;
            }
            Operand::Bad => {
                self.skip_to_condition_end();
                return Node::Bad;
            }
        };

        if self.eat_word("is") {
            let not = self.eat_word("not");
            if !self.eat_word("null") {
                self.fail(format!(
                    "IS 只支持 IS NULL / IS NOT NULL：{}",
                    self.snippet(start, 4)
                ));
                return Node::Bad;
            }
            return Node::Leaf(PlanFilter {
                // IS NULL / IS NOT NULL 不比较取值，`case_sensitive` 对它没有意义；
                // `build_sql` 也不会为它生成 `lower(...)`，所以固定为默认值。
                case_sensitive: false,
                field: name,
                op: if not {
                    FilterOp::IsNotNull
                } else {
                    FilterOp::IsNull
                },
                value: None,
                values: Vec::new(),
                logic: Logic::And,
            });
        }

        let not_in = self.peek_word("not") && self.peek_word_at(1, "in");
        if not_in {
            self.pos += 1;
        }
        if self.eat_word("in") {
            if !self.eat_punct("(") {
                self.fail("IN 后面需要括号包裹的候选值".to_string());
                return Node::Bad;
            }
            let mut values: Vec<String> = Vec::new();
            loop {
                if self.eat_punct(")") {
                    break;
                }
                if self.peek().is_none() {
                    self.fail("IN 的括号没有闭合".to_string());
                    return Node::Bad;
                }
                match self.parse_operand() {
                    Operand::Literal(v) => values.push(v),
                    _ => {
                        self.fail("IN 的候选值必须是字面量".to_string());
                        return Node::Bad;
                    }
                }
                if !self.eat_punct(",") && !self.peek_punct(")") {
                    self.fail("IN 的候选值之间需要逗号".to_string());
                    return Node::Bad;
                }
            }
            if values.is_empty() {
                self.fail("IN 至少需要一个候选值".to_string());
                return Node::Bad;
            }
            return Node::Leaf(PlanFilter {
                case_sensitive: self.case_sensitive(&name, folded),
                field: name,
                op: if not_in {
                    FilterOp::NotIn
                } else {
                    FilterOp::In
                },
                value: None,
                values,
                logic: Logic::And,
            });
        }

        if let Some(word) = self.peek_word_text() {
            if matches!(
                word.to_lowercase().as_str(),
                "like" | "ilike" | "between" | "similar"
            ) {
                self.fail(format!("不支持的筛选写法 {}", word.to_uppercase()));
                self.skip_to_condition_end();
                return Node::Bad;
            }
        }

        let Some(op) = self.peek_comparison() else {
            self.fail(format!("不支持的筛选条件：{}", self.snippet(start, 4)));
            self.skip_to_condition_end();
            return Node::Bad;
        };
        self.pos += 1;

        let rhs = self.parse_operand();
        let (field, value) = match rhs {
            Operand::Literal(v) => (name, v),
            Operand::Column { name: other, .. } => {
                // 列与列比较：可视化配置只能表达"字段 与 取值"。
                self.fail(format!("不支持列与列比较（{name} 与 {other}）"));
                self.skip_to_condition_end();
                return Node::Bad;
            }
            Operand::Bad => return Node::Bad,
        };

        Node::Leaf(PlanFilter {
            case_sensitive: self.case_sensitive(&field, folded),
            field,
            op,
            value: Some(value),
            values: Vec::new(),
            logic: Logic::And,
        })
    }

    /// 字符串匹配函数名。
    fn peek_string_func(&self) -> Option<StringFunc> {
        let Tok::Word(w) = self.peek()? else {
            return None;
        };
        match w.to_lowercase().as_str() {
            "contains" => Some(StringFunc::Contains),
            "starts_with" => Some(StringFunc::StartsWith),
            "ends_with" => Some(StringFunc::EndsWith),
            _ => None,
        }
    }

    fn peek_word_text(&self) -> Option<String> {
        match self.peek() {
            Some(Tok::Word(w)) => Some(w.clone()),
            _ => None,
        }
    }

    fn peek_comparison(&self) -> Option<FilterOp> {
        let Some(Tok::Punct(p)) = self.peek() else {
            return None;
        };
        match p.as_str() {
            "=" => Some(FilterOp::Eq),
            "<>" | "!=" => Some(FilterOp::Ne),
            ">" => Some(FilterOp::Gt),
            ">=" => Some(FilterOp::Ge),
            "<" => Some(FilterOp::Lt),
            "<=" => Some(FilterOp::Le),
            _ => None,
        }
    }

    fn skip_to_condition_end(&mut self) {
        let mut depth = 0i32;
        while let Some(tok) = self.peek() {
            match tok {
                Tok::Punct(p) if p == "(" => {
                    depth += 1;
                    self.pos += 1;
                }
                Tok::Punct(p) if p == ")" => {
                    if depth == 0 {
                        return;
                    }
                    depth -= 1;
                    self.pos += 1;
                }
                Tok::Word(w)
                    if depth == 0
                        && (w.eq_ignore_ascii_case("and")
                            || w.eq_ignore_ascii_case("or")
                            || w.eq_ignore_ascii_case("group")
                            || w.eq_ignore_ascii_case("order")
                            || w.eq_ignore_ascii_case("limit")) =>
                {
                    return
                }
                _ => self.pos += 1,
            }
        }
    }

    /// 一侧取值：`列`、`lower(列)`、`TRY_CAST(?n AS 类型)`、字面量、`?n`。
    fn parse_operand(&mut self) -> Operand {
        // lower(...)：字符串大小写不敏感比较（`build_sql` 的 fold）
        if self.peek_word("lower") && self.peek_punct_at(1, "(") {
            self.pos += 2;
            let inner = self.parse_operand();
            if !self.eat_punct(")") {
                self.fail("lower(...) 缺少右括号");
                return Operand::Bad;
            }
            return match inner {
                Operand::Column { name, .. } => Operand::Column { name, folded: true },
                other => other,
            };
        }
        // 参数还原：`?n` 直接取 params，`TRY_CAST(?n AS 类型)` 剥掉 CAST
        if self.peek_word("try_cast") && self.peek_punct_at(1, "(") {
            self.pos += 2;
            let inner = self.parse_operand();
            // 跳过 `AS 类型`（类型名可能带括号，如 DECIMAL(18,2)）
            let mut depth = 0i32;
            while let Some(tok) = self.peek() {
                match tok {
                    Tok::Punct(p) if p == "(" => {
                        depth += 1;
                        self.pos += 1;
                    }
                    Tok::Punct(p) if p == ")" => {
                        if depth == 0 {
                            self.pos += 1;
                            return inner;
                        }
                        depth -= 1;
                        self.pos += 1;
                    }
                    _ => self.pos += 1,
                }
            }
            self.fail("TRY_CAST(...) 缺少右括号");
            return Operand::Bad;
        }

        match self.peek() {
            Some(Tok::Word(w)) if w.eq_ignore_ascii_case("null") => {
                self.pos += 1;
                Operand::Bad
            }
            // 布尔字面量：DuckDB 里 TRUE/FALSE 是取值，不是列名。
            Some(Tok::Word(w))
                if w.eq_ignore_ascii_case("true") || w.eq_ignore_ascii_case("false") =>
            {
                self.pos += 1;
                Operand::Literal(w)
            }
            Some(Tok::Word(_)) | Some(Tok::QuotedIdent(_)) => match self.read_name() {
                Some(name) => Operand::Column {
                    name,
                    folded: false,
                },
                None => Operand::Bad,
            },
            Some(Tok::Str(s)) => {
                let value = s.clone();
                self.pos += 1;
                Operand::Literal(value)
            }
            Some(Tok::Number(n)) => {
                let value = n.clone();
                self.pos += 1;
                Operand::Literal(value)
            }
            Some(Tok::Placeholder(idx)) => {
                self.pos += 1;
                match idx.checked_sub(1).and_then(|i| self.params.get(i)) {
                    Some(v) => Operand::Literal(v.clone()),
                    None => {
                        self.fail(format!(
                            "SQL 里用了参数占位符 ?{idx}，但没有提供对应取值（无法还原筛选条件）"
                        ));
                        Operand::Bad
                    }
                }
            }
            _ => {
                let snippet = self.snippet(self.pos, 2);
                self.fail(format!("无法还原的表达式：{snippet}"));
                Operand::Bad
            }
        }
    }

    /// 大小写敏感性：`lower(列)` 说明 SQL 是不区分大小写的比较；非字符串字段没有这个概念。
    fn case_sensitive(&self, field: &str, folded: bool) -> bool {
        match self.field_dtype(field) {
            Some(FieldDtype::String) => !folded,
            Some(_) => false,
            // 字段不在任何来源里：按文本推断（反正执行/校验时也会报"字段不存在"）。
            None => !folded,
        }
    }

    fn field_dtype(&self, field: &str) -> Option<FieldDtype> {
        for source in self.sources {
            if let Some((_, _, dtype)) = source
                .source
                .visible
                .iter()
                .find(|(_, name, _)| name == field)
            {
                return Some(dtype.clone());
            }
        }
        None
    }

    // ── GROUP BY / ORDER BY / LIMIT ─────────────────────────────────────────

    /// GROUP BY：序号（`1, 2`）或列名。返回 1 起的 SELECT 序号。
    fn parse_group_list(&mut self, items: &[SelectItem]) -> Vec<usize> {
        let mut out: Vec<usize> = Vec::new();
        loop {
            match self.peek() {
                Some(Tok::Number(n)) => {
                    let ordinal = n.parse::<usize>().unwrap_or(0);
                    self.pos += 1;
                    if ordinal == 0 || ordinal > items.len() {
                        self.fail(format!("GROUP BY 的序号 {n} 超出了 SELECT 列表范围"));
                    } else {
                        out.push(ordinal);
                    }
                }
                Some(Tok::Word(w)) | Some(Tok::QuotedIdent(w)) => {
                    let name = w.clone();
                    self.pos += 1;
                    match items.iter().position(|i| i.output() == name) {
                        Some(i) => out.push(i + 1),
                        None => self.fail(format!("GROUP BY 引用了不存在的列「{name}」")),
                    }
                }
                _ => {
                    let snippet = self.snippet(self.pos, 2);
                    self.fail(format!("GROUP BY 里无法还原的内容：{snippet}"));
                    self.skip_to_item_end();
                    break;
                }
            }
            if !self.eat_punct(",") {
                break;
            }
        }
        out
    }

    /// ORDER BY：输出列名（或序号）+ 方向 + NULLS。
    ///
    /// 没有写 `NULLS FIRST/LAST` 时按 SQL 的默认语义推断（`ASC` → NULLS LAST，
    /// `DESC` → NULLS FIRST），而不是照搬 `PlanSort` 的字段默认值——`build_sql` 永远显式
    /// 写出 NULLS，所以往返不受影响，手写变体也能还原成它真正的意思。
    fn parse_order_list(&mut self, items: &[SelectItem]) -> Vec<PlanSort> {
        let mut out: Vec<PlanSort> = Vec::new();
        let outputs: Vec<String> = items.iter().map(|i| i.output()).collect();
        loop {
            if self.peek().is_none() || self.peek_word("limit") || self.peek_word("offset") {
                break;
            }
            let name = match self.peek() {
                Some(Tok::QuotedIdent(w)) => {
                    let name = w.clone();
                    self.pos += 1;
                    name
                }
                Some(Tok::Word(w)) => {
                    let name = w.clone();
                    self.pos += 1;
                    name
                }
                Some(Tok::Number(n)) => {
                    let ordinal = n.parse::<usize>().unwrap_or(0);
                    self.pos += 1;
                    match ordinal.checked_sub(1).and_then(|i| outputs.get(i)).cloned() {
                        Some(name) => name,
                        None => {
                            self.fail(format!("ORDER BY 的序号 {n} 超出了 SELECT 列表范围"));
                            self.skip_to_item_end();
                            break;
                        }
                    }
                }
                _ => {
                    let snippet = self.snippet(self.pos, 2);
                    self.fail(format!("ORDER BY 里无法还原的内容：{snippet}"));
                    self.skip_to_item_end();
                    break;
                }
            };

            let mut dir = SortDirection::Asc;
            if self.eat_word("asc") {
                dir = SortDirection::Asc;
            } else if self.eat_word("desc") {
                dir = SortDirection::Desc;
            }

            let mut nulls_first = matches!(dir, SortDirection::Desc);
            if self.eat_word("nulls") {
                if self.eat_word("first") {
                    nulls_first = true;
                } else if self.eat_word("last") {
                    nulls_first = false;
                } else {
                    self.fail("NULLS 后面只能是 FIRST 或 LAST");
                }
            }

            if !outputs.contains(&name) {
                self.fail(format!(
                    "排序列「{name}」既不是维度也不是指标输出（GROUP BY 之后的排序只能引用输出列）"
                ));
            } else {
                out.push(PlanSort {
                    field: name,
                    dir,
                    nulls_first,
                });
            }

            if !self.eat_punct(",") {
                break;
            }
        }
        out
    }

    fn parse_limit(&mut self) -> Option<usize> {
        match self.peek() {
            Some(Tok::Number(n)) => {
                let n = n.clone();
                self.pos += 1;
                n.parse::<usize>().ok().or_else(|| {
                    self.fail(format!("LIMIT 的值无法还原：{n}"));
                    None
                })
            }
            Some(Tok::Placeholder(idx)) => {
                self.pos += 1;
                match idx
                    .checked_sub(1)
                    .and_then(|i| self.params.get(i))
                    .and_then(|v| v.parse::<usize>().ok())
                {
                    Some(n) => Some(n),
                    None => {
                        self.fail(format!(
                            "LIMIT 的参数 ?{idx} 没有对应取值，无法还原行数上限"
                        ));
                        None
                    }
                }
            }
            _ => {
                let snippet = self.snippet(self.pos, 2);
                self.fail(format!("LIMIT 后面必须是数字：{snippet}"));
                None
            }
        }
    }
}

enum StringFunc {
    Contains,
    StartsWith,
    EndsWith,
}

impl StringFunc {
    fn as_str(&self) -> &'static str {
        match self {
            StringFunc::Contains => "contains",
            StringFunc::StartsWith => "starts_with",
            StringFunc::EndsWith => "ends_with",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn projects_handwritten_sql_without_explicit_aliases() {
        // 最常见的写法：列不带别名。曾经会把 FROM 当成隐式别名，整条 SQL 直接无法还原。
        let srcs = sources();
        for (sql, dims, measures) in [
            ("SELECT \"站点\" FROM v1", 1usize, 0usize),
            ("SELECT 站点 FROM v1", 1, 0),
            ("SELECT 站点, SUM(gmv) FROM v1 GROUP BY 站点", 1, 1),
            ("SELECT 站点, SUM(gmv) AS 成交额 FROM v1 GROUP BY 1", 1, 1),
        ] {
            let out = project(sql, &srcs, &[]);
            let plan = out
                .plan
                .unwrap_or_else(|| panic!("{sql} 应当能还原：{:?}", out.unsupported));
            assert_eq!(plan.dimensions.len(), dims, "{sql}");
            assert_eq!(plan.measures.len(), measures, "{sql}");
        }

        // 维度改名如实报"无法还原"：`QueryPlan.dimensions` 存的是**字段名**，
        // 可视化配置里没有"给维度改名"这回事（只有指标有别名），不能假装能还原。
        let renamed = project("SELECT 站点 AS 站点名 FROM v1", &srcs, &[]);
        assert!(renamed.plan.is_none());
        assert!(
            renamed
                .unsupported
                .iter()
                .any(|r| r.contains("无法还原成字段")),
            "{:?}",
            renamed.unsupported
        );
    }

    use crate::domain::query_plan::PlanFieldRef;
    use crate::services::query_exec::QuerySource;
    use crate::services::query_plan::validate;
    use crate::services::query_sql::{build_sql, SourceColumns};
    use std::path::PathBuf;

    // ── 夹具：一条「来源别名 = 表名」的 SQL 定义 ─────────────────────────────

    /// `(ordinal, 可见字段名, 字段类型)`，与 `DataSource::visible` 同一约定。
    fn fields() -> Vec<(u32, String, FieldDtype)> {
        vec![
            (0, "站点".into(), FieldDtype::String),
            (1, "gmv".into(), FieldDtype::Decimal),
            (2, "cnt".into(), FieldDtype::Integer),
            (3, "day".into(), FieldDtype::Date),
            (4, "flag".into(), FieldDtype::Boolean),
        ]
    }

    fn schema() -> Vec<PlanFieldRef> {
        fields()
            .into_iter()
            .map(|(_, name, dtype)| PlanFieldRef { name, dtype })
            .collect()
    }

    fn sources() -> Vec<SqlSource> {
        vec![SqlSource {
            version_id: "ver-1".into(),
            alias: "v1".into(),
            source: QuerySource {
                // 投影不读文件：路径只是形状。
                parquet_path: PathBuf::from("/nonexistent/v1.parquet"),
                visible: fields(),
            },
        }]
    }

    /// `build_sql` 的输入：`FROM` 后面是**来源别名**（SQL 定义里用户看到的就是它）。
    fn source_columns(alias: &str) -> SourceColumns {
        SourceColumns {
            parquet_expr: alias.to_string(),
            names: fields().into_iter().map(|(_, n, _)| n).collect(),
            types: ["VARCHAR", "DECIMAL(18,2)", "BIGINT", "DATE", "BOOLEAN"]
                .iter()
                .map(|s| s.to_string())
                .collect(),
            visible: fields(),
        }
    }

    /// 计划 → SQL：`fetch_limit` 用计划自己的 limit（`None` → 默认上限）。
    ///
    /// 这里刻意**不**用执行器的 `limit + 1`：SQL 文本是"定义"，里面那个 LIMIT 就是用户
    /// 会写下的那个数；+1 只是执行器探测截断的手段，不属于定义。所以往返回来的 `limit`
    /// 与原始计划严格相等。
    fn sql_of(plan: &QueryPlan) -> (String, Vec<String>) {
        let validated = validate(plan, &schema()).expect("plan should validate");
        let fetch_limit = plan.limit.unwrap_or(DEFAULT_LIMIT);
        let query = build_sql(&validated, &source_columns("v1"), fetch_limit).expect("sql");
        (query.sql, query.params)
    }

    /// `build_sql` 生成 SQL → `project` 还原 → **语义一致**（都过一遍校验器再比）。
    ///
    /// 比校验产物而不是比原始 DTO：默认输出名（`sum_gmv`）与默认 limit（`None` 与
    /// `5000`）在语义上等价，这一类归一化由校验器统一处理，投影层不做判断。
    fn round_trip(plan: &QueryPlan) -> QueryPlan {
        let (sql, params) = sql_of(plan);
        let projection = project(&sql, &sources(), &params);
        assert!(
            projection.unsupported.is_empty(),
            "SQL 应当能还原：\n{sql}\n问题：{:?}",
            projection.unsupported
        );
        let got = projection.plan.expect("应当给出 plan");
        assert_eq!(
            validate(&got, &schema()),
            validate(plan, &schema()),
            "\nSQL: {sql}\n原始: {plan:?}\n投影: {got:?}"
        );
        assert_eq!(projection.source_aliases, vec!["v1".to_string()]);
        got
    }

    fn measure(field: &str, agg: Aggregation, alias: Option<&str>) -> Measure {
        Measure {
            field: field.into(),
            agg,
            alias: alias.map(|a| a.to_string()),
        }
    }

    fn filter(field: &str, op: FilterOp, value: Option<&str>, logic: Logic) -> PlanFilter {
        PlanFilter {
            field: field.into(),
            op,
            value: value.map(|v| v.to_string()),
            values: Vec::new(),
            case_sensitive: false,
            logic,
        }
    }

    fn base() -> QueryPlan {
        QueryPlan {
            version_id: "ver-1".into(),
            ..Default::default()
        }
    }

    // ── 往返：≥12 种计划形态 ────────────────────────────────────────────────

    #[test]
    fn round_trips_dimensions_only() {
        let got = round_trip(&QueryPlan {
            dimensions: vec!["站点".into(), "day".into()],
            ..base()
        });
        assert_eq!(got.measures.len(), 0);
        assert_eq!(got.limit, None);
        assert_eq!(got.version_id, "ver-1");
    }

    #[test]
    fn round_trips_a_dimension_with_one_measure() {
        let got = round_trip(&QueryPlan {
            dimensions: vec!["站点".into()],
            measures: vec![measure("gmv", Aggregation::Sum, None)],
            ..base()
        });
        assert_eq!(got.measures[0].field, "gmv");
        assert_eq!(got.measures[0].alias, None);
    }

    #[test]
    fn round_trips_several_measures() {
        let got = round_trip(&QueryPlan {
            dimensions: vec!["站点".into(), "day".into()],
            measures: vec![
                measure("gmv", Aggregation::Sum, None),
                measure("cnt", Aggregation::Avg, None),
                measure("cnt", Aggregation::Max, None),
            ],
            ..base()
        });
        assert_eq!(got.measures.len(), 3);
    }

    #[test]
    fn round_trips_an_aggregate_without_dimensions() {
        let got = round_trip(&QueryPlan {
            measures: vec![
                measure("站点", Aggregation::CountDistinct, None),
                measure("gmv", Aggregation::Count, None),
                measure("day", Aggregation::Min, None),
            ],
            ..base()
        });
        assert!(got.dimensions.is_empty());
        assert_eq!(got.measures[0].agg, Aggregation::CountDistinct);
    }

    #[test]
    fn round_trips_a_measure_alias() {
        let got = round_trip(&QueryPlan {
            dimensions: vec!["站点".into()],
            measures: vec![measure("gmv", Aggregation::Sum, Some("成交额"))],
            ..base()
        });
        assert_eq!(got.measures[0].alias.as_deref(), Some("成交额"));
    }

    #[test]
    fn round_trips_an_alias_that_equals_the_default_output_name() {
        // 显式写 `AS "sum_gmv"` 与不写别名，输出列名完全一样 → 归一成 None。
        let got = round_trip(&QueryPlan {
            dimensions: vec!["站点".into()],
            measures: vec![measure("gmv", Aggregation::Sum, Some("sum_gmv"))],
            ..base()
        });
        assert_eq!(got.measures[0].alias, None);
    }

    #[test]
    fn round_trips_string_filters_and_their_case_sensitivity() {
        let folded = round_trip(&QueryPlan {
            dimensions: vec!["站点".into()],
            filters: vec![filter("站点", FilterOp::Eq, Some("APP"), Logic::And)],
            ..base()
        });
        assert!(!folded.filters[0].case_sensitive);

        let mut strict = filter("站点", FilterOp::Eq, Some("APP"), Logic::And);
        strict.case_sensitive = true;
        let got = round_trip(&QueryPlan {
            dimensions: vec!["站点".into()],
            filters: vec![strict],
            ..base()
        });
        assert!(got.filters[0].case_sensitive);
        assert_eq!(got.filters[0].value.as_deref(), Some("APP"));
    }

    #[test]
    fn round_trips_numeric_and_date_filters() {
        let got = round_trip(&QueryPlan {
            dimensions: vec!["站点".into()],
            measures: vec![measure("gmv", Aggregation::Sum, None)],
            filters: vec![
                filter("gmv", FilterOp::Gt, Some("100.5"), Logic::And),
                filter("day", FilterOp::Ge, Some("2026-01-01"), Logic::Or),
                filter("cnt", FilterOp::Le, Some("9"), Logic::And),
            ],
            ..base()
        });
        assert_eq!(got.filters.len(), 3);
        assert_eq!(got.filters[0].value.as_deref(), Some("100.5"));
        assert_eq!(got.filters[1].logic, Logic::Or);
        assert_eq!(got.filters[2].op, FilterOp::Le);
        assert!(!got.filters[1].case_sensitive, "非字符串字段没有大小写概念");
    }

    #[test]
    fn round_trips_null_checks() {
        let got = round_trip(&QueryPlan {
            dimensions: vec!["站点".into()],
            filters: vec![
                filter("gmv", FilterOp::IsNotNull, None, Logic::And),
                filter("站点", FilterOp::IsNull, None, Logic::Or),
            ],
            ..base()
        });
        assert_eq!(got.filters[0].op, FilterOp::IsNotNull);
        assert_eq!(got.filters[1].op, FilterOp::IsNull);
        assert_eq!(got.filters[1].logic, Logic::Or);
    }

    #[test]
    fn round_trips_in_and_not_in() {
        let mut not_in = filter("站点", FilterOp::NotIn, None, Logic::And);
        not_in.values = vec!["APP".into(), "WEB".into()];
        let got = round_trip(&QueryPlan {
            dimensions: vec!["站点".into()],
            filters: vec![
                {
                    let mut f = filter("站点", FilterOp::In, None, Logic::And);
                    f.values = vec!["APP".into(), "H5".into()];
                    f
                },
                not_in,
            ],
            ..base()
        });
        assert_eq!(
            got.filters[0].values,
            vec!["APP".to_string(), "H5".to_string()]
        );
        assert_eq!(got.filters[1].op, FilterOp::NotIn);
        assert_eq!(
            got.filters[1].values,
            vec!["APP".to_string(), "WEB".to_string()]
        );
    }

    #[test]
    fn round_trips_string_match_operators() {
        let mut not_contains = filter("站点", FilterOp::NotContains, Some("app"), Logic::And);
        not_contains.case_sensitive = true;
        let got = round_trip(&QueryPlan {
            dimensions: vec!["站点".into()],
            filters: vec![
                filter("站点", FilterOp::Contains, Some("app"), Logic::And),
                not_contains,
                filter("站点", FilterOp::StartsWith, Some("W"), Logic::And),
                filter("站点", FilterOp::EndsWith, Some("5"), Logic::And),
            ],
            ..base()
        });
        assert_eq!(got.filters[0].op, FilterOp::Contains);
        assert_eq!(got.filters[1].op, FilterOp::NotContains);
        assert!(got.filters[1].case_sensitive);
        assert_eq!(got.filters[2].op, FilterOp::StartsWith);
        assert_eq!(got.filters[3].op, FilterOp::EndsWith);
    }

    #[test]
    fn round_trips_and_or_mixes() {
        let got = round_trip(&QueryPlan {
            dimensions: vec!["站点".into()],
            measures: vec![measure("gmv", Aggregation::Sum, None)],
            filters: vec![
                filter("gmv", FilterOp::Gt, Some("1"), Logic::And),
                filter("cnt", FilterOp::Lt, Some("9"), Logic::Or),
                filter("站点", FilterOp::Eq, Some("APP"), Logic::And),
                filter("day", FilterOp::Ge, Some("2026-01-01"), Logic::Or),
            ],
            ..base()
        });
        assert_eq!(
            got.filters.iter().map(|f| f.logic).collect::<Vec<_>>(),
            vec![Logic::And, Logic::Or, Logic::And, Logic::Or]
        );
        assert_eq!(got.filters.len(), 4);
    }

    #[test]
    fn round_trips_order_by_with_direction_and_nulls() {
        let got = round_trip(&QueryPlan {
            dimensions: vec!["站点".into()],
            measures: vec![measure("gmv", Aggregation::Sum, Some("成交额"))],
            order_by: vec![
                PlanSort {
                    field: "成交额".into(),
                    dir: SortDirection::Desc,
                    nulls_first: false,
                },
                PlanSort {
                    field: "站点".into(),
                    dir: SortDirection::Asc,
                    nulls_first: true,
                },
            ],
            ..base()
        });
        assert_eq!(got.order_by[0].field, "成交额");
        assert_eq!(got.order_by[0].dir, SortDirection::Desc);
        assert!(!got.order_by[0].nulls_first);
        assert!(got.order_by[1].nulls_first);
    }

    #[test]
    fn round_trips_the_limit() {
        let got = round_trip(&QueryPlan {
            dimensions: vec!["站点".into()],
            limit: Some(200),
            ..base()
        });
        assert_eq!(got.limit, Some(200));
    }

    #[test]
    fn round_trips_none_limit_as_none() {
        // `build_sql` 总会写出 `LIMIT ?n`（默认 5000）。默认上限与"没写 LIMIT"语义一致，
        // 所以归一成 `None`——这样 `None → SQL → None` 不会凭空多出一个 limit。
        let got = round_trip(&QueryPlan {
            dimensions: vec!["站点".into()],
            ..base()
        });
        assert_eq!(got.limit, None);
    }

    #[test]
    fn round_trips_a_full_shape_with_values() {
        let mut not_in = filter("站点", FilterOp::NotIn, None, Logic::Or);
        not_in.values = vec!["APP".into(), "WEB".into()];
        let got = round_trip(&QueryPlan {
                                  calc: Vec::new(),
            version_id: "ver-1".into(),
            dimensions: vec!["站点".into(), "day".into()],
            measures: vec![
                measure("gmv", Aggregation::Sum, Some("成交额")),
                measure("站点", Aggregation::CountDistinct, None),
            ],
            filters: vec![filter("gmv", FilterOp::Gt, Some("10"), Logic::And), not_in],
            order_by: vec![PlanSort {
                field: "成交额".into(),
                dir: SortDirection::Desc,
                nulls_first: false,
            }],
            limit: Some(500),
            rank: None,
        });
        assert_eq!(got.dimensions, vec!["站点".to_string(), "day".to_string()]);
        assert_eq!(got.measures.len(), 2);
        assert_eq!(got.filters.len(), 2);
        assert_eq!(got.order_by.len(), 1);
        assert_eq!(got.limit, Some(500));
    }

    #[test]
    fn round_trips_a_try_cast_dimension_from_a_changed_dtype() {
        // 用户把字段类型改成 float 之后 `build_sql` 会生成 `TRY_CAST("gmv" AS DOUBLE) AS "gmv"`。
        let mut src = source_columns("v1");
        src.visible = vec![
            (0, "站点".into(), FieldDtype::String),
            (1, "gmv".into(), FieldDtype::Float),
        ];
        let query = build_sql(
            &validate(
                &QueryPlan {
                    dimensions: vec!["gmv".into()],
                    ..base()
                },
                &src.visible
                    .iter()
                    .map(|(_, n, d)| PlanFieldRef {
                        name: n.clone(),
                        dtype: d.clone(),
                    })
                    .collect::<Vec<_>>(),
            )
            .unwrap(),
            &src,
            100,
        )
        .unwrap();
        assert!(query.sql.contains("TRY_CAST"), "{}", query.sql);

        let projection = project(&query.sql, &sources(), &query.params);
        assert!(
            projection.unsupported.is_empty(),
            "{:?}",
            projection.unsupported
        );
        assert_eq!(projection.plan.unwrap().dimensions, vec!["gmv".to_string()]);
    }

    // ── 反例：无法还原的结构 ────────────────────────────────────────────────

    fn unsupported_of(sql: &str) -> Vec<String> {
        let projection = project(sql, &sources(), &[]);
        assert!(projection.plan.is_none(), "这条 SQL 不该给出 plan：{sql}");
        assert!(!projection.unsupported.is_empty(), "应当说明原因：{sql}");
        projection.unsupported
    }

    #[test]
    fn join_is_unsupported() {
        let reasons = unsupported_of(
            "SELECT a.\"站点\" AS \"站点\", b.\"gmv\" AS \"gmv\" FROM v1 a JOIN v1 b ON a.\"站点\" = b.\"站点\"",
        );
        assert!(reasons.iter().any(|r| r.contains("JOIN")), "{reasons:?}");
    }

    #[test]
    fn subquery_is_unsupported() {
        let reasons = unsupported_of("SELECT \"站点\" FROM (SELECT \"站点\" FROM v1) t");
        assert!(reasons.iter().any(|r| r.contains("子查询")), "{reasons:?}");
    }

    #[test]
    fn union_is_unsupported() {
        let reasons = unsupported_of("SELECT \"站点\" FROM v1 UNION SELECT \"站点\" FROM v1");
        assert!(
            reasons.iter().any(|r| r.contains("集合运算")),
            "{reasons:?}"
        );
    }

    #[test]
    fn cte_is_unsupported() {
        let reasons = unsupported_of("WITH t AS (SELECT \"站点\" FROM v1) SELECT \"站点\" FROM t");
        assert!(reasons.iter().any(|r| r.contains("CTE")), "{reasons:?}");
    }

    #[test]
    fn window_function_is_unsupported() {
        let reasons = unsupported_of(
            "SELECT \"站点\", SUM(\"gmv\") OVER (PARTITION BY \"站点\") AS g FROM v1",
        );
        assert!(
            reasons.iter().any(|r| r.contains("窗口函数")),
            "{reasons:?}"
        );
    }

    #[test]
    fn unknown_source_is_unsupported() {
        let reasons = unsupported_of("SELECT \"站点\" AS \"站点\" FROM v9");
        assert!(
            reasons.iter().any(|r| r.contains("未知的数据来源")),
            "{reasons:?}"
        );
        // 失败路径仍然要给出能对上的血缘（这里是"没有任何已知来源"）。
        let projection = project("SELECT 1 FROM v9", &sources(), &[]);
        assert!(projection.source_aliases.is_empty());
    }

    #[test]
    fn other_structures_are_named_in_chinese() {
        for (sql, expect) in [
            ("SELECT * FROM v1", "* 选择全部列"),
            ("SELECT DISTINCT \"站点\" FROM v1", "SELECT DISTINCT"),
            (
                "SELECT \"站点\" AS \"站点\" FROM v1, v1",
                "多个表（逗号连接）",
            ),
            (
                "SELECT CASE WHEN \"gmv\" > 1 THEN 1 ELSE 0 END AS g FROM v1",
                "CASE 表达式",
            ),
            (
                "SELECT \"站点\" AS \"站点\" FROM v1 GROUP BY 1 HAVING COUNT(*) > 1",
                "HAVING",
            ),
            (
                "SELECT \"站点\" AS \"站点\" FROM v1 LIMIT 10 OFFSET 5",
                "OFFSET",
            ),
            ("SELECT \"gmv\" + 1 AS g FROM v1", "不支持的表达式"),
            (
                "SELECT \"站点\" AS \"站点\" FROM v1 WHERE LOWER(\"站点\") LIKE 'a%'",
                "不支持的筛选写法",
            ),
            (
                "SELECT \"站点\" AS \"站点\" FROM v1 WHERE \"gmv\" BETWEEN 1 AND 2",
                "不支持的筛选写法",
            ),
        ] {
            let reasons = unsupported_of(sql);
            assert!(
                reasons.iter().any(|r| r.contains(expect)),
                "{sql}\n期望包含 {expect:?}，实际 {reasons:?}"
            );
        }
    }

    #[test]
    fn group_by_must_match_the_dimensions() {
        // 有聚合但没写 GROUP BY。
        let reasons = unsupported_of("SELECT \"站点\", SUM(\"gmv\") AS total FROM v1");
        assert!(
            reasons.iter().any(|r| r.contains("GROUP BY")),
            "{reasons:?}"
        );

        // GROUP BY 引用了指标列（序号 2 是 SUM）。
        let reasons = unsupported_of("SELECT \"站点\", SUM(\"gmv\") AS total FROM v1 GROUP BY 2");
        assert!(
            reasons.iter().any(|r| r.contains("维度集合不一致")),
            "{reasons:?}"
        );
    }

    #[test]
    fn order_by_must_reference_an_output_column() {
        let reasons = unsupported_of(
            "SELECT \"站点\", SUM(\"gmv\") AS total FROM v1 GROUP BY 1 ORDER BY \"gmv\"",
        );
        assert!(
            reasons.iter().any(|r| r.contains("既不是维度也不是指标")),
            "{reasons:?}"
        );
    }

    #[test]
    fn where_nesting_that_needs_right_association_is_unsupported() {
        let reasons = unsupported_of(
            "SELECT \"站点\" AS \"站点\" FROM v1 WHERE (\"站点\" = 'A') AND ((\"gmv\" > 1) OR (\"cnt\" < 2))",
        );
        assert!(reasons.iter().any(|r| r.contains("左结合")), "{reasons:?}");
    }

    // ── 手写变体与参数还原 ──────────────────────────────────────────────────

    #[test]
    fn restores_parameters_in_build_sql_order() {
        // 参数顺序必须严格对应 `build_sql`：先 filters（逐条、IN 逐个），再 limit。
        let plan = QueryPlan {
            dimensions: vec!["站点".into()],
            measures: vec![measure("gmv", Aggregation::Sum, None)],
            filters: vec![
                {
                    let mut f = filter("站点", FilterOp::In, None, Logic::And);
                    f.values = vec!["APP".into(), "WEB".into()];
                    f
                },
                filter("gmv", FilterOp::Ge, Some("42"), Logic::Or),
            ],
            limit: Some(77),
            ..base()
        };
        let (sql, params) = sql_of(&plan);
        assert_eq!(
            params,
            vec![
                "APP".to_string(),
                "WEB".to_string(),
                "42".to_string(),
                "77".to_string()
            ],
            "参数顺序：filters → limit"
        );

        let projection = project(&sql, &sources(), &params);
        assert!(
            projection.unsupported.is_empty(),
            "{:?}",
            projection.unsupported
        );
        let got = projection.plan.unwrap();
        assert_eq!(
            got.filters[0].values,
            vec!["APP".to_string(), "WEB".to_string()]
        );
        assert_eq!(got.filters[1].value.as_deref(), Some("42"));
        assert_eq!(got.limit, Some(77));

        // 缺参数必须如实报错，而不是猜一个值或悄悄丢掉条件。
        let missing = project(&sql, &sources(), &params[..2]);
        assert!(missing.plan.is_none());
        assert!(
            missing
                .unsupported
                .iter()
                .any(|r| r.contains("没有提供对应取值")),
            "{:?}",
            missing.unsupported
        );
    }

    #[test]
    fn tolerates_handwritten_variants() {
        // 裸列名（不加引号、不写 AS）+ 无括号的 AND 链 + 位置引用排序 + `!=`。
        let projection = project(
            "SELECT 站点, SUM(gmv) AS 成交额 FROM v1 WHERE gmv > 10 AND 站点 != 'X' \
             GROUP BY 1 ORDER BY 2 DESC NULLS LAST LIMIT 20",
            &sources(),
            &[],
        );
        assert!(
            projection.unsupported.is_empty(),
            "{:?}",
            projection.unsupported
        );
        let got = projection.plan.unwrap();
        assert_eq!(got.dimensions, vec!["站点".to_string()]);
        assert_eq!(got.measures[0].alias.as_deref(), Some("成交额"));
        assert_eq!(got.filters[0].op, FilterOp::Gt);
        assert_eq!(got.filters[1].op, FilterOp::Ne);
        assert_eq!(got.order_by[0].field, "成交额");
        assert_eq!(got.order_by[0].dir, SortDirection::Desc);
        assert_eq!(got.limit, Some(20));
    }

    #[test]
    fn tolerates_a_table_alias_and_string_literals_with_semicolons() {
        let projection = project(
            "SELECT v.\"站点\" AS \"站点\" FROM v1 v WHERE v.\"站点\" = 'a;b'",
            &sources(),
            &[],
        );
        assert!(
            projection.unsupported.is_empty(),
            "{:?}",
            projection.unsupported
        );
        let got = projection.plan.unwrap();
        // 字面量里的分号当普通字符处理（guard 也把它当字面量，不当语句分隔符）。
        assert_eq!(got.filters[0].value.as_deref(), Some("a;b"));
        assert_eq!(projection.source_aliases, vec!["v1".to_string()]);
    }

    #[test]
    fn missing_placeholder_is_reported_not_guessed() {
        let projection = project(
            "SELECT \"站点\" AS \"站点\" FROM v1 WHERE lower(\"站点\") = lower(?1)",
            &sources(),
            &[],
        );
        assert!(projection.plan.is_none());
        assert!(
            projection
                .unsupported
                .iter()
                .any(|r| r.contains("参数占位符 ?1")),
            "{:?}",
            projection.unsupported
        );
    }

    #[test]
    fn alias_is_used_for_the_source_version_id() {
        let mut sources = sources();
        sources.push(SqlSource {
            version_id: "ver-2".into(),
            alias: "v2".into(),
            source: sources[0].source.clone(),
        });
        let projection = project("SELECT \"站点\" AS \"站点\" FROM v2", &sources, &[]);
        assert_eq!(projection.source_aliases, vec!["v2".to_string()]);
        assert_eq!(projection.plan.unwrap().version_id, "ver-2");
    }
}
