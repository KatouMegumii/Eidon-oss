/**
 * The Eidon agent (P7).
 *
 * The loop is `pi-agent-core`'s: multi-turn tool calling, streamed events,
 * cancellation. It runs in the webview because the things it most needs to touch
 * — canvas edits, chart specs, undo — live here, and because `pi-ai` already
 * owns the provider serialization. The one thing it does *not* own is the
 * credential, which is why every request goes through `rustFetch`.
 */
import { Agent } from '@earendil-works/pi-agent-core'
import { streamSimple as streamAnthropic } from '@earendil-works/pi-ai/api/anthropic-messages'
import { streamSimple as streamOpenAI } from '@earendil-works/pi-ai/api/openai-completions'
import type { Api, Model, SimpleStreamOptions } from '@earendil-works/pi-ai'
import { createRustFetch, DEFAULT_ENDPOINT_ID } from './rustFetch'
import type { EndpointProtocol } from '../aiEndpointApi'
import { agentTools } from './builtinTools'
import type { EidonTool } from './tools'
import { contextWindowForModel } from './contextWindow'
import { estimateRequestComposition, type ContextComposition } from './contextComposition'
import { formatViewContext, withViewContext } from './context'
import { currentView } from './currentView'
import { formatRefs, lastUserRefs } from './refs'
import { cachedMemories, formatMemories } from './memory'
import { formatGoal, getGoal } from './goal'
import { getPageBridge } from '../bridges'
import type { CanvasChange } from '../../contracts/canvas'
import { pushTrace } from './providerTrace'
import { modeInstruction, toolsForMode, type AgentMode } from './modes'
import { AGENT_SYSTEM_PROMPT } from './prompt'
import { compactHistory, historyBudget } from './contextCompaction'
import { guardToolCall } from './guards'

/**
 * Placeholder origin for the provider request.
 *
 * `pi-ai` builds `{baseUrl}/v1/messages`; only the *path* is meaningful to us,
 * because the backend supplies the host. Using a deliberately fake origin keeps
 * the real hostname out of the frontend bundle entirely.
 */
export const PROXY_ORIGIN = 'http://ai.local'

/**
 * The credential the SDK insists on. The real bearer token is attached in Rust,
 * so this value must never be a secret — it exists only to satisfy the client.
 */
const PROXY_API_KEY = 'via-rust-proxy'

export interface InternalModelOptions {
  contextWindow?: number
  maxTokens?: number
  /** 端点协议（缺省 Anthropic —— 历史上只有它）。 */
  protocol?: EndpointProtocol
}

/** 端点协议 → `pi-ai` 的 API 形状。 */
type EndpointApi = 'anthropic-messages' | 'openai-completions'

function apiFor(protocol: EndpointProtocol | undefined): EndpointApi {
  return protocol === 'openai' ? 'openai-completions' : 'anthropic-messages'
}

/**
 * Build a `Model` for the internal Anthropic-compatible endpoint.
 *
 * Not taken from `pi-ai`'s model catalog: this endpoint is not a public
 * provider, so the catalog has nothing to say about it. The API shape
 * (`anthropic-messages`) is what makes `pi-ai` do the serialization.
 *
 * For Anthropic endpoints `reasoning` is **always true**, even though the default thinking level is
 * `off` — deliberately. `pi-ai` only ever emits a `thinking` parameter inside
 * `else if (model.reasoning)` (`api/anthropic-messages.js`), so a model that
 * declares `reasoning: false` sends *no* thinking field at all — and this
 * endpoint's default is thinking **on**, which also eats `max_tokens`. Declaring
 * reasoning and then driving the level is what makes `off` actually mean off:
 * `thinkingLevel: 'off'` → `reasoning: undefined` → `thinkingEnabled: false` →
 * `thinking: { type: "disabled" }`.
 */
