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
  return {
    listeners,
    calls,
    queue,
    state,
    agentOptions,
    agent: {
      state,
      subscribe(cb: (e: unknown) => void) {
        listeners.push(cb)
        return () => {}
      },
      async prompt(text: string, images: unknown) {
        calls.prompt += 1
        calls.promptArgs.push([text, images])
        // 真实 agent 在 prompt 里同步把 isStreaming 立起来
        state.isStreaming = true
        state.messages = [
          ...(state.messages as unknown[]),
          { role: 'user', content: text, timestamp: 1 },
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
  newSessionId: () => 'agent-test-000000',
}))
vi.mock('../lib/aiEndpointApi', async () => {
  const actual =
    await vi.importActual<typeof import('../lib/aiEndpointApi')>('../lib/aiEndpointApi')
  return { ...actual, aiEndpointApi: endpointApi }
})

import { useAgentStore } from './agentStore'
import { useAiContextStore } from './aiContextStore'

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
  useAiContextStore.setState({ focused: null })
  useAgentStore.setState({
    items: [],
    endpoints: [],
    endpointId: 'default',
    models: [],
    model: '',
    modelsLoading: false,
    attachments: [],
    refs: [],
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

describe('agentStore', () => {
  it('加载模型列表，并默认选中第一个', async () => {
    await useAgentStore.getState().loadModels()
    const s = useAgentStore.getState()
    expect(s.models.map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(s.model).toBe('m1')
    expect(s.modelsLoading).toBe(false)
  })

  it('没选模型就发送 → 说清原因，且不去打扰后端', async () => {
    await useAgentStore.getState().send('查一下')
    expect(useAgentStore.getState().error).toBe('尚未选择模型（请先在 设置 → 模型 API 配置端点）')
    expect(h.calls.prompt).toBe(0)
  })

  it('发送把正文与图片交给 agent，并清掉待发附件', async () => {
    useAgentStore.setState({
      model: 'm1',
      attachments: [
        { id: 'a1', name: 'x.png', mediaType: 'image/png', base64: 'AAA', previewUrl: 'data:' },
      ],
    })
    await useAgentStore.getState().send('这张图说明了什么？')

    expect(h.calls.prompt).toBe(1)
    const [message] = h.calls.promptArgs[0] as [
      { role: string; content: unknown[]; eidonRefs?: unknown },
      unknown,
    ]
    expect(message.role).toBe('user')
    expect(message.content).toEqual([
      { type: 'text', text: '这张图说明了什么？' },
      { type: 'image', data: 'AAA', mimeType: 'image/png' },
    ])
    expect(message.eidonRefs).toBeUndefined()
    expect(useAgentStore.getState().attachments).toEqual([])
  })

  it('`@` 引用挂在用户消息上、发完清空；数据集带上"用户正在看的那一版"', async () => {
    useAiContextStore.setState({ focused: { datasetId: 'd1', versionId: 'v2' } })
    useAgentStore.setState({
      model: 'm1',
      refs: [
        { kind: 'dataset', id: 'd1', name: '订单数据', versionId: 'v3' },
        { kind: 'page', id: 'pg1', name: '月度看板', projectId: 'p1' },
      ],
    })
    await useAgentStore.getState().send('把 @订单数据 对齐')

    const [message] = h.calls.promptArgs[0] as [{ role: string; eidonRefs: unknown }, unknown]
    expect(message.role).toBe('user')
    expect(message.eidonRefs).toEqual([
      { kind: 'dataset', id: 'd1', name: '订单数据', versionId: 'v2' },
      { kind: 'page', id: 'pg1', name: '月度看板', projectId: 'p1' },
    ])
    expect(useAgentStore.getState().refs).toEqual([])
  })

  it('没有引用时不挂 `eidonRefs`（消息形状与历史一致）', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('你好')
    const [message] = h.calls.promptArgs[0] as [
      { role: string; content: string; eidonRefs?: unknown },
      unknown,
    ]
    expect(message.role).toBe('user')
    expect(message.content).toBe('你好')
    expect(message.eidonRefs).toBeUndefined()
  })

  it('agent 的 transcript 一变，界面就跟着变（单一数据源）', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('问')

    // 模拟模型回了话并结束这一轮
    h.state.messages = [
      { role: 'user', content: '问', timestamp: 1 },
      {
        role: 'assistant',
        content: [{ type: 'text', text: '答' }],
        api: 'anthropic-messages',
        provider: 'anthropic',
        model: 'm1',
        usage: {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: 'stop',
        timestamp: 2,
      },
    ]
    h.state.isStreaming = false
    h.emit({ type: 'agent_end', messages: h.state.messages })

    const items = useAgentStore.getState().items
    expect(items.map((i) => [i.role, i.text])).toEqual([
      ['user', '问'],
      ['assistant', '答'],
    ])
    expect(useAgentStore.getState().streaming).toBe(false)
  })

  it('首 token 等待量到后写回消息：速度 / TTFT 的来源，并随消息落库', async () => {
    // 2026-10-20 状态栏要的 `tok/s`：pi 的 durationMs 含首 token 等待，
    // 所以 store 在**第一个增量**到达时记一笔，写成消息上的 eidonTtftMs。
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('问')

    const startedAt = 1_000
    const reply = {
      role: 'assistant',
      content: [{ type: 'text', text: '答' }],
      api: 'anthropic-messages',
      provider: 'anthropic',
      model: 'm1',
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: 'stop',
      timestamp: startedAt,
      durationMs: 2_000,
    }

    // 第一个增量在请求开始 500ms 后到达
    const now = vi.spyOn(Date, 'now').mockReturnValue(startedAt + 500)
    h.emit({
      type: 'message_update',
      message: reply,
      assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: '答', partial: reply },
    })
    now.mockRestore()

    h.state.messages = [...(h.state.messages as unknown[]), reply]
    h.state.isStreaming = false
    h.emit({ type: 'agent_end', messages: h.state.messages })

    expect((reply as { eidonTtftMs?: number }).eidonTtftMs).toBe(500)
    const items = useAgentStore.getState().items
    const item = items[items.length - 1]
    expect(item?.timing).toEqual({ durationMs: 2_000, ttftMs: 500 })
    // 落库的那份消息也带着它 —— 重开会话还能算速度
    await vi.waitFor(() => expect(sessionApi.save).toHaveBeenCalled())
    const calls = sessionApi.save.mock.calls
    const saved = calls[calls.length - 1]?.[0] as {
      messages: Array<{ eidonTtftMs?: number }>
    }
    expect(saved.messages[saved.messages.length - 1]?.eidonTtftMs).toBe(500)
  })

  it('上下文构成由请求前的回调写进 store（状态栏分项用）', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('问')
    const report = h.agentOptions.current?.onContextComposition as
      | ((c: { systemTokens: number; toolsTokens: number; messageTokens: number }) => void)
      | undefined
    expect(report).toBeTypeOf('function')
    report?.({ systemTokens: 10, toolsTokens: 20, messageTokens: 30 })
    expect(useAgentStore.getState().contextComposition).toEqual({
      systemTokens: 10,
      toolsTokens: 20,
      messageTokens: 30,
    })
  })

  it('模型与思考强度**每次发送**都重新落到 agent 上（不是创建时缓存）', async () => {
    // 注意：internalModel 不再收 reasoning —— 它恒为 true，让 `off` 能发成
    // `thinking:{type:"disabled"}`（端点默认是开思考的）。
    useAgentStore.setState({ model: 'm1', thinkingLevel: 'high' })
    await useAgentStore.getState().send('问')
    expect(h.state.model).toEqual({ id: 'm1', protocol: 'anthropic' })
    expect(h.state.thinkingLevel).toBe('high')

    // 上一轮还"在生成中"，store 会拒绝并发发送 —— 先把它放下来
    h.state.isStreaming = false
    useAgentStore.setState({ model: 'm2', thinkingLevel: 'off', streaming: false })
    await useAgentStore.getState().send('再问')
    expect(h.state.model).toEqual({ id: 'm2', protocol: 'anthropic' })
    expect(h.state.thinkingLevel).toBe('off')
  })

  it('确认通道：会改东西的工具会挂起等用户回答（不是先改再报告）', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('改一下')

    const requestApproval = h.agentOptions.current?.requestApproval as (r: {
      toolName: string
      label: string
      preview: string
    }) => Promise<boolean>
    expect(requestApproval).toBeTypeOf('function')

    const answer = requestApproval({
      toolName: 'apply_canvas_patch',
      label: '修改页面',
      preview: '新增 1',
    })
    // 卡片先立起来
    expect(useAgentStore.getState().pendingApproval).toMatchObject({
      toolName: 'apply_canvas_patch',
      preview: '新增 1',
    })

    useAgentStore.getState().resolveApproval(true)
    await expect(answer).resolves.toBe(true)
    expect(useAgentStore.getState().pendingApproval).toBeNull()
  })

  it('停止时把待确认的那次也放掉（否则工具永远挂在 await 上）', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('改一下')

    const requestApproval = h.agentOptions.current?.requestApproval as (r: {
      toolName: string
      label: string
      preview: string
    }) => Promise<boolean>
    const answer = requestApproval({
      toolName: 'apply_canvas_patch',
      label: '修改页面',
      preview: '',
    })

    useAgentStore.getState().stop()

    await expect(answer).resolves.toBe(false)
    expect(useAgentStore.getState().pendingApproval).toBeNull()
  })

  it('停止就是 abort（关窗不是停止）', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('问')
    useAgentStore.getState().stop()
    expect(h.calls.abort).toBe(1)
  })

  it('清空重置 agent 并清掉界面状态', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('问')
    useAgentStore.setState({ error: 'x' })
    useAgentStore.getState().clear()
    expect(h.calls.reset).toBe(1)
    const s = useAgentStore.getState()
    expect(s.items).toEqual([])
    expect(s.error).toBeNull()
    expect(s.streaming).toBe(false)
    // 「清空」= 开新对话：旧的那段还在库里，只是不再是当前会话
    expect(s.sessionId).toBeNull()
    expect(s.sessionTitle).toBe('新对话')
  })
})

