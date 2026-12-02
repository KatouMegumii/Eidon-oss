import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { TurnRail } from './TurnRail'
import type { ChatItem } from '../../lib/ai/transcript'

const item = (over: Partial<ChatItem> = {}): ChatItem => ({
  id: 'i1',
  index: 0,
  role: 'user',
  text: '',
  thinking: '',
  streaming: false,
  error: null,
  stopped: false,
  tools: [],
  ...over,
})

const rect = (top: number): DOMRect =>
  ({
    top,
    bottom: top + 40,
    left: 0,
    right: 0,
    width: 0,
    height: 40,
    x: 0,
    y: top,
    toJSON: () => ({}),
  }) as DOMRect

/** 造一个"正文滚动容器"：锚点各自有真实顶边，容器顶边是 0。 */
function makeContainer(
  anchors: Array<{ id: string; top: number }>,
  metrics: { scrollTop?: number; clientHeight?: number; scrollHeight?: number } = {},
) {
  const container = document.createElement('div')
  container.className = 'agent__body'
  for (const anchor of anchors) {
    const el = document.createElement('div')
    el.dataset.turnAnchor = anchor.id
    // 锚点的视口坐标 = 内容坐标 - 滚动量（真实 DOM 就是这样）
    el.getBoundingClientRect = () => rect(anchor.top - container.scrollTop)
    container.appendChild(el)
  }
  container.getBoundingClientRect = () => rect(0)
  Object.defineProperty(container, 'scrollTop', {
    configurable: true,
    writable: true,
    value: metrics.scrollTop ?? 0,
  })
  Object.defineProperty(container, 'clientHeight', {
    configurable: true,
    value: metrics.clientHeight ?? 0,
  })
  Object.defineProperty(container, 'scrollHeight', {
    configurable: true,
    value: metrics.scrollHeight ?? 0,
  })
  return container
}

const twoTurns: ChatItem[] = [
  item({ id: 'u-0', text: '第一轮：这个数据集有哪些字段？' }),
  item({ id: 'a-1', role: 'assistant', text: '有 3 个字段。' }),
  item({ id: 'u-2', text: '第二轮：按城市汇总一下' }),
  item({ id: 'a-3', role: 'assistant', text: '已经按城市汇总。' }),
]

const renderRail = (
  items: ChatItem[],
  container: HTMLElement,
  over: Partial<{ streaming: boolean; containerWidth: number; loadedFrom: number }> = {},
) =>
  render(
    <TurnRail
      items={items}
      loadedFrom={over.loadedFrom ?? 0}
      scrollRef={{ current: container }}
      streaming={over.streaming ?? false}
      containerWidth={over.containerWidth ?? 1200}
      sessionKey="s1"
    />,
  )

