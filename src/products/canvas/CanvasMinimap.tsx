import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * CanvasMinimap — 画布右下角的**缩略图**（整页缩略 + 当前视区框，拖框即移动视区）。
 *
 * 用户 2026-10-10："当画布放大，只显示部分的时候，能不能在右下方显示一个缩略图啊，整个页面的缩略图，
 * 然后现在的视区显示了哪一块的内容，然后缩略图可以通过移动视区，来移动视区的展示的位置？……
 * 只要视区没有 100% 展示看板，就显示"。
 *
 * 三条口径：
 * - **只在看不全的时候出现**（`visible === null` 就不渲染，见 `PageCanvas` 里的判定）；
 * - 坐标一律是**画布像素**（缩略图自己按比例 `k` 缩）；
 * - **按在视区框里 = 抓住框**（相对拖动，**按下不跳**）；**按在框外 = 重新定位**
 *   （把点到的位置移到视区中心，然后继续相对拖）。用户 2026-10-13：
 *   "点击缩略图，是先感觉像是重新定位了，而不是直接选中视区，然后进行拖动"。
 *
 * **拖动只认"按住"**（用户 2026-10-13："鼠标移动上去就直接动视区了，体验感很不好"）：
 * 单纯 hover 一律不动；`pointerdown` 之后才进入拖动，`pointerup` / `pointercancel` 结束。
 *
 * **拖动状态必须扛得住重渲染**（用户 2026-10-13 复测："基本上都有概率发生丢 dragging"）：
 * - 起拖时把这次拖动的几何（缩略图矩形 + 比例）与**上一个指针位置**缓存下来；
 * - 真正的指针来源是**挂在 window 上的 `pointermove` / `pointerup` / `pointercancel`**
 *   （挂一次、拖完才摘）：元素被 React 替换 / 隐藏、capture 丢了，事件照样冒到 window，拖动不断。
 */
export interface MinimapVisible {
  x: number
  y: number
  w: number
  h: number
}

const MINIMAP_W = 168
/** 视区框画出来的**最小边长**（太小了看不见也抓不住） */
const MIN_BOX = 6
/** 命中"框内"的容差（缩略图 px）：擦着框边按下去也算抓住，不至于误触发重新定位 */
const HIT_TOLERANCE = 2

