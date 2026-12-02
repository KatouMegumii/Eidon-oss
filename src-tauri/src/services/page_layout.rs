use std::path::{Path, PathBuf};

use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::{Deserialize, Serialize};

use crate::domain::page::{normalize_guides, CanvasPage, PageSettings};
use crate::domain::page_layout::check_range;
use crate::domain::page_layout::{normalize_node, NodeKind, PageNode, MAX_NODES};
use crate::error::AppError;
use crate::services::page_store;
use rusqlite::Connection;

/// 图片上限：一次最多拷进来 / 读出来 4 MB。
/// 超过就不是"页面里的一张图"了（截图、插画都在这个量级以内）。
const MAX_IMAGE_BYTES: u64 = 4 * 1024 * 1024;

/// 画布参数的边界。画布是**固定尺寸的一页**（默认 1200×840），栅格参数只影响吸附。
/// 出界就是前端算错了，如实拒绝 —— 后端不替前端夹。
const WIDTH_MIN: u32 = 320;
const WIDTH_MAX: u32 = 8000;
const HEIGHT_MIN: u32 = 320;
const HEIGHT_MAX: u32 = 8000;
const COLUMNS_MIN: u32 = 2;
const COLUMNS_MAX: u32 = 24;
const MARGIN_MAX: u32 = 240;
const GUTTER_MAX: u32 = 96;
const GRID_SIZE_MIN: u32 = 2;
const GRID_SIZE_MAX: u32 = 200;
const ROW_HEIGHT_MIN: u32 = 8;
const ROW_HEIGHT_MAX: u32 = 200;

/// 一页的完整版面（板设置 + 组件）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PageLayout {
    pub page: CanvasPage,
    pub nodes: Vec<PageNode>,
    /// 页面文件的修订号（P2）。前端下次保存时带回来做乐观并发检查；
    /// 文件被外部改过时它会变，保存会得到 `AppError::Conflict`。
    pub revision: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavePageLayout {
    pub page_id: String,
    pub settings: PageSettings,
    pub nodes: Vec<PageNode>,
    /// 编辑器读到的修订号。缺省 = 强制写（迁移 / 脚本用）；前端总会带上。
    #[serde(default)]
    pub base_revision: Option<String>,
}

/// 导入进来的一张图片：项目内的相对路径 + 直接能显示的数据 URL。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportedImage {
    /// 相对项目目录：`assets/<uuid>.<ext>`（存进节点 props 的就是它）。
    pub path: String,
    /// `data:image/png;base64,…`（前端直接塞进 <img>，不必再配资源协议）。
    pub data_url: String,
    pub bytes: u64,
}

pub struct PageLayoutService<'a> {
    conn: &'a Connection,
    projects_dir: &'a Path,
}

impl<'a> PageLayoutService<'a> {
    pub fn new(conn: &'a Connection, projects_dir: &'a Path) -> Self {
        PageLayoutService { conn, projects_dir }
    }

    /// 读一整页（板设置 + 组件 + 修订号）。
    pub fn get(&self, page_id: &str) -> Result<PageLayout, AppError> {
        let (file, _) = page_store::get(self.conn, self.projects_dir, page_id)?
            .ok_or_else(|| AppError::NotFound(format!("page {page_id}")))?;
        Ok(PageLayout {
            page: file.to_page(),
            nodes: file.nodes,
            revision: file.revision,
        })
    }

    /// 保存整页版面。页面的 id / 项目 / 名字**不在这一层改**（改名走 `rename_page`）。
    pub fn save(&self, input: SavePageLayout) -> Result<PageLayout, AppError> {
        if input.nodes.len() > MAX_NODES {
            return Err(AppError::InvalidInput(format!(
                "一页最多 {MAX_NODES} 个组件"
            )));
        }
        if page_store::get(self.conn, self.projects_dir, &input.page_id)?.is_none() {
            return Err(AppError::NotFound(format!("page {}", input.page_id)));
        }

        // 画布设置：尺寸 320–8000、列数 2–24、页边距 0–240、列间距 0–96、
        // 网格边长 2–200、行高 8–200；`layout` / `grid_style` 是枚举，认不出的值在
        // DTO 反序列化那一步就被拒了（与 `background` 同一套约定）。
        let width = check_range(input.settings.width, WIDTH_MIN, WIDTH_MAX, "画布宽")?;
        let height = check_range(input.settings.height, HEIGHT_MIN, HEIGHT_MAX, "画布高")?;
        // 参考线是页面内容（跟页面一起存）：id / 坐标 / 不超出画布都在这里校验，
        // 与节点同一套"先全部校验再进事务"的顺序。
        let user_guides = normalize_guides(&input.settings.user_guides, width, height)?;
        let settings = PageSettings {
            background: input.settings.background,
            width,
            height,
            layout: input.settings.layout,
            grid_visible: input.settings.grid_visible,
            grid_style: input.settings.grid_style,
            grid_size: check_range(
                input.settings.grid_size,
                GRID_SIZE_MIN,
                GRID_SIZE_MAX,
                "网格边长",
            )?,
            snap: input.settings.snap,
            guides: input.settings.guides,
            rulers: input.settings.rulers,
            columns: check_range(input.settings.columns, COLUMNS_MIN, COLUMNS_MAX, "列数")?,
            margin: check_range(input.settings.margin, 0, MARGIN_MAX, "页边距")?,
            // 四边页边距（迁移 040）：各 0–240，单边独立校验
            margin_top: check_range(input.settings.margin_top, 0, MARGIN_MAX, "上边距")?,
            margin_right: check_range(input.settings.margin_right, 0, MARGIN_MAX, "右边距")?,
            margin_bottom: check_range(input.settings.margin_bottom, 0, MARGIN_MAX, "下边距")?,
            margin_left: check_range(input.settings.margin_left, 0, MARGIN_MAX, "左边距")?,
            gutter: check_range(input.settings.gutter, 0, GUTTER_MAX, "列间距")?,
            row_height: check_range(
                input.settings.row_height,
                ROW_HEIGHT_MIN,
                ROW_HEIGHT_MAX,
                "行高",
            )?,
            user_guides,
        };

        // 每个组件走一遍同一套校验（未知 kind / 未知属性键 / 非有限坐标 / 尺寸过小 /
        // **超出画布**都拒），再整页写文件（原子写 + 修订号校验）。
        for n in &input.nodes {
            normalize_node(n, &settings)?;
        }
        check_group_links(&input.nodes)?;
        let saved = page_store::save(
            self.conn,
            self.projects_dir,
            &input.page_id,
            settings,
            input.nodes,
            input.base_revision.as_deref(),
        )?;
        Ok(PageLayout {
            page: saved.to_page(),
            nodes: saved.nodes,
            revision: saved.revision,
        })
    }

