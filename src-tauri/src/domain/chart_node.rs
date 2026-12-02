//! 图表组件（`NodeKind::Analysis`）的规格：**绑数据集 + 通道映射**。
//!
//! 为什么单独一份：`page_layout` 只管"这块在画布上的哪一格"，而图表还多一层
//! "这份数据画成什么"。塞进 `page_layout` 会把那 300 行的 props 归一化撑成 600 行，
//! 而这一份要能被 `query_plan` 校验、被 SQL Builder 执行 —— 它属于查询域，不属于布局域。
//!
//! 红线不变：前端**只提交这份结构化描述**，不提交 SQL、不提交文件路径。
//! 列名在 Rust 侧对着 `DatasetVersion` 的 schema 校验（见 [`ChartNodeSpec::to_plan`]），
//! SQL 由 `query_sql::build_sql` 拼装，行数 / 超时 / 只读全都沿用既有那套。
use serde::{Deserialize, Serialize};

use crate::domain::query_plan::{Aggregation, CalcField, PlanFilter, QueryPlan};
use crate::error::AppError;

/// 图表画法。**换画法不动通道** —— 这正是通道式（encodings）相对"先选图表类型"的收益：
/// 条形 ⇄ 折线 ⇄ 面积 ⇄ 饼 ⇄ 表共用同一份 X / Y / 拆分。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChartMark {
    Bar,
    Line,
    Area,
    Pie,
    Table,
}

impl ChartMark {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "bar" => Some(ChartMark::Bar),
            "line" => Some(ChartMark::Line),
            "area" => Some(ChartMark::Area),
            "pie" => Some(ChartMark::Pie),
            "table" => Some(ChartMark::Table),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            ChartMark::Bar => "bar",
            ChartMark::Line => "line",
            ChartMark::Area => "area",
            ChartMark::Pie => "pie",
            ChartMark::Table => "table",
        }
    }
}

fn default_mark() -> String {
    ChartMark::Bar.as_str().to_string()
}

/// Y 轴通道：哪个字段 + 怎么聚合。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub struct YChannel {
    /// 字段名（来自该版本的 schema）。
    pub field: String,
    /// 缺省 `sum`。
    #[serde(default)]
    pub agg: Option<String>,
}

/// 单个系列的样式覆盖（2026-11-20）。`key` = 指标字段名：一张图里一个指标一份。
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
pub struct ChartSeriesStyle {
    pub key: String,
    /// 空 = 用配色板那一档。
    #[serde(default)]
    pub color: Option<String>,
    /// 空 / `inherit` = 跟随图表类型。
    #[serde(default)]
    pub shape: Option<String>,
    /// 空 / `inherit` = 左轴。
    #[serde(default)]
    pub axis: Option<String>,
}

/// 样式。**全部有默认值**：老数据 / 少传几个键都不该存不进去。
///
/// 与 `props` 同一条口径（`deny_unknown_fields`）：多传一个键就报错，别往库里写
/// "以后没人认识"的数据。
///
/// 颜色一律存**空串 = 跟随主题**：渲染层回落到 `--chart-*` / 文字 token，
/// 只有用户真的挑过颜色才存值（这样主题切换时默认色还能跟着走）。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
pub struct ChartStyle {
    /// `v` 竖向 / `h` 横向（只对条形有意义）。
    #[serde(default = "default_dir")]
    pub dir: String,
    /// 条形宽度，占一格的百分比（20–100）。
    #[serde(default = "default_bar_width")]
    pub bar_width: u32,
    #[serde(default = "default_radius")]
    pub bar_radius: u32,
    #[serde(default = "default_gap")]
    pub bar_gap: u32,
    /// `group` 并排 / `stack` 堆叠。
    #[serde(default = "default_stack")]
    pub stack: String,
    #[serde(default = "on")]
    pub y_axis: bool,
    #[serde(default = "on")]
    pub grid: bool,
    #[serde(default = "on")]
    pub x_axis: bool,
    /// 数值格式：auto / raw / full / wan / yi / pct / fix0 / fix1 / fix2。
    #[serde(default = "default_num_format")]
    pub num_format: String,
    #[serde(default = "default_digits")]
    pub digits: u32,
    /// 自动小数：去掉尾随 0；关掉 = 固定位数。
    #[serde(default = "on")]
    pub digits_auto: bool,
    #[serde(default)]
    pub prefix: String,
    #[serde(default)]
    pub suffix: String,
    #[serde(default)]
    pub label: bool,
    #[serde(default = "default_label_pos")]
    pub label_pos: String,
    #[serde(default = "default_label_size")]
    pub label_size: u32,
    #[serde(default)]
    pub label_color: String,
    #[serde(default)]
    pub legend: bool,
    /// top / bottom / right。
    #[serde(default = "default_legend_position")]
    pub legend_position: String,
    #[serde(default = "default_legend_size")]
    pub legend_size: u32,
    #[serde(default)]
    pub legend_color: String,
    /// blue / teal / mono。
    #[serde(default = "default_palette")]
    pub palette: String,
    /// 旧字段：只存布尔（自动标题）。新面板用 `title_text`。
    #[serde(default)]
    pub title: bool,
    #[serde(default)]
    pub title_text: String,
    /// left / center / right。
    #[serde(default = "default_title_align")]
    pub title_align: String,
    #[serde(default = "default_title_size")]
    pub title_size: u32,
    #[serde(default)]
    pub title_color: String,
    #[serde(default = "default_padding")]
    pub padding: u32,
    #[serde(default = "on")]
    pub tooltip: bool,
    #[serde(default)]
    pub x_title: String,
    #[serde(default)]
    pub y_title: String,
    #[serde(default)]
    pub right_title: String,
    /// 分类轴标签角度（-90–90 度）。
    #[serde(default)]
    pub x_angle: i32,
    #[serde(default = "default_axis_size")]
    pub axis_size: u32,
    #[serde(default)]
    pub axis_color: String,
    #[serde(default)]
    pub y_min: Option<f64>,
    #[serde(default)]
    pub y_max: Option<f64>,
    #[serde(default)]
    pub right_min: Option<f64>,
    #[serde(default)]
    pub right_max: Option<f64>,
    #[serde(default)]
    pub grid_color: String,
    /// solid / dash / dot。
    #[serde(default = "default_grid_style")]
    pub grid_style: String,
    /// horizontal / vertical / both。
    #[serde(default = "default_grid_direction")]
    pub grid_direction: String,
    #[serde(default = "default_grid_width")]
    pub grid_width: u32,
    #[serde(default)]
    pub reference_value: Option<f64>,
    #[serde(default)]
    pub reference_label: String,
    #[serde(default)]
    pub reference_color: String,
    /// left / right。
    #[serde(default = "default_left")]
    pub reference_axis: String,
    /// straight / step / smooth。
    #[serde(default = "default_line_shape")]
    pub line_shape: String,
    #[serde(default)]
    pub connect_nulls: bool,
    #[serde(default = "default_line_width")]
    pub line_width: u32,
    #[serde(default = "on")]
    pub points: bool,
    #[serde(default = "default_area_opacity")]
    pub area_opacity: u32,
    #[serde(default = "default_line_width")]
    pub area_line_width: u32,
    /// 饼图内径百分比（0–85）。
    #[serde(default)]
    pub donut: u32,
    /// 饼图用哪个指标（字段名）；空 = 第一个指标。
    #[serde(default)]
    pub pie_series: String,
    /// compact / normal / roomy。
    #[serde(default = "default_table_density")]
    pub table_density: String,
    #[serde(default = "default_table_font")]
    pub table_font: u32,
    #[serde(default)]
    pub table_header: String,
    #[serde(default = "on")]
    pub stripes: bool,
    #[serde(default = "on")]
    pub row_lines: bool,
    /// none / bars / threshold。
    #[serde(default = "default_table_format")]
    pub table_format: String,
    /// 条件格式应用到哪个指标（字段名）；空 = 所有指标。
    #[serde(default)]
    pub table_metric: String,
    #[serde(default)]
    pub table_threshold: f64,
    #[serde(default)]
    pub table_accent: String,
    #[serde(default)]
    pub background: String,
    #[serde(default)]
    pub border_color: String,
    #[serde(default)]
    pub border_width: u32,
    #[serde(default)]
    pub radius: u32,
    #[serde(default)]
    pub series: Vec<ChartSeriesStyle>,
    /// 系列顺序（指标字段名）。空 = 按 values 顺序。
    #[serde(default)]
    pub series_order: Vec<String>,
}

