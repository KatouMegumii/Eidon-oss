import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CircleAlert, Maximize2, ZoomIn, ZoomOut } from 'lucide-react'
import { lockDrag, unlockDrag } from '../../lib/splitterDrag'
import {
  JOIN_TYPES,
  joinPlan,
  tableAlias,
  type JoinMap,
  type JoinSpec,
  type JoinType,
} from '../../lib/joinBuilder'
import type { JoinPanelSource } from './CompositeJoinPanel'
import { conditionsText } from '../../lib/joinText'
import { JoinPill, SourceCard } from './JoinCards'
import { Button } from '../../components/controls/Button'

/**
 * 关联画布：**可拖、可缩放**的节点画布（ER 风格）。
 *
 * 三件事在这里做：
 * 1. **连线**：**每份非主表来源一条线到主表**（星形，左表恒为主表）——一份来源一条 `JOIN`，
 *    连接类型做成一枚贴在曲线中点的只读胶囊，点卡片头那枚链接图标打开这张表的关联配置弹窗；
 * 2. **画布**能拖（空白处按下拖）能缩（滚轮/右上角按钮），背景是随缩放走的点阵；
 * 3. **每个节点自己也能拖**（拖卡片头），位置一旦被用户动过就不再被自动布局覆盖。
 *
 * 布局分**两列**：主表第 0 列、其余每一份来源都在第 1 列。星形没有第二层，所以列数与
 * "离主表几条线"是一回事；`A 连 B、B 连 C` 那种链这一版表达不出来（去写 SQL）。
 */

/** 视野：平移（内容坐标）+ 缩放比（布局期 `zoom`）。 */
export interface ViewState {
  x: number
  y: number
  k: number
}

export interface NodePos {
  x: number
  y: number
  /** 还是自动布局放的位置（用户没拖过）——这种情况下允许重新排 */
  auto: boolean
}

/**
 * 卡片宽度。用户："这个卡片太宽了，可以 -48px"（360 → 312）。
 *
 * 收窄之后列距不变（`NODE_COL_GAP`），所以两列之间的空当更宽——线上那枚胶囊（约 76px）
 * 左右露出来的线也更多。卡片里那几行都是弹性的（字段名 + 勾 + 标签），不依赖这个宽度。
 */
const NODE_W = 312
/**
 * 两列之间的空当。卡片收窄之后**这里要跟着放宽**：线上那枚胶囊（约 76px）就摆在这段空当
 * 的正中，空当不够时左右两侧几乎不露线，看着像两张卡片挤在一起（用户："怎么挤在一起了"）。
 * 144 让胶囊左右各留 34px 的线。
 */
const NODE_COL_GAP = 144
const NODE_ROW_GAP = 28
/** 卡片顶到"第一行键"中心的距离。**这个值由探针量出来钉住**（`?multi=1` 那一档打印
    「第一行键中心」，check.py 断言它与本常量一致）：卡片头高 44（24 图标 + 上下各 8 内边距，
    min-height 36 让位）+ 卡片 1px 上边框 + 键行 28 的一半 14 = 59。
    改卡片头/键行高度时必须回来改这里，不然连线端点会整条偏掉。 */
const KEY_ANCHOR_Y = 59
const MIN_K = 0.35
const MAX_K = 1.8
const FIT_PADDING = 28

/**
 * 画布那枚警告牌里的一条**事实**：一句结论 + 明细。
 *
 * 为什么不是一句话：`44 个重名列没进结果：销售明细.区域、销售明细.所属中心、…`
 * 这样串成一行时，「表名」重复了 44 遍，把真正的列名挤到看不见（用户："这个通知感觉抓不到重点"）。
 * 现在**结论一行**（计数在前）+ **明细按来源分组、一条一行**（放不下省略号截断，完整名字在 title 里）
 * —— 主流通知就是这么排的：先说发生了什么，再说涉及哪些。
 */
export interface CanvasNotice {
  /** 一句话的结论，计数写在最前面。 */
  title: string
  /** 明细：按来源分组；`label` 为空表示这组不写组名（就是一条条列出来）。 */
  groups?: Array<{ label: string; items: string[] }>
  /**
   * 明细的**压缩写法**：一行一张表，`销售明细：区域、所属中心等 44 个`。
   *
   * 用户给的形状就是这个（截图里原来是"表名 / 列 / 列 / 还有 42 个"四行）：
   * **报错一行，表名一行** —— 表名后面直接跟它那两三个列名做样本、再报个数。
   * 具体哪一列进不进产物，**就地**那行红字才是权威（C：就地优先），牌子上不铺全量清单。
   */
  lines?: string[]
  /**
   * 排序权重（小的在前）。**根因先报**（用户："为什么先报字段的错呢？他都没有链接"）：
   * 来源没读进来（0）→ 线还没设条件（1）→ 字段同名（2）→ 片段落不了地（3）；
   * 没给权重的排最后，同权重的按加入顺序。
   */
  rank?: number
}

/**
 * 按 `rank` 排一遍（同权重保持原顺序）：牌子上**根因先报**。
 *
 * 用户："现在这种情况下，为什么会先报字段的错呢？他都没有链接" —— 一条线还没接上时，
 * 它的列本来就不该进产物，先冒出来 44 条"字段同名"是把结果当原因报了。
 */
function orderedNotices(notices: CanvasNotice[]): CanvasNotice[] {
  return notices
    .map((n, i) => ({ n, i }))
    .sort((a, b) => (a.n.rank ?? 9) - (b.n.rank ?? 9) || a.i - b.i)
    .map((x) => x.n)
}

/** 连线颜色按连接类型取语义色（与图表调色板同源，四种类型四种颜色）。 */
const TYPE_COLOR: Record<JoinType, string> = {
  INNER: 'var(--chart-1)',
  LEFT: 'var(--chart-3)',
  RIGHT: 'var(--chart-4)',
  FULL: 'var(--chart-5)',
}

const clampK = (k: number) => Math.max(MIN_K, Math.min(MAX_K, k))

/** 屏幕的物理像素倍率（Retina 是 2）：位移贴到整数设备像素上才不发虚。 */
const DPR =
  typeof window === 'undefined' ? 1 : Math.max(1, Math.round(window.devicePixelRatio || 1))