    /// 把外部图片拷进项目资产目录，返回相对路径 + 可显示的数据 URL。
    ///
    /// 边界：只收白名单格式、只拷进 `<projects>/<project_id>/assets/`，文件名自己生成
    /// （绝不用用户给的文件名），库里只存相对路径。
    pub fn import_image(&self, page_id: &str, source: &Path) -> Result<ImportedImage, AppError> {
        let (page, _) = page_store::get(self.conn, self.projects_dir, page_id)?
            .ok_or_else(|| AppError::NotFound(format!("page {page_id}")))?;

        let ext = source
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .unwrap_or_default();
        if !matches!(
            ext.as_str(),
            "png" | "jpg" | "jpeg" | "webp" | "gif" | "svg"
        ) {
            return Err(AppError::InvalidInput(format!(
                "不支持的图片格式：{}",
                if ext.is_empty() {
                    "（没有后缀）"
                } else {
                    &ext
                }
            )));
        }
        let meta = std::fs::metadata(source)?;
        if meta.len() > MAX_IMAGE_BYTES {
            return Err(AppError::InvalidInput(format!(
                "图片太大（{} MB，上限 {} MB）",
                meta.len() / 1024 / 1024,
                MAX_IMAGE_BYTES / 1024 / 1024
            )));
        }

        let dir = self.asset_dir(&page.project_id);
        std::fs::create_dir_all(&dir)?;
        let file_name = format!("{}.{}", uuid::Uuid::new_v4(), ext);
        let dest = dir.join(&file_name);
        std::fs::copy(source, &dest)?;

        let rel = format!("assets/{file_name}");
        tracing::info!(page_id = %page_id, path = %rel, bytes = meta.len(), "page image imported");
        Ok(ImportedImage {
            path: rel.clone(),
            data_url: data_url_for(&dest, &ext)?,
            bytes: meta.len(),
        })
    }

    /// 读回一张项目内图片（`assets/<name>`），返回数据 URL。
    /// 路径先过"必须落在本项目目录内"的检查才读——这条是"不给人任意读文件"的底线。
    pub fn read_asset(&self, project_id: &str, rel_path: &str) -> Result<String, AppError> {
        let name = rel_path
            .strip_prefix("assets/")
            .filter(|n| !n.is_empty())
            .ok_or_else(|| AppError::InvalidInput("图片路径必须形如 assets/<文件名>".into()))?;
        // 只认"一个文件名"：任何 `..`、子目录、绝对路径都在这里被挡掉。
        if name.contains('/') || name.contains('\\') || name.starts_with('.') {
            return Err(AppError::InvalidInput("图片路径非法".into()));
        }
        let root = self.asset_dir(project_id);
        let candidate = root.join(name);
        let canon = candidate
            .canonicalize()
            .map_err(|_| AppError::NotFound(format!("图片 {rel_path}")))?;
        let root_canon = root.canonicalize().unwrap_or(root);
        if !canon.starts_with(&root_canon) {
            return Err(AppError::InvalidInput("图片路径越出项目目录".into()));
        }
        let ext = rel_path
            .rsplit('.')
            .next()
            .unwrap_or_default()
            .to_ascii_lowercase();
        data_url_for(&canon, &ext)
    }

    fn asset_root(&self, project_id: &str) -> PathBuf {
        crate::services::project_paths::resolve(self.projects_dir, project_id)
    }

    fn asset_dir(&self, project_id: &str) -> PathBuf {
        self.asset_root(project_id).join("assets")
    }
}

