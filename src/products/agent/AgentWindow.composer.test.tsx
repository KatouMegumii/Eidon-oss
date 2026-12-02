import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, screen, fireEvent, waitFor } from '@testing-library/react'
import { AgentWindow } from './AgentWindow'
import { useAgentStore } from '../../store/agentStore'
import type { Project } from '../../lib/projectApi'
import { queryKeys } from '../../lib/queryKeys'
import {
  createTestQueryClient,
  renderWithQuery as render,
  seedQuery,
} from '../../test/renderWithQuery.testkit'
import { COMMANDS, registerCommand, unregisterCommand } from '../../lib/commands'
import { useStepDisplayStore } from '../../store/stepDisplayStore'
import type { ToolCardView } from '../../lib/ai/transcript'
import { registerPageBridge } from '../../lib/bridges'
import { formatGoal, getGoal, resetGoal } from '../../lib/ai/goal'
import { resetPageBridge } from '../../lib/bridges.testkit'
import { registerNavigator } from '../../lib/bridges'
import { resetNavigator } from '../../lib/bridges.testkit'

vi.mock('../../lib/agentSessionApi', () => ({
  agentRunApi: { record: vi.fn(), list: vi.fn() },
  // 目标随会话落库：这些用例不验它，给一个能点亮的空实现即可。
  agentSessionApi: { setGoal: vi.fn().mockResolvedValue(true) },
}))

// 计一次「消息渲染次数」：`Message` 每次渲染都会调 `formatMessageClock`。
vi.mock('../../lib/ai/sessionDisplay', async () => {
  const actual = await vi.importActual<typeof import('../../lib/ai/sessionDisplay')>(
    '../../lib/ai/sessionDisplay',
  )
  return { ...actual, formatMessageClock: vi.fn(actual.formatMessageClock) }
})
import type { ChatItem } from '../../lib/ai/transcript'

/** 项目列表来自 query 缓存（2026-11-04 起不再是 store）：预先放一份。 */
const withProjects = (projects: Pick<Project, 'id' | 'name'>[]) =>
  seedQuery(
    createTestQueryClient(),
    queryKeys.projects(),
    projects.map((p): Project => ({
      description: '',
      created_at: '',
      updated_at: '',
      last_opened_at: null,
      ...p,
    })),
  )

const item = (over: Partial<ChatItem> = {}): ChatItem => ({
  id: 'i1',
  index: 0,
  role: 'assistant',
  text: '',
  thinking: '',
  streaming: false,
  error: null,
  stopped: false,
  tools: [],
  ...over,
})

const tool = (over: Partial<ToolCardView> = {}): ToolCardView => ({
  id: 't1',
  name: 'get_dataset_profile',
  args: {},
  status: 'ok',
  resultText: '{"row_count":1200}',
  ...over,
})

const send = vi.fn().mockResolvedValue(undefined)
const stop = vi.fn()
const clear = vi.fn()
const removeQueued = vi.fn()
const editQueued = vi.fn()
const steerQueued = vi.fn()

const switchSession = vi.fn().mockResolvedValue(undefined)
const resolveApproval = vi.fn()
const regenerate = vi.fn().mockResolvedValue(undefined)
const restoreAttachments = vi.fn()
const setMode = vi.fn()

/**
 * 这些用例测的是**工具卡片本身**（状态点、结构化视图、定位），与过程组无关：
 * 把档位设成「完全展开」让组头不出、行直接摊开，断言就只关于卡片。
 */
const flatSteps = () => useStepDisplayStore.setState({ mode: 'verbose' })

beforeEach(() => {
  vi.clearAllMocks()
  // 默认档位一份一份地重置：别的用例可能把它改成 verbose
  useStepDisplayStore.setState({ mode: 'standard', timing: 'completion' })
  resetPageBridge()
  resetGoal()
  useAgentStore.setState({
    items: [],
    models: [{ id: 'm1', name: '模型一' } as never],
    model: 'm1',
    modelsLoading: false,
    attachments: [],
    refs: [],
    streaming: false,
    liveRunStartedAt: null,
    sessionLoading: false,
    error: null,
    send,
    stop,
    clear,
    removeQueued,
    editQueued,
    steerQueued,
    switchSession,
    resolveApproval,
    regenerate,
    restoreAttachments,
    queued: [],
    mode: 'approve',
    setMode,
    pendingApproval: null,
    sessionId: null,
    sessionTitle: '新对话',
    sessions: [],
  })
})

