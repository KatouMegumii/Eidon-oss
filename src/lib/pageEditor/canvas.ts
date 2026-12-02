import type { PageNode, PageSettings } from '../pageLayoutApi'
// 只借类型：`import type` 编译期就抹掉了，不会跟 `userGuides → nodes → canvas` 形成运行期环
import type { UserGuide } from './userGuides'

/**
 * 画布的**几何与吸附**：设计稿里那套逻辑的纯函数版。
 *
 * 两套坐标只有一套（像素），模式决定"怎么吸"：
 * - `free`：`gridSize` 步长吸附 + 智能参考线（元素边缘/中心 + 画布边缘/中心），可重叠、有层级；
 * - ~~`grid`~~：网格布局那一套已于 2026-10-10 收掉（只保留自由画布）。
 *
 * 全模块纯函数：画布按它摆位置、拖动按它算吸附、保存前按它定量化，所以好测。
 */

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export const round = (v: number) => Math.round(v)
export const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)

/** 两个矩形是否相交（`gap` > 0 时按"留出这条缝"判，碰撞避让用）。 */
export function intersects(a: Rect, b: Rect, gap = 0): boolean {
  return (
    a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap
  )
}

/** 一组组件的包围盒（多选拖动、对齐、分布都用它）。 */
export function nodeBounds(nodes: Pick<PageNode, 'x' | 'y' | 'w' | 'h'>[]): Rect {
  if (nodes.length === 0) return { x: 0, y: 0, w: 0, h: 0 }
  const x = Math.min(...nodes.map((n) => n.x))
  const y = Math.min(...nodes.map((n) => n.y))
  const r = Math.max(...nodes.map((n) => n.x + n.w))
  const b = Math.max(...nodes.map((n) => n.y + n.h))
  return { x, y, w: r - x, h: b - y }
}

/** free 模式的最小尺寸（设计稿：boundNodes 用 100×48，resize 也用它兜底）。 */
export const MIN_FREE = { w: 100, h: 48 }

/**
 * 「适应页面内容」时画布四周要留的空白（屏幕 px）—— 跟 `.paper-host` 的 padding 对上：
 * 左右各 32（合计 64），上 38 + 下 80（合计 118）。
 *
 * 预览模式里 `.paper-host` 的 padding-top 会收成 19，这里仍按 38 算 —— 只差 19px，
 * 结果会**略保守**（页面稍微小一点点），不值得为它把预览状态引进来。
 */
export const FIT_PAD_X = 64
export const FIT_PAD_Y = 118

/**
 * 把一个画布点放到视口里的**目标屏幕位置**时，平移量该是多少。
 *
 * 视口是**一层变换**，不是滚动容器（J，2026-10-13 重构）：`屏幕位置 = pan + 画布坐标 × 缩放`，
 * 反解就是 `pan = 目标屏幕位置 − 画布坐标 × 缩放`。全模块只有这一条换算 ——
 * 「适应页面内容居中」「缩略图拖动」「光标锚点缩放」都是它的调用者（一处口径）。
 *
 * `pan` 是屏幕 px、**无界**：想拖多远拖多远，没有任何 clamp。
 */
export function panForPoint(target: number, point: number, scale: number): number {
  return target - point * scale
}

/**
 * 把画布上的一个点（画布坐标）挪到**视区中心**时的平移量。
 *
 * 缩略图拖动与「适应页面内容」把整页居中**共用这一条**：把点定在视口中心，
 * 就是 `panForPoint(视口的一半, 点, 缩放)`。
 */
export function panToCenter(point: number, scale: number, viewport: number): number {
  return panForPoint(viewport / 2, point, scale)
}

