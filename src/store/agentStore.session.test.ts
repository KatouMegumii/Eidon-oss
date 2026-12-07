import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * 用 `vi.hoisted` 造一个假 Agent：store 只通过 `state` + `subscribe` 读它，
 * 所以这里能精确控制"agent 报了什么"，而不用真的跑一次模型。
 */
const h = vi.hoisted(() => {
  const listeners: Array<(e: unknown) => void> = []
  const calls = {
    prompt: 0,
    abort: 0,
    reset: 0,
    continue: 0,
    promptArgs: [] as unknown[],
    steered: [] as unknown[],
    followedUp: [] as unknown[],
  }
  const queue: unknown[] = []
  const state: Record<string, unknown> = {
    messages: [],
    streamingMessage: undefined,
    isStreaming: false,
  }
  const agentOptions: { current: Record<string, unknown> | null } = { current: null }
  /** pi 的 activeRun 信号：只有"还在收尾"时才非空（见 store 的 `piBusy`）。 */
  const busySignal: { current: AbortSignal | undefined } = { current: undefined }
  return {
    busySignal,
    listeners,
    calls,
    queue,
    state,
    agentOptions,
    agent: {
      state,
      get signal() {
        return busySignal.current
      },
      subscribe(cb: (e: unknown) => void) {
        listeners.push(cb)
        return () => {}
      },
      async prompt(input: unknown, images: unknown) {
        calls.prompt += 1
        calls.promptArgs.push([input, images])
        // 真实 agent 在 prompt 里同步把 isStreaming 立起来
        state.isStreaming = true
        state.messages = [
          ...(state.messages as unknown[]),
          typeof input === 'string' ? { role: 'user', content: input, timestamp: 1 } : input,
        ]
      },
      steer(message: unknown) {
        calls.steered.push(message)
        queue.push(message)
      },
      followUp(message: unknown) {
        calls.followedUp.push(message)
        queue.push(message)
      },
      clearFollowUpQueue() {
        queue.length = 0
      },
      peekQueuedMessages() {
        return [...queue]
      },
      async continue() {
        calls.continue += 1
        state.isStreaming = true
      },
      abort() {
        calls.abort += 1
        state.isStreaming = false
      },
      reset() {
        calls.reset += 1
        state.messages = []
        state.streamingMessage = undefined
        state.isStreaming = false
      },
    },
    emit(e: unknown) {
      for (const l of listeners) l(e)
    },
  }
})

vi.mock('../lib/ai/agent', () => ({
  createAgent: (opts: Record<string, unknown>) => {
    h.agentOptions.current = opts
    return h.agent
  },
  // store 每次 send 都会按当前选择重建 model（切模型 / 切思考强度都要生效）
  internalModel: (id: string, opts: Record<string, unknown> = {}) => ({ id, ...opts }),
}))

const sessionApi = vi.hoisted(() => ({
  list: vi.fn(),
  load: vi.fn(),
  save: vi.fn(),
  updateSettings: vi.fn(),
  rename: vi.fn(),
  remove: vi.fn(),
  fork: vi.fn(),
}))

const runApi = vi.hoisted(() => ({ record: vi.fn(), list: vi.fn() }))

const endpointApi = vi.hoisted(() => ({
  list: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  models: vi.fn(),
}))

vi.mock('../lib/agentSessionApi', () => ({
  agentRunApi: runApi,
  agentSessionApi: sessionApi,
  // store 用它在发送第一条消息时生成新 id
  newSessionId: () => 'agent-test-000000',
}))
vi.mock('../lib/aiEndpointApi', async () => {
  const actual =
    await vi.importActual<typeof import('../lib/aiEndpointApi')>('../lib/aiEndpointApi')
  return { ...actual, aiEndpointApi: endpointApi }
})

import { useAgentStore, deriveSessionTitle } from './agentStore'