describe('会话发起（空对话的落点）', () => {
  it('空对话时给一个居中的发起点，并**自动聚焦**输入框（不用先点一下）', async () => {
    useAgentStore.setState({ items: [], streaming: false })
    render(<AgentWindow />)

    expect(screen.getByText('见微知著')).toBeInTheDocument()
    // 标题左边是 Eidon 的 E（与侧栏品牌同一个组件）
    const mark = document.querySelector('.agent__hero-mark')
    expect(mark).not.toBeNull()
    expect(mark?.querySelector('svg')).not.toBeNull()
    const box = screen.getByLabelText('给助手发消息')
    await waitFor(() => expect(box).toHaveFocus())
  })

  it('已经有对话就不出这个落点（它只属于发起那一刻）', () => {
    useAgentStore.setState({ items: [item({ role: 'user', text: '你好' })] })
    render(<AgentWindow />)

    expect(screen.queryByText('见微知著')).toBeNull()
  })
})

describe('工具卡片按类型渲染（前端打磨）', () => {
  it('数据集画像：收起时给一行摘要，点开是**字段表**而不是一段 JSON', () => {
    useAgentStore.setState({
      items: [
        item({
          tools: [
            tool({
              details: {
                version_id: 'v1',
                row_count: 1200,
                field_count: 2,
                quality: [],
                fields: [
                  { name: 'order_id', dtype: 'Utf8', null_ratio: 0, unique_count: 1200 },
                  { name: 'amount', dtype: 'Float64', null_ratio: 0.0312, unique_count: 900 },
                ],
              },
            }),
          ],
        }),
      ],
    })
    render(<AgentWindow />)

    // 收起时那一行摘要
    expect(screen.getByText('1200 行 · 2 字段')).toBeInTheDocument()

    fireEvent.click(screen.getByText('读取数据集字段'))
    expect(screen.getByText('order_id')).toBeInTheDocument()
    expect(screen.getByText('Utf8')).toBeInTheDocument()
    expect(screen.getByText('3.1%')).toBeInTheDocument()
    // 不再是整段 JSON
    expect(screen.queryByText('{"row_count":1200}')).toBeNull()
  })

  it('画布改动：给出人话那几行，并**如实**说明锁定的组件被跳过', () => {
    useAgentStore.setState({
      items: [
        item({
          tools: [
            tool({
              name: 'apply_canvas_patch',
              details: { lines: ['新增 1', '移动 2'], skipped_locked: ['标题'], changes: [{}, {}] },
            }),
          ],
        }),
      ],
    })
    render(<AgentWindow />)
    expect(screen.getByText('新增 1 · 移动 2')).toBeInTheDocument()

    fireEvent.click(screen.getByText('修改页面'))
    expect(screen.getByText(/锁定的组件已跳过：标题/)).toBeInTheDocument()
  })

  it('**认不出来的形状就退回原文**（老会话 / 换了形状的工具都不该白屏）', () => {
    useAgentStore.setState({
      items: [item({ tools: [tool({ name: 'some_future_tool', resultText: '原始内容在这里' })] })],
    })
    render(<AgentWindow />)
    fireEvent.click(screen.getByText('some_future_tool'))
    expect(screen.getByText('原始内容在这里')).toBeInTheDocument()
  })

  it('失败的工具直接给原文（错误不结构化，越原始越好排障）', () => {
    useAgentStore.setState({
      items: [
        item({
          tools: [
            tool({
              name: 'apply_canvas_patch',
              status: 'error',
              resultText: '当前没有打开的页面',
              details: { lines: ['不该显示'] },
            }),
          ],
        }),
      ],
    })
    render(<AgentWindow />)
    // 收起时摘要就把错误第一行说出来（不必点开才知道失败了）
    expect(screen.getAllByText('当前没有打开的页面').length).toBeGreaterThan(0)

    fireEvent.click(screen.getByText('修改页面'))
    // 点开后给的是原文，而不是拿 details 硬渲染成"成功"的样子
    expect(screen.getByText('当前没有打开的页面', { selector: 'pre' })).toBeInTheDocument()
    expect(screen.queryByText('不该显示')).toBeNull()
  })

  it('点改动那一行 → 在画布上定位到那个组件（把对话和画布连起来）', () => {
    flatSteps()
    const locate = vi.fn()
    registerPageBridge({
      pageId: 'pg1',
      projectId: 'p1',
      getLayout: () => ({ page: {}, nodes: [] }) as never,
      getSelection: () => [],
      getAlignTarget: () => 'canvas',
      applyNodes: () => {},
      setPreview: () => {},
      locate,
    })
    useAgentStore.setState({
      items: [
        item({
          tools: [
            tool({
              name: 'apply_canvas_patch',
              details: {
                lines: ['新增 1'],
                changes: [{ id: 'n1', kind: 'add', label: '标题' }],
              },
            }),
          ],
        }),
      ],
    })
    render(<AgentWindow />)
    fireEvent.click(screen.getByText('修改页面'))
    fireEvent.click(screen.getByRole('button', { name: /标题/ }))
    expect(locate).toHaveBeenCalledWith('n1')
  })

  it('**没有打开画布时那一行不可点**（不做点了没反应的按钮）', () => {
    flatSteps()
    useAgentStore.setState({
      items: [
        item({
          tools: [
            tool({
              name: 'apply_canvas_patch',
              details: { lines: ['新增 1'], changes: [{ id: 'n1', kind: 'add', label: '标题' }] },
            }),
          ],
        }),
      ],
    })
    render(<AgentWindow />)
    fireEvent.click(screen.getByText('修改页面'))
    expect(screen.getByRole('button', { name: /标题/ })).toBeDisabled()
  })

  it('结构化视图旁边留一个"原始"入口（排障时最有用）', () => {
    flatSteps()
    useAgentStore.setState({
      items: [
        item({
          tools: [tool({ details: { row_count: 5, field_count: 1, quality: [], fields: [] } })],
        }),
      ],
    })
    render(<AgentWindow />)
    fireEvent.click(screen.getByText('读取数据集字段'))
    fireEvent.click(screen.getByRole('button', { name: '原始' }))
    expect(screen.getByText('{"row_count":1200}')).toBeInTheDocument()
  })
})

