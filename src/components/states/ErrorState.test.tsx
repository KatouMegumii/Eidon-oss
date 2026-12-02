import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ErrorState } from './ErrorState'

/**
 * 错误态（2026-10-29，交付计划 ③「四态齐」）。
 *
 * 四态里"错"最容易被写成一个图标了事：**必须有一句人话说明什么没成**，
 * 而且只有在能重试时才给重试按钮（给了却点不动 = 假按钮）。
 */
describe('错误态', () => {
  it('说清什么没成（标题 + 具体原因都在）', () => {
    render(<ErrorState message="读不到数据集列表" />)
    expect(screen.getByText('出现了错误')).toBeInTheDocument()
    expect(screen.getByText('读不到数据集列表')).toBeInTheDocument()
  })

  it('标题可覆盖（按语言习惯给"读不到版本列表"这类具体标题）', () => {
    render(<ErrorState title="版本读不出来" message="超时" />)
    expect(screen.getByText('版本读不出来')).toBeInTheDocument()
  })

  it('给了 onRetry 才有重试按钮；点了会调用', async () => {
    const onRetry = vi.fn()
    const { rerender } = render(<ErrorState message="超时" />)
    expect(screen.queryByRole('button', { name: /重试/ })).not.toBeInTheDocument()

    rerender(<ErrorState message="超时" onRetry={onRetry} />)
    await userEvent.click(screen.getByRole('button', { name: /重试/ }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})
