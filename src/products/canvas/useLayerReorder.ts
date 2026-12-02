import { useCallback, useEffect, useRef, useState } from 'react'
import type { PageNode } from '../../lib/pageLayoutApi'
import { dropIndexAt } from '../../lib/pageEditor/layers'
import { attachDragGhost, type DragGhost } from '../../lib/dragGhost'
import { lockDrag, unlockDrag } from '../../lib/splitterDrag'

/**
 * 图层行的**拖动排序**手势（2026-11-10 从 `DashLeftPanel` 抽出来，两个落点共用一份）。
 *
 * 为什么必须抽：这份手势里全是踩过的坑（window 收尾、虚影作用域链、按父筛兄弟、阈值判点选），
 * 复制第二份就等着其中一份悄悄坏掉 —— 而现在有**两个**地方要拖动排序：
 * 「图层」页签那一份列表，和组件面板里的**组合视图**（用户 2026-11-10：
 * "这里的拖动调整顺序怎么删掉了，补上，样式也跟图层的一样"）。
 *
 * 三件事（与画布、侧栏那些拖动手势同一条口径）：
 * ① 按下就 `preventDefault()`（不然拖过行里的名字会把它选蓝 —— 这个 bug 报过 n 遍）；
 * ② 真拖起来才 `lockDrag('layer')`（整窗禁选 + 抓手）；
 * ③ 收尾一定 `unlockDrag()` + 收掉虚影 —— 监听挂在 **window** 上（行内 `pointerup` 会漏）。
 *
 * 语义：拖过阈值 = 排序（`onReorder(id, to)`，`to` 是**同一个父**的兄弟之间的插入位，
 * 面板序）；没拖过 = 点选（`onTap(id, additive)`，`additive` = 按下时带了 Shift / ⌘ / Ctrl）。
 */
export interface LayerDrag {
  id: string
  /** 插入位（0..n，按拖动前**同一父**的兄弟算，面板序） */
  index: number
  /** 横线在滚动容器里的 y */
  lineY: number
}

/** 指针纵向走这么多像素才算"拖"，否则还是"点选" */
const DRAG_MIN = 4

export interface UseLayerReorderOptions {
  /** 整页节点：判"是不是同一个父的兄弟"要用它（不是屏幕上的那一份子树） */
  nodes: PageNode[]
  /** 列表容器（横线画在它里面、插入位相对它的 top 算） */
  listRef: React.RefObject<HTMLElement | null>
  onReorder: (id: string, to: number) => void
  onTap: (id: string, additive: boolean) => void
  /** 虚影克隆要带的祖先链（默认画布那两截） */
  ghostScope?: string
}

