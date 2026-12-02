use serde::{Deserialize, Serialize};

use crate::error::AppError;

/// 一页最多这么多**用户参考线**。跟 `MAX_NODES` 同一条理由：上限不是性能护栏，
/// 是挡住"脚本出错写了十万条"这类事故（参考线跟页面设置在同一行里一次写回）。
pub const MAX_GUIDES: usize = 200;

/// 参考线的坐标容差：前端存的是整数像素，这里只挡"真的画到画布外面"。
const GUIDE_EPSILON: f64 = 0.5;

/// 参考线方向：`v` = 垂直（位置是画布 x），`h` = 水平（位置是画布 y）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GuideAxis {
    V,
    H,
}

impl GuideAxis {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "v" => Some(GuideAxis::V),
            "h" => Some(GuideAxis::H),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            GuideAxis::V => "v",
            GuideAxis::H => "h",
        }
    }
}

/// 一条**用户参考线**（参考线 / 辅助线）：用户从画布右键菜单放上去、留在页面上、可拖可删。
///
/// 与 `PageSettings::guides`（智能参考线**开关**）**不是一回事**：那是拖组件时闪一下的
/// 临时对齐提示，这一份是页面内容 —— 跟页面一起保存 / 共享 / 导出。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PageGuide {
    pub id: String,
    pub axis: GuideAxis,
    /// 画布坐标（px）：`v` 是 x，`h` 是 y。
    pub pos: f64,
    /// 这条参考线自己的颜色（`#rgb` / `#rgba` / `#rrggbb` / `#rrggbbaa`）。
    ///
    /// `#[serde(default)]`：**加颜色之前存下的老行没有这一格**，读回来是 `None` ——
    /// 前端这时用默认色（原来的强调蓝），老参考线的长相不变。
    /// 序列化时 `None` 不写出去，库里不凭空多一个字段。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

/// 参考线颜色的**宽松**读法：认不出就当"没设"（前端回默认色），
/// **不因为一个坏颜色丢掉整条参考线**（跟"坏项跳过"同一条宽严口径）。
fn sanitize_guide_color(color: Option<String>) -> Option<String> {
    let raw = color?;
    let c = raw.trim();
    if is_hex_color(c) {
        Some(c.to_ascii_lowercase())
    } else {
        tracing::warn!(color = %c, "invalid guide color — falling back to default");
        None
    }
}

/// 库里 `user_guides_json` 的**宽松**读法：坏项跳过、记一条 warn，不把整页读挂
/// （与 `background` / `layout` 那些列同一口径）。老行是 `'[]'` → 空列表。
pub fn parse_guides(raw: &str) -> Vec<PageGuide> {
    let items: Vec<serde_json::Value> = match serde_json::from_str(raw) {
        Ok(v) => v,
        Err(e) => {
            tracing::warn!(error = %e, "unreadable user guides json — falling back to none");
            return Vec::new();
        }
    };
    let mut out = Vec::new();
    for item in items.into_iter().take(MAX_GUIDES) {
        match serde_json::from_value::<PageGuide>(item) {
            Ok(mut g) => {
                if g.id.trim().is_empty() || !g.pos.is_finite() {
                    tracing::warn!(guide_id = %g.id, "invalid user guide — skipped");
                    continue;
                }
                g.color = sanitize_guide_color(g.color);
                out.push(g);
            }
            Err(e) => tracing::warn!(error = %e, "invalid user guide — skipped"),
        }
    }
    out
}