beforeEach(() => {
  // 注意：**不能**清 `h.listeners` —— store 里的 agent 是模块级缓存，只创建一次、
  // 只订阅一次；清掉之后后面的用例 emit 就没人接了。
  h.calls.prompt = 0
  h.calls.abort = 0
  h.calls.reset = 0
  h.calls.continue = 0
  h.calls.promptArgs = []
  h.calls.steered = []
  h.calls.followedUp = []
  h.queue.length = 0
  h.state.messages = []
  h.state.streamingMessage = undefined
  h.state.isStreaming = false
  h.busySignal.current = undefined
  vi.clearAllMocks()
  sessionApi.list.mockResolvedValue([])
  sessionApi.save.mockImplementation(
    async (req: {
      session_id: string
      title: string
      messages: unknown[]
      run?: { status: string }
    }) => ({
      id: req.session_id,
      title: req.title,
      created_at: 1,
      updated_at: 1,
      message_count: req.messages.length,
      status: req.run?.status ?? 'done',
      last_run_at: 1,
      last_duration_ms: null,
      last_tokens: null,
    }),
  )
  sessionApi.load.mockResolvedValue(null)
  sessionApi.updateSettings.mockResolvedValue(true)
  sessionApi.remove.mockResolvedValue(true)
  runApi.record.mockResolvedValue(1)
  runApi.list.mockResolvedValue([])
  // 默认有一个 Anthropic 端点（模型列表按端点取，没有端点就没有模型）
  endpointApi.list.mockResolvedValue([
    {
      id: 'default',
      label: '默认',
      base_url: 'http://x',
      protocol: 'anthropic',
      default_model: null,
      secret_account: 'a',
      created_at: 0,
      last_used_at: null,
      has_token: true,
    },
  ])
  endpointApi.models.mockResolvedValue([
    { id: 'm1', name: '模型一' },
    { id: 'm2', name: '模型二' },
  ])
  sessionApi.rename.mockResolvedValue(true)
  useAgentStore.setState({
    items: [],
    endpoints: [],
    endpointId: 'default',
    models: [],
    model: '',
    modelsLoading: false,
    attachments: [],
    streaming: false,
    sessionLoading: false,
    sessionId: null,
    sessionProjectId: null,
    sessionTitle: '新对话',
    sessions: [],
    initialized: false,
    pendingApproval: null,
    queued: [],
    mode: 'approve',
  })
})

/**
 * 从 `agentStore.test.ts` 拆出（2026-10-23，E 批次）：标题推导 / 中断引导 / 模型设置 /
 * 自主档位 / 运行状态 / 运行记录 / 多端点。共享同一段 hoisted mock 前置，避免单文件
 * 超过 1000 行后继续加用例没人敢动。
 */
describe('deriveSessionTitle', () => {
  it('取第一条用户消息的前若干字，压平空白', () => {
    expect(deriveSessionTitle('  订单   表里有哪些字段？ ')).toBe('订单 表里有哪些字段？')
    expect(deriveSessionTitle('')).toBe('新对话')
    expect(deriveSessionTitle('   ')).toBe('新对话')
  })

  it('太长就截断（标题不该是一条完整提问）', () => {
    const long = '一'.repeat(100)
    const title = deriveSessionTitle(long)
    expect(title.length).toBeLessThanOrEqual(25)
    expect(title.endsWith('…')).toBe(true)
  })
})

