import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { DbIcon } from './dbIcons'
import { ChartNodeBody } from './ChartNodeBody'
import { CanvasMinimap } from './CanvasMinimap'
import { useSpaceToPan } from './useSpaceToPan'
import { useCanvasViewportSignals } from './useCanvasViewportSignals'
import { useViewportScale, viewportWidthOf } from './useViewportScale'
import { useLayoutAnimating } from '../../lib/layoutAnim'
import { useCanvasViewPrefs } from '../../lib/pageEditor/canvasViewPrefs'
import {
  clampZoomPct,
  clampWheelPan,
  zoomFactorForWheel,
  wheelDeltaPx,
  gridStepForZoom,
  gridStrokeForZoom,
  marqueeHits,
  minSize,
  nodeBounds,
  panForPoint,
  panToCenter,
  round,
  snapMoveDelta,
  marginEdges,
  snapResizeGuides,
  usableArea,
  clamp,
} from '../../lib/pageEditor/canvas'
import type { AnalysisProps, PageLayout, PageNode } from '../../lib/pageLayoutApi'
import type { CanvasChange } from '../../contracts/canvas'
import {
  clampGuidePos,
  guideColor,
  guideOffset,
  guideOffsetLabel,
  type GuideAxis,
  type UserGuide,
} from '../../lib/pageEditor/userGuides'
import { nodeIcon, nodeTypeLabel } from '../../lib/pageEditor/nodes'
import {
  ancestorChain,
  clickSelection,
  drillSelection,
  editSelection,
} from '../../lib/pageEditor/groups'
import { lockDrag, unlockDrag } from '../../lib/splitterDrag'

/**
 * PageCanvas — 画布本体（P6 · R2）：**设计稿那套**，两种布局模式共用一份像素坐标。
 *
 * **视口是一层变换，不是滚动容器**（J，2026-10-13 重构）：
 * ```
 * .stage-viewport（overflow:hidden，没有滚动条）
 *   .paper-host（盖住整个编辑视图的一层；用户参考线画在这里）
 *     .paper-frame（transform: translate(panX px, panY px)；尺寸 = 页面 × 缩放）
 *       .ruler-x / .ruler-y（标尺，每 100 画布 px 一格；跟着 pan 走）
 *       .canvas（这一页本身，transform: scale()）
 *       .grid-overlay（点阵 / 线阵；网格布局时改画列带 + 行线）
 *       #nodes（组件的 .node-content + 选中标签 + 8 个把手）
 *       .guide / .multi-bounds / .marquee
 * ```
 * 视口状态只有 `{ panX, panY }`（屏幕 px，**无界**）+ `scale`。屏幕位置 = `pan + 画布坐标 × scale`，
 * 平移就是改这两个数 —— 没有滚动范围、没有 320px 余量、也没有"装得下就拖不动"。
 *
 * 交互（都照设计稿）：
 * - **选择工具**：点选 / Shift 加减选 / 拖空白框选 / 拖组件移动（free 模式：网格步长 + 智能参考线
 *   （组件边缘、画布边缘、**用户参考线**都吸，按住 Alt 临时忽略）/ 拖把手改大小（8 个方向；
 *   网格吸附照旧，**用户参考线同样吸正在拖的那条边**，Alt 同样临时忽略）；
 * - **用户参考线**：左键点中 = 选中（可拖，位置夹回页面内），拖动时跟光标显示"相对页面中心"的
 *   ±px 标签；删除只有"选中 + 右键 → 删除"一条路；
 * - **平移工具**（工具栏或按住空格）：拖动 = 改 `pan`（**无界**）；中键也可以；
 * - **普通滚轮 = 平移，但夹在视区范围内**（不许把页面滚出视区）；⌘/Ctrl + 滚轮 = 以光标为锚点缩放；
 * - **缩放**由外部给（状态栏那套：适应页面内容 / 10–200%），这里只负责换算；
 * - 双击组件 = 选中并让右栏切到「数据」；Esc 松开手势。
 *
 * 坐标只有一套：画布像素。指针位置一律先除以 `scale` 变成画布坐标再用（`pointOnCanvas`）。
 */
/** 高亮框角上那枚小标：一眼看出"这是要新增 / 要改 / 要删"。 */
const AI_CHANGE_TAG: Record<CanvasChange['kind'], string> = {
  add: '新增',
  update: '修改',
  remove: '删除',
}

export interface PageCanvasProps {
  layout: PageLayout
  selection: string[]
  imageUrls: Record<string, string>
  /** 缩放：数字 = 比例；'fit' = 适应页面内容（画布自己量视口算，宽高都装下） */
  zoomMode: number | 'fit'
  /** 实际缩放回报给状态栏显示 */
  onScale: (scale: number) => void
  /** Cmd/Ctrl + 滚轮缩放：给出**新的缩放比例**（1 = 100%）。普通滚轮不动它（那是滚动）。 */
  onZoom: (scale: number) => void
  /**
   * 「适应页面内容」的**重新居中令牌**：每次请求 fit 都变（见 PageEditorPage 的 `requestZoom`）。
   * 缩放比例没变时（已经在 fit 档、但用户把视区拖走了）也要重新居中 —— 只靠 `scale` 做依赖
   * 那种写法在这一刻不会重跑（用户 2026-10-13 报的正是这个）。
   */
  recenterToken?: number
  tool: 'select' | 'hand'
  preview: boolean
  /**
   * AI 正要改的组件（确认期间高亮；`null`/缺省 = 不画）。
   *
   * 只是一层**预览**：不改任何数据、不参与命中（没有 `data-node`，不接事件），
   * 用户点头之后真正的改动才通过 `commitEdit` 落地。
   */
  aiPreview?: CanvasChange[] | null
  onSelect: (ids: string[]) => void
  /** 拖动/缩放的每一帧给整页预览（grid 模式已含避让），松手时 phase='end' */
  onNodes: (nodes: PageNode[], phase: 'move' | 'end') => void
  /** 双击组件：让右栏切到「数据」 */
  onOpenData: (id: string) => void
  /**
   * **用户参考线**（参考线 / 辅助线）：页面数据（`page.userGuides`），画在画布上、可拖、可删。
   * 别跟上面那个 `settings.guides`（智能参考线的开关）混了 —— 那个是拖组件时的临时对齐提示。
   */
  guides: UserGuide[]
  /** 选中的那条参考线（左键点中 / 右键命中）；`null` = 没选 */
  selectedGuide: string | null
  /** 左键点中参考线 = 选中它；点到别处（组件 / 空白）= 取消选中 */
  onGuideSelect: (id: string | null) => void
  /** 拖参考线的每一帧（画布坐标，已夹回画布内），松手 phase='end' */
  onGuideMove: (id: string, pos: number, phase: 'move' | 'end') => void
  /**
   * 在画布上右键：宿主打开菜单。坐标给两套 —— 视口坐标用于定位菜单，
   * 画布坐标用于「在点到的位置加参考线」。
   * `guideId` = 右键命中的参考线（「删除」只删它这一条；空白处右键是 `null` → 删除灰着）。
   */
  onContextMenu: (at: {
    x: number
    y: number
    canvasX: number
    canvasY: number
    nodeId: string | null
    guideId: string | null
  }) => void
  /** 视口滚动 / 缩放（菜单要跟着关；宿主的回调是稳定的） */
  onViewportChange?: () => void
}

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const
type Handle = (typeof HANDLES)[number]

