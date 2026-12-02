use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::domain::page::PageSettings;
use crate::error::AppError;

/// 一页最多这么多组件。上限不是"性能护栏"（几十个组件随便画），是为了挡住
/// "脚本出错写了十万个节点"这类事故：SQLite 里一整页是一次事务写回去的。
pub const MAX_NODES: usize = 500;

/// 组件尺寸的**兜底下限**（px）。前端有更严的下限（free 模式最小 100×48、grid 模式
/// 最小「列距 − 列间距 × 行高」），这里只挡"荒谬值"——后端不该替前端定布局规则。
pub const MIN_NODE_W: f64 = 40.0;
pub const MIN_NODE_H: f64 = 16.0;

/// 浮点容差：前端算 `w` 时是拿小数列宽乘出来的，`x + w` 可能比画布宽差零点几个像素。
const EPSILON: f64 = 0.5;

/// 组件类型。
///
/// 2026-11-18 加 `analysis`（图表组件）：它**引用数据集**而不是搬数据，规格在
/// [`crate::domain::chart_node`]，这里只把"是哪块组件"接上，存储层不用动。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NodeKind {
    Text,
    Image,
    Divider,
    Group,
    Analysis,
}

impl NodeKind {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "text" => Some(NodeKind::Text),
            "image" => Some(NodeKind::Image),
            "divider" => Some(NodeKind::Divider),
            "group" => Some(NodeKind::Group),
            "analysis" => Some(NodeKind::Analysis),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            NodeKind::Text => "text",
            NodeKind::Image => "image",
            NodeKind::Divider => "divider",
            NodeKind::Group => "group",
            NodeKind::Analysis => "analysis",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TextAlign {
    Left,
    Center,
    Right,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ImageFit {
    /// 填满（可能裁掉边）
    Fill,
    /// 完整放进框里（可能留白）
    Contain,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DividerDir {
    H,
    V,
}

/// 每种组件的 props。`deny_unknown_fields`：前端多传一个键就报错（宁可炸在开发期，
/// 也不要往库里写一份"以后没人认识"的数据）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TextProps {
    pub text: String,
    pub size: u32,
    pub weight: u32,
    pub color: String,
    pub align: TextAlign,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ImageProps {
    /// 项目内的相对路径 `assets/<uuid>.<ext>`；空串 = 还没选图片。
    pub src: String,
    pub fit: ImageFit,
    pub radius: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DividerProps {
    pub color: String,
    pub thickness: u32,
    pub dir: DividerDir,
}

/// 组合的 props：**空**。组合的名字走节点上那一格 `name`（跟文本 / 图片 / 分割线同一处），
/// 这样"改名"就只有一条路，不用给每种组件各写一遍。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GroupProps {}

/// 节点名字上限（字符数）。图层树一行放不下更长的。
const NODE_NAME_MAX: usize = 60;

/// 填充值上限（字符数）：一条八色标的渐变也就两百来字，512 足够。
const NODE_FILL_MAX: usize = 512;

/// 页面上的一个组件：类型 + 该类型的属性 + **摆在画布的哪个像素上**。
///
/// 坐标是画布坐标系（原点在画布左上角，单位 px，允许小数 —— 栅格模式的列宽本来就是
/// 小数）。`hidden` / `locked` 是画布要的两枚开关（隐藏 = 只不进渲染，仍占位置；
/// 锁定 = 拖不动/改不了，但仍在库里有坐标）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PageNode {
    pub id: String,
    pub kind: NodeKind,
    pub props: Value,
    /// 图层树 / 右栏标题上显示的名字（`类型N`，如"文本1"）。缺省 = 老数据没名字，
    /// 界面按类型兜底显示。
    #[serde(default)]
    pub name: Option<String>,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    /// 缺省（老前端不带这一格）= 可见。
    #[serde(default)]
    pub hidden: bool,
    /// 缺省 = 未锁定。
    #[serde(default)]
    pub locked: bool,
    /// 所属组合的 id（`None` / 空串 = 顶层）。组合本身也是一枚节点（`kind = group`），
    /// 所以层级只靠这一格指上去 —— 节点表不用改成树。
    ///
    /// **顺序不变**：数组仍是"靠后画在上面"，同一组合的成员在数组里**连续**
    /// （前端 `lib/pageEditor/groups.ts` 负责维持），组节点自己画不出东西。
    #[serde(default)]
    pub group_id: Option<String>,
    /// **填充**：一条 CSS 背景值（`#rrggbb` / `#rrggbbaa` / `transparent` /
    /// `linear-gradient(…)` / `radial-gradient(…)`），缺省 = 没设过（老页面原样）。
    ///
    /// 只做**长度 + 字符白名单**校验、不解析语法 —— 它不参与任何计算，只被原样存回；
    /// 解析（把当前值读回成模式 / 角度 / 色标）只在前端调色盘那一层做（`lib/colorFill.ts`）。
    #[serde(default)]
    pub fill: Option<String>,
}

/// 规范化之后、可以直接写库的一份节点（repo 只认它，别再自己拼元组）。
/// 图层顺序（`ord`）**不在这里**：它就是数组下标，由 repo 写进去。
#[derive(Debug, Clone)]
pub struct NormalizedNode {
    pub id: String,
    pub kind: &'static str,
    pub props_json: String,
    pub name: Option<String>,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub hidden: bool,
    pub locked: bool,
    pub group_id: Option<String>,
    pub fill: Option<String>,
}

/// 落库前把一个节点规范化：id 合法、坐标有限、尺寸不小于兜底下限、**不超出画布**、
/// props 过类型校验。
///
/// `page` 是这一页的设置，所以"摆到画布外面"这种事在这里就能拦住 —— 越界说明前端算错了，
/// 如实拒绝比默默夹回边界好（夹回去会让用户看到"我拖到这儿了，松手它自己跑别处")。
///
/// 这里**不检查重叠**：布局的权威是前端（拖动松手时会让位），而自动保存可能正好落在
/// 一次拖动中间 —— 那一刻的"临时重叠"是真实状态，不该被判成非法。
pub fn normalize_node(raw: &PageNode, page: &PageSettings) -> Result<NormalizedNode, AppError> {
    let id = raw.id.trim();
    if id.is_empty() || id.len() > 64 {
        return Err(AppError::InvalidInput("组件 id 非法".into()));
    }
    if !raw.x.is_finite() || !raw.y.is_finite() || !raw.w.is_finite() || !raw.h.is_finite() {
        return Err(AppError::InvalidInput(format!("组件 {id} 的坐标非法")));
    }
    if raw.w < MIN_NODE_W || raw.h < MIN_NODE_H {
        return Err(AppError::InvalidInput(format!(
            "组件 {id} 太小（w={}, h={}，最小 {MIN_NODE_W}×{MIN_NODE_H}）",
            raw.w, raw.h
        )));
    }
    if raw.x < 0.0 || raw.y < 0.0 {
        return Err(AppError::InvalidInput(format!(
            "组件 {id} 的坐标不能为负（x={}, y={}）",
            raw.x, raw.y
        )));
    }
    if raw.x + raw.w > page.width as f64 + EPSILON {
        return Err(AppError::InvalidInput(format!(
            "组件 {id} 超出画布（x={}, w={}，画布宽 {}）",
            raw.x, raw.w, page.width
        )));
    }
    if raw.y + raw.h > page.height as f64 + EPSILON {
        return Err(AppError::InvalidInput(format!(
            "组件 {id} 超出画布（y={}, h={}，画布高 {}）",
            raw.y, raw.h, page.height
        )));
    }
    let props_json = normalize_props(raw.kind, &raw.props)?;
    // 名字：空串 / 全空白当没写（老数据与"清空输入框"都按这个口径）。
    let name = match raw.name.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(v) => {
            if v.chars().count() > NODE_NAME_MAX {
                return Err(AppError::InvalidInput(format!(
                    "组件名字太长（最多 {NODE_NAME_MAX} 字）"
                )));
            }
            Some(v.to_string())
        }
    };
    // 所属组合：空串当没写（老前端 / 手写 JSON 都按这个口径）。
    let group_id = match raw.group_id.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(g) => {
            if g.len() > 64 {
                return Err(AppError::InvalidInput(format!(
                    "组件 {id} 的所属组合 id 非法"
                )));
            }
            Some(g.to_string())
        }
    };
    // 填充：空串当没写；只允许 CSS 值里会出现的那些字符，并且限长。
    // **不解析渐变语法** —— 后端不认识它，也不该认识（它只是被原样存回的一串文本）。
    let fill = match raw.fill.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(v) => {
            if v.chars().count() > NODE_FILL_MAX {
                return Err(AppError::InvalidInput(format!(
                    "组件 {id} 的填充太长（最多 {NODE_FILL_MAX} 字符）"
                )));
            }
            if !v
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "#(),.% -".contains(c))
            {
                return Err(AppError::InvalidInput(format!("组件 {id} 的填充含非法字符")));
            }
            Some(v.to_string())
        }
    };
    Ok(NormalizedNode {
        id: id.to_string(),
        kind: raw.kind.as_str(),
        props_json,
        name,
        x: raw.x,
        y: raw.y,
        w: raw.w,
        h: raw.h,
        hidden: raw.hidden,
        locked: raw.locked,
        group_id,
        fill,
    })
}

