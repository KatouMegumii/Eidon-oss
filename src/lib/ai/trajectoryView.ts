/**
 * 轨迹（Trajectory）→ 行模型（照 DSH 的账本，用户 2026-10-29）。
 *
 * DSH 的轨迹是**按轮次组织的事件账本**：每行一枚 kind 标签 + 一行内容，点开右侧
 * 检查器看详情；轮首有小牌与竖轨，轮与轮之间有一条比行线更重的分隔线。
 *
 * 这里只做**投影**，而且刻意做成纯函数：
 *   · `buildTrajectory` 把 transcript 折成「轮 → 步 → 记录」；
 *   · `planRows` 叠加折叠状态，产出真正要渲染的行（折叠成一行的摘要也在这里算）；
 *   · `searchRecords` / `inspectorTabs` 也都是纯的。
 *
 * 数据边界（重要）：Eidon 只持久化 `messages`（含 usage / timing / tools），没有
 * 每请求的系统提示词快照、工具目录快照、压缩与上下文事件 —— 所以这里**没有**
 * system / context / compacted 三种行，检查器也不放对应页签（宁可没有，不做假的）。
 */
import type { ChatItem, ToolCardView, TurnUsage } from './transcript'

/** 账本里的一行属于哪一类（跟 DSH 的 kind 同名，少三类：system / context / compacted）。 */
export type TrajectoryKind = 'user' | 'assistant' | 'tool'

/** 一行记录。`index` 是账本序号（1 起），跟 DSH 的 seq 锚点同一读法。 */
export interface TrajectoryRecord {
  id: string
  index: number
  /** 1 起。 */
  turn: number
  /** 轮内的第几步（一次模型调用 = 一步）；用户行是 0（它不属于任何一步）。 */
  step: number
  /** 全会话的第几次请求（1 起，DSH 的 `请求 #N`）；用户行是 0。 */
  request: number
  kind: TrajectoryKind
  /** 内容列的单行摘要。 */
  text: string
  /** 悬停提示：完整内容（可能多行）。 */
  hint: string
  /** 开始时间（ms）。工具行是**派发时刻**（见 `derivedStart`）。 */
  at?: number
  /**
   * 工具行的开始时刻是**推算**的，不是量到的。
   *
   * pi 只给工具结果 `durationMs`，派发时刻靠 store 在运行时补记；从磁盘读出来的老会话
   * 没有这一格。这时按"本步模型结束 = 工具派发"推一个上界（`消息时刻 + 本步耗时`），
   * 让工具条能落在时间线上，但要标出来 —— 检查器写「由本步耗时推算」，气泡也带「推算」。
   * 连本步耗时都没有的，就不画（不编）。
   */
  derivedStart?: boolean
  durationMs?: number | null
  ttftMs?: number | null
  /** 这次调用的 token 用量（助手行）。 */
  usage?: ChatItem['usage']
  error?: boolean
  /** 工具行专有。 */
  tool?: ToolCardView
  /** 工具行的参数 / 结果单行预览（列表里是 `参数 → 结果` 两栏）。 */
  argsText?: string
  resultText?: string
  /** 原始的助手消息（检查器要正文 / 思考 / 整轮用量）。 */
  item?: ChatItem
}

export interface TrajectoryTurn {
  turn: number
  /** 这一轮用户的提示词（折叠摘要与时间线都要）。 */
  prompt: string
  records: TrajectoryRecord[]
  at?: number
  durationMs?: number
  calls: number
  tokens: number
}

export interface TrajectoryModel {
  turns: TrajectoryTurn[]
  records: TrajectoryRecord[]
  stats: { turns: number; calls: number; tokens: number; durationMs: number }
}

/** 折叠状态：整轮按轮号折，单步按 `turn:step` 折。 */
export interface TrajectoryCollapse {
  turns: ReadonlySet<number>
  steps: ReadonlySet<string>
}

export const stepKey = (turn: number, step: number): string => `${turn}:${step}`

/** 一行里放得下的预览（工具参数 / 结果）。 */
export function preview(value: unknown, max = 120): string {
  let text: string
  try {
    text = typeof value === 'string' ? value : (JSON.stringify(value) ?? '')
  } catch {
    text = String(value)
  }
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}

/** 去掉换行后的单行摘要（多行文本取第一段有内容的）。 */
export function oneLine(text: string, max = 160): string {
  const line = text
    .split('\n')
    .map((part) => part.trim())
    .find((part) => part.length > 0)
  const value = line ?? ''
  return value.length > max ? `${value.slice(0, max)}…` : value
}