type Gesture =
  | {
      kind: 'move'
      start: { x: number; y: number }
      before: PageNode[]
      bounds: { x: number; y: number; w: number; h: number }
      moved: boolean
      /** **松手且没拖动**时才生效的选中集（组合钻取：按下先别改选中，见 pointerdown） */
      pendingSelect?: string[]
    }
  | {
      kind: 'resize'
      id: string
      dir: Handle
      start: { x: number; y: number }
      before: PageNode[]
      moved: boolean
    }
  | { kind: 'marquee'; start: { x: number; y: number }; base: string[]; moved: boolean }
  | { kind: 'pan'; sx: number; sy: number; panX: number; panY: number; moved: boolean }
  /** 拖用户参考线：`startPos` 用于 pointercancel 时还原；位置一律夹回页面内（拖出去也不删） */
  | {
      kind: 'guide'
      id: string
      axis: GuideAxis
      startPos: number
      pos: number
      moved: boolean
    }

function nodeBody(node: PageNode, imageUrl?: string) {
  if (node.kind === 'text') {
    const p = node.props as {
      text: string
      size: number
      weight: number
      color: string
      align: string
    }
    return (
      <div
        style={{
          fontSize: p.size,
          fontWeight: p.weight,
          color: p.color,
          textAlign: p.align as React.CSSProperties['textAlign'],
          whiteSpace: 'pre-wrap',
          lineHeight: 1.35,
          width: '100%',
        }}
      >
        {p.text}
      </div>
    )
  }
  if (node.kind === 'image') {
    const p = node.props as { fit: string; radius: number }
    return imageUrl ? (
      <img
        src={imageUrl}
        alt=""
        draggable={false}
        style={{
          width: '100%',
          height: '100%',
          objectFit: p.fit as React.CSSProperties['objectFit'],
          borderRadius: p.radius,
        }}
      />
    ) : (
      <div className="node-empty">还没有图片</div>
    )
  }
  if (node.kind === 'analysis') {
    // 图表自己取数、自己画（见 `ChartNodeBody`）：这里只把 props 递进去，
    // 画布不关心它怎么绑定数据。
    return (
      <ChartNodeBody spec={node.props as unknown as AnalysisProps} width={node.w} height={node.h} />
    )
  }
  const p = node.props as { color: string; thickness: number; dir: string }
  return (
    <div
      style={
        p.dir === 'v'
          ? { width: '100%', height: '100%', display: 'flex', justifyContent: 'center' }
          : { width: '100%', height: '100%', display: 'flex', alignItems: 'center' }
      }
    >
      <div
        style={
          p.dir === 'v'
            ? { width: p.thickness, height: '100%', background: p.color }
            : { height: p.thickness, width: '100%', background: p.color }
        }
      />
    </div>
  )
}

