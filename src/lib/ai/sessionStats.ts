/**
 * 会话统计 / Token 用量 / 上下文占用（照 DSH 的 StatsPills + ContextMeter，
 * 用户 2026-10-20："加这个内容，样式、点击弹出的内容跟 dsh 完全拉齐，除了环形的已用部分用蓝色"）。
 *
 * DSH 的数字来自宿主的两份投影（`sessionStats` / `tokenUsage` / `contextPressure`）；
 * Eidon 没有这些投影，就从 transcript 里**折**出来 —— 每个数字的算法与 DSH 的
 * `deriveStats` 同一口径：
 *   · 轮 = 用户消息数；步 = 助手消息数（一次 LLM 调用算一步）；
 *   · 模型用时 = 每条助手消息的 `durationMs`（请求开始→响应结束，pi 给）；
 *   · 工具用时 = 每张工具卡自己的 `durationMs`；
 *   · TTFT = 首个增量到达时间 - 请求开始（在 store 里量，随消息落库）；
 *   · 输出速度 = 解码 token ÷ 解码时间（响应结束 - 首 token），**不含 TTFT**；
 *   · Token 总量 = 未缓存输入 + 缓存读取 + 缓存写入 + 输出；
 *   · 缓存命中 = 缓存读取 ÷ 计费输入；只有真的全命中才显示 100%（DSH 同）。
 *
 * 量不到的数字**不编**：那一项就是 `null` / 0，界面按 DSH 的规则整行省略。
 */
import type { ChatItem } from './transcript'
import type { ContextComposition } from './contextComposition'

export interface SessionStats {
  /** 有用户提问的轮数。 */
  turns: number
  /** 助手消息数 = LLM 调用次数（工具循环跑几圈就是几步）。 */
  steps: number
  /** 模型用时合计（毫秒）。 */
  llmMs: number
  /** 工具调用用时合计（毫秒）。 */
  toolMs: number
  /** 首 token 等待合计 / 样本数。 */
  ttftMs: number
  ttftSteps: number
  /** 解码时间与 token 合计（速度的分母 / 分子）。 */
  decodeMs: number
  decodeTokens: number
}

export interface SessionUsage {
  /** 未缓存输入。 */
  uncachedInput: number
  cacheRead: number
  cacheWrite: number
  output: number
  /** 计费输入 = 未缓存输入 + 缓存读取 + 缓存写入。 */
  billedInput: number
  /** 总量 = 计费输入 + 输出。 */
  total: number
  /** 缓存命中百分比（整数或一位小数）；没有计费输入时为 null。 */
  cacheHitPercent: string | null
}

export interface ContextOccupancy {
  percent: number
  usedTokens: number
  contextWindow: number
}

/** 已落定的助手消息（还在生成的那条 index 是 -1，不算进统计）。 */
const settledAssistant = (item: ChatItem) => item.role === 'assistant' && item.index >= 0

export function deriveSessionStats(items: readonly ChatItem[]): SessionStats {
  let turns = 0
  let steps = 0
  let llmMs = 0
  let toolMs = 0
  let ttftMs = 0
  let ttftSteps = 0
  let decodeMs = 0
  let decodeTokens = 0

  for (const item of items) {
    if (item.role === 'user') {
      turns += 1
      continue
    }
    if (!settledAssistant(item)) continue
    steps += 1

    for (const tool of item.tools) {
      if (typeof tool.durationMs === 'number' && tool.durationMs > 0) toolMs += tool.durationMs
    }

    const durationMs = item.timing?.durationMs ?? null
    const ttft = item.timing?.ttftMs ?? null
    if (durationMs !== null && durationMs > 0) llmMs += durationMs
    if (ttft !== null && ttft >= 0) {
      ttftMs += ttft
      ttftSteps += 1
      if (durationMs !== null && durationMs > ttft) {
        decodeMs += durationMs - ttft
        decodeTokens += item.usage?.output ?? 0
      }
    }
  }

  return { turns, steps, llmMs, toolMs, ttftMs, ttftSteps, decodeMs, decodeTokens }
}

export function deriveSessionUsage(items: readonly ChatItem[]): SessionUsage {
  let uncachedInput = 0
  let cacheRead = 0
  let cacheWrite = 0
  let output = 0
  for (const item of items) {
    if (!settledAssistant(item) || !item.usage) continue
    uncachedInput += item.usage.input
    cacheRead += item.usage.cacheRead
    cacheWrite += item.usage.cacheWrite
    output += item.usage.output
  }
  const billedInput = uncachedInput + cacheRead + cacheWrite
  return {
    uncachedInput,
    cacheRead,
    cacheWrite,
    output,
    billedInput,
    total: billedInput + output,
    cacheHitPercent: formatCacheHitPercent(cacheRead, billedInput),
  }
}

