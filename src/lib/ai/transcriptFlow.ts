/**
 * 一轮 → 渲染序列（照 DSH 的 `chat-snapshot-builder` + `process-groups` 的切段）。
 *
 * 为什么不让每条消息自己画自己的过程行：DSH 的组是**跨 step** 的 —— 一轮里
 * 「思考 → 调工具 → 调工具 → 再思考」是一整个组，直到出现正文才封口。按消息切会
 * 切成好几个组头，比不分组更吵。
 *
 * 所以这里产出的是一条**扁平序列**：
 *
 *   [用户消息] [轮级组头] [组] [正文] [组] [正文+页脚] …
 *
 * 正文（`ChatBlock` 里的 text）是**切段的刀**：先把上一组封口，再作为顶层行输出；
 * 同一轮里组可以跨消息延续（中间那几条消息没有正文时）。
 *
 * 纯函数：切段、封口、页脚归属都能单独测。
 */
import type { ChatBlock, ChatItem } from './transcript'
import { summarizeMembers, type GroupMember, type StepSummary } from './processGroups'

/** 展示档位里的"分不分组"（DSH 的 `stepGrouping`）。 */
export type StepGrouping = 'collapsed' | 'history' | 'none'

export interface ProcessGroupInfo {
  /** 稳定键：轮 + 首个成员的位置。 */
  id: string
  turnId: string
  members: GroupMember[]
  summary: StepSummary
  /** 轮已闭合（此后组头读作完成态）。 */
  closed: boolean
  /** 这一组要不要收成组头（`none` 档 / 运行中的轮在 `history` 档下都是摊开）。 */
  grouped: boolean
}

export interface FlowUserEntry {
  kind: 'user'
  key: string
  item: ChatItem
}

export interface FlowHeaderEntry {
  kind: 'header'
  key: string
  turnId: string
  info: TurnProcessInfo
}

export interface FlowGroupEntry {
  kind: 'group'
  key: string
  group: ProcessGroupInfo
}

/**
 * 一条消息的一段正文。
 *
 * 同一条消息可能有多段（正文夹在工具之间），所以键必须带块下标；页脚、错误、停止
 * 只挂在**这一段**（`item` 的最后一段）上。
 */
export interface FlowMessageEntry {
  kind: 'message'
  key: string
  item: ChatItem
  text: string
  /** 这条消息的最后一段：错误 / 停止 / 本轮改动卡片都挂在它下面。 */
  tail: boolean
  footer: boolean
  error: boolean
  stopped: boolean
}

/**
 * 一次**已经答完的提问**（`ask_user_question` 的成功结果）。
 *
 * 单独一类、不并进过程组：问答是一次交互的收尾，DSH 也是把它落成一条右对齐的
 * 回答气泡 —— 收进组头里（标准档默认折叠）等于用户再也看不见自己答过什么。
 */
export interface FlowAnswerEntry {
  kind: 'answer'
  key: string
  tool: Extract<ChatBlock, { kind: 'tool' }>['tool']
}

export type FlowEntry =
  FlowUserEntry | FlowHeaderEntry | FlowGroupEntry | FlowMessageEntry | FlowAnswerEntry

export interface FlowTurn {
  id: string
  info: TurnProcessInfo
  entries: FlowEntry[]
}

export interface FlowOptions {
  stepGrouping: StepGrouping
}

/** 老 `ChatItem`（测试/旧缓存）没有 `blocks` 时，按旧的聚合顺序造一份。 */
function blocksOf(item: ChatItem): ChatBlock[] {
  if (item.blocks !== undefined) return item.blocks
  const blocks: ChatBlock[] = []
  if (item.thinking.trim() !== '') blocks.push({ kind: 'thinking', text: item.thinking })
  for (const tool of item.tools) blocks.push({ kind: 'tool', tool })
  if (item.text.trim() !== '') blocks.push({ kind: 'text', text: item.text })
  return blocks
}

