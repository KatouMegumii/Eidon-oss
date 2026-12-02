use serde::{Deserialize, Serialize};

/// Canonical type names for inferred column types — aligned with the
/// underlying DuckDB/Parquet storage type (not a display-only label).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FieldDtype {
    String,
    Integer,
    Decimal,
    Float,
    Boolean,
    Json,
    Date,
    Time,
    Timestamp,
    Unknown,
}

impl FieldDtype {
    pub fn as_str(&self) -> &'static str {
        match self {
            FieldDtype::String => "string",
            FieldDtype::Integer => "integer",
            FieldDtype::Decimal => "decimal",
            FieldDtype::Float => "float",
            FieldDtype::Boolean => "boolean",
            FieldDtype::Json => "json",
            FieldDtype::Date => "date",
            FieldDtype::Time => "time",
            FieldDtype::Timestamp => "timestamp",
            FieldDtype::Unknown => "unknown",
        }
    }
}

impl FieldDtype {
    /// 数值类型（决定"数值显示格式"适不适用）。
    ///
    /// 与前端 `displayFormat.isNumericDtype` 同一份口径：只有数值列才应用千分位/百分比/
    /// 科学计数——所以给非数值列存一个数值格式是**空配置**，物化时会被退回 `plain`。
    pub fn is_numeric(&self) -> bool {
        matches!(
            self,
            FieldDtype::Integer | FieldDtype::Decimal | FieldDtype::Float
        )
    }

    /// 日期时间类型（`is_ordered` 的另一半）。
    ///
    /// 与 `is_numeric` 一样是**唯一口径** —— 2026-10-14 code review 之前，
    /// "数值/日期时间"这两组 `matches!` 在 `query_plan` 与 `file_ingest` 里各抄了一份。
    pub fn is_temporal(&self) -> bool {
        matches!(
            self,
            FieldDtype::Date | FieldDtype::Time | FieldDtype::Timestamp
        )
    }
}

impl TryFrom<&str> for FieldDtype {
    type Error = String;
    fn try_from(s: &str) -> Result<Self, String> {
        match s {
            "string" => Ok(FieldDtype::String),
            "integer" => Ok(FieldDtype::Integer),
            "decimal" => Ok(FieldDtype::Decimal),
            "float" => Ok(FieldDtype::Float),
            "boolean" => Ok(FieldDtype::Boolean),
            "json" => Ok(FieldDtype::Json),
            "date" => Ok(FieldDtype::Date),
            "time" => Ok(FieldDtype::Time),
            "timestamp" => Ok(FieldDtype::Timestamp),
            _ => Ok(FieldDtype::Unknown),
        }
    }
}

/// 字段的「角色」：维度 / 度量（2026-11-19）。
///
/// **为什么它是元数据、而不是查询约束**：`query_plan::validate` 允许任何非 json/unknown
/// 的字段当分组维度，`count / count_distinct` 也接受任何 dtype —— 也就是说"这列能不能
/// GROUP BY / 能不能 SUM"由 dtype 决定，与角色无关。角色只决定**它在选择器里排哪一组**，
/// 所以设错了的代价是"排错位置"，绝不是"选不到"。
///
/// 三态而不是两态：`Auto` 表示"没设过"，按 dtype 推断。这样界面上能区分
/// 「我设的」和「它猜的」，将来改进推断规则时老数据也能自动受益。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SemanticRole {
    /// 没设过 → 按 dtype 推断（数值 → 度量，其余 → 维度）。
    Auto,
    Dimension,
    Measure,
}

impl SemanticRole {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "auto" => Some(SemanticRole::Auto),
            "dimension" => Some(SemanticRole::Dimension),
            "measure" => Some(SemanticRole::Measure),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            SemanticRole::Auto => "auto",
            SemanticRole::Dimension => "dimension",
            SemanticRole::Measure => "measure",
        }
    }
}

impl TryFrom<&str> for SemanticRole {
    type Error = String;
    fn try_from(s: &str) -> Result<Self, String> {
        SemanticRole::parse(s).ok_or_else(|| format!("未知的角色：{s}"))
    }
}

