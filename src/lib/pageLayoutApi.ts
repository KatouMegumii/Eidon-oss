import { invoke } from './invoke'
import type { UserGuide } from './pageEditor/userGuides'

/** 组件类型。`group`（组合）也是一枚节点 —— 成员靠 `PageNode.group_id` 指上来，
 *  所以层级只多一列，图层顺序仍是"数组靠后画在上面"。
 *
 *  `analysis`（2026-11-18）= 图表组件：**绑数据集**而不是搬数据，规格见
 *  `lib/chartSpec.ts`（与 Rust `domain::chart_node` 一一对应）。 */
export type NodeKind = 'text' | 'image' | 'divider' | 'group' | 'analysis'

export type TextAlign = 'left' | 'center' | 'right'
export type ImageFit = 'fill' | 'contain'
export type DividerDir = 'h' | 'v'

/** 每种组件的属性。**与 Rust `domain::page_layout` 一一对应**：
 *  那边 `deny_unknown_fields` + 逐字段范围校验，这里多一个键就会在保存时被拒。 */
export interface TextProps {
  text: string
  size: number
  weight: number
  color: string
  align: TextAlign
}
export interface ImageProps {
  /** 项目内相对路径 `assets/<uuid>.<ext>`；空串 = 还没选图片 */
  src: string
  fit: ImageFit
  radius: number
}
export interface DividerProps {
  color: string
  thickness: number
  dir: DividerDir
}
/** 组合没有自己的属性：名字在节点那一格 `name` 上（跟文本 / 图片 / 分割线同一处）。
 *  `Record<never, never>` = 空对象且**没有索引签名** —— 用 `Record<string, never>` 会让
 *  `{...n.props, src}` 这类展开在联合类型里变成"string 不能给 never"，整个 `NodeProps` 崩掉。 */
export type GroupProps = Record<never, never>
export type {
  AnalysisProps,
  ChartCalcField,
  ChartMark,
  ChartSeriesStyle,
  ChartStyle,
  ChartYChannel,
} from './chartProps'
export { DEFAULT_CHART_STYLE } from './chartProps'
import type { AnalysisProps } from './chartProps'

export type NodeProps = TextProps | ImageProps | DividerProps | GroupProps | AnalysisProps

/**
 * 画布上的一个组件：类型 + 属性 + **像素摆放**（画布坐标系，原点在画布左上角）。
 *
 * 位置只有像素一套坐标：`layout='free'` 时是自由摆放（可重叠、有层级），
 * `layout='grid'` 时由画布把像素量化到整列/整行（见 `lib/pageEditor/canvas.ts`）。
 */
export interface PageNode {
  id: string
  kind: NodeKind
  props: NodeProps
  /**
   * 图层树 / 右栏标题上显示的名字（新建时给 `类型N`，如"文本1"）。
   * 缺省 = 老数据没名字 → 界面按类型兜底（见 `nodeLabel`）。**可点击改名**。
   */
  name?: string | null
  x: number
  y: number
  w: number
  h: number
  /** 隐藏：画布上不画（图层列表里留着，名字划线） */
  hidden: boolean
  /** 锁定：位置与尺寸不可改（不是访问控制） */
  locked: boolean
  /** 所属组合的 id（缺省 = 顶层）。组合自己也是一枚 `kind='group'` 的节点。 */
  group_id?: string | null
  /**
   * **填充**（迁移 041）：一条 CSS 背景值（`#rrggbb` / `#rrggbbaa` / `transparent` /
   * `linear-gradient(…)` / `radial-gradient(…)`）。缺省 = 没设过。
   * 后端只做长度 + 字符白名单校验、不解析语法；解析在前端 `lib/colorFill.ts`。
   */
  fill?: string | null
}

/** 画布的两种布局模式：自由画布（像素自由）/ 网格布局（列 + 行，碰撞向下避让）。 */
export type PageLayoutMode = 'free' | 'grid'
export type GridStyle = 'dots' | 'lines'

/**
 * 页面（画布）设置 —— 与设计稿的 `DEFAULT_CANVAS` 一一对应。
 *
 * 两个模式共用同一份坐标（像素），差别只在"怎么吸附"：
 * free = 网格步长吸附 + 智能参考线；grid = 量化到列/行 + 重叠向下避让、画布自动长高。
 */
