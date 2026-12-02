import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { TurnMenuButton } from './TurnMenuButton'
import { publishTurnNav, resetTurnNav } from '../../lib/ai/turnNav'
import type { TurnMark } from '../../lib/ai/turnRail'

const mark = (over: Partial<TurnMark> = {}): TurnMark => ({
  id: 'u-1',
  at: 0,
  turn: 1,
  prompt: '',
  response: '',
  busy: false,
  ...over,
})

const twoTurns: TurnMark[] = [
  mark({ id: 'u-0', turn: 1, prompt: '这个数据集有哪些字段？', response: '有 3 个字段。' }),
  mark({
    id: 'u-2',
    at: 2,
    turn: 2,
    prompt: '按城市汇总一下',
    response: '已经按 city 汇总了 amount。',
  }),
]

/** 发布一次导航状态（`active` 默认"不知道"，要标的用例自己传）。 */
const publish = (
  next: Omit<Parameters<typeof publishTurnNav>[0], 'active' | 'loadedFrom'> & {
    active?: number
    /** 默认 0 = 全都在正文里；要验"未加载"的用例自己传。 */
    loadedFrom?: number
  },
) => {
  act(() => publishTurnNav({ active: -1, loadedFrom: 0, ...next }))
}

afterEach(() => {
  act(() => resetTurnNav())
})

