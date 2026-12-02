import { describe, it, expect } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { buildTranscript, formatDuration } from './transcript'

const usage = {
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 2,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
}

const user = (text: string): AgentMessage =>
  ({ role: 'user', content: text, timestamp: 1 }) as AgentMessage

const assistant = (content: unknown[], over: Record<string, unknown> = {}): AgentMessage =>
  ({
    role: 'assistant',
    content,
    api: 'anthropic-messages',
    provider: 'anthropic',
    model: 'm',
    usage,
    stopReason: 'stop',
    timestamp: 2,
    ...over,
  }) as AgentMessage

const toolResult = (toolCallId: string, text: string, isError = false): AgentMessage =>
  ({
    role: 'toolResult',
    toolCallId,
    toolName: 'get_dataset_profile',
    content: [{ type: 'text', text }],
    isError,
    timestamp: 3,
  }) as AgentMessage

const call = (id: string, name = 'get_dataset_profile', args: unknown = { version_id: 'v1' }) => ({
  type: 'toolCall',
  id,
  name,
  arguments: args,
})

describe('buildTranscript —— 从 pi 的 transcript 推导界面', () => {
  it('只把 user / assistant 当对话轮，system 与 toolResult 不是', () => {
    const items = buildTranscript([
      { role: 'system', content: '你是助手', timestamp: 0 } as AgentMessage,
      user('这个数据集有哪些字段？'),
      assistant([{ type: 'text', text: '看一下。' }]),
      toolResult('t1', 'fields=3'),
    ])
    expect(items.map((i) => i.role)).toEqual(['user', 'assistant'])
    expect(items[0].text).toBe('这个数据集有哪些字段？')
  })

  it('用户消息里的图片保留下来（否则纯图片消息只剩一颗空气泡）', () => {
    const withImage = {
      role: 'user',
      content: [
        { type: 'text', text: '看看这张图' },
        { type: 'image', data: 'AAA', mimeType: 'image/png' },
      ],
      timestamp: 3,
    } as AgentMessage

    const [item] = buildTranscript([withImage])
    expect(item.text).toBe('看看这张图')
    expect(item.images).toEqual([{ data: 'AAA', mimeType: 'image/png' }])
  })

  it('用户消息上的 `@` 引用进视图模型（重开对话也画得出来）', () => {
    const withRefs = {
      role: 'user',
      content: '把 @订单数据 对齐',
      timestamp: 4,
      eidonRefs: [{ kind: 'dataset', id: 'd1', name: '订单数据', versionId: 'v2' }],
    } as AgentMessage

    const [item] = buildTranscript([withRefs])
    expect(item.refs).toEqual([{ kind: 'dataset', id: 'd1', name: '订单数据', versionId: 'v2' }])
  })

  it('把 tool_use 渲染成卡片：还没结果=执行中', () => {
    const items = buildTranscript([user('查一下'), assistant([call('t1')])])
    expect(items[1].tools).toEqual([
      {
        id: 't1',
        name: 'get_dataset_profile',
        args: { version_id: 'v1' },
        status: 'running',
        resultText: '',
        durationMs: undefined,
      },
    ])
  })

  it('工具结果按 toolCallId 回填到那张卡片上', () => {
    const items = buildTranscript([
      user('查一下'),
      assistant([call('t1')]),
      toolResult('t1', '{"field_count":3}', false),
    ])
    expect(items[1].tools[0].status).toBe('ok')
    expect(items[1].tools[0].resultText).toBe('{"field_count":3}')
  })

  it('工具派发时刻（eidonToolStarts）透传到卡片上：时间线要它', () => {
    const message = assistant([call('t1')]) as AgentMessage & {
      eidonToolStarts?: Record<string, number>
    }
    message.eidonToolStarts = { t1: 1_700_000_123_000 }
    const items = buildTranscript([user('查一下'), message])
    expect(items[1].tools[0].startedAt).toBe(1_700_000_123_000)
  })

  it('isError 的工具体现在卡片状态上', () => {
    const items = buildTranscript([
      user('查一下'),
      assistant([call('t1')]),
      toolResult('t1', 'DatasetVersion 不存在', true),
    ])
    expect(items[1].tools[0].status).toBe('error')
  })

  it('一条消息里的多个 tool_use 各自成卡，且结果不会串台', () => {
    const items = buildTranscript([
      user('查两个'),
      assistant([call('t1'), call('t2', 'other_tool')]),
      toolResult('t2', 'B', false),
    ])
    expect(items[1].tools.map((t) => [t.id, t.status])).toEqual([
      ['t1', 'running'],
      ['t2', 'ok'],
    ])
  })

  it('text / thinking 分开取，且拼得起多块', () => {
    const items = buildTranscript([
      assistant([
        { type: 'thinking', thinking: '先想' },
        { type: 'text', text: '答' },
        { type: 'text', text: '案' },
      ]),
    ])
    expect(items[0].text).toBe('答案')
    expect(items[0].thinking).toBe('先想')
  })

  it('正常结束但只有 thinking、没有 text：提升为正文（否则回复包在思考里）', () => {
    const items = buildTranscript([
      user('写一段长回复'),
      assistant([{ type: 'thinking', thinking: '整段答复都在这里' }], { stopReason: 'stop' }),
    ])
    expect(items[1].text).toBe('整段答复都在这里')
    expect(items[1].thinking).toBe('')
  })

  it('有工具调用 / 中断 / 还在流：不提升，仍留在 thinking', () => {
    const withTool = buildTranscript([
      user('查一下'),
      assistant([{ type: 'thinking', thinking: '先查' }, call('t1')], { stopReason: 'toolUse' }),
    ])
    expect(withTool[1].text).toBe('')
    expect(withTool[1].thinking).toBe('先查')

    const aborted = buildTranscript([
      user('停'),
      assistant([{ type: 'thinking', thinking: '半截思考' }], { stopReason: 'aborted' }),
    ])
    expect(aborted[1].text).toBe('')
    expect(aborted[1].thinking).toBe('半截思考')

    const live = buildTranscript(
      [user('问')],
      assistant([{ type: 'thinking', thinking: '还在想' }], { stopReason: 'stop' }),
    )
    expect(live[1].text).toBe('')
    expect(live[1].thinking).toBe('还在想')
    expect(live[1].streaming).toBe(true)
  })

  it('正在生成的那条来自 streamingMessage，并标记 streaming', () => {
    const items = buildTranscript([user('问')], assistant([{ type: 'text', text: '答了一半' }]))
    expect(items).toHaveLength(2)
    expect(items[1].streaming).toBe(true)
    expect(items[1].text).toBe('答了一半')
    // 已经落进 transcript 的那条不该被标成 streaming
    expect(items[0].streaming).toBe(false)
  })

  it('stopReason 是 error / aborted 时，界面能说清发生了什么', () => {
    const failed = buildTranscript([
      assistant([], { stopReason: 'error', errorMessage: '模型返回错误' }),
    ])
    expect(failed[0].error).toBe('模型返回错误')

    const aborted = buildTranscript([assistant([], { stopReason: 'aborted' })])
    expect(aborted[0].stopped).toBe(true)
    expect(aborted[0].error).toBeNull()
  })
})

