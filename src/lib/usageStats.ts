import type { TokenPoint } from './agentSessionApi'

/**
 * 用量页的纯派生逻辑（设置 → 用量）。
 *
 * 输入是会话日志折出来的点（`TokenPoint`），输出只给页面要的几组数：
 * 五格 KPI / 模型明细 / 统计覆盖。不碰 DOM、不读 query，方便单测。
 */
export type UsageRange = 'today' | 'week' | 'all'

export interface UsageTotals {
  total: number
  /** 单日 token 合计的最大值。 */
  peak: number
  currentStreak: number
  longestStreak: number
  /** 单段会话首末助手消息的跨度；没有可用的 session_id / 只有一条消息时为 null。 */
  longestSessionMs: number | null
}

export interface UsageModelRow {
  model: string
  tokens: number
  /** 有任一条带费用才累加；全都没有 = null（界面隐藏费用列）。 */
  cost: number | null
  cacheRead: number
  cacheWrite: number
  /** 0–100；没有可用的输入分母时为 null。 */
  cacheHitPercent: number | null
  /** 时间范围内这个模型的运行次数；没有运行账本数据时为 null。 */
  runs: number | null
  /** 运行账本记录的端点名；多个端点 / 没记录时为 null（界面显示 —）。 */
  source: string | null
}

/** 用量页需要的运行字段（`AgentRun` 可直接传入）。 */
export interface UsageRun {
  model?: string | null
  started_at: number
  endpoint_id?: string | null
}

/** 用量页需要的端点字段（`AiEndpoint` 可直接传入）。 */
export interface UsageEndpoint {
  id: string
  label: string
}

export interface UsageCoverage {
  missingTokens: number
  unknownPrice: number
  fallbackModel: number
}

export interface UsageReport {
  totals: UsageTotals
  models: UsageModelRow[]
  coverage: UsageCoverage
}

const DAY_MS = 86_400_000
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const dayNumber = (d: Date) =>
  Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS)
const dayOfSeconds = (secs: number) => dayNumber(new Date(secs * 1000))
/** 周一为一周第一天（与 Token 活动热力图同一口径）。 */
const mondayOf = (d: Date) => {
  const copy = startOfDay(d)
  copy.setDate(copy.getDate() - ((copy.getDay() + 6) % 7))
  return copy
}
const isActive = (p: TokenPoint) => !p.missing_usage && p.tokens > 0

/** `6 小时 30 分` / `1 天 2 小时` / `—`。只给最长聊天那一格用。 */
export function formatDuration(ms: number | null): string {
  if (ms == null || ms <= 0) return '—'
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return `${Math.max(1, Math.round(ms / 1000))} 秒`
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const rest = minutes % 60
  if (days > 0) return hours > 0 ? `${days} 天 ${hours} 小时` : `${days} 天`
  if (hours > 0) return rest > 0 ? `${hours} 小时 ${rest} 分` : `${hours} 小时`
  return `${rest} 分`
}

export function buildUsageReport(
  points: readonly TokenPoint[],
  now: Date = new Date(),
  range: UsageRange = 'all',
  runs: readonly UsageRun[] = [],
  endpoints: readonly UsageEndpoint[] = [],
): UsageReport {
  const active = points.filter(isActive)

  // 五格 KPI：全部时间。
  const daily = new Map<number, number>()
  let total = 0
  for (const p of active) {
    const day = dayOfSeconds(p.at)
    daily.set(day, (daily.get(day) ?? 0) + p.tokens)
    total += p.tokens
  }
  const days = [...daily.keys()].sort((a, b) => a - b)
  const peak = days.length ? Math.max(...daily.values()) : 0
  let longestStreak = 0
  let run = 0
  let prev: number | null = null
  for (const day of days) {
    run = prev != null && day === prev + 1 ? run + 1 : 1
    longestStreak = Math.max(longestStreak, run)
    prev = day
  }
  const today = dayNumber(now)
  let cursor = daily.has(today) ? today : daily.has(today - 1) ? today - 1 : null
  let currentStreak = 0
  while (cursor != null && daily.has(cursor)) {
    currentStreak += 1
    cursor -= 1
  }

  // 最长聊天：同一 session_id 的首末消息跨度。
  const sessions = new Map<string, { min: number; max: number }>()
  for (const p of active) {
    if (!p.session_id) continue
    const s = sessions.get(p.session_id)
    if (!s) sessions.set(p.session_id, { min: p.at, max: p.at })
    else {
      if (p.at < s.min) s.min = p.at
      if (p.at > s.max) s.max = p.at
    }
  }
  let longestSessionMs: number | null = null
  for (const s of sessions.values()) {
    const span = (s.max - s.min) * 1000
    if (span > 0 && (longestSessionMs == null || span > longestSessionMs)) longestSessionMs = span
  }

  // 模型明细：按时间范围过滤。
  const from =
    range === 'all'
      ? Number.NEGATIVE_INFINITY
      : range === 'today'
        ? today
        : dayNumber(mondayOf(now))
  const endpointName = new Map(endpoints.map((e) => [e.id, e.label]))
  const runsInRange = runs.filter((r) => dayOfSeconds(r.started_at) >= from)
  const groups = new Map<
    string,
    { tokens: number; cost: number | null; cacheRead: number; cacheWrite: number; billed: number }
  >()
  for (const p of active) {
    if (dayOfSeconds(p.at) < from) continue
    const model = p.model?.trim() || '其他'
    const g = groups.get(model) ?? { tokens: 0, cost: null, cacheRead: 0, cacheWrite: 0, billed: 0 }
    g.tokens += p.tokens
    if (p.cost != null) g.cost = (g.cost ?? 0) + p.cost
    g.cacheRead += p.cache_read ?? 0
    g.cacheWrite += p.cache_write ?? 0
    g.billed += (p.input ?? 0) + (p.cache_read ?? 0) + (p.cache_write ?? 0)
    groups.set(model, g)
  }
  const models = [...groups.entries()]
    .map(([model, g]): UsageModelRow => {
      const modelRuns = runsInRange.filter((r) => r.model?.trim() === model)
      const sources = new Set(
        modelRuns
          .map((r) => (r.endpoint_id ? endpointName.get(r.endpoint_id) : null))
          .filter((name): name is string => !!name),
      )
      return {
        model,
        tokens: g.tokens,
        cost: g.cost,
        cacheRead: g.cacheRead,
        cacheWrite: g.cacheWrite,
        cacheHitPercent: g.billed > 0 ? Math.round((g.cacheRead / g.billed) * 100) : null,
        runs: runs.length > 0 ? modelRuns.length : null,
        source: sources.size === 0 ? null : sources.size === 1 ? [...sources][0] : '多个端点',
      }
    })
    .sort((a, b) => b.tokens - a.tokens)

  // 统计覆盖：全部时间，回答「这些数字缺了什么」。
  let missingTokens = 0
  let unknownPrice = 0
  let fallbackModel = 0
  for (const p of points) {
    if (p.missing_usage || p.tokens <= 0) {
      missingTokens += 1
      continue
    }
    if (p.cost == null) unknownPrice += 1
    if (!p.model?.trim()) fallbackModel += 1
  }

  return {
    totals: { total, peak, currentStreak, longestStreak, longestSessionMs },
    models,
    coverage: { missingTokens, unknownPrice, fallbackModel },
  }
}
