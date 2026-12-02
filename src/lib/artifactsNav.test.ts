import { describe, it, expect, beforeEach } from 'vitest'
import {
  readArtifactsNav,
  resetArtifactsNav,
  setArtifactsTab,
  setCanvasPageOpen,
  tabAfterSelection,
} from './artifactsNav'

/**
 * 右侧「产物」栏的 navigator 状态（用户 2026-11-09）。
 *
 * 三件事：默认停在「产物」；只有**页面打开**时这条导航才存在；页面关掉之后页签收回
 * 「产物」（不然下次打开会停在上一次的「组件」上，看着像没切干净）。
 */
beforeEach(() => {
  resetArtifactsNav()
})

describe('产物栏 navigator 的状态（用户 2026-11-09）', () => {
  it('默认停在「产物」，没有页面时导航不存在', () => {
    expect(readArtifactsNav()).toEqual({ tab: 'artifacts', pageOpen: false })
  })

  it('页面打开才有导航；关掉页面把页签收回「产物」', () => {
    setCanvasPageOpen(true)
    setArtifactsTab('layers')
    expect(readArtifactsNav()).toEqual({ tab: 'layers', pageOpen: true })

    setCanvasPageOpen(false)
    expect(readArtifactsNav()).toEqual({ tab: 'artifacts', pageOpen: false })
  })

  it('同一个页签重复设置不产生新对象（订阅方不会白重渲染）', () => {
    const before = readArtifactsNav()
    setArtifactsTab('artifacts')
    expect(readArtifactsNav()).toBe(before)

    setArtifactsTab('component')
    const after = readArtifactsNav()
    expect(after.tab).toBe('component')
    setArtifactsTab('component')
    expect(readArtifactsNav()).toBe(after)
  })
})

describe('选中之后要不要自动切「组件」（用户 2026-11-09）', () => {
  it('画布上点选 → 切过去', () => {
    expect(tabAfterSelection('stage', 1)).toBe('component')
  })

  it('在图层树里点行 → 不切（否则「图层」那一栏点一下就跳走，没法用）', () => {
    expect(tabAfterSelection('layers', 1)).toBeNull()
  })

  it('清空选中 → 不切', () => {
    expect(tabAfterSelection('stage', 0)).toBeNull()
  })
})
