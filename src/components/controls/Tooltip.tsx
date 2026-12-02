import { lazy, Suspense, useEffect, useState } from 'react'
import type { TipAlign, TipSide } from './TipLayer'

const TooltipBubble = lazy(() => import('./TipLayer'))

/** 一条说明：挂在哪个元素上、写的什么、朝哪边。 */
interface Tip {
  el: HTMLElement
  text: string
  side: TipSide
  align: TipAlign
}

/** 读一个元素上的说明；没有 / 空串 = 不出。 */
function readTip(el: HTMLElement): Tip | null {
  const text = el.getAttribute('data-tooltip')
  if (!text) return null
  return {
    el,
    text,
    side: el.getAttribute('data-tooltip-side') === 'top' ? 'top' : 'bottom',
    align: el.getAttribute('data-tooltip-align') === 'start' ? 'start' : 'center',
  }
}

const TIP_ATTRS = ['data-tooltip', 'data-tooltip-side', 'data-tooltip-align']

/**
 * 全站的悬停说明（2026-11-04 起；原来是 `[data-tooltip]::after`）。
 *
 * **用法不变**：元素上写 `data-tooltip="说明"`；朝上长写 `data-tooltip-side="top"`，
 * 左缘对齐写 `data-tooltip-align="start"`。这里在 document 上统一听指针，
 * 指到哪个带 `data-tooltip` 的元素就在 body 上给它开一块说明（`TipLayer`），不用每处包组件。
 *
 * - 指针进来即出（没有延迟，跟原来一样）；离开 / 离开窗口即收。
 * - **按下即收**（不挡住按钮刚打开的菜单）；按完以后说明文字变了（复制 → 已复制、收起 → 展开）
 *   就按新文字再出 —— 原来靠 `:hover` 一直开着拿到这个反馈。
 * - 元素被移出 DOM、或说明被删掉，跟着收。
 * - 同时听 `pointerover` 和 `mouseover`：禁用的按钮在有的内核里不发指针事件，它们的说明
 *   （"完成查询后才可下一步"之类）恰恰最要紧。
 */
export function TooltipLayer() {
  // 收起时留着上一条（淡出那几帧还要画它）；第一次要出说明才去取 Base UI 那一块
  const [tip, setTip] = useState<Tip | null>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let hovered: HTMLElement | null = null
    let pressed = false

    const show = () => {
      const next = hovered && !pressed ? readTip(hovered) : null
      if (next) setTip(next)
      setOpen(next !== null)
    }
    // 盯住当前元素：说明改了（按完以后文字变了也再出）、元素没了 → 跟着变
    const attrs = new MutationObserver(() => {
      pressed = false
      show()
    })
    const tree = new MutationObserver(() => {
      if (!hovered || hovered.isConnected) return
      hover(null)
      // 锚点已经不在了，不留淡出（定位会掉到窗口左上角）
      setTip(null)
    })
    const hover = (el: HTMLElement | null) => {
      hovered = el
      pressed = false
      attrs.disconnect()
      tree.disconnect()
      if (el) {
        attrs.observe(el, { attributes: true, attributeFilter: TIP_ATTRS })
        tree.observe(document.body, { childList: true, subtree: true })
      }
      show()
    }

    const onOver = (e: Event) => {
      const target = e.target instanceof Element ? e.target : null
      const el = target?.closest<HTMLElement>('[data-tooltip]') ?? null
      if (el !== hovered) hover(el)
    }
    const onOut = (e: MouseEvent) => {
      // 指针离开窗口（没有下一个元素）
      if (e.relatedTarget === null && hovered) hover(null)
    }
    const onDown = () => {
      if (!hovered) return
      pressed = true
      show()
    }

    document.addEventListener('pointerover', onOver, true)
    document.addEventListener('mouseover', onOver, true)
    document.addEventListener('mouseout', onOut, true)
    document.addEventListener('pointerdown', onDown, true)
    return () => {
      document.removeEventListener('pointerover', onOver, true)
      document.removeEventListener('mouseover', onOver, true)
      document.removeEventListener('mouseout', onOut, true)
      document.removeEventListener('pointerdown', onDown, true)
      attrs.disconnect()
      tree.disconnect()
    }
  }, [])

  if (!tip) return null
  return (
    <Suspense fallback={null}>
      <TooltipBubble
        open={open}
        anchor={tip.el}
        text={tip.text}
        side={tip.side}
        align={tip.align}
      />
    </Suspense>
  )
}