describe('窄栏的轮次菜单（用户 2026-11-11）', () => {
  it('轨道没收起（宽栏）时不渲染 —— 导航就是右侧那条轨道', () => {
    publish({ marks: twoTurns, collapsed: false, jump: vi.fn() })
    render(<TurnMenuButton />)
    expect(screen.queryByRole('button', { name: '会话导航' })).toBeNull()
  })

  it('不足两轮不渲染（一枚刻度没有"定位"可言）', () => {
    publish({ marks: [twoTurns[0]], collapsed: true, jump: vi.fn() })
    render(<TurnMenuButton />)
    expect(screen.queryByRole('button', { name: '会话导航' })).toBeNull()
  })

  it('收起时出现按钮；点开是每轮的提问当标题', () => {
    publish({ marks: twoTurns, collapsed: true, jump: vi.fn() })
    render(<TurnMenuButton />)
    const trigger = screen.getByRole('button', { name: '会话导航' })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    const menu = screen.getByRole('menu', { name: '会话导航' })
    const rows = within(menu).getAllByRole('menuitem')
    expect(rows.map((r) => r.textContent)).toEqual(['这个数据集有哪些字段？', '按城市汇总一下'])
  })

  it('还没挂进正文的老轮次画成灰的（与轨道那截短刻度同一个读数）', () => {
    // 窗口从下标 2 开始 → 前两轮（at 0）还没加载
    publish({ marks: twoTurns, collapsed: true, active: 1, loadedFrom: 2, jump: vi.fn() })
    render(<TurnMenuButton />)
    fireEvent.click(screen.getByRole('button', { name: '会话导航' }))
    const rows = within(screen.getByRole('menu', { name: '会话导航' })).getAllByRole('menuitem')

    expect(rows[0]).toHaveClass('ai-turn-menu__item--unloaded')
    expect(rows[1]).not.toHaveClass('ai-turn-menu__item--unloaded')
  })

  it('纯图片的轮次没有提问：用「第 N 轮」占位', () => {
    publish({
      marks: [mark({ id: 'a', prompt: '', response: '' }), mark({ id: 'b', turn: 2 })],
      collapsed: true,
      jump: vi.fn(),
    })
    render(<TurnMenuButton />)
    fireEvent.click(screen.getByRole('button', { name: '会话导航' }))
    expect(
      within(screen.getByRole('menu', { name: '会话导航' })).getAllByRole('menuitem')[0],
    ).toHaveTextContent('第 1 轮')
  })

  it('悬停某一行：右侧浮出预览卡（提问 + 回复），移出菜单就收掉', () => {
    publish({ marks: twoTurns, collapsed: true, jump: vi.fn() })
    render(<TurnMenuButton />)
    fireEvent.click(screen.getByRole('button', { name: '会话导航' }))
    const rows = within(screen.getByRole('menu', { name: '会话导航' })).getAllByRole('menuitem')

    fireEvent.pointerEnter(rows[1])
    const card = screen.getByRole('tooltip')
    expect(card).toHaveTextContent('按城市汇总一下')
    expect(card).toHaveTextContent('已经按 city 汇总了 amount。')

    fireEvent.pointerLeave(rows[1].parentElement!.parentElement!)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('标出"现在读到哪一轮"：直接用共享的"生效项"（蓝底蓝字 + 勾）+ aria-current', () => {
    publish({ marks: twoTurns, collapsed: true, active: 1, jump: vi.fn() })
    render(<TurnMenuButton />)
    fireEvent.click(screen.getByRole('button', { name: '会话导航' }))
    const rows = within(screen.getByRole('menu', { name: '会话导航' })).getAllByRole('menuitem')

    // 行上：`aria-current` + 共享菜单的选中态（样式由 `.sel__opt--selected` 给，不再自造记号）
    expect(rows[1]).toHaveAttribute('aria-current', 'true')
    expect(rows[1]).toHaveClass('sel__opt--selected')
    expect(rows[0]).not.toHaveAttribute('aria-current')
    expect(rows[0]).not.toHaveClass('sel__opt--selected')
  })

  it('悬停时预览卡浮在那一行的**右侧**（放不下才翻左）', () => {
    publish({ marks: twoTurns, collapsed: true, active: 0, jump: vi.fn() })
    render(<TurnMenuButton />)
    fireEvent.click(screen.getByRole('button', { name: '会话导航' }))
    const rows = within(screen.getByRole('menu', { name: '会话导航' })).getAllByRole('menuitem')
    rows[1].getBoundingClientRect = () =>
      ({
        left: 300,
        right: 360,
        top: 100,
        bottom: 134,
        width: 60,
        height: 34,
        x: 300,
        y: 100,
        toJSON: () => ({}),
      }) as DOMRect

    fireEvent.pointerEnter(rows[1])
    const card = screen.getByRole('tooltip')
    // 360（行右缘）+ 8（间距）
    expect(card.style.left).toBe('368px')
    expect(card.style.top).toBe('100px')
  })

  it('滚列表时不触发 hover；滚完指针不动也不亮，真动一下才恢复', async () => {
    publish({ marks: twoTurns, collapsed: true, active: 0, jump: vi.fn() })
    render(<TurnMenuButton />)
    fireEvent.click(screen.getByRole('button', { name: '会话导航' }))
    const rows = within(screen.getByRole('menu', { name: '会话导航' })).getAllByRole('menuitem')
    const list = document.querySelector('.sel__list') as HTMLElement

    // 滚一下：行从指针底下过（enter + move 都来了），不算 hover
    fireEvent.scroll(list)
    fireEvent.pointerEnter(rows[1])
    fireEvent.mouseMove(rows[1])
    expect(screen.queryByRole('tooltip')).toBeNull()

    // 140ms 后守卫放开：指针真的动一下才出卡
    await new Promise((resolve) => setTimeout(resolve, 200))
    fireEvent.mouseMove(rows[1])
    expect(screen.getByRole('tooltip')).toHaveTextContent('按城市汇总一下')
  })

  it('列表的滚动条**常驻**（不靠 hover / 滚动事件）', () => {
    publish({ marks: twoTurns, collapsed: true, active: 0, jump: vi.fn() })
    render(<TurnMenuButton />)
    fireEvent.click(screen.getByRole('button', { name: '会话导航' }))
    const list = document.querySelector('.sel__list') as HTMLElement
    // 用户 2026-11-11："不行你就改成常驻" —— 类一直挂着，样式在 tokens.css 那唯一一份里
    expect(list).toHaveClass('is-scrollbar-visible')
  })

  it('滚轮一滚就屏蔽 hover（不依赖 scroll 事件是否派发）', async () => {
    publish({ marks: twoTurns, collapsed: true, active: 0, jump: vi.fn() })
    render(<TurnMenuButton />)
    fireEvent.click(screen.getByRole('button', { name: '会话导航' }))
    const rows = within(screen.getByRole('menu', { name: '会话导航' })).getAllByRole('menuitem')

    // 只有滚轮、没有 scroll：应用里跑的是 WebKit，这一条必须自己兜住
    fireEvent.wheel(rows[0])
    fireEvent.pointerEnter(rows[1])
    expect(screen.queryByRole('tooltip')).toBeNull()

    // 守卫放开后，指针真动一下才出卡
    await new Promise((resolve) => setTimeout(resolve, 200))
    fireEvent.mouseMove(rows[1])
    expect(screen.getByRole('tooltip')).toHaveTextContent('按城市汇总一下')
  })

  it('点一行：跳过去并收起菜单', () => {
    const jump = vi.fn()
    publish({ marks: twoTurns, collapsed: true, jump })
    render(<TurnMenuButton />)
    fireEvent.click(screen.getByRole('button', { name: '会话导航' }))
    const rows = within(screen.getByRole('menu', { name: '会话导航' })).getAllByRole('menuitem')

    fireEvent.click(rows[1])
    expect(jump).toHaveBeenCalledWith('u-2')
    expect(screen.getByRole('button', { name: '会话导航' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })

  it('正文变宽（轨道回来了）：菜单与按钮一起收掉', () => {
    publish({ marks: twoTurns, collapsed: true, jump: vi.fn() })
    render(<TurnMenuButton />)
    fireEvent.click(screen.getByRole('button', { name: '会话导航' }))
    expect(screen.getByRole('menu', { name: '会话导航' })).toBeInTheDocument()

    publish({ marks: [], collapsed: false, active: -1, jump: vi.fn() })
    expect(screen.queryByRole('menu', { name: '会话导航' })).toBeNull()
    expect(screen.queryByRole('button', { name: '会话导航' })).toBeNull()
  })
})