fn default_dir() -> String {
    "v".into()
}
fn default_bar_width() -> u32 {
    62
}
fn default_radius() -> u32 {
    4
}
fn default_gap() -> u32 {
    10
}
fn default_stack() -> String {
    "group".into()
}
fn on() -> bool {
    true
}
fn default_num_format() -> String {
    "auto".into()
}
fn default_digits() -> u32 {
    1
}
fn default_label_pos() -> String {
    "outside".into()
}
fn default_label_size() -> u32 {
    11
}
fn default_palette() -> String {
    "blue".into()
}
fn default_padding() -> u32 {
    16
}
fn default_legend_position() -> String {
    "bottom".into()
}
fn default_legend_size() -> u32 {
    11
}
fn default_title_align() -> String {
    "left".into()
}
fn default_title_size() -> u32 {
    15
}
fn default_axis_size() -> u32 {
    11
}
fn default_grid_style() -> String {
    "solid".into()
}
fn default_grid_direction() -> String {
    "horizontal".into()
}
fn default_grid_width() -> u32 {
    1
}
fn default_left() -> String {
    "left".into()
}
fn default_line_shape() -> String {
    "straight".into()
}
fn default_line_width() -> u32 {
    2
}
fn default_area_opacity() -> u32 {
    18
}
fn default_table_density() -> String {
    "normal".into()
}
fn default_table_font() -> u32 {
    12
}
fn default_table_format() -> String {
    "none".into()
}

impl Default for ChartStyle {
    fn default() -> Self {
        ChartStyle {
            dir: default_dir(),
            bar_width: default_bar_width(),
            bar_radius: default_radius(),
            bar_gap: default_gap(),
            stack: default_stack(),
            y_axis: true,
            grid: true,
            x_axis: true,
            num_format: default_num_format(),
            digits: default_digits(),
            digits_auto: true,
            prefix: String::new(),
            suffix: String::new(),
            label: false,
            label_pos: default_label_pos(),
            label_size: default_label_size(),
            label_color: String::new(),
            legend: false,
            legend_position: default_legend_position(),
            legend_size: default_legend_size(),
            legend_color: String::new(),
            palette: default_palette(),
            title: false,
            title_text: String::new(),
            title_align: default_title_align(),
            title_size: default_title_size(),
            title_color: String::new(),
            padding: default_padding(),
            tooltip: true,
            x_title: String::new(),
            y_title: String::new(),
            right_title: String::new(),
            x_angle: 0,
            axis_size: default_axis_size(),
            axis_color: String::new(),
            y_min: None,
            y_max: None,
            right_min: None,
            right_max: None,
            grid_color: String::new(),
            grid_style: default_grid_style(),
            grid_direction: default_grid_direction(),
            grid_width: default_grid_width(),
            reference_value: None,
            reference_label: String::new(),
            reference_color: String::new(),
            reference_axis: default_left(),
            line_shape: default_line_shape(),
            connect_nulls: false,
            line_width: default_line_width(),
            points: true,
            area_opacity: default_area_opacity(),
            area_line_width: default_line_width(),
            donut: 0,
            pie_series: String::new(),
            table_density: default_table_density(),
            table_font: default_table_font(),
            table_header: String::new(),
            stripes: true,
            row_lines: true,
            table_format: default_table_format(),
            table_metric: String::new(),
            table_threshold: 0.0,
            table_accent: String::new(),
            background: String::new(),
            border_color: String::new(),
            border_width: 0,
            radius: 0,
            series: Vec::new(),
            series_order: Vec::new(),
        }
    }
}