describe('项目可选（新对话的归属）', () => {
  it('新对话可以从下拉里选项目，选中就写进 store', async () => {
    const client = withProjects([
      { id: 'p1', name: '测试项目1' },
      { id: 'p2', name: '测试项目2' },
    ])
    useAgentStore.setState({ items: [], sessionId: null, sessionProjectId: null })

    render(<AgentWindow />, { client })
    // 项目选择器现在跟其它选择器同一套菜单（原生 select 已被点名"跟别处不一样"）
    const trigger = screen.getByRole('button', { name: '项目' })
    expect(trigger).toBeEnabled()
    // 「无项目」不再是选项：还没选时显示占位文案（用户 2026-10-21）
    expect(trigger).toHaveTextContent('选择项目')

    fireEvent.click(trigger)
    // 触发器在左半边：菜单从它的**左缘**往右展开（不是贴着右缘往左）
    // （定位层 = 面板的父元素，Base UI 把实际朝向写在 data-side / data-align 上）
    const menu = screen.getByRole('menu', { name: '项目' })
    await waitFor(() => expect(menu.parentElement).toHaveAttribute('data-align', 'start'))
    // 它在卡片上沿，要**往下**开 —— 向上会盖住 hero 标题（用户 2026-10-19）
    expect(menu.parentElement).toHaveAttribute('data-side', 'bottom')
    fireEvent.click(screen.getByRole('menuitemradio', { name: '测试项目2' }))

    expect(useAgentStore.getState().sessionProjectId).toBe('p2')
  })

  it('项目超过 4 个时菜单顶部给搜索框（跟模型那套同一个阈值与样式）', () => {
    const client = withProjects(
      Array.from({ length: 6 }, (_, i) => ({
        id: `p${i + 1}`,
        name: `测试项目${i + 1}`,
      })),
    )
    useAgentStore.setState({ items: [], sessionId: null, sessionProjectId: null })

    render(<AgentWindow />, { client })
    fireEvent.click(screen.getByRole('button', { name: '项目' }))

    const search = screen.getByRole('searchbox', { name: '搜索项目' })
    fireEvent.change(search, { target: { value: '测5' } })
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(1)

    fireEvent.click(screen.getByRole('menuitemradio', { name: '测试项目5' }))
    expect(useAgentStore.getState().sessionProjectId).toBe('p5')
  })

  it('自主档位在卡片下沿、左半边：菜单往上开、左缘对齐', async () => {
    render(<AgentWindow />)
    fireEvent.click(screen.getByRole('button', { name: '自主档位' }))
    const menu = screen.getByRole('menu', { name: '自主档位' })
    await waitFor(() => expect(menu.parentElement).toHaveAttribute('data-side', 'top'))
    expect(menu.parentElement).toHaveAttribute('data-align', 'start')
  })

  it('箭头跟着菜单方向：项目朝下（往下开），自主档位朝上', () => {
    // 2026-10-19：项目改成下拉之后，箭头还是 "^"，读起来像"往上弹"。
    useAgentStore.setState({ items: [], sessionId: null })
    render(<AgentWindow />)

    expect(
      screen.getByRole('button', { name: '项目' }).querySelector('.lucide-chevron-down'),
    ).not.toBeNull()
    expect(
      screen.getByRole('button', { name: '自主档位' }).querySelector('.lucide-chevron-up'),
    ).not.toBeNull()
  })

  it('文件夹图标在触发器**里面**：hover 底色把图标和文字一起罩住', () => {
    // 用户 2026-10-19 指着截图："现在只会选中文字，我希望一起选中前面那个图标"。
    // 图标原来是 `.agent__card-top` 的兄弟节点，底色只画在 button 上 —— 所以它必须
    // 搬到 button **内部**（`ChoiceMenu` 的 `icon`），不能只靠外层容器加个 :hover。
    useAgentStore.setState({ items: [], sessionId: null, sessionProjectId: null })
    render(<AgentWindow />)

    const trigger = screen.getByRole('button', { name: '项目' })
    const leading = trigger.querySelector('.agent__picker-leading')
    expect(leading, '图标应该画在触发器里面').not.toBeNull()
    expect(leading?.querySelector('svg')).not.toBeNull()
    expect(trigger).toHaveTextContent('选择项目')
  })

  it('菜单照 DSH：每行一枚文件夹、「无项目」不存在、底部分隔线 + 新建项目…', () => {
    const client = withProjects([
      { id: 'p1', name: '测试项目1' },
      { id: 'p2', name: '测试项目2' },
    ])
    useAgentStore.setState({ items: [], sessionId: null, sessionProjectId: 'p1' })

    render(<AgentWindow />, { client })
    fireEvent.click(screen.getByRole('button', { name: '项目' }))
    const menu = screen.getByRole('menu', { name: '项目' })
    // 宽度跟内容走（不再留一条 240px 的空白）
    expect(menu).toHaveClass('agent__picker-menu--projects')

    // 每个项目一行，行首一枚文件夹图标
    const rows = screen.getAllByRole('menuitemradio')
    expect(rows.map((r) => r.textContent?.trim())).toEqual(['测试项目1', '测试项目2'])
    for (const row of rows) {
      expect(row.querySelector('.sel__opt-icon svg')).not.toBeNull()
    }
    // 「无项目」不再存在
    expect(screen.queryByRole('menuitemradio', { name: '无项目' })).toBeNull()

    // 分隔线之后是底部的「新建项目…」，它调的是侧栏同一条命令
    expect(menu.querySelector('.agent__picker-divider')).not.toBeNull()
    const run = vi.fn()
    registerCommand({ id: COMMANDS.createProject, label: '新建项目', run })
    fireEvent.click(screen.getByRole('button', { name: '新建项目…' }))
    expect(run).toHaveBeenCalledTimes(1)
    // 点完菜单要收起来
    expect(screen.queryByRole('menu', { name: '项目' })).toBeNull()
    unregisterCommand(COMMANDS.createProject)
  })

  it('已经在项目里的会话 → **整行项目选择都不出现**（归属已定，别放噪音）', () => {
    const client = withProjects([{ id: 'p1', name: '测试项目1' }])
    useAgentStore.setState({ items: [], sessionId: 'agent-x', sessionProjectId: 'p1' })

    render(<AgentWindow />, { client })
    expect(screen.queryByRole('button', { name: '项目' })).toBeNull()
    expect(document.querySelector('.agent__card-top')).toBeNull()
  })

  it('全局会话仍显示「无项目」那一行（只是禁用，归属不能改）', () => {
    const client = withProjects([{ id: 'p1', name: '测试项目1' }])
    useAgentStore.setState({ items: [], sessionId: 'agent-x', sessionProjectId: null })

    render(<AgentWindow />, { client })
    expect(screen.getByRole('button', { name: '项目' })).toBeDisabled()
  })
})

