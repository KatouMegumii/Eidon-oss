import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, fireEvent, waitFor, within } from '@testing-library/react'
import { renderWithQuery as render } from '../../test/renderWithQuery.testkit'
import { AgentWindow } from './AgentWindow'
import { useAgentStore } from '../../store/agentStore'
import { useStepDisplayStore } from '../../store/stepDisplayStore'
import type { ToolCardView } from '../../lib/ai/transcript'
import { registerPageBridge } from '../../lib/bridges'
import { resetPageBridge } from '../../lib/bridges.testkit'

vi.mock('../../lib/agentSessionApi', () => ({
  agentRunApi: { record: vi.fn(), list: vi.fn() },
}))

// 计一次「消息渲染次数」：`Message` 每次渲染都会调 `formatMessageClock`。
vi.mock('../../lib/ai/sessionDisplay', async () => {
  const actual = await vi.importActual<typeof import('../../lib/ai/sessionDisplay')>(
    '../../lib/ai/sessionDisplay',
  )
  return { ...actual, formatMessageClock: vi.fn(actual.formatMessageClock) }
})
import type { ChatItem, TurnUsage } from '../../lib/ai/transcript'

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

/** 轮末用量（动作行的「用量」药丸与弹窗都靠它）。 */
const turnUsage = (over: Partial<TurnUsage> = {}): TurnUsage => ({
  calls: 2,
  input: 100,
  output: 50,
  cacheRead: 900,
  cacheWrite: 0,
  totalTokens: 1_050,
  cost: 0,
  models: ['deepseek-v4.1-flash'],
  durationMs: 1_200,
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

beforeEach(() => {
  vi.clearAllMocks()
  // 默认档位一份一份地重置：别的用例可能把它改成 verbose
  useStepDisplayStore.setState({ mode: 'standard', timing: 'completion' })
  resetPageBridge()
  useAgentStore.setState({
    items: [],
    models: [{ id: 'm1', name: '模型一' } as never],
    model: 'm1',
    modelsLoading: false,
    attachments: [],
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

describe('轨迹（主视区，照 DSH）', () => {
  const tool: ToolCardView = {
    id: 't1',
    name: 'get_dataset_fields',
    args: { datasetId: 'd1' },
    status: 'ok',
    resultText: '{"fields":[]}',
    durationMs: 120,
  }

  it('panel="trajectory" 时把这一段的步骤列出来：你 / 助手 / 工具 + 汇总', () => {
    useAgentStore.setState({
      items: [
        item({ id: 'u1', index: 0, role: 'user', text: '查一下', timestamp: 1 }),
        item({
          id: 'a1',
          index: 1,
          role: 'assistant',
          text: '我先看看',
          tools: [tool],
          turnUsage: {
            calls: 2,
            input: 10,
            output: 5,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 15,
            cost: 0,
            models: ['m'],
            durationMs: 1200,
          },
        }),
      ],
    })
    render(<AgentWindow panel="trajectory" />)

    const panel = screen.getByRole('region', { name: '轨迹' })
    // 泳道标签里也有「工具」两个字，所以 kind 标签要在表里数。
    const table = within(panel).getByRole('table')
    expect(within(table).getByText('用户')).toBeInTheDocument()
    expect(within(table).getByText('助手')).toBeInTheDocument()
    expect(within(table).getByText('工具')).toBeInTheDocument()
    expect(within(table).getByText('get_dataset_fields')).toBeInTheDocument()
    expect(within(panel).getByText('第 1 轮')).toBeInTheDocument()
  })

  it('轨迹是主视区的另一屏：不渲染输入卡', () => {
    useAgentStore.setState({ items: [item({ role: 'user', text: '问' })] })
    render(<AgentWindow panel="trajectory" />)
    expect(screen.getByRole('region', { name: '轨迹' })).toBeInTheDocument()
    expect(screen.queryByLabelText('给助手发消息')).toBeNull()
  })
})

describe('图片大图预览', () => {
  it('点已发送的图片 → 打开大图；Esc 关闭', () => {
    useAgentStore.setState({
      items: [
        item({
          role: 'user',
          text: '看图',
          images: [{ data: 'AAA', mimeType: 'image/png' }],
        }),
      ],
    })
    render(<AgentWindow />)

    fireEvent.click(screen.getByRole('button', { name: '预览附件图片 1' }))
    const dialog = screen.getByRole('dialog', { name: '图片预览' })
    expect(within(dialog).getByAltText('附件图片 1')).toHaveAttribute(
      'src',
      'data:image/png;base64,AAA',
    )

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '图片预览' })).toBeNull()
  })

  it('纯图片消息：只有图片行，不画空气泡', () => {
    useAgentStore.setState({
      items: [
        item({
          role: 'user',
          text: '',
          images: [{ data: 'AAA', mimeType: 'image/png' }],
        }),
      ],
    })
    render(<AgentWindow />)
    expect(document.querySelector('.ai-msg__attachments')).not.toBeNull()
    expect(document.querySelector('.ai-msg__text')).toBeNull()
  })

  it('图文混合：图片是气泡**外面**的一行（照 DSH，分开展示）', () => {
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

    const stack = document.querySelector('.ai-msg--user') as HTMLElement
    const row = stack.querySelector('.ai-msg__attachments')
    const bubble = stack.querySelector('.ai-msg__text')
    expect(row).not.toBeNull()
    expect(bubble).not.toBeNull()
    // 图片行在气泡前面，且**不是**气泡的子节点
    expect(row?.parentElement).toBe(stack)
    expect(bubble?.parentElement).toBe(stack)
    expect(stack.firstElementChild).toBe(row)
    expect(bubble?.textContent).toBe('看看这张图')
    expect(row?.contains(bubble as Node)).toBe(false)
  })

  it('输入框里的附件缩略图也能点开预览', () => {
    useAgentStore.setState({
      items: [],
      attachments: [
        {
          id: 'a1',
          name: 'shot.png',
          mediaType: 'image/png',
          base64: 'AAA',
          previewUrl: 'data:image/png;base64,AAA',
        },
      ],
    } as never)
    render(<AgentWindow />)

    fireEvent.click(screen.getByRole('button', { name: '预览 shot.png' }))
    expect(screen.getByRole('dialog', { name: '图片预览' })).toBeInTheDocument()
  })
})

describe('对话宽度把手（照 DSH）', () => {
  beforeEach(() => {
    localStorage.removeItem('eidon.conversation.contentWidth')
  })

  it('有一轮之后两侧各一条；hero 里没有', () => {
    useAgentStore.setState({ items: [item({ role: 'user', text: '你好' })], streaming: false })
    const { unmount } = render(<AgentWindow />)
    expect(screen.getByRole('separator', { name: '调整对话宽度（左）' })).toBeInTheDocument()
    expect(screen.getByRole('separator', { name: '调整对话宽度（右）' })).toBeInTheDocument()
    unmount()

    useAgentStore.setState({ items: [], streaming: false })
    render(<AgentWindow />)
    expect(screen.queryByRole('separator', { name: '调整对话宽度（左）' })).toBeNull()
  })

  it('宽度落到 --agent-content-width 上（没量到列宽时是 712）', () => {
    useAgentStore.setState({ items: [item({ role: 'user', text: '你好' })], streaming: false })
    render(<AgentWindow />)
    const el = document.querySelector('.agent') as HTMLElement
    expect(el.style.getPropertyValue('--agent-content-width')).toBe('712px')
  })

  it('拖右侧把手：正文对称变宽，松手写进 localStorage', async () => {
    useAgentStore.setState({ items: [item({ role: 'user', text: '你好' })], streaming: false })
    render(<AgentWindow />)
    const handle = screen.getByRole('separator', { name: '调整对话宽度（右）' })

    fireEvent.pointerDown(handle, { button: 0, clientX: 100 })
    fireEvent.pointerMove(handle, { clientX: 150 })

    const el = document.querySelector('.agent') as HTMLElement
    // 712 + (150 - 100) * 2 = 812（两侧对称外扩）
    await waitFor(() => {
      expect(el.style.getPropertyValue('--agent-content-width')).toBe('812px')
    })

    fireEvent.pointerUp(handle, { clientX: 150 })
    expect(localStorage.getItem('eidon.conversation.contentWidth')).toBe('812')
  })

  it('拖动时按最小宽度夹住，松手不回弹', async () => {
    useAgentStore.setState({ items: [item({ role: 'user', text: '你好' })], streaming: false })
    render(<AgentWindow />)
    const handle = screen.getByRole('separator', { name: '调整对话宽度（右）' })
    const el = document.querySelector('.agent') as HTMLElement

    fireEvent.pointerDown(handle, { button: 0, clientX: 400 })
    fireEvent.pointerMove(handle, { clientX: -1000 })

    // 拖动过程中就夹在 640（不是松手才夹）—— 否则松手会"回弹"
    await waitFor(() => {
      expect(el.style.getPropertyValue('--agent-content-width')).toBe('640px')
    })

    fireEvent.pointerUp(handle, { clientX: -1000 })
    expect(el.style.getPropertyValue('--agent-content-width')).toBe('640px')
    expect(localStorage.getItem('eidon.conversation.contentWidth')).toBe('640')
  })
})

describe('回复形态照 DSH（2026-10-20）', () => {
  it('生成中：末尾一行 Eidosing + 用时 + 流光；已有内容时上方有分割线', () => {
    useAgentStore.setState({
      streaming: true,
      liveRunStartedAt: Date.now() - 3200,
      items: [
        item({ id: 'u', index: 0, role: 'user', text: '问' }),
        item({ id: 'a', index: 1, text: '正在写', streaming: true }),
      ],
    })
    render(<AgentWindow />)

    const run = document.querySelector('.ai-run') as HTMLElement
    expect(run).not.toBeNull()
    // 纯文字，没有图标；用时是中文秒
    expect(run).toHaveTextContent(/Eidosing，用时 \d+秒 ···/)
    expect(run.querySelector('.shimmer__sweep')).not.toBeNull()
    // 已有正文 -> 那条 0.5px 分割线
    expect(run.querySelector('.ai-run__divider')).not.toBeNull()
    // 旧的"正在思考"转圈行已经退场
    expect(screen.queryByText('正在思考')).toBeNull()
  })

  it('刚发出去、还没有任何内容：不画分割线', () => {
    useAgentStore.setState({
      streaming: true,
      liveRunStartedAt: Date.now() - 1000,
      items: [item({ id: 'u', index: 0, role: 'user', text: '问' })],
    })
    render(<AgentWindow />)
    expect(document.querySelector('.ai-run')).not.toBeNull()
    expect(document.querySelector('.ai-run__divider')).toBeNull()
  })

  it('生成中即使已经带了 usage，也不显示轮末动作行（跑完才出现）', () => {
    useAgentStore.setState({
      streaming: true,
      liveRunStartedAt: Date.now() - 2000,
      items: [
        item({ id: 'u', index: 0, role: 'user', text: '问' }),
        item({
          id: 'a',
          index: 1,
          text: '答',
          // 这条已经落定、usage 也到了，但**这一轮还在跑** —— 动作行仍不该出现
          turnUsage: turnUsage(),
        }),
      ],
    })
    render(<AgentWindow />)

    // 用户 2026-10-20 的截图：还在跑时 DSH 不挂动作/用量/时间
    expect(document.querySelector('.ai-msg__actions')).toBeNull()
    // 但运行行还在
    expect(document.querySelector('.ai-run')).not.toBeNull()
  })

  it('思考展开后是 Markdown（紧凑档），不是一只等宽盒子', () => {
    useAgentStore.setState({
      items: [item({ text: '结论', thinking: '先看 **数据**' })],
    })
    render(<AgentWindow />)
    fireEvent.click(screen.getByText('思考'))

    expect(document.querySelector('.ai-thinking__body .ai-md--compact')).not.toBeNull()
    expect(screen.getByText('数据').tagName).toBe('STRONG')
    expect(document.querySelector('.ai-thinking__body pre')).toBeNull()
  })

  it('思考收在「已完成分析」组头里：默认收起，点开才看见「思考」行', () => {
    // 这条只看"收没收"，不测过渡：让它走 reduced-motion 的直切，断言才是同步的。
    const media = vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: query.includes('prefers-reduced-motion'),
          media: query,
          onchange: null,
          addListener: () => {},
          removeListener: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
          dispatchEvent: () => false,
        }) as unknown as MediaQueryList,
    )
    // `next-input`：跑完的轮先摊开，这样测到的是**组**自己的收合，不是整轮折叠
    useStepDisplayStore.setState({ mode: 'standard', timing: 'next-input' })
    useAgentStore.setState({
      items: [item({ text: '结论', thinking: '先看数据', turnUsage: turnUsage() })],
    })
    render(<AgentWindow />)

    const header = screen.getByRole('button', { name: /已完成分析/ })
    // 标准档：组默认收起（行还在 DOM 里，但组体是 hidden 的）
    expect(header).toHaveAttribute('aria-expanded', 'false')
    const body = document.querySelector('.step-group__body') as HTMLElement
    expect(body).toHaveAttribute('hidden')
    expect(within(body).getByText('思考')).toBeInTheDocument()

    fireEvent.click(header)
    expect(header).toHaveAttribute('aria-expanded', 'true')
    expect(document.querySelector('.step-group__body')).not.toHaveAttribute('hidden')

    fireEvent.click(header)
    expect(document.querySelector('.step-group__body')).toHaveAttribute('hidden')
    // 只收思考步骤，最终回答不受影响
    expect(document.querySelector('.ai-msg__text')?.textContent).toContain('结论')
    media.mockRestore()
  })

  it('思考还在跑、还没有正文时，组头是「正在分析请求」', () => {
    useAgentStore.setState({
      streaming: true,
      liveRunStartedAt: Date.now(),
      items: [item({ thinking: '先想一下', streaming: true })],
    })
    render(<AgentWindow />)
    expect(screen.getByRole('button', { name: /正在分析请求/ })).toBeInTheDocument()
  })

  it('表格进自己的横向滚动层；代码块是 banner + icon 复制', () => {
    useAgentStore.setState({
      items: [
        item({
          text: '| 名称 | 值 |\n| --- | --- |\n| A | 1 |\n\n```ts\nconst a = 1\n```',
        }),
      ],
    })
    render(<AgentWindow />)

    expect(document.querySelector('.ai-table-wrap table')).not.toBeNull()
    const code = document.querySelector('.ai-code') as HTMLElement
    expect(code).not.toBeNull()
    // banner 在代码之前，且不吸顶 —— 否则会浮到代码上把第一行留在上面
    expect(code.firstElementChild).toHaveClass('ai-code__banner')
    expect(screen.getByRole('button', { name: '复制代码' })).toBeInTheDocument()
  })

  it('历史轮动作行：不显示时一枚按钮都不进 DOM（只留占位盒），指针停上去才出现、移开就消失', () => {
    useAgentStore.setState({
      items: [
        item({ id: 'u1', index: 0, role: 'user', text: '旧问题' }),
        item({ id: 'a1', index: 1, text: '旧答', turnUsage: turnUsage() }),
        item({ id: 'u2', index: 2, role: 'user', text: '新问题' }),
        item({ id: 'a2', index: 3, text: '新答', turnUsage: turnUsage() }),
      ],
    })
    render(<AgentWindow />)

    const [old] = document.querySelectorAll<HTMLElement>('.ai-msg--assistant')
    const bar = old.querySelector<HTMLElement>('.ai-msg__actions')!
    // 外框还在（28px 定高占位：显形 / 收起都不跳），但里面什么都没有 ——
    // 不靠 opacity / visibility 藏，DOM 里没有的东西 WebView 也就没有旧栅格可留。
    expect(bar).not.toBeNull()
    expect(bar.childElementCount).toBe(0)
    expect(bar.getAttribute('data-actions-shown')).toBeNull()

    // 指针停在历史那一轮上 → 按钮才进 DOM
    fireEvent.pointerMove(old)
    expect(bar.querySelectorAll('button').length).toBeGreaterThan(0)
    expect(bar.getAttribute('data-actions-shown')).toBe('true')

    // 指针移到别处（不是"取消 hover"这种引擎记账，而是真的换了个目标）→ 又空了
    fireEvent.pointerMove(document.body)
    expect(bar.childElementCount).toBe(0)
  })

  it('用户消息的时间那排同一套口径：历史消息是空盒，最新一条常驻', () => {
    useAgentStore.setState({
      items: [
        item({ id: 'u1', index: 0, role: 'user', text: '旧问题', timestamp: 1 }),
        item({ id: 'a1', index: 1, text: '旧答', turnUsage: turnUsage() }),
        item({ id: 'u2', index: 2, role: 'user', text: '新问题', timestamp: 2 }),
        item({ id: 'a2', index: 3, text: '新答', turnUsage: turnUsage() }),
      ],
    })
    render(<AgentWindow />)

    const metas = document.querySelectorAll<HTMLElement>('.ai-msg__meta')
    // 历史那条：只剩 24px 空盒（时间 / 复制 / 编辑都不在）
    expect(metas[0].childElementCount).toBe(0)
    // 最新那条常驻：时间 + 复制
    expect(metas[1].querySelectorAll('.ai-msg__time').length).toBe(1)
    expect(metas[1].querySelectorAll('button').length).toBeGreaterThan(0)

    fireEvent.pointerMove(document.querySelectorAll<HTMLElement>('.ai-msg--user')[0])
    expect(metas[0].querySelectorAll('.ai-msg__time').length).toBe(1)
  })

  it('用量弹窗开着时，指针离开这一轮也不收起那一排（弹窗的锚点在里面）', () => {
    useAgentStore.setState({
      items: [
        item({ id: 'u1', index: 0, role: 'user', text: '旧问题' }),
        item({ id: 'a1', index: 1, text: '旧答', turnUsage: turnUsage() }),
        item({ id: 'u2', index: 2, role: 'user', text: '新问题' }),
        item({ id: 'a2', index: 3, text: '新答', turnUsage: turnUsage() }),
      ],
    })
    render(<AgentWindow />)

    const [old] = document.querySelectorAll<HTMLElement>('.ai-msg--assistant')
    const bar = old.querySelector<HTMLElement>('.ai-msg__actions')!
    fireEvent.pointerMove(old)
    fireEvent.click(within(bar).getByRole('button', { name: /用量/ }))
    expect(screen.getByRole('dialog', { name: '本轮用量' })).toBeInTheDocument()

    // 指针进了弹窗（portal 到 body，不在这一条消息上）→ 这一排必须留着
    fireEvent.pointerMove(document.body)
    expect(bar.childElementCount).toBeGreaterThan(0)
    expect(bar.getAttribute('data-actions-shown')).toBe('true')
  })

  it('历史轮的动作行 hover 才显示；最新一轮常驻（照 DSH）', () => {
    useAgentStore.setState({
      items: [
        item({ id: 'u1', index: 0, role: 'user', text: '旧问题' }),
        item({ id: 'a1', index: 1, text: '旧答', turnUsage: turnUsage() }),
        item({ id: 'u2', index: 2, role: 'user', text: '新问题' }),
        item({ id: 'a2', index: 3, text: '新答', turnUsage: turnUsage() }),
      ],
    })
    render(<AgentWindow />)

    const assistants = document.querySelectorAll('.ai-msg--assistant')
    expect(assistants[0]).not.toHaveClass('ai-msg--latest-turn')
    expect(assistants[1]).toHaveClass('ai-msg--latest-turn')

    const actions = document.querySelectorAll('.ai-msg__actions')
    expect(actions[0]).toHaveAttribute('data-actions-reveal', 'hover')
    expect(actions[1]).toHaveAttribute('data-actions-reveal', 'always')
  })

  it('轮末「本轮改动」卡片：列这一轮改过的组件，点一行回到画布', () => {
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
        item({ id: 'u1', index: 0, role: 'user', text: '改一下标题' }),
        item({
          id: 'a1',
          index: 1,
          text: '改好了',
          turnUsage: turnUsage(),
          tools: [
            {
              id: 't1',
              name: 'apply_canvas_patch',
              args: {},
              status: 'ok',
              resultText: '{}',
              details: {
                lines: ['新增 1'],
                changes: [{ id: 'n1', kind: 'add', label: '标题' }],
              },
            },
          ],
        }),
      ],
    })
    render(<AgentWindow />)

    const card = document.querySelector('.ai-changes') as HTMLElement
    expect(card).not.toBeNull()
    expect(card).toHaveTextContent('已修改「标题」')
    expect(card).toHaveTextContent('新增 1')
    fireEvent.click(within(card).getByRole('button', { name: '在画布中定位 标题' }))
    expect(locate).toHaveBeenCalledWith('n1')
  })
})

