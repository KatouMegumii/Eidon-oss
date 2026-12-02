/**
 * 对话页：路由 ↔ store 的同步。
 *
 * 这里钉的是 2026-10-19 实机崩过的那个序列：
 *   发出第一句 → store 有了 sessionId、地址还是 `/chat` → 旧的 effect 判定
 *   "地址说新对话、store 却有会话" → `newSession()` → `clear()` → `agent.reset()`
 *   而此刻正在流式输出 → pi 抛 `Agent is already processing` → 整页崩（红屏）。
 *
 * 两条不变量：
 *   ① store 有会话而地址没有 id 时，**同步地址**（replace），不是清空；
 *   ② 正在跑的时候**绝不清空**。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithQuery as render } from '../../test/renderWithQuery.testkit'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import ConversationPage from './ConversationPage'
import { useAgentStore } from '../../store/agentStore'
import { PageContextProvider } from '../../components/layout/PageContext'
import { PageContextSlot } from '../../components/layout/PageContext.testkit'
import { useTopbarHidden } from '../../components/layout/usePageContext'
import { PageActionsProvider, PageActionsSlot } from '../../components/layout/PageActions'

vi.mock('../../lib/agentSessionApi', () => ({
  agentSessionApi: {
    list: vi.fn().mockResolvedValue([]),
    load: vi.fn(),
    save: vi.fn(),
    rename: vi.fn(),
    remove: vi.fn(),
    setGoal: vi.fn().mockResolvedValue(true),
  },
}))

function LocationProbe() {
  const loc = useLocation()
  return <div data-testid="path">{loc.pathname}</div>
}

/** 模拟"已经在新建会话页时再点一次侧栏那枚按钮"：地址不变，只有 state.nonce 变。 */
function ReenterProbe() {
  const navigate = useNavigate()
  return (
    <button type="button" onClick={() => navigate('/chat', { state: { fresh: true, nonce: 2 } })}>
      再点新会话
    </button>
  )
}

/** 读出这一页有没有把顶栏关掉（外壳的 `useTopbarHidden` 读同一份 context）。 */
function TopbarProbe() {
  return <div data-testid="topbar-hidden">{String(useTopbarHidden())}</div>
}

/** `state` = 侧栏「新会话」/ 项目行「+」带过来的入口意图（2026-11-06）。 */
const renderAt = (path: string, state?: Record<string, unknown>) =>
  render(
    <MemoryRouter initialEntries={[{ pathname: path, state }]}>
      <PageContextProvider>
        <Routes>
          <Route
            path="/chat"
            element={
              <>
                <ConversationPage />
                <LocationProbe />
                <TopbarProbe />
              </>
            }
          />
          <Route
            path="/chat/:sessionId"
            element={
              <>
                <ConversationPage />
                <LocationProbe />
                <TopbarProbe />
              </>
            }
          />
        </Routes>
      </PageContextProvider>
    </MemoryRouter>,
  )

const newSession = vi.fn()
const switchSession = vi.fn().mockResolvedValue(undefined)
const init = vi.fn()
const setSessionProject = vi.fn()
const loadSessions = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  init.mockResolvedValue(undefined)
  loadSessions.mockResolvedValue([])
  // 只替换路由/会话相关的动作，界面其余部分用真实 store
  useAgentStore.setState({
    newSession,
    switchSession,
    loadSessions,
    setSessionProject,
    loadModels: vi.fn().mockResolvedValue(undefined),
    init,
  } as never)
})

