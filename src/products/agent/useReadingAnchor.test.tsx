import { describe, it, expect, afterEach } from 'vitest'
import { useRef } from 'react'
import { act, render, screen } from '@testing-library/react'
import { restoreAnchor, topmostAnchor, useReadingAnchor } from './useReadingAnchor'

/**
 * 阅读位置锚点（用户 2026-11-09："对话收窄的时候，我在某个会话的位置并不会停留，
 * 而是会跳到一个别的位置"）。
 *
 * 真因是应用内 WebView（WKWebView / Safari 内核）**没有 scroll anchoring**：
 * 正文宽度一变，markdown 换行全变、内容整体挪位，而 scrollTop 原地不动。
 * 这里钉的是"记哪条消息、怎么还原"这条口径。
 *
 * jsdom 没有布局，所以 rect 全部按用例自己桩出来 —— 这正是这条逻辑要量的东西。
 */

afterEach(() => {
  document.body.innerHTML = ''
})

/** 把元素量出来的位置钉成给定值。 */
function stubRect(el: Element, box: { top: number; bottom: number }) {
  el.getBoundingClientRect = () =>
    ({
      top: box.top,
      bottom: box.bottom,
      left: 0,
      right: 0,
      width: 0,
      height: box.bottom - box.top,
      x: 0,
      y: box.top,
      toJSON: () => ({}),
    }) as DOMRect
}

/** scrollTop 在 jsdom 里是只读的；用例自己给一个可写的。 */
function stubScrollTop(el: HTMLElement, value: number) {
  Object.defineProperty(el, 'scrollTop', { configurable: true, writable: true, value })
}

describe('topmostAnchor / restoreAnchor（纯函数）', () => {
  it('取"正卡在视口上沿"的那条消息，偏移可以是负的（它已经滚出去一截）', () => {
    const el = document.createElement('div')
    el.innerHTML = '<div data-msg-id="a"></div><div data-msg-id="b"></div>'
    document.body.appendChild(el)
    stubRect(el, { top: 0, bottom: 400 })
    stubRect(el.children[0], { top: -300, bottom: -100 })
    stubRect(el.children[1], { top: -100, bottom: 120 })

    // a 整条都在上面了，从 b 起算；b 的顶边在容器顶上方 100 → offset = -100
    expect(topmostAnchor(el)).toEqual({ id: 'b', offset: -100 })
  })

  it('还原：按"锚点顶边 - 偏移"的差补 scrollTop；已经对齐就不动', () => {
    const el = document.createElement('div')
    el.innerHTML = '<div data-msg-id="b"></div>'
    document.body.appendChild(el)
    stubRect(el, { top: 0, bottom: 400 })
    stubScrollTop(el, 250)

    // 重排之后 b 从 20 挪到了 80：差 60，scrollTop 补 60
    stubRect(el.children[0], { top: 80, bottom: 300 })
    expect(restoreAnchor(el, { id: 'b', offset: 20 })).toBe(true)
    expect(el.scrollTop).toBe(310)

    // 已经对齐：<0.5px 的差不动（否则每帧都在微抖）
    stubRect(el.children[0], { top: 20, bottom: 240 })
    expect(restoreAnchor(el, { id: 'b', offset: 20 })).toBe(true)
    expect(el.scrollTop).toBe(310)
  })

  it('锚点那条消息不在了（被窗口分页卸掉）：说"没对齐"，不要瞎滚', () => {
    const el = document.createElement('div')
    document.body.appendChild(el)
    stubRect(el, { top: 0, bottom: 400 })
    stubScrollTop(el, 120)

    expect(restoreAnchor(el, { id: 'gone', offset: 10 })).toBe(false)
    expect(el.scrollTop).toBe(120)
  })
})

/** 一只只有滚动容器 + 三条消息的最小探针。 */
function Probe({ widthKey, follow = false }: { widthKey: number; follow?: boolean }) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const followRef = useRef(follow)
  followRef.current = follow
  useReadingAnchor({ scrollRef, widthKey, followRef })
  return (
    <div ref={scrollRef} data-testid="scroll">
      <div data-msg-id="a" />
      <div data-msg-id="b" />
      <div data-msg-id="c" />
    </div>
  )
}

/** 按给定的"布局"把容器的 rect / 三条消息的位置全部钉住。 */
function layout(el: HTMLElement, tops: [number, number, number]) {
  stubRect(el, { top: 0, bottom: 400 })
  const nodes = el.querySelectorAll<HTMLElement>('[data-msg-id]')
  tops.forEach((top, i) => stubRect(nodes[i], { top, bottom: top + 200 }))
}

describe('宽度变化时保持阅读位置（用户 2026-11-09）', () => {
  it('收窄重排之后，正在读的那条消息回到原来的屏幕位置', () => {
    const { rerender } = render(<Probe widthKey={800} />)
    const el = screen.getByTestId('scroll')
    stubScrollTop(el, 250)
    // a 整条在上方，b 正卡在上沿（顶边 -50）
    layout(el, [-400, -50, 150])

    // 拖分隔条之前：指针按下 → 记锚点
    act(() => {
      document.dispatchEvent(new Event('pointerdown'))
    })

    // 收窄之后整段重排：b 被上面的内容顶下去 80px
    layout(el, [-400, 30, 230])
    rerender(<Probe widthKey={272} />)

    // 把 b 拉回 -50 的位置 = scrollTop 补 80
    expect(el.scrollTop).toBe(330)
  })

  it('正在跟底：宽度一变就贴新的底（旧的"底"已经不是底了）', () => {
    const { rerender } = render(<Probe widthKey={800} follow />)
    const el = screen.getByTestId('scroll')
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 2400 })
    stubScrollTop(el, 1800)
    layout(el, [-400, -50, 150])

    rerender(<Probe widthKey={272} follow />)

    expect(el.scrollTop).toBe(2400)
  })

  it('宽度没变就不许碰滚动位置（普通重渲染不能把用户拽走）', () => {
    const { rerender } = render(<Probe widthKey={800} />)
    const el = screen.getByTestId('scroll')
    stubScrollTop(el, 250)
    layout(el, [-400, -50, 150])

    act(() => {
      document.dispatchEvent(new Event('pointerdown'))
    })
    // 同样的宽度重渲染，但内容位置"变了"（模拟流式 / 展开）：不该补偿
    layout(el, [-400, 30, 230])
    rerender(<Probe widthKey={800} />)

    expect(el.scrollTop).toBe(250)
  })
})