/** 空摘要：组成员还没攒齐时先占位（同一对象在封口时补齐）。 */
const emptySummary = (): StepSummary => ({ counts: [], runningDetail: '', preparing: false })

/**
 * 把一轮的 items 切成「组 / 正文」序列。
 *
 * `closing` 是这一轮是否已经结束：没结束时最后一组**不封口**，组头保持运行态。
 */
function entriesForTurn(
  info: TurnProcessInfo,
  userItem: ChatItem | undefined,
  options: FlowOptions,
): FlowEntry[] {
  const entries: FlowEntry[] = []
  // 窗口从一轮**中间**开始时，这一轮的 id 会退回第一条 assistant 的 id ——
  // 那不是一条用户消息，不能画成气泡（`TurnProcessInfo.id` 的兜底口径）。
  if (userItem !== undefined && userItem.role === 'user') {
    entries.push({ kind: 'user', key: userItem.id, item: userItem })
  }
  // 轮级组头（「已完成，用时 …」）：**跑完就出**，有没有过程行不影响出不出
  // （照 DSH —— `hasContent` 只决定能不能折叠，不决定显示不显示）。
  if (info.complete) {
    entries.push({ kind: 'header', key: `header:${info.id}`, turnId: info.id, info })
  }

  const grouped =
    options.stepGrouping === 'collapsed'
      ? true
      : options.stepGrouping === 'history'
        ? info.complete
        : false

  let current: ProcessGroupInfo | null = null

  const open = (first: GroupMember): ProcessGroupInfo => {
    const group: ProcessGroupInfo = {
      id: `${info.id}:${first.itemId}:${first.blockIndex}`,
      turnId: info.id,
      members: [],
      summary: emptySummary(),
      closed: false,
      grouped,
    }
    entries.push({ kind: 'group', key: group.id, group })
    return group
  }

  /** 封口：把成员攒成摘要。`closed` = 这一组后面不会再有成员了。 */
  const flush = (closed: boolean) => {
    if (current === null) return
    current.closed = closed || info.complete
    current.summary = summarizeMembers(current.members)
    current = null
  }

  for (const item of info.items) {
    /** 这一条消息最后一段正文（页脚/错误/停止要贴在它下面）。 */
    let lastMessage: FlowMessageEntry | null = null

    for (const [blockIndex, block] of blocksOf(item).entries()) {
      if (block.kind === 'text') {
        flush(true)
        const entry: FlowMessageEntry = {
          kind: 'message',
          key: `${item.id}:${blockIndex}`,
          item,
          text: block.text,
          tail: false,
          footer: false,
          error: false,
          stopped: false,
        }
        entries.push(entry)
        lastMessage = entry
        continue
      }

      // 答完的提问：先给上一组封口，再落一条独立的气泡（不进组）。
      if (
        block.kind === 'tool' &&
        block.tool.name === 'ask_user_question' &&
        block.tool.status === 'ok'
      ) {
        flush(true)
        entries.push({ kind: 'answer', key: `${item.id}:answer:${blockIndex}`, tool: block.tool })
        continue
      }

      // 过程行：思考进组、工具进组；组在这一块处开（如果还没有）。
      const member: GroupMember =
        block.kind === 'tool'
          ? {
              itemId: item.id,
              blockIndex,
              kind: 'tool',
              text: '',
              tool: block.tool,
              // 消息还在流式 ⇒ 入参可能没到齐，工具其实还没开跑。
              preparing: item.streaming,
            }
          : {
              itemId: item.id,
              blockIndex,
              kind: 'reasoning',
              text: block.text,
              preparing: item.streaming,
            }
      if (current === null) current = open(member)
      current.members.push(member)
    }

    // 失败 / 停止是"过程之外"的行：先把组封口，再挂到这一条消息上（照 DSH 的
    // `turn-error` 位置 —— 它会在组的边界把组切开）。
    const failure = item.error !== null || item.stopped
    if (failure) flush(true)

    if (lastMessage !== null) {
      lastMessage.tail = true
      lastMessage.error = item.error !== null
      lastMessage.stopped = item.stopped
      lastMessage.footer = item.turnUsage !== undefined
    } else {
      // 只有过程行、没有正文的那条消息：仍然留一个零高的落点（DSH 也是
      // 空 flow item 高度 0），错误 / 页脚 / 改动卡片都挂在这里，滚动锚点也在。
      entries.push({
        kind: 'message',
        key: `${item.id}:tail`,
        item,
        text: '',
        tail: true,
        footer: item.turnUsage !== undefined,
        error: item.error !== null,
        stopped: item.stopped,
      })
    }
  }

  // 轮末：跑完了就封口（组头转完成态），还在跑就留着（运行态组头）。
  // 注意传 false —— `flush` 内部会看 `info.complete`，这里写 true 会让运行中的
  // 最后一组永远显示"已完成"。
  flush(false)
  return entries
}