const usageOf = (over: Partial<Record<string, number>> = {}) => ({
  input: 100,
  output: 20,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 120,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  ...over,
})

describe('turnUsage —— 一轮的合计只挂在轮末那一条上', () => {
  it('工具循环里的多次调用合成一份合计', () => {
    const items = buildTranscript([
      user('做点事'),
      assistant([{ type: 'text', text: '先看一下' }], {
        usage: usageOf({ input: 300, output: 30, cacheRead: 256, totalTokens: 330 }),
        durationMs: 800,
        responseModel: 'deepseek-v4-1-flash-260910',
      }),
      toolResult('t1', 'ok'),
      assistant([{ type: 'text', text: '好了' }], {
        usage: usageOf({ input: 47, output: 10, cacheRead: 256, totalTokens: 57 }),
        durationMs: 400,
        responseModel: 'deepseek-v4-1-flash-260910',
      }),
    ])

    // 中间那条不带合计，只有轮末那条带
    expect(items[1].turnUsage).toBeUndefined()
    expect(items[2].turnUsage).toEqual({
      calls: 2,
      input: 347,
      output: 40,
      cacheRead: 512,
      cacheWrite: 0,
      totalTokens: 387,
      cost: 0,
      models: ['deepseek-v4-1-flash-260910'],
      durationMs: 1200,
    })
  })

  it('墙上时间（eidonTurnDurationMs）带到轮末 turnUsage.wallDurationMs', () => {
    const items = buildTranscript([
      user('问'),
      assistant([{ type: 'text', text: '答' }], { eidonTurnDurationMs: 228_000 }),
    ])
    expect(items[1].turnUsage).toEqual(expect.objectContaining({ wallDurationMs: 228_000 }))
  })

  it('两轮各自算各自的', () => {
    const items = buildTranscript([
      user('第一问'),
      assistant([{ type: 'text', text: '一' }], { usage: usageOf({ input: 10 }), durationMs: 100 }),
      user('第二问'),
      assistant([{ type: 'text', text: '二' }], { usage: usageOf({ input: 99 }), durationMs: 200 }),
    ])
    expect(items[1].turnUsage?.input).toBe(10)
    expect(items[3].turnUsage?.input).toBe(99)
  })

  it('用**响应里**的模型名（端点回的是上游真名，不是请求别名）', () => {
    const items = buildTranscript([
      user('问'),
      assistant([{ type: 'text', text: '答' }], {
        model: 'claude-deepseek-v4.1-flash[1M]',
        responseModel: 'deepseek-v4-1-flash-260910',
      }),
    ])
    expect(items[1].turnUsage?.models).toEqual(['deepseek-v4-1-flash-260910'])
  })

  it('生成中的那条也算进这一轮（花费在跑的时候就往上走）', () => {
    const items = buildTranscript(
      [
        user('问'),
        assistant([{ type: 'text', text: '半' }], { usage: usageOf({ input: 5 }), durationMs: 50 }),
      ],
      assistant([{ type: 'text', text: '半截' }], { usage: usageOf({ input: 7 }), durationMs: 70 }),
    )
    // 合计挂在**轮末**那条上；生成中它就是最后一条，所以数字会往上走。
    expect(items[1].turnUsage).toBeUndefined()
    expect(items[2].turnUsage).toEqual(
      expect.objectContaining({ calls: 2, input: 12, durationMs: 120 }),
    )
  })
})

