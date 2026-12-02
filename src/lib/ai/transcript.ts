/**
 * Transcript → view model.
 *
 * The agent's transcript is the single source of truth for the UI: `pi-agent-core`
 * already keeps the authoritative message list, so the window renders a *derived*
 * view rather than mirroring state it would then have to keep in sync. Deriving
 * also means streaming and finished turns take exactly the same path — the
 * in-flight message is just the one message that is not in `messages` yet.
 *
 * Pure on purpose: every rendering rule here is testable without a DOM.
 */
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { messageRefs, type AgentRef } from './refs'
import type {
  AssistantMessage,
  ImageContent,
  ToolCall,
  ToolResultMessage,
  Usage,
} from '@earendil-works/pi-ai'

/**
 * 一轮（一次提问 → 停下来）的花费与耗时。
 *
 * 一轮里可能有好几次 LLM 调用（每次工具调用之后都要再问一次），所以这里是**合计**：
 * 单看某一次调用会低估这一轮的真实成本。只挂在**这一轮最后一条** assistant 消息上，
 * 界面就只在轮末显示一次，而不是每条都挂一个脚注。
 */
export interface TurnUsage {
  /** LLM 调用次数（工具循环跑了几圈）。 */
  calls: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  totalTokens: number
  cost: number
  /** 这一轮实际服务的模型名 —— 端点回的是**上游真名**，不是请求里的别名。 */
  models: string[]
  /** 模型调用的净耗时（ms，各次相加）。 */
  durationMs: number
  /**
   * 这一轮的**墙上时间**（ms，从发出到 agent_end）。DSH 的 `已完成，用时`
   * 用的是它；老会话 / 量不到时缺省，界面退回 `durationMs` 或不显示用时。
   * 存在最后一条 assistant 消息的 `eidonTurnDurationMs` 上，随会话落库。
   */
  wallDurationMs?: number
}

const sumUsage = (usages: readonly Usage[]): Omit<TurnUsage, 'models' | 'calls' | 'durationMs'> => {
  const total = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: 0 }
  for (const u of usages) {
    total.input += u.input
    total.output += u.output
    total.cacheRead += u.cacheRead
    total.cacheWrite += u.cacheWrite
    total.totalTokens += u.totalTokens
    total.cost += u.cost?.total ?? 0
  }
  return total
}

/** One tool call as the window shows it. */
export interface ToolCardView {
  id: string
  name: string
  args: unknown
  status: 'running' | 'ok' | 'error'
  /** The model-facing result text (already bounded by the tool). */
  resultText: string
  /**
   * 工具返回的**结构化结果**（`ToolResultMessage.details`）。
   *
   * 界面按工具类型渲染卡片就靠它 —— 光有 `resultText` 只能整段倒 JSON，
   * 而"这张卡片长什么样"本来就是这个工具自己的事。
   */
  details?: unknown
  durationMs?: number
  /**
   * 派发时刻（unix 毫秒）。pi 的结果只带 `durationMs`，没有开始时刻；由 store 在
   * **第一次看到这个 toolCall** 时记一笔（`eidonToolStarts`，随消息落库）。
   * 没有这一格的旧会话，轨迹时间线就把工具画成"点"，不替它编一个区间。
   */
  startedAt?: number
}

/**
 * 一条助手消息里**按原始顺序**排好的块。
 *
 * 为什么需要它：DSH 的过程组是照"块"切段的（思考进组、正文出组），而下面那几个
 * 平铺字段（`text` / `thinking` / `tools`）按**类型**聚合，丢掉了先后。一条消息里
 * 「先说一句 → 调工具 → 再说一句」被聚合成「工具 → 正文」，组也就切错了。
 * 老字段保留（模板/统计还在用），新代码一律读 `blocks`。
 */
export type ChatBlock =
  | { kind: 'thinking'; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'tool'; tool: ToolCardView }