/**
 * **普通滚轮**的平移夹取（用户 2026-10-13："滚动不要超出视区限制，但是拖动模式可以"）：
 * 拖动是无界的（`pan` 想多远多远），滚轮则要像普通滚动条那样**不许把页面滚出视区**。
 *
 * 每个轴独立：
 * - **内容装得下**（`content ≤ viewport`）→ 该轴**原样不动**（没得滚的滚动条也不会动）；
 * - 装不下 → 允许范围 `[viewport − content, 0]`：页面左缘落在 `0` 与 `viewport − content`
 *   之间时，页面始终盖满视区、两边都不留缝，滚到边界就停。
 *
 * **已经（用拖动）拖出范围时不硬拽回来**：只放行**朝范围方向**的滚动，反方向在这个轴上被吃掉。
 * 否则用户刚把页面甩到很远，第一次滚轮就会把视区猛地拉回边界 —— 那是最扎眼的跳变。
 */
export function clampWheelPan(
  pan: number,
  delta: number,
  content: number,
  viewport: number,
): number {
  if (!(content > viewport)) return pan
  const lo = viewport - content
  const hi = 0
  if (pan < lo) return Math.min(hi, pan + Math.max(0, delta))
  if (pan > hi) return Math.max(lo, pan + Math.min(0, delta))
  return clamp(pan + delta, lo, hi)
}

/**
 * 「适应页面内容」的比例：**宽和高都要装得下**，取小的那个。
 *
 * 原来只按宽度算（设计稿 `updateScale` 就是 `min(1.5, (视口宽 − 64) / 画布宽)`），
 * 窗口一矮，画布下半截就露不出来（用户 2026-10-10：「现在只有宽度完整展示」）。
 * 封顶 1.5 照旧（页面比视口小的时候不放大到夸张）；视口量不到（jsdom）时给 100 的下限，
 * 免得算出 0 或负数。
 */
export function fitScale(
  viewportW: number,
  viewportH: number,
  pageW: number,
  pageH: number,
  max = 1.5,
): number {
  const availW = Math.max(100, viewportW - FIT_PAD_X)
  const availH = Math.max(100, viewportH - FIT_PAD_Y)
  const s = Math.min(availW / pageW, availH / pageH, max)
  return Number.isFinite(s) && s > 0 ? s : 1
}
/** 缩放的上下限（%）：状态栏的滑块 / 档位菜单 / Cmd(Ctrl)+滚轮 共用一份。 */
export const ZOOM_MIN_PCT = 10
export const ZOOM_MAX_PCT = 200

/**
 * 把一个百分比夹进缩放范围。
 *
 * **不取整**：滚轮缩放要的是细粒度（触控板一次轻扫会发几十个事件，每个只该动零点几个百分点），
 * 取整会把小于 1% 的步进直接吃掉 —— 表现是"滚了没反应"。显示那一层自己 `Math.round`。
 */
export function clampZoomPct(pct: number): number {
  if (!Number.isFinite(pct)) return 100
  return Math.min(ZOOM_MAX_PCT, Math.max(ZOOM_MIN_PCT, pct))
}

/** 滚轮缩放灵敏度：屏幕上每滚 1px，缩放比例按 e^(-dy·k) 变。0.0005 ≈ 鼠标一格（100px）动 5%。 */
export const ZOOM_WHEEL_SENSITIVITY = 0.0005
/** 单次滚轮事件最多动 ±8%：防某些设备一次丢一个巨大的 deltaY 直接"干到底"。 */
export const ZOOM_WHEEL_MAX_STEP = 0.08

/**
 * 滚轮 / 触控板的位移**归一成像素**（`deltaMode` 0/1/2 = 像素/行/页）。
 * 缩放与平移两条路共用这一份口径，别各写各的。
 */
export function wheelDeltaPx(delta: number, deltaMode = 0): number {
  if (!Number.isFinite(delta)) return 0
  return deltaMode === 1 ? delta * 16 : deltaMode === 2 ? delta * 400 : delta
}