/// Persisted schema field for a DatasetVersion.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DatasetField {
    pub id: String,
    pub version_id: String,
    pub name: String,
    pub dtype: FieldDtype,
    pub nullable: bool,
    pub ordinal: u32,
    /// Whether the field is shown to downstream consumers. Hiding keeps the
    /// metadata (so it can be re-shown) but stops the preview/analytics from
    /// reading it. Default true.
    pub visible: bool,
    /// Display format (plain/thousands/percent) inferred at import.
    pub display_format: DisplayFormat,
    /// Display decimals: >=0 fixed, -1 auto (keep as stored).
    pub display_decimals: i32,
    /// Thousands separator toggle for display.
    pub display_thousands: bool,
    /// Custom NULL placeholder (free text). "dash"/"blank" are legacy values.
    pub null_display: String,
    /// Display alignment: "auto" (numeric right, else left) / "left" / "center" / "right".
    pub display_align: String,
    /// Display vertical alignment: "top" / "center" / "bottom".
    pub display_valign: String,
    /// Max display length (0 = no limit); longer values are truncated with ….
    pub display_max_len: i32,
    /// Text prefix rendered before the value (display layer only).
    pub display_prefix: String,
    /// Text suffix rendered after the value (display layer only).
    pub display_suffix: String,
    /// Whether text wraps to multiple lines (true) or truncates to one (false).
    pub display_wrap: bool,
    /// Numeric unit abbreviation: none/k/m/b.
    pub display_unit: String,
    /// Negative style: minus/parens.
    pub display_negative: String,
    /// Date display preset key: iso/cn/us/short/datetime/time.
    pub display_date_format: String,
    /// Boolean display style: yesno/check/truefalse/binary/custom.
    pub display_boolean_style: String,
    /// Custom TRUE text (style = custom).
    pub display_boolean_true: String,
    /// Custom FALSE text (style = custom).
    pub display_boolean_false: String,
    /// Render the value as plain text regardless of dtype (display layer only).
    pub display_as_text: bool,
    /// 维度 / 度量（`Auto` = 按 dtype 推断）。见 [`SemanticRole`]。
    #[serde(default = "default_role_enum")]
    pub semantic_role: SemanticRole,
}

fn default_role_enum() -> SemanticRole {
    SemanticRole::Auto
}

pub(crate) fn default_semantic_role() -> String {
    SemanticRole::Auto.as_str().to_string()
}

impl DatasetField {
    /// **生效**角色：`Auto` 按 dtype 推断，其余照用。
    ///
    /// 全仓唯一一份推断口径。放这里而不是前端，是因为数据集侧（字段列表分组）、
    /// 图表侧（通道选择器分组）、以及将来的语义层都要用同一套结论。
    ///
    /// 推断规则：数值型（integer / decimal / float）→ 度量，其余 → 维度。
    /// 与前端 `displayFormat.isNumericDtype` 同一份判断 —— 那一条是"数值右对齐"用的，
    /// 两边若分家，就会出现"右对齐的列在维度组里"这种自相矛盾。
    pub fn effective_role(&self) -> SemanticRole {
        match self.semantic_role {
            SemanticRole::Auto => {
                if self.dtype.is_numeric() {
                    SemanticRole::Measure
                } else {
                    SemanticRole::Dimension
                }
            }
            set => set,
        }
    }
}

/// Input for bulk-inserting fields after a successful import.
#[derive(Debug, Clone)]
pub struct CreateDatasetField {
    pub version_id: String,
    pub name: String,
    pub dtype: FieldDtype,
    pub nullable: bool,
    pub ordinal: u32,
    /// Display format inferred with the dtype (plain/thousands/percent).
    pub display_format: String,
    /// Display decimals: >=0 fixed, -1 auto (keep as stored).
    pub display_decimals: i32,
    /// Thousands separator toggle for display.
    pub display_thousands: bool,
    /// Custom NULL placeholder (free text). "dash"/"blank" are legacy values.
    pub null_display: String,
    /// Display alignment: "auto" (numeric right, else left) / "left" / "center" / "right".
    pub display_align: String,
    /// Display vertical alignment: "top" / "center" / "bottom".
    pub display_valign: String,
    /// Max display length (0 = no limit); longer values are truncated with ….
    pub display_max_len: i32,
    /// Text prefix rendered before the value (display layer only).
    pub display_prefix: String,
    /// Text suffix rendered after the value (display layer only).
    pub display_suffix: String,
    /// Whether text wraps to multiple lines (true) or truncates to one (false).
    pub display_wrap: bool,
    /// Numeric unit abbreviation: none/k/m/b.
    pub display_unit: String,
    /// Negative style: minus/parens.
    pub display_negative: String,
    /// Date display preset key: iso/cn/us/short/datetime/time.
    pub display_date_format: String,
    /// Boolean display style: yesno/check/truefalse/binary/custom.
    pub display_boolean_style: String,
    /// Custom TRUE text (style = custom).
    pub display_boolean_true: String,
    /// Custom FALSE text (style = custom).
    pub display_boolean_false: String,
    /// Render the value as plain text regardless of dtype (display layer only).
    pub display_as_text: bool,
    /// 维度 / 度量（缺省 `auto` = 按 dtype 推断）。
    pub semantic_role: String,
}

