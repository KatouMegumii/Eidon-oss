import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Database } from 'lucide-react'
import { EmptyState } from './EmptyState'

describe('EmptyState — unified top-level empty page', () => {
  it('renders icon tile, title, description and CTAs in the fixed layout', () => {
    render(
      <EmptyState
        title="还没有数据集"
        description="从文件或粘贴创建。"
        icon={<Database size={99} data-testid="big-icon" />}
        primaryAction={<button>新建数据集</button>}
        secondaryAction={<button>查看帮助</button>}
      />,
    )

    const tile = document.querySelector('.empty-state__tile')
    expect(tile).toBeInTheDocument()
    // The tile always wraps the caller's icon (`.empty-state__tile svg`
    // normalizes it to the 24px spec via CSS, which jsdom doesn't apply).
    expect(tile!.querySelector('svg')).not.toBeNull()

    expect(screen.getByText('还没有数据集')).toHaveClass('empty-state__title')
    expect(screen.getByText('从文件或粘贴创建。')).toHaveClass('empty-state__desc')
    expect(screen.getByRole('button', { name: '新建数据集' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '查看帮助' })).toBeInTheDocument()
    expect(document.querySelector('.empty-state__actions')).not.toBeNull()
  })

  it('renders no actions row when no CTAs are given', () => {
    render(<EmptyState title="暂无任务" />)
    expect(screen.getByText('暂无任务')).toBeInTheDocument()
    expect(document.querySelector('.empty-state__actions')).toBeNull()
  })
})
