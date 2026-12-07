import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import type { Project } from '../../lib/projectApi'

vi.mock('../../lib/projectApi', () => ({
  projectApi: { create: vi.fn(), list: vi.fn(), open: vi.fn(), rename: vi.fn(), delete: vi.fn() },
}))

vi.mock('../../lib/anim', () => ({
  useCollapseAnim: () => ({ current: null }),
  usePopoverEnterAnim: () => ({ current: null }),
  useTreeFadeAnim: () => ({ current: null }),
}))

vi.mock('../../lib/pageApi', () => ({
  pageApi: { create: vi.fn(), list: vi.fn(), rename: vi.fn(), remove: vi.fn() },
}))

vi.mock('../../lib/agentSessionApi', () => ({
  agentSessionApi: {
    list: vi.fn(),
    load: vi.fn(),
    save: vi.fn(),
    rename: vi.fn(),
    remove: vi.fn(),
    // 会话行 ⋯ 菜单与置顶按钮用的四个（2026-11-06 加的）
    setPinned: vi.fn().mockResolvedValue(true),
    setArchived: vi.fn().mockResolvedValue(true),
    fork: vi.fn(),
    reveal: vi.fn().mockResolvedValue(true),
  },
}))

/**
 * 侧栏偏好（2026-11-06 起落库）：默认"没设置过"，单条用例里按需要种子。
 * 用 hoisted 的两枚函数，`beforeEach` 里重置实现（`clearAllMocks` 会清掉实现）。
 */
const prefsApi = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }))
vi.mock('../../lib/sidebarPrefsApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/sidebarPrefsApi')>()
  return {
    ...actual,
    sidebarPrefsApi: {
      get: () => prefsApi.get(),
      set: (prefs: unknown) => prefsApi.set(prefs),
    },
  }
})

import { queryKeys } from '../../lib/queryKeys'
import { setChatColumnClosed, useChatColumnClosed } from '../../lib/chatColumn'
import {
  createTestQueryClient,
  renderWithQuery,
  seedQuery,
} from '../../test/renderWithQuery.testkit'
import { projectApi } from '../../lib/projectApi'
import { pageApi } from '../../lib/pageApi'
import { agentSessionApi, type AgentSession } from '../../lib/agentSessionApi'
import { useAgentStore } from '../../store/agentStore'
import { workspaceNav } from '../../lib/workspaceNav'
import { ProjectSidebarList } from './ProjectSidebarList'

const mockPageApi = vi.mocked(pageApi)
const mockSessionApi = vi.mocked(agentSessionApi)

/** 一段属于 p1 的对话（侧栏「对话」组）。 */
const session1: AgentSession = {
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
}

const p1: Project = {
  id: 'p1',
  name: '暑期经营洞察',
  description: '',
  created_at: '2026-01-01 00:00:00',
  updated_at: '2026-01-01 00:00:00',
  last_opened_at: null,
} as never

/** 把当前地址写在 DOM 上 —— 断言"真的导航了"，而不是"调了某个函数"。 */
function PathProbe() {
  const loc = useLocation()
  return <div data-testid="path">{loc.pathname}</div>
}

/** 这一趟导航带没带 state（「浏览产物」要带"进编辑器别收侧栏"的意图）。 */
function NavStateProbe() {
  const loc = useLocation()
  return <div data-testid="nav-state">{JSON.stringify(loc.state)}</div>
}

/** 四栏里对话栏收没收起（用户 2026-11-19）：点会话不会再导航，只能看这个状态。 */
function ChatColumnProbe() {
  return <div data-testid="chat-closed">{useChatColumnClosed() ? 'closed' : 'open'}</div>
}

function renderTree(path = '/projects/p1', projects: Project[] = [p1]) {
  return renderWithQuery(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              <ProjectSidebarList />
              <PathProbe />
              <NavStateProbe />
              <ChatColumnProbe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
    { client: seedQuery(createTestQueryClient(), queryKeys.projects(), projects) },
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  prefsApi.get.mockResolvedValue({
    order_by: 'updated',
    project_order: [],
    session_order: {},
    collapsed_projects: [],
    pinned_projects: [],
  })
  prefsApi.set.mockImplementation(async (prefs: unknown) => prefs)
  localStorage.clear()
  setChatColumnClosed(false)
  mockPageApi.list.mockResolvedValue([])
  mockSessionApi.list.mockResolvedValue([])
})

/**
 * 项目子树。
 *
 * 原来这里还有一组"分析平铺在子树里"的用例（图标 / 路由 / 读取失败当空态）——
 * 2026-09-22 分析功能整体停用后那些条目没了。**页面**这一层（P6 第一刀：空白页面）
 * 接了真实数据，下面这组钉的就是它。
 */