impl CreateDatasetField {
    /// 新字段的默认显示配置——**导入与加工产物共用的唯一一份**。
    ///
    /// 之前这段默认值在导入路径里抄过两次；模型产物（§4A G1）需要同一套默认，
    /// 很容易变成第三份，所以收敛到这里。
    pub fn with_defaults(
        version_id: &str,
        ordinal: u32,
        name: &str,
        dtype: FieldDtype,
        nullable: bool,
    ) -> Self {
        CreateDatasetField {
            version_id: version_id.to_string(),
            name: name.to_string(),
            display_date_format: match dtype {
                FieldDtype::Time => "time",
                FieldDtype::Timestamp => "datetime",
                _ => "iso",
            }
            .to_string(),
            dtype,
            nullable,
            ordinal,
            display_format: "plain".to_string(),
            display_decimals: -1,
            display_thousands: true,
            null_display: String::new(),
            display_align: "auto".to_string(),
            display_valign: "top".to_string(),
            display_max_len: 0,
            display_prefix: String::new(),
            display_suffix: String::new(),
            display_wrap: false,
            display_unit: "none".to_string(),
            display_negative: "minus".to_string(),
            display_boolean_style: "yesno".to_string(),
            display_boolean_true: String::new(),
            display_boolean_false: String::new(),
            display_as_text: false,
            semantic_role: SemanticRole::Auto.as_str().to_string(),
        }
    }
}

/// Display format of a numeric field (persisted alongside the dtype).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DisplayFormat {
    Plain,
    Thousands,
    Percent,
    Scientific,
}

impl DisplayFormat {
    pub fn as_str(&self) -> &'static str {
        match self {
            DisplayFormat::Plain => "plain",
            DisplayFormat::Thousands => "thousands",
            DisplayFormat::Percent => "percent",
            DisplayFormat::Scientific => "scientific",
        }
    }
}

impl TryFrom<&str> for DisplayFormat {
    type Error = String;
    fn try_from(s: &str) -> Result<Self, String> {
        match s {
            "thousands" => Ok(DisplayFormat::Thousands),
            "percent" => Ok(DisplayFormat::Percent),
            "scientific" => Ok(DisplayFormat::Scientific),
            _ => Ok(DisplayFormat::Plain),
        }
    }
}

/// The complete set of field-level DISPLAY metadata. This is the single
/// shared shape between the dataset-detail editor (persisted on the
/// `dataset_fields` row via `set_dataset_field_display_config`) and the
/// import wizard (per-column overrides inside `ImportConfig.fields`) — so a
/// new display setting only needs to be added here + in `FieldOverride` and
/// applied in `table_ingest`, instead of touching N separate commands.
/// Never affects the stored data itself.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct FieldDisplayConfig {
    /// Display format (plain/thousands/percent/scientific).
    #[serde(default = "default_display_format")]
    pub display_format: String,
    /// Display decimals: >=0 fixed, -1 auto.
    #[serde(default = "default_display_decimals")]
    pub display_decimals: i32,
    /// Thousands separator toggle for display.
    #[serde(default = "default_display_thousands")]
    pub display_thousands: bool,
    /// Custom NULL placeholder (free text; "dash"/"blank" legacy).
    #[serde(default = "default_null_display")]
    pub null_display: String,
    /// Display alignment: "auto"/"left"/"center"/"right".
    #[serde(default = "default_display_align")]
    pub display_align: String,
    /// Display vertical alignment: "top"/"center"/"bottom".
    #[serde(default = "default_display_valign")]
    pub display_valign: String,
    /// Max display length (0 = no limit).
    #[serde(default = "default_display_max_len")]
    pub display_max_len: i32,
    /// Text prefix (display layer only).
    #[serde(default)]
    pub display_prefix: String,
    /// Text suffix (display layer only).
    #[serde(default)]
    pub display_suffix: String,
    /// Text wrap (true = multi-line, false = single line).
    #[serde(default)]
    pub display_wrap: bool,
    /// Numeric unit abbreviation: none/k/m/b.
    #[serde(default = "default_display_unit")]
    pub display_unit: String,
    /// Negative style: minus/parens.
    #[serde(default = "default_display_negative")]
    pub display_negative: String,
    /// Date display preset key: iso/cn/us/short/datetime/time.
    #[serde(default = "default_display_date_format")]
    pub display_date_format: String,
    /// Boolean display style: yesno/check/truefalse/binary/custom.
    #[serde(default = "default_display_boolean_style")]
    pub display_boolean_style: String,
    /// Custom TRUE text (style = custom).
    #[serde(default)]
    pub display_boolean_true: String,
    /// Custom FALSE text (style = custom).
    #[serde(default)]
    pub display_boolean_false: String,
    /// Render the value as plain text regardless of dtype (display layer only).
    #[serde(default)]
    pub display_as_text: bool,
}

