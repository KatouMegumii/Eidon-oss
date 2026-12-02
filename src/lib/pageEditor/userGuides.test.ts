import { describe, it, expect } from 'vitest'
import {
  DEFAULT_GUIDE_COLOR,
  GUIDE_COLORS,
  addGuide,
  boundGuides,
  clampGuidePos,
  guideColor,
  guideOffset,
  guideOffsetLabel,
  moveGuide,
  removeGuides,
  setGuideColor,
  type UserGuide,
} from './userGuides'

const g = (id: string, axis: 'v' | 'h', pos: number, color?: string): UserGuide => ({
  id,
  axis,
  pos,
  ...(color ? { color } : {}),
})

describe('用户参考线 · 纯逻辑', () => {
  it('加一条：位置夹回画布内并取整（画布坐标）', () => {
    const out = addGuide([], 'v', 123.6, 1200)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ axis: 'v', pos: 124 })
    // 越界夹回 [0, limit]
    expect(addGuide([], 'h', -50, 840)[0].pos).toBe(0)
    expect(addGuide([], 'h', 5000, 840)[0].pos).toBe(840)
    // 不改入参
    const base = [g('a', 'v', 10)]
    expect(addGuide(base, 'v', 20, 100)).toHaveLength(2)
    expect(base).toHaveLength(1)
  })

  it('clampGuidePos：非有限数给 0，不吐 NaN', () => {
    expect(clampGuidePos(Number.NaN, 100)).toBe(0)
    expect(clampGuidePos(Number.POSITIVE_INFINITY, 100)).toBe(0)
    expect(clampGuidePos(12.4, 100)).toBe(12)
  })

  it('拖动：改位置；位置没变 / 找不到都返回 null（别为一次空改动压快照）', () => {
    const base = [g('a', 'v', 10), g('b', 'h', 20)]
    expect(moveGuide(base, 'a', 40, 100)?.[0].pos).toBe(40)
    expect(moveGuide(base, 'a', 10, 100)).toBeNull()
    expect(moveGuide(base, '没有这个 id', 40, 100)).toBeNull()
    // 越界夹回
    expect(moveGuide(base, 'b', 999, 100)?.[1].pos).toBe(100)
  })

  it('删除：删指定的几条；没有可删的返回 null（**没有"删全部"那条路**了）', () => {
    const base = [g('a', 'v', 10), g('b', 'h', 20)]
    expect(removeGuides(base, ['a'])).toEqual([g('b', 'h', 20)])
    expect(removeGuides(base, ['a', 'b'])).toEqual([])
    expect(removeGuides(base, ['不存在'])).toBeNull()
  })

  it('拖动标签用**相对页面中心**的位置：居中 0、右/下为正、左/上为负', () => {
    // 画布 1200 宽 → 中心 600
    expect(guideOffset(600, 1200)).toBe(0)
    expect(guideOffset(720, 1200)).toBe(120)
    expect(guideOffset(520, 1200)).toBe(-80)
    // 取整：画布坐标本来就取整，这里兜住小数
    expect(guideOffset(600.4, 1200)).toBe(0)
    // 横向同理：画布 840 高 → 中心 420
    expect(guideOffset(420, 840)).toBe(0)
    expect(guideOffset(500, 840)).toBe(80)
    expect(guideOffset(340, 840)).toBe(-80)
  })

  it('标签文本：正数带 `+`，0 与负数照常（不写单位/说明）', () => {
    expect(guideOffsetLabel(0)).toBe('0')
    expect(guideOffsetLabel(120)).toBe('+120')
    expect(guideOffsetLabel(-80)).toBe('-80')
  })

  it('画布改小：参考线跟组件一样夹回页面内；没动就返回同一个数组', () => {
    const page = { width: 600, height: 400 }
    const base = [g('a', 'v', 100), g('b', 'v', 900), g('c', 'h', 900)]
    const out = boundGuides(page, base)
    expect(out.map((x) => x.pos)).toEqual([100, 600, 400])
    expect(base[1].pos).toBe(900) // 不改入参
    // 都在页面内 → 原样返回同一个数组（不压无意义的快照）
    const inside = [g('a', 'v', 10), g('b', 'h', 20)]
    expect(boundGuides(page, inside)).toBe(inside)
    expect(boundGuides(page, [])).toEqual([])
  })

  it('参考线**没有 localStorage 那条权宜路径**了（持久化只有页面数据一条）', async () => {
    const mod = await import('./userGuides')
    for (const gone of ['loadUserGuides', 'saveUserGuides', 'GUIDES_STORAGE_KEY']) {
      expect(gone in mod).toBe(false)
    }
  })

  it('颜色：没设就用默认色（老参考线长相不变）；改颜色走纯函数', () => {
    // 老数据（迁移 038 之后、加颜色之前存的）没有 color → 默认色 = 强调蓝
    expect(guideColor(g('a', 'v', 10))).toBe(DEFAULT_GUIDE_COLOR)
    expect(guideColor(g('a', 'v', 10, '#ff8800'))).toBe('#ff8800')

    const base = [g('a', 'v', 10), g('b', 'h', 20)]
    const out = setGuideColor(base, 'a', '#ff8800')
    expect(out?.[0]).toEqual({ id: 'a', axis: 'v', pos: 10, color: '#ff8800' })
    expect(out?.[1]).toBe(base[1]) // 别的一条不动
    expect(base[0].color).toBeUndefined() // 不改入参

    // 颜色没变 / 找不到 → null（别为一次空改动压快照）
    expect(setGuideColor(base, 'a', DEFAULT_GUIDE_COLOR)).toBeNull()
    expect(setGuideColor([g('a', 'v', 10, '#ff8800')], 'a', '#ff8800')).toBeNull()
    expect(setGuideColor(base, '没有这个 id', '#ff8800')).toBeNull()
  })

  it('色板：10 个，含默认色，名字与值都不重复', () => {
    expect(GUIDE_COLORS).toHaveLength(10)
    expect(GUIDE_COLORS.some((c) => c.value === DEFAULT_GUIDE_COLOR)).toBe(true)
    expect(new Set(GUIDE_COLORS.map((c) => c.value)).size).toBe(10)
    expect(new Set(GUIDE_COLORS.map((c) => c.name)).size).toBe(10)
    // 值都是十六进制色（与 Rust `is_hex_color` 同一口径）
    for (const c of GUIDE_COLORS) expect(c.value).toMatch(/^#[0-9a-f]{6}$/i)
  })
})