describe('ProjectSidebarList · 项目子树', () => {
  it('子树没有内容时只有一行「暂无对话」（不是空容器）', async () => {
    renderTree()
    await screen.findByRole('button', { name: /暑期经营洞察/ })
    const inner = document.querySelector('.ws-tree-pages__inner') as HTMLElement
    expect(Array.from(inner.children).map((el) => el.textContent)).toEqual(['暂无对话'])
  })

  it('对话刚存完：侧栏立刻出现，不靠重拉（页面不再进树）', async () => {
    // 2026-11-05：页面归产物栏，树里只留对话。
    const { client } = renderTree()
    await screen.findByText('暂无对话')

    act(() => workspaceNav(client).upsertSession(session1))
    expect(
      await screen.findByRole('button', { name: new RegExp(session1.title) }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /经营看板/ })).toBeNull()
    expect(mockSessionApi.list).toHaveBeenCalledTimes(1)
  })
  it('收起着的项目不拉页面（收起的不请求）', async () => {
    // 2026-11-06 起收起状态在库里（`app_settings`），不再是 localStorage
    prefsApi.get.mockResolvedValue({
      project_order: [],
      collapsed_projects: ['p1'],
      pinned_projects: [],
    })
    renderTree('/datasets')

    await screen.findByRole('button', { name: /暑期经营洞察/ })
    expect(mockPageApi.list).not.toHaveBeenCalled()
  })

  it('收起项目**写进库里的偏好**（不再是 localStorage）', async () => {
    renderTree()
    await screen.findByRole('button', { name: /暑期经营洞察/ })

    // 2026-11-06：整行可点收起（原来的 chevron 按钮已去掉）
    await userEvent.click(screen.getByRole('button', { name: /暑期经营洞察/ }))
    await waitFor(() =>
      expect(document.querySelector('.ws-tree-pages')?.getAttribute('data-open')).toBe('false'),
    )
    expect(prefsApi.set).toHaveBeenCalledWith(
      expect.objectContaining({ collapsed_projects: ['p1'] }),
    )
    // 旧的那份 localStorage 不再写（换台机器 / 清缓存就丢，用户点名要改掉）
    expect(localStorage.getItem('ws.sidebar.collapsedProjectIds.v1')).toBeNull()
  })

  it('重开时按库里记的折叠状态渲染；但**当前所在的项目**自动展开', async () => {
    prefsApi.get.mockResolvedValue({
      project_order: [],
      collapsed_projects: ['p1'],
      pinned_projects: [],
    })

    // 停在 /projects/p1：活跃项目故意展开，并把"展开"写回偏好
    renderTree()
    await waitFor(() =>
      expect(document.querySelector('.ws-tree-pages')?.getAttribute('data-open')).toBe('true'),
    )
    expect(prefsApi.set).toHaveBeenCalledWith(expect.objectContaining({ collapsed_projects: [] }))
  })
})