/// 落库前的规范化（**写**这一侧是严格的）：id 合法、坐标有限、**不超出画布**。
///
/// 与节点同一条口径 —— 越界说明前端算错了，如实拒绝比默默夹回边界好
/// （夹回去会让用户看到"我放到这儿了，松手它自己跑别处"）。画布改小时前端会先夹。
pub fn normalize_guides(
    raw: &[PageGuide],
    width: u32,
    height: u32,
) -> Result<Vec<PageGuide>, AppError> {
    if raw.len() > MAX_GUIDES {
        return Err(AppError::InvalidInput(format!(
            "一页最多 {MAX_GUIDES} 条参考线"
        )));
    }
    let mut out = Vec::with_capacity(raw.len());
    for g in raw {
        let id = g.id.trim();
        if id.is_empty() || id.len() > 64 {
            return Err(AppError::InvalidInput("参考线 id 非法".into()));
        }
        if !g.pos.is_finite() {
            return Err(AppError::InvalidInput(format!("参考线 {id} 的位置非法")));
        }
        let limit = match g.axis {
            GuideAxis::V => width as f64,
            GuideAxis::H => height as f64,
        };
        if g.pos < 0.0 || g.pos > limit + GUIDE_EPSILON {
            return Err(AppError::InvalidInput(format!(
                "参考线 {id} 超出画布（pos={}，上限 {limit}）",
                g.pos
            )));
        }
        // 颜色是**可选**的：没设 / 空串 = 用默认色；设了就必须是十六进制色（写这一侧严格）
        let color = match g.color.as_deref().map(str::trim) {
            None | Some("") => None,
            Some(c) if is_hex_color(c) => Some(c.to_ascii_lowercase()),
            Some(c) => {
                return Err(AppError::InvalidInput(format!(
                    "参考线 {id} 的颜色非法（{c}）"
                )))
            }
        };
        out.push(PageGuide {
            id: id.to_string(),
            axis: g.axis,
            pos: g.pos,
            color,
        });
    }
    Ok(out)
}

/// 页面背景。白 = 一块白板；透明 = 导出时是真的透明（界面上画成棋盘格）；
/// `Custom` = 用户在取色盘里挑的颜色（`#rgb` / `#rrggbb` / `#rrggbbaa`）。
///
/// 2026-10-10：用户要"点开一个取色盘、唯一要求是能设成透明"，所以白/透明之外还得能存任意色。
/// 老的 `"white"` / `"transparent"` 两个值照旧（库里已有的行不用迁移）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PageBackground {
    White,
    Transparent,
    /// 自定义颜色（十六进制，可带 alpha）
    Custom(String),
}

/**
 * 线上就是**一个字符串**：`"white"` / `"transparent"` / `"#rrggbb"`。
 *
 * 不能靠 `#[derive(Serialize, Deserialize)]`：带数据的变体（`Custom(String)`）在 serde 默认的
 * 外部标记表示里是 `{"custom": "#ffffff"}`，而前端发的是裸字符串 —— 2026-10-10 用户存盘时报
 * "unknown variant `#ffffff`, expected one of `white`, `transparent`, `custom`"。
 * 手写这两个实现，收发都走 `parse` / `as_str`，与库里已有的文本列天然一致。
 */
impl Serialize for PageBackground {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for PageBackground {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let raw = String::deserialize(d)?;
        PageBackground::parse(&raw).ok_or_else(|| {
            serde::de::Error::custom(format!(
                "unknown page background: {raw}（只认 white / transparent / #rgb / #rrggbb / #rrggbbaa）"
            ))
        })
    }
}

impl PageBackground {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "white" => Some(PageBackground::White),
            "transparent" => Some(PageBackground::Transparent),
            // 只认 #rgb / #rgba / #rrggbb / #rrggbbaa：存进库的就是这个字符串，
            // 读回来也原样给前端（前端直接当 CSS 颜色用）。
            _ if is_hex_color(s) => Some(PageBackground::Custom(s.to_ascii_lowercase())),
            // **渐变**（用户 2026-10-14 选了"渐变全覆盖"）：`linear-gradient(…)` /
            // `radial-gradient(…)`。跟节点填充同一套口径 —— 只做长度 + 字符白名单校验、
            // **不解析语法**（它不参与计算，只被原样存回，前端直接当 CSS 背景用）。
            _ if is_gradient(s) => Some(PageBackground::Custom(s.to_string())),
            _ => None,
        }
    }

    pub fn as_str(&self) -> &str {
        match self {
            PageBackground::White => "white",
            PageBackground::Transparent => "transparent",
            PageBackground::Custom(hex) => hex.as_str(),
        }
    }
}

