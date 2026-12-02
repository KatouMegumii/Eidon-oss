/**
 * 过程组（照 DSH 的 `conversation-nodes/process-activity` + `process-groups`）。
 *
 * 一条 assistant 输出里，"过程"= 思考 + 工具调用；最终正文不在过程里。DSH 把这些
 * 过程行**收进一个组**，组头不是某一行的标题，而是**这一组的摘要**：
 *
 *   有工具 → 读作工具类目的完成态（`执行了命令` / `修改了文件`），按类目计数排序拼接；
 *   没工具 → 读作 `已完成分析`（纯思考的组）。
 *
 * 所以「已完成分析」不是特例，是同一套算法在"类目集合为空"时的结果 —— 这也是
 * 本仓之前只给 thinking 补组头却能对上的原因。
 *
 * 纯函数、不碰 React：切段规则与文案都能单独测。
 */
import type { ToolCardView } from './transcript'
import { builtinActivity } from './toolActivity'

/**
 * 过程行的大类。
 *
 * Eidon 自己的工具只落在 `read` / `edit` / `write` / `search` / `tools` 上；
 * 其余名字留给将来接进来的 MCP 工具（它们的工具名通常就是这套约定）。
 * `thinking` 不是工具类目，只做组头兜底。
 */
export type StepActivity =
  | 'thinking'
  | 'read'
  | 'readImage'
  | 'search'
  | 'query'
  | 'write'
  | 'edit'
  | 'commands'
  | 'code'
  | 'webSearch'
  | 'webFetch'
  | 'subagents'
  | 'plan'
  | 'questions'
  | 'tools'

/** 三档文案：运行中 / 准备（入参还在流入）/ 完成。 */
export interface StepActivityText {
  running: string
  preparing: string
  done: string
}

/**
 * 类目 → 文案。
 *
 * Eidon 的四个语义类目按**本仓的工具**取名（读取数据、修改页面…），不照抄 DSH 的
 * "文件/命令"——那会让「读取数据集字段」读成「已读取文件」。其余几条与 DSH 同名，
 * 是给将来的 MCP 工具留的位置，现在没有工具会落进去。
 */
export const STEP_ACTIVITY_TEXT: Record<StepActivity, StepActivityText> = {
  thinking: { running: '正在分析请求', preparing: '准备分析请求', done: '已完成分析' },
  read: { running: '正在读取数据', preparing: '准备读取数据', done: '已读取数据' },
  readImage: { running: '正在读取图片', preparing: '准备读取图片', done: '已读取图片' },
  search: { running: '正在查找页面', preparing: '准备查找页面', done: '已查找页面' },
  query: { running: '正在查询数据', preparing: '准备查询数据', done: '已查询数据' },
  write: { running: '正在新建页面', preparing: '准备新建页面', done: '新建了页面' },
  edit: { running: '正在修改页面', preparing: '准备修改页面', done: '修改了页面' },
  commands: { running: '正在运行命令', preparing: '准备运行命令', done: '执行了命令' },
  code: { running: '正在运行代码', preparing: '准备运行代码', done: '运行了代码' },
  webSearch: { running: '正在搜索网页', preparing: '准备搜索网页', done: '已搜索网页' },
  webFetch: { running: '正在访问网页', preparing: '准备访问网页', done: '已访问网页' },
  subagents: {
    running: '正在协调子智能体',
    preparing: '准备协调子智能体',
    done: '已协调子智能体',
  },
  plan: { running: '正在更新计划', preparing: '准备更新计划', done: '更新了计划' },
  questions: { running: '等待你的操作', preparing: '准备提问', done: '向用户提出了问题' },
  tools: { running: '正在调用工具', preparing: '准备调用工具', done: '已调用工具' },
}

/** 工具名 → 类目（照 DSH 的 `activity()`，加上 Eidon 自己的五个工具）。 */
export function activityOf(name: string): StepActivity {
  const builtin = builtinActivity(name)
  if (builtin) return builtin

  // —— 同名工具（MCP / 将来内置）：跟 DSH 用同一张表 ——
  if (name === 'read' || name === 'read_file') return 'read'
  if (name === 'read_image') return 'readImage'
  if (name === 'grep' || name === 'glob' || name.endsWith('_inspect')) return 'search'
  if (name === 'write' || name === 'write_file') return 'write'
  if (name === 'edit' || name === 'apply_patch') return 'edit'
  if (
    name === 'bash' ||
    name === 'pwsh' ||
    name === 'exec_command' ||
    name === 'write_stdin' ||
    name.startsWith('terminal_')
  ) {
    return 'commands'
  }
  if (name === 'run_code') return 'code'
  if (name === 'web_search') return 'webSearch'
  if (name === 'web_fetch') return 'webFetch'
  if (name === 'subagent' || name.startsWith('subagent_')) return 'subagents'
  if (
    name === 'todo_write' ||
    name === 'create_goal' ||
    name === 'update_goal' ||
    name === 'get_goal'
  ) {
    return 'plan'
  }
  if (name === 'ask_user_question' || name === 'request_user_input') return 'questions'
  return 'tools'
}