describe('侧栏「对话」组（B 方案：侧栏列当前项目的对话）', () => {
  it('项目下的对话按最近排、带相对时间', async () => {
    mockSessionApi.list.mockResolvedValue([session1])
    renderTree()

    const label = await screen.findByRole('button', { name: /字段空值排查/ })
    // 2026-11-06 起行是容器（标题是里面那个按钮），时间在同级的 `.ws-tree-session-time` 上。
    const row = label.closest('.ws-tree-session-row') as HTMLElement
    expect(mockSessionApi.list).toHaveBeenCalledWith('p1')
    // 相对时间（刚跑过 = 今天/N 分钟前），不是时间戳
    expect(row.textContent).not.toContain(String(session1.updated_at))
    expect(row.textContent).toMatch(/刚刚|分钟|小时|今天/)
  })

  it('只有对话、没有页面时**不出分组标题**（单一类型不需要标题区分）', async () => {
    mockSessionApi.list.mockResolvedValue([session1])
    renderTree()

    await screen.findByRole('button', { name: /字段空值排查/ })
    expect(screen.queryByText('对话')).not.toBeInTheDocument()
    expect(screen.queryByText('页面')).not.toBeInTheDocument()
  })

  it('会话行的选中态跟**路由**走：人不在对话页时那一行不许亮', async () => {
    // 2026-10-22 用户："为什么返回的时候，那个会话会被选中？"
    // 根因：选中态读的是 store 里的 `sessionId`（= 上次打开过的会话），
    // 离开对话页之后它仍然留着 → 停在首页/设置页时那行还亮着。
    mockSessionApi.list.mockResolvedValue([session1])
    useAgentStore.setState({ sessionId: 'agent-1' } as never)

    renderTree('/')
    const row = await screen.findByRole('button', { name: /字段空值排查/ })
    expect(row.className).not.toContain('ws-tree-page-row--active')
  })

  it('站在 `/chat/:id` 上时，那一行才亮（同一个 id）', async () => {
    mockSessionApi.list.mockResolvedValue([session1])
    useAgentStore.setState({ sessionId: 'agent-1' } as never)

    renderTree('/chat/agent-1')
    const label = await screen.findByRole('button', { name: /字段空值排查/ })
    // 选中态挂在**行**上（标题按钮只是行里的一段）
    const row = label.closest('.ws-tree-session-row') as HTMLElement
    expect(row.className).toContain('ws-tree-page-row--active')
  })

  it('点一段对话 = **导航到那个会话页**（会话是主视区的一页，不再是浮窗）', async () => {
    mockSessionApi.list.mockResolvedValue([session1])
    renderTree()

    // 路由探针：断言真的跳到了 /chat/:id，而不是"开了个浮窗"
    await userEvent.click(await screen.findByRole('button', { name: /字段空值排查/ }))
    await waitFor(() =>
      expect(document.querySelector('[data-testid="path"]')?.textContent).toBe('/chat/agent-1'),
    )
  })

  it('四栏里开着页面时换会话：**页面跟着过去**，不会把编辑区关掉', async () => {
    /* 用户 2026-11-16："打开一个页面时切换会话，不应该把页面也关掉，
       应该是保持页面，然后只切换会话栏的会话内容"。 */
    mockSessionApi.list.mockResolvedValue([session1])
    renderTree('/chat/agent-0/canvas/p1/g1')

    await userEvent.click(await screen.findByRole('button', { name: /字段空值排查/ }))
    await waitFor(() =>
      expect(document.querySelector('[data-testid="path"]')?.textContent).toBe(
        '/chat/agent-1/canvas/p1/g1',
      ),
    )
  })

  it('换到**别的项目**的会话：那一页要关掉（页面属于旧项目）', async () => {
    /* 用户 2026-11-17："当我换项目的时候，怎么还是只切对话？" —— 同项目换会话留页面，
       换项目就不留。 */
    /* 侧栏每个项目只列**自己的**会话（`agentSessionApi.list(projectId)`），所以按参数过滤。 */
    mockSessionApi.list.mockImplementation(async (projectId?: string) =>
      projectId === 'p2'
        ? [{ ...session1, id: 'agent-9', title: '另一个项目的对话', project_id: 'p2' }]
        : [session1],
    )
    renderTree('/chat/agent-1/canvas/p1/g1', [p1, { ...p1, id: 'p2', name: '测试项目2' }] as never)

    await userEvent.click(await screen.findByRole('button', { name: /另一个项目的对话/ }))
    await waitFor(() =>
      expect(document.querySelector('[data-testid="path"]')?.textContent).toBe('/chat/agent-9'),
    )
  })

  it('对话超过 5 个就折起来，点「展开其余」看全部', async () => {
    const many = Array.from({ length: 7 }, (_, i) => ({
      ...session1,
      id: `agent-${i}`,
      title: `对话 ${i}`,
    }))
    mockSessionApi.list.mockResolvedValue(many)
    renderTree()

    await screen.findByRole('button', { name: /对话 0/ })
    expect(screen.queryByRole('button', { name: /对话 5/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /展开其余 2 个对话/ }))
    expect(await screen.findByRole('button', { name: /对话 5/ })).toBeInTheDocument()
  })
})

/**
 * 改名 / 删除写回项目列表的那份缓存（服务端数据第 2 步，2026-11-04）：
 * 侧栏立刻变，外壳顶栏、项目概览读同一份，也不再重拉整个列表。
 */
describe('ProjectSidebarList · 改名 / 删除', () => {
  it('改名后侧栏立刻换名，缓存里那份也换了', async () => {
    vi.mocked(projectApi.rename).mockResolvedValue({ ...p1, name: '冬季复盘' })
    const { client } = renderTree()
    await userEvent.click(await screen.findByRole('button', { name: '项目操作' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: '重命名' }))
    const dialog = await screen.findByRole('dialog', { name: '重命名项目' })
    const input = within(dialog).getByRole('textbox')
    await userEvent.clear(input)
    await userEvent.type(input, '冬季复盘')
    await userEvent.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByRole('button', { name: /冬季复盘/ })).toBeInTheDocument()
    expect(projectApi.rename).toHaveBeenCalledWith('p1', '冬季复盘')
    expect(client.getQueryData<Project[]>(queryKeys.projects())?.[0]?.name).toBe('冬季复盘')
    expect(projectApi.list).not.toHaveBeenCalled()
  })

  it('删除后那一行消失', async () => {
    vi.mocked(projectApi.delete).mockResolvedValue(undefined)
    const { client } = renderTree()
    await userEvent.click(await screen.findByRole('button', { name: '项目操作' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: '删除' }))
    await userEvent.click(await screen.findByRole('button', { name: '移到回收站' }))

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /暑期经营洞察/ })).not.toBeInTheDocument(),
    )
    expect(projectApi.delete).toHaveBeenCalledWith('p1')
    expect(client.getQueryData<Project[]>(queryKeys.projects())).toEqual([])
  })
})

