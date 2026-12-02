import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import { MarkdownBody } from './MarkdownBody'

/**
 * `TableBlock` 的接线：判断逻辑本身在 `lib/ai/tableLayout` 里单测，
 * 这里只验"量出来的结果真的落到了 DOM 上"（class + 负外边距）。
 *
 * jsdom 没有布局，所以手动给 `.agent__column` / `.agent__body` 定 clientWidth，
 * 再给表格的 `getBoundingClientRect` 定自然宽度（表格按 max-content 量时读它）。
 */

const table = '| 字段 | 类型 |\n| --- | --- |\n| order_id | int64 |'

function Harness() {
  return (
    <div className="agent__body">
      <div className="agent__column">
        <MarkdownBody text={table} />
      </div>
    </div>
  )
}

/** 只在本轮 render 的容器里找节点（上一轮的 DOM 可能还在文档里）。返回表格节点，供断言"没被重挂载"。 */
function stubGeometry(
  root: HTMLElement,
  column: number,
  body: number,
  natural: number,
): HTMLElement {
  const columnEl = root.querySelector('.agent__column') as HTMLElement
  const bodyEl = root.querySelector('.agent__body') as HTMLElement
  Object.defineProperty(columnEl, 'clientWidth', { configurable: true, value: column })
  Object.defineProperty(bodyEl, 'clientWidth', { configurable: true, value: body })
  const tableEl = root.querySelector('.ai-table-wrap table') as HTMLElement
  tableEl.getBoundingClientRect = () => ({ width: natural }) as DOMRect
  return tableEl
}

describe('TableBlock', () => {
  it('装得下：铺满正文列，不伸出去', () => {
    const view = render(<Harness />)
    stubGeometry(view.container, 712, 900, 500)
    view.rerender(<Harness />)

    const wrap = view.container.querySelector('.ai-table-wrap') as HTMLElement
    expect(wrap.className).not.toContain('ai-table-wrap--bleed')
    expect(wrap.style.marginInline).toBe('')
  })

  it('装不下：伸进两侧留白（每侧 = (正文区内容宽 − 列宽) / 2）', () => {
    const view = render(<Harness />)
    const tableBefore = stubGeometry(view.container, 712, 900, 880)
    view.rerender(<Harness />)

    // 节点必须是**同一个**：渲染器身份一变，react-markdown 会把子树重挂载
    // （见 MarkdownBody 里 `COMPONENTS` 的注释）。
    expect(view.container.querySelector('.ai-table-wrap table')).toBe(tableBefore)
    const wrap = view.container.querySelector('.ai-table-wrap') as HTMLElement
    expect(wrap.className).toContain('ai-table-wrap--bleed')
    // (900 - 712) / 2 = 94，只往右侧借；左缘保持与正文对齐
    expect(wrap.style.marginLeft).toBe('')
    expect(wrap.style.marginRight).toBe('-94px')
    expect(wrap.style.width).toBe('calc(100% + 94px)')
  })
})