export function CanvasMinimap({
  pageW,
  pageH,
  nodes,
  visible,
  onPan,
  onPanBy,
}: {
  pageW: number
  pageH: number
  /** 只画位置与尺寸：缩略图不需要知道组件是什么 */
  nodes: { id: string; x: number; y: number; w: number; h: number }[]
  /** 当前可见区（画布坐标）；`null` = 整页都看得见 → 不显示缩略图 */
  visible: MinimapVisible | null
  /** 把画布上的这个点移到视区中心（**按在框外**时的"重新定位"） */
  onPan: (cx: number, cy: number) => void
  /**
   * 把视口**相对**移动这么多**画布像素**（**按在框里**时"抓住框拖"）：
   * `dxPage > 0` = 框往右拖 = 看更右边的页面内容。
   */
  onPanBy: (dxPage: number, dyPage: number) => void
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const paperRef = useRef<HTMLDivElement | null>(null)
  /**
   * 正在拖：**ref**（跨渲染存活）。渲染路径里没有任何地方清它 ——
   * 只有"松手 / 取消"与卸载才清（别在 effect / cleanup 里顺手清，那正是丢 dragging 的来源）。
   */
  const dragging = useRef(false)
  /** 这次拖动的几何：按下那一刻的缩略图矩形 + 比例（缓存下来，元素被重建 / 隐藏也照样换算）。 */
  const dragGeom = useRef<{ rect: DOMRect; k: number } | null>(null)
  /** 上一个指针位置（画布坐标）—— 相对拖动只认相邻两次的差。 */
  const dragLast = useRef<{ x: number; y: number } | null>(null)
  /** 拖动期间挂在 **window** 上的监听（null = 没在拖）。 */
  const detach = useRef<(() => void) | null>(null)
  /** 宿主回调放 ref：window 监听器"挂一次、拖完才摘"，永远读最新值。 */
  const onPanRef = useRef(onPan)
  onPanRef.current = onPan
  const onPanByRef = useRef(onPanBy)
  onPanByRef.current = onPanBy
  /** 只给外观用（`is-dragging`：抓取光标 + 视区框的高亮态）；几何一律走上面的 ref。 */
  const [draggingUi, setDraggingUi] = useState(false)
  const k = MINIMAP_W / Math.max(1, pageW)
  const kRef = useRef(k)
  kRef.current = k
  const h = Math.round(pageH * k)
  /** 画出来的视区框在画布坐标里的右下角（`MIN_BOX` 下限要算进去，命中判定要跟眼睛看到的一致）。 */
  const boxRight = visible ? visible.x + Math.max(MIN_BOX, visible.w * k) / k : 0
  const boxBottom = visible ? visible.y + Math.max(MIN_BOX, visible.h * k) / k : 0

  /** 结束这次拖动（摘监听 + 清状态）。没在拖时是**空操作** —— 多余的 pointerup 不算数。 */
  const endDrag = useCallback(() => {
    dragging.current = false
    dragGeom.current = null
    dragLast.current = null
    detach.current?.()
    detach.current = null
    setDraggingUi(false)
  }, [])

  /**
   * 起拖：这个手势归缩略图**独占**。
   *
   * - `stopPropagation` + `preventDefault`：画布那一层（平移 / 框选）不再接这个手势
   *   （平移工具下它本来会抢 capture），也不从按下那一刻拉原生文本选择；
   * - **按在视区框里**：抓住框，按下**不移动**，之后每次 `pointermove` 只走相邻两次的差
   *   （第一下位移 = 指针位移，没有跳）；
   * - **按在框外**：明确的"重新定位" —— 把点到的位置移到视区中心（这一下是有意的跳），
   *   之后同样是相对拖；
   * - `setPointerCapture` 只是锦上添花：**不**把指针流押在它身上；
   * - **真正的来源是 window 上的监听**（见下）——元素被重建 / 移除、capture 丢了，拖动不会断；
   * - **重入保护**：已经在拖时，第二次 `pointerdown` 直接忽略。
   */
  const startDrag = useCallback(
    (e: React.PointerEvent) => {
      e.stopPropagation()
      e.preventDefault()
      if (dragging.current) return
      const r = ref.current?.getBoundingClientRect()
      if (!r || !visible) return
      const kk = kRef.current
      const px = (e.clientX - r.left) / kk
      const py = (e.clientY - r.top) / kk
      dragging.current = true
      dragGeom.current = { rect: r, k: kk }
      dragLast.current = { x: px, y: py }
      const tol = HIT_TOLERANCE / kk
      const inside =
        px >= visible.x - tol &&
        px <= boxRight + tol &&
        py >= visible.y - tol &&
        py <= boxBottom + tol
      // 按在框外才重新定位（按在框里 = 抓住它，什么都不跳）
      if (!inside) onPanRef.current(px, py)
      setDraggingUi(true)
      const onMove = (ev: PointerEvent) => {
        if (!dragging.current) return
        // 只有**按住**才动：`buttons === 0` 是 hover（用户 2026-10-13："鼠标移动上去就直接动视区了"）
        if (ev.buttons === 0) {
          endDrag()
          return
        }
        const g = dragGeom.current
        const last = dragLast.current
        if (!g || !last) return
        const nx = (ev.clientX - g.rect.left) / g.k
        const ny = (ev.clientY - g.rect.top) / g.k
        onPanByRef.current(nx - last.x, ny - last.y)
        dragLast.current = { x: nx, y: ny }
      }
      const onUp = () => endDrag()
      window.addEventListener('pointermove', onMove, { passive: false })
      window.addEventListener('pointerup', onUp)
      window.addEventListener('pointercancel', onUp)
      detach.current = () => {
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        window.removeEventListener('pointercancel', onUp)
      }
      // **最后**才试 capture，而且吞掉异常：它只是锦上添花 —— 拿不到（合成事件 / 指针已失效）
      // 也必须照常拖，window 监听才是来源。放在最后还有个好处：万一它抛，监听已经挂好了。
      try {
        e.currentTarget.setPointerCapture?.(e.pointerId)
      } catch {
        // 忽略：window 监听兜住整个拖动
      }
    },
    [boxBottom, boxRight, endDrag, visible],
  )

  // 卸载兜底：只摘监听、只清 ref（卸载后再 setState 没有意义）
  useEffect(
    () => () => {
      dragging.current = false
      dragGeom.current = null
      dragLast.current = null
      detach.current?.()
      detach.current = null
    },
    [],
  )

  /**
   * **缩略真实内容**（用户 2026-10-10："现在缩放的太抽象了，能不能缩略真实的内容？"）：
   * 把画布那颗 DOM **克隆**进来、整体 `transform: scale(k)` —— 这样缩略图里就是真内容
   * （文字、图片、分隔线都是真的），而且**不用再写一套节点渲染**（写两套迟早会飘）。
   *
   * 两个坑：
   * - **别每帧克隆**：拖动时每帧都重渲染，克隆整颗画布会卡 → 用**签名**挡住（每枚的
   *   id/位置/尺寸 + 页面尺寸 + 比例没变就不重克隆）。**不能放 rAF 里**：探针的虚拟时间
   *   不投递 rAF（跟 ResizeObserver 一样），那样缩略图在探针里永远不出现；
   * - **网格层要去掉**：它写的是画布像素的描边，再缩 k 倍就成了一层灰。
   */
  const sig = `${pageW}x${pageH}@${k}|${nodes.map((n) => `${n.id}:${n.x},${n.y},${n.w},${n.h}`).join(';')}`
  const lastSig = useRef('')
  useEffect(() => {
    // 签名没变**且克隆还在**才跳过：StrictMode 会把子树卸载再挂载，光看签名会误判成"已经克隆过"
    if (lastSig.current === sig && paperRef.current?.querySelector('.minimap__clone')) return
    const dst = paperRef.current
    const canvas = document.querySelector('.canvas')
    if (!dst || !canvas) return

    const build = () => {
      const clone = canvas.cloneNode(true) as HTMLElement
      clone
        .querySelectorAll(
          '.grid-overlay, .resize-handle, .node-size, .node-label, .guide, .marquee, .multi-bounds',
        )
        .forEach((el) => el.remove())
      // **去掉 `.canvas` 类**：否则全仓会多出一颗 `.canvas`，选择器（含测试与探针）会数错；
      // 内容靠里面的 `.node` 自己的类，外观由 `.minimap__clone` 给。
      clone.classList.remove('canvas')
      clone.classList.add('minimap__clone')
      clone.style.transform = `scale(${k})`
      // **换掉上一颗克隆**（不清掉的话每重建一次就叠一层）
      dst.querySelectorAll('.minimap__clone').forEach((el) => el.remove())
      // **插成第一个孩子**（不能用 replaceChildren：那会把 React 管的视区框一起删掉）
      dst.insertBefore(clone, dst.firstChild)
      lastSig.current = sig
    }

    // **首帧同步**（探针的虚拟时间不投递 rAF，同步才量得到），之后用 **rAF 合并**：
    // 一次渲染里最多克隆一次 → 拖动时是"每帧一次"的实时感，又不会一次渲染克隆好几遍。
    // 用户 2026-10-10："好像还是不是实时的" —— 原来用了 160ms 防抖，手感就是"慢半拍"。
    if (!dst.querySelector('.minimap__clone')) {
      build()
      return
    }
    const raf = window.requestAnimationFrame(build)
    return () => window.cancelAnimationFrame(raf)
  })

  if (!visible) return null

  return (
    <div
      className={`minimap${draggingUi ? ' is-dragging' : ''}`}
      ref={ref}
      role="group"
      aria-label="页面缩略图"
      data-testid="minimap"
      // 只挂 pointerdown：move / up / cancel 一律走 window 监听（扛得住重渲染，见上）
      onPointerDown={startDrag}
    >
      <div className="minimap__paper" ref={paperRef} style={{ width: MINIMAP_W, height: h }}>
        {/* 里面**只有克隆体**（由上面的 effect 塞进来）。原来还铺了一排 `.minimap__node` 灰块当
            占位 —— 它们是 React 子节点、DOM 顺序在克隆体**之后**，于是把真内容整片盖住了
            （用户 2026-10-10："不是真的小页面，就是个灰块"）。 */}
        <div
          className="minimap__view"
          style={{
            left: visible.x * k,
            top: visible.y * k,
            width: Math.max(MIN_BOX, visible.w * k),
            height: Math.max(MIN_BOX, visible.h * k),
          }}
        />
      </div>
    </div>
  )
}
