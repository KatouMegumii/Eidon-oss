/**
 * 侧栏的**会话行**（用户 2026-11-06）。
 *
 * 用户的原话："hover 对话显示两个按钮，左边置顶，右边三个点 …… hover 之前显示时间，
 * hover 之后不显示时间、改成显示按钮；置顶的常驻也要显示置顶；取消置顶用 pin off。"
 *
 * jsdom 不加载样式表，所以"hover 换样子"这条只能钉**结构**（时间与按钮是同一行的两个兄弟、
 * 按钮常态存在但由 CSS 收成 0 宽）；交互（置顶 / 归档 / 分叉 / 复制 / 重命名）在这里钉死。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { renderWithQuery } from '../../test/renderWithQuery.testkit'
import type { AgentSession } from '../../lib/agentSessionApi'

const api = vi.hoisted(() => ({
  setPinned: vi.fn(),
  setArchived: vi.fn(),
  rename: vi.fn(),
  reveal: vi.fn(),
  fork: vi.fn(),
  remove: vi.fn(),
}))

vi.mock('../../lib/agentSessionApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/agentSessionApi')>()
  return { ...actual, agentSessionApi: { ...actual.agentSessionApi, ...api } }
})

import { SessionRow } from './SessionRow'

const session = (over: Partial<AgentSession> = {}): AgentSession => ({
  id: 'agent-1',
  title: '字段空值排查',
  project_id: 'p1',
  created_at: 1,
  updated_at: Math.floor(Date.now() / 1000) - 60,
  message_count: 4,
  status: 'done',
  model: null,
  thinking_level: null,
  last_run_at: Math.floor(Date.now() / 1000) - 60,
  last_duration_ms: 1200,
  last_tokens: 380,
  pinned: false,
  archived: false,
  ...over,
})

function PathProbe() {
  const loc = useLocation()
  return <div data-testid="path">{loc.pathname}</div>
}

function renderRow(s: AgentSession = session()) {
  return renderWithQuery(
    <MemoryRouter initialEntries={['/projects/p1']}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              <SessionRow session={s} active={false} onOpen={() => {}} />
              <PathProbe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(navigator, {
    clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
  })
})

describe('会话行 · 形态', () => {
  it('常态：标题 + 相对时间；标题才是跳转按钮', async () => {
    const onOpen = vi.fn()
    renderWithQuery(
      <MemoryRouter initialEntries={['/projects/p1']}>
        <SessionRow session={session()} active={false} onOpen={onOpen} />
      </MemoryRouter>,
    )

    const label = screen.getByRole('button', { name: /字段空值排查/ })
    const row = label.closest('.ws-tree-session-row') as HTMLElement
    // 时间与两枚按钮是同一行的兄弟：CSS 靠 hover 把时间换成按钮（宽度不抖）
    expect(row.querySelector('.ws-tree-session-time')?.textContent).toMatch(/刚刚|分钟|小时|今天/)
    expect(screen.getByRole('button', { name: '置顶' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '对话操作' })).toBeInTheDocument()

    await userEvent.click(label)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('归档的：行上带 data-archived（标题在列表里灰一档，跟还在用的分得开）', () => {
    const { container } = renderRow(session({ archived: true }))
    const row = container.querySelector('.ws-tree-session-row') as HTMLElement
    expect(row.dataset['archived']).toBe('true')

    const { container: normal } = renderRow(session())
    expect(
      (normal.querySelector('.ws-tree-session-row') as HTMLElement).dataset['archived'],
    ).toBeUndefined()
  })

  it('置顶的：常驻一枚 pin，按钮变成「取消置顶」（pin-off 图标）', () => {
    const { container } = renderRow(session({ pinned: true }))

    expect(container.querySelector('.ws-tree-pinned')).not.toBeNull()
    const unpin = screen.getByRole('button', { name: '取消置顶' })
    // lucide 的 pin-off 类名是 `lucide-pin-off`
    expect(unpin.querySelector('.lucide-pin-off')).not.toBeNull()
  })

  it('行首一格：常态放标记，hover 原位换成置顶按钮（标题与时间都不许被顶开）', () => {
    // 用户 2026-11-06："这个置顶放在原来 icon 的位置" → "把 hover 的置顶按钮放在现在标识的位置"：
    // 标记与按钮叠在同一格里，谁出现都不改行宽。
    const { container } = renderRow(session({ pinned: true }))
    const row = container.querySelector('.ws-tree-session-row') as HTMLElement
    const slot = row.querySelector('.ws-tree-session-pin')!
    const time = row.querySelector('.ws-tree-session-time')!

    // 行首第一格，标记与按钮都在里面（按钮就是「取消置顶」）
    expect(row.firstElementChild).toBe(slot)
    expect(slot.querySelector('.ws-tree-pinned')).not.toBeNull()
    expect(slot.querySelector('button')?.getAttribute('aria-label')).toBe('取消置顶')
    // 标记与按钮的图标**同尺寸**：hover 换的是图标，不是大小（用户 2026-11-06）
    const markerIcon = slot.querySelector('.ws-tree-pinned svg')!
    const buttonIcon = slot.querySelector('button svg')!
    expect(markerIcon.getAttribute('width')).toBe(buttonIcon.getAttribute('width'))
    expect(markerIcon.getAttribute('height')).toBe(buttonIcon.getAttribute('height'))
    // 时间仍是行末那一项（后面只剩宽度归零的动作按钮），右缘固定
    expect(time.nextElementSibling?.className).toBe('ws-tree-session-actions')
  })

  it('没置顶的那一行：行首那格只有按钮（常态不可见），没有标记', () => {
    const { container } = renderRow(session())
    const slot = container.querySelector('.ws-tree-session-pin')!

    expect(slot.querySelector('.ws-tree-pinned')).toBeNull()
    expect(slot.querySelector('button')?.getAttribute('aria-label')).toBe('置顶')
  })
})

describe('会话行 · 置顶', () => {
  it('点置顶：写最终状态，然后重拉这个项目的会话', async () => {
    api.setPinned.mockResolvedValue(true)
    renderRow()

    await userEvent.click(screen.getByRole('button', { name: '置顶' }))

    await waitFor(() => expect(api.setPinned).toHaveBeenCalledWith('agent-1', true))
  })

  it('已置顶时点它 = 取消置顶（传 false，不是"翻转"）', async () => {
    api.setPinned.mockResolvedValue(true)
    renderRow(session({ pinned: true }))

    await userEvent.click(screen.getByRole('button', { name: '取消置顶' }))

    await waitFor(() => expect(api.setPinned).toHaveBeenCalledWith('agent-1', false))
  })
})

describe('会话行 · ⋯ 菜单', () => {
  it('⋯ 的锚点在**状态更新之后**仍要指向那颗按钮（用 `e.currentTarget` 会拿到 null）', async () => {
    // 真实浏览器里 React 在派发结束就把 `currentTarget` 置空；更新函数是之后才跑的，
    // 所以 `setAnchor((prev) => … e.currentTarget)` 永远是 null —— 菜单打不开。
    // 这里先 click、再让它 flush 一次，模拟真机那次延迟（`userEvent.click` 在 act 里
    // 同步刷完，正好掩盖了这个 bug）。
    renderRow()
    const more = screen.getByRole('button', { name: '对话操作' })
    fireEvent.click(more)
    await act(async () => {})

    expect(
      await screen.findByRole('menuitem', { name: '分叉会话' }, { timeout: 3000 }),
    ).toBeInTheDocument()
  })

  it('五项、没有快捷键字样；归档不在菜单里（已挪到行内按钮）', async () => {
    renderRow()

    await userEvent.click(screen.getByRole('button', { name: '对话操作' }))

    // 菜单是懒加载的（Suspense），第一帧还没挂上
    const items = (await screen.findAllByRole('menuitem', {}, { timeout: 3000 })).map(
      (el) => el.textContent,
    )
    expect(items).toEqual(['重命名', '分叉会话', '复制 Session ID', '在 Finder 中显示', '删除'])
    // 用户 2026-11-06："不需要显示快捷键"
    for (const label of items) expect(label).not.toMatch(/[⌘⇧⌥⌃]/)
    // 用户 2026-11-06："把归档会话从下拉菜单里移出来，作为 icon button 放在三个点的左边"
    expect(screen.queryByRole('menuitem', { name: /归档/ })).toBeNull()
  })

  it('删除对话：二次确认后走删除命令，并重拉这个项目的会话', async () => {
    api.remove.mockResolvedValue(true)
    renderRow()

    await userEvent.click(screen.getByRole('button', { name: '对话操作' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: '删除' }))
    const dialog = await screen.findByRole('dialog', { name: '删除对话' })
    await userEvent.click(within(dialog).getByRole('button', { name: '移到回收站' }))

    await waitFor(() => expect(api.remove).toHaveBeenCalledWith('agent-1'))
  })

  it('归档是 ⋯ 左边的行内按钮：点了走归档命令，已归档的换成取消归档', async () => {
    api.setArchived.mockResolvedValue(true)
    const { container } = renderRow()

    const actions = container.querySelector('.ws-tree-session-actions') as HTMLElement
    const buttons = Array.from(actions.querySelectorAll('button'))
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['归档会话', '对话操作'])

    await userEvent.click(screen.getByRole('button', { name: '归档会话' }))
    await waitFor(() => expect(api.setArchived).toHaveBeenCalledWith('agent-1', true))
  })

  it('已归档的：那颗按钮是「取消归档」（传 false）', async () => {
    api.setArchived.mockResolvedValue(true)
    renderRow(session({ archived: true }))

    await userEvent.click(screen.getByRole('button', { name: '取消归档' }))
    await waitFor(() => expect(api.setArchived).toHaveBeenCalledWith('agent-1', false))
  })

  it('分叉会话：复制出一段新的，并直接打开它', async () => {
    api.fork.mockResolvedValue(session({ id: 'agent-fork', title: '字段空值排查 · 分支' }))
    renderRow()

    await userEvent.click(screen.getByRole('button', { name: '对话操作' }))
    await userEvent.click(
      await screen.findByRole('menuitem', { name: '分叉会话' }, { timeout: 3000 }),
    )

    await waitFor(() => expect(api.fork).toHaveBeenCalled())
    const [, newId] = api.fork.mock.calls[0]!
    expect(newId).toMatch(/^agent-/)
    await waitFor(() => expect(screen.getByTestId('path').textContent).toBe('/chat/agent-fork'))
  })

  it('复制 Session ID → 写进剪贴板', async () => {
    renderRow()
    await userEvent.click(screen.getByRole('button', { name: '对话操作' }))
    await userEvent.click(
      await screen.findByRole('menuitem', { name: '复制 Session ID' }, { timeout: 3000 }),
    )

    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith('agent-1'))
  })

  it('在 Finder 中显示 → 走 reveal 命令', async () => {
    api.reveal.mockResolvedValue(true)
    renderRow()
    await userEvent.click(screen.getByRole('button', { name: '对话操作' }))
    await userEvent.click(
      await screen.findByRole('menuitem', { name: '在 Finder 中显示' }, { timeout: 3000 }),
    )

    await waitFor(() => expect(api.reveal).toHaveBeenCalledWith('agent-1'))
  })

  it('重命名：打开同一张改名卡（名词是「对话」），提交后调 rename', async () => {
    api.rename.mockResolvedValue(true)
    renderRow()

    await userEvent.click(screen.getByRole('button', { name: '对话操作' }))
    await userEvent.click(
      await screen.findByRole('menuitem', { name: '重命名' }, { timeout: 3000 }),
    )

    expect(await screen.findByRole('dialog', { name: '重命名对话' })).toBeInTheDocument()
    const input = screen.getByLabelText('新名称')
    await userEvent.clear(input)
    await userEvent.type(input, '新的名字')
    await userEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(api.rename).toHaveBeenCalledWith('agent-1', '新的名字'))
  })
})