export interface PageSettings {
  /**
   * 画布背景：`white` / `transparent` 是两个老值（库里已有），其余是取色盘挑的
   * `#rgb` / `#rrggbb` / `#rrggbbaa`（2026-10-10 用户："唯一要求就是支持设置为透明"）。
   */
  /**
   * 画布背景：`white` / `transparent` / `#rrggbb(aa)` / **渐变**（`linear-gradient(…)` /
   * `radial-gradient(…)`，用户 2026-10-14 选了"渐变全覆盖"）。后端只做长度 + 字符白名单校验，
   * 不解析语法（见 `domain/page.rs::is_gradient`）。
   */
  background:
    | 'white'
    | 'transparent'
    | `#${string}`
    | `linear-gradient(${string})`
    | `radial-gradient(${string})`
  /** 画布是固定尺寸的一页 */
  width: number
  height: number
  layout: PageLayoutMode
  gridVisible: boolean
  gridStyle: GridStyle
  /** 网格步长（px）：free 模式吸附用、两种模式的网格线密度 */
  gridSize: number
  /** 吸附（网格步长）开关 */
  snap: boolean
  /** 智能参考线开关（元素边缘/中心、画布边缘/中心） */
  guides: boolean
  /** 标尺开关 */
  rulers: boolean
  /** 网格布局的列数（2–24） */
  columns: number
  /** 页边距（px）。**保留但不再使用** —— 见下面四边（迁移 040）。 */
  margin: number
  /** **四边页边距**（px，各 0–240，迁移 040）：内容安全区离画布四条边的距离。 */
  marginTop: number
  marginRight: number
  marginBottom: number
  marginLeft: number
  /** 列间距（px） */
  gutter: number
  /** 网格布局的行高（px） */
  rowHeight: number
  /**
   * **用户参考线**（参考线 / 辅助线）：页面内容的一部分 —— 跟页面一起保存 / 共享 / 导出。
   * 与上面那个 `guides`（智能参考线**开关**）**不是一回事**：那是拖组件时闪一下的临时对齐提示。
   * 与 Rust `domain::page::PageGuide` 一一对应（`user_guides`，迁移 038 的 JSON 列）。
   */
  userGuides: UserGuide[]
}

export interface CanvasPage extends PageSettings {
  id: string
  project_id: string
  name: string
  created_at: string
  updated_at: string
}

export interface PageLayout {
  page: CanvasPage
  nodes: PageNode[]
  /**
   * 页面文件的修订号（P2，迁移 053）。每次保存换一个；保存时把它带回去做乐观并发，
   * 文件被外部编辑器改过就会拿到 `CONFLICT`（见 `revisions` 注释）。
   */
  revision?: string
}

/**
 * 页面修订号（pageId → revision）。**只在这个模块里维护**，调用方不用管：
 * - `get` 把读到的 revision 记下来；
 * - `save` 带上它、成功后用返回值更新。
 *
 * 为什么不放进 `CanvasPage` 让页面自己传：保存点有自动保存 / ⌘S / 离开页面补存三处，
 * 任何一处忘了更新都会让下一次保存撞上自己刚写出的旧 revision；收在这里只有一个出入口。
 * 单窗口单编辑器（画布同一时刻只开一页），所以一个 Map 够。
 */
const revisions = new Map<string, string>()

export interface ImportedImage {
  path: string
  data_url: string
  bytes: number
}

/**
 * 页面版面 API（P6 · R2：画布双模式）。
 *
 * 两个约定：
 * - 保存是**整页替换**（一个事务里把这一页的节点删干净再写回来）：版面是一份整体状态，
 *   撤销一步、拖动一次都是"整份变了"，逐节点增量写会出现"存了一半"的中间态。
 * - 字段名走 IPC 是 snake_case（Rust 那边是 `#[serde(rename_all = "snake_case")]` 的默认行为），
 *   所以这里显式映射一遍，不靠"两边恰好拼写一致"。
 */
/** 后端回来的页面设置是 snake_case（Rust serde 默认），这里显式映射成前端的 camelCase。 */
interface WireSettings {
  background: PageSettings['background']
  width: number
  height: number
  layout: PageLayoutMode
  grid_visible: boolean
  grid_style: GridStyle
  grid_size: number
  snap: boolean
  guides: boolean
  rulers: boolean
  columns: number
  margin: number
  margin_top: number
  margin_right: number
  margin_bottom: number
  margin_left: number
  gutter: number
  row_height: number
  user_guides: UserGuide[]
}

