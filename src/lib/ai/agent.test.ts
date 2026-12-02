import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Type } from 'typebox'
import type { AgentToolCall, BeforeToolCallContext } from '@earendil-works/pi-agent-core'
import { createAgent, internalModel } from './agent'
import { registerPageBridge } from '../bridges'
import { resetPageBridge } from '../bridges.testkit'
import { getTrace, resetTrace } from './providerTrace.testkit'
import type { EidonTool, ToolPreview } from './tools'

const noParams = Type.Object({})

function tool(
  name: string,
  permission: 'auto' | 'ask',
  preview?: (args: unknown) => ToolPreview,
): EidonTool {
  return {
    name,
    label: name,
    description: name,
    parameters: noParams,
    permission,
    preview,
    execute: async () => ({ content: [{ type: 'text', text: 'ok' }], details: {} }),
  }
}

/** 只喂 hook 需要的那几格；其余是 pi 的运行期上下文，这里用不到。 */
function ctx(name: string, args: unknown = {}, messages: unknown[] = []): BeforeToolCallContext {
  const toolCall = { type: 'toolCall', id: 'c1', name, arguments: args } as AgentToolCall
  return {
    assistantMessage: {} as BeforeToolCallContext['assistantMessage'],
    toolCall,
    args,
    context: { messages } as BeforeToolCallContext['context'],
  }
}

/** 一段"同一个调用连续失败"的历史：每次调用 + 它那条错误结果。 */
const looped = (times: number, name = 'list_pages', args: unknown = { limit: 10 }) => {
  const messages: unknown[] = [{ role: 'user', content: [] }]
  for (let index = 0; index < times; index += 1) {
    messages.push({
      role: 'assistant',
      content: [{ type: 'toolCall', id: `c${index}`, name, arguments: args }],
    })
    messages.push({ role: 'toolResult', toolCallId: `c${index}`, isError: true, content: [] })
  }
  return messages
}

describe('确认期间把改动高亮到画布上', () => {
  it('问答期间 setPreview 收到改动，回答之后一定收掉', async () => {
    const seen: unknown[] = []
    registerPageBridge({
      pageId: 'pg1',
      projectId: 'p1',
      getLayout: () => ({ page: {} as never, nodes: [] }),
      getSelection: () => [],
      getAlignTarget: () => 'canvas',
      applyNodes: () => {},
      setPreview: (changes) => seen.push(changes),
      locate: () => {},
    })

    const agent = createAgent({
      modelId: 'm',
      tools: [
        tool('apply_canvas_patch', 'ask', () => ({
          text: '删除 1',
          canvas: {
            pageId: 'pg1',
            changes: [
              { id: 'n1', kind: 'remove', rect: { x: 1, y: 2, w: 3, h: 4 }, label: '文本1' },
            ],
          },
        })),
      ],
      requestApproval: vi.fn().mockResolvedValue(true),
    })

    await agent.beforeToolCall?.(ctx('apply_canvas_patch'))

    // 先挂上高亮，回答之后收掉 —— 中间那一步就是用户看到的东西
    expect(seen).toHaveLength(2)
    expect(seen[0]).toEqual([
      { id: 'n1', kind: 'remove', rect: { x: 1, y: 2, w: 3, h: 4 }, label: '文本1' },
    ])
    expect(seen[1]).toBeNull()
  })

  it('用户拒绝时也要收掉高亮（不能留个框挂在画布上）', async () => {
    const seen: unknown[] = []
    registerPageBridge({
      pageId: 'pg1',
      projectId: 'p1',
      getLayout: () => ({ page: {} as never, nodes: [] }),
      getSelection: () => [],
      getAlignTarget: () => 'canvas',
      applyNodes: () => {},
      setPreview: (changes) => seen.push(changes),
      locate: () => {},
    })

    const agent = createAgent({
      modelId: 'm',
      tools: [
        tool('apply_canvas_patch', 'ask', () => ({
          text: 'x',
          canvas: {
            pageId: 'pg1',
            changes: [{ id: 'n1', kind: 'update', rect: { x: 0, y: 0, w: 1, h: 1 }, label: 'n' }],
          },
        })),
      ],
      requestApproval: vi.fn().mockResolvedValue(false),
    })

    const verdict = await agent.beforeToolCall?.(ctx('apply_canvas_patch'))

    expect(verdict).toMatchObject({ block: true })
    expect(seen[seen.length - 1]).toBeNull()
  })
})

beforeEach(() => {
  resetPageBridge()
  resetTrace()
})

