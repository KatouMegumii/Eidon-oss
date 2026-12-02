/**
 * 设置 → 统计与凭证 · Token 活动（2026-11-17）。
 *
 * 数据：后端 `agent_token_activity` 从**所有会话的助手消息**里折出的
 * `(落定时刻, token 数)` —— 不是运行账本（`run` 行只覆盖 v2 日志之后的运行，
 * 用户更早的用量会漏；用户："我之前用过很多次你貌似没记录下来"）。
 *
 * 窗口 = **11 个月前的 1 号 → 今天**（截图里 12月…11月 那一排），按周一对齐成
 * 53 列左右 × 7 行；窗口外的格子只占位。
 *
 * 三个视图（用户三张截图）：
 * ① `daily`：每格 = 当天 token，四档蓝（格子当热力图用）；
 * ② `weekly`：**每列是一根从下往上长的条形**，高度 = 这一周的 token 合计；
 * ③ `cumulative`：同样每列一根条形，高度 = 从窗口起点到这一周的累计。
 * 后两个是用户点名的："其实把这个方块当成条形图来用了"。
 */
import { agentTokenActivityApi, type TokenPoint } from './agentSessionApi'

export type TokenActivityMode = 'daily' | 'weekly' | 'cumulative'

/** 粒度页签（设置 → 用量的块标题右侧）。 */
export const TOKEN_ACTIVITY_MODES: { id: TokenActivityMode; label: string }[] = [
  { id: 'daily', label: '每日' },
  { id: 'weekly', label: '每周' },
  { id: 'cumulative', label: '累计' },
]

/** 一格（一天）。`date === null` = 窗口外 / 未来，只占位。 */
export interface TokenDay {
  date: string | null
  daily: number
  /** 到当天的窗口累计（每日视图的 tooltip 也会用到）。 */
  cumulative: number
}

/** 一列（一周，周一 → 周日）。 */
export interface TokenWeek {
  start: string
  /** 这一周最后一个落在窗口内的日期（当前周就是今天）。tooltip 用。 */
  end: string
  days: TokenDay[]
  /** 这一周（只算窗口内）的 token 合计。 */
  total: number
  /** 到这一周结束的累计（窗口起点起算）。 */
  cumulative: number
  /** 这一列是否落在窗口里（首尾可能只有半周；未来列 false）。 */
  inWindow: boolean
}

export interface TokenMonth {
  label: string
  /** 0 起的列号（月份标签落在哪一列）。 */
  column: number
}

export interface TokenHeatmap {
  weeks: TokenWeek[]
  months: TokenMonth[]
  max: Record<TokenActivityMode, number>
  /** 窗口内 token 合计。 */
  total: number
  hasData: boolean
}

const DAY_MS = 86_400_000
/** UTC 日期序号：只用年月日，避开夏令时把一天算成 23/25 小时。 */
const dayNumber = (date: Date) =>
  Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS)
const dayKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
const addDays = (date: Date, days: number) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate())
/** 周一为一周的第一天（中文习惯；截图里一行 7 格）。 */
const mondayOf = (date: Date) => addDays(date, -((date.getDay() + 6) % 7))

