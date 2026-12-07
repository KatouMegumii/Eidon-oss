/**
 * Agent session store (P7).
 *
 * Owns the one `Agent` instance, translates its event stream into React state,
 * and exposes exactly what the window needs. The transcript stays the single
 * source of truth: this store never mirrors messages, it re-derives the view
 * (`buildTranscript`) whenever the agent reports progress.
 */
import { create } from 'zustand'
import type { Agent, AgentMessage } from '@earendil-works/pi-agent-core'
import type { ImageContent } from '@earendil-works/pi-ai'
import type { EndpointModel } from '../lib/aiEndpointApi'
import { AppInvokeError } from '../lib/invoke'
import {
  agentRunApi,
  agentSessionApi,
  newSessionId,
  type AgentRunStatus,
  type AgentSession,
} from '../lib/agentSessionApi'
import { piBusy } from '../lib/ai/agentBusy'
import { createAgent, internalModel, type ApprovalRequest } from '../lib/ai/agent'
import { toolsForMode, type AgentMode } from '../lib/ai/modes'
import { agentTools } from '../lib/ai/builtinTools'
import { currentView } from '../lib/ai/currentView'
import type { Project } from '../lib/projectApi'
import { queryClient } from '../lib/queryClient'
import { queryKeys } from '../lib/queryKeys'
import { workspaceNav } from '../lib/workspaceNav'
import { aiEndpointApi, modelsForEndpoint, type AiEndpoint } from '../lib/aiEndpointApi'
import { DEFAULT_ENDPOINT_ID } from '../lib/ai/rustFetch'
import { buildTranscript, type ChatItem } from '../lib/ai/transcript'
import { cancelPendingQuestions } from '../lib/ai/askUser'
import { MAX_REFS, refsForSend, userMessage, type AgentRef } from '../lib/ai/refs'
import { useAiContextStore } from './aiContextStore'
import { runMemoryDistill } from '../lib/ai/memoryDistillRun'
import { applyFirstTokenTimings, recordFirstToken } from '../lib/ai/stepTiming'
import { createToolStartLedger, stampTurnDurationOn } from '../lib/ai/messageStamps'
import {
  fromContextCompositionDto,
  toContextCompositionDto,
  type ContextComposition,
} from '../lib/ai/contextComposition'

/** 排队中的一条消息：文字预览 + 图片附件（界面画缩略图用）。 */
export interface QueuedMessage {
  text: string
  images: Array<{ data: string; mimeType: string }>
  /** pi 消息的时间戳（队列行的稳定 key；老测试没给也能跑）。 */
  timestamp?: number
}

export interface AgentAttachment {
  id: string
  name: string
  mediaType: string
  base64: string
  previewUrl: string
}

/** pi 的思考强度档位；`off` 时不带任何 thinking 参数（默认，保证普通对话路径干净）。 */
export const THINKING_LEVELS = ['off', 'low', 'medium', 'high', 'max'] as const
export type ThinkingLevelValue = (typeof THINKING_LEVELS)[number]

interface AgentStore {
  items: ChatItem[]
  /**
   * 最近一次请求的上下文构成（系统 / 工具 / 对话的估算 token）。
   * 只给「上下文已用」卡片的分项用；重开会话后要等下一次请求才会再有。
   */
  contextComposition: ContextComposition | null
  models: EndpointModel[]
  model: string
  modelsLoading: boolean
  thinkingLevel: ThinkingLevelValue
  /**
   * 分析 / 搭建 / 先出方案。
   *
   * 它决定**给不给写工具**（见 `lib/ai/modes.ts`）：分析与方案模式下模型手里
   * 根本没有 `apply_canvas_patch`，所以"只读"是能力约束，不是提示词请求。
   */
  mode: AgentMode
  attachments: AgentAttachment[]
  /**
   * 待发的 `@` 引用（数据集 / 页面）。与附件同一层：发出去就清空、切会话跟着草稿走。
   * 挑的那一刻就把 id 记下来 —— 名字会改，id 不会。
   */
  refs: AgentRef[]
  streaming: boolean
  /**
   * 这一轮开始的墙上时间（毫秒）；`null` = 没在跑。
   *
   * `RunningStatus` 用它算 `Eidosing，用时 12秒 ···`。放在 store 而不是组件里：
   * 一轮可能跨组件重挂载（切会话再切回来），组件内计时会从 0 重来。
   */
  liveRunStartedAt: number | null
  /**
   * 正在打开另一段会话（DSH 的 `settling`）。
   *
   * 一旦为 true：旧 transcript 立即撤下，对话区只显示一行 `载入历史…`，
   * 输入卡隐藏（`visibility:hidden`），直到 `agentSessionApi.load` 返回。
   * 标题用列表里的摘要**先**写上，别让顶栏停在上一个会话的标题上。
   */
  sessionLoading: boolean
  /** Send-level failures only (no model chosen, IPC failed). Provider failures
   *  arrive as a message with `error` set, and render in place. */
  error: string | null

  /** 当前会话 id；`null` = 还没落过库（第一条消息发出时才分配）。 */
  sessionId: string | null
  /**
   * 这段对话归属哪个项目（`null` = 从首页发起的全局对话）。
   *
   * 在**创建那一刻**取（那时用户正处在某个项目/页面里），之后不再变 —— 归属该由
   * "它从哪儿开始"决定，不该因为后来在别处打开就漂移。
   */
  sessionProjectId: string | null
  /** 当前会话标题（由第一条用户消息推导，见 `deriveSessionTitle`）。 */
  sessionTitle: string
  /** 会话列表（浮窗里那个选择器）。 */
  sessions: AgentSession[]
  /** 已初始化过（拉过列表 + 恢复过最近一次会话），避免每次开窗都重来。 */
  initialized: boolean
  /** 正在等用户点头的那次工具调用（`permission: 'ask'`）。 */
  pendingApproval: ApprovalRequest | null
  /**
   * 已经**排队**、还没被注入的消息（pi 的 followUp 队列）。
   *
   * 如实显示而不是乐观地塞进对话流：排队消息是在**这一轮跑完**之后才作为下一轮开始的，
   * 先画成普通消息等于骗用户"它已经看到了"。
   */
  queued: QueuedMessage[]