/**
 * 全量装配。
 *
 * `view` 是 `buildTurnProcess` 的结果（一轮一份）；这里不再重新分轮，避免两套
 * "什么算一轮"的口径。
 */
export function buildFlow(
  items: readonly ChatItem[],
  view: TurnProcessView,
  options: FlowOptions,
): FlowTurn[] {
  const byId = new Map(items.map((item) => [item.id, item]))
  return view.infos.map((info) => ({
    id: info.id,
    info,
    entries: entriesForTurn(info, byId.get(info.id), options),
  }))
}

/* ─────────────────────────────────────────────────────────────
   一轮的「过程」视图（原 `turnProcess.ts`，2026-10-22 合并进来）
   ───────────────────────────────────────────────────────────── */

export interface TurnProcessInfo {
  /** 组 id：这一轮的用户消息 id（没有用户消息时退回第一条 assistant 的 id）。 */
  id: string
  /** 这一轮里的 assistant 消息（不含用户消息）。 */
  items: ChatItem[]
  /** 第一条带 thinking/tool 的 assistant id；组头挂在它前面。 */
  firstProcessId: string | null
  hasProcess: boolean
  /** 这一轮是否已经结束（不是还在跑的最后一轮）。 */
  complete: boolean
  /** DSH 的 `已完成，用时`：优先墙上时间，老会话退回模型净耗时。 */
  durationMs: number
  failed: boolean
  stopped: boolean
}

export interface TurnProcessView {
  infos: TurnProcessInfo[]
  byItemId: Map<string, TurnProcessInfo>
}

const emptyInfo = (id: string): TurnProcessInfo => ({
  id,
  items: [],
  firstProcessId: null,
  hasProcess: false,
  complete: false,
  durationMs: 0,
  failed: false,
  stopped: false,
})

export function buildTurnProcess(items: readonly ChatItem[], streaming: boolean): TurnProcessView {
  const infos: TurnProcessInfo[] = []
  let current: TurnProcessInfo | null = null

  for (const item of items) {
    if (item.role === 'user') {
      if (current) infos.push(current)
      current = emptyInfo(item.id)
      continue
    }
    if (current === null) current = emptyInfo(item.id)
    current.items.push(item)
    if (item.thinking.length > 0 || item.tools.length > 0) {
      current.hasProcess = true
      if (current.firstProcessId === null) current.firstProcessId = item.id
    }
    if (item.error) current.failed = true
    if (item.stopped) current.stopped = true
  }
  if (current) infos.push(current)

  const last = infos[infos.length - 1]
  for (const info of infos) {
    const final = [...info.items].reverse().find((item) => item.turnUsage)
    const usage = final?.turnUsage
    info.durationMs = usage?.wallDurationMs ?? usage?.durationMs ?? 0
    // 最后一轮只有"跑完/失败/停止"才算 closed；DSH 的组头也只在 closed 时出现。
    info.complete =
      info === last ? !streaming && (usage !== undefined || info.failed || info.stopped) : true
  }

  const byItemId = new Map<string, TurnProcessInfo>()
  for (const info of infos) {
    for (const item of info.items) byItemId.set(item.id, info)
  }
  return { infos, byItemId }
}