/**
 * 滚轮一格缩放多少：**按滚动距离比例**（指数），不是"每个事件乘一个固定倍率"。
 *
 * 用户 2026-10-10："滚轮缩放的幅度太大了，怎么一下就干到底了，平滑一点行不" ——
 * 原来每个事件乘 1.1，而触控板一次轻扫会发几十个事件，几下就顶到上限。
 * 现在总缩放只跟**滚过的距离**有关：滚得多缩得多，滚得少只动一点点。
 * `deltaMode` 0/1/2 = 像素/行/页，先归一成像素再算。
 */
export function zoomFactorForWheel(deltaY: number, deltaMode = 0): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return 1
  const f = Math.exp(-wheelDeltaPx(deltaY, deltaMode) * ZOOM_WHEEL_SENSITIVITY)
  return Math.min(1 + ZOOM_WHEEL_MAX_STEP, Math.max(1 - ZOOM_WHEEL_MAX_STEP, f))
}

/**
 * 网格在屏幕上的**疏密**：画布空间的步长 × 缩放 = 屏幕上的间距。
 *
 * 缩得太小的时候（间距掉到 `minScreen` px 以下）跟设计工具一样**按 2 的幂往上翻**
 * （只画每 2/4/8 条），这样任何缩放下都看得见、也不会糊成一片灰。
 * 翻倍只会**跳过**一些线，画出来的位置仍然是真网格线的子集 —— 吸附口径不受影响。
 *
 * 用户 2026-10-10："步长设置大了，页面缩小了也看不到了" —— 根因是描边（点半径 / 线宽）
 * 是画布像素，缩下去就成了亚像素；这条只管间距，描边由 `gridStrokeForZoom` 给。
 */
export function gridStepForZoom(
  step: number,
  scale: number,
  minScreen = 4,
): { step: number; factor: number } {
  if (!Number.isFinite(step) || step <= 0) return { step, factor: 1 }
  if (!Number.isFinite(scale) || scale <= 0) return { step, factor: 1 }
  let factor = 1
  while (step * factor * scale < minScreen && factor < 4096) factor *= 2
  return { step: step * factor, factor }
}

/**
 * 网格的**描边**：无论画布缩到多小，线宽 / 点半径都要在屏幕上保持约 `screenPx`。
 *
 * 网格层画在 `transform: scale(scale)` 的里面，所以 1 画布像素在屏幕上只有 `scale` 像素 ——
 * 缩到 25% 时 1px 的线、0.8px 的点都成了亚像素，直接看不见（用户 2026-10-10：
 * "这俩为啥不是矢量的？……能一劳永逸修复吗？"）。除以 `scale` 就还原成屏幕空间的粗细。
 */
export function gridStrokeForZoom(scale: number, screenPx = 1): number {
  if (!Number.isFinite(scale) || scale <= 0) return screenPx
  return screenPx / scale
}

/**
 * 拖动把手时的最小尺寸。
 *
 * 2026-10-10：**网格布局那一套已经收掉**（用户："不要分什么自由画布网格画布了，就保留自由画布……
 * 精简整个逻辑"），所以这里不再分模式 —— 全仓只剩自由画布一种坐标。
 */
export function minSize(): { w: number; h: number } {
  return MIN_FREE
}

/** 把一枚组件夹进画布（设计稿 `boundNodes` 的单枚版）。 */
export function boundNode(page: PageSettings, n: PageNode): PageNode {
  const minW = Math.min(MIN_FREE.w, page.width)
  const minH = Math.min(MIN_FREE.h, page.height)
  const w = clamp(n.w, minW, page.width)
  const h = clamp(n.h, minH, page.height)
  return {
    ...n,
    w: round(w),
    h: round(h),
    x: round(clamp(n.x, 0, page.width - w)),
    y: round(clamp(n.y, 0, page.height - h)),
  }
}

