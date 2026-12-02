import { describe, it, expect } from 'vitest'
import { applyStoredOrder, dropIndexAt, reorderSubset, reorderWithinGroups } from './listReorder'

const ids = (list: { id: string }[]) => list.map((x) => x.id)
const rows = (...names: string[]) => names.map((id) => ({ id }))

describe('列表排序的纯函数', () => {
  it('dropIndexAt：按每一行中线判断插到它前面', () => {
    const rects = [
      { top: 0, bottom: 40 },
      { top: 40, bottom: 80 },
    ]
    expect(dropIndexAt(rects, -5)).toBe(0)
    expect(dropIndexAt(rects, 19)).toBe(0)
    expect(dropIndexAt(rects, 21)).toBe(1)
    expect(dropIndexAt(rects, 200)).toBe(2)
    expect(dropIndexAt([], 10)).toBe(0)
  })

  it('reorderWithinGroups：只在同组内换位置，返回新数组', () => {
    const input = ['a', 'b', 'c', 'd']
    const groupOf = (id: string) => (id === 'a' ? 0 : 1)
    // 把 a（组 0）拖到第 2 个插入位 → 组 0 只有它自己，位置不变
    expect(reorderWithinGroups(input, 'a', 2, groupOf)).toEqual(['a', 'b', 'c', 'd'])
    // 把 b（组 1）拖到组内最后 → a 不动，b 落到 d 后面
    expect(reorderWithinGroups(input, 'b', 4, groupOf)).toEqual(['a', 'c', 'd', 'b'])
    expect(input).toEqual(['a', 'b', 'c', 'd'])
  })

  it('applyStoredOrder：列到的按顺序在前，没列到的按原顺序接在后面', () => {
    const items = rows('a', 'b', 'c')
    expect(ids(applyStoredOrder(items, ['c', 'a']))).toEqual(['c', 'a', 'b'])
    // 顺序里有过期的 id（项目已删）→ 忽略
    expect(ids(applyStoredOrder(items, ['gone', 'b']))).toEqual(['b', 'a', 'c'])
    // 没有存过顺序 → 原样
    expect(ids(applyStoredOrder(items, []))).toEqual(['a', 'b', 'c'])
  })

  it('reorderSubset：可见行换顺序，隐藏项原地不动', () => {
    // 完整序列 a b(隐藏) c d；用户把 d 拖到 c 前面
    expect(reorderSubset(['a', 'b', 'c', 'd'], ['a', 'd', 'c'])).toEqual(['a', 'b', 'd', 'c'])
  })
})
