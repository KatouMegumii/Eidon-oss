/**
 * 列表「按住一行拖动换顺序」的手势（用户 2026-11-06，侧栏项目列表）。
 *
 * 三条铁律（AGENTS「拖动 / 框选不许把文字选蓝」）：
 *   ① 按下就 `preventDefault()`（浏览器从那一刻开始拉原生文本选择）；
 *   ② 拖动真正开始时 `lockDrag('layer')`（整窗禁选 + 抓取光标；与图层树拖行同一档，
 *      `lib/splitterDrag.ts` 是唯一那把锁）；
 *   ③ 容器自己 `user-select: none`（`.ws-sidebar__project-list`）。
 *
 * 拖动的**结果**用纯函数算（`lib/listReorder` 的 `reorderWithinGroups`），这里只管手感：
 * 起点、阈值、跟手位置、插入位、松手提交，以及"拖完别把点击也当成展开/收起"。
 *
 * 行元素通过 `[data-reorder-id]` 认领 —— 不认类名（类名是样式的事）。
 */
import { useCallback, useRef, useState } from 'react'
import { lockDrag, unlockDrag } from './splitterDrag'
import { dropIndexAt, reorderWithinGroups } from './listReorder'
import { attachDragGhost, type DragGhost } from './dragGhost'

/** 超过这个位移才算"拖"（否则就是一次点击：项目行点一下是展开 / 收起）。 */
const DRAG_MIN_PX = 4

export interface ReorderDragState {
  id: string
  /** 指针的 y（用于虚影跟手）。 */
  y: number
  /** 插入位（同组渲染顺序里的下标，0..组内行数）。 */
  slot: number
  /** 插入线在容器里的 y（画横线用）。 */
  lineY: number
}

interface Options {
  /** 关掉时完全不接手势（比如按"最近更新"排序时顺序不由用户定）。 */
  enabled: boolean
  /** 当前渲染顺序（含所有分组）。 */
  ids: readonly string[]
  /** 一行属于哪一组：拖动只在同组内换位置。 */
  groupOf: (id: string) => number
  /** 松手：给出完整的新顺序（调用方负责落库）。 */
  onDrop: (next: string[]) => void
  /**
   * 「按下又松手、中间没拖过」= 一次点击。
   *
   * 为什么点击不交给 `click` 事件：按下那一刻必须 `preventDefault()`（不然拖动会把行里的
   * 文字选蓝），而 WKWebView 里被 preventDefault 的 pointerdown 常常**连带吞掉 click** ——
   * 行内的可点区域又是 `<button>`，结果就是"点了没反应"（2026-11-06 用户报的）。
   * 所以在 pointerup 里判定：没拖动就是点击。键盘的 Enter / Space 仍走元素的 onClick。
   */
  onTap?: (id: string) => void
}