describe('agentStore —— 会话落库', () => {
  it('会话在**第一条消息**时才分配（开窗不说话不该往库里塞空会话）', async () => {
    useAgentStore.setState({ model: 'm1' })
    expect(useAgentStore.getState().sessionId).toBeNull()

    await useAgentStore.getState().send('订单表里有哪些字段？')
    const s = useAgentStore.getState()
    expect(s.sessionId).toMatch(/^agent-[a-z0-9]+-[a-z0-9]+$/)
    expect(s.sessionTitle).toBe('订单表里有哪些字段？')
  })

  it('保存时把上下文分项一起落库（重开才有分项）', async () => {
    useAgentStore.setState({
      model: 'm1',
      contextComposition: { systemTokens: 10, toolsTokens: 20, messageTokens: 30 },
    })
    await useAgentStore.getState().send('问')
    h.state.messages = [
      { role: 'user', content: '问', timestamp: 1 },
      {
        role: 'assistant',
        content: [{ type: 'text', text: '答' }],
        api: 'anthropic-messages',
        provider: 'anthropic',
        model: 'm1',
        usage: {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: 'stop',
        timestamp: 2,
      },
    ]
    h.state.isStreaming = false
    h.emit({ type: 'agent_end', messages: h.state.messages })

    await vi.waitFor(() => expect(sessionApi.save).toHaveBeenCalled())
    const calls = sessionApi.save.mock.calls
    const request = calls[calls.length - 1][0] as {
      context_composition?: { system_tokens: number; tools_tokens: number; message_tokens: number }
    }
    expect(request.context_composition).toEqual({
      system_tokens: 10,
      tools_tokens: 20,
      message_tokens: 30,
    })
  })

  it('一轮跑完把**整份 transcript** 写回去（agent_end 触发）', async () => {
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('问')

    const messages = [
      { role: 'user', content: '问', timestamp: 1 },
      { role: 'assistant', content: [{ type: 'text', text: '答' }], timestamp: 2 },
    ]
    h.state.messages = messages
    h.state.isStreaming = false
    h.emit({ type: 'agent_end', messages })
    // persist 是异步的（void），让它落地
    await vi.waitFor(() => expect(sessionApi.save).toHaveBeenCalled())

    const arg = sessionApi.save.mock.calls[0][0] as {
      session_id: string
      title: string
      messages: unknown[]
    }
    expect(arg.session_id).toBe(useAgentStore.getState().sessionId)
    expect(arg.title).toBe('问')
    expect(arg.messages).toBe(messages)
  })

  it('保存失败只记错误，不打断这一轮（存不上不该白跑）', async () => {
    sessionApi.save.mockRejectedValue(new Error('磁盘满了'))
    useAgentStore.setState({ model: 'm1' })
    await useAgentStore.getState().send('问')
    h.state.messages = [{ role: 'user', content: '问', timestamp: 1 }]
    h.emit({ type: 'agent_end', messages: h.state.messages })

    await vi.waitFor(() => expect(useAgentStore.getState().error).toBe('会话保存失败'))
    // 对话本身没被清掉
    expect(useAgentStore.getState().items).toHaveLength(1)
  })

  it('init 拉列表并恢复最近一次会话（"跑重开还在"）', async () => {
    const restored = [
      { role: 'user', content: '上次问的', timestamp: 1 },
      { role: 'assistant', content: [{ type: 'text', text: '上次答的' }], timestamp: 2 },
    ]
    sessionApi.list.mockResolvedValue([
      {
        id: 'agent-old',
        title: '旧对话',
        created_at: 1,
        updated_at: 9,
        message_count: 2,
        status: 'done',
        last_run_at: 9,
        last_duration_ms: 1200,
        last_tokens: 387,
      },
    ])
    sessionApi.load.mockResolvedValue({
      session: {
        id: 'agent-old',
        title: '旧对话',
        created_at: 1,
        updated_at: 9,
        message_count: 2,
        status: 'done',
        last_run_at: 9,
        last_duration_ms: 1200,
        last_tokens: 387,
      },
      messages: restored,
    })

    await useAgentStore.getState().init()

    const s = useAgentStore.getState()
    expect(s.sessionId).toBe('agent-old')
    expect(s.sessionTitle).toBe('旧对话')
    expect(s.sessions.map((x) => x.id)).toEqual(['agent-old'])
    // transcript 被灌回 agent，界面随之重建
    expect(h.state.messages).toBe(restored)
    expect(s.items.map((i) => i.text)).toEqual(['上次问的', '上次答的'])
  })

  it('init 只做一次（重开窗不重拉、不覆盖当前对话）', async () => {
    await useAgentStore.getState().init()
    await useAgentStore.getState().init()
    expect(sessionApi.list).toHaveBeenCalledTimes(1)
  })

  it('切换到别的会话：reset 后灌回那一份 transcript', async () => {
    sessionApi.load.mockResolvedValue({
      session: {
        id: 'agent-b',
        title: 'B',
        created_at: 1,
        updated_at: 1,
        message_count: 1,
        status: 'done',
        last_run_at: null,
        last_duration_ms: null,
        last_tokens: null,
      },
      messages: [{ role: 'user', content: 'B 的问题', timestamp: 1 }],
    })
    await useAgentStore.getState().switchSession('agent-b')

    expect(h.calls.reset).toBe(1)
    expect(useAgentStore.getState().sessionId).toBe('agent-b')
    expect(useAgentStore.getState().items.map((i) => i.text)).toEqual(['B 的问题'])
  })

  it('切换会话先进入载入态：标题用列表摘要，旧 transcript 立即撤下', async () => {
    let resolveLoad!: (value: unknown) => void
    sessionApi.load.mockReturnValue(
      new Promise((resolve) => {
        resolveLoad = resolve
      }) as never,
    )
    useAgentStore.setState({
      sessionId: 'agent-old',
      sessionTitle: '旧标题',
      items: [{ id: 'old', text: '旧消息' } as never],
      sessions: [{ id: 'agent-b', title: 'B 标题', project_id: 'p1' } as never],
    })

    const pending = useAgentStore.getState().switchSession('agent-b')
    const loading = useAgentStore.getState()
    expect(loading.sessionLoading).toBe(true)
    expect(loading.sessionId).toBe('agent-b')
    // 顶栏别停在上一个会话的标题上
    expect(loading.sessionTitle).toBe('B 标题')
    expect(loading.sessionProjectId).toBe('p1')
    expect(loading.items).toEqual([])

    resolveLoad({
      session: {
        id: 'agent-b',
        title: 'B 标题',
        project_id: 'p1',
        model: null,
        thinking_level: null,
      },
      messages: [],
    })
    await pending
    expect(useAgentStore.getState().sessionLoading).toBe(false)
  })

  it('A → B 连点：A 的慢响应不会把 B 覆盖掉', async () => {
    const resolvers: Record<string, (value: unknown) => void> = {}
    sessionApi.load.mockImplementation(
      ((id: string) =>
        new Promise((resolve) => {
          resolvers[id] = resolve
        })) as never,
    )
    const a = useAgentStore.getState().switchSession('agent-a')
    const b = useAgentStore.getState().switchSession('agent-b')

    resolvers['agent-b']({
      session: { id: 'agent-b', title: 'B', project_id: null, model: null, thinking_level: null },
      messages: [{ role: 'user', content: 'B', timestamp: 1 }],
    })
    await b
    resolvers['agent-a']({
      session: { id: 'agent-a', title: 'A', project_id: null, model: null, thinking_level: null },
      messages: [{ role: 'user', content: 'A', timestamp: 1 }],
    })
    await a

    expect(useAgentStore.getState().sessionId).toBe('agent-b')
    expect(useAgentStore.getState().sessionTitle).toBe('B')
    expect(useAgentStore.getState().items.map((i) => i.text)).toEqual(['B'])
  })

  it('重开会话时上下文分项跟着读回来（不用等下一次请求）', async () => {
    sessionApi.load.mockResolvedValue({
      session: {
        id: 'agent-ctx',
        title: '带分项的对话',
        created_at: 1,
        updated_at: 1,
        message_count: 1,
        status: 'done',
        last_run_at: null,
        last_duration_ms: null,
        last_tokens: null,
        context_composition: {
          system_tokens: 1_400,
          tools_tokens: 7_100,
          message_tokens: 258_000,
        },
      },
      messages: [{ role: 'user', content: '问', timestamp: 1 }],
    })
    await useAgentStore.getState().switchSession('agent-ctx')

    expect(useAgentStore.getState().contextComposition).toEqual({
      systemTokens: 1_400,
      toolsTokens: 7_100,
      messageTokens: 258_000,
    })
  })

  it('会话已经不在了：说清楚并刷新列表，不装作切成功', async () => {
    sessionApi.load.mockResolvedValue(null)
    await useAgentStore.getState().switchSession('agent-gone')
    expect(useAgentStore.getState().error).toBe('这个会话已经不在了')
    expect(sessionApi.list).toHaveBeenCalled()
  })

  it('删掉当前会话 → 回到新对话（界面不能停在一个不存在的会话上）', async () => {
    useAgentStore.setState({
      sessionId: 'agent-x',
      sessions: [
        {
          id: 'agent-x',
          title: 'X',
          project_id: null,
          created_at: 1,
          updated_at: 1,
          message_count: 0,
          model: null,
          thinking_level: null,
          status: 'done',
          last_run_at: null,
          last_duration_ms: null,
          last_tokens: null,
          pinned: false,
          archived: false,
        },
      ],
    })
    await useAgentStore.getState().deleteSession('agent-x')
    expect(sessionApi.remove).toHaveBeenCalledWith('agent-x')
    expect(useAgentStore.getState().sessionId).toBeNull()
    expect(useAgentStore.getState().sessions).toEqual([])
  })
})
