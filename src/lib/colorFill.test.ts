import { describe, it, expect } from 'vitest'
import {
  activeStop,
  cssFill,
  defaultGradient,
  fromHex,
  hslToRgb,
  hsvToRgb,
  parseFill,
  rgbToHsl,
  rgbToHsv,
  rgba,
  solidCss,
  toHex,
  whiteFill,
  type Fill,
} from './colorFill'

/**
 * 填充值的纯函数层（用户 2026-10-14 选了"渐变全覆盖"）。
 * 最要紧的一条：**`parseFill` 必须能吃下 `cssFill` 的输出** —— 存进库里再读回来不能变形，
 * 否则调色盘一打开就把用户的颜色改了。
 */
describe('colorFill · 颜色互转', () => {
  it('hsv ⇄ rgb 往返', () => {
    expect(hsvToRgb(0, 100, 100)).toEqual([255, 0, 0])
    expect(hsvToRgb(120, 100, 100)).toEqual([0, 255, 0])
    expect(hsvToRgb(240, 100, 100)).toEqual([0, 0, 255])
    expect(rgbToHsv(255, 0, 0)).toMatchObject({ h: 0, s: 100, v: 100, a: 1 })
  })

  it('hsl ⇄ rgb 往返', () => {
    expect(hslToRgb(0, 100, 50)).toEqual([255, 0, 0])
    expect(rgbToHsl(255, 0, 0)).toMatchObject({ h: 0, s: 100, l: 50 })
  })

  it('fromHex 认 3/4/6/8 位，认不出给 null', () => {
    expect(fromHex('#f00')).toMatchObject({ h: 0, s: 100, v: 100, a: 1 })
    expect(fromHex('#ff000080')?.a).toBeCloseTo(0.5, 2)
    expect(fromHex('nope')).toBeNull()
    expect(fromHex('#12345')).toBeNull()
  })

  it('toHex / rgba 的形状', () => {
    expect(toHex({ h: 0, s: 100, v: 100, a: 1 })).toBe('#ff0000')
    expect(toHex({ h: 0, s: 100, v: 100, a: 0.5 }, true)).toBe('#ff000080')
    expect(rgba({ h: 0, s: 100, v: 100, a: 1 })).toBe('rgba(255, 0, 0, 1)')
  })
})

describe('colorFill · 填充值', () => {
  const linear: Fill = {
    mode: 'linear',
    angle: 135,
    stops: [
      { id: 'a', pos: 0, c: fromHex('#536DE9')! },
      { id: 'b', pos: 100, c: fromHex('#C798DD')! },
    ],
  }

  it('纯色：全透明给字面量 transparent（后端与老数据都认它）', () => {
    expect(solidCss({ h: 0, s: 0, v: 0, a: 0 })).toBe('transparent')
    expect(solidCss(fromHex('#ff0000')!)).toBe('#ff0000')
    expect(solidCss(fromHex('#ff000080')!)).toBe('#ff000080')
  })

  it('cssFill：纯色 / 线性 / 径向', () => {
    expect(cssFill(whiteFill())).toBe('#ffffff')
    expect(cssFill(linear)).toBe('linear-gradient(135deg, #536de9ff 0%, #c798ddff 100%)')
    expect(cssFill({ ...linear, mode: 'radial' })).toBe(
      'radial-gradient(ellipse at center, #536de9ff 0%, #c798ddff 100%)',
    )
  })

  it('**往返一致**：parseFill(cssFill(f)) 不改变颜色（存进去再读回来不能变形）', () => {
    for (const f of [whiteFill(), linear, { ...linear, mode: 'radial' as const }]) {
      const back = parseFill(cssFill(f))
      expect(back.mode).toBe(f.mode)
      expect(back.angle).toBe(f.angle)
      expect(back.stops).toHaveLength(f.stops.length)
      f.stops.forEach((s, i) => {
        expect(back.stops[i]!.pos).toBe(s.pos)
        expect(toHex(back.stops[i]!.c, true)).toBe(toHex(s.c, true))
      })
    }
  })

  it('半透明色标也往返得住', () => {
    const f: Fill = {
      mode: 'linear',
      angle: 90,
      stops: [
        { id: 'a', pos: 0, c: { h: 0, s: 100, v: 100, a: 0.5 } },
        { id: 'b', pos: 100, c: { h: 240, s: 100, v: 100, a: 1 } },
      ],
    }
    const back = parseFill(cssFill(f))
    expect(back.stops[0]!.c.a).toBeCloseTo(0.5, 2)
    expect(back.stops[1]!.c.a).toBeCloseTo(1, 2)
  })

  it('认得出的老值：transparent / white / #hex / 认不出的回落纯白', () => {
    expect(activeStop(parseFill('transparent')).c.a).toBe(0)
    expect(activeStop(parseFill('white')).c.v).toBe(100)
    expect(activeStop(parseFill('#536DE9')).c.h).toBeCloseTo(229.6, 1)
    // 认不出的 / 空的都回落纯白（`v` 在色标自己的 `c` 上）
    expect(activeStop(parseFill('完全不是颜色')).c.v).toBe(100)
    expect(activeStop(parseFill('')).c.v).toBe(100)
  })

  it('defaultGradient 给两个色标（照设计稿的种子色）', () => {
    const g = defaultGradient('linear')
    expect(g.stops).toHaveLength(2)
    expect(toHex(g.stops[0]!.c)).toBe('#536de9')
    expect(toHex(g.stops[1]!.c)).toBe('#c798dd')
  })
})