/**
 * **可用范围**（内容安全区）= 画布去掉四边页边距之后的那块（用户 2026-10-14）。
 *
 * 它是**软引导**：不影响放置（拖到附近会吸附过去，但不阻挡），只用于
 * ① 在画布上画出来、② 网格从那开始铺、③ 当吸附参考。
 *
 * 退化兜底：两边边距之和 ≥ 画布尺寸时可用范围会变成 0 或负数 —— 这时**退回整块画布**，
 * 而不是画一个负尺寸的框 / 让网格消失（边距是用户随手能拉到 240 的）。
 */
export function usableArea(page: PageSettings): Rect {
  const x = clamp(page.marginLeft, 0, page.width)
  const y = clamp(page.marginTop, 0, page.height)
  const w = Math.max(0, page.width - x - Math.max(0, page.marginRight))
  const h = Math.max(0, page.height - y - Math.max(0, page.marginBottom))
  if (w <= 0 || h <= 0) return { x: 0, y: 0, w: page.width, h: page.height }
  return { x, y, w, h }
}

/**
 * 可用范围的**虚线边**：只给边距非零的那几条。
 *
 * 用户 2026-10-14："现在是四边都是 0 才不显示虚线，应该是只显示不为 0 的那个虚线，
 * 为 0 的就不用再显示虚线了" —— 边距为 0 时那条边与画布边**重合**，画出来只是噪声。
 *
 * 退化时（`usableArea` 已退回整块画布）一条都不给：那时这些线全落在画布边上。
 */
export function marginEdges(page: PageSettings): {
  top: boolean
  right: boolean
  bottom: boolean
  left: boolean
} {
  const u = usableArea(page)
  const whole = u.x === 0 && u.y === 0 && u.w === page.width && u.h === page.height
  return {
    top: !whole && page.marginTop > 0,
    right: !whole && page.marginRight > 0,
    bottom: !whole && page.marginBottom > 0,
    left: !whole && page.marginLeft > 0,
  }
}

/** 整页夹一遍（读回来 / 改画布尺寸后调用）。 */
export function boundNodes(page: PageSettings, nodes: PageNode[]): PageNode[] {
  return nodes.map((n) => boundNode(page, n))
}

/** free 模式：找一个不跟已有组件重叠的落点（新组件 / 模板插入用）。 */
export function chooseFreePosition(
  page: PageSettings,
  nodes: PageNode[],
  w: number,
  h: number,
): { x: number; y: number } {
  // 四边独立（迁移 040）：左上起、右下界各用自己那一边 —— 边距不对称时也算得对。
  // 老数据没有那四格时读回来会回落到单值 `margin`（见 `pageLayoutApi`），所以这里不用兜底。
  const left = page.marginLeft
  const top = page.marginTop
  let y = top
  while (y < 10_000) {
    for (
      let x = left;
      x + w <= page.width - page.marginRight + 0.1;
      x += Math.max(32, round((w + 16) / 8) * 8)
    ) {
      const probe = { x, y, w, h }
      if (!nodes.some((o) => !o.hidden && intersects(probe, o, 12))) return { x, y }
    }
    y += page.rowHeight + page.gutter
  }
  return { x: left, y: page.height }
}

export interface GuideHit {
  vRef: number | null
  hRef: number | null
  dx: number
  dy: number
}

/**
 * 智能参考线（设计稿 `guideSnap`）：把被拖选框的**左/中/右**与**上/中/下**分别对到
 * 其它组件的同三条线、**用户参考线**、以及画布的 0 / 中线 / 宽高上；
 * 阈值按屏幕像素给（`5 / scale`）。
 *
 * 用户参考线（`userGuides`）2026-10-13 起是**吸附目标**（用户："参考线要有参考线实际的作用，
 * 默认组件吸附参考线"）：只把自己的那条坐标推进候选线里，命中后跟组件边缘一样贴住 ——
 * 视觉反馈也是同一条 `.guide` 对齐线，不另做一套。默认开启（没有额外开关，
 * 由 `page.guides`「智能参考线」那枚既有开关统管，见 `snapMoveDelta`）。
 */
