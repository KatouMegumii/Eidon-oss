import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { TimelineTip } from './TrajectoryTip'

describe('时间线条的悬浮气泡', () => {
  it('挂 body（不被时间线的 overflow 裁掉），钉在指针右下；tip 为 null 即收', async () => {
    const view = render(
      <div className="agent-traj" style={{ overflow: 'hidden' }}>
        <TimelineTip tip={{ x: 100, y: 50, text: 'read_file · 1.2s' }} />
      </div>,
    )
    const tip = screen.getByRole('tooltip')
    expect(tip).toHaveTextContent('read_file · 1.2s')
    expect(tip).toHaveClass('agent-traj__tl-tip')
    expect(view.container.contains(tip)).toBe(false)
    expect(tip.parentElement!.parentElement!.parentElement).toBe(document.body)

    view.rerender(
      <div className="agent-traj" style={{ overflow: 'hidden' }}>
        <TimelineTip tip={null} />
      </div>,
    )
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
  })
})
