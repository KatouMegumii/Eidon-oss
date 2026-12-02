import { describe, it, expect } from 'vitest'
import { addedVersionOf, groupModelSources, orderedSources } from './sourceGroups'
import type { ModelSourceOption } from './modelApi'

/**
 * 选来源时"一行一份数据集"：用户实测反馈是"展示每个版本太冗余了，只展示数据集名称去重"。
 * 这里锁住三件事：去重、默认那个版本是谁、以及**不猜**（拿不到信息时的退路）。
 */

const opt = (
  versionId: string,
  datasetName: string,
  label: string,
  extra: Partial<ModelSourceOption> = {},
) => ({ versionId, datasetName, versionLabel: label, ...extra }) as ModelSourceOption

describe('groupModelSources：按数据集去重', () => {
  it('一份数据集的多个版本收成一组，latest 用它自己声明的那个', () => {
    const groups = groupModelSources([
      opt('v1', '订单明细', 'v1', { datasetId: 'd1', versionNum: 1 }),
      opt('v2', '订单明细', 'v2', { datasetId: 'd1', versionNum: 2, latest: true }),
      opt('w1', '会员明细', 'v1', { datasetId: 'd2', versionNum: 1, latest: true }),
    ])
    expect(groups.map((g) => g.datasetName)).toEqual(['订单明细', '会员明细'])
    expect(groups[0].versions.map((v) => v.versionLabel)).toEqual(['v2', 'v1']) // 版本号大的在前
    expect(groups[0].latest.versionId).toBe('v2')
    expect(groups[1].latest.versionId).toBe('w1')
  })

  it('没有 datasetId 时按名字分组，latest 取版本号最大的（读标签里的 vN）', () => {
    const groups = groupModelSources([
      opt('a', '订单明细', 'v1'),
      opt('b', '订单明细', 'v3'),
      opt('c', '订单明细', 'v2'),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0].latest.versionId).toBe('b')
  })

  it('版本号完全读不出来时按传入顺序取最后一个，不瞎猜"谁更新"', () => {
    const groups = groupModelSources([opt('a', '订单明细', '快照A'), opt('b', '订单明细', '快照B')])
    expect(groups[0].latest.versionId).toBe('b')
  })

  it('加进来的是哪个版本：按已选的 versionId 认（不是"这份数据集在不在"）', () => {
    const [group] = groupModelSources([
      opt('v1', '订单明细', 'v1', { datasetId: 'd1', versionNum: 1 }),
      opt('v2', '订单明细', 'v2', { datasetId: 'd1', versionNum: 2, latest: true }),
    ])
    expect(addedVersionOf(group, [])).toBeNull()
    expect(addedVersionOf(group, ['v1'])?.versionId).toBe('v1')
    expect(addedVersionOf(group, ['zzz'])?.versionId).toBeUndefined()
  })
})

describe('orderedSources：顺序 = 选中的顺序', () => {
  it('按 selected 排，而不是工作区顺序（顺序决定 SQL 表别名与主表）', () => {
    const sources = [opt('v1', '订单明细', 'v1'), opt('w1', '会员明细', 'v1')]
    expect(orderedSources(sources, ['w1', 'v1']).map((s) => s.versionId)).toEqual(['w1', 'v1'])
    expect(orderedSources(sources, ['v1']).map((s) => s.versionId)).toEqual(['v1'])
  })

  it('选中的 id 在读到的来源里已经不存在时直接跳过，不占位', () => {
    expect(orderedSources([opt('v1', '订单明细', 'v1')], ['v1', 'gone'])).toHaveLength(1)
  })
})