/// 一条渐变的 CSS 值：`linear-gradient(…)` / `radial-gradient(…)`。
///
/// 跟节点填充同一套白名单（见 `page_layout::NODE_FILL_MAX` 那一段）：长度 + 允许的字符。
/// **不解析**里面的角度与色标 —— 后端不认识它们，也不该认识。
fn is_gradient(s: &str) -> bool {
    const MAX: usize = 512;
    let t = s.trim();
    if t.len() > MAX {
        return false;
    }
    if !(t.starts_with("linear-gradient(") || t.starts_with("radial-gradient(")) {
        return false;
    }
    if !t.ends_with(')') {
        return false;
    }
    t.chars()
        .all(|c| c.is_ascii_alphanumeric() || "#(),.% -".contains(c))
}

/// 十六进制颜色：`#rgb` / `#rgba` / `#rrggbb` / `#rrggbbaa` —— **全仓唯一一份**。
///
/// 2026-10-14 code review 合并：原来"颜色"有两套口径 —— 这里收 3/4/6/8 位，
/// 而 `page_layout::check_color` 只收 7 位的 `#rrggbb`。两者对不上会**真出错**：
/// 前端的 `solidCss()` 在不透明度 < 100% 时输出 **8 位** `#rrggbbaa`（见 `lib/colorFill.ts`），
/// 于是"给文字挑一个半透明色"会被后端拒掉（实测报 `文字颜色要写成 #rrggbb`）。
/// 现在两边共用这一份。
pub(crate) fn is_hex_color(s: &str) -> bool {
    let Some(hex) = s.strip_prefix('#') else {
        return false;
    };
    matches!(hex.len(), 3 | 4 | 6 | 8) && hex.chars().all(|c| c.is_ascii_hexdigit())
}

/// 摆放模式：`free` = 组件摆在任意像素上；`grid` = 吸附到栅格（列 / 行）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CanvasLayout {
    Free,
    Grid,
}

impl CanvasLayout {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "free" => Some(CanvasLayout::Free),
            "grid" => Some(CanvasLayout::Grid),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            CanvasLayout::Free => "free",
            CanvasLayout::Grid => "grid",
        }
    }
}

/// 网格的画法：点阵 / 细线。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GridStyle {
    Dots,
    Lines,
}

impl GridStyle {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "dots" => Some(GridStyle::Dots),
            "lines" => Some(GridStyle::Lines),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            GridStyle::Dots => "dots",
            GridStyle::Lines => "lines",
        }
    }
}

/// 页面（Page）= 项目下的**一张固定尺寸画布** + 一组组件。
///
/// 画布有真实的宽高（`width` × `height`，px，默认 1200×840，与设计稿
/// 最初设计稿的 `DEFAULT_CANVAS` 对齐）：组件摆在画布坐标系里，
/// 原点在画布左上角，导出所见即所得。
///
/// 栅格参数（`columns` / `margin` / `gutter` / `row_height`）在 `layout = 'grid'` 时是
/// 吸附的目标；`layout = 'free'` 时组件不受栅格约束（网格仍可显示，纯参考）。
///
/// 组件（`PageNode`）在 `domain::page_layout` 里：页面这一层回答"画布多大、栅格怎么切"，
/// 节点那一层回答"哪一枚组件摆在哪个像素、多大、是哪一层"。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CanvasPage {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub created_at: String,
    pub updated_at: String,
    pub background: PageBackground,
    /// 画布宽（px，320–8000）。
    pub width: u32,
    /// 画布高（px，320–8000）。
    pub height: u32,
    /// 摆放模式：自由 / 栅格。
    pub layout: CanvasLayout,
    /// 是否显示网格。
    pub grid_visible: bool,
    /// 网格画法：点阵 / 细线。
    pub grid_style: GridStyle,
    /// 网格格边长（px，2–200）。
    pub grid_size: u32,
    /// 是否吸附（栅格 / 参考线 / 组件边缘）。
    pub snap: bool,
    /// 是否显示参考线 / 对齐提示。
    pub guides: bool,
    /// 是否显示标尺。
    pub rulers: bool,
    /// 看板栅格列数（2–24）。`layout = 'grid'` 时组件的左边界吸附到列上。
    pub columns: u32,
    /// 页边距（px）：栅格与内容离画布左右边缘的距离。
    ///
    /// **保留但不再使用**：迁移 040 之后真正的边距是下面那四边（`margin_top/right/…`）。
    /// 留着它是为了让迁移 036 / 037 的回填口径可追溯，以及老数据读得出来。
    pub margin: u32,
    /// **四边页边距**（px，各 0–240，迁移 040）：内容安全区离画布四条边的距离。
    /// 用户 2026-10-14："边距设置，四边边距都可单独设置"。
    pub margin_top: u32,
    pub margin_right: u32,
    pub margin_bottom: u32,
    pub margin_left: u32,
    /// 列间距（px）：相邻两列之间的空隙 —— 组件之间看上去的"缝"就是它。
    pub gutter: u32,
    /// 行高（px，8–200）：栅格模式下的行步长。
    pub row_height: u32,
    /// **用户参考线**（参考线 / 辅助线）：页面内容的一部分，跟页面一起保存 / 共享 / 导出。
    /// 老数据（迁移 038 之前）没有这一格 → 默认空列表。
    #[serde(default)]
    pub user_guides: Vec<PageGuide>,
}