describe('agentStore —— 中断与引导（⑤）', () => {
  it('生成中再发 = **排队**（pi 的 followUp 队列，本轮结束后作为下一轮）', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('第一问')
    // 这一轮还在跑（假 agent 的 prompt 会把 isStreaming 立起来）
    expect(useAgentStore.getState().streaming).toBe(true)

    await useAgentStore.getState().send('换个方向')

    expect(h.calls.followedUp).toHaveLength(1)
    expect(h.calls.followedUp[0]).toMatchObject({ role: 'user', content: '换个方向' })
    expect(h.calls.steered).toHaveLength(0)
    // 没有再起一轮 prompt
    expect(h.calls.prompt).toBe(1)
  })

  it('排队中的消息**如实**显示，不先画进对话流', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('第一问')
    await useAgentStore.getState().send('换个方向')

    expect(useAgentStore.getState().queued.map(({ text, images }) => ({ text, images }))).toEqual([
      { text: '换个方向', images: [] },
    ])
    // 它还没被注入，所以对话里不该出现
    expect(useAgentStore.getState().items.map((i) => i.text)).not.toContain('换个方向')
  })

  it('多条排队：界面拿到的是**全部**排队消息（不是只看得到队首）', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('第一问')
    await useAgentStore.getState().send('排队一')
    await useAgentStore.getState().send('排队二')
    await useAgentStore.getState().send('排队三')

    // 这是 2026-10-20 的根因：以前读 `peekQueuedMessages()`，pi 默认
    // `one-at-a-time` 只回队首一条 —— dock 永远只有一行。
    expect(useAgentStore.getState().queued.map((q) => q.text)).toEqual([
      '排队一',
      '排队二',
      '排队三',
    ])
  })

  it('排队**一条一轮**：队首出队后只少这一条，其余仍在 dock 里', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('第一问')
    await useAgentStore.getState().send('排队一')
    await useAgentStore.getState().send('排队二')
    await useAgentStore.getState().send('排队三')

    // 模拟 pi 在 one-at-a-time 下取走队首（peek 只剩后两条），再触发一次 flush。
    h.queue.shift()
    h.emit({ type: 'agent_end' })

    expect(useAgentStore.getState().queued.map((q) => q.text)).toEqual(['排队二', '排队三'])
  })

  it('插话的那条**离开队列**，其余照常排队；再 flush 也不会被带回来', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('第一问')
    await useAgentStore.getState().send('排队一')
    await useAgentStore.getState().send('排队二')

    useAgentStore.getState().steerQueued(0)
    expect(useAgentStore.getState().queued.map((q) => q.text)).toEqual(['排队二'])

    // 再排一条会触发一次 flush/对账：插话那条已经进当前这一轮，不该回到 dock。
    await useAgentStore.getState().send('排队三')
    expect(useAgentStore.getState().queued.map((q) => q.text)).toEqual(['排队二', '排队三'])
  })

  /**
   * 2026-11-18 用户报：「插话之后怎么会显示"本轮运行失败 / 这一轮没跑成"」。
   *
   * 真因不是插话：pi 发完 `agent_end` 还会收尾一小段，这段时间 `state.isStreaming`
   * 已经是 false、但 `prompt()` 仍会抛 "Agent is already processing"。旧代码看
   * `streaming` 决定分流，于是消息被送进 `prompt()` 撞在墙上，界面再把这句话
   * 当成"这一轮失败了"。现在：只要 pi 还有 activeRun（`agent.signal` 在），
   * 就当"排队"，绝不报失败。
   */
  it('pi 还在收尾（界面已停）时，send 走排队而不是撞 prompt 报失败', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('第一问')
    const promptsBefore = h.calls.prompt

    // 收尾窗口：流停了，但 activeRun 还在。
    h.state.isStreaming = false
    h.busySignal.current = new AbortController().signal
    await useAgentStore.getState().send('插话之后又发的一条')

    expect(h.calls.prompt).toBe(promptsBefore)
    expect(h.calls.followedUp[h.calls.followedUp.length - 1]).toBeTruthy()
    expect(useAgentStore.getState().queued.map((q) => q.text)).toContain('插话之后又发的一条')
    expect(useAgentStore.getState().error).toBeNull()
  })

  it('删除排队消息：只撤掉那一条，其余保持原顺序', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('第一问')
    await useAgentStore.getState().send('排队一')
    await useAgentStore.getState().send('排队二')
    expect(useAgentStore.getState().queued.map((q) => q.text)).toEqual(['排队一', '排队二'])

    useAgentStore.getState().removeQueued(0)
    expect(useAgentStore.getState().queued.map((q) => q.text)).toEqual(['排队二'])
  })

  it('编辑排队消息：只改那一条的文字（行内编辑，不撤回输入框）', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('第一问')
    await useAgentStore.getState().send('排队一')
    await useAgentStore.getState().send('排队二')

    useAgentStore.getState().editQueued(1, '改过的第二条')
    expect(useAgentStore.getState().queued.map((q) => q.text)).toEqual(['排队一', '改过的第二条'])
    // 队列顺序与条数不变（不是"删掉再排回去"）
    expect(useAgentStore.getState().queued).toHaveLength(2)
  })

  it('插话：把选中的排队消息改成 steer，只注入那一条', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('第一问')
    await useAgentStore.getState().send('排队一')
    await useAgentStore.getState().send('排队二')

    useAgentStore.getState().steerQueued(0)
    expect(h.calls.steered).toHaveLength(1)
    expect(h.calls.steered[0]).toMatchObject({ role: 'user', content: '排队一' })
  })

  it('新会话会丢掉还没交付的排队消息（流式时 reset 被拒绝也不留）', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('第一问')
    await useAgentStore.getState().send('排队一')
    expect(h.queue).toHaveLength(1)

    useAgentStore.getState().clear()
    expect(useAgentStore.getState().queued).toEqual([])
    expect(h.queue).toHaveLength(0)
  })

  it('生成中再发不会把待发附件带走', async () => {
    useAgentStore.setState({
      model: 'm1',
      attachments: [
        { id: 'a1', name: 'x.png', mediaType: 'image/png', base64: 'AA', previewUrl: 'data:' },
      ],
    })
    await useAgentStore.getState().send('第一问')
    await useAgentStore.getState().send('换个方向')
    expect(useAgentStore.getState().attachments).toEqual([])
  })

  it('重新生成：截到最后一个 user 消息（孤儿工具结果会 provider 报错），再 continue', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('问')
    h.state.isStreaming = false
    useAgentStore.setState({ streaming: false })
    h.state.messages = [
      { role: 'user', content: '问', timestamp: 1 },
      { role: 'assistant', content: [{ type: 'text', text: '答' }], timestamp: 2 },
      {
        role: 'toolResult',
        toolCallId: 't1',
        toolName: 'x',
        content: [],
        isError: false,
        timestamp: 3,
      },
    ]

    await useAgentStore.getState().regenerate()

    expect(h.calls.continue).toBe(1)
    expect((h.state.messages as unknown[]).length).toBe(1)
    expect((h.state.messages as { role: string }[])[0].role).toBe('user')
  })

  it('没有 user 消息时重新生成是空操作（不炸）', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('问')
    h.state.isStreaming = false
    useAgentStore.setState({ streaming: false })
    h.state.messages = [{ role: 'assistant', content: [], timestamp: 1 }]

    await useAgentStore.getState().regenerate()
    expect(h.calls.continue).toBe(0)
  })

  it('编辑只把图片还原成待发附件，历史不动', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('原问题')
    h.state.isStreaming = false
    useAgentStore.setState({ streaming: false })
    h.state.messages = [
      { role: 'user', content: '原问题', timestamp: 1 },
      { role: 'assistant', content: [{ type: 'text', text: '原答案' }], timestamp: 2 },
    ]

    useAgentStore.getState().restoreAttachments([{ data: 'AAA', mimeType: 'image/png' }])

    // 只是还原附件；transcript 没被截断（用户："历史怎么就消失了"）
    expect(h.state.messages).toHaveLength(2)
    const [attachment] = useAgentStore.getState().attachments
    expect(attachment).toMatchObject({
      mediaType: 'image/png',
      base64: 'AAA',
      previewUrl: 'data:image/png;base64,AAA',
    })
  })

  it('编辑后发送：发送那一刻才截断，旧消息被新消息替换', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('原问题')
    h.state.isStreaming = false
    useAgentStore.setState({ streaming: false })
    h.state.messages = [
      { role: 'user', content: '原问题', timestamp: 1 },
      { role: 'assistant', content: [{ type: 'text', text: '原答案' }], timestamp: 2 },
    ]
    h.calls.prompt = 0

    await useAgentStore.getState().send('改过的问题', { replaceFrom: 0 })

    expect(h.calls.prompt).toBe(1)
    const messages = h.state.messages as Array<{ role: string; content: string }>
    expect(messages).toHaveLength(1)
    expect(messages[0].content).toBe('改过的问题')
  })

  it('生成中不允许重新生成（会跟正在跑的那一轮打架）', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('问')
    h.state.messages = [{ role: 'user', content: '问', timestamp: 1 }]
    const promptsBefore = h.calls.prompt

    await useAgentStore.getState().regenerate()

    expect(h.calls.prompt).toBe(promptsBefore)
    expect(h.calls.continue).toBe(0)
  })
})