/// 一个图表组件的完整规格。
///
/// **一根通道可以放多个字段**（2026-11-20）：行 = 分组维度（顺序即嵌套顺序）、
/// 列 = 系列维度、值 = 指标（每个带自己的聚合）。输出列的顺序就是
/// `行... + 列... + 值...`，前端按"几行维度 / 几列维度 / 几个指标"切片。
///
/// 旧页面（2026-11-19 之前）存的是单个 `x` / `split` / `y`：这三个字段**只读兼容**，
/// 读的时候经 [`ChartNodeSpec::row_dims`] 等折进新通道；新写的一律走 `rows` / `cols` / `values`。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
pub struct ChartNodeSpec {
    /// 绑定的数据集。**图表不存数据**，只存这份引用。
    pub dataset_id: String,
    /// `None` = 跟随最新版本；有值 = 钉住那一个版本（不悄悄换数据）。
    #[serde(default)]
    pub version_id: Option<String>,
    #[serde(default = "default_mark")]
    pub mark: String,
    /// 行：分组维度（分类轴），可多个。
    #[serde(default)]
    pub rows: Vec<String>,
    /// 列：系列维度，可多个。
    #[serde(default)]
    pub cols: Vec<String>,
    /// 值：指标，可多个，各带聚合。
    #[serde(default)]
    pub values: Vec<YChannel>,
    /// 兼容旧页面：单个分类轴。
    #[serde(default)]
    pub x: Option<String>,
    /// 兼容旧页面：单个数值轴。
    #[serde(default)]
    pub y: Option<YChannel>,
    /// 兼容旧页面：单个系列维度。
    #[serde(default)]
    pub split: Option<String>,
    /// @deprecated 旧页面的行数上限（2026-11-19 之前）；新的 Top N 用下面那组字段。
    #[serde(default)]
    pub limit: Option<usize>,
    /// Top N 开关（2026-11-20）：开着才截取 + 排序。
    #[serde(default)]
    pub topn: bool,
    /// 每组取前几行（`topn` 开着时有效）。
    #[serde(default)]
    pub topn_n: Option<usize>,
    /// 按哪个指标排（必须出现在 `values` 里）；空 = 第一个指标。
    #[serde(default)]
    pub topn_by: Option<YChannel>,
    /// 按哪个行维度分组取前 N（空 = 全局 Top N）。
    #[serde(default)]
    pub topn_group: Option<String>,
    /// `desc`（默认，取最大的 N 行）/ `asc`（取最小的 N 行）。
    #[serde(default)]
    pub topn_dir: Option<String>,
    /// 「自定义维度 / 指标」的计算列（2026-11-20）：结构化描述（来源字段 + 聚合 + 分组依据），
    /// SQL 由后端拼；名字在行 / 列 / 值里当普通字段用。
    #[serde(default)]
    pub calc: Vec<CalcField>,
    /// 「筛选」通道（2026-11-20）：与 `QueryPlan` 的过滤条件**同形**，这里只存，
    /// 字段名 / 操作符 / 取值是否成立全交给 `services::query_plan::validate` 对着版本 schema 判
    /// （界面上一律 `issues` 逐条说，不在保存时猜）。
    #[serde(default)]
    pub filters: Vec<PlanFilter>,
    #[serde(default)]
    pub style: ChartStyle,
}

/// 通道上限：维度再多图也读不出来；值再多图例就成一片字。
const MAX_DIMS: usize = 6;
const MAX_VALUES: usize = 8;
/// 筛选条件上限：再多就是"该回 SQL 里写"，不是图表的活。
const MAX_FILTERS: usize = 8;
/// 计算字段上限（与 `services::query_plan::MAX_CALC` 同一条口径）。
const MAX_CALC: usize = 4;
/// 系列样式上限：系列是「列值 × 指标」，最多 6 维 × 8 指标；这里只挡明显失控的数组。
const MAX_SERIES: usize = 64;