export function useLayerReorder({
  nodes,
  listRef,
  onReorder,
  onTap,
  ghostScope = 'dash left--pane',
}: UseLayerReorderOptions): {
  drag: LayerDrag | null
  onRowPointerDown: (e: React.PointerEvent, id: string) => void
} {
  /** 按下那一刻（带上 Shift 那类"加选"修饰符）；松手时没超过阈值就是"点选"，不是拖动 */
  const pressed = useRef<{ id: string; y: number; additive: boolean } | null>(null)
  const [drag, setDrag] = useState<LayerDrag | null>(null)
  /** `drag` 的镜像：window 上的监听只建一次，读 state 会读到按下那一刻的旧闭包。 */
  const dragRef = useRef<LayerDrag | null>(null)
  /** 按下那一行（挂虚影要用它，window 事件里拿不到 `currentTarget`）。 */
  const dragRow = useRef<HTMLElement | null>(null)
  const moveRef = useRef<((e: PointerEvent) => void) | null>(null)
  const upRef = useRef<(() => void) | null>(null)
  const applyDrag = (next: LayerDrag | null) => {
    dragRef.current = next
    setDrag(next)
  }
  /** 跟随指针的虚影（与侧栏 / 数据集详情同一套，见 `lib/dragGhost`）。 */
  const ghost = useRef<DragGhost | null>(null)

  /**
   * 手势挂在 **window** 上，而不是行的 `onPointerMove/Up`（用户 2026-11-09：
   * "拖动动画有 bug，会留在上面"）。行内那套依赖 `setPointerCapture` —— 指针一离开这一行
   * （拖到列表外、拖到别的栏上）或者行被重渲染换掉，`pointerup` 就收不到，
   * 虚影（`attachDragGhost` 挂在 body 上）于是永远留在屏幕上。
   * 挂 window 之后：在哪里松手都算收尾，`pointercancel` 也一并兜住。
   */
  const detachWindow = useCallback(() => {
    if (moveRef.current !== null) window.removeEventListener('pointermove', moveRef.current)
    if (upRef.current !== null) {
      window.removeEventListener('pointerup', upRef.current)
      window.removeEventListener('pointercancel', upRef.current)
    }
    moveRef.current = null
    upRef.current = null
  }, [])

  function onRowPointerDown(e: React.PointerEvent, id: string) {
    if (e.button !== 0) return
    // 行里那两枚按钮（锁定 / 可视）自己管事，别把它们按成拖动
    if (e.target instanceof HTMLElement && e.target.closest('button')) return
    e.preventDefault()
    pressed.current = { id, y: e.clientY, additive: e.shiftKey || e.ctrlKey || e.metaKey }
    dragRow.current = e.currentTarget as HTMLElement
    detachWindow()
    const move = (ev: PointerEvent) => onRowPointerMove(ev)
    const up = () => {
      detachWindow()
      onRowPointerUp()
    }
    moveRef.current = move
    upRef.current = up
    window.addEventListener('pointermove', move, { passive: true })
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  function onRowPointerMove(e: PointerEvent) {
    const p = pressed.current
    const row = dragRow.current
    if (!p || row === null) return
    if (dragRef.current === null && Math.abs(e.clientY - p.y) < DRAG_MIN) return
    const list = listRef.current
    if (!list) return
    if (dragRef.current === null) {
      lockDrag('layer')
      // 带上作用域链：虚影挂 body 上，不带这两层就吃不到画布的样式与 token（图标会糊成一团）。
      // 行的度量写在 `.dash .left--pane .layer-row`，所以 `.left--pane` 也得在链上。
      ghost.current = attachDragGhost(row, e.clientX, e.clientY, { scope: ghostScope })
    }
    ghost.current?.move(e.clientX, e.clientY)
    // 插入位只在**同一个父**的兄弟之间算：拖动不改归属（换父靠成组 / 取消组合），
    // 所以横线的位置也只在兄弟之间挑。
    const parentId = nodes.find((n) => n.id === p.id)?.group_id ?? null
    // 只认同一个父、**且这一帧还在数据里**的行：收起组合的子层仍留在 DOM 里（动画要收），
    // 里面可能有已经被删掉的旧行 —— 它们不能算进兄弟，否则插入位会算偏。
    const sibRects = Array.from(list.querySelectorAll<HTMLElement>('[data-layer]'))
      .filter((el) => {
        const n = nodes.find((x) => x.id === el.dataset['layer'])
        return !!n && (n.group_id ?? null) === parentId
      })
      .map((el) => el.getBoundingClientRect())
    const to = dropIndexAt(sibRects, e.clientY)
    const listTop = list.getBoundingClientRect().top
    const edge = sibRects[to]?.top ?? sibRects[sibRects.length - 1]?.bottom ?? listTop
    applyDrag({ id: p.id, index: to, lineY: edge - listTop })
  }

  function onRowPointerUp() {
    const p = pressed.current
    const current = dragRef.current
    pressed.current = null
    dragRow.current = null
    ghost.current?.remove()
    ghost.current = null
    unlockDrag()
    if (!p) return
    // 拖过：提交插入位（宿主走同一条 commitEdit，可撤销）；没拖过：就是点选
    if (current !== null) {
      applyDrag(null)
      onReorder(p.id, current.index)
      return
    }
    onTap(p.id, p.additive)
  }

  // 面板被卸载（切页签 / 收起这一栏）时，虚影必须跟着走 —— 它挂在 body 上，不会自己消失。
  useEffect(() => {
    return () => {
      detachWindow()
      ghost.current?.remove()
      ghost.current = null
      unlockDrag()
    }
  }, [detachWindow])

  return { drag, onRowPointerDown }
}