/**
 * 吞吐（tok/s）。
 *
 * 口径跟 DSH 一样：**解码时间** = 总时长 − 首 token 等待，不是拿总时长去除
 * （那会把排队与首包等待也算成"生成速度"）。量不到就返回 null，不编数字。
 */
export function throughput(record: TrajectoryRecord): number | null {
  const usage = record.usage
  const total = record.durationMs
  const ttft = record.ttftMs
  if (!usage || usage.output <= 0) return null
  if (typeof total !== 'number' || total <= 0) return null
  if (typeof ttft !== 'number' || ttft < 0) return null
  const decodeMs = total - ttft
  if (decodeMs <= 0) return null
  return usage.output / (decodeMs / 1000)
}

function assistantRecord(item: ChatItem, id: string, turn: number, step: number): TrajectoryRecord {
  const text = item.text.trim()
  const summary = text
    ? oneLine(text)
    : item.tools.length > 0
      ? '（仅工具调用）'
      : item.streaming
        ? '（生成中）'
        : '（空回复）'
  return {
    id,
    index: 0,
    turn,
    step,
    request: 0,
    kind: 'assistant',
    text: summary,
    hint: text || summary,
    at: item.timestamp,
    durationMs: item.timing?.durationMs ?? null,
    ttftMs: item.timing?.ttftMs ?? null,
    usage: item.usage,
    error: !!item.error,
    item,
  }
}

function toolRecord(
  tool: ToolCardView,
  item: ChatItem,
  id: string,
  turn: number,
  step: number,
): TrajectoryRecord {
  const result = tool.resultText ? preview(tool.resultText) : ''
  const stepEnd =
    typeof item.timestamp === 'number' &&
    typeof item.timing?.durationMs === 'number' &&
    item.timing.durationMs > 0
      ? item.timestamp + item.timing.durationMs
      : undefined
  const measured = typeof tool.startedAt === 'number' ? tool.startedAt : undefined
  return {
    id,
    index: 0,
    turn,
    step,
    request: 0,
    kind: 'tool',
    text: preview(tool.args),
    hint: `${tool.name}  ${preview(tool.args, 400)}`,
    // 两个来源都没有就不给位置：宁可不出条，也不把它硬塞在模型条上。
    at: measured ?? stepEnd,
    // 有量到的用量的；否则是"本步模型结束"这个上界推出来的。
    derivedStart: measured === undefined && stepEnd !== undefined,
    durationMs: tool.durationMs ?? null,
    error: tool.status === 'error',
    tool,
    argsText: preview(tool.args),
    resultText: result,
  }
}

/**
 * transcript → 轮/步/记录。
 *
 * 一轮 = 一条用户消息 + 它之后的所有助手消息（含工具调用），直到下一条用户消息。
 * 一步 = 一次模型调用（一条助手消息）+ 它发起的工具调用。
 */
export function buildTrajectory(items: readonly ChatItem[]): TrajectoryModel {
  const turns: TrajectoryTurn[] = []
  const records: TrajectoryRecord[] = []
  let current: TrajectoryTurn | null = null
  let step = 0
  let request = 0
  let index = 0

  const openTurn = (prompt: string, at?: number): TrajectoryTurn => {
    const turn: TrajectoryTurn = {
      turn: turns.length + 1,
      prompt,
      records: [],
      at,
      durationMs: 0,
      calls: 0,
      tokens: 0,
    }
    turns.push(turn)
    return turn
  }

  for (const item of items) {
    if (item.role === 'user') {
      current = openTurn(oneLine(item.text) || '（图片）', item.timestamp)
      step = 0
      index += 1
      const record: TrajectoryRecord = {
        id: `${item.id}:user`,
        index,
        turn: current.turn,
        step: 0,
        request: 0,
        kind: 'user',
        text: current.prompt,
        hint: item.text.trim() || current.prompt,
        at: item.timestamp,
        item,
      }
      current.records.push(record)
      records.push(record)
      continue
    }

    // 会话以助手开头（或历史里用户消息已被裁掉）：也要有一轮可挂。
    if (!current) current = openTurn('')
    current = current as TrajectoryTurn
    step += 1
    request += 1
    index += 1
    const record = assistantRecord(item, `${item.id}:assistant`, current.turn, step)
    record.index = index
    record.request = request
    current.records.push(record)
    records.push(record)

    for (const tool of item.tools) {
      index += 1
      const row = toolRecord(tool, item, `${item.id}:tool:${tool.id}`, current.turn, step)
      row.index = index
      row.request = request
      current.records.push(row)
      records.push(row)
    }

    const usage = item.turnUsage as TurnUsage | undefined
    if (usage) {
      current.calls = usage.calls
      current.tokens = usage.totalTokens
      current.durationMs = usage.wallDurationMs ?? usage.durationMs
    }
  }

  const totalDuration = turns.reduce((sum, turn) => sum + (turn.durationMs ?? 0), 0)
  return {
    turns,
    records,
    stats: {
      turns: turns.length,
      calls: turns.reduce((sum, turn) => sum + turn.calls, 0),
      tokens: turns.reduce((sum, turn) => sum + turn.tokens, 0),
      durationMs: totalDuration,
    },
  }
}