describe('agentStore —— 模型设置跟着会话走', () => {
  it('保存时把**这段对话**的模型设置一起写进去', async () => {
    useAgentStore.setState({ model: 'm-1', thinkingLevel: 'high' })
    await useAgentStore.getState().send('帮我看看')
    // 落库发生在 `agent_end`（一轮跑完才整份写一次）
    h.emit({ type: 'agent_end', messages: h.state.messages })
    await vi.waitFor(() => expect(sessionApi.save).toHaveBeenCalled())

    const last = sessionApi.save.mock.calls[sessionApi.save.mock.calls.length - 1][0]
    expect(last.model).toBe('m-1')
    expect(last.thinking_level).toBe('high')
  })

  it('切到另一段会话 → 还原**那段**的模型设置（不是沿用当前的）', async () => {
    useAgentStore.setState({ model: 'm-current', thinkingLevel: 'off' })
    sessionApi.load.mockResolvedValue({
      session: {
        id: 'agent-b',
        title: 'B',
        project_id: null,
        created_at: 1,
        updated_at: 1,
        message_count: 0,
        status: 'done',
        last_run_at: null,
        last_duration_ms: null,
        last_tokens: null,
        model: 'm-b',
        thinking_level: 'max',
      },
      messages: [],
    })

    // 上一段开过「完全权限」，切到别的会话必须回到「需批准」。
    useAgentStore.setState({ mode: 'auto' })
    await useAgentStore.getState().switchSession('agent-b')

    expect(useAgentStore.getState().mode).toBe('approve')
    expect(useAgentStore.getState().model).toBe('m-b')
    expect(useAgentStore.getState().thinkingLevel).toBe('max')
  })

  it('改模型 / 改推理等级 → **当场**写进这段会话（不等一轮跑完）', () => {
    useAgentStore.setState({ sessionId: 'agent-a', model: 'm1', thinkingLevel: 'off' })

    useAgentStore.getState().setModel('m2')
    expect(sessionApi.updateSettings).toHaveBeenLastCalledWith({
      session_id: 'agent-a',
      model: 'm2',
      thinking_level: 'off',
    })

    useAgentStore.getState().setThinkingLevel('high')
    expect(sessionApi.updateSettings).toHaveBeenLastCalledWith({
      session_id: 'agent-a',
      model: 'm2',
      thinking_level: 'high',
    })
  })

  it('还没有会话时改设置不写库（第一条消息落库时会带上）', () => {
    useAgentStore.setState({ sessionId: null, model: '' })
    useAgentStore.getState().setModel('m2')
    expect(sessionApi.updateSettings).not.toHaveBeenCalled()
  })

  it('开新会话 → 继承上一段的项目 / 模型 / 思考档（照 DSH 的 agentDefaultModel）', async () => {
    await useAgentStore.getState().loadModels()
    useAgentStore.setState({
      sessionId: 'agent-a',
      sessionProjectId: 'p1',
      model: 'm2',
      thinkingLevel: 'max',
      mode: 'auto',
    })

    useAgentStore.getState().newSession()

    const s = useAgentStore.getState()
    // 会话本身是新的（不接着上一段），但**设置**沿用上一段
    expect(s.sessionId).toBeNull()
    expect(s.sessionProjectId).toBe('p1')
    expect(s.model).toBe('m2')
    expect(s.thinkingLevel).toBe('max')
    // 运行权限例外：不继承，回到最安全的「需批准」。
    expect(s.mode).toBe('approve')
  })

  it('不在会话里（首页 / 别的页面）→ 用最近一次会话的记录', async () => {
    await useAgentStore.getState().loadModels()
    useAgentStore.setState({
      sessionId: null,
      sessionProjectId: null,
      model: 'm1',
      thinkingLevel: 'off',
      sessions: [
        {
          id: 'agent-b',
          title: '最近一次',
          project_id: 'p2',
          model: 'm2',
          thinking_level: 'high',
        } as never,
      ],
    })

    useAgentStore.getState().newSession()

    const s = useAgentStore.getState()
    expect(s.sessionProjectId).toBe('p2')
    expect(s.model).toBe('m2')
    expect(s.thinkingLevel).toBe('high')
  })

  it('继承来的模型已经不在当前列表 → 模型退回第一个，但思考档照旧继承', async () => {
    await useAgentStore.getState().loadModels()
    useAgentStore.setState({
      sessionId: 'agent-a',
      model: 'model-that-is-gone',
      thinkingLevel: 'high',
    })

    useAgentStore.getState().newSession()

    const s = useAgentStore.getState()
    expect(s.model).toBe('m1')
    expect(s.thinkingLevel).toBe('high')
  })

  it('老会话没有记录（null）→ 回到默认，而不是沿用上一段的选择', async () => {
    await useAgentStore.getState().loadModels()
    useAgentStore.setState({ model: 'm2', thinkingLevel: 'max' })
    sessionApi.load.mockResolvedValue({
      session: {
        id: 'agent-old',
        title: '老会话',
        project_id: null,
        created_at: 1,
        updated_at: 1,
        message_count: 0,
        status: 'done',
        last_run_at: null,
        last_duration_ms: null,
        last_tokens: null,
        model: null,
        thinking_level: null,
      },
      messages: [],
    })

    await useAgentStore.getState().switchSession('agent-old')

    expect(useAgentStore.getState().model).toBe('m1')
    expect(useAgentStore.getState().thinkingLevel).toBe('off')
  })
})