export function useReorderDrag({ enabled, ids, groupOf, onDrop, onTap }: Options) {
  /** 列表容器（三种调用都是一个 `<div>`）。 */
  const containerRef = useRef<HTMLDivElement | null>(null)
  const pressed = useRef<{ id: string; y: number; el: HTMLElement } | null>(null)
  const ghost = useRef<DragGhost | null>(null)
  /** 刚拖完的那一次点击要吞掉（浏览器会在 pointerup 之后补一个 click）。 */
  const swallowClick = useRef(false)
  const [drag, setDrag] = useState<ReorderDragState | null>(null)
  const dragRef = useRef<ReorderDragState | null>(null)

  const setDragState = (next: ReorderDragState | null) => {
    dragRef.current = next
    setDrag(next)
  }

  /** 同组的行（按渲染顺序），只用来算插入位与横线的位置。 */
  const groupRects = (id: string) => {
    const container = containerRef.current
    if (!container) return []
    const group = groupOf(id)
    return Array.from(container.querySelectorAll<HTMLElement>('[data-reorder-id]'))
      .filter((el) => {
        const rowId = el.dataset['reorderId']
        return !!rowId && groupOf(rowId) === group
      })
      .map((el) => el.getBoundingClientRect())
  }

  const onRowPointerDown = (e: React.PointerEvent<HTMLElement>, id: string) => {
    /**
     * **每一次按下都先把上一次的清掉**。
     *
     * 手势的收尾只有 `pointerup` 一条路，而它在 WKWebView 里可能收不到（拖出窗口 /
     * 手势被打断 / 元素在途中重挂）。留下的旧 `pressed` 会在**下一次**按下时被当成
     * "刚点了一下"——按在 ⋯ / 置顶上时表现就是"按钮没反应，反而跳走了"（2026-11-06）。
     */
    pressed.current = null
    if (!enabled || e.button !== 0) return
    /**
     * 行里的**动作按钮**（+ / ⋯ / 置顶）自己管事，别把它们按成拖动 —— 但只认显式标记
     * `data-no-drag`，不能"凡是 button 都跳过"：会话行的可点区域**本身就是**一个 button
     * （标题按钮），一刀切会让会话永远拖不动（2026-11-06 用户报的）。
     *
     * **判据是 `Element`（含 SVG），不是 `HTMLElement`**（2026-11-06 第二个真因）：
     * 按钮里的图标是 lucide 的 `<svg><circle/></svg>`，真浏览器点击命中的是那个 SVG 子节点，
     * `e.target` 是 `SVGElement` —— 写 `instanceof HTMLElement` 会让守卫整个失效：手势被行接管、
     * `preventDefault()` 吞掉 click、松手又按"没拖 = 点击"打开会话。表现就是
     * "⋯ / 置顶点不动，反而跳走了"。jsdom 的 `userEvent.click(button)` 把事件派在 button 自己身上，
     * 所以单测全绿 —— 这条必须在真浏览器（`e2e/sidebarSessionRow.spec.ts`）里钉。
     */
    if (e.target instanceof Element && e.target.closest('[data-no-drag]')) return
    e.preventDefault()
    // 虚影克隆**整行**（`[data-reorder-id]` 那一层），不是按下的那个按钮：
    // 会话行的可点区域是行里的标题按钮，克隆按钮只会得到光秃秃一行字。
    const row = e.currentTarget.closest<HTMLElement>('[data-reorder-id]') ?? e.currentTarget
    pressed.current = { id, y: e.clientY, el: row }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }

  const onRowPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const p = pressed.current
    if (!p) return
    const current = dragRef.current
    if (!current && Math.abs(e.clientY - p.y) < DRAG_MIN_PX) return
    const container = containerRef.current
    if (!container) return

    if (!current) {
      lockDrag('layer')
      // 虚影：克隆被拖的那一行跟着指针走（与数据集详情同一套视觉，见 `lib/dragGhost`）。
      ghost.current = attachDragGhost(p.el, e.clientX, e.clientY)
    }
    ghost.current?.move(e.clientX, e.clientY)
    const rects = groupRects(p.id)
    const slot = dropIndexAt(rects, e.clientY)
    const containerTop = container.getBoundingClientRect().top
    const edge = rects[slot]?.top ?? rects[rects.length - 1]?.bottom ?? containerTop
    setDragState({ id: p.id, y: e.clientY, slot, lineY: edge - containerTop })
  }

  const finish = (commit: boolean) => {
    const p = pressed.current
    const current = dragRef.current
    pressed.current = null
    if (current) {
      // 拖过：吞掉随后的 click（否则松手就把项目收起 / 展开了）。
      swallowClick.current = true
      if (commit) onDrop(reorderWithinGroups(ids, p!.id, current.slot, groupOf))
    } else if (p && commit && onTap) {
      // 没拖 = 点击（理由见 `onTap` 的注释）。同样吞掉随后那个 click，避免开两次。
      swallowClick.current = true
      onTap(p.id)
    }
    ghost.current?.remove()
    ghost.current = null
    setDragState(null)
    unlockDrag()
  }

  /** 行上的 onClick 先问它：true = 这次点击是拖动的尾巴，别当点击处理。 */
  const takeClickGuard = useCallback(() => {
    if (!swallowClick.current) return false
    swallowClick.current = false
    return true
  }, [])

  return {
    containerRef,
    drag,
    /** 正在拖的那一行（调用方据此给行加 `data-dragging`）。 */
    draggingId: drag?.id ?? null,
    onRowPointerDown,
    onRowPointerMove,
    onRowPointerUp: () => finish(true),
    onRowPointerCancel: () => finish(false),
    takeClickGuard,
  }
}