describe('权限闸门 —— 会改东西的工具必须先拿到明确同意', () => {
  it('permission=ask：先问，同意了才放行', async () => {
    const requestApproval = vi.fn().mockResolvedValue(true)
    const agent = createAgent({
      modelId: 'm',
      tools: [tool('apply_canvas_patch', 'ask')],
      requestApproval,
    })

    const verdict = await agent.beforeToolCall?.(ctx('apply_canvas_patch'))

    expect(requestApproval).toHaveBeenCalledTimes(1)
    expect(verdict).toBeUndefined()
  })

  it('permission=ask：用户拒绝 → block（工具根本没跑）', async () => {
    const agent = createAgent({
      modelId: 'm',
      tools: [tool('apply_canvas_patch', 'ask')],
      requestApproval: vi.fn().mockResolvedValue(false),
    })

    const verdict = await agent.beforeToolCall?.(ctx('apply_canvas_patch'))

    expect(verdict).toMatchObject({ block: true })
    expect(String(verdict?.reason)).toContain('拒绝')
  })

  it('permission=auto：不打扰用户', async () => {
    const requestApproval = vi.fn().mockResolvedValue(true)
    const agent = createAgent({
      modelId: 'm',
      tools: [tool('get_page_layout', 'auto')],
      requestApproval,
    })

    expect(await agent.beforeToolCall?.(ctx('get_page_layout'))).toBeUndefined()
    expect(requestApproval).not.toHaveBeenCalled()
  })

  it('**没有确认通道时默认拒绝**（忘记接确认 = 静默放行才是最危险的）', async () => {
    const agent = createAgent({ modelId: 'm', tools: [tool('apply_canvas_patch', 'ask')] })

    const verdict = await agent.beforeToolCall?.(ctx('apply_canvas_patch'))

    expect(verdict).toMatchObject({ block: true })
    expect(String(verdict?.reason)).toContain('确认通道')
  })

  it('确认卡片拿得到**执行前的干跑摘要**，不是事后报告', async () => {
    const requestApproval = vi.fn().mockResolvedValue(true)
    const preview = vi.fn().mockReturnValue({ text: '新增 2 · 移动 1' })
    const agent = createAgent({
      modelId: 'm',
      tools: [tool('apply_canvas_patch', 'ask', preview)],
      requestApproval,
    })

    await agent.beforeToolCall?.(ctx('apply_canvas_patch', { ops: [{ op: 'add', kind: 'text' }] }))

    expect(preview).toHaveBeenCalledWith({ ops: [{ op: 'add', kind: 'text' }] })
    expect(requestApproval).toHaveBeenCalledWith(
      expect.objectContaining({ toolName: 'apply_canvas_patch', preview: '新增 2 · 移动 1' }),
    )
  })

  it('干跑自己炸了也不放行 —— 摘要失败时给一句实话，仍然要用户点头', async () => {
    const requestApproval = vi.fn().mockResolvedValue(true)
    const agent = createAgent({
      modelId: 'm',
      tools: [
        tool('apply_canvas_patch', 'ask', () => {
          throw new Error('页面上没有 id 为 ghost 的组件')
        }),
      ],
      requestApproval,
    })

    await agent.beforeToolCall?.(ctx('apply_canvas_patch'))

    expect(requestApproval).toHaveBeenCalledWith(
      expect.objectContaining({ preview: '页面上没有 id 为 ghost 的组件' }),
    )
  })
})

describe('透明度（⑥）—— 原始请求 / 响应 / 流事件都留一份', () => {
  it('发一次请求就会把**发给模型的原始 payload** 记进 trace', async () => {
    const agent = createAgent({ modelId: 'm1', tools: [tool('get_page_layout', 'auto')] })

    // 这里不关心它成不成（jsdom 里没有 Tauri，fetch 会失败）——
    // 关心的是 onPayload 在**发出去之前**就被调到了。
    await agent.prompt('问一句').catch(() => {})

    const request = getTrace().find((e) => e.kind === 'request')
    expect(request).toBeDefined()
    expect(request?.text).toContain('messages')
  })
})

describe('自主档位（⑦）—— 只读/需批准/自动', () => {
  it('只读档：初始工具集里就没有会改东西的，提示词也换成只读口径', async () => {
    const all = [tool('get_page_layout', 'auto'), tool('apply_canvas_patch', 'ask')]
    const agent = createAgent({ modelId: 'm', tools: all, getMode: () => 'readonly' })

    expect(agent.state.tools.map((t) => t.name)).toEqual(['get_page_layout'])

    await agent.prompt('这个页面有什么问题？').catch(() => {})
    const request = getTrace().find((e) => e.kind === 'request')
    expect(request?.text).toContain('只读')
  })

  it('需批准档：写工具在手里，提示词交代"每次改动先问"', async () => {
    const all = [tool('get_page_layout', 'auto'), tool('apply_canvas_patch', 'ask')]
    const agent = createAgent({ modelId: 'm', tools: all, getMode: () => 'approve' })

    expect(agent.state.tools.map((t) => t.name)).toEqual(['get_page_layout', 'apply_canvas_patch'])

    await agent.prompt('加个标题').catch(() => {})
    const request = getTrace().find((e) => e.kind === 'request')
    expect(request?.text).toContain('需批准')
  })

  it('自动档：写工具在手里，且**跳过确认**直接落地', async () => {
    const all = [tool('get_page_layout', 'auto'), tool('apply_canvas_patch', 'ask')]
    const requestApproval = vi.fn(async () => true)
    const agent = createAgent({
      modelId: 'm',
      tools: all,
      getMode: () => 'auto',
      requestApproval,
      getAutoApproveWrites: () => true,
    })

    expect(agent.state.tools.map((t) => t.name)).toEqual(['get_page_layout', 'apply_canvas_patch'])
    expect(requestApproval).not.toHaveBeenCalled()
  })

  it('模式是**每次请求现读**的：中途切换立即生效', async () => {
    const all = [tool('apply_canvas_patch', 'ask')]
    let current: 'readonly' | 'auto' = 'readonly'
    const agent = createAgent({ modelId: 'm', tools: all, getMode: () => current })

    await agent.prompt('一').catch(() => {})
    expect(getTrace().find((e) => e.kind === 'request')?.text).toContain('只读')

    resetTrace()
    current = 'auto'
    await agent.prompt('二').catch(() => {})
    expect(getTrace().find((e) => e.kind === 'request')?.text).toContain('完全权限')
  })
})