#[derive(Debug, Clone)]
pub struct CreatePage {
    pub project_id: String,
    /// 空 = 由服务端按「未命名页面 N」自动编号（最小空号，见 `PageService::create`）。
    pub name: Option<String>,
}

#[derive(Debug, Clone)]
pub struct RenamePage {
    pub id: String,
    pub name: String,
}

/// 保存整页版面时，页面这一侧要带上的东西（不含 id / 名字 / 时间戳 ——
/// id 与项目归属不在这条路径上改，改名走 `rename_page`）。
/// 四边页边距的缺省值（= 迁移 035 给 `page_margin` 的默认值）。
fn default_margin() -> u32 {
    24
}

/// 页边距上限（px）：单边都不许超过它（跟 `page_margin` 那条同一个口径）。
pub const MARGIN_MAX: u32 = 240;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PageSettings {
    pub background: PageBackground,
    /// 画布宽（px，320–8000）。
    pub width: u32,
    /// 画布高（px，320–8000）。
    pub height: u32,
    /// 摆放模式：自由 / 栅格。
    pub layout: CanvasLayout,
    /// 是否显示网格。
    pub grid_visible: bool,
    /// 网格画法：点阵 / 细线。
    pub grid_style: GridStyle,
    /// 网格格边长（px，2–200）。
    pub grid_size: u32,
    /// 是否吸附。
    pub snap: bool,
    /// 是否显示参考线 / 对齐提示。
    pub guides: bool,
    /// 是否显示标尺。
    pub rulers: bool,
    /// 看板栅格列数（2–24）。
    pub columns: u32,
    /// 页边距（px，0–240）。**保留但不再使用**（见 `CanvasPage::margin`）。
    pub margin: u32,
    /// **四边页边距**（px，各 0–240，迁移 040）。
    /// 老请求没有这几格 → 缺省时回落到 `margin`（前端已经不再依赖这个兜底）。
    #[serde(default = "default_margin")]
    pub margin_top: u32,
    #[serde(default = "default_margin")]
    pub margin_right: u32,
    #[serde(default = "default_margin")]
    pub margin_bottom: u32,
    #[serde(default = "default_margin")]
    pub margin_left: u32,
    /// 列间距（px，0–96）。
    pub gutter: u32,
    /// 行高（px，8–200）。
    pub row_height: u32,
    /// **用户参考线**（参考线 / 辅助线）：页面内容的一部分（见 `PageGuide`）。
    /// 老请求没有这一格 → 默认空列表。
    #[serde(default)]
    pub user_guides: Vec<PageGuide>,
}

impl Default for PageSettings {
    /// 新建空白页的默认画布（与老 `canvas_pages` 各列默认值一致：
    /// 1200×840 / free / 显示网格点阵 8px / 吸附与参考线开 / 12 列 / 四边 24 / 列距 16 / 行高 24）。
    fn default() -> Self {
        PageSettings {
            background: PageBackground::White,
            width: 1200,
            height: 840,
            layout: CanvasLayout::Free,
            grid_visible: true,
            grid_style: GridStyle::Dots,
            grid_size: 8,
            snap: true,
            guides: true,
            rulers: true,
            columns: 12,
            margin: 24,
            margin_top: 24,
            margin_right: 24,
            margin_bottom: 24,
            margin_left: 24,
            gutter: 16,
            row_height: 24,
            user_guides: Vec::new(),
        }
    }
}