describe('发起面上不该出现的东西', () => {
  it('页面上**没有页签 / 原始事件 / 端点**（轨迹入口在顶栏 action 区）', () => {
    useAgentStore.setState({ items: [], streaming: false })
    render(<AgentWindow />)

    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.queryByRole('button', { name: '轨迹' })).toBeNull()
    expect(screen.queryByRole('button', { name: '原始事件' })).toBeNull()
    expect(screen.queryByRole('button', { name: '端点' })).toBeNull()
  })

  it('没配模型时给一个「配置 AI」入口，去设置首页（模型一块）', () => {
    resetNavigator()
    const paths: string[] = []
    const off = registerNavigator((path) => paths.push(path))
    useAgentStore.setState({ items: [], streaming: false, modelsLoading: false, models: [] })
    render(<AgentWindow />)

    fireEvent.click(screen.getByRole('button', { name: '配置 AI' }))
    expect(paths).toEqual(['/settings/stats'])
    off()
  })

  it('**CSS 注释不许漏进 JSX 变成可见文字**（2026-10-19 踩过：界面上印出一段 `/* … */`）', () => {
    useAgentStore.setState({ items: [], streaming: false })
    const { container } = render(<AgentWindow />)
    const text = container.textContent ?? ''
    expect(text).not.toContain('/*')
    expect(text).not.toContain('*/')
  })
})