/**
 * 组里的一行。
 *
 * `preparing` 由**所在消息是否还在流式**决定：pi 在消息没结束时就在吐 tool-call
 * 参数，这时工具还没真正开跑，组头该读作「准备…」而不是「正在…」。
 */
export interface GroupMember {
  itemId: string
  /** 在 `item.blocks` 里的下标 —— 渲染时直接取那一块。 */
  blockIndex: number
  kind: 'reasoning' | 'tool'
  /** 思考正文（`kind === 'reasoning'` 时）。 */
  text: string
  /** 工具卡片（`kind === 'tool'` 时）。 */
  tool?: ToolCardView
  preparing: boolean
}

export interface StepCount {
  kind: StepActivity
  count: number
}

export interface StepSummary {
  /** **只数工具**（照 DSH）：思考不进 counts，所以带工具的组不会读成"已完成分析"。 */
  counts: StepCount[]
  /** 最新那个还在跑的工具类目；没有就是 `undefined`（组头退回 `thinking`）。 */
  running?: StepActivity
  /** 运行组头后面那一行明细（工具入参里的第一个可读字段，或最后一段思考的首行）。 */
  runningDetail: string
  /** 最新那个运行中的工具，入参还在流入。 */
  preparing: boolean
}

/** 摘要里那段明细的最大长度（DSH 的 160）。 */
export const DETAIL_MAX_CHARS = 160

/** 明细从哪里取：按这张优先级表找第一个有文本的入参。 */
export const LIVE_DETAIL_KEYS = [
  'title',
  'description',
  'objective',
  'task',
  'name',
  'question',
  'prompt',
  'command',
  'cmd',
  'query',
  'queries',
  'pattern',
  'url',
  'file_path',
  'path',
  'target',
  'action',
  'status',
] as const

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * 按**字形簇**切（`Intl.Segmenter`）。
 *
 * 按码点切会把 ZWJ 组合（家庭 emoji、带肤色的手势）劈成两半，剩下的半个序列
 * 渲染成方块。没有 `Intl.Segmenter` 的环境退回码点 —— 宁可切坏一个 emoji，
 * 也不能因为缺 API 就不截断。
 */
interface GraphemeSegmenter {
  segment(input: string): Iterable<{ segment: string }>
}
type SegmenterCtor = new (
  locales?: string | string[],
  options?: { granularity: 'grapheme' },
) => GraphemeSegmenter

const Segmenter = (Intl as unknown as { Segmenter?: SegmenterCtor }).Segmenter
const GRAPHEMES: GraphemeSegmenter | null = Segmenter
  ? new Segmenter(undefined, { granularity: 'grapheme' })
  : null

function graphemes(text: string): string[] {
  if (GRAPHEMES === null) return Array.from(text)
  const out: string[] = []
  for (const { segment } of GRAPHEMES.segment(text)) out.push(segment)
  return out
}

/** 压成一行、按字形簇截断（不切坏 emoji）、超长补省略号。 */
export function normalizeDetail(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const chars = graphemes(flat)
  if (chars.length <= DETAIL_MAX_CHARS) return flat
  return `${chars
    .slice(0, DETAIL_MAX_CHARS - 1)
    .join('')
    .trimEnd()}…`
}

/**
 * 工具入参 → 一行明细；认不出来就是空串（组头只显示类目）。
 *
 * 本仓工具有两处特例：`apply_canvas_patch` 的入参是一串 ops，"3 处改动"比一串
 * 组件 id 有用；`get_dataset_profile` 只有 `version_id`，那是给机器看的，不显示。
 */
export function toolDetail(tool: Pick<ToolCardView, 'name' | 'args'>): string {
  const args = tool.args
  if (!isRecord(args)) return ''
  if (tool.name === 'apply_canvas_patch') {
    const ops = args['ops']
    if (Array.isArray(ops)) return ops.length === 0 ? '' : `${ops.length} 处改动`
  }
  if (tool.name === 'update_dataset_field' && typeof args['field'] === 'string') {
    return normalizeDetail(args['field'])
  }
  for (const key of LIVE_DETAIL_KEYS) {
    const value = args[key]
    if (typeof value === 'string') {
      const detail = normalizeDetail(value)
      if (detail !== '') return detail
      continue
    }
    if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
      const detail = normalizeDetail(value.join(', '))
      if (detail !== '') return detail
    }
  }
  return ''
}

/**
 * 思考的明细：**最后一个已完成段落**的第一行。
 *
 * 取最后一段而不是第一行，是因为流式时第一行早就过时了 —— 用户看到的那句应该
 * 是"它现在想到哪"。`**` 去掉（行内是纯文本）。
 */