fn data_url_for(path: &Path, ext: &str) -> Result<String, AppError> {
    let bytes = std::fs::read(path)?;
    if bytes.len() as u64 > MAX_IMAGE_BYTES {
        return Err(AppError::InvalidInput(
            "图片太大，读不出来（上限 4 MB）".into(),
        ));
    }
    let mime = match ext {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        other => return Err(AppError::InvalidInput(format!("不支持的图片格式：{other}"))),
    };
    Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

/// 组合的引用必须**自洽**（2026-10-13 加组合时补的这一道）：
/// ① 每个 `group_id` 都要指向**同一页里真实存在的组合节点**；
/// ② 顺着 `group_id` 往上走不能成环（自己指自己、A→B→A 都算）。
///
/// 为什么放在服务层而不是 `normalize_node`：那里只看得到一枚节点，而"这个 id 是不是
/// 组合、有没有成环"要整份节点列表才判得了。前端 `lib/pageEditor/groups.ts` 保证这两条，
/// 这里只是**不信前端**（与 props 校验同一套口径）。
///
/// 不检查"成员在数组里连续"：那是**排版口径**不是合法性，前端每次编辑都会归一化；
/// 后端替它兜底只会把一次前端 bug 变成一句莫名其妙的报错。
fn check_group_links(nodes: &[PageNode]) -> Result<(), AppError> {
    use std::collections::{HashMap, HashSet};

    let groups: HashSet<&str> = nodes
        .iter()
        .filter(|n| n.kind == NodeKind::Group)
        .map(|n| n.id.as_str())
        .collect();
    let mut parent: HashMap<&str, &str> = HashMap::new();
    for n in nodes {
        let Some(g) = n
            .group_id
            .as_deref()
            .map(str::trim)
            .filter(|g| !g.is_empty())
        else {
            continue;
        };
        if g == n.id {
            return Err(AppError::InvalidInput(format!(
                "组件 {} 不能属于自己",
                n.id
            )));
        }
        if !groups.contains(g) {
            return Err(AppError::InvalidInput(format!(
                "组件 {} 指向的组合 {g} 不存在",
                n.id
            )));
        }
        parent.insert(n.id.as_str(), g);
    }
    // 沿父指针往上走：走够 nodes.len() 步还在走 = 成环。
    for start in parent.keys() {
        let mut cur = *start;
        for _ in 0..=nodes.len() {
            match parent.get(cur) {
                Some(next) => cur = next,
                None => break,
            }
        }
        if parent.contains_key(cur) {
            return Err(AppError::InvalidInput("组合的层级成环".into()));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;
    use crate::db::migrations::tests::in_memory;
    use crate::domain::page::{
        CanvasLayout, CreatePage, GridStyle, GuideAxis, PageBackground, PageGuide, RenamePage,
    };
    use crate::domain::page_layout::NodeKind;
    use crate::repo::project::{ProjectRepository, SqliteProjectRepo};
    use crate::services::page::PageService;
    use serde_json::json;
    use tempfile::TempDir;

    struct Fixture {
        conn: Connection,
        dir: TempDir,
        project_id: String,
        page_id: String,
    }

    fn setup() -> Fixture {
        let mut conn = in_memory();
        migrations::run(&mut conn).unwrap();
        let dir = TempDir::new().unwrap();
        let project_id = SqliteProjectRepo(&conn)
            .create(crate::domain::project::CreateProject {
                name: "P".into(),
                description: String::new(),
            })
            .unwrap()
            .id;
        let page_id = PageService::new(&conn, dir.path(), dir.path().join("trash"))
            .create(CreatePage {
                project_id: project_id.clone(),
                name: None,
            })
            .unwrap()
            .id;
        Fixture {
            conn,
            dir,
            project_id,
            page_id,
        }
    }

    fn svc(f: &Fixture) -> PageLayoutService<'_> {
        PageLayoutService::new(&f.conn, f.dir.path())
    }

    /// 一枚文本组件：摆在画布左上角留出页边距的位置，尺寸取设计稿里第一枚卡片的量级。
    fn text_node(id: &str) -> PageNode {
        PageNode {
            id: id.into(),
            kind: NodeKind::Text,
            props: json!({ "text": "九月经营概览", "size": 28, "weight": 600, "color": "#1d1d1f", "align": "left" }),
            name: Some("文本1".into()),
            x: 24.0,
            y: 24.0,
            w: 373.3333333333333,
            h: 264.0,
            hidden: false,
            locked: false,
            group_id: None,
            fill: None,
        }
    }

    /// 最初设计稿里 `DEFAULT_CANVAS` 那套默认值。
    fn settings() -> PageSettings {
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
            user_guides: vec![],
        }
    }

    /// 新建的空白页带的是设计稿那套画布默认值（不是"什么都 0"）。
    #[test]
    fn new_page_comes_with_a_blank_canvas() {
        let f = setup();
        let page = svc(&f).get(&f.page_id).unwrap().page;
        assert_eq!(page.width, 1200);
        assert_eq!(page.height, 840);
        assert_eq!(page.layout, CanvasLayout::Free);
        assert!(page.grid_visible);
        assert_eq!(page.grid_style, GridStyle::Dots);
        assert_eq!(page.grid_size, 8);
        assert!(page.snap);
        assert!(page.guides);
        assert!(page.rulers);
        assert_eq!(page.columns, 12);
        assert_eq!(page.margin, 24);
        assert_eq!(page.gutter, 16);
        assert_eq!(page.row_height, 24);
        assert_eq!(page.background, PageBackground::White);
        assert!(svc(&f).get(&f.page_id).unwrap().nodes.is_empty());
    }

    /// 画布背景的**渐变**（用户 2026-10-14："渐变全覆盖"）：一条 CSS 值存读往返；
    /// 认不出的字符串被拒（不是"随便什么字符串都收"）。
    #[test]
    fn gradient_background_round_trips() {
        let f = setup();
        let s = svc(&f);
        let grad = "linear-gradient(135deg, #536de9ff 0%, #c798ddff 100%)";
        let mut canvas = settings();
        canvas.background = crate::domain::page::PageBackground::parse(grad).unwrap();
        s.save(SavePageLayout {
            page_id: f.page_id.clone(),
            base_revision: None,
            settings: canvas,
            nodes: vec![],
        })
        .unwrap();
        let again = s.get(&f.page_id).unwrap();
        assert_eq!(again.page.background.as_str(), grad);

        // 认不出的（不是渐变、也不是 hex）一律拒
        assert!(crate::domain::page::PageBackground::parse("red").is_none());
        assert!(crate::domain::page::PageBackground::parse("linear-gradient(red; DROP)").is_none());
    }

    /// **半透明的文字 / 分割线颜色要能存进去**（2026-10-14 code review 修的真 bug）。
    ///
    /// 前端的 `solidCss()` 在不透明度 < 100% 时输出 **8 位** `#rrggbbaa`（`lib/colorFill.ts`），
    /// 而这里原来只收 7 位 `#rrggbb` —— 用户在取色盘里把透明度拉低，保存就报
    /// `文字颜色要写成 #rrggbb`。现在两边共用 `page::is_hex_color` 一份口径。
    #[test]
    fn translucent_text_and_divider_colors_are_accepted() {
        let f = setup();
        let s = svc(&f);
        let mut t = text_node("t1");
        t.props = json!({ "text": "半透明", "size": 14, "weight": 400,
            "color": "#ff000080", "align": "left" });
        let mut d = text_node("d1");
        d.kind = NodeKind::Divider;
        d.props = json!({ "dir": "h", "color": "#3366ffcc", "thickness": 1 });
        let saved = s
            .save(SavePageLayout {
                page_id: f.page_id.clone(),
                base_revision: None,
                settings: settings(),
                nodes: vec![t, d],
            })
            .unwrap();
        assert_eq!(saved.nodes[0].props["color"], "#ff000080");
        assert_eq!(saved.nodes[1].props["color"], "#3366ffcc");

        // 短写也认（与画布背景/参考线同一口径）
        let mut short = text_node("t2");
        short.props = json!({ "text": "短写", "size": 14, "weight": 400,
            "color": "#f00", "align": "left" });
        s.save(SavePageLayout {
            page_id: f.page_id.clone(),
            base_revision: None,
            settings: settings(),
            nodes: vec![short],
        })
        .unwrap();

        // 不是十六进制的仍然拒（别把校验放宽成"什么都收"）
        let mut bad = text_node("t3");
        bad.props = json!({ "text": "坏的", "size": 14, "weight": 400,
            "color": "red", "align": "left" });
        let err = s
            .save(SavePageLayout {
                page_id: f.page_id.clone(),
                base_revision: None,
                settings: settings(),
                nodes: vec![bad],
            })
            .unwrap_err();
        assert!(format!("{err:?}").contains("文字颜色"), "{err:?}");
    }

    /// 节点**填充**（迁移 041）：一条 CSS 值原样存读往返；非法字符 / 超长被拒。
    #[test]
    fn node_fill_round_trips_and_is_whitelisted() {
        let f = setup();
        let s = svc(&f);
        let grad = "linear-gradient(135deg, #536de9ff 0%, #c798ddff 100%)";
        let mut n = text_node("n1");
        n.fill = Some(grad.to_string());
        let mut plain = text_node("n2");
        plain.fill = Some("#ff000080".into());
        let mut none = text_node("n3");
        none.fill = None;
        let saved = s
            .save(SavePageLayout {
                page_id: f.page_id.clone(),
                base_revision: None,
                settings: settings(),
                nodes: vec![n, plain, none],
            })
            .unwrap();
        assert_eq!(saved.nodes[0].fill.as_deref(), Some(grad));
        assert_eq!(saved.nodes[1].fill.as_deref(), Some("#ff000080"));
        assert_eq!(saved.nodes[2].fill, None);
        // 从库里再读一遍（走的是真 SQL，不是内存）
        let again = s.get(&f.page_id).unwrap();
        assert_eq!(again.nodes[0].fill.as_deref(), Some(grad));

        // 非法字符（分号 = 想注入第二条声明）被拒
        let mut bad = text_node("n4");
        bad.fill = Some("red; background: url(x)".into());
        let err = s
            .save(SavePageLayout {
                page_id: f.page_id.clone(),
                base_revision: None,
                settings: settings(),
                nodes: vec![bad],
            })
            .unwrap_err();
        assert!(format!("{err:?}").contains("非法字符"), "{err:?}");

        // 超长被拒
        let mut long = text_node("n5");
        long.fill = Some("a".repeat(600));
        let err = s
            .save(SavePageLayout {
                page_id: f.page_id.clone(),
                base_revision: None,
                settings: settings(),
                nodes: vec![long],
            })
            .unwrap_err();
        assert!(format!("{err:?}").contains("太长"), "{err:?}");
    }

    /// 四边页边距各自越界都要被拒（0–240），且报的是**哪一边**。
    #[test]
    fn margins_are_range_checked_per_side() {
        let f = setup();
        let s = svc(&f);
        for (which, mutate) in [
            ("上边距", 0usize),
            ("右边距", 1),
            ("下边距", 2),
            ("左边距", 3),
        ] {
            let mut canvas = settings();
            let over = 241;
            match mutate {
                0 => canvas.margin_top = over,
                1 => canvas.margin_right = over,
                2 => canvas.margin_bottom = over,
                _ => canvas.margin_left = over,
            }
            let err = s
                .save(SavePageLayout {
                    page_id: f.page_id.clone(),
                    base_revision: None,
                    settings: canvas,
                    nodes: vec![],
                })
                .unwrap_err();
            let msg = format!("{err:?}");
            assert!(msg.contains(which), "{which} 的越界没被点名：{msg}");
        }
    }

    /// 画布配置 + 组件的像素矩形 / 隐藏 / 锁定 / 图层顺序，存进去再读回来必须一模一样。
    #[test]
    fn save_then_get_round_trips_pixels_and_settings() {
        let f = setup();
        let s = svc(&f);
        let canvas = PageSettings {
            width: 1440,
            height: 900,
            layout: CanvasLayout::Grid,
            grid_visible: false,
            grid_style: GridStyle::Lines,
            grid_size: 16,
            snap: false,
            guides: false,
            rulers: false,
            columns: 24,
            margin: 12,
            // 四边给**互不相同**的值：这是"四边独立"唯一能证明的地方（全相等时写成
            // 一列也能过，那这条用例就是假的）
            margin_top: 8,
            margin_right: 16,
            margin_bottom: 32,
            margin_left: 64,
            gutter: 8,
            row_height: 32,
            ..settings()
        };

        let mut bottom = text_node("n1");
        bottom.x = 24.0;
        bottom.y = 600.0;
        bottom.hidden = true;
        let mut top = text_node("n2");
        top.x = 800.5;
        top.y = 24.25;
        top.w = 615.5;
        top.h = 264.0;
        top.locked = true;

        // 数组顺序 = 图层顺序（这里是 n1 在下、n2 在上），**不是**几何顺序
        let saved = s
            .save(SavePageLayout {
                page_id: f.page_id.clone(),
                base_revision: None,
                settings: canvas.clone(),
                nodes: vec![bottom, top],
            })
            .unwrap();
        assert_eq!(saved.nodes.len(), 2);
        assert_eq!(saved.nodes[0].id, "n1");
        assert_eq!(saved.nodes[1].id, "n2");
        assert!(saved.nodes[0].hidden);
        assert!(!saved.nodes[0].locked);
        assert!(saved.nodes[1].locked);
        assert_eq!(saved.nodes[1].x, 800.5);
        assert_eq!(saved.nodes[1].y, 24.25);

        // 再读一次（走的是库，不是内存）
        let again = s.get(&f.page_id).unwrap();
        assert_eq!(again.page.width, 1440);
        assert_eq!(again.page.height, 900);
        assert_eq!(again.page.layout, CanvasLayout::Grid);
        // 四边页边距（迁移 040）逐边读回来，顺序与值都不能串
        assert_eq!(again.page.margin_top, 8);
        assert_eq!(again.page.margin_right, 16);
        assert_eq!(again.page.margin_bottom, 32);
        assert_eq!(again.page.margin_left, 64);
        assert!(!again.page.grid_visible);
        assert_eq!(again.page.grid_style, GridStyle::Lines);
        assert_eq!(again.page.grid_size, 16);
        assert!(!again.page.snap);
        assert!(!again.page.guides);
        assert!(!again.page.rulers);
        assert_eq!(again.page.columns, 24);
        assert_eq!(again.page.margin, 12);
        assert_eq!(again.page.gutter, 8);
        assert_eq!(again.page.row_height, 32);

        assert_eq!(again.nodes.len(), 2);
        assert_eq!(again.nodes[0].id, "n1", "图层顺序 = 数组顺序");
        assert_eq!(again.nodes[0].x, 24.0);
        assert_eq!(again.nodes[0].y, 600.0);
        assert_eq!(again.nodes[0].w, 373.3333333333333);
        assert_eq!(again.nodes[0].h, 264.0);
        assert!(again.nodes[0].hidden);
        assert_eq!(again.nodes[1].id, "n2");
        assert_eq!(again.nodes[1].w, 615.5);
        assert!(again.nodes[1].locked);

        // 文件里 nodes 数组的顺序就是图层顺序（越大越上）
        let (file, _) = page_store::get(&f.conn, f.dir.path(), &f.page_id)
            .unwrap()
            .unwrap();
        let ids: Vec<&str> = file.nodes.iter().map(|n| n.id.as_str()).collect();
        assert_eq!(ids, vec!["n1", "n2"]);
    }

    #[test]
    fn save_replaces_the_whole_layout() {
        let f = setup();
        let s = svc(&f);
        s.save(SavePageLayout {
            page_id: f.page_id.clone(),
            base_revision: None,
            settings: settings(),
            nodes: vec![text_node("n1"), text_node("n2")],
        })
        .unwrap();
        let after = s
            .save(SavePageLayout {
                page_id: f.page_id.clone(),
                base_revision: None,
                settings: settings(),
                nodes: vec![text_node("n2")],
            })
            .unwrap();
        assert_eq!(after.nodes.len(), 1);
        assert_eq!(after.nodes[0].id, "n2");
    }

    /// 组合的引用必须自洽（2026-10-13）：指向不存在的组合 / 自己指自己 / 成环都拒；
    /// 正常的一层 + 两层嵌套要能存回来，名字也原样往返。
    #[test]
    fn group_links_must_be_consistent_and_names_round_trip() {
        let f = setup();
        let s = svc(&f);
        let group = |id: &str, parent: Option<&str>, name: &str| PageNode {
            id: id.into(),
            kind: NodeKind::Group,
            props: json!({}),
            name: Some(name.into()),
            x: 24.0,
            y: 24.0,
            w: 400.0,
            h: 300.0,
            hidden: false,
            locked: false,
            group_id: parent.map(str::to_string),
            fill: None,
        };
        let member = |id: &str, parent: Option<&str>| {
            let mut n = text_node(id);
            n.group_id = parent.map(str::to_string);
            n
        };

        // 正常：一层组 + 组里套组（组合套组合）
        let saved = s
            .save(SavePageLayout {
                page_id: f.page_id.clone(),
                base_revision: None,
                settings: settings(),
                nodes: vec![
                    member("n1", Some("g1")),
                    group("g1", None, "组合1"),
                    member("n2", Some("g2")),
                    group("g2", Some("g1"), "组合2"),
                ],
            })
            .unwrap();
        assert_eq!(saved.nodes[1].name.as_deref(), Some("组合1"));
        assert_eq!(saved.nodes[3].group_id.as_deref(), Some("g1"));

        // 指向一个不存在的组合
        let bad = s.save(SavePageLayout {
            page_id: f.page_id.clone(),
            base_revision: None,
            settings: settings(),
            nodes: vec![member("n1", Some("nope"))],
        });
        assert!(matches!(bad, Err(AppError::InvalidInput(_))));

        // 指向一枚**不是组合**的组件
        let bad = s.save(SavePageLayout {
            page_id: f.page_id.clone(),
            base_revision: None,
            settings: settings(),
            nodes: vec![member("n1", Some("n2")), member("n2", None)],
        });
        assert!(matches!(bad, Err(AppError::InvalidInput(_))));

        // 自己指自己
        let bad = s.save(SavePageLayout {
            page_id: f.page_id.clone(),
            base_revision: None,
            settings: settings(),
            nodes: vec![group("g1", Some("g1"), "组合1")],
        });
        assert!(matches!(bad, Err(AppError::InvalidInput(_))));

        // 成环：g1 → g2 → g1
        let bad = s.save(SavePageLayout {
            page_id: f.page_id.clone(),
            base_revision: None,
            settings: settings(),
            nodes: vec![
                group("g1", Some("g2"), "组合1"),
                group("g2", Some("g1"), "组合2"),
            ],
        });
        assert!(matches!(bad, Err(AppError::InvalidInput(_))));
    }

    #[test]
    fn save_rejects_bad_props_and_missing_pages() {
        let f = setup();
        let s = svc(&f);

        // 故意多一个属性键：props 校验（deny_unknown_fields）必须拦住
        let mut bad = text_node("n1");
        bad.props = json!({ "text": "x", "size": 16, "weight": 400, "color": "#000000", "align": "left", "extra": 1 });
        let err = s
            .save(SavePageLayout {
                page_id: f.page_id.clone(),
                base_revision: None,
                settings: settings(),
                nodes: vec![bad],
            })
            .unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)), "got {err:?}");

        // 不是这一版支持的组件类型（2026-11-18 起 analysis 已支持，见下一个断言组）
        for kind in ["shape", "radar"] {
            let raw = json!({
                "page_id": f.page_id, "settings": settings(), "nodes": [
                    { "id": "n3", "kind": kind, "props": {}, "x": 24.0, "y": 24.0, "w": 100.0, "h": 48.0 }
                ]
            });
            assert!(
                serde_json::from_value::<SavePageLayout>(raw).is_err(),
                "{kind} 不该被认成组件类型"
            );
        }

        // `analysis` 认得了，但**属性必须合法**：空 props 少了 dataset_id / mark，照样要拒。
        let raw = json!({
            "page_id": f.page_id, "settings": settings(), "nodes": [
                { "id": "n3", "kind": "analysis", "props": {}, "x": 24.0, "y": 24.0, "w": 600.0, "h": 340.0 }
            ]
        });
        let err = s.save(serde_json::from_value::<SavePageLayout>(raw).unwrap()).unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)), "got {err:?}");

        // 页面不存在
        let err = s
            .save(SavePageLayout {
                page_id: "nope".into(),
                base_revision: None,
                settings: settings(),
                nodes: vec![],
            })
            .unwrap_err();
        assert!(matches!(err, AppError::NotFound(_)), "got {err:?}");
    }

    /// 画布与栅格参数的边界：尺寸 320–8000、列数 2–24、页边距 0–240、列间距 0–96、
    /// 网格边长 2–200、行高 8–200。一次失败的保存不许改库。
    #[test]
    fn save_validates_the_canvas_and_grid() {
        let f = setup();
        let s = svc(&f);
        let with = |settings: PageSettings| SavePageLayout {
            page_id: f.page_id.clone(),
            base_revision: None,
            settings,
            nodes: vec![],
        };
        let canvas = |w: u32, h: u32| PageSettings {
            width: w,
            height: h,
            ..settings()
        };

        assert!(s.save(with(canvas(320, 320))).is_ok());
        assert!(s.save(with(canvas(8000, 8000))).is_ok());
        assert!(s.save(with(canvas(319, 840))).is_err());
        assert!(s.save(with(canvas(1200, 319))).is_err());
        assert!(s.save(with(canvas(8001, 840))).is_err());
        assert!(s.save(with(canvas(1200, 8001))).is_err());

        let grid = |columns: u32, margin: u32, gutter: u32, grid_size: u32, row_height: u32| {
            PageSettings {
                columns,
                margin,
                gutter,
                grid_size,
                row_height,
                ..settings()
            }
        };
        assert!(s.save(with(grid(2, 0, 0, 2, 8))).is_ok());
        assert!(s.save(with(grid(12, 24, 16, 8, 24))).is_ok());
        assert!(s.save(with(grid(24, 240, 96, 200, 200))).is_ok());
        assert!(
            s.save(with(grid(0, 24, 16, 8, 24))).is_err(),
            "没有栅格就没有吸附目标"
        );
        assert!(s.save(with(grid(1, 24, 16, 8, 24))).is_err());
        assert!(s.save(with(grid(25, 24, 16, 8, 24))).is_err());
        assert!(s.save(with(grid(12, 241, 16, 8, 24))).is_err());
        assert!(s.save(with(grid(12, 24, 97, 8, 24))).is_err());
        assert!(s.save(with(grid(12, 24, 16, 1, 24))).is_err());
        assert!(s.save(with(grid(12, 24, 16, 201, 24))).is_err());
        assert!(s.save(with(grid(12, 24, 16, 8, 7))).is_err());
        assert!(s.save(with(grid(12, 24, 16, 8, 201))).is_err());

        // 一次失败的保存不许改库：上面几次非法都没落地，最后一次成功的仍是 24 列
        let stuck = s.get(&f.page_id).unwrap();
        assert_eq!(stuck.page.columns, 24, "非法的那几次不许改库");
        // 合法的能存能读回来
        s.save(with(grid(12, 24, 16, 8, 24))).unwrap();
        let back = s.get(&f.page_id).unwrap().page;
        assert_eq!(back.columns, 12);
        assert_eq!(back.margin, 24);
        assert_eq!(back.gutter, 16);
        assert_eq!(back.grid_size, 8);
        assert_eq!(back.row_height, 24);
    }

    /// 越界节点必须被拒，并且**整页都不落地**（先全部校验再进事务）。
    #[test]
    fn out_of_canvas_nodes_are_rejected_without_touching_the_page() {
        let f = setup();
        let s = svc(&f);
        s.save(SavePageLayout {
            page_id: f.page_id.clone(),
            base_revision: None,
            settings: settings(),
            nodes: vec![text_node("keep")],
        })
        .unwrap();

        // 右边溢出 / 底部溢出 / 负坐标 / 尺寸过低
        let cases: [(f64, f64, f64, f64); 4] = [
            (1100.0, 24.0, 200.0, 264.0),
            (24.0, 700.0, 373.0, 264.0),
            (-8.0, 24.0, 373.0, 264.0),
            (24.0, 24.0, 39.0, 264.0),
        ];
        for (x, y, w, h) in cases {
            let mut bad = text_node("bad");
            (bad.x, bad.y, bad.w, bad.h) = (x, y, w, h);
            let err = s
                .save(SavePageLayout {
                    page_id: f.page_id.clone(),
                    base_revision: None,
                    settings: settings(),
                    nodes: vec![text_node("keep"), bad],
                })
                .unwrap_err();
            assert!(
                matches!(err, AppError::InvalidInput(_)),
                "({x},{y},{w},{h}) 应当被拒，got {err:?}"
            );
            assert!(
                err.to_string().contains("组件 bad"),
                "错误要指名是哪一枚组件：{err}"
            );
            assert!(
                ["超出画布", "不能为负", "太小"]
                    .iter()
                    .any(|m| err.to_string().contains(m)),
                "错误要说清它怎么了：{err}"
            );
        }

        let after = s.get(&f.page_id).unwrap();
        assert_eq!(after.nodes.len(), 1, "失败的那几次不许改库");
        assert_eq!(after.nodes[0].id, "keep");
    }

    /// 非法 layout / grid_style 在 DTO 反序列化那一步就被拒（与 `background` 同一处：
    /// 枚举认不出值 = 不认这份请求），整次保存不落地。
    #[test]
    fn invalid_layout_or_grid_style_is_rejected() {
        let f = setup();
        let s = svc(&f);
        assert_eq!(CanvasLayout::parse("free"), Some(CanvasLayout::Free));
        assert_eq!(CanvasLayout::parse("grid"), Some(CanvasLayout::Grid));
        assert_eq!(CanvasLayout::parse("canvas"), None);
        assert_eq!(GridStyle::parse("dots"), Some(GridStyle::Dots));
        assert_eq!(GridStyle::parse("lines"), Some(GridStyle::Lines));
        assert_eq!(GridStyle::parse("smooth"), None);

        let raw = |layout: &str, grid_style: &str| {
            json!({
                "page_id": f.page_id,
                "settings": {
                    "background": "white", "width": 1440, "height": 900, "layout": layout,
                    "grid_visible": true, "grid_style": grid_style, "grid_size": 8,
                    "snap": true, "guides": true, "rulers": true,
                    "columns": 12, "margin": 24, "gutter": 16, "row_height": 24
                },
                "nodes": []
            })
        };
        assert!(serde_json::from_value::<SavePageLayout>(raw("free", "dots")).is_ok());
        assert!(serde_json::from_value::<SavePageLayout>(raw("grid", "lines")).is_ok());
        assert!(serde_json::from_value::<SavePageLayout>(raw("web", "dots")).is_err());
        assert!(serde_json::from_value::<SavePageLayout>(raw("free", "smooth")).is_err());
        assert!(serde_json::from_value::<SavePageLayout>(raw("Grid", "dots")).is_err());

        // 被拒的那几次都没碰到库（请求里带的是 1440×900，库里还是默认的 1200×840）
        let page = s.get(&f.page_id).unwrap().page;
        assert_eq!(page.width, 1200);
        assert_eq!(page.height, 840);
        assert_eq!(page.layout, CanvasLayout::Free);
        assert_eq!(page.grid_style, GridStyle::Dots);
    }

    /// 文件被手工改坏：报一条能看懂的错（不是 panic），列表里也不会再挂着一页。
    #[test]
    fn corrupt_page_file_is_reported_and_dropped_from_the_list() {
        let f = setup();
        let (_, path) = page_store::get(&f.conn, f.dir.path(), &f.page_id)
            .unwrap()
            .unwrap();
        std::fs::write(&path, "{ not json").unwrap();

        let err = svc(&f).get(&f.page_id).unwrap_err();
        assert!(format!("{err:?}").contains("无法解析"), "{err:?}");
        // 列表自愈：坏文件不进索引（那一页从列表里消失，而不是把整个列表打挂）。
        assert!(PageService::new(&f.conn, f.dir.path(), f.dir.path().join("trash"))
            .list(&f.project_id)
            .unwrap()
            .is_empty());
    }

    /// 画布改小之后旧组件放不下时保存会被拒（前端会先夹进画布，夹漏了这里兜底）。
    #[test]
    fn shrinking_the_canvas_rejects_nodes_that_no_longer_fit() {
        let f = setup();
        let s = svc(&f);
        let mut wide = text_node("n1");
        wide.x = 24.0;
        wide.w = 1152.0; // 1200 宽的画布铺满一行的宽度
        s.save(SavePageLayout {
            page_id: f.page_id.clone(),
            base_revision: None,
            settings: settings(),
            nodes: vec![wide.clone()],
        })
        .unwrap();

        // 同样的组件放进 640 宽的画布 → 越界，必须拒（前端会先夹，这里兜底）
        let err = s
            .save(SavePageLayout {
                page_id: f.page_id.clone(),
                base_revision: None,
                settings: PageSettings {
                    width: 640,
                    ..settings()
                },
                nodes: vec![wide],
            })
            .unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)), "got {err:?}");
    }

    /// 互相压住的两枚组件（前端不该产出这种，但存储层不做重叠判定）能存能读。
    #[test]
    fn overlapping_rects_are_stored_as_given() {
        let f = setup();
        let s = svc(&f);
        let saved = s
            .save(SavePageLayout {
                page_id: f.page_id.clone(),
                base_revision: None,
                settings: settings(),
                nodes: vec![text_node("a"), text_node("b")],
            })
            .unwrap();
        assert_eq!(
            saved.nodes.len(),
            2,
            "布局的权威在前端，后端只保证每枚都在画布里"
        );
    }

    #[test]
    fn failed_save_does_not_touch_what_was_there() {
        let f = setup();
        let s = svc(&f);
        s.save(SavePageLayout {
            page_id: f.page_id.clone(),
            base_revision: None,
            settings: settings(),
            nodes: vec![text_node("keep")],
        })
        .unwrap();

        let mut bad = text_node("n2");
        bad.w = 0.0; // 尺寸非法 → 整次保存必须失败
        assert!(s
            .save(SavePageLayout {
                page_id: f.page_id.clone(),
                base_revision: None,
                settings: settings(),
                nodes: vec![text_node("keep"), bad],
            })
            .is_err());

        // 设置那一半也不许半落地
        let settings_after = s.get(&f.page_id).unwrap();
        assert_eq!(settings_after.nodes.len(), 1, "失败的那次不许改库");
        assert_eq!(settings_after.nodes[0].id, "keep");
        assert_eq!(settings_after.page.width, 1200);
    }

    #[test]
    fn deleting_a_page_removes_its_file_and_nodes() {
        let f = setup();
        let s = svc(&f);
        s.save(SavePageLayout {
            page_id: f.page_id.clone(),
            base_revision: None,
            settings: settings(),
            nodes: vec![text_node("n1")],
        })
        .unwrap();
        PageService::new(&f.conn, f.dir.path(), f.dir.path().join("trash"))
            .delete(&f.page_id)
            .unwrap();
        assert!(s.get(&f.page_id).is_err(), "删掉的页面不该还读得到");
        assert!(page_store::get(&f.conn, f.dir.path(), &f.page_id)
            .unwrap()
            .is_none());
    }

    #[test]
    fn rename_does_not_touch_the_layout() {
        let f = setup();
        let s = svc(&f);
        s.save(SavePageLayout {
            page_id: f.page_id.clone(),
            base_revision: None,
            settings: settings(),
            nodes: vec![text_node("n1")],
        })
        .unwrap();
        PageService::new(&f.conn, f.dir.path(), f.dir.path().join("trash"))
            .rename(RenamePage {
                id: f.page_id.clone(),
                name: "经营看板".into(),
            })
            .unwrap();
        let after = s.get(&f.page_id).unwrap();
        assert_eq!(after.page.name, "经营看板");
        assert_eq!(after.nodes.len(), 1);
    }

    #[test]
    fn import_image_copies_into_the_project_assets_dir() {
        let f = setup();
        let src = f.dir.path().join("shot.png");
        // 最小 PNG（1×1）：够走通"拷进来 + 读回来"
        std::fs::write(
            &src,
            [
                0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, b'I', b'H',
                b'D', b'R', 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00,
                0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, b'I', b'D', b'A', b'T', 0x78,
                0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
                0x00, 0x00, 0x00, b'I', b'E', b'N', b'D', 0xae, 0x42, 0x60, 0x82,
            ],
        )
        .unwrap();

        let s = svc(&f);
        let imported = s.import_image(&f.page_id, &src).unwrap();
        assert!(imported.path.starts_with("assets/"));
        assert!(imported.path.ends_with(".png"));
        assert!(imported.data_url.starts_with("data:image/png;base64,"));
        let on_disk = f.dir.path().join(&f.project_id).join(&imported.path);
        assert!(on_disk.exists(), "文件要真的落进项目目录");

        // 读回来（走白名单 + 目录边界检查）
        let back = s.read_asset(&f.project_id, &imported.path).unwrap();
        assert_eq!(back, imported.data_url);
    }

    #[test]
    fn asset_reads_are_locked_inside_the_project() {
        let f = setup();
        let s = svc(&f);
        for bad in [
            "/etc/passwd",
            "../project.json",
            "assets/../../x.png",
            "x.png",
        ] {
            assert!(
                s.read_asset(&f.project_id, bad).is_err(),
                "{bad} 应该被拒绝"
            );
        }
    }

    #[test]
    fn import_rejects_unsupported_extensions() {
        let f = setup();
        let src = f.dir.path().join("notes.txt");
        std::fs::write(&src, b"hi").unwrap();
        let err = svc(&f).import_image(&f.page_id, &src).unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)), "got {err:?}");
    }

    /// **用户参考线随页面一起存**（迁移 038）：存进去 → 读回来一模一样；
    /// 再存一份空的 → 读回来是空的。走的是库，不是内存。
    #[test]
    fn user_guides_round_trip_with_the_page() {
        let f = setup();
        let s = svc(&f);
        let guides = vec![
            PageGuide {
                id: "g1".into(),
                axis: GuideAxis::V,
                pos: 640.0,
                color: None,
            },
            PageGuide {
                id: "g2".into(),
                axis: GuideAxis::H,
                pos: 200.5,
                // 颜色（2026-10-13）：跟着页面一起存 / 读回来
                color: Some("#ff8800".into()),
            },
        ];

        let saved = s
            .save(SavePageLayout {
                page_id: f.page_id.clone(),
                base_revision: None,
                settings: PageSettings {
                    user_guides: guides.clone(),
                    ..settings()
                },
                nodes: vec![text_node("n1")],
            })
            .unwrap();
        assert_eq!(saved.page.user_guides, guides, "save 的返回值里就该有");
        // 再读一次（真的从库里读）
        let again = s.get(&f.page_id).unwrap();
        assert_eq!(again.page.user_guides, guides);
        assert_eq!(again.nodes.len(), 1, "组件与参考线互不干扰");

        // 文件里就是那一列 JSON 数组（页面设置的一部分）
        let (_, path) = page_store::get(&f.conn, f.dir.path(), &f.page_id)
            .unwrap()
            .unwrap();
        let raw = std::fs::read_to_string(path).unwrap();
        assert!(raw.contains("\"axis\": \"v\""), "got {raw}");
        assert!(raw.contains("\"pos\": 200.5"), "got {raw}");
        // 颜色也落盘；没设颜色的那条**不写这一格**（`skip_serializing_if`，文件里不凭空多字段）
        assert!(raw.contains("\"color\": \"#ff8800\""), "got {raw}");
        assert_eq!(
            raw.matches("\"color\": \"#ff8800\"").count(),
            1,
            "got {raw}"
        );
        assert!(!raw.contains("\"color\": null"), "got {raw}");

        // 删光 → 读回来是空（不是残留旧值）
        s.save(SavePageLayout {
            page_id: f.page_id.clone(),
            base_revision: None,
            settings: settings(),
            nodes: vec![],
        })
        .unwrap();
        assert!(s.get(&f.page_id).unwrap().page.user_guides.is_empty());
    }

    /// 新建的空白页（老行 / 没存过）参考线是空列表 —— 迁移 038 的 DEFAULT `'[]'`。
    #[test]
    fn new_page_has_no_user_guides() {
        let f = setup();
        assert!(svc(&f).get(&f.page_id).unwrap().page.user_guides.is_empty());
    }

    /// 越界 / 非法参考线被拒，并且**整页都不落地**（与越界组件同一条口径）。
    #[test]
    fn bad_guides_are_rejected_without_touching_the_page() {
        let f = setup();
        let s = svc(&f);
        s.save(SavePageLayout {
            page_id: f.page_id.clone(),
            base_revision: None,
            settings: PageSettings {
                user_guides: vec![PageGuide {
                    id: "keep".into(),
                    axis: GuideAxis::V,
                    pos: 100.0,
                    color: None,
                }],
                ..settings()
            },
            nodes: vec![text_node("n1")],
        })
        .unwrap();

        let g = |id: &str, axis: GuideAxis, pos: f64| PageGuide {
            id: id.into(),
            axis,
            pos,
            color: None,
        };
        for bad in [
            g("x", GuideAxis::V, 1200.5 + 1.0), // 超出画布宽
            g("x", GuideAxis::H, 841.0),        // 超出画布高
            g("x", GuideAxis::V, -1.0),         // 负坐标
            g("x", GuideAxis::V, f64::NAN),     // 非有限
            g("  ", GuideAxis::V, 10.0),        // id 非法
        ] {
            let err = s
                .save(SavePageLayout {
                    page_id: f.page_id.clone(),
                    base_revision: None,
                    settings: PageSettings {
                        user_guides: vec![bad.clone()],
                        ..settings()
                    },
                    nodes: vec![text_node("n1")],
                })
                .unwrap_err();
            assert!(
                matches!(err, AppError::InvalidInput(_)),
                "({bad:?}) 应当被拒，got {err:?}"
            );
        }

        // 失败的那几次没碰到库：还是那一条 keep + 一枚组件
        let after = s.get(&f.page_id).unwrap();
        assert_eq!(after.page.user_guides.len(), 1);
        assert_eq!(after.page.user_guides[0].id, "keep");
        assert_eq!(after.nodes.len(), 1);
    }
}
