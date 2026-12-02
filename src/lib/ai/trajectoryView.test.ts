import { describe, expect, it } from 'vitest'
import type { ChatItem, ToolCardView } from './transcript'
import {
  allStepKeys,
  buildTrajectory,
  planRows,
  preview,
  stepKey,
  summarizeStep,
  throughput,
} from './trajectoryView'
import { buildTimeline, recordsWithin } from './trajectoryTimeline'
import { inspectorTabs, searchRecords } from './trajectoryInspect'

const item = (over: Partial<ChatItem> = {}): ChatItem => ({
  id: 'i1',
  index: 0,
  role: 'assistant',
  text: '',
  thinking: '',
  streaming: false,
  error: null,
  stopped: false,
  tools: [],
  ...over,
})

const tool = (over: Partial<ToolCardView> = {}): ToolCardView => ({
  id: 't1',
  name: 'get_dataset_fields',
  args: { datasetId: 'd1' },
  status: 'ok',
  resultText: '{"fields":[]}',
  durationMs: 120,
  ...over,
})

/** 一轮：用户 → 两次调用（第二次带一个工具）。 */
const conversation = (): ChatItem[] => [
  item({ id: 'u1', role: 'user', text: '查一下这个数据集', timestamp: 1_000 }),
  item({
    id: 'a1',
    text: '我先看看字段',
    timestamp: 2_000,
    usage: { input: 100, output: 20, cacheRead: 0, cacheWrite: 0 },
    timing: { durationMs: 1_200, ttftMs: 200 },
  }),
  item({
    id: 'a2',
    text: '字段拿到了',
    timestamp: 3_000,
    tools: [tool()],
    usage: { input: 120, output: 50, cacheRead: 0, cacheWrite: 0 },
    timing: { durationMs: 2_000, ttftMs: 500 },
    turnUsage: {
      calls: 2,
      input: 220,
      output: 70,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 290,
      cost: 0,
      models: ['m'],
      durationMs: 3_200,
      wallDurationMs: 4_000,
    },
  }),
]

describe('轨迹模型 · 轮 / 步 / 记录', () => {
  it('用户开一轮，助手与工具归到下一轮里', () => {
    const model = buildTrajectory(conversation())
    expect(model.turns).toHaveLength(1)
    expect(model.turns[0].turn).toBe(1)
    expect(model.turns[0].prompt).toBe('查一下这个数据集')
    expect(model.records.map((record) => record.kind)).toEqual([
      'user',
      'assistant',
      'assistant',
      'tool',
    ])
  })

  it('账本序号是连着的；用户行不属于任何一步', () => {
    const model = buildTrajectory(conversation())
    expect(model.records.map((record) => record.index)).toEqual([1, 2, 3, 4])
    expect(model.records.map((record) => record.step)).toEqual([0, 1, 2, 2])
  })

  it('请求号按全会话递增；工具沿用所属请求的号；用户行是 0', () => {
    const model = buildTrajectory(conversation())
    expect(model.records.map((record) => record.request)).toEqual([0, 1, 2, 2])
  })

  it('汇总取整轮的用量与墙上时间，不另算', () => {
    const model = buildTrajectory(conversation())
    expect(model.stats).toEqual({ turns: 1, calls: 2, tokens: 290, durationMs: 4_000 })
  })

  it('工具行带着参数与结果的单行预览，状态跟 tool 一致', () => {
    const model = buildTrajectory(conversation())
    const row = model.records[3]
    expect(row.tool?.name).toBe('get_dataset_fields')
    expect(row.argsText).toBe('{"datasetId":"d1"}')
    expect(row.resultText).toBe('{"fields":[]}')
    expect(row.error).toBe(false)
  })

  it('只有助手、没有用户的历史也能挂成一轮', () => {
    const model = buildTrajectory([item({ id: 'a9', text: '来了' })])
    expect(model.turns).toHaveLength(1)
    expect(model.turns[0].prompt).toBe('')
    expect(model.records[0].kind).toBe('assistant')
  })

  it('空会话是空模型，不是一轮空行', () => {
    const model = buildTrajectory([])
    expect(model.turns).toEqual([])
    expect(model.records).toEqual([])
    expect(model.stats.turns).toBe(0)
  })
})