export function reasoningDetail(text: string): string {
  const paragraphs = text.split(/\r?\n[\t ]*\r?\n/)
  for (let index = paragraphs.length - 1; index >= 0; index -= 1) {
    const paragraph = paragraphs[index] ?? ''
    const firstLine = paragraph.split('\n')[0] ?? ''
    const detail = normalizeDetail(firstLine.replace(/\*\*/g, ''))
    if (detail !== '') return detail
  }
  return ''
}

/**
 * 组内成员 → 摘要。
 *
 * 排序是**次数降序、同次数按首次出现**（`Array.prototype.sort` 稳定，所以后者
 * 靠插入顺序天然成立）。
 */
export function summarizeMembers(members: readonly GroupMember[]): StepSummary {
  const counts = new Map<StepActivity, number>()
  let running: StepActivity | undefined
  let runningDetail = ''
  let preparing = false

  for (const member of members) {
    if (member.kind !== 'tool' || member.tool === undefined) continue
    const kind = activityOf(member.tool.name)
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
    if (member.tool.status === 'running') {
      running = kind
      runningDetail = toolDetail(member.tool)
      preparing = member.preparing
    }
  }

  // 没有工具在跑：组头退回"分析中"，明细取最后一段还在长的思考。
  if (running === undefined) {
    for (let index = members.length - 1; index >= 0; index -= 1) {
      const member = members[index]
      if (member?.kind !== 'reasoning' || !member.preparing) continue
      runningDetail = reasoningDetail(member.text)
      break
    }
  }

  return {
    counts: [...counts]
      .map(([kind, count]) => ({ kind, count }))
      .sort((left, right) => right.count - left.count),
    ...(running === undefined ? {} : { running }),
    runningDetail,
    preparing,
  }
}

/** DSH 的共享前缀：两个完成态都以「已」开头时，第二个不重复说。 */
const SHARED_PREFIX = '已'

/**
 * 收起后的组头：前三个类目拼一句。
 *
 * 0 个 → `已完成分析`；1 个 → 那一句；2 个 → `A并B`（去掉重复的「已」）；
 * 3 个 → `A，B，C`（**不去重**，与 DSH 一致）；超过 3 个再加「等」。
 */
export function processTitle(summary: StepSummary): string {
  const labels = summary.counts.slice(0, 3).map((count) => STEP_ACTIVITY_TEXT[count.kind].done)
  const first = labels[0]
  if (first === undefined) return STEP_ACTIVITY_TEXT.thinking.done

  const second = labels[1]
  if (second === undefined) return first
  if (labels.length === 2) {
    const tail =
      first.startsWith(SHARED_PREFIX) && second.startsWith(SHARED_PREFIX)
        ? second.slice(SHARED_PREFIX.length)
        : second
    return `${first}并${tail}`
  }

  const title = [first, ...labels.slice(1)].join('，')
  return summary.counts.length > 3 ? `${title}等` : title
}

/**
 * 运行中的组头。
 *
 * 工具在跑就报它的类目；没有工具在跑就是「正在分析请求」。入参还在流入时用
 * 「准备…」那一档 —— 否则会提前宣布一件还没发生的事。
 */
export function runningLabel(summary: StepSummary): string {
  const activity = summary.running ?? 'thinking'
  // 思考没有「准备」这一档（它一直在分析），准备态一律读成工具的准备。
  if (summary.preparing) {
    return STEP_ACTIVITY_TEXT[activity === 'thinking' ? 'tools' : activity].preparing
  }
  return STEP_ACTIVITY_TEXT[activity].running
}

/** 组头图标该用哪个类目（完成态取头号类目，运行态取正在跑的）。 */
export function headerActivity(summary: StepSummary, closed: boolean): StepActivity {
  if (!closed && summary.running !== undefined) return summary.running
  return summary.counts[0]?.kind ?? 'thinking'
}

/* ─────────────────────────────────────────────────────────────
   组头 / 一轮的耗时文案（原 `runDuration.ts`，2026-10-22 合并进来）
   口径：向下取整到秒、分钟从 60 秒起、数字不补前导零。
   ───────────────────────────────────────────────────────────── */

export interface RunDurationPart {
  text: string
  numeric: boolean
}

export function formatRunDurationParts(ms: number): RunDurationPart[] {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  const seconds = total % 60
  const parts: RunDurationPart[] = []
  if (hours > 0) {
    parts.push({ text: String(hours), numeric: true }, { text: '小时', numeric: false })
  }
  if (total >= 60) {
    parts.push({ text: String(minutes), numeric: true }, { text: '分', numeric: false })
  }
  parts.push({ text: String(seconds), numeric: true }, { text: '秒', numeric: false })
  return parts
}

export function formatRunDuration(ms: number): string {
  return formatRunDurationParts(ms)
    .map((part) => part.text)
    .join('')
}