export function PageCanvas({
  layout,
  selection,
  imageUrls,
  zoomMode,
  onScale,
  onZoom,
  recenterToken,
  tool,
  preview,
  aiPreview,
  onSelect,
  onNodes,
  onOpenData,
  // 用户参考线（prop）与下面那个临时对齐提示（`guides` state）不是一回事，所以这里换个名字
  guides: userGuides,
  selectedGuide,
  onGuideSelect,
  onGuideMove,
  onContextMenu,
  onViewportChange,
}: PageCanvasProps) {
  const { page: settings } = layout
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const frameRef = useRef<HTMLDivElement | null>(null)
  /** 空格 = 临时抓手（`useSpaceToPan`：按下开始、松开回落）。 */
  const spaceHeld = useSpaceToPan()
  const [scale, setScale] = useState(1)
  /** **视口平移**（屏幕 px，无界）：页面左上角相对视口内容盒的偏移（视口不是滚动容器）。 */
  const [pan, setPan] = useState({ x: 0, y: 0 })
  /**
   * `pan` 的**同步镜像**：原生 wheel 监听器在 React 之外，事件里要读"现在平移到哪了"；
   * 渲染期赋的那份会慢一拍（跟 `scaleRef` 同一个坑）。
   */
  const panRef = useRef(pan)
  panRef.current = pan
  /** 改平移只有这一条路：ref 先同步、再 setState —— 原生监听器与手势永远读到最新的值。 */
  const applyPan = useCallback((next: { x: number; y: number }) => {
    panRef.current = next
    setPan(next)
  }, [])
  /**
   * 滚轮缩放的**光标锚点**：缩放前记下"光标下那个画布点 + 光标在视口里的位置"，
   * 缩放落地后把 pan 定回去，那个点就还在光标下（见下面那条 `useLayoutEffect`）。
   */
  const zoomAnchorRef = useRef<{ cx: number; cy: number; ux: number; uy: number } | null>(null)
  /** 作废光标锚点（引用要稳，否则 `useViewportScale` 那条 effect 每渲染都重跑）。 */
  const dropAnchor = useCallback(() => (zoomAnchorRef.current = null), [])
  /** 小地图开关（视图偏好，在「网格与视图」下拉里；localStorage 存） */
  const minimapOn = useCanvasViewPrefs((st) => st.minimap)
  /**
   * 手势与拖动预览都放 **ref** 里（不是 state）：真机上"state 存手势 + document 挂监听"那版
   * pointerdown 没能把监听挂上，组件纹丝不动（2026-09-24 探针量到 `data-down` 为空）。
   * 现在按下时 `setPointerCapture`，move/up 一律回到视口元素自己身上（React 处理器），
   * 既不依赖全局监听，也不需要为了"能拖"去重渲染。
   */
  const gestureRef = useRef<Gesture | null>(null)
  const previewRef = useRef<PageNode[] | null>(null)
  /** 拖动中整页的预览（含 grid 模式的避让）—— 这个只是用于渲染 */
  const [preview2, setPreview2] = useState<PageNode[] | null>(null)
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(
    null,
  )
  const [guides, setGuides] = useState<{ v: number | null; h: number | null }>({ v: null, h: null })
  /** 正在拖的那条用户参考线（只为描边状态，不参与几何） */
  const [draggingGuide, setDraggingGuide] = useState<string | null>(null)
  /**
   * 拖动参考线时那个**跟光标**的相对位置标签：`null` = 没在拖（hover 不出，用户 2026-10-13）。
   * 只存光标的视口坐标 —— 数字由"参考线位置 − 页面中心"现算（见 `guideOffset`）。
   */
  const [guideLabelAt, setGuideLabelAt] = useState<{ x: number; y: number } | null>(null)
  /** 宿主回调放 ref：平移 / 缩放那几条 effect 不必因为它换引用而重挂 */
  const viewportChangeRef = useRef(onViewportChange)
  viewportChangeRef.current = onViewportChange

  const nodes = preview2 ?? layout.nodes
  /**
   * 画布上**画得出来**的那些：隐藏的不画，**组合也不画**（`kind = 'group'` 是个容器，
   * 自己没有外形 —— 它的框 = 全部成员的并集，靠选中成员时的多选框体现）。
   */
  const visible = useMemo(() => nodes.filter((n) => !n.hidden && n.kind !== 'group'), [nodes])
  const selected = useMemo(
    () => visible.filter((n) => selection.includes(n.id)),
    [visible, selection],
  )
  const multiBounds = selected.length > 1 ? nodeBounds(selected) : null
  /** 可用范围（内容安全区）：网格从它开始铺、边距框照它画、吸附拿它的四条边当参考。 */
  const usable = usableArea(settings)
  /** 哪几条边要画虚线：**边距为 0 的那条不画**（与画布边重合，只是噪声）。 */
  const edges = marginEdges(settings)
  /**
   * 可用范围那层引导（压暗 + 虚线框）出不出。两个条件：
   * ① 四边不能全 0 —— 那时"可用范围 = 整块画布"，再压一层暗只是脏画面；
   * ② **预览里一律不出** —— 它是**编辑器引导**，不是页面内容。用户 2026-10-14：
   *    "预览的时候，怎么就只预览边距以内嘞？这不符合预期吧"：预览里压暗的外圈看着就像
   *    "页面被裁到边距以内"，而预览本该是终端用户看到的那一页。
   *    跟 `showGrid = !preview && …`、选中框、投影同一条口径。
   */
  const marginOn =
    !preview &&
    (settings.marginTop > 0 ||
      settings.marginRight > 0 ||
      settings.marginBottom > 0 ||
      settings.marginLeft > 0)
  /**
   * 组合的**选框**（2026-10-13，照 Figma / PowerPoint 的口径）。
   *
   * 组合自己画不出东西（`visible` 里没有它），所以"选中了组合"必须**另外画一个框** ——
   * 否则点一下什么都没亮，用户报的正是这个："选中组合，组合的虚线框又不见了，
   * 而且点击页面又没办法选中组合了"。
   *
   * 两层：
   * - `active`：选中集里**就是**组合（或选中项的最外层祖先）—— 实一点的虚线框；
   * - `parent`：钻进去选了子层时，把祖先组合画成更淡的虚线框（Figma 只读模式就是这么标的），
   *   一眼看出"我现在在哪个组里"。
   *
   * 它们渲染在节点**之前**（DOM 靠前 = 画在下面）：点在成员上仍然命中成员，
   * 点/拖组合内部的空白才落到框上 —— PowerPoint 就是这个手感。
   */
  const groupFrames = useMemo(() => {
    const out: { node: PageNode; active: boolean }[] = []
    const seen = new Set<string>()
    for (const id of selection) {
      const chain = ancestorChain(nodes, id)
      const self = nodes.find((n) => n.id === id)
      // 自己就是组合 → active；否则链上最后那个组合（最外层）算 active，其余算 parent
      const groups = chain
        .map((cid) => nodes.find((n) => n.id === cid))
        .filter((n): n is PageNode => !!n && n.kind === 'group')
      const activeId = self?.kind === 'group' ? id : groups[0]?.id
      for (const g of groups) {
        if (seen.has(g.id)) continue
        seen.add(g.id)
        out.push({ node: g, active: g.id === activeId })
      }
    }
    return out
  }, [nodes, selection])
  const scaleRef = useRef(scale)
  scaleRef.current = scale
  /** 视口的两个读数：可见区（缩略图）+ 指针换算。 */
  const { visibleRect, pointOnCanvas } = useCanvasViewportSignals({
    viewportRef,
    scale,
    panX: pan.x,
    panY: pan.y,
    pageWidth: settings.width,
    pageHeight: settings.height,
    preview,
    scaleRef,
  })

  /**
   * **滚轮**：⌘/Ctrl + 滚轮 = 缩放（以光标为锚点）；**普通滚轮 = 平移（夹在视区范围内）**。
   *
   * 视口从 2026-10-13（J）起不再是滚动容器（`overflow:hidden`、没有滚动条），
   * 所以"普通滚轮"不再是浏览器滚动 —— 直接改成平移，方向跟原来一致
   * （向下滚 = 看下面的内容 = `pan.y` 变小）。两条口径不同：
   * - **拖动是无界的**（手型 / 空格 / 中键，见 `pointerMove`）；
   * - **滚轮有界**：不许把页面滚出视区（用户同日："滚动不要超出视区限制，但是拖动模式可以"），
   *   夹取见 `clampWheelPan`。
   *
   * 画布上的滚轮**一律在这里接管**（`preventDefault()`），不许它去滚任何祖先
   * —— 用户 2026-10-13 报的"滚轮还是会触发上滚下滚"就是它漏到了外层。
   * 监听必须**原生挂**（`passive:false`）：React 的 `onWheel` 在根上是 passive 的，
   * 里面 `preventDefault()` 不生效。
   */
  useEffect(() => {
    const vp = viewportRef.current
    if (!vp) return
    const onWheel = (e: WheelEvent) => {
      // 滚轮一动，画布就动了 → 右键菜单的坐标失效，先让宿主关掉它
      viewportChangeRef.current?.()
      // 预览里不缩放（跟改动前一致），但滚轮照样不落到祖先上
      const zooming = (e.metaKey || e.ctrlKey) && !preview
      e.preventDefault()
      if (!zooming) {
        const s = scaleRef.current
        // 注意方向：向下滚 = 看下面的内容 = `pan` 变小，所以取负号
        const dx = -wheelDeltaPx(e.deltaX, e.deltaMode)
        const dy = -wheelDeltaPx(e.deltaY, e.deltaMode)
        applyPan({
          x: clampWheelPan(panRef.current.x, dx, settings.width * s, vp.clientWidth),
          y: clampWheelPan(panRef.current.y, dy, settings.height * s, vp.clientHeight),
        })
        return
      }
      const frame = frameRef.current
      const cur = zoomMode === 'fit' ? scaleRef.current : Number(zoomMode)
      if (!Number.isFinite(cur) || cur <= 0) return
      if (frame) {
        // 光标下那个画布点（用 frame 的屏幕矩形反解）+ 光标在视口里的位置；
        // 缩放落地后由下面那条 useLayoutEffect 把 pan 定回去，点就还在光标下。
        const fr = frame.getBoundingClientRect()
        const vr = vp.getBoundingClientRect()
        zoomAnchorRef.current = {
          cx: (e.clientX - fr.left) / cur,
          cy: (e.clientY - fr.top) / cur,
          ux: e.clientX - vr.left,
          uy: e.clientY - vr.top,
        }
      }
      const next = clampZoomPct(cur * 100 * zoomFactorForWheel(e.deltaY, e.deltaMode))
      onZoom(next / 100)
    }
    vp.addEventListener('wheel', onWheel, { passive: false })
    return () => vp.removeEventListener('wheel', onWheel)
  }, [applyPan, onZoom, preview, scale, settings.width, settings.height, zoomMode])

  /**
   * 缩略图拖动 / "打开页面先居中"共用的一条：把画布上的这个点挪到**视区中心**。
   *
   * 视口是变换（不是滚动容器），所以这里**没有夹取**：`pan = 视口的一半 − 点 × 缩放`，
   * 缩略图点哪就把哪挪到正中，想拖多远拖多远。
   */
  const panTo = useCallback(
    (cx: number, cy: number) => {
      const vp = viewportRef.current
      if (!vp) return
      /* 揭示那一趟视口还是 0 → N：按 0 宽居中会把画布顶到左缘，按目标宽度算才对。 */
      const viewportWidth = viewportWidthOf(vp)
      if (viewportWidth <= 0) return
      applyPan({
        x: panToCenter(cx, scaleRef.current, viewportWidth),
        y: panToCenter(cy, scaleRef.current, vp.clientHeight),
      })
    },
    [applyPan],
  )

  /**
   * 把视口**相对**移动这么多**画布像素**（缩略图里"抓住视区框拖"用）。
   *
   * 视区框在缩略图里的原点 = `−pan / 缩放`，所以框往右拖 `dxPage`（画布 px）时，
   * `pan.x` 要减去 `dxPage × 缩放`（屏幕 px）。屏幕位置 = `pan + 画布坐标 × 缩放`，
   * 与 `panTo` 是同一条口径的两种用法。
   */
  const panBy = useCallback(
    (dxPage: number, dyPage: number) => {
      const s = scaleRef.current
      applyPan({ x: panRef.current.x - dxPage * s, y: panRef.current.y - dyPage * s })
    },
    [applyPan],
  )

  /**
   * 页面**装得下**时把整页居中（用户 2026-10-13："现在如果大小合适……不会回到两向都居中"）。
   *
   * `pan` 无界，所以居中就是精确解：`pan = (视口 − 页面 × 缩放) / 2`（见 `panToCenter`）。
   * **装不下时不动**（用户自己拖到哪就停在哪，与改动前一致）：那时硬居中会把正在看的地方拽走。
   */
  const centerView = useCallback(() => {
    const vp = viewportRef.current
    if (!vp) return
    const s = scaleRef.current
    const viewportWidth = viewportWidthOf(vp)
    if (viewportWidth <= 0) return
    if (settings.width * s > viewportWidth || settings.height * s > vp.clientHeight) return
    panTo(settings.width / 2, settings.height / 2)
  }, [panTo, settings.width, settings.height])

  /**
   * 视口 → 缩放：**整段搬到 `useViewportScale`**（动画期间不动画布、走完再落位）。
   * 这枚 `layoutAnimating` 给缩略图用：那一程栏宽每帧都在变，画它只会一闪一闪。
   */
  const layoutAnimating = useLayoutAnimating()
  useViewportScale({
    viewportRef,
    width: settings.width,
    height: settings.height,
    zoomMode,
    preview,
    scaleRef,
    onScale: setScale,
    dropAnchor,
    // 那一趟走完再居一次：退出预览时视口从整屏收回四栏，pan 要按最终视口算
    onSettled: centerView,
  })

  /**
   * 缩放落地之后**定位置**：有光标锚点就把它钉回光标下，否则（装得下就）把整页居中。
   *
   * 必须 `useLayoutEffect` 且依赖里带 `scale`：`pan` 要等这一次 DOM 提交之后才是新的。
   * 光标锚点在这里**被消费掉**（置 null），所以它只影响紧随其后的这一次缩放。
   *
   * `recenterToken` 在依赖里：点「适应页面内容」时缩放可能**已经等于 fit 比例**（scale 不变、
   * 这条就不会重跑），但用户可能把视区拖走了 —— 令牌一变强制重跑一遍居中（用户 2026-10-13：
   * "现在如果大小合适，然后移动了视区位置，不会回到两向都居中"）。装不下时 `centerView`
   * 仍然不动（保持上一轮的口径）。
   */
  useLayoutEffect(() => {
    const a = zoomAnchorRef.current
    if (a) {
      zoomAnchorRef.current = null
      applyPan({
        x: panForPoint(a.ux, a.cx, scale),
        y: panForPoint(a.uy, a.cy, scale),
      })
      return
    }
    centerView()
  }, [applyPan, centerView, scale, settings.width, settings.height, preview, recenterToken])

  useEffect(() => {
    onScale(scale)
    // 缩放（状态栏 / 适应页面 / 拖分割条）也算"画布动了"：右键菜单要跟着关
    viewportChangeRef.current?.()
  }, [onScale, scale])

  /**
   * 平移 = 画布动了（拖动平移、普通滚轮都会改 `pan`）→ 通知宿主（关右键菜单）。
   * 用 ref 拿回调，所以这条 effect 不必因为它换引用而重挂。
   */
  useEffect(() => {
    viewportChangeRef.current?.()
  }, [pan.x, pan.y])

  const finish = useCallback(
    (commit: boolean) => {
      const g = gestureRef.current
      const preview = previewRef.current
      gestureRef.current = null
      previewRef.current = null
      // 手势收尾：解开整窗的"禁选 + 抓手"（`lib/splitterDrag.ts` 那份唯一的锁）
      unlockDrag()
      setGuides({ v: null, h: null })
      setMarquee(null)
      setPreview2(null)
      setDraggingGuide(null)
      setGuideLabelAt(null)
      // 平移结束：把指针形状从 grabbing 放回 grab（`data-down` 是给 CSS 用的）
      if (viewportRef.current) delete viewportRef.current.dataset['down']
      if (!g) return
      if (g.kind === 'guide') {
        if (!g.moved) return
        // **松手就回到常态**（用户 2026-11-10："拖动之后，松开，一直处于拖动的状态，
        // 要点一下才会变回去"）：参考线的「选中态」与「拖动中」是同一套实线 + 光晕
        // （`.user-guide.is-selected` / `.is-dragging` 同一组声明），所以拖完还留着选中，
        // 看着就像一直没松手。这里在真正挪动过之后取消选中；**单击不拖**仍保持选中
        // （上面 `!g.moved` 那条已经先返回了）。右键菜单按命中的那条线算，不依赖选中。
        onGuideSelect(null)
        // pointercancel = 还原到按下前的位置；正常松手就落在拖到的位置
        if (!commit) onGuideMove(g.id, g.startPos, 'end')
        else onGuideMove(g.id, g.pos, 'end')
        return
      }
      // **单击（没拖动）才换选中**：组合的钻取放在这里，而不是按下那一刻 ——
      // 否则"选中组合之后想拖整组"会被先钻进去、只拖到一枚（PowerPoint 的手感：
      // 点 = 钻，拖 = 动当前选中的那一坨）。
      if (g.kind === 'move' && !g.moved && g.pendingSelect) {
        onSelect(g.pendingSelect)
        return
      }
      if (!commit || !preview) return
      onNodes(preview, 'end')
    },
    [onGuideMove, onGuideSelect, onNodes, onSelect],
  )

  /** 拖动/缩放/框选/平移的推进：指针被捕获在这个元素上，所以直接挂 React 处理器 */
  function pointerMove(e: React.PointerEvent) {
    const g = gestureRef.current
    if (!g) return
    {
      if (g.kind === 'pan') {
        // 拖动 = 改 pan（**无界**）：往哪拖，页面就往哪走（抓着内容拖的手感）
        applyPan({ x: g.panX + (e.clientX - g.sx), y: g.panY + (e.clientY - g.sy) })
        g.moved = true
        return
      }
      const p = pointOnCanvas(e.clientX, e.clientY)
      // 用户参考线：只有一条轴动，**一律夹回页面内**（拖出画布不删它 —— 删除只有
      // "选中 + 右键 → 删除"这一个入口，用户 2026-10-13）
      if (g.kind === 'guide') {
        const raw = g.axis === 'v' ? p.x : p.y
        const limit = g.axis === 'v' ? settings.width : settings.height
        g.pos = clampGuidePos(raw, limit)
        g.moved = true
        // 相对位置的标签跟着光标走（视口坐标，CSS 里 fixed 定位）
        setGuideLabelAt({ x: e.clientX, y: e.clientY })
        onGuideMove(g.id, g.pos, 'move')
        return
      }
      let dx = p.x - g.start.x
      let dy = p.y - g.start.y
      if (Math.abs(dx) + Math.abs(dy) < 2 && !('moved' in g && g.moved)) return

      if (g.kind === 'marquee') {
        const rect = {
          x: Math.min(g.start.x, p.x),
          y: Math.min(g.start.y, p.y),
          w: Math.abs(dx),
          h: Math.abs(dy),
        }
        setMarquee(rect)
        // 框选跟点选同一口径：碰到组合里的任何一枚 = 选中它**最外层那个组合**
        // （`visible` 已经把隐藏的与组合节点自己滤掉）。
        const hit = marqueeHits(visible, rect).flatMap((id) => clickSelection(nodes, id))
        onSelect([...new Set([...g.base, ...hit])])
        g.moved = true
        return
      }

      if (g.kind === 'move') {
        const snap = snapMoveDelta(
          settings,
          g.bounds,
          dx,
          dy,
          g.before.map((n) => n.id),
          nodes,
          scaleRef.current,
          // 用户参考线也是吸附目标；Alt = 临时忽略吸附（设计稿口径，见 snapMoveDelta）
          userGuides,
          e.altKey,
        )
        dx = clamp(snap.dx, -g.bounds.x, settings.width - g.bounds.x - g.bounds.w)
        dy = clamp(snap.dy, -g.bounds.y, settings.height - g.bounds.y - g.bounds.h)
        setGuides({ v: snap.guides?.vRef ?? null, h: snap.guides?.hRef ?? null })
        const movedIds = new Set(g.before.map((n) => n.id))
        const next = nodes.map((n) => {
          const old = g.before.find((b) => b.id === n.id)
          if (!old || !movedIds.has(n.id)) return n
          return { ...n, x: round(old.x + dx), y: round(old.y + dy) }
        })
        setPreview2(next)
        onNodes(next, 'move')
        g.moved = true
        return
      }

      // resize：只动被拖的那条边/角
      const old = g.before.find((n) => n.id === g.id)
      if (!old) return
      const d = g.dir
      let { x, y, w, h } = old
      if (d.includes('e')) w = old.w + dx
      if (d.includes('s')) h = old.h + dy
      if (d.includes('w')) {
        x = old.x + dx
        w = old.w - dx
      }
      if (d.includes('n')) {
        y = old.y + dy
        h = old.h - dy
      }
      /**
       * **Shift + 拖 = 同比缩放**（用户 2026-10-13："按住 shift 在页面上拖拽缩放，是同比缩放"）：
       * 按改动更大的那条轴算出比例，再把另一条轴对齐过去（角上两个方向都锁；边上只锁那一轴）。
       */
      if (e.shiftKey && old.w > 0 && old.h > 0) {
        const k = Math.max(Math.abs(w / old.w), Math.abs(h / old.h))
        const nw = old.w * k
        const nh = old.h * k
        if (d.includes('w')) x = old.x + old.w - nw
        if (d.includes('n')) y = old.y + old.h - nh
        w = nw
        h = nh
      }
      // 网格与用户参考线是**竞争候选**（用户 2026-10-13："吸附网格和这个不冲突啊"）：
      // 两者都按**原始（未吸附）**的边位置量，近者胜、平手参考线胜 —— 整段交给纯函数。
      // 网格候选 = 改动前那条量化（`e`/`s` 量化尺寸、`w`/`n` 量化位置）；
      // 参考线候选 = 阈值内的最近一条用户参考线（`settings.guides` 那枚开关统管）。
      // Alt = 两者一起放行（与移动那条完全一致）。
      const gridOn = settings.layout === 'free' && settings.snap && !e.altKey
      const guidesOn = settings.guides && !e.altKey
      if (gridOn || guidesOn) {
        const hit = snapResizeGuides(
          { x, y, w, h },
          d,
          guidesOn ? userGuides : [],
          scaleRef.current,
          gridOn ? settings.gridSize : null,
          // 网格基准 = 可用范围左上角（与画出来的网格对齐）
          { x: settings.marginLeft, y: settings.marginTop },
          // 页边距四条边也当吸附参考（"软引导 + 吸附"在改大小时同样生效）
          {
            v: [settings.marginLeft, settings.width - settings.marginRight],
            h: [settings.marginTop, settings.height - settings.marginBottom],
          },
        )
        ;({ x, y, w, h } = hit.box)
        setGuides({ v: hit.vRef, h: hit.hRef })
      } else {
        setGuides({ v: null, h: null })
      }
      const min = minSize()
      if (w < min.w) {
        w = min.w
        if (d.includes('w')) x = old.x + old.w - w
      }
      if (h < min.h) {
        h = min.h
        if (d.includes('n')) y = old.y + old.h - h
      }
      x = Math.max(0, x)
      y = Math.max(0, y)
      w = Math.min(w, settings.width - x)
      h = Math.min(h, settings.height - y)
      const resized: PageNode = { ...old, x: round(x), y: round(y), w: round(w), h: round(h) }
      /**
       * **整组缩放**（PowerPoint 口径：拖组合的角 = 里面每一枚按同一比例缩）。
       *
       * 比例从"组合框的新旧尺寸"算；每一枚先换算成相对框的偏移与占比，再乘回去。
       * 组合自己的框由 `normalizeGroups` 按后代重算，这里顺手写一份也不冲突。
       */
      const isGroup = old.kind === 'group'
      const sx = old.w > 0 ? w / old.w : 1
      const sy = old.h > 0 ? h / old.h : 1
      const scaled = new Map<string, PageNode>()
      if (isGroup) {
        for (const m of g.before) {
          if (m.id === old.id || m.kind === 'group') continue
          scaled.set(m.id, {
            ...m,
            x: round(x + (m.x - old.x) * sx),
            y: round(y + (m.y - old.y) * sy),
            w: round(Math.max(minSize().w, m.w * sx)),
            h: round(Math.max(minSize().h, m.h * sy)),
          })
        }
      }
      const next = nodes.map((n) => scaled.get(n.id) ?? (n.id === old.id ? resized : n))
      previewRef.current = next
      setPreview2(next)
      onNodes(next, 'move')
      g.moved = true
    }
  }

  function onViewportPointerDown(e: React.PointerEvent) {
    if (preview) return
    // 右键只开菜单（contextmenu 那条路），不在这里起手势 —— 否则右键会顺带拖一下组件
    if (e.button === 2) return
    if (e.target instanceof HTMLElement && e.target.closest('button,select,input,a')) return
    // 画布**之外**的浮层（缩略图）自己管手势：从它们身上冒上来的事件，画布一律不接。
    // 缩略图那边已经 `stopPropagation`，这里是第二道保险（这类"手势被抢"的 bug 反复出现）。
    if (e.target instanceof HTMLElement && e.target.closest('.minimap')) return
    const vp = viewportRef.current
    if (!vp) return
    if (tool === 'hand' || spaceHeld || e.button === 1) {
      e.preventDefault()
      lockDrag('canvas')
      if (viewportRef.current) viewportRef.current.dataset['down'] = 'pan'
      gestureRef.current = {
        kind: 'pan',
        sx: e.clientX,
        sy: e.clientY,
        panX: panRef.current.x,
        panY: panRef.current.y,
        moved: false,
      }
      vp.setPointerCapture?.(e.pointerId)
      return
    }
    // 用户参考线：比组件先判（它画在组件上面）。左键点中 = **选中它**（拖动改位置，
    // 位置一律夹回页面内）；删除只有"选中 + 右键 → 删除"这一条路。
    // 参考线**不是组件**：它不参与组件选中、也不进框选（`marqueeHits` 只看 nodes）。
    const guideEl = e.target instanceof HTMLElement ? e.target.closest('[data-guide]') : null
    if (guideEl) {
      const id = (guideEl as HTMLElement).dataset['guide'] ?? ''
      const g = userGuides.find((x) => x.id === id)
      if (!g) return
      e.preventDefault()
      lockDrag('canvas')
      onGuideSelect(id)
      setDraggingGuide(id)
      gestureRef.current = {
        kind: 'guide',
        id,
        axis: g.axis,
        startPos: g.pos,
        pos: g.pos,
        moved: false,
      }
      vp.setPointerCapture?.(e.pointerId)
      return
    }
    // 组合的选框：点到框内**空白**（成员没盖住的地方）= 选中这个组合，并且可以直接拖它
    const frameEl = e.target instanceof HTMLElement ? e.target.closest('[data-group-frame]') : null
    if (frameEl) {
      e.preventDefault()
      lockDrag('canvas')
      onGuideSelect(null)
      const gid = (frameEl as HTMLElement).dataset['groupFrame'] ?? ''
      const g = nodes.find((n) => n.id === gid)
      if (!g) return
      onSelect([gid])
      if (g.locked) return
      const members = nodes.filter(
        (n) => editSelection(nodes, [gid]).includes(n.id) && !n.hidden && !n.locked,
      )
      const handle = (e.target as HTMLElement).closest('.resize-handle') as HTMLElement | null
      if (handle) {
        // 拖**角 / 边** = 整组按比例缩放（`before` 带上全部后代，`id` 指向组合自己）
        gestureRef.current = {
          kind: 'resize',
          id: gid,
          dir: (handle.dataset['dir'] as Handle) ?? 'se',
          start: pointOnCanvas(e.clientX, e.clientY),
          before: [g, ...members.filter((m) => m.id !== gid)],
          moved: false,
        }
        vp.setPointerCapture?.(e.pointerId)
        return
      }
      /**
       * 拖**框内空白** = 框选（不是"整组移动"）：框现在盖住了组合的整个矩形，
       * 要是把它做成"拖 = 挪整组"，组合内部就再也框选不了东西了。
       * 想挪整组：拖**成员**（按下时选中的就是组合，拖动即整组一起动）或拖角缩放。
       */
      gestureRef.current = {
        kind: 'marquee',
        start: pointOnCanvas(e.clientX, e.clientY),
        base: e.shiftKey ? [...selection, gid] : [],
        moved: false,
      }
      vp.setPointerCapture?.(e.pointerId)
      return
    }
    const el = e.target instanceof HTMLElement ? e.target.closest('[data-node]') : null
    const p = pointOnCanvas(e.clientX, e.clientY)
    if (el) {
      // 点组件 = 画布上的焦点换到组件上，参考线不再选中
      onGuideSelect(null)
      const id = (el as HTMLElement).dataset['node'] ?? ''
      const node = nodes.find((n) => n.id === id)
      if (!node) return
      // **组合**：复刻 PowerPoint 的钻取 —— 第一下选中最外层那个组合，再点一下往下钻一层。
      // 选中集里放的是**一枚**节点（组合或组件），高亮也只高亮它；"整组一起动"由
      // `editSelection` 在拖动 / 缩放那两处展开，不在选中集里做手脚。
      const additive = e.shiftKey || e.ctrlKey || e.metaKey
      if (additive) {
        const nextSelection = selection.includes(id)
          ? selection.filter((s) => s !== id)
          : [...selection, id]
        onSelect(nextSelection)
        if (node.locked) {
          e.preventDefault()
          return
        }
        e.preventDefault()
        lockDrag('canvas')
        const picked = new Set(editSelection(nodes, nextSelection.length ? nextSelection : [id]))
        const pickedNodes = nodes.filter((n) => picked.has(n.id) && !n.hidden && !n.locked)
        if (pickedNodes.length === 0) return
        gestureRef.current = {
          kind: 'move',
          start: pointOnCanvas(e.clientX, e.clientY),
          before: pickedNodes,
          bounds: nodeBounds(pickedNodes),
          moved: false,
        }
        vp.setPointerCapture?.(e.pointerId)
        return
      }
      /**
       * 组合的钻取**延到松手**（PowerPoint 手感）：
       * - 按下时先看"当前选中的是不是就在这条祖先链上"——是就**沿用**它（拖 = 动整组），
       *   不是（没选 / 选的是别处）就当"抓住了最外层组合"；
       * - 真正换选中集的动作挂在 `pendingSelect` 上，**没拖动**才在 `finish` 里生效。
       */
      const chain = ancestorChain(nodes, id)
      const onChain = selection.length === 1 && chain.includes(selection[0])
      const effective = onChain ? selection : [chain[0]]
      const pendingSelect = drillSelection(nodes, id, selection)
      if (node.locked) {
        // 锁定的组件同样要拦掉默认行为：不拦的话从它身上按下拖动会拉出原生文本选择
        e.preventDefault()
        return
      }
      e.preventDefault()
      lockDrag('canvas')
      const handle = (e.target as HTMLElement).closest('.resize-handle') as HTMLElement | null
      if (handle && selection.length > 1) onSelect([id])
      // **组合要整组动**：选中集里可能只有一枚组合，真正要挪的是它自己 + 全部后代
      const moving = new Set(editSelection(nodes, effective))
      const before = nodes.filter((n) => moving.has(n.id) && !n.hidden && !n.locked)
      if (before.length === 0) return
      gestureRef.current = handle
        ? {
            kind: 'resize',
            id,
            dir: (handle.dataset['dir'] as Handle) ?? 'se',
            start: p,
            before,
            moved: false,
          }
        : {
            kind: 'move',
            start: p,
            before,
            bounds: nodeBounds(before),
            moved: false,
            pendingSelect,
          }
      vp.setPointerCapture?.(e.pointerId)
      return
    }
    // 空白：框选（点一下不拖 = 取消选中）
    // **必须拦掉默认行为**：另外两条路（平移、拖动组件）本来就拦了，唯独这条没拦，
    // 于是浏览器从这里开始拉原生文本选择，拖过标尺 / 别栏时把它们的文字一起选蓝
    // （用户 2026-10-10：「框选的时候，会选中页面上其他元素的文字」）。
    e.preventDefault()
    lockDrag('canvas')
    onGuideSelect(null)
    if (!e.shiftKey) onSelect([])
    gestureRef.current = {
      kind: 'marquee',
      start: p,
      base: e.shiftKey ? selection : [],
      moved: false,
    }
    vp.setPointerCapture?.(e.pointerId)
  }

  const showGrid = !preview && settings.gridVisible
  /**
   * 网格层的三个数都要**跟缩放一起算**（用户 2026-10-10："这俩为啥不是矢量的？……能一劳永逸修复吗？"）：
   * - `gridPitch`：画布空间的步长，缩太小就按 2 的幂往上翻（看得见、不糊）；
   * - `hairline` / `dotR`：线宽与点半径除以缩放 → 屏幕上恒约 1px / 0.9px（**描边不跟着缩**）。
   * 注意吸附仍然用没翻倍的 `step` / `row`（翻倍只跳过一些线，位置还是真网格线的子集）。
   */
  const gridPitch = gridStepForZoom(settings.gridSize, scale).step
  const hairline = gridStrokeForZoom(scale, 1)
  const dotR = gridStrokeForZoom(scale, 0.9)

  return (
    <>
      <div
        className="stage-viewport"
        ref={viewportRef}
        data-tool={tool === 'hand' || spaceHeld ? 'hand' : 'select'}
        onPointerDown={onViewportPointerDown}
        onPointerMove={pointerMove}
        onPointerUp={() => finish(true)}
        onPointerCancel={() => finish(false)}
        onContextMenu={(e) => {
          if (preview) return
          // 画布右键一律拦掉原生菜单（这也是"手势要 preventDefault"那条）
          e.preventDefault()
          const el = e.target instanceof HTMLElement ? e.target.closest('[data-node]') : null
          const nodeId = el ? ((el as HTMLElement).dataset['node'] ?? null) : null
          const guideEl = e.target instanceof HTMLElement ? e.target.closest('[data-guide]') : null
          const guideId = guideEl ? ((guideEl as HTMLElement).dataset['guide'] ?? null) : null
          const p = pointOnCanvas(e.clientX, e.clientY)
          onContextMenu({
            x: e.clientX,
            y: e.clientY,
            canvasX: p.x,
            canvasY: p.y,
            nodeId,
            guideId,
          })
        }}
      >
        <div className="paper-host">
          <div
            className="paper-frame"
            ref={frameRef}
            style={{
              width: settings.width * scale,
              height: settings.height * scale,
              // 视口 = 一层变换（J）：页面左上角落在 `pan`（屏幕 px、无界）上。
              // 标尺是 frame 的子元素 → 跟着 pan 走，原点永远对在页面左上角。
              transform: `translate(${pan.x}px, ${pan.y}px)`,
            }}
          >
            {settings.rulers && !preview && (
              <>
                <div
                  className="ruler-x"
                  aria-hidden
                  style={
                    {
                      '--ruler-step': `${50 * scale}px`,
                    } as React.CSSProperties
                  }
                >
                  {Array.from({ length: Math.floor(settings.width / 100) + 1 }, (_, i) => (
                    <span key={i} style={{ left: i * 100 * scale }}>
                      {i * 100}
                    </span>
                  ))}
                </div>
                <div
                  className="ruler-y"
                  aria-hidden
                  style={
                    {
                      '--ruler-step': `${50 * scale}px`,
                    } as React.CSSProperties
                  }
                >
                  {Array.from({ length: Math.floor(settings.height / 100) + 1 }, (_, i) => (
                    <span key={i} style={{ top: i * 100 * scale }}>
                      {i * 100}
                    </span>
                  ))}
                </div>
              </>
            )}

            <div
              className={`canvas ${showGrid ? 'line-grid' : ''}`}
              style={
                {
                  width: settings.width,
                  height: settings.height,
                  // 背景三态：white / transparent（不画）/ 取色盘挑的任意色（可带 alpha）
                  background:
                    settings.background === 'transparent'
                      ? undefined
                      : settings.background === 'white'
                        ? '#ffffff'
                        : settings.background,
                  transform: `scale(${scale})`,
                  /* **矢量化**用：框线 / 把手 / 角点都按 `1/scale` 反着放大，屏幕上恒为定值
                   （用户 2026-10-13："这玩意应该是矢量的，在电脑上是固定粗细，然后上面的
                   正方形应该也是固定大小才对"）。跟网格那条 `gridStrokeForZoom` 同一口径。 */
                  '--inv-scale': `${1 / (scale || 1)}`,
                  '--grid-size': `${gridPitch}px`,
                  '--grid-hairline': `${hairline}px`,
                  '--grid-dot': `${dotR}px`,
                } as React.CSSProperties
              }
              data-testid="canvas"
            >
              {/* 网格层：只有**自由画布**这一种了（2026-10-10 收掉网格布局那一套），
                画法是**细线**（用户同日："点阵也不要了"），描边与疏密都跟缩放一起算。

                **从可用范围开始铺**（用户 2026-10-14："网格应该从可用范围开始画"）：
                把这一层自己 inset 到可用范围即可 —— CSS 背景以元素自身左上角为原点，
                于是网格的相位天然对齐 `(marginLeft, marginTop)`，与吸附基准一致（所见即所吸）。 */}
              {showGrid && (
                <div
                  className="grid-overlay"
                  aria-hidden
                  style={{
                    left: usable.x,
                    top: usable.y,
                    width: usable.w,
                    height: usable.h,
                    right: 'auto',
                    bottom: 'auto',
                  }}
                />
              )}

              {/* 可用范围：外侧压暗 + 一圈虚线框（用户 2026-10-14："边距应该在画布上想办法
                展示出来"）。**只在边距非零时出** —— 全 0 时"可用范围 = 整块画布"，
                再压一层暗只是脏了画面。 */}
              {marginOn && (
                <div className="margin-layer" aria-hidden>
                  <div
                    className="margin-band"
                    style={{ left: 0, top: 0, width: settings.width, height: usable.y }}
                  />
                  <div
                    className="margin-band"
                    style={{
                      left: 0,
                      top: usable.y + usable.h,
                      width: settings.width,
                      height: Math.max(0, settings.height - usable.y - usable.h),
                    }}
                  />
                  <div
                    className="margin-band"
                    style={{ left: 0, top: usable.y, width: usable.x, height: usable.h }}
                  />
                  <div
                    className="margin-band"
                    style={{
                      left: usable.x + usable.w,
                      top: usable.y,
                      width: Math.max(0, settings.width - usable.x - usable.w),
                      height: usable.h,
                    }}
                  />
                  {/* 虚线**逐边**画：边距为 0 的那条不出（用户 2026-10-14）。
                    横边给 width、竖边给 height —— 各自只画自己那一条 border。 */}
                  {edges.top && (
                    <div
                      className="margin-edge margin-edge--top"
                      style={{ left: usable.x, top: usable.y, width: usable.w }}
                    />
                  )}
                  {edges.bottom && (
                    <div
                      className="margin-edge margin-edge--bottom"
                      style={{ left: usable.x, top: usable.y + usable.h, width: usable.w }}
                    />
                  )}
                  {edges.left && (
                    <div
                      className="margin-edge margin-edge--left"
                      style={{ left: usable.x, top: usable.y, height: usable.h }}
                    />
                  )}
                  {edges.right && (
                    <div
                      className="margin-edge margin-edge--right"
                      style={{ left: usable.x + usable.w, top: usable.y, height: usable.h }}
                    />
                  )}
                </div>
              )}

              {/* 组合的选框（在节点**下面**：点成员仍然命中成员，点框内空白才落到框上） */}
              {groupFrames.map(({ node: g, active }) => (
                <div
                  key={`frame-${g.id}`}
                  className={`group-frame${active ? ' is-active' : ''}${g.locked ? ' locked' : ''}`}
                  data-group-frame={g.id}
                  style={{ left: g.x, top: g.y, width: g.w, height: g.h }}
                >
                  {/* 把手只在**当前选中的那个组合**上出（祖先组合只是淡淡标一层）——
                    跟普通组件的选中框长得一样，拖它 = 整组按比例缩放（PowerPoint 口径）。 */}
                  {active &&
                    !g.locked &&
                    HANDLES.map((dir) => (
                      <span key={dir} className="resize-handle" data-dir={dir} />
                    ))}
                </div>
              ))}

              {visible.map((n) => {
                const isSelected = selection.includes(n.id)
                const imageUrl =
                  n.kind === 'image' ? imageUrls[(n.props as { src: string }).src] : undefined
                return (
                  <div
                    key={n.id}
                    className={`node kind-${n.kind}${isSelected ? ' selected' : ''}${n.locked ? ' locked' : ''}`}
                    data-node={n.id}
                    style={{ left: n.x, top: n.y, width: n.w, height: n.h }}
                    onDoubleClick={(e) => {
                      e.stopPropagation()
                      if (preview) return
                      onSelect([n.id])
                      onOpenData(n.id)
                    }}
                  >
                    {/* **填充**（迁移 041）：一条 CSS 背景值，画在内容**下面**那一层 ——
                      文本 / 图片 / 分割线各自的内容照旧，填充只是给它垫一个底。
                      没设过填充（老数据）就完全不画这一层。 */}
                    {n.fill && (
                      <div className="node-fill" style={{ background: n.fill }} aria-hidden />
                    )}
                    <div className="node-content">{nodeBody(n, imageUrl)}</div>
                    <div className="node-label">
                      <DbIcon name={nodeIcon(n)} />
                      {nodeTypeLabel(n)}
                    </div>
                    <div className="size-label">
                      {round(n.w)} × {round(n.h)}
                    </div>
                    {isSelected &&
                      !n.locked &&
                      HANDLES.map((dir) => (
                        <span key={dir} className="resize-handle" data-dir={dir} />
                      ))}
                  </div>
                )
              })}

              {visible.length === 0 && (
                <div className="empty-canvas">
                  <DbIcon name="layout" />
                  <span>从工具栏「新增」添加组件开始搭建</span>
                  <small>文本 / 图片 / 分隔线</small>
                </div>
              )}

              {multiBounds && (
                <div
                  className="multi-bounds"
                  style={{
                    left: multiBounds.x,
                    top: multiBounds.y,
                    width: multiBounds.w,
                    height: multiBounds.h,
                  }}
                />
              )}
              {/* 用户参考线**不在这里**：它画在 `.paper-host` 那一层（见下面），
                这样线才能横跨整个编辑视图、而不是止步于页面矩形。 */}
              {guides.v != null && <div className="guide vertical" style={{ left: guides.v }} />}
              {guides.h != null && <div className="guide horizontal" style={{ top: guides.h }} />}
              {marquee && (
                <div
                  className="marquee"
                  style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }}
                />
              )}

              {/* AI 待确认改动的高亮（④）：画在缩放层里，所以边框要按 `--inv-scale`
                反算，任何缩放档都是恒定的屏幕粗细（跟选中框同一条规矩）。
                纯展示：没有 `data-node`，不参与命中，也不进 `layout.nodes`。 */}
              {!preview &&
                aiPreview?.map((change) => (
                  <div
                    key={`ai-${change.kind}-${change.id}`}
                    className={`ai-change ai-change--${change.kind}`}
                    data-ai-change={change.id}
                    style={{
                      left: change.rect.x,
                      top: change.rect.y,
                      width: change.rect.w,
                      height: change.rect.h,
                    }}
                  >
                    <span className="ai-change__tag">{AI_CHANGE_TAG[change.kind]}</span>
                  </div>
                ))}
            </div>
          </div>

          {/* **用户参考线**（参考线）：画在 `.paper-host` 这一层 —— host 盖住整个编辑视图，
            所以纵线撑满它的上下、横线撑满左右，**横跨整个编辑视图**，而不是止步于页面矩形。
            位置仍是**画布坐标**：屏幕位置 = `pan + pos × scale`，所以平移、缩放之后依旧钉在
            页面的同一个位置上（`pan` 就是那层变换本身，不用再量 `offsetLeft`）。
            不是组件：没有 `data-node`、不进框选（`marqueeHits` 只看 nodes）、不进
            `layout.nodes`。预览里不画。 */}
          {!preview &&
            userGuides.map((g) => {
              // 每条参考线自己的颜色（没设 → 默认强调蓝，老数据长相不变）；交给 CSS 的
              // `--guide-color`，选中 / 拖动那些状态也在它上面成立。自定义属性不在
              // `CSSProperties` 的键里，所以用 spread 塞进去（断言 + spread 都不触发多余属性检查）。
              const vars = { '--guide-color': guideColor(g) } as unknown as React.CSSProperties
              return (
                <div
                  key={g.id}
                  className={`user-guide ${g.axis === 'v' ? 'vertical' : 'horizontal'}${
                    selectedGuide === g.id ? ' is-selected' : ''
                  }${draggingGuide === g.id ? ' is-dragging' : ''}`}
                  data-guide={g.id}
                  style={
                    g.axis === 'v'
                      ? { ...vars, left: pan.x + g.pos * scale }
                      : { ...vars, top: pan.y + g.pos * scale }
                  }
                />
              )
            })}
        </div>
      </div>
      {/* 拖动参考线时**跟着光标**的相对位置标签（0 = 页面中心，±px）；hover 不出（用户 2026-10-13）。
        画在视口外面：`position:fixed` 挂在视口坐标系里，不跟着 pan 走。 */}
      {!preview &&
        draggingGuide &&
        guideLabelAt &&
        (() => {
          const g = userGuides.find((x) => x.id === draggingGuide)
          if (!g) return null
          const limit = g.axis === 'v' ? settings.width : settings.height
          return (
            <span
              className="user-guide-label"
              data-testid="guide-drag-label"
              style={{ left: guideLabelAt.x, top: guideLabelAt.y }}
            >
              {guideOffsetLabel(guideOffset(g.pos, limit))}
            </span>
          )
        })()}
      {/* 缩略图挂在画布之外（挂在 `.paper-host` 里会跟着 pan 走），右下角悬浮 */}
      {/* 外壳展开 / 收起那一程不画（栏宽每帧都在变，它只会一闪一闪，用户 2026-11-16）。 */}
      {!preview && minimapOn && !layoutAnimating && (
        <CanvasMinimap
          pageW={settings.width}
          pageH={settings.height}
          nodes={visible.map((n) => ({ id: n.id, x: n.x, y: n.y, w: n.w, h: n.h }))}
          visible={visibleRect}
          onPan={panTo}
          onPanBy={panBy}
        />
      )}
    </>
  )
}
