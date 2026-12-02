import { describe, it, expect } from 'vitest'
import type { FieldProfile, VersionProfile } from '../fileIngestApi'
import { MAX_PROFILE_FIELDS, MAX_PROFILE_TOP_VALUES, summarizeProfile } from './tools'

function field(over: Partial<FieldProfile> = {}): FieldProfile {
  return {
    name: 'f',
    dtype: 'text',
    null_count: 0,
    null_ratio: 0,
    unique_count: 1,
    min: null,
    max: null,
    top_values: [],
    max_len: null,
    min_len: null,
    avg_len: null,
    mean: null,
    median: null,
    stddev: null,
    q1: null,
    q3: null,
    sum: null,
    histogram: null,
    bool_true_count: null,
    bool_false_count: null,
    ...over,
  }
}

function profile(over: Partial<VersionProfile> = {}): VersionProfile {
  return {
    version_id: 'v1',
    row_count: 10,
    field_count: 1,
    fields: [field()],
    quality: [],
    ...over,
  }
}

describe('summarizeProfile —— 发给模型的东西必须有界', () => {
  it('只保留模型用得上的列级摘要，丢掉直方图等重负载', () => {
    const summary = summarizeProfile(
      profile({
        fields: [
          field({
            name: 'amount',
            dtype: 'number',
            null_ratio: 0.123456789,
            unique_count: 42,
            min: '1',
            max: '99',
            mean: 12.5,
            median: 11,
            top_values: [
              { value: 'a', count: 3 },
              { value: 'b', count: 2 },
            ],
            histogram: [{ from: '0', to: '1', count: 5 }],
          }),
        ],
      }),
    )

    expect(summary.fields).toHaveLength(1)
    expect(summary.fields[0]).toEqual({
      name: 'amount',
      dtype: 'number',
      // 4 位小数：够用，且不会把浮点尾巴塞进 prompt
      null_ratio: 0.1235,
      unique_count: 42,
      min: '1',
      max: '99',
      mean: 12.5,
      median: 11,
      top_values: ['a', 'b'],
    })
    // 重负载字段一个都不能漏出去
    expect(JSON.stringify(summary)).not.toContain('histogram')
    expect(summary).not.toHaveProperty('fields.0.histogram')
  })

  it('字段数超上限时截断并置 truncated', () => {
    const many = Array.from({ length: MAX_PROFILE_FIELDS + 3 }, (_, i) => field({ name: `c${i}` }))
    const summary = summarizeProfile(profile({ fields: many, field_count: many.length }))

    expect(summary.fields).toHaveLength(MAX_PROFILE_FIELDS)
    expect(summary.truncated).toBe(true)
    // 报给模型的是**真实**字段数，不是截断后的数量 —— 否则它会以为数据集就这么宽
    expect(summary.field_count).toBe(many.length)
  })

  it('没超上限时不置 truncated，且取值样例也被夹住', () => {
    const summary = summarizeProfile(
      profile({
        fields: [
          field({
            top_values: Array.from({ length: MAX_PROFILE_TOP_VALUES + 4 }, (_, i) => ({
              value: `v${i}`,
              count: 1,
            })),
          }),
        ],
      }),
    )
    expect(summary.truncated).toBe(false)
    expect(summary.fields[0].top_values).toHaveLength(MAX_PROFILE_TOP_VALUES)
  })

  it('quality 标记透传（结果不完整是一等信息）', () => {
    const summary = summarizeProfile(
      profile({ quality: [{ code: 'profile_incomplete', message: 'Profile 不完整' }] }),
    )
    expect(summary.quality).toEqual(['Profile 不完整'])
  })
})