/// 每种组件的 props 校验 + **规范化**（读回来与写进去用同一条路）：
/// 反序列化到强类型（未知键直接拒绝）→ 逐字段范围检查 → 重新序列化成规范 JSON。
pub fn normalize_props(kind: NodeKind, raw: &Value) -> Result<String, AppError> {
    match kind {
        NodeKind::Text => {
            let p: TextProps = from_value(raw, "文本")?;
            if p.text.chars().count() > 2000 {
                return Err(AppError::InvalidInput("文本太长（最多 2000 字）".into()));
            }
            check_range(p.size, 8, 200, "字号")?;
            if ![400, 500, 600, 700].contains(&p.weight) {
                return Err(AppError::InvalidInput("字重只能是 400/500/600/700".into()));
            }
            check_color(&p.color, "文字颜色")?;
            to_json(&p)
        }
        NodeKind::Image => {
            let p: ImageProps = from_value(raw, "图片")?;
            check_asset_path(&p.src)?;
            check_range(p.radius, 0, 200, "圆角")?;
            to_json(&p)
        }
        NodeKind::Divider => {
            let p: DividerProps = from_value(raw, "分割线")?;
            check_color(&p.color, "颜色")?;
            check_range(p.thickness, 1, 24, "粗细")?;
            to_json(&p)
        }
        NodeKind::Group => {
            let _: GroupProps = from_value(raw, "组合")?;
            to_json(&GroupProps {})
        }
        NodeKind::Analysis => {
            let p: crate::domain::chart_node::ChartNodeSpec = from_value(raw, "图表")?;
            p.validate()?;
            to_json(&p)
        }
    }
}