describe('对话页：路由与 store 同步', () => {
  it('发出第一句之后（挂载后 store 才有会话、地址没 id）→ **同步地址**，不清空', async () => {
    // 2026-10-19 崩过的那条路：地址没 id 时若把 store 的会话当成"用户要新对话"去 clear()，
    // 正在流式输出就会 agent.reset() → 整页红屏。
    // 2026-11-06 收紧：挂载那一刻**就已经存在**的会话不写回地址（它是"上一次的会话"，
    // 拿它写地址 = 点新会话却跳回旧会话），所以这里模拟的是"挂载之后才出现的"。
    useAgentStore.setState({ sessionId: null, streaming: false } as never)

    renderAt('/chat')
    await act(async () => {})
    act(() => useAgentStore.setState({ sessionId: 'agent-a' } as never))

    // 地址被 replace 成带 id 的形式
    await vi.waitFor(() => expect(screen.getByTestId('path').textContent).toBe('/chat/agent-a'))
    // 关键：没有走"清空"这条路
    expect(newSession).not.toHaveBeenCalled()
  })

  it('**正在跑的时候绝不清空**（清空会 agent.reset()，pi 在跑时会抛错）', async () => {
    useAgentStore.setState({ sessionId: 'agent-a', streaming: true } as never)

    renderAt('/chat')
    await act(async () => {})

    expect(newSession).not.toHaveBeenCalled()
  })

  it('地址 id 与 store 相同但**一条消息都没有** → 补加载一次（从设置返回的形态）', async () => {
    // 2026-10-22 用户："返回之后，如果是到会话，不会自动加载"。
    // store 里还留着这个 id、items 却空了 → 旧逻辑 `sessionId !== current` 不成立，什么都不加载。
    useAgentStore.setState({
      sessionId: 'agent-a',
      items: [],
      sessionLoading: false,
      streaming: false,
    } as never)

    renderAt('/chat/agent-a')
    await act(async () => {})
    await act(async () => {})

    expect(switchSession).toHaveBeenCalledWith('agent-a')
    // **只补一次**：空会话是合法状态，无脑重试会死循环
    expect(switchSession).toHaveBeenCalledTimes(1)
  })

  it('地址带 id 且与 store 不同 → 切到那一段', async () => {
    useAgentStore.setState({ sessionId: 'agent-a', streaming: false } as never)

    renderAt('/chat/agent-b')
    await act(async () => {})

    expect(switchSession).toHaveBeenCalledWith('agent-b')
  })
})

describe('「新会话」入口意图（2026-11-06）', () => {
  it('带 fresh 进来：不恢复上一段，也不把旧会话写回地址', async () => {
    // 用户："点新会话却没反应 / 又回到上一段"。`init()` 会恢复最近一段会话，
    // 新会话入口**明确不要**它；挂载时就存在的会话也不许往地址里写。
    useAgentStore.setState({ sessionId: 'agent-a', items: [], streaming: false } as never)

    renderAt('/chat', { fresh: true, nonce: 1 })
    await act(async () => {})
    await act(async () => {})

    expect(newSession).toHaveBeenCalledTimes(1)
    expect(init).not.toHaveBeenCalled()
    expect(screen.getByTestId('path').textContent).toBe('/chat')
  })

  it('同一个入口再点一次（nonce 变）→ 再清一次', async () => {
    // 已经在新建会话页时再点侧栏那枚按钮：地址没变，只有 state.nonce 变。
    useAgentStore.setState({ sessionId: 'agent-a', items: [], streaming: false } as never)

    render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { fresh: true, nonce: 1 } }]}>
        <PageContextProvider>
          <Routes>
            <Route
              path="/chat"
              element={
                <>
                  <ConversationPage />
                  <ReenterProbe />
                </>
              }
            />
          </Routes>
        </PageContextProvider>
      </MemoryRouter>,
    )
    await act(async () => {})
    expect(newSession).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '再点新会话' }))
    await act(async () => {})

    expect(newSession).toHaveBeenCalledTimes(2)
  })

  it('项目行「+」带 projectId：清空后把新会话绑到那个项目', async () => {
    useAgentStore.setState({ sessionId: 'agent-a', items: [], streaming: false } as never)

    renderAt('/chat', { fresh: true, nonce: 3, projectId: 'p2' })
    await act(async () => {})
    await act(async () => {})

    expect(newSession).toHaveBeenCalledTimes(1)
    expect(setSessionProject).toHaveBeenCalledWith('p2')
  })
})

