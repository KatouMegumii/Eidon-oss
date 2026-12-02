import { describe, expect, it } from 'vitest'
import type { TimelineModel, TimelineSpan } from './trajectoryTimeline'
import {
  buildLayout,
  durationPositions,
  idsInPositions,
  nearestId,
  sequencePositions,
} from './trajectoryProjection'

const span = (id: string, start: number, end: number): TimelineSpan => ({
  id,
  kind: 'assistant',
  lane: 1,
  start,
  end,
  point: end === start,
})

const modelOf = (spans: TimelineSpan[], boundaries: number[] = []): TimelineModel => ({
  spans,
  startsAt: spans.length > 0 ? Math.min(...spans.map((s) => s.start)) : 0,
  endsAt: spans.length > 0 ? Math.max(...spans.map((s) => s.end)) : 0,
  turnBoundaries: boundaries,
  hasTiming: spans.length > 0,
})

describe('时间线投影 · 序列（默认）', () => {
  it('第 i 条占 [i/N, (i+1)/N]，跟真实时长无关', () => {
    expect(sequencePositions(3)).toEqual([
      { a: 0, b: 1 / 3 },
      { a: 1 / 3, b: 2 / 3 },
      { a: 2 / 3, b: 1 },
    ])
  })

  it('轮界取"这一轮第一条"的槽位起点', () => {
    const model = modelOf([span('a', 0, 100), span('b', 500, 600), span('c', 900, 900)])
    const layout = buildLayout(model, true)
    expect(layout.boundaryAt(0)).toBe(0)
    expect(layout.boundaryAt(500)).toBeCloseTo(1 / 3, 6)
    expect(layout.boundaryAt(900)).toBeCloseTo(2 / 3, 6)
    // 越界（没有比它更晚的条）→ 收到末尾
    expect(layout.boundaryAt(9_999)).toBe(1)
  })
})

describe('时间线投影 · 实际耗时（空档要压掉）', () => {
  it('没有空档时就是真实时长的比例', () => {
    // 1s + 4s，首尾相接 ⇒ 25% / 75%
    const positions = durationPositions(modelOf([span('a', 0, 1_000), span('b', 1_000, 5_000)]))
    expect(positions[0]).toEqual({ a: 0, b: 0.2 })
    expect(positions[1]).toEqual({ a: 0.2, b: 1 })
  })

  it('中间隔了一小时也没关系：空档压掉，两条各占一半', () => {
    // 用户截图里的形状：第一轮 0–1s，下一轮在 1 小时后。按原始时间画，
    // 两条都会缩到最左边百分之零点几的宽度里。
    const positions = durationPositions(
      modelOf([span('a', 0, 1_000), span('b', 3_600_000, 3_601_000)]),
    )
    expect(positions[0].a).toBe(0)
    expect(positions[0].b).toBeCloseTo(0.5, 6)
    expect(positions[1].a).toBeCloseTo(0.5, 6)
    expect(positions[1].b).toBeCloseTo(1, 6)
  })

  it('压掉空档之后，宽度仍然按各自耗时成比例', () => {
    // 1s 的活儿 + 空档 + 10s 的活儿
    const positions = durationPositions(modelOf([span('a', 0, 1_000), span('b', 2_000, 12_000)]))
    const widthOf = (pos: { a: number; b: number }) => pos.b - pos.a
    expect(widthOf(positions[0])).toBeCloseTo(1 / 11, 6)
    expect(widthOf(positions[1])).toBeCloseTo(10 / 11, 6)
    // 中间那 1s 空档不再占位置
    expect(positions[0].b).toBeCloseTo(positions[1].a, 6)
  })

  it('只有时刻、没有耗时的记录是零宽的点', () => {
    const positions = durationPositions(modelOf([span('a', 0, 0), span('b', 1_000, 1_500)]))
    expect(positions[0]).toEqual({ a: 0, b: 0 })
    expect(positions[1]).toEqual({ a: 0, b: 1 })
  })

  it('全都是点（一条耗时都没有）时退回等分，而不是全挤在原点', () => {
    const positions = durationPositions(
      modelOf([span('a', 0, 0), span('b', 10, 10), span('c', 20, 20)]),
    )
    expect(positions).toEqual(sequencePositions(3))
  })
})

describe('时间线投影 · 命中与最近一条', () => {
  const model = modelOf([span('a', 0, 1_000), span('b', 2_000, 3_000), span('c', 5_000, 5_000)])

  it('重叠就算命中（点也算）；区间反着给也行', () => {
    const layout = buildLayout(model, true)
    expect([...idsInPositions(model, layout, 0, 0.2)]).toEqual(['a'])
    // 0.6 → 0.3 反着给，落在第二条上
    expect([...idsInPositions(model, layout, 0.55, 0.35)]).toEqual(['b'])
    expect([...idsInPositions(model, layout, 0, 1)]).toEqual(['a', 'b', 'c'])
  })

  it('最近一条按位置算，不按时刻算', () => {
    // 序列：三等分；最右端就是最后一条
    const sequence = buildLayout(model, true)
    expect(nearestId(model, sequence, 0.05)).toBe('a')
    expect(nearestId(model, sequence, 0.95)).toBe('c')

    // 时长：a 0–50%、b 50–100%、c 是一个落在末尾的点（1.0）⇒ 0.95 在 b 里
    const duration = buildLayout(model, false)
    expect(nearestId(model, duration, 0.05)).toBe('a')
    expect(nearestId(model, duration, 0.95)).toBe('b')
  })
})
