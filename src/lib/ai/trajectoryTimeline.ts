/** 时间概览（B 档）的模型：三泳道、时间域、区间命中（从 `trajectoryView` 拆出来）。 */
import type { TrajectoryKind, TrajectoryRecord } from './trajectoryView'

/* ==========================================================================
   时间概览（B 档：DSH 的三泳道）
   --------------------------------------------------------------------------
   三条泳道 = 输入 / 模型 / 工具，横轴是**真实时间**。
   一条记录要进时间线，必须有一个真实的开始时刻：
     · 用户 / 助手：消息的 `timestamp`；
     · 工具：`startedAt`（store 在派发那一刻记的；老会话没有 → 画成点，不编区间）。
   没有耗时的记录画成 2px 的点；有耗时的画成 `开始 → 开始 + 耗时`。
   ========================================================================== */

export type TimelineLane = 0 | 1 | 2

export interface TimelineSpan {
  id: string
  kind: TrajectoryKind
  lane: TimelineLane
  start: number
  end: number
  /** 助手：首 token 到达的时刻（条的左半段是等待，右半段是解码）。 */
  ttftEnd?: number
  error?: boolean
  /** 只有时间点、没有测得区间。 */
  point: boolean
  /** 位置是按"本步模型结束"推算的（老会话没有工具派发时刻），气泡要标出来。 */
  derived?: boolean
}

export interface TimelineModel {
  spans: TimelineSpan[]
  /** 时间域（ms）。`hasTiming === false` 时这两格没有意义。 */
  startsAt: number
  endsAt: number
  /** 每轮开始的位置（画 0.5px 竖线）。 */
  turnBoundaries: number[]
  hasTiming: boolean
}

const LANE_OF: Record<TrajectoryKind, TimelineLane> = {
  user: 0,
  assistant: 1,
  tool: 2,
}

/**
 * 记录 → 时间线条。没有开始时刻的记录不进时间线（宁缺不编）。
 *
 * 工具行的开始时刻是**派发时刻**：量到的用量的（`tool.startedAt`）；老会话没有这一格时，
 * `buildTrajectory` 会按"本步模型结束"推一个上界并标 `derivedStart` —— 这里照用，
 * 但把 `derived` 带到条上，气泡里写「推算」。两者都没有的工具仍然不画。
 */
export function buildTimeline(records: readonly TrajectoryRecord[]): TimelineModel {
  const spans: TimelineSpan[] = []
  const turnBoundaries: number[] = []
  let startsAt = Number.POSITIVE_INFINITY
  let endsAt = Number.NEGATIVE_INFINITY

  for (const record of records) {
    if (record.step === 0 && typeof record.at === 'number') turnBoundaries.push(record.at)

    const start = record.at
    if (typeof start !== 'number' || !Number.isFinite(start)) continue

    const duration =
      typeof record.durationMs === 'number' && record.durationMs > 0 ? record.durationMs : 0
    const end = duration > 0 ? start + duration : start
    const span: TimelineSpan = {
      id: record.id,
      kind: record.kind,
      lane: LANE_OF[record.kind],
      start,
      end,
      error: record.error,
      point: duration === 0,
      derived: record.derivedStart || undefined,
    }
    if (
      record.kind === 'assistant' &&
      duration > 0 &&
      typeof record.ttftMs === 'number' &&
      record.ttftMs > 0 &&
      record.ttftMs < duration
    ) {
      span.ttftEnd = start + record.ttftMs
    }
    spans.push(span)
    startsAt = Math.min(startsAt, start)
    endsAt = Math.max(endsAt, end)
  }

  if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt) || endsAt <= startsAt) {
    return { spans: [], startsAt: 0, endsAt: 0, turnBoundaries: [], hasTiming: false }
  }
  return { spans, startsAt, endsAt, turnBoundaries, hasTiming: true }
}

/** 时间点 → `HH:MM:SS`（时间线上悬停用的本地时刻）。 */
export function formatClockTime(ts: number): string {
  const at = new Date(ts)
  if (Number.isNaN(at.getTime())) return '—'
  const two = (value: number) => String(value).padStart(2, '0')
  return `${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}`
}

/** 与给定时间区间有重叠的记录 id（拖选聚焦用）。 */
export function recordsWithin(
  spans: readonly TimelineSpan[],
  from: number,
  to: number,
): Set<string> {
  const start = Math.min(from, to)
  const end = Math.max(from, to)
  const hits = new Set<string>()
  for (const span of spans) {
    // 点也算"在区间内"：它的时刻落在区间里就算命中。
    if (span.start <= end && span.end >= start) hits.add(span.id)
  }
  return hits
}