describe('formatDuration —— 只讲事实', () => {
  it('耗时按量级选单位', () => {
    expect(formatDuration(840)).toBe('840ms')
    expect(formatDuration(1400)).toBe('1.4s')
    expect(formatDuration(121_000)).toBe('2m01s')
  })
})

describe('会话统计要用的读数（2026-10-20）', () => {
  it('每条助手消息带自己的用量与耗时；TTFT 从消息上的 eidonTtftMs 读', () => {
    const [userItem, assistantItem] = buildTranscript([
      user('查一下'),
      assistant([{ type: 'text', text: '好' }], {
        usage: {
          input: 100,
          output: 50,
          cacheRead: 900,
          cacheWrite: 0,
          totalTokens: 1_050,
          cost: 0,
        },
        durationMs: 2_000,
        eidonTtftMs: 500,
      }),
    ])
    expect(userItem.usage).toBeUndefined()
    expect(assistantItem.usage).toEqual({
      input: 100,
      output: 50,
      cacheRead: 900,
      cacheWrite: 0,
    })
    expect(assistantItem.timing).toEqual({ durationMs: 2_000, ttftMs: 500 })
  })

  it('没量到 TTFT 时 timing 仍带 durationMs（只是 ttftMs 为 null）', () => {
    const [, item] = buildTranscript([
      user('查一下'),
      assistant([{ type: 'text', text: '好' }], { durationMs: 1_200 }),
    ])
    expect(item.timing).toEqual({ durationMs: 1_200, ttftMs: null })
  })

  it('两者都没有（老会话）就不挂 timing', () => {
    const [, item] = buildTranscript([user('查一下'), assistant([{ type: 'text', text: '好' }])])
    expect(item.timing).toBeUndefined()
  })
})

