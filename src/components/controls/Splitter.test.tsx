import { render, fireEvent, screen } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Splitter, type InteractiveSplitterProps } from './Splitter'

/**
 * `<Splitter/>` 原语（2026-11-03，设计系统 §10 的 C 档）。
 *
 * 这层组件存在的唯一理由是"标记与接线也只有一份"：在这之前，六个文件各自写
 * `className="splitbar splitbar--col"` + `role="separator"` + 四条 `aria-*` + 四个 handler，
 * 其中两处还自己接 document 监听。所以这里钉的不是 hook 的轴向语义（那在
 * `hooks/useSplitter.test.tsx`），而是**组件把哪些东西一次说清了**：
 *
 * - 标记：轴 → 类名 + `aria-orientation`；`role=separator` + `tabIndex`（可键盘调）；
 * - 状态：拖动期间自动加 `--on`，松手去掉（调用方不再自己维护 `dragging`）；
 * - 静态缝：只画 1px 边界，没有命中带、不可聚焦、对读屏隐藏；
 * - 直通：模块自有的定位类与 `onDoubleClick` 不被吃掉。
 */
function renderSplitter(overrides: Partial<InteractiveSplitterProps> = {}) {
  const props: InteractiveSplitterProps = {
    axis: 'col' as const,
    value: 200,
    onChange: vi.fn(),
    min: 100,
    homeValue: 400,
    step: 8,
    label: '调整宽度',
    title: '拖动调整',
    ...overrides,
  }
  const view = render(<Splitter {...props} />)
  return { ...view, props, bar: screen.getByRole('separator') }
}

describe('<Splitter/> — 标记与状态', () => {
  beforeEach(() => {
    document.body.className = ''
  })

  it('轴决定类名与 aria-orientation，并且可聚焦', () => {
    const col = renderSplitter()
    expect(col.bar).toHaveClass('splitbar', 'splitbar--col')
    expect(col.bar).toHaveAttribute('aria-orientation', 'vertical')
    expect(col.bar).toHaveAttribute('aria-label', '调整宽度')
    expect(col.bar).toHaveAttribute('aria-valuenow', '200')
    expect(col.bar).toHaveAttribute('aria-valuemin', '100')
    expect(col.bar).toHaveAttribute('tabindex', '0')
    col.unmount()

    const { bar } = renderSplitter({ axis: 'row' })
    expect(bar).toHaveClass('splitbar', 'splitbar--row')
    expect(bar).toHaveAttribute('aria-orientation', 'horizontal')
  })

  it('模块自有的定位类与双击复位不被吃掉', () => {
    const onDoubleClick = vi.fn()
    const { bar } = renderSplitter({ className: 'cwork__splitter', onDoubleClick })
    expect(bar).toHaveClass('splitbar', 'splitbar--col', 'cwork__splitter')
    fireEvent.doubleClick(bar)
    expect(onDoubleClick).toHaveBeenCalledTimes(1)
  })

  it('拖动期间自己加 --on、松手去掉（调用方不用再存一份 dragging）', () => {
    const { bar } = renderSplitter()
    expect(bar).not.toHaveClass('splitbar--on')
    fireEvent.pointerDown(bar, { clientX: 300, pointerId: 1 })
    expect(bar).toHaveClass('splitbar--on')
    fireEvent.pointerUp(bar)
    expect(bar).not.toHaveClass('splitbar--on')
  })

  it('指针被系统取消时也会收尾（--on 与整窗锁不许挂着）', () => {
    const { bar } = renderSplitter()
    fireEvent.pointerDown(bar, { clientX: 300, pointerId: 1 })
    expect(document.body.className).toContain('is-dragging-col')
    fireEvent.pointerCancel(bar)
    expect(bar).not.toHaveClass('splitbar--on')
    expect(document.body.className).not.toContain('is-dragging-col')
  })

  it('onDraggingChange 仍会转给宿主（复合数据集靠它画整块拖动光标）', () => {
    const onDraggingChange = vi.fn()
    const { bar } = renderSplitter({ onDraggingChange })
    fireEvent.pointerDown(bar, { clientX: 300, pointerId: 1 })
    expect(onDraggingChange).toHaveBeenLastCalledWith(true)
    fireEvent.pointerUp(bar)
    expect(onDraggingChange).toHaveBeenLastCalledWith(false)
  })

  it('拖动与键盘都写进同一个 onChange（方向按 invert 翻）', () => {
    const onChange = vi.fn()
    const { bar } = renderSplitter({ onChange, invert: true })
    // invert + col：条在右边缘，往右拖 = 变大
    fireEvent.pointerDown(bar, { clientX: 300, pointerId: 1 })
    fireEvent.pointerMove(bar, { clientX: 310 })
    expect(onChange).toHaveBeenLastCalledWith(210)
    fireEvent.pointerUp(bar)
    fireEvent.keyDown(bar, { key: 'ArrowRight' })
    expect(onChange).toHaveBeenLastCalledWith(208)
    fireEvent.keyDown(bar, { key: 'Home' })
    expect(onChange).toHaveBeenLastCalledWith(400)
    fireEvent.keyDown(bar, { key: 'End' })
    expect(onChange).toHaveBeenLastCalledWith(100)
  })
})

describe('<Splitter/> — 静态缝', () => {
  it('只留 1px 边界：不可聚焦、无 role、对读屏隐藏', () => {
    const { container } = render(<Splitter variant="static" axis="col" />)
    const seam = container.firstElementChild as HTMLElement
    expect(seam).toHaveClass('splitbar', 'splitbar--col', 'splitbar--static')
    expect(seam).toHaveAttribute('aria-hidden', 'true')
    expect(seam).not.toHaveAttribute('role')
    expect(seam).not.toHaveAttribute('tabindex')
    expect(seam.className).not.toContain('splitbar--on')
  })

  it('静态缝没有可拖状态：按下去不会上锁、也不会亮', () => {
    const { container } = render(<Splitter variant="static" axis="col" />)
    const seam = container.firstElementChild as HTMLElement
    fireEvent.pointerDown(seam, { clientX: 300, pointerId: 1 })
    expect(document.body.className).not.toContain('is-dragging-col')
    expect(seam.className).not.toContain('splitbar--on')
  })
})