  loadModels: (endpointId?: string) => Promise<void>
  /** 配好的 AI 端点；当前选中的是 `endpointId`。 */
  endpoints: AiEndpoint[]
  endpointId: string
  loadEndpoints: () => Promise<void>
  setEndpoint: (id: string) => void
  setModel: (model: string) => void
  setThinkingLevel: (level: ThinkingLevelValue) => void
  setMode: (mode: AgentMode) => void
  addAttachments: (files: File[]) => Promise<void>
  removeAttachment: (id: string) => void
  /** 直接替换待发附件（切换会话恢复该会话的草稿时用）。 */
  setAttachments: (attachments: AgentAttachment[]) => void
  /** 加一条 `@` 引用（同 kind + id 已在里面就不重复加）。 */
  addRef: (ref: AgentRef) => void
  removeRef: (kind: AgentRef['kind'], id: string) => void
  /** 直接替换待发引用（编辑历史消息时还原）。 */
  setRefs: (refs: AgentRef[]) => void
  /** 空闲时=发一条新消息；**生成中=排队**（pi 的 followUp 队列，本轮结束后作为下一轮）。 */
  send: (text: string, opts?: { replaceFrom?: number }) => Promise<void>
  /** 删掉第 index 条排队消息。 */
  removeQueued: (index: number) => void
  /**
   * 改一条排队消息的文字（照 DSH 的 QueueDock：**行内编辑**，不是撤回输入框）。
   *
   * 只对纯文本行开放：带图片的队列项在界面上禁用编辑（DSH 同口径 —— 它那条
   * `queue.edit.unsupported` 就是"包含非文本内容，暂不支持编辑"）。
   */
  editQueued: (index: number, text: string) => void
  /** 把第 index 条（不给 = 全部）排队消息改成**插话**，立刻注入当前这一轮。 */
  steerQueued: (index?: number) => void
  /** 丢掉最后一条回答重跑（transcript 截到最后一个 user 消息）。 */
  regenerate: () => Promise<void>
  /**
   * 把一条历史用户消息的图片还原成待发附件（文字由调用方放回输入框）。
   * 历史**不动**；真正的替换发生在下一次 `send({ replaceFrom })`。
   */
  restoreAttachments: (images: ReadonlyArray<{ data: string; mimeType: string }>) => void
  /** 「先出方案」模式下：切到搭建模式，并把"开始执行"发出去。 */
  stop: () => void
  clear: () => void
  /**
   * 开一段新对话并打开浮窗（首页/侧栏那枚「新会话」）。
   *
   * 单独成一个动作而不是让页面自己拼 `clear()` + 导航：
   * "新会话"是一个**意图**，页面不该知道它由哪两步组成（One Action, One Place）。
   */
  newSession: () => void
  /**
   * 从**这一轮**分叉出一段新对话（对话页动作行那枚「分支」）。
   *
   * `itemIndex` = 那一轮最后一条助手消息在 `agent.state.messages` 里的下标，
   * 只复制到它为止（含），所以新会话停在那一轮的结尾。
   * **不改当前会话**：由调用方导航到新 id，地址 → store 那条 effect 会完成切换。
   * 返回新会话 id；失败 / 没有可复制的消息时是 `null`。
   */
  branchAt: (itemIndex: number) => Promise<string | null>
  /**
   * 给"还没落库的新对话"选一个项目（用户 2026-10-19：项目要能选）。
   *
   * 只在**创建之前**有意义：归属在创建那一刻写定，之后不随选择漂移
   * （见迁移 046 的注释）。已经建好的会话调用它会被忽略。
   */
  setSessionProject: (projectId: string | null) => void

  /** 拉会话列表，并**恢复最近一次会话**（"重开还在"）。 */
  init: () => Promise<void>
  /** 拉列表；返回刚拉到的列表（`init` 要用，失败时是空数组）。 */
  loadSessions: () => Promise<AgentSession[]>
  /** 用户对确认卡片的回答（同意 / 拒绝）。 */
  resolveApproval: (approved: boolean) => void
  switchSession: (sessionId: string) => Promise<void>
  deleteSession: (sessionId: string) => Promise<void>
  renameSession: (sessionId: string, title: string) => Promise<void>
}

let agent: Agent | null = null

/**
 * 轮末的记忆蒸馏（后台整理：攒够轮数才动，失败静默 —— 规则见 `memoryDistillRun`）。
 *
 * 写成模块级函数而不是塞进 store 里：`useAgentStore` 那个巨函数已经贴着棘轮上限，
 * 而这件事跟 store 的状态机没有耦合（读一次当前会话就够了）。
 */
function distillAfterRun(): void {
  const state = useAgentStore.getState()
  void runMemoryDistill({
    sessionId: state.sessionId,
    messages: agent?.state.messages ?? [],
    modelId: state.model,
    endpointId: state.endpointId,
    protocol: currentProtocol(),
  })
}

/**
 * 模型列表**按端点**取（不同端点提供的模型不一样；拉不到就用手填的默认模型）。
 *
 * 列表里没有这个端点（还没读过 / 刚在设置里新建）→ 先刷一次端点表；刷完选中的端点
 * 可能被纠正到第一个（见 `loadEndpoints`），所以显式传入的 id 优先。
 * 放在 store 外面：`useAgentStore` 那个巨函数有行数上限（`functionSize.test`）。
 */
async function modelsForSelectedEndpoint(endpointId?: string) {
  const store = useAgentStore.getState
  if (!store().endpoints.some((e) => e.id === (endpointId ?? store().endpointId))) {
    await store().loadEndpoints()
  }
  const id = endpointId ?? store().endpointId
  const endpoint = store().endpoints.find((e) => e.id === id)
  if (!endpoint) throw new Error('还没有配置 AI 端点（请先在 设置 → 模型 API 添加）')
  return modelsForEndpoint(endpoint, (eid) => aiEndpointApi.models(eid))
}

/** 当前选中端点的协议（端点列表还没读到时按 Anthropic —— 历史上只有它）。 */
function currentProtocol() {
  const { endpoints, endpointId } = useAgentStore.getState()
  return endpoints.find((e) => e.id === endpointId)?.protocol ?? 'anthropic'
}
/**
 * 已经排进 pi 的 `followUp`、**还没被消费**的消息 —— 界面队列的唯一来源。
 *
 * 为什么不读 `peekQueuedMessages()`：它按 `followUpMode` 只回"下一轮会取走的那几条"，
 * 而且只要有 steering 待注入就**整个让位给 steering**。要显示"全部排队消息"，
 * 只能自己持有这份列表；消费的判定靠对象身份（pi 会把同一个对象塞进 transcript）。
 */
