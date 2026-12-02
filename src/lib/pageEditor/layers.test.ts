import { describe, it, expect } from 'vitest'
import type { PageNode } from '../pageLayoutApi'
import { bringForward, bringToFront, dropIndexAt, sendBackward, sendToBack } from './layers'

const node = (id: string): PageNode => ({
  id,
  kind: 'text',
  props: { text: id, size: 24, weight: 600, color: '#1d2532', align: 'left' },
  x: 0,
  y: 0,
  w: 100,
  h: 40,
  hidden: false,
  locked: false,
})

const ids = (ns: PageNode[]) => ns.map((n) => n.id)

describe('图层拖动 · 插入位按行的中线算', () => {
  it('每一行取中线，指针在中线之上插到它前面', () => {
    const rows = [
      { top: 0, bottom: 40 },
      { top: 40, bottom: 80 },
      { top: 80, bottom: 120 },
    ]
    expect(dropIndexAt(rows, -5)).toBe(0)
    expect(dropIndexAt(rows, 19)).toBe(0)
    expect(dropIndexAt(rows, 21)).toBe(1)
    expect(dropIndexAt(rows, 61)).toBe(2)
    expect(dropIndexAt(rows, 200)).toBe(3)
    expect(dropIndexAt([], 10)).toBe(0)
  })
})

/**
 * 右键菜单那四条（「置于顶层 / 置于底层 / 前移一层 / 后移一层」）：
 * 吃**存储序**、可以一次动整个多选集、保持组内相对顺序；没动就返回 null。
 */
describe('图层顺序 · 右键菜单（置于顶层 / 底层 / 前移 / 后移）', () => {
  const base = [node('a'), node('b'), node('c')] // 存储序：c 画在最上面

  it('置于顶层 / 置于底层：整组挪到数组末尾 / 开头', () => {
    expect(ids(bringToFront(base, ['a'])!)).toEqual(['b', 'c', 'a'])
    expect(ids(sendToBack(base, ['c'])!)).toEqual(['c', 'a', 'b'])
    // 已经在那一端 = 没动
    expect(bringToFront(base, ['c'])).toBeNull()
    expect(sendToBack(base, ['a'])).toBeNull()
    expect(bringToFront(base, ['不存在'])).toBeNull()
    // 不改入参
    expect(ids(base)).toEqual(['a', 'b', 'c'])
  })

  it('前移 / 后移一层：整组与相邻的未选中节点交换', () => {
    expect(ids(bringForward(base, ['a'])!)).toEqual(['b', 'a', 'c'])
    expect(ids(sendBackward(base, ['c'])!)).toEqual(['a', 'c', 'b'])
    expect(bringForward(base, ['c'])).toBeNull()
    expect(sendBackward(base, ['a'])).toBeNull()
  })

  it('多选整组一起动，保持组内相对顺序', () => {
    expect(ids(bringToFront(base, ['a', 'b'])!)).toEqual(['c', 'a', 'b'])
    expect(ids(sendToBack(base, ['b', 'c'])!)).toEqual(['b', 'c', 'a'])
    // 相邻两个一起前移：都往上挪一格，不会互相顶掉
    expect(ids(bringForward(base, ['a', 'b'])!)).toEqual(['c', 'a', 'b'])
    // 相邻两个一起后移
    expect(ids(sendBackward(base, ['b', 'c'])!)).toEqual(['b', 'c', 'a'])
  })
})