describe('换会话的中间页（照 DSH settling）', () => {
  it('只显示载入历史…：旧内容撤下、输入卡照画但不可点、轨道不画', () => {
    useAgentStore.setState({
      sessionLoading: true,
      streaming: false,
      items: [item({ id: 'old', role: 'user', text: '旧会话的消息' })],
    })
    render(<AgentWindow />)

    expect(screen.getByText('载入历史…')).toBeInTheDocument()
    expect(screen.queryByText('旧会话的消息')).toBeNull()
    expect(document.querySelector('.agent__hero')).toBeNull()

    const seat = document.querySelector('.agent__composer-seat') as HTMLElement
    expect(seat).toHaveAttribute('data-loading', 'true')
    // 轮次轨道 / 回到底部 / 宽度把手都不该挂
    expect(screen.queryByRole('navigation', { name: '轮次导航' })).toBeNull()
    expect(document.querySelector('.agent__to-bottom')).toBeNull()
    expect(document.querySelector('.agent-width-handle')).toBeNull()
    expect(document.querySelector('.agent')).toHaveAttribute('aria-busy', 'true')
  })
})

describe('过程组（照 DSH ChatGroupSeat）', () => {
  const withPatchTool = () =>
    item({
      id: 'a1',
      index: 1,
      tools: [
        tool({
          id: 'c1',
          name: 'apply_canvas_patch',
          details: { lines: ['新增 1'], changes: [{ id: 'n1', kind: 'add', label: '标题' }] },
        }),
      ],
      turnUsage: turnUsage(),
    })

  it('带工具的组头读作工具类目（不是「已完成分析」），点开才是工具卡片', () => {
    // `next-input`：跑完的轮先摊开，测到的是组本身
    useStepDisplayStore.setState({ mode: 'standard', timing: 'next-input' })
    useAgentStore.setState({
      items: [item({ id: 'u', index: 0, role: 'user', text: '改一下' }), withPatchTool()],
    })
    render(<AgentWindow />)

    const header = screen.getByRole('button', { name: /修改了页面/ })
    expect(header).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(header)
    expect(header).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('修改页面')).toBeInTheDocument()
  })

  it('完全展开档：没有组头，过程行直接铺开', () => {
    useStepDisplayStore.setState({ mode: 'verbose', timing: 'completion' })
    useAgentStore.setState({
      items: [item({ id: 'u', index: 0, role: 'user', text: '改一下' }), withPatchTool()],
    })
    render(<AgentWindow />)

    expect(screen.queryByRole('button', { name: /修改了页面/ })).toBeNull()
    expect(screen.getByText('修改页面')).toBeInTheDocument()
  })

  it('历史轮默认收起过程，最新一轮在「下次有新消息时」档下先留着', () => {
    useStepDisplayStore.setState({ mode: 'standard', timing: 'next-input' })
    useAgentStore.setState({
      items: [
        item({ id: 'u1', index: 0, role: 'user', text: '第一轮' }),
        item({ id: 'a1', index: 1, thinking: '想一想', turnUsage: turnUsage() }),
        item({ id: 'u2', index: 2, role: 'user', text: '第二轮' }),
        item({ id: 'a2', index: 3, thinking: '再想', turnUsage: turnUsage() }),
      ],
    })
    render(<AgentWindow />)

    const first = document.querySelector('[data-turn-id="u1"]')
    const second = document.querySelector('[data-turn-id="u2"]')
    expect(first?.querySelector('.step-group')).toBeNull()
    expect(second?.querySelector('.step-group')).not.toBeNull()
  })
})