let queuedFollowUps: AgentMessage[] = []
/**
 * 会话切换的序号：连续点 A → B 时，只让最后一次的 load 落地。
 * 没有它，A 的慢响应会把 B 已经打开的对话覆盖掉。
 */
let sessionSwitchToken = 0
/**
 * 每个请求的首 token 到达时刻（键 = `message.timestamp`，即请求开始）。
 *
 * 只在内存里：量到之后会写回消息对象（见 `applyFirstTokenTimings`），
 * 所以重开会话还能算速度；这张表本身是"这一轮正在跑的读数"。
 */
const firstTokenAt = new Map<number, number>()
/** 待确认那次的 resolver。放在 state 外面：它是"这一轮"的临时通道，不是界面状态。 */
let approvalResolver: ((approved: boolean) => void) | null = null

/**
 * 放掉一次待确认（同意 / 拒绝 / 取消都走这里）。
 *
 * 先摘 resolver 再回答 —— 否则重入会 resolve 两次。
 * 顺手放掉挂着的提问：确认通道与提问都是"这一轮的临时通道"，停止 / 切会话 / 清空
 * 一律经 `resolveApproval`，所以提问的取消挂在这里，不必再开第四个调用点。
 * 不这么做的话，`ask_user_question` 会永远挂在 `await` 上。
 */
function settleApproval(approved: boolean): void {
  const resolve = approvalResolver
  approvalResolver = null
  resolve?.(approved)
  cancelPendingQuestions()
}

let counter = 0
const nextId = () => `att-${Date.now().toString(36)}-${(counter += 1)}`

/** 排队消息的文本（用于"待注入"那一条提示）。 */
function messageText(message: AgentMessage): string {
  const content = (message as { content?: unknown }).content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((b): b is { type: 'text'; text: string } => (b as { type?: string })?.type === 'text')
    .map((b) => b.text)
    .join('')
}

/** 队列里的一条消息 → `{ text, images }`（图片给 dock 画缩略图）。 */
function queuedMessage(message: AgentMessage): QueuedMessage {
  const content = (message as { content?: unknown }).content
  const images = Array.isArray(content)
    ? content
        .filter(
          (block): block is { type: 'image'; data: string; mimeType: string } =>
            (block as { type?: string })?.type === 'image',
        )
        .map((block) => ({ data: block.data, mimeType: block.mimeType }))
    : []
  return { text: messageText(message), images, timestamp: message.timestamp }
}

/** 会话标题 = 第一条用户消息的前若干字（不额外调一次模型去起名）。 */
export function deriveSessionTitle(firstUserText: string): string {
  const text = firstUserText.trim().replace(/\s+/g, ' ')
  if (!text) return '新对话'
  return text.length > 24 ? `${text.slice(0, 24)}…` : text
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('读取文件失败'))
    reader.readAsDataURL(file)
  })
}

/**
 * 启动恢复的入口：只做一次，然后把"最近一段（跑一半重开还在）"交给
 * `restoreRecentSession`。放在 create 外面：`useAgentStore` 那个巨函数顶到
 * 行数上限了（`functionSize.test.ts`）。
 */
async function startSessionRestore(
  get: () => AgentStore,
  set: (partial: Pick<AgentStore, 'initialized'>) => void,
): Promise<void> {
  if (get().initialized) return
  set({ initialized: true })
  await restoreRecentSession(get)
}

/**
 * 拉会话列表 → 恢复最近一段**在用的**（归档的不自动打开）。
 *
 * 拉列表要一次 IPC，这期间用户完全可能已经点了「新会话」——`clear()` 会推进
 * `sessionSwitchToken`。序号变了就说明"不要旧会话"，此时再把上一次恢复回来，
 * 就成了"点新会话却跳回上一段"（用户 2026-11-06）。
 */
async function restoreRecentSession(get: () => AgentStore): Promise<void> {
  const token = sessionSwitchToken
  const sessions = await get().loadSessions()
  if (token !== sessionSwitchToken) return
  // 归档的会话不自动打开：它们是"收起来的"，重开该落在最近一段**在用的**上。
  const recent = sessions.find((s) => !s.archived)
  if (recent) await get().switchSession(recent.id)
}

/**
 * 从某一轮分叉：在**库里**复制到那一条（含），再把新会话放进列表与侧栏缓存。
 *
 * 复制交给后端（消息是 pi 的 AgentMessage，Rust 只搬运不解释）。**不改当前会话**：
 * 导航由页面做，地址 → store 那条 effect 会完成切换。
 *
 * 放 create 外面：`useAgentStore` 那个巨函数已经顶到行数上限（`functionSize.test.ts`）。
 */
async function branchSessionAt(
  get: () => AgentStore,
  set: (partial: Pick<AgentStore, 'sessions'>) => void,
  itemIndex: number,
): Promise<string | null> {
  const id = get().sessionId
  if (!id || itemIndex < 0) return null
  const forked = await agentSessionApi.fork(id, newSessionId(), itemIndex + 1)
  if (!forked) return null
  set({ sessions: [forked, ...get().sessions.filter((x) => x.id !== forked.id)] })
  workspaceNav().upsertSession(forked)
  return forked.id
}

/** 列表回填 + "当前这段"的标题（侧栏可能刚改名 / 归档，2026-11-06）。 */
function patchSessions(state: AgentStore, sessions: AgentSession[]): Partial<AgentStore> {
  const mine = state.sessionId ? sessions.find((x) => x.id === state.sessionId) : undefined
  return mine ? { sessions, sessionTitle: mine.title } : { sessions }
}

/**
 * `@` 待发引用的三条动作。
 *
 * 抽在 `create` 外面：巨函数棘轮只许变小（`functionSize.test.ts`），
 * 而这三条与 store 其余部分没有共享状态，只是读写 `refs` 这一格。
 */