describe('上下文窗口跟模型名走（2026-10-20 用户选 A）', () => {
  it('模型名带 [1M] 就按 1M 预算；没后缀才兜底 200k', () => {
    // 之前写死 200k，模型实际 1M —— 环的占用会被放大 5 倍。
    expect(internalModel('claude-deepseek-v4.1-flash[1M]').contextWindow).toBe(1_000_000)
    expect(internalModel('qwen3.7-max[200K]').contextWindow).toBe(200_000)
    expect(internalModel('qwen3.7-max').contextWindow).toBe(200_000)
  })
})

describe('模型的图片能力声明', () => {
  it('必须声明 image —— 否则 pi-ai 会把附件降级成"omitted"占位文字', () => {
    // 2026-10-19 踩过：`input: ['text']` 让 transformMessages 把用户消息里的图片
    // 换成 "(image omitted: model does not support images)"，请求照发、图没了。
    expect(internalModel('qwen3.7-max').input).toEqual(['text', 'image'])
  })
})

describe('排队消息一条一轮（2026-10-20）', () => {
  it('followUpMode = one-at-a-time：每轮只取队首，不是整队一次发出去', () => {
    // 试过 `all`：三条排队消息一起进 transcript、模型只回一次 —— 用户当场指出
    // "排队是一条一条发的，怎么一次性全发出去了？"。
    // 注意 `peekQueuedMessages()` 在 one-at-a-time 下只回队首，所以**不能**拿它当
    // "全部排队消息"的来源；显示靠 store 自己的 queuedFollowUps。
    const agent = createAgent({ modelId: 'm' })
    expect(agent.followUpMode).toBe('one-at-a-time')
  })
})

describe('回路护栏（beforeToolCall）', () => {
  it('原样重试两次之后，第三次直接被拦下', async () => {
    const agent = createAgent({ modelId: 'm', tools: [tool('list_pages', 'auto')] })

    const verdict = await agent.beforeToolCall?.(ctx('list_pages', { limit: 10 }, looped(2)))

    expect(verdict?.block).toBe(true)
    expect(verdict?.reason).toContain('同样的参数')
  })

  it('第一次调用照常放行（护栏不拦"还没发生的事"）', async () => {
    const agent = createAgent({ modelId: 'm', tools: [tool('list_pages', 'auto')] })

    expect(
      await agent.beforeToolCall?.(ctx('list_pages', { limit: 10 }, looped(1))),
    ).toBeUndefined()
  })

  it('护栏排在权限之前：该拦的那次不会先弹确认卡', async () => {
    const requestApproval = vi.fn().mockResolvedValue(true)
    const agent = createAgent({
      modelId: 'm',
      tools: [tool('apply_canvas_patch', 'ask')],
      requestApproval,
    })

    const verdict = await agent.beforeToolCall?.(
      ctx('apply_canvas_patch', {}, looped(2, 'apply_canvas_patch', {})),
    )

    expect(verdict?.block).toBe(true)
    expect(requestApproval).not.toHaveBeenCalled()
  })
})

describe('模型按端点协议构造（OS-04）', () => {
  it('缺省 / Anthropic：anthropic-messages，声明 reasoning（让 off 能发成 disabled）', () => {
    for (const m of [internalModel('m'), internalModel('m', { protocol: 'anthropic' })]) {
      expect(m.api).toBe('anthropic-messages')
      expect(m.reasoning).toBe(true)
      expect(m.compat).toBeUndefined()
    }
  })

  it('OpenAI 兼容：openai-completions，不声明 reasoning，兼容项取最通用的那组', () => {
    const m = internalModel('qwen3:8b', { protocol: 'openai' })
    expect(m.api).toBe('openai-completions')
    // 声明了 reasoning，pi-ai 会发 reasoning_effort —— 多数兼容服务不认、直接 400
    expect(m.reasoning).toBe(false)
    expect(m.compat).toMatchObject({
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsReasoningEffort: false,
      maxTokensField: 'max_tokens',
    })
    // 主机仍是占位：真正的地址只在 Rust 那一侧
    expect(m.baseUrl).toBe('http://ai.local')
    expect(m.input).toEqual(['text', 'image'])
  })
})