describe('「项目」标题行的搜索（用户 2026-11-05）', () => {
  /** 点开搜索并把输入框交回来。 */
  const openSearch = async () => {
    await userEvent.click(screen.getByLabelText('搜索'))
    return screen.getByLabelText('搜索会话名称') as HTMLInputElement
  }
  const searching = () => document.querySelector('[data-searching="true"]') !== null

  it('点搜索：整行切成搜索框并自动聚焦', async () => {
    mockSessionApi.list.mockResolvedValue([session1])
    renderTree()
    await screen.findByRole('button', { name: /字段空值排查/ })

    const input = await openSearch()
    await waitFor(() => expect(input).toHaveFocus())
    expect(searching()).toBe(true)
  })

  it('输入即过滤：只留标题命中的会话', async () => {
    const other: AgentSession = { ...session1, id: 'agent-2', title: '另一个话题' }
    mockSessionApi.list.mockResolvedValue([session1, other])
    renderTree()
    await screen.findByRole('button', { name: /字段空值排查/ })

    const input = await openSearch()
    await userEvent.type(input, '空值')

    expect(await screen.findByRole('button', { name: /字段空值排查/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /另一个话题/ })).toBeNull()
  })

  it('点搜索框外面就关掉，并把关键字清空', async () => {
    mockSessionApi.list.mockResolvedValue([session1])
    renderTree()
    await screen.findByRole('button', { name: /字段空值排查/ })

    const input = await openSearch()
    await userEvent.type(input, '空值')

    // 点主视区那边（搜索框外面）
    await userEvent.click(document.body)

    await waitFor(() => expect(searching()).toBe(false))
    expect(input.value).toBe('')
  })
})

describe('项目操作菜单的"保持高亮"（用户 2026-11-06）', () => {
  it('菜单开着时那一行保持高亮（data-menu-open），点别处才关', async () => {
    renderTree()
    const row = await screen.findByRole('button', { name: /暑期经营洞察/ })
    expect(row.getAttribute('data-menu-open')).toBe('false')

    await userEvent.click(screen.getByRole('button', { name: '项目操作' }))
    await screen.findByRole('menuitem', { name: '置顶' })
    // 鼠标移进菜单（portal 在 body）之后，行仍然标着 "菜单开着"
    expect(row.getAttribute('data-menu-open')).toBe('true')

    await userEvent.click(document.body)
    await waitFor(() => expect(row.getAttribute('data-menu-open')).toBe('false'))
  })
})

describe('「更多」菜单 · 筛选会话换成归档语义（用户 2026-11-06）', () => {
  const archived: AgentSession = {
    ...session1,
    id: 'agent-arch',
    title: '已经收起来的话',
    archived: true,
  }

  it('默认隐藏已归档；「全部对话」放出来；「仅显示已归档」只留它', async () => {
    mockSessionApi.list.mockResolvedValue([session1, archived])
    renderTree()

    await screen.findByRole('button', { name: /字段空值排查/ })
    expect(screen.queryByRole('button', { name: /已经收起来的话/ })).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: '更多' }))
    await userEvent.click(
      await screen.findByRole('menuitemradio', { name: /全部对话（显示已归档）/ }),
    )
    expect(await screen.findByRole('button', { name: /已经收起来的话/ })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '更多' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /仅显示已归档/ }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /字段空值排查/ })).toBeNull())
    expect(screen.getByRole('button', { name: /已经收起来的话/ })).toBeInTheDocument()
  })

  it('旧的「仅运行中 / 仅已结束」已经不在菜单里（用户：实际没有意义）', async () => {
    renderTree()
    await screen.findByRole('button', { name: /暑期经营洞察/ })

    await userEvent.click(screen.getByRole('button', { name: '更多' }))
    await screen.findAllByRole('menuitemradio')

    expect(screen.queryByRole('menuitemradio', { name: '仅运行中' })).toBeNull()
    expect(screen.queryByRole('menuitemradio', { name: '仅已结束' })).toBeNull()
  })
})