// ⚠️ 下面这一族是**全仓唯一一份** serde 默认值（2026-10-14 code review 合并）。
// 原来 `domain/model.rs` 抄了 9 个、`services/file_ingest.rs` 抄了 11 个，取值完全相同 ——
// 于是"改一个默认值要改三处，漏一处就是两条路径行为不一致"。
// serde 的 `#[serde(default = "名字")]` 在**作用域里**解析这个名字，所以别处 `use` 进来即可，
// 不必把 29 处属性都改成全路径。
pub(crate) fn default_display_format() -> String {
    "plain".to_string()
}
pub(crate) fn default_display_decimals() -> i32 {
    -1
}
pub(crate) fn default_display_thousands() -> bool {
    true
}
pub(crate) fn default_null_display() -> String {
    String::new()
}
pub(crate) fn default_display_align() -> String {
    "auto".to_string()
}
pub(crate) fn default_display_valign() -> String {
    "top".to_string()
}
pub(crate) fn default_display_max_len() -> i32 {
    0
}
pub(crate) fn default_display_unit() -> String {
    "none".to_string()
}
pub(crate) fn default_display_negative() -> String {
    "minus".to_string()
}
pub(crate) fn default_display_date_format() -> String {
    "iso".to_string()
}
pub(crate) fn default_display_boolean_style() -> String {
    "yesno".to_string()
}

impl Default for FieldDisplayConfig {
    fn default() -> Self {
        FieldDisplayConfig {
            display_format: default_display_format(),
            display_decimals: default_display_decimals(),
            display_thousands: default_display_thousands(),
            null_display: default_null_display(),
            display_align: default_display_align(),
            display_valign: default_display_valign(),
            display_max_len: default_display_max_len(),
            display_prefix: String::new(),
            display_suffix: String::new(),
            display_wrap: false,
            display_unit: default_display_unit(),
            display_negative: default_display_negative(),
            display_date_format: default_display_date_format(),
            display_boolean_style: default_display_boolean_style(),
            display_boolean_true: String::new(),
            display_boolean_false: String::new(),
            display_as_text: false,
        }
    }
}

impl FieldDisplayConfig {
    /// Normalize values to the canonical domain (used by the command layer
    /// before persisting / by the import pipeline before applying).
    pub fn normalized(mut self) -> Self {
        self.display_format = DisplayFormat::try_from(self.display_format.as_str())
            .unwrap_or(DisplayFormat::Plain)
            .as_str()
            .to_string();
        self.display_align = match self.display_align.as_str() {
            "left" | "center" | "right" => self.display_align,
            _ => "auto".to_string(),
        };
        self.display_valign = match self.display_valign.as_str() {
            "center" | "bottom" => self.display_valign,
            _ => "top".to_string(),
        };
        self.display_max_len = self.display_max_len.clamp(0, 200);
        if self.display_decimals < -1 {
            self.display_decimals = -1;
        }
        self.null_display = self.null_display.trim().chars().take(32).collect();
        self.display_prefix = self.display_prefix.trim().chars().take(32).collect();
        self.display_suffix = self.display_suffix.trim().chars().take(32).collect();
        self.display_unit = match self.display_unit.as_str() {
            "k" | "m" | "b" => self.display_unit,
            _ => "none".to_string(),
        };
        self.display_negative = match self.display_negative.as_str() {
            "parens" => "parens".to_string(),
            _ => "minus".to_string(),
        };
        self.display_date_format = match self.display_date_format.as_str() {
            "cn" | "us" | "short" | "datetime" | "time" => self.display_date_format,
            _ => "iso".to_string(),
        };
        self.display_boolean_style = match self.display_boolean_style.as_str() {
            "check" | "truefalse" | "binary" | "custom" => self.display_boolean_style,
            _ => "yesno".to_string(),
        };
        self.display_boolean_true = self.display_boolean_true.trim().chars().take(16).collect();
        self.display_boolean_false = self.display_boolean_false.trim().chars().take(16).collect();
        self
    }
}