export interface ChatItem {
  id: string
  /**
   * 这条消息在 `agent.state.messages` 里的下标；`-1` = 还在生成、尚未进 transcript。
   *
   * 界面上"编辑重发 / 重新生成"要按它去截断 transcript，所以必须是真下标，
   * 不能靠 `id` 里的字符串去猜。
   */
  index: number
  role: 'user' | 'assistant'
  text: string
  thinking: string
  /** True only for the message currently being generated. */
  streaming: boolean
  /** Non-null when the provider reported a failure for this message. */
  error: string | null
  /** True when the user stopped this turn mid-generation. */
  stopped: boolean
  /**
   * 这条消息的时间（unix 毫秒，来自 pi 的 `message.timestamp`）。
   * 用户消息末尾要显示 `19:32`；迁移前的数据可能没有这一格，所以可选。
   */
  timestamp?: number
  /**
   * 这条用户消息带的图片（base64 + mime）。
   * 空数组 / 缺省 = 老消息或纯文字；界面据此在气泡里画出原图。
   */
  images?: Array<{ data: string; mimeType: string }>
  /**
   * 这条用户消息 `@` 引用的数据集 / 页面（挑的时候就把 id 记下了）。
   * 空数组 / 缺省 = 老消息或没引用；界面据此在气泡上画引用标签。
   */
  refs?: AgentRef[]
  tools: ToolCardView[]
  /**
   * 同一条消息的块序列（思考 / 正文 / 工具，保持 provider 的原顺序）。
   *
   * 空块不进来（只用空白字符的思考/正文跟没有一样），所以「有没有内容」读这个
   * 数组就够了；用户消息没有块。
   */
  blocks?: ChatBlock[]
  /** 只在这一轮的**最后一条** assistant 消息上出现（合计值）。 */
  turnUsage?: TurnUsage
  /**
   * 这一条助手消息自己的 token 用量（不是整轮合计）。
   *
   * 会话统计要它：总量 / 缓存命中按**每次调用**累加，上下文占用取最后一条
   * （它的输入已经包含之前全部对话）。轮末那一行仍用 `turnUsage`。
   */
  usage?: ChatItemUsage
  /**
   * 这一条助手消息的耗时读数（HTTP 请求开始 → 结束、首 token 等待）。
   * 老会话 / provider 没给时缺省 —— 统计那边整行省掉，不编数字。
   */
  timing?: ChatItemTiming
}

/** 单次调用的 token 用量（pi `Usage` 里会话统计用得上的四格）。 */
export interface ChatItemUsage {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

/** 单次调用的耗时读数；`null` = 这一项没量到。 */
export interface ChatItemTiming {
  durationMs: number | null
  ttftMs: number | null
}

/** Text out of a `string | Content[]` content field. */
function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter(
      (block): block is { type: 'text'; text: string } =>
        !!block && typeof block === 'object' && (block as { type?: string }).type === 'text',
    )
    .map((block) => block.text)
    .join('')
}

/**
 * 首 token 等待（毫秒）。
 *
 * 由 store 在流里量到之后写到消息对象上（`eidonTtftMs`）—— 跟 `durationMs`
 * 一样是 pi 消息上的一个只读提示，随会话 JSON 一起落库；量不到就是 `null`。
 */
