import { describe, it, expect } from 'vitest'
import {
  DEFAULT_CONTENT_WIDTH,
  readWidthPreference,
  resolveContentWidth,
  writeWidthPreference,
} from './conversationWidth'

/**
 * 对话正文宽度的口径（照 DSH，用户 2026-10-20）。
 * DSH 的默认值 = clamp(列宽 × 0.64, 680, 920)；拖过的偏好夹在 [640, 列宽-176]。
 */
describe('对话正文宽度（照 DSH）', () => {
  it('默认：列宽的 64%，夹在 680–920', () => {
    expect(resolveContentWidth(1220, null)).toBeCloseTo(780.8)
    expect(resolveContentWidth(1600, null)).toBe(920)
    expect(resolveContentWidth(820, null)).toBe(680)
  })

  it('窄窗口：不超过列宽 - 48（正文两边要留 24px）', () => {
    expect(resolveContentWidth(500, null)).toBe(452)
    expect(resolveContentWidth(500, 900)).toBe(452)
  })

  it('拖过的偏好：夹在 640 与列宽 - 176 之间', () => {
    expect(resolveContentWidth(1220, 700)).toBe(700)
    expect(resolveContentWidth(1220, 200)).toBe(640)
    expect(resolveContentWidth(1220, 2000)).toBe(1044)
  })

  it('还没量到列宽时用兜底宽度；有偏好则按绝对上下限夹住', () => {
    expect(resolveContentWidth(0, null)).toBe(DEFAULT_CONTENT_WIDTH)
    expect(resolveContentWidth(0, 812)).toBe(812)
    expect(resolveContentWidth(0, 300)).toBe(640)
    expect(resolveContentWidth(0, 2000)).toBe(920)
  })

  it('读偏好：没有 / 坏了 / 负数都当没设置', () => {
    const store = (value: string | null) => ({ getItem: () => value })
    expect(readWidthPreference(store(null))).toBeNull()
    expect(readWidthPreference(store('abc'))).toBeNull()
    expect(readWidthPreference(store('-5'))).toBeNull()
    expect(readWidthPreference(store('760.4'))).toBe(760.4)
  })

  it('写偏好取整；存储不可用时不抛', () => {
    const saved: string[] = []
    writeWidthPreference(812.6, { setItem: (_k, v) => saved.push(v) })
    expect(saved).toEqual(['813'])

    expect(() =>
      writeWidthPreference(700, {
        setItem: () => {
          throw new Error('private mode')
        },
      }),
    ).not.toThrow()
  })
})
