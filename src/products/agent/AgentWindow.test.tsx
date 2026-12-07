import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { renderWithQuery as render } from '../../test/renderWithQuery.testkit'
import { AgentWindow } from './AgentWindow'
import { TurnMenuButton } from './TurnMenuButton'
import { resetTurnNav } from '../../lib/ai/turnNav'
import { useAgentStore } from '../../store/agentStore'
import { useStepDisplayStore } from '../../store/stepDisplayStore'
import { resetPageBridge } from '../../lib/bridges.testkit'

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

describe('AgentWindow', () => {
  /* 浮窗退场（2026-10-19）之后，"关着就不渲染 / aria-modal / Esc 关窗 / 拖拽 / 缩放 /
     位置记忆"这一批用例连同它们测的行为一起删掉了 —— 它现在是主视区的一个页面，
     可见性由**路由**决定。 */

  it('输入卡在滚动容器内部（滚动条能贯到应用底）', () => {
    render(<AgentWindow />)
    const body = document.querySelector('.agent__body') as HTMLElement
    expect(body.querySelector('form.agent__composer')).not.toBeNull()
    expect(body.querySelector('.agent__composer-seat')).not.toBeNull()
  })

  it('用户消息与助手正文都渲染出来', () => {
    useAgentStore.setState({
      items: [
        item({ id: 'u', role: 'user', text: '这个数据集有哪些字段？' }),
        item({ id: 'a', text: '有 3 个字段。' }),
      ],
    })
    render(<AgentWindow />)
    expect(screen.getByText('这个数据集有哪些字段？')).toBeInTheDocument()
    expect(screen.getByText('有 3 个字段。')).toBeInTheDocument()
  })

  it('右侧轮次轨道：一条用户消息一枚刻度，锚点落在正文里', () => {
    // 用户 2026-10-20："加一个跟 dsh 一样定位对话的那个东西"。
    useAgentStore.setState({
      items: [
        item({ id: 'u0', role: 'user', text: '第一轮' }),
        item({ id: 'a1', text: '回复一' }),
        item({ id: 'u2', role: 'user', text: '第二轮' }),
        item({ id: 'a3', text: '回复二' }),
      ],
    })
    render(<AgentWindow />)
    expect(document.querySelectorAll('[data-turn-anchor]')).toHaveLength(2)
    const nav = screen.getByRole('navigation', { name: '轮次导航' })
    expect(within(nav).getAllByRole('button')).toHaveLength(2)
  })

  it('会话统计条：有对话之后出现在输入卡下面', () => {
    // 用户 2026-10-20："在有对话之后，也加上这个内容（轮/步、tok/s、缓存、上下文环）"。
    useAgentStore.setState({
      items: [item({ id: 'u0', role: 'user', text: '第一轮' }), item({ id: 'a1', text: '回复一' })],
    })
    render(<AgentWindow />)
    const bar = screen.getByRole('group', { name: '会话统计' })
    expect(bar).toBeInTheDocument()
    // 它贴在输入卡（form）后面，而不是在正文里
    const seat = document.querySelector('.agent__composer-seat') as HTMLElement
    expect(seat.contains(bar)).toBe(true)
  })

  it('统计条空态也**占住那一行**：读数晚到时输入卡不跳（hero 里不挂）', () => {
    useAgentStore.setState({ items: [item({ id: 'u0', role: 'user', text: '刚开始' })] })
    const { unmount } = render(<AgentWindow />)

    const bar = document.querySelector('.ai-stats') as HTMLElement
    expect(bar).not.toBeNull()
    expect(bar).toHaveAttribute('data-empty')
    expect(screen.queryByRole('group', { name: '会话统计' })).toBeNull()
    unmount()

    // hero（还没有任何消息）不挂：竖直居中是量过的，别动。
    useAgentStore.setState({ items: [], streaming: false })
    render(<AgentWindow />)
    expect(document.querySelector('.ai-stats')).toBeNull()
  })

  it('工具调用渲染成卡片：状态可见，点开才给结果（常态不铺说明）', () => {
    flatSteps()
    useAgentStore.setState({
      items: [
        item({
          tools: [
            {
              id: 't1',
              name: 'get_dataset_profile',
              args: { version_id: 'v1' },
              status: 'ok',
              resultText: '{"field_count":3}',
            },
          ],
        }),
      ],
    })
    render(<AgentWindow />)
    // 行上给人话标签，不是工具的内部名
    expect(screen.getByText('读取数据集字段')).toBeInTheDocument()
    // 状态用**状态点**表达（DSH 那样：颜色/形状，不是"完成"两个字）
    expect(document.querySelector('.dot[data-state="done"]')).toBeInTheDocument()
    // 结果按需展开
    expect(screen.queryByText('{"field_count":3}')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /读取数据集字段/ }))
    expect(screen.getByText('{"field_count":3}')).toBeInTheDocument()
  })

  it('发送把输入交给 store 并清空输入框', () => {
    render(<AgentWindow />)
    const box = screen.getByRole('textbox')
    fireEvent.change(box, { target: { value: '查一下' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(send).toHaveBeenCalledWith('查一下')
    expect((box as HTMLTextAreaElement).value).toBe('')
  })

  it('输入法组字时按回车**不**发送（中文输入的老坑）', () => {
    render(<AgentWindow />)
    const box = screen.getByRole('textbox')
    fireEvent.change(box, { target: { value: '数据集' } })
    fireEvent.keyDown(box, { key: 'Enter', isComposing: true })
    expect(send).not.toHaveBeenCalled()
  })

  it('生成中：发送换成停止，点了就 abort', () => {
    useAgentStore.setState({ streaming: true, items: [item({ streaming: true })] })
    render(<AgentWindow />)
    fireEvent.click(screen.getByRole('button', { name: '停止' }))
    expect(stop).toHaveBeenCalled()
  })

  /* 会话切换搬到侧栏「对话」组了（用户 2026-10-19）：浮窗不再自带会话下拉，
     所以原来那两条"会话选择器"的用例连同那个 `<select>` 一起退场。 */

  it('确认卡片：三段（等待审批 / 工具名 + 干跑摘要 / 两枚键），允许、拒绝都交回 store', () => {
    useAgentStore.setState({
      pendingApproval: { toolName: '修改页面', label: '修改页面', preview: '新增 2 · 移动 1' },
    })
    render(<AgentWindow />)

    // 顶上那条"在等你"（照 DSH 的审批卡：先看见拦截，再看见要改什么）
    expect(screen.getByText('等待审批')).toBeInTheDocument()
    expect(screen.getByText('修改页面')).toBeInTheDocument()
    expect(screen.getByText('新增 2 · 移动 1')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '允许' }))
    expect(resolveApproval).toHaveBeenCalledWith(true)

    fireEvent.click(screen.getByRole('button', { name: '拒绝' }))
    expect(resolveApproval).toHaveBeenCalledWith(false)
  })

  it('没有待确认时不出现卡片', () => {
    render(<AgentWindow />)
    expect(screen.queryByRole('group', { name: '需要确认的改动' })).toBeNull()
  })

  it('编辑一条用户消息 → 内容回到输入框，历史**不消失**；发送时才替换', () => {
    const images = [{ data: 'AAA', mimeType: 'image/png' }]
    useAgentStore.setState({
      items: [item({ id: 'u', index: 0, role: 'user', text: '原问题', images })],
    })
    render(<AgentWindow />)

    fireEvent.click(screen.getByRole('button', { name: '编辑这条消息' }))

    // 图片还原成待发附件；文字回到输入框
    expect(restoreAttachments).toHaveBeenCalledWith(images)
    expect((screen.getByLabelText('给助手发消息') as HTMLTextAreaElement).value).toBe('原问题')
    // 点编辑时消息还在对话里（用户 2026-10-20："历史怎么就消失了"）
    expect(document.querySelector('.ai-msg__text')?.textContent).toBe('原问题')
    expect(document.querySelectorAll('.ai-msg--user')).toHaveLength(1)

    // 发送这一刻才告诉 store 从哪条开始替换
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(send).toHaveBeenCalledWith('原问题', { replaceFrom: 0 })
  })

  it('取消编辑：去掉编辑状态条并清空撤回的草稿', () => {
    useAgentStore.setState({
      items: [item({ id: 'u', index: 0, role: 'user', text: '原问题' })],
    })
    render(<AgentWindow />)

    fireEvent.click(screen.getByRole('button', { name: '编辑这条消息' }))
    expect(screen.getByText('正在编辑历史消息')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByText('正在编辑历史消息')).toBeNull()
    expect((screen.getByLabelText('给助手发消息') as HTMLTextAreaElement).value).toBe('')
  })

  it('切换会话时草稿 / 附件各归各的，不串会话', async () => {
    const aItems = [item({ id: 'ua', index: 0, role: 'user', text: 'A 的问题' })]
    useAgentStore.setState({
      sessionId: 'agent-a',
      items: aItems,
      attachments: [
        {
          id: 'att-a',
          name: 'a.png',
          mediaType: 'image/png',
          base64: 'AA',
          previewUrl: 'data:image/png;base64,AA',
        },
      ],
    })
    render(<AgentWindow />)
    const box = () => screen.getByLabelText('给助手发消息') as HTMLTextAreaElement
    fireEvent.change(box(), { target: { value: 'A 的草稿' } })

    // 切到 B：A 的草稿/附件不能跟过来
    act(() => {
      useAgentStore.setState({ sessionId: 'agent-b', items: [] })
    })
    await waitFor(() => expect(box().value).toBe(''))
    expect(useAgentStore.getState().attachments).toEqual([])

    fireEvent.change(box(), { target: { value: 'B 的草稿' } })

    // 切回 A：A 的草稿和附件原样回来
    act(() => {
      useAgentStore.setState({ sessionId: 'agent-a', items: aItems })
    })
    await waitFor(() => expect(box().value).toBe('A 的草稿'))
    expect(useAgentStore.getState().attachments).toHaveLength(1)
  })

  it('最新一条用户消息常驻底部动作，历史消息靠 hover', () => {
    useAgentStore.setState({
      items: [
        item({ id: 'u1', index: 0, role: 'user', text: '旧问题' }),
        item({ id: 'a1', index: 1, text: '答' }),
        item({ id: 'u2', index: 2, role: 'user', text: '新问题' }),
      ],
    })
    render(<AgentWindow />)

    const users = Array.from(document.querySelectorAll('.ai-msg--user'))
    expect(users[0]).not.toHaveClass('ai-msg--latest')
    expect(users[1]).toHaveClass('ai-msg--latest')
  })

  it('底部动作照 DSH：时间 → 复制 → 编辑（icon-only，最右）', () => {
    useAgentStore.setState({
      items: [item({ id: 'u', index: 0, role: 'user', text: '问', timestamp: Date.now() })],
    })
    render(<AgentWindow />)

    const meta = document.querySelector('.ai-msg__meta') as HTMLElement
    const buttons = Array.from(meta.querySelectorAll('button'))
    expect(buttons).toHaveLength(2)
    expect(buttons[0]).toHaveClass('ai-msg__copy')
    expect(buttons[1]).toHaveClass('ai-msg__action')
    expect(buttons[1].querySelector('.lucide-square-pen')).not.toBeNull()
    expect(buttons[1]).not.toHaveTextContent('编辑')
  })

  it('只有**最后一条**已完成的回答能重新生成（生成中的那条不能）', () => {
    useAgentStore.setState({
      items: [
        item({ id: 'a1', index: 1, text: '第一答' }),
        item({ id: 'a2', index: 3, text: '第二答', turnUsage: turnUsage() }),
      ],
    })
    render(<AgentWindow />)
    // 两条都在，但只有最后一条挂了这个动作
    expect(screen.getAllByRole('button', { name: '重新生成' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '重新生成' }))
    expect(regenerate).toHaveBeenCalled()
  })

  it('轮末动作行照 DSH：复制 / 重新生成 / 分支置灰 / 用量弹窗 / 时间', () => {
    const now = Date.now()
    useAgentStore.setState({
      items: [
        item({ id: 'a1', index: 1, text: '这是回答', timestamp: now, turnUsage: turnUsage() }),
      ],
    })
    render(<AgentWindow />)

    expect(screen.getByRole('button', { name: '复制' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重新生成' })).toBeInTheDocument()
    const branch = screen.getByRole('button', { name: '分支' })
    expect(branch).toHaveAttribute('aria-disabled', 'true')
    expect(branch).toHaveAttribute('data-tooltip', '分支暂未支持')
    // 时间在动作行末尾
    expect(document.querySelector('.ai-msg__actions .ai-msg__time')).not.toBeNull()

    // 用量药丸：点开是 DSH 同款明细
    fireEvent.click(screen.getByRole('button', { name: '用量 1.1K tok' }))
    const dialog = screen.getByRole('dialog', { name: '本轮用量' })
    expect(within(dialog).getByText('模型')).toBeInTheDocument()
    expect(within(dialog).getByText('deepseek-v4.1-flash')).toBeInTheDocument()
    expect(within(dialog).getByText('缓存命中')).toBeInTheDocument()
    expect(within(dialog).getByText('90%')).toBeInTheDocument()
    expect(within(dialog).getByText('1,050 tok')).toBeInTheDocument()
    expect(within(dialog).getByText('100 tok')).toBeInTheDocument()
    expect(within(dialog).getByText('900 tok')).toBeInTheDocument()
    // 缓存写入是 0：整行省略，不显示 0
    expect(within(dialog).queryByText('缓存写入')).toBeNull()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '本轮用量' })).toBeNull()
  })

  it('生成中：同一枚主按钮变成停止（不再多出第二枚）', () => {
    useAgentStore.setState({ streaming: true, items: [item({ streaming: true })] })
    render(<AgentWindow />)
    // 它还是那枚 `.agent__send`，只是图标/语义换成停止，并换成红底
    const stopBtn = screen.getByRole('button', { name: '停止' })
    expect(stopBtn).toHaveClass('agent__send')
    expect(stopBtn).toHaveClass('agent__send--stop')
    expect(document.querySelectorAll('.agent__send')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: '插话' })).toBeNull()
    fireEvent.click(stopBtn)
    expect(stop).toHaveBeenCalled()
  })

  it('生成中但输入了字：主按钮变成排队发送，消息排队而不是停止', () => {
    useAgentStore.setState({ streaming: true, items: [item({ streaming: true })] })
    render(<AgentWindow />)
    expect(screen.getByRole('button', { name: '停止' })).toBeInTheDocument()

    fireEvent.change(screen.getByRole('textbox', { name: '给助手发消息' }), {
      target: { value: '排个队' },
    })
    expect(screen.queryByRole('button', { name: '停止' })).toBeNull()
    const queue = screen.getByRole('button', { name: '排队发送' })
    expect(queue).toHaveAttribute('data-tooltip', '生成中，发送会排队')
    fireEvent.click(queue)
    expect(send).toHaveBeenCalledWith('排个队')
  })

  it('排队 dock：一行一条，行尾是 编辑 / 删除 / 插话（照 DSH，不再"送回输入框"）', () => {
    useAgentStore.setState({
      streaming: true,
      queued: [{ text: '排队的一条', images: [] }],
      items: [item({ streaming: true })],
    })
    render(<AgentWindow />)

    expect(screen.getByText('排队的一条')).toBeInTheDocument()
    // 有队列时 placeholder 换成插话手势的说明（照 DSH）
    expect(screen.getByPlaceholderText('Cmd/Ctrl+Enter 插话发送全部排队消息')).toBeInTheDocument()

    // 编辑是**行内改**（DSH 的 InlineEditor），不是把文字撤回输入框。
    fireEvent.click(screen.getByRole('button', { name: '编辑排队消息' }))
    const editor = screen.getByRole('textbox', { name: '编辑排队消息' })
    expect(editor).toHaveValue('排队的一条')
    fireEvent.change(editor, { target: { value: '改成这个' } })
    fireEvent.keyDown(editor, { key: 'Enter' })
    expect(editQueued).toHaveBeenCalledWith(0, '改成这个')
    // 输入框里没有多出这段文字（它不是"送回输入框"）。
    expect(screen.getByRole('textbox', { name: '给助手发消息' })).toHaveValue('')

    fireEvent.click(screen.getByRole('button', { name: '删除排队消息' }))
    expect(removeQueued).toHaveBeenCalledWith(0)

    fireEvent.click(screen.getByRole('button', { name: '插话发送' }))
    expect(steerQueued).toHaveBeenCalledWith(0)
  })

  it('编辑排队消息：Esc 取消，不提交；空文字时保存键禁用', () => {
    useAgentStore.setState({
      streaming: true,
      queued: [{ text: '排队的一条', images: [] }],
      items: [item({ streaming: true })],
    })
    render(<AgentWindow />)

    fireEvent.click(screen.getByRole('button', { name: '编辑排队消息' }))
    const editor = screen.getByRole('textbox', { name: '编辑排队消息' })
    fireEvent.change(editor, { target: { value: '   ' } })
    expect(screen.getByRole('button', { name: '保存排队消息' })).toBeDisabled()

    fireEvent.keyDown(editor, { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: '编辑排队消息' })).toBeNull()
    expect(editQueued).not.toHaveBeenCalled()
  })

  it('多条排队：默认**收起**（照 DSH），点计数头展开；行首图标只在单条出现', () => {
    useAgentStore.setState({
      streaming: true,
      queued: [
        { text: '排队一', images: [] },
        { text: '排队二', images: [] },
      ],
      items: [item({ streaming: true })],
    })
    render(<AgentWindow />)

    // 头：N 条排队消息（照 DSH 的计数头）；默认收起，行不挂载。
    const header = screen.getByRole('button', { name: /2 条排队消息/ })
    expect(header).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('排队一')).toBeNull()

    fireEvent.click(header)
    expect(header).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('排队一')).toBeInTheDocument()
    expect(screen.getByText('排队二')).toBeInTheDocument()
    expect(document.querySelectorAll('.agent__queue-row')).toHaveLength(2)
    // 多条时行首不再逐个画队列图标（图标已经在头上）
    expect(document.querySelectorAll('.agent__queue-lead')).toHaveLength(1)

    // 再点：折起来，头还在
    fireEvent.click(header)
    expect(header).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('排队一')).toBeNull()
    expect(screen.getByRole('button', { name: /2 条排队消息/ })).toBeInTheDocument()
  })

  it('单条排队：没有计数头，行首带队列图标', () => {
    useAgentStore.setState({
      streaming: true,
      queued: [{ text: '排队的一条', images: [] }],
      items: [item({ streaming: true })],
    })
    render(<AgentWindow />)

    expect(screen.queryByRole('button', { name: /条排队消息/ })).toBeNull()
    expect(document.querySelectorAll('.agent__queue-lead')).toHaveLength(1)
  })

  it('排队项带图片：行首画缩略图；图片行不给编辑（DSH：包含非文本内容）', () => {
    useAgentStore.setState({
      streaming: true,
      queued: [{ text: '', images: [{ data: 'AA', mimeType: 'image/png' }] }],
      items: [item({ streaming: true })],
    })
    render(<AgentWindow />)

    const thumb = document.querySelector('.agent__queue-thumb') as HTMLImageElement
    expect(thumb).not.toBeNull()
    expect(thumb.getAttribute('src')).toBe('data:image/png;base64,AA')
    expect(document.querySelectorAll('.agent__queue-row')).toHaveLength(1)

    // 带图片的行不能行内编辑（改文字会丢附件）——跟 DSH 的 `queue.edit.unsupported` 一致。
    expect(screen.getByRole('button', { name: '编辑排队消息' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: '删除排队消息' }))
    expect(removeQueued).toHaveBeenCalledWith(0)
  })

  it('长会话按**消息数**分页：默认一页至少 50 条 / 2 轮，可手动加载更早（照 DSH paginate）', () => {
    // 40 轮 × 2 条 = 80 条。尾页切在轮 14 的用户消息（下标 28）：
    // 它上面有 51 条，满足"≥50 条且 ≥2 轮"。
    const items = Array.from({ length: 40 }).flatMap((_, t) => [
      item({ id: `u${t}`, index: t * 2, role: 'user', text: `问 ${t}` }),
      item({ id: `a${t}`, index: t * 2 + 1, text: `答 ${t}` }),
    ])
    useAgentStore.setState({ items })
    render(<AgentWindow />)

    expect(document.querySelectorAll('.ai-msg')).toHaveLength(52)
    expect(screen.queryByText('问 0')).toBeNull()
    expect(screen.getByText('问 14')).toBeInTheDocument()

    // 点一次：把剩下的 28 条一起挂上（它们不足一页的下限，所以直接到头）。
    fireEvent.click(screen.getByRole('button', { name: '加载更早' }))
    expect(document.querySelectorAll('.ai-msg')).toHaveLength(80)
    expect(screen.getByText('问 0')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '加载更早' })).toBeNull()
  })

  it('极长的一轮也受单页 500 条上限约束（切在轮中间，不是整轮塞进来）', () => {
    const items = [
      item({ id: 'u0', index: 0, role: 'user', text: '跑 900 步' }),
      ...Array.from({ length: 900 }, (_, i) => item({ id: `a${i + 1}`, index: i + 1 })),
    ]
    useAgentStore.setState({ items })
    render(<AgentWindow />)

    expect(document.querySelectorAll('.ai-msg')).toHaveLength(500)
    expect(screen.getByRole('button', { name: '加载更早' })).toBeInTheDocument()
  })

  it('往上滚**不会**自动补历史：只有点「加载更早」才补（照 DSH）', () => {
    const items = Array.from({ length: 40 }).flatMap((_, t) => [
      item({ id: `u${t}`, index: t * 2, role: 'user', text: `问 ${t}` }),
      item({ id: `a${t}`, index: t * 2 + 1, text: `答 ${t}` }),
    ])
    useAgentStore.setState({ items })
    render(<AgentWindow />)

    const body = document.querySelector('.agent__body') as HTMLElement
    Object.defineProperty(body, 'scrollTop', { configurable: true, writable: true, value: 0 })
    Object.defineProperty(body, 'clientHeight', { configurable: true, value: 600 })
    Object.defineProperty(body, 'scrollHeight', { configurable: true, value: 5000 })

    const before = document.querySelectorAll('.ai-msg').length
    fireEvent.scroll(body)
    expect(document.querySelectorAll('.ai-msg')).toHaveLength(before)

    // 但"加载更早"一直在（它就是那只手）。
    fireEvent.click(screen.getByRole('button', { name: '加载更早' }))
    expect(document.querySelectorAll('.ai-msg')).toHaveLength(80)
  })

  it('离开底部才出现「回到底部」，点它回到底并重新跟随', () => {
    useAgentStore.setState({
      items: [
        item({ id: 'u0', index: 0, role: 'user', text: '问' }),
        item({ id: 'a1', index: 1, text: '答' }),
      ],
    })
    render(<AgentWindow />)

    const body = document.querySelector('.agent__body') as HTMLElement
    Object.defineProperty(body, 'scrollTop', { configurable: true, writable: true, value: 0 })
    Object.defineProperty(body, 'clientHeight', { configurable: true, value: 600 })
    Object.defineProperty(body, 'scrollHeight', { configurable: true, value: 5000 })
    const scrollTo = vi.fn()
    body.scrollTo = scrollTo

    expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull()
    fireEvent.scroll(body)
    const button = screen.getByRole('button', { name: '回到底部' })

    fireEvent.click(button)
    expect(scrollTo).toHaveBeenCalledWith({ top: 5000, behavior: 'smooth' })
    // 跟随态回来了：按钮自己退场。
    expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull()
  })

  it('轮次轨道：没挂进正文的老轮次刻度更短，提示语是「加载并跳到」', () => {
    const items = Array.from({ length: 40 }).flatMap((_, t) => [
      item({ id: `u${t}`, index: t * 2, role: 'user', text: `问 ${t}` }),
      item({ id: `a${t}`, index: t * 2 + 1, text: `答 ${t}` }),
    ])
    useAgentStore.setState({ items })
    render(<AgentWindow />)

    const nav = screen.getByRole('navigation', { name: '轮次导航' })
    const marks = within(nav).getAllByRole('button')
    expect(marks).toHaveLength(40)

    // 前 14 轮（下标 < 28）还没挂进正文。
    const unloaded = nav.querySelectorAll('[data-unloaded]')
    expect(unloaded).toHaveLength(14)
    expect(unloaded[0]).toHaveClass('ai-turn-rail__mark--unloaded')
    expect(marks[0]).toHaveAttribute('aria-label', '加载并跳到第 1 轮')
    expect(marks[14]).toHaveAttribute('aria-label', '跳到第 15 轮')
  })

  it('打字不重渲染历史消息（Message 已 memo，长会话才不卡）', async () => {
    const { formatMessageClock } = await import('../../lib/ai/sessionDisplay')
    const spy = vi.mocked(formatMessageClock)

    useAgentStore.setState({
      items: [
        item({ id: 'u1', index: 0, role: 'user', text: '问一句', timestamp: 1_700_000_000_000 }),
        item({
          id: 'a1',
          index: 1,
          text: '答一句',
          timestamp: 1_700_000_001_000,
          turnUsage: turnUsage(),
        }),
      ],
    })
    render(<AgentWindow />)
    const before = spy.mock.calls.length
    expect(before).toBeGreaterThan(0)

    const box = screen.getByRole('textbox', { name: '给助手发消息' })
    fireEvent.change(box, { target: { value: '打' } })
    fireEvent.change(box, { target: { value: '打字' } })
    fireEvent.change(box, { target: { value: '打字很' } })

    // 一个字符都不该把两条历史消息重画一遍
    expect(spy.mock.calls.length).toBe(before)
  })

  it('Cmd/Ctrl+Enter：把排队消息全部改成插话', () => {
    useAgentStore.setState({
      streaming: true,
      queued: [{ text: '排队一', images: [] }],
      items: [item({ streaming: true })],
    })
    render(<AgentWindow />)
    fireEvent.keyDown(screen.getByRole('textbox', { name: '给助手发消息' }), {
      key: 'Enter',
      metaKey: true,
    })
    expect(steerQueued).toHaveBeenCalled()
  })

  it('生成中仍可插话：Enter 走 send（store 按 streaming 分流到 steer）', () => {
    useAgentStore.setState({ streaming: true, items: [item({ streaming: true })] })
    render(<AgentWindow />)
    const box = screen.getByRole('textbox')
    fireEvent.change(box, { target: { value: '换个方向' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(send).toHaveBeenCalledWith('换个方向')
  })

  it('排队中的消息**如实**显示在 dock 里（不先画进对话流）', () => {
    useAgentStore.setState({
      streaming: true,
      queued: [{ text: '换个方向', images: [] }],
      items: [],
    })
    render(<AgentWindow />)
    expect(screen.getByText('换个方向')).toBeInTheDocument()
    // 还没被注入，对话流里不该有它
    expect(useAgentStore.getState().items).toHaveLength(0)
  })

  it('轮末用量药丸 → 弹窗：总量 / 真实模型 / 缓存命中 / 四个桶', () => {
    useAgentStore.setState({
      items: [
        item({
          text: '答',
          turnUsage: {
            calls: 2,
            input: 347,
            output: 40,
            cacheRead: 512,
            cacheWrite: 0,
            totalTokens: 387,
            cost: 0,
            models: ['deepseek-v4-1-flash-260910'],
            durationMs: 1200,
          },
        }),
      ],
    })
    render(<AgentWindow />)
    fireEvent.click(screen.getByRole('button', { name: '用量 387 tok' }))
    const dialog = screen.getByRole('dialog', { name: '本轮用量' })
    // 实际服务的模型（端点回的上游真名）
    expect(within(dialog).getByText('deepseek-v4-1-flash-260910')).toBeInTheDocument()
    // 512 / (347 + 512) = 59.6%
    expect(within(dialog).getByText('59.6%')).toBeInTheDocument()
    expect(within(dialog).getByText('347 tok')).toBeInTheDocument()
    expect(within(dialog).getByText('512 tok')).toBeInTheDocument()
    expect(within(dialog).getByText('40 tok')).toBeInTheDocument()
  })

  it('没有 turnUsage 的消息不画动作行（不是轮末，不编数字）', () => {
    useAgentStore.setState({ items: [item({ text: '答' })] })
    render(<AgentWindow />)
    expect(document.querySelector('.ai-msg__actions')).toBeNull()
  })

  it('运行权限：只读 / 计划 / 需批准 / 完全权限；带图标、无解释文案', () => {
    render(<AgentWindow />)
    // 触发器常态带当前档位的图标（默认需批准 = user-check）
    const trigger = screen.getByRole('button', { name: '运行权限' })
    expect(trigger.querySelector('.lucide-user-check')).not.toBeNull()
    expect(trigger).toHaveTextContent('需批准')

    fireEvent.click(trigger)
    // 短菜单：宽度跟内容走，不被 268px 下限撑宽
    expect(screen.getByRole('menu', { name: '运行权限' })).toHaveClass(
      'agent__picker-menu--compact',
    )
    const options = screen.getAllByRole('menuitemradio')
    expect(options.map((o) => o.textContent)).toEqual(['只读', '计划', '需批准', '完全权限'])
    // 解释文案不再出现（用户 2026-10-20："后面的解释 wording 不要了"）
    expect(screen.queryByText('不改任何东西')).toBeNull()
    expect(screen.queryByText('每次改动先问你')).toBeNull()
    expect(screen.queryByText('直接改，不再打断')).toBeNull()

    // 前面各带一枚图标；完全权限的 shield-check 是红的
    expect(options[0].querySelector('.lucide-view')).not.toBeNull()
    expect(options[1].querySelector('.lucide-circle-dashed')).not.toBeNull()
    expect(options[2].querySelector('.lucide-user-check')).not.toBeNull()
    const shield = options[3].querySelector('.lucide-shield-check')
    expect(shield).not.toBeNull()
    expect(shield).toHaveClass('agent__mode-icon--danger')

    fireEvent.click(screen.getByRole('menuitemradio', { name: '只读' }))
    expect(setMode).toHaveBeenCalledWith('readonly')
  })

  /* 「先出方案」已并入「需批准」档（2026-10-19）：逐次批准本身就是
     "先说清要干什么、你点头才做"，而且给的是**具体改动**而不是一段方案散文。
     所以那枚「按此方案执行」连同 plan 模式一起退场。 */

  it('provider 失败的那条消息就地说明，不伪装成正常回答', () => {
    useAgentStore.setState({ items: [item({ error: '模型返回错误' })] })
    render(<AgentWindow />)
    // 常态只写一句人话……
    const el = screen.getByText('这一轮没跑成')
    // ……原始报文不丢，收进 tooltip（排障时才看）
    expect(el).toHaveAttribute('data-tooltip', '模型返回错误')
  })

  it('端点的原始报文不摊在界面上：401 收成"端点鉴权失败"，原文进 tooltip', () => {
    const raw =
      'internal error: GET http://x/v1/models -> 401 Unauthorized: {"error":{"message":"Invalid or expired API key"}}'
    useAgentStore.setState({
      items: [item({ error: raw })],
    })
    render(<AgentWindow />)

    const el = screen.getByText('端点鉴权失败')
    expect(el).toHaveAttribute('data-tooltip', raw)
    // 界面里没有那一长串 JSON
    expect(screen.queryByText(/Invalid or expired API key/)).toBeNull()
  })
})

describe('窄栏的轮次导航（用户 2026-11-11）', () => {
  it('正文窄于 900 时把轮次交给顶栏那枚按钮；点开是每轮的提问', async () => {
    // jsdom 没有布局：把 clientWidth 钉成 360，`useColumnWidth` 就会判定"轨道收起"。
    const width = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth')
    Object.defineProperty(Element.prototype, 'clientWidth', { configurable: true, value: 360 })
    try {
      useAgentStore.setState({
        items: [
          item({ id: 'u-0', index: 0, role: 'user', text: '这个数据集有哪些字段？' }),
          item({ id: 'a-1', index: 1, text: '有 3 个字段。' }),
          item({ id: 'u-2', index: 2, role: 'user', text: '按城市汇总一下' }),
          item({ id: 'a-3', index: 3, text: '已经按城市汇总。' }),
        ],
      })
      render(
        <>
          <AgentWindow />
          <TurnMenuButton />
        </>,
      )

      // 轨道确实没画（窄栏），顶栏那枚按钮顶上来。
      expect(screen.queryByRole('navigation', { name: '轮次导航' })).toBeNull()
      const trigger = await screen.findByRole('button', { name: '会话导航' })
      fireEvent.click(trigger)
      const rows = within(screen.getByRole('menu', { name: '会话导航' })).getAllByRole('menuitem')
      expect(rows.map((row) => row.textContent)).toEqual([
        '这个数据集有哪些字段？',
        '按城市汇总一下',
      ])
      // 读数（jsdom 没有滚动高度 → 贴底 → 认最后一轮）也标到了行上：只有一行带 aria-current。
      expect(rows.filter((row) => row.getAttribute('aria-current') === 'true')).toHaveLength(1)
    } finally {
      if (width) Object.defineProperty(Element.prototype, 'clientWidth', width)
      else Reflect.deleteProperty(Element.prototype, 'clientWidth')
      act(() => resetTurnNav())
    }
  })
})