describe('agentStore —— 自主档位（⑦）', () => {
  it('只读档：每次发送时**写工具根本不在手里**', async () => {
    useAgentStore.setState({ model: 'm1', mode: 'readonly' })
    await useAgentStore.getState().send('看看有什么问题')

    const tools = h.state.tools as { name: string; permission: string }[]
    expect(tools.map((t) => t.name)).not.toContain('apply_canvas_patch')
    expect(tools.every((t) => t.permission === 'auto')).toBe(true)
  })

  it('需批准档：写工具在手里', async () => {
    useAgentStore.setState({ model: 'm1', mode: 'approve' })
    await useAgentStore.getState().send('加个标题')

    const tools = h.state.tools as { name: string }[]
    expect(tools.map((t) => t.name)).toContain('apply_canvas_patch')
  })

  it('档位每次发送重新落一遍（中途切立即生效）', async () => {
    useAgentStore.setState({ model: 'm1', mode: 'readonly' })
    await useAgentStore.getState().send('一')
    h.state.isStreaming = false
    useAgentStore.setState({ streaming: false, mode: 'approve' })
    await useAgentStore.getState().send('二')

    const tools = h.state.tools as { name: string }[]
    expect(tools.map((t) => t.name)).toContain('apply_canvas_patch')
  })

  /* 「按此方案执行」已随 plan 模式退场（2026-10-19）：
     逐次批准本身就是"先说清要干什么、你点头才做"，而且是**具体改动**，
     比一段方案散文更实。原来那两条用例测的动作已经不存在了。 */
})

