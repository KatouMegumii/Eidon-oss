import { describe, it, expect, vi, afterEach } from 'vitest'
import { useState } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { CollapsibleSection } from './CollapsibleSection'

/**
 * 折叠区原语的单测。
 *
 * 这个件是**数据洞察（DwDetailPanel 的 DwBlock）与画布右栏 inspector 共用的同一份实现**
 * （2026-10-13 抽出），所以这里钉住的是两处都依赖的那套行为：chevron 开合 + `aria-expanded`
 * + 收起时内容不可见/不可聚焦 + 右槽不在点击区里 + 收起动画（200ms ease-out，跟数据洞察
 * `.dw-blk` 的 flex-basis 过渡同一对数值）。别在调用方再写一份折叠控件。
 *
 * jsdom 没有 `Element.animate`，所以动画那两条自己装一个假的（原语里也有 `typeof` 兜底，
 * 不装也不会炸）。
 */
function Harness() {
  const [open, setOpen] = useState(true)
  return (
    <CollapsibleSection
      className="demo-blk"
      headClassName="demo-head"
      bodyClassName="demo-body"
      title={<span className="demo-title">标题</span>}
      right={<button>右侧槽</button>}
      open={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <div>内容一</div>
      <div>内容二</div>
    </CollapsibleSection>
  )
}

type FakeAnim = { onfinish: (() => void) | null; oncancel: (() => void) | null; cancel: () => void }

function stubAnimate() {
  const calls: { keyframes: unknown; options: unknown }[] = []
  const fake = (keyframes: unknown, options: unknown): FakeAnim => {
    calls.push({ keyframes, options })
    return { onfinish: null, oncancel: null, cancel: vi.fn() }
  }
  const proto = Element.prototype as unknown as { animate?: unknown }
  const original = proto.animate
  proto.animate = fake
  return { calls, restore: () => (proto.animate = original) }
}

describe('CollapsibleSection — 折叠区原语（数据洞察 / 画布右栏共用）', () => {
  afterEach(() => {
    delete (Element.prototype as unknown as { animate?: unknown }).animate
  })

  it('展开态：aria-expanded=true、chevron 朝下、内容在 DOM 里、不 inert', () => {
    const { container } = render(<Harness />)
    const toggle = screen.getByRole('button', { name: '标题' })
    expect(toggle).toHaveClass('collapse-toggle')
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle.querySelector('.lucide-chevron-down')).not.toBeNull()
    expect(toggle.querySelector('.lucide-chevron-right')).toBeNull()
    expect(screen.getByText('内容一')).toBeInTheDocument()
    const body = container.querySelector('.demo-body') as HTMLElement
    expect(body).toHaveClass('collapse-body')
    expect(body).not.toHaveAttribute('inert')
    // 右侧槽在头部行里、但在开合按钮**外面**
    const head = container.querySelector('.demo-head') as HTMLElement
    expect(head.querySelector('.collapse-toggle')).toBe(toggle)
    expect(head.lastElementChild?.textContent).toBe('右侧槽')
    expect(toggle.contains(screen.getByRole('button', { name: '右侧槽' }))).toBe(false)
  })

  it('收起：aria-expanded 翻转、chevron 换向、内容留在 DOM 但**不可聚焦**（inert）', () => {
    const { container } = render(<Harness />)
    const toggle = screen.getByRole('button', { name: '标题' })
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle.querySelector('.lucide-chevron-right')).not.toBeNull()
    expect(toggle.querySelector('.lucide-chevron-down')).toBeNull()
    // 内容**不卸载**（动画要它）：收起靠 CSS 的 max-height:0 落位 + inert 挡 tab 序
    expect(container.querySelector('.demo-blk')).toHaveAttribute('data-collapsed', 'true')
    const body = container.querySelector('.demo-body') as HTMLElement
    expect(body).toHaveAttribute('inert')
    expect(screen.getByText('内容一')).toBeInTheDocument()
    // 再点开
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(container.querySelector('.demo-blk')).toHaveAttribute('data-collapsed', 'false')
    expect(body).not.toHaveAttribute('inert')
  })

  it('收起 / 展开各推一次 max-height 动画：200ms ease-out（跟 `.dw-blk` 同一对数值）', () => {
    const { calls, restore } = stubAnimate()
    // jsdom 没有排版，scrollHeight 恒为 0 —— 造一个内容高，才看得出**方向**（内容高 ↔ 0）
    const sh = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight')
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
      configurable: true,
      get: () => 120,
    })
    try {
      render(<Harness />)
      // 首帧不播（挂载即落位）
      expect(calls).toHaveLength(0)
      // 收起：内容高 → 0
      fireEvent.click(screen.getByRole('button', { name: '标题' }))
      expect(calls).toHaveLength(1)
      expect(calls[0]!.options).toMatchObject({ duration: 200, easing: 'ease-out' })
      expect(calls[0]!.keyframes).toEqual([{ maxHeight: '120px' }, { maxHeight: '0px' }])
      // 展开：0 → 内容高
      fireEvent.click(screen.getByRole('button', { name: '标题' }))
      expect(calls).toHaveLength(2)
      expect(calls[1]!.options).toMatchObject({ duration: 200, easing: 'ease-out' })
      expect(calls[1]!.keyframes).toEqual([{ maxHeight: '0px' }, { maxHeight: '120px' }])
    } finally {
      restore()
      if (sh) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', sh)
    }
  })

  it('右侧槽不在点击区里：点它不折叠', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: '右侧槽' }))
    expect(screen.getByRole('button', { name: '标题' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('内容一')).toBeInTheDocument()
  })
})