/**
 * 位移贴到整数**设备**像素。
 *
 * 半像素的位移会让文字和 1px 线被"摊"到两个像素上（看着就是糊）；贴到整数设备像素后，
 * 1x 屏是整数 CSS 像素、2x 屏是整数物理像素，两边都锐利。
 */
const snapPx = (v: number) => Math.round(v * DPR) / DPR

/** 缩放比只留三位小数：够用，也避免浮点尾巴把每帧的 transform 都写成新值。 */
const snapK = (k: number) => Math.round(clampK(k) * 1000) / 1000

/** 一格滚轮最多放大/缩小 8%（原来固定 12%，鼠标滚一格跳得太狠）。 */
const WHEEL_STEP_MAX = 0.08
/** deltaY → 缩放幅度：触控板一次几个像素（细腻），鼠标一格 ≈100（走上限）。 */
function zoomFactor(e: WheelEvent) {
  const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 100 : e.deltaY
  const step = Math.min(WHEEL_STEP_MAX, Math.abs(dy) * 0.0015)
  return dy < 0 ? 1 + step : 1 / (1 + step)
}

/** 没有链接键的卡片共用这一个空数组：每次渲染造一个新的会把卡片的 `memo` 白废。 */
const EMPTY_KEY_LINKS: Array<{ column: string; other: string; otherColumn: string }> = []