describe('轮次轨道（照 DSH）', () => {
  it('少于两轮不出现：一枚刻度没有"定位"可言', () => {
    const container = makeContainer([{ id: 'u-0', top: 0 }])
    renderRail([item({ id: 'u-0', text: '只有一轮' })], container)
    expect(screen.queryByRole('navigation', { name: '轮次导航' })).toBeNull()
  })

  it('正文窄于 900px 不出现（DSH 的容器断点）', () => {
    const container = makeContainer([
      { id: 'u-0', top: 0 },
      { id: 'u-2', top: 600 },
    ])
    renderRail(twoTurns, container, { containerWidth: 800 })
    expect(screen.queryByRole('navigation', { name: '轮次导航' })).toBeNull()
  })

  it('预览卡跟着悬停的那一枚刻度走（按 DSH 的 6 + 序号×10 算中心）', () => {
    // 12 轮：第 10 枚中心 = 6 + 9×10 = 96；卡片预算 100 → top = 46。
    // jsdom 量不到轨道框高（RO 不存在）→ 不夹取，正好验证"算出来的中心"。
    const turns = Array.from({ length: 12 }, (_, i) => i * 2)
    const items = turns.flatMap((i) => [
      item({ id: `u-${i}`, text: `第 ${i / 2 + 1} 轮` }),
      item({ id: `a-${i + 1}`, role: 'assistant', text: '好。' }),
    ])
    const container = makeContainer(
      turns.map((i) => ({ id: `u-${i}`, top: i * 300 })),
      { clientHeight: 600 },
    )
    renderRail(items, container)

    const marks = within(screen.getByRole('navigation', { name: '轮次导航' })).getAllByRole(
      'button',
    )
    fireEvent.pointerMove(marks[9])
    expect(screen.getByRole('tooltip').style.top).toBe('46px')

    // 换到最后一枚（第 12 枚）：中心 116 → top 66，说明它确实跟着走
    fireEvent.pointerMove(marks[11])
    expect(screen.getByRole('tooltip').style.top).toBe('66px')
  })

  it('快速划过一串刻度时不再逐枚量盒子（只有一次 nav 读取），卡片仍跟着走', () => {
    // 用户 2026-10-21："我如果快速滑动，还是没有跟着我的鼠标走"。
    // 根因是每个 pointermove 都读刻度盒子 + 二次校正再渲染一次：既强制布局、
    // 又把 140ms 过渡反复重置。位置改成「序号 × 节距 − 轨道滚动」算出来之后，
    // 刻度元素**一次都不该被量**。
    const turns = Array.from({ length: 12 }, (_, i) => i * 2)
    const items = turns.flatMap((i) => [
      item({ id: `u-${i}`, text: `第 ${i / 2 + 1} 轮` }),
      item({ id: `a-${i + 1}`, role: 'assistant', text: '好。' }),
    ])
    const container = makeContainer(
      turns.map((i) => ({ id: `u-${i}`, top: i * 300 })),
      { clientHeight: 600 },
    )
    renderRail(items, container)
    const marks = within(screen.getByRole('navigation', { name: '轮次导航' })).getAllByRole(
      'button',
    )
    const spies = marks.map((m) => vi.spyOn(m, 'getBoundingClientRect'))
    for (const mark of marks) fireEvent.pointerMove(mark)
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
    // 最后一次悬停是第 12 枚：中心 116 → top 66
    expect(screen.getByRole('tooltip').style.top).toBe('66px')
  })

  it('一轮一枚刻度，当前那一轮是 aria-current', async () => {
    const container = makeContainer([
      { id: 'u-0', top: 0 },
      { id: 'u-2', top: 600 },
    ])
    renderRail(twoTurns, container)
    const nav = screen.getByRole('navigation', { name: '轮次导航' })
    const marks = within(nav).getAllByRole('button')
    expect(marks).toHaveLength(2)
    expect(marks[0]).toHaveAttribute('aria-label', '跳到第 1 轮')
    expect(marks[1]).toHaveAttribute('aria-label', '跳到第 2 轮')
    // 量不到可视高度时默认第一轮（别瞎猜）
    await waitFor(() => expect(marks[0]).toHaveAttribute('aria-current', 'true'))
    expect(marks[1]).not.toHaveAttribute('aria-current')
  })

  it('hover / 聚焦出预览卡：提示词一行 + 回复预览', () => {
    const container = makeContainer([
      { id: 'u-0', top: 0 },
      { id: 'u-2', top: 600 },
    ])
    renderRail(twoTurns, container)
    const mark = screen.getByRole('button', { name: '跳到第 1 轮' })
    fireEvent.pointerMove(mark)
    const tip = screen.getByRole('tooltip')
    expect(within(tip).getByText('第一轮：这个数据集有哪些字段？')).toBeInTheDocument()
    expect(within(tip).getByText('有 3 个字段。')).toBeInTheDocument()
    // 刻度与预览卡用 aria-describedby 关联
    expect(mark).toHaveAttribute('aria-describedby', tip.id)
    fireEvent.pointerLeave(screen.getByRole('navigation', { name: '轮次导航' }))
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('纯图片轮次没有提示词时，预览按轮次号标注', () => {
    const container = makeContainer([
      { id: 'u-0', top: 0 },
      { id: 'u-2', top: 600 },
    ])
    renderRail(
      [
        item({ id: 'u-0', text: '', images: [{ data: 'x', mimeType: 'image/png' }] }),
        item({ id: 'a-1', role: 'assistant', text: '' }),
        item({ id: 'u-2', text: '第二轮' }),
      ],
      container,
    )
    fireEvent.pointerMove(screen.getByRole('button', { name: '跳到第 1 轮' }))
    expect(within(screen.getByRole('tooltip')).getByText('第 1 轮')).toBeInTheDocument()
  })

  it('点刻度跳到那一轮：把它的锚点滚到正文上沿', async () => {
    const container = makeContainer([
      { id: 'u-0', top: 0 },
      { id: 'u-2', top: 600 },
    ])
    const scrollTo = vi.fn()
    container.scrollTo = scrollTo
    renderRail(twoTurns, container)
    fireEvent.click(screen.getByRole('button', { name: '跳到第 2 轮' }))
    // 600 - 0 + 0 - 12（顶部留一点呼吸）
    expect(scrollTo).toHaveBeenCalledWith({ top: 588, behavior: 'smooth' })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '跳到第 2 轮' })).toHaveAttribute(
        'aria-current',
        'true',
      ),
    )
  })

  it('读数跟着滚动走：阅读线以上最后一个轮次', async () => {
    const container = makeContainer(
      [
        { id: 'u-0', top: 0 },
        { id: 'u-1', top: 600 },
        { id: 'u-2', top: 1200 },
      ],
      { scrollTop: 0, clientHeight: 500, scrollHeight: 2000 },
    )
    renderRail(
      [
        item({ id: 'u-0', text: '一' }),
        item({ id: 'u-1', text: '二' }),
        item({ id: 'u-2', text: '三' }),
      ],
      container,
    )
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '跳到第 1 轮' })).toHaveAttribute(
        'aria-current',
        'true',
      ),
    )

    // 阅读线 = 96（min(96, 500×0.2)）+ scrollTop：滚到 520 时线在 616，
    // 第二轮（顶边 600）刚过线 —— 按旧的 35%（175）会提前一大截换读数。
    container.scrollTop = 520
    fireEvent.scroll(container)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '跳到第 2 轮' })).toHaveAttribute(
        'aria-current',
        'true',
      ),
    )

    // 滚到 500 时线在 596，第二轮还没过线 —— 仍是第一轮
    container.scrollTop = 500
    fireEvent.scroll(container)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '跳到第 1 轮' })).toHaveAttribute(
        'aria-current',
        'true',
      ),
    )

    // 贴底时直接认最后一轮；阈值是 25px（不是 2px）：1475 + 500 = 1975 已经算贴底
    container.scrollTop = 1475
    fireEvent.scroll(container)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '跳到第 3 轮' })).toHaveAttribute(
        'aria-current',
        'true',
      ),
    )
  })

  it('窄栏里轨道不画，但"读到第几轮"照样报给外面（下拉要标当前行）', async () => {
    const onActiveChange = vi.fn()
    const container = makeContainer(
      [
        { id: 'u-0', top: 0 },
        { id: 'u-2', top: 600 },
      ],
      { scrollTop: 0, clientHeight: 500, scrollHeight: 2000 },
    )
    render(
      <TurnRail
        items={twoTurns}
        loadedFrom={0}
        scrollRef={{ current: container }}
        streaming={false}
        containerWidth={320}
        sessionKey="s1"
        onActiveChange={onActiveChange}
      />,
    )

    // 轨道确实没画
    expect(screen.queryByRole('navigation', { name: '轮次导航' })).toBeNull()
    await waitFor(() => expect(onActiveChange).toHaveBeenCalled())
    expect(onActiveChange.mock.lastCall?.[0]).toBe(0)

    // 滚过阅读线：读数跟着走
    container.scrollTop = 520
    fireEvent.scroll(container)
    await waitFor(() => expect(onActiveChange.mock.lastCall?.[0]).toBe(1))
  })

  it('还在生成的那一轮会呼吸（aria-busy）', () => {
    const container = makeContainer([
      { id: 'u-0', top: 0 },
      { id: 'u-2', top: 600 },
    ])
    renderRail(twoTurns, container, { streaming: true })
    expect(screen.getByRole('button', { name: '跳到第 2 轮' })).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('button', { name: '跳到第 1 轮' })).not.toHaveAttribute('aria-busy')
  })
})