/// 去掉空串与空白，保持顺序。
fn clean(list: &[String]) -> Vec<String> {
    list.iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

impl ChartNodeSpec {
    /// 有效的行维度：新的 `rows` 优先，空则退回旧的单个 `x`。
    pub fn row_dims(&self) -> Vec<String> {
        let rows = clean(&self.rows);
        if !rows.is_empty() {
            return rows;
        }
        self.x
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| vec![s.to_string()])
            .unwrap_or_default()
    }

    /// 有效的列维度：新的 `cols` 优先，空则退回旧的单个 `split`。
    pub fn col_dims(&self) -> Vec<String> {
        let cols = clean(&self.cols);
        if !cols.is_empty() {
            return cols;
        }
        self.split
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| vec![s.to_string()])
            .unwrap_or_default()
    }

    /// 有效的指标：新的 `values` 优先，空则退回旧的单个 `y`。
    pub fn measures(&self) -> Vec<YChannel> {
        let values: Vec<YChannel> = self
            .values
            .iter()
            .filter(|v| !v.field.trim().is_empty())
            .cloned()
            .collect();
        if !values.is_empty() {
            return values;
        }
        self.y
            .clone()
            .filter(|v| !v.field.trim().is_empty())
            .map(|v| vec![v])
            .unwrap_or_default()
    }

    /// 校验一遍再写库。范围 / 枚举值不对就报错 —— 与其它组件的 props 同一条口径。
    pub fn validate(&self) -> Result<(), AppError> {
        if self.dataset_id.trim().is_empty() {
            return Err(AppError::InvalidInput("图表必须绑定一个数据集".into()));
        }
        if self.dataset_id.len() > 64 {
            return Err(AppError::InvalidInput("数据集 id 太长".into()));
        }
        if ChartMark::parse(&self.mark).is_none() {
            return Err(AppError::InvalidInput(format!(
                "不认识的画法：{}",
                self.mark
            )));
        }
        if self.row_dims().len() + self.col_dims().len() > MAX_DIMS * 2 {
            return Err(AppError::InvalidInput("维度太多了（每类最多 6 个）".into()));
        }
        if self.measures().len() > MAX_VALUES {
            return Err(AppError::InvalidInput("指标太多了（最多 8 个）".into()));
        }
        if self.calc.len() > MAX_CALC {
            return Err(AppError::InvalidInput(format!(
                "计算字段太多了（最多 {MAX_CALC} 个）"
            )));
        }
        for (i, c) in self.calc.iter().enumerate() {
            if c.name.trim().is_empty() {
                return Err(AppError::InvalidInput(format!(
                    "第 {} 个计算字段还没有名字",
                    i + 1
                )));
            }
            if c.field.trim().is_empty() {
                return Err(AppError::InvalidInput(format!(
                    "计算字段「{}」还没有选字段",
                    c.name.trim()
                )));
            }
        }
        if self.filters.len() > MAX_FILTERS {
            return Err(AppError::InvalidInput(format!(
                "筛选条件太多了（最多 {MAX_FILTERS} 条）"
            )));
        }
        for (i, f) in self.filters.iter().enumerate() {
            if f.field.trim().is_empty() {
                return Err(AppError::InvalidInput(format!(
                    "第 {} 条筛选还没选字段",
                    i + 1
                )));
            }
            if f.value.as_deref().is_some_and(|v| v.chars().count() > 200) {
                return Err(AppError::InvalidInput("筛选取值最多 200 个字".into()));
            }
            if f.values.len() > 50 {
                return Err(AppError::InvalidInput("一条筛选最多 50 个候选值".into()));
            }
        }
        if let Some(n) = self.topn_n {
            if n == 0 || n > 1_000 {
                return Err(AppError::InvalidInput(
                    "Top N 的行数必须在 1–1000 之间".into(),
                ));
            }
        }
        if !["v", "h"].contains(&self.style.dir.as_str()) {
            return Err(AppError::InvalidInput("方向只能是 v 或 h".into()));
        }
        if !["group", "stack"].contains(&self.style.stack.as_str()) {
            return Err(AppError::InvalidInput("堆叠只能是 group 或 stack".into()));
        }
        if ![
            "auto", "raw", "full", "wan", "yi", "pct", "fix0", "fix1", "fix2",
        ]
        .contains(&self.style.num_format.as_str())
        {
            return Err(AppError::InvalidInput("不认识的数值格式".into()));
        }
        if !["outside", "inside"].contains(&self.style.label_pos.as_str()) {
            return Err(AppError::InvalidInput(
                "标签位置只能是 outside 或 inside".into(),
            ));
        }
        if !["top", "bottom", "right"].contains(&self.style.legend_position.as_str()) {
            return Err(AppError::InvalidInput("图例位置只能是上、下、右".into()));
        }
        if !["blue", "teal", "mono"].contains(&self.style.palette.as_str()) {
            return Err(AppError::InvalidInput("不认识的配色".into()));
        }
        if !["left", "center", "right"].contains(&self.style.title_align.as_str()) {
            return Err(AppError::InvalidInput(
                "标题对齐只能靠左、居中或靠右".into(),
            ));
        }
        if !["solid", "dash", "dot"].contains(&self.style.grid_style.as_str()) {
            return Err(AppError::InvalidInput(
                "网格线型只能是实线、虚线或点线".into(),
            ));
        }
        if !["horizontal", "vertical", "both"].contains(&self.style.grid_direction.as_str()) {
            return Err(AppError::InvalidInput("网格方向只能是横、竖或横竖".into()));
        }
        if !["left", "right"].contains(&self.style.reference_axis.as_str()) {
            return Err(AppError::InvalidInput("参考线只能挂在左轴或右轴".into()));
        }
        if !["straight", "step", "smooth"].contains(&self.style.line_shape.as_str()) {
            return Err(AppError::InvalidInput(
                "连线方式只能是直线、阶梯或平滑".into(),
            ));
        }
        if !["compact", "normal", "roomy"].contains(&self.style.table_density.as_str()) {
            return Err(AppError::InvalidInput(
                "表格行高只能是紧凑、标准或宽松".into(),
            ));
        }
        if !["none", "bars", "threshold"].contains(&self.style.table_format.as_str()) {
            return Err(AppError::InvalidInput(
                "表格数值样式只能是无、数据条或阈值".into(),
            ));
        }
        check(self.style.bar_width, 20, 100, "条形宽度")?;
        check(self.style.bar_radius, 0, 16, "圆角")?;
        check(self.style.bar_gap, 0, 30, "系列间距")?;
        check(self.style.digits, 0, 4, "小数位")?;
        check(self.style.label_size, 9, 18, "标签字号")?;
        check(self.style.legend_size, 9, 18, "图例字号")?;
        check(self.style.title_size, 11, 30, "标题字号")?;
        check(self.style.axis_size, 9, 16, "刻度字号")?;
        check(self.style.grid_width, 1, 4, "网格线宽")?;
        check(self.style.line_width, 1, 8, "线宽")?;
        check(self.style.area_line_width, 1, 8, "面积线宽")?;
        check(self.style.area_opacity, 0, 100, "填充透明度")?;
        check(self.style.donut, 0, 85, "饼图内径")?;
        check(self.style.table_font, 10, 18, "表格字号")?;
        check(self.style.border_width, 0, 5, "边框宽度")?;
        check(self.style.radius, 0, 32, "容器圆角")?;
        check(self.style.padding, 4, 40, "内边距")?;
        if !(-90..=90).contains(&self.style.x_angle) {
            return Err(AppError::InvalidInput("标签角度必须在 -90–90 之间".into()));
        }
        if self.style.prefix.chars().count() > 8 || self.style.suffix.chars().count() > 8 {
            return Err(AppError::InvalidInput("前后缀最多 8 个字".into()));
        }
        for (label, text, max) in [
            ("标题", &self.style.title_text, 80usize),
            ("分类轴标题", &self.style.x_title, 40),
            ("左轴标题", &self.style.y_title, 40),
            ("右轴标题", &self.style.right_title, 40),
            ("参考线名称", &self.style.reference_label, 40),
        ] {
            if text.chars().count() > max {
                return Err(AppError::InvalidInput(format!("{label}最多 {max} 个字")));
            }
        }
        for (label, color) in [
            ("标题颜色", &self.style.title_color),
            ("图例颜色", &self.style.legend_color),
            ("标签颜色", &self.style.label_color),
            ("刻度颜色", &self.style.axis_color),
            ("网格颜色", &self.style.grid_color),
            ("参考线颜色", &self.style.reference_color),
            ("表头颜色", &self.style.table_header),
            ("强调色", &self.style.table_accent),
            ("背景色", &self.style.background),
            ("边框颜色", &self.style.border_color),
        ] {
            if color.chars().count() > 64 {
                return Err(AppError::InvalidInput(format!("{label}太长")));
            }
        }
        if self.style.series.len() > MAX_SERIES {
            return Err(AppError::InvalidInput("系列样式太多".into()));
        }
        for series in &self.style.series {
            if series.key.trim().is_empty() {
                return Err(AppError::InvalidInput("系列样式缺少指标".into()));
            }
            if let Some(shape) = &series.shape {
                if !["", "inherit", "bar", "line", "area"].contains(&shape.as_str()) {
                    return Err(AppError::InvalidInput("不认识的系列图形".into()));
                }
            }
            if let Some(axis) = &series.axis {
                if !["", "inherit", "left", "right"].contains(&axis.as_str()) {
                    return Err(AppError::InvalidInput("系列数值轴只能是左轴或右轴".into()));
                }
            }
        }
        if self.style.series_order.len() > MAX_SERIES {
            return Err(AppError::InvalidInput("系列顺序太长".into()));
        }
        Ok(())
    }

    /// 把通道映射翻译成 `QueryPlan` —— 执行层只认它，不认这份 spec。
    ///
    /// 维度顺序 = `行... + 列...`（**行在前**）：输出列是"行维度 + 列维度 + 指标"，
    /// 前端按这个顺序切片画分类 / 系列。同一字段在行与列里各出现一次没有意义，去重。
    pub fn to_plan(&self, version_id: &str) -> Result<QueryPlan, AppError> {
        let rows = self.row_dims();
        if rows.is_empty() {
            return Err(AppError::InvalidInput(
                "图表还没有选行维度（分类轴）".into(),
            ));
        }
        let values = self.measures();
        if values.is_empty() {
            return Err(AppError::InvalidInput("图表还没有选指标（数值轴）".into()));
        }

        let mut dimensions = rows;
        for col in self.col_dims() {
            if !dimensions.contains(&col) {
                dimensions.push(col);
            }
        }

        let measures = values
            .iter()
            .map(|v| {
                let agg = parse_agg(v.agg.as_deref().unwrap_or("sum"))?;
                Ok(crate::domain::query_plan::Measure {
                    field: v.field.trim().to_string(),
                    agg,
                    alias: None,
                })
            })
            .collect::<Result<Vec<_>, AppError>>()?;

        // ── Top N（2026-11-20）──
        // 没开：不排序、不截取（`limit` 只留给老页面，新的一律走 topn_n）。
        // 开了：按 `topn_by`（缺省第一个指标）排序；`topn_group` 有值 = 每组前 N。
        let mut order_by = Vec::new();
        let mut rank = None;
        if self.topn {
            let by = self
                .topn_by
                .as_ref()
                .filter(|v| !v.field.trim().is_empty())
                .cloned()
                .unwrap_or_else(|| values[0].clone());
            let agg = parse_agg(by.agg.as_deref().unwrap_or("sum"))?;
            let output = output_name(by.field.trim(), agg);
            // 排序依据必须真的在指标里（否则 SQL 指不到任何输出列）
            if !measures
                .iter()
                .any(|m| output_name(&m.field, m.agg) == output)
            {
                return Err(AppError::InvalidInput(format!(
                    "Top N 的排序指标「{}」不在值里",
                    by.field
                )));
            }
            let desc = self.topn_dir.as_deref() != Some("asc");
            let sort = crate::domain::query_plan::PlanSort {
                field: output,
                dir: if desc {
                    crate::domain::query_plan::SortDirection::Desc
                } else {
                    crate::domain::query_plan::SortDirection::Asc
                },
                nulls_first: false,
            };
            order_by.push(sort.clone());
            let n = self
                .topn_n
                .unwrap_or_else(|| self.limit.unwrap_or(10))
                .clamp(1, 1000);
            let group = self
                .topn_group
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            // 分组维度必须在行的维度里（列维度的组合是"系列"，按它分组没有意义）
            let partition_by = match group {
                Some(g) if dimensions.iter().any(|d| d == g) => vec![g.to_string()],
                Some(g) => {
                    return Err(AppError::InvalidInput(format!(
                        "Top N 的分组维度「{g}」不在行维度里"
                    )))
                }
                None => Vec::new(),
            };
            rank = Some(crate::domain::query_plan::PlanRank {
                partition_by,
                order: sort,
                limit: n,
            });
        }

        Ok(QueryPlan {
            version_id: version_id.to_string(),
            dimensions,
            measures,
            calc: self.calc.clone(),
            filters: self
                .filters
                .iter()
                .filter(|f| !f.field.trim().is_empty())
                .map(|f| PlanFilter {
                    field: f.field.trim().to_string(),
                    op: f.op,
                    value: f.value.as_ref().map(|v| v.trim().to_string()),
                    values: f
                        .values
                        .iter()
                        .map(|v| v.trim().to_string())
                        .filter(|v| !v.is_empty())
                        .collect(),
                    case_sensitive: f.case_sensitive,
                    logic: f.logic,
                })
                .collect(),
            order_by,
            // 开了 Top N 时行数由 rank 管，外层上限走默认值（5000）；没开就不截取新页面
            limit: if self.topn { None } else { self.limit },
            rank,
        })
    }
}