describe('会话发起相位（hero → active）', () => {
  it('空对话是 hero（在页面上把标题和输入卡压在中间）', () => {
    useAgentStore.setState({ items: [], streaming: false })
    render(<AgentWindow />)
    expect(document.querySelector('.agent')).toHaveAttribute('data-phase', 'hero')
    // 成对的两个弹性留白
    expect(document.querySelectorAll('.agent__hero-spacer')).toHaveLength(2)
  })

  it('**没有页签**：轨迹入口在顶栏 action 区，不在页面里', () => {
    useAgentStore.setState({ items: [item({ role: 'user', text: '你好' })] })
    render(<AgentWindow />)
    expect(screen.queryByRole('tablist')).toBeNull()
  })

  it('有了一轮就落回底部（active），留白撤掉', () => {
    useAgentStore.setState({ items: [item({ role: 'user', text: '你好' })] })
    render(<AgentWindow />)
    expect(document.querySelector('.agent')).toHaveAttribute('data-phase', 'active')
    expect(document.querySelectorAll('.agent__hero-spacer')).toHaveLength(0)
  })
})

describe('图片附件（粘贴 / 预览）', () => {
  it('直接粘贴图片 → 立刻变成可预览的附件（不用先点 +）', async () => {
    useAgentStore.setState({ items: [], streaming: false, attachments: [] })
    render(<AgentWindow />)

    const box = screen.getByLabelText('给助手发消息')
    const file = new File([new Uint8Array([1, 2, 3])], 'shot.png', { type: 'image/png' })
    fireEvent.paste(box, {
      clipboardData: {
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => file }],
      },
    })

    await waitFor(() => expect(useAgentStore.getState().attachments).toHaveLength(1))
    expect(screen.getByAltText('shot.png')).toHaveAttribute(
      'src',
      expect.stringContaining('data:image/png'),
    )
  })

  it('剪贴板里没有图片时**不拦**粘贴（普通文字照常交给输入框）', () => {
    useAgentStore.setState({ items: [], streaming: false, attachments: [] })
    render(<AgentWindow />)

    const box = screen.getByLabelText('给助手发消息')
    const notPrevented = fireEvent.paste(box, {
      clipboardData: {
        items: [{ kind: 'string', type: 'text/plain', getAsString: () => 'hello' }],
      },
    })

    // fireEvent 返回 false = 默认行为被 preventDefault 拦掉了
    expect(notPrevented).toBe(true)
    expect(useAgentStore.getState().attachments).toHaveLength(0)
  })

  it('粘贴多行文本 → 换行折成空格（输入框里没有回车）', () => {
    useAgentStore.setState({ items: [], streaming: false, attachments: [] })
    render(<AgentWindow />)

    const box = screen.getByLabelText('给助手发消息') as HTMLTextAreaElement
    fireEvent.paste(box, {
      clipboardData: {
        items: [],
        getData: () => '第一行\n第二行\r\n第三行',
      },
    })

    expect(box.value).toBe('第一行 第二行 第三行')
  })

  it('Shift+Enter 不插换行、也不发送', () => {
    useAgentStore.setState({ items: [], streaming: false, attachments: [] })
    render(<AgentWindow />)

    const box = screen.getByLabelText('给助手发消息')
    const notPrevented = fireEvent.keyDown(box, { key: 'Enter', shiftKey: true, code: 'Enter' })

    // 返回 false = preventDefault 拦住了默认换行
    expect(notPrevented).toBe(false)
  })
})