describe('手动排序 · 拖动换顺序（用户 2026-11-06）', () => {
  const p2: Project = { ...p1, id: 'p2', name: '第二个项目' }

  /** 把行按渲染顺序取出来（`data-reorder-id` 是拖动认领行的那把钩子）。 */
  const rowIds = () =>
    Array.from(
      // 拖动中的虚影是行元素的克隆（挂在 body 下），别把它算成一行
      document.querySelectorAll<HTMLElement>('.ws-tree-project-row:not([data-drag-ghost])'),
    ).map((el) => el.dataset['reorderId'])

  it('按偏好里的 project_order 排；没列到的项目排在后面', async () => {
    prefsApi.get.mockResolvedValue({
      project_order: ['p2'],
      collapsed_projects: [],
      pinned_projects: [],
    })
    renderTree('/tasks', [p1, p2])

    await waitFor(() => expect(rowIds()).toEqual(['p2', 'p1']))
  })

  it('拖动：落点松手才提交，并把新顺序整份写进偏好', async () => {
    const { container } = renderTree('/tasks', [p1, p2])
    await waitFor(() => expect(rowIds()).toEqual(['p1', 'p2']))
    prefsApi.set.mockClear()

    const rows = Array.from(container.querySelectorAll<HTMLElement>('.ws-tree-project-row'))
    // jsdom 量不到几何：造出两行的矩形（每行 48 高）
    rows.forEach((row, i) => {
      row.getBoundingClientRect = () =>
        ({
          top: i * 48,
          bottom: i * 48 + 48,
          height: 48,
          left: 0,
          right: 200,
          width: 200,
          x: 0,
          y: i * 48,
          toJSON: () => ({}),
        }) as DOMRect
    })

    const first = rows[0]!
    fireEvent.pointerDown(first, { button: 0, clientX: 10, clientY: 10 })
    // 拖到第二行中线以下 → 插入位在最后
    fireEvent.pointerMove(first, { clientX: 10, clientY: 90 })

    // 拖动中：有一行标了 dragging，还有一条插入线；顺序还没变
    expect(container.querySelector('[data-dragging="true"]')).not.toBeNull()
    expect(container.querySelector('.ws-tree-drop')).not.toBeNull()
    expect(rowIds()).toEqual(['p1', 'p2'])
    expect(prefsApi.set).not.toHaveBeenCalled()

    fireEvent.pointerUp(first)

    // 松手才提交：新顺序整份写进偏好（置顶段 / 普通段各自内部换位置）
    await waitFor(() =>
      expect(prefsApi.set).toHaveBeenCalledWith(
        expect.objectContaining({ project_order: ['p2', 'p1'] }),
      ),
    )
    await waitFor(() => expect(rowIds()).toEqual(['p2', 'p1']))
    // 拖完的那一下不能被当成点击（否则项目被收起 / 展开）
    expect(prefsApi.set).not.toHaveBeenCalledWith(
      expect.objectContaining({ collapsed_projects: ['p1'] }),
    )
  })

  it('"按下 + 松手"（不发 click）也能收起 / 展开项目', async () => {
    const { container } = renderTree()
    const row = (await screen.findByRole('button', { name: /暑期经营洞察/ })).closest(
      '.ws-tree-project-row',
    ) as HTMLElement

    fireEvent.pointerDown(row, { button: 0, clientX: 10, clientY: 10 })
    fireEvent.pointerUp(row)

    await waitFor(() =>
      expect(container.querySelector('.ws-tree-pages')?.getAttribute('data-open')).toBe('false'),
    )
  })

  it('项目**任何时候都能拖**：排序方式只管会话，不拦项目拖动', async () => {
    // 偏好里 order_by = updated（默认）；项目拖动不该被它拦住，也不该改它
    const { container } = renderTree('/tasks', [p1, p2])
    await waitFor(() => expect(rowIds()).toEqual(['p1', 'p2']))
    prefsApi.set.mockClear()

    const rows = Array.from(container.querySelectorAll<HTMLElement>('.ws-tree-project-row'))
    rows.forEach((row, i) => {
      row.getBoundingClientRect = () =>
        ({
          top: i * 48,
          bottom: i * 48 + 48,
          height: 48,
          left: 0,
          right: 200,
          width: 200,
          x: 0,
          y: i * 48,
          toJSON: () => ({}),
        }) as DOMRect
    })

    fireEvent.pointerDown(rows[0]!, { button: 0, clientX: 10, clientY: 10 })
    fireEvent.pointerMove(rows[0]!, { clientX: 10, clientY: 90 })
    fireEvent.pointerUp(rows[0]!)

    await waitFor(() =>
      expect(prefsApi.set).toHaveBeenCalledWith(
        expect.objectContaining({ project_order: ['p2', 'p1'] }),
      ),
    )
    // 项目拖动**不切**会话的排序方式（任何一次写入都不该把 order_by 改成 manual）
    const writes = prefsApi.set.mock.calls.map((c) => c[0] as Record<string, unknown>)
    expect(writes.some((w) => w['order_by'] === 'manual')).toBe(false)
  })
})