describe('agentStore —— 运行状态（首页要用）', () => {
  const lastSaveArg = () =>
    sessionApi.save.mock.calls[sessionApi.save.mock.calls.length - 1][0] as {
      run?: { status: string; duration_ms: number | null; tokens: number | null }
    }

  it('正常跑完 → done，并带上这一轮的耗时与 token', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('问')
    h.state.messages = [
      { role: 'user', content: '问', timestamp: 1 },
      {
        role: 'assistant',
        content: [{ type: 'text', text: '答' }],
        api: 'anthropic-messages',
        provider: 'anthropic',
        model: 'm',
        usage: {
          input: 347,
          output: 40,
          cacheRead: 512,
          cacheWrite: 0,
          totalTokens: 387,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: 'stop',
        durationMs: 1200,
        timestamp: 2,
      },
    ]
    h.emit({ type: 'agent_end', messages: h.state.messages })
    await vi.waitFor(() => expect(sessionApi.save).toHaveBeenCalled())

    expect(lastSaveArg().run).toEqual({ status: 'done', duration_ms: 1200, tokens: 387 })
  })

  it('模型报错 → failed；被用户停掉 → cancelled', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('问')

    h.state.messages = [
      { role: 'user', content: '问', timestamp: 1 },
      { role: 'assistant', content: [], stopReason: 'error', timestamp: 2 },
    ]
    h.emit({ type: 'agent_end', messages: h.state.messages })
    await vi.waitFor(() => expect(lastSaveArg().run?.status).toBe('failed'))

    h.state.messages = [
      { role: 'user', content: '问', timestamp: 1 },
      { role: 'assistant', content: [], stopReason: 'aborted', timestamp: 2 },
    ]
    h.emit({ type: 'agent_end', messages: h.state.messages })
    await vi.waitFor(() => expect(lastSaveArg().run?.status).toBe('cancelled'))
  })

  it('没拿到 usage 就不编数字（耗时/token 给 null）', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('问')
    h.state.messages = [
      { role: 'user', content: '问', timestamp: 1 },
      {
        role: 'assistant',
        content: [{ type: 'text', text: '答' }],
        stopReason: 'stop',
        timestamp: 2,
      },
    ]
    h.emit({ type: 'agent_end', messages: h.state.messages })
    await vi.waitFor(() => expect(sessionApi.save).toHaveBeenCalled())

    expect(lastSaveArg().run).toEqual({ status: 'done', duration_ms: null, tokens: null })
  })
})