/// 指标输出列名（与 `services::query_plan` 的缺省别名同一条规则）。
fn output_name(field: &str, agg: Aggregation) -> String {
    crate::services::query_plan::default_alias(&crate::domain::query_plan::Measure {
        field: field.to_string(),
        agg,
        alias: None,
    })
}

/// 聚合方式白名单（同一份口径，前端 `chartFieldOptions` 也按这个列）。
fn parse_agg(raw: &str) -> Result<Aggregation, AppError> {
    match raw {
        "sum" => Ok(Aggregation::Sum),
        "avg" => Ok(Aggregation::Avg),
        "min" => Ok(Aggregation::Min),
        "max" => Ok(Aggregation::Max),
        "count" => Ok(Aggregation::Count),
        "count_distinct" => Ok(Aggregation::CountDistinct),
        other => Err(AppError::InvalidInput(format!("不认识的聚合方式：{other}"))),
    }
}

fn check(v: u32, lo: u32, hi: u32, label: &str) -> Result<(), AppError> {
    if v < lo || v > hi {
        return Err(AppError::InvalidInput(format!(
            "{label}必须在 {lo}–{hi} 之间"
        )));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::query_plan::{FilterOp, Logic};

    fn spec() -> ChartNodeSpec {
        ChartNodeSpec {
            dataset_id: "ds-1".into(),
            version_id: None,
            mark: "bar".into(),
            rows: vec!["city".into()],
            cols: Vec::new(),
            values: vec![YChannel {
                field: "gmv".into(),
                agg: Some("sum".into()),
            }],
            x: None,
            y: None,
            split: None,
            limit: Some(10),
            topn: false,
            topn_n: None,
            topn_by: None,
            topn_group: None,
            topn_dir: None,
            filters: Vec::new(),
            calc: Vec::new(),
            style: ChartStyle::default(),
        }
    }

    #[test]
    fn plan_puts_rows_then_cols_then_measures() {
        let mut s = spec();
        s.rows = vec!["city".into(), "region".into()];
        s.cols = vec!["channel".into()];
        s.values = vec![
            YChannel {
                field: "gmv".into(),
                agg: Some("sum".into()),
            },
            YChannel {
                field: "profit".into(),
                agg: Some("avg".into()),
            },
        ];
        let plan = s.to_plan("v1").unwrap();
        assert_eq!(plan.version_id, "v1");
        // 行在前、列在后：前端按"几行维度 / 几列维度 / 几个指标"切片
        assert_eq!(plan.dimensions, vec!["city", "region", "channel"]);
        assert_eq!(plan.measures.len(), 2);
        assert_eq!(plan.measures[0].field, "gmv");
        assert_eq!(plan.measures[0].agg, Aggregation::Sum);
        assert_eq!(plan.measures[1].field, "profit");
        assert_eq!(plan.measures[1].agg, Aggregation::Avg);
        assert_eq!(plan.limit, Some(10));
    }

    #[test]
    fn legacy_single_channels_still_work() {
        // 2026-11-19 之前存的页面只有 x / y / split：读的时候折进新通道，不许报错
        let mut s = spec();
        s.rows = Vec::new();
        s.values = Vec::new();
        s.x = Some("city".into());
        s.y = Some(YChannel {
            field: "gmv".into(),
            agg: None,
        });
        s.split = Some("channel".into());
        let plan = s.to_plan("v1").unwrap();
        assert_eq!(plan.dimensions, vec!["city", "channel"]);
        assert_eq!(plan.measures.len(), 1);
        assert_eq!(plan.measures[0].agg, Aggregation::Sum);
    }

    #[test]
    fn same_dimension_in_rows_and_cols_is_dropped() {
        // 同一列既当行又当列 = 没有意义，也过不了 GROUP BY 的直觉；直接当成没放列。
        let mut s = spec();
        s.cols = vec!["city".into()];
        assert_eq!(s.to_plan("v1").unwrap().dimensions, vec!["city"]);
    }

    #[test]
    fn filters_ride_along_in_order() {
        // 「筛选」通道（2026-11-20）：图表的筛选就是 `QueryPlan.filters`，顺序即条件顺序
        // （`logic` 是"与前一条怎么连"）。空白只修边、不改写：字段与取值都 trim。
        let mut s = spec();
        s.filters = vec![
            filter(" region ", FilterOp::Eq, Some(" 华东 ")),
            filter("gmv", FilterOp::Ge, Some("100")),
        ];
        s.filters[1].logic = Logic::Or;
        let plan = s.to_plan("v1").unwrap();
        assert_eq!(plan.filters.len(), 2);
        assert_eq!(plan.filters[0].field, "region");
        assert_eq!(plan.filters[0].value.as_deref(), Some("华东"));
        assert_eq!(plan.filters[1].logic, Logic::Or);
        // 维度 / 指标照旧，筛选不影响通道
        assert_eq!(plan.dimensions, vec!["city"]);
        assert_eq!(plan.measures.len(), 1);
    }

    #[test]
    fn calc_fields_ride_along_with_the_spec() {
        // 「自定义维度 / 指标」（2026-11-20）：图表只存结构化描述，名字随 plan 下去。
        let mut s = spec();
        s.calc = vec![
            CalcField {
                name: "区域总额".into(),
                field: "gmv".into(),
                agg: Aggregation::Sum,
                partition_by: vec!["city".into()],
            },
            CalcField {
                name: "订单数".into(),
                field: "gmv".into(),
                agg: Aggregation::Count,
                partition_by: Vec::new(),
            },
        ];
        let plan = s.to_plan("v1").unwrap();
        assert_eq!(plan.calc.len(), 2);
        assert_eq!(plan.calc[0].name, "区域总额");
        assert_eq!(plan.calc[0].partition_by, vec!["city"]);
        assert_eq!(plan.calc[1].agg, Aggregation::Count);
        // 通道不受影响
        assert_eq!(plan.dimensions, vec!["city"]);
        assert_eq!(plan.measures.len(), 1);
    }

    #[test]
    fn calc_fields_need_a_name_and_a_field() {
        let mut s = spec();
        s.calc = vec![CalcField {
            name: "  ".into(),
            field: "gmv".into(),
            agg: Aggregation::Sum,
            partition_by: Vec::new(),
        }];
        assert!(s
            .validate()
            .unwrap_err()
            .user_message()
            .contains("还没有名字"));
        s.calc[0].name = "x".into();
        s.calc[0].field = " ".into();
        assert!(s
            .validate()
            .unwrap_err()
            .user_message()
            .contains("还没有选字段"));
    }

    #[test]
    fn filters_are_capped_and_need_a_field() {
        let mut s = spec();
        s.filters = (0..=MAX_FILTERS)
            .map(|i| filter(&format!("f{i}"), FilterOp::IsNull, None))
            .collect();
        assert!(s
            .validate()
            .unwrap_err()
            .user_message()
            .contains("筛选条件太多"));

        let mut s = spec();
        s.filters = vec![filter("  ", FilterOp::IsNull, None)];
        assert!(s
            .validate()
            .unwrap_err()
            .user_message()
            .contains("还没选字段"));
    }

    #[test]
    fn filters_survive_a_json_round_trip() {
        // 页面保存走 serde（`deny_unknown_fields`）：这份 spec 多一个键就会被拒，
        // 所以 TS 的 `AnalysisProps.filters` 与这里必须同时存在。
        let mut s = spec();
        s.filters = vec![filter("city", FilterOp::In, None)];
        s.filters[0].values = vec!["北京".into(), "上海".into()];
        let json = serde_json::to_string(&s).unwrap();
        let back: ChartNodeSpec = serde_json::from_str(&json).unwrap();
        assert_eq!(back.filters, s.filters);
        let plan = back.to_plan("v1").unwrap();
        assert_eq!(plan.filters[0].values, vec!["北京", "上海"]);
    }

    fn filter(field: &str, op: FilterOp, value: Option<&str>) -> PlanFilter {
        PlanFilter {
            field: field.into(),
            op,
            value: value.map(str::to_string),
            values: Vec::new(),
            case_sensitive: false,
            logic: Logic::And,
        }
    }

    #[test]
    fn blank_entries_are_ignored() {
        let mut s = spec();
        s.rows = vec![" city ".into(), "  ".into()];
        s.values = vec![YChannel {
            field: " ".into(),
            agg: None,
        }];
        // 全空 = 没选（走错误分支），不把空串当成合法字段
        assert!(s.to_plan("v1").is_err());
    }

    #[test]
    fn missing_channels_are_actionable_errors() {
        let mut s = spec();
        s.rows = Vec::new();
        assert!(s
            .to_plan("v1")
            .unwrap_err()
            .user_message()
            .contains("行维度"));
        let mut s = spec();
        s.values = Vec::new();
        assert!(s.to_plan("v1").unwrap_err().user_message().contains("指标"));
    }

    #[test]
    fn unknown_agg_is_refused() {
        let mut s = spec();
        s.values = vec![YChannel {
            field: "gmv".into(),
            agg: Some("median".into()),
        }];
        assert!(s.to_plan("v1").is_err());
    }

    #[test]
    fn validate_caps_channel_counts() {
        let mut s = spec();
        s.values = (0..9)
            .map(|i| YChannel {
                field: format!("m{i}"),
                agg: None,
            })
            .collect();
        assert!(s.validate().is_err());
        let mut s = spec();
        s.rows = (0..7).map(|i| format!("d{i}")).collect();
        s.cols = (0..7).map(|i| format!("c{i}")).collect();
        assert!(s.validate().is_err());
    }

    /// Top N：默认按第一个指标倒序，套一层「每组前 N 行」，`limit` 不再生效。
    #[test]
    fn topn_orders_by_first_measure_and_ranks_globally() {
        let mut s = spec();
        s.topn = true;
        s.topn_n = Some(5);
        let plan = s.to_plan("v1").unwrap();
        assert_eq!(plan.order_by.len(), 1);
        assert_eq!(plan.order_by[0].field, "sum_gmv");
        assert_eq!(
            plan.order_by[0].dir,
            crate::domain::query_plan::SortDirection::Desc
        );
        let rank = plan.rank.expect("rank");
        assert!(rank.partition_by.is_empty(), "不分组 = 全局 Top N");
        assert_eq!(rank.limit, 5);
        assert_eq!(plan.limit, None, "开了 Top N 就不再按整表 limit 截断");
    }

    /// 选了排序指标 / 分组维度 / 正序：都落到 plan 上。
    #[test]
    fn topn_honours_measure_group_and_direction() {
        let mut s = spec();
        s.rows = vec!["city".into(), "region".into()];
        s.values = vec![
            YChannel {
                field: "gmv".into(),
                agg: Some("sum".into()),
            },
            YChannel {
                field: "profit".into(),
                agg: Some("avg".into()),
            },
        ];
        s.topn = true;
        s.topn_n = Some(3);
        s.topn_by = Some(YChannel {
            field: "profit".into(),
            agg: Some("avg".into()),
        });
        s.topn_group = Some("region".into());
        s.topn_dir = Some("asc".into());
        let plan = s.to_plan("v1").unwrap();
        assert_eq!(plan.order_by[0].field, "avg_profit");
        assert_eq!(
            plan.order_by[0].dir,
            crate::domain::query_plan::SortDirection::Asc
        );
        let rank = plan.rank.expect("rank");
        assert_eq!(rank.partition_by, vec!["region"]);
        assert_eq!(rank.limit, 3);
    }

    /// 关掉 Top N：不排序、不排名（老页面的 limit 仍原样带出去）。
    #[test]
    fn topn_off_keeps_plan_plain() {
        let s = spec();
        let plan = s.to_plan("v1").unwrap();
        assert!(plan.order_by.is_empty());
        assert!(plan.rank.is_none());
        assert_eq!(plan.limit, Some(10));
    }

    /// 排序指标必须真的在「值」里；分组维度必须在「行」里 —— 否则明确报错。
    #[test]
    fn topn_rejects_unknown_measure_or_group() {
        let mut s = spec();
        s.topn = true;
        s.topn_by = Some(YChannel {
            field: "profit".into(),
            agg: Some("sum".into()),
        });
        assert!(s
            .to_plan("v1")
            .unwrap_err()
            .user_message()
            .contains("排序指标"));

        let mut s = spec();
        s.topn = true;
        s.topn_group = Some("channel".into());
        assert!(s
            .to_plan("v1")
            .unwrap_err()
            .user_message()
            .contains("分组维度"));
    }

    #[test]
    fn validate_rejects_out_of_range_style() {
        let mut s = spec();
        s.style.bar_width = 5;
        assert!(s.validate().is_err());
        let mut s = spec();
        s.style.num_format = "percent".into();
        assert!(s.validate().is_err());
        let mut s = spec();
        s.mark = "radar".into();
        assert!(s.validate().is_err());
    }

    #[test]
    fn default_style_is_valid() {
        assert!(spec().validate().is_ok());
        assert_eq!(ChartStyle::default().dir, "v");
        assert_eq!(ChartStyle::default().bar_width, 62);
        // 新增字段的默认值必须与 TS `DEFAULT_CHART_STYLE` 一致（两边各写一份）。
        let style = ChartStyle::default();
        assert_eq!(style.title_size, 15);
        assert_eq!(style.axis_size, 11);
        assert_eq!(style.legend_position, "bottom");
        assert_eq!(style.grid_direction, "horizontal");
        assert_eq!(style.table_density, "normal");
        assert_eq!(style.border_width, 0);
    }

    #[test]
    fn new_style_fields_survive_a_round_trip() {
        let mut s = spec();
        s.style.title_text = "订单表现".into();
        s.style.title_align = "center".into();
        s.style.legend = true;
        s.style.legend_position = "right".into();
        s.style.x_angle = -35;
        s.style.y_min = Some(0.0);
        s.style.y_max = Some(100.0);
        s.style.grid_style = "dash".into();
        s.style.line_shape = "smooth".into();
        s.style.series = vec![ChartSeriesStyle {
            key: "gmv".into(),
            color: Some("#123456".into()),
            shape: Some("line".into()),
            axis: Some("right".into()),
        }];
        s.style.series_order = vec!["gmv".into()];
        let json = serde_json::to_string(&s).unwrap();
        let back: ChartNodeSpec = serde_json::from_str(&json).unwrap();
        assert_eq!(back.style.title_text, "订单表现");
        assert_eq!(back.style.title_align, "center");
        assert_eq!(back.style.legend_position, "right");
        assert_eq!(back.style.x_angle, -35);
        assert_eq!(back.style.y_min, Some(0.0));
        assert_eq!(back.style.grid_style, "dash");
        assert_eq!(back.style.series.len(), 1);
        assert_eq!(back.style.series[0].axis.as_deref(), Some("right"));
        assert!(back.validate().is_ok());
    }

    #[test]
    fn old_style_without_new_keys_uses_defaults() {
        // 2026-11-20 之前的页面只存了老键：读的时候新键必须按默认值补齐，
        // 不能因为 `deny_unknown_fields` 之外的多缺字段把整页拒掉。
        let mut value = serde_json::to_value(spec()).unwrap();
        value["style"] = serde_json::json!({ "legend": true, "palette": "teal" });
        let back: ChartNodeSpec = serde_json::from_value(value).unwrap();
        assert!(back.style.legend);
        assert_eq!(back.style.palette, "teal");
        assert_eq!(back.style.title_size, 15);
        assert_eq!(back.style.grid_direction, "horizontal");
        assert_eq!(back.style.table_density, "normal");
        assert!(back.style.digits_auto);
        assert!(back.style.series.is_empty());
        assert!(back.validate().is_ok());
    }

    #[test]
    fn series_style_allows_column_times_measure() {
        // 系列是「列值 × 指标」：6 列 × 8 指标会超过原来的 8 条上限，
        // 但这是合法的图，不能因为样式数组长就拒绝保存。
        let mut s = spec();
        s.style.series = (0..12)
            .map(|i| ChartSeriesStyle {
                key: format!("[\"c{i}\",\"gmv\"]"),
                color: Some("#123456".into()),
                shape: None,
                axis: None,
            })
            .collect();
        assert!(s.validate().is_ok());
    }

    #[test]
    fn style_validation_covers_new_enums_and_ranges() {
        let mut s = spec();
        s.style.title_align = "justify".into();
        assert!(s.validate().is_err());
        s.style.title_align = "left".into();
        s.style.legend_position = "left".into();
        assert!(s.validate().is_err());
        s.style.legend_position = "bottom".into();
        s.style.x_angle = 120;
        assert!(s.validate().is_err());
        s.style.x_angle = 0;
        s.style.table_density = "wide".into();
        assert!(s.validate().is_err());
        s.style.table_density = "normal".into();
        s.style.series = vec![ChartSeriesStyle {
            key: "gmv".into(),
            color: None,
            shape: Some("radar".into()),
            axis: None,
        }];
        assert!(s.validate().is_err());
        s.style.series.clear();
        s.style.title_text = "x".repeat(81);
        assert!(s.validate().is_err());
    }
}