describe('轨迹模型 · 折叠', () => {
  it('折整轮：只留一行摘要', () => {
    const model = buildTrajectory(conversation())
    const rows = planRows(model, { turns: new Set([1]), steps: new Set() })
    expect(rows).toHaveLength(1)
    expect(rows[0].collapsed).toBe('turn')
    expect(rows[0].turnStart).toBe(true)
    expect(rows[0].turnEnd).toBe(true)
    expect(rows[0].summary).toMatch(/^2 个步骤 · \d+ 个工具调用$/)
  })

  it('折单步：这一行的助手 + 工具并成一行，别的步还在', () => {
    const model = buildTrajectory(conversation())
    const rows = planRows(model, { turns: new Set(), steps: new Set([stepKey(1, 2)]) })
    // 用户 + 第 1 步 + 第 2 步（折叠）= 3 行
    expect(rows).toHaveLength(3)
    const folded = rows[2]
    expect(folded.collapsed).toBe('step')
    expect(folded.summary).toContain('1 个工具调用')
  })

  it('「收起调用」的键覆盖所有步', () => {
    const model = buildTrajectory(conversation())
    expect(allStepKeys(model)).toEqual([stepKey(1, 1), stepKey(1, 2)])
    const rows = planRows(model, { turns: new Set(), steps: new Set(allStepKeys(model)) })
    // 用户行不属于任何一步，不会被「收起调用」折掉。
    expect(rows).toHaveLength(3)
    expect(rows[0].record.kind).toBe('user')
    expect(rows.slice(1).every((row) => row.collapsed === 'step')).toBe(true)
  })

  it('摘要照设计稿：工具数 + 名字（不是"正文 + 耗时"那套）', () => {
    const model = buildTrajectory(conversation())
    const step = model.records.filter((record) => record.step === 2)
    expect(summarizeStep(step)).toBe('1 个工具调用 · get_dataset_fields')
  })
})

describe('轨迹模型 · 搜索', () => {
  it('命中正文、参数、结果、工具名与思考', () => {
    const items = [...conversation(), item({ id: 'a3', text: '收尾', thinking: '再核一遍字段' })]
    const model = buildTrajectory(items)
    expect(searchRecords(model.records, '字段拿到').size).toBe(1)
    expect(searchRecords(model.records, 'get_dataset').size).toBe(1)
    expect(searchRecords(model.records, 'datasetId').size).toBe(1)
    expect(searchRecords(model.records, '再核一遍').size).toBe(1)
    expect(searchRecords(model.records, '不存在').size).toBe(0)
  })

  it('空查询不筛任何行', () => {
    const model = buildTrajectory(conversation())
    expect(searchRecords(model.records, '   ').size).toBe(0)
  })
})

describe('轨迹模型 · 检查器页签', () => {
  it('工具：概述 / 参数 / 结果 / 原始 JSON', () => {
    const model = buildTrajectory(conversation())
    const row = model.records[3]
    expect(inspectorTabs(row)).toEqual(['overview', 'params', 'result', 'raw'])
  })

  it('没结果的工具不出「结果」页', () => {
    const model = buildTrajectory([
      item({ id: 'a1', text: '跑一下', tools: [tool({ status: 'running', resultText: '' })] }),
    ])
    expect(inspectorTabs(model.records[1])).toEqual(['overview', 'params', 'raw'])
  })

  it('助手：有正文 / 思考 / 工具 / 用量才出对应页', () => {
    const model = buildTrajectory(conversation())
    expect(inspectorTabs(model.records[1])).toEqual(['overview', 'content', 'usage'])
    expect(inspectorTabs(model.records[2])).toEqual(['overview', 'content', 'tools', 'usage'])
  })

  it('用户：只有正文时出两页', () => {
    const model = buildTrajectory(conversation())
    expect(inspectorTabs(model.records[0])).toEqual(['overview', 'content'])
  })
})

describe('轨迹模型 · 读数', () => {
  it('吞吐按解码时间算（总时长 − 首 token），不是按总时长', () => {
    const model = buildTrajectory(conversation())
    const row = model.records[2]
    // 50 tok / (2000 − 500) ms = 33.33 tok/s
    expect(throughput(row)).toBeCloseTo(33.33, 1)
  })

  it('缺首 token / 缺用量时不出吞吐，不编数字', () => {
    const model = buildTrajectory([
      item({ id: 'a1', text: 'x', usage: { input: 1, output: 5, cacheRead: 0, cacheWrite: 0 } }),
    ])
    expect(throughput(model.records[0])).toBeNull()
  })

  it('预览压成单行、超长截断', () => {
    expect(preview({ a: 1, b: 'x  y' })).toBe('{"a":1,"b":"x y"}')
    expect(preview('x'.repeat(200))).toHaveLength(121)
  })
})