describe('目标：一段对话的跨轮方向', () => {
  it('从 + 菜单设一句：落到输入卡上方那一行，并进每请求的提示词块', async () => {
    render(<AgentWindow />)

    fireEvent.click(screen.getByRole('button', { name: '添加内容' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /目标/ }))

    const input = screen.getByLabelText('内容') as HTMLInputElement
    fireEvent.change(input, { target: { value: '这周把销售看板搭完' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() =>
      expect(document.querySelector('.agent-dock__goal-text')?.textContent).toBe(
        '这周把销售看板搭完',
      ),
    )
    expect(getGoal()).toBe('这周把销售看板搭完')
    expect(formatGoal(getGoal())).toContain('这周把销售看板搭完')
    // 编辑卡已经收起
    expect(screen.queryByLabelText('内容')).toBeNull()
  })

  it('清除之后那一行消失', async () => {
    render(<AgentWindow />)
    fireEvent.click(screen.getByRole('button', { name: '添加内容' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /目标/ }))
    fireEvent.change(screen.getByLabelText('内容'), { target: { value: '甲' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(getGoal()).toBe('甲'))

    fireEvent.click(screen.getByRole('button', { name: '编辑目标' }))
    fireEvent.click(screen.getByRole('button', { name: '清除' }))
    await waitFor(() => expect(getGoal()).toBeNull())
    expect(document.querySelector('.agent-dock--goal')).toBeNull()
  })
})

describe('计划档：出完方案给一个明确的下一步', () => {
  it('方案出来之后才出现「按方案执行」；点了先切到需批准，再把开始发出去', () => {
    useAgentStore.setState({
      mode: 'plan',
      items: [item({ role: 'user', text: '搭一页看板' })],
    })
    render(<AgentWindow />)
    expect(screen.queryByRole('button', { name: '按方案执行' })).toBeNull()

    act(() => {
      useAgentStore.setState({
        items: [
          item({ role: 'user', text: '搭一页看板' }),
          item({
            id: 'i2',
            index: 1,
            role: 'assistant',
            text: '先加标题，再加两张图…',
            turnUsage: undefined,
          }),
        ],
      })
    })
    fireEvent.click(screen.getByRole('button', { name: '按方案执行' }))

    expect(setMode).toHaveBeenCalledWith('approve')
    expect(send).toHaveBeenCalledWith('按上面的方案执行')
  })

  it('生成中 / 非计划档都不给这颗按钮', () => {
    useAgentStore.setState({
      mode: 'plan',
      streaming: true,
      items: [item({ role: 'assistant', text: '方案' })],
    })
    render(<AgentWindow />)
    expect(screen.queryByRole('button', { name: '按方案执行' })).toBeNull()
  })
})

describe('用户消息末尾：发送时间 + 复制', () => {
  it('显示 HH:mm，复制后写进剪贴板并变成「已复制」', async () => {
    // 用"今天"的 19:32 —— 非今日会带上月日（formatMessageClock）
    const today = new Date()
    const ts = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 19, 32, 0).getTime()
    useAgentStore.setState({
      items: [item({ role: 'user', text: '你好', timestamp: ts })],
    })
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    render(<AgentWindow />)

    expect(screen.getByText('19:32')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '复制这条消息' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('你好'))
    expect(await screen.findByRole('button', { name: '已复制' })).toBeInTheDocument()
    // icon-only：反馈是勾选图标，不是文字
    expect(document.querySelector('.ai-msg__copy--done .lucide-check')).not.toBeNull()
  })

  it('发出去的图片画在气泡里（不是一颗空气泡）', () => {
    useAgentStore.setState({
      items: [
        item({
          role: 'user',
          text: '看看这张图',
          images: [{ data: 'AAA', mimeType: 'image/png' }],
        }),
      ],
    })
    render(<AgentWindow />)

    expect(screen.getByAltText('附件图片 1')).toHaveAttribute('src', 'data:image/png;base64,AAA')
  })
})

describe('输入卡 · @ 引用（显式指向某个数据集 / 页面）', () => {
  const dataset = {
    id: 'd1',
    name: '订单数据',
    source_kind: 'file',
    latest_version_id: 'v3',
    latest_version_num: 3,
    latest_status: 'ready',
    import_status: 'completed',
    latest_row_count: 100,
    field_count: 4,
    updated_at: '',
    reference_count: 0,
    referenced_by_project_names: [],
  }

  it('输入 @ 挑一个数据集：文字换成 @名字，并记成待发引用', async () => {
    const client = seedQuery(createTestQueryClient(), queryKeys.workspaceDatasets(), [dataset])
    render(<AgentWindow />, { client })

    const input = screen.getByLabelText('给助手发消息') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: '@订' } })
    expect(await screen.findByText('订单数据')).toBeInTheDocument()

    fireEvent.click(screen.getByText('订单数据'))

    await waitFor(() => expect(input.value).toBe('@订单数据 '))
    expect(useAgentStore.getState().refs).toEqual([
      { kind: 'dataset', id: 'd1', name: '订单数据', versionId: 'v3' },
    ])
    // 输入卡上方那枚胶囊（发出去之前可以摘掉）
    expect(document.querySelector('.agent__ref-chip')?.textContent).toContain('@订单数据')
    // 菜单已经收起（候选那一行不再挂着）
    expect(document.querySelector('.agent__mention-row')).toBeNull()
  })

  it('胶囊上的 ✕ 只摘这一条，不动输入框里的文字', async () => {
    useAgentStore.setState({
      refs: [{ kind: 'dataset', id: 'd1', name: '订单数据', versionId: 'v3' }],
    })
    render(<AgentWindow />)

    fireEvent.click(screen.getByRole('button', { name: '移除引用 @订单数据' }))
    expect(useAgentStore.getState().refs).toEqual([])
  })

  it('发出去的用户消息气泡上留着引用标签（重开对话也看得见）', () => {
    useAgentStore.setState({
      items: [
        item({
          role: 'user',
          text: '把 @订单数据 按区域汇总',
          refs: [{ kind: 'dataset', id: 'd1', name: '订单数据', versionId: 'v3' }],
        }),
      ],
    })
    render(<AgentWindow />)
    expect(document.querySelector('.ai-msg__ref')?.textContent).toContain('@订单数据')
  })
})
