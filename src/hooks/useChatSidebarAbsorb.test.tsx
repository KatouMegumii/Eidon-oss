import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { render, act } from '@testing-library/react'
import { useRef } from 'react'
import { useChatSidebarAbsorb } from './useChatSidebarAbsorb'

/**
 * 探针：把 hook 的返回值写在 `data-fixed` 上（jsdom 没有布局，宽度由下面桩住的
 * `getBoundingClientRect` 给）。
 */
function Probe({ active, pageWidth }: { active: boolean; pageWidth: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const fixed = useChatSidebarAbsorb(ref, active)
  return (
    <div ref={ref} data-testid="page" data-page-width={pageWidth}>
      <span data-testid="fixed">{fixed === null ? 'null' : String(fixed)}</span>
    </div>
  )
}

const originalRect = Element.prototype.getBoundingClientRect

beforeEach(() => {
  // 编辑区宽 918.4（带小数：静止态量到的就是这个值，不能取整）
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const width = Number((this as HTMLElement).dataset?.pageWidth ?? 0)
    return { width, height: 0, top: 0, left: 0, right: width, bottom: 0, x: 0, y: 0 } as DOMRect
  } as typeof Element.prototype.getBoundingClientRect
})

afterEach(() => {
  Element.prototype.getBoundingClientRect = originalRect
})

const fixedValue = (get: (id: string) => HTMLElement) => get('fixed').textContent

describe('侧栏那一趟：谁吸收宽度（`useChatSidebarAbsorb`）', () => {
  it('静止时是 null（按行内宽度排版，不做钉住）', () => {
    const { getByTestId } = render(<Probe active={false} pageWidth={918.4} />)
    expect(fixedValue(getByTestId)).toBe('null')
  })

  it('那一趟开始时钉住**开始前量到的**编辑区宽（带小数，不取整）', () => {
    const { getByTestId, rerender } = render(<Probe active={false} pageWidth={918.4} />)
    expect(fixedValue(getByTestId)).toBe('null')

    rerender(<Probe active pageWidth={918.4} />)
    expect(fixedValue(getByTestId)).toBe('918.4')
  })

  it('走完回到 null（终态交回行内宽度，两套算出来是同一个数）', () => {
    const { getByTestId, rerender } = render(<Probe active pageWidth={918.4} />)
    expect(fixedValue(getByTestId)).toBe('918.4')

    act(() => {
      rerender(<Probe active={false} pageWidth={918.4} />)
    })
    expect(fixedValue(getByTestId)).toBe('null')
  })

  it('钉住的那一程不跟着量（窗口里的宽度是"钉住的"，不是新的自然宽）', () => {
    const { getByTestId, rerender } = render(<Probe active pageWidth={918.4} />)
    expect(fixedValue(getByTestId)).toBe('918.4')

    // 这一程里编辑区被钉住，就算桩里换了宽度也不该改口
    rerender(<Probe active pageWidth={640} />)
    expect(fixedValue(getByTestId)).toBe('918.4')
  })

  it('量不到（0 宽：还没布局）就不钉，避免把 0 写进宽度', () => {
    const { getByTestId } = render(<Probe active pageWidth={0} />)
    expect(fixedValue(getByTestId)).toBe('null')
  })
})

describe('探针自身（桩得住 getBoundingClientRect）', () => {
  it('stub 生效', () => {
    const el = document.createElement('div')
    el.dataset.pageWidth = '123.5'
    expect(el.getBoundingClientRect().width).toBe(123.5)
    vi.restoreAllMocks()
  })
})