impl CanvasPage {
    /// 把页面摊平成设置（写文件时用）。
    pub fn settings(&self) -> PageSettings {
        PageSettings {
            background: self.background.clone(),
            width: self.width,
            height: self.height,
            layout: self.layout,
            grid_visible: self.grid_visible,
            grid_style: self.grid_style,
            grid_size: self.grid_size,
            snap: self.snap,
            guides: self.guides,
            rulers: self.rulers,
            columns: self.columns,
            margin: self.margin,
            margin_top: self.margin_top,
            margin_right: self.margin_right,
            margin_bottom: self.margin_bottom,
            margin_left: self.margin_left,
            gutter: self.gutter,
            row_height: self.row_height,
            user_guides: self.user_guides.clone(),
        }
    }

    /// 从身份 + 设置拼回 `CanvasPage`（读文件 / 迁移时用）。
    pub fn from_settings(
        id: String,
        project_id: String,
        name: String,
        created_at: String,
        updated_at: String,
        settings: PageSettings,
    ) -> Self {
        CanvasPage {
            id,
            project_id,
            name,
            created_at,
            updated_at,
            background: settings.background,
            width: settings.width,
            height: settings.height,
            layout: settings.layout,
            grid_visible: settings.grid_visible,
            grid_style: settings.grid_style,
            grid_size: settings.grid_size,
            snap: settings.snap,
            guides: settings.guides,
            rulers: settings.rulers,
            columns: settings.columns,
            margin: settings.margin,
            margin_top: settings.margin_top,
            margin_right: settings.margin_right,
            margin_bottom: settings.margin_bottom,
            margin_left: settings.margin_left,
            gutter: settings.gutter,
            row_height: settings.row_height,
            user_guides: settings.user_guides,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// 库里的 JSON 是**外部输入**：坏项跳过、坏整串回空，不把整页读挂。
    #[test]
    fn parse_guides_is_lenient() {
        // 老行 / 没存过 = 空列表
        assert_eq!(parse_guides("[]"), Vec::new());
        // 认不出的整串 → 空（不抛）
        assert_eq!(parse_guides("{不是 json"), Vec::new());
        assert_eq!(parse_guides("null"), Vec::new());
        // 逐项校验：坏方向 / 空 id / 位置不是数字 / 不是对象 → 跳过，好的留下
        let raw = json!([
            { "id": "ok", "axis": "v", "pos": 640 },
            { "id": "bad-axis", "axis": "x", "pos": 1 },
            { "id": "", "axis": "v", "pos": 1 },
            { "id": "bad-pos", "axis": "h", "pos": "nope" },
            { "id": "h1", "axis": "h", "pos": 12.5 },
            "not-an-object",
        ])
        .to_string();
        assert_eq!(
            parse_guides(&raw),
            vec![
                PageGuide {
                    id: "ok".into(),
                    axis: GuideAxis::V,
                    pos: 640.0,
                    color: None
                },
                PageGuide {
                    id: "h1".into(),
                    axis: GuideAxis::H,
                    pos: 12.5,
                    color: None
                },
            ]
        );
    }

    /// 颜色是 2026-10-13 加的**可选**字段：老行没有它照样读（`None` → 前端默认色）；
    /// 坏颜色只丢颜色、不丢参考线。
    #[test]
    fn parse_guides_tolerates_missing_or_bad_color() {
        let raw = json!([
            { "id": "old", "axis": "v", "pos": 10 },
            { "id": "colored", "axis": "v", "pos": 20, "color": "#FF8800" },
            { "id": "bad-color", "axis": "h", "pos": 30, "color": "red" },
            { "id": "empty-color", "axis": "h", "pos": 40, "color": "" },
        ])
        .to_string();
        assert_eq!(
            parse_guides(&raw),
            vec![
                PageGuide {
                    id: "old".into(),
                    axis: GuideAxis::V,
                    pos: 10.0,
                    color: None
                },
                // 存进来是大写，规范化成小写（与 `PageBackground::Custom` 同一条口径）
                PageGuide {
                    id: "colored".into(),
                    axis: GuideAxis::V,
                    pos: 20.0,
                    color: Some("#ff8800".into())
                },
                // 认不出的颜色 → 当没设，参考线留着
                PageGuide {
                    id: "bad-color".into(),
                    axis: GuideAxis::H,
                    pos: 30.0,
                    color: None
                },
                PageGuide {
                    id: "empty-color".into(),
                    axis: GuideAxis::H,
                    pos: 40.0,
                    color: None
                },
            ]
        );
    }

    /// 写这一侧：颜色要么是合法十六进制、要么不设，别的如实拒绝。
    #[test]
    fn normalize_guides_validates_color() {
        let with = |color: Option<&str>| PageGuide {
            id: "g".into(),
            axis: GuideAxis::V,
            pos: 10.0,
            color: color.map(str::to_string),
        };
        assert_eq!(
            normalize_guides(&[with(Some(" #AABBCC "))], 1200, 840).unwrap()[0].color,
            Some("#aabbcc".into())
        );
        assert_eq!(
            normalize_guides(&[with(None)], 1200, 840).unwrap()[0].color,
            None
        );
        // 空串 = 没设（前端清空颜色时可能这么发）
        assert_eq!(
            normalize_guides(&[with(Some("  "))], 1200, 840).unwrap()[0].color,
            None
        );
        for bad in ["red", "#12", "#gggggg", "rgb(1,2,3)"] {
            assert!(
                normalize_guides(&[with(Some(bad))], 1200, 840).is_err(),
                "{bad} 应当被拒"
            );
        }
    }

    /// 写这一侧是严格的：id / 坐标 / 画布边界都查，越界如实拒绝（不默默夹回）。
    #[test]
    fn normalize_guides_validates_bounds() {
        let g = |id: &str, axis: GuideAxis, pos: f64| PageGuide {
            id: id.into(),
            axis,
            pos,
            color: None,
        };

        // 边界上（0 与 上限）都合法；id 的前后空白会被去掉
        let ok = normalize_guides(
            &[
                g(" a ", GuideAxis::V, 0.0),
                g("b", GuideAxis::V, 1200.0),
                g("c", GuideAxis::H, 840.0),
            ],
            1200,
            840,
        )
        .unwrap();
        assert_eq!(ok[0].id, "a");
        assert_eq!(ok.len(), 3);

        // 越界 / 负值 / 非有限 / 空 id 一律拒
        for bad in [
            g("x", GuideAxis::V, 1201.0),
            g("x", GuideAxis::H, 841.0),
            g("x", GuideAxis::V, -0.5),
            g("x", GuideAxis::V, f64::NAN),
            g("", GuideAxis::V, 10.0),
            g("   ", GuideAxis::H, 10.0),
        ] {
            assert!(normalize_guides(&[bad], 1200, 840).is_err(), "应当被拒");
        }

        // 上限：一页最多 MAX_GUIDES 条
        let many: Vec<PageGuide> = (0..MAX_GUIDES + 1)
            .map(|i| g(&format!("g{i}"), GuideAxis::V, 1.0))
            .collect();
        assert!(normalize_guides(&many, 1200, 840).is_err());
        assert!(normalize_guides(&many[..MAX_GUIDES], 1200, 840).is_ok());
    }

    /// 老请求（没有 `user_guides` 这一格）照样反序列化 = 空列表；页面设置里
    /// `user_guides` 与智能参考线开关 `guides` 是两个字段。
    #[test]
    fn settings_tolerate_missing_user_guides() {
        let raw = json!({
            "background": "white", "width": 1200, "height": 840, "layout": "free",
            "grid_visible": true, "grid_style": "dots", "grid_size": 8,
            "snap": true, "guides": true, "rulers": true,
            "columns": 12, "margin": 24, "gutter": 16, "row_height": 24
        });
        let s: PageSettings = serde_json::from_value(raw).unwrap();
        assert!(s.user_guides.is_empty());
        assert!(s.guides, "智能参考线开关与用户参考线不是一回事");
    }
}