/**
 * 当前上下文占用：取**最后一条已落定**助手消息的用量 —— 它的输入已经包含
 * 之前的全部对话（含工具结果），再加上它自己的输出，就是下一次请求的起点。
 */
export function deriveContextOccupancy(
  items: readonly ChatItem[],
  contextWindow: number,
): ContextOccupancy | null {
  if (!(contextWindow > 0)) return null
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i]
    if (!settledAssistant(item) || !item.usage) continue
    const usedTokens =
      item.usage.input + item.usage.cacheRead + item.usage.cacheWrite + item.usage.output
    if (usedTokens <= 0) return null
    return {
      percent: Math.min(100, Math.round((usedTokens / contextWindow) * 100)),
      usedTokens,
      contextWindow,
    }
  }
  return null
}

/** 上下文卡片里的一行分项（系统 / 工具 / 对话）。 */
export interface ContextBreakdownRow {
  key: 'system' | 'tools' | 'messages'
  label: string
  /** 按 provider 报的 prompt 总数**等比例缩放**后的估算值（三行之和 = prompt 总数）。 */
  tokens: number
  /** 这一块在构成里的占比（0..1）；画占用条用。 */
  share: number
}

/**
 * 最后一次请求的 prompt token 数（未缓存输入 + 缓存读 + 缓存写）。
 *
 * 分项之和要落在它上面：provider 只给总数，分项比例来自请求体估算。
 */
export function deriveLastPromptTokens(items: readonly ChatItem[]): number {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i]
    if (!settledAssistant(item) || !item.usage) continue
    return item.usage.input + item.usage.cacheRead + item.usage.cacheWrite
  }
  return 0
}

/**
 * 三块构成（照 DSH 的 `contextBreakdown`）。
 *
 * 估算值只提供**比例**；绝对量按 provider 报的 prompt 总数等比例缩放，
 * 再把四舍五入的零头补给最大的那一块 —— 保证三行之和正好等于 prompt 总数。
 * 没有请求体估算（比如刚重开、还没发过请求）时返回 null，卡片退化成一整条。
 */
export function deriveContextBreakdown(
  composition: ContextComposition | null | undefined,
  promptTokens: number,
): ContextBreakdownRow[] | null {
  if (!composition || promptTokens <= 0) return null
  const raw: Array<{ key: ContextBreakdownRow['key']; label: string; value: number }> = [
    { key: 'system', label: '系统提示词', value: composition.systemTokens },
    { key: 'tools', label: '工具定义', value: composition.toolsTokens },
    { key: 'messages', label: '对话消息', value: composition.messageTokens },
  ]
  const total = raw.reduce((sum, row) => sum + row.value, 0)
  if (total <= 0) return null

  const scaled = raw.map((row) => Math.round((row.value * promptTokens) / total))
  const drift = promptTokens - scaled.reduce((sum, value) => sum + value, 0)
  if (drift !== 0) {
    let largest = 0
    for (let i = 1; i < raw.length; i += 1) {
      if (raw[i].value > raw[largest].value) largest = i
    }
    scaled[largest] = Math.max(0, scaled[largest] + drift)
  }

  return raw.map((row, index) => ({
    key: row.key,
    label: row.label,
    tokens: scaled[index],
    share: row.value / total,
  }))
}

/** Token 紧凑写法：<1000 原样，K / M 各保留到 1 位（DSH 的口径）。 */
export function formatCompactTokens(value: number): string {
  const scaled = (candidate: number) =>
    candidate >= 100 ? String(Math.round(candidate)) : String(Math.round(candidate * 10) / 10)
  if (value < 1_000) return String(value)
  if (value < 1_000_000) return `${scaled(value / 1_000)}K`
  return `${scaled(value / 1_000_000)}M`
}

/** 精确 token：千分位分组（`6,932,331`）。 */
export function formatExactTokens(value: number): string {
  const digits = String(Math.max(0, Math.round(value)))
  const groups: string[] = []
  for (let end = digits.length; end > 0; end -= 3) {
    groups.unshift(digits.slice(Math.max(0, end - 3), end))
  }
  return groups.join(',')
}

/**
 * 紧凑 token 数（2026-11-18）：≥1 亿用「亿」、≥1 万用「万」，带单位后**保留一位小数**；
 * 不到一万仍是精确的千分位数字。用户："到了万用万，到了亿用亿可以吗？xxxx.x万，xx.x亿
 * 这样的，有单位后保留一位小数就行"——所以是 111.8万 / 1.2亿 / 9,999。
 */