describe('时间线 · 三泳道', () => {
  const timed = (): ChatItem[] => [
    item({ id: 'u1', role: 'user', text: '问', timestamp: 1_000 }),
    item({
      id: 'a1',
      text: '答',
      timestamp: 2_000,
      timing: { durationMs: 1_000, ttftMs: 300 },
      tools: [tool({ startedAt: 2_000, durationMs: 200 })],
    }),
  ]

  it('按 kind 分泳道，横轴是真实时间', () => {
    const tl = buildTimeline(buildTrajectory(timed()).records)
    expect(tl.hasTiming).toBe(true)
    expect(tl.startsAt).toBe(1_000)
    expect(tl.endsAt).toBe(3_000)
    expect(tl.spans.map((span) => span.lane)).toEqual([0, 1, 2])
    expect(tl.spans.map((span) => span.kind)).toEqual(['user', 'assistant', 'tool'])
    expect(tl.spans[1].ttftEnd).toBe(2_300)
    expect(tl.turnBoundaries).toEqual([1_000])
  })

  it('没有耗时的记录画成点；连本步耗时都没有的工具不进时间线', () => {
    const items: ChatItem[] = [
      item({ id: 'u1', role: 'user', text: '问', timestamp: 1_000 }),
      item({ id: 'a1', text: '答', timestamp: 2_000, tools: [tool({ durationMs: 200 })] }),
    ]
    const tl = buildTimeline(buildTrajectory(items).records)
    expect(tl.spans.map((span) => span.point)).toEqual([true, true])
    // 没有派发时刻、也没有本步耗时 ⇒ 无从推算，宁缺不编。
    expect(tl.spans.some((span) => span.kind === 'tool')).toBe(false)
  })

  it('老会话没有派发时刻：按"本步模型结束"推算，并标 derived', () => {
    const items: ChatItem[] = [
      item({ id: 'u1', role: 'user', text: '问', timestamp: 1_000 }),
      item({
        id: 'a1',
        text: '答',
        timestamp: 2_000,
        timing: { durationMs: 1_000, ttftMs: 300 },
        tools: [tool({ durationMs: 200 })],
      }),
    ]
    const records = buildTrajectory(items).records
    const toolRecord = records.find((record) => record.kind === 'tool')
    // 本步在 3_000 结束 ⇒ 工具从这里派发
    expect(toolRecord?.at).toBe(3_000)
    expect(toolRecord?.derivedStart).toBe(true)

    const tl = buildTimeline(records)
    const span = tl.spans.find((item2) => item2.kind === 'tool')
    expect(span?.start).toBe(3_000)
    expect(span?.end).toBe(3_200)
    expect(span?.derived).toBe(true)
  })

  it('量到的派发时刻优先，且不标 derived', () => {
    const items: ChatItem[] = [
      item({ id: 'u1', role: 'user', text: '问', timestamp: 1_000 }),
      item({
        id: 'a1',
        text: '答',
        timestamp: 2_000,
        timing: { durationMs: 1_000, ttftMs: 300 },
        tools: [tool({ startedAt: 2_100, durationMs: 200 })],
      }),
    ]
    const records = buildTrajectory(items).records
    const toolRecord = records.find((record) => record.kind === 'tool')
    expect(toolRecord?.at).toBe(2_100)
    expect(toolRecord?.derivedStart).toBe(false)
    expect(buildTimeline(records).spans.find((span) => span.kind === 'tool')?.derived).toBe(
      undefined,
    )
  })

  it('全都没计时 = 没有时间线（不画一条假轴）', () => {
    const tl = buildTimeline(
      buildTrajectory([item({ id: 'u1', role: 'user', text: '问' })]).records,
    )
    expect(tl.hasTiming).toBe(false)
    expect(tl.spans).toEqual([])
  })

  it('区间命中的记录：点在区间里也算', () => {
    const tl = buildTimeline(buildTrajectory(timed()).records)
    const ids = recordsWithin(tl.spans, 2_050, 2_500)
    expect(ids.has('a1:assistant')).toBe(true)
    expect(ids.has('a1:tool:t1')).toBe(true)
    // 用户那个点在 1000，不在区间里。
    expect(ids.has('u1:user')).toBe(false)
  })
})
