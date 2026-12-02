import { describe, it, expect } from 'vitest'
import { queryView } from './queryView'

const describeErr = (e: unknown) => `错：${String(e)}`

describe('queryView', () => {
  it('没数据：读之前、读的时候都是加载中', () => {
    expect(queryView({ data: undefined, error: null, isFetching: false }, describeErr)).toEqual({
      loading: true,
      error: null,
    })
    expect(queryView({ data: undefined, error: null, isFetching: true }, describeErr).loading).toBe(
      true,
    )
  })

  it('读失败显示错误；重试期间回到加载中，不挂着旧错误', () => {
    expect(queryView({ data: undefined, error: 'x', isFetching: false }, describeErr)).toEqual({
      loading: false,
      error: '错：x',
    })
    expect(queryView({ data: undefined, error: 'x', isFetching: true }, describeErr)).toEqual({
      loading: true,
      error: null,
    })
  })

  it('有数据时后台重读不算加载中；重读失败照样报', () => {
    expect(queryView({ data: [], error: null, isFetching: true }, describeErr)).toEqual({
      loading: false,
      error: null,
    })
    expect(queryView({ data: [], error: 'x', isFetching: false }, describeErr).error).toBe('错：x')
  })
})
