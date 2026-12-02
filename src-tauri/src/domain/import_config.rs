use serde::{Deserialize, Serialize};

/// A per-field override: rename the column and/or force its dtype.
/// `ordinal` is the zero-based column index in the source table.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct FieldOverride {
    pub ordinal: u32,
    /// Custom display/storage name. When `None`, the source header is used.
    #[serde(default)]
    pub name: Option<String>,
    /// Forced dtype, `FieldDtype::as_str()`. When `None`, inference is used.
    #[serde(default)]
    pub dtype: Option<String>,
    /// Display format override (plain/thousands/percent/scientific).
    #[serde(default)]
    pub display_format: Option<String>,
    /// Display decimals: >=0 fixed, -1 auto.
    #[serde(default)]
    pub display_decimals: Option<i32>,
    /// Thousands separator toggle for display.
    #[serde(default)]
    pub display_thousands: Option<bool>,
    /// Null display override (free text; "dash"/"blank" legacy).
    #[serde(default)]
    pub null_display: Option<String>,
    /// Display alignment override ("auto"/"left"/"center"/"right").
    #[serde(default)]
    pub display_align: Option<String>,
    /// Display vertical alignment override ("top"/"center"/"bottom").
    #[serde(default)]
    pub display_valign: Option<String>,
    /// Max display length override (0 = no limit).
    #[serde(default)]
    pub display_max_len: Option<i32>,
    /// Text prefix override (display layer only).
    #[serde(default)]
    pub display_prefix: Option<String>,
    /// Text suffix override (display layer only).
    #[serde(default)]
    pub display_suffix: Option<String>,
    /// Text wrap override (true = wrap to multiple lines, false = single line).
    #[serde(default)]
    pub display_wrap: Option<bool>,
    /// Numeric unit override (none/k/m/b).
    #[serde(default)]
    pub display_unit: Option<String>,
    /// Negative style override (minus/parens).
    #[serde(default)]
    pub display_negative: Option<String>,
    /// Date display preset override (iso/cn/us/short/datetime/time).
    #[serde(default)]
    pub display_date_format: Option<String>,
    /// Boolean display style override (yesno/check/truefalse/binary/custom).
    #[serde(default)]
    pub display_boolean_style: Option<String>,
    /// Custom TRUE text override (style = custom).
    #[serde(default)]
    pub display_boolean_true: Option<String>,
    /// Custom FALSE text override (style = custom).
    #[serde(default)]
    pub display_boolean_false: Option<String>,
    /// Display-as-text override (true = render value as plain text).
    #[serde(default)]
    pub display_as_text: Option<bool>,
    /// 角色覆盖（auto / dimension / measure）。缺省 = 由 dtype 推断。
    ///
    /// 与 display_* 同一套语义：**只有用户真的选过才发**，没选过就留 `None`，
    /// 让后端推断生效 —— 顺手填个默认值会把推断结果覆盖掉。
    #[serde(default)]
    pub semantic_role: Option<String>,
}

/// Reusable import configuration ("DataSource config") that fully describes
/// how a source is normalized into a DatasetVersion. Persisted as JSON on the
/// dataset row so a refresh re-imports with the exact same settings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct ImportConfig {
    /// XLSX sheet to read. `None` = first sheet (ignored for non-xlsx sources).
    #[serde(default)]
    pub sheet_name: Option<String>,
    /// 1-based index of the header row inside the sheet (default 1).
    #[serde(default = "default_header_row")]
    pub header_row: u32,
    /// 1-based index of the first data row (default = header_row + 1).
    #[serde(default = "default_data_start_row")]
    pub data_start_row: u32,
    /// Field renames + dtype overrides keyed by source column ordinal.
    #[serde(default)]
    pub fields: Vec<FieldOverride>,
    /// For pasted text: the delimiter used to split cells ("\t" or ",").
    #[serde(default)]
    pub delimiter: Option<String>,
    /// Text encoding of a CSV/TSV source file: "utf-8"/"gbk"/"gb18030".
    #[serde(default)]
    pub encoding: Option<String>,
    /// For pasted text: the raw pasted payload (Excel copy or TSV/CSV text).
    #[serde(default)]
    pub paste_text: Option<String>,
    /// For file sources: absolute path of the source file.
    #[serde(default)]
    pub file_path: Option<String>,
}

fn default_header_row() -> u32 {
    1
}
fn default_data_start_row() -> u32 {
    2
}

impl Default for ImportConfig {
    fn default() -> Self {
        ImportConfig {
            sheet_name: None,
            header_row: 1,
            data_start_row: 2,
            fields: Vec::new(),
            delimiter: None,
            encoding: None,
            paste_text: None,
            file_path: None,
        }
    }
}