describe('结构共享：没变的消息复用同一个 ChatItem（照 DSH 的 node 身份）', () => {
  it('同样的 messages 连建两次，每条 item 都是同一个对象', () => {
    const messages = [
      user('第一问'),
      assistant([{ type: 'text', text: '第一答' }]),
      user('第二问'),
      assistant([{ type: 'text', text: '第二答' }]),
    ]
    const a = buildTranscript(messages)
    const b = buildTranscript(messages)
    expect(b).toHaveLength(a.length)
    a.forEach((item, i) => expect(b[i]).toBe(item))
  })

  it('流式那一帧只重建流式那条，历史一条都不动', () => {
    const messages = [user('问'), assistant([{ type: 'text', text: '答' }])]
    const before = buildTranscript(messages)
    // 生成中的那条是另一个对象，且每帧内容都在变。
    const frame1 = buildTranscript(
      messages,
      assistant([{ type: 'text', text: '答（续' }], {
        timestamp: 9,
      }),
    )
    const frame2 = buildTranscript(
      messages,
      assistant([{ type: 'text', text: '答（续中' }], {
        timestamp: 9,
      }),
    )

    // 历史两条（用户 + 已落定的助手）在两帧之间身份不变。
    expect(frame1[0]).toBe(before[0])
    expect(frame1[1]).toBe(frame2[1])
    expect(frame2[0]).toBe(frame1[0])
    // 流式那条每帧都是新对象（它在变）。
    expect(frame2[2]).not.toBe(frame1[2])
    expect(frame2[2].streaming).toBe(true)
    expect(frame2[2].index).toBe(-1)
    // 这一轮还没收尾：已落定的助手消息身上不该有轮末合计。
    expect(frame2[1].turnUsage).toBeUndefined()
    expect(before[1].turnUsage).toBeDefined()
  })

  it('工具结果回填只重建受影响的那条（卡片状态从 running 变 ok）', () => {
    const messages: AgentMessage[] = [
      user('看看'),
      assistant([{ type: 'text', text: '我查一下' }, call('t1')]),
    ]
    const before = buildTranscript(messages)
    expect(before[1].tools[0].status).toBe('running')

    messages.push(toolResult('t1', 'fields=3'))
    const after = buildTranscript(messages)
    expect(after[0]).toBe(before[0]) // 用户消息没变
    expect(after[1]).not.toBe(before[1]) // 挂工具结果的那条要重建
    expect(after[1].tools[0].status).toBe('ok')
  })

  it('usage / TTFT 后补进消息时，只有那条读数变了的会重建', () => {
    const second = assistant([{ type: 'text', text: '第二答' }])
    const messages = [
      user('问'),
      assistant([{ type: 'text', text: '答' }], {
        usage: { ...usage, input: 10, output: 5, totalTokens: 15 },
      }),
      user('再问'),
      second,
    ]
    const before = buildTranscript(messages)
    // 补一笔 TTFT（跟 store 的 applyFirstTokenTimings 同一种写法）
    ;(second as AgentMessage & { eidonTtftMs?: number }).eidonTtftMs = 800
    const after = buildTranscript(messages)

    expect(after[0]).toBe(before[0])
    expect(after[1]).toBe(before[1])
    expect(after[2]).toBe(before[2])
    expect(after[3]).not.toBe(before[3])
    expect(after[3].timing?.ttftMs).toBe(800)
  })

  it('轮末合计：同一轮重复构建时复用副本，且不污染可复用的原 item', () => {
    const messages = [
      user('问'),
      assistant([{ type: 'text', text: '答' }], {
        usage: { ...usage, input: 10, output: 5, totalTokens: 15 },
      }),
    ]
    const first = buildTranscript(messages)
    const second = buildTranscript(messages)

    expect(first[1].turnUsage?.calls).toBe(1)
    expect(second[1]).toBe(first[1])
    // 原 item（缓存里那份）不带 turnUsage —— 挂了合计的是副本。
    expect(first[1].role).toBe('assistant')
  })

  it('上一轮的收尾消息在新一轮开始后仍是"轮末"：合计那份副本被复用', () => {
    const messages: AgentMessage[] = [user('第一问'), assistant([{ type: 'text', text: '第一答' }])]
    const first = buildTranscript(messages)
    expect(first[1].turnUsage).toBeDefined()

    // 第二轮开始：第一轮收尾那条的合计不该消失（它仍是第一轮的轮末）。
    messages.push(user('第二问'), assistant([{ type: 'text', text: '第二答' }]))
    const after = buildTranscript(messages)
    expect(after[1]).toBe(first[1])
    expect(after[1].turnUsage?.calls).toBe(1)
    expect(after[0]).toBe(first[0])
  })
})