export function internalModel(id: string, opts: InternalModelOptions = {}): Model<EndpointApi> {
  const api = apiFor(opts.protocol)
  return {
    id,
    name: id,
    api,
    provider: api === 'openai-completions' ? 'openai' : 'anthropic',
    /**
     * OpenAI SDK 拼的是 `{baseURL}/chat/completions`，Anthropic SDK 拼 `{baseURL}/v1/messages`；
     * 代理只看路径（见 Rust `ai_proxy::allowed_paths`），主机由 Rust 从端点那一行取。
     */
    baseUrl: PROXY_ORIGIN,
    /**
     * **必须声明 `image`**（用户 2026-10-19："图片好像并不会发送给 agent"）。
     *
     * `pi-ai` 的 `transformMessages` 会按 `model.input` 过滤：不含 `image` 时，
     * 用户消息里的图片会被换成一句
     * "(image omitted: model does not support images)" —— 请求照发，图没了。
     * 这里只是在协议层声明"能带图"；具体某个模型收不收由网关决定。
     */
    input: ['text', 'image'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    /**
     * OpenAI 兼容端点**不**声明 reasoning：`pi-ai` 会按 `thinkingFormat` 发 `reasoning_effort`，
     * 而多数兼容服务（Ollama / vLLM / 通义）不认这个字段，直接 400。Anthropic 仍恒为 true（见上）。
     */
    reasoning: api === 'anthropic-messages',
    /**
     * `pi-ai` 按 `baseUrl` 猜兼容细节，但这里的 baseUrl 永远是占位的 `http://ai.local`，
     * 它会按"官方 OpenAI"去发：system 用 `developer` 角色、带 `store`、用 `max_completion_tokens`
     * —— Ollama / vLLM / DeepSeek / 通义多半直接 400。所以对 OpenAI 兼容端点显式取最通用的那组。
     * 代价：OpenAI 自家的 o 系列推理模型只认 `max_completion_tokens`，用它们要走别的入口。
     */
    ...(api === 'openai-completions'
      ? {
          compat: {
            supportsStore: false,
            supportsDeveloperRole: false,
            supportsReasoningEffort: false,
            maxTokensField: 'max_tokens' as const,
          },
        }
      : {}),
    contextWindow: opts.contextWindow ?? contextWindowForModel(id),
    maxTokens: opts.maxTokens ?? 8192,
  }
}

/**
 * 按模型的 API 形状选 `pi-ai` 适配器。
 *
 * 循环的 `StreamFn` 把模型放宽成 `Model<Api>`；走到这里的只会是 `internalModel` 造的
 * 两种之一，所以按 `api` 收窄回去是安全的。
 */
function streamForModel(
  model: Model<Api>,
  context: Parameters<typeof streamAnthropic>[1],
  options: SimpleStreamOptions,
) {
  return model.api === 'openai-completions'
    ? streamOpenAI(model as Model<'openai-completions'>, context, options)
    : streamAnthropic(model as Model<'anthropic-messages'>, context, options)
}

/** 用户要点头的那一次工具调用。 */
export interface ApprovalRequest {
  toolName: string
  label: string
  /** 执行前的干跑摘要（工具自己给，见 `EidonTool.preview`）。 */
  preview: string
}

export interface CreateAgentOptions {
  modelId: string
  tools?: EidonTool[]
  /**
   * 当前模式（每次请求现读，所以中途切换立即生效）。
   *
   * 它同时决定**给不给写工具**和提示词那一段 —— 但"给不给"是能力层面的硬约束，
   * 见 `modes.ts` 的注释。工具集本身由调用方在每次发送时落到 `agent.state.tools`
   * （`pi` 会据此在 system 消息里声明，并在变化时告知模型）。
   */
  getMode?: () => AgentMode
  /**
   * 用哪个 AI 端点（每次请求现读，所以中途换端点立即生效）。
   *
   * 只传 **id**：真正的 base URL 与 token 都由 Rust 从库里/Keychain 取，
   * 前端拿不到、也没法把它指向别的主机。
   */
  getEndpointId?: () => string
  /** 端点协议（建 agent 时用；之后每次发送由调用方按当前端点重设 `state.model`）。 */
  protocol?: EndpointProtocol
  /**
   * 确认通道。`permission: 'ask'` 的工具在真正执行前会 await 它；
   * 返回 false 就拦下这次调用（`pi` 会把它变成一条错误工具结果，模型能看见原因）。
   */
  requestApproval?: (request: ApprovalRequest) => Promise<boolean>
  /** 「自动」档：写操作不再经确认通道（见 modes.ts 的三档）。**每次现读**。 */
  getAutoApproveWrites?: () => boolean
  /**
   * 每次真正发请求前，报一份上下文构成（系统 / 工具 / 对话）。
   *
   * 只用于状态栏的「上下文已用」卡片分项 —— 比例来自请求体估算，
   * 绝对量由 provider 的 usage 决定，不参与任何预算/压缩决策。
   */
  onContextComposition?: (composition: ContextComposition) => void
}

/**
 * Create an agent wired to the backend proxy.
 *
 * 系统提示词在 `prompt.ts`（内容层，分节 + 单测）：**基础提示词**进
 * `initialState.systemPrompt`；模式说明与「当前界面」由 `transformContext`
 * 每请求追加，所以它们不在这里，也永远不会进 transcript。
 */
export function createAgent(opts: CreateAgentOptions): Agent {
  const tools = opts.tools ?? agentTools()
  const mode = () => opts.getMode?.() ?? 'approve'
  const endpointId = () => opts.getEndpointId?.() ?? DEFAULT_ENDPOINT_ID
  // fetch 按端点各造一份并缓存：`streamFn` 每次请求都会调到它，
  // 每次都新建一个闭包没必要（而且换端点时要换一份）。
  const fetchCache = new Map<string, ReturnType<typeof createRustFetch>>()
  const fetchFor = (id: string) => {
    const cached = fetchCache.get(id)
    if (cached) return cached
    const made = createRustFetch(id)
    fetchCache.set(id, made)
    return made
  }
  // 闭包里要读"当前模型"（上下文窗口随模型变），而 Agent 要等 options 构造完才有。
  // 这个前向引用只在这一个函数里用，赋值发生在返回之前，transformContext 永远在之后跑。
  const runtime: { agent?: Agent } = {}
  const agent = new Agent({
    initialState: {
      systemPrompt: AGENT_SYSTEM_PROMPT,
      model: internalModel(opts.modelId, { protocol: opts.protocol }),
      tools: toolsForMode(mode(), tools),
    },
    /**
     * 排队消息的**出队方式**：一条一轮（`one-at-a-time`）。
     *
     * 用户 2026-10-20 明确："排队是一条一条发的，怎么一次性全发出去了？"
     * 曾经试过 `all`（整队交给下一轮），结果是三条排队消息一起进 transcript、
     * 模型只回一次 —— 那是"批量发送"，不是排队。`one-at-a-time` 下 pi 每轮只取
     * 队首一条，跑完这一轮再取下一条。
     *
     * 注意：这也意味着 `peekQueuedMessages()` 只回队首，**不能**拿它当"全部排队消息"
     * 的来源 —— 队列内容由 store 自己持有（`queuedFollowUps`），peek 只用于对账。
     */
    followUpMode: 'one-at-a-time',
    /**
     * 权限闸门（P7）：会改用户东西的工具必须先拿到明确同意。
     *
     * 放在 `beforeToolCall` 而不是"提示词里写一句请先询问" —— 提示词是请求，
     * 这里是**强制**：拒绝之后工具根本没跑。`pi` 的契约是返回 `{block:true}`，
     * 它会把这个调用变成一条错误工具结果，模型据此调整方案。
     */
    beforeToolCall: async ({ toolCall, context }) => {
      // 护栏在权限之前：跑飞了的时候，先拦下这一次，别再问用户"要不要确认"。
      const verdict = guardToolCall(context.messages, {
        name: toolCall.name,
        arguments: toolCall.arguments,
      })
      if (verdict !== undefined) return verdict

      const tool = tools.find((t) => t.name === toolCall.name)
      if (tool?.permission !== 'ask') return undefined
      // 「自动」档：跳过确认。这是**唯一**让写操作不经用户点头就落地的路径，
      // 所以只由档位驱动，别在别处偷偷放开。
      if (opts.getAutoApproveWrites?.()) return undefined
      if (!opts.requestApproval) {
        // 没有确认通道就**不许**执行 —— 默认放行会让"忘记接确认"变成静默的危险。
        return { block: true, reason: '没有可用的确认通道，已拒绝执行' }
      }
      const preview = (() => {
        try {
          return tool.preview?.(toolCall.arguments) ?? { text: '（无法预览这次改动）' }
        } catch (err) {
          return { text: err instanceof Error ? err.message : '（无法预览这次改动）' }
        }
      })()

      // 让画布把"待确认的改动"高亮出来：光有一句文字摘要，用户还是不知道要动哪儿。
      // 预览挂在页面上、由页面编辑器自己渲染；回答之后无论准不准都收掉。
      const bridge = getPageBridge()
      const changes: CanvasChange[] | null = preview.canvas?.changes ?? null
      if (changes) bridge?.setPreview(changes)

      try {
        const approved = await opts.requestApproval({
          toolName: tool.name,
          label: tool.label,
          preview: preview.text,
        })
        return approved ? undefined : { block: true, reason: '用户拒绝了这次改动' }
      } finally {
        if (changes) bridge?.setPreview(null)
      }
    },
    /**
     * Attach "where the user is" before every provider request.
     *
     * `transformContext` is `pi`'s hook for exactly this, and its result is
     * per-request — the real transcript is untouched, so the block cannot pile up
     * turn after turn. Read fresh each time (not captured at creation) so the
     * agent follows the user across pages within one conversation.
     *
     * Contract: must not throw. A view we cannot read is not worth failing a
     * turn over, so the messages go through unchanged.
     */
    transformContext: async (messages) => {
      try {
        // 同一处注入三件事：你在哪一屏、这一轮 @ 了谁、你现在是什么模式。
        const block = [
          formatViewContext(currentView()),
          formatRefs(lastUserRefs(messages)),
          formatMemories(cachedMemories()),
          formatGoal(getGoal()),
          modeInstruction(mode()),
        ]
          .filter((part): part is string => !!part)
          .join('\n\n')
        const injected = withViewContext(messages, block)
        // 预算按**当前模型**算 —— 同一段会话可以中途换模型（换的是 `state.model`，
        // 不是重造 agent），读闭包里的初始 id 会拿错窗口。
        const model = runtime.agent?.state.model
        const window = model?.contextWindow ?? contextWindowForModel(opts.modelId)
        const maxTokens = model?.maxTokens ?? 8192
        // 请求级压缩：只改这一次请求看到的历史，transcript / 界面 / 落库都不动。
        return compactHistory(injected, historyBudget(window, maxTokens)).messages
      } catch {
        return messages
      }
    },
    streamFn: (model, context, options) =>
      streamForModel(model, context, {
        ...options,
        apiKey: PROXY_API_KEY,
        fetch: fetchFor(endpointId()),
        // 透明度（⑥）：原始请求 / 响应 / 流事件都留一份，出问题时"到底发了什么、
        // 回来的是什么"不用靠猜。pi-ai 本来就有这三个钩子，等于白拿。
        onPayload: (payload) => {
          pushTrace('request', payload)
          const composition = estimateRequestComposition(payload)
          if (composition) opts.onContextComposition?.(composition)
          return undefined
        },
        onResponse: (response) => {
          pushTrace('response', { status: response.status, headers: response.headers })
        },
        onProviderStreamEvent: (data) => {
          pushTrace('event', data)
        },
      }),
  })

  runtime.agent = agent
  return agent
}

/**
 * 一次性的模型调用（无工具、不落 transcript）。
 *
 * 给**后台整理**用（目前只有记忆蒸馏）：它要一个便宜的、一次性的"问一句答一句"，
 * 又不该把这次问答写进对话历史。凭据路径与主回路完全一样（`createRustFetch` → Rust 代理），
 * 所以不会多出一条拿 token 的路。
 *
 * 失败一律抛给调用方处理（后台任务自己决定是静默还是记日志）。
 */
export async function askModelOnce(opts: {
  modelId: string
  endpointId?: string
  system: string
  prompt: string
  maxTokens?: number
  protocol?: EndpointProtocol
}): Promise<string> {
  const endpointId = opts.endpointId ?? DEFAULT_ENDPOINT_ID
  const agent = new Agent({
    initialState: {
      systemPrompt: opts.system,
      model: internalModel(opts.modelId, {
        maxTokens: opts.maxTokens ?? 1024,
        protocol: opts.protocol,
      }),
      tools: [],
    },
    streamFn: (model, context, options) =>
      streamForModel(model, context, {
        ...options,
        apiKey: PROXY_API_KEY,
        fetch: createRustFetch(endpointId),
      }),
  })
  await agent.prompt(opts.prompt)
  for (let i = agent.state.messages.length - 1; i >= 0; i -= 1) {
    const message = agent.state.messages[i]
    if (message.role !== 'assistant') continue
    const content = (message as { content?: unknown }).content
    if (typeof content === 'string') return content
    if (Array.isArray(content)) {
      return content
        .flatMap((block) => {
          const typed = block as { type?: string; text?: string }
          return typed?.type === 'text' && typeof typed.text === 'string' ? [typed.text] : []
        })
        .join('')
    }
  }
  return ''
}
