import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { LoadingState } from './LoadingState'

/**
 * 加载态（2026-10-29，交付计划 ③「四态齐」）。
 *
 * 只验两件事：有默认文案（不会空白），自定义文案能覆盖（"正在导入 3,000 行"这种要说得出）。
 */
describe('加载态', () => {
  it('默认有文字，不是只有一个转圈', () => {
    render(<LoadingState />)
    expect(screen.getByText('加载中…')).toBeInTheDocument()
  })

  it('可以说明在等什么', () => {
    render(<LoadingState message="正在读取版本列表" />)
    expect(screen.getByText('正在读取版本列表')).toBeInTheDocument()
    expect(screen.queryByText('加载中…')).not.toBeInTheDocument()
  })
})