/** 折叠成一行的摘要：`助手 · 3 个工具调用 · 1.2s`。 */
export function summarizeStep(records: readonly TrajectoryRecord[]): string {
  const head = records.find((record) => record.kind === 'assistant') ?? records[0]
  if (!head) return ''
  // 设计稿的读法：`3 个工具调用 · 名字, 名字`（没有工具就退回这一步的正文）。
  const tools = records.filter((record) => record.kind === 'tool')
  if (tools.length === 0) return head.text
  const names = tools.map((record) => record.tool?.name ?? '').filter(Boolean)
  return names.length > 0
    ? `${tools.length} 个工具调用 · ${names.join(', ')}`
    : `${tools.length} 个工具调用`
}

/** 一轮折叠后的摘要：`3 个步骤 · 5 个工具调用`（设计稿的写法）。 */
export function summarizeTurn(turn: TrajectoryTurn): string {
  const steps = new Set(turn.records.filter((r) => r.step > 0).map((r) => r.step)).size
  return `${steps} 个步骤 · ${turn.calls} 个工具调用`
}

export interface TrajectoryRow {
  record: TrajectoryRecord
  /** 这一轮的第一行：要画轮次小牌、重分隔线与竖轨起点。 */
  turnStart: boolean
  turnEnd: boolean
  /** 折叠成一行的摘要（`turn` = 整轮，`step` = 这一步连同工具）。 */
  collapsed?: 'turn' | 'step'
  summary?: string
}

/** 叠加折叠状态，产出真正要渲染的行。 */
export function planRows(model: TrajectoryModel, collapse?: TrajectoryCollapse): TrajectoryRow[] {
  const rows: TrajectoryRow[] = []
  const collapsedTurns = collapse?.turns ?? new Set<number>()
  const collapsedSteps = collapse?.steps ?? new Set<string>()

  for (const turn of model.turns) {
    const turnCollapsed = collapsedTurns.has(turn.turn)
    if (turnCollapsed) {
      const head = turn.records.find((record) => record.kind === 'user') ?? turn.records[0]
      if (head) {
        rows.push({
          record: head,
          turnStart: true,
          turnEnd: true,
          collapsed: 'turn',
          summary: summarizeTurn(turn),
        })
      }
      continue
    }

    // 按步分组：用户行自成一档（step 0），其余按 step 归组。
    const steps: Array<{ step: number; records: TrajectoryRecord[] }> = []
    for (const record of turn.records) {
      const last = steps[steps.length - 1]
      if (last && last.step === record.step) last.records.push(record)
      else steps.push({ step: record.step, records: [record] })
    }

    const turnRows: TrajectoryRow[] = []
    for (const group of steps) {
      const stepCollapsed = group.step > 0 && collapsedSteps.has(stepKey(turn.turn, group.step))
      if (stepCollapsed) {
        const head = group.records[0]
        turnRows.push({
          record: head,
          turnStart: false,
          turnEnd: false,
          collapsed: 'step',
          summary: summarizeStep(group.records),
        })
        continue
      }
      for (const record of group.records) {
        turnRows.push({ record, turnStart: false, turnEnd: false })
      }
    }

    const first = turnRows[0]
    const last = turnRows[turnRows.length - 1]
    if (first) first.turnStart = true
    if (last) last.turnEnd = true
    rows.push(...turnRows)
  }

  return rows
}

/** 全部「轮:步」键 —— 工具栏那个「调用」总开关要一次把它们都折起来。 */
export function allStepKeys(model: TrajectoryModel): string[] {
  const keys: string[] = []
  for (const record of model.records) {
    if (record.step === 0) continue
    const key = stepKey(record.turn, record.step)
    if (keys[keys.length - 1] !== key) keys.push(key)
  }
  return keys
}