#[cfg(test)]
mod display_defaults_tests {
    use super::{
        default_semantic_role, DatasetField, DisplayFormat, FieldDisplayConfig, FieldDtype,
        SemanticRole,
    };

    /// 合并 serde 默认值（2026-10-14 code review）之后，**缺字段仍要拿到同一套默认**。
    ///
    /// 这是那次合并唯一真正的风险点：`#[serde(default = "名字")]` 在**作用域里**解析名字，
    /// 名字从"本文件定义"变成"`use` 进来的"（`domain/model.rs` 与 `services/file_ingest.rs`
    /// 各删了 9 / 11 个副本）。解析不到是编译错、由 cargo 挡住；但**取值**是否还是原来那套，
    /// 得用一次真反序列化证明 —— 所以给一个空对象，逐字段对一遍。
    #[test]
    fn defaults_survive_the_merge() {
        let v: FieldDisplayConfig = serde_json::from_str("{}").unwrap();
        assert_eq!(v.display_format, "plain");
        assert_eq!(v.display_decimals, -1);
        assert!(v.display_thousands);
        assert_eq!(v.null_display, "");
        assert_eq!(v.display_align, "auto");
        assert_eq!(v.display_valign, "top");
        assert_eq!(v.display_max_len, 0);
        assert_eq!(v.display_unit, "none");
        assert_eq!(v.display_negative, "minus");
        assert_eq!(v.display_date_format, "iso");
        assert_eq!(v.display_boolean_style, "yesno");
        // `#[serde(default)]`（无函数）那几格也要有默认，别被这次合并带歪
        assert_eq!(v.display_prefix, "");
        assert_eq!(v.display_suffix, "");
        assert!(!v.display_wrap);
    }

    // ── 角色（维度 / 度量） ───────────────────────────────────────────────

    fn field_of(dtype: FieldDtype, role: SemanticRole) -> DatasetField {
        let mut f = DatasetField {
            id: "f1".into(),
            version_id: "v1".into(),
            name: "x".into(),
            dtype,
            nullable: true,
            ordinal: 0,
            visible: true,
            display_format: DisplayFormat::Plain,
            display_decimals: -1,
            display_thousands: true,
            null_display: String::new(),
            display_align: "auto".into(),
            display_valign: "top".into(),
            display_max_len: 0,
            display_prefix: String::new(),
            display_suffix: String::new(),
            display_wrap: false,
            display_unit: "none".into(),
            display_negative: "minus".into(),
            display_date_format: "iso".into(),
            display_boolean_style: "yesno".into(),
            display_boolean_true: String::new(),
            display_boolean_false: String::new(),
            display_as_text: false,
            semantic_role: role,
        };
        f.ordinal = 0;
        f
    }

    #[test]
    fn auto_role_follows_dtype() {
        // 数值 → 度量；其余 → 维度。这是**唯一一份**推断口径。
        for dt in [FieldDtype::Integer, FieldDtype::Decimal, FieldDtype::Float] {
            assert_eq!(
                field_of(dt, SemanticRole::Auto).effective_role(),
                SemanticRole::Measure
            );
        }
        for dt in [
            FieldDtype::String,
            FieldDtype::Boolean,
            FieldDtype::Date,
            FieldDtype::Timestamp,
            FieldDtype::Json,
            FieldDtype::Unknown,
        ] {
            assert_eq!(
                field_of(dt, SemanticRole::Auto).effective_role(),
                SemanticRole::Dimension
            );
        }
    }

    #[test]
    fn explicit_role_beats_dtype() {
        // 用户设的优先：数值列可以是维度（年份编号），文本列可以是度量（count(订单号)）。
        let year = field_of(FieldDtype::Integer, SemanticRole::Dimension);
        assert_eq!(year.effective_role(), SemanticRole::Dimension);
        let id = field_of(FieldDtype::String, SemanticRole::Measure);
        assert_eq!(id.effective_role(), SemanticRole::Measure);
    }

    #[test]
    fn role_strings_round_trip_and_reject_unknown() {
        for role in [
            SemanticRole::Auto,
            SemanticRole::Dimension,
            SemanticRole::Measure,
        ] {
            assert_eq!(SemanticRole::parse(role.as_str()), Some(role));
        }
        assert_eq!(SemanticRole::parse("metric"), None);
        assert_eq!(SemanticRole::parse(""), None);
        // 缺省（老数据 / 前端没发）是自动，不是维度 —— 两者在数值列上结论不同。
        assert_eq!(default_semantic_role(), "auto");
    }
}