export function guideSnap(
  page: PageSettings,
  bounds: Rect,
  dx: number,
  dy: number,
  excluded: string[],
  nodes: PageNode[],
  scale: number,
  userGuides: UserGuide[] = [],
): GuideHit {
  const threshold = 5 / Math.max(scale, 0.05)
  let bestX = threshold
  let bestY = threshold
  let vRef: number | null = null
  let hRef: number | null = null
  const movingX = [bounds.x + dx, bounds.x + dx + bounds.w / 2, bounds.x + dx + bounds.w]
  const movingY = [bounds.y + dy, bounds.y + dy + bounds.h / 2, bounds.y + dy + bounds.h]
  const refXs = [0, page.width / 2, page.width]
  const refYs = [0, page.height / 2, page.height]
  /**
   * **页边距那四条边也是吸附目标**（用户 2026-10-14 选了"软引导 + 吸附"）：
   * 拖到可用范围附近会吸过去，但**不阻挡**放置 —— 与 Figma 布局网格 / InDesign 同一口径。
   * 边距为 0 的那条边跟画布边重合，重复推一次无害（参考线命中只取最近的一条）。
   */
  refXs.push(page.marginLeft, page.width - page.marginRight)
  refYs.push(page.marginTop, page.height - page.marginBottom)
  for (const n of nodes) {
    if (excluded.includes(n.id) || n.hidden) continue
    refXs.push(n.x, n.x + n.w / 2, n.x + n.w)
    refYs.push(n.y, n.y + n.h / 2, n.y + n.h)
  }
  // 用户参考线：一条纵线只提供 x，一条横线只提供 y
  for (const g of userGuides) {
    if (g.axis === 'v') refXs.push(g.pos)
    else refYs.push(g.pos)
  }
  for (const ref of refXs) {
    for (const m of movingX) {
      if (Math.abs(ref - m) < bestX) {
        bestX = Math.abs(ref - m)
        vRef = ref
      }
    }
  }
  for (const ref of refYs) {
    for (const m of movingY) {
      if (Math.abs(ref - m) < bestY) {
        bestY = Math.abs(ref - m)
        hRef = ref
      }
    }
  }
  // 命中后把位移补成"正好贴住"：找最贴的那条探针线
  const snapDelta = (moving: number[], ref: number | null) => {
    if (ref == null) return 0
    let best = 0
    let bestDist = Infinity
    for (const m of moving) {
      const d = ref - m
      if (Math.abs(d) < bestDist) {
        bestDist = Math.abs(d)
        best = d
      }
    }
    return best
  }
  return { vRef, hRef, dx: dx + snapDelta(movingX, vRef), dy: dy + snapDelta(movingY, hRef) }
}

/**
 * 网格候选与参考线候选**二选一**（用户 2026-10-13："吸附网格和这个不冲突啊"）。
 *
 * 两个候选都按**原始（未吸附）**的位置量距离：`|candidate − raw|`，**近者胜**；
 * **平手时参考线胜**（用户参考线是显式意图，优先于隐式的网格线）。
 *
 * 这是把上一轮的"先量化、再把量化结果拉向参考线"整个换掉 —— 那样网格线永远在量化位置
 * 附近，参考线几乎总是输（用户看到的就是"开了吸附网格，参考线就不管用了"）。
 *
 * 返回的 `fromGuide` 决定要不要画那条对齐线：网格今天不画线，只有参考线赢时才回给调用方。
 */
function pickCandidate(
  raw: number,
  guideDelta: number | null,
  gridDelta: number | null,
): { delta: number; fromGuide: boolean } {
  if (guideDelta == null) return { delta: gridDelta ?? raw, fromGuide: false }
  if (gridDelta == null) return { delta: guideDelta, fromGuide: true }
  return Math.abs(guideDelta - raw) <= Math.abs(gridDelta - raw)
    ? { delta: guideDelta, fromGuide: true }
    : { delta: gridDelta, fromGuide: false }
}