export function formatCnTokens(value: number): string {
  const n = Math.max(0, value)
  if (n >= 100_000_000) return `${(n / 100_000_000).toFixed(1)}亿`
  if (n >= 10_000) return `${(n / 10_000).toFixed(1)}万`
  return formatExactTokens(n)
}

/** 输出速度：≥10 取整，<10 留一位小数（DSH 的 `formatTokensPerSecond`）。 */
export function formatTokensPerSecond(tps: number): string {
  const clamped = Math.max(0, tps)
  return clamped >= 10 ? String(Math.round(clamped)) : String(Math.round(clamped * 10) / 10)
}

/**
 * 紧凑时长（DSH 的 `formatDuration`）：不足一分钟 `45.2秒`，其余 `2分42秒`。
 */
export function formatCompactDuration(ms: number): string {
  const seconds = ms / 1000
  if (seconds < 60) return `${Math.round(seconds * 10) / 10}秒`
  const whole = Math.round(seconds)
  return `${Math.floor(whole / 60)}分${whole % 60}秒`
}

/**
 * 缓存命中百分比（DSH 的原样算法）。
 *
 * 关键点：**只有真全命中才显示 100**。差一点点（99.97%）要显示成 `99.99` 这种
 * 能看出"还差"的数字，不能四舍五入成 100 —— 那会让人以为缓存全中了。
 */
export function formatCacheHitPercent(
  cacheReadTokens: number,
  promptTokens: number,
  decimalPlaces = 0,
): string | null {
  if (promptTokens === 0) return null
  const missedInputTokens = promptTokens - cacheReadTokens
  if (missedInputTokens === 0) return '100'

  const units = roundedPercentUnits(cacheReadTokens, promptTokens, decimalPlaces)
  const full = decimalPlaces === 0 ? 100 : 1_000
  if (units < full) return displayPercentUnits(units, decimalPlaces)

  // 已经会显示成 100，但还有没命中的：找出能区分出差距的最少小数位。
  let places = 1
  let scaledDoubleGap = missedInputTokens * 200
  const denominatorTens = Math.floor(promptTokens / 10)
  while (scaledDoubleGap <= denominatorTens) {
    scaledDoubleGap *= 10
    places += 1
  }
  const denominatorOnes = promptTokens % 10
  let roundedLoss = 5
  for (let loss = 1; loss < 5; loss += 1) {
    const factor = loss * 2 + 1
    const threshold = factor * denominatorTens + Math.floor((factor * denominatorOnes) / 10)
    if (scaledDoubleGap <= threshold) {
      roundedLoss = loss
      break
    }
  }
  return `99.${'9'.repeat(places - 1)}${10 - roundedLoss}`
}

/** 四舍五入到整百分点 / 一位小数（用整数运算避免浮点误差）。 */
function roundedPercentUnits(
  cacheReadTokens: number,
  denominator: number,
  decimalPlaces = 0,
): number {
  const doubledScale = (decimalPlaces === 0 ? 1 : 10) * 200
  const quotient = Math.floor(denominator / doubledScale)
  const remainder = denominator % doubledScale
  let lower = 0
  let upper = decimalPlaces === 0 ? 100 : 1_000
  while (lower < upper) {
    const candidate = Math.floor((lower + upper + 1) / 2)
    const factor = candidate * 2 - 1
    if (cacheReadTokens >= factor * quotient + Math.ceil((factor * remainder) / doubledScale)) {
      lower = candidate
    } else {
      upper = candidate - 1
    }
  }
  return lower
}

/** 把"百分点 × 10^小数位"还原成文本（1 位小数时 863 → `86.3`）。 */
function displayPercentUnits(units: number, decimalPlaces: number): string {
  if (decimalPlaces === 0) return String(units)
  const whole = Math.floor(units / 10)
  const tenths = units % 10
  return tenths === 0 ? String(whole) : `${whole}.${tenths}`
}

/** 输出速度（tok/s）；没有解码样本时 null（行就该省掉）。 */
export function sessionTokensPerSecond(stats: SessionStats): number | null {
  if (stats.decodeMs <= 0 || stats.decodeTokens <= 0) return null
  return (stats.decodeTokens / stats.decodeMs) * 1000
}

/** 首 token 平均等待（毫秒）。 */
export function sessionAverageTtft(stats: SessionStats): number | null {
  if (stats.ttftSteps <= 0) return null
  return stats.ttftMs / stats.ttftSteps
}