export function buildTokenHeatmap(points: readonly TokenPoint[], now = new Date()): TokenHeatmap {
  const end = startOfDay(now)
  // 窗口起点：11 个月前的 1 号 —— 2026-11 看到的就是 2025-12-01。
  const start = new Date(end.getFullYear(), end.getMonth() - 11, 1)
  const gridStart = mondayOf(start)
  const columns = Math.ceil((dayNumber(end) - dayNumber(gridStart) + 1) / 7)

  // 先按本地日期合计；窗口外的点不丢，只是不会被窗口格子取到。
  const byDay = new Map<string, number>()
  for (const point of points) {
    if (point.tokens <= 0) continue
    const key = dayKey(new Date(point.at * 1000))
    byDay.set(key, (byDay.get(key) ?? 0) + point.tokens)
  }

  const startDay = dayNumber(start)
  const endDay = dayNumber(end)
  const days: TokenDay[] = []
  let cumulative = 0
  for (let index = 0; index < columns * 7; index += 1) {
    const date = addDays(gridStart, index)
    const numeric = dayNumber(date)
    const inWindow = numeric >= startDay && numeric <= endDay
    const daily = inWindow ? (byDay.get(dayKey(date)) ?? 0) : 0
    if (inWindow) cumulative += daily
    days.push({
      date: inWindow ? dayKey(date) : null,
      daily,
      cumulative,
    })
  }

  const weeks: TokenWeek[] = []
  let lastCumulative = 0
  for (let index = 0; index < days.length; index += 7) {
    const weekDays = days.slice(index, index + 7)
    const inWindowDays = weekDays.filter((day) => day.date !== null)
    const inWindow = inWindowDays.length > 0
    const total = inWindowDays.reduce((sum, day) => sum + day.daily, 0)
    if (inWindowDays.length > 0) {
      lastCumulative = inWindowDays[inWindowDays.length - 1].cumulative
    }
    weeks.push({
      start: weekDays[0]?.date ?? dayKey(addDays(gridStart, index)),
      end: inWindowDays[inWindowDays.length - 1]?.date ?? dayKey(addDays(gridStart, index + 6)),
      days: weekDays,
      total,
      cumulative: lastCumulative,
      inWindow,
    })
  }

  const months: TokenMonth[] = []
  let cursor = new Date(start.getFullYear(), start.getMonth(), 1)
  while (dayNumber(cursor) <= endDay) {
    const column = Math.floor((dayNumber(cursor) - dayNumber(gridStart)) / 7)
    months.push({ label: `${cursor.getMonth() + 1}月`, column })
    cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1)
  }

  const max: Record<TokenActivityMode, number> = { daily: 0, weekly: 0, cumulative: 0 }
  let total = 0
  for (const day of days) {
    if (!day.date) continue
    total += day.daily
    max.daily = Math.max(max.daily, day.daily)
  }
  for (const week of weeks) {
    if (!week.inWindow) continue
    max.weekly = Math.max(max.weekly, week.total)
    max.cumulative = Math.max(max.cumulative, week.cumulative)
  }

  return { weeks, months, max, total, hasData: total > 0 }
}

/**
 * 每日视图的四档分位阈值（只看窗口内非零值）。用分位而不是「占最大值百分比」：
 * token 用量常常一个尖峰顶掉其余天，按最大值分档会把别的天全压成最暗一档。
 */
export type TokenThresholds = readonly [number, number, number]

export function tokenThresholds(heatmap: TokenHeatmap): TokenThresholds | null {
  const values = heatmap.weeks
    .flatMap((week) => week.days)
    .filter((day) => day.date !== null && day.daily > 0)
    .map((day) => day.daily)
    .sort((a, b) => a - b)
  if (values.length === 0) return null
  const at = (p: number) => values[Math.min(values.length - 1, Math.floor((values.length - 1) * p))]
  return [at(0.25), at(0.5), at(0.75)]
}

/** 0 = 空的；1–4 = 越来越亮。所有非零值都一样时给 3（别让一整片活动看起来像没发生）。 */
export function tokenLevel(value: number, thresholds: TokenThresholds | null): 0 | 1 | 2 | 3 | 4 {
  if (value <= 0) return 0
  if (!thresholds) return 4
  const [q1, q2, q3] = thresholds
  if (q1 === q3) return 3
  if (value <= q1) return 1
  if (value <= q2) return 2
  if (value <= q3) return 3
  return 4
}

/**
 * 条形图模式（每周 / 累计）的列高：0–7 格，从下往上填。
 * 有任何用量就至少亮一格，别让很小的周看起来像没数据。
 */
export function barLevel(value: number, max: number): number {
  if (value <= 0 || max <= 0) return 0
  return Math.max(1, Math.min(7, Math.ceil((value / max) * 7)))
}

export async function loadTokenPoints(): Promise<TokenPoint[]> {
  return agentTokenActivityApi.list()
}

/** 一个模型在窗口内的用量（设置 → 用量，热力图下面那张表）。 */
export interface ModelUsage {
  model: string
  tokens: number
  /** 算得出费用才有（pi 的价目表认识的模型）；0 / 空不显示。 */
  cost: number | null
}

/** 最近 `days` 天按模型合计，用量大的在前。没记模型的老数据归到「其他」。 */
export function usageByModel(
  points: readonly TokenPoint[],
  now: Date = new Date(),
  days = 30,
): ModelUsage[] {
  const since = now.getTime() / 1000 - days * 86_400
  const byModel = new Map<string, ModelUsage>()
  for (const p of points) {
    if (p.at < since) continue
    const model = p.model?.trim() || '其他'
    const row = byModel.get(model) ?? { model, tokens: 0, cost: null }
    row.tokens += p.tokens
    if (p.cost && p.cost > 0) row.cost = (row.cost ?? 0) + p.cost
    byModel.set(model, row)
  }
  return [...byModel.values()].sort((a, b) => b.tokens - a.tokens)
}