describe('对话顶栏的会话名（用户 2026-11-09）', () => {
  /** 把注入顶栏的那一枚节点画在测试树里（外壳里它是顶栏的 context）。 */
  const renderTopbar = (path: string, panel?: 'trajectory') =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <PageContextProvider>
          <Routes>
            <Route
              path="/chat/:sessionId"
              element={
                <>
                  <ConversationPage panel={panel} />
                  <PageContextSlot />
                </>
              }
            />
          </Routes>
        </PageContextProvider>
      </MemoryRouter>,
    )

  it('/chat/:id：会话名前面有那枚 `message-square`（与四栏栏头同一枚、同一档）', async () => {
    // 用户 2026-11-10（圈着宽版顶栏的「会话」）："这个宽版的，为啥没有窄版的那个 icon，也加上嗷，要一样的"。
    useAgentStore.setState({
      sessionId: 'agent-a',
      sessionTitle: '门店复盘',
      streaming: false,
    } as never)

    const { container } = renderTopbar('/chat/agent-a')
    await act(async () => {})

    const icon = container.querySelector('.ws-topbar__context-icon')
    expect(icon, '顶栏 context 里应当有那枚类型图标').not.toBeNull()
    expect(icon!.tagName.toLowerCase()).toBe('svg')
    expect(icon!.getAttribute('aria-hidden')).toBe('true')
    // 与栏头那枚同一个尺寸 / 同一套类（`ws-split-head__icon` 与它共用一条规则）
    expect(icon!.getAttribute('width')).toBe('15')
    const chip = container.querySelector('.ws-context-name')!
    expect(icon!.nextElementSibling, '图标必须紧贴在会话名前面').toBe(chip)
  })

  it('/chat/:id：顶栏的会话名是**可点改名**的那一枚 chip（与页面 / 数据集同一个控件）', async () => {
    useAgentStore.setState({
      sessionId: 'agent-a',
      sessionTitle: '门店复盘',
      streaming: false,
    } as never)

    renderTopbar('/chat/agent-a')
    await act(async () => {})

    const chip = screen.getByTitle('点击重命名')
    expect(chip.classList.contains('ws-context-name')).toBe(true)
    expect(chip.textContent).toBe('门店复盘')
  })

  it('在顶栏改这个名字：tab 进输入 → Enter → 二次确认 → 交给 store', async () => {
    const renameSession = vi.fn().mockResolvedValue(undefined)
    useAgentStore.setState({
      sessionId: 'agent-a',
      sessionTitle: '门店复盘',
      streaming: false,
      renameSession,
    } as never)

    renderTopbar('/chat/agent-a')
    await act(async () => {})

    await userEvent.click(screen.getByTitle('点击重命名'))
    const input = screen.getByRole('textbox', { name: '会话名称' })
    await userEvent.clear(input)
    await userEvent.type(input, '门店复盘 v2{Enter}')

    const dialog = screen.getByText('确认重命名').closest('.modal') as HTMLElement
    await userEvent.click(
      dialog.querySelector<HTMLElement>('.modal-form__actions button:last-child')!,
    )
    expect(renameSession).toHaveBeenCalledWith('agent-a', '门店复盘 v2')
  })

  it('轨迹打开时顶栏是「轨迹」，不带改名（那不是一段会话）', async () => {
    useAgentStore.setState({
      sessionId: 'agent-a',
      sessionTitle: '门店复盘',
      streaming: false,
    } as never)

    renderTopbar('/chat/agent-a', 'trajectory')
    await act(async () => {})

    expect(screen.queryByTitle('点击重命名')).toBeNull()
    expect(screen.getByText('轨迹')).toBeInTheDocument()
  })
})

describe('新建对话的顶栏', () => {
  it('/chat（无 id）→ **关掉顶栏**（发起面不需要那行标题）', async () => {
    useAgentStore.setState({ sessionId: null, streaming: false } as never)

    renderAt('/chat')
    await act(async () => {})

    expect(screen.getByTestId('topbar-hidden').textContent).toBe('true')
  })

  it('/chat/:id → 顶栏回来（显示这段会话的标题）', async () => {
    useAgentStore.setState({ sessionId: 'agent-a', streaming: false } as never)

    renderAt('/chat/agent-a')
    await act(async () => {})

    expect(screen.getByTestId('topbar-hidden').textContent).toBe('false')
  })
})

describe('轨迹入口（顶栏 action 区）', () => {
  const userItem = {
    id: 'u1',
    index: 0,
    role: 'user' as const,
    text: '你好',
    thinking: '',
    streaming: false,
    error: null,
    stopped: false,
    tools: [],
  }

  it('点 Route 图标 → 可视区显示轨迹并保持激活样式；再点（图标已变）回到对话', async () => {
    useAgentStore.setState({ sessionId: 'agent-a', items: [userItem], streaming: false } as never)

    render(
      <MemoryRouter initialEntries={['/chat/agent-a']}>
        <PageActionsProvider>
          <Routes>
            <Route path="/chat/:sessionId" element={<ConversationPage />} />
          </Routes>
          <PageActionsSlot />
        </PageActionsProvider>
      </MemoryRouter>,
    )
    await act(async () => {})

    // 未激活：Route 图标
    const toggle = screen.getByRole('button', { name: '轨迹' })
    expect(toggle.querySelector('.lucide-route')).not.toBeNull()

    fireEvent.click(toggle)
    expect(screen.getByRole('region', { name: '轨迹' })).toBeInTheDocument()
    // 激活态：换成 MessageSquareReply，按钮点亮
    const back = screen.getByRole('button', { name: '返回对话' })
    expect(back.querySelector('.lucide-message-square-reply')).not.toBeNull()
    expect(back).toHaveClass('topbar-icon-btn--on')

    fireEvent.click(back)
    expect(screen.queryByRole('region', { name: '轨迹' })).toBeNull()
    expect(screen.getByRole('button', { name: '轨迹' })).toBeInTheDocument()
  })
})