export function JoinCanvas({
  sources,
  joins,
  keys,
  layout,
  keyLinks = {},
  onEditTable,
  notices = [],
  onRemoveSource,
  selected = null,
  onSelectTable,
  onMakePrimary,
  onAliasRename,
  onVersionChange,
  onFieldToggle,
  onFieldRename,
}: {
  sources: JoinPanelSource[]
  /** 关联表：键 = **子表**别名，值是"它挂到哪张表、怎么挂"。 */
  joins: JoinMap
  /** 每个来源参与关联的键（画在卡片上，也是连线的锚点行）。 */
  keys: Record<string, string[]>
  /**
   * 画布布局的**宿主状态**（卡片位置 + 视野）：由向导持有，这样"切到自定义 SQL 再切回来"
   * 画布还是原来那个样子（用户："切换自定义 sql 回来，怎么就不是我之前自己拖动的布局了，
   * 变成重置的默认布局了？"——画布一卸载，它的内部 state 就没了）。
   * 不传就自己管（单测里直接挂画布那种用法）。
   */
  layout?: {
    nodes: Record<string, NodePos>
    view: ViewState
    setNodes: React.Dispatch<React.SetStateAction<Record<string, NodePos>>>
    setView: React.Dispatch<React.SetStateAction<ViewState>>
    /** 视野还是"自动"的吗（用户拖过画布 / 滚过滚轮就不是）——**也要一起持有**：
        只保存 view 的话，切回来时这个 ref 又变回 true，于是当场"自适应"一次，
        用户拖过的缩放和平移白留（用户："缩放，位置这些，也都keep…切回来还是默认自适应"）。 */
    autoViewRef: React.MutableRefObject<boolean>
  }
  /** 每一行键**连到谁**（卡片上写「列 ⟷ 对端表」，用户："谁和谁链接在卡片上是不是能展示的更好"）。 */
  keyLinks?: Record<string, Array<{ column: string; other: string; otherColumn: string }>>
  /** 点连线中点那枚胶囊 → 打开**这条线**的关联配置弹窗（关联的唯一入口，用户点名要回到这个）。 */
  onEditTable?: (alias: string) => void
  /**
   * 这一屏"跑不顺"的事（**只写事实**）：有就落在画布**左上角**一枚小警告牌，hover 才展开。
   *
   * 用户："当不能正常运行的时候，你就在画布左上角标一个那种小金黄色的 circle-alert
   * （浅色底 对应深色符号的样式），hover 上去再显示报错，你就给报错信息就好了，精简一点，
   * 不要告诉用户要去哪搞了，用户不是傻子。" —— 所以画布下面不再铺任何说明文字。
   */
  notices?: CanvasNotice[]
  onRemoveSource?: (alias: string) => void
  /**
   * 选中的表（别名）。选中是**互斥**的（一次只有一张）：卡片外面套一圈蓝描边，
   * 右侧「输出字段」跟着它显示（用户："点击卡片，选中，选中之后外面有一个蓝色的框，
   * 单选，就是一次只能选中一个"）。
   */
  selected?: string | null
  /** 点卡片 = 选中它（**拖动不算点击**：位移超过 4px 就不是选中）；点空白 = 传 `null` 取消选中。 */
  onSelectTable?: (alias: string | null) => void
  /** 点徽章 = 把这张表设为主表（关联以它为基准）。主表自己再点没有意义。 */
  onMakePrimary?: (alias: string) => void
  /** 卡片标题就地改**别名**（= SQL 里的表名）。 */
  onAliasRename?: (alias: string, next: string) => void
  /** 卡片上换这份来源的**版本**（原地换：顺序决定 SQL 表别名，不能变）。 */
  onVersionChange?: (alias: string, versionId: string) => void
  /**
   * 卡片字段列表里勾/去一个字段 = 它进不进产物（没勾的列**不进生成的 SELECT**）。
   *
   * 回的是"**哪份来源的哪一列**"：同名列在不同表里各算各的（状态按来源存），
   * 光有列名分不出改动该落到谁身上。
   */
  onFieldToggle?: (alias: string, column: string, visible: boolean) => void
  /** 卡片字段列表里就地改这一列在产物里的名字（与卡片标题改表名同一套交互）。 */
  onFieldRename?: (alias: string, column: string, next: string) => void
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const nodeRefs = useRef<Map<string, HTMLElement>>(new Map())
  const [ownView, setOwnView] = useState<ViewState>({ x: 24, y: 16, k: 1 })
  const [ownNodes, setOwnNodes] = useState<Record<string, NodePos>>({})
  const view = layout?.view ?? ownView
  const setView = layout?.setView ?? setOwnView
  const nodes = layout?.nodes ?? ownNodes
  const setNodes = layout?.setNodes ?? setOwnNodes
  const [measuring, setMeasuring] = useState(0)
  /**
   * 视野还是"自动"的吗？
   *
   * 内容或容器一变就重新自适应（用户："他应该按变化后的大小来调整"）——但这只在**用户还没自己
   * 动过视野**时成立：他拖过画布 / 滚过滚轮 / 挪过卡片之后，视野就是他的，我们不再自作主张
   * 把他看的那一屏挪走。点右上角「自适应屏幕」= 把视野交回自动（之后再变还会跟着变）。
   */
  const ownAutoViewRef = useRef(true)
  const autoViewRef = layout?.autoViewRef ?? ownAutoViewRef
  /** 画布容器的尺寸（拖分割条 / 缩放窗口 / 收起预览区都会变）。 */
  const [hostSize, setHostSize] = useState({ w: 0, h: 0 })
  /**
   * 卡片盒子的变化计数（`＋ N 个字段` 展开/收起、字段刚读回来）。
   *
   * 展开字段列表是 `SourceCard` **自己的** state：父组件这边一个依赖都没变，光靠"谁的 props 变了"
   * 是等不到这次重排的——必须盯着节点盒子本身。它一变就相当于"内容尺寸变了"，重排 + 重算视野。
   */
  const [boxTick, setBoxTick] = useState(0)
  /**
   * 单主表模式：只有一份来源时**没有关联可配**——它自己就是产物（用户："当只有一个表的时候，
   * 就不能打开关联的弹窗了，这个时候可以认为是单主表模式，筛选、自定义字段这些都正常"）。
   */
  const singleTable = sources.length <= 1

  /**
   * 关联的形状（主表 + 已接上的子表，父在前）：画布的位置与连线都从它推导。
   */
  const plan = useMemo(() => joinPlan(sources, joins), [sources, joins])
  /** SQL 里的表别名（a/b/c…）：主表 a、其余按来源顺序 b、c…——与生成的 SQL 完全一致。 */
  const aliasOf = useMemo(() => {
    const chain = plan.root ? [plan.root, ...plan.order.map((p) => p.source)] : []
    const out = new Map<string, string>()
    chain.forEach((source, i) => out.set(source.alias, tableAlias(i)))
    return out
  }, [plan])
  /**
   * **最近动过的那张卡**（点击 / 拖动 / 展开字段列表都算）。
   *
   * 用户（截图：上面那张卡展开的字段列表被下面那张卡盖住）："操作谁、点击谁、哪个卡片就该在
   * 顶层"。同一列里卡片会互相压到（展开字段列表把卡片撑高），所以按这个别名抬 `z-index`
   * （见 `pages.css` 的 `.jcanvas__node--active`）；鼠标正压着的那张由 `:hover` 再抬一层。
   */
  const [activeAlias, setActiveAlias] = useState<string | null>(null)
  /**
   * 鼠标正压在哪张卡 / 哪条线上（聚焦联动用，**与分层无关**）。
   *
   * 主流做法（Power BI 的模型视图、dbt 的血缘图）都是"聚焦谁，就把与它无关的关系淡出去"，
   * 而不是给每条关系发一个颜色。这里聚焦的来源 = 鼠标压着的卡 / 线，没压着时退回"选中的那张"。
   */
  const [hoverAlias, setHoverAlias] = useState<string | null>(null)
  const focusAlias = hoverAlias ?? selected ?? null
  /** 上一次排版时的**根**（主表别名）：换主表 = 整块重排一次（见下面那段）。 */
  const rootRef = useRef<string | null>(null)
  const dragRef = useRef<{
    kind: 'pan' | 'node'
    alias?: string
    startX: number
    startY: number
    originX: number
    originY: number
    k: number
  } | null>(null)

  const [sizes, setSizes] = useState<Record<string, number>>({})

  /**
   * 内容的**真实**外框（自适应屏幕时用）：位置取排版结果，尺寸**当场量 DOM**。
   *
   * 以前这里是拿 `sizes` 估算的（估不出来就按 160），而且**从 (0,0) 起算**：
   * - `sizes` 还没更新到"卡片被撑高"之后的值时，fit 拿 160 算，内容就被顶偏；
   * - 卡片被手动拖过（`auto: false`）时，真实并集的左上角不在 (0,0)，从 (0,0) 起算会大一圈。
   * 两个毛病都表现为"点过自适应还是不居中"（用户实测）。所以这里改成量真实盒子，并带回 min。
   */
  const liveBounds = useCallback(() => {
    let minX = Number.POSITIVE_INFINITY
    let minY = Number.POSITIVE_INFINITY
    let maxX = Number.NEGATIVE_INFINITY
    let maxY = Number.NEGATIVE_INFINITY
    for (const source of sources) {
      const pos = nodes[source.alias]
      const el = nodeRefs.current.get(source.alias)
      if (!pos || !el) continue
      // 与上面"量高度"同一套口径：屏幕尺寸 ÷ 缩放比 = 画布坐标里的尺寸
      const box = el.getBoundingClientRect()
      const w = (box.width || NODE_W) / view.k
      const h = (box.height || sizes[source.alias] || 160) / view.k
      minX = Math.min(minX, pos.x)
      minY = Math.min(minY, pos.y)
      maxX = Math.max(maxX, pos.x + w)
      maxY = Math.max(maxY, pos.y + h)
    }
    if (!Number.isFinite(minX)) return null
    return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY }
  }, [nodes, sizes, sources, view.k])

  /**
   * 把内容放进视野：取"装得下的最大缩放"，几乎装得下就不缩（保住 1:1 的锐利），然后居中。
   *
   * 为什么不无脑缩到刚好：缩放比一离开 1，文字和 1px 线都要重新光栅化 —— 缩到 0.93 这种
   * 数字，一眼看过去就是"糊了"（用户实测反馈）。留 6% 的余量：差那一点点就保持 1:1，
   * 溢出的一点点由画布的 `overflow: hidden` 吃掉，用户还能自己拖/滚。
   */
  const computeFit = useCallback(
    (host: HTMLElement) => {
      // 量不到尺寸（面板还没展开/隐藏）就别算：按 0 宽算出来的比例会把视野缩到最小
      if (host.clientWidth === 0 || host.clientHeight === 0) return null
      const b = liveBounds()
      if (!b) return null
      const raw = Math.min(
        1,
        (host.clientWidth - FIT_PADDING * 2) / Math.max(1, b.w),
        (host.clientHeight - FIT_PADDING * 2) / Math.max(1, b.h),
      )
      const k = raw > 0.94 ? 1 : snapK(raw)
      /**
       * 把并集的**中心**对到画布的中心：`pan = 画布中心 − 并集中心 × k`。
       *
       * 两点讲究：
       * - 不再套 `max(FIT_PADDING, …)`（那个下限在余量不足时把内容顶死在左上角，实测左边 28、右边 12，
       *   用户："为啥感觉有点偏左下角"）；
       * - 内容比画布大时**允许负值**（上下/左右各溢出一半，而不是贴着左上角、右下空一大片）——
       *   这是用户确认过的取舍：宁可两边各裁一点，也不要"看着像没居中"。
       */
      return {
        k,
        x: snapPx(host.clientWidth / 2 - ((b.minX + b.maxX) / 2) * k),
        y: snapPx(host.clientHeight / 2 - ((b.minY + b.maxY) / 2) * k),
      }
    },
    [liveBounds],
  )

  /** 写回视野：值完全一样就**不**触发渲染（自适应每次量完都会算一遍，别抖）。 */
  const applyView = useCallback(
    (next: { x: number; y: number; k: number }) => {
      setView((v) => (v.x === next.x && v.y === next.y && v.k === next.k ? v : next))
    },
    [setView],
  )

  /** 自适应：把内容放进视野，并且**交回自动**（以后再变还跟着变）。 */
  const fit = useCallback(() => {
    const host = hostRef.current
    if (!host) return
    const next = computeFit(host)
    if (!next) return
    autoViewRef.current = true
    applyView(next)
  }, [applyView, autoViewRef, computeFit])

  /**
   * 量 + 排：先量每张卡片的高度，尺寸稳定后**自动布局**（主表在左、其余在右列纵向排）。
   * 用户拖过的节点（`auto: false`）不再被覆盖。
   */
  useLayoutEffect(() => {
    const next: Record<string, number> = {}
    let changed = false
    for (const source of sources) {
      const el = nodeRefs.current.get(source.alias)
      // 高度要按**画布坐标**量（把缩放比除回去）：`zoom` 是布局期缩放，量到的屏幕高度是带着
      // 比例的，直接拿去排版的话，放大一次节点之间的间距就全变了。
      const h = el ? Math.round(el.getBoundingClientRect().height / view.k) : 0
      next[source.alias] = h
      /**
       * ±2px 的抖动**不算变化**（迟滞）。
       *
       * 缩放比不是整数时，`rect.height` 会被舍入到设备像素，÷ k 再四舍五入可能 401/402 来回跳：
       * 那样每一帧都"尺寸变了 → setSizes → return"，**下面排版和自适应那两段永远跑不到**
       * （表现就是"内容明明变了，自适应却一直不动"）。差 1-2px 对排版和自适应都没有意义。
       */
      const cur = sizes[source.alias]
      if (cur === undefined || Math.abs(cur - h) > 2) changed = true
    }
    if (changed) {
      setSizes(next)
      return // 尺寸变了：下一轮再用新尺寸排版，避免同一帧里读到旧高度
    }

    const heights = sources.map((s) => sizes[s.alias] || 160)
    /**
     * 列 = 星形的两层：主表在第 0 列，其余每一份来源都在第 1 列。
     */
    const column = new Map<string, number>()
    if (plan.root) column.set(plan.root.alias, 0)
    for (const planned of plan.order) column.set(planned.source.alias, planned.depth)

    /**
     * **主表换过 → 整块重排一次**。
     *
     * 用户报的："切换主表后……没有重新排列，看起来很混乱" —— 左边那张已经不是主表、线却还
     * 往回勾着。星形只有两列（主表第 0 列、其余第 1 列），"谁在左"完全由主表决定，所以换主表
     * 就该按新的两列重新摆一次（纵向保持来源顺序）。
     *
     * 只认**换主表**这一件事（`rootRef` 记住上一次的根）：平时仍然是"已经有位置的卡片就不挪"
     * ——用户自己拖过位置之后，加一份来源、展开字段列表都不该把它搬回去。
     */
    const rootAlias = plan.root?.alias ?? null
    const rootSwapped = rootRef.current !== null && rootRef.current !== rootAlias
    rootRef.current = rootAlias

    const laid: Record<string, NodePos> = {}
    const colY = new Map<number, number>()
    let moved = rootSwapped
    sources.forEach((source, i) => {
      const current = rootSwapped ? undefined : nodes[source.alias]
      /**
       * **已经有位置的卡片就不再挪**（不管它当初是自动排的还是用户拖的）：自动排版只负责
       * "给还没有位置的卡片找个地方"——按它在星形里的列排，并避开同一列已有的卡片。
       */
      if (current) {
        laid[source.alias] = current
        const col = Math.round(current.x / (NODE_W + NODE_COL_GAP))
        const bottom = current.y + (heights[i] || 160) + NODE_ROW_GAP
        colY.set(col, Math.max(colY.get(col) ?? 0, bottom))
        return
      }
      const col = column.get(source.alias) ?? 1
      const pos: NodePos = {
        x: col * (NODE_W + NODE_COL_GAP),
        y: colY.get(col) ?? 0,
        auto: true,
      }
      colY.set(col, pos.y + (heights[i] || 160) + NODE_ROW_GAP)
      moved = true
      laid[source.alias] = pos
    })
    if (moved || Object.keys(laid).length !== Object.keys(nodes).length) setNodes(laid)
    // 首帧 offsetHeight 都是 0：再排几次，直到量到真实高度
    if (heights.some((h) => h === 0) && measuring < 4) {
      setMeasuring((n) => n + 1)
      return
    }
    /**
     * 排好了、尺寸也有了 → 自适应视野（居中；避免卡片压到右上角的缩放按钮）。
     *
     * **每次内容或容器尺寸变化都算一遍**（不是只在挂载时算一次）：用户实测——点开卡片里
     * 「＋ N 个字段」把卡片撑高之后，视野还停在旧尺寸算出来的位置，卡片下半截被画布边缘切掉。
     * 条件里不再要求"至少两个来源"：一个来源也画一张卡片，也要放正。
     */
    if (autoViewRef.current && hostSize.w > 0) {
      const host = hostRef.current
      const next = host ? computeFit(host) : null
      if (next) applyView(next)
    }
  }, [
    applyView,
    autoViewRef,
    boxTick,
    computeFit,
    hostSize.h,
    hostSize.w,
    measuring,
    nodes,
    plan,
    setNodes,
    sizes,
    sources,
    view.k,
  ])

  /**
   * 容器尺寸变了也要重排一次：拖中间那条分割条、缩放窗口、收起预览区都会改画布大小。
   *
   * 原来只在挂载时量一次，所以"画布变小 / 卡片变高"之后内容就跑到视野外了（用户截图里
   * 卡片被下边缘切断就是这个）。
   */
  useEffect(() => {
    const host = hostRef.current
    if (!host || typeof ResizeObserver === 'undefined') return
    const sync = () => setHostSize({ w: host.clientWidth, h: host.clientHeight })
    sync()
    const ro = new ResizeObserver(sync)
    ro.observe(host)
    return () => ro.disconnect()
  }, [])

  /**
   * 每次渲染顺手比一次容器尺寸。
   *
   * 主力是上面那个 ResizeObserver，但它有一条必须兜住的路：**拖中间那条分割条**会改画布高度，
   * 而 RO 的回调要等一个渲染帧——在没有渲染帧的宿主里就等不到（无头探针里 RO 的投递
   * **时有时无**：同一台机器两次运行，一次一个回调都没有，一次正常报出来）。
   * 这里读一次 `clientWidth/Height`：值没变就返回原对象，不会多渲染一轮。
   */
  // 这里**故意不带依赖**：就是每次渲染都比一次。值没变时返回的是同一个对象，React 会原样跳过，
  // 不会形成"无限更新链"（那正是这条规则担心的事）。
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return
    const w = host.clientWidth
    const h = host.clientHeight
    setHostSize((cur) => (cur.w === w && cur.h === h ? cur : { w, h }))
  })

  /**
   * 卡片盒子自己变了（展开/收起字段列表）→ 记一笔，触发重排 + 重算视野。
   *
   * 依赖里那个 `nodeCount` 是必须的：卡片 DOM 是**自动布局算完位置之后**才画出来的
   * （第一帧 `nodes` 还是空的，一个节点都没有），只依赖 `sources` 的话这个副作用会在一张卡片
   * 都还没有的时候跑掉，之后就再也不重新观察了——等于没盯着。
   */
  const nodeCount = Object.keys(nodes).length
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setBoxTick((n) => n + 1))
    for (const el of nodeRefs.current.values()) ro.observe(el)
    return () => ro.disconnect()
  }, [nodeCount, sources])

  /** 以某个屏幕点为锚缩放（滚轮 / 按钮共用）。 */
  const zoomAt = useCallback(
    (factor: number, px: number, py: number) => {
      // 自己缩过 = 视野归他（之后尺寸变化不再自动挪走他看的那一屏）
      autoViewRef.current = false
      setView((v) => {
        const k = snapK(v.k * factor)
        const ratio = k / v.k
        return {
          k,
          x: snapPx(px - (px - v.x) * ratio),
          y: snapPx(py - (py - v.y) * ratio),
        }
      })
    },
    [autoViewRef, setView],
  )

  const zoomCenter = (factor: number) => {
    const host = hostRef.current
    if (!host) return
    zoomAt(factor, host.clientWidth / 2, host.clientHeight / 2)
  }

  /* ── 拖动：空白处 = 平移画布；卡片头 = 挪这个节点 ── */

  /**
   * 拖动中整窗**禁选文字 + 锁成抓手**（与拖动条共用 `lib/splitterDrag.ts` 那一套）。
   *
   * 不锁的话：按住卡片头拖到边界后继续拖，默认行为会去**选中底下的文字**（标题、字段名），
   * 松手后满屏蓝底——用户实测反馈。锁是加在 `body` 上的：内联 cursor 盖不住子元素。
   */
  const startPan = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement
    // 卡片/胶囊/按钮上的拖动交给它们自己
    if (target.closest('.jcanvas__node, .cjoin__pill, button, input, select')) return
    autoViewRef.current = false
    lockDrag('canvas')
    // 合成事件（探针 / 测试）没有真实指针，`setPointerCapture` 会抛：抓到就当没这回事
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId)
    } catch {
      /* 没有真实指针：忽略 */
    }
    dragRef.current = {
      kind: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      originX: view.x,
      originY: view.y,
      k: view.k,
    }
  }

  const startNodeDrag = (e: React.PointerEvent, alias: string) => {
    if (e.button !== 0) return
    e.stopPropagation()
    const pos = nodes[alias]
    if (!pos) return
    lockDrag('canvas')
    try {
      // 同上：合成事件没有真实指针
      ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
    } catch {
      /* 没有真实指针：忽略 */
    }
    dragRef.current = {
      kind: 'node',
      alias,
      startX: e.clientX,
      startY: e.clientY,
      originX: pos.x,
      originY: pos.y,
      k: view.k,
    }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current
    if (!drag) return
    const dx = e.clientX - drag.startX
    const dy = e.clientY - drag.startY
    if (drag.kind === 'pan') {
      setView((v) => ({
        ...v,
        x: snapPx(drag.originX + dx),
        y: snapPx(drag.originY + dy),
      }))
      return
    }
    if (drag.alias) {
      // 手挪过卡片 = 视野归他
      autoViewRef.current = false
      setNodes((prev) => ({
        ...prev,
        [drag.alias as string]: {
          x: snapPx(drag.originX + dx / drag.k),
          y: snapPx(drag.originY + dy / drag.k),
          auto: false,
        },
      }))
    }
  }

  const endDrag = () => {
    dragRef.current = null
    unlockDrag()
  }

  /**
   * 松手的兜底：在**窗口**上再听一次 `pointerup` / `pointercancel`。
   *
   * 画布自己那个 `onPointerUp` 只在"松手时指针还在画布上"才会响；从卡片上按下把鼠标甩到
   * 画布外面（或窗口外）再松开时，`is-dragging-canvas`（整窗禁选文字 + grabbing 光标）
   * 就会一直挂着。拖动期间本来就有指针捕获，正常路径走的是同一个 `endDrag`，重复调用没有副作用。
   */
  useEffect(() => {
    const onUp = () => {
      if (!dragRef.current && !document.body.classList.contains('is-dragging-canvas')) return
      dragRef.current = null
      unlockDrag()
    }
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [])

  /**
   * 滚轮 = 以光标为锚缩放画布，两件事必须写对：
   *
   * 1. **卡片里能滚的地方（字段列表、弹出层、输入框）滚它们自己的** —— 用 React 的 `onWheel`
   *    统一处理会把事件一起吃进来：在字段搜索里滚动会变成放大画布（用户实测："搜索字段滚动
   *    会触发缩放"）。这里按事件源头分流；
   * 2. **幅度要细**：原来每个事件固定 12%，鼠标滚一格就跳一大截。现在按 `deltaY` 走并夹上限
   *    （鼠标一格 ≈ 8%，触控板一次 ≈ 0.5%，跟手）；
   * 3. 原生监听 + `passive: false`：要 `preventDefault` 才能挡住触控板捏合去缩放**整个页面**
   *    （React 的 onWheel 是 passive 的，在那儿 preventDefault 无效）。
   */
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const onWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null
      // 卡片/胶囊/输入框/**展开的提示框**上的滚动交给它们自己
      // （字段列表与提示框超过 160px 之后都要能滚，用户："在这个弹窗里支持滚轮滚动吧，
      //   现在会直接触发整个的缩放"）
      if (
        target?.closest(
          '.jcanvas__node, .cjoin__pill, .jcanvas__alert, .jcanvas__alert-tip, input, textarea, select',
        )
      )
        return
      e.preventDefault()
      const rect = host.getBoundingClientRect()
      zoomAt(zoomFactor(e), e.clientX - rect.left, e.clientY - rect.top)
    }
    host.addEventListener('wheel', onWheel, { passive: false })
    return () => host.removeEventListener('wheel', onWheel)
  }, [zoomAt])

  /* ── 连线：主表键行 → 本表键行，贝塞尔曲线 + 中点胶囊 ── */
  /**
   * 画哪些线：**每份来源一条**（主表 → 它自己那张卡），左表恒为主表——与生成的 SQL 一一对应
   * （`FROM 主表 a LEFT JOIN 本表 b ON a.… = b.…`）。线上那枚胶囊就是这条 JOIN 的条件。
   */
  const makeEdge = useCallback(
    (fromAlias: string, toAlias: string, child: JoinPanelSource, join: JoinSpec) => {
      const fromPos = nodes[fromAlias]
      const toPos = nodes[toAlias]
      if (!fromPos || !toPos) return null
      const from = { x: fromPos.x + NODE_W, y: fromPos.y + KEY_ANCHOR_Y }
      const to = { x: toPos.x, y: toPos.y + KEY_ANCHOR_Y }
      const dx = Math.max(56, Math.abs(to.x - from.x) * 0.45)
      const path = `M ${from.x} ${from.y} C ${from.x + dx} ${from.y}, ${to.x - dx} ${to.y}, ${to.x} ${to.y}`
      // 三次贝塞尔 t=0.5
      const mid = {
        x: (from.x + 3 * (from.x + dx) + 3 * (to.x - dx) + to.x) / 8,
        y: (from.y + 3 * from.y + 3 * to.y + to.y) / 8,
      }
      return {
        fromAlias,
        toAlias,
        source: child,
        join,
        path,
        mid,
        color: TYPE_COLOR[join.type],
      }
    },
    [nodes],
  )

  /**
   * 连线（路径 + 胶囊锚点）只在**真正相关的东西**变化时重算。
   *
   * 拖动视野（平移/缩放）每帧都会重渲染这一个组件，而连线只取决于卡片位置、关联形状与聚焦：
   * 原来这里每次渲染都重算一遍贝塞尔与中点（还给每枚胶囊造了新对象，把胶囊的 `memo` 一起废掉）。
   */
  const edges = useMemo(
    () =>
      plan.order.flatMap((planned) => {
        if (!plan.root) return []
        const edge = makeEdge(plan.root.alias, planned.source.alias, planned.source, planned.join)
        if (!edge) return []
        // 聚焦联动：与聚焦的那张卡 / 那条线无关的线淡出去（不是换颜色——颜色已经给了"连接方式"）
        const dim =
          focusAlias !== null && edge.fromAlias !== focusAlias && edge.toAlias !== focusAlias
        return [{ ...edge, dim }]
      }),
    [makeEdge, plan, focusAlias],
  )

  /**
   * 每张卡上要写「列 ⟷ 对端表」的行：只有**真的参与关联的键**才写。
   *
   * 原来是渲染时对每张卡 `.filter()` 一遍：平移视野每帧都重算，而且每次都造新数组
   * （`SourceCard` 拿到的 `keyLinks` 引用一直变）。键与链接都不变时结论一样，按表缓存。
   */
  const keyLinksOf = useMemo(() => {
    const out = new Map<string, Array<{ column: string; other: string; otherColumn: string }>>()
    for (const source of sources) {
      const alias = source.alias
      const own = keys[alias] ?? []
      out.set(
        alias,
        (keyLinks[alias] ?? []).filter((l) => own.includes(l.column)),
      )
    }
    return out
  }, [sources, keys, keyLinks])

  /** 一条关联读成话：`会员ID = 会员ID`（左列来自主表、右列是本表）。 */
  const conditionText = (join: JoinSpec) => conditionsText(join.conditions)

  /** 点阵间距（整数像素）：随缩放走，但只取整数值。 */
  const dots = Math.max(12, Math.round(24 * view.k))

  /**
   * 点**空白处** = 取消选中（用户："我希望点击画布空白处，能够取消选择"）。
   *
   * 与卡片同一个规矩：得是"点一下"才算 —— 拖画布（平移视野）不该顺手把选中丢掉，
   * 所以按下时先记位置，松手时位移 ≤4px 才清。
   * 卡片、连线胶囊、展开的条件弹层、右上角那几枚按钮都不算空白。
   */
  const blankPressRef = useRef<{ x: number; y: number } | null>(null)
  /** 左上角那枚警告牌展开着吗（hover / 聚焦 / 点一下都算）。 */
  const [alertOpen, setAlertOpen] = useState(false)
  /**
   * 读屏要读到的东西 = 那几块提示里的**全部文字**（结论 + 组名 + 每条明细）。
   * 屏幕上只摆结论与明细，不重复念一遍。
   */
  const ordered = orderedNotices(notices)
  const alertLabel = ordered
    .map((n) =>
      [n.title, ...(n.lines ?? []), ...(n.groups ?? []).flatMap((g) => [g.label, ...g.items])]
        .filter(Boolean)
        .join('：'),
    )
    .join('；')
  /**
   * 展开着的提示：**点任何别处都收起**（用户："希望如果点了任何一个地方，都会关闭这个，现在比如
   * 我点击了卡片，或者新建筛选这些，有操作的，不会关闭这个"）。
   *
   * 挂在 window 的**捕获期**：卡片选中、动作按钮、画布空白……不论谁处理这次点击，都先收起来。
   * 那枚图标自己（要能再点一下关掉）和提示框里面（要能滚、能选字）除外。
   */
  useEffect(() => {
    if (!alertOpen) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null
      if (t?.closest('.jcanvas__alert, .jcanvas__alert-tip')) return
      setAlertOpen(false)
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [alertOpen])
  /**
   * 收起时那枚牌子上**没有底**（只有 amber 的 `circle-alert` 符号），hover 才出现底与文字；
   * 长短由内容自己决定：框是 `inline-flex` + 绝对定位（shrink-to-fit），文字是普通 flex 子项
   * （`width: max-content`，上限按画布宽度收）。**不用 JS 量宽度** —— 之前那版把文字做成
   * 绝对定位再量尺寸，`max-content` 被 22px 宽的父级算成"可用宽度为负"，量出来的框只有 40px，
   * 把文字自己裁掉了（用户截图："这个提示会被方块遮住"）。
   */
  const ALERT_GAP = 6

  // 展开的提示框自己也是"能点的东西"（要能拖滚动条、滚轮翻内容），所以它也算非空白
  const isBlank = (target: EventTarget | null) =>
    !(target as HTMLElement | null)?.closest(
      '.jcanvas__node, .cjoin__pill, .sel, .jcanvas__zoom, .jcanvas__alert, .jcanvas__alert-tip, button',
    )

  return (
    <div
      className="jcanvas"
      ref={hostRef}
      onPointerDown={(e) => {
        startPan(e)
        blankPressRef.current = isBlank(e.target) ? { x: e.clientX, y: e.clientY } : null
      }}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => {
        endDrag()
        const from = blankPressRef.current
        blankPressRef.current = null
        if (!from || !onSelectTable) return
        if (Math.abs(e.clientX - from.x) + Math.abs(e.clientY - from.y) > 4) return
        onSelectTable(null)
      }}
      onPointerCancel={endDrag}
      style={{
        // 点阵的间距取整数像素：缩放后 24k 往往是个小数，非整数间距会让每个点都被
        // 摊在两个像素上，整片背景看着像蒙了层灰（"怎么模糊了"的一半来自这里）。
        backgroundSize: `${dots}px ${dots}px`,
        backgroundPosition: `${view.x}px ${view.y}px`,
      }}
    >
      <div className="jcanvas__pan" style={{ transform: `translate(${view.x}px, ${view.y}px)` }}>
        <div className="jcanvas__layer" style={{ zoom: view.k }}>
          <svg className="jcanvas__edges" aria-hidden="true">
            {edges.map(
              (edge) =>
                edge && (
                  <path
                    key={`${edge.fromAlias}-${edge.toAlias}`}
                    d={edge.path}
                    fill="none"
                    stroke={edge.color}
                    strokeWidth={1.5}
                    strokeOpacity={edge.dim ? 0.2 : 1}
                    strokeLinecap="round"
                  />
                ),
            )}
          </svg>

          {sources.map((source, i) => {
            const pos = nodes[source.alias]
            if (!pos) return null
            return (
              <div
                key={source.alias}
                className={`jcanvas__node${
                  activeAlias === source.alias ? ' jcanvas__node--active' : ''
                }`}
                style={{ left: pos.x, top: pos.y, width: NODE_W }}
                // 卡片里**任何**一次指针按下（点勾、点开字段列表、改表名、拖动整张卡）都算"在操作它"；
                // 键盘走进去（Tab 到里面某个控件）也算
                onPointerDownCapture={() => setActiveAlias(source.alias)}
                onFocusCapture={() => setActiveAlias(source.alias)}
                onPointerEnter={() => setHoverAlias(source.alias)}
                onPointerLeave={() => setHoverAlias(null)}
                ref={(el) => {
                  if (el) nodeRefs.current.set(source.alias, el)
                  else nodeRefs.current.delete(source.alias)
                }}
              >
                <SourceCard
                  source={source}
                  keys={keys[source.alias] ?? []}
                  keyLinks={keyLinksOf.get(source.alias) ?? EMPTY_KEY_LINKS}
                  // 主表那枚徽章也带上它的表别名（用户："主表只显示一个主表，改成主表A"）：
                  // 字母与 SQL 里 `FROM "表名" a` 那个别名一致，和旁边「表别名 b」是同一套写法。
                  // 表别名只在**多份来源**时才有意义（用户："这个时候显示单主表即可，多个才显示别名"）
                  badge={
                    singleTable
                      ? '主表'
                      : i === 0
                        ? `主表 ${aliasOf.get(source.alias) ?? tableAlias(0)}`
                        : `表别名 ${aliasOf.get(source.alias) ?? tableAlias(i)}`
                  }
                  /* 「表别名 b」静止是灰徽章，hover 才变成蓝底蓝字（那就是"点一下换主表"的提示） */
                  badgeTitle={
                    singleTable
                      ? '主表：这份数据集就是产物的来源（SQL 里的 FROM）'
                      : i === 0
                        ? `主表：关联以它为基准（SQL 里的表别名 ${aliasOf.get(source.alias) ?? tableAlias(0)}）`
                        : `表别名 ${aliasOf.get(source.alias) ?? tableAlias(i)}（SQL 里就是这个名字）· 点一下设为主表`
                  }
                  primary={i === 0}
                  // 这枚链接图标说的是"这条线**配好了**没有"：配了条件是蓝的，还没配是灰的。
                  // 它也是**关联的唯一入口**（用户："点击关联关系那个icon，就是那个link icon，
                  // 打开那个关联关系的弹窗，而不是点击卡片"）—— 点卡片是"选中"。
                  selected={selected === source.alias}
                  onSelect={onSelectTable ? () => onSelectTable(source.alias) : undefined}
                  // 点徽章换个主表（只有非主表那张才有这个动作；主表自己再点没有意义）
                  onMakePrimary={
                    i > 0 && onMakePrimary ? () => onMakePrimary(source.alias) : undefined
                  }
                  onAliasRename={
                    onAliasRename ? (next: string) => onAliasRename(source.alias, next) : undefined
                  }
                  onVersionChange={
                    onVersionChange ? (v: string) => onVersionChange(source.alias, v) : undefined
                  }
                  // 字段列表里的 tick 与就地改名：把**这张卡是哪份来源**一起传回去
                  onFieldToggle={
                    onFieldToggle
                      ? (column: string, visible: boolean) =>
                          onFieldToggle(source.alias, column, visible)
                      : undefined
                  }
                  onFieldRename={
                    onFieldRename
                      ? (column: string, next: string) => onFieldRename(source.alias, column, next)
                      : undefined
                  }
                  // 每张卡都能删（主表也一样）：删了之后主表自动落到剩下的第一张
                  onRemove={onRemoveSource ? () => onRemoveSource(source.alias) : undefined}
                  onDragStart={(e) => startNodeDrag(e, source.alias)}
                  // 展开/收起字段列表会改卡片高度：**当场**告诉画布重排一次。
                  // 不只靠 ResizeObserver：RO 要等渲染帧（探针里时有时无），而"用户点了什么"
                  // 本来就是确定的事件，不必等观察器来告诉我们。
                  onBoxChange={() => setBoxTick((n) => n + 1)}
                />
              </div>
            )
          })}

          {edges.map(
            (edge) =>
              edge && (
                <JoinPill
                  key={`pill-${edge.toAlias}`}
                  parent={edge.fromAlias}
                  child={edge.toAlias}
                  typeLabel={JOIN_TYPES[edge.join.type].label}
                  summary={conditionText(edge.join)}
                  left={edge.mid}
                  color={edge.color}
                  dim={edge.dim}
                  onEdit={onEditTable ? () => onEditTable(edge.toAlias) : undefined}
                  onHover={(on) => setHoverAlias(on ? edge.toAlias : null)}
                />
              ),
          )}
        </div>
      </div>

      {/* 左下角那枚小警告牌：这一屏有"跑不顺"的事时才出现。
          **收起时就是一枚带底的方块**（用户："一开始的底加回去吧"）；
          **点一下才展开**右侧那块白底的文字（用户："是 hover 显示的，改成点击展开具体提示"）——
          触摸屏上没有 hover，鼠标扫过时也不该自己弹出来。 */}
      {ordered.length > 0 && (
        <>
          <button
            type="button"
            className="jcanvas__alert"
            aria-label={alertLabel}
            aria-expanded={alertOpen}
            title={alertOpen ? '收起' : '展开'}
            onClick={() => setAlertOpen((v) => !v)}
          >
            <CircleAlert size={13} aria-hidden="true" />
          </button>
          {/* 展开的文字：挂在**画布这一格**上（不是那枚 22px 的方块里）—— 这样 `width: max-content`
              才有正确的可用宽度（塞进 22px 的父级里会算成负数，文字被挤成一小条，用户截图报过）。
              高度自适应，最多 160px（超了自己滚，见 `.jcanvas__alert-tip`）。 */}
          {alertOpen && (
            <div
              className="jcanvas__alert-tip"
              role="status"
              style={{
                maxWidth: Math.max(140, Math.min(320, hostSize.w - 22 - ALERT_GAP - 16)),
              }}
            >
              {ordered.map((n, i) => (
                <div className="jcanvas__alert-fact" key={`${i}-${n.title}`}>
                  {/* 一条事实 = **结论一行**（计数在最前，600 字重） */}
                  <p className="jcanvas__alert-title">{n.title}</p>
                  {/* 压缩写法：一行一张表（`表名：列、列等 N 个`），**不再铺全量列名** */}
                  {n.lines?.map((ln) => (
                    <p className="jcanvas__alert-table" key={ln} title={ln}>
                      {ln}
                    </p>
                  ))}
                  {n.groups?.map((g, gi) => (
                    <div className="jcanvas__alert-group" key={`${gi}-${g.label}`}>
                      {/* 组名（来源表）只写一次，不跟着每条明细重复；**多组时**才带上这组几条
                          （只有一组时组数 = 结论里的总数，再写一遍是重复） */}
                      {g.label && (
                        <p className="jcanvas__alert-group-label">
                          {n.groups && n.groups.length > 1
                            ? `${g.label} · ${g.items.length}`
                            : g.label}
                        </p>
                      )}
                      {g.items.map((it) => (
                        <p
                          className="jcanvas__alert-item"
                          key={it}
                          title={g.label ? `${g.label}.${it}` : it}
                        >
                          {it}
                        </p>
                      ))}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      <div className="jcanvas__zoom">
        <Button
          type="button"
          variant="tool"
          iconOnly
          aria-label="放大"
          title="放大"
          onClick={() => zoomCenter(1.2)}
        >
          <ZoomIn size={14} />
        </Button>
        <Button
          type="button"
          variant="tool"
          iconOnly
          aria-label="缩小"
          title="缩小"
          onClick={() => zoomCenter(1 / 1.2)}
        >
          <ZoomOut size={14} />
        </Button>
        <Button
          type="button"
          variant="tool"
          iconOnly
          aria-label="自适应屏幕"
          title="自适应屏幕（把全部节点放进视野）"
          onClick={fit}
        >
          <Maximize2 size={14} />
        </Button>
      </div>
    </div>
  )
}

/**
 * 连线中点那枚胶囊：`左连接` / `未设条件` + 条件摘要，**点它 = 配置这条线**。
 *
 * 用户点名的入口："我希望还是回到通过点击连线中间 badge 的方式来设置链接" —— 所以它是一枚按钮
 * （静止灰底、hover 蓝底蓝字那一档），点它打开这条线的关联配置弹窗（连接方式 + 条件）。
 * 卡片上那枚图标不再承担这件事，纯展示（数据集自己的符号）。
 *
 * 未设条件时写「未设条件」而不是「设关联」：那是**事实**（"少写文字"那条：状态只说事实，
 * 不写指示），可点这件事由 hover 反馈说明。
 */