/**
 * **改大小时**的吸附（用户 2026-10-13："调整组件大小，也要吸附参考线"）。
 *
 * 与移动那条**同一口径**：网格与用户参考线是**竞争候选**，都按**原始（未吸附）**的边位置量，
 * 近者胜、平手参考线胜（`gridSize` 为 null = 网格关）。网格候选就是原来那条量化
 * （`e`/`s` 量化尺寸，`w`/`n` 量化位置），参考线候选仍是阈值 `5 / scale` 内的最近一条。
 *
 * 只作用在**正在拖的那条边**上：
 * - 拖 `w`/`e` 时吸左 / 右边缘（另一条边钉住不动，尺寸随之变）；`n`/`s` 同理（纵向）；
 * - 角把手两条边各自吸自己那条轴；
 * - 命中的参考线位置回给调用方画对齐线（`.guide`，与移动时同一条反馈）；网格赢时不画线。
 *
 * Alt / 开关由调用方把关（与移动一致）。
 */
export function snapResizeGuides(
  box: Rect,
  dir: string,
  userGuides: UserGuide[],
  scale: number,
  gridSize: number | null = null,
  /**
   * 网格的**基准点**（= 可用范围左上角，用户 2026-10-14："网格应该从可用范围开始画"）。
   * 只影响**位置**的量化（拖 `w`/`n` 那条边），**不影响尺寸** —— 尺寸跟网格从哪开始无关。
   */
  gridOrigin: { x: number; y: number } = { x: 0, y: 0 },
  /** 额外的吸附参考（页边距四条边；"软引导 + 吸附"在改大小时同样生效） */
  extraRefs: { v: number[]; h: number[] } = { v: [], h: [] },
): { box: Rect; vRef: number | null; hRef: number | null } {
  const threshold = 5 / Math.max(scale, 0.05)
  let { x, y, w, h } = box
  let vRef: number | null = null
  let hRef: number | null = null

  const gridOn = gridSize != null && gridSize > 0

  /** 阈值内最近的一条参考线；没有就 null。 */
  const nearestRef = (edge: number, refs: number[]): number | null => {
    let best: number | null = null
    let bestDist = threshold
    for (const ref of refs) {
      const dist = Math.abs(ref - edge)
      if (dist < bestDist) {
        bestDist = dist
        best = ref
      }
    }
    return best
  }

  /** 网格候选（**尺寸**）：从 0 量化 —— 尺寸与网格从哪开始无关。 */
  const gridSize_ = (quantize: number): number =>
    gridOn ? round(quantize / gridSize) * gridSize : quantize
  /** 网格候选（**位置**）：从基准点量化，与画出来的网格对齐。 */
  const gridPos = (raw: number, origin: number): number =>
    gridOn ? round((raw - origin) / gridSize) * gridSize + origin : raw

  const vRefs = [...userGuides.filter((g) => g.axis === 'v').map((g) => g.pos), ...extraRefs.v]
  const hRefs = [...userGuides.filter((g) => g.axis === 'h').map((g) => g.pos), ...extraRefs.h]

  if (dir.includes('w')) {
    const rawEdge = x
    const picked = pickCandidate(
      rawEdge,
      vRefs.length > 0 ? nearestRef(rawEdge, vRefs) : null,
      gridOn ? gridPos(rawEdge, gridOrigin.x) : null,
    )
    const right = x + w
    x = picked.delta
    w = right - x
    if (picked.fromGuide) vRef = picked.delta
  } else if (dir.includes('e')) {
    // 网格候选量化的是**尺寸**（与改动前一致），但距离按原始边位置量
    const rawEdge = x + w
    const picked = pickCandidate(
      rawEdge,
      vRefs.length > 0 ? nearestRef(rawEdge, vRefs) : null,
      gridOn ? x + gridSize_(w) : null,
    )
    w = picked.delta - x
    if (picked.fromGuide) vRef = picked.delta
  }
  if (dir.includes('n')) {
    const rawEdge = y
    const picked = pickCandidate(
      rawEdge,
      hRefs.length > 0 ? nearestRef(rawEdge, hRefs) : null,
      gridOn ? gridPos(rawEdge, gridOrigin.y) : null,
    )
    const bottom = y + h
    y = picked.delta
    h = bottom - y
    if (picked.fromGuide) hRef = picked.delta
  } else if (dir.includes('s')) {
    const rawEdge = y + h
    const picked = pickCandidate(
      rawEdge,
      hRefs.length > 0 ? nearestRef(rawEdge, hRefs) : null,
      gridOn ? y + gridSize_(h) : null,
    )
    h = picked.delta - y
    if (picked.fromGuide) hRef = picked.delta
  }
  return { box: { x, y, w, h }, vRef, hRef }
}