fn from_value<T: serde::de::DeserializeOwned>(raw: &Value, label: &str) -> Result<T, AppError> {
    serde_json::from_value(raw.clone())
        .map_err(|e| AppError::InvalidInput(format!("{label}组件的属性不合法：{e}")))
}

fn to_json<T: Serialize>(v: &T) -> Result<String, AppError> {
    serde_json::to_string(v).map_err(|e| AppError::Internal(format!("props serialise: {e}")))
}

/// 区间校验 —— **全仓唯一一份**（2026-10-14 code review 合并）。
///
/// 返回**校验过的值**：服务层大量用 `let width = check_range(..)?` 这种写法，
/// 而节点 props 那边只关心通过与否（拿返回值丢掉即可）。放在 `domain` 是因为分层：
/// `services` 依赖 `domain`，反过来不行。
pub(crate) fn check_range(v: u32, lo: u32, hi: u32, label: &str) -> Result<u32, AppError> {
    if v < lo || v > hi {
        return Err(AppError::InvalidInput(format!(
            "{label}必须在 {lo}–{hi} 之间"
        )));
    }
    Ok(v)
}

/// 颜色校验：收 `#rgb` / `#rgba` / `#rrggbb` / `#rrggbbaa`。
///
/// 复用 `page::is_hex_color`（**唯一口径**）—— 原来这里只收 7 位 `#rrggbb`，
/// 而前端 `solidCss()` 在半透明时给 8 位，导致"文字/分割线挑半透明色"存不进去。
fn check_color(v: &str, label: &str) -> Result<(), AppError> {
    if crate::domain::page::is_hex_color(v) {
        Ok(())
    } else {
        Err(AppError::InvalidInput(format!(
            "{label}要写成 #rgb / #rrggbb / #rrggbbaa"
        )))
    }
}