describe('agentStore —— 运行记录（拓展）', () => {
  const lastRun = () =>
    runApi.record.mock.calls[runApi.record.mock.calls.length - 1][0] as {
      status: string
      duration_ms: number | null
      tokens: number | null
      model: string | null
      error: string | null
    }

  it('一轮跑完写**一行**运行记录，带上耗时 / token / 真实模型', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('问')
    h.state.messages = [
      { role: 'user', content: '问', timestamp: 1 },
      {
        role: 'assistant',
        content: [{ type: 'text', text: '答' }],
        usage: {
          input: 347,
          output: 40,
          cacheRead: 512,
          cacheWrite: 0,
          totalTokens: 387,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: 'stop',
        durationMs: 1200,
        responseModel: 'deepseek-v4-1-flash-260910',
        timestamp: 2,
      },
    ]
    h.emit({ type: 'agent_end', messages: h.state.messages })

    await vi.waitFor(() => expect(runApi.record).toHaveBeenCalled())
    expect(lastRun()).toMatchObject({
      status: 'done',
      duration_ms: 1200,
      tokens: 387,
      model: 'deepseek-v4-1-flash-260910',
    })
  })

  it('失败的那一轮把原因留下来（排查"为什么这次不对"就靠它）', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('问')
    useAgentStore.setState({ error: '模型调用失败：400' })
    h.state.messages = [
      { role: 'user', content: '问', timestamp: 1 },
      { role: 'assistant', content: [], stopReason: 'error', timestamp: 2 },
    ]
    h.emit({ type: 'agent_end', messages: h.state.messages })

    await vi.waitFor(() => expect(runApi.record).toHaveBeenCalled())
    expect(lastRun().status).toBe('failed')
    expect(lastRun().error).toContain('400')
  })

  it('运行记录**另写一行**，不是 persist 的一部分（一个会被截断改写、一个只追加）', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('问')
    h.state.messages = [
      { role: 'user', content: '问', timestamp: 1 },
      {
        role: 'assistant',
        content: [{ type: 'text', text: '答' }],
        stopReason: 'stop',
        timestamp: 2,
      },
    ]
    h.emit({ type: 'agent_end', messages: h.state.messages })

    await vi.waitFor(() => expect(runApi.record).toHaveBeenCalled())
    // 两个 API 各被调一次，互不代替
    expect(sessionApi.save).toHaveBeenCalled()
    expect(runApi.record).toHaveBeenCalledTimes(1)
  })

  it('记不上也不打断对话（运行记录不是主链路）', async () => {
    runApi.record.mockRejectedValueOnce(new Error('db locked'))
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('问')
    h.state.messages = [
      { role: 'user', content: '问', timestamp: 1 },
      { role: 'assistant', content: [], stopReason: 'stop', timestamp: 2 },
    ]
    h.emit({ type: 'agent_end', messages: h.state.messages })

    await vi.waitFor(() => expect(runApi.record).toHaveBeenCalled())
    // 不该因此给界面挂一个错误
    expect(useAgentStore.getState().error).toBeNull()
  })
})

describe('agentStore —— 多端点（拓展）', () => {
  const endpoint = (id: string, label: string) => ({
    id,
    label,
    base_url: `https://${id}.example.com`,
    protocol: 'anthropic' as const,
    default_model: null,
    secret_account: `ai:endpoint:${id}`,
    created_at: 1,
    last_used_at: null,
    has_token: true,
  })

  it('选中端点没被删时保持选中；被删了就退回第一个（别停在不存在的东西上）', async () => {
    endpointApi.list.mockResolvedValue([endpoint('a', 'A'), endpoint('b', 'B')])
    useAgentStore.setState({ endpointId: 'b' })
    await useAgentStore.getState().loadEndpoints()
    expect(useAgentStore.getState().endpointId).toBe('b')

    endpointApi.list.mockResolvedValue([endpoint('a', 'A')])
    await useAgentStore.getState().loadEndpoints()
    expect(useAgentStore.getState().endpointId).toBe('a')
  })

  it('换端点会清掉模型列表（不同端点提供的模型不一样）', async () => {
    useAgentStore.setState({ models: [{ id: 'old' }] as never, model: 'old' })
    useAgentStore.getState().setEndpoint('local')
    expect(useAgentStore.getState().endpointId).toBe('local')
    expect(useAgentStore.getState().models).toEqual([])
    expect(useAgentStore.getState().model).toBe('')
  })

  it('模型列表**按端点**取', async () => {
    useAgentStore.setState({ endpointId: 'local', endpoints: [endpoint('local', '本地')] })
    await useAgentStore.getState().loadModels()
    expect(endpointApi.models).toHaveBeenCalledWith('local')
  })

  it('拉不到模型列表时退回端点手填的默认模型（本地服务常常没有 /models）', async () => {
    endpointApi.models.mockRejectedValue(new Error('404'))
    useAgentStore.setState({
      endpointId: 'ollama',
      endpoints: [
        { ...endpoint('ollama', 'Ollama'), protocol: 'openai', default_model: 'qwen3:8b' },
      ],
    })
    await useAgentStore.getState().loadModels()
    expect(useAgentStore.getState().models).toEqual([{ id: 'qwen3:8b', name: 'qwen3:8b' }])
    expect(useAgentStore.getState().model).toBe('qwen3:8b')
  })

  it('发送时模型按**当前端点的协议**构造（OpenAI 兼容端点不走 Anthropic 适配器）', async () => {
    useAgentStore.setState({
      model: 'gpt-x',
      endpointId: 'oa',
      endpoints: [{ ...endpoint('oa', 'OpenAI'), protocol: 'openai' }],
    })
    await useAgentStore.getState().send('问')
    expect(h.state.model).toEqual({ id: 'gpt-x', protocol: 'openai' })
  })
})