export type AlignAction = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'

/** 对齐（设计稿 `align`）：单选或「对齐参考=画布」时对画布，多选时对选区包围盒。 */
export function alignNodes(
  page: PageSettings,
  nodes: PageNode[],
  action: AlignAction,
  toCanvas: boolean,
): PageNode[] {
  const box = toCanvas ? { x: 0, y: 0, w: page.width, h: page.height } : nodeBounds(nodes)
  return nodes.map((n) => {
    let { x, y } = n
    if (action === 'left') x = box.x
    if (action === 'center') x = box.x + (box.w - n.w) / 2
    if (action === 'right') x = box.x + box.w - n.w
    if (action === 'top') y = box.y
    if (action === 'middle') y = box.y + (box.h - n.h) / 2
    if (action === 'bottom') y = box.y + box.h - n.h
    return { ...n, x: round(x), y: round(y) }
  })
}

/** 等间距分布（设计稿 `distribute`）：≥3 枚且空间够；不够时返回 null（调用方如实提示）。 */
export function distributeNodes(nodes: PageNode[], axis: 'h' | 'v'): PageNode[] | null {
  if (nodes.length < 3) return null
  const pos = axis === 'h' ? 'x' : 'y'
  const size = axis === 'h' ? 'w' : 'h'
  const sorted = [...nodes].sort((a, b) => a[pos] - b[pos])
  const start = sorted[0][pos]
  const last = sorted[sorted.length - 1]
  const end = last[pos] + last[size]
  const total = sorted.reduce((s, n) => s + n[size], 0)
  const gap = (end - start - total) / (sorted.length - 1)
  if (gap < 0) return null
  const out = new Map<string, PageNode>()
  let cur = start
  for (const n of sorted) {
    out.set(n.id, { ...n, [pos]: round(cur) })
    cur += n[size] + gap
  }
  return nodes.map((n) => out.get(n.id) ?? n)
}

/** 统一尺寸（设计稿 `equalSize`）：都取第一枚的 w 或 h。 */
export function equalizeSize(nodes: PageNode[], axis: 'w' | 'h'): PageNode[] {
  if (nodes.length < 2) return nodes
  const first = nodes[0]
  return nodes.map((n) => ({ ...n, [axis]: first[axis] }))
}

/** 框选命中的组件 id。 */
export function marqueeHits(nodes: PageNode[], rect: Rect): string[] {
  return nodes.filter((n) => !n.hidden && intersects(n, rect)).map((n) => n.id)
}

/**
 * 显示网格 ⇄ 吸附的**联动**（用户 2026-10-10："不显示网格，也就没有吸附，把这个逻辑改成，
 * 不显示网格，就自动取消吸附，并且置灰吧，然后如果显示网格，默认打开，可以自己关掉吸附"）。
 *
 * 吸附本来就是对**网格**的吸附，所以：
 * - 把「显示网格」关掉 → 吸附一起关（工具栏那枚开关同时置灰）；
 * - 把「显示网格」打开 → 吸附默认打开，用户仍可自己关掉；
 * - 网格本来就没显示时，任何 patch 都不许把吸附打开。
 *
 * 放在这里当纯函数、由**唯一的设置入口**调用，任何 UI 路径都守得住这条不变式。
 */