describe('轮末过程组头（照 DSH TurnProcessNodeView）', () => {
  it('显示 已完成，用时 3分48秒；跑完默认收起整轮步骤，点一下摊开', () => {
    useAgentStore.setState({
      streaming: false,
      items: [
        item({ id: 'u', index: 0, role: 'user', text: '问' }),
        item({ id: 'a1', index: 1, thinking: '想一下' }),
        item({
          id: 'a2',
          index: 2,
          text: '结论',
          turnUsage: turnUsage({ wallDurationMs: 228_000 }),
        }),
      ],
    })
    render(<AgentWindow />)

    const header = screen.getByRole('button', { name: /已完成，用时/ })
    expect(header).toHaveTextContent('3分48秒')
    // 标准档 + 回答结束后收起：跑完的轮默认把过程整段收起来（照 DSH）
    expect(header).toHaveAttribute('aria-expanded', 'false')
    expect(document.querySelector('.step-group')).toBeNull()
    // 最终回答不受组头影响
    expect(screen.getByText('结论')).toBeInTheDocument()

    fireEvent.click(header)
    expect(header).toHaveAttribute('aria-expanded', 'true')
    // 过程组回来了；组自己还是收起的，点组头才见「思考」
    const group = screen.getByRole('button', { name: /已完成分析/ })
    fireEvent.click(group)
    expect(
      within(document.querySelector('.step-group__body') as HTMLElement).getByText('思考'),
    ).toBeInTheDocument()

    fireEvent.click(header)
    expect(header).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('结论')).toBeInTheDocument()
  })

  it('纯正文的轮也有这条行，但是静态的：不可点、没有 chevron、不宣称展开状态', () => {
    useAgentStore.setState({
      streaming: false,
      items: [
        item({ id: 'u', index: 0, role: 'user', text: '问' }),
        item({ id: 'a', index: 1, text: '答', turnUsage: turnUsage() }),
      ],
    })
    render(<AgentWindow />)

    const header = screen.getByRole('button', { name: /已完成，用时/ })
    expect(header).toBeDisabled()
    expect(header).not.toHaveAttribute('aria-expanded')
    expect(header).toHaveAttribute('data-static', 'true')
    // 没有可折叠的东西，就不画 chevron
    expect(document.querySelector('.turn-process__chevron')).toBeNull()
    // 但它仍然在（承担"本轮结束"的分隔）
    expect(document.querySelector('.turn-process')).not.toBeNull()
  })

  it('还在跑的那一轮不出组头（跑完才出）', () => {
    useAgentStore.setState({
      streaming: true,
      liveRunStartedAt: Date.now() - 1000,
      items: [
        item({ id: 'u', index: 0, role: 'user', text: '问' }),
        item({
          id: 'a',
          index: 1,
          thinking: '想',
          streaming: true,
          turnUsage: turnUsage({ wallDurationMs: 5_000 }),
        }),
      ],
    })
    render(<AgentWindow />)
    expect(screen.queryByRole('button', { name: /已完成，用时/ })).toBeNull()
  })
})