describe('agentStore —— 启动恢复 vs 新会话（2026-11-06）', () => {
  const oldSession = {
    id: 'agent-old',
    title: '旧会话',
    project_id: 'p1',
    created_at: 1,
    updated_at: 1,
    message_count: 2,
    status: 'done',
    model: 'm1',
    thinking_level: 'off',
    last_run_at: 1,
    last_duration_ms: null,
    last_tokens: null,
  }

  it('init 还在拉列表时用户点了「新会话」→ 不再把上一段恢复回来', async () => {
    // 用户 2026-11-06："点新会话却没反应 / 跳回上一段"。`init()` 拉列表要一次 IPC，
    // 这期间 `clear()` 已经推进了切会话的序号 —— 列表回来时不许再恢复。
    let resolveList: (value: unknown) => void = () => {}
    sessionApi.list.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveList = resolve as (value: unknown) => void
        }),
    )

    const pending = useAgentStore.getState().init()
    useAgentStore.getState().clear()
    resolveList([oldSession])
    await pending

    expect(sessionApi.load).not.toHaveBeenCalled()
    expect(useAgentStore.getState().sessionId).toBeNull()
  })

  it('没有「新会话」打断时，照旧恢复最近一段（跑一半重开还在）', async () => {
    sessionApi.list.mockResolvedValue([oldSession])
    sessionApi.load.mockResolvedValue({
      session: { ...oldSession },
      messages: [],
    })

    await useAgentStore.getState().init()

    expect(sessionApi.load).toHaveBeenCalledWith('agent-old')
  })
})

describe('agentStore —— 从某一轮分叉（用户 2026-11-06）', () => {
  const forkedSession = {
    id: 'agent-fork',
    title: '原始 · 分支',
    project_id: 'p1',
    created_at: 1,
    updated_at: 1,
    message_count: 4,
    status: 'done',
    model: 'm1',
    thinking_level: 'off',
    last_run_at: 1,
    last_duration_ms: 10,
    last_tokens: 20,
    pinned: false,
    archived: false,
  }

  it('只复制到那一轮（下标 + 1），并把新会话放进列表', async () => {
    useAgentStore.setState({ sessionId: 'agent-src', sessionProjectId: 'p1' })
    sessionApi.fork.mockResolvedValue(forkedSession)

    const id = await useAgentStore.getState().branchAt(3)

    // 第 3 条是那一轮的结尾 → 复制前 4 条（含）
    expect(sessionApi.fork).toHaveBeenCalledWith('agent-src', expect.stringMatching(/^agent-/), 4)
    expect(id).toBe('agent-fork')
    expect(useAgentStore.getState().sessions[0]?.id).toBe('agent-fork')
    // 分叉不改当前会话：导航由页面做
    expect(useAgentStore.getState().sessionId).toBe('agent-src')
  })

  it('还没有落库的会话（没有 id）→ 不分叉', async () => {
    useAgentStore.setState({ sessionId: null })
    sessionApi.fork.mockClear()

    expect(await useAgentStore.getState().branchAt(2)).toBeNull()
    expect(sessionApi.fork).not.toHaveBeenCalled()
  })

  it('后端说源会话不在了 → 返回 null，列表不动', async () => {
    useAgentStore.setState({ sessionId: 'agent-src', sessions: [] })
    sessionApi.fork.mockResolvedValue(null)

    expect(await useAgentStore.getState().branchAt(1)).toBeNull()
    expect(useAgentStore.getState().sessions).toEqual([])
  })
})