export function withGridSnap(
  page: Pick<PageSettings, 'gridVisible' | 'snap'>,
  patch: Partial<PageSettings>,
): Partial<PageSettings> {
  if ('gridVisible' in patch) {
    return { ...patch, snap: patch.gridVisible === true }
  }
  if (!page.gridVisible && patch.snap) {
    return { ...patch, snap: false }
  }
  return patch
}

/**
 * 拖动/缩放的位移吸附（设计稿 pointermove 里那一段）。
 *
 * 2026-10-10：只剩自由画布 —— 按 `gridSize` 吸附 + 参考线吸附（网格布局那套量化已收掉）。
 *
 * 两条口径（都照设计稿）：
 * - **Alt = 临时忽略吸附**：设计稿是 `if(!e.altKey){ 网格吸附; 智能参考线 }`，帮助面板里也写着
 *   「忽略吸附 Alt + 拖动」。这条在移植时漏掉了，2026-10-13 补回来 —— 用户参考线成为吸附目标
 *   之后更需要它（吸附项变多了，得有一条"这次别吸"的出口）。
 * - **网格与用户参考线是竞争候选**（用户 2026-10-13："吸附网格和这个不冲突啊"）：两者都按
 *   **原始（未吸附）**的位移量距离，**近者胜、平手参考线胜**（见 `pickCandidate`）。
 *   上一轮是"先量化、再把量化结果拉向参考线"，网格线永远在量化位置附近 → 参考线几乎总输，
 *   正是用户报的那个 bug。**逐轴独立**：纵线只在 X 上竞争、横线只在 Y 上竞争。
 */
export function snapMoveDelta(
  page: PageSettings,
  bounds: Rect,
  dx: number,
  dy: number,
  excluded: string[],
  nodes: PageNode[],
  scale: number,
  userGuides: UserGuide[] = [],
  altKey = false,
): { dx: number; dy: number; guides: GuideHit | null } {
  if (altKey) return { dx, dy, guides: null }
  // 网格没显示就不参与（老数据里可能存着 snap=true —— 以"看得见网格"为准）
  const gridOn = page.snap && page.gridVisible
  /**
   * 网格的**基准 = 可用范围的左上角**（用户 2026-10-14："网格应该从可用范围开始画"）。
   * 网格层现在就是从 `(marginLeft, marginTop)` 开始铺的，所以吸附基准必须跟着走 ——
   * 否则会吸到**看不见的线**上（"所见即所吸"是这条的硬要求）。
   */
  const gx = page.marginLeft
  const gy = page.marginTop
  const gridDx = gridOn
    ? round((bounds.x + dx - gx) / page.gridSize) * page.gridSize + gx - bounds.x
    : null
  const gridDy = gridOn
    ? round((bounds.y + dy - gy) / page.gridSize) * page.gridSize + gy - bounds.y
    : null
  if (!page.guides) {
    return { dx: gridDx ?? dx, dy: gridDy ?? dy, guides: null }
  }
  // 参考线候选按**原始**（未量化）位置量 —— 网格与参考线是竞争候选，不是先后两步
  const hit = guideSnap(page, bounds, dx, dy, excluded, nodes, scale, userGuides)
  const pickX = pickCandidate(dx, hit.vRef == null ? null : hit.dx, gridDx)
  const pickY = pickCandidate(dy, hit.hRef == null ? null : hit.dy, gridDy)
  const guides: GuideHit | null =
    pickX.fromGuide || pickY.fromGuide
      ? {
          vRef: pickX.fromGuide ? hit.vRef : null,
          hRef: pickY.fromGuide ? hit.hRef : null,
          dx: pickX.delta,
          dy: pickY.delta,
        }
      : null
  return { dx: pickX.delta, dy: pickY.delta, guides }
}
