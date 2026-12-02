import { describe, it, expect } from 'vitest'
import { shouldCollapseTurn } from './useTurnFlow'

/**
 * 「整轮过程收不收」的优先级（2026-10-22 从 hook 里抽成纯函数后的单测）。
 *
 * 原来这条判定埋在 `AgentWindow` 的 927 行函数里，只能通过页面级测试间接覆盖；
 * 而它决定的是"跑完的轮要不要折叠"——错了用户会看到一堆摊开的过程行，
 * 或者最新那一轮提前塌掉。
 */
const base = {
  turnId: 't1',
  complete: true,
  override: undefined as boolean | undefined,
  foldCompletedTurns: true,
  collapseTiming: 'completion' as const,
  latestTurnId: 't2',
}

describe('shouldCollapseTurn', () => {
  it('跑完的轮：档位说要收就收', () => {
    expect(shouldCollapseTurn(base)).toBe(true)
  })

  it('没跑完的轮一律不收（还在流式，收起会藏掉进度）', () => {
    expect(shouldCollapseTurn({ ...base, complete: false })).toBe(false)
  })

  it('档位关掉折叠时一律不收', () => {
    expect(shouldCollapseTurn({ ...base, foldCompletedTurns: false })).toBe(false)
  })

  it('next-input 档：最新那一轮先留着，发下一条时才收', () => {
    expect(
      shouldCollapseTurn({
        ...base,
        collapseTiming: 'next-input',
        turnId: 't2',
        latestTurnId: 't2',
      }),
    ).toBe(false)
    expect(
      shouldCollapseTurn({
        ...base,
        collapseTiming: 'next-input',
        turnId: 't1',
        latestTurnId: 't2',
      }),
    ).toBe(true)
  })

  it('用户点过就听用户的（覆盖档位，两个方向都算）', () => {
    expect(shouldCollapseTurn({ ...base, override: true, complete: false })).toBe(true)
    expect(
      shouldCollapseTurn({ ...base, override: false, foldCompletedTurns: true, complete: true }),
    ).toBe(false)
  })
})