describe('会话排序（用户 2026-11-06：排序方式该管会话）', () => {
  const older = (over: Partial<AgentSession> = {}): AgentSession => ({
    ...session1,
    id: 'agent-old',
    title: '更早的对话',
    last_run_at: (session1.last_run_at ?? 0) - 3600,
    ...over,
  })

  const sessionTitles = () =>
    Array.from(
      document.querySelectorAll<HTMLElement>('.ws-tree-session-row:not([data-drag-ghost])'),
    ).map((el) => el.querySelector('.ws-tree-page-label')?.textContent)

  it('默认「最近更新」：按最近一次使用降序，**不靠后端顺序**', async () => {
    // 后端把老的排在前面（模拟顺序与时间不一致）
    mockSessionApi.list.mockResolvedValue([older(), session1])
    renderTree()

    await waitFor(() => expect(sessionTitles()).toEqual(['字段空值排查', '更早的对话']))
  })

  it('手动排序：按库里记的 session_order 排（没列到的接在后面）', async () => {
    mockSessionApi.list.mockResolvedValue([session1, older()])
    prefsApi.get.mockResolvedValue({
      order_by: 'manual',
      project_order: [],
      session_order: { p1: ['agent-old'] },
      collapsed_projects: [],
      pinned_projects: [],
    })
    renderTree()

    await waitFor(() => expect(sessionTitles()).toEqual(['更早的对话', '字段空值排查']))
  })

  it('置顶的会话在两种模式下都排最前', async () => {
    const pinnedOld = older({ pinned: true })
    mockSessionApi.list.mockResolvedValue([session1, pinnedOld])
    renderTree()

    await waitFor(() => expect(sessionTitles()).toEqual(['更早的对话', '字段空值排查']))
  })

  it('"按下 + 松手"（不发 click）就该打开会话 —— 点击不靠 click 事件', async () => {
    // 2026-11-06 用户："点会话点不动了"。根因：pointerdown 上必须 `preventDefault()`
    // （防拖动选中文字），而 WKWebView 里这常常连带吞掉 click；会话行的可点区域又是
    // `<button>`。所以"没拖 = 点击"的判断要放在 pointerup 里（画布图层树同一套）。
    mockSessionApi.list.mockResolvedValue([session1])
    const { container } = renderTree()
    const main = await waitFor(() => {
      const el = container.querySelector<HTMLElement>('.ws-tree-session-main')
      expect(el).not.toBeNull()
      return el!
    })

    fireEvent.pointerDown(main, { button: 0, clientX: 10, clientY: 10 })
    fireEvent.pointerUp(main)

    await waitFor(() =>
      expect(document.querySelector('[data-testid="path"]')?.textContent).toBe('/chat/agent-1'),
    )
  })

  it('上一次手势丢了 pointerup，也不会污染下一次按按钮', async () => {
    // 模拟：按下标题后 pointerup 没送到行上（WKWebView 偶尔如此）→ `pressed` 残留；
    // 接着按 ⋯ 不能被当成"点了上一次那一行"，否则菜单打不开、反而跳走。
    mockSessionApi.list.mockResolvedValue([session1])
    const { container } = renderTree()
    const main = await waitFor(() => {
      const el = container.querySelector<HTMLElement>('.ws-tree-session-main')
      expect(el).not.toBeNull()
      return el!
    })
    fireEvent.pointerDown(main, { button: 0, clientX: 10, clientY: 10 })
    // 没有 pointerup —— 手势"丢了"

    const more = container.querySelector<HTMLElement>('[aria-label="对话操作"]')!
    fireEvent.pointerDown(more, { button: 0, clientX: 10, clientY: 10 })
    fireEvent.pointerUp(more)
    fireEvent.click(more)

    expect(
      await screen.findByRole('menuitem', { name: '分叉会话' }, { timeout: 3000 }),
    ).toBeInTheDocument()
    // 没有被当成点击导航走
    expect(document.querySelector('[data-testid="path"]')?.textContent).toBe('/projects/p1')
  })

  it('行内两枚按钮照旧能用（挂着拖动也不能影响它们）', async () => {
    mockSessionApi.list.mockResolvedValue([session1])
    renderTree()
    await screen.findByRole('button', { name: /字段空值排查/ })

    // ⋯ 打开菜单
    await userEvent.click(screen.getByRole('button', { name: '对话操作' }))
    expect(
      await screen.findByRole('menuitem', { name: '分叉会话' }, { timeout: 3000 }),
    ).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')

    // 置顶写库（走 `agent_session_set_pinned`，不是侧栏偏好）
    await userEvent.click(screen.getByRole('button', { name: '置顶' }))
    await waitFor(() => expect(mockSessionApi.setPinned).toHaveBeenCalledWith('agent-1', true))
  })

  it('按在 ⋯ / 置顶按钮上不触发拖动（行内的动作按钮自己管事）', async () => {
    mockSessionApi.list.mockResolvedValue([session1, older()])
    const { container } = renderTree()
    await waitFor(() => expect(sessionTitles()).toEqual(['字段空值排查', '更早的对话']))

    const row = container.querySelector<HTMLElement>('.ws-tree-session-row')!
    const more = row.querySelector<HTMLElement>('[aria-label="对话操作"]')!
    fireEvent.pointerDown(more, { button: 0, clientX: 10, clientY: 10 })
    fireEvent.pointerMove(more, { clientX: 10, clientY: 70 })

    expect(container.querySelector('[data-dragging="true"]')).toBeNull()
    expect(document.querySelector('.drag-ghost')).toBeNull()
  })

  it('按在按钮的**图标**上也算按在按钮上（真浏览器命中的是那颗 SVG）', async () => {
    // 2026-11-06 用户第二次报"这俩按钮点不动"。真因：守卫写的是
    // `e.target instanceof HTMLElement`，而按钮里是 lucide 的 `<svg><circle/></svg>`，
    // 真浏览器点击的 target 是那个 SVG 子节点 —— 守卫整个失效，手势被行接管：
    // `preventDefault()` 吞掉 click，松手又按"没拖 = 点击"把会话打开，看起来就是"点了反而跳走"。
    // `userEvent.click(button)` 把事件派在 button 自己身上，所以上面几条全绿也发现不了；
    // 这里照真浏览器的样子把 pointerdown 派给图标。真浏览器那份见 `e2e/sidebarSessionRow.spec.ts`。
    mockSessionApi.list.mockResolvedValue([session1])
    const { container } = renderTree()
    const more = await waitFor(() => {
      const el = container.querySelector<HTMLElement>('[aria-label="对话操作"]')
      expect(el).not.toBeNull()
      return el!
    })
    const icon = more.querySelector('svg')
    expect(icon).not.toBeNull()

    fireEvent.pointerDown(icon!, { button: 0, clientX: 10, clientY: 10 })
    fireEvent.pointerUp(icon!)
    fireEvent.click(more)

    expect(
      await screen.findByRole('menuitem', { name: '分叉会话' }, { timeout: 3000 }),
    ).toBeInTheDocument()
    // 没有被当成"点了这一行"
    expect(document.querySelector('[data-testid="path"]')?.textContent).toBe('/projects/p1')
  })

  it('项目行同理：按在 + / ⋯ 的图标上不会把项目收起', async () => {
    renderTree()
    const row = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('.ws-tree-project-row')
      expect(el).not.toBeNull()
      return el!
    })
    const more = row.querySelector<HTMLElement>('[aria-label="项目操作"]')!
    const icon = more.querySelector('svg')!

    fireEvent.pointerDown(icon, { button: 0, clientX: 10, clientY: 10 })
    fireEvent.pointerUp(icon)
    fireEvent.click(more)

    expect(await screen.findByRole('menuitem', { name: '重命名' })).toBeInTheDocument()
    expect(document.querySelector('.ws-tree-pages')?.getAttribute('data-open')).toBe('true')
  })

  it('拖一下会话 = 改完整序列 + **切到手动排序**（隐藏的归档项保住槽位）', async () => {
    const hidden = older({ id: 'agent-archived', title: '归档的', archived: true })
    mockSessionApi.list.mockResolvedValue([session1, older(), hidden])
    const { container } = renderTree()
    await waitFor(() => expect(sessionTitles()).toEqual(['字段空值排查', '更早的对话']))
    prefsApi.set.mockClear()

    const rows = Array.from(
      container.querySelectorAll<HTMLElement>('.ws-tree-session-row:not([data-drag-ghost])'),
    )
    rows.forEach((row, i) => {
      row.getBoundingClientRect = () =>
        ({
          top: i * 32,
          bottom: i * 32 + 32,
          height: 32,
          left: 0,
          right: 200,
          width: 200,
          x: 0,
          y: i * 32,
          toJSON: () => ({}),
        }) as DOMRect
    })

    // 按在**标题按钮**上拖（会话行的可点区域就是那个 button —— 只按行容器测不出
    // "凡是按在 button 上就不给拖"这个 bug，2026-11-06 用户报的就是它）
    const main = rows[0]!.querySelector('.ws-tree-session-main') as HTMLElement
    fireEvent.pointerDown(main, { button: 0, clientX: 10, clientY: 10 })
    fireEvent.pointerMove(main, { clientX: 10, clientY: 70 })
    // 拖动中：整行的虚影（不是标题那个光秃秃的按钮）
    expect(document.querySelector('.drag-ghost .ws-tree-session-time')).not.toBeNull()
    fireEvent.pointerUp(main)

    await waitFor(() => expect(sessionTitles()).toEqual(['更早的对话', '字段空值排查']))
    const calls = prefsApi.set.mock.calls
    const written = calls[calls.length - 1]?.[0] as Record<string, unknown>
    expect(written['order_by']).toBe('manual')
    // 完整序列：归档的那条仍在里面（拖完仍占着它的位置）
    expect((written['session_order'] as Record<string, string[]>)['p1']).toEqual([
      'agent-old',
      'agent-1',
      'agent-archived',
    ])
  })
})

