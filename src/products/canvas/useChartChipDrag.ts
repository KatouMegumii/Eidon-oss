import { useEffect, useRef, useState } from 'react'
import type { FieldChannel } from './ChartFieldGroup'
import { attachDragGhost, type DragGhost } from '../../lib/dragGhost'
import { lockDrag, unlockDrag } from '../../lib/splitterDrag'

/**
 * 字段 chip 的**拖动排序 / 跨组搬家**手势（2026-11-20）。
 *
 * 为什么不用 HTML5 拖放：Tauri 的窗口默认开着「拖文件进窗口」（`dragDropEnabled`），
 * 它会把 WebView 里的 HTML5 拖放截走 —— 浏览器里拖得动、App 里一动不动（用户 2026-11-20：
 * "这个拖动现在其实是不能用的"）。所以和画布节点 / 图层行一样，改走**指针事件**：
 * 按下记起点，移动超阈值才起拖，收尾挂在 **window** 上（松手在窗口外也收得到）。
 *
 * 三件事与仓里其它拖动手势同一口径（`useLayerReorder` / `useSplitter`）：
 * ① 按下就 `preventDefault()`（不然拖过名字会把它选蓝）；
 * ② 真拖起来才 `lockDrag('layer')` + 挂一枚跟着指针的虚影；
 * ③ 收尾一定 `unlockDrag()` + 收掉虚影。
 *
 * 落点：用 `elementFromPoint` 找指针下的那张分组卡，再按每枚 chip 的中线算插入位 ——
 * 于是「组内排序」和「行 ⇄ 列互拖」是同一段代码，跨组能不能放由宿主（`dropAt`）判。
 */
/** 能拖的三条通道：与 `FieldChannel` 同一条口径（只多一个类型别名，读起来知道是"落点通道"）。 */
export type ChipChannel = FieldChannel

export interface ChipDragState {
  channel: ChipChannel
  name: string
}

export interface ChipDropHint {
  channel: ChipChannel
  index: number
}

/** 指针走这么多像素才算"拖"，否则还是一次点击。 */
const DRAG_MIN = 4

/** 两种角色不能混：行 / 列放维度，值放指标。 */
function sameRole(a: ChipChannel, b: ChipChannel): boolean {
  return (a === 'values') === (b === 'values')
}

export function useChartChipDrag({
  onDrop,
}: {
  onDrop: (target: ChipChannel, index: number) => void
}): {
  drag: ChipDragState | null
  hint: ChipDropHint | null
  /** 挂在 chip 的拖动把手上。 */
  onGripPointerDown: (e: React.PointerEvent, channel: ChipChannel, name: string) => void
} {
  const [drag, setDrag] = useState<ChipDragState | null>(null)
  const [hint, setHint] = useState<ChipDropHint | null>(null)
  const dragRef = useRef<ChipDragState | null>(null)
  const hintRef = useRef<ChipDropHint | null>(null)
  const pressed = useRef<{ channel: ChipChannel; name: string; y: number } | null>(null)
  const ghost = useRef<DragGhost | null>(null)
  const moveRef = useRef<((e: PointerEvent) => void) | null>(null)
  const upRef = useRef<(() => void) | null>(null)
  const dropRef = useRef(onDrop)
  dropRef.current = onDrop

  const apply = (next: { drag?: ChipDragState | null; hint?: ChipDropHint | null }) => {
    if ('drag' in next) {
      dragRef.current = next.drag ?? null
      setDrag(next.drag ?? null)
    }
    if ('hint' in next) {
      hintRef.current = next.hint ?? null
      setHint(next.hint ?? null)
    }
  }

  const detach = () => {
    if (moveRef.current) window.removeEventListener('pointermove', moveRef.current)
    if (upRef.current) {
      window.removeEventListener('pointerup', upRef.current)
      window.removeEventListener('pointercancel', upRef.current)
    }
    moveRef.current = null
    upRef.current = null
  }

  /** 松手 / 取消：收虚影、解锁、清状态（提交插入位在 `up` 里做）。 */
  const finish = () => {
    detach()
    pressed.current = null
    ghost.current?.remove()
    ghost.current = null
    unlockDrag()
    apply({ drag: null, hint: null })
  }

  function onGripPointerDown(e: React.PointerEvent, channel: ChipChannel, name: string) {
    if (e.button !== 0) return
    // 起手就拦住选区（拖过名字时不能把它选蓝），也拦住触摸端的滚动抢夺
    e.preventDefault()
    e.stopPropagation()
    pressed.current = { channel, name, y: e.clientY }
    detach()
    const move = (ev: PointerEvent) => onMove(ev)
    const up = () => onUp()
    moveRef.current = move
    upRef.current = up
    window.addEventListener('pointermove', move, { passive: true })
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  function onMove(e: PointerEvent) {
    const p = pressed.current
    if (!p) return
    if (dragRef.current === null && Math.abs(e.clientY - p.y) < DRAG_MIN) return
    if (dragRef.current === null) {
      lockDrag('layer')
      const chip = document.querySelector<HTMLElement>(
        `.chart-group[data-channel="${p.channel}"] .chart-chip[data-added="${CSS.escape(p.name)}"]`,
      )
      // 虚影挂 body 上，必须带着 `.dash` 这一层才吃得到岛里的样式与 token
      if (chip) ghost.current = attachDragGhost(chip, e.clientX, e.clientY, { scope: 'dash' })
      apply({ drag: { channel: p.channel, name: p.name } })
    }
    ghost.current?.move(e.clientX, e.clientY)

    const under = document.elementFromPoint(e.clientX, e.clientY)
    const group = under?.closest<HTMLElement>('.chart-group[data-channel]') ?? null
    const channel = group?.dataset['channel'] as ChipChannel | undefined
    if (!group || !channel || (channel !== 'rows' && channel !== 'cols' && channel !== 'values')) {
      apply({ hint: null })
      return
    }
    if (!sameRole(p.channel, channel)) {
      apply({ hint: null })
      return
    }
    const chips = [...group.querySelectorAll<HTMLElement>('.chart-chip')]
    let index = chips.length
    for (let i = 0; i < chips.length; i += 1) {
      const rect = chips[i]!.getBoundingClientRect()
      if (e.clientY < rect.top + rect.height / 2) {
        index = i
        break
      }
    }
    apply({ hint: { channel, index } })
  }

  function onUp() {
    const target = hintRef.current
    finish()
    if (target) dropRef.current(target.channel, target.index)
  }

  // 面板被卸载 / 切页签时收干净：虚影挂在 body 上，不会自己消失
  useEffect(
    () => () => {
      detach()
      ghost.current?.remove()
      ghost.current = null
      unlockDrag()
    },
    [],
  )

  return { drag, hint, onGripPointerDown }
}