function refActions(
  set: (part: Partial<AgentStore> | ((state: AgentStore) => Partial<AgentStore>)) => void,
) {
  return {
    addRef: (ref: AgentRef) =>
      set((s) =>
        s.refs.some((r) => r.kind === ref.kind && r.id === ref.id)
          ? s
          : { refs: [...s.refs, ref].slice(0, MAX_REFS) },
      ),
    removeRef: (kind: AgentRef['kind'], id: string) =>
      set((s) => ({ refs: s.refs.filter((r) => !(r.kind === kind && r.id === id)) })),
    setRefs: (refs: AgentRef[]) => set({ refs: refs.slice(0, MAX_REFS) }),
  }
}

export const useAgentStore = create<AgentStore>((set, get) => {
  let frame: number | null = null
  /** 上一次看到的"本轮那条用户消息"的 timestamp：用于判断新一轮已经开始了。 */
  let lastLiveUserTimestamp: number | undefined
  /** 工具派发时刻的账本（规则在 `lib/ai/toolStarts`，这里只留一行）。 */
  const stampToolStarts = createToolStartLedger()

  /** 把这一轮的墙上时间写到最后的 assistant 消息上（规则在 `lib/ai/messageStamps`）。 */
  const stampTurnDuration = () => {
    if (!agent || get().sessionLoading) return
    stampTurnDurationOn(agent.state.messages, get().liveRunStartedAt)
  }

  const flush = (force = false) => {
    if (!agent) return
    // 正在换会话：旧 agent 的流式事件/旧 transcript 一律不许把画面拉回去。
    // 只有 switchSession 载入完成时的 `flush(true)` 可以落下新内容。
    if (get().sessionLoading && !force) return
    const messages = agent.state.messages

    // 一轮刚跑完：把墙上时间写到最后一条 assistant 上（DSH 的 `已完成，用时`）。
    const wasStreaming = get().streaming
    if (wasStreaming && !agent.state.isStreaming) stampTurnDuration()
    /**
     * 队列对账：`peekQueuedMessages()` 是 pi 眼里"还没被取走"的消息。
     *
     * 它**只给一部分**：`one-at-a-time` 下只回**队首**一条；有 steering 时还会整个
     * 让位给 steering。所以不能拿它当真值集合，只能当"队首锚"：
     *   · 空 ⇒ 没有排队的了，清空；
     *   · 找到第一条仍在 peek 里的排队消息，它前面的都是已经出队的，摘掉；
     *   · 一条都不包含 ⇒ 它此刻给的是 steering，**别动**我们的列表。
     */
    if (queuedFollowUps.length > 0) {
      const peeked = agent.peekQueuedMessages()
      if (peeked.length === 0) {
        queuedFollowUps = []
      } else {
        const current = new Set<object>(peeked)
        const firstStillQueued = queuedFollowUps.findIndex((message) => current.has(message))
        // >0 = 队首已经被取走（一条一轮），只摘掉出队的那几条；0 / -1 都不动。
        if (firstStillQueued > 0) queuedFollowUps = queuedFollowUps.slice(firstStillQueued)
      }
    }
    // 把这一轮量到的首 token 等待补到消息上 —— 视图与落库共用同一份读数。
    applyFirstTokenTimings(messages, firstTokenAt)

    /**
     * 运行中的计时起点。
     *
     * 以**这一轮最后一条 user 消息**的 timestamp 为"新一轮"的锚：排队的消息被取走、
     * 变成下一轮时 timestamp 会变，计时自然从 0 开始。一轮结束立即清空。
     */
    const lastUser = [...messages].reverse().find((m) => m.role === 'user')
    let liveRunStartedAt = get().liveRunStartedAt
    if (!agent.state.isStreaming) {
      lastLiveUserTimestamp = undefined
      liveRunStartedAt = null
    } else if (lastUser !== undefined && lastUser.timestamp !== lastLiveUserTimestamp) {
      lastLiveUserTimestamp = lastUser.timestamp
      liveRunStartedAt = Date.now()
    }

    stampToolStarts(messages, agent.state.streamingMessage)

    set({
      items: buildTranscript(messages, agent.state.streamingMessage),
      streaming: agent.state.isStreaming,
      queued: queuedFollowUps.map(queuedMessage),
      liveRunStartedAt,
    })
  }

  /** 当前排队消息的原始 AgentMessage（改/删/插话都要按原对象重排队列）。 */
  const queuedMessages = (): AgentMessage[] => queuedFollowUps.slice()

  /** 清空 followUp 队列后按给定顺序重新压回去（pi 只有整体清空，没有单条删除）。 */
  const requeue = (items: AgentMessage[]) => {
    if (!agent) return
    agent.clearFollowUpQueue()
    queuedFollowUps = items.slice()
    for (const item of items) agent.followUp(item)
    flush()
  }

  /**
   * Streaming produces a delta per token; re-rendering (and re-parsing markdown)
   * on each one is what made the previous panel crawl on long answers. Coalesce
   * to one update per frame, but always flush at the end of a run so the final
   * state is never left pending.
   */
  const schedule = () => {
    if (frame !== null) return
    frame = requestAnimationFrame(() => {
      frame = null
      flush()
    })
  }

  const ensureAgent = (modelId: string): Agent => {
    if (!agent) {
      agent = createAgent({
        modelId,
        // 每次请求现读，中途切模式立即生效（提示词那一段）。
        getMode: () => get().mode,
        // 同理：中途换端点立即生效。
        getEndpointId: () => get().endpointId,
        protocol: currentProtocol(),
        // 确认通道：会改用户东西的工具在真正跑之前 await 这一次点头。
        requestApproval: (request) =>
          new Promise<boolean>((resolve) => {
            approvalResolver = resolve
            set({ pendingApproval: request })
          }),
        // 「自动」档：现读，中途切档立即生效。
        getAutoApproveWrites: () => get().mode === 'auto',
        // 上下文分项：每次请求前由 pi 的 onPayload 报一份估算。
        onContextComposition: (composition) => set({ contextComposition: composition }),
      })
      agent.subscribe((event) => {
        if (event.type === 'message_update') {
          const update = event.assistantMessageEvent
          if (
            update &&
            (update.type === 'text_delta' ||
              update.type === 'thinking_delta' ||
              update.type === 'toolcall_delta')
          ) {
            recordFirstToken(firstTokenAt, event.message.timestamp)
          }
        }
        if (event.type === 'agent_end') {
          if (frame !== null) {
            cancelAnimationFrame(frame)
            frame = null
          }
          // 不依赖 `agent.state.isStreaming` 的时序：agent_end 就是这一轮的终点。
          stampTurnDuration()
          flush()
          // 一轮跑完才落库：写的是**整份 transcript**（见迁移 042 的注释）。
          // 失败只记错误，不打断对话 —— 存不上不该让这一轮白跑。
          void persist().finally(distillAfterRun) // 落库后再顺手蒸馏记忆（后台、静默）
          // 运行记录另写一行（见迁移 044）：它**不会被 transcript 的截断改写**，
          // 所以"重新生成 / 编辑重发"丢掉的那几轮，账上还在。
          void recordRun()
        } else {
          schedule()
        }
      })
    }
    return agent
  }

  /** 把当前 transcript 整份写回库（会话不存在就新建）。 */
  /**
   * 这一轮的结局。
   *
   * 从**最后一条 assistant 消息的 stopReason** 推：被中断是 `aborted`、模型报错是
   * `error`，其余都算跑完了。不去猜"用户是不是不满意"——那是人的判断，不是状态的判断。
   */
  const runStatus = (): AgentRunStatus => {
    const messages = agent?.state.messages ?? []
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i] as { role?: string; stopReason?: string }
      if (m.role !== 'assistant') continue
      if (m.stopReason === 'error') return 'failed'
      if (m.stopReason === 'aborted') return 'cancelled'
      return 'done'
    }
    return 'done'
  }

  /** 这一轮的起点。`send` 时记下，`agent_end` 时用来算墙上时间。 */
  let runStartedAt = 0

  /**
   * 写一条运行记录。
   *
   * 与 `persist()` 刻意分开：`persist` 写的是"这段对话现在的内容"，会被截断改写；
   * 这里写的是"实际发生过什么"，只追加。两者语义不同，所以不合并成一次调用。
   */
  const recordRun = async () => {
    if (get().sessionLoading) return // 旧会话的 agent_end 可能在切换途中到达：别记到新会话名下
    const id = get().sessionId
    if (!id) return
    const lastTurn = buildTranscript(agent?.state.messages ?? [])
      .filter((item) => item.turnUsage)
      .pop()?.turnUsage
    const status = runStatus()
    try {
      await agentRunApi.record({
        session_id: id,
        status,
        started_at: runStartedAt || Math.floor(Date.now() / 1000),
        duration_ms: lastTurn && lastTurn.durationMs > 0 ? lastTurn.durationMs : null,
        tokens: lastTurn && lastTurn.totalTokens > 0 ? lastTurn.totalTokens : null,
        model: lastTurn?.models[0] ?? null,
        endpoint_id: get().endpointId || null,
        // 失败时把模型看到的那句话留下来（后端会截断）—— 排查"为什么这次不对"就靠它。
        error: status === 'failed' ? (get().error ?? '模型调用失败') : null,
      })
    } catch {
      // 记不上不该打断对话，也不该盖掉真正的错误。
    }
  }

  const persist = async () => {
    if (!agent) return
    // 同上：切会话途中不要用旧 transcript 覆盖新会话。
    if (get().sessionLoading) return
    const messages = agent.state.messages
    if (messages.length === 0) return
    const id = get().sessionId
    if (!id) return

    try {
      // 这一轮的花费/耗时从视图模型里取 —— 它就是"轮末那一行"用的同一份数字，
      // 不另算一遍（两处算迟早会不一样）。
      const lastTurn = buildTranscript(messages)
        .filter((item) => item.turnUsage)
        .pop()?.turnUsage

      const saved = await agentSessionApi.save({
        session_id: id,
        title: get().sessionTitle,
        project_id: get().sessionProjectId,
        // 模型设置属于**这段对话**：每轮都跟着存，换会话才谈得上还原。
        model: get().model || null,
        thinking_level: get().thinkingLevel,
        // 最近一次请求的上下文分项：跟会话一起落库，重开立刻能画（null = 不动）。
        context_composition: toContextCompositionDto(get().contextComposition),
        messages,
        run: {
          status: runStatus(),
          // **0 等于"没拿到"，不是"没花"** —— 一次真实调用总会报点什么，
          // 所以 0 只可能是"provider 没给"。首页显示"0 token"会误导，
          // 记 null 才是"不知道"。
          duration_ms: lastTurn && lastTurn.durationMs > 0 ? lastTurn.durationMs : null,
          tokens: lastTurn && lastTurn.totalTokens > 0 ? lastTurn.totalTokens : null,
        },
      })
      set((s) => ({
        // 列表里就地更新，不必为了一个标题/计数重拉整张表
        sessions: [saved, ...s.sessions.filter((x) => x.id !== saved.id)],
      }))
      // 侧栏按项目缓存的那份也要跟着更新，否则"刚聊完的那段"在侧栏里看不见
      // （2026-10-19 用户报过：会话在页面上，侧栏却没有）。
      workspaceNav().upsertSession(saved)
    } catch (err) {
      set({ error: err instanceof AppInvokeError ? err.message : '会话保存失败' })
    }
  }

  /** 新会话 / 没有存档的会话用哪套设置：默认模型（列表第一个）+ 推理关。 */
  const defaultSettings = () => ({
    model: get().models[0]?.id ?? '',
    thinkingLevel: 'off' as ThinkingLevelValue,
  })

  /** 库里读回来的 `thinking_level` 是 string，得先收窄再落进 state。 */
  const isThinkingLevel = (value: unknown): value is ThinkingLevelValue =>
    typeof value === 'string' && (THINKING_LEVELS as readonly string[]).includes(value)

  /**
   * 新会话继承哪一套设置（照 DSH 的 `agentDefaultModel`）。
   *
   * DSH 把"上一次的选择"存成**下一次的默认**（provider / model / reasoningEffort 写进
   * profile），新 agent 读它；会话级选择只在那一段里优先。所以"新会话回到第一个模型 +
   * 推理关"不是 DSH 的行为 —— 那段默认只留给**从未选过**的会话。
   *
   * 这里的优先级：
   *   ① 正处在某段会话里 ⇒ 就是它（用户正在用的那套）；
   *   ② 不在会话里（首页 / 别的页面）⇒ 最近一次会话的记录（`sessions[0]`）；
   *   ③ 项目再看一眼当前视野：正看着某个项目就以它为准。
   */
  const inheritedSessionDefaults = (): {
    model: string
    thinkingLevel: ThinkingLevelValue
    projectId: string | null
  } => {
    const state = get()
    const inSession = state.sessionId !== null
    const recent = state.sessions[0]
    return {
      model: inSession ? state.model : (recent?.model ?? ''),
      thinkingLevel: inSession
        ? state.thinkingLevel
        : isThinkingLevel(recent?.thinking_level)
          ? recent.thinking_level
          : 'off',
      // 会话必须有归属（用户 2026-10-21）：继承不到就退到第一个项目。
      // 一个项目都没有时才留空 —— 那时菜单里只有「新建项目…」。
      projectId:
        state.sessionProjectId ??
        currentView().project?.id ??
        recent?.project_id ??
        queryClient.getQueryData<Project[]>(queryKeys.projects())?.[0]?.id ??
        null,
    }
  }

  /** 继承来的模型要在**当前**列表里才认（换过端点 / 模型下线时退回默认）。 */
  const modelFor = (candidate: string): string => {
    const models = get().models
    if (candidate !== '' && (models.length === 0 || models.some((m) => m.id === candidate))) {
      return candidate
    }
    return models[0]?.id ?? ''
  }

  /**
   * 把**当前这段**的模型设置当场写进库。
   *
   * 不能等一轮跑完才写：用户换完模型直接切走会话，切回来就变回旧的 ——
   * 那正是"设置看起来是通用的"（2026-10-19 用户第二次报）。
   * 新会话的第一条消息还没落库时 `updateSettings` 命中 0 行，不是错误：
   * 这一轮结束的 `persist()` 会把设置一起写进去。
   */
  const saveSessionSettings = () => {
    const id = get().sessionId
    if (!id) return
    const model = get().model
    const thinkingLevel = get().thinkingLevel
    void agentSessionApi
      .updateSettings({ session_id: id, model: model || null, thinking_level: thinkingLevel })
      .then((updated) => {
        if (!updated) return
        // 列表里那份也跟上（切回来时读的是库，这里只是别留脏数据）
        set((s) => ({
          sessions: s.sessions.map((x) =>
            x.id === id ? { ...x, model: model || null, thinking_level: thinkingLevel } : x,
          ),
        }))
      })
      .catch(() => {
        // 存不上不打断对话：下一轮 `persist()` 还会整份再写一次。
      })
  }

  return {
    open: false,
    items: [],
    models: [],
    model: '',
    endpoints: [],
    endpointId: DEFAULT_ENDPOINT_ID,
    modelsLoading: false,
    thinkingLevel: 'off',
    mode: 'approve',
    attachments: [],
    refs: [],
    streaming: false,
    liveRunStartedAt: null,
    sessionLoading: false,
    error: null,
    sessionId: null,
    sessionProjectId: null,
    sessionTitle: '新对话',
    sessions: [],
    initialized: false,
    pendingApproval: null,
    queued: [],
    contextComposition: null,

    loadModels: async (endpointId) => {
      if (get().models.length > 0 || get().modelsLoading) return
      set({ modelsLoading: true, error: null })
      try {
        const models = await modelsForSelectedEndpoint(endpointId)
        set((s) => ({ models, model: s.model || models[0]?.id || '' }))
      } catch (err) {
        set({ error: err instanceof Error ? err.message : '加载模型列表失败' })
      } finally {
        set({ modelsLoading: false })
      }
    },

    loadEndpoints: async () => {
      try {
        const endpoints = await aiEndpointApi.list()
        const current = get().endpointId
        set({
          endpoints,
          // 选中的端点没了（被删了）就退回第一个，别让界面停在一个不存在的端点上。
          endpointId: endpoints.some((e) => e.id === current)
            ? current
            : (endpoints[0]?.id ?? DEFAULT_ENDPOINT_ID),
        })
      } catch (err) {
        set({ error: err instanceof AppInvokeError ? err.message : '加载端点失败' })
      }
    },

    setEndpoint: (endpointId) => {
      // 换端点 = 模型列表也要跟着换（不同端点提供的模型不一样）。
      set({ endpointId, models: [], model: '' })
      void get().loadModels(endpointId)
    },

    // 这两个是"这段对话**现在**用什么"——改完当场落库，别等下一轮跑完。
    setModel: (model) => {
      set({ model })
      saveSessionSettings()
    },
    setThinkingLevel: (thinkingLevel) => {
      set({ thinkingLevel })
      saveSessionSettings()
    },
    setMode: (mode) => set({ mode }),

    addAttachments: async (files) => {
      const items: AgentAttachment[] = []
      for (const file of files) {
        if (!file.type.startsWith('image/')) continue
        const dataUrl = await readAsDataUrl(file)
        items.push({
          id: nextId(),
          name: file.name,
          mediaType: file.type,
          base64: dataUrl.split(',')[1] ?? '',
          previewUrl: dataUrl,
        })
      }
      if (items.length > 0) set((s) => ({ attachments: [...s.attachments, ...items] }))
    },

    removeAttachment: (id) =>
      set((s) => ({ attachments: s.attachments.filter((a) => a.id !== id) })),

    setAttachments: (attachments) => set({ attachments }),

    ...refActions(set),

    send: async (text, opts) => {
      const content = text.trim()
      const attachments = get().attachments
      if (!content && attachments.length === 0) return

      const images: ImageContent[] = attachments.map((a) => ({
        type: 'image',
        data: a.base64,
        mimeType: a.mediaType,
      }))

      // `@` 引用：发出去的那一刻收口版本（用户正在看 v2 时跟着 v2，不是 latest）。
      const refs = refsForSend(get().refs, useAiContextStore.getState().focused)

      /**
       * 生成中再发 = **排队**（用户 2026-10-20："发送出去的消息排队"）。
       *
       * 交给 pi 的 `followUp` 队列：这一轮跑完之后它才作为下一轮开始（不是插进当前轮）。
       * `queued` 会把它如实显示在输入框上方的队列里，而不是先画进对话流假装已经看到了。
       */
      if (get().streaming || piBusy(agent)) {
        // 纯图片消息也要能排队：不能因为 `content` 为空就把它悄悄丢掉。
        if (!agent || (!content && images.length === 0)) return
        const message = userMessage(content, images, refs)
        agent.followUp(message)
        // 自己记账：`peekQueuedMessages()` 只会给"下一轮取走的那几条"，显示不全。
        queuedFollowUps = [...queuedFollowUps, message]
        set({ attachments: [], refs: [] })
        flush()
        return
      }

      const modelId = get().model
      if (!modelId) {
        set({ error: '尚未选择模型（请先在 设置 → 模型 API 配置端点）' })
        return
      }

      const current = ensureAgent(modelId)
      // 这一轮的起点（墙上时间），给运行记录用。
      runStartedAt = Math.floor(Date.now() / 1000)
      // Both are read per send, not cached at creation: the user can change the
      // model or the thinking level between turns. `internalModel` always
      // declares reasoning so that `off` can be sent as an explicit
      // `thinking: {type:"disabled"}` — see the note there.
      const level = get().thinkingLevel
      current.state.model = internalModel(modelId, { protocol: currentProtocol() })
      current.state.thinkingLevel = level
      // 模式每次发送重新落一遍：分析 / 方案模式下**写工具根本不在手里**。
      current.state.tools = toolsForMode(get().mode, agentTools())

      // Allocate the session on the first message, not when the window opens:
      // opening the assistant and typing nothing should not litter the DB with
      // empty conversations. The title comes from that first message.
      const patch: Partial<AgentStore> = {
        error: null,
        streaming: true,
        attachments: [],
        refs: [],
        liveRunStartedAt: Date.now(),
      }
      if (!get().sessionId) {
        const id = newSessionId()
        patch.sessionId = id
        patch.sessionTitle = deriveSessionTitle(content)
        // 归属：优先用用户在新会话面上**显式选的**那个项目；
        // 没选就取"此刻人在哪儿"（在项目里发起 → 属于那个项目；否则是全局对话）。
        patch.sessionProjectId = get().sessionProjectId ?? currentView().project?.id ?? null
        current.sessionId = id
      }
      set(patch)

      try {
        // 编辑历史消息：点编辑时历史仍然保留，**发送这一刻**才把它及其之后截掉。
        if (opts?.replaceFrom != null) {
          current.state.messages = current.state.messages.slice(0, opts.replaceFrom)
        }
        // Not awaited before the flush: `prompt()` records the user message
        // synchronously, so the window can show it while the model thinks.
        // 先清掉计时锚：flush 看到新的 user 消息就从这个时刻重新计时。
        lastLiveUserTimestamp = undefined
        // 走"整条消息"入口：有引用时 `eidonRefs` 随 transcript 落库，下一轮注入才读得到；
        // 没有引用时消息形状与 `prompt(text, images)` 完全一致（只是没有那个字段）。
        const pending = current.prompt(userMessage(content, images, refs))
        flush()
        await pending
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) })
      } finally {
        flush()
      }
    },

    regenerate: async () => {
      if (!agent || get().streaming || piBusy(agent)) return
      const messages = agent.state.messages
      // 截到最后一个 user 消息为止：它之后的 assistant 与 toolResult 一起丢掉，
      // 否则会留下"孤儿工具结果"，provider 那边直接报错。
      const lastUser = messages.reduce((last, m, i) => (m.role === 'user' ? i : last), -1)
      if (lastUser < 0) return

      agent.state.messages = messages.slice(0, lastUser + 1)
      flush()
      lastLiveUserTimestamp = undefined
      set({ streaming: true, error: null, liveRunStartedAt: Date.now() })
      try {
        // 尾巴是 user 消息 → `continue()` 从它继续（pi 的契约）。
        await agent.continue()
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) })
      } finally {
        flush()
      }
    },

    restoreAttachments: (images) => {
      set({
        attachments: images.map((img, i) => ({
          id: nextId(),
          name: `附件图片 ${i + 1}`,
          mediaType: img.mimeType,
          base64: img.data,
          previewUrl: `data:${img.mimeType};base64,${img.data}`,
        })),
      })
    },

    removeQueued: (index) => {
      if (!agent) return
      const items = queuedMessages()
      if (index < 0 || index >= items.length) return
      requeue(items.filter((_, i) => i !== index))
    },

    editQueued: (index, text) => {
      if (!agent) return
      const items = queuedMessages()
      const target = items[index]
      if (!target) return
      const content = (target as { content?: unknown }).content
      const images = Array.isArray(content)
        ? content.filter(
            (block): block is ImageContent => (block as { type?: string })?.type === 'image',
          )
        : []
      // 新文字替换旧文字，**图片保留**（界面只让纯文本行走进来，这里是防御）。
      items[index] = {
        ...target,
        content: images.length > 0 ? [{ type: 'text', text }, ...images] : text,
      } as AgentMessage
      requeue(items)
    },

    steerQueued: (index) => {
      if (!agent || !get().streaming) return
      const items = queuedMessages()
      const picked = index === undefined ? items : items[index] ? [items[index]] : []
      if (picked.length === 0) return
      // 插话的那几条**离开队列**（它们会被注入当前这一轮，不再是"排队"）。
      queuedFollowUps = items.filter((item) => !picked.includes(item))
      agent.clearFollowUpQueue()
      for (const item of queuedFollowUps) agent.followUp(item)
      for (const item of picked) agent.steer(item)
      flush()
    },

    stop: () => {
      agent?.abort()
      // 取消时把待确认的那次也放掉，否则工具会一直挂在 await 上。
      get().resolveApproval(false)
      schedule()
    },

    resolveApproval: (approved) => {
      set({ pendingApproval: null })
      settleApproval(approved)
    },

    /**
     * 「清空」= 开一段新对话（旧的那段已经在库里，从会话选择器还能回去）。
     * 不删库里的东西 —— 清空是"换个话题"，不是"销毁记录"。
     */
    clear: () => {
      // 取消还在路上的会话切换：别让旧 load 回来把"新对话"覆盖掉。
      sessionSwitchToken += 1
      firstTokenAt.clear()
      queuedFollowUps = []
      // pi 的队列也要清：流式时 reset 会抛错，旧队列会被注进新会话。
      agent?.clearFollowUpQueue()
      get().resolveApproval(false)
      try {
        agent?.reset()
      } catch {
        // pi 在**正在处理**时拒绝 reset（"Agent is already processing"）。
        // 界面状态照样清掉 —— 让一次"新会话"把整页崩掉是不可接受的；
        // 那个 agent 实例会在这一轮结束后被下一次 `ensureAgent` 之前的 reset 收走。
      }
      // 先取继承值，再 reset 状态（`inheritedSessionDefaults` 读的是"清空之前"的 store）。
      const inherited = inheritedSessionDefaults()
      set({
        items: [],
        contextComposition: null,
        error: null,
        attachments: [],
        refs: [],
        // 队列状态也要当场清掉：`queued` 是渲染来源，等下一次 flush 才清会先闪一下旧的。
        queued: [],
        streaming: false,
        liveRunStartedAt: null,
        sessionLoading: false,
        sessionId: null,
        sessionTitle: '新对话',
        // 运行权限不继承：上一段开过「完全权限」，新会话也回到「需批准」。
        mode: 'approve',
        // 项目 / 模型 / 思考档沿用上一段（照 DSH 的 agentDefaultModel）。
        sessionProjectId: inherited.projectId,
        model: modelFor(inherited.model),
        thinkingLevel: inherited.thinkingLevel,
      })
    },
    newSession: () => get().clear(),
    branchAt: (itemIndex) => branchSessionAt(get, set, itemIndex),

    setSessionProject: (projectId) => {
      // 已经有会话了就忽略：归属在创建时写定，不让它中途漂移。
      if (get().sessionId !== null) return
      set({ sessionProjectId: projectId })
    },

    init: () => startSessionRestore(get, set),

    loadSessions: async () => {
      try {
        const sessions = await agentSessionApi.list()
        set((s) => patchSessions(s, sessions))
        return sessions
      } catch (err) {
        // 拉不到列表不该挡着用 —— 大不了这一轮不落库、也没有历史。
        set({ error: err instanceof AppInvokeError ? err.message : '会话列表加载失败' })
        return []
      }
    },

    switchSession: async (sessionId) => {
      const token = (sessionSwitchToken += 1)
      // 旧会话若还挂在一次工具确认上，先放掉；否则旧 agent 会一直 await。
      get().resolveApproval(false)
      /**
       * 先切到 DSH 的 `settling` 壳，再等历史：
       *   · 标题用列表摘要**先**写上（顶栏不停在上一个会话的标题上）；
       *   · 旧 transcript 立即撤下，界面只剩一行 `载入历史…`；
       *   · 输入卡隐藏，避免在还没打开的那段对话里打字。
       */
      const summary =
        get().sessions.find((s) => s.id === sessionId) ?? workspaceNav().findSession(sessionId)
      set({
        sessionLoading: true,
        sessionId,
        sessionTitle: summary?.title ?? '对话',
        sessionProjectId: summary?.project_id ?? null,
        // 会话表没有权限档位：切会话也回到「需批准」，不把上一段授权带过去。
        mode: 'approve',
        contextComposition: null,
        items: [],
        streaming: false,
        liveRunStartedAt: null,
        queued: [],
        pendingApproval: null,
        error: null,
      })
      queuedFollowUps = []
      firstTokenAt.clear()

      try {
        const detail = await agentSessionApi.load(sessionId)
        // A → B 连点：A 的慢响应回来时，B 已经接管了。
        if (token !== sessionSwitchToken) return
        if (!detail) {
          set({ sessionLoading: false, error: '这个会话已经不在了' })
          await get().loadSessions()
          return
        }
        const fallback = defaultSettings()
        const current = ensureAgent(detail.session.model ?? fallback.model)
        current.reset()
        current.state.messages = detail.messages as AgentMessage[]
        // 同一个 id 也交给 provider 做 prompt cache 的会话归属。
        current.sessionId = detail.session.id
        if (frame !== null) {
          cancelAnimationFrame(frame)
          frame = null
        }
        // 载入完成：只有这一次 `flush(true)` 能盖过 `sessionLoading` 的闸门。
        flush(true)
        set({
          sessionLoading: false,
          sessionId: detail.session.id,
          sessionTitle: detail.session.title,
          // 重开这段对话时不用等下一次请求：分项跟着会话一起读回来。
          contextComposition: fromContextCompositionDto(detail.session.context_composition),
          // 历史会话没有"正在跑"的一轮：计时从空开始，等下一次发送再记。
          liveRunStartedAt: null,
          // 续上旧会话时把归属也带回来，否则下一次 persist 会把它写成"全局对话"。
          sessionProjectId: detail.session.project_id,
          // 模型设置属于**这段对话**，切过去就整份还原。
          // 老会话是 null = 没记过（不是"默认模型"）→ 回到默认，**不沿用上一段的选择**，
          // 否则开哪个旧会话都显示同一套设置，看起来还是"全局一份"。
          model: detail.session.model ?? fallback.model,
          thinkingLevel:
            (detail.session.thinking_level as ThinkingLevelValue | null) ?? fallback.thinkingLevel,
          error: null,
        })
      } catch (err) {
        if (token !== sessionSwitchToken) return
        set({
          sessionLoading: false,
          error: err instanceof AppInvokeError ? err.message : '会话读取失败',
        })
      }
    },

    deleteSession: async (sessionId) => {
      try {
        await agentSessionApi.remove(sessionId)
        set((s) => ({ sessions: s.sessions.filter((x) => x.id !== sessionId) }))
        workspaceNav().removeSession(sessionId)
        // 删掉的正是当前这段：回到"新对话"，别让界面停在一个已经不存在的会话上。
        if (get().sessionId === sessionId) get().clear()
      } catch (err) {
        set({ error: err instanceof AppInvokeError ? err.message : '会话删除失败' })
      }
    },

    renameSession: async (sessionId, title) => {
      try {
        const known = workspaceNav().findSession(sessionId)
        const ok = await agentSessionApi.rename(sessionId, title)
        if (!ok) {
          await get().loadSessions()
          return
        }
        await get().loadSessions()
        const updated = get().sessions.find((s) => s.id === sessionId)
        if (updated) workspaceNav().upsertSession(updated)
        else if (known?.project_id) {
          await workspaceNav().reloadProjectSessions(known.project_id)
        }
        if (get().sessionId === sessionId) set({ sessionTitle: title })
      } catch (err) {
        set({ error: err instanceof AppInvokeError ? err.message : '会话改名失败' })
      }
    },
  }
})