function settingsFromWire(w: WireSettings): PageSettings {
  return {
    background: w.background,
    width: w.width,
    height: w.height,
    layout: w.layout,
    gridVisible: w.grid_visible,
    gridStyle: w.grid_style,
    gridSize: w.grid_size,
    snap: w.snap,
    guides: w.guides,
    rulers: w.rulers,
    columns: w.columns,
    margin: w.margin,
    // 四边页边距（迁移 040）：老行没有这几列 → 回落到单值 `margin`（等价于"四边一样"）
    marginTop: w.margin_top ?? w.margin,
    marginRight: w.margin_right ?? w.margin,
    marginBottom: w.margin_bottom ?? w.margin,
    marginLeft: w.margin_left ?? w.margin,
    gutter: w.gutter,
    rowHeight: w.row_height,
    // 老后端 / 老行没有这一格 → 空列表（迁移 038 之前的数据读回来 = 没有参考线）
    userGuides: w.user_guides ?? [],
  }
}

export const pageLayoutApi = {
  /**
   * 读一整页。**必须在这里把 snake_case 映射成 camelCase**：
   * Rust 那边是 `grid_visible / grid_style / grid_size / row_height`，而前端类型是
   * `gridVisible / gridStyle / gridSize / rowHeight` —— 少这一步的话读回来的这几个字段全是
   * `undefined`，表现就是"网格不画、行高/步长空着、网格布局算出 NaN"（2026-09-24 真机踩到）。
   */
  get: async (pageId: string): Promise<PageLayout> => {
    const raw = await invoke<{
      page: WireSettings & Omit<CanvasPage, keyof PageSettings>
      nodes: PageNode[]
      revision?: string
    }>('get_page_layout', { args: { page_id: pageId } })
    if (raw.revision) revisions.set(pageId, raw.revision)
    return {
      // 时间戳/名字等原样带过来，栅格那几个字段走映射
      page: { ...raw.page, ...settingsFromWire(raw.page) } as unknown as CanvasPage,
      nodes: raw.nodes,
      revision: raw.revision,
    }
  },

  save: async (
    pageId: string,
    settings: PageSettings,
    nodes: PageNode[],
    options?: { force?: boolean },
  ): Promise<PageLayout> => {
    const saved = await invoke<PageLayout>('save_page_layout', {
      args: {
        page_id: pageId,
        // 编辑器读到的那一版；对不上 = 文件在外部被改过（后端回 CONFLICT）。
        // `force` = 用户在冲突提示里选了"用我的覆盖磁盘"。
        base_revision: options?.force ? null : (revisions.get(pageId) ?? null),
        settings: {
          background: settings.background,
          width: settings.width,
          height: settings.height,
          layout: settings.layout,
          grid_visible: settings.gridVisible,
          grid_style: settings.gridStyle,
          grid_size: settings.gridSize,
          snap: settings.snap,
          guides: settings.guides,
          rulers: settings.rulers,
          columns: settings.columns,
          margin: settings.margin,
          // 四边页边距必须**显式写回**：这份载荷是手写白名单，漏一格就只活在内存里
          // （2026-10-13 组合的 name/group_id 就是这么丢的）
          margin_top: settings.marginTop,
          margin_right: settings.marginRight,
          margin_bottom: settings.marginBottom,
          margin_left: settings.marginLeft,
          gutter: settings.gutter,
          row_height: settings.rowHeight,
          // 参考线是页面设置的一部分（迁移 038）：跟设置同一份请求写回
          user_guides: settings.userGuides ?? [],
        },
        nodes: nodes.map((n) => ({
          id: n.id,
          kind: n.kind,
          props: n.props,
          // 名字与所属组合**必须一起写回**（迁移 039）：漏了它们，组合与改名就只在
          // 内存里活到下一次保存 —— 用户 2026-10-13 报的"组合好像成功，但是不持久"
          // 就是这里（保存时被这个白名单过滤掉了）。
          name: n.name ?? null,
          group_id: n.group_id ?? null,
          // 填充必须**显式写回**（这份载荷是手写白名单，漏一格就只活在内存里）
          fill: n.fill ?? null,
          x: n.x,
          y: n.y,
          w: n.w,
          h: n.h,
          hidden: n.hidden,
          locked: n.locked,
        })),
      },
    })
    if (saved.revision) revisions.set(pageId, saved.revision)
    return saved
  },

  /** 选本地图片 → 拷进项目 `assets/`；用户取消返回 null（不是错误）。 */
  importImage: (pageId: string): Promise<ImportedImage | null> =>
    invoke<ImportedImage | null>('import_page_image', { args: { page_id: pageId } }),

  /** 读项目内一张图片（data URL）。路径由后端锁在 `assets/` 里。 */
  readAsset: (projectId: string, path: string): Promise<string> =>
    invoke<string>('read_page_asset', { args: { project_id: projectId, path } }),
}