describe('侧栏偏好读失败（坏库 / 迁移没跑到）', () => {
  it('读不出来时照样把项目树画出来（按默认：全展开、不置顶）', async () => {
    prefsApi.get.mockRejectedValue(new Error('app_settings 读不出来'))

    renderTree('/tasks', [p1])

    // 关键：不因为一份偏好读不到就一个项目都不显示
    expect(await screen.findByRole('button', { name: /暑期经营洞察/ })).toBeInTheDocument()
  })
})

/**
 * 项目 ••• 菜单里的「浏览产物」（用户 2026-11-19）：
 * 整屏打开这个项目**最近更新的一页** —— 画板 + 产物栏那一屏（`/projects/:pid/canvas/:pageId`）。
 */
describe('项目 ••• 菜单 · 浏览产物（用户 2026-11-19）', () => {
  const page = (id: string, name: string, updatedAt: string) => ({
    id,
    project_id: 'p1',
    name,
    created_at: '2026-01-01 00:00:00',
    updated_at: updatedAt,
  })

  it('打开最近更新的一页（按 updated_at，不是创建顺序）', async () => {
    mockPageApi.list.mockResolvedValue([
      page('g-old', '旧页面', '2026-01-05 00:00:00'),
      page('g-new', '新页面', '2026-03-01 00:00:00'),
      page('g-mid', '中间那页', '2026-02-01 00:00:00'),
    ])
    renderTree()
    await userEvent.click(await screen.findByRole('button', { name: '项目操作' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: '浏览页面' }))

    await waitFor(() =>
      expect(screen.getByTestId('path').textContent).toBe('/projects/p1/canvas/g-new'),
    )
    // 带着"进编辑器别收侧栏"的意图（用户 2026-11-19："一直留着"）
    expect(screen.getByTestId('nav-state').textContent).toContain('keep')
  })

  it('有会话开着（同项目）：留在四栏里换到那一页，不把对话栏覆盖掉（用户 2026-11-19）', async () => {
    mockPageApi.list.mockResolvedValue([page('g-new', '新页面', '2026-03-01 00:00:00')])
    mockSessionApi.list.mockResolvedValue([session1])
    renderTree('/chat/agent-1')
    await screen.findByRole('button', { name: /字段空值排查/ })

    await userEvent.click(screen.getByRole('button', { name: '项目操作' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: '浏览页面' }))

    await waitFor(() =>
      expect(screen.getByTestId('path').textContent).toBe('/chat/agent-1/canvas/p1/g-new'),
    )
    // 走四栏那条入场（整宽 → 320），不带走"整屏编辑器别收侧栏"那条意图
    expect(screen.getByTestId('nav-state').textContent).not.toContain('editorSidebar')
  })

  it('跨项目：直接整屏编辑器（不带对话）', async () => {
    const p2: Project = { ...p1, id: 'p2', name: '另一个项目' }
    mockPageApi.list.mockResolvedValue([page('g2', '那页', '2026-03-01 00:00:00')])
    mockSessionApi.list.mockResolvedValue([session1])
    renderTree('/chat/agent-1', [p1, p2])
    await screen.findByRole('button', { name: /字段空值排查/ })

    // 第二个项目行（p2）的 •••
    await userEvent.click(screen.getAllByRole('button', { name: '项目操作' })[1]!)
    await userEvent.click(await screen.findByRole('menuitem', { name: '浏览页面' }))

    await waitFor(() =>
      expect(screen.getByTestId('path').textContent).toBe('/projects/p2/canvas/g2'),
    )
    expect(screen.getByTestId('nav-state').textContent).toContain('keep')
  })

  it('项目里一页都没有：这一项灰着（点不动，也不导航）', async () => {
    renderTree()
    await userEvent.click(await screen.findByRole('button', { name: '项目操作' }))
    const item = await screen.findByRole('menuitem', { name: '浏览页面' })
    await waitFor(() => expect(item).toBeDisabled())

    await userEvent.click(item)
    expect(screen.getByTestId('path').textContent).toBe('/projects/p1')
  })
})