function readTtftMs(message: AssistantMessage): number | null {
  const value = (message as AssistantMessage & { eidonTtftMs?: unknown }).eidonTtftMs
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

/**
 * 工具派发时刻表（`{ [toolCallId]: ms }`）。
 *
 * 跟 `eidonTtftMs` 同一套做法：store 量到之后写到消息对象上，随会话 JSON 落库，
 * 重开这段对话还画得出「工具」泳道。老数据没有这一格 → `undefined`。
 */
function readToolStarts(message: AssistantMessage): Record<string, number> | undefined {
  const value = (message as AssistantMessage & { eidonToolStarts?: unknown }).eidonToolStarts
  if (typeof value !== 'object' || value === null) return undefined
  const out: Record<string, number> = {}
  for (const [id, at] of Object.entries(value as Record<string, unknown>)) {
    if (typeof at === 'number' && Number.isFinite(at)) out[id] = at
  }
  return out
}

function assistantItem(
  message: AssistantMessage,
  results: ReadonlyMap<string, ToolResultMessage>,
  streaming: boolean,
  index: number,
): ChatItem {
  const toolStarts = readToolStarts(message)
  const tools: ToolCardView[] = message.content
    .filter((block): block is ToolCall => block.type === 'toolCall')
    .map((call) => {
      const result = results.get(call.id)
      return {
        id: call.id,
        name: call.name,
        args: call.arguments,
        // No result yet ⇒ the call is still in flight. (A blocked call still gets
        // an error result, so "no result" really does mean "running".)
        status: result ? (result.isError ? 'error' : 'ok') : 'running',
        resultText: result ? textOf(result.content) : '',
        details: result?.details,
        durationMs: result?.durationMs,
        startedAt: toolStarts?.[call.id],
      }
    })

  const usage = message.usage
    ? {
        input: message.usage.input ?? 0,
        output: message.usage.output ?? 0,
        cacheRead: message.usage.cacheRead ?? 0,
        cacheWrite: message.usage.cacheWrite ?? 0,
      }
    : undefined
  const durationMs =
    typeof message.durationMs === 'number' && Number.isFinite(message.durationMs)
      ? message.durationMs
      : null
  const ttftMs = readTtftMs(message)
  const timing = durationMs === null && ttftMs === null ? undefined : { durationMs, ttftMs }
  const text = message.content
    .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
    .map((block) => block.text)
    .join('')
  const thinking = message.content
    .filter((block): block is { type: 'thinking'; thinking: string } => block.type === 'thinking')
    .map((block) => block.thinking)
    .join('')
  /**
   * 有些 provider/gateway 会把**整段答复**写进 thinking 通道：content 只有
   * thinking、stopReason=stop，没有 text（本机 2026-10-21 的会话就是这样）。
   * 照原样渲染会把回复整个包进「思考」；这里在正常结束、无工具、没有正文时
   * 把这段思考提升为正文。流式/工具调用/中断/失败一律不动。
   */
  const answerInThinking =
    !streaming &&
    text.trim() === '' &&
    thinking.trim() !== '' &&
    tools.length === 0 &&
    message.stopReason === 'stop'

  /**
   * 按**原始顺序**重排一遍（见 `ChatBlock`）：思考/正文在这次渲染里被聚合成了
   * 两个字符串，而组层要的是"谁在谁前面"。工具按 callId 回查上面那份卡片。
   */
  const toolById = new Map(tools.map((tool) => [tool.id, tool]))
  const blocks: ChatBlock[] = []
  for (const block of message.content) {
    if (block.type === 'thinking') {
      if (block.thinking.trim() === '') continue
      // 被提升成正文的那段思考，在块序列里就得是正文 —— 否则组头会把它算成"分析"。
      blocks.push(
        answerInThinking
          ? { kind: 'text', text: block.thinking }
          : { kind: 'thinking', text: block.thinking },
      )
      continue
    }
    if (block.type === 'text') {
      if (block.text.trim() === '') continue
      blocks.push({ kind: 'text', text: block.text })
      continue
    }
    if (block.type === 'toolCall') {
      const tool = toolById.get(block.id)
      if (tool) blocks.push({ kind: 'tool', tool })
    }
  }

  return {
    id: `a-${index}-${message.timestamp}`,
    index,
    role: 'assistant',
    text: answerInThinking ? thinking : text,
    thinking: answerInThinking ? '' : thinking,
    streaming,
    error: message.stopReason === 'error' ? (message.errorMessage ?? '模型返回错误') : null,
    stopped: message.stopReason === 'aborted',
    timestamp: message.timestamp,
    tools,
    blocks,
    usage,
    timing,
  }
}

/**
 * 一条消息的"什么都没变"判据。
 *
 * 刻意用**便宜的依赖**而不是深比较：内容数组的引用、块数、文本总长、工具结果
 * 消息的引用、以及 usage / 耗时 / stopReason 这些标量。缓存命中的代价因此是
 * 一次 O(块数) 的扫描，比重新拼字符串 + 重建对象便宜一个量级。
 */
interface ItemDeps {
  index: number
  content: unknown
  blocks: number
  textLength: number
  /** 与消息里的 toolCall 一一对应的结果消息（引用比较）。 */
  results: (ToolResultMessage | undefined)[]
  usage: readonly number[] | null
  durationMs: number | null
  ttftMs: number | null
  stopReason: string | null
  errorMessage: string | null
  timestamp: number | undefined
}

interface CachedItem {
  item: ChatItem
  deps: ItemDeps
}

/**
 * 身份稳定的视图模型（照 DSH 的 node store）。
 *
 * 键是**原始 pi 消息对象**：`pi` 对已经进 `messages` 的消息只追加（工具结果、
 * TTFT 读数），不改写正文 —— 所以同一对象只要依赖没变，就可以一直复用同一个
 * `ChatItem`。WeakMap 让被 `reset()` / 截断丢掉的会话自己回收，不用手工清理。
 */
const itemCache = new WeakMap<object, CachedItem>()

/** 轮末合计的复用（合计挂在轮末那条的**副本**上，原件保持无 `turnUsage`）。 */
const turnCache = new WeakMap<ChatItem, { stamp: string; item: ChatItem }>()

function sameDeps(a: ItemDeps, b: ItemDeps): boolean {
  if (
    a.index !== b.index ||
    a.content !== b.content ||
    a.blocks !== b.blocks ||
    a.textLength !== b.textLength ||
    a.durationMs !== b.durationMs ||
    a.ttftMs !== b.ttftMs ||
    a.stopReason !== b.stopReason ||
    a.errorMessage !== b.errorMessage ||
    a.timestamp !== b.timestamp
  ) {
    return false
  }
  const ua = a.usage
  const ub = b.usage
  if (ua === null || ub === null) {
    if (ua !== ub) return false
  } else if (ua.length !== ub.length || ua.some((value, i) => value !== ub[i])) {
    return false
  }
  if (a.results.length !== b.results.length) return false
  return a.results.every((value, i) => value === b.results[i])
}

/** 用户消息的视图模型；缓存命中时返回**同一个对象**。 */
function userItemCached(message: AgentMessage, index: number): ChatItem {
  const content = message.content
  let blocks = 0
  let textLength = 0
  if (typeof content === 'string') {
    textLength = content.length
  } else if (Array.isArray(content)) {
    blocks = content.length
    for (const block of content) {
      const typed = block as { type?: string; text?: string }
      if (typed?.type === 'text') textLength += typed.text?.length ?? 0
    }
  }
  const deps: ItemDeps = {
    index,
    content,
    blocks,
    textLength,
    results: [],
    usage: null,
    durationMs: null,
    ttftMs: null,
    stopReason: null,
    errorMessage: null,
    timestamp: message.timestamp,
  }
  const hit = itemCache.get(message)
  if (hit && sameDeps(hit.deps, deps)) return hit.item

  const item: ChatItem = {
    id: `u-${index}`,
    index,
    role: 'user',
    text: textOf(message.content),
    thinking: '',
    streaming: false,
    error: null,
    stopped: false,
    timestamp: message.timestamp,
    // 图片是用户消息的一部分：丢了它，界面上就只剩一行空白气泡，
    // 看起来像"根本没发出去"（2026-10-19）。
    images: Array.isArray(message.content)
      ? message.content
          .filter((block): block is ImageContent => (block as { type?: string })?.type === 'image')
          .map((block) => ({ data: block.data, mimeType: block.mimeType }))
      : [],
    refs: messageRefs(message),
    tools: [],
  }
  itemCache.set(message, { item, deps })
  return item
}

/** 助手消息的视图模型；缓存命中时返回**同一个对象**。 */
function assistantItemCached(
  message: AssistantMessage,
  results: ReadonlyMap<string, ToolResultMessage>,
  index: number,
): ChatItem {
  const resultRefs: (ToolResultMessage | undefined)[] = []
  let textLength = 0
  for (const block of message.content) {
    if (block.type === 'text') textLength += block.text.length
    else if (block.type === 'thinking') textLength += block.thinking.length
    else if (block.type === 'toolCall') resultRefs.push(results.get(block.id))
  }
  const usage = message.usage
  const deps: ItemDeps = {
    index,
    content: message.content,
    blocks: message.content.length,
    textLength,
    results: resultRefs,
    usage: usage
      ? [usage.input ?? 0, usage.output ?? 0, usage.cacheRead ?? 0, usage.cacheWrite ?? 0]
      : null,
    durationMs:
      typeof message.durationMs === 'number' && Number.isFinite(message.durationMs)
        ? message.durationMs
        : null,
    ttftMs: readTtftMs(message),
    stopReason: message.stopReason ?? null,
    errorMessage: message.errorMessage ?? null,
    timestamp: message.timestamp,
  }
  const hit = itemCache.get(message)
  if (hit && sameDeps(hit.deps, deps)) return hit.item

  const item = assistantItem(message, results, false, index)
  itemCache.set(message, { item, deps })
  return item
}

/** 轮末合计的指纹：任何一个读数变了才换副本。 */
function turnStamp(usage: TurnUsage): string {
  return [
    usage.calls,
    usage.input,
    usage.output,
    usage.cacheRead,
    usage.cacheWrite,
    usage.totalTokens,
    usage.cost,
    usage.durationMs,
    usage.models.join(','),
  ].join('|')
}

/**
 * 给轮末那条挂上合计 —— 挂的是**副本**，原 `ChatItem` 保持可复用。
 * 同一份合计重复挂时复用上次的副本，避免每帧造一个新对象让 memo 失效。
 */
function applyTurnUsage(item: ChatItem, usage: TurnUsage): ChatItem {
  const stamp = turnStamp(usage)
  const hit = turnCache.get(item)
  if (hit && hit.stamp === stamp) return hit.item
  const next: ChatItem = { ...item, turnUsage: usage }
  turnCache.set(item, { stamp, item: next })
  return next
}

/**
 * Build the conversation the window renders.
 *
 * `streamingMessage` is `agent.state.streamingMessage` — present only while a
 * response is being generated, and not yet part of `messages`.
 *
 * **结构共享**（照 DSH 的 node store，用户 2026-10-20）：没变的用户/助手消息复用
 * **同一个 `ChatItem` 对象**，所以流式时每帧 `Message` 的 `memo` 仍然生效 ——
 * 只重画真正在变的那一条。否则每帧全量新建对象，几百条历史会跟着一起重画、
 * 一起重新解析 markdown（"长会话卡"的另一半原因，跟分页是两件事）。
 */
export function buildTranscript(
  messages: readonly AgentMessage[],
  streamingMessage?: AgentMessage | null,
): ChatItem[] {
  // Tool results arrive as their own messages; index them so a call can show its
  // outcome without the caller having to thread state through.
  const results = new Map<string, ToolResultMessage>()
  for (const message of messages) {
    if (message.role === 'toolResult') {
      const result = message as ToolResultMessage
      results.set(result.toolCallId, result)
    }
  }

  const items: ChatItem[] = []

  // 一轮 = 一次提问到停下来之间的一串 assistant 消息（工具循环会有好几条）。
  // 合计只挂在轮末那一条上，界面就只在轮末显示一次花费。
  let turnMessages: AssistantMessage[] = []
  let turnItems: ChatItem[] = []
  const flushTurn = () => {
    if (turnMessages.length === 0) return
    const last = turnItems[turnItems.length - 1]
    // 这些 item 可能是缓存复用来的，**不许就地改**；轮末那条换成挂了合计的副本。
    if (last) {
      const withUsage = applyTurnUsage(last, aggregateTurn(turnMessages))
      if (withUsage !== last) items[items.length - 1] = withUsage
    }
    turnMessages = []
    turnItems = []
  }

  let index = 0
  for (const message of messages) {
    if (message.role === 'user') {
      flushTurn()
      items.push(userItemCached(message, index))
    } else if (message.role === 'assistant') {
      const item = assistantItemCached(message as AssistantMessage, results, index)
      items.push(item)
      turnMessages.push(message as AssistantMessage)
      turnItems.push(item)
    }
    // System and toolResult messages are not conversation turns.
    index += 1
  }

  if (streamingMessage && streamingMessage.role === 'assistant') {
    // `index: -1` —— 它还没进 transcript，所以不能对它做"重新生成/编辑"。
    // 这一条**永远新建**：它每帧都在变（缓存它没有意义）。
    const item = assistantItem(streamingMessage as AssistantMessage, results, true, -1)
    items.push(item)
    // 生成中的那条也算进这一轮：花费与耗时在跑的时候就往上走。
    turnMessages.push(streamingMessage as AssistantMessage)
    turnItems.push(item)
  }
  flushTurn()

  return items
}

/** 把一轮里的若干次 LLM 调用合成一份合计。 */
function aggregateTurn(messages: readonly AssistantMessage[]): TurnUsage {
  const usages = messages.map((m) => m.usage).filter((u): u is Usage => !!u)
  // 用**响应里**的模型名（`responseModel` 优先）：端点回的是上游真名，
  // 请求里那个是别名 —— 用户看到真名才知道钱花在谁身上。
  const models = [
    ...new Set(messages.map((m) => m.responseModel ?? m.model).filter((m): m is string => !!m)),
  ]
  const last = messages[messages.length - 1]
  const wall = last
    ? (last as AssistantMessage & { eidonTurnDurationMs?: unknown }).eidonTurnDurationMs
    : undefined
  return {
    calls: messages.length,
    ...sumUsage(usages),
    models,
    durationMs: messages.reduce((n, m) => n + (m.durationMs ?? 0), 0),
    ...(typeof wall === 'number' && Number.isFinite(wall) && wall > 0
      ? { wallDurationMs: wall }
      : {}),
  }
}

/** 毫秒 → 人话（`840ms` / `1.4s` / `2m01s`）。 */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`
  const seconds = ms / 1000
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  const m = Math.floor(seconds / 60)
  const s = Math.round(seconds - m * 60)
  return `${m}m${String(s).padStart(2, '0')}s`
}
