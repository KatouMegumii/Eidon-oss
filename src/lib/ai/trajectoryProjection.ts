/**
 * 时间线的**投影**（纯函数）。
 *
 * 同一份记录要画两种横轴（工具栏那枚「时长」）：
 *
 *   · `sequence`（默认，DSH 的「等宽序列」）：第 i 条占 `[i/N, (i+1)/N]`。
 *   · `duration`（按实际耗时）：每条的宽度 = 它自己跑了多久，但**把没人干活的空档压掉**
 *     —— 一次会话里绝大部分墙上时间是"用户在看 / 在想 / 窗口切走了"。真要按原始时刻画，
 *     几条都挤在最左边、右边一大片空白（用户 2026-10-30 的截图："选真实时间这个按钮的时候
 *     会变得很奇怪"；DSH 并不会把对话之间的间隔算进去）。
 *
 * 压缩算法（照 DSH 的判据）：按开始时刻排序扫一遍，维护"已被覆盖到的最晚结束"；
 * 下一段开始得比它晚，就把这段空档记进 `removed`，它以及后面所有段整体左移这么多。
 * 于是**只有"确实没人在跑"的间隙**被吃掉，段与段之间的相对位置与各自时长都保留。
 *
 * 投影只影响**位置**；气泡里的时刻与时长永远是真实值（`trajectorySpanTip` 直接读 span）。
 */
import type { TimelineModel } from './trajectoryTimeline'

export interface SpanPosition {
  a: number
  b: number
}

export interface TimelineLayout {
  /** 与 `model.spans` 同序的位置（0–1）。 */
  positions: readonly SpanPosition[]
  /** 轮界（时刻）→ 位置：落在这一轮第一条上；越界返回 1。 */
  boundaryAt: (at: number) => number
}

/** 序列投影：每条等分。 */
export function sequencePositions(count: number): SpanPosition[] {
  const slots = Math.max(1, count)
  return Array.from({ length: count }, (_, index) => ({
    a: index / slots,
    b: (index + 1) / slots,
  }))
}

/**
 * 时长投影：宽度 = 真实耗时，空档压掉。
 *
 * 退化情况：所有条都是"点"（一条耗时都没有）时压缩后的域宽是 0，全挤在原点 ——
 * 这时退回等分，至少还能一条条看清（跟序列投影同一读法），而不是画出一堆叠在一起的线。
 */
export function durationPositions(model: TimelineModel): SpanPosition[] {
  const spans = model.spans
  if (spans.length === 0) return []

  const raw = spans.map((span) => ({ start: span.start, end: Math.max(span.end, span.start) }))
  const order = raw
    .map((_, index) => index)
    .sort((left, right) => raw[left].start - raw[right].start || raw[left].end - raw[right].end)

  const offset = new Map<number, number>()
  let removed = 0
  let covered: number | null = null
  for (const index of order) {
    const { start, end } = raw[index]
    // 开始得比"已经被覆盖到的最晚结束"还晚 ⇒ 中间那段谁都没在跑，压掉。
    if (covered !== null && start > covered) removed += start - covered
    offset.set(index, removed)
    covered = covered === null ? end : Math.max(covered, end)
  }

  const projected = raw.map((span, index) => {
    const shift = offset.get(index) ?? 0
    return { start: span.start - shift, end: span.end - shift }
  })
  const min = Math.min(...projected.map((span) => span.start))
  const max = Math.max(...projected.map((span) => span.end))
  const width = max - min
  if (!(width > 0)) return sequencePositions(spans.length)

  return projected.map((span) => ({
    a: (span.start - min) / width,
    b: (span.end - min) / width,
  }))
}

export function buildLayout(model: TimelineModel, sequence: boolean): TimelineLayout {
  const positions = sequence ? sequencePositions(model.spans.length) : durationPositions(model)
  return {
    positions,
    boundaryAt: (at: number) => {
      // 轮界就是这一轮第一条的起点（两种投影都一样）。
      const index = model.spans.findIndex((span) => span.start >= at)
      if (index < 0) return 1
      return positions[index]?.a ?? 1
    },
  }
}

/** 落在某个区间里的记录 id（区间用位置表示，反着给也行）。 */
export function idsInPositions(
  model: TimelineModel,
  layout: TimelineLayout,
  from: number,
  to: number,
): Set<string> {
  const start = Math.min(from, to)
  const end = Math.max(from, to)
  const hits = new Set<string>()
  model.spans.forEach((span, index) => {
    const pos = layout.positions[index]
    if (!pos) return
    if (pos.a <= end && pos.b >= start) hits.add(span.id)
  })
  return hits
}

/** 离某个位置最近的一条（点空白时聚焦用）。 */
export function nearestId(model: TimelineModel, layout: TimelineLayout, at: number): string | null {
  let nearest: string | null = null
  let best = Number.POSITIVE_INFINITY
  model.spans.forEach((span, index) => {
    const pos = layout.positions[index]
    if (!pos) return
    const distance = at < pos.a ? pos.a - at : at > pos.b ? at - pos.b : 0
    if (distance < best) {
      best = distance
      nearest = span.id
    }
  })
  return nearest
}