/**
 * 「再点一下当前会话」（用户 2026-11-19）：
 * 四栏（图二）里 = 收起 / 恢复对话栏，地址不动；只有对话时（图一）= 什么都不做。
 */
describe('再点一下当前会话（用户 2026-11-19）', () => {
  const closedNow = () => screen.getByTestId('chat-closed').textContent

  it('四栏里再点同一个会话：收起对话栏 → 再点一次恢复；地址一直不动', async () => {
    mockSessionApi.list.mockResolvedValue([session1])
    renderTree('/chat/agent-1/canvas/p1/g1')
    const row = await screen.findByRole('button', { name: /字段空值排查/ })
    const path = screen.getByTestId('path').textContent

    await userEvent.click(row)
    expect(closedNow()).toBe('closed')
    expect(screen.getByTestId('path').textContent).toBe(path)

    await userEvent.click(row)
    expect(closedNow()).toBe('open')
    expect(screen.getByTestId('path').textContent).toBe(path)
  })

  it('「画板 + 产物栏」那一屏点会话：带着这一页进四栏（窄），不是宽对话页', async () => {
    mockSessionApi.list.mockResolvedValue([session1])
    renderTree('/projects/p1/canvas/g1')
    const row = await screen.findByRole('button', { name: /字段空值排查/ })

    await userEvent.click(row)

    await waitFor(() =>
      expect(screen.getByTestId('path').textContent).toBe('/chat/agent-1/canvas/p1/g1'),
    )
    // 对话栏按窄的展开（收起状态不跟着过来），并带着"从左边滑进来"的入场意图
    expect(closedNow()).toBe('open')
    expect(screen.getByTestId('nav-state').textContent).toContain('splitEnter')
  })

  it('只有对话（没开页面）时点同一个会话：什么都不发生', async () => {
    mockSessionApi.list.mockResolvedValue([session1])
    renderTree('/chat/agent-1')
    const row = await screen.findByRole('button', { name: /字段空值排查/ })

    await userEvent.click(row)
    expect(closedNow()).toBe('open')
    expect(screen.getByTestId('path').textContent).toBe('/chat/agent-1')
  })

  it('换一段会话：按窄布局打开（收起不跟着过去）', async () => {
    const other: AgentSession = { ...session1, id: 'agent-2', title: '另一个话题' }
    mockSessionApi.list.mockResolvedValue([session1, other])
    renderTree('/chat/agent-1/canvas/p1/g1')

    await userEvent.click(await screen.findByRole('button', { name: /字段空值排查/ }))
    expect(closedNow()).toBe('closed')

    await userEvent.click(screen.getByRole('button', { name: /另一个话题/ }))
    expect(closedNow()).toBe('open')
    await waitFor(() =>
      expect(screen.getByTestId('path').textContent).toBe('/chat/agent-2/canvas/p1/g1'),
    )
  })
})