/// 图片路径：只允许项目内的 `assets/<文件名>.<白名单后缀>`，空串表示还没选。
/// 任何绝对路径 / `..` / 反斜杠 / 多级目录都拒绝——这条是"不给人任意读文件"的底线。
fn check_asset_path(v: &str) -> Result<(), AppError> {
    if v.is_empty() {
        return Ok(());
    }
    if v.len() > 260 || v.contains("..") || v.contains('\\') || v.starts_with('/') {
        return Err(AppError::InvalidInput("图片路径非法".into()));
    }
    let mut parts = v.split('/');
    let dir = parts.next().unwrap_or_default();
    let name = parts.next().unwrap_or_default();
    if dir != "assets" || name.is_empty() || parts.next().is_some() {
        return Err(AppError::InvalidInput(
            "图片路径必须形如 assets/<文件名>".into(),
        ));
    }
    let ext = name
        .rsplit('.')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !matches!(
        ext.as_str(),
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "svg"
    ) {
        return Err(AppError::InvalidInput(format!("不支持的图片格式：{ext}")));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn text_props_round_trip_and_reject_unknown_keys() {
        let ok = json!({ "text": "你好", "size": 16, "weight": 600, "color": "#1d1d1f", "align": "left" });
        let out = normalize_props(NodeKind::Text, &ok).unwrap();
        assert!(out.contains("\"align\":\"left\""));

        let bad = json!({ "text": "你好", "size": 16, "weight": 600, "color": "#1d1d1f", "align": "left", "extra": 1 });
        assert!(matches!(
            normalize_props(NodeKind::Text, &bad),
            Err(AppError::InvalidInput(_))
        ));
    }

    #[test]
    fn text_props_bounds() {
        let base = |size: u32, weight: u32, color: &str| json!({ "text": "x", "size": size, "weight": weight, "color": color, "align": "center" });
        assert!(normalize_props(NodeKind::Text, &base(8, 400, "#ffffff")).is_ok());
        assert!(normalize_props(NodeKind::Text, &base(201, 400, "#ffffff")).is_err());
        assert!(normalize_props(NodeKind::Text, &base(16, 300, "#ffffff")).is_err());
        assert!(normalize_props(NodeKind::Text, &base(16, 400, "red")).is_err());
        // ⚠️ 2026-10-14 code review **改了这条口径**：短写 `#fff` 与带透明度的 `#rrggbbaa`
        // 现在都收。原因是"颜色"原本有两套校验 —— 画布背景/参考线收 3/4/6/8 位，
        // 而文字/分割线只收 7 位；前端 `solidCss()` 在半透明时给 8 位，
        // 于是"给文字挑半透明色"会被拒（实测报 `文字颜色要写成 #rrggbb`）。
        // 现在共用 `page::is_hex_color` 一份口径，这条断言随之更新。
        assert!(normalize_props(NodeKind::Text, &base(16, 400, "#fff")).is_ok());
        assert!(normalize_props(NodeKind::Text, &base(16, 400, "#ff000080")).is_ok());
        // 仍然不是"什么都收"：位数不对、非十六进制字符都拒
        assert!(normalize_props(NodeKind::Text, &base(16, 400, "#fffff")).is_err());
        assert!(normalize_props(NodeKind::Text, &base(16, 400, "#gggggg")).is_err());
        assert!(normalize_props(NodeKind::Text, &base(16, 400, "ffffff")).is_err());
    }

    #[test]
    fn image_asset_path_is_locked_to_the_project_assets_dir() {
        let ok = |src: &str| json!({ "src": src, "fit": "fill", "radius": 0 });
        assert!(normalize_props(NodeKind::Image, &ok("")).is_ok());
        assert!(normalize_props(NodeKind::Image, &ok("assets/a.png")).is_ok());
        for bad in [
            "/etc/passwd",
            "../../secret.png",
            "assets/../x.png",
            "assets/sub/x.png",
            "other/x.png",
            "assets/x.exe",
        ] {
            assert!(
                normalize_props(NodeKind::Image, &ok(bad)).is_err(),
                "{bad} 应该被拒绝"
            );
        }
    }

    #[test]
    fn divider_bounds() {
        let d = |t: u32| json!({ "color": "#e5e5e7", "thickness": t, "dir": "h" });
        assert!(normalize_props(NodeKind::Divider, &d(1)).is_ok());
        assert!(normalize_props(NodeKind::Divider, &d(0)).is_err());
        assert!(normalize_props(NodeKind::Divider, &d(25)).is_err());
    }

    /// 组合的 props 是空的（名字在节点那一格 `name` 上）—— 多一个键就要拒。
    #[test]
    fn group_props_are_empty() {
        assert_eq!(normalize_props(NodeKind::Group, &json!({})).unwrap(), "{}");
        assert!(normalize_props(NodeKind::Group, &json!({ "name": "组合1" })).is_err());
        assert_eq!(NodeKind::parse("group"), Some(NodeKind::Group));
        assert_eq!(NodeKind::Group.as_str(), "group");
    }

    /// 节点名字：两端空白去掉、空串当没写、超长拒绝；`group_id` 同一套口径。
    #[test]
    fn node_name_and_group_id_are_normalised() {
        use crate::domain::page::{CanvasLayout, GridStyle, PageBackground, PageSettings};
        let page = PageSettings {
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
            user_guides: vec![],
        };
        let base = |name: Option<&str>, group: Option<&str>| PageNode {
            id: "n1".into(),
            kind: NodeKind::Text,
            props: json!({ "text": "x", "size": 16, "weight": 400, "color": "#000000", "align": "left" }),
            name: name.map(str::to_string),
            x: 0.0,
            y: 0.0,
            w: 200.0,
            h: 40.0,
            hidden: false,
            locked: false,
            group_id: group.map(str::to_string),
            fill: None,
        };
        let out = normalize_node(&base(Some("  文本1 "), Some(" g1 ")), &page).unwrap();
        assert_eq!(out.name.as_deref(), Some("文本1"));
        assert_eq!(out.group_id.as_deref(), Some("g1"));
        // 空串 / 全空白 = 没写
        let out = normalize_node(&base(Some("   "), Some("")), &page).unwrap();
        assert_eq!(out.name, None);
        assert_eq!(out.group_id, None);
        // 超长
        let long = "字".repeat(NODE_NAME_MAX + 1);
        assert!(normalize_node(&base(Some(&long), None), &page).is_err());
    }

    /// 组件必须落在画布里：`x + w <= width`、`y + h <= height`，尺寸不小于兜底下限，
    /// 坐标不能为负，也不能是 NaN / 无穷。
    #[test]
    fn nodes_must_stay_inside_the_canvas() {
        use crate::domain::page::{CanvasLayout, GridStyle, PageBackground, PageSettings};
        let page = PageSettings {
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
            user_guides: vec![],
        };
        let n = |x: f64, y: f64, w: f64, h: f64| PageNode {
            id: "n1".into(),
            kind: NodeKind::Divider,
            props: json!({ "color": "#e5e5e7", "thickness": 1, "dir": "h" }),
            name: None,
            x,
            y,
            w,
            h,
            hidden: false,
            locked: false,
            group_id: None,
            fill: None,
        };
        // 铺满整块画布 / 贴右下角：都可以
        assert!(normalize_node(&n(0.0, 0.0, 1200.0, 840.0), &page).is_ok());
        assert!(normalize_node(&n(1160.0, 800.0, 40.0, 40.0), &page).is_ok());
        // 小数坐标 + 浮点容差（列宽是小数，x + w 常常差零点几个像素）
        assert!(normalize_node(&n(24.0, 24.0, 373.3333333333333, 264.0), &page).is_ok());
        assert!(normalize_node(&n(1160.0, 800.0, 40.4, 40.4), &page).is_ok());
        // 超出右边界 / 下边界（容差之外）必须拒
        assert!(normalize_node(&n(1160.0, 800.0, 41.0, 40.0), &page).is_err());
        assert!(normalize_node(&n(0.0, 800.0, 40.0, 41.0), &page).is_err());
        // 负坐标
        assert!(normalize_node(&n(-1.0, 0.0, 40.0, 40.0), &page).is_err());
        assert!(normalize_node(&n(0.0, -0.01, 40.0, 40.0), &page).is_err());
        // 尺寸低于兜底下限
        assert!(normalize_node(&n(0.0, 0.0, 39.9, 40.0), &page).is_err());
        assert!(normalize_node(&n(0.0, 0.0, 40.0, 15.9), &page).is_err());
        // 非有限数
        assert!(normalize_node(&n(f64::NAN, 0.0, 40.0, 40.0), &page).is_err());
        assert!(normalize_node(&n(0.0, 0.0, f64::INFINITY, 40.0), &page).is_err());
        // id 非法
        let mut bad_id = n(0.0, 0.0, 40.0, 40.0);
        bad_id.id = "  ".into();
        assert!(normalize_node(&bad_id, &page).is_err());
    }
}
